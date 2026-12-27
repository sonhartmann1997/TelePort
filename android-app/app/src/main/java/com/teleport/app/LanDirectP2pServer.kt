package com.teleport.app

import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.ArrayDeque
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs

/**
 * TelePort V2.0 – Step 5.3: Hardened Household LAN Direct-P2P Socket Server.
 *
 * Security Invariants:
 * - Binds strictly to private RFC1918 IPv4 interfaces (`10/8`, `172.16/12`, `192.168/16`; loopback only in JVM tests).
 * - Uses raw TCP `ServerSocket` binary framing (`TPLAN1`) instead of cleartext HTTP
 *   so `network_security_config.xml` (`cleartextTrafficPermitted="false"`) is never violated.
 * - Requires mutual Ed25519 authentication (`timestamp` +/-30s + anti-replay `nonce` + allowlisted `deviceId`)
 *   against active, non-revoked household devices of the same `user_hash`, cached with TTL and fail-closed on stale/revocation.
 * - Enforces total header-read deadline (Slowloris defense) and per-IP sliding-window request/auth-failure rate limits.
 * - Serves ONLY raw `AES-256-CTR`-encrypted `.bin` byte ranges (never plaintext!).
 */
class LanDirectP2pServer(
    private val rateLimiter: PeerRateLimiter = PeerRateLimiter()
) {

    data class ParsedLanChunkRequest(
        val sourceId: String,
        val chunkIndex: Int,
        val offset: Long,
        val length: Long,
        val deviceId: String,
        val timestampSec: Long,
        val nonce: String
    )

    data class HouseholdDeviceRecord(
        val deviceId: String,
        val devicePubkeyB64u: String,
        val revokedAt: Any? = null,
        val isRevoked: Boolean = false,
        val status: String? = null,
        val userStatus: String? = null,
        val userHash: String? = null
    )

    data class FilteredHouseholdAllowlist(
        val activeDevicePubKeysB64u: Map<String, String>,
        val excludedCount: Int,
        val localDeviceRevoked: Boolean,
        val userHashMismatch: Boolean
    )

    sealed class AllowlistRefreshResult {
        data class Success(
            val activeDevicePubKeysB64u: Map<String, String>,
            val excludedCount: Int = 0
        ) : AllowlistRefreshResult()

        data class Revoked(val reason: String) : AllowlistRefreshResult()
        data class TransientError(val message: String) : AllowlistRefreshResult()
    }

    data class AllowlistSnapshot(
        val activeDeviceCount: Int,
        val excludedDeviceCount: Int,
        val loadedAtMs: Long,
        val isStaleFailClosed: Boolean,
        val revokedReason: String?,
        val lastError: String?
    )

    internal sealed class HeaderReadResult {
        data class Line(val text: String) : HeaderReadResult()
        object EmptyEof : HeaderReadResult()
        object TimedOut : HeaderReadResult()
        object TooLong : HeaderReadResult()
        object IoError : HeaderReadResult()
    }

    /**
     * Thread-safe per-IP sliding-window rate limiter and auth-failure lockout.
     * Prevents LAN chunk floods, brute-force probes, and Slowloris connection storms.
     */
    class PeerRateLimiter(
        private val rateWindowMs: Long = RATE_WINDOW_MS,
        private val maxRequestsPerWindow: Int = RATE_MAX_REQS_PER_IP,
        private val authFailWindowMs: Long = AUTH_FAIL_WINDOW_MS,
        private val maxAuthFailsPerWindow: Int = AUTH_FAIL_MAX_PER_IP,
        private val maxTrackedIps: Int = MAX_TRACKED_RATE_IPS,
        private val clockMs: () -> Long = { System.nanoTime() / 1_000_000L }
    ) {
        private val ipReqTimes = LinkedHashMap<String, ArrayDeque<Long>>()
        private val ipAuthFailTimes = LinkedHashMap<String, ArrayDeque<Long>>()

        fun allowConnection(peerIp: String): Boolean {
            val cleanIp = peerIp.trim().ifEmpty { "unknown" }
            val now = clockMs()
            synchronized(this) {
                pruneTrackedIpsLocked(now)
                val fails = ipAuthFailTimes[cleanIp]
                if (fails != null) {
                    while (true) {
                        val oldest = fails.peekFirst() ?: break
                        if (now - oldest > authFailWindowMs) fails.pollFirst() else break
                    }
                    if (fails.size >= maxAuthFailsPerWindow) {
                        return false
                    }
                }
                val reqs = ipReqTimes.getOrPut(cleanIp) { ArrayDeque() }
                while (true) {
                    val oldest = reqs.peekFirst() ?: break
                    if (now - oldest > rateWindowMs) reqs.pollFirst() else break
                }
                if (reqs.size >= maxRequestsPerWindow) {
                    return false
                }
                reqs.addLast(now)
                val limit = maxTrackedIps.coerceAtLeast(1)
                if (ipReqTimes.size > limit) {
                    evictOldestToLimit(ipReqTimes, limit, cleanIp)
                }
                return true
            }
        }

        fun recordAuthFailure(peerIp: String) {
            val cleanIp = peerIp.trim().ifEmpty { "unknown" }
            val now = clockMs()
            synchronized(this) {
                pruneTrackedIpsLocked(now)
                val fails = ipAuthFailTimes.getOrPut(cleanIp) { ArrayDeque() }
                while (true) {
                    val oldest = fails.peekFirst() ?: break
                    if (now - oldest > authFailWindowMs) fails.pollFirst() else break
                }
                fails.addLast(now)
                val limit = maxTrackedIps.coerceAtLeast(1)
                if (ipAuthFailTimes.size > limit) {
                    evictOldestToLimit(ipAuthFailTimes, limit, cleanIp)
                }
            }
        }

        fun clear() {
            synchronized(this) {
                ipReqTimes.clear()
                ipAuthFailTimes.clear()
            }
        }

        private fun pruneTrackedIpsLocked(now: Long) {
            val limit = maxTrackedIps.coerceAtLeast(1)
            if (ipReqTimes.size <= limit && ipAuthFailTimes.size <= limit) return
            val staleWindow = maxOf(rateWindowMs, authFailWindowMs)
            val staleReqIps = ArrayList<String>()
            for ((ip, dq) in ipReqTimes) {
                val newest = dq.peekLast()
                if (newest == null || now - newest > staleWindow) staleReqIps.add(ip)
            }
            for (ip in staleReqIps) {
                ipReqTimes.remove(ip)
            }
            val staleAuthIps = ArrayList<String>()
            for ((ip, dq) in ipAuthFailTimes) {
                val newest = dq.peekLast()
                if (newest == null || now - newest > staleWindow) staleAuthIps.add(ip)
            }
            for (ip in staleAuthIps) {
                ipAuthFailTimes.remove(ip)
            }
            evictOldestToLimit(ipReqTimes, limit, protectedIp = null)
            evictOldestToLimit(ipAuthFailTimes, limit, protectedIp = null)
        }

        private fun evictOldestToLimit(
            map: LinkedHashMap<String, ArrayDeque<Long>>,
            limit: Int,
            protectedIp: String?
        ) {
            if (map.size <= limit) return
            val entriesByAge = ArrayList<Pair<String, Long>>(map.size)
            for ((ip, dq) in map) {
                if (protectedIp != null && ip == protectedIp) continue
                val newest = dq.peekLast() ?: Long.MIN_VALUE
                entriesByAge.add(ip to newest)
            }
            entriesByAge.sortBy { it.second }
            var toRemove = map.size - limit
            var idx = 0
            while (toRemove > 0 && idx < entriesByAge.size) {
                map.remove(entriesByAge[idx].first)
                toRemove--
                idx++
            }
        }
    }

    /**
     * Thread-safe TTL allowlist cache mirroring Setup Studio's LAN-Beam security model:
     * - Refreshes via `refreshProvider` when `ttlMs` elapses (single-flight + retry backoff).
     * - Fail-Closed immediately on `AllowlistRefreshResult.Revoked`.
     * - Fail-Closed automatically when cached data exceeds `maxStaleMs`.
     */
    class HouseholdAllowlistCache(
        initialAllowedPubKeysB64u: Map<String, String> = emptyMap(),
        private val refreshProvider: (() -> AllowlistRefreshResult)? = null,
        private val ttlMs: Long = ALLOWLIST_TTL_MS,
        private val maxStaleMs: Long = ALLOWLIST_MAX_STALE_MS,
        private val retryBackoffMs: Long = ALLOWLIST_RETRY_BACKOFF_MS,
        private val clockMs: () -> Long = { System.nanoTime() / 1_000_000L },
        private val onUpdated: ((AllowlistSnapshot) -> Unit)? = null
    ) {
        private val stateLock = Any()
        private val refreshMutex = Any()

        private var allowedKeys: Map<String, String> = sanitizeAllowlistMap(initialAllowedPubKeysB64u)
        private var excludedCount: Int = 0
        private var hasLoadedOnce: Boolean = allowedKeys.isNotEmpty()
        private var loadedAtMs: Long = if (hasLoadedOnce) clockMs() else 0L
        private var nextRetryAtMs: Long = 0L
        private var refreshing: Boolean = false
        private var clearEpoch: Long = 0L
        private var revokedReason: String? = null
        private var lastError: String? = null

        fun lookupAllowedPublicKey(deviceId: String): String? {
            if (!SAFE_ID_REGEX.matches(deviceId)) return null
            var triggerRefresh = false
            var claimedClearEpoch = 0L
            val now = clockMs()
            synchronized(stateLock) {
                if (revokedReason != null) return null
                if (refreshProvider == null) {
                    return allowedKeys[deviceId]
                }
                val ageMs = if (hasLoadedOnce) (now - loadedAtMs).coerceAtLeast(0L) else Long.MAX_VALUE
                if ((!hasLoadedOnce || ageMs >= ttlMs) && now >= nextRetryAtMs && !refreshing) {
                    refreshing = true
                    claimedClearEpoch = clearEpoch
                    triggerRefresh = true
                }
            }
            if (triggerRefresh) {
                executeRefreshInternal(alreadyClaimedRefreshing = true, expectedClearEpoch = claimedClearEpoch)
            }
            val nowAfter = clockMs()
            synchronized(stateLock) {
                if (revokedReason != null || !hasLoadedOnce) return null
                val ageAfter = (nowAfter - loadedAtMs).coerceAtLeast(0L)
                if (ageAfter > maxStaleMs) return null
                return allowedKeys[deviceId]
            }
        }

        fun forceRefresh(): AllowlistRefreshResult {
            if (refreshProvider == null) {
                val snap = snapshot()
                return AllowlistRefreshResult.Success(
                    activeDevicePubKeysB64u = synchronized(stateLock) { HashMap(allowedKeys) },
                    excludedCount = snap.excludedDeviceCount
                )
            }
            return executeRefreshInternal(alreadyClaimedRefreshing = false, expectedClearEpoch = null)
        }

        fun snapshot(): AllowlistSnapshot {
            val now = clockMs()
            synchronized(stateLock) {
                val isStale = if (refreshProvider == null) {
                    false
                } else {
                    revokedReason != null || !hasLoadedOnce || (now - loadedAtMs).coerceAtLeast(0L) > maxStaleMs
                }
                return AllowlistSnapshot(
                    activeDeviceCount = if (isStale) 0 else allowedKeys.size,
                    excludedDeviceCount = excludedCount,
                    loadedAtMs = loadedAtMs,
                    isStaleFailClosed = isStale,
                    revokedReason = revokedReason,
                    lastError = lastError
                )
            }
        }

        fun isRevokedFailClosed(): Boolean = synchronized(stateLock) { revokedReason != null }

        fun clear() {
            synchronized(stateLock) {
                clearEpoch++
                allowedKeys = emptyMap()
                excludedCount = 0
                hasLoadedOnce = false
                loadedAtMs = 0L
                nextRetryAtMs = 0L
                refreshing = false
                revokedReason = null
                lastError = null
            }
        }

        private fun executeRefreshInternal(
            alreadyClaimedRefreshing: Boolean,
            expectedClearEpoch: Long?
        ): AllowlistRefreshResult {
            val provider = refreshProvider
                ?: return AllowlistRefreshResult.TransientError("NO_REFRESH_PROVIDER")
            var updatedSnapshot: AllowlistSnapshot? = null
            val result = synchronized(refreshMutex) {
                val startClearEpoch = synchronized(stateLock) {
                    if (expectedClearEpoch != null && clearEpoch != expectedClearEpoch) {
                        return@synchronized null
                    }
                    if (!alreadyClaimedRefreshing) {
                        refreshing = true
                    }
                    clearEpoch
                }
                if (startClearEpoch == null) {
                    return@synchronized AllowlistRefreshResult.TransientError("CACHE_CLEARED")
                }
                try {
                    val fetched = try {
                        provider.invoke()
                    } catch (e: Exception) {
                        AllowlistRefreshResult.TransientError(e.message ?: "ALLOWLIST_REFRESH_ERROR")
                    }
                    val now = clockMs()
                    synchronized(stateLock) {
                        if (clearEpoch != startClearEpoch) {
                            return@synchronized fetched
                        }
                        when (fetched) {
                            is AllowlistRefreshResult.Success -> {
                                allowedKeys = sanitizeAllowlistMap(fetched.activeDevicePubKeysB64u)
                                excludedCount = fetched.excludedCount.coerceAtLeast(0)
                                hasLoadedOnce = true
                                loadedAtMs = now
                                nextRetryAtMs = 0L
                                revokedReason = null
                                lastError = null
                            }
                            is AllowlistRefreshResult.Revoked -> {
                                allowedKeys = emptyMap()
                                excludedCount = 0
                                hasLoadedOnce = false
                                loadedAtMs = 0L
                                nextRetryAtMs = Long.MAX_VALUE
                                revokedReason = fetched.reason.ifBlank { "REVOKED" }
                                lastError = revokedReason
                            }
                            is AllowlistRefreshResult.TransientError -> {
                                lastError = fetched.message.ifBlank { "TRANSIENT_ERROR" }
                                nextRetryAtMs = now + retryBackoffMs
                            }
                        }
                        val isStale = revokedReason != null || !hasLoadedOnce || (now - loadedAtMs).coerceAtLeast(0L) > maxStaleMs
                        updatedSnapshot = AllowlistSnapshot(
                            activeDeviceCount = if (isStale) 0 else allowedKeys.size,
                            excludedDeviceCount = excludedCount,
                            loadedAtMs = loadedAtMs,
                            isStaleFailClosed = isStale,
                            revokedReason = revokedReason,
                            lastError = lastError
                        )
                    }
                    fetched
                } finally {
                    synchronized(stateLock) {
                        if (clearEpoch == startClearEpoch) {
                            refreshing = false
                        }
                    }
                }
            }
            updatedSnapshot?.let { snap ->
                try {
                    onUpdated?.invoke(snap)
                } catch (_e: Exception) {
                }
            }
            return result
        }
    }

    companion object {
        const val PROTOCOL_PREFIX = "TPLAN1"
        const val MAX_TIMESTAMP_SKEW_SEC = 30L
        const val MAX_CHUNK_RANGE_BYTES = 8L * 1024L * 1024L // 8 MiB per socket range read
        const val MAX_CONCURRENT_CLIENTS = 6
        const val MAX_SEEN_NONCES = 2048
        const val HEADER_READ_DEADLINE_MS = 5_000L
        const val MAX_HEADER_LINE_BYTES = 512
        const val RESPONSE_SOCKET_TIMEOUT_MS = 5_000
        const val WRITE_STALL_TIMEOUT_MS = 10_000L
        const val RATE_WINDOW_MS = 10_000L
        const val RATE_MAX_REQS_PER_IP = 120
        const val AUTH_FAIL_WINDOW_MS = 60_000L
        const val AUTH_FAIL_MAX_PER_IP = 20
        const val MAX_TRACKED_RATE_IPS = 256
        const val ALLOWLIST_TTL_MS = 60_000L
        const val ALLOWLIST_MAX_STALE_MS = 300_000L
        const val ALLOWLIST_RETRY_BACKOFF_MS = 15_000L

        private val SAFE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")
        private val SAFE_NONCE_REGEX = Regex("^[a-zA-Z0-9_-]{8,64}$")
        private val SAFE_SIG_REGEX = Regex("^[a-zA-Z0-9_-]{86}$")
        private val REVOKED_ERROR_CODES = setOf(
            "DEVICE_REVOKED",
            "DEVICE_OR_USER_REVOKED",
            "USER_REVOKED",
            "ACCOUNT_RESTRICTED",
            "GUEST_ACCESS_FORBIDDEN"
        )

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

        fun isAllowedLanPeerAddress(
            remoteAddr: InetAddress?,
            allowLoopbackForTest: Boolean = false
        ): Boolean {
            if (remoteAddr == null) return false
            if (allowLoopbackForTest && remoteAddr.isLoopbackAddress) return true
            if (remoteAddr is Inet4Address) {
                return isPrivateRfc1918Ipv4(remoteAddr.hostAddress.orEmpty())
            }
            return false
        }

        fun isValidEd25519PublicKeyB64u(pubB64u: String): Boolean {
            val clean = pubB64u.trim()
            if (clean.length != 43 || clean.contains('=')) return false
            return try {
                TeleportCryptoV2.decodeEd25519PublicKey32(clean, "device_pubkey_b64u")
                true
            } catch (_e: Exception) {
                false
            }
        }

        internal fun sanitizeAllowlistMap(raw: Map<String, String>): Map<String, String> {
            val out = LinkedHashMap<String, String>(raw.size)
            for ((devIdRaw, pubRaw) in raw) {
                val devId = devIdRaw.trim()
                val pub = pubRaw.trim()
                if (SAFE_ID_REGEX.matches(devId) && isValidEd25519PublicKeyB64u(pub)) {
                    out[devId] = pub
                }
            }
            return out
        }

        private fun isRevokedTimestampValue(raw: Any?): Boolean {
            return when (raw) {
                null -> false
                is Boolean -> raw
                is Number -> raw.toLong() != 0L
                is String -> {
                    val s = raw.trim()
                    s.isNotEmpty() &&
                        s != "0" &&
                        !s.equals("false", ignoreCase = true) &&
                        !s.equals("null", ignoreCase = true)
                }
                else -> true
            }
        }

        /**
         * Pure-Kotlin filter (mirrors Setup Studio `filter_active_lan_beam_keys`):
         * keeps strictly active, non-revoked household devices matching `expectedUserHash`
         * with valid `SAFE_ID_REGEX` device IDs and canonical 32-byte Ed25519 public keys.
         */
        fun filterActiveHouseholdDeviceKeys(
            devices: List<HouseholdDeviceRecord>,
            responseUserHash: String? = null,
            expectedUserHash: String? = null,
            localDeviceId: String? = null
        ): FilteredHouseholdAllowlist {
            val cleanExpectedUh = expectedUserHash?.trim().orEmpty()
            val cleanRespUh = responseUserHash?.trim().orEmpty()
            if (cleanExpectedUh.isNotEmpty() && cleanRespUh != cleanExpectedUh) {
                return FilteredHouseholdAllowlist(
                    activeDevicePubKeysB64u = emptyMap(),
                    excludedCount = devices.size,
                    localDeviceRevoked = false,
                    userHashMismatch = true
                )
            }
            val cleanLocalDev = localDeviceId?.trim().orEmpty()
            val allowed = LinkedHashMap<String, String>()
            var excluded = 0
            var localRevoked = false
            for (dev in devices) {
                val devId = dev.deviceId.trim()
                val rowUh = dev.userHash?.trim().orEmpty()
                if (cleanExpectedUh.isNotEmpty() && rowUh.isNotEmpty() && rowUh != cleanExpectedUh) {
                    excluded++
                    continue
                }
                val isRowRevoked = dev.isRevoked || isRevokedTimestampValue(dev.revokedAt)
                val devStatus = dev.status?.trim().orEmpty()
                val usrStatus = dev.userStatus?.trim().orEmpty()
                val isInactiveStatus =
                    (devStatus.isNotEmpty() && !devStatus.equals("active", ignoreCase = true)) ||
                        (usrStatus.isNotEmpty() && !usrStatus.equals("active", ignoreCase = true))
                if (isRowRevoked || isInactiveStatus) {
                    if (cleanLocalDev.isNotEmpty() && devId == cleanLocalDev) {
                        localRevoked = true
                    }
                    excluded++
                    continue
                }
                val pubB64u = dev.devicePubkeyB64u.trim()
                if (!SAFE_ID_REGEX.matches(devId) || !isValidEd25519PublicKeyB64u(pubB64u)) {
                    excluded++
                    continue
                }
                allowed[devId] = pubB64u
            }
            return FilteredHouseholdAllowlist(
                activeDevicePubKeysB64u = allowed,
                excludedCount = excluded,
                localDeviceRevoked = localRevoked,
                userHashMismatch = false
            )
        }

        /**
         * Parses `GET /api/v1/devices` JSON response into a fail-closed [AllowlistRefreshResult].
         */
        fun parseHouseholdDevicesJson(
            json: JSONObject,
            expectedUserHash: String?,
            localDeviceId: String? = null
        ): AllowlistRefreshResult {
            if (json.has("ok") && !json.optBoolean("ok", true)) {
                val errCode = json.optString("error", "").trim().uppercase()
                if (errCode in REVOKED_ERROR_CODES || json.optBoolean("device_revoked", false)) {
                    return AllowlistRefreshResult.Revoked(errCode.ifEmpty { "DEVICE_REVOKED" })
                }
                return AllowlistRefreshResult.TransientError(errCode.ifEmpty { "SERVER_REJECTED" })
            }
            val devicesArr = json.optJSONArray("devices")
                ?: return AllowlistRefreshResult.TransientError("DEVICES_ARRAY_MISSING")
            val responseUserHash = if (json.has("user_hash") && !json.isNull("user_hash")) {
                json.optString("user_hash", "").trim()
            } else {
                ""
            }
            val records = ArrayList<HouseholdDeviceRecord>(devicesArr.length())
            for (i in 0 until devicesArr.length()) {
                val obj = devicesArr.optJSONObject(i) ?: continue
                val revokedAtVal = if (obj.has("revoked_at") && !obj.isNull("revoked_at")) {
                    val raw = obj.opt("revoked_at")
                    if (raw === JSONObject.NULL) null else raw
                } else {
                    null
                }
                val isRevokedFlag = ((obj.has("is_revoked") && !obj.isNull("is_revoked")) &&
                    (obj.optBoolean("is_revoked", false) || obj.optInt("is_revoked", 0) != 0)) ||
                    ((obj.has("revoked_by_admin") && !obj.isNull("revoked_by_admin")) &&
                        (obj.optBoolean("revoked_by_admin", false) || obj.optInt("revoked_by_admin", 0) != 0))
                records.add(
                    HouseholdDeviceRecord(
                        deviceId = obj.optString("device_id", ""),
                        devicePubkeyB64u = obj.optString("device_pubkey_b64u", ""),
                        revokedAt = revokedAtVal,
                        isRevoked = isRevokedFlag,
                        status = if (obj.has("status") && !obj.isNull("status")) obj.optString("status", "") else null,
                        userStatus = if (obj.has("user_status") && !obj.isNull("user_status")) obj.optString("user_status", "") else null,
                        userHash = if (obj.has("user_hash") && !obj.isNull("user_hash")) obj.optString("user_hash", "") else null
                    )
                )
            }
            val filtered = filterActiveHouseholdDeviceKeys(
                devices = records,
                responseUserHash = responseUserHash,
                expectedUserHash = expectedUserHash,
                localDeviceId = localDeviceId
            )
            if (filtered.userHashMismatch) {
                return AllowlistRefreshResult.Revoked("USER_HASH_MISMATCH")
            }
            if (filtered.localDeviceRevoked) {
                return AllowlistRefreshResult.Revoked("LOCAL_DEVICE_REVOKED")
            }
            return AllowlistRefreshResult.Success(
                activeDevicePubKeysB64u = filtered.activeDevicePubKeysB64u,
                excludedCount = filtered.excludedCount
            )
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
            return verifyLanRequestHeaderWithLookup(
                headerLine = headerLine,
                lookupDevicePubKeyB64u = { allowedDevicePubKeysB64u[it] },
                seenNonces = seenNonces,
                nowSec = nowSec
            )
        }

        fun verifyLanRequestHeaderWithLookup(
            headerLine: String,
            lookupDevicePubKeyB64u: (String) -> String?,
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

            val nonceKey = "$deviceId:$nonce"
            synchronized(seenNonces) {
                val cutoff = nowSec - MAX_TIMESTAMP_SKEW_SEC * 2L
                seenNonces.entries.removeIf { it.value < cutoff }
                if (seenNonces.containsKey(nonceKey)) return null
                if (seenNonces.size >= MAX_SEEN_NONCES) return null
            }

            val pubB64u = lookupDevicePubKeyB64u(deviceId) ?: return null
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

        /**
         * Reads a single `\n`-terminated TPLAN1 header line enforcing a strict TOTAL wall-time
         * deadline across all bytes (Slowloris protection — prevents per-byte `soTimeout` resets).
         */
        internal fun readHeaderLineWithDeadline(
            socket: Socket,
            deadlineMs: Long = HEADER_READ_DEADLINE_MS,
            maxBytes: Int = MAX_HEADER_LINE_BYTES,
            nanoTimeProvider: () -> Long = { System.nanoTime() }
        ): HeaderReadResult {
            val budgetNs = TimeUnit.MILLISECONDS.toNanos(deadlineMs.coerceAtLeast(1L))
            val deadlineNs = nanoTimeProvider() + budgetNs
            val lineBuf = ByteArray(maxBytes)
            var idx = 0
            val input = try {
                BufferedInputStream(socket.getInputStream(), maxBytes.coerceAtLeast(64))
            } catch (_e: Exception) {
                return HeaderReadResult.IoError
            }
            while (true) {
                val remainingNs = deadlineNs - nanoTimeProvider()
                if (remainingNs <= 0L) {
                    return HeaderReadResult.TimedOut
                }
                if (input.available() == 0) {
                    val remainingMs = ((remainingNs + 999_999L) / 1_000_000L)
                        .coerceIn(1L, Int.MAX_VALUE.toLong())
                        .toInt()
                    try {
                        socket.soTimeout = remainingMs
                    } catch (_e: Exception) {
                        return HeaderReadResult.IoError
                    }
                }
                val b = try {
                    input.read()
                } catch (_ste: SocketTimeoutException) {
                    return HeaderReadResult.TimedOut
                } catch (_e: Exception) {
                    return HeaderReadResult.IoError
                }
                if (nanoTimeProvider() > deadlineNs) {
                    return HeaderReadResult.TimedOut
                }
                if (b < 0) {
                    return if (idx == 0) HeaderReadResult.EmptyEof else HeaderReadResult.IoError
                }
                if (b == '\n'.code) {
                    if (idx == 0) return HeaderReadResult.IoError
                    return HeaderReadResult.Line(String(lineBuf, 0, idx, Charsets.UTF_8))
                }
                if (idx >= maxBytes) {
                    return HeaderReadResult.TooLong
                }
                lineBuf[idx++] = b.toByte()
            }
        }
    }

    private val running = AtomicBoolean(false)
    private var activeSessionRunning: AtomicBoolean? = null
    private val activeClientCount = AtomicInteger(0)
    private val activeClientSockets = ConcurrentHashMap.newKeySet<Socket>()
    @Volatile
    private var activeWriteProgressMap: ConcurrentHashMap<Socket, AtomicLong>? = null
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private var refreshThread: Thread? = null
    private var writeWatchdogThread: Thread? = null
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
    private var allowlistCache: HouseholdAllowlistCache? = null

    @Volatile
    private var activeHeaderReadDeadlineMs: Long = HEADER_READ_DEADLINE_MS

    @Volatile
    private var activeWriteStallTimeoutMs: Long = WRITE_STALL_TIMEOUT_MS

    @Volatile
    var boundHost: String? = null
        private set

    @Volatile
    var boundPort: Int = 0
        private set

    fun isRunning(): Boolean = running.get()

    fun isRevokedFailClosed(): Boolean = allowlistCache?.isRevokedFailClosed() == true

    fun getAllowlistSnapshot(): AllowlistSnapshot {
        return allowlistCache?.snapshot() ?: AllowlistSnapshot(
            activeDeviceCount = 0,
            excludedDeviceCount = 0,
            loadedAtMs = 0L,
            isStaleFailClosed = true,
            revokedReason = null,
            lastError = null
        )
    }

    fun refreshAllowlistNow(): AllowlistRefreshResult {
        val cache = allowlistCache ?: return AllowlistRefreshResult.TransientError("SERVER_NOT_STARTED")
        return cache.forceRefresh()
    }

    @Synchronized
    fun start(
        noBackupFilesDir: File,
        allowedDevicePubKeysB64u: Map<String, String>,
        bindHostOverride: String? = null,
        allowlistRefreshProvider: (() -> AllowlistRefreshResult)? = null,
        refreshOnStart: Boolean = false,
        allowlistTtlMs: Long = ALLOWLIST_TTL_MS,
        allowlistMaxStaleMs: Long = ALLOWLIST_MAX_STALE_MS,
        allowlistRetryBackoffMs: Long = ALLOWLIST_RETRY_BACKOFF_MS,
        headerReadDeadlineMs: Long = HEADER_READ_DEADLINE_MS,
        writeStallTimeoutMs: Long = WRITE_STALL_TIMEOUT_MS,
        clockMs: () -> Long = { System.nanoTime() / 1_000_000L },
        onAllowlistUpdated: ((AllowlistSnapshot) -> Unit)? = null
    ): Pair<String, Int>? {
        if (running.get() && boundHost != null && boundPort > 0) {
            return boundHost!! to boundPort
        }
        val lanIp = if (bindHostOverride == "127.0.0.1") {
            "127.0.0.1"
        } else {
            findLocalLanIpv4() ?: return null
        }

        val cache = HouseholdAllowlistCache(
            initialAllowedPubKeysB64u = allowedDevicePubKeysB64u,
            refreshProvider = allowlistRefreshProvider,
            ttlMs = allowlistTtlMs.coerceAtLeast(100L),
            maxStaleMs = allowlistMaxStaleMs.coerceAtLeast(allowlistTtlMs.coerceAtLeast(100L)),
            retryBackoffMs = allowlistRetryBackoffMs.coerceAtLeast(50L),
            clockMs = clockMs,
            onUpdated = onAllowlistUpdated
        )
        if (refreshOnStart && allowlistRefreshProvider != null) {
            val initRes = cache.forceRefresh()
            if (initRes is AllowlistRefreshResult.Revoked) {
                cache.clear()
                return null
            }
            if (cache.snapshot().activeDeviceCount <= 0) {
                cache.clear()
                return null
            }
        } else if (cache.snapshot().activeDeviceCount <= 0) {
            cache.clear()
            return null
        }

        val sock = ServerSocket(0, 16, InetAddress.getByName(lanIp))
        val sessionRunning = AtomicBoolean(true)
        val sessionWriteProgress = ConcurrentHashMap<Socket, AtomicLong>()
        activeSessionRunning = sessionRunning
        activeWriteProgressMap = sessionWriteProgress
        serverSocket = sock
        allowlistCache = cache
        activeHeaderReadDeadlineMs = headerReadDeadlineMs.coerceAtLeast(100L)
        activeWriteStallTimeoutMs = writeStallTimeoutMs.coerceAtLeast(100L)
        boundHost = lanIp
        boundPort = sock.localPort
        running.set(true)

        val watchdogTimeoutNanos = activeWriteStallTimeoutMs * 1_000_000L
        val watchdogPollMs = minOf(250L, maxOf(25L, activeWriteStallTimeoutMs / 4L))
        writeWatchdogThread = Thread {
            while (sessionRunning.get()) {
                try {
                    Thread.sleep(watchdogPollMs)
                } catch (_ie: InterruptedException) {
                    if (!sessionRunning.get()) break
                }
                if (!sessionRunning.get()) break
                if (sessionWriteProgress.isEmpty()) continue
                val nowNanos = System.nanoTime()
                for ((clientSock, lastProgress) in sessionWriteProgress.entries) {
                    if ((nowNanos - lastProgress.get()) > watchdogTimeoutNanos) {
                        sessionWriteProgress.remove(clientSock, lastProgress)
                        try {
                            clientSock.close()
                        } catch (_e: Exception) {
                        }
                    }
                }
            }
        }.apply {
            isDaemon = true
            name = "TelePortLanP2pWriteWatchdog"
            start()
        }

        if (allowlistRefreshProvider != null) {
            val sleepMs = allowlistTtlMs.coerceAtLeast(250L)
            refreshThread = Thread {
                while (sessionRunning.get()) {
                    try {
                        Thread.sleep(sleepMs)
                    } catch (_ie: InterruptedException) {
                        if (!sessionRunning.get()) break
                    }
                    if (!sessionRunning.get()) break
                    try {
                        val refreshed = cache.forceRefresh()
                        if (refreshed is AllowlistRefreshResult.Revoked ||
                            (refreshed is AllowlistRefreshResult.Success &&
                                (refreshed.activeDevicePubKeysB64u.isEmpty() ||
                                    cache.snapshot().activeDeviceCount <= 0))
                        ) {
                            closeAllActiveClientSockets()
                            break
                        }
                    } catch (_e: Exception) {
                    }
                }
            }.apply {
                isDaemon = true
                name = "TelePortLanP2pAllowlistRefresh"
                start()
            }
        }

        acceptThread = Thread {
            while (sessionRunning.get() && !sock.isClosed) {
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
                                handleClientSocket(client, noBackupFilesDir, cache, sessionWriteProgress)
                            } catch (_io: IOException) {
                                // Peer disconnected, timed out, or closed by write-stall watchdog
                            } finally {
                                activeClientCount.decrementAndGet()
                            }
                        }
                    } catch (_rejected: Exception) {
                        activeClientCount.decrementAndGet()
                        try { client.close() } catch (_e: Exception) {}
                    }
                } catch (_e: Exception) {
                    if (!sessionRunning.get()) break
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
        activeSessionRunning?.set(false)
        activeSessionRunning = null
        try {
            refreshThread?.interrupt()
        } catch (_e: Exception) {
        }
        refreshThread = null
        try {
            writeWatchdogThread?.interrupt()
            if (writeWatchdogThread !== Thread.currentThread()) {
                writeWatchdogThread?.join(200L)
            }
        } catch (_e: Exception) {
        }
        writeWatchdogThread = null
        activeWriteProgressMap?.clear()
        activeWriteProgressMap = null
        try {
            serverSocket?.close()
        } catch (_e: Exception) {
        }
        serverSocket = null
        boundPort = 0
        boundHost = null
        closeAllActiveClientSockets()
        allowlistCache?.clear()
        allowlistCache = null
        seenNonces.clear()
        rateLimiter.clear()
    }

    private fun closeAllActiveClientSockets() {
        for (client in activeClientSockets) {
            try {
                client.close()
            } catch (_e: Exception) {
            }
        }
        activeClientSockets.clear()
    }

    private fun handleClientSocket(
        socket: Socket,
        noBackupFilesDir: File,
        cache: HouseholdAllowlistCache,
        sessionWriteProgress: ConcurrentHashMap<Socket, AtomicLong>
    ) {
        activeClientSockets.add(socket)
        try {
            socket.use { s ->
            val remoteAddr = s.inetAddress
            val allowLoopback = boundHost == "127.0.0.1"
            if (!isAllowedLanPeerAddress(remoteAddr, allowLoopbackForTest = allowLoopback)) return
            val remoteIp = remoteAddr?.hostAddress.orEmpty()
            if (!rateLimiter.allowConnection(remoteIp)) return

            val headerLine = when (val hdr = readHeaderLineWithDeadline(s, activeHeaderReadDeadlineMs, MAX_HEADER_LINE_BYTES)) {
                is HeaderReadResult.Line -> hdr.text
                HeaderReadResult.EmptyEof -> return
                HeaderReadResult.TimedOut,
                HeaderReadResult.TooLong,
                HeaderReadResult.IoError -> {
                    rateLimiter.recordAuthFailure(remoteIp)
                    return
                }
            }

            val req = verifyLanRequestHeaderWithLookup(
                headerLine = headerLine,
                lookupDevicePubKeyB64u = { devId -> cache.lookupAllowedPublicKey(devId) },
                seenNonces = seenNonces
            )
            if (req == null) {
                rateLimiter.recordAuthFailure(remoteIp)
                return
            }

            val file = try {
                OfflineVaultManager.resolveEncryptedChunkFile(noBackupFilesDir, req.sourceId, req.chunkIndex)
            } catch (_e: Exception) {
                return
            }
            if (!file.isFile || req.offset >= file.length()) return
            val toSend = minOf(req.length, file.length() - req.offset)
            if (toSend <= 0L) return

            s.soTimeout = RESPONSE_SOCKET_TIMEOUT_MS
            val writeProgressNanos = AtomicLong(System.nanoTime())
            sessionWriteProgress[s] = writeProgressNanos
            try {
                val out = BufferedOutputStream(s.getOutputStream())
                writeProgressNanos.set(System.nanoTime())
                out.write("OK $toSend\n".toByteArray(Charsets.UTF_8))
                writeProgressNanos.set(System.nanoTime())
                val copyBuf = ByteArray(65536)
                var remaining = toSend
                RandomAccessFile(file, "r").use { raf ->
                    raf.seek(req.offset)
                    while (remaining > 0L) {
                        val want = minOf(copyBuf.size.toLong(), remaining).toInt()
                        val n = raf.read(copyBuf, 0, want)
                        if (n <= 0) break
                        writeProgressNanos.set(System.nanoTime())
                        out.write(copyBuf, 0, n)
                        writeProgressNanos.set(System.nanoTime())
                        remaining -= n.toLong()
                    }
                }
                writeProgressNanos.set(System.nanoTime())
                out.flush()
                writeProgressNanos.set(System.nanoTime())
            } catch (_io: IOException) {
                // Socket closed by peer or write-stall watchdog; clean shutdown without crashing process
            } finally {
                sessionWriteProgress.remove(s, writeProgressNanos)
            }
        }
        } finally {
            sessionWriteProgress.remove(socket)
            activeClientSockets.remove(socket)
        }
    }
}
