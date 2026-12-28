package com.teleport.app

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.webkit.WebResourceResponse
import coil.Coil
import coil.ImageLoader
import coil.annotation.ExperimentalCoilApi
import coil.disk.DiskCache
import coil.memory.MemoryCache
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.ResponseBody
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Teleport V1 – Shared Coil Poster Cache, TMDB URL Normalizer & Referrer-Sanitizing OkHttpClient.
 *
 * Features:
 * 1. Central `resolveTmdbImageUrl(raw, size)` normalizer for posters (`w342`/`w500`) and backdrops (`w780`/`w1280`).
 * 2. Shared `OkHttpClient` with Fire OS 6/7 root certificate support (`ISRG Root X1` & `GTS Root R1`).
 * 3. Strict `NoReferrerInterceptor`: removes any `Referer` / `Referrer` header and sets
 *    `Referrer-Policy: no-referrer` on all requests.
 * 4. Bounded MemoryCache & DiskCache tailored for 1-GB RAM Fire TV / Android TV sticks.
 */
object TeleportImageCache {

    private const val COIL_DISK_CACHE_DIR = "teleport_poster_coil_cache"
    private const val OKHTTP_IMAGE_CACHE_DIR = "teleport_poster_http_cache"
    private const val MAX_COIL_DISK_BYTES = 48L * 1024L * 1024L // 48 MB cap for standard devices
    private const val MAX_ULTRA_LOW_RAM_COIL_DISK_BYTES = 32L * 1024L * 1024L // 32 MB cap for 1-GB Fire TV sticks
    private const val MAX_OKHTTP_CACHE_BYTES = 24L * 1024L * 1024L // 24 MB HTTP cache on standard devices
    private const val MAX_LOW_RAM_OKHTTP_CACHE_BYTES = 6L * 1024L * 1024L // 6 MB HTTP cache on TV/low-RAM (Coil DiskCache already caches wv:<url>)
    private const val MAX_TV_MEMORY_CACHE_BYTES = 20 * 1024 * 1024 // 20 MB hard ceiling on 1-GB sticks
    private const val MAX_WEBVIEW_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB per poster/backdrop cap
    private const val MAX_WEBVIEW_META_BYTES = 256L
    private val ALLOWED_RASTER_IMAGE_MIMES = setOf(
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/avif",
        "image/gif"
    )
    private val TMDB_SIZE_SEGMENT_REGEX = Regex("^(?:w\\d+|h\\d+|original)$", RegexOption.IGNORE_CASE)
    private val TMDB_SIZE_URL_REGEX = Regex("^https?://image\\.tmdb\\.org/t/p/(?:w\\d+|h\\d+|original)(/[^\\s\"'<>?#()\\\\]+)", RegexOption.IGNORE_CASE)
    private val SCHEME_PREFIX_REGEX = Regex("^[a-z][a-z0-9+.-]*:", RegexOption.IGNORE_CASE)
    private val SAFE_RASTER_DATA_URI_REGEX = Regex("^data:image/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$", RegexOption.IGNORE_CASE)
    private val RFC1918_172_REGEX = Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val CGNAT_100_REGEX = Regex("^100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")
    private val IPV6_ULA_REGEX = Regex("^f[cd][0-9a-f]{2}:.*")
    private val IPV4_MAPPED_172_REGEX = Regex("^::ffff:172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val IPV4_MAPPED_HEX_10_REGEX = Regex("^::ffff:0?a[0-9a-f]{2}:.*")
    private val IPV4_MAPPED_HEX_172_REGEX = Regex("^::ffff:ac1[0-9a-f]:.*")

    fun isAllowedTmdbImageUrl(urlString: String?): Boolean {
        if (urlString.isNullOrBlank() || hasUnsafeUrlCharacters(urlString)) return false
        return try {
            val uri = java.net.URI(urlString)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            scheme == "https" &&
                host == "image.tmdb.org" &&
                uri.rawUserInfo.isNullOrEmpty() &&
                (uri.port == -1 || uri.port == 443)
        } catch (_e: Exception) {
            false
        }
    }

    private fun isBlockedNonPublicImageHost(rawHost: String): Boolean {
        val cleanHost = rawHost.trim().lowercase().removePrefix("[").removeSuffix("]")
        if (cleanHost.isEmpty() || !cleanHost.contains(".") && !cleanHost.contains(":")) return true
        if (cleanHost.endsWith(".")) return true
        return cleanHost == "localhost" ||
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
            cleanHost.startsWith("::ffff:0.") ||
            cleanHost.startsWith("::ffff:10.") ||
            cleanHost.startsWith("::ffff:169.254.") ||
            cleanHost.startsWith("::ffff:192.168.") ||
            IPV4_MAPPED_172_REGEX.matches(cleanHost) ||
            cleanHost.startsWith("::ffff:7f") ||
            cleanHost.startsWith("::ffff:a9fe:") ||
            cleanHost.startsWith("::ffff:c0a8:") ||
            cleanHost.startsWith("::ffff:0:") ||
            IPV4_MAPPED_HEX_10_REGEX.matches(cleanHost) ||
            IPV4_MAPPED_HEX_172_REGEX.matches(cleanHost)
    }

    private fun isValidHttpsImageUrl(urlString: String): Boolean {
        return try {
            val uri = java.net.URI(urlString)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            scheme == "https" &&
                host.isNotEmpty() &&
                host.contains(".") &&
                uri.rawUserInfo.isNullOrEmpty() &&
                (uri.port == -1 || uri.port == 443) &&
                !isBlockedNonPublicImageHost(host)
        } catch (_e: Exception) {
            false
        }
    }

    private fun hasUnsafeUrlCharacters(value: String): Boolean {
        return value.any { ch ->
            ch.code < 32 || ch.isWhitespace() ||
                ch == '"' || ch == '\'' || ch == '(' || ch == ')' ||
                ch == '<' || ch == '>' || ch == '\\'
        }
    }

    /**
     * Normalizes full URLs, relative TMDB paths (`/abc.jpg` or `abc.jpg`), and invalid values
     * (`null`, `"null"`, `""`, `"undefined"`, `"none"`) into direct, memory-friendly
     * `https://image.tmdb.org/t/p/{size}{path}` URLs (never `original` unless explicitly requested).
     */
    fun resolveTmdbImageUrl(raw: String?, size: String = "w342"): String {
        val trimmed = (raw ?: "").trim()
        if (trimmed.isEmpty()) return ""
        val low = trimmed.lowercase()
        if (
            low == "null" ||
            low == "undefined" ||
            low == "n/a" ||
            low == "none" ||
            low == "false" ||
            low.contains("via.placeholder.com") ||
            low.contains("placehold.co")
        ) {
            return ""
        }
        if (hasUnsafeUrlCharacters(trimmed)) return ""
        val rawSize = size.trim()
        val cleanSize = if (TMDB_SIZE_SEGMENT_REGEX.matches(rawSize)) rawSize.lowercase() else "w342"

        // Rewrite full TMDB URLs to enforce memory-friendly target size (e.g. w342 in grids, never original)
        val tmdbMatch = TMDB_SIZE_URL_REGEX.find(trimmed)
        if (tmdbMatch != null) {
            val cleanPath = tmdbMatch.groupValues[1]
            if (cleanPath.contains("..") || cleanPath.contains("//")) return ""
            return "https://image.tmdb.org/t/p/$cleanSize$cleanPath"
        }

        if (trimmed.startsWith("https://", ignoreCase = true)) {
            return if (isValidHttpsImageUrl(trimmed)) trimmed else ""
        }
        if (trimmed.startsWith("http://", ignoreCase = true)) {
            val upgraded = "https://${trimmed.substring(7)}"
            return if (isValidHttpsImageUrl(upgraded)) upgraded else ""
        }
        if (trimmed.startsWith("//")) {
            val upgraded = "https:$trimmed"
            return if (isValidHttpsImageUrl(upgraded)) upgraded else ""
        }
        if (trimmed.startsWith("data:image/", ignoreCase = true)) {
            return if (SAFE_RASTER_DATA_URI_REGEX.matches(trimmed)) trimmed else ""
        }

        // Relative TMDB path (`/abc.jpg`, `abc.jpg`, or `t/p/w500/abc.jpg`)
        val stripped = trimmed.replace(Regex("^/?t/p/(?:w\\d+|h\\d+|original)/?", RegexOption.IGNORE_CASE), "")
        if (stripped.isEmpty()) return ""
        if (SCHEME_PREFIX_REGEX.containsMatchIn(stripped)) return ""
        val cleanPath = if (stripped.startsWith("/")) stripped else "/$stripped"
        if (cleanPath.length < 4 ||
            cleanPath.contains(" ") ||
            cleanPath.contains("..") ||
            cleanPath.contains("//") ||
            cleanPath.contains('?') ||
            cleanPath.contains('#')
        ) return ""
        return "https://image.tmdb.org/t/p/$cleanSize$cleanPath"
    }

    fun pickRawPosterFromJson(metaJson: JSONObject?): String {
        if (metaJson == null) return ""
        val keys = arrayOf("poster_path", "poster", "poster_url", "external_poster_url")
        for (k in keys) {
            if (metaJson.isNull(k)) continue
            val v = metaJson.optString(k, "").trim()
            if (resolveTmdbImageUrl(v, "w342").isNotEmpty()) return v
        }
        return ""
    }

    fun pickRawBackdropFromJson(metaJson: JSONObject?): String {
        if (metaJson == null) return ""
        val keys = arrayOf("backdrop_path", "backdrop", "backdrop_url")
        for (k in keys) {
            if (metaJson.isNull(k)) continue
            val v = metaJson.optString(k, "").trim()
            if (resolveTmdbImageUrl(v, "w780").isNotEmpty()) return v
        }
        return ""
    }

    @Volatile
    private var sharedOkHttpClient: OkHttpClient? = null

    @Volatile
    private var sharedImageLoader: ImageLoader? = null

    /**
     * OkHttp Interceptor that strips `Referer` headers and enforces `Referrer-Policy: no-referrer`,
     * preventing any origin leakage to `image.tmdb.org` or third-party poster servers.
     */
    val noReferrerInterceptor = Interceptor { chain ->
        val original = chain.request()
        val host = original.url.host.lowercase()
        if (original.url.scheme.lowercase() != "https" ||
            original.url.port != 443 ||
            isBlockedNonPublicImageHost(host)
        ) {
            throw IOException("Blocked non-public or non-HTTPS image request host")
        }
        val builder = original.newBuilder()
            .removeHeader("Referer")
            .removeHeader("referer")
            .removeHeader("Referrer")
            .header("Referrer-Policy", "no-referrer")

        if (host == "image.tmdb.org" || host.endsWith(".tmdb.org")) {
            builder.removeHeader("Origin")
            builder.removeHeader("Cookie")
            builder.header("Accept", "image/webp,image/avif,image/apng,image/*,*/*;q=0.8")
        }
        chain.proceed(builder.build())
    }

    fun getOrCreateOkHttpClient(context: Context): OkHttpClient {
        sharedOkHttpClient?.let { return it }
        synchronized(this) {
            sharedOkHttpClient?.let { return it }
            val appCtx = context.applicationContext
            val httpCacheDir = File(appCtx.cacheDir, OKHTTP_IMAGE_CACHE_DIR)
            val okHttpCacheLimit = if (isLowRamOrTvDevice(appCtx)) {
                MAX_LOW_RAM_OKHTTP_CACHE_BYTES
            } else {
                MAX_OKHTTP_CACHE_BYTES
            }
            val builder = OkHttpClient.Builder()
                .dns(TeleportAuthClient.PublicOnlyDns)
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(false)
                .cache(Cache(httpCacheDir, okHttpCacheLimit))
                .addInterceptor(noReferrerInterceptor)
                .addNetworkInterceptor(noReferrerInterceptor)

            try {
                val (sslSocketFactory, trustManager) = TeleportAuthClient.buildFireOsTlsPair(appCtx)
                builder.sslSocketFactory(sslSocketFactory, trustManager)
            } catch (_e: Exception) {
                // Fallback to system default in unit tests
            }

            val client = builder.build()
            sharedOkHttpClient = client
            return client
        }
    }

    fun getOrCreateImageLoader(context: Context): ImageLoader {
        sharedImageLoader?.let { return it }
        synchronized(this) {
            sharedImageLoader?.let { return it }
            val appCtx = context.applicationContext
            val isLowRamOrTv = isLowRamOrTvDevice(appCtx)
            val maxMemBytes = computeBoundedMemoryCacheBytes(appCtx, isLowRamOrTv)
            val okClient = getOrCreateOkHttpClient(appCtx)

            val loader = ImageLoader.Builder(appCtx)
                .okHttpClient(okClient)
                .bitmapConfig(if (isLowRamOrTv) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888)
                .allowRgb565(true)
                .crossfade(false)
                .respectCacheHeaders(false)
                .memoryCache {
                    MemoryCache.Builder(appCtx)
                        .maxSizeBytes(maxMemBytes)
                        .strongReferencesEnabled(true)
                        .weakReferencesEnabled(!isLowRamOrTv)
                        .build()
                }
                .diskCache {
                    val diskCap = if (isUltraLowRamDevice(appCtx)) {
                        MAX_ULTRA_LOW_RAM_COIL_DISK_BYTES
                    } else {
                        MAX_COIL_DISK_BYTES
                    }
                    DiskCache.Builder()
                        .directory(File(appCtx.cacheDir, COIL_DISK_CACHE_DIR))
                        .maxSizeBytes(diskCap)
                        .build()
                }
                .build()

            Coil.setImageLoader(loader)
            sharedImageLoader = loader
            return loader
        }
    }

    /**
     * Initializes Coil singleton on app start.
     */
    fun initialize(context: Context) {
        getOrCreateImageLoader(context)
    }

    /**
     * Releases in-memory poster bitmaps when `onTrimMemory` fires on 1-GB Fire TV sticks.
     */
    fun trimMemory(context: Context) {
        try {
            sharedImageLoader?.memoryCache?.clear()
        } catch (_e: Exception) {}
    }

    /**
     * Clears both memory and disk poster caches when user selects "Cache leeren".
     */
    @OptIn(ExperimentalCoilApi::class)
    fun clearAllCaches(context: Context) {
        try {
            sharedImageLoader?.memoryCache?.clear()
            sharedImageLoader?.diskCache?.clear()
            sharedOkHttpClient?.cache?.evictAll()
        } catch (_e: Exception) {}
    }

    /**
     * Intercepts `https://image.tmdb.org/...` requests from the WebView so that:
     * 1. Zero `Referer` header is ever leaked to `image.tmdb.org`.
     * 2. Posters are cached on disk via the shared bounded OkHttp/Coil cache and remain available offline!
     */
    fun optimizeTmdbUrlForLowRam(urlString: String, isLowRamOrTv: Boolean): String {
        if (!isLowRamOrTv || !isAllowedTmdbImageUrl(urlString)) return urlString
        return urlString
            .replace("/t/p/original/", "/t/p/w780/", ignoreCase = true)
            .replace("/t/p/w1280/", "/t/p/w780/", ignoreCase = true)
            .replace("/t/p/w500/", "/t/p/w342/", ignoreCase = true)
    }

    @OptIn(ExperimentalCoilApi::class)
    fun interceptTmdbPosterForWebView(context: Context, rawUrlString: String): WebResourceResponse? {
        if (!isAllowedTmdbImageUrl(rawUrlString)) {
            return null
        }
        val urlString = optimizeTmdbUrlForLowRam(rawUrlString, isLowRamOrTvDevice(context))
        if (!isAllowedTmdbImageUrl(urlString)) {
            return null
        }
        val fallbackMimeType = when {
            urlString.endsWith(".webp", ignoreCase = true) -> "image/webp"
            urlString.endsWith(".png", ignoreCase = true) -> "image/png"
            urlString.endsWith(".avif", ignoreCase = true) -> "image/avif"
            else -> "image/jpeg"
        }

        val loader = getOrCreateImageLoader(context)
        val webViewCacheKey = "wv:$urlString"
        // 1. Check dedicated WebView DiskCache entry first, then fall back to Coil's native DiskCache entry (read-only)
        try {
            loader.diskCache?.openSnapshot(webViewCacheKey)?.use { snapshot ->
                val dataFile = snapshot.data.toFile()
                if (dataFile.length() in 1L..MAX_WEBVIEW_IMAGE_BYTES.toLong()) {
                    val bytes = dataFile.readBytes()
                    if (bytes.isNotEmpty()) {
                        val storedMime = try {
                            val metaFile = snapshot.metadata.toFile()
                            if (metaFile.length() in 1L..MAX_WEBVIEW_META_BYTES) {
                                metaFile.readText(Charsets.UTF_8).trim().lowercase()
                            } else {
                                ""
                            }
                        } catch (_e: Exception) {
                            ""
                        }
                        val effectiveMime = normalizeAllowedRasterMime(storedMime) ?: fallbackMimeType
                        return buildImageWebResponse(effectiveMime, bytes)
                    }
                }
            }
            loader.diskCache?.openSnapshot(urlString)?.use { snapshot ->
                val dataFile = snapshot.data.toFile()
                if (dataFile.length() in 1L..MAX_WEBVIEW_IMAGE_BYTES.toLong()) {
                    val bytes = dataFile.readBytes()
                    if (bytes.isNotEmpty()) {
                        val effectiveMime = sniffRasterImageMime(bytes) ?: fallbackMimeType
                        return buildImageWebResponse(effectiveMime, bytes)
                    }
                }
            }
        } catch (_e: Exception) {}

        // 2. Fetch through shared no-referrer OkHttpClient (backed by 24 MB HTTP disk cache)
        return try {
            val client = getOrCreateOkHttpClient(context)
            val req = Request.Builder()
                .url(urlString)
                .get()
                .header("Referrer-Policy", "no-referrer")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                // Verify final post-redirect URL still points strictly to https://image.tmdb.org
                if (!isAllowedTmdbImageUrl(resp.request.url.toString())) return null
                val body = resp.body ?: return null
                val contentLength = body.contentLength()
                if (contentLength > MAX_WEBVIEW_IMAGE_BYTES.toLong()) return null
                val bytes = readBoundedBytes(body, MAX_WEBVIEW_IMAGE_BYTES) ?: return null
                if (bytes.isEmpty()) return null
                val rawHeaderMime = resp.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase()
                val contentType = normalizeAllowedRasterMime(rawHeaderMime)
                    ?: sniffRasterImageMime(bytes)
                    ?: return null

                // Store under isolated WebView key (never overwriting Coil's HTTP metadata entries)
                var editor: DiskCache.Editor? = null
                try {
                    editor = loader.diskCache?.openEditor(webViewCacheKey)
                    if (editor != null) {
                        editor.metadata.toFile().writeText(contentType, Charsets.UTF_8)
                        editor.data.toFile().writeBytes(bytes)
                        editor.commit()
                    }
                } catch (_e: Exception) {
                    try {
                        editor?.abort()
                    } catch (_abortErr: Exception) {}
                }

                buildImageWebResponse(contentType, bytes)
            }
        } catch (_e: Exception) {
            null
        }
    }

