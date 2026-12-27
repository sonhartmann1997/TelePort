package com.teleport.app

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Native Verified APK Auto-Updater for Smartphones, Tablets, Android TV & Amazon Fire TV Sticks.
 *
 * Security Invariants:
 * 1. Always resolves against `configuredServerOrigin` — STRICTLY rejects `appassets.androidplatform.net`,
 *    cleartext HTTP, private/loopback hosts, and malformed URLs (including across HTTPS redirects).
 * 2. Streams directly to `cacheDir/apk_updates` with a hard 150 MiB ceiling and incremental SHA-256
 *    (minimal RAM footprint for 1-GB Fire TV Sticks).
 * 3. Verifies exact file SHA-256 (when advertised), package name (`com.teleport.app`), anti-downgrade
 *    `versionCode`, and exact Signing Certificate SHA-256 match against the currently installed APK
 *    BEFORE prompting installation; deletes unverified files immediately.
 * 4. Installs via `PackageInstaller` session (with explicit `PendingIntent` safe for Android 14/15
 *    `targetSdk = 35`) and falls back to `FileProvider` + `ACTION_VIEW` on Fire TV / OEM quirks,
 *    with `REQUEST_INSTALL_PACKAGES` permission guidance on API 26+.
 */
object TeleportAppUpdater {

    const val ACTION_APK_INSTALL_RESULT = "com.teleport.app.action.APK_INSTALL_RESULT"
    const val APK_UPDATES_CACHE_SUBDIR = "apk_updates"
    const val DEFAULT_DOWNLOAD_PATH = "/download/teleport.apk"
    const val MAX_APK_BYTES = 150L * 1024L * 1024L // 150 MiB ceiling
    private const val MAX_METADATA_BYTES = 32 * 1024
    private const val MAX_REDIRECT_HOPS = 5
    private const val IO_BUFFER_BYTES = 32 * 1024

    private val HEX_64_REGEX = Regex("\\A[0-9a-fA-F]{64}\\z")
    private val SAFE_DOWNLOAD_PATH_REGEX = Regex("\\A/download/[A-Za-z0-9._-]+\\.apk\\z")
    private val RFC1918_172_REGEX = Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val CGNAT_100_REGEX = Regex("^100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")
    private val IPV6_ULA_REGEX = Regex("^f[cd][0-9a-f]{2}:.*")
    private val IPV4_MAPPED_172_REGEX = Regex("^::ffff:172\\.(1[6-9]|2\\d|3[0-1])\\..*")
    private val IPV4_MAPPED_CGNAT_REGEX = Regex("^::ffff:100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")

    data class UpdateCheckInfo(
        val origin: String,
        val configured: Boolean,
        val remoteVersionName: String,
        val remoteVersionCode: Long?,
        val expectedSha256Hex: String?,
        val downloadPath: String,
        val localVersionName: String,
        val localVersionCode: Long,
        val hasUpdate: Boolean
    )

    data class DownloadResult(
        val apkFile: File,
        val sizeBytes: Long,
        val actualSha256Hex: String
    )

    data class VerificationResult(
        val ok: Boolean,
        val reason: String? = null,
        val actualSha256Hex: String? = null,
        val candidateVersionCode: Long? = null,
        val candidateCertSha256Set: Set<String> = emptySet()
    )

    sealed class InstallLaunchResult {
        object SessionCommitted : InstallLaunchResult()
        object NeedsFileProviderFallback : InstallLaunchResult()
        object FallbackChooserLaunched : InstallLaunchResult()
        object NeedsUnknownSourcesPermission : InstallLaunchResult()
        data class Failed(val message: String) : InstallLaunchResult()
    }

    sealed class InstallCallbackOutcome {
        data class PendingUserAction(val confirmIntent: Intent) : InstallCallbackOutcome()
        object Success : InstallCallbackOutcome()
        data class Failure(val status: Int, val message: String, val allowFileProviderFallback: Boolean) : InstallCallbackOutcome()
    }

