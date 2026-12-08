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
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Teleport V1 – Shared Coil Poster Cache & Referrer-Sanitizing OkHttpClient.
 *
 * Features:
 * 1. Shared `OkHttpClient` with Fire OS 6/7 root certificate support (`ISRG Root X1` & `GTS Root R1`).
 * 2. Strict `NoReferrerInterceptor`: removes any `Referer` / `Referrer` header and sets
 *    `Referrer-Policy: no-referrer` on all requests (specifically protecting `image.tmdb.org`
 *    and external poster CDNs from worker-origin leaks).
 * 3. Bounded MemoryCache & DiskCache tailored for 1-GB RAM Fire TV / Android TV sticks:
 *    - Low-RAM / TV devices: max 12% RAM (capped at 20 MB), RGB_565 hardware bitmaps allowed.
 *    - DiskCache: capped at 48 MB in `cacheDir/teleport_poster_coil_cache` (+ 24 MB OkHttp HTTP cache).
 * 4. Optional WebView `shouldInterceptRequest` poster proxy so `https://image.tmdb.org/...`
 *    inside the WebView is served through the referrer-free DiskCache even when offline.
 */
object TeleportImageCache {

    private const val COIL_DISK_CACHE_DIR = "teleport_poster_coil_cache"
    private const val OKHTTP_IMAGE_CACHE_DIR = "teleport_poster_http_cache"
    private const val MAX_COIL_DISK_BYTES = 48L * 1024L * 1024L // 48 MB cap for Fire TV sticks
    private const val MAX_OKHTTP_CACHE_BYTES = 24L * 1024L * 1024L // 24 MB HTTP cache
    private const val MAX_TV_MEMORY_CACHE_BYTES = 20 * 1024 * 1024 // 20 MB hard ceiling on 1-GB sticks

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
            val builder = OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(false)
                .cache(Cache(httpCacheDir, MAX_OKHTTP_CACHE_BYTES))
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
                    DiskCache.Builder()
                        .directory(File(appCtx.cacheDir, COIL_DISK_CACHE_DIR))
                        .maxSizeBytes(MAX_COIL_DISK_BYTES)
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
    @OptIn(ExperimentalCoilApi::class)
    fun interceptTmdbPosterForWebView(context: Context, urlString: String): WebResourceResponse? {
        if (!urlString.startsWith("https://image.tmdb.org/", ignoreCase = true)) {
            return null
        }
        val mimeType = when {
            urlString.endsWith(".webp", ignoreCase = true) -> "image/webp"
            urlString.endsWith(".png", ignoreCase = true) -> "image/png"
            else -> "image/jpeg"
        }

        val loader = getOrCreateImageLoader(context)
        // 1. Check Coil DiskCache first
        try {
            loader.diskCache?.openSnapshot(urlString)?.use { snapshot ->
                val bytes = snapshot.data.toFile().readBytes()
                if (bytes.isNotEmpty()) {
                    return buildImageWebResponse(mimeType, bytes)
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
                val bytes = resp.body?.bytes() ?: return null
                if (bytes.isEmpty()) return null
                val contentType = resp.header("Content-Type")?.substringBefore(';')?.trim()
                    ?.takeIf { it.startsWith("image/") } ?: mimeType

                // Store into Coil DiskCache as well so native Views & WebView share the same disk entry
                try {
                    val editor = loader.diskCache?.openEditor(urlString)
                    if (editor != null) {
                        editor.data.toFile().writeBytes(bytes)
                        editor.commit()
                    }
                } catch (_e: Exception) {}

                buildImageWebResponse(contentType, bytes)
            }
        } catch (_e: Exception) {
            null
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

    private fun isLowRamOrTvDevice(context: Context): Boolean {
        val platform = ServerConfigStore.detectDevicePlatform(context)
        if (ServerConfigStore.isTvPlatform(platform)) return true
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        return am?.isLowRamDevice == true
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