    private fun normalizeAllowedRasterMime(rawMime: String?): String? {
        val clean = (rawMime ?: "").trim().lowercase()
        val normalized = if (clean == "image/jpg") "image/jpeg" else clean
        return normalized.takeIf { it in ALLOWED_RASTER_IMAGE_MIMES }
    }

    private fun sniffRasterImageMime(bytes: ByteArray): String? {
        if (bytes.size >= 12 &&
            bytes[0] == 'R'.code.toByte() && bytes[1] == 'I'.code.toByte() &&
            bytes[2] == 'F'.code.toByte() && bytes[3] == 'F'.code.toByte() &&
            bytes[8] == 'W'.code.toByte() && bytes[9] == 'E'.code.toByte() &&
            bytes[10] == 'B'.code.toByte() && bytes[11] == 'P'.code.toByte()
        ) {
            return "image/webp"
        }
        if (bytes.size >= 8 &&
            bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() &&
            bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()
        ) {
            return "image/png"
        }
        if (bytes.size >= 3 &&
            bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
        ) {
            return "image/jpeg"
        }
        if (bytes.size >= 6 &&
            bytes[0] == 'G'.code.toByte() && bytes[1] == 'I'.code.toByte() && bytes[2] == 'F'.code.toByte()
        ) {
            return "image/gif"
        }
        return null
    }