    /**
     * Validates a candidate HTTPS URL/origin strictly for native APK update checks and downloads.
     * NEVER permits `appassets.androidplatform.net`, cleartext `http://`, userinfo, localhost, or private/link-local IPs.
     */
    fun validateHttpsPublicUrl(rawUrl: String?): URI? {
        val trimmed = (rawUrl ?: "").trim()
        if (trimmed.isEmpty() || trimmed.length > 1024) return null
        if (trimmed.any { it.isWhitespace() || it.code < 32 || it == '\\' }) return null
        val uri = try {
            URI(trimmed)
        } catch (_e: Exception) {
            return null
        }
        val httpUrl = trimmed.toHttpUrlOrNull() ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != "https" || httpUrl.scheme != "https") return null
        if (!uri.rawUserInfo.isNullOrEmpty() || httpUrl.username.isNotEmpty() || httpUrl.password.isNotEmpty()) return null
        val host = uri.host?.lowercase(Locale.ROOT)?.trim() ?: return null
        val canonHost = httpUrl.host.lowercase(Locale.ROOT).trim().removePrefix("[").removeSuffix("]")
        if (host.isEmpty() || canonHost.isEmpty() || !canonHost.contains(".") && !canonHost.contains(":") || canonHost.endsWith(".")) return null

        val cleanHost = canonHost
        if (cleanHost.matches(Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")) || cleanHost.contains(':')) {
            val ipAddr = try {
                InetAddress.getByName(cleanHost)
            } catch (_e: Exception) {
                return null
            }
            if (TeleportAuthClient.isNonPublicIpAddress(ipAddr)) {
                return null
            }
        }
        if (cleanHost.equals("appassets.androidplatform.net", ignoreCase = true) ||
            cleanHost.endsWith(".androidplatform.net")
        ) {
            return null
        }
        if (cleanHost == "localhost" ||
            cleanHost.endsWith(".localhost") ||
            cleanHost.endsWith(".local") ||
            cleanHost.endsWith(".internal") ||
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
            IPV4_MAPPED_CGNAT_REGEX.matches(cleanHost)
        ) {
            return null
        }
        return uri
    }

    /**
     * Resolves and validates `configuredServerOrigin` for updates.
     * Strictly rejects `appassets.androidplatform.net` (offline WebViewAssetLoader origin).
     */
    fun resolveValidatedUpdateOrigin(rawOrigin: String?): String? {
        val uri = validateHttpsPublicUrl(rawOrigin) ?: return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        val portPart = if (uri.port in 1..65535 && uri.port != 443) ":${uri.port}" else ""
        return "https://$host$portPart"
    }

    fun normalizeSafeDownloadPath(rawPath: String?): String {
        val trimmed = (rawPath ?: "").trim()
        return if (SAFE_DOWNLOAD_PATH_REGEX.matches(trimmed)) trimmed else DEFAULT_DOWNLOAD_PATH
    }

    fun compareSemver(a: String?, b: String?): Int {
        val pa = (a ?: "0").trim().removePrefix("v").removePrefix("V")
            .split(".")
            .map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
        val pb = (b ?: "0").trim().removePrefix("v").removePrefix("V")
            .split(".")
            .map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
        val maxLen = maxOf(pa.size, pb.size)
        for (i in 0 until maxLen) {
            val da = pa.getOrElse(i) { 0 }
            val db = pb.getOrElse(i) { 0 }
            if (da != db) return if (da > db) 1 else -1
        }
        return 0
    }

    fun isRemoteVersionNewer(
        remoteVersionName: String?,
        remoteVersionCode: Long?,
        localVersionName: String,
        localVersionCode: Long
    ): Boolean {
        if (remoteVersionCode != null && remoteVersionCode > 0L && localVersionCode > 0L) {
            if (remoteVersionCode > localVersionCode) return true
            if (remoteVersionCode < localVersionCode) return false
        }
        val cleanRemote = (remoteVersionName ?: "").trim()
        if (cleanRemote.isEmpty()) return false
        return compareSemver(cleanRemote, localVersionName) > 0
    }

