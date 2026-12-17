package com.teleport.app

import android.content.Context
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket

/**
 * TelePort V2.0 – Step 5.3: Hardened Household LAN Direct-P2P Socket Client ("Heim-WLAN-Beam").
 *
 * Security Invariants:
 * - Connects strictly to private RFC1918 IPv4 hosts (`10/8`, `172.16/12`, `192.168/16`; loopback only in JVM tests).
 * - Uses raw TCP `Socket` binary framing (`TPLAN1`) instead of cleartext HTTP so
 *   `network_security_config.xml` (`cleartextTrafficPermitted="false"`) is respected.
 * - Authenticates every range request with Ed25519 signature (`timestamp` +/-30s + CSPRNG nonce).
 * - Receives ONLY `AES-256-CTR`-encrypted ciphertext ranges; decryption stays inside `AesCtrMultiChunkDataSource`.
 */
object LanDirectP2pClient {

    private const val PREFS_NAME = "teleport_lan_beam_v1"
    private const val KEY_HOST = "peer_host"
    private const val KEY_PORT = "peer_port"
    private const val KEY_ENABLED = "peer_enabled"

    data class LanPeerConfig(
        val host: String,
        val port: Int,
        val enabled: Boolean
    )

    fun savePeerConfig(context: Context, host: String, port: Int, enabled: Boolean): Boolean {
        val cleanHost = host.trim()
        if (!LanDirectP2pServer.isPrivateRfc1918Ipv4(cleanHost) || port !in 1..65535) {
            return false
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_HOST, cleanHost)
            .putInt(KEY_PORT, port)
            .putBoolean(KEY_ENABLED, enabled)
            .apply()
        return true
    }

    fun getPeerConfig(context: Context): LanPeerConfig? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val host = prefs.getString(KEY_HOST, "")?.trim().orEmpty()
        val port = prefs.getInt(KEY_PORT, 0)
        val enabled = prefs.getBoolean(KEY_ENABLED, false)
        if (!LanDirectP2pServer.isPrivateRfc1918Ipv4(host) || port !in 1..65535) {
            return null
        }
        return LanPeerConfig(host = host, port = port, enabled = enabled)
    }

    fun setPeerEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ENABLED, enabled)
            .apply()
    }

    fun clearPeerConfig(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .apply()
    }

    fun probePeerReachable(
        host: String,
        port: Int,
        timeoutMs: Int = 1500,
        allowLoopbackForTest: Boolean = false
    ): Boolean {
        val cleanHost = host.trim()
        val allowedHost = LanDirectP2pServer.isPrivateRfc1918Ipv4(cleanHost) ||
            (allowLoopbackForTest && cleanHost == "127.0.0.1")
        if (!allowedHost || port !in 1..65535) return false
        return try {
            Socket().use { sock ->
                sock.connect(InetSocketAddress(cleanHost, port), timeoutMs)
            }
            true
        } catch (_e: Exception) {
            false
        }
    }

    fun fetchEncryptedChunkRange(
        host: String,
        port: Int,
        sourceId: String,
        chunkIndex: Int,
        offset: Long,
        length: Long,
        deviceId: String,
        devicePrivSeed32: ByteArray,
        connectTimeoutMs: Int = 2000,
        readTimeoutMs: Int = 4000,
        allowLoopbackForTest: Boolean = false
    ): ByteArray? {
        val cleanHost = host.trim()
        val allowedHost = LanDirectP2pServer.isPrivateRfc1918Ipv4(cleanHost) ||
            (allowLoopbackForTest && cleanHost == "127.0.0.1")
        if (!allowedHost || port !in 1..65535) return null
        if (offset < 0L || length !in 1L..LanDirectP2pServer.MAX_CHUNK_RANGE_BYTES) return null

        val nonce = TeleportCrypto.encodeBase64Url(TeleportCrypto.randomBytes(12))
        val tsSec = System.currentTimeMillis() / 1000L
        val reqLine = try {
            LanDirectP2pServer.buildLanRequestHeader(
                sourceId = sourceId,
                chunkIndex = chunkIndex,
                offset = offset,
                length = length,
                deviceId = deviceId,
                timestampSec = tsSec,
                nonce = nonce,
                devicePrivSeed32 = devicePrivSeed32
            )
        } catch (_e: Exception) {
            return null
        }

        return try {
            Socket().use { sock ->
                sock.soTimeout = readTimeoutMs
                sock.connect(InetSocketAddress(cleanHost, port), connectTimeoutMs)
                val out = BufferedOutputStream(sock.getOutputStream())
                out.write(reqLine.toByteArray(Charsets.UTF_8))
                out.flush()

                val input = BufferedInputStream(sock.getInputStream())
                val hdrBuf = ByteArray(128)
                var idx = 0
                while (idx < hdrBuf.size) {
                    val b = input.read()
                    if (b < 0 || b == '\n'.code) break
                    hdrBuf[idx++] = b.toByte()
                }
                val hdrLine = String(hdrBuf, 0, idx, Charsets.UTF_8).trim()
                if (!hdrLine.startsWith("OK ")) return null
                val expectedLen = hdrLine.removePrefix("OK ").trim().toLongOrNull() ?: return null
                if (expectedLen <= 0L || expectedLen > length) return null

                val result = ByteArray(expectedLen.toInt())
                var totalRead = 0
                while (totalRead < result.size) {
                    val n = input.read(result, totalRead, result.size - totalRead)
                    if (n <= 0) break
                    totalRead += n
                }
                if (totalRead == result.size) result else null
            }
        } catch (_e: Exception) {
            null
        }
    }

    /**
     * Reads directly from local `offline_vault` into [dest] if verified; returns `-1` when unavailable.
     */
    fun tryReadVerifiedOfflineVaultSlice(
        noBackupFilesDir: File?,
        spec: AesCtrMultiChunkDataSource.StreamChunkSpec,
        sourceId: String,
        localOffset: Long,
        maxBytes: Int,
        dest: ByteArray
    ): Int {
        val file = AesCtrMultiChunkDataSource.findVerifiedOfflineChunkFile(
            noBackupFilesDir = noBackupFilesDir,
            sourceId = sourceId,
            spec = spec
        ) ?: return -1
        if (localOffset < 0L || localOffset >= file.length() || maxBytes <= 0) return -1
        return try {
            java.io.RandomAccessFile(file, "r").use { raf ->
                raf.seek(localOffset)
                val want = minOf(maxBytes.toLong(), file.length() - localOffset, dest.size.toLong()).toInt()
                if (want <= 0) return -1
                raf.read(dest, 0, want)
            }
        } catch (_e: Exception) {
            -1
        }
    }
}