    private fun readBoundedBytes(body: ResponseBody, maxBytes: Int): ByteArray? {
        body.byteStream().use { input ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                total += n
                if (total > maxBytes) return null
                out.write(buf, 0, n)
            }
            return out.toByteArray()
        }
    }

    private fun buildImageWebResponse(mimeType: String, bytes: ByteArray): WebResourceResponse {
        val headers = mapOf(
            "Cache-Control" to "public, max-age=604800, immutable",
            "Referrer-Policy" to "no-referrer",
            "X-Content-Type-Options" to "nosniff",
            "Access-Control-Allow-Origin" to "*"
        )
        return WebResourceResponse(
            mimeType,
            null,
            200,
            "OK",
            headers,
            ByteArrayInputStream(bytes)
        )
    }

    private fun isUltraLowRamDevice(context: Context): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
        if (am.isLowRamDevice) return true
        return try {
            val memInfo = ActivityManager.MemoryInfo()
            am.getMemoryInfo(memInfo)
            memInfo.totalMem in 1L..(1280L * 1024L * 1024L)
        } catch (_e: Exception) {
            false
        }
    }

    private fun isLowRamOrTvDevice(context: Context): Boolean {
        val platform = ServerConfigStore.detectDevicePlatform(context)
        if (ServerConfigStore.isTvPlatform(platform)) return true
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
        if (am.isLowRamDevice || am.memoryClass <= 128) return true
        return try {
            val memInfo = ActivityManager.MemoryInfo()
            am.getMemoryInfo(memInfo)
            memInfo.totalMem in 1L..(1650L * 1024L * 1024L)
        } catch (_e: Exception) {
            false
        }
    }

    private fun computeBoundedMemoryCacheBytes(context: Context, isLowRamOrTv: Boolean): Int {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memClassMb = am?.memoryClass ?: 128
        val percent = if (isLowRamOrTv) 0.12 else 0.20
        val computedBytes = (memClassMb * 1024.0 * 1024.0 * percent).toInt()
        val maxCap = if (isLowRamOrTv) MAX_TV_MEMORY_CACHE_BYTES else 48 * 1024 * 1024
        return computedBytes.coerceIn(6 * 1024 * 1024, maxCap)
    }
}