    fun normalizeOptionalSha256Hex(raw: String?): String? {
        val trimmed = (raw ?: "").trim()
        if (trimmed.isEmpty()) return null
        return if (HEX_64_REGEX.matches(trimmed)) trimmed.lowercase(Locale.ROOT) else null
    }

    fun computeFileSha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(IO_BUFFER_BYTES)
        FileInputStream(file).use { fis ->
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return TeleportCryptoV2.bytesToHex(md.digest())
    }

    fun constantTimeSha256Equals(actualHex: String?, expectedHex: String?): Boolean {
        val normA = normalizeOptionalSha256Hex(actualHex) ?: return false
        val normB = normalizeOptionalSha256Hex(expectedHex) ?: return false
        return TeleportCryptoV2.constantTimeEquals(
            normA.toByteArray(Charsets.US_ASCII),
            normB.toByteArray(Charsets.US_ASCII)
        )
    }

    /**
     * Exact signing-certificate set comparison (constant-time per digest).
     * Rejects empty sets, mismatched keys, and rogue extra signers.
     */
    fun verifySigningCertFingerprints(
        installedCertSha256Set: Set<String>,
        candidateCertSha256Set: Set<String>
    ): Boolean {
        if (installedCertSha256Set.isEmpty() || candidateCertSha256Set.isEmpty()) return false
        val normInstalled = installedCertSha256Set.mapNotNull(::normalizeOptionalSha256Hex).sorted()
        val normCandidate = candidateCertSha256Set.mapNotNull(::normalizeOptionalSha256Hex).sorted()
        if (normInstalled.size != installedCertSha256Set.size || normCandidate.size != candidateCertSha256Set.size) {
            return false
        }
        if (normInstalled.size != normCandidate.size) return false
        for (i in normInstalled.indices) {
            if (!constantTimeSha256Equals(normCandidate[i], normInstalled[i])) {
                return false
            }
        }
        return true
    }

    /**
     * Pure JVM-testable verification combining file SHA-256 (if advertised), package identity,
     * anti-downgrade versionCode, and exact signing-certificate match.
     */
    fun verifyApkIntegrityComponents(
        actualFileSha256Hex: String,
        expectedFileSha256Hex: String?,
        rawExpectedSha256Field: String?,
        installedPackageName: String,
        installedVersionCode: Long,
        candidatePackageName: String?,
        candidateVersionCode: Long?,
        installedCertSha256Set: Set<String>,
        candidateCertSha256Set: Set<String>,
        expectedMinVersionCode: Long? = null
    ): VerificationResult {
        if (normalizeOptionalSha256Hex(actualFileSha256Hex) == null) {
            return VerificationResult(ok = false, reason = "Ungültiger lokaler SHA-256-Hash.")
        }
        if (!rawExpectedSha256Field.isNullOrBlank() && expectedFileSha256Hex == null) {
            return VerificationResult(ok = false, reason = "Server lieferte ein ungültiges SHA-256-Format.")
        }
        if (expectedFileSha256Hex != null && !constantTimeSha256Equals(actualFileSha256Hex, expectedFileSha256Hex)) {
            return VerificationResult(
                ok = false,
                reason = "SHA-256-Prüfsumme der heruntergeladenen APK stimmt nicht mit dem Server überein.",
                actualSha256Hex = actualFileSha256Hex
            )
        }
        if (candidatePackageName.isNullOrBlank() || candidatePackageName != installedPackageName) {
            return VerificationResult(
                ok = false,
                reason = "Paketname der APK (${candidatePackageName ?: "unbekannt"}) stimmt nicht mit $installedPackageName überein.",
                actualSha256Hex = actualFileSha256Hex
            )
        }
        if (candidateVersionCode == null || candidateVersionCode <= 0L) {
            return VerificationResult(
                ok = false,
                reason = "Ungültige APK-Versionsnummer (versionCode).",
                actualSha256Hex = actualFileSha256Hex
            )
        }
        if (candidateVersionCode < installedVersionCode) {
            return VerificationResult(
                ok = false,
                reason = "Downgrade blockiert: APK-Build #$candidateVersionCode ist älter als installiertes Build #$installedVersionCode.",
                actualSha256Hex = actualFileSha256Hex,
                candidateVersionCode = candidateVersionCode
            )
        }
        if (expectedMinVersionCode != null && expectedMinVersionCode > 0L && candidateVersionCode < expectedMinVersionCode) {
            return VerificationResult(
                ok = false,
                reason = "APK-Build #$candidateVersionCode ist älter als angekündigtes Build #$expectedMinVersionCode.",
                actualSha256Hex = actualFileSha256Hex,
                candidateVersionCode = candidateVersionCode
            )
        }
        if (!verifySigningCertFingerprints(installedCertSha256Set, candidateCertSha256Set)) {
            return VerificationResult(
                ok = false,
                reason = "Signatur-Zertifikat der heruntergeladenen APK stimmt NICHT mit der installierten TelePort-App überein!",
                actualSha256Hex = actualFileSha256Hex,
                candidateVersionCode = candidateVersionCode,
                candidateCertSha256Set = candidateCertSha256Set
            )
        }
        return VerificationResult(
            ok = true,
            actualSha256Hex = actualFileSha256Hex,
            candidateVersionCode = candidateVersionCode,
            candidateCertSha256Set = candidateCertSha256Set
        )
    }

