package com.teleport.app

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.ResponseBody
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Teleport V1 – Local Offline Shell Mirror & Secure-Context WebView Request Interceptor.
 *
 * CRITICAL SECURITY & WEBCRYPTO INVARIANT:
 * NEVER load `file:///...` URLs in Android WebView! `file://` sets `window.origin === "null"`,
 * which disables `window.crypto.subtle` and isolates `IndexedDB` / `localStorage` from the
 * configured `https://` Worker origin.
 *
 * Instead:
 * 1. Mirrors the HTML/CSS/JS App-Shell (`/`, `/app`, `/miniapp`) and `/assets/` files locally inside
 *    `context.noBackupFilesDir/offline_shell/`.
 * 2. When offline or on 0-Worker startup, loads the shell via:
 *    `webView.loadDataWithBaseURL(configuredServerOrigin ?: DEFAULT_OFFLINE_HTTPS_ORIGIN, html, "text/html", "UTF-8", null)`
 *    and serves `/assets/` files + local SQLite FTS5 catalog responses through `WebViewClient.shouldInterceptRequest`
 *    under the exact same `https://` Secure-Context origin!
 */
class TeleportOfflineShellManager(
    context: Context,
    private val catalogDb: TeleportLocalCatalogDb,
    private val httpClient: OkHttpClient = TeleportAuthClient.buildOkHttpClient(context)
) {

    companion object {
        const val DEFAULT_OFFLINE_HTTPS_ORIGIN = "https://teleport.offline.local"
        private const val OFFLINE_SHELL_DIR_NAME = "offline_shell"
        private const val OFFLINE_ASSETS_DIR_NAME = "assets"
        private const val MIRRORED_INDEX_FILE = "index.html"
        private const val MAX_MIRRORED_ASSET_BYTES = 8 * 1024 * 1024 // 8 MB hard cap for Fire TV RAM safety
        private const val MAX_MIRRORED_HTML_BYTES = 2 * 1024 * 1024 // 2 MB hard cap for HTML App-Shell
    }

    private fun readBoundedResponseBytes(body: ResponseBody?, maxBytes: Int): ByteArray? {
        if (body == null) return null
        val declaredLen = body.contentLength()
        if (declaredLen > maxBytes.toLong()) return null
        val input = body.byteStream()
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val read = input.read(buf)
            if (read <= 0) break
            total += read
            if (total > maxBytes) return null
            out.write(buf, 0, read)
        }
        return out.toByteArray()
    }

    private fun escapeHtmlText(raw: String): String {
        return raw
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;")
    }

    private val appContext = context.applicationContext
    private val fileLock = Any()
    @Volatile
    private var forceBuiltinOfflineGuiMode: Boolean = false
    private val bundledAssetExistsCache = java.util.concurrent.ConcurrentHashMap<String, Boolean>()

    fun setForceBuiltinOfflineGui(forceBuiltin: Boolean) {
        forceBuiltinOfflineGuiMode = forceBuiltin
    }

    private fun hasBundledTmaAsset(assetName: String): Boolean {
        if (!assetName.startsWith("tma-") || assetName.startsWith("tma-vault")) return false
        if (assetName.contains('/') || assetName.contains('\\') || assetName.contains("..")) return false
        return bundledAssetExistsCache.getOrPut(assetName) {
            try {
                appContext.assets.open(assetName).use { true }
            } catch (_e: Exception) {
                false
            }
        }
    }

    private fun readBundledKinoShellHtmlOrNull(configuredServerOrigin: String?): String? {
        return try {
            val raw = appContext.assets.open("shell/index.html").use { input ->
                input.readBytes().toString(Charsets.UTF_8)
            }
            if (raw.length < 64 || !raw.contains("<html", ignoreCase = true)) return null
            val effectiveOrigin = resolveEffectiveSecureOrigin(configuredServerOrigin)
            val safeOrigin = if (effectiveOrigin.matches(Regex("^https://[A-Za-z0-9._:-]+$"))) {
                effectiveOrigin
            } else {
                DEFAULT_OFFLINE_HTTPS_ORIGIN
            }
            raw.replace("__TP_WORKER_ORIGIN__", safeOrigin)
        } catch (_e: Exception) {
            null
        }
    }

    fun resolveEffectiveSecureOrigin(configuredServerOrigin: String?): String {
        return ServerConfigStore.extractOrigin(configuredServerOrigin) ?: DEFAULT_OFFLINE_HTTPS_ORIGIN
    }

    fun getOfflineShellDirectory(): File = offlineShellDir()

    private fun offlineShellDir(): File {
        val dir = File(appContext.noBackupFilesDir, OFFLINE_SHELL_DIR_NAME)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /**
     * Ensures `noBackupFilesDir/offline_shell/index.html` exists on disk so `WebViewAssetLoader`
     * (`InternalStoragePathHandler` mounted at `https://appassets.androidplatform.net/shell/`)
     * always serves a local Secure-Context HTML shell without loading remote Worker HTML directly.
     */
    fun ensureLocalShellIndexFile(configuredServerOrigin: String?, forceBuiltinOfflineGui: Boolean = false): File {
        synchronized(fileLock) {
            val dir = offlineShellDir()
            val target = File(dir, MIRRORED_INDEX_FILE)
            val baseOrigin = resolveEffectiveSecureOrigin(configuredServerOrigin)
            val desiredHtml = if (forceBuiltinOfflineGui) {
                buildEmbeddedOfflineCinemaGuiHtml(baseOrigin)
            } else {
                readBundledKinoShellHtmlOrNull(baseOrigin) ?: buildEmbeddedOfflineCinemaGuiHtml(baseOrigin)
            }
            val desiredBytes = desiredHtml.toByteArray(Charsets.UTF_8)
            val needsWrite = forceBuiltinOfflineGui ||
                !target.exists() ||
                target.length() != desiredBytes.size.toLong() ||
                runCatching { !target.readBytes().contentEquals(desiredBytes) }.getOrDefault(true)
            if (needsWrite) {
                val tmp = File(dir, "$MIRRORED_INDEX_FILE.tmp")
                try {
                    TeleportKeystoreVault.atomicWriteBytes(
                        target = target,
                        tmp = tmp,
                        bytes = desiredBytes
                    )
                } catch (_e: Exception) {}
            }
            return target
        }
    }

    private fun offlineAssetsDir(): File {
        val dir = File(offlineShellDir(), OFFLINE_ASSETS_DIR_NAME)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    private fun sanitizeAssetFileName(path: String): String? {
        val rawName = path.substringAfter("/assets/", "").substringBefore('?').trim()
        if (rawName.isEmpty() || rawName.contains("..") || rawName.contains('/') || rawName.contains('\\')) {
            return null
        }
        val safe = rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return safe.takeIf { it.isNotEmpty() && it.length <= 140 }
    }

    fun saveMirroredHtmlShell(htmlContent: String) {
        synchronized(fileLock) {
            val trimmed = htmlContent.trim()
            if (trimmed.length < 64 || !trimmed.contains("<html", ignoreCase = true)) return
            try {
                val target = File(offlineShellDir(), MIRRORED_INDEX_FILE)
                val tmp = File(offlineShellDir(), "$MIRRORED_INDEX_FILE.tmp")
                TeleportKeystoreVault.atomicWriteBytes(
                    target = target,
                    tmp = tmp,
                    bytes = trimmed.toByteArray(Charsets.UTF_8)
                )
            } catch (_e: Exception) {}
        }
    }

    fun getMirroredHtmlShellOrNull(): String? {
        return synchronized(fileLock) {
            try {
                val file = File(offlineShellDir(), MIRRORED_INDEX_FILE)
                if (file.exists() && file.length() in 65L..MAX_MIRRORED_HTML_BYTES.toLong()) {
                    file.readText(Charsets.UTF_8)
                } else {
                    null
                }
            } catch (_e: Exception) {
                null
            }
        }
    }

    fun saveMirroredAsset(assetPath: String, bytes: ByteArray) {
        synchronized(fileLock) {
            if (bytes.isEmpty()) return
            val fileName = sanitizeAssetFileName(assetPath) ?: return
            try {
                val assetsDir = offlineAssetsDir()
                val target = File(assetsDir, fileName)
                val tmp = File(assetsDir, "$fileName.tmp")
                TeleportKeystoreVault.atomicWriteBytes(
                    target = target,
                    tmp = tmp,
                    bytes = bytes
                )
                // Prune outdated content-hashed versions sharing the same prefix
                val trackedPrefixes = listOf("tma-app.", "tma-style.", "tma-crypto.", "tma-modals.", "tma-spatial.", "tma-admin.", "tma-admin-v1.")
                val matchedPrefix = trackedPrefixes.firstOrNull { fileName.startsWith(it) }
                if (matchedPrefix != null) {
                    assetsDir.listFiles()?.forEach { existing ->
                        if (existing.isFile &&
                            existing.name.startsWith(matchedPrefix) &&
                            existing.name != fileName &&
                            existing.name != "$fileName.tmp"
                        ) {
                            try {
                                existing.delete()
                            } catch (_e: Exception) {}
                        }
                    }
                }
            } catch (_e: Exception) {}
        }
    }

    fun readMirroredAssetOrNull(assetPath: String): ByteArray? {
        return synchronized(fileLock) {
            val fileName = sanitizeAssetFileName(assetPath) ?: return null
            try {
                val file = File(offlineAssetsDir(), fileName)
                if (file.exists() && file.length() in 1L..MAX_MIRRORED_ASSET_BYTES.toLong()) file.readBytes() else null
            } catch (_e: Exception) {
                null
            }
        }
    }

    /**
     * Loads the mirrored HTML shell (or built-in D-Pad Offline-GUI shell if no remote shell was cached yet)
     * strictly via `webView.loadDataWithBaseURL(configuredServerOrigin ?: "https://teleport.offline.local", ...)`
     * so `window.origin` remains a valid `https://` Secure Context (`crypto.subtle` & `IndexedDB` stay unlocked!).
     */
    fun loadOfflineShellInWebView(
        webView: WebView,
        configuredServerOrigin: String?,
        forceBuiltinOfflineGui: Boolean = false
    ): String {
        val baseOrigin = resolveEffectiveSecureOrigin(configuredServerOrigin)
        val html = if (forceBuiltinOfflineGui) {
            buildEmbeddedOfflineCinemaGuiHtml(baseOrigin)
        } else {
            getMirroredHtmlShellOrNull() ?: buildEmbeddedOfflineCinemaGuiHtml(baseOrigin)
        }
        webView.loadDataWithBaseURL(
            baseOrigin,
            html,
            "text/html",
            "UTF-8",
            "$baseOrigin/app"
        )
        return baseOrigin
    }

    /**
     * Intercepts WebView requests:
     * 1. `https://image.tmdb.org/...` -> served through `TeleportImageCache` (Referer stripped + disk-cached).
     * 2. `/assets/tma-vault*.js` -> never loaded in APK per Step 2.6 contract (`window.TelePortNative` active).
     * 3. `/assets/` requests on the configured origin -> mirrors on online fetch and serves from `noBackupFilesDir/offline_shell/assets/` when offline.
     * 4. `/`, `/app`, `/miniapp` main-frame HTML on the configured origin -> mirrors HTML into `offline_shell/index.html` and falls back to the local offline shell if the Cloudflare Worker is unreachable.
     */
    fun shouldInterceptRequest(
        request: WebResourceRequest,
        configuredServerOrigin: String?
    ): WebResourceResponse? {
        val uri = request.url ?: return null
        val urlStr = uri.toString()
        val scheme = (uri.scheme ?: "").lowercase()
        if (scheme != "https") return null

        // 1. Intercept TMDB posters via TeleportImageCache (Referer stripped + disk-cached) BEFORE origin check
        if (TeleportImageCache.isAllowedTmdbImageUrl(urlStr)) {
            return TeleportImageCache.interceptTmdbPosterForWebView(appContext, urlStr)
        }

        // 2. NEVER intercept or block other external origins (e.g. https://i.ytimg.com)
        val effectiveOrigin = resolveEffectiveSecureOrigin(configuredServerOrigin)
        val reqOrigin = ServerConfigStore.extractOrigin(urlStr) ?: return null
        val isLocalAssetOrigin = reqOrigin == MainActivity.LOCAL_ASSET_ORIGIN
        if (reqOrigin != effectiveOrigin && !isLocalAssetOrigin) return null

        val path = (uri.path ?: "/").ifEmpty { "/" }
        val method = (request.method ?: "GET").uppercase()
        if (method != "GET") return null

        // 2. Per Step 2.6 contract: tma-vault.<hash>.js is never loaded in the APK
        if (path.startsWith("/assets/tma-vault") && path.endsWith(".js")) {
            return buildMemoryResponse(
                mimeType = "application/javascript",
                bytes = "window.TelePortVault={};window.ensureTelePortVaultLoaded=function(){return Promise.resolve(false);};"
                    .toByteArray(Charsets.UTF_8)
            )
        }

        // 2b. Serve bundled, signed local Kino UI shell directly from APK assets (Option A — zero remote HTML)
        if (request.isForMainFrame && isLocalAssetOrigin && path == "/shell/index.html") {
            val html = if (forceBuiltinOfflineGuiMode) {
                buildEmbeddedOfflineCinemaGuiHtml(effectiveOrigin)
            } else {
                readBundledKinoShellHtmlOrNull(configuredServerOrigin)
                    ?: getMirroredHtmlShellOrNull()
                    ?: buildEmbeddedOfflineCinemaGuiHtml(effectiveOrigin)
            }
            val safeOriginCsp = if (effectiveOrigin != DEFAULT_OFFLINE_HTTPS_ORIGIN &&
                effectiveOrigin.matches(Regex("^https://[A-Za-z0-9._:-]+$"))
            ) {
                " $effectiveOrigin"
            } else {
                ""
            }
            return WebResourceResponse(
                "text/html",
                "UTF-8",
                200,
                "OK",
                mapOf(
                    "Cache-Control" to "no-store",
                    "X-Content-Type-Options" to "nosniff",
                    "Referrer-Policy" to "no-referrer",
                    "Content-Security-Policy" to
                        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; img-src 'self' data: blob: https://image.tmdb.org https://i.ytimg.com https://img.youtube.com; connect-src 'self'$safeOriginCsp https://api.themoviedb.org; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'"
                ),
                ByteArrayInputStream(html.toByteArray(Charsets.UTF_8))
            )
        }

        // 2c. Serve bundled APK /assets/tma-* directly via WebViewAssetLoader (never hit network or stale disk cache)
        if (isLocalAssetOrigin && path.startsWith("/assets/")) {
            val assetName = sanitizeAssetFileName(path)
            if (assetName != null && hasBundledTmaAsset(assetName)) {
                return null
            }
        }

        // 3. Strict Cache-First for content-hashed `/assets/*` (`readMirroredAssetOrNull` before network!)
        if (path.startsWith("/assets/")) {
            val mime = guessAssetMimeType(path)
            val cachedBytes = readMirroredAssetOrNull(path)
            if (cachedBytes != null) {
                return buildMemoryResponse(mime, cachedBytes)
            }
            // Cache miss -> fetch online if real worker origin is configured & mirror to offline_shell/assets/
            if (effectiveOrigin != DEFAULT_OFFLINE_HTTPS_ORIGIN) {
                try {
                    val upstreamUrl = if (isLocalAssetOrigin) "$effectiveOrigin$path" else urlStr
                    val netReq = Request.Builder()
                        .url(upstreamUrl)
                        .get()
                        .header("Referrer-Policy", "no-referrer")
                        .build()
                    httpClient.newCall(netReq).execute().use { resp ->
                        val finalOrigin = ServerConfigStore.extractOrigin(resp.request.url.toString())
                        val contentTypeHeader = resp.header("Content-Type")
                        if (resp.isSuccessful && finalOrigin == effectiveOrigin && isExpectedAssetContentType(path, contentTypeHeader)) {
                            val netBytes = readBoundedResponseBytes(resp.body, MAX_MIRRORED_ASSET_BYTES)
                            if (netBytes != null && netBytes.isNotEmpty()) {
                                saveMirroredAsset(path, netBytes)
                                return buildMemoryResponse(mime, netBytes)
                            }
                        }
                    }
                } catch (_e: Exception) {
                    // Worker unreachable and asset not cached locally
                }
            }
            return null
        }

        // 4. Local offline API fallback for `/api/catalog/local` or local-shell origin
        if (path == "/api/catalog/local" || ((reqOrigin == DEFAULT_OFFLINE_HTTPS_ORIGIN || isLocalAssetOrigin) && path.startsWith("/api/catalog"))) {
            val q = uri.getQueryParameter("q")?.trim()
            val json = if (!q.isNullOrEmpty()) {
                catalogDb.searchCatalogFtsJson(q, 60)
            } else {
                catalogDb.getCatalogPageJson(uri.getQueryParameter("type"), 60, 0)
            }
            return buildMemoryResponse("application/json", json.toByteArray(Charsets.UTF_8))
        }

        // 5. Main-frame App-Shell (`/`, `/app`, `/miniapp`) mirroring + offline fallback
        val isAppShellPath = (path == "/" || path == "/app" || path == "/miniapp" || path == "/index.html")
        if (request.isForMainFrame && isAppShellPath) {
            if (reqOrigin == DEFAULT_OFFLINE_HTTPS_ORIGIN) {
                val html = getMirroredHtmlShellOrNull() ?: buildEmbeddedOfflineCinemaGuiHtml(effectiveOrigin)
                return buildMemoryResponse("text/html", html.toByteArray(Charsets.UTF_8))
            }
            try {
                val netReq = Request.Builder()
                    .url(urlStr)
                    .get()
                    .header("Accept", "text/html,application/xhtml+xml")
                    .build()
                httpClient.newCall(netReq).execute().use { resp ->
                    val finalOrigin = ServerConfigStore.extractOrigin(resp.request.url.toString())
                    val respContentType = (resp.header("Content-Type") ?: "")
                        .substringBefore(';')
                        .trim()
                        .lowercase()
                    val isHtmlResponse = respContentType == "text/html" || respContentType == "application/xhtml+xml"
                    if (resp.isSuccessful && finalOrigin == reqOrigin && isHtmlResponse) {
                        val htmlBytes = readBoundedResponseBytes(resp.body, MAX_MIRRORED_HTML_BYTES)
                        val htmlStr = htmlBytes?.toString(Charsets.UTF_8).orEmpty()
                        if (htmlStr.contains("<html", ignoreCase = true)) {
                            saveMirroredHtmlShell(htmlStr)
                            return buildMemoryResponse("text/html", htmlBytes ?: htmlStr.toByteArray(Charsets.UTF_8))
                        }
                    } else if (resp.code >= 500 || resp.code == 408 || resp.code == 429) {
                        val fallbackHtml = getMirroredHtmlShellOrNull() ?: buildEmbeddedOfflineCinemaGuiHtml(effectiveOrigin)
                        return buildMemoryResponse("text/html", fallbackHtml.toByteArray(Charsets.UTF_8))
                    }
                }
            } catch (_e: Exception) {
                // Worker offline at launch -> serve mirrored HTML shell or built-in Offline-GUI under same https:// origin!
                val fallbackHtml = getMirroredHtmlShellOrNull() ?: buildEmbeddedOfflineCinemaGuiHtml(effectiveOrigin)
                return buildMemoryResponse("text/html", fallbackHtml.toByteArray(Charsets.UTF_8))
            }
        }

        return null
    }

    private fun isExpectedAssetContentType(path: String, contentTypeHeader: String?): Boolean {
        val ct = (contentTypeHeader ?: "").substringBefore(';').trim().lowercase()
        if (ct.isEmpty()) return false
        if (ct == "text/html" || ct == "application/xhtml+xml") return false
        val lower = path.lowercase()
        return when {
            lower.endsWith(".js") || lower.endsWith(".mjs") ->
                ct == "application/javascript" || ct == "text/javascript" || ct == "application/x-javascript"
            lower.endsWith(".css") -> ct == "text/css"
            lower.endsWith(".json") -> ct == "application/json" || ct.endsWith("+json")
            lower.endsWith(".svg") -> ct == "image/svg+xml"
            lower.endsWith(".webp") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") ->
                ct.startsWith("image/") && ct != "image/svg+xml"
            lower.endsWith(".woff2") -> ct.startsWith("font/") || ct == "application/octet-stream"
            else -> ct == "application/octet-stream"
        }
    }

    private fun guessAssetMimeType(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".json") -> "application/json"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".woff2") -> "font/woff2"
            else -> "application/octet-stream"
        }
    }

    private fun buildMemoryResponse(mimeType: String, bytes: ByteArray): WebResourceResponse {
        val headers = mapOf(
            "Referrer-Policy" to "no-referrer",
            "X-Content-Type-Options" to "nosniff",
            "Cache-Control" to "no-cache"
        )
        return WebResourceResponse(
            mimeType,
            "UTF-8",
            200,
            "OK",
            headers,
            ByteArrayInputStream(bytes)
        )
    }

    /**
     * Self-contained D-Pad-ready Offline-GUI Shell for 0-Worker startups or when the Cloudflare Worker
     * is unreachable. Operates under the configured `https://` Secure Context and directly invokes:
     * - `window.TelePortNative.searchLocalCatalog(q, 60)` (SQLite FTS5 with Umlaut support)
     * - `window.TelePortNative.getLocalCatalogPage(type, 60, 0)`
     * - `window.TelePortNative.getLocalMediaDetail(mediaId)`
     * - `window.TelePortNative.playSource(JSON.stringify(payload))`
     * - `window.__saveFocusBeforeStreamClient()` & `window.__restoreLastFocus()`
     */
    fun buildEmbeddedOfflineCinemaGuiHtml(origin: String): String {
        return """
<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<meta name="referrer" content="no-referrer" />
<title>TelePort – Lokale Katalog- & Offline-GUI</title>
<style>
  :root {
    --bg: #060A14;
    --card: #0F172A;
    --border: #1E293B;
    --accent: #38BDF8;
    --focus: #FF7A00;
    --text: #F8FAFC;
    --muted: #94A3B8;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    min-height: 100vh;
    padding: 22px 28px;
    overflow-x: hidden;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-bottom: 20px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .brand-title {
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #fff;
  }
  .badge {
    font-size: 12px;
    font-weight: 700;
    padding: 4px 10px;
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid var(--accent);
    color: var(--accent);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .search-input {
    background: #0B1120;
    color: #fff;
    border: 2px solid #334155;
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 15px;
    min-width: 260px;
    outline: none;
  }
  .search-input:focus {
    border-color: var(--focus);
    box-shadow: 0 0 0 3px rgba(255, 122, 0, 0.35);
  }
  .btn {
    background: #1E293B;
    color: #fff;
    border: 2px solid #475569;
    border-radius: 10px;
    padding: 10px 16px;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    outline: none;
  }
  .btn-primary {
    background: #0284C7;
    border-color: var(--accent);
  }
  .btn:focus, .card:focus {
    border-color: var(--focus) !important;
    box-shadow: 0 0 0 3px rgba(255, 122, 0, 0.45);
    transform: translateY(-2px);
  }
  .status-bar {
    background: #0B1324;
    border: 1px solid #1E3A8A;
    border-radius: 12px;
    padding: 12px 16px;
    margin-bottom: 18px;
    font-size: 13.5px;
    color: #CBD5E1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 16px;
  }
  .card {
    background: var(--card);
    border: 2px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    cursor: pointer;
    transition: transform 0.12s ease, border-color 0.12s ease;
    display: flex;
    flex-direction: column;
    text-align: left;
    color: var(--text);
  }
  .poster-wrap {
    width: 100%;
    aspect-ratio: 2 / 3;
    background: #090E1A;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .poster-wrap img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .card-body {
    padding: 10px 12px;
  }
  .card-title {
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-sub {
    font-size: 12px;
    color: var(--muted);
    margin-top: 4px;
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(6, 10, 20, 0.92);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 24px;
    z-index: 100;
  }
  .modal-backdrop.open { display: flex; }
  .modal-card {
    background: #0F172A;
    border: 2px solid var(--accent);
    border-radius: 16px;
    max-width: 780px;
    width: 100%;
    max-height: 90vh;
    overflow-y: auto;
    padding: 0;
  }
  .modal-hero {
    position: relative;
    height: 190px;
    background: #090E1A;
    overflow: hidden;
    border-bottom: 1px solid var(--border);
  }
  .modal-hero-bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center 25%;
    background-repeat: no-repeat;
  }
  .modal-hero-bg.is-blur-fallback {
    filter: blur(20px) saturate(1.18) brightness(0.6);
    transform: scale(1.12);
  }
  .modal-hero-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(15,23,42,0.18) 0%, rgba(15,23,42,0.96) 100%);
  }
  .modal-body-pad { padding: 20px 24px 24px; }
  .modal-title { font-size: 22px; font-weight: 800; margin-bottom: 8px; }
  .modal-meta { font-size: 13px; color: var(--accent); margin-bottom: 12px; }
  .modal-desc { font-size: 14.5px; color: #CBD5E1; line-height: 1.5; margin-bottom: 16px; }
  .ep-picker-box { margin-bottom: 16px; padding: 12px; border-radius: 12px; background: rgba(15,23,42,0.75); border: 1px solid var(--border); }
  .season-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
  .season-tab { padding: 6px 12px; border-radius: 8px; border: 1px solid var(--border); background: #1E293B; color: var(--text); font-size: 12.5px; font-weight: 700; cursor: pointer; }
  .season-tab.active { background: var(--accent); color: #04101A; border-color: var(--accent); }
  .ep-grid { display: flex; gap: 6px; flex-wrap: wrap; max-height: 150px; overflow-y: auto; }
  .ep-btn { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); background: #111827; color: #E2E8F0; font-size: 12px; font-weight: 600; cursor: pointer; }
  .ep-btn.active { background: #1D4ED8; border-color: #60A5FA; color: #FFFFFF; }
  .modal-actions { display: flex; gap: 12px; flex-wrap: wrap; }
</style>
</head>
<body>
  <div class="topbar">
    <div class="brand">
      <div class="brand-title">TelePort</div>
      <span class="badge">Lokaler FTS5-Katalog · Secure Origin (${escapeHtmlText(origin)})</span>
    </div>
    <div class="actions">
      <input id="ftsSearchInput" class="search-input" type="search" placeholder="FTS5-Suche (inkl. ä, ö, ü) …" />
      <button id="syncBtn" class="btn" tabindex="0">Delta-Sync</button>
      <button id="pairBtn" class="btn btn-primary" tabindex="0">TV-Pairing / SAS</button>
      <button id="tdlibBtn" class="btn" tabindex="0">TDLib QR-Login</button>
      <button id="serverBtn" class="btn" tabindex="0">Server / Optionen</button>
    </div>
  </div>

  <div id="statusBar" class="status-bar">
    <span id="statusText">Initialisiere lokalen SQLite-FTS5-Katalog …</span>
    <span id="originText">Origin: <strong id="originVal"></strong></span>
  </div>

  <div id="catalogGrid" class="grid"></div>

  <div id="detailModal" class="modal-backdrop">
    <div class="modal-card">
      <div id="modalHero" class="modal-hero">
        <div id="modalHeroBg" class="modal-hero-bg"></div>
        <div class="modal-hero-scrim"></div>
      </div>
      <div class="modal-body-pad">
        <div id="modalTitle" class="modal-title"></div>
        <div id="modalMeta" class="modal-meta"></div>
        <div id="modalDesc" class="modal-desc"></div>
        <div id="modalSeriesPicker" class="ep-picker-box" style="display:none">
          <select id="modalEpisodeSelect" class="ep-select" tabindex="0" style="display:none;width:100%;margin-bottom:10px;padding:10px 12px;border-radius:10px;background:#1E293B;color:#F8FAFC;border:1px solid rgba(148,163,184,0.35);font-size:14px;"></select>
          <div id="modalSeasonTabs" class="season-tabs"></div>
          <div id="modalEpisodeGrid" class="ep-grid"></div>
        </div>
        <div class="modal-actions">
          <button id="modalPlayBtn" class="btn btn-primary" tabindex="0">▶ Jetzt abspielen (ExoPlayer / TDLib)</button>
          <button id="modalCloseBtn" class="btn" tabindex="0">Schließen</button>
        </div>
      </div>
    </div>
  </div>

<script>
(function() {
  window.ensureTelePortVaultLoaded = function() {
    if (Boolean(window.TelePortNative)) return Promise.resolve(false);
    return Promise.resolve(false);
  };

  function resolveTmdbImageUrl(raw, size) {
    var rawSz = String(size || 'w342').trim();
    var sz = /^(?:w\d+|h\d+|original)$/i.test(rawSz) ? rawSz : 'w342';
    var val = String(raw || '').trim();
    if (!val) return '';
    if (/[\s"'()<>\\\u0000-\u001F\u007F]/.test(val)) return '';
    var low = val.toLowerCase();
    if (low === 'null' || low === 'undefined' || low === 'none' || low === 'n/a') return '';
    var m = val.match(/^https?:\/\/image\.tmdb\.org\/t\/p\/(?:w\d+|h\d+|original)(\/[^\s"'<>?#()\\]+)/i);
    if (m) {
      if (m[1].indexOf('..') !== -1 || m[1].indexOf('//') !== -1) return '';
      if (!/^\/[A-Za-z0-9._\/-]{3,240}$/.test(m[1])) return '';
      return 'https://image.tmdb.org/t/p/' + sz + m[1];
    }
    if (val.indexOf('https://') === 0 || val.indexOf('http://') === 0 || val.indexOf('//') === 0) return '';
    var stripped = val.replace(/^\/?t\/p\/(?:w\d+|h\d+|original)\/?/i, '');
    if (!stripped || /^[a-z]+:/i.test(stripped)) return '';
    var cleanPath = stripped.charAt(0) === '/' ? stripped : ('/' + stripped);
    if (cleanPath.indexOf('..') !== -1 || cleanPath.indexOf('//') !== -1 || cleanPath.indexOf('?') !== -1 || cleanPath.indexOf('#') !== -1) return '';
    if (!/^\/[A-Za-z0-9._\/-]{3,240}$/.test(cleanPath)) return '';
    return 'https://image.tmdb.org/t/p/' + sz + cleanPath;
  }

  function isSafeCssImageUrl(url) {
    return typeof url === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/[^\s"'()<>\\\u0000-\u001F]+$/i.test(url);
  }

  var lastFocusedElement = null;
  var activeDetailItem = null;
  var selectedSeasonNum = -1;
  var selectedEpisodeNum = 0;

  window.__saveFocusBeforeStreamClient = function() {
    lastFocusedElement = document.activeElement;
    return true;
  };

  window.__restoreLastFocus = function() {
    var target = lastFocusedElement || document.getElementById('modalPlayBtn') || document.getElementById('ftsSearchInput');
    if (target && typeof target.focus === 'function') {
      target.focus();
      return true;
    }
    return false;
  };

  window.handleTelePortNativeBack = function() {
    var modal = document.getElementById('detailModal');
    if (modal && modal.classList.contains('open')) {
      closeModal();
      return true;
    }
    return false;
  };
  window.__tpHandleBackPress = window.handleTelePortNativeBack;

  document.getElementById('originVal').textContent = window.origin;

  function refreshStatus() {
    if (!window.TelePortNative || typeof window.TelePortNative.getNativeAuthStatus !== 'function') return;
    try {
      var st = JSON.parse(window.TelePortNative.getNativeAuthStatus());
      var pairedText = st.clock_not_synced
        ? '⏳ Warte auf Zeitsynchronisation (NTP)…'
        : (st.paired ? ('🟢 Schlüssel bereit (' + (st.catalog_count || 0) + ' Titel · v' + st.current_key_version + ')') : '🔴 Schlüssel fehlt');
      var tdText = st.tdlib_authorized ? '🟢 Telegram verbunden' : '🔴 Telegram-Login nötig';
      document.getElementById('statusText').textContent =
        '🟠 Offline-Modus · ' + tdText + ' · ' + pairedText;
    } catch (e) {}
  }

  function clearChildren(el) {
    while (el && el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function renderCatalog(items) {
    var grid = document.getElementById('catalogGrid');
    clearChildren(grid);
    if (!items || !items.length) {
      var empty = document.createElement('div');
      empty.style.gridColumn = '1 / -1';
      empty.style.padding = '32px';
      empty.style.textAlign = 'center';
      empty.style.color = '#94A3B8';
      empty.textContent = 'Noch keine Einträge im lokalen Offline-Katalog oder keine FTS5-Treffer. Kopple das Gerät per TV-Pairing oder starte den Delta-Sync.';
      grid.appendChild(empty);
      return;
    }
    items.forEach(function(item) {
      var btn = document.createElement('button');
      btn.className = 'card';
      btn.tabIndex = 0;
      var posterDiv = document.createElement('div');
      posterDiv.className = 'poster-wrap';
      var meta = item.meta || {};
      var posterSrc = resolveTmdbImageUrl(item.poster_path || item.poster_url || meta.poster_path || meta.poster || meta.poster_url || '', 'w342');
      if (posterSrc) {
        var img = document.createElement('img');
        img.src = posterSrc;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.alt = item.title || '';
        img.onerror = function() {
          this.style.display = 'none';
          posterDiv.textContent = (item.media_type === 'tv' ? 'SERIE' : 'FILM');
        };
        posterDiv.appendChild(img);
      } else {
        posterDiv.textContent = (item.media_type === 'tv' ? 'SERIE' : 'FILM');
      }
      var body = document.createElement('div');
      body.className = 'card-body';
      var t = document.createElement('div');
      t.className = 'card-title';
      t.textContent = item.title || item.original_title || item.media_id;
      var sub = document.createElement('div');
      sub.className = 'card-sub';
      sub.textContent = (item.release_year ? item.release_year + ' · ' : '') + (item.media_type === 'tv' ? 'Serie' : 'Film');
      body.appendChild(t);
      body.appendChild(sub);
      btn.appendChild(posterDiv);
      btn.appendChild(body);
      btn.addEventListener('click', function() { openModal(item.media_id); });
      grid.appendChild(btn);
    });
  }

  function loadCatalog(query) {
    if (!window.TelePortNative) return;
    try {
      var raw = (query && query.trim().length > 0)
        ? window.TelePortNative.searchLocalCatalog(query.trim(), 60)
        : window.TelePortNative.getLocalCatalogPage('', 60, 0);
      renderCatalog(JSON.parse(raw || '[]'));
    } catch (e) {
      renderCatalog([]);
    }
  }

  function buildCombinedEpisodesIndex(detail) {
    var map = {};
    var addEp = function(s, e) {
      var sn = Number(s);
      var en = Number(e);
      if (!isFinite(sn) || sn < 0 || !isFinite(en) || en <= 0) return;
      var k = String(sn);
      if (!map[k]) map[k] = [];
      if (map[k].indexOf(en) === -1) map[k].push(en);
    };
    var metaIdx = (detail && detail.meta && detail.meta.episodes_index) ? detail.meta.episodes_index : null;
    if (metaIdx && typeof metaIdx === 'object') {
      Object.keys(metaIdx).forEach(function(k) {
        var arr = metaIdx[k];
        if (Array.isArray(arr)) {
          arr.forEach(function(epNum) { addEp(k, epNum); });
        }
      });
    }
    var srcList = (detail && Array.isArray(detail.episodes_sources)) ? detail.episodes_sources : [];
    srcList.forEach(function(row) {
      if (row && Number(row.episode || 0) > 0) {
        var rowSeason = (row.season !== undefined && row.season !== null && row.season !== '')
          ? Number(row.season)
          : 1;
        addEp(isFinite(rowSeason) && rowSeason >= 0 ? rowSeason : 1, row.episode);
      }
    });
    Object.keys(map).forEach(function(k) {
      map[k].sort(function(a, b) { return a - b; });
    });
    return map;
  }

  var selectedEpisodeSourceIndex = 0;

  function renderOfflineSeriesPicker(detail) {
    var picker = document.getElementById('modalSeriesPicker');
    var epSelectEl = document.getElementById('modalEpisodeSelect');
    var seasonTabsEl = document.getElementById('modalSeasonTabs');
    var epGridEl = document.getElementById('modalEpisodeGrid');
    var playBtn = document.getElementById('modalPlayBtn');
    if (!picker || !seasonTabsEl || !epGridEl) return;

    var epSources = (detail && Array.isArray(detail.episodes_sources)) ? detail.episodes_sources : [];
    var hasMultiSources = epSources.length > 1;
    var isTv = Boolean(detail && detail.media_type === 'tv');

    if (epSelectEl) {
      if (hasMultiSources) {
        epSelectEl.style.display = 'block';
        clearChildren(epSelectEl);
        epSources.forEach(function(row, idx) {
          var sn = Number(row && row.season || 0);
          var en = Number(row && row.episode || 0);
          var opt = document.createElement('option');
          opt.value = String(idx);
          var label = (sn > 0 || en > 0)
            ? ('S' + String(sn).padStart(2, '0') + 'E' + String(en).padStart(2, '0'))
            : ('Eintrag ' + (idx + 1));
          var firstSrc = (row && Array.isArray(row.sources) && row.sources[0]) ? row.sources[0] : null;
          if (firstSrc && firstSrc.resolution) {
            label += ' · ' + firstSrc.resolution;
          }
          opt.textContent = label;
          epSelectEl.appendChild(opt);
        });
        if (selectedEpisodeSourceIndex < 0 || selectedEpisodeSourceIndex >= epSources.length) {
          selectedEpisodeSourceIndex = 0;
        }
        epSelectEl.onchange = function() {
          var idx = Number(epSelectEl.value || 0);
          if (isFinite(idx) && idx >= 0 && idx < epSources.length) {
            selectedEpisodeSourceIndex = idx;
            selectedSeasonNum = Number(epSources[idx].season || 0);
            selectedEpisodeNum = Number(epSources[idx].episode || 0);
            renderOfflineSeriesPicker(detail);
          }
        };
      } else {
        epSelectEl.style.display = 'none';
        clearChildren(epSelectEl);
        epSelectEl.onchange = null;
      }
    }

    if (!isTv) {
      if (hasMultiSources) {
        picker.style.display = 'block';
        seasonTabsEl.style.display = 'none';
        epGridEl.style.display = 'none';
        var chosenRow = epSources[selectedEpisodeSourceIndex] || epSources[0];
        selectedSeasonNum = Number(chosenRow && chosenRow.season || 0);
        selectedEpisodeNum = Number(chosenRow && chosenRow.episode || 0);
        if (epSelectEl) epSelectEl.value = String(selectedEpisodeSourceIndex);
        if (playBtn) {
          playBtn.textContent = (selectedSeasonNum > 0 || selectedEpisodeNum > 0)
            ? ('▶ S' + String(selectedSeasonNum).padStart(2, '0') + 'E' + String(selectedEpisodeNum).padStart(2, '0') + ' abspielen (ExoPlayer / TDLib)')
            : '▶ Jetzt abspielen (ExoPlayer / TDLib)';
        }
      } else {
        picker.style.display = 'none';
        selectedSeasonNum = 0;
        selectedEpisodeNum = 0;
        if (playBtn) playBtn.textContent = '▶ Jetzt abspielen (ExoPlayer / TDLib)';
      }
      return;
    }

    seasonTabsEl.style.display = '';
    epGridEl.style.display = '';

    var idxMap = buildCombinedEpisodesIndex(detail);
    var seasonKeys = Object.keys(idxMap).map(Number).filter(function(n) { return isFinite(n) && n >= 0; }).sort(function(a, b) { return a - b; });
    if (seasonKeys.length === 0) {
      picker.style.display = hasMultiSources ? 'block' : 'none';
      selectedSeasonNum = 1;
      selectedEpisodeNum = 1;
      if (playBtn) playBtn.textContent = '▶ S01E01 abspielen (ExoPlayer / TDLib)';
      return;
    }

    if (seasonKeys.indexOf(selectedSeasonNum) === -1) {
      selectedSeasonNum = seasonKeys[0];
    }
    var epsForSeason = idxMap[String(selectedSeasonNum)] || [1];
    if (epsForSeason.indexOf(selectedEpisodeNum) === -1) {
      selectedEpisodeNum = epsForSeason[0];
    }

    if (hasMultiSources && epSelectEl) {
      for (var k = 0; k < epSources.length; k++) {
        if (Number(epSources[k].season || 0) === Number(selectedSeasonNum) &&
            Number(epSources[k].episode || 0) === Number(selectedEpisodeNum)) {
          selectedEpisodeSourceIndex = k;
          epSelectEl.value = String(k);
          break;
        }
      }
    }

    picker.style.display = 'block';
    clearChildren(seasonTabsEl);
    seasonKeys.forEach(function(sn) {
      var tabBtn = document.createElement('button');
      tabBtn.className = 'season-tab' + (sn === selectedSeasonNum ? ' active' : '');
      tabBtn.textContent = sn === 0 ? 'Specials' : ('Staffel ' + sn);
      tabBtn.addEventListener('click', function() {
        selectedSeasonNum = sn;
        selectedEpisodeNum = (idxMap[String(sn)] && idxMap[String(sn)][0]) || 1;
        renderOfflineSeriesPicker(detail);
      });
      seasonTabsEl.appendChild(tabBtn);
    });

    clearChildren(epGridEl);
    epsForSeason.forEach(function(en) {
      var epBtn = document.createElement('button');
      epBtn.className = 'ep-btn' + (en === selectedEpisodeNum ? ' active' : '');
      epBtn.textContent = 'Folge ' + en;
      epBtn.addEventListener('click', function() {
        selectedEpisodeNum = en;
        renderOfflineSeriesPicker(detail);
      });
      epGridEl.appendChild(epBtn);
    });

    var sPad = String(selectedSeasonNum).padStart(2, '0');
    var ePad = String(selectedEpisodeNum).padStart(2, '0');
    if (playBtn) playBtn.textContent = '▶ S' + sPad + 'E' + ePad + ' abspielen (ExoPlayer / TDLib)';
  }

  function openModal(mediaId) {
    if (!window.TelePortNative) return;
    lastFocusedElement = document.activeElement;
    try {
      var detail = JSON.parse(window.TelePortNative.getLocalMediaDetail(mediaId));
      activeDetailItem = detail;
      selectedSeasonNum = -1;
      selectedEpisodeNum = 0;
      selectedEpisodeSourceIndex = 0;
      var meta = detail.meta || {};
      var backdropUrl = resolveTmdbImageUrl(detail.backdrop_path || detail.backdrop_url || meta.backdrop_path || meta.backdrop || meta.backdrop_url || '', 'w780');
      var posterUrl = resolveTmdbImageUrl(detail.poster_path || detail.poster_url || meta.poster_path || meta.poster || meta.poster_url || '', 'w500');
      var heroBg = document.getElementById('modalHeroBg');
      if (heroBg) {
        if (isSafeCssImageUrl(backdropUrl)) {
          heroBg.style.backgroundImage = 'url("' + encodeURI(backdropUrl) + '")';
          heroBg.classList.remove('is-blur-fallback');
        } else if (isSafeCssImageUrl(posterUrl)) {
          heroBg.style.backgroundImage = 'url("' + encodeURI(posterUrl) + '")';
          heroBg.classList.add('is-blur-fallback');
        } else {
          heroBg.style.backgroundImage = 'none';
          heroBg.classList.remove('is-blur-fallback');
        }
      }
      document.getElementById('modalTitle').textContent = detail.title || detail.original_title || detail.media_id;
      document.getElementById('modalMeta').textContent =
        (detail.release_year ? detail.release_year + ' · ' : '') +
        (detail.media_type === 'tv' ? 'Serie' : 'Film') +
        (detail.genres_text ? ' · ' + detail.genres_text : '');
      document.getElementById('modalDesc').textContent = detail.overview || 'Keine Beschreibung im lokalen Katalog hinterlegt.';
      renderOfflineSeriesPicker(detail);
      var modal = document.getElementById('detailModal');
      modal.classList.add('open');
      document.getElementById('modalPlayBtn').focus();
    } catch (e) {}
  }

  function closeModal() {
    var modal = document.getElementById('detailModal');
    modal.classList.remove('open');
    window.__restoreLastFocus();
  }

  document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
  document.getElementById('modalPlayBtn').addEventListener('click', function() {
    if (!activeDetailItem || !window.TelePortNative) return;
    window.__saveFocusBeforeStreamClient();
    var epArr = activeDetailItem.episodes_sources || [];
    var targetEp = null;
    if (activeDetailItem.media_type === 'tv' || epArr.length > 1) {
      for (var i = 0; i < epArr.length; i++) {
        if (Number(epArr[i].season) === Number(selectedSeasonNum) && Number(epArr[i].episode) === Number(selectedEpisodeNum)) {
          targetEp = epArr[i];
          break;
        }
      }
      if (!targetEp && selectedEpisodeSourceIndex >= 0 && selectedEpisodeSourceIndex < epArr.length) {
        targetEp = epArr[selectedEpisodeSourceIndex];
      }
    }
    var chosenEp = targetEp || epArr[0] || {
      season: (typeof selectedSeasonNum === 'number' && isFinite(selectedSeasonNum) && selectedSeasonNum >= 0) ? selectedSeasonNum : 0,
      episode: selectedEpisodeNum || 0,
      sources: []
    };
    var sourcesList = chosenEp.sources || [];
    var primarySource = sourcesList[0] || null;
    if (!primarySource) {
      var descEl = document.getElementById('modalDesc');
      if (descEl) {
        descEl.textContent = 'Für diesen Titel sind lokal noch keine Stream-Quellen zwischengespeichert. Tippe oben auf „Synchronisieren“, sobald eine Verbindung besteht, oder importiere ein Notfall-Snapshot (catalog.tpdb.bin) unter „Server“.';
      }
      return;
    }
    var resolvedTvSeason = (typeof selectedSeasonNum === 'number' && isFinite(selectedSeasonNum) && selectedSeasonNum >= 0)
      ? selectedSeasonNum
      : (chosenEp.season !== undefined && chosenEp.season !== null && chosenEp.season !== '' && isFinite(Number(chosenEp.season)) && Number(chosenEp.season) >= 0
          ? Number(chosenEp.season)
          : 1);
    var resolvedTvEpisode = (typeof selectedEpisodeNum === 'number' && isFinite(selectedEpisodeNum) && selectedEpisodeNum > 0)
      ? selectedEpisodeNum
      : (Number(chosenEp.episode) > 0 ? Number(chosenEp.episode) : 1);
    var payload = {
      media_id: activeDetailItem.media_id || '',
      tmdb_id: activeDetailItem.tmdb_id || 0,
      media_type: activeDetailItem.media_type || 'movie',
      season: activeDetailItem.media_type === 'tv' ? resolvedTvSeason : (Number(chosenEp.season) || 0),
      episode: activeDetailItem.media_type === 'tv' ? resolvedTvEpisode : (Number(chosenEp.episode) || 0),
      title: activeDetailItem.title || '',
      episode_title: activeDetailItem.media_type === 'tv' ? ('Folge ' + resolvedTvEpisode) : '',
      resume_position_sec: 0,
      preferred_source_id: primarySource && primarySource.source_id ? String(primarySource.source_id) : ''
    };
    window.TelePortNative.playSource(JSON.stringify(payload));
  });

  document.getElementById('ftsSearchInput').addEventListener('input', function(e) {
    loadCatalog(e.target.value);
  });
  document.getElementById('syncBtn').addEventListener('click', function() {
    if (window.TelePortNative && window.TelePortNative.triggerCatalogDeltaSync) {
      window.TelePortNative.triggerCatalogDeltaSync();
    }
  });
  document.getElementById('pairBtn').addEventListener('click', function() {
    if (window.TelePortNative && window.TelePortNative.openNativeSasPairingOverlay) {
      window.TelePortNative.openNativeSasPairingOverlay();
    }
  });
  document.getElementById('tdlibBtn').addEventListener('click', function() {
    if (window.TelePortNative && window.TelePortNative.openNativeTdlibQrLogin) {
      window.TelePortNative.openNativeTdlibQrLogin();
    }
  });
  document.getElementById('serverBtn').addEventListener('click', function() {
    if (window.TelePortNative && window.TelePortNative.openServerSettings) {
      window.TelePortNative.openServerSettings();
    }
  });

  window.__tpOnCatalogSynced = function() {
    refreshStatus();
    loadCatalog(document.getElementById('ftsSearchInput').value);
  };

  refreshStatus();
  loadCatalog('');
})();
</script>
</body>
</html>
        """.trimIndent()
    }
}
