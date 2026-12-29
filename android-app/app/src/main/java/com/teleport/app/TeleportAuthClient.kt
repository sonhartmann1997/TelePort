package com.teleport.app

import android.content.Context
import android.net.Uri
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.Arrays
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Teleport V1 – TV/APK Authentication, 2-Step-SAS-Pairing, Clock-Offset & Key-Refresh Client.
 *
 * Implements:
 * 1. Fire OS 6/7 TLS trust anchor bridge (System CAs + embedded ISRG Root X1 & GTS Root R1 in `res/raw/`).
 * 2. Clock offset calculation (`GET /health` -> `serverTimeOffsetMs = server_time_ms - System.currentTimeMillis()`)
 *    before the first signed API call, with 1x automatic clock re-sync + retry on HTTP 401.
 * 3. Full 2-Step-SAS-Pairing (`/api/v1/pairing/start` -> `/api/v1/pairing/poll` showing exact 5-char SAS
 *    on `sas_ready` -> unwrapping `wrapped_app_keys` with `key_slot = String(kv)` and `wrapped_user_key_b64u`
 *    with `key_slot = "user"` using `user_hash` from the `/poll` response on `approved`).
 * 4. Ed25519 Challenge-Response (`/api/v1/auth/apk/challenge` -> `/api/v1/auth/apk/verify` signing
 *    `"TELEPORT_V1_APK_AUTH:" + challenge_token`).
 * 5. Automatic key envelope refresh on HTTP `409 KEY_VERSION_STALE` + TOFU vault config pinning
 *    (`GET /api/tma/vault/config`).
 */