    private fun JSONObject.optCleanString(key: String): String {
        if (!has(key) || isNull(key)) return ""
        return optString(key, "").trim()
    }

    private fun isAllowedRedirectHost(targetHost: String, originHost: String): Boolean {
        val h = targetHost.lowercase(Locale.ROOT)
        val o = originHost.lowercase(Locale.ROOT)
        return h == o ||
            h == "github.com" ||
            h == "objects.githubusercontent.com" ||
            h == "release-assets.githubusercontent.com" ||
            h.endsWith(".githubusercontent.com")
    }

    fun parseUpdateMetadataJson(
        origin: String,
        bodyJson: String,
        localVersionName: String,
        localVersionCode: Long
    ): UpdateCheckInfo {
        val obj = JSONObject(bodyJson)
        val ok = obj.optBoolean("ok", false)
        val configured = ok && obj.optBoolean("configured", false)
        val remoteVer = obj.optCleanString("version")
        val remoteCodeRaw = if (obj.has("versionCode") && !obj.isNull("versionCode")) obj.optLong("versionCode", -1L) else -1L
        val remoteCode = remoteCodeRaw.takeIf { it > 0L }
        val rawSha = obj.optCleanString("sha256")
            .ifEmpty { obj.optCleanString("apkSha256") }
            .ifEmpty { obj.optCleanString("sha256_hex") }
        val expectedSha = if (rawSha.isNotEmpty()) {
            normalizeOptionalSha256Hex(rawSha)
                ?: throw SecurityException("Server lieferte einen ungültigen APK-SHA-256-Wert.")
        } else {
            null
        }
        val downloadPath = normalizeSafeDownloadPath(obj.optCleanString("downloadPath").ifEmpty { DEFAULT_DOWNLOAD_PATH })
        val hasUpdate = configured && isRemoteVersionNewer(
            remoteVersionName = remoteVer,
            remoteVersionCode = remoteCode,
            localVersionName = localVersionName,
            localVersionCode = localVersionCode
        )
        return UpdateCheckInfo(
            origin = origin,
            configured = configured,
            remoteVersionName = remoteVer.ifEmpty { localVersionName },
            remoteVersionCode = remoteCode,
            expectedSha256Hex = expectedSha,
            downloadPath = downloadPath,
            localVersionName = localVersionName,
            localVersionCode = localVersionCode,
            hasUpdate = hasUpdate
        )
    }

