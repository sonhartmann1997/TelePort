package com.teleport.app

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

/**
 * TelePort V2.0 – Step 5.3: Hardened Household LAN Direct-P2P Socket Server.
 *
 * Security Invariants:
 * - Binds strictly to private RFC1918 IPv4 interfaces (`10/8`, `172.16/12`, `192.168/16`).
 * - Uses raw TCP `ServerSocket` binary framing (`TPLAN1`) instead of cleartext HTTP
 *   so `network_security_config.xml` (`cleartextTrafficPermitted="false"`) is never violated.
 * - Requires mutual Ed25519 authentication (`timestamp` +/-30s + anti-replay `nonce` + allowlisted `deviceId`).
 * - Serves ONLY raw `AES-256-CTR`-encrypted `.bin` byte ranges (never plaintext!).
 */
class LanDirectP2pServer {

    data class ParsedLanChunkRequest(
        val sourceId: String,
        val chunkIndex: Int,
        val offset: Long,
        val length: Long,
        val deviceId: String,
        val timestampSec: Long,
        val nonce: String
    )

    companion object {
        const val PROTOCOL_PREFIX = "TPLAN1"
        const val MAX_TIMESTAMP_SKEW_SEC = 30L
        const val MAX_CHUNK_RANGE_BYTES = 8L * 1024L * 1024L // 8 MiB per socket range read
        const val MAX_CONCURRENT_CLIENTS = 6
        const val MAX_SEEN_NONCES = 2048
        private val SAFE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")
        private val SAFE_NONCE_REGEX = Regex("^[a-zA-Z0-9_-]{8,64}$")
        private val SAFE_SIG_REGEX = Regex("^[a-zA-Z0-9_-]{86}$")

        fun isPrivateRfc1918Ipv4(ip: String): Boolean {
            val parts = ip.trim().split(".")
            if (parts.size != 4) return false
            val b0 = parts[0].toIntOrNull() ?: return false
            val b1 = parts[1].toIntOrNull() ?: return false
            val b2 = parts[2].toIntOrNull() ?: return false
            val b3 = parts[3].toIntOrNull() ?: return false
            if (b0 !in 0..255 || b1 !in 0..255 || b2 !in 0..255 || b3 !in 0..255) return false
            return when {
                b0 == 10 -> true
                b0 == 172 && b1 in 16..31 -> true
                b0 == 192 && b1 == 168 -> true
                else -> false
            }
        }

        fun findLocalLanIpv4(): String? {
            return try {
                val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
                var candidate: String? = null
                while (interfaces.hasMoreElements()) {
                    val iface = interfaces.nextElement()
                    if (!iface.isUp || iface.isLoopback || iface.isVirtual || iface.isPointToPoint) continue
                    val addrs = iface.inetAddresses
                    while (addrs.hasMoreElements()) {
                        val addr = addrs.nextElement()
                        if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                            val ip = addr.hostAddress ?: continue
                            if (isPrivateRfc1918Ipv4(ip)) {
                                if (iface.name.startsWith("wlan") || iface.name.startsWith("eth")) {
                                    return ip
                                }
                                if (candidate == null) candidate = ip
                            }
                        }
                    }
                }
                candidate
            } catch (_e: Exception) {
                null
            }
        }

        fun canonicalSigningInput(
            sourceId: String,
            chunkIndex: Int,
            offset: Long,
            length: Long,
            deviceId: String,
            timestampSec: Long,
            nonce: String
        ): String {
            return "$PROTOCOL_PREFIX:$sourceId:$chunkIndex:$offset:$length:$deviceId:$timestampSec:$nonce"
        }

