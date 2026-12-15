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

object ServerConfigStore {
    private const val PREFS_NAME = "teleport_native_prefs"
    private const val KEY_ACTIVE_URL = "active_server_url"
    private const val KEY_RECENT_URLS = "recent_server_urls"
    private const val MAX_RECENT = 5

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
        val saved = prefs.getString(KEY_ACTIVE_URL, null)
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
            .putString(KEY_ACTIVE_URL, valid)
            .putString(KEY_RECENT_URLS, trimmedRecents.joinToString("\n"))
            .apply()
        return valid
    }

    fun getRecentUrls(context: Context): List<String> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_RECENT_URLS, "") ?: ""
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
                    lastErr = "Server antwortete mit HTTP $code."
                }
            } catch (e: Exception) {
                lastErr = e.localizedMessage ?: "TLS- oder Verbindungsfehler."
            }
        }
        return Pair(false, lastErr)
    }
}
