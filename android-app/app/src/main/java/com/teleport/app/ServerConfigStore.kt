package com.teleport.app

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URI
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

data class HydraFailoverAnchor(
    val keyVersion: Int,
    val seq: Long,
    val origins: List<String>,
    val tsSec: Long
)

data class EmergencyCatalogSnapshot(
    val keyVersion: Int,
    val catalogRevisionId: Long,
    val payloadJson: String
)

object ServerConfigStore {
    private const val PREFS_NAME = "teleport_native_prefs"
    private const val PREF_ACTIVE_URL = "active_server_url"
    private const val PREF_RECENT_URLS = "recent_server_urls"
    private const val PREF_HYDRA_ORIGINS = "hydra_failover_origins"
    private const val PREF_LAST_FAILOVER_SEQ = "hydra_last_failover_seq"
    private const val PREF_BEACON_CHAT_ID = "beacon_chat_id"
    private const val MAX_RECENT = 5
    private val TP1_ANCHOR_REGEX = Regex("TP1\\.(\\d+)\\.([A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]{86})")

    private val RFC1918_172_REGEX = Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val CGNAT_100_REGEX = Regex("^100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")
    private val IPV6_ULA_REGEX = Regex("^f[cd][0-9a-f]{2}:.*")
    private val IPV4_MAPPED_172_REGEX = Regex("^::ffff:172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val IPV4_MAPPED_CGNAT_REGEX = Regex("^::ffff:100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")
    private val IPV4_MAPPED_HEX_10_REGEX = Regex("^::ffff:0?a[0-9a-f]{2}:.*")
    private val IPV4_MAPPED_HEX_172_REGEX = Regex("^::ffff:ac1[0-9a-f]:.*")

    fun detectDevicePlatform(context: Context): String {
        val manufacturer = (Build.MANUFACTURER ?: "").lowercase()
        val model = (Build.MODEL ?: "").lowercase()
        val uiModeManager = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        val isTvUiMode = uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
        val hasLeanback = context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        val hasTouch = context.packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
        val hasAmazonFireTvFeature = context.packageManager.hasSystemFeature("amazon.hardware.fire_tv")

        if (manufacturer.contains("amazon")) {
            if (hasAmazonFireTvFeature || model.startsWith("aft") || isTvUiMode || (hasLeanback && !hasTouch)) {
                return "FireTV"
            }
            return "Mobile"
        }
        if (isTvUiMode || (hasLeanback && !hasTouch)) {
            return "AndroidTV"
        }
        return "Mobile"
    }

    fun isTvPlatform(platform: String): Boolean {
        return platform == "FireTV" || platform == "AndroidTV"
    }

    fun normalizeAndValidateHttpsUrl(rawInput: String?): String? {
        val trimmed = (rawInput ?: "").trim()
        if (trimmed.isEmpty() || trimmed.length > 512) return null
        if (trimmed.any { it.isWhitespace() || it.code < 32 || it == '\\' }) return null

        val hasSchemeWithoutSlashes = !trimmed.startsWith("https://", ignoreCase = true) &&
            !trimmed.contains("://") &&
            trimmed.contains(":") &&
            !trimmed.matches(Regex("^[^/:]+:\\d{1,5}(?:/.*)?$"))
        if (hasSchemeWithoutSlashes) return null

        val withScheme = when {
            trimmed.startsWith("https://", ignoreCase = true) -> trimmed
            trimmed.contains("://") -> return null // Reject http://, file://, javascript:, data:, etc.
            else -> "https://$trimmed"
        }

        return try {
            val uri = Uri.parse(withScheme)
            val javaUri = URI(withScheme)
            val scheme = uri.scheme?.lowercase() ?: return null
            if (scheme != "https" || javaUri.scheme?.lowercase() != "https") return null
            if (!uri.userInfo.isNullOrEmpty() || !javaUri.rawUserInfo.isNullOrEmpty()) return null
            val host = uri.host?.lowercase()?.trim() ?: return null
            val javaHost = javaUri.host?.lowercase()?.trim() ?: return null
            if (host != javaHost) return null
            if (host.isEmpty() || !host.contains(".") || host.endsWith(".")) return null
            val cleanHost = host.removePrefix("[").removeSuffix("]")
            if (cleanHost == "localhost" ||
                cleanHost.endsWith(".localhost") ||
                cleanHost.endsWith(".local") ||
                cleanHost.startsWith("127.") ||
                cleanHost.startsWith("0.") ||
                cleanHost.startsWith("10.") ||
                cleanHost.startsWith("169.254.") ||
                cleanHost.startsWith("192.168.") ||
                RFC1918_172_REGEX.matches(cleanHost) ||
                CGNAT_100_REGEX.matches(cleanHost) ||
                cleanHost == "::" ||
                cleanHost == "::0" ||
                cleanHost == "::1" ||
                cleanHost == "0:0:0:0:0:0:0:0" ||
                cleanHost == "0:0:0:0:0:0:0:1" ||
                cleanHost.startsWith("fe8") ||
                cleanHost.startsWith("fe9") ||
                cleanHost.startsWith("fea") ||
                cleanHost.startsWith("feb") ||
                IPV6_ULA_REGEX.matches(cleanHost) ||
                cleanHost.startsWith("::ffff:127.") ||
                cleanHost.startsWith("::ffff:169.254.") ||
                cleanHost.startsWith("::ffff:0.") ||
                cleanHost.startsWith("::ffff:10.") ||
                cleanHost.startsWith("::ffff:192.168.") ||
                IPV4_MAPPED_172_REGEX.matches(cleanHost) ||
                IPV4_MAPPED_CGNAT_REGEX.matches(cleanHost) ||
                cleanHost.startsWith("::ffff:7f") ||
                cleanHost.startsWith("::ffff:a9fe:") ||
                cleanHost.startsWith("::ffff:c0a8:") ||
                cleanHost.startsWith("::ffff:0:") ||
                IPV4_MAPPED_HEX_10_REGEX.matches(cleanHost) ||
                IPV4_MAPPED_HEX_172_REGEX.matches(cleanHost)
            ) return null

            val portPart = if (uri.port in 1..65535 && uri.port != 443) ":${uri.port}" else ""
            val cleanPath = (uri.encodedPath ?: "").trimEnd('/')
            val queryPart = if (!uri.encodedQuery.isNullOrEmpty()) "?${uri.encodedQuery}" else ""
            "https://$host$portPart$cleanPath$queryPart"
        } catch (_e: Exception) {
            null
        }
    }

    fun extractOrigin(httpsUrl: String?): String? {
        if (httpsUrl.isNullOrBlank()) return null
        return try {
            val uri = Uri.parse(httpsUrl)
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host?.lowercase() ?: return null
            if (scheme != "https" || host.isEmpty()) return null
            val portPart = if (uri.port in 1..65535 && uri.port != 443) ":${uri.port}" else ""
            "https://$host$portPart"
        } catch (_e: Exception) {
            null
        }
    }

    fun isOfflineOrigin(rawUrlOrOrigin: String?): Boolean {
        val origin = extractOrigin(rawUrlOrOrigin) ?: return false
        return origin.equals(TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN, ignoreCase = true)
    }

    fun getActiveUrl(context: Context): String? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(PREF_ACTIVE_URL, null)
        return normalizeAndValidateHttpsUrl(saved)
    }