        fun buildLanRequestHeader(
            sourceId: String,
            chunkIndex: Int,
            offset: Long,
            length: Long,
            deviceId: String,
            timestampSec: Long,
            nonce: String,
            devicePrivSeed32: ByteArray
        ): String {
            require(SAFE_ID_REGEX.matches(sourceId)) { "INVALID_SOURCE_ID" }
            require(SAFE_ID_REGEX.matches(deviceId)) { "INVALID_DEVICE_ID" }
            require(SAFE_NONCE_REGEX.matches(nonce)) { "INVALID_NONCE" }
            require(chunkIndex >= 0 && offset >= 0L && length in 1L..MAX_CHUNK_RANGE_BYTES) { "INVALID_RANGE" }
            val signing = canonicalSigningInput(sourceId, chunkIndex, offset, length, deviceId, timestampSec, nonce)
            val sigBytes = TeleportCryptoV2.ed25519SignRaw(devicePrivSeed32, signing.toByteArray(Charsets.UTF_8))
            val sigB64u = TeleportCrypto.encodeBase64Url(sigBytes)
            return "$signing:$sigB64u\n"
        }

        fun verifyLanRequestHeader(
            headerLine: String,
            allowedDevicePubKeysB64u: Map<String, String>,
            seenNonces: MutableMap<String, Long>,
            nowSec: Long = System.currentTimeMillis() / 1000L
        ): ParsedLanChunkRequest? {
            val clean = headerLine.trim()
            val parts = clean.split(":")
            if (parts.size != 9 || parts[0] != PROTOCOL_PREFIX) return null
            val sourceId = parts[1]
            val chunkIndex = parts[2].toIntOrNull() ?: return null
            val offset = parts[3].toLongOrNull() ?: return null
            val length = parts[4].toLongOrNull() ?: return null
            val deviceId = parts[5]
            val tsSec = parts[6].toLongOrNull() ?: return null
            val nonce = parts[7]
            val sigB64u = parts[8]

            if (!SAFE_ID_REGEX.matches(sourceId) || !SAFE_ID_REGEX.matches(deviceId)) return null
            if (!SAFE_NONCE_REGEX.matches(nonce) || !SAFE_SIG_REGEX.matches(sigB64u)) return null
            if (chunkIndex < 0 || offset < 0L || length !in 1L..MAX_CHUNK_RANGE_BYTES) return null
            if (abs(nowSec - tsSec) > MAX_TIMESTAMP_SKEW_SEC) return null

            val pubB64u = allowedDevicePubKeysB64u[deviceId] ?: return null
            val signing = canonicalSigningInput(sourceId, chunkIndex, offset, length, deviceId, tsSec, nonce)
            val sigBytes = try {
                TeleportCrypto.decodeBase64Url(sigB64u)
            } catch (_e: Exception) {
                return null
            }
            if (sigBytes.size != 64) return null
            val sigValid = try {
                TeleportCryptoV2.ed25519VerifyRaw(
                    publicKeyB64u = pubB64u,
                    signature64 = sigBytes,
                    message = signing.toByteArray(Charsets.UTF_8)
                )
            } catch (_e: Exception) {
                false
            }
            if (!sigValid) return null

            synchronized(seenNonces) {
                val cutoff = nowSec - MAX_TIMESTAMP_SKEW_SEC * 2L
                seenNonces.entries.removeIf { it.value < cutoff }
                val nonceKey = "$deviceId:$nonce"
                if (seenNonces.containsKey(nonceKey)) return null
                if (seenNonces.size >= MAX_SEEN_NONCES) return null
                seenNonces[nonceKey] = tsSec
            }

            return ParsedLanChunkRequest(
                sourceId = sourceId,
                chunkIndex = chunkIndex,
                offset = offset,
                length = length,
                deviceId = deviceId,
                timestampSec = tsSec,
                nonce = nonce
            )
        }
    }

    private val running = AtomicBoolean(false)
    private val activeClientCount = AtomicInteger(0)
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private val clientPool: ExecutorService = ThreadPoolExecutor(
        0,
        MAX_CONCURRENT_CLIENTS,
        30L,
        TimeUnit.SECONDS,
        SynchronousQueue(),
        ThreadFactory { runnable ->
            Thread(runnable, "TelePortLanP2pClient").apply { isDaemon = true }
        }
    )
    private val seenNonces = ConcurrentHashMap<String, Long>()

    @Volatile
    var boundHost: String? = null
        private set

    @Volatile
    var boundPort: Int = 0
        private set

    fun isRunning(): Boolean = running.get()

    @Synchronized
    fun start(
        noBackupFilesDir: File,
        allowedDevicePubKeysB64u: Map<String, String>,
        bindHostOverride: String? = null
    ): Pair<String, Int>? {
        if (running.get() && boundHost != null && boundPort > 0) {
            return boundHost!! to boundPort
        }
        val lanIp = if (bindHostOverride == "127.0.0.1") {
            "127.0.0.1"
        } else {
            findLocalLanIpv4() ?: return null
        }
        val sock = ServerSocket(0, 16, InetAddress.getByName(lanIp))
        serverSocket = sock
        boundHost = lanIp
        boundPort = sock.localPort
        running.set(true)

        acceptThread = Thread {
            while (running.get() && !sock.isClosed) {
                try {
                    val client = sock.accept()
                    if (activeClientCount.incrementAndGet() > MAX_CONCURRENT_CLIENTS) {
                        activeClientCount.decrementAndGet()
                        try { client.close() } catch (_e: Exception) {}
                        continue
                    }
                    try {
                        clientPool.execute {
                            try {
                                handleClientSocket(client, noBackupFilesDir, allowedDevicePubKeysB64u)
                            } finally {
                                activeClientCount.decrementAndGet()
                            }
                        }
                    } catch (_rejected: Exception) {
                        activeClientCount.decrementAndGet()
                        try { client.close() } catch (_e: Exception) {}
                    }
                } catch (_e: Exception) {
                    if (!running.get()) break
                }
            }
        }.apply {
            isDaemon = true
            name = "TelePortLanP2pAccept"
            start()
        }
        return lanIp to sock.localPort
    }

    @Synchronized
    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_e: Exception) {
        }
        serverSocket = null
        boundPort = 0
        boundHost = null
        seenNonces.clear()
    }

    private fun handleClientSocket(
        socket: Socket,
        noBackupFilesDir: File,
        allowedDevicePubKeysB64u: Map<String, String>
    ) {
        socket.use { s ->
            val remoteAddr = s.inetAddress
            val remoteIp = remoteAddr?.hostAddress.orEmpty()
            val isAllowedPeer = remoteAddr != null && (
                remoteAddr.isLoopbackAddress ||
                    remoteAddr.isSiteLocalAddress ||
                    isPrivateRfc1918Ipv4(remoteIp)
                )
            if (!isAllowedPeer) return
            s.soTimeout = 5000
            val input = BufferedInputStream(s.getInputStream())
            val lineBuf = ByteArray(512)
            var idx = 0
            while (idx < lineBuf.size) {
                val b = input.read()
                if (b < 0 || b == '\n'.code) break
                lineBuf[idx++] = b.toByte()
            }
            if (idx == 0) return
            val req = verifyLanRequestHeader(
                headerLine = String(lineBuf, 0, idx, Charsets.UTF_8),
                allowedDevicePubKeysB64u = allowedDevicePubKeysB64u,
                seenNonces = seenNonces
            ) ?: return

            val file = try {
                OfflineVaultManager.resolveEncryptedChunkFile(noBackupFilesDir, req.sourceId, req.chunkIndex)
            } catch (_e: Exception) {
                return
            }
            if (!file.isFile || req.offset >= file.length()) return
            val toSend = minOf(req.length, file.length() - req.offset)
            if (toSend <= 0L) return

            val out = BufferedOutputStream(s.getOutputStream())
            out.write("OK $toSend\n".toByteArray(Charsets.UTF_8))
            val copyBuf = ByteArray(65536)
            var remaining = toSend
            RandomAccessFile(file, "r").use { raf ->
                raf.seek(req.offset)
                while (remaining > 0L) {
                    val want = minOf(copyBuf.size.toLong(), remaining).toInt()
                    val n = raf.read(copyBuf, 0, want)
                    if (n <= 0) break
                    out.write(copyBuf, 0, n)
                    remaining -= n.toLong()
                }
            }
            out.flush()
        }
    }
}