class TeleportAuthClient(
    context: Context,
    val keystoreVault: TeleportKeystoreVault = TeleportKeystoreVault(context)
) {

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        const val MAX_API_RESPONSE_BYTES = 4 * 1024 * 1024 // 4 MB hard cap to prevent Fire TV OOM

        fun readBoundedResponseBody(
            body: ResponseBody?,
            maxBytes: Int = MAX_API_RESPONSE_BYTES
        ): String {
            if (body == null) return ""
            val declaredLen = body.contentLength()
            if (declaredLen > maxBytes.toLong()) {
                throw IOException("HTTP-Antwort überschreitet das Limit von $maxBytes Bytes (Content-Length=$declaredLen).")
            }
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            body.byteStream().use { input ->
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > maxBytes) {
                        throw IOException("HTTP-Antwort überschreitet das Limit von $maxBytes Bytes.")
                    }
                    out.write(buf, 0, read)
                }
            }
            return out.toString(Charsets.UTF_8.name())
        }

        /**
         * Builds an SSLSocketFactory + composite X509TrustManager that trusts both the device's
         * system CAs AND the embedded ISRG Root X1 & GTS Root R1 PEM certificates in `res/raw/`.
         * Essential for Fire OS 6 (Android 7.1) and Fire OS 7 (Android 9) connecting to Cloudflare/Let's Encrypt.
         */
        fun buildFireOsTlsPair(context: Context): Pair<SSLSocketFactory, X509TrustManager> {
            val defaultTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(null as KeyStore?)
            }
            val systemTm = defaultTmf.trustManagers.filterIsInstance<X509TrustManager>().first()

            val cf = CertificateFactory.getInstance("X.509")
            val embeddedKeyStore = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
                load(null, null)
            }
            listOf(
                "isrg_root_x1" to R.raw.isrg_root_x1,
                "isrg_root_x2" to R.raw.isrg_root_x2,
                "gts_root_r1" to R.raw.gts_root_r1,
                "gts_root_r4" to R.raw.gts_root_r4
            ).forEach { (alias, resId) ->
                context.resources.openRawResource(resId).use { stream ->
                    val cert = cf.generateCertificate(stream) as X509Certificate
                    embeddedKeyStore.setCertificateEntry(alias, cert)
                }
            }

            // Merge system roots + embedded roots into a unified KeyStore so intermediary chains
            // anchored at ISRG Root X1 or GTS Root R1 validate cleanly on API 24+.
            for ((idx, cert) in systemTm.acceptedIssuers.withIndex()) {
                embeddedKeyStore.setCertificateEntry("sys_$idx", cert)
            }
            val mergedTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(embeddedKeyStore)
            }
            val mergedTm = mergedTmf.trustManagers.filterIsInstance<X509TrustManager>().first()

            val compositeTrustManager = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    systemTm.checkClientTrusted(chain, authType)
                }

                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    try {
                        systemTm.checkServerTrusted(chain, authType)
                    } catch (_sysErr: CertificateException) {
                        mergedTm.checkServerTrusted(chain, authType)
                    }
                }

                override fun getAcceptedIssuers(): Array<X509Certificate> {
                    return mergedTm.acceptedIssuers
                }
            }

            val sslContext = SSLContext.getInstance("TLS")
            sslContext.init(null, arrayOf<TrustManager>(compositeTrustManager), null)
            return Pair(sslContext.socketFactory, compositeTrustManager)
        }

        /**
         * Returns true if `addr` resolves to any non-public address space (loopback, link-local,
         * RFC1918 private, CGNAT 100.64.0.0/10, IPv6 ULA fc00::/7, multicast, reserved, or IPv4-mapped non-public).
         */
        fun isNonPublicIpAddress(addr: InetAddress): Boolean {
            if (addr.isAnyLocalAddress ||
                addr.isLoopbackAddress ||
                addr.isLinkLocalAddress ||
                addr.isSiteLocalAddress ||
                addr.isMulticastAddress
            ) {
                return true
            }
            val raw = addr.address
            if (addr is Inet4Address && raw.size == 4) {
                return isNonPublicIpv4Bytes(raw, 0)
            }
            if (addr is Inet6Address && raw.size == 16) {
                val b0 = raw[0].toInt() and 0xFF
                // Unique Local Addresses (fc00::/7)
                if ((b0 and 0xFE) == 0xFC) return true
                // Link-local fe80::/10 (defense-in-depth)
                if (b0 == 0xFE && ((raw[1].toInt() and 0xC0) == 0x80)) return true
                // IPv4-mapped IPv6 (::ffff:0:0/96)
                var isIpv4Mapped = true
                for (i in 0 until 10) {
                    if (raw[i] != 0.toByte()) {
                        isIpv4Mapped = false
                        break
                    }
                }
                if (isIpv4Mapped && (raw[10].toInt() and 0xFF) == 0xFF && (raw[11].toInt() and 0xFF) == 0xFF) {
                    return isNonPublicIpv4Bytes(raw, 12)
                }
            }
            return false
        }

        private fun isNonPublicIpv4Bytes(bytes: ByteArray, offset: Int): Boolean {
            val a = bytes[offset].toInt() and 0xFF
            val b = bytes[offset + 1].toInt() and 0xFF
            val c = bytes[offset + 2].toInt() and 0xFF
            return when {
                a == 0 -> true // 0.0.0.0/8
                a == 10 -> true // 10.0.0.0/8
                a == 100 && b in 64..127 -> true // 100.64.0.0/10 (CGNAT)
                a == 127 -> true // 127.0.0.0/8
                a == 169 && b == 254 -> true // 169.254.0.0/16 (Link-Local / Cloud Metadata)
                a == 172 && b in 16..31 -> true // 172.16.0.0/12
                a == 192 && b == 0 && c == 0 -> true // 192.0.0.0/24
                a == 192 && b == 0 && c == 2 -> true // 192.0.2.0/24 (TEST-NET-1)
                a == 192 && b == 168 -> true // 192.168.0.0/16
                a == 198 && b in 18..19 -> true // 198.18.0.0/15 (Benchmark)
                a == 198 && b == 51 && c == 100 -> true // 198.51.100.0/24
                a == 203 && b == 0 && c == 113 -> true // 203.0.113.0/24
                a >= 224 -> true // Multicast / Reserved / Broadcast
                else -> false
            }
        }

        /**
         * OkHttp DNS resolver that rejects any hostname resolving to loopback, private, link-local,
         * CGNAT, or ULA IP addresses (prevents DNS rebinding to internal/local network endpoints).
         */
        val PublicOnlyDns: Dns = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                val resolved = Dns.SYSTEM.lookup(hostname)
                if (resolved.isEmpty()) {
                    throw UnknownHostException("DNS lookup returned no addresses for $hostname")
                }
                val publicAddresses = resolved.filterNot { isNonPublicIpAddress(it) }
                if (publicAddresses.isEmpty()) {
                    throw UnknownHostException("Blocked non-public resolved IP address for $hostname")
                }
                return publicAddresses
            }
        }

        fun buildOkHttpClient(context: Context): OkHttpClient {
            val builder = OkHttpClient.Builder()
                .dns(PublicOnlyDns)
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .writeTimeout(15, TimeUnit.SECONDS)
                .followRedirects(false)
                .followSslRedirects(false)
            try {
                val (sslSocketFactory, trustManager) = buildFireOsTlsPair(context.applicationContext)
                builder.sslSocketFactory(sslSocketFactory, trustManager)
            } catch (_e: Exception) {
                // Fallback to platform default if resource stream is unavailable in unit test environment
            }
            return builder.build()
        }

        private val globalServerTimeOffsetMs = AtomicLong(0L)
        private val globalHasSyncedClock = AtomicBoolean(false)

        /**
         * Updates the shared clock-offset store from `GET <origin>/health` (`server_time_ms`).
         * Invoked directly by `ServerConfigStore.testServerReachability` as well as `syncServerClockOffset`.
         */
        fun recordServerTimeMs(serverTimeMs: Long, localNowMs: Long = System.currentTimeMillis()): Long {
            if (serverTimeMs <= 0L) return globalServerTimeOffsetMs.get()
            val offset = serverTimeMs - localNowMs
            globalServerTimeOffsetMs.set(offset)
            globalHasSyncedClock.set(true)
            return offset
        }

        fun getGlobalServerTimeOffsetMs(): Long = globalServerTimeOffsetMs.get()

        fun hasGlobalSyncedClock(): Boolean = globalHasSyncedClock.get()

        internal fun buildWorkerApiException(resp: ApiResponse): TeleportWorkerApiException {
            val code = TeleportErrorTranslator.extractErrorCode(resp.bodyText, resp.json)
            val botUser = TeleportErrorTranslator.extractBotUsername(resp.bodyText, resp.json)
            val retryAfterMs = resp.json?.optLong("retry_after_ms", 0L)?.takeIf { it > 0L }
            return TeleportWorkerApiException(
                statusCode = resp.statusCode,
                errorCode = code,
                rawBody = resp.bodyText,
                botUsername = botUser,
                retryAfterMs = retryAfterMs
            )
        }

        /**
         * Runs a PoW-protected Worker request and automatically performs 1x silent PoW refresh
         * + retry whenever the Worker responds with `POW_EXPIRED`.
         */
        internal suspend fun executeWithSilentPowRetry(
            fetchAndSolvePow: suspend () -> Pair<String, String>,
            submitWithPow: suspend (powChallenge: String, powNonce: String) -> ApiResponse
        ): ApiResponse {
            val (firstChallenge, firstNonce) = fetchAndSolvePow()
            val firstResp = submitWithPow(firstChallenge, firstNonce)
            if (!firstResp.isSuccessful &&
                TeleportErrorTranslator.isPowExpired(firstResp.statusCode, firstResp.bodyText, firstResp.json)
            ) {
                val (freshChallenge, freshNonce) = fetchAndSolvePow()
                return submitWithPow(freshChallenge, freshNonce)
            }
            return firstResp
        }

        internal fun isDeviceIdConflictError(statusCode: Int, json: JSONObject?): Boolean {
            if (statusCode != 409) return false
            val code = json?.optString("error", "")?.trim()?.uppercase(java.util.Locale.ROOT).orEmpty()
            return code == "DEVICE_ID_CONFLICT"
        }

        /**
         * Determines whether a first-attempt onboarding call should automatically rotate ONLY the
         * device identity (preserving `localDbKey`, TOFU pin, and BYO credentials) and retry once.
         * Triggers on `409 DEVICE_ID_CONFLICT` or `403 DEVICE_REVOKED` / `DEVICE_ID_ALREADY_REVOKED`,
         * NEVER on user-level revocations (`USER_REVOKED`, `USER_REVOKED_OR_INACTIVE`) or attempt > 0.
         */
        internal fun shouldAutoRotateOnDeviceError(
            attempt: Int,
            statusCode: Int,
            json: JSONObject?
        ): Boolean {
            if (attempt != 0) return false
            val code = json?.optString("error", "")?.trim()?.uppercase(java.util.Locale.ROOT).orEmpty()
            if (code == "USER_REVOKED" || code == "USER_REVOKED_OR_INACTIVE" || code == "GUEST_PASS_OWNER_REVOKED") {
                return false
            }
            if (statusCode == 409 && code == "DEVICE_ID_CONFLICT") return true
            if (statusCode == 403 && (
                    json?.optBoolean("device_revoked", false) == true ||
                    code == "DEVICE_ID_ALREADY_REVOKED" ||
                    code == "DEVICE_REVOKED"
                )
            ) {
                return true
            }
            return false
        }

        /**
         * Backwards-compatible 2-arg overload used when no local `br_` account conflict guard is active.
         */
        internal suspend fun executeWithDeviceRevokedAutoRotation(
            rotateDeviceIdentityOnly: suspend () -> Unit,
            executeAttempt: suspend (attempt: Int) -> ApiResponse
        ): ApiResponse {
            return executeWithDeviceRevokedAutoRotation(
                hasActiveLocalBrAccount = { false },
                existingAccountUserHash = { "" },
                allowReplaceExistingAccount = false,
                rotateDeviceIdentityOnly = rotateDeviceIdentityOnly,
                executeAttempt = executeAttempt
            )
        }

        /**
         * Runs an onboarding request (`openLivePairingTicket`, `redeemWelcomeInvite`, `redeemClubCard`)
         * and performs at most 1x automatic device-identity rotation + retry when the server rejects
         * the stale device ID with `DEVICE_REVOKED`, `DEVICE_ID_ALREADY_REVOKED`, or `DEVICE_ID_CONFLICT`.
         *
         * On `409 DEVICE_ID_CONFLICT`, if a live local `br_` account with active keys already exists
         * and `allowReplaceExistingAccount` is false, refuses silent auto-rotation and throws
         * [ExistingBrAccountReplaceConfirmationRequiredException] so the UI asks the user first.
         */
        internal suspend fun executeWithDeviceRevokedAutoRotation(
            hasActiveLocalBrAccount: () -> Boolean,
            existingAccountUserHash: () -> String,
            allowReplaceExistingAccount: Boolean,
            rotateDeviceIdentityOnly: suspend () -> Unit,
            executeAttempt: suspend (attempt: Int) -> ApiResponse
        ): ApiResponse {
            for (attempt in 0..1) {
                val resp = executeAttempt(attempt)
                if (attempt == 0 && isDeviceIdConflictError(resp.statusCode, resp.json)) {
                    if (hasActiveLocalBrAccount() && !allowReplaceExistingAccount) {
                        throw ExistingBrAccountReplaceConfirmationRequiredException(
                            existingUserHash = existingAccountUserHash()
                        )
                    }
                }
                if (shouldAutoRotateOnDeviceError(attempt, resp.statusCode, resp.json)) {
                    rotateDeviceIdentityOnly()
                    continue
                }
                return resp
            }
            throw IOException("Geräte-Identität konnte nach automatischer Rotation nicht erneuert werden.")
        }
    }

    data class PairingStartResponse(
        val pairingCode: String,
        val deviceId: String,
        val expiresAt: Long,
        val ttlSeconds: Int,
        val qrUri: String = ""
    )

    data class PairingLookupResult(
        val pairingCode: String,
        val deviceId: String,
        val platform: String,
        val deviceName: String,
        val devicePubkeyB64u: String,
        val deviceEncPubKeyB64u: String,
        val sasCode: String,
        val expiresAt: Long
    )

    sealed class PairingPollState {
        data class Pending(val expiresAt: Long) : PairingPollState()
        data class SasReady(
            val sasCode: String,
            val phoneEncPubKeyB64u: String,
            val expiresAt: Long
        ) : PairingPollState()
        data class Approved(
            val userHash: String,
            val deviceId: String,
            val currentKeyVersion: Int,
            val sessionToken: String,
            val unwrappedAppKeyVersions: Set<Int>,
            val byoCredentialsImported: Boolean = false
        ) : PairingPollState()
        object Expired : PairingPollState()
    }

    data class ApkAuthVerifyResult(
        val sessionToken: String,
        val userHash: String,
        val currentKeyVersion: Int
    )

    data class ApiResponse(
        val statusCode: Int,
        val bodyText: String,
        val json: JSONObject?
    ) {
        val isSuccessful: Boolean get() = statusCode in 200..299
    }

    private val appContext = context.applicationContext
    val httpClient: OkHttpClient = buildOkHttpClient(appContext)

    fun getAppContext(): Context = appContext
    private val serverTimeOffsetMs = AtomicLong(globalServerTimeOffsetMs.get())
    private val hasSyncedClock = AtomicBoolean(globalHasSyncedClock.get())

    fun getServerTimeOffsetMs(): Long {
        if (globalHasSyncedClock.get()) {
            serverTimeOffsetMs.set(globalServerTimeOffsetMs.get())
            hasSyncedClock.set(true)
        }
        return serverTimeOffsetMs.get()
    }

    fun updateClockOffsetFromServerTime(serverTimeMs: Long, localNowMs: Long = System.currentTimeMillis()): Long {
        val offset = recordServerTimeMs(serverTimeMs, localNowMs)
        serverTimeOffsetMs.set(offset)
        hasSyncedClock.set(true)
        return offset
    }

    fun adjustedCurrentTimeMillis(): Long = System.currentTimeMillis() + getServerTimeOffsetMs()

    /**
     * Parses an HTTP `Date` header (RFC 1123 / IMF-fixdate) and updates the server clock-skew offset.
     */
    fun recordServerDateHeader(dateHeader: String?) {
        val raw = dateHeader?.trim().orEmpty()
        if (raw.isEmpty()) return
        try {
            val sdf = java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", java.util.Locale.US).apply {
                timeZone = java.util.TimeZone.getTimeZone("GMT")
            }
            val parsedMs = sdf.parse(raw)?.time ?: 0L
            if (parsedMs > 0L) {
                updateClockOffsetFromServerTime(parsedMs)
            }
        } catch (_e: Exception) {
            // Ignore malformed Date headers
        }
    }

    private fun resolveOriginOrThrow(explicitServerUrl: String? = null): String {
        val raw = explicitServerUrl ?: ServerConfigStore.getActiveUrl(appContext)
        return ServerConfigStore.extractOrigin(raw)
            ?: throw IllegalStateException("Keine gültige HTTPS-Server-URL konfiguriert.")
    }

    private fun contractPlatformValue(): String {
        val detected = ServerConfigStore.detectDevicePlatform(appContext)
        return if (ServerConfigStore.isTvPlatform(detected)) "android_tv" else "android_mobile"
    }

    private fun defaultDeviceName(): String {
        val manufacturer = (Build.MANUFACTURER ?: "").trim()
        val model = (Build.MODEL ?: "").trim()
        val combined = "$manufacturer $model".trim()
        return combined.ifEmpty { "Teleport Android Device" }.take(64)
    }

    // =========================================================================
    // 1. Server Clock-Offset Sync (`GET /health`)
    // =========================================================================

    /**
     * Fetches `GET /health` and computes:
     * `serverTimeOffsetMs = server_time_ms - System.currentTimeMillis()`
     */
    suspend fun syncServerClockOffset(
        serverUrl: String? = null,
        force: Boolean = false
    ): Long = withContext(Dispatchers.IO) {
        if ((hasSyncedClock.get() || globalHasSyncedClock.get()) && !force) {
            return@withContext getServerTimeOffsetMs()
        }
        val origin = resolveOriginOrThrow(serverUrl)
        val request = Request.Builder()
            .url("$origin/health")
            .get()
            .header("Accept", "application/json")
            .build()

        val rawResp = executeCancellableCall(request)
        val localNowMs = System.currentTimeMillis()
        val bodyStr = rawResp.bodyText
        if (!rawResp.isSuccessful) {
            throw IOException("GET /health fehlgeschlagen (HTTP ${rawResp.statusCode})")
        }
        val json = JSONObject(bodyStr)
        val serverTimeMs = json.optLong("server_time_ms", 0L)
        if (serverTimeMs <= 0L) {
            throw IOException("GET /health lieferte kein gültiges server_time_ms")
        }
        updateClockOffsetFromServerTime(serverTimeMs, localNowMs)
    }

    // =========================================================================
    // 2. 2-Step-SAS-Pairing Client (`/api/v1/pairing/start` -> `/api/v1/pairing/poll`)
    // =========================================================================

    /**
     * Step 1 of 2-Step-SAS-Pairing (`POST /api/v1/pairing/start`).
     * Ensures clock offset is synced, signs `"TP_ENC_BIND:" + device_id + ":" + device_enc_pub_key`
     * with the device's Ed25519 key, and registers a short-lived pairing session.
     */
    private fun zeroizeIdentityKeys(identity: TeleportKeystoreVault.DeviceIdentity) {
        Arrays.fill(identity.ed25519PrivateKey, 0.toByte())
        Arrays.fill(identity.x25519PrivateKey, 0.toByte())
    }

    private fun hasLeadingZeroBits(digest: ByteArray, bits: Int): Boolean {
        val fullBytes = bits / 8
        val remBits = bits % 8
        for (i in 0 until fullBytes) {
            if (digest[i] != 0.toByte()) return false
        }
        if (remBits > 0) {
            val mask = (0xFF shl (8 - remBits)) and 0xFF
            if ((digest[fullBytes].toInt() and mask) != 0) return false
        }
        return true
    }

    private fun solvePairingPow(powChallenge: String, difficulty: Int): String {
        require(difficulty in 1..24) { "Invalid PoW difficulty: $difficulty" }
        val prefix = "tp-v2-pow:$powChallenge:"
        var nonce = 0L
        while (nonce < 5_000_000L) {
            val nonceStr = nonce.toString(36)
            val digest = TeleportCrypto.sha256((prefix + nonceStr).toByteArray(Charsets.UTF_8))
            if (hasLeadingZeroBits(digest, difficulty)) {
                return nonceStr
            }
            nonce++
        }
        throw IOException("PoW-Challenge konnte nicht innerhalb des Limits gelöst werden.")
    }

    private suspend fun fetchAndSolvePairingPow(origin: String): Pair<String, String> {
        val powResp = executeRawRequest(
            method = "GET",
            url = "$origin/api/v1/pairing/pow",
            payload = null,
            bearerToken = null
        )
        if (!powResp.isSuccessful || powResp.json == null) {
            throw buildWorkerApiException(powResp)
        }
        val powChallenge = powResp.json.getString("pow_challenge").trim()
        val powDifficulty = powResp.json.optInt("difficulty", 12)
        val powNonce = solvePairingPow(powChallenge, powDifficulty)
        return Pair(powChallenge, powNonce)
    }

    /**
     * Step 1 of V1.4-Final 2-Step-SAS-Pairing:
     * 1. Generates fresh 32B `pair_psk` and persists atomically in `TeleportKeystoreVault` BEFORE `/start`.
     * 2. Fetches `GET /api/v1/pairing/pow`, solves SHA-256 PoW, and calls `POST /api/v1/pairing/start`.
     *    On `POW_EXPIRED`, automatically fetches a fresh PoW once silently and retries `/start`.
     * 3. Returns QR URI with `pair_psk` & QR fingerprint strictly inside `#fragment` (never query string).
     */
    suspend fun startPairing(
        deviceName: String = defaultDeviceName(),
        serverUrl: String? = null
    ): PairingStartResponse = withContext(Dispatchers.IO) {
        syncServerClockOffset(serverUrl = serverUrl, force = false)
        val origin = resolveOriginOrThrow(serverUrl)
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        var pairPsk: ByteArray? = null
        try {
            // 1. Generate fresh 32-byte pair_psk and persist locally BEFORE /pairing/start
            pairPsk = TeleportCrypto.randomBytes(TeleportCrypto.KEY_BYTES_256)
            keystoreVault.savePendingPairPsk(pairPsk)

            val encKeySigB64u = TeleportCrypto.signDeviceEncKeyBinding(
                ed25519PrivateKey32 = identity.ed25519PrivateKey,
                deviceId = identity.deviceId,
                encPubKeyB64u = identity.deviceEncPubKeyB64u
            )
            val resolvedDeviceName = deviceName.trim().ifEmpty { defaultDeviceName() }
            val platformVal = contractPlatformValue()

            // 2. Fetch/solve PoW and submit /pairing/start with automatic 1x silent retry on POW_EXPIRED
            val resp = try {
                executeWithSilentPowRetry(
                    fetchAndSolvePow = { fetchAndSolvePairingPow(origin) },
                    submitWithPow = { powChallenge, powNonce ->
                        val reqJson = JSONObject().apply {
                            put("device_id", identity.deviceId)
                            put("platform", platformVal)
                            put("device_name", resolvedDeviceName)
                            put("device_pubkey_b64u", identity.devicePubkeyB64u)
                            put("device_enc_pub_key", identity.deviceEncPubKeyB64u)
                            put("enc_key_sig_b64u", encKeySigB64u)
                            put("pow_challenge", powChallenge)
                            put("pow_nonce", powNonce)
                        }
                        executeJsonPostWithClockRetry(
                            url = "$origin/api/v1/pairing/start",
                            payload = reqJson,
                            bearerToken = null,
                            serverUrl = serverUrl
                        )
                    }
                )
            } catch (cancelErr: kotlinx.coroutines.CancellationException) {
                pairPsk?.let { keystoreVault.clearPendingPairPskIfMatches(it) }
                throw cancelErr
            } catch (err: Exception) {
                pairPsk?.let { keystoreVault.clearPendingPairPskIfMatches(it) }
                throw err
            }

            if (!resp.isSuccessful || resp.json == null) {
                pairPsk?.let { keystoreVault.clearPendingPairPskIfMatches(it) }
                throw buildWorkerApiException(resp)
            }
            val pairingCode = resp.json.getString("pairing_code").trim().uppercase()
            val expiresAt = resp.json.optLong("expires_at", adjustedCurrentTimeMillis() + 120_000L)
            val ttlSeconds = resp.json.optInt("ttl_seconds", 120)
            val fpHex = TeleportCrypto.computePairingQrFingerprintHex(
                deviceEd25519Pub32 = identity.ed25519PublicKey,
                deviceX25519Pub32 = identity.x25519PublicKey
            )
            // Contract §5.3 #2: pair_psk STRICTLY in #fragment (never query string or server)
            val qrUri = "$origin/app#c=${Uri.encode(pairingCode)}&p=${TeleportCrypto.encodeBase64Url(pairPsk)}&d=${Uri.encode(identity.deviceId)}&h=$fpHex"
            PairingStartResponse(
                pairingCode = pairingCode,
                deviceId = identity.deviceId,
                expiresAt = expiresAt,
                ttlSeconds = ttlSeconds,
                qrUri = qrUri
            )
        } finally {
            pairPsk?.let { Arrays.fill(it, 0.toByte()) }
            zeroizeIdentityKeys(identity)
        }
    }

    /**
     * Step 2 of V1.4-Final 2-Step-SAS-Pairing (`POST /api/v1/pairing/poll`).
     * - Sends `timestamp` + `device_poll_sig_b64u` (`TP_PAIR_POLL:<code >:<device_id>:<timestamp>`).
     * - On `sas_ready`: computes V2 SAS bound to `pair_psk` (falls back to legacy V1 only if no `pair_psk`).
     * - On `approved`: unwraps `0x02` (`pairing_wrapped_user_key_b64u` under `pair_psk`, `wrapped_app_keys_b64u`
     *   under derived `tv_device_psk`, with dual `0x01` read compat), persists atomically & deletes `pair_psk`,
     *   NEVER trusts any `session_token` from `/poll`, and obtains `session_token` EXCLUSIVELY via `/auth/apk/verify`.
     */
    suspend fun pollPairing(
        pairingCode: String,
        serverUrl: String? = null
    ): PairingPollState = withContext(Dispatchers.IO) {
        syncServerClockOffset(serverUrl = serverUrl, force = false)
        val origin = resolveOriginOrThrow(serverUrl)
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        val pollSessionPairPsk = keystoreVault.getPendingPairPsk()
        try {
            val cleanCode = pairingCode.trim().uppercase()

            val buildPollPayload: () -> JSONObject = {
                val timestamp = adjustedCurrentTimeMillis()
                val devicePollSigB64u = TeleportCrypto.signEd25519B64u(
                    privateKey32 = identity.ed25519PrivateKey,
                    message = "TP_PAIR_POLL:$cleanCode:${identity.deviceId}:$timestamp".toByteArray(Charsets.UTF_8)
                )
                JSONObject().apply {
                    put("pairing_code", cleanCode)
                    put("device_id", identity.deviceId)
                    put("timestamp", timestamp)
                    put("device_poll_sig_b64u", devicePollSigB64u)
                }
            }

            val resp = executeJsonPostWithClockRetry(
                url = "$origin/api/v1/pairing/poll",
                payloadBuilder = buildPollPayload,
                bearerToken = null,
                serverUrl = serverUrl
            )

            if (resp.statusCode == 404 || resp.statusCode == 410) {
                pollSessionPairPsk?.let { keystoreVault.clearPendingPairPskIfMatches(it) }
                return@withContext PairingPollState.Expired
            }
            if (!resp.isSuccessful || resp.json == null) {
                throw buildWorkerApiException(resp)
            }

            val json = resp.json
            val status = json.optString("status", "pending").lowercase()
            val expiresAt = json.optLong("expires_at", 0L)

            when (status) {
                "pending" -> PairingPollState.Pending(expiresAt = expiresAt)

                "sas_ready" -> {
                    val phoneEncPubB64u = json.getString("phone_enc_pub_key").trim()
                    val phoneEncPubBytes = TeleportCrypto.decodeBase64Url(phoneEncPubB64u)
                    val pairPsk = pollSessionPairPsk?.copyOf() ?: keystoreVault.getPendingPairPsk()
                    val sasCode = try {
                        if (pairPsk == null || pairPsk.size != TeleportCrypto.KEY_BYTES_256) {
                            throw SecurityException("PAIR_PSK_MISSING_FOR_SAS_V2")
                        }
                        TeleportCrypto.computeSasCodeV2(
                            myEncPrivateKey32 = identity.x25519PrivateKey,
                            peerEncPublicKey32 = phoneEncPubBytes,
                            pairPsk32 = pairPsk,
                            pairingCode = cleanCode,
                            deviceEncPubB64u = identity.deviceEncPubKeyB64u,
                            phoneEncPubB64u = phoneEncPubB64u
                        )
                    } finally {
                        pairPsk?.let { Arrays.fill(it, 0.toByte()) }
                    }
                    PairingPollState.SasReady(
                        sasCode = sasCode,
                        phoneEncPubKeyB64u = phoneEncPubB64u,
                        expiresAt = expiresAt
                    )
                }

                "approved" -> {
                    val userHash = json.getString("user_hash").trim()
                    val responseDeviceId = json.optString("device_id", identity.deviceId).ifBlank { identity.deviceId }
                    require(responseDeviceId == identity.deviceId) {
                        "Device-ID mismatch in pairing poll response ($responseDeviceId != ${identity.deviceId})"
                    }
                    val currentKeyVersion = json.optInt("current_key_version", 1)
                    val pairingWrappedUserKey = json.optString("pairing_wrapped_user_key_b64u", "").trim()
                    if (pairingWrappedUserKey.isEmpty()) {
                        throw SecurityException("PAIRING_V2_ENVELOPE_REQUIRED")
                    }

                    val pairPsk = pollSessionPairPsk?.copyOf() ?: keystoreVault.getPendingPairPsk()
                    var unwrappedUserPrivateKey: ByteArray? = null
                    var extractedDevicePsk: ByteArray? = null
                    var extractedUserPsk: ByteArray? = null
                    var unwrappedAppKeys: Map<Int, ByteArray> = emptyMap()
                    val unwrappedVersions: Set<Int>
                    var byoCredentialsImported = false
                    try {
                        if (pairPsk == null || pairPsk.size != TeleportCrypto.KEY_BYTES_256) {
                            throw SecurityException("PAIR_PSK_MISSING_FOR_V2_UNWRAP")
                        }
                        val rawUserEnv = TeleportCrypto.decodeBase64Url(pairingWrappedUserKey)
                        require(rawUserEnv.isNotEmpty()) { "Empty wrapped user key envelope" }
                        if (rawUserEnv[0] != TeleportCryptoV2.ENVELOPE_VERSION_V2) {
                            throw SecurityException("PAIRING_V2_ENVELOPE_REQUIRED")
                        }
                        val rawPayload = TeleportCryptoV2.unwrapKeyEnvelopeV2(
                            envelopeB64u = pairingWrappedUserKey,
                            recipientEncPriv32 = identity.x25519PrivateKey,
                            activePsk32 = pairPsk,
                            userHash = userHash,
                            deviceId = identity.deviceId,
                            keySlot = "pair-user"
                        )
                        try {
                            val decoded = TeleportCryptoV2.decodeWrappedUserKeyPayload(rawPayload)
                            unwrappedUserPrivateKey = decoded.userPrivateKey32
                            extractedDevicePsk = decoded.devicePsk32
                            // Leaf (Fire TV) must NEVER store user_psk even if misconfigured
                            if (contractPlatformValue() != "android_tv") {
                                extractedUserPsk = decoded.userPsk32
                            } else {
                                decoded.userPsk32?.let { Arrays.fill(it, 0.toByte()) }
                            }
                        } finally {
                            Arrays.fill(rawPayload, 0.toByte())
                        }

                        // Unwrap all Live-App-Keys with key_slot = String(kv) (dual 0x02 + 0x01)
                        val wrappedAppKeysObj = when {
                            json.optJSONObject("wrapped_app_keys_b64u") != null -> json.getJSONObject("wrapped_app_keys_b64u")
                            json.optString("wrapped_app_keys_b64u", "").isNotBlank() -> JSONObject(json.getString("wrapped_app_keys_b64u"))
                            json.optJSONObject("wrapped_app_keys") != null -> json.getJSONObject("wrapped_app_keys")
                            json.optString("wrapped_app_keys", "").isNotBlank() -> JSONObject(json.getString("wrapped_app_keys"))
                            else -> throw IllegalStateException("approved poll response missing wrapped_app_keys_b64u")
                        }

                        unwrappedAppKeys = unwrapAppKeysMap(
                            wrappedAppKeysObj = wrappedAppKeysObj,
                            myEncPrivateKey32 = identity.x25519PrivateKey,
                            userHash = userHash,
                            deviceId = identity.deviceId,
                            activePsk32 = extractedDevicePsk
                        )
                        require(unwrappedAppKeys.isNotEmpty()) {
                            "No valid Live-App-Keys found in approved pairing response"
                        }
                        unwrappedVersions = unwrappedAppKeys.keys.toSet()

                        // Optional E2EE BYO Telegram API transfer (strictly decoupled from Leaf 0x01 / never user_psk).
                        // Must unwrap BEFORE saveApprovedPairingMaterial deletes pendingPairPsk.
                        val wrappedByoEnvelope = json.optString("wrapped_byo_tg_api_b64u", "").trim()
                        if (wrappedByoEnvelope.isNotEmpty() && pairPsk != null && pairPsk.size == TeleportCrypto.KEY_BYTES_256) {
                            try {
                                val byoPayload = TeleportCryptoV2.unwrapByoTgApiEnvelopeV2(
                                    envelopeB64u = wrappedByoEnvelope,
                                    recipientEncPriv32 = identity.x25519PrivateKey,
                                    pairPsk32 = pairPsk,
                                    userHash = userHash,
                                    deviceId = identity.deviceId
                                )
                                keystoreVault.setCustomTgApiCredentials(byoPayload.apiId, byoPayload.apiHash)
                                byoCredentialsImported = true
                            } catch (_byoErr: Exception) {
                                // Fail-closed: corrupt/mismatched optional BYO blob is never stored and never breaks main pairing
                                byoCredentialsImported = false
                            }
                        }

                        val finalUserPrivateKey = unwrappedUserPrivateKey
                            ?: throw SecurityException("USER_PRIVATE_KEY_MISSING_AFTER_UNWRAP")

                        // Persist atomically (clears pendingPairPsk & NEVER saves session_token from /poll)
                        keystoreVault.saveApprovedPairingMaterial(
                            userHash = userHash,
                            sessionToken = null,
                            currentKeyVersion = currentKeyVersion,
                            unwrappedAppKeys = unwrappedAppKeys,
                            unwrappedUserPrivateKey = finalUserPrivateKey,
                            devicePsk = extractedDevicePsk,
                            userPsk = extractedUserPsk
                        )
                    } finally {
                        pairPsk?.let { Arrays.fill(it, 0.toByte()) }
                        unwrappedUserPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
                        extractedDevicePsk?.let { Arrays.fill(it, 0.toByte()) }
                        extractedUserPsk?.let { Arrays.fill(it, 0.toByte()) }
                        unwrappedAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                    }

                    // Contract §5.3 #4: ALWAYS obtain session_token exclusively via /api/v1/auth/apk/verify
                    // (also triggers server-side cleanup of pairing_sessions blobs)
                    val finalSessionToken = authenticateWithEd25519Challenge(serverUrl = serverUrl).sessionToken

                    // Verify TOFU config (`GET /api/tma/vault/config`) — roll back newly saved keys on TOFU mismatch!
                    try {
                        fetchAndPinTofuVaultConfig(serverUrl = serverUrl)
                    } catch (se: SecurityException) {
                        runCatching { keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true) }
                        throw se
                    } catch (_e: Exception) {
                        // Transient network failure: may be fetched lazily before TDLib starts
                    }

                    PairingPollState.Approved(
                        userHash = userHash,
                        deviceId = identity.deviceId,
                        currentKeyVersion = currentKeyVersion,
                        sessionToken = finalSessionToken,
                        unwrappedAppKeyVersions = unwrappedVersions,
                        byoCredentialsImported = byoCredentialsImported
                    )
                }

                "expired" -> {
                    pollSessionPairPsk?.let { keystoreVault.clearPendingPairPskIfMatches(it) }
                    PairingPollState.Expired
                }
                else -> throw IOException("Unbekannter Pairing-Status: $status")
            }
        } finally {
            pollSessionPairPsk?.let { Arrays.fill(it, 0.toByte()) }
            zeroizeIdentityKeys(identity)
        }
    }

    private fun normalizePairingQrUriForParse(qrUriString: String): Uri {
        val trimmed = qrUriString.trim()
        require(trimmed.isNotEmpty()) { "Kopplungs-Link ist leer." }
        val normalized = if (!trimmed.contains("://") && !trimmed.startsWith("#") && trimmed.contains("c=") && trimmed.contains("p=") && !trimmed.contains("?")) {
            "#$trimmed"
        } else {
            trimmed
        }
        val parsedUri = Uri.parse(normalized)
        // Contract §5.3 #2: pair_psk must NEVER be accepted via query parameter
        if (!parsedUri.getQueryParameter("p").isNullOrBlank()) {
            throw SecurityException("PAIR_PSK_FORBIDDEN_IN_QUERY")
        }
        return parsedUri
    }

    private fun parsePairingFragmentParams(parsedUri: Uri): Map<String, String> {
        val fragment = parsedUri.fragment?.trim().orEmpty()
        require(fragment.isNotEmpty()) { "QR-URI enthält kein #fragment mit Pairing-Parametern." }
        val fragParams = mutableMapOf<String, String>()
        for (pair in fragment.split("&")) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = Uri.decode(pair.substring(0, idx)).trim()
                val v = Uri.decode(pair.substring(idx + 1)).trim()
                fragParams[k] = v
            }
        }
        return fragParams
    }

    /**
     * Extracts and validates the 32-byte `pair_psk` strictly from the `#fragment` (`p=`)
     * into an off-heap zeroizable `SecretBytes` handle. Rejects `?p=` query parameters.
     */
    fun extractPairPskSecretFromQrUri(qrUriString: String): TeleportCryptoV2.SecretBytes {
        val parsedUri = normalizePairingQrUriForParse(qrUriString)
        val fragParams = parsePairingFragmentParams(parsedUri)
        val pairPskB64u = fragParams["p"].orEmpty().trim()
        require(pairPskB64u.isNotEmpty()) {
            "Fehlender pair_psk im #fragment. Bitte den vollständigen Kopplungs-Link vom 2. Gerät einfügen."
        }
        val decoded = TeleportCrypto.decodeBase64Url(pairPskB64u)
        if (decoded.size != TeleportCrypto.KEY_BYTES_256) {
            Arrays.fill(decoded, 0.toByte())
            throw IllegalArgumentException("pair_psk muss exakt 32 Bytes lang sein.")
        }
        var nonZero = 0
        for (b in decoded) nonZero = nonZero or (b.toInt() and 0xFF)
        if (nonZero == 0) {
            Arrays.fill(decoded, 0.toByte())
            throw SecurityException("ALL_ZERO_PAIR_PSK_REJECTED")
        }
        return TeleportCryptoV2.SecretBytes.takeAndZeroize(decoded)
    }

    /**
     * Phone/Primary side V1.4 Step 1 (`POST /api/v1/pairing/lookup`):
     * Parses QR `#fragment` (`#c=<code >&p=<pair_psk>&d=<device_id>&h=<fp_hex>`), strictly rejects `?p=` in query,
     * sends `phone_device_id` + `phone_enc_pub_key`, verifies `TP_ENC_BIND` & QR fingerprint `h`, and computes V2 SAS.
     */
    suspend fun lookupPairingSessionFromQr(
        qrUriString: String,
        serverUrl: String? = null
    ): PairingLookupResult = withContext(Dispatchers.IO) {
        val parsedUri = normalizePairingQrUriForParse(qrUriString)
        val fragParams = parsePairingFragmentParams(parsedUri)
        val pairingCode = fragParams["c"].orEmpty().trim().uppercase()
        val pairPskB64u = fragParams["p"].orEmpty().trim()
        val expectedDeviceId = fragParams["d"].orEmpty().trim()
        val expectedFpHex = fragParams["h"].orEmpty().trim().lowercase()
        require(pairingCode.isNotEmpty() && pairPskB64u.isNotEmpty() && expectedDeviceId.isNotEmpty() && expectedFpHex.length == 32) {
            "Unvollständige Pairing-Parameter im QR-#fragment."
        }
        var pairPsk32: ByteArray? = null
        var identity: TeleportKeystoreVault.DeviceIdentity? = null
        try {
            val decodedPairPsk = TeleportCrypto.decodeBase64Url(pairPskB64u)
            pairPsk32 = decodedPairPsk
            require(decodedPairPsk.size == TeleportCrypto.KEY_BYTES_256) { "pair_psk muss exakt 32 Bytes lang sein." }

            val origin = resolveOriginOrThrow(serverUrl)
            val resolvedIdentity = keystoreVault.getOrCreateDeviceIdentity()
            identity = resolvedIdentity
            val reqJson = JSONObject().apply {
                put("pairing_code", pairingCode)
                put("phone_device_id", resolvedIdentity.deviceId)
                put("phone_enc_pub_key", resolvedIdentity.deviceEncPubKeyB64u)
            }
            val resp = executeAuthenticatedRequestWithAutoRetry(
                method = "POST",
                url = "$origin/api/v1/pairing/lookup",
                payload = reqJson,
                serverUrl = serverUrl
            )
            if (!resp.isSuccessful || resp.json == null) {
                throw buildWorkerApiException(resp)
            }
            val json = resp.json
            val targetDeviceId = json.getString("device_id").trim()
            if (targetDeviceId != expectedDeviceId) {
                throw SecurityException("PAIRING_DEVICE_ID_MISMATCH")
            }
            val targetPubB64u = json.getString("device_pubkey_b64u").trim()
            val targetEncPubB64u = json.getString("device_enc_pub_key").trim()
            val encKeySigB64u = json.getString("enc_key_sig_b64u").trim()

            // Verify Ed25519 != X25519 & TP_ENC_BIND signature
            if (targetPubB64u == targetEncPubB64u) {
                throw SecurityException("KEY_SEPARATION_VIOLATION")
            }
            if (!TeleportCrypto.verifyDeviceEncKeyBinding(targetPubB64u, targetDeviceId, targetEncPubB64u, encKeySigB64u)) {
                throw SecurityException("INVALID_ENC_KEY_BIND_SIGNATURE")
            }
            val targetEdPub32 = TeleportCryptoV2.decodeEd25519PublicKey32(targetPubB64u, "device_pubkey_b64u")
            val targetXPub32 = TeleportCryptoV2.decodeX25519PublicKey32(targetEncPubB64u, "device_enc_pub_key")
            val actualFpHex = TeleportCrypto.computePairingQrFingerprintHex(targetEdPub32, targetXPub32)
            if (!TeleportCryptoV2.constantTimeEquals(
                    actualFpHex.toByteArray(Charsets.UTF_8),
                    expectedFpHex.toByteArray(Charsets.UTF_8)
                )
            ) {
                throw SecurityException("PAIRING_QR_FINGERPRINT_MISMATCH")
            }

            val sasCode = TeleportCrypto.computeSasCodeV2(
                myEncPrivateKey32 = resolvedIdentity.x25519PrivateKey,
                peerEncPublicKey32 = targetXPub32,
                pairPsk32 = decodedPairPsk,
                pairingCode = pairingCode,
                deviceEncPubB64u = targetEncPubB64u,
                phoneEncPubB64u = resolvedIdentity.deviceEncPubKeyB64u
            )
            PairingLookupResult(
                pairingCode = pairingCode,
                deviceId = targetDeviceId,
                platform = json.optString("platform", "android_tv"),
                deviceName = json.optString("device_name", "Teleport TV"),
                devicePubkeyB64u = targetPubB64u,
                deviceEncPubKeyB64u = targetEncPubB64u,
                sasCode = sasCode,
                expiresAt = json.optLong("expires_at", 0L)
            )
        } finally {
            pairPsk32?.let { Arrays.fill(it, 0.toByte()) }
            identity?.let { zeroizeIdentityKeys(it) }
        }
    }

    /**
     * Phone/Primary side V1.4 Step 2 (`POST /api/v1/pairing/commit`) accepting off-heap `SecretBytes`.
     */
    suspend fun commitPairingSessionFromPhone(
        target: PairingLookupResult,
        pairPsk: TeleportCryptoV2.SecretBytes,
        serverUrl: String? = null,
        includeByoTgApiCredentials: Boolean = false
    ): ApiResponse = withContext(Dispatchers.IO) {
        val copiedPairPsk = pairPsk.copyOut()
        try {
            commitPairingSessionFromPhoneBytes(
                target = target,
                decodedPairPsk = copiedPairPsk,
                serverUrl = serverUrl,
                includeByoTgApiCredentials = includeByoTgApiCredentials
            )
        } finally {
            Arrays.fill(copiedPairPsk, 0.toByte())
        }
    }

    /**
     * Phone/Primary side V1.4 Step 2 (`POST /api/v1/pairing/commit`):
     * Derives `tv_device_psk = HKDF(user_psk, "tp-v2-device-psk", user_hash || "|" || tv_device_id, 32)`,
     * wraps 65B leaf payload (NO `user_psk`) into `0x02` envelopes (`pairing_wrapped_user_key_b64u` under `pair_psk`,
     * `wrapped_user_key_b64u` & `wrapped_app_keys_b64u` under `tv_device_psk`), optionally wraps custom BYO
     * Telegram API credentials into a separate 64B `0x02` envelope under `pair_psk`, signs `phone_commit_sig_b64u`,
     * and submits to `/api/v1/pairing/commit`.
     */
    suspend fun commitPairingSessionFromPhone(
        target: PairingLookupResult,
        pairPskB64u: String,
        serverUrl: String? = null,
        includeByoTgApiCredentials: Boolean = false
    ): ApiResponse = withContext(Dispatchers.IO) {
        val decodedPairPsk = TeleportCrypto.decodeBase64Url(pairPskB64u.trim())
        try {
            commitPairingSessionFromPhoneBytes(
                target = target,
                decodedPairPsk = decodedPairPsk,
                serverUrl = serverUrl,
                includeByoTgApiCredentials = includeByoTgApiCredentials
            )
        } finally {
            Arrays.fill(decodedPairPsk, 0.toByte())
        }
    }

    private suspend fun commitPairingSessionFromPhoneBytes(
        target: PairingLookupResult,
        decodedPairPsk: ByteArray,
        serverUrl: String? = null,
        includeByoTgApiCredentials: Boolean = false
    ): ApiResponse {
        var identity: TeleportKeystoreVault.DeviceIdentity? = null
        var userPrivateKey: ByteArray? = null
        var userPsk: ByteArray? = null
        var liveAppKeys: Map<Int, ByteArray>? = null
        var tvDevicePsk: ByteArray? = null
        var leafPayload: ByteArray? = null
        try {
            if (contractPlatformValue() == "android_tv") {
                throw SecurityException("LEAF_DEVICE_CANNOT_APPROVE_PAIRING")
            }
            require(decodedPairPsk.size == TeleportCrypto.KEY_BYTES_256) { "pair_psk must be 32 bytes" }

            val origin = resolveOriginOrThrow(serverUrl)
            val resolvedIdentity = keystoreVault.getOrCreateDeviceIdentity()
            identity = resolvedIdentity
            val userHash = keystoreVault.getUserHash()
                ?: throw IllegalStateException("Handy ist nicht angemeldet (user_hash fehlt).")
            val resolvedUserPrivateKey = keystoreVault.getUserPrivateKey()
                ?: throw IllegalStateException("User-Private-Key fehlt im Tresor.")
            userPrivateKey = resolvedUserPrivateKey
            val resolvedUserPsk = keystoreVault.getUserPsk()
                ?: throw SecurityException("USER_PSK_REQUIRED_FOR_PRIMARY_PAIRING_COMMIT")
            userPsk = resolvedUserPsk

            var resolvedLiveAppKeys = keystoreVault.getAllLiveAppKeys()
            if (resolvedLiveAppKeys.isEmpty()) {
                try {
                    val refreshed = refreshStaleKeyEnvelopes(serverUrl = origin)
                    refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }
                } catch (_e: Exception) {
                    // Best-effort refresh before failing
                }
                resolvedLiveAppKeys = keystoreVault.getAllLiveAppKeys()
            }
            liveAppKeys = resolvedLiveAppKeys
            require(resolvedLiveAppKeys.isNotEmpty()) {
                "Keine Live-App-Keys im Tresor vorhanden. Bitte zuerst Schlüssel vom Admin freigeben lassen."
            }

            val derivedTvDevicePsk = TeleportCryptoV2.deriveDevicePsk(resolvedUserPsk, userHash, target.deviceId)
            tvDevicePsk = derivedTvDevicePsk
            val encodedLeafPayload = TeleportCryptoV2.encodeWrappedUserKeyPayload(
                TeleportCryptoV2.WrappedUserKeyPayload(
                    isPrimary = false,
                    userPrivateKey32 = resolvedUserPrivateKey,
                    devicePsk32 = derivedTvDevicePsk,
                    userPsk32 = null
                )
            )
            leafPayload = encodedLeafPayload
            val pairingWrappedUserKeyB64u = TeleportCryptoV2.wrapKeyEnvelopeV2(
                plaintextKeyBytes = encodedLeafPayload,
                recipientEncPubB64u = target.deviceEncPubKeyB64u,
                activePsk32 = decodedPairPsk,
                userHash = userHash,
                deviceId = target.deviceId,
                keySlot = "pair-user"
            )
            val wrappedUserKeyB64u = TeleportCryptoV2.wrapKeyEnvelopeV2(
                plaintextKeyBytes = encodedLeafPayload,
                recipientEncPubB64u = target.deviceEncPubKeyB64u,
                activePsk32 = derivedTvDevicePsk,
                userHash = userHash,
                deviceId = target.deviceId,
                keySlot = TeleportCrypto.KEY_SLOT_USER
            )
            val wrappedAppKeysObj = JSONObject()
            for ((kv, appKey32) in resolvedLiveAppKeys) {
                wrappedAppKeysObj.put(
                    kv.toString(),
                    TeleportCryptoV2.wrapKeyEnvelopeV2(
                        plaintextKeyBytes = appKey32,
                        recipientEncPubB64u = target.deviceEncPubKeyB64u,
                        activePsk32 = derivedTvDevicePsk,
                        userHash = userHash,
                        deviceId = target.deviceId,
                        keySlot = kv.toString()
                    )
                )
            }

            val commitMsg = "TP_PAIR_COMMIT:${target.pairingCode}:${target.deviceId}:${target.devicePubkeyB64u}:${target.deviceEncPubKeyB64u}:$userHash"
            val phoneCommitSigB64u = TeleportCrypto.signEd25519B64u(
                privateKey32 = resolvedIdentity.ed25519PrivateKey,
                message = commitMsg.toByteArray(Charsets.UTF_8)
            )

            val wrappedByoTgApiB64u: String? = if (includeByoTgApiCredentials) {
                keystoreVault.getCustomTgApiCredentials()?.let { (customApiId, customApiHash) ->
                    TeleportCryptoV2.wrapByoTgApiEnvelopeV2(
                        apiId = customApiId,
                        apiHash = customApiHash,
                        recipientEncPubB64u = target.deviceEncPubKeyB64u,
                        pairPsk32 = decodedPairPsk,
                        userHash = userHash,
                        deviceId = target.deviceId
                    )
                }
            } else {
                null
            }

            val payload = JSONObject().apply {
                put("pairing_code", target.pairingCode)
                put("phone_device_id", resolvedIdentity.deviceId)
                put("phone_commit_sig_b64u", phoneCommitSigB64u)
                put("pairing_wrapped_user_key_b64u", pairingWrappedUserKeyB64u)
                put("wrapped_user_key_b64u", wrappedUserKeyB64u)
                put("wrapped_app_keys_b64u", wrappedAppKeysObj)
                if (!wrappedByoTgApiB64u.isNullOrBlank()) {
                    put("wrapped_byo_tg_api_b64u", wrappedByoTgApiB64u)
                }
            }
            val resp = executeAuthenticatedRequestWithAutoRetry(
                method = "POST",
                url = "$origin/api/v1/pairing/commit",
                payload = payload,
                serverUrl = serverUrl
            )
            if (!resp.isSuccessful) {
                throw buildWorkerApiException(resp)
            }
            return resp
        } finally {
            userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            userPsk?.let { Arrays.fill(it, 0.toByte()) }
            tvDevicePsk?.let { Arrays.fill(it, 0.toByte()) }
            leafPayload?.let { Arrays.fill(it, 0.toByte()) }
            liveAppKeys?.values?.forEach { Arrays.fill(it, 0.toByte()) }
            identity?.let { zeroizeIdentityKeys(it) }
        }
    }

    /**
     * Off-heap secret container for a parsed out-of-band `TPKEY1:...` invite bundle.
     * Non-data class to prevent accidental key leakage via `toString()`.
     */
    class DecodedInviteBundleTpKey1(
        private val userPskSecret: TeleportCryptoV2.SecretBytes,
        val adminPubKeyB64u: String,
        val inviteToken: String?,
        val workerOrigin: String?
    ) : AutoCloseable {
        fun copyUserPskBytes(): ByteArray = userPskSecret.copyOut()
        override fun close() = userPskSecret.close()
        override fun toString(): String = "DecodedInviteBundleTpKey1[REDACTED]"
    }

    class InviteImportResult(
        val ok: Boolean,
        val bootstrapped: Boolean,
        val hasLiveAppKey: Boolean,
        val adminPubKeyB64u: String,
        val workerOrigin: String?,
        val message: String
    )

    fun parseInviteBundleTpKey1(rawInput: String): DecodedInviteBundleTpKey1 {
        var clean = TeleportCryptoV2.stripInvisibleKeyChars(rawInput).trim()
        require(clean.isNotEmpty() && clean.length <= 4096) { "Ungültiger Einladungs-Code (TPKEY1)." }

        val tpInviteMatch = Regex("""(?:^|[#&?])tp_invite=([^\s&#]+)""", RegexOption.IGNORE_CASE).find(clean)
        if (tpInviteMatch != null) {
            val fromFrag = Uri.decode(tpInviteMatch.groupValues[1]).trim()
            if (fromFrag.isNotEmpty()) {
                clean = fromFrag
            }
        } else if (clean.contains("TPKEY1%3A", ignoreCase = true)) {
            clean = Uri.decode(clean).trim()
        }

        val prefixMatch = Regex("""TPKEY1:""", RegexOption.IGNORE_CASE).find(clean)
        require(prefixMatch != null) { "Einladungs-Code muss mit 'TPKEY1:' beginnen." }
        val afterPrefix = clean.substring(prefixMatch.range.last + 1).trim()

        // Try contiguous Base64URL token first, then pure Base64URL continuation lines (never swallows trailing chat prose)
        val contiguousToken = Regex("""^[A-Za-z0-9_-]+""").find(afterPrefix)?.value.orEmpty()
        val wrappedChunks = mutableListOf<String>()
        if (contiguousToken.isNotEmpty()) {
            val lines = afterPrefix.split(Regex("""\r?\n"""))
            if (lines.size > 1 && lines[0].substring(contiguousToken.length).isBlank()) {
                wrappedChunks.add(contiguousToken)
                for (i in 1 until lines.size) {
                    val ln = lines[i].trim()
                    if (ln.isEmpty()) continue
                    if (Regex("""^[A-Za-z0-9_-]+$""").matches(ln)) {
                        wrappedChunks.add(ln)
                    } else {
                        break
                    }
                }
            }
        }
        val collapsedToken = wrappedChunks.joinToString("")

        val candidates = linkedSetOf<String>()
        if (contiguousToken.isNotEmpty() && contiguousToken.length <= 2048) candidates.add(contiguousToken)
        if (collapsedToken.isNotEmpty() && collapsedToken.length <= 2048) candidates.add(collapsedToken)
        require(candidates.isNotEmpty()) { "Ungültige TPKEY1-Nutzdatenlänge." }

        var parsedObj: JSONObject? = null
        var lastParseErr: Exception? = null
        for (payloadB64u in candidates) {
            try {
                val rawJsonBytes = TeleportCryptoV2.decodeBase64Url(payloadB64u)
                val obj = try {
                    JSONObject(String(rawJsonBytes, Charsets.UTF_8))
                } finally {
                    Arrays.fill(rawJsonBytes, 0.toByte())
                }
                if (obj.optInt("v", 0) == 1) {
                    parsedObj = obj
                    break
                }
            } catch (e: Exception) {
                lastParseErr = e
            }
        }
        val obj = parsedObj ?: throw IllegalArgumentException(
            lastParseErr?.message ?: "Ungültiger oder beschädigter TPKEY1-Code."
        )
        require(obj.optInt("v", 0) == 1) { "Nicht unterstützte TPKEY1-Version." }
        val pskB64u = obj.optString("p", "").trim()
        val adminPubB64u = obj.optString("a", "").trim()
        TeleportCryptoV2.decodeEd25519PublicKey32(adminPubB64u, "admin_ed25519_pubkey")

        val pskBytes = TeleportCryptoV2.decodeBase64Url(pskB64u)
        if (pskBytes.size != TeleportCrypto.KEY_BYTES_256) {
            Arrays.fill(pskBytes, 0.toByte())
            throw IllegalArgumentException("Ungültige user_psk-Länge im TPKEY1-Code.")
        }
        var allZero = 0
        for (b in pskBytes) allZero = allZero or (b.toInt() and 0xFF)
        if (allZero == 0) {
            Arrays.fill(pskBytes, 0.toByte())
            throw SecurityException("ALL_ZERO_USER_PSK_REJECTED")
        }

        val secretPsk = TeleportCryptoV2.SecretBytes.takeAndZeroize(pskBytes)
        val rawToken = obj.optString("t", "").trim().ifBlank { null }
        val safeToken = rawToken?.takeIf { Regex("\\A[a-zA-Z0-9_-]{1,64}\\z").matches(it) }
        val rawOrigin = obj.optString("o", "").trim().ifBlank { null }
        val safeOrigin = rawOrigin?.let { candidate ->
            try {
                val u = Uri.parse(candidate)
                val scheme = u.scheme?.lowercase().orEmpty()
                val host = u.host?.lowercase().orEmpty()
                val isHttps = scheme == "https" && host.isNotEmpty()
                val isLoopback = scheme == "http" && (host == "127.0.0.1" || host == "localhost")
                if (isHttps || isLoopback) {
                    val portSuffix = if (u.port > 0) ":${u.port}" else ""
                    "$scheme://$host$portSuffix"
                } else {
                    null
                }
            } catch (_e: Exception) {
                null
            }
        }
        return DecodedInviteBundleTpKey1(
            userPskSecret = secretPsk,
            adminPubKeyB64u = adminPubB64u,
            inviteToken = safeToken,
            workerOrigin = safeOrigin
        )
    }

    /**
     * Android Primary-device (Phone/Tablet) TPKEY1 out-of-band invite onboarding.
     * Strictly forbidden on Fire TV / Leaf (`0x01`) devices per CONTRACT.md §5.2.
     */
    suspend fun importInviteBundleAndBootstrap(
        rawInput: String,
        serverUrl: String? = null
    ): InviteImportResult = withContext(Dispatchers.IO) {
        if (contractPlatformValue() == "android_tv") {
            throw SecurityException(
                "Fire TV / Android TV ist ein Leaf-Gerät (0x01) und darf keinen user_psk speichern. Bitte kopple den Fernseher per QR-/SAS-Code über dein Smartphone."
            )
        }
        var identity: TeleportKeystoreVault.DeviceIdentity? = null
        var userPsk: ByteArray? = null
        var devicePsk: ByteArray? = null
        var userPrivKey: ByteArray? = null
        var primaryPayload: ByteArray? = null
        parseInviteBundleTpKey1(rawInput).use { bundle ->
            try {
                val prevTofu = keystoreVault.getTofuConfig()
                keystoreVault.pinOrVerifyTofuVaultConfig(
                    adminEd25519PubkeyB64u = bundle.adminPubKeyB64u,
                    beaconChatId = prevTofu?.beaconChatId.orEmpty(),
                    apiId = prevTofu?.apiId,
                    apiHash = prevTofu?.apiHash
                )
                val resolvedIdentity = keystoreVault.getOrCreateDeviceIdentity()
                identity = resolvedIdentity
                val resolvedUserPsk = bundle.copyUserPskBytes()
                userPsk = resolvedUserPsk

                val existingUserHash = keystoreVault.getUserHash()
                if (!existingUserHash.isNullOrBlank()) {
                    devicePsk = TeleportCryptoV2.deriveDevicePsk(
                        resolvedUserPsk,
                        existingUserHash,
                        resolvedIdentity.deviceId
                    )
                }

                keystoreVault.saveLiveAppKeys(
                    newAppKeys = emptyMap(),
                    devicePsk = devicePsk,
                    userPsk = resolvedUserPsk
                )

                var bootstrapped = false
                var bootstrapErrorMsg: String? = null
                val effectiveOrigin = serverUrl?.trim()?.ifBlank { null } ?: bundle.workerOrigin
                val hasSession = !keystoreVault.getSessionToken().isNullOrBlank()
                if (!existingUserHash.isNullOrBlank() && hasSession && !effectiveOrigin.isNullOrBlank()) {
                    val origin = resolveOriginOrThrow(effectiveOrigin)
                    val effectiveDevPsk = devicePsk ?: TeleportCryptoV2.deriveDevicePsk(
                        resolvedUserPsk,
                        existingUserHash,
                        resolvedIdentity.deviceId
                    ).also { devicePsk = it }

                    val resolvedUserKey = keystoreVault.getUserPrivateKey() ?: ByteArray(32).also {
                        java.security.SecureRandom().nextBytes(it)
                    }
                    userPrivKey = resolvedUserKey

                    val encodedPrimary = TeleportCryptoV2.encodeWrappedUserKeyPayload(
                        TeleportCryptoV2.WrappedUserKeyPayload(
                            isPrimary = true,
                            userPrivateKey32 = resolvedUserKey,
                            devicePsk32 = effectiveDevPsk,
                            userPsk32 = resolvedUserPsk
                        )
                    )
                    primaryPayload = encodedPrimary
                    val wrappedUserKeyB64u = TeleportCryptoV2.wrapKeyEnvelopeV2(
                        plaintextKeyBytes = encodedPrimary,
                        recipientEncPubB64u = resolvedIdentity.deviceEncPubKeyB64u,
                        activePsk32 = effectiveDevPsk,
                        userHash = existingUserHash,
                        deviceId = resolvedIdentity.deviceId,
                        keySlot = TeleportCrypto.KEY_SLOT_USER
                    )
                    val encKeySigB64u = TeleportCrypto.signDeviceEncKeyBinding(
                        ed25519PrivateKey32 = resolvedIdentity.ed25519PrivateKey,
                        deviceId = resolvedIdentity.deviceId,
                        encPubKeyB64u = resolvedIdentity.deviceEncPubKeyB64u
                    )
                    val regMacB64u = TeleportCryptoV2.computeInviteRegMacB64u(
                        userPsk32 = resolvedUserPsk,
                        deviceId = resolvedIdentity.deviceId,
                        deviceEd25519PubB64u = resolvedIdentity.devicePubkeyB64u,
                        deviceX25519PubB64u = resolvedIdentity.deviceEncPubKeyB64u,
                        adminEd25519PubB64u = bundle.adminPubKeyB64u
                    )

                    val body = JSONObject().apply {
                        put("device_id", resolvedIdentity.deviceId)
                        put("platform", contractPlatformValue())
                        put("device_name", defaultDeviceName())
                        put("device_pubkey_b64u", resolvedIdentity.devicePubkeyB64u)
                        put("enc_pub_key", resolvedIdentity.deviceEncPubKeyB64u)
                        put("enc_key_sig_b64u", encKeySigB64u)
                        put("reg_mac_b64u", regMacB64u)
                        put("wrapped_user_key_b64u", wrappedUserKeyB64u)
                        put("wrapped_app_key_b64u", "")
                        put("key_version", maxOf(1, keystoreVault.getHighestSeenKeyVersion()))
                    }
                    val resp = executeAuthenticatedRequestWithAutoRetry(
                        method = "POST",
                        url = "$origin/api/v1/auth/bootstrap-device",
                        payload = body,
                        serverUrl = origin
                    )
                    if (resp.isSuccessful) {
                        bootstrapped = true
                        keystoreVault.saveLiveAppKeys(
                            newAppKeys = emptyMap(),
                            unwrappedUserPrivateKey = resolvedUserKey,
                            devicePsk = effectiveDevPsk,
                            userPsk = resolvedUserPsk
                        )
                    } else {
                        val errCode = resp.json?.optString("error", "").orEmpty().trim()
                        val requiresInviteKey = resp.json?.optBoolean("requires_invite_key", false) == true ||
                            resp.json?.optString("reason", "").orEmpty().trim() == "BOOTSTRAP_INVITE_KEY_REQUIRED"
                        bootstrapErrorMsg = when {
                            errCode == "BOOTSTRAP_INVITE_KEY_REQUIRED" ||
                                (errCode == "BOOTSTRAP_ALREADY_COMPLETED" && requiresInviteKey) ->
                                "Dein Konto ist freigeschaltet, benötigt für die Ersteinrichtung aber noch deinen ★ VIP-Zugangscode (Einladungslink, Clubkarte oder Live-Kopplung)."
                            errCode == "BOOTSTRAP_ALREADY_COMPLETED" ->
                                "Auf deinem Konto ist bereits ein anderes Gerät aktiv. Entferne das alte Gerät unter „Meine Geräte“ oder kopple dieses Gerät über dein Hauptgerät."
                            errCode == "DEVICE_ID_ALREADY_REVOKED" ->
                                "Dieses Gerät wurde widerrufen. Bitte Daten zurücksetzen und neu verbinden."
                            errCode == "REVOCATION_CHURN_LIMIT_EXCEEDED" ->
                                "Das 30-Tage-Limit für Geräte-Entfernungen wurde erreicht."
                            else ->
                                "Einladungs-Schlüssel gespeichert, aber Server-Verknüpfung fehlgeschlagen (HTTP ${resp.statusCode})."
                        }
                    }
                    if (bootstrapped) {
                        try {
                            val refreshed = refreshStaleKeyEnvelopes(serverUrl = origin)
                            refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }
                        } catch (_e: Exception) {
                            // Envelope may not be granted yet by admin
                        }
                    }
                }

                val hasKeyNow = keystoreVault.hasAnyLiveAppKey()
                val okResult = bootstrapErrorMsg == null || hasKeyNow
                val msg = when {
                    bootstrapErrorMsg != null && !hasKeyNow -> bootstrapErrorMsg
                    hasKeyNow && bootstrapped -> "Einladungs-Schlüssel verknüpft & Film-Schlüssel aktiv!"
                    hasKeyNow -> "Einladungs-Schlüssel aktiv & Film-Schlüssel entschlüsselt!"
                    bootstrapped -> "Einladungs-Schlüssel gespeichert & Gerät kryptografisch verifiziert. Warte auf Freigabe im Setup Studio."
                    else -> "Einladungs-Schlüssel sicher im Hardware-Tresor gespeichert."
                }
                InviteImportResult(
                    ok = okResult,
                    bootstrapped = bootstrapped,
                    hasLiveAppKey = hasKeyNow,
                    adminPubKeyB64u = bundle.adminPubKeyB64u,
                    workerOrigin = bundle.workerOrigin,
                    message = msg
                )
            } finally {
                userPsk?.let { Arrays.fill(it, 0.toByte()) }
                devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                userPrivKey?.let { Arrays.fill(it, 0.toByte()) }
                primaryPayload?.let { Arrays.fill(it, 0.toByte()) }
                identity?.let { zeroizeIdentityKeys(it) }
            }
        }
    }

    private fun unwrapSingleKeyAuto(
        wrappedB64u: String,
        myEncPrivateKey32: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String,
        activePsk32: ByteArray? = null,
        expectedPlaintextLength: Int? = null
    ): ByteArray {
        val raw = TeleportCrypto.decodeBase64Url(wrappedB64u)
        require(raw.isNotEmpty()) { "Empty wrapped key envelope" }
        return if (raw[0] == TeleportCryptoV2.ENVELOPE_VERSION_V2) {
            val psk = activePsk32 ?: throw SecurityException("DEVICE_PSK_MISSING_FOR_V2_UNWRAP")
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = wrappedB64u,
                recipientEncPriv32 = myEncPrivateKey32,
                activePsk32 = psk,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = keySlot,
                expectedPlaintextLength = expectedPlaintextLength
            )
        } else {
            TeleportCrypto.unwrapKeyX25519(
                wrappedEnvelopeB64u = wrappedB64u,
                myEncPrivateKey32 = myEncPrivateKey32,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = keySlot
            )
        }
    }

    private fun unwrapAppKeysMap(
        wrappedAppKeysObj: JSONObject,
        myEncPrivateKey32: ByteArray,
        userHash: String,
        deviceId: String,
        activePsk32: ByteArray? = null
    ): Map<Int, ByteArray> {
        val unwrapped = mutableMapOf<Int, ByteArray>()
        try {
            val keysIter = wrappedAppKeysObj.keys()
            while (keysIter.hasNext()) {
                val keySlotStr = keysIter.next().trim()
                val kv = keySlotStr.toIntOrNull() ?: continue
                val wrappedB64u = wrappedAppKeysObj.optString(keySlotStr, "").trim()
                if (wrappedB64u.isEmpty()) continue
                val rawAppKey = unwrapSingleKeyAuto(
                    wrappedB64u = wrappedB64u,
                    myEncPrivateKey32 = myEncPrivateKey32,
                    userHash = userHash,
                    deviceId = deviceId,
                    keySlot = kv.toString(),
                    activePsk32 = activePsk32,
                    expectedPlaintextLength = TeleportCrypto.KEY_BYTES_256
                )
                if (rawAppKey.size != TeleportCrypto.KEY_BYTES_256) {
                    Arrays.fill(rawAppKey, 0.toByte())
                    throw IllegalArgumentException("Unwrapped Live-App-Key v$kv has invalid length: ${rawAppKey.size}")
                }
                unwrapped.put(kv, rawAppKey)?.let { Arrays.fill(it, 0.toByte()) }
            }
            return unwrapped
        } catch (err: Throwable) {
            unwrapped.values.forEach { Arrays.fill(it, 0.toByte()) }
            unwrapped.clear()
            throw err
        }
    }

    // =========================================================================
    // 3. Ed25519 Challenge-Response Auth (`/api/v1/auth/apk/challenge` -> `/verify`)
    // =========================================================================

    /**
     * Executes Ed25519 APK Challenge-Response authentication:
     * 1. Ensures `GET /health` clock offset is initialized.
     * 2. Calls `POST /api/v1/auth/apk/challenge`.
     * 3. Signs `"TELEPORT_V1_APK_AUTH:" + challenge_token` with device Ed25519 private key.
     * 4. Calls `POST /api/v1/auth/apk/verify` (with 1x automatic clock re-sync & retry on HTTP 401).
     */
    suspend fun authenticateWithEd25519Challenge(
        serverUrl: String? = null
    ): ApkAuthVerifyResult = withContext(Dispatchers.IO) {
        syncServerClockOffset(serverUrl = serverUrl, force = false)
        try {
            performChallengeVerifyOnce(serverUrl)
        } catch (e: HttpUnauthorizedException) {
            // 1x Auto-Retry on 401 after re-syncing clock offset via GET /health
            syncServerClockOffset(serverUrl = serverUrl, force = true)
            performChallengeVerifyOnce(serverUrl)
        }
    }

    private fun isRevokedAuthResponse(statusCode: Int, json: JSONObject?, bodyText: String = ""): Boolean {
        if (statusCode != 403) return false
        if (json?.optBoolean("device_revoked", false) == true) return true
        val code = (json?.optString("error", "")?.trim()?.uppercase()
            ?: TeleportErrorTranslator.extractErrorCode(bodyText, json)?.trim()?.uppercase())
            .orEmpty()
        return code == "DEVICE_REVOKED" ||
            code == "DEVICE_OR_USER_REVOKED" ||
            code == "DEVICE_ID_ALREADY_REVOKED" ||
            code == "USER_REVOKED" ||
            code == "USER_REVOKED_OR_INACTIVE" ||
            code == "GUEST_PASS_OWNER_REVOKED"
    }

    private fun isDeviceOnlyRevokedResponse(statusCode: Int, json: JSONObject?): Boolean {
        if (statusCode != 403) return false
        val code = json?.optString("error", "")?.trim()?.uppercase().orEmpty()
        if (code == "USER_REVOKED" || code == "USER_REVOKED_OR_INACTIVE" || code == "GUEST_PASS_OWNER_REVOKED") {
            return false
        }
        return json?.optBoolean("device_revoked", false) == true ||
            code == "DEVICE_REVOKED" ||
            code == "DEVICE_ID_ALREADY_REVOKED"
    }

    private data class PendingLivePairingTofu(
        val ticketCode: String,
        val serverUrl: String?,
        val payload: TeleportCryptoV2.WelcomeEnvelopePayloadV1,
        val userHash: String,
        val sessionToken: String?,
        val isTv: Boolean
    )

    @Volatile
    private var pendingLivePairingTofu: PendingLivePairingTofu? = null

    fun hasPendingLivePairingTofu(): Boolean = pendingLivePairingTofu != null

    fun clearPendingLivePairingTofu() {
        pendingLivePairingTofu = null
    }

    private suspend fun sendLivePairingAckWithRetry(
        origin: String,
        ticketCode: String,
        identity: TeleportKeystoreVault.DeviceIdentity,
        sessionToken: String?
    ): Boolean {
        val ackBody = JSONObject().apply {
            put("ticket_code", ticketCode)
            put("device_id", identity.deviceId)
        }
        val ackBytes = ackBody.toString().toByteArray(Charsets.UTF_8)
        for (attempt in 0..1) {
            try {
                val ackHeaders = buildPureDeviceAuthHeaders("POST", "/api/v1/live-pairing/ack", identity, ackBytes)
                val ackBuilder = Request.Builder()
                    .url("$origin/api/v1/live-pairing/ack")
                    .post(ackBytes.toRequestBody(JSON_MEDIA_TYPE))
                    .header("Accept", "application/json")
                if (!sessionToken.isNullOrBlank()) {
                    ackBuilder.header("Authorization", "Bearer $sessionToken")
                    ackBuilder.header("X-Teleport-Session", sessionToken)
                }
                for ((k, v) in ackHeaders) {
                    ackBuilder.header(k, v)
                }
                val resp = executeCancellableCall(ackBuilder.build())
                if (resp.isSuccessful) return true
                if (resp.statusCode in 400..499 && resp.statusCode != 429) return false
            } catch (_: Exception) {
                // Retry once on transient network drop
            }
            if (attempt == 0) {
                delay(350L)
            }
        }
        return false
    }

    suspend fun confirmPendingLivePairingTofu(serverUrl: String? = null): LivePairingPollState.Approved? =
        withContext(Dispatchers.IO) {
            val pending = pendingLivePairingTofu ?: return@withContext null
            pendingLivePairingTofu = null
            val origin = resolveOriginOrThrow(serverUrl ?: pending.serverUrl)
            val identity = keystoreVault.getOrCreateDeviceIdentity()
            try {
                keystoreVault.saveWelcomeEnvelopeMaterial(
                    payload = pending.payload,
                    userHash = pending.userHash,
                    sessionToken = pending.sessionToken,
                    isLeafTvDevice = pending.isTv,
                    allowTofuReplace = true
                )
                val activeKeyB64u = pending.payload.appKeys[pending.payload.activeAppKeyVersion]
                    ?: throw SecurityException("WELCOME_ACTIVE_KEY_MISSING")
                val activeKeyRaw = TeleportCryptoV2.decodeRawPublicKey32(activeKeyB64u, "active_app_key")
                val readbackOk = try {
                    keystoreVault.verifyLiveAppKeyPersistedReadback(pending.payload.activeAppKeyVersion, activeKeyRaw)
                } finally {
                    Arrays.fill(activeKeyRaw, 0.toByte())
                }
                if (readbackOk) {
                    sendLivePairingAckWithRetry(origin, pending.ticketCode, identity, pending.sessionToken)
                }
                LivePairingPollState.Approved(
                    userHash = pending.userHash,
                    deviceTier = pending.payload.deviceTier,
                    activeKeyVersion = pending.payload.activeAppKeyVersion,
                    r2SnapshotPublicUrl = pending.payload.r2SnapshotPublicUrl
                )
            } finally {
                identity.zeroizeSensitiveCopies()
            }
        }

    private suspend fun performChallengeVerifyOnce(serverUrl: String?): ApkAuthVerifyResult {
        val origin = resolveOriginOrThrow(serverUrl)
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        try {
            val userHash = keystoreVault.getUserHash()
                ?: throw IllegalStateException("Gerät ist noch nicht gekoppelt (user_hash fehlt).")

            val challengeReq = JSONObject().apply {
                put("device_id", identity.deviceId)
                put("user_hash", userHash)
                put("timestamp_ms", adjustedCurrentTimeMillis())
            }
            val challengeResp = executeRawJsonPost(
                url = "$origin/api/v1/auth/apk/challenge",
                payload = challengeReq,
                bearerToken = null
            )
            if (challengeResp.statusCode == 401) {
                throw HttpUnauthorizedException("HTTP 401 bei /api/v1/auth/apk/challenge")
            }
            if (!challengeResp.isSuccessful || challengeResp.json == null) {
                if (isRevokedAuthResponse(challengeResp.statusCode, challengeResp.json, challengeResp.bodyText)) {
                    runCatching { keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true) }
                }
                throw buildWorkerApiException(challengeResp)
            }

            val challengeToken = challengeResp.json.getString("challenge_token").trim()
            val signatureB64u = TeleportCrypto.signApkChallenge(
                ed25519PrivateKey32 = identity.ed25519PrivateKey,
                challengeToken = challengeToken
            )

            val verifyReq = JSONObject().apply {
                put("device_id", identity.deviceId)
                put("user_hash", userHash)
                put("challenge_token", challengeToken)
                put("signature_b64u", signatureB64u)
                put("timestamp_ms", adjustedCurrentTimeMillis())
            }
            val verifyResp = executeRawJsonPost(
                url = "$origin/api/v1/auth/apk/verify",
                payload = verifyReq,
                bearerToken = null
            )
            if (verifyResp.statusCode == 401) {
                throw HttpUnauthorizedException("HTTP 401 bei /api/v1/auth/apk/verify")
            }
            if (!verifyResp.isSuccessful || verifyResp.json == null) {
                if (isRevokedAuthResponse(verifyResp.statusCode, verifyResp.json, verifyResp.bodyText)) {
                    runCatching { keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true) }
                }
                throw buildWorkerApiException(verifyResp)
            }

            val vJson = verifyResp.json
            val sessionToken = vJson.getString("session_token").trim()
            val currentKv = vJson.optInt("current_key_version", keystoreVault.getCurrentKeyVersion())
            if (vJson.has("current_key_version") && currentKv >= 1) {
                keystoreVault.verifyAndUpdateMonotonicKeyVersion(currentKv)
            }
            val dbEpochId = vJson.optString("db_epoch_id", "").ifBlank { null }

            // If /verify also includes updated wrapped_app_keys / envelopes / singular wrapped_app_key_b64u,
            // unwrap dual 0x02 + 0x01 and store them immediately
            val envelopesArr = vJson.optJSONArray("envelopes")
            val wrappedAppKeysObj = vJson.optJSONObject("wrapped_app_keys")
                ?: vJson.optJSONObject("wrapped_app_keys_b64u")
            val singleWrappedB64u = vJson.optString("wrapped_app_key_b64u", "").trim()
            if (envelopesArr != null || wrappedAppKeysObj != null || singleWrappedB64u.isNotEmpty()) {
                val devicePsk = keystoreVault.getDevicePsk()
                val unwrapped = mutableMapOf<Int, ByteArray>()
                try {
                    if (envelopesArr != null) {
                        for (i in 0 until envelopesArr.length()) {
                            val item = envelopesArr.optJSONObject(i) ?: continue
                            val kv = item.optInt("key_version", 0)
                            val wB64u = item.optString("wrapped_app_key_b64u", "").trim()
                            if (kv >= 1 && wB64u.isNotEmpty()) {
                                val keyBytes = unwrapSingleKeyAuto(
                                    wrappedB64u = wB64u,
                                    myEncPrivateKey32 = identity.x25519PrivateKey,
                                    userHash = userHash,
                                    deviceId = identity.deviceId,
                                    keySlot = kv.toString(),
                                    activePsk32 = devicePsk,
                                    expectedPlaintextLength = TeleportCrypto.KEY_BYTES_256
                                )
                                if (keyBytes.size == TeleportCrypto.KEY_BYTES_256) {
                                    unwrapped.put(kv, keyBytes)?.let { Arrays.fill(it, 0.toByte()) }
                                } else {
                                    Arrays.fill(keyBytes, 0.toByte())
                                }
                            }
                        }
                    }
                    if (wrappedAppKeysObj != null) {
                        val mapUnwrapped = unwrapAppKeysMap(
                            wrappedAppKeysObj = wrappedAppKeysObj,
                            myEncPrivateKey32 = identity.x25519PrivateKey,
                            userHash = userHash,
                            deviceId = identity.deviceId,
                            activePsk32 = devicePsk
                        )
                        for ((kv, keyBytes) in mapUnwrapped) {
                            unwrapped.put(kv, keyBytes)?.let { Arrays.fill(it, 0.toByte()) }
                        }
                    }
                    if (singleWrappedB64u.isNotEmpty() && !unwrapped.containsKey(currentKv.coerceAtLeast(1))) {
                        val targetKv = currentKv.coerceAtLeast(1)
                        val keyBytes = unwrapSingleKeyAuto(
                            wrappedB64u = singleWrappedB64u,
                            myEncPrivateKey32 = identity.x25519PrivateKey,
                            userHash = userHash,
                            deviceId = identity.deviceId,
                            keySlot = targetKv.toString(),
                            activePsk32 = devicePsk,
                            expectedPlaintextLength = TeleportCrypto.KEY_BYTES_256
                        )
                        if (keyBytes.size == TeleportCrypto.KEY_BYTES_256) {
                            unwrapped.put(targetKv, keyBytes)?.let { Arrays.fill(it, 0.toByte()) }
                        } else {
                            Arrays.fill(keyBytes, 0.toByte())
                        }
                    }
                    if (unwrapped.isNotEmpty()) {
                        keystoreVault.saveLiveAppKeys(unwrapped, currentKv)
                    }
                } finally {
                    devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                    unwrapped.values.forEach { Arrays.fill(it, 0.toByte()) }
                }
            }

            keystoreVault.updateSessionToken(sessionToken, dbEpochId)
            return ApkAuthVerifyResult(
                sessionToken = sessionToken,
                userHash = userHash,
                currentKeyVersion = currentKv
            )
        } finally {
            zeroizeIdentityKeys(identity)
        }
    }

    // =========================================================================
    // 4. TOFU Vault Config Sync (`GET /api/tma/vault/config`) & Delivery Target
    // =========================================================================

    data class TdLibDynamicConfig(
        val tgApiConfigured: Boolean,
        val serverApiId: Int?,
        val serverApiHash: String?,
        val effectiveApiId: Int?,
        val effectiveApiHash: String?,
        val credentialSource: TeleportKeystoreVault.TdLibCredentialSource?,
        val activeBotUsername: String?,
        val beaconChatId: String?
    ) {
        val apiId: Int get() = effectiveApiId ?: 0
        val apiHash: String get() = effectiveApiHash.orEmpty()
        val hasEffectiveCredentials: Boolean
            get() = TeleportKeystoreVault.isValidTgApiId(effectiveApiId) &&
                TeleportKeystoreVault.normalizeValidTgApiHash(effectiveApiHash) != null
    }

    /**
     * Fetches `GET /api/tma/vault/config` and TOFU-pins `admin_ed25519_pubkey`, `beacon_chat_id`,
     * and optional server `api_id` / `api_hash` in the hardware-encrypted `TeleportKeystoreVault`.
     * Never overwrites user-supplied `customApiId`/`customApiHash`.
     */
    suspend fun fetchAndPinTofuVaultConfig(
        serverUrl: String? = null
    ): TeleportKeystoreVault.TofuVaultConfig = withContext(Dispatchers.IO) {
        syncServerClockOffset(serverUrl = serverUrl, force = false)
        val origin = resolveOriginOrThrow(serverUrl)
        val resp = executeAuthenticatedRequestWithAutoRetry(
            method = "GET",
            url = "$origin/api/tma/vault/config",
            payload = null,
            serverUrl = serverUrl
        )
        if (!resp.isSuccessful || resp.json == null) {
            throw IOException("GET /api/tma/vault/config fehlgeschlagen (HTTP ${resp.statusCode}): ${resp.bodyText}")
        }
        val json = resp.json
        val adminPub = json.optString("admin_ed25519_pubkey", json.optString("ingest_pub_key", "")).trim()
        val beaconChatId = json.optString("beacon_chat_id", "").trim()
        val rawApiId = if (json.has("api_id") && !json.isNull("api_id")) {
            TeleportKeystoreVault.parseValidTgApiId(json.opt("api_id")?.toString())
        } else {
            null
        }
        val rawApiHash = if (json.has("api_hash") && !json.isNull("api_hash")) {
            TeleportKeystoreVault.normalizeValidTgApiHash(json.optString("api_hash", ""))
        } else {
            null
        }
        val serverConfigured = if (json.has("tg_api_configured")) {
            json.optBoolean("tg_api_configured", false) && rawApiId != null && rawApiHash != null
        } else {
            rawApiId != null && rawApiHash != null
        }

        val serverKv = json.optInt("current_key_version", 0)
        if (serverKv >= 1) {
            keystoreVault.verifyAndUpdateMonotonicKeyVersion(serverKv)
        }

        val r2PublicUrl = json.optString("r2_snapshot_public_url", "").trim().ifEmpty { null }
        if (r2PublicUrl != null) {
            keystoreVault.updateR2SnapshotPublicUrl(r2PublicUrl)
        }

        keystoreVault.pinOrVerifyTofuVaultConfig(
            adminEd25519PubkeyB64u = adminPub,
            beaconChatId = beaconChatId,
            apiId = if (serverConfigured) rawApiId else null,
            apiHash = if (serverConfigured) rawApiHash else null
        )
    }

    /**
     * Dynamically retrieves `tg_api_configured`, optional server `api_id` & `api_hash`, and
     * `active_bot_username` from `GET /api/tma/vault/config`.
     *
     * Accepts `200 OK` with `api_id: null / api_hash: null` without error, updates `activeBotUsername`
     * and `serverApiId`/`serverApiHash` in `TeleportKeystoreVault`, and NEVER overwrites user-supplied
     * `customApiId`/`customApiHash`. On DNS/timeout/offline errors or `teleport.offline.local`,
     * reliably falls back to encrypted vault credentials (`resolveEffectiveTdLibCredentials()`) and
     * cached `activeBotUsername` for true 0-Worker offline cold starts.
     */
    suspend fun fetchDynamicTdLibConfig(
        serverUrl: String? = null
    ): TdLibDynamicConfig = withContext(Dispatchers.IO) {
        val rawOrigin = try {
            resolveOriginOrThrow(serverUrl)
        } catch (e: IllegalStateException) {
            return@withContext buildOfflineFallbackTdLibConfig()
                ?: throw IOException("Kein Online-Server konfiguriert und keine lokalen Telegram API-Daten im Tresor gefunden.", e)
        }

        val isOfflineOrigin = ServerConfigStore.isOfflineOrigin(rawOrigin)
        if (isOfflineOrigin) {
            return@withContext buildOfflineFallbackTdLibConfig()
                ?: throw IOException("Offline-Modus aktiv, aber keine gecachten Telegram API-Daten im Tresor vorhanden.")
        }

        val resp = try {
            syncServerClockOffset(serverUrl = serverUrl, force = false)
            executeAuthenticatedRequestWithAutoRetry(
                method = "GET",
                url = "$rawOrigin/api/tma/vault/config",
                payload = null,
                serverUrl = serverUrl
            )
        } catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            throw clockErr
        } catch (e: IOException) {
            return@withContext buildOfflineFallbackTdLibConfig() ?: throw e
        }

        if (resp.isSuccessful && resp.json != null) {
            val json = resp.json
            val rawServerApiId = if (json.has("api_id") && !json.isNull("api_id")) {
                TeleportKeystoreVault.parseValidTgApiId(json.opt("api_id")?.toString())
            } else {
                null
            }
            val rawServerApiHash = if (json.has("api_hash") && !json.isNull("api_hash")) {
                TeleportKeystoreVault.normalizeValidTgApiHash(json.optString("api_hash", ""))
            } else {
                null
            }
            val serverConfigured = if (json.has("tg_api_configured")) {
                json.optBoolean("tg_api_configured", false) && rawServerApiId != null && rawServerApiHash != null
            } else {
                rawServerApiId != null && rawServerApiHash != null
            }
            val effectiveServerApiId = if (serverConfigured) rawServerApiId else null
            val effectiveServerApiHash = if (serverConfigured) rawServerApiHash else null

            val adminPub = json.optString("admin_ed25519_pubkey", json.optString("ingest_pub_key", "")).trim()
            val beaconChatId = json.optString("beacon_chat_id", "").trim()
            val botUsername = json.optString(
                "active_bot_username",
                json.optString("bot_username", "")
            ).trim().removePrefix("@").ifEmpty { null }

            val serverKv = json.optInt("current_key_version", 0)
            if (serverKv >= 1) {
                keystoreVault.verifyAndUpdateMonotonicKeyVersion(serverKv)
            }

            val r2PublicUrl = json.optString("r2_snapshot_public_url", "").trim().ifEmpty { null }
            if (r2PublicUrl != null) {
                keystoreVault.updateR2SnapshotPublicUrl(r2PublicUrl)
            }

            if (adminPub.isNotEmpty()) {
                keystoreVault.pinOrVerifyTofuVaultConfig(
                    adminEd25519PubkeyB64u = adminPub,
                    beaconChatId = beaconChatId,
                    apiId = effectiveServerApiId,
                    apiHash = effectiveServerApiHash
                )
            } else {
                keystoreVault.updateServerTgApiCredentials(
                    serverApiId = effectiveServerApiId,
                    serverApiHash = effectiveServerApiHash
                )
            }

            val resolved = keystoreVault.resolveEffectiveTdLibCredentials()
            return@withContext TdLibDynamicConfig(
                tgApiConfigured = serverConfigured,
                serverApiId = effectiveServerApiId,
                serverApiHash = effectiveServerApiHash,
                effectiveApiId = resolved?.apiId,
                effectiveApiHash = resolved?.apiHash,
                credentialSource = resolved?.source,
                activeBotUsername = botUsername ?: readCachedBotUsernameOrNull(),
                beaconChatId = beaconChatId.ifEmpty { null }
            )
        }

        // Offline / non-2xx fallback: use encrypted vault credentials (custom > previously fetched server)
        buildOfflineFallbackTdLibConfig()?.let { return@withContext it }

        throw buildWorkerApiException(resp)
    }

    fun getCachedBotUsername(): String? = readCachedBotUsernameOrNull()

    private fun readCachedBotUsernameOrNull(): String? {
        return try {
            appContext.getSharedPreferences("teleport_tdlib_singleton_prefs", Context.MODE_PRIVATE)
                .getString("cached_active_bot_username", null)
                ?.trim()
                ?.removePrefix("@")
                ?.ifEmpty { null }
        } catch (_e: Exception) {
            null
        }
    }

    private fun buildOfflineFallbackTdLibConfig(): TdLibDynamicConfig? {
        val cached = keystoreVault.getSnapshot()
        try {
            val resolved = keystoreVault.resolveEffectiveTdLibCredentials()
            val validServerApiId = cached.serverApiId.takeIf { TeleportKeystoreVault.isValidTgApiId(it) }
            val validServerApiHash = TeleportKeystoreVault.normalizeValidTgApiHash(cached.serverApiHash)
            val serverConfigured = validServerApiId != null && validServerApiHash != null

            val effectiveApiId = resolved?.apiId ?: if (serverConfigured) validServerApiId else null
            val effectiveApiHash = resolved?.apiHash ?: if (serverConfigured) validServerApiHash else null
            val credentialSource = resolved?.source ?: if (serverConfigured) {
                TeleportKeystoreVault.TdLibCredentialSource.SERVER
            } else {
                null
            }

            if (effectiveApiId == null || effectiveApiHash.isNullOrBlank()) {
                return null
            }

            return TdLibDynamicConfig(
                tgApiConfigured = serverConfigured,
                serverApiId = if (serverConfigured) validServerApiId else null,
                serverApiHash = if (serverConfigured) validServerApiHash else null,
                effectiveApiId = effectiveApiId,
                effectiveApiHash = effectiveApiHash,
                credentialSource = credentialSource,
                activeBotUsername = readCachedBotUsernameOrNull(),
                beaconChatId = cached.beaconChatId
            )
        } finally {
            cached.zeroizeSensitiveCopies()
        }
    }

    /**
     * Registers the logged-in TDLib Telegram account ID (`GetMe().id`) with the Cloudflare Worker
     * via `POST /api/devices/self/delivery-target`.
     * Enables Fire TV secondary Telegram accounts to receive bot-bridge chunks while keeping 0 cleartext
     * Telegram IDs in D1 (Worker computes HMAC-SHA256 `delivery_tg_hash` in RAM).
     */
    suspend fun registerSelfDeliveryTarget(
        tgUserId: Long,
        serverUrl: String? = null
    ): ApiResponse = withContext(Dispatchers.IO) {
        require(tgUserId > 0L) { "tgUserId must be positive" }
        val origin = resolveOriginOrThrow(serverUrl)
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        val deviceId = try {
            identity.deviceId
        } finally {
            identity.zeroizeSensitiveCopies()
        }
        val payload = JSONObject().apply {
            put("delivery_tg_id", tgUserId.toString())
            put("tg_user_id", tgUserId.toString())
            put("delivery_tg_user_id", tgUserId.toString())
            put("device_id", deviceId)
        }
        val primaryResp = executeAuthenticatedRequestWithAutoRetry(
            method = "POST",
            url = "$origin/api/devices/self/delivery-target",
            payload = payload,
            serverUrl = serverUrl
        )
        if (primaryResp.statusCode == 403 &&
            primaryResp.json?.optString("error", "")?.trim() == "GUEST_ACCESS_FORBIDDEN"
        ) {
            return@withContext executeAuthenticatedRequestWithAutoRetry(
                method = "POST",
                url = "$origin/api/guest-pass/self/delivery-target",
                payload = payload,
                serverUrl = serverUrl
            )
        }
        primaryResp
    }

    // =========================================================================
    // 5. Auto-Refresh on `409 KEY_VERSION_STALE` & Signed/Authenticated Calls
    // =========================================================================

    /**
     * Refreshes `Live-App-Key` envelopes when `409 KEY_VERSION_STALE` occurs or when a newer
     * `key_version` is encountered in catalog/sources records.
     */
    suspend fun refreshStaleKeyEnvelopes(
        serverUrl: String? = null
    ): Map<Int, ByteArray> = withContext(Dispatchers.IO) {
        val origin = resolveOriginOrThrow(serverUrl)
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        try {
            val userHash = keystoreVault.getUserHash()
                ?: throw IllegalStateException("user_hash fehlt für Key-Envelope-Refresh")
            val token = keystoreVault.getSessionToken() ?: authenticateWithEd25519Challenge(serverUrl).sessionToken

            val request = Request.Builder()
                .url("$origin/api/v1/envelopes/self?device_id=${Uri.encode(identity.deviceId)}")
                .get()
                .header("Accept", "application/json")
                .header("Authorization", "Bearer $token")
                .header("X-Device-Id", identity.deviceId)
                .header("X-Client-Timestamp", adjustedCurrentTimeMillis().toString())
                .build()

            val rawResp = executeCancellableCall(request)
            run {
                recordServerDateHeader(rawResp.dateHeader)
                val bodyStr = rawResp.bodyText
                if (rawResp.isSuccessful && bodyStr.isNotBlank()) {
                    val json = JSONObject(bodyStr)
                    val currentKv = json.optInt("current_key_version", 1)
                    if (json.has("current_key_version") && currentKv >= 1) {
                        keystoreVault.verifyAndUpdateMonotonicKeyVersion(currentKv)
                    }
                    val unwrapped = mutableMapOf<Int, ByteArray>()
                    var unwrappedHandedOff = false
                    var unwrappedUserPrivateKey: ByteArray? = null
                    var extractedDevicePsk: ByteArray? = null
                    var extractedUserPsk: ByteArray? = null
                    val currentDevicePsk = keystoreVault.getDevicePsk()
                    try {
                        val envelopesArray = json.optJSONArray("envelopes")
                        if (envelopesArray != null) {
                            for (i in 0 until envelopesArray.length()) {
                                val item = envelopesArray.optJSONObject(i) ?: continue
                                val kv = item.optInt("key_version", 0)
                                val wrappedB64u = item.optString("wrapped_app_key_b64u", "").trim()
                                if (kv >= 1 && wrappedB64u.isNotEmpty()) {
                                    val keyBytes = unwrapSingleKeyAuto(
                                        wrappedB64u = wrappedB64u,
                                        myEncPrivateKey32 = identity.x25519PrivateKey,
                                        userHash = userHash,
                                        deviceId = identity.deviceId,
                                        keySlot = kv.toString(),
                                        activePsk32 = currentDevicePsk,
                                        expectedPlaintextLength = TeleportCrypto.KEY_BYTES_256
                                    )
                                    if (keyBytes.size != TeleportCrypto.KEY_BYTES_256) {
                                        Arrays.fill(keyBytes, 0.toByte())
                                        throw IllegalArgumentException("Unwrapped Live-App-Key v$kv has invalid length: ${keyBytes.size}")
                                    }
                                    unwrapped.put(kv, keyBytes)?.let { Arrays.fill(it, 0.toByte()) }
                                }
                            }
                        } else {
                            val wrappedObj = json.optJSONObject("wrapped_app_keys_b64u")
                                ?: json.optJSONObject("wrapped_app_keys")
                                ?: json.optJSONObject("envelopes")
                            if (wrappedObj != null) {
                                unwrapped.putAll(
                                    unwrapAppKeysMap(
                                        wrappedAppKeysObj = wrappedObj,
                                        myEncPrivateKey32 = identity.x25519PrivateKey,
                                        userHash = userHash,
                                        deviceId = identity.deviceId,
                                        activePsk32 = currentDevicePsk
                                    )
                                )
                            }
                        }

                        val wrappedUserKeyB64u = json.optString("wrapped_user_key_b64u", "").trim()
                        if (wrappedUserKeyB64u.isNotEmpty()) {
                            try {
                                val rawUserEnv = TeleportCrypto.decodeBase64Url(wrappedUserKeyB64u)
                                if (rawUserEnv.isNotEmpty() && rawUserEnv[0] == TeleportCryptoV2.ENVELOPE_VERSION_V2) {
                                    if (currentDevicePsk != null) {
                                        val rawPayload = TeleportCryptoV2.unwrapKeyEnvelopeV2(
                                            envelopeB64u = wrappedUserKeyB64u,
                                            recipientEncPriv32 = identity.x25519PrivateKey,
                                            activePsk32 = currentDevicePsk,
                                            userHash = userHash,
                                            deviceId = identity.deviceId,
                                            keySlot = TeleportCrypto.KEY_SLOT_USER
                                        )
                                        try {
                                            val decoded = TeleportCryptoV2.decodeWrappedUserKeyPayload(rawPayload)
                                            unwrappedUserPrivateKey = decoded.userPrivateKey32
                                            extractedDevicePsk = decoded.devicePsk32
                                            if (contractPlatformValue() != "android_tv") {
                                                extractedUserPsk = decoded.userPsk32
                                            } else {
                                                decoded.userPsk32?.let { Arrays.fill(it, 0.toByte()) }
                                            }
                                        } finally {
                                            Arrays.fill(rawPayload, 0.toByte())
                                        }
                                    }
                                } else {
                                    unwrappedUserPrivateKey = TeleportCrypto.unwrapKeyX25519(
                                        wrappedEnvelopeB64u = wrappedUserKeyB64u,
                                        myEncPrivateKey32 = identity.x25519PrivateKey,
                                        userHash = userHash,
                                        deviceId = identity.deviceId,
                                        keySlot = TeleportCrypto.KEY_SLOT_USER
                                    )
                                }
                            } catch (_e: Exception) {
                                unwrappedUserPrivateKey = null
                            }
                        }

                        if (unwrapped.isNotEmpty() || unwrappedUserPrivateKey != null) {
                            keystoreVault.saveLiveAppKeys(
                                newAppKeys = unwrapped,
                                currentKeyVersion = currentKv,
                                unwrappedUserPrivateKey = unwrappedUserPrivateKey,
                                devicePsk = extractedDevicePsk,
                                userPsk = extractedUserPsk
                            )
                            if (unwrapped.isNotEmpty()) {
                                unwrappedHandedOff = true
                                return@withContext unwrapped
                            }
                        }
                    } finally {
                        currentDevicePsk?.let { Arrays.fill(it, 0.toByte()) }
                        unwrappedUserPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
                        extractedDevicePsk?.let { Arrays.fill(it, 0.toByte()) }
                        extractedUserPsk?.let { Arrays.fill(it, 0.toByte()) }
                        if (!unwrappedHandedOff) {
                            unwrapped.values.forEach { Arrays.fill(it, 0.toByte()) }
                            unwrapped.clear()
                        }
                    }
                } else if (!rawResp.isSuccessful) {
                    val errJson = try {
                        if (bodyStr.trim().startsWith("{")) JSONObject(bodyStr) else null
                    } catch (_e: Exception) {
                        null
                    }
                    if (isRevokedAuthResponse(rawResp.statusCode, errJson, bodyStr)) {
                        runCatching { keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true) }
                        throw buildWorkerApiException(
                            ApiResponse(
                                statusCode = rawResp.statusCode,
                                bodyText = bodyStr,
                                json = errJson
                            )
                        )
                    }
                }
            }

            // Fallback: re-run Ed25519 challenge-verify which refreshes session + key envelopes
            authenticateWithEd25519Challenge(serverUrl)
            keystoreVault.getAllLiveAppKeys()
        } finally {
            zeroizeIdentityKeys(identity)
        }
    }

    /**
     * Convenience overload accepting a relative `path` (e.g. `"/api/stream/request-chunk"`)
     * and serialized `bodyJson` string, resolving the active server origin automatically.
     */
    suspend fun executeAuthenticatedRequestWithAutoRetry(
        method: String,
        path: String,
        bodyJson: String? = null,
        serverUrl: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        onKeyVersionStaleReencrypt: ((newKeyVersion: Int) -> JSONObject?)? = null
    ): ApiResponse {
        val origin = resolveOriginOrThrow(serverUrl)
        val fullUrl = if (path.startsWith("http://", ignoreCase = true) || path.startsWith("https://", ignoreCase = true)) {
            val targetOrigin = ServerConfigStore.extractOrigin(path)
            if (targetOrigin == null || !targetOrigin.equals(origin, ignoreCase = true)) {
                throw IllegalArgumentException("Unzulässige Ziel-Origin für authentifizierten Request.")
            }
            path
        } else {
            val normalizedPath = if (path.startsWith("/")) path else "/$path"
            "$origin$normalizedPath"
        }
        val payloadObj = if (!bodyJson.isNullOrBlank()) JSONObject(bodyJson) else null
        return executeAuthenticatedRequestWithAutoRetry(
            method = method,
            url = fullUrl,
            payload = payloadObj,
            serverUrl = serverUrl,
            extraHeaders = extraHeaders,
            onKeyVersionStaleReencrypt = onKeyVersionStaleReencrypt
        )
    }

    /**
     * Executes an authenticated HTTP request with:
     * - Guaranteed `GET /health` clock-offset initialization prior to the first signed/authenticated call
     * - 1x Auto-Retry on HTTP `401` (re-syncs `GET /health` clock offset + refreshes session via Ed25519 challenge)
     * - 1x Auto-Refresh on HTTP `409 KEY_VERSION_STALE` (fetches & unwraps latest `Live-App-Key` envelopes)
     */
    suspend fun executeAuthenticatedRequestWithAutoRetry(
        method: String,
        url: String,
        payload: JSONObject? = null,
        serverUrl: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        onKeyVersionStaleReencrypt: ((newKeyVersion: Int) -> JSONObject?)? = null
    ): ApiResponse = withContext(Dispatchers.IO) {
        val expectedOrigin = resolveOriginOrThrow(serverUrl)
        val targetOrigin = ServerConfigStore.extractOrigin(url)
        if (targetOrigin == null || !targetOrigin.equals(expectedOrigin, ignoreCase = true)) {
            throw IllegalArgumentException("Authentifizierte Requests sind nur an die konfigurierte HTTPS-Origin erlaubt.")
        }

        syncServerClockOffset(serverUrl = serverUrl, force = false)

        var token = keystoreVault.getSessionToken()
        if (token.isNullOrBlank() && !keystoreVault.getUserHash().isNullOrBlank()) {
            token = authenticateWithEd25519Challenge(serverUrl).sessionToken
        }

        var resp = executeRawRequest(method, url, payload, token, extraHeaders)

        // 1x Auto-Retry on HTTP 401 (re-sync clock offset + re-authenticate if paired)
        if (resp.statusCode == 401) {
            syncServerClockOffset(serverUrl = serverUrl, force = true)
            if (!keystoreVault.getUserHash().isNullOrBlank()) {
                token = authenticateWithEd25519Challenge(serverUrl).sessionToken
            }
            resp = executeRawRequest(method, url, payload, token, extraHeaders)
        }

        // 1x Auto-Refresh on HTTP 409 KEY_VERSION_STALE
        if (resp.statusCode == 409 && resp.json?.optString("error") == "KEY_VERSION_STALE") {
            val serverCurrentKv = resp.json.optInt("current_key_version", 1)
            val refreshed = refreshStaleKeyEnvelopes(serverUrl)
            refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }
            val updatedPayload = onKeyVersionStaleReencrypt?.invoke(serverCurrentKv) ?: payload
            resp = executeRawRequest(method, url, updatedPayload, keystoreVault.getSessionToken(), extraHeaders)
        }

        // Immediately wipe local session & keys if server confirmed device/user revocation (403)
        if (isRevokedAuthResponse(resp.statusCode, resp.json, resp.bodyText)) {
            runCatching { keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true) }
        }

        resp
    }

    private suspend fun executeJsonPostWithClockRetry(
        url: String,
        payload: JSONObject,
        bearerToken: String?,
        serverUrl: String?
    ): ApiResponse {
        return executeJsonPostWithClockRetry(
            url = url,
            payloadBuilder = { payload },
            bearerToken = bearerToken,
            serverUrl = serverUrl
        )
    }

    private suspend fun executeJsonPostWithClockRetry(
        url: String,
        payloadBuilder: () -> JSONObject,
        bearerToken: String?,
        serverUrl: String?
    ): ApiResponse {
        val first = executeRawJsonPost(url, payloadBuilder(), bearerToken)
        if (first.statusCode == 401) {
            syncServerClockOffset(serverUrl = serverUrl, force = true)
            return executeRawJsonPost(url, payloadBuilder(), bearerToken)
        }
        return first
    }

    private suspend fun executeRawJsonPost(
        url: String,
        payload: JSONObject,
        bearerToken: String?
    ): ApiResponse {
        return executeRawRequest("POST", url, payload, bearerToken)
    }

    private suspend fun executeRawRequest(
        method: String,
        url: String,
        payload: JSONObject?,
        bearerToken: String?,
        extraHeaders: Map<String, String> = emptyMap()
    ): ApiResponse {
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        val deviceId = identity.deviceId
        zeroizeIdentityKeys(identity)
        val reqBuilder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("X-Device-Id", deviceId)
            .header("X-Client-Timestamp", adjustedCurrentTimeMillis().toString())

        if (!bearerToken.isNullOrBlank()) {
            reqBuilder.header("Authorization", "Bearer $bearerToken")
            if (bearerToken.startsWith("tp1s.") && extraHeaders.keys.none { it.equals("X-Teleport-Session", ignoreCase = true) }) {
                reqBuilder.header("X-Teleport-Session", bearerToken)
            }
        }
        for ((k, v) in extraHeaders) {
            if (k.isNotBlank() && v.isNotBlank()) {
                reqBuilder.header(k, v)
            }
        }

        val upperMethod = method.uppercase()
        if (upperMethod == "GET" || upperMethod == "HEAD") {
            reqBuilder.method(upperMethod, null)
        } else {
            val bodyBytes = (payload?.toString() ?: "{}").toByteArray(Charsets.UTF_8)
            reqBuilder.method(upperMethod, bodyBytes.toRequestBody(JSON_MEDIA_TYPE))
        }

        val rawResp = executeCancellableCall(reqBuilder.build())
        recordServerDateHeader(rawResp.dateHeader)
        val bodyStr = rawResp.bodyText
        val parsedJson = if (bodyStr.trim().startsWith("{")) {
            try {
                JSONObject(bodyStr)
            } catch (_e: Exception) {
                null
            }
        } else {
            null
        }
        return ApiResponse(
            statusCode = rawResp.statusCode,
            bodyText = bodyStr,
            json = parsedJson
        )
    }

    internal data class RawHttpResult(
        val statusCode: Int,
        val isSuccessful: Boolean,
        val dateHeader: String?,
        val bodyText: String,
        val etagHeader: String? = null,
        val dbEpochHeader: String? = null,
        val retryAfterHeader: String? = null
    )

    /**
     * Executes an OkHttp request cooperatively with Kotlin coroutine cancellation:
     * invokes `call.cancel()` immediately on cancellation/timeout so sockets and IO threads
     * never stay blocked on half-open connections during network drops or player shutdown.
     */
    internal suspend fun executeCancellableCall(
        request: Request,
        maxResponseBytes: Int = MAX_API_RESPONSE_BYTES
    ): RawHttpResult =
        suspendCancellableCoroutine { cont ->
            val call = httpClient.newCall(request)
            val resumed = AtomicBoolean(false)
            cont.invokeOnCancellation {
                try {
                    call.cancel()
                } catch (_e: Throwable) {
                }
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resumeWithException(e)
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        response.use { resp ->
                            val code = resp.code
                            val bodyText = if (code == 304) {
                                ""
                            } else {
                                readBoundedResponseBody(resp.body, maxResponseBytes)
                            }
                            val result = RawHttpResult(
                                statusCode = code,
                                isSuccessful = resp.isSuccessful,
                                dateHeader = resp.header("Date"),
                                bodyText = bodyText,
                                etagHeader = resp.header("ETag")?.trim(),
                                dbEpochHeader = resp.header("X-DB-Epoch-Id")?.trim(),
                                retryAfterHeader = resp.header("Retry-After")?.trim()
                            )
                            if (resumed.compareAndSet(false, true) && cont.isActive) {
                                cont.resume(result)
                            }
                        }
                    } catch (err: Throwable) {
                        if (resumed.compareAndSet(false, true) && cont.isActive) {
                            cont.resumeWithException(err)
                        }
                    }
                }
            })
        }

    // =========================================================================
    // 9. K2 VIP Key System: 6-Digit Live-Pairing, 2-Phase Welcome Invite & Club Cards
    // =========================================================================

    data class LivePairingOpenResult(
        val ticketCode: String,
        val formattedTicketCode: String,
        val deviceId: String,
        val sas3Fingerprint: String,
        val visualSas3: TeleportCryptoV2.VisualSas3Result,
        val deviceTier: String,
        val expiresAtMs: Long,
        val qrUri: String
    )

    sealed class LivePairingPollState {
        data class Waiting(val expiresAtMs: Long) : LivePairingPollState()
        data class Approved(
            val userHash: String,
            val deviceTier: String,
            val activeKeyVersion: Int,
            val r2SnapshotPublicUrl: String?
        ) : LivePairingPollState()
        data class Expired(val reason: String) : LivePairingPollState()
    }

    data class VipAccessRedeemResult(
        val kind: String, // "invite" | "club_card" | "legacy_tpkey1"
        val userHash: String,
        val deviceTier: String,
        val activeKeyVersion: Int,
        val r2SnapshotPublicUrl: String?,
        val ackConfirmed: Boolean
    )

    private fun isCurrentDeviceLeafTv(): Boolean {
        val detected = ServerConfigStore.detectDevicePlatform(appContext)
        return ServerConfigStore.isTvPlatform(detected)
    }

    private fun signK2DeviceEncBind(identity: TeleportKeystoreVault.DeviceIdentity): String {
        val msg = "TP_ENC_BIND\n${identity.deviceId}\n${identity.deviceEncPubKeyB64u}\n${identity.devicePubkeyB64u}"
        val sig = TeleportCryptoV2.ed25519SignRaw(
            identity.ed25519PrivateKey,
            msg.toByteArray(Charsets.UTF_8)
        )
        return TeleportCryptoV2.encodeBase64Url(sig)
    }

    private fun buildPureDeviceAuthHeaders(
        method: String,
        pathname: String,
        identity: TeleportKeystoreVault.DeviceIdentity,
        bodyBytes: ByteArray? = null
    ): Map<String, String> {
        val cleanMethod = method.uppercase()
        val cleanPath = pathname.substringBefore('?')
        val tsMs = (System.currentTimeMillis() + getServerTimeOffsetMs()).toString()
        val isMutating = cleanMethod == "POST" || cleanMethod == "PUT" || cleanMethod == "PATCH" || cleanMethod == "DELETE"
        val bindBody = isMutating || bodyBytes != null
        val bodyHashHex = if (bindBody) {
            val digest = MessageDigest.getInstance("SHA-256").digest(bodyBytes ?: ByteArray(0))
            digest.joinToString("") { "%02x".format(it) }
        } else {
            null
        }
        val msg = if (bodyHashHex != null) {
            "TP_DEV_AUTH_V2\n$cleanMethod\n$cleanPath\n${identity.deviceId}\n$tsMs\n$bodyHashHex"
        } else {
            "TP_DEV_AUTH_V1\n$cleanMethod\n$cleanPath\n${identity.deviceId}\n$tsMs"
        }
        val sig = TeleportCryptoV2.ed25519SignRaw(
            identity.ed25519PrivateKey,
            msg.toByteArray(Charsets.UTF_8)
        )
        val hdrs = LinkedHashMap<String, String>(5)
        hdrs["X-Device-Id"] = identity.deviceId
        hdrs["X-TP-Timestamp"] = tsMs
        hdrs["X-TP-Signature"] = TeleportCryptoV2.encodeBase64Url(sig)
        if (bodyHashHex != null) {
            hdrs["X-TP-Body-Sha256"] = bodyHashHex
        }
        val userHash = keystoreVault.getUserHash()?.trim().orEmpty()
        if (userHash.isNotEmpty()) {
            hdrs["X-TP-User-Hash"] = userHash
        }
        return hdrs
    }

    /**
     * Opens a 6-digit Live-Pairing ticket (`POST /api/v1/live-pairing/open`) with 3-symbol Visual SAS
     * verification. Fire TV / Android TV strictly requests `device_tier = "leaf"` (never `user_psk`).
     */
    suspend fun openLivePairingTicket(
        serverUrl: String? = null,
        deviceName: String = defaultDeviceName(),
        allowReplaceExistingAccount: Boolean = false
    ): LivePairingOpenResult = withContext(Dispatchers.IO) {
        try {
            syncServerClockOffset(serverUrl = serverUrl, force = false)
        } catch (_: Exception) {
        }
        val origin = resolveOriginOrThrow(serverUrl)
        val isTv = isCurrentDeviceLeafTv()
        val deviceTier = if (isTv) "leaf" else "trusted"
        val platform = contractPlatformValue()
        val cleanName = deviceName.trim().ifEmpty { defaultDeviceName() }.take(64)

        var activeDeviceId = ""
        var activeDevicePubkeyB64u = ""
        var activeDeviceEncPubKeyB64u = ""

        val apiResp = executeWithDeviceRevokedAutoRotation(
            hasActiveLocalBrAccount = { keystoreVault.hasActiveLocalBrAccountWithLiveKeys() },
            existingAccountUserHash = { keystoreVault.getUserHash().orEmpty() },
            allowReplaceExistingAccount = allowReplaceExistingAccount,
            rotateDeviceIdentityOnly = { keystoreVault.rotateDeviceIdentityOnly() },
            executeAttempt = {
                val identity = keystoreVault.getOrCreateDeviceIdentity()
                try {
                    activeDeviceId = identity.deviceId
                    activeDevicePubkeyB64u = identity.devicePubkeyB64u
                    activeDeviceEncPubKeyB64u = identity.deviceEncPubKeyB64u
                    val encKeySig = signK2DeviceEncBind(identity)
                    val bodyJson = JSONObject().apply {
                        put("device_id", identity.deviceId)
                        put("device_pubkey_b64u", identity.devicePubkeyB64u)
                        put("enc_pub_key", identity.deviceEncPubKeyB64u)
                        put("enc_key_sig_b64u", encKeySig)
                        put("device_name", cleanName)
                        put("platform", platform)
                        put("device_tier", deviceTier)
                    }
                    val existingSessionToken = keystoreVault.getSessionToken()?.trim().orEmpty()
                    val reqBuilder = Request.Builder()
                        .url("$origin/api/v1/live-pairing/open")
                        .post(bodyJson.toString().toByteArray(Charsets.UTF_8).toRequestBody(JSON_MEDIA_TYPE))
                        .header("Accept", "application/json")
                        .header("X-Device-Id", identity.deviceId)
                    if (existingSessionToken.isNotEmpty()) {
                        reqBuilder.header("Authorization", "Bearer $existingSessionToken")
                        if (existingSessionToken.startsWith("tp1s.")) {
                            reqBuilder.header("X-Teleport-Session", existingSessionToken)
                        }
                    }
                    val rawResp = executeCancellableCall(reqBuilder.build())
                    recordServerDateHeader(rawResp.dateHeader)
                    val json = try {
                        if (rawResp.bodyText.trim().startsWith("{")) JSONObject(rawResp.bodyText) else null
                    } catch (_: Exception) {
                        null
                    }
                    ApiResponse(
                        statusCode = rawResp.statusCode,
                        bodyText = rawResp.bodyText,
                        json = json
                    )
                } finally {
                    identity.zeroizeSensitiveCopies()
                }
            }
        )

        val json = apiResp.json
        if (!apiResp.isSuccessful || json == null || !json.optBoolean("ok", false)) {
            throw buildWorkerApiException(apiResp)
        }
        val ticketCode = json.optString("ticket_code", "").trim()
        if (ticketCode.length < 6) {
            throw IOException("Ungültiger 6-stelliger Pairing-Code vom Server.")
        }
        val serverSasFp = json.optString("sas3_fingerprint", "").trim().lowercase(java.util.Locale.US)
        val expectedFp = TeleportCryptoV2.bytesToHex(
            TeleportCryptoV2.sha256(
                "TP_LIVE_PAIR_V1:$ticketCode:$activeDeviceId:$activeDevicePubkeyB64u:$activeDeviceEncPubKeyB64u"
                    .toByteArray(Charsets.UTF_8)
            )
        ).substring(0, 32).lowercase(java.util.Locale.US)
        // Strict constant-time verification that server fingerprint matches our Ed25519/X25519 keys (MITM protection)
        if (serverSasFp.length != 32 ||
            !java.security.MessageDigest.isEqual(
                serverSasFp.toByteArray(Charsets.US_ASCII),
                expectedFp.toByteArray(Charsets.US_ASCII)
            )
        ) {
            throw SecurityException("LIVE_PAIRING_SAS_FINGERPRINT_MISMATCH")
        }
        val verifiedFp = expectedFp
        val visualSas = TeleportCryptoV2.deriveVisualSas3(verifiedFp)
        val formatted = if (ticketCode.length == 6) {
            "${ticketCode.substring(0, 3)} ${ticketCode.substring(3, 6)}"
        } else {
            ticketCode
        }
        val expiresAtMs = json.optLong("expires_at_ms", System.currentTimeMillis() + 600_000L)
        val qrUri = "$origin/app#live_pair=$ticketCode"
        return@withContext LivePairingOpenResult(
            ticketCode = ticketCode,
            formattedTicketCode = formatted,
            deviceId = activeDeviceId,
            sas3Fingerprint = verifiedFp,
            visualSas3 = visualSas,
            deviceTier = deviceTier,
            expiresAtMs = expiresAtMs,
            qrUri = qrUri
        )
    }

    /**
     * Polls `GET /api/v1/live-pairing/poll` until the Admin approves the 6-digit ticket.
     * Upon approval, unwraps `wrapped_welcome_b64u` locally via X25519 + HKDF + AES-256-GCM,
     * verifies Leaf TV isolation (`user_psk == null`), pins/verifies TOFU `admin_ed25519_pubkey`,
     * and persists the full `v1..vN` keyring + optional `r2_snapshot_public_url`.
     */
    suspend fun pollLivePairingTicket(
        ticketCode: String,
        serverUrl: String? = null,
        allowTofuReplace: Boolean = false
    ): LivePairingPollState = withContext(Dispatchers.IO) {
        val origin = resolveOriginOrThrow(serverUrl)
        val cleanTicket = ticketCode.trim().replace(" ", "")
        require(cleanTicket.matches(Regex("\\A[0-9A-Za-z_-]{6,16}\\z"))) { "LIVE_PAIRING_TICKET_INVALID" }
        val isTv = isCurrentDeviceLeafTv()
        val expectedTier = if (isTv) "leaf" else null
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        try {
            val pollUrl = "$origin/api/v1/live-pairing/poll?ticket_code=${android.net.Uri.encode(cleanTicket)}&device_id=${android.net.Uri.encode(identity.deviceId)}"
            fun buildPollRequest(): Request {
                val devAuthHeaders = buildPureDeviceAuthHeaders("GET", "/api/v1/live-pairing/poll", identity)
                val reqBuilder = Request.Builder()
                    .url(pollUrl)
                    .get()
                    .header("Accept", "application/json")
                for ((k, v) in devAuthHeaders) {
                    reqBuilder.header(k, v)
                }
                return reqBuilder.build()
            }
            var rawResp = executeCancellableCall(buildPollRequest())
            recordServerDateHeader(rawResp.dateHeader)
            // 1x silent clock-drift resync & retry if device clock drifted > 5 min (common on Fire TV sticks)
            if (rawResp.statusCode == 401) {
                try {
                    syncServerClockOffset(serverUrl = serverUrl, force = true)
                } catch (_: Exception) {
                }
                rawResp = executeCancellableCall(buildPollRequest())
                recordServerDateHeader(rawResp.dateHeader)
            }
            if (rawResp.statusCode == 410 || rawResp.statusCode == 404) {
                return@withContext LivePairingPollState.Expired("Pairing-Code abgelaufen. Bitte neuen Code erstellen.")
            }
            if (rawResp.statusCode == 429) {
                return@withContext LivePairingPollState.Waiting(System.currentTimeMillis() + 60_000L)
            }
            val json = try {
                if (rawResp.bodyText.trim().startsWith("{")) JSONObject(rawResp.bodyText) else null
            } catch (_: Exception) {
                null
            }
            if (!rawResp.isSuccessful || json == null) {
                throw buildWorkerApiException(
                    ApiResponse(
                        statusCode = rawResp.statusCode,
                        bodyText = rawResp.bodyText,
                        json = json
                    )
                )
            }
            val status = json.optString("status", "waiting").trim().lowercase()
            if (status == "expired") {
                return@withContext LivePairingPollState.Expired("Pairing-Code abgelaufen.")
            }
            if (status == "approved") {
                val wrappedB64u = json.optString("wrapped_welcome_b64u", "").trim()
                val userHash = json.optString("user_hash", "").trim()
                val sessionToken = json.optString("session_token", "").trim().ifEmpty { null }
                if (wrappedB64u.isEmpty() || userHash.isEmpty()) {
                    throw SecurityException("LIVE_PAIRING_INCOMPLETE_PAYLOAD")
                }
                val payload = TeleportCryptoV2.unwrapLivePairingWelcomeEnvelope(
                    wrappedB64u = wrappedB64u,
                    recipientX25519Priv32 = identity.x25519PrivateKey,
                    ticketCode = cleanTicket,
                    deviceId = identity.deviceId,
                    expectedDeviceTier = expectedTier
                )
                try {
                    keystoreVault.saveWelcomeEnvelopeMaterial(
                        payload = payload,
                        userHash = userHash,
                        sessionToken = sessionToken,
                        isLeafTvDevice = isTv,
                        allowTofuReplace = allowTofuReplace
                    )
                } catch (tofuErr: TeleportKeystoreVault.Companion.TofuAdminKeyMismatchException) {
                    pendingLivePairingTofu = PendingLivePairingTofu(
                        ticketCode = cleanTicket,
                        serverUrl = origin,
                        payload = payload,
                        userHash = userHash,
                        sessionToken = sessionToken,
                        isTv = isTv
                    )
                    throw tofuErr
                } catch (saveErr: SecurityException) {
                    throw saveErr
                }
                pendingLivePairingTofu = null
                val activeKeyB64u = payload.appKeys[payload.activeAppKeyVersion]
                    ?: throw SecurityException("WELCOME_ACTIVE_KEY_MISSING")
                val activeKeyRaw = TeleportCryptoV2.decodeRawPublicKey32(activeKeyB64u, "active_app_key")
                val readbackOk = try {
                    keystoreVault.verifyLiveAppKeyPersistedReadback(payload.activeAppKeyVersion, activeKeyRaw)
                } finally {
                    Arrays.fill(activeKeyRaw, 0.toByte())
                }
                if (!readbackOk) {
                    throw IOException("Schlüssel konnte im Tresor nicht rückgelesen werden — Kopplung sicher pausiert.")
                }
                // Phase 2: Send Ed25519-signed ACK only AFTER durable local persistence + readback succeeded
                sendLivePairingAckWithRetry(origin, cleanTicket, identity, sessionToken)
                return@withContext LivePairingPollState.Approved(
                    userHash = userHash,
                    deviceTier = payload.deviceTier,
                    activeKeyVersion = payload.activeAppKeyVersion,
                    r2SnapshotPublicUrl = payload.r2SnapshotPublicUrl
                )
            }
            val expiresAt = json.optLong("expires_at_ms", System.currentTimeMillis() + 300_000L)
            LivePairingPollState.Waiting(expiresAt)
        } finally {
            identity.zeroizeSensitiveCopies()
        }
    }

    /**
     * 2-Phase Welcome-Envelope Redemption (`POST /api/v1/welcome/claim` -> decrypt & persist ->
     * hardware Keystore disk readback verify -> `POST /api/v1/welcome/ack`).
     */
    suspend fun redeemWelcomeInvite(
        inviteId: String,
        code16: String,
        serverUrl: String? = null,
        allowTofuReplace: Boolean = false,
        allowReplaceExistingAccount: Boolean = false
    ): VipAccessRedeemResult = withContext(Dispatchers.IO) {
        try {
            syncServerClockOffset(serverUrl = serverUrl, force = false)
        } catch (_: Exception) {
        }
        val origin = resolveOriginOrThrow(serverUrl)
        val cleanInviteId = inviteId.trim()
        TeleportCryptoV2.requireValidContractId(cleanInviteId, "invite_id")
        val normalizedCode = TeleportCryptoV2.normalizeVipInviteCode16(code16)
        val isTv = isCurrentDeviceLeafTv()
        val platform = contractPlatformValue()
        val deviceName = defaultDeviceName()

        val derived = TeleportCryptoV2.deriveWelcomeEnvelopeKeys(normalizedCode, cleanInviteId)
        try {
            val claimApiResp = executeWithDeviceRevokedAutoRotation(
                hasActiveLocalBrAccount = { keystoreVault.hasActiveLocalBrAccountWithLiveKeys() },
                existingAccountUserHash = { keystoreVault.getUserHash().orEmpty() },
                allowReplaceExistingAccount = allowReplaceExistingAccount,
                rotateDeviceIdentityOnly = { keystoreVault.rotateDeviceIdentityOnly() },
                executeAttempt = {
                    val identity = keystoreVault.getOrCreateDeviceIdentity()
                    try {
                        val encKeySig = signK2DeviceEncBind(identity)
                        val claimBody = JSONObject().apply {
                            put("invite_id", cleanInviteId)
                            put("claim_token_b64u", derived.claimTokenB64u)
                            put("device_id", identity.deviceId)
                            put("device_pubkey_b64u", identity.devicePubkeyB64u)
                            put("enc_pub_key", identity.deviceEncPubKeyB64u)
                            put("enc_key_sig_b64u", encKeySig)
                            put("platform", platform)
                            put("device_name", deviceName)
                        }
                        val existingSessionToken = keystoreVault.getSessionToken()?.trim().orEmpty()
                        val claimReqBuilder = Request.Builder()
                            .url("$origin/api/v1/welcome/claim")
                            .post(claimBody.toString().toByteArray(Charsets.UTF_8).toRequestBody(JSON_MEDIA_TYPE))
                            .header("Accept", "application/json")
                            .header("X-Device-Id", identity.deviceId)
                        if (existingSessionToken.isNotEmpty()) {
                            claimReqBuilder.header("Authorization", "Bearer $existingSessionToken")
                            if (existingSessionToken.startsWith("tp1s.")) {
                                claimReqBuilder.header("X-Teleport-Session", existingSessionToken)
                            }
                        }
                        val claimResp = executeCancellableCall(claimReqBuilder.build())
                        recordServerDateHeader(claimResp.dateHeader)
                        val claimJson = try {
                            if (claimResp.bodyText.trim().startsWith("{")) JSONObject(claimResp.bodyText) else null
                        } catch (_: Exception) {
                            null
                        }
                        ApiResponse(
                            statusCode = claimResp.statusCode,
                            bodyText = claimResp.bodyText,
                            json = claimJson
                        )
                    } finally {
                        identity.zeroizeSensitiveCopies()
                    }
                }
            )

            val claimJson = claimApiResp.json
            if (!claimApiResp.isSuccessful || claimJson == null || !claimJson.optBoolean("ok", false)) {
                throw buildWorkerApiException(claimApiResp)
            }

            val envelopeB64u = claimJson.optString("envelope_b64u", "").trim()
            val serverTier = claimJson.optString("device_tier", if (isTv) "leaf" else "trusted").trim()
            val userHash = claimJson.optString("user_hash", "").trim()
            val sessionToken = claimJson.optString("session_token", "").trim().ifEmpty { null }
            if (envelopeB64u.isEmpty() || userHash.isEmpty()) {
                throw SecurityException("WELCOME_CLAIM_INCOMPLETE_RESPONSE")
            }
            if (isTv && serverTier != "leaf") {
                throw SecurityException("WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK")
            }

            val payload = TeleportCryptoV2.openWelcomeEnvelopeV1(
                envelopeB64u = envelopeB64u,
                code16 = normalizedCode,
                inviteId = cleanInviteId,
                expectedDeviceTier = serverTier,
                expectedRole = "vip"
            )

            keystoreVault.saveWelcomeEnvelopeMaterial(
                payload = payload,
                userHash = userHash,
                sessionToken = sessionToken,
                isLeafTvDevice = isTv,
                allowTofuReplace = allowTofuReplace
            )

            // Verify persisted hardware-wrapped key via disk readback BEFORE permanently wiping server envelope
            val activeKeyB64u = payload.appKeys[payload.activeAppKeyVersion]
                ?: throw SecurityException("WELCOME_ACTIVE_KEY_MISSING")
            val activeKeyRaw = TeleportCryptoV2.decodeRawPublicKey32(activeKeyB64u, "active_app_key")
            val readbackOk = try {
                keystoreVault.verifyLiveAppKeyPersistedReadback(payload.activeAppKeyVersion, activeKeyRaw)
            } finally {
                Arrays.fill(activeKeyRaw, 0.toByte())
            }
            if (!readbackOk) {
                throw IOException("Schlüssel konnte im Tresor nicht rückgelesen werden — Einlösung sicher pausiert.")
            }

            // Phase 2: Send ACK so server permanently wipes envelope_b64u (with 1x transient retry)
            var ackConfirmed = false
            val ackIdentity = keystoreVault.getOrCreateDeviceIdentity()
            try {
                val ackBody = JSONObject().apply {
                    put("invite_id", cleanInviteId)
                    put("device_id", ackIdentity.deviceId)
                    put("claim_token_b64u", derived.claimTokenB64u)
                }
                val ackBodyBytes = ackBody.toString().toByteArray(Charsets.UTF_8)
                for (ackAttempt in 0..1) {
                    try {
                        val ackHeaders = buildPureDeviceAuthHeaders("POST", "/api/v1/welcome/ack", ackIdentity, ackBodyBytes)
                        val ackBuilder = Request.Builder()
                            .url("$origin/api/v1/welcome/ack")
                            .post(ackBodyBytes.toRequestBody(JSON_MEDIA_TYPE))
                            .header("Accept", "application/json")
                        if (!sessionToken.isNullOrBlank()) {
                            ackBuilder.header("Authorization", "Bearer $sessionToken")
                            ackBuilder.header("X-Teleport-Session", sessionToken)
                        }
                        for ((k, v) in ackHeaders) {
                            ackBuilder.header(k, v)
                        }
                        val ackResp = executeCancellableCall(ackBuilder.build())
                        if (ackResp.isSuccessful) {
                            ackConfirmed = true
                            break
                        }
                        if (ackResp.statusCode in 400..499 && ackResp.statusCode != 429) {
                            break
                        }
                    } catch (_: Exception) {
                        ackConfirmed = false
                    }
                    if (ackAttempt == 0) {
                        delay(350L)
                    }
                }
            } finally {
                ackIdentity.zeroizeSensitiveCopies()
            }

            return@withContext VipAccessRedeemResult(
                kind = "invite",
                userHash = userHash,
                deviceTier = payload.deviceTier,
                activeKeyVersion = payload.activeAppKeyVersion,
                r2SnapshotPublicUrl = payload.r2SnapshotPublicUrl,
                ackConfirmed = ackConfirmed
            )
        } finally {
            derived.close()
        }
    }

    /**
     * Redeems a revocable VIP Club Card (`TPCARD1:<id>.<secret>` or `#card=<id>.<secret>`).
     */
    suspend fun redeemClubCard(
        rawCardInput: String,
        serverUrl: String? = null,
        allowTofuReplace: Boolean = false,
        allowReplaceExistingAccount: Boolean = false
    ): VipAccessRedeemResult = withContext(Dispatchers.IO) {
        try {
            syncServerClockOffset(serverUrl = serverUrl, force = false)
        } catch (_: Exception) {
        }
        val origin = resolveOriginOrThrow(serverUrl)
        val isTv = isCurrentDeviceLeafTv()
        val platform = contractPlatformValue()
        val deviceName = defaultDeviceName()

        val parsed = TeleportCryptoV2.parseClubCardPayloadV1(rawCardInput)
        val derived = TeleportCryptoV2.deriveClubCardKeysV1(parsed)
        try {
            val claimApiResp = executeWithDeviceRevokedAutoRotation(
                hasActiveLocalBrAccount = { keystoreVault.hasActiveLocalBrAccountWithLiveKeys() },
                existingAccountUserHash = { keystoreVault.getUserHash().orEmpty() },
                allowReplaceExistingAccount = allowReplaceExistingAccount,
                rotateDeviceIdentityOnly = { keystoreVault.rotateDeviceIdentityOnly() },
                executeAttempt = {
                    val identity = keystoreVault.getOrCreateDeviceIdentity()
                    try {
                        val encKeySig = signK2DeviceEncBind(identity)
                        val claimBody = JSONObject().apply {
                            put("card_id", parsed.cardId)
                            put("claim_token_b64u", derived.claimTokenB64u)
                            put("device_id", identity.deviceId)
                            put("device_pubkey_b64u", identity.devicePubkeyB64u)
                            put("enc_pub_key", identity.deviceEncPubKeyB64u)
                            put("enc_key_sig_b64u", encKeySig)
                            put("platform", platform)
                            put("device_name", deviceName)
                        }
                        val existingSessionToken = keystoreVault.getSessionToken()?.trim().orEmpty()
                        val claimReqBuilder = Request.Builder()
                            .url("$origin/api/v1/club-card/claim")
                            .post(claimBody.toString().toByteArray(Charsets.UTF_8).toRequestBody(JSON_MEDIA_TYPE))
                            .header("Accept", "application/json")
                            .header("X-Device-Id", identity.deviceId)
                        if (existingSessionToken.isNotEmpty()) {
                            claimReqBuilder.header("Authorization", "Bearer $existingSessionToken")
                            if (existingSessionToken.startsWith("tp1s.")) {
                                claimReqBuilder.header("X-Teleport-Session", existingSessionToken)
                            }
                        }
                        val claimResp = executeCancellableCall(claimReqBuilder.build())
                        recordServerDateHeader(claimResp.dateHeader)
                        val claimJson = try {
                            if (claimResp.bodyText.trim().startsWith("{")) JSONObject(claimResp.bodyText) else null
                        } catch (_: Exception) {
                            null
                        }
                        ApiResponse(
                            statusCode = claimResp.statusCode,
                            bodyText = claimResp.bodyText,
                            json = claimJson
                        )
                    } finally {
                        identity.zeroizeSensitiveCopies()
                    }
                }
            )

            val claimJson = claimApiResp.json
            if (!claimApiResp.isSuccessful || claimJson == null || !claimJson.optBoolean("ok", false)) {
                throw buildWorkerApiException(claimApiResp)
            }

            val envelopeB64u = claimJson.optString("envelope_b64u", "").trim()
            val serverTier = claimJson.optString("device_tier", if (isTv) "leaf" else "trusted").trim()
            val userHash = claimJson.optString("user_hash", "").trim()
            val sessionToken = claimJson.optString("session_token", "").trim().ifEmpty { null }
            if (envelopeB64u.isEmpty() || userHash.isEmpty()) {
                throw SecurityException("CLUBCARD_CLAIM_INCOMPLETE_RESPONSE")
            }
            if (isTv && serverTier != "leaf") {
                throw SecurityException("WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK")
            }

            val payload = TeleportCryptoV2.openClubCardEnvelopeV1(
                envelopeB64u = envelopeB64u,
                card = parsed,
                expectedDeviceTier = serverTier,
                expectedRole = "vip"
            )

            keystoreVault.saveWelcomeEnvelopeMaterial(
                payload = payload,
                userHash = userHash,
                sessionToken = sessionToken,
                isLeafTvDevice = isTv,
                allowTofuReplace = allowTofuReplace
            )

            return@withContext VipAccessRedeemResult(
                kind = "club_card",
                userHash = userHash,
                deviceTier = payload.deviceTier,
                activeKeyVersion = payload.activeAppKeyVersion,
                r2SnapshotPublicUrl = payload.r2SnapshotPublicUrl,
                ackConfirmed = true
            )
        } finally {
            derived.close()
            parsed.close()
        }
    }

    /**
     * Unified smart redeemer for Smartphone / Tablet onboarding:
     * 1. Magic Link `#inv=<id>.<code16>` or `#card=<id>.<secret>`
     * 2. VIP Club Card (`TPCARD1:...`)
     * 3. VIP Welcome Invite (`<invite_id>.<XXXX-XXXX-XXXX-XXXX>` or bare `code16` with `inviteIdHint`)
     * 4. Silent legacy `TPKEY1:` fallback (`importInviteBundleAndBootstrap`)
     */
    suspend fun redeemAccessCodeSmart(
        rawInput: String,
        serverUrl: String? = null,
        inviteIdHint: String? = null,
        allowTofuReplace: Boolean = false,
        allowReplaceExistingAccount: Boolean = false
    ): VipAccessRedeemResult = withContext(Dispatchers.IO) {
        val trimmed = TeleportCryptoV2.stripInvisibleKeyChars(rawInput).trim()
        require(trimmed.isNotEmpty()) { "Bitte gib einen gültigen VIP-Zugangscode oder Einladungslink ein." }

        // 1. Magic Link Fragment (#inv=... / #card=...)
        val magic = TeleportCryptoV2.parseMagicLinkFragment(trimmed)
        if (magic != null) {
            val effectiveOrigin = serverUrl ?: magic.originHint
            return@withContext if (magic.kind == "club_card") {
                redeemClubCard(
                    "TPCARD1:${magic.id}.${magic.secret}",
                    effectiveOrigin,
                    allowTofuReplace,
                    allowReplaceExistingAccount
                )
            } else {
                redeemWelcomeInvite(
                    magic.id,
                    magic.secret,
                    effectiveOrigin,
                    allowTofuReplace,
                    allowReplaceExistingAccount
                )
            }
        }

        fun requireOriginForBareCode(kindHint: String): String {
            val raw = serverUrl ?: ServerConfigStore.getActiveUrl(appContext)
            val resolved = ServerConfigStore.extractOrigin(raw)
            if (resolved.isNullOrBlank() || ServerConfigStore.isOfflineOrigin(resolved)) {
                throw IllegalStateException(
                    "Noch keine Server-URL konfiguriert — für einen nackten $kindHint bitte den vollständigen Link mit https://…#inv= (oder #card=) einfügen, oder zuerst im Schritt 1 deine Server-URL verbinden."
                )
            }
            return resolved
        }

        // 2. Explicit VIP Club Card (`TPCARD1:...` or `cc_<id>.<secret>`, even embedded in chat text)
        val cardMatch = Regex("""(?:TPCARD1:)?(cc_[a-zA-Z0-9_-]{4,60}\.[A-Za-z0-9_-]{16,128})""", RegexOption.IGNORE_CASE).find(trimmed)
        if (cardMatch != null) {
            val origin = requireOriginForBareCode("Clubkarten-Code")
            return@withContext redeemClubCard(
                "TPCARD1:${cardMatch.groupValues[1]}",
                origin,
                allowTofuReplace,
                allowReplaceExistingAccount
            )
        }
        val explicitCardMatch = Regex("""TPCARD1:[^\s]+""", RegexOption.IGNORE_CASE).find(trimmed)
        if (explicitCardMatch != null) {
            val origin = requireOriginForBareCode("Clubkarten-Code")
            return@withContext redeemClubCard(
                explicitCardMatch.value,
                origin,
                allowTofuReplace,
                allowReplaceExistingAccount
            )
        }

        // 3. Silent Legacy `TPKEY1:` fallback (case-insensitive, URL-encoded, or `#tp_invite=`)
        if (
            Regex("""TPKEY1(?::|%3A)""", RegexOption.IGNORE_CASE).containsMatchIn(trimmed) ||
            Regex("""(?:^|[#&?])tp_invite=""", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)
        ) {
            importInviteBundleAndBootstrap(
                rawInput = trimmed,
                serverUrl = serverUrl
            )
            return@withContext VipAccessRedeemResult(
                kind = "legacy_tpkey1",
                userHash = keystoreVault.getUserHash().orEmpty(),
                deviceTier = "trusted",
                activeKeyVersion = keystoreVault.getCurrentKeyVersion(),
                r2SnapshotPublicUrl = keystoreVault.getR2SnapshotPublicUrl(),
                ackConfirmed = true
            )
        }

        // 4. `<invite_id>.<code16>` pair (even embedded in chat text)
        val pairMatch = Regex("""\b([a-zA-Z0-9_-]{8,32})\.([A-Za-z0-9\u2010-\u2015\u2212-]{16,24})\b""").find(trimmed)
        if (pairMatch != null) {
            val left = pairMatch.groupValues[1]
            val right = pairMatch.groupValues[2]
            if (left.startsWith("cc_")) {
                val origin = requireOriginForBareCode("Clubkarten-Code")
                return@withContext redeemClubCard(
                    "TPCARD1:$left.$right",
                    origin,
                    allowTofuReplace,
                    allowReplaceExistingAccount
                )
            }
            val origin = requireOriginForBareCode("Einladungscode")
            return@withContext redeemWelcomeInvite(
                left,
                right,
                origin,
                allowTofuReplace,
                allowReplaceExistingAccount
            )
        }
        val dotIdx = trimmed.indexOf('.')
        if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
            val left = trimmed.substring(0, dotIdx).trim()
            val right = trimmed.substring(dotIdx + 1).trim()
            if (left.startsWith("cc_")) {
                val origin = requireOriginForBareCode("Clubkarten-Code")
                return@withContext redeemClubCard(
                    "TPCARD1:$left.$right",
                    origin,
                    allowTofuReplace,
                    allowReplaceExistingAccount
                )
            }
            val origin = requireOriginForBareCode("Einladungscode")
            return@withContext redeemWelcomeInvite(
                left,
                right,
                origin,
                allowTofuReplace,
                allowReplaceExistingAccount
            )
        }

        // 5. Bare 16-char VIP code + optional inviteIdHint
        val cleanHint = inviteIdHint?.trim()?.ifEmpty { null }
        if (cleanHint != null) {
            val origin = requireOriginForBareCode("Einladungscode")
            return@withContext redeemWelcomeInvite(
                cleanHint,
                trimmed,
                origin,
                allowTofuReplace,
                allowReplaceExistingAccount
            )
        }

        throw IllegalArgumentException(
            "Bitte füge den vollständigen VIP-Einladungslink (https://…#inv=…) oder Code (mit Einladungs-ID, z. B. inv_….XXXX-XXXX-XXXX-XXXX) ein."
        )
    }

    /**
     * Best-effort helper to resolve `r2_snapshot_public_url` from vault cache or `/api/tma/vault/config`.
     */
    suspend fun resolveR2SnapshotPublicUrlBestEffort(serverUrl: String? = null): String? = withContext(Dispatchers.IO) {
        val cached = keystoreVault.getR2SnapshotPublicUrl()
        if (!cached.isNullOrBlank()) return@withContext cached
        return@withContext try {
            val origin = resolveOriginOrThrow(serverUrl)
            if (ServerConfigStore.isOfflineOrigin(origin)) return@withContext null
            val resp = executeAuthenticatedRequestWithAutoRetry(
                method = "GET",
                url = "$origin/api/tma/vault/config",
                payload = null,
                serverUrl = serverUrl
            )
            if (resp.isSuccessful && resp.json != null) {
                val r2 = TeleportCryptoV2.normalizePublicHttpsOriginUrl(
                    resp.json.optString("r2_snapshot_public_url", "").trim().ifEmpty { null }
                )
                if (r2 != null) {
                    keystoreVault.updateR2SnapshotPublicUrl(r2)
                }
                r2
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private class HttpUnauthorizedException(message: String) : IOException(message)
}