    fun saveActiveUrl(context: Context, rawUrl: String): String? {
        val valid = normalizeAndValidateHttpsUrl(rawUrl) ?: return null
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val recents = getRecentUrls(context).toMutableList()
        recents.removeAll { it.equals(valid, ignoreCase = true) }
        recents.add(0, valid)
        val trimmedRecents = recents.take(MAX_RECENT)
        prefs.edit()
            .putString(PREF_ACTIVE_URL, valid)
            .putString(PREF_RECENT_URLS, trimmedRecents.joinToString("\n"))
            .apply()
        return valid
    }

    fun getRecentUrls(context: Context): List<String> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(PREF_RECENT_URLS, "") ?: ""
        return raw.split("\n")
            .mapNotNull { normalizeAndValidateHttpsUrl(it) }
            .distinct()
            .take(MAX_RECENT)
    }

    private fun parseHttpDateHeaderMs(dateHeader: String?): Long {
        val raw = dateHeader?.trim().orEmpty()
        if (raw.isEmpty()) return 0L
        return try {
            val fmt = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("GMT")
            }
            fmt.parse(raw)?.time ?: 0L
        } catch (_e: Exception) {
            0L
        }
    }

    private fun buildReachabilityClient(context: Context?): OkHttpClient {
        if (context != null) {
            try {
                val baseClient = TelePortApplication.from(context).authClient.httpClient
                return baseClient.newBuilder()
                    .dns(TeleportAuthClient.PublicOnlyDns)
                    .connectTimeout(6, TimeUnit.SECONDS)
                    .readTimeout(6, TimeUnit.SECONDS)
                    .writeTimeout(6, TimeUnit.SECONDS)
                    .followRedirects(false)
                    .followSslRedirects(false)
                    .build()
            } catch (_e: Exception) {
                return TeleportAuthClient.buildOkHttpClient(context).newBuilder()
                    .connectTimeout(6, TimeUnit.SECONDS)
                    .readTimeout(6, TimeUnit.SECONDS)
                    .writeTimeout(6, TimeUnit.SECONDS)
                    .build()
            }
        }
        return OkHttpClient.Builder()
            .dns(TeleportAuthClient.PublicOnlyDns)
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .writeTimeout(6, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    fun testServerReachability(httpsUrl: String, context: Context? = null): Pair<Boolean, String> {
        val normalized = normalizeAndValidateHttpsUrl(httpsUrl) ?: return Pair(false, "Ungültige HTTPS-Adresse.")
        val origin = extractOrigin(normalized) ?: return Pair(false, "Ungültige HTTPS-Adresse.")
        val testEndpoints = listOf(
            "$origin/health",
            "$origin/api/v1/health",
            "$origin/",
            "$origin/manifest.json",
            "$origin/api/apk/version",
            normalized
        ).distinct()
        val client = buildReachabilityClient(context)
        var lastErr = "Server nicht erreichbar."
        for (endpoint in testEndpoints) {
            try {
                val req = Request.Builder()
                    .url(endpoint)
                    .get()
                    .header("Accept", "application/json, text/html")
                    .header("Referrer-Policy", "no-referrer")
                    .build()
                client.newCall(req).execute().use { resp ->
                    val code = resp.code
                    val localNowMs = System.currentTimeMillis()
                    val headerDateMs = parseHttpDateHeaderMs(resp.header("Date"))
                    val bodyPreview = try {
                        TeleportAuthClient.readBoundedResponseBody(resp.body, maxBytes = 4096)
                    } catch (_e: Exception) {
                        ""
                    }

                    if (code in 300..399) {
                        val loc = (resp.header("Location") ?: "").trim()
                        if (loc.isEmpty()) {
                            lastErr = "Server lieferte unvollständige Weiterleitung (HTTP $code)."
                            return@use
                        }
                        if (loc.startsWith("http://", ignoreCase = true)) {
                            lastErr = "Server leitet unsicher auf HTTP um."
                            return@use
                        }
                        val resolvedTarget = try {
                            URL(URL(endpoint), loc).toString()
                        } catch (_e: Exception) {
                            ""
                        }
                        val targetOrigin = extractOrigin(resolvedTarget)
                        if (targetOrigin == null || !targetOrigin.equals(origin, ignoreCase = true)) {
                            lastErr = "Server leitet auf eine fremde Domain um."
                            return@use
                        }
                        if (headerDateMs > 0L) {
                            TeleportAuthClient.recordServerTimeMs(headerDateMs, localNowMs)
                        }
                        return Pair(true, "Verbindung erfolgreich (HTTP $code)")
                    }
                    if (code in 200..299) {
                        var parsedServerTimeMs = 0L
                        if (bodyPreview.trim().startsWith("{")) {
                            try {
                                val json = org.json.JSONObject(bodyPreview)
                                parsedServerTimeMs = json.optLong("server_time_ms", 0L)
                            } catch (_e: Exception) {}
                        }
                        if (parsedServerTimeMs <= 0L && headerDateMs > 0L) {
                            parsedServerTimeMs = headerDateMs
                        }
                        if (parsedServerTimeMs > 0L) {
                            TeleportAuthClient.recordServerTimeMs(parsedServerTimeMs, localNowMs)
                        }
                        return Pair(true, "Verbindung erfolgreich (HTTP $code)")
                    }
                    val detectedErrCode = TeleportErrorTranslator.extractErrorCode(bodyPreview)
                    if (detectedErrCode != null) {
                        return Pair(false, "HTTP $code: $bodyPreview")
                    }
                    lastErr = "Server antwortete mit HTTP $code."
                }
            } catch (e: Exception) {
                lastErr = e.localizedMessage ?: "TLS- oder Verbindungsfehler."
            }
        }
        return Pair(false, lastErr)
    }

    fun saveHydraOrigins(context: Context, origins: List<String>, seq: Long) {
        val cleanOrigins = origins.mapNotNull { extractOrigin(normalizeAndValidateHttpsUrl(it)) }.distinct()
        if (cleanOrigins.isEmpty()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val prevSeq = prefs.getLong(PREF_LAST_FAILOVER_SEQ, 0L)
        if (seq <= 0L || seq < prevSeq) return
        prefs.edit()
            .putString(PREF_HYDRA_ORIGINS, cleanOrigins.joinToString("\n"))
            .putLong(PREF_LAST_FAILOVER_SEQ, seq)
            .apply()
    }

    fun getHydraOrigins(context: Context): List<String> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(PREF_HYDRA_ORIGINS, "") ?: ""
        return raw.split("\n")
            .mapNotNull { extractOrigin(normalizeAndValidateHttpsUrl(it)) }
            .distinct()
    }

    fun getLastFailoverSeq(context: Context): Long {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(PREF_LAST_FAILOVER_SEQ, 0L)
    }

    fun resolveHealthyFailoverOrigin(context: Context, failedOrigin: String? = null): String? {
        val candidates = getHydraOrigins(context)
            .filter { cand -> failedOrigin == null || !cand.equals(failedOrigin.trimEnd('/'), ignoreCase = true) }
        if (candidates.isEmpty()) return null
        val client = OkHttpClient.Builder()
            .dns(TeleportAuthClient.PublicOnlyDns)
            .connectTimeout(1500, TimeUnit.MILLISECONDS)
            .readTimeout(1500, TimeUnit.MILLISECONDS)
            .writeTimeout(1500, TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
        for (origin in candidates) {
            try {
                val req = Request.Builder()
                    .url("$origin/health")
                    .get()
                    .header("Accept", "application/json")
                    .header("Referrer-Policy", "no-referrer")
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (resp.isSuccessful) {
                        saveActiveUrl(context, origin)
                        return origin
                    }
                }
            } catch (_e: Exception) {
                // Try next standby origin
            }
        }
        return null
    }

    fun verifyAndDecryptTp1FailoverAnchor(
        descriptionText: String,
        adminPubKey32: ByteArray,
        resolveLiveAppKey: (Int) -> ByteArray?,
        lastSeenSeq: Long = 0L
    ): HydraFailoverAnchor {
        val match = TP1_ANCHOR_REGEX.find(descriptionText)
            ?: throw SecurityException("HYDRA_TP1_ANCHOR_NOT_FOUND")
        val kv = match.groupValues[1].toIntOrNull()
            ?: throw SecurityException("INVALID_KEY_VERSION")
        if (kv <= 0) throw SecurityException("INVALID_KEY_VERSION")
        val payloadB64u = match.groupValues[2]
        val sigB64u = match.groupValues[3]

        // STRICT Verify-before-Decrypt: verify Ed25519 signature BEFORE decrypting AES-GCM!
        val signingInput = "TP1.$kv.$payloadB64u".toByteArray(Charsets.UTF_8)
        val sigBytes = TeleportCryptoV2.decodeBase64Url(sigB64u)
        if (!TeleportCrypto.verifyEd25519(adminPubKey32, signingInput, sigBytes)) {
            throw SecurityException("HYDRA_TP1_SIGNATURE_INVALID")
        }

        val liveAppKey = resolveLiveAppKey(kv)
            ?: throw SecurityException("HYDRA_LIVE_APP_KEY_MISSING:v$kv")
        var aesKeyBytes: ByteArray? = null
        var plainBytes: ByteArray? = null
        try {
            val packed = TeleportCryptoV2.decodeBase64Url(payloadB64u)
            if (packed.size < 16 + 12 + 16 + 2) {
                throw SecurityException("HYDRA_TP1_PAYLOAD_TOO_SHORT")
            }
            val salt = packed.copyOfRange(0, 16)
            val iv = packed.copyOfRange(16, 28)
            val ct = packed.copyOfRange(28, packed.size)
            val infoBytes = "v1.5|failover|$kv".toByteArray(Charsets.UTF_8)
            val derivedAesKey = TeleportCrypto.hkdfSha256(liveAppKey, salt, infoBytes, 32)
            aesKeyBytes = derivedAesKey

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(derivedAesKey, "AES"), GCMParameterSpec(128, iv))
            cipher.updateAAD(infoBytes)
            plainBytes = cipher.doFinal(ct)
            val json = org.json.JSONObject(String(plainBytes, Charsets.UTF_8))
            val seq = json.optLong("seq", 0L)
            val ts = json.optLong("ts", 0L)
            if (seq <= 0L) throw SecurityException("HYDRA_TP1_INVALID_SEQ")
            if (seq <= lastSeenSeq) {
                throw SecurityException("HYDRA_TP1_ROLLBACK_REJECTED: seq=$seq <= lastSeenSeq=$lastSeenSeq")
            }
            val arr = json.optJSONArray("o") ?: throw SecurityException("HYDRA_TP1_INVALID_ORIGINS")
            val validOrigins = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val clean = extractOrigin(normalizeAndValidateHttpsUrl(arr.optString(i, "")))
                if (clean != null && !validOrigins.contains(clean)) {
                    validOrigins.add(clean)
                }
            }
            if (validOrigins.isEmpty()) throw SecurityException("HYDRA_TP1_INVALID_ORIGINS")
            return HydraFailoverAnchor(keyVersion = kv, seq = seq, origins = validOrigins, tsSec = ts)
        } finally {
            liveAppKey.fill(0)
            aesKeyBytes?.fill(0)
            plainBytes?.fill(0)
        }
    }

    fun saveBeaconChatId(context: Context, chatId: String?) {
        val clean = (chatId ?: "").trim()
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (clean.matches(Regex("^-100\\d{5,20}$"))) {
            prefs.edit().putString(PREF_BEACON_CHAT_ID, clean).apply()
        } else if (clean.isEmpty()) {
            prefs.edit().remove(PREF_BEACON_CHAT_ID).apply()
        }
    }

    fun getBeaconChatId(context: Context): String? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = (prefs.getString(PREF_BEACON_CHAT_ID, "") ?: "").trim()
        return if (saved.matches(Regex("^-100\\d{5,20}$"))) saved else null
    }

    private fun readUInt32Be(buf: ByteArray, off: Int): Long {
        return ((buf[off].toLong() and 0xFF) shl 24) or
            ((buf[off + 1].toLong() and 0xFF) shl 16) or
            ((buf[off + 2].toLong() and 0xFF) shl 8) or
            (buf[off + 3].toLong() and 0xFF)
    }

    private fun readUInt64Be(buf: ByteArray, off: Int): Long {
        var acc = 0L
        for (i in 0 until 8) {
            acc = (acc shl 8) or (buf[off + i].toLong() and 0xFF)
        }
        return acc
    }

    fun verifyAndDecryptEmergencyCatalogSnapshot(
        snapshotBytes: ByteArray,
        adminPubKey32: ByteArray,
        resolveLiveAppKey: (Int) -> ByteArray?,
        minCatalogRevisionId: Long = 0L
    ): EmergencyCatalogSnapshot {
        val headerLen = 49
        val sigLen = 64
        if (snapshotBytes.size < headerLen + 16 + sigLen) {
            throw SecurityException("TPDB_SNAPSHOT_TOO_SHORT")
        }
        if (snapshotBytes[0] != 0x54.toByte() ||
            snapshotBytes[1] != 0x50.toByte() ||
            snapshotBytes[2] != 0x44.toByte() ||
            snapshotBytes[3] != 0x42.toByte() ||
            snapshotBytes[4] != 0x01.toByte()
        ) {
            throw SecurityException("TPDB_INVALID_HEADER")
        }
        val unsignedLen = snapshotBytes.size - sigLen
        val unsignedBytes = snapshotBytes.copyOfRange(0, unsignedLen)
        val sigBytes = snapshotBytes.copyOfRange(unsignedLen, snapshotBytes.size)
        if (!TeleportCrypto.verifyEd25519(adminPubKey32, unsignedBytes, sigBytes)) {
            throw SecurityException("TPDB_SIGNATURE_INVALID")
        }
        val kv = readUInt32Be(snapshotBytes, 5).toInt()
        val rev = readUInt64Be(snapshotBytes, 9)
        val salt = snapshotBytes.copyOfRange(17, 33)
        val iv = snapshotBytes.copyOfRange(33, 45)
        val ctLen = readUInt32Be(snapshotBytes, 45).toInt()
        if (kv <= 0 || ctLen <= 16 || headerLen + ctLen != unsignedLen) {
            throw SecurityException("TPDB_LENGTH_MISMATCH")
        }
        if (rev <= minCatalogRevisionId) {
            throw SecurityException("TPDB_ROLLBACK_REJECTED: rev=$rev <= min=$minCatalogRevisionId")
        }
        val liveAppKey = resolveLiveAppKey(kv)
            ?: throw SecurityException("TPDB_LIVE_APP_KEY_MISSING:v$kv")
        val maxInflateBytes = 4 * 1024 * 1024 // 4 MiB safety cap (CONTRACT.md catalog deflate bound)
        var aesKeyBytes: ByteArray? = null
        var compressed: ByteArray? = null
        var plainBytes: ByteArray? = null
        val chunk = ByteArray(8192)
        val inflater = Inflater(true)
        try {
            val infoBytes = "v1.5|emergency-db|$kv".toByteArray(Charsets.UTF_8)
            val aadBytes = "v1.5|emergency-db|$kv|$rev".toByteArray(Charsets.UTF_8)
            val derivedAesKey = TeleportCrypto.hkdfSha256(liveAppKey, salt, infoBytes, 32)
            aesKeyBytes = derivedAesKey

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(derivedAesKey, "AES"), GCMParameterSpec(128, iv))
            cipher.updateAAD(aadBytes)
            compressed = cipher.doFinal(snapshotBytes.copyOfRange(headerLen, unsignedLen))
            inflater.setInput(compressed)
            val baos = java.io.ByteArrayOutputStream()
            var totalInflated = 0
            while (!inflater.finished()) {
                val n = inflater.inflate(chunk)
                if (n == 0) {
                    if (inflater.needsInput() || inflater.needsDictionary()) break
                } else {
                    totalInflated += n
                    if (totalInflated > maxInflateBytes) {
                        throw SecurityException("TPDB_INFLATE_LIMIT_EXCEEDED")
                    }
                    baos.write(chunk, 0, n)
                }
            }
            if (!inflater.finished()) {
                throw SecurityException("TPDB_INCOMPLETE_DEFLATE")
            }
            plainBytes = baos.toByteArray()
            return EmergencyCatalogSnapshot(
                keyVersion = kv,
                catalogRevisionId = rev,
                payloadJson = String(plainBytes, Charsets.UTF_8)
            )
        } finally {
            inflater.end()
            liveAppKey.fill(0)
            aesKeyBytes?.fill(0)
            compressed?.fill(0)
            plainBytes?.fill(0)
            chunk.fill(0)
        }
    }
}
