package com.teleport.app

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

object ServerConfigStore {
    private const val PREFS_NAME = "teleport_native_prefs"
    private const val KEY_ACTIVE_URL = "active_server_url"
    private const val KEY_RECENT_URLS = "recent_server_urls"
    private const val MAX_RECENT = 5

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
                cleanHost.startsWith("127.") ||
                cleanHost.startsWith("0.") ||
                cleanHost.startsWith("169.254.") ||
                cleanHost == "::" ||
                cleanHost == "::0" ||
                cleanHost == "::1" ||
                cleanHost == "0:0:0:0:0:0:0:0" ||
                cleanHost == "0:0:0:0:0:0:0:1" ||
                cleanHost.startsWith("fe8") ||
                cleanHost.startsWith("fe9") ||
                cleanHost.startsWith("fea") ||
                cleanHost.startsWith("feb") ||
                cleanHost.startsWith("::ffff:127.") ||
                cleanHost.startsWith("::ffff:169.254.") ||
                cleanHost.startsWith("::ffff:0.") ||
                cleanHost.startsWith("::ffff:7f") ||
                cleanHost.startsWith("::ffff:a9fe:") ||
                cleanHost.startsWith("::ffff:0:")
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

    fun testServerReachability(httpsUrl: String, context: Context? = null): Pair<Boolean, String> {
        val origin = extractOrigin(httpsUrl) ?: return Pair(false, "Ungültige HTTPS-Adresse.")
        val testEndpoints = listOf(
            "$origin/health",
            "$origin/api/v1/health",
            "$origin/",
            "$origin/manifest.json",
            "$origin/api/apk/version",
            httpsUrl
        ).distinct()
        val customSslFactory = try {
            context?.let { TeleportAuthClient.buildFireOsTlsPair(it.applicationContext).first }
        } catch (_e: Exception) {
            null
        }
        var lastErr = "Server nicht erreichbar."
        for (endpoint in testEndpoints) {
            var conn: HttpsURLConnection? = null
            try {
                conn = (URL(endpoint).openConnection() as? HttpsURLConnection) ?: continue
                if (customSslFactory != null) {
                    conn.sslSocketFactory = customSslFactory
                }
                conn.requestMethod = "GET"
                conn.connectTimeout = 6000
                conn.readTimeout = 6000
                conn.instanceFollowRedirects = false
                conn.setRequestProperty("Accept", "application/json, text/html")
                val code = conn.responseCode
                val localNowMs = System.currentTimeMillis()
                val headerDateMs = conn.date
                var bodyPreview = ""
                try {
                    val stream = if (code in 200..399) conn.inputStream else conn.errorStream
                    if (stream != null) {
                        stream.use { input ->
                            val out = ByteArrayOutputStream(1024)
                            val buf = ByteArray(1024)
                            var remaining = 4096
                            while (remaining > 0) {
                                val readLen = input.read(buf, 0, minOf(buf.size, remaining))
                                if (readLen <= 0) break
                                out.write(buf, 0, readLen)
                                remaining -= readLen
                            }
                            if (out.size() > 0) {
                                bodyPreview = out.toString(Charsets.UTF_8.name())
                            }
                        }
                    }
                } catch (_e: Exception) {}

                if (code in 300..399) {
                    val loc = (conn.getHeaderField("Location") ?: "").trim()
                    if (loc.isEmpty()) {
                        lastErr = "Server lieferte unvollständige Weiterleitung (HTTP $code)."
                        continue
                    }
                    if (loc.startsWith("http://", ignoreCase = true)) {
                        lastErr = "Server leitet unsicher auf HTTP um."
                        continue
                    }
                    val resolvedTarget = try {
                        URL(URL(endpoint), loc).toString()
                    } catch (_e: Exception) {
                        ""
                    }
                    val targetOrigin = extractOrigin(resolvedTarget)
                    if (targetOrigin == null || !targetOrigin.equals(origin, ignoreCase = true)) {
                        lastErr = "Server leitet auf eine fremde Domain um."
                        continue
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
            } catch (e: Exception) {
                lastErr = e.localizedMessage ?: "TLS- oder Verbindungsfehler."
            } finally {
                try { conn?.disconnect() } catch (_e: Exception) {}
            }
        }
        return Pair(false, lastErr)
    }
}