    private fun buildUpdateHttpClient(context: Context): OkHttpClient {
        val base = try {
            TelePortApplication.from(context).authClient.httpClient
        } catch (_e: Exception) {
            TeleportAuthClient.buildOkHttpClient(context)
        }
        return base.newBuilder()
            .dns(TeleportAuthClient.PublicOnlyDns)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    fun checkForUpdate(
        context: Context,
        configuredServerOrigin: String?,
        localVersionName: String = BuildConfig.VERSION_NAME,
        localVersionCode: Long = BuildConfig.VERSION_CODE.toLong()
    ): UpdateCheckInfo {
        val origin = resolveValidatedUpdateOrigin(configuredServerOrigin)
            ?: throw IllegalStateException(
                "Kein gültiger Update-Server konfiguriert (Offline-Origin appassets.androidplatform.net ist für Updates gesperrt)."
            )
        val client = buildUpdateHttpClient(context)
        val req = Request.Builder()
            .url("$origin/api/apk/version")
            .get()
            .header("Accept", "application/json")
            .header("User-Agent", "TelePortAPK/$localVersionName")
            .header("Referrer-Policy", "no-referrer")
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Update-Prüfung fehlgeschlagen (HTTP ${resp.code}).")
            }
            val body = TeleportAuthClient.readBoundedResponseBody(resp.body, maxBytes = MAX_METADATA_BYTES)
            return parseUpdateMetadataJson(
                origin = origin,
                bodyJson = body,
                localVersionName = localVersionName,
                localVersionCode = localVersionCode
            )
        }
    }

    fun getUpdatesCacheDir(context: Context): File {
        val dir = File(context.cacheDir, APK_UPDATES_CACHE_SUBDIR)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    fun cleanupStagedApks(context: Context) {
        try {
            getUpdatesCacheDir(context).listFiles()?.forEach { f ->
                try {
                    if (f.isFile) f.delete()
                } catch (_e: Exception) {
                }
            }
        } catch (_e: Exception) {
        }
    }

    /**
     * Downloads the APK starting strictly at `configuredServerOrigin + downloadPath` (NEVER `appassets.androidplatform.net`),
     * validating every HTTPS redirect hop against public-host / HTTPS-only rules, streaming incrementally to disk
     * while computing SHA-256 with a hard 150 MiB limit.
     */
    fun downloadApkToCache(
        context: Context,
        updateInfo: UpdateCheckInfo,
        onProgress: ((downloadedBytes: Long, totalBytes: Long) -> Unit)? = null
    ): DownloadResult {
        val origin = resolveValidatedUpdateOrigin(updateInfo.origin)
            ?: throw SecurityException("Ungültige Update-Origin blockiert.")
        val safePath = normalizeSafeDownloadPath(updateInfo.downloadPath)
        val client = buildUpdateHttpClient(context)

        var currentUrl = "$origin$safePath"
        var redirects = 0
        while (true) {
            if (validateHttpsPublicUrl(currentUrl) == null) {
                throw SecurityException("Unsichere oder interne APK-Download-URL blockiert.")
            }
            val req = Request.Builder()
                .url(currentUrl)
                .get()
                .header("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
                .header("User-Agent", "TelePortAPK/${updateInfo.localVersionName}")
                .header("Referrer-Policy", "no-referrer")
                .build()

            client.newCall(req).execute().use { resp ->
                val code = resp.code
                if (code in 300..399) {
                    if (redirects >= MAX_REDIRECT_HOPS) {
                        throw IOException("Zu viele Weiterleitungen beim APK-Download.")
                    }
                    val location = resp.header("Location")?.trim().orEmpty()
                    if (location.isEmpty()) {
                        throw IOException("Server lieferte unvollständige Weiterleitung (HTTP $code).")
                    }
                    val resolvedNext = try {
                        URL(URL(currentUrl), location).toString()
                    } catch (_e: Exception) {
                        throw SecurityException("Ungültiges Weiterleitungsziel beim APK-Download.")
                    }
                    val nextUri = validateHttpsPublicUrl(resolvedNext)
                        ?: throw SecurityException("Weiterleitung auf unsichere oder nicht-öffentliche Adresse blockiert.")
                    val originHost = validateHttpsPublicUrl(origin)?.host.orEmpty()
                    val nextHost = nextUri.host.orEmpty()
                    if (!isAllowedRedirectHost(nextHost, originHost)) {
                        throw SecurityException("Weiterleitung auf nicht freigegebenen Host ($nextHost) blockiert.")
                    }
                    currentUrl = resolvedNext
                    redirects++
                    return@use
                }

                if (!resp.isSuccessful) {
                    throw IOException("APK-Download fehlgeschlagen (HTTP $code).")
                }
                val contentType = (resp.header("Content-Type") ?: "").lowercase(Locale.ROOT)
                if (contentType.startsWith("text/html")) {
                    throw IOException("Server lieferte eine HTML-Seite statt einer APK-Datei (APK-Download nicht konfiguriert?).")
                }
                val body = resp.body ?: throw IOException("Leere Antwort beim APK-Download.")
                val contentLength = body.contentLength()
                if (contentLength > MAX_APK_BYTES) {
                    throw SecurityException("APK überschreitet die maximale Größe von ${MAX_APK_BYTES / (1024 * 1024)} MiB.")
                }

                val updatesDir = getUpdatesCacheDir(context)
                val dlToken = UUID.randomUUID().toString().replace("-", "").take(16)
                val tmpFile = File(updatesDir, "teleport-update-$dlToken.apk.tmp")
                val finalFile = File(updatesDir, "teleport-update-$dlToken.apk")

                val md = MessageDigest.getInstance("SHA-256")
                val buf = ByteArray(IO_BUFFER_BYTES)
                var totalRead = 0L
                var lastReported = 0L
                try {
                    body.byteStream().use { input ->
                        FileOutputStream(tmpFile).use { fos ->
                            while (true) {
                                if (Thread.currentThread().isInterrupted) {
                                    throw IOException("APK-Download abgebrochen.")
                                }
                                val n = input.read(buf)
                                if (n <= 0) break
                                totalRead += n.toLong()
                                if (totalRead > MAX_APK_BYTES) {
                                    throw SecurityException("APK-Download überschreitet das 150-MiB-Limit.")
                                }
                                md.update(buf, 0, n)
                                fos.write(buf, 0, n)
                                if (totalRead - lastReported >= 128 * 1024 || (contentLength > 0 && totalRead >= contentLength)) {
                                    lastReported = totalRead
                                    onProgress?.invoke(totalRead, contentLength)
                                }
                            }
                            fos.flush()
                        }
                    }
                    if (totalRead < 1024L) {
                        throw IOException("Heruntergeladene APK-Datei ist zu klein oder beschädigt ($totalRead Bytes).")
                    }
                    if (finalFile.exists()) finalFile.delete()
                    if (!tmpFile.renameTo(finalFile)) {
                        tmpFile.copyTo(finalFile, overwrite = true)
                        tmpFile.delete()
                    }
                    val actualShaHex = TeleportCryptoV2.bytesToHex(md.digest())
                    return DownloadResult(
                        apkFile = finalFile,
                        sizeBytes = totalRead,
                        actualSha256Hex = actualShaHex
                    )
                } catch (e: Exception) {
                    try { tmpFile.delete() } catch (_: Exception) {}
                    try { finalFile.delete() } catch (_: Exception) {}
                    throw e
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun extractSigningCertSha256Set(packageInfo: PackageInfo?): Set<String> {
        if (packageInfo == null) return emptySet()
        val rawSignatures: Array<Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = packageInfo.signingInfo ?: return emptySet()
            if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners
            else signingInfo.signingCertificateHistory ?: signingInfo.apkContentsSigners
        } else {
            packageInfo.signatures
        }
        if (rawSignatures.isNullOrEmpty()) return emptySet()
        val result = LinkedHashSet<String>(rawSignatures.size)
        for (sig in rawSignatures) {
            val bytes = sig.toByteArray()
            if (bytes.isNotEmpty()) {
                result.add(TeleportCrypto.sha256Hex(bytes).lowercase(Locale.ROOT))
            }
        }
        return result
    }

    @Suppress("DEPRECATION")
    private fun getInstalledPackageInfoWithSignatures(context: Context): PackageInfo {
        val pm = context.packageManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(
                context.packageName,
                PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
        }
    }

    @Suppress("DEPRECATION")
    private fun getArchivePackageInfoWithSignatures(context: Context, apkFile: File): PackageInfo? {
        val pm = context.packageManager
        val path = apkFile.absolutePath
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return pm.getPackageArchiveInfo(
                path,
                PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
            )
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES)
        }
        return pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES)
    }

    /**
     * Verifies a downloaded APK file against SHA-256 (if advertised), package name, versionCode,
     * and the currently installed app's Signing Certificates. Deletes [apkFile] immediately on failure.
     */
    fun verifyDownloadedApk(
        context: Context,
        apkFile: File,
        expectedSha256Hex: String?,
        expectedMinVersionCode: Long? = null,
        precomputedSha256Hex: String? = null
    ): VerificationResult {
        if (!apkFile.isFile || apkFile.length() <= 0L || apkFile.length() > MAX_APK_BYTES) {
            try { apkFile.delete() } catch (_: Exception) {}
            return VerificationResult(ok = false, reason = "Heruntergeladene APK-Datei fehlt oder hat eine ungültige Größe.")
        }
        val actualShaHex = precomputedSha256Hex ?: computeFileSha256Hex(apkFile)
        val installedInfo = try {
            getInstalledPackageInfoWithSignatures(context)
        } catch (e: Exception) {
            try { apkFile.delete() } catch (_: Exception) {}
            return VerificationResult(ok = false, reason = "Konnte installierte App-Signatur nicht lesen: ${e.localizedMessage}")
        }
        val archiveInfo = try {
            getArchivePackageInfoWithSignatures(context, apkFile)
        } catch (_e: Exception) {
            null
        }
        if (archiveInfo == null) {
            try { apkFile.delete() } catch (_: Exception) {}
            return VerificationResult(ok = false, reason = "APK-Archiv ist ungültig oder beschädigt.")
        }

        val installedCerts = extractSigningCertSha256Set(installedInfo)
        val candidateCerts = extractSigningCertSha256Set(archiveInfo)
        val installedVersionCode = PackageInfoCompat.getLongVersionCode(installedInfo)
        val candidateVersionCode = PackageInfoCompat.getLongVersionCode(archiveInfo)

        val result = verifyApkIntegrityComponents(
            actualFileSha256Hex = actualShaHex,
            expectedFileSha256Hex = normalizeOptionalSha256Hex(expectedSha256Hex),
            rawExpectedSha256Field = expectedSha256Hex,
            installedPackageName = context.packageName,
            installedVersionCode = installedVersionCode,
            candidatePackageName = archiveInfo.packageName,
            candidateVersionCode = candidateVersionCode,
            installedCertSha256Set = installedCerts,
            candidateCertSha256Set = candidateCerts,
            expectedMinVersionCode = expectedMinVersionCode
        )
        if (!result.ok) {
            try { apkFile.delete() } catch (_: Exception) {}
        }
        return result
    }

    fun canRequestPackageInstalls(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                context.packageManager.canRequestPackageInstalls()
            } catch (_e: Exception) {
                false
            }
        } else {
            true
        }
    }

    /**
     * Opens the OS "Install Unknown Apps" settings screen (API 26+) with safe fallbacks for
     * Android TV and Amazon Fire TV devices where `ACTION_MANAGE_UNKNOWN_APP_SOURCES` may be absent.
     */
    fun launchUnknownAppSourcesSettings(activity: Activity): Boolean {
        val candidates = ArrayList<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            candidates.add(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                    data = Uri.parse("package:${activity.packageName}")
                }
            )
        }
        candidates.add(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${activity.packageName}")
            }
        )
        candidates.add(Intent(Settings.ACTION_SECURITY_SETTINGS))
        for (intent in candidates) {
            try {
                activity.startActivity(intent)
                return true
            } catch (_e: ActivityNotFoundException) {
            } catch (_e: Exception) {
            }
        }
        return false
    }

    /**
     * Streams a previously verified APK file into a `PackageInstaller` session and commits it.
     * MUST be called from a background IO thread (performs streaming file reads and `session.fsync`).
     * Returns [InstallLaunchResult.NeedsFileProviderFallback] if the device's PackageInstaller rejects
     * the session (e.g. Fire OS / OEM quirks) so the caller can invoke [launchFileProviderInstaller]
     * on the Main thread.
     */
    fun commitPackageInstallerSession(context: Context, verifiedApkFile: File): InstallLaunchResult {
        if (!verifiedApkFile.isFile || verifiedApkFile.length() <= 0L) {
            return InstallLaunchResult.Failed("Verifizierte APK-Datei nicht mehr vorhanden.")
        }
        if (!canRequestPackageInstalls(context)) {
            return InstallLaunchResult.NeedsUnknownSourcesPermission
        }
        // Primary path: PackageInstaller session (works across API 24-35 mobile + Android TV)
        var createdSessionId = -1
        val installer = context.packageManager.packageInstaller
        return try {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(context.packageName)
                setSize(verifiedApkFile.length())
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    setInstallReason(PackageManager.INSTALL_REASON_USER)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
            }
            createdSessionId = installer.createSession(params)
            installer.openSession(createdSessionId).use { session ->
                FileInputStream(verifiedApkFile).use { fis ->
                    session.openWrite("teleport_update.apk", 0L, verifiedApkFile.length()).use { out ->
                        val buf = ByteArray(IO_BUFFER_BYTES)
                        while (true) {
                            val n = fis.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                        }
                        session.fsync(out)
                    }
                }
                // Explicit Intent targeting MainActivity (singleTask) is required for FLAG_MUTABLE on Android 14/15 (targetSdk 35)
                val callbackIntent = Intent(context, MainActivity::class.java).apply {
                    action = ACTION_APK_INSTALL_RESULT
                    addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                val pendingIntent = PendingIntent.getActivity(context, createdSessionId, callbackIntent, flags)
                session.commit(pendingIntent.intentSender)
            }
            InstallLaunchResult.SessionCommitted
        } catch (_pkgInstallerErr: Exception) {
            if (createdSessionId >= 0) {
                try {
                    installer.abandonSession(createdSessionId)
                } catch (_abandonErr: Exception) {
                }
            }
            // Fallback for Fire OS / OEM ROMs that reject PackageInstaller sessions
            InstallLaunchResult.NeedsFileProviderFallback
        }
    }

    fun launchFileProviderInstaller(activity: Activity, verifiedApkFile: File): InstallLaunchResult {
        return try {
            val contentUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                verifiedApkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(installIntent)
            InstallLaunchResult.FallbackChooserLaunched
        } catch (e: Exception) {
            InstallLaunchResult.Failed(
                "Installation konnte nicht gestartet werden (${e.localizedMessage ?: "Kein Paket-Installer gefunden"})."
            )
        }
    }

    fun parsePackageInstallerCallback(intent: Intent?): InstallCallbackOutcome? {
        if (intent == null || intent.action != ACTION_APK_INSTALL_RESULT) return null
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val statusMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        return when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                if (confirmIntent != null) {
                    InstallCallbackOutcome.PendingUserAction(confirmIntent)
                } else {
                    InstallCallbackOutcome.Failure(
                        status = status,
                        message = "System-Installationsdialog konnte nicht geöffnet werden.",
                        allowFileProviderFallback = true
                    )
                }
            }
            PackageInstaller.STATUS_SUCCESS -> InstallCallbackOutcome.Success
            PackageInstaller.STATUS_FAILURE_ABORTED -> InstallCallbackOutcome.Failure(
                status = status,
                message = "Installation wurde abgebrochen.",
                allowFileProviderFallback = false
            )
            PackageInstaller.STATUS_FAILURE_CONFLICT -> InstallCallbackOutcome.Failure(
                status = status,
                message = "Signatur- oder Paketkonflikt bei der Installation ($statusMsg).",
                allowFileProviderFallback = false
            )
            PackageInstaller.STATUS_FAILURE_STORAGE -> InstallCallbackOutcome.Failure(
                status = status,
                message = "Nicht genügend freier Speicherplatz für das App-Update.",
                allowFileProviderFallback = false
            )
            else -> InstallCallbackOutcome.Failure(
                status = status,
                message = statusMsg.ifBlank { "Paket-Installer meldete Fehlercode $status." },
                allowFileProviderFallback = true
            )
        }
    }
}
