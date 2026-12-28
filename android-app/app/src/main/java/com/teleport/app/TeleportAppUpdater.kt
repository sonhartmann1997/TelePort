package com.teleport.app

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.InetAddress
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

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
    const val ACTION_APK_UPDATE_CONFIRM_DISMISSED = "com.teleport.app.action.APK_UPDATE_CONFIRM_DISMISSED"
    const val EXTRA_INSTALL_CALLBACK_NONCE = "com.teleport.app.extra.APK_INSTALL_CALLBACK_NONCE"
    const val EXTRA_DEFERRED_CONFIRM_GENERATION = "com.teleport.app.extra.DEFERRED_CONFIRM_GENERATION"
    const val APK_UPDATES_CACHE_SUBDIR = "apk_updates"
    const val DEFAULT_DOWNLOAD_PATH = "/download/teleport.apk"
    const val MAX_APK_BYTES = 150L * 1024L * 1024L // 150 MiB ceiling
    const val STALE_APK_MAX_AGE_MS = 24L * 60L * 60L * 1000L // 24 hours
    const val GRANT_URI_FLAGS_MASK =
        Intent.FLAG_GRANT_READ_URI_PERMISSION or
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
    const val UPDATE_NOTIFICATION_CHANNEL_ID = "teleport_app_updates"
    const val UPDATE_CONFIRM_NOTIFICATION_ID = 41201
    const val UPDATE_CONFIRM_DISMISS_REQUEST_CODE = 41202
    private const val MAX_METADATA_BYTES = 32 * 1024
    private const val MAX_REDIRECT_HOPS = 5
    private const val IO_BUFFER_BYTES = 32 * 1024
    internal const val PENDING_SESSION_TTL_MS = 15L * 60L * 1000L
    private const val PENDING_SESSION_FILE_NAME = "apk_install_pending_session.v1"

    private val secureRandom = SecureRandom()
    private val pendingSessionLock = Any()
    private var activePendingInstallSession: PendingInstallSession? = null
    // Lock ordering invariant: notificationLock may acquire listenerLock briefly, NEVER acquire notificationLock while holding listenerLock.
    private val notificationLock = Any()
    private val listenerLock = Any()
    private var activeInstallResultListenerRef: WeakReference<InstallResultListener>? = null
    private var isInstallListenerInForeground: Boolean = false
    private var pendingDeferredConfirmIntent: Intent? = null
    private var pendingDeferredConfirmCreatedAtMs: Long = 0L
    private var deferredConfirmGeneration: Long = 0L
    private var lastPostedConfirmLaunchIntent: Intent? = null
    private val activeDownloadFileNames = ConcurrentHashMap.newKeySet<String>()
    private val pendingSessionDiskExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "tp-apk-session-disk").apply { isDaemon = true }
    }
    private const val TEMP_APK_GRACE_MS = 20L * 60L * 1000L

    internal var mainThreadDispatcherForTesting: ((Runnable) -> Unit)? = null
    internal var notificationPermissionCheckerForTesting: ((Context) -> Boolean)? = null
    internal var backgroundNotificationPosterForTesting: ((Context, Intent) -> Boolean)? = null
    internal var notificationCancellerForTesting: ((Context) -> Unit)? = null
    internal var cleanupStagedApksHookForTesting: ((Context) -> Unit)? = null
    internal var confirmIntentCopierForTesting: ((Intent) -> Intent)? = null
    internal var clockMsProviderForTesting: (() -> Long)? = null
    internal var confirmIntentTargetResolverForTesting: ((Context, Intent) -> ResolvedConfirmTarget?)? = null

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

    data class SigningCertificateInfo(
        val currentSignersSha256: Set<String>,
        val signingHistorySha256: List<String> = emptyList(),
        val hasMultipleSigners: Boolean = currentSignersSha256.size > 1,
        val hasPastSigningCertificates: Boolean = signingHistorySha256.size > 1
    )

    data class ResolvedConfirmTarget(
        val packageName: String,
        val className: String,
        val isSystemApp: Boolean,
        val hasInstallPackagesPermission: Boolean
    )

    data class ConfirmIntentSanitizationResult(
        val allowed: Boolean,
        val sanitizedFlags: Int = 0,
        val resolvedPackage: String? = null,
        val resolvedClass: String? = null,
        val rejectionReason: String? = null
    )

    internal data class PendingInstallSession(
        val sessionId: Int,
        val nonce: String,
        val createdAtMs: Long,
        val userActionConsumed: Boolean = false
    )

    fun interface InstallResultListener {
        fun onInstallCallbackOutcome(outcome: InstallCallbackOutcome)
    }

    sealed class InstallCallbackOutcome {
        data class PendingUserAction(val confirmIntent: Intent) : InstallCallbackOutcome()
        object Success : InstallCallbackOutcome()
        data class Failure(val status: Int, val message: String, val allowFileProviderFallback: Boolean) : InstallCallbackOutcome()
    }

    internal enum class PendingUserActionDispatchRoute {
        FOREGROUND_LISTENER,
        BACKGROUND_NOTIFICATION,
        DEFERRED_UNTIL_FOREGROUND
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
     * Signing verification supporting exact-match (always checked first) plus optional
     * Android APK Signature Scheme v3 key-rotation lineage check without weakening exact-match:
     * - Multi-signer APKs NEVER permit lineage rotation and strictly require exact signer-set equality.
     * - Single-signer v3 rotation is accepted ONLY when `allowV3KeyRotationLineage == true`,
     *   `candidate.hasPastSigningCertificates == true` (verified by OS `ApkSignatureSchemeV3Verifier`),
     *   the candidate's ordered lineage ends at `candidate.currentSignersSha256.single()`,
     *   contains no duplicates/invalid digests, contains the installed current signer as an ancestor,
     *   and preserves the entire installed signing history as an exact ordered prefix (preventing key rollback).
     */
    fun verifySigningCertificatesWithOptionalV3Lineage(
        installed: SigningCertificateInfo,
        candidate: SigningCertificateInfo,
        allowV3KeyRotationLineage: Boolean = true
    ): Boolean {
        if (installed.currentSignersSha256.isEmpty() || candidate.currentSignersSha256.isEmpty()) {
            return false
        }
        // 1. Exact signer-set match (strict, never weakened)
        if (verifySigningCertFingerprints(installed.currentSignersSha256, candidate.currentSignersSha256)) {
            if (installed.hasMultipleSigners != candidate.hasMultipleSigners) return false
            return true
        }
        // 2. Optional APK Signature Scheme v3 lineage rotation (strictly single-signer only)
        if (!allowV3KeyRotationLineage) return false
        if (installed.hasMultipleSigners || candidate.hasMultipleSigners) return false
        if (installed.currentSignersSha256.size != 1 || candidate.currentSignersSha256.size != 1) return false
        if (!candidate.hasPastSigningCertificates || candidate.signingHistorySha256.size < 2) return false

        val normInstalledCurrent = normalizeOptionalSha256Hex(installed.currentSignersSha256.single()) ?: return false
        val normCandidateCurrent = normalizeOptionalSha256Hex(candidate.currentSignersSha256.single()) ?: return false
        val normCandidateHistory = candidate.signingHistorySha256.mapNotNull(::normalizeOptionalSha256Hex)
        if (normCandidateHistory.size != candidate.signingHistorySha256.size) return false
        if (normCandidateHistory.toSet().size != normCandidateHistory.size) return false

        // Newest certificate in lineage MUST match the candidate's active signing certificate
        if (!constantTimeSha256Equals(normCandidateHistory.last(), normCandidateCurrent)) return false

        // Installed current signer MUST appear strictly before the newest rotated key
        var installedIndex = -1
        for (idx in 0 until normCandidateHistory.lastIndex) {
            if (constantTimeSha256Equals(normCandidateHistory[idx], normInstalledCurrent)) {
                installedIndex = idx
            }
        }
        if (installedIndex < 0) return false

        // If installed APK also has a lineage history, it MUST match as an exact ordered prefix
        if (installed.signingHistorySha256.isNotEmpty()) {
            val normInstalledHistory = installed.signingHistorySha256.mapNotNull(::normalizeOptionalSha256Hex)
            if (normInstalledHistory.size != installed.signingHistorySha256.size) return false
            if (normInstalledHistory.size != installedIndex + 1) return false
            for (i in normInstalledHistory.indices) {
                if (!constantTimeSha256Equals(normCandidateHistory[i], normInstalledHistory[i])) {
                    return false
                }
            }
        }
        return true
    }

    /**
     * Pure JVM-testable verification combining file SHA-256 (if advertised), package identity,
     * anti-downgrade versionCode, and exact signing-certificate match (with optional v3 lineage rotation).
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
        expectedMinVersionCode: Long? = null,
        installedSigningInfo: SigningCertificateInfo? = null,
        candidateSigningInfo: SigningCertificateInfo? = null,
        allowV3KeyRotationLineage: Boolean = true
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
        val signingValid = if (installedSigningInfo != null && candidateSigningInfo != null) {
            verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedSigningInfo,
                candidate = candidateSigningInfo,
                allowV3KeyRotationLineage = allowV3KeyRotationLineage
            )
        } else {
            verifySigningCertFingerprints(installedCertSha256Set, candidateCertSha256Set)
        }
        if (!signingValid) {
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

    /**
     * Bridges an OkHttp [Call] to structured Kotlin Coroutine cancellation via [suspendCancellableCoroutine],
     * calling `call.cancel()` immediately in `invokeOnCancellation` so aborted downloads on 1-GB Fire TV Sticks
     * release sockets and stop streaming immediately.
     */
    internal suspend fun executeCallCancellable(call: Call): Response =
        suspendCancellableCoroutine { cont ->
            cont.invokeOnCancellation {
                try {
                    call.cancel()
                } catch (_e: Exception) {
                }
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (cont.isActive) {
                        if (call.isCanceled()) {
                            cont.cancel(CancellationException("Netzwerk-Anfrage abgebrochen.", e))
                        } else {
                            cont.resumeWithException(e)
                        }
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    if (cont.isActive) {
                        cont.resume(response) {
                            try {
                                response.close()
                            } catch (_e: Exception) {
                            }
                        }
                    } else {
                        try {
                            response.close()
                        } catch (_e: Exception) {
                        }
                    }
                }
            })
        }

    suspend fun checkForUpdate(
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
        val call = client.newCall(req)
        val cancelHandle = currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
            if (cause != null) {
                try {
                    call.cancel()
                } catch (_e: Exception) {
                }
            }
        }
        try {
            executeCallCancellable(call).use { resp ->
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
        } catch (io: IOException) {
            if (call.isCanceled()) {
                throw CancellationException("Update-Prüfung abgebrochen.", io)
            }
            throw io
        } finally {
            cancelHandle?.dispose()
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
                    if (f.isFile && !activeDownloadFileNames.contains(f.name)) f.delete()
                } catch (_e: Exception) {
                }
            }
        } catch (_e: Exception) {
        }
    }

    /**
     * Deletes failed/partial (`.tmp`/`.part`) downloads and stale (>24h) staged APKs
     * in `cacheDir/apk_updates`. Safe to run from `TelePortApplication.runStartupFileJanitor()`.
     */
    fun cleanupStaleAndFailedApks(
        context: Context,
        nowMs: Long = System.currentTimeMillis(),
        maxAgeMs: Long = STALE_APK_MAX_AGE_MS
    ): Int {
        return cleanupStaleAndFailedApksInDir(
            updatesDir = File(context.cacheDir, APK_UPDATES_CACHE_SUBDIR),
            nowMs = nowMs,
            maxAgeMs = maxAgeMs
        )
    }

    fun cleanupStaleAndFailedApksInDir(
        updatesDir: File,
        nowMs: Long = System.currentTimeMillis(),
        maxAgeMs: Long = STALE_APK_MAX_AGE_MS
    ): Int {
        if (!updatesDir.exists() || !updatesDir.isDirectory) return 0
        val children = try {
            updatesDir.listFiles()
        } catch (_e: Exception) {
            null
        } ?: return 0
        var deleted = 0
        for (f in children) {
            try {
                if (!f.isFile) continue
                if (activeDownloadFileNames.contains(f.name)) continue
                val lower = f.name.lowercase(Locale.ROOT)
                val isFailedTemp = lower.endsWith(".tmp") || lower.endsWith(".part")
                val ageMs = nowMs - f.lastModified()
                val isStaleTemp = isFailedTemp && ageMs >= TEMP_APK_GRACE_MS
                if (isStaleTemp || ageMs >= maxAgeMs) {
                    if (f.delete()) {
                        deleted++
                    }
                }
            } catch (_e: Exception) {
            }
        }
        return deleted
    }

    /**
     * Downloads the APK starting strictly at `configuredServerOrigin + downloadPath` (NEVER `appassets.androidplatform.net`),
     * validating every HTTPS redirect hop against public-host / HTTPS-only rules, streaming incrementally to disk
     * while computing SHA-256 with a hard 150 MiB limit and true coroutine-cancellable OkHttp `call.cancel()`.
     */
    suspend fun downloadApkToCache(
        context: Context,
        updateInfo: UpdateCheckInfo,
        onProgress: ((downloadedBytes: Long, totalBytes: Long) -> Unit)? = null
    ): DownloadResult {
        return downloadApkToCacheWithClient(
            updatesDir = getUpdatesCacheDir(context),
            updateInfo = updateInfo,
            client = buildUpdateHttpClient(context),
            onProgress = onProgress
        )
    }

    internal suspend fun downloadApkToCacheWithClient(
        updatesDir: File,
        updateInfo: UpdateCheckInfo,
        client: OkHttpClient,
        onProgress: ((downloadedBytes: Long, totalBytes: Long) -> Unit)? = null
    ): DownloadResult {
        val origin = resolveValidatedUpdateOrigin(updateInfo.origin)
            ?: throw SecurityException("Ungültige Update-Origin blockiert.")
        val safePath = normalizeSafeDownloadPath(updateInfo.downloadPath)

        var currentUrl = "$origin$safePath"
        var redirects = 0
        while (true) {
            currentCoroutineContext().ensureActive()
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

            val call = client.newCall(req)
            // Keep cancelling the active OkHttp Call even AFTER headers arrive (during 150-MiB body streaming)
            val streamCancelHandle = currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
                if (cause != null) {
                    try {
                        call.cancel()
                    } catch (_e: Exception) {
                    }
                }
            }
            try {
                executeCallCancellable(call).use { resp ->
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

                    if (!updatesDir.exists()) {
                        updatesDir.mkdirs()
                    }
                    val dlToken = UUID.randomUUID().toString().replace("-", "").take(16)
                    val tmpFile = File(updatesDir, "teleport-update-$dlToken.apk.tmp")
                    val finalFile = File(updatesDir, "teleport-update-$dlToken.apk")
                    activeDownloadFileNames.add(tmpFile.name)
                    activeDownloadFileNames.add(finalFile.name)

                    val md = MessageDigest.getInstance("SHA-256")
                    val buf = ByteArray(IO_BUFFER_BYTES)
                    var totalRead = 0L
                    var lastReported = 0L
                    try {
                        body.byteStream().use { input ->
                            FileOutputStream(tmpFile).use { fos ->
                                while (true) {
                                    currentCoroutineContext().ensureActive()
                                    if (call.isCanceled() || Thread.currentThread().isInterrupted) {
                                        throw CancellationException("APK-Download abgebrochen.")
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
                        currentCoroutineContext().ensureActive()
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
                    } catch (t: Throwable) {
                        try { call.cancel() } catch (_: Exception) {}
                        try { tmpFile.delete() } catch (_: Exception) {}
                        try { finalFile.delete() } catch (_: Exception) {}
                        if (t is IOException && call.isCanceled()) {
                            throw CancellationException("APK-Download abgebrochen.", t)
                        }
                        throw t
                    } finally {
                        activeDownloadFileNames.remove(tmpFile.name)
                        activeDownloadFileNames.remove(finalFile.name)
                    }
                }
            } finally {
                streamCancelHandle?.dispose()
            }
        }
    }

    private fun toSigningSha256List(rawSignatures: Array<Signature>?): List<String> {
        if (rawSignatures.isNullOrEmpty()) return emptyList()
        val list = ArrayList<String>(rawSignatures.size)
        for (sig in rawSignatures) {
            val bytes = sig.toByteArray()
            if (bytes.isNotEmpty()) {
                list.add(TeleportCrypto.sha256Hex(bytes).lowercase(Locale.ROOT))
            }
        }
        return list
    }

    @Suppress("DEPRECATION")
    private fun extractSigningCertificateInfo(packageInfo: PackageInfo?): SigningCertificateInfo {
        if (packageInfo == null) return SigningCertificateInfo(emptySet())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = packageInfo.signingInfo ?: return SigningCertificateInfo(emptySet())
            val multi = signingInfo.hasMultipleSigners()
            val currentList = toSigningSha256List(signingInfo.apkContentsSigners)
            val historyList = if (!multi) toSigningSha256List(signingInfo.signingCertificateHistory) else emptyList()
            val currentSet = LinkedHashSet(currentList)
            val hasPast = !multi && signingInfo.hasPastSigningCertificates() && historyList.size > 1
            return SigningCertificateInfo(
                currentSignersSha256 = currentSet,
                signingHistorySha256 = historyList,
                hasMultipleSigners = multi || currentSet.size > 1,
                hasPastSigningCertificates = hasPast
            )
        }
        val currentList = toSigningSha256List(packageInfo.signatures)
        val currentSet = LinkedHashSet(currentList)
        return SigningCertificateInfo(
            currentSignersSha256 = currentSet,
            signingHistorySha256 = if (currentSet.size == 1) currentSet.toList() else emptyList(),
            hasMultipleSigners = currentSet.size > 1,
            hasPastSigningCertificates = false
        )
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

        val installedSigning = extractSigningCertificateInfo(installedInfo)
        val candidateSigning = extractSigningCertificateInfo(archiveInfo)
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
            installedCertSha256Set = installedSigning.currentSignersSha256,
            candidateCertSha256Set = candidateSigning.currentSignersSha256,
            expectedMinVersionCode = expectedMinVersionCode,
            installedSigningInfo = installedSigning,
            candidateSigningInfo = candidateSigning,
            allowV3KeyRotationLineage = true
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

    fun setActiveInstallResultListener(listener: InstallResultListener?) {
        synchronized(listenerLock) {
            activeInstallResultListenerRef = if (listener != null) WeakReference(listener) else null
            isInstallListenerInForeground = false
        }
    }

    fun onInstallListenerForeground(listener: InstallResultListener) {
        synchronized(listenerLock) {
            activeInstallResultListenerRef = WeakReference(listener)
            isInstallListenerInForeground = true
        }
    }

    fun onInstallListenerBackground(listener: InstallResultListener) {
        synchronized(listenerLock) {
            if (activeInstallResultListenerRef?.get() === listener) {
                isInstallListenerInForeground = false
            }
        }
    }

    fun clearActiveInstallResultListener(listener: InstallResultListener) {
        synchronized(listenerLock) {
            if (activeInstallResultListenerRef?.get() === listener) {
                activeInstallResultListenerRef = null
                isInstallListenerInForeground = false
            }
        }
    }

    internal fun isForegroundInstallListenerActive(): Boolean {
        return synchronized(listenerLock) {
            isInstallListenerInForeground && activeInstallResultListenerRef?.get() != null
        }
    }

    private fun currentTimeMs(): Long {
        return clockMsProviderForTesting?.invoke() ?: System.currentTimeMillis()
    }

    private fun isDeferredConfirmExpiredLocked(nowMs: Long): Boolean {
        val createdAt = pendingDeferredConfirmCreatedAtMs
        return createdAt <= 0L ||
            (nowMs - createdAt > PENDING_SESSION_TTL_MS) ||
            (nowMs + 60_000L < createdAt)
    }

    internal fun peekDeferredConfirmIntent(nowMs: Long = currentTimeMs()): Intent? {
        var result: Intent? = null
        synchronized(listenerLock) {
            val existing = pendingDeferredConfirmIntent
            if (existing != null) {
                if (isDeferredConfirmExpiredLocked(nowMs)) {
                    pendingDeferredConfirmIntent = null
                    pendingDeferredConfirmCreatedAtMs = 0L
                    deferredConfirmGeneration++
                } else {
                    result = existing
                }
            }
        }
        return result
    }

    fun consumeDeferredConfirmIntent(context: Context? = null, nowMs: Long = currentTimeMs()): Intent? {
        var hadEntry = false
        var validIntent: Intent? = null
        synchronized(listenerLock) {
            val existing = pendingDeferredConfirmIntent
            hadEntry = existing != null
            if (existing != null && !isDeferredConfirmExpiredLocked(nowMs)) {
                validIntent = existing
            }
            pendingDeferredConfirmIntent = null
            pendingDeferredConfirmCreatedAtMs = 0L
            deferredConfirmGeneration++
        }
        if (hadEntry && context != null) {
            cancelUpdateConfirmNotification(context)
        }
        return validIntent
    }

    internal fun clearDeferredConfirmIntent(context: Context? = null) {
        synchronized(listenerLock) {
            pendingDeferredConfirmIntent = null
            pendingDeferredConfirmCreatedAtMs = 0L
            deferredConfirmGeneration++
        }
        if (context != null) {
            cancelUpdateConfirmNotification(context)
        }
    }

    internal fun onUpdateConfirmNotificationDismissed(context: Context, intent: Intent?) {
        if (intent == null || intent.action != ACTION_APK_UPDATE_CONFIRM_DISMISSED) return
        val appCtx = context.applicationContext ?: context
        val dismissedGen = intent.getLongExtra(EXTRA_DEFERRED_CONFIRM_GENERATION, -1L)
        var cleared = false
        synchronized(listenerLock) {
            val shouldClear = dismissedGen < 0L || deferredConfirmGeneration == dismissedGen
            if (shouldClear) {
                pendingDeferredConfirmIntent = null
                pendingDeferredConfirmCreatedAtMs = 0L
                deferredConfirmGeneration++
                cleared = true
            }
        }
        if (cleared) {
            cancelUpdateConfirmNotification(appCtx)
        }
    }

    fun ensureUpdateNotificationChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val appCtx = context.applicationContext ?: context
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(UPDATE_NOTIFICATION_CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    UPDATE_NOTIFICATION_CHANNEL_ID,
                    "TelePort App-Updates",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Bestätigung für heruntergeladene und verifizierte TelePort-Updates"
                    setShowBadge(true)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    fun canPostUpdateNotifications(context: Context): Boolean {
        val appCtx = context.applicationContext ?: context
        val override = notificationPermissionCheckerForTesting
        if (override != null) {
            return override(appCtx)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = try {
                ContextCompat.checkSelfPermission(appCtx, Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
            } catch (_e: Exception) {
                false
            }
            if (!granted) return false
        }
        return try {
            if (!NotificationManagerCompat.from(appCtx).areNotificationsEnabled()) {
                return false
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
                val channel = nm.getNotificationChannel(UPDATE_NOTIFICATION_CHANNEL_ID)
                if (channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE) {
                    return false
                }
            }
            true
        } catch (_e: Exception) {
            false
        }
    }

    private fun buildConfirmNotificationLaunchIntent(confirmIntent: Intent): Intent {
        return Intent(confirmIntent).apply {
            flags = flags and GRANT_URI_FLAGS_MASK.inv()
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    internal fun buildImmutableConfirmPendingIntent(context: Context, confirmIntent: Intent): PendingIntent {
        val appCtx = context.applicationContext ?: context
        val launchIntent = buildConfirmNotificationLaunchIntent(confirmIntent)
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(appCtx, UPDATE_CONFIRM_NOTIFICATION_ID, launchIntent, piFlags)
    }

    internal fun buildImmutableDismissPendingIntent(context: Context, generation: Long): PendingIntent {
        val appCtx = context.applicationContext ?: context
        val dismissIntent = Intent(appCtx, TeleportApkInstallResultReceiver::class.java).apply {
            action = ACTION_APK_UPDATE_CONFIRM_DISMISSED
            putExtra(EXTRA_DEFERRED_CONFIRM_GENERATION, generation)
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(appCtx, UPDATE_CONFIRM_DISMISS_REQUEST_CODE, dismissIntent, piFlags)
    }

    fun postUpdateConfirmationNotification(
        context: Context,
        confirmIntent: Intent,
        expectedGeneration: Long? = null
    ): Boolean {
        val appCtx = context.applicationContext ?: context
        if (!canPostUpdateNotifications(appCtx)) {
            return false
        }
        val testPoster = backgroundNotificationPosterForTesting
        if (testPoster != null) {
            var posted = false
            synchronized(notificationLock) {
                var stillValid = true
                if (expectedGeneration != null) {
                    synchronized(listenerLock) {
                        stillValid = deferredConfirmGeneration == expectedGeneration &&
                            pendingDeferredConfirmIntent != null &&
                            !isDeferredConfirmExpiredLocked(currentTimeMs())
                    }
                }
                if (stillValid) {
                    posted = testPoster(appCtx, confirmIntent)
                }
            }
            return posted
        }
        // Re-validate confirmIntent against System-PackageInstaller & strip URI-grant flags before creating PendingIntent
        val validatedIntent = sanitizeAndValidateConfirmIntent(appCtx, confirmIntent) ?: return false
        var posted = false
        synchronized(notificationLock) {
            var activeGeneration = 0L
            var stillValid = true
            synchronized(listenerLock) {
                if (expectedGeneration != null) {
                    stillValid = deferredConfirmGeneration == expectedGeneration &&
                        pendingDeferredConfirmIntent != null &&
                        !isDeferredConfirmExpiredLocked(currentTimeMs())
                }
                activeGeneration = deferredConfirmGeneration
            }
            if (stillValid) {
                posted = try {
                    ensureUpdateNotificationChannel(appCtx)
                    val launchIntent = buildConfirmNotificationLaunchIntent(validatedIntent)
                    val pendingIntent = buildImmutableConfirmPendingIntent(appCtx, validatedIntent)
                    val dismissPendingIntent = buildImmutableDismissPendingIntent(appCtx, activeGeneration)
                    val message = "Tippen, um die verifizierte TelePort-Installation zu bestätigen."
                    val notification = NotificationCompat.Builder(appCtx, UPDATE_NOTIFICATION_CHANNEL_ID)
                        .setSmallIcon(android.R.drawable.stat_sys_download_done)
                        .setContentTitle("TelePort-Update bereit")
                        .setContentText(message)
                        .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                        .setCategory(NotificationCompat.CATEGORY_STATUS)
                        .setPriority(NotificationCompat.PRIORITY_HIGH)
                        .setAutoCancel(true)
                        .setOnlyAlertOnce(true)
                        .setContentIntent(pendingIntent)
                        .setDeleteIntent(dismissPendingIntent)
                        .build()
                    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    if (nm != null) {
                        lastPostedConfirmLaunchIntent = launchIntent
                        nm.notify(UPDATE_CONFIRM_NOTIFICATION_ID, notification)
                        true
                    } else {
                        false
                    }
                } catch (_se: SecurityException) {
                    false
                } catch (_e: Exception) {
                    false
                }
            }
        }
        return posted
    }

    fun cancelUpdateConfirmNotification(context: Context?) {
        if (context == null) return
        val appCtx = context.applicationContext ?: context
        synchronized(notificationLock) {
            val postedLaunch = lastPostedConfirmLaunchIntent
            lastPostedConfirmLaunchIntent = null
            val testCanceller = notificationCancellerForTesting
            if (testCanceller != null) {
                try {
                    testCanceller(appCtx)
                } catch (_e: Exception) {
                }
            } else {
                try {
                    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    nm?.cancel(UPDATE_CONFIRM_NOTIFICATION_ID)
                } catch (_e: Exception) {
                }
                val revokeFlags = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                if (postedLaunch != null) {
                    try {
                        PendingIntent.getActivity(appCtx, UPDATE_CONFIRM_NOTIFICATION_ID, postedLaunch, revokeFlags)?.cancel()
                    } catch (_e: Exception) {
                    }
                }
                try {
                    val dismissMatch = Intent(appCtx, TeleportApkInstallResultReceiver::class.java).apply {
                        action = ACTION_APK_UPDATE_CONFIRM_DISMISSED
                    }
                    PendingIntent.getBroadcast(appCtx, UPDATE_CONFIRM_DISMISS_REQUEST_CODE, dismissMatch, revokeFlags)?.cancel()
                } catch (_e: Exception) {
                }
            }
        }
    }

    /**
     * Android 10-15 Background Activity Launch (BAL)-safe handler for `STATUS_PENDING_USER_ACTION`.
     * Never calls `appContext.startActivity(...)` from the background; instead caches the sanitized
     * confirm intent (with TTL) for immediate resume on next `MainActivity.onStart()` and posts an
     * immutable `PendingIntent.getActivity(...)` notification with `setDeleteIntent(...)` when permitted.
     */
    internal fun handleBackgroundPendingUserAction(
        appContext: Context,
        confirmIntent: Intent,
        expectedGeneration: Long? = null
    ): PendingUserActionDispatchRoute {
        val appCtx = appContext.applicationContext ?: appContext
        val sanitizedCopy = try {
            val testCopier = confirmIntentCopierForTesting
            if (testCopier != null) {
                testCopier(confirmIntent)
            } else {
                Intent(confirmIntent).apply {
                    flags = flags and GRANT_URI_FLAGS_MASK.inv()
                }
            }
        } catch (_e: RuntimeException) {
            return PendingUserActionDispatchRoute.DEFERRED_UNTIL_FOREGROUND
        }
        var storedGeneration = -1L
        synchronized(listenerLock) {
            if (expectedGeneration == null || deferredConfirmGeneration == expectedGeneration) {
                val nextGen = deferredConfirmGeneration + 1L
                deferredConfirmGeneration = nextGen
                pendingDeferredConfirmIntent = sanitizedCopy
                pendingDeferredConfirmCreatedAtMs = currentTimeMs()
                storedGeneration = nextGen
            }
        }
        if (storedGeneration < 0L) {
            return PendingUserActionDispatchRoute.DEFERRED_UNTIL_FOREGROUND
        }
        return if (postUpdateConfirmationNotification(appCtx, sanitizedCopy, expectedGeneration = storedGeneration)) {
            PendingUserActionDispatchRoute.BACKGROUND_NOTIFICATION
        } else {
            PendingUserActionDispatchRoute.DEFERRED_UNTIL_FOREGROUND
        }
    }

    fun scheduleCleanupStagedApks(context: Context, onComplete: (() -> Unit)? = null) {
        val appCtx = context.applicationContext ?: context
        pendingSessionDiskExecutor.execute {
            try {
                val hook = cleanupStagedApksHookForTesting
                if (hook != null) {
                    hook(appCtx)
                } else {
                    cleanupStagedApks(appCtx)
                }
            } catch (_e: Exception) {
            } finally {
                onComplete?.invoke()
            }
        }
    }

    fun generateInstallCallbackNonce(): String {
        val raw = ByteArray(32)
        secureRandom.nextBytes(raw)
        return TeleportCryptoV2.bytesToHex(raw)
    }

    private fun intToBigEndianBytes(value: Int): ByteArray = byteArrayOf(
        (value ushr 24).toByte(),
        (value ushr 16).toByte(),
        (value ushr 8).toByte(),
        value.toByte()
    )

    private fun isMainThreadSafe(): Boolean {
        return try {
            val main = Looper.getMainLooper()
            main != null && Looper.myLooper() === main
        } catch (_e: Exception) {
            false
        }
    }

    private fun pendingSessionFile(context: Context): File {
        return File(context.noBackupFilesDir, PENDING_SESSION_FILE_NAME)
    }

    private fun persistPendingSessionToDiskAtomic(context: Context, session: PendingInstallSession) {
        try {
            val f = pendingSessionFile(context)
            f.parentFile?.mkdirs()
            val tmp = File(f.parentFile, "${PENDING_SESSION_FILE_NAME}.tmp")
            val payload = "${session.sessionId}:${session.nonce}:${session.createdAtMs}:${if (session.userActionConsumed) 1 else 0}"
            FileOutputStream(tmp).use { fos ->
                fos.write(payload.toByteArray(Charsets.UTF_8))
                fos.fd.sync()
            }
            if (!tmp.renameTo(f)) {
                tmp.copyTo(f, overwrite = true)
                tmp.delete()
            }
        } catch (_e: Exception) {
        }
    }

    private fun persistPendingSessionToDisk(context: Context, session: PendingInstallSession) {
        val appCtx = context.applicationContext ?: context
        if (isMainThreadSafe()) {
            pendingSessionDiskExecutor.execute { persistPendingSessionToDiskAtomic(appCtx, session) }
        } else {
            try {
                pendingSessionDiskExecutor.submit { persistPendingSessionToDiskAtomic(appCtx, session) }.get()
            } catch (_e: Exception) {
            }
        }
    }

    private fun loadPendingSessionFromDisk(context: Context): PendingInstallSession? {
        return try {
            val f = pendingSessionFile(context)
            if (!f.isFile) return null
            val parts = f.readText(Charsets.UTF_8).trim().split(":")
            if (parts.size != 4) return null
            val sid = parts[0].toIntOrNull() ?: return null
            val nonce = normalizeOptionalSha256Hex(parts[1]) ?: return null
            val createdAt = parts[2].toLongOrNull() ?: return null
            val consumed = parts[3] == "1"
            PendingInstallSession(sid, nonce, createdAt, consumed)
        } catch (_e: Exception) {
            null
        }
    }

    private fun deletePendingSessionFile(context: Context) {
        val appCtx = context.applicationContext ?: context
        val op = Runnable {
            try {
                pendingSessionFile(appCtx).delete()
            } catch (_e: Exception) {
            }
        }
        if (isMainThreadSafe()) {
            pendingSessionDiskExecutor.execute(op)
        } else {
            try {
                pendingSessionDiskExecutor.submit(op).get()
            } catch (_e: Exception) {
            }
        }
    }

    internal fun registerPendingInstallSession(
        context: Context?,
        sessionId: Int,
        nonce: String,
        nowMs: Long = System.currentTimeMillis()
    ) {
        val normNonce = normalizeOptionalSha256Hex(nonce)
            ?: throw IllegalArgumentException("Ungültige CSPRNG-Nonce für PackageInstaller-Callback.")
        require(sessionId >= 0) { "Ungültige PackageInstaller sessionId." }
        val record = PendingInstallSession(
            sessionId = sessionId,
            nonce = normNonce,
            createdAtMs = nowMs,
            userActionConsumed = false
        )
        synchronized(pendingSessionLock) {
            activePendingInstallSession = record
        }
        clearDeferredConfirmIntent(context)
        if (context != null) {
            persistPendingSessionToDisk(context.applicationContext ?: context, record)
        }
    }

    internal fun clearPendingInstallSession(context: Context?) {
        synchronized(pendingSessionLock) {
            activePendingInstallSession = null
        }
        clearDeferredConfirmIntent(context)
        if (context != null) {
            deletePendingSessionFile(context.applicationContext ?: context)
        }
    }

    /**
     * Verifies `(expectedSessionId, csprngNonce)` in constant time without short-circuiting.
     * Enforces single-use consumption:
     * - `STATUS_PENDING_USER_ACTION` may be consumed at most once (second attempt rejects & wipes session).
     * - Any terminal status (`STATUS_SUCCESS` / `STATUS_FAILURE_*`) immediately deletes the pending session.
     */
    internal fun verifyAndConsumePendingInstallSession(
        context: Context?,
        actualSessionId: Int,
        actualNonce: String?,
        status: Int = PackageInstaller.STATUS_SUCCESS,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val appCtx = context?.applicationContext ?: context
        var shouldDeleteDisk = false
        var updatedForDisk: PendingInstallSession? = null
        val accepted: Boolean
        synchronized(pendingSessionLock) {
            var expected = activePendingInstallSession
            if (expected == null && appCtx != null) {
                expected = loadPendingSessionFromDisk(appCtx)
                activePendingInstallSession = expected
            }
            if (expected == null) {
                accepted = false
            } else if (nowMs - expected.createdAtMs > PENDING_SESSION_TTL_MS || nowMs + 60_000L < expected.createdAtMs) {
                activePendingInstallSession = null
                shouldDeleteDisk = true
                accepted = false
            } else {
                val sidMatch = TeleportCryptoV2.constantTimeEquals(
                    intToBigEndianBytes(actualSessionId),
                    intToBigEndianBytes(expected.sessionId)
                )
                val expectedNonceBytes = expected.nonce.toByteArray(Charsets.US_ASCII)
                val actualNonceBytes = (actualNonce ?: "").trim().lowercase(Locale.ROOT).toByteArray(Charsets.US_ASCII)
                val nonceMatch = actualNonceBytes.size == expectedNonceBytes.size &&
                    TeleportCryptoV2.constantTimeEquals(actualNonceBytes, expectedNonceBytes)
                val valid = sidMatch and nonceMatch and (expected.sessionId >= 0) and (actualSessionId >= 0)
                if (!valid) {
                    accepted = false
                } else if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    if (expected.userActionConsumed) {
                        // Replay of STATUS_PENDING_USER_ACTION -> reject and wipe immediately
                        activePendingInstallSession = null
                        shouldDeleteDisk = true
                        accepted = false
                    } else {
                        val updated = expected.copy(userActionConsumed = true)
                        activePendingInstallSession = updated
                        updatedForDisk = updated
                        accepted = true
                    }
                } else {
                    // Terminal status -> strictly one-time use, delete immediately
                    activePendingInstallSession = null
                    shouldDeleteDisk = true
                    accepted = true
                }
            }
        }
        if (appCtx != null) {
            if (shouldDeleteDisk) {
                deletePendingSessionFile(appCtx)
            } else if (updatedForDisk != null) {
                val toPersist = updatedForDisk!!
                persistPendingSessionToDisk(appCtx, toPersist)
            }
        }
        return accepted
    }

    fun isKnownSystemPackageInstallerPackage(packageName: String?): Boolean {
        val pkg = (packageName ?: "").trim().lowercase(Locale.ROOT)
        if (pkg.isEmpty()) return false
        return pkg == "com.android.packageinstaller" ||
            pkg == "com.google.android.packageinstaller" ||
            pkg == "com.samsung.android.packageinstaller" ||
            pkg == "com.miui.packageinstaller" ||
            pkg == "com.amazon.packageinstaller" ||
            pkg == "com.oplus.packageinstaller" ||
            pkg == "com.coloros.packageinstaller" ||
            pkg == "com.vivo.packageinstaller" ||
            pkg == "com.huawei.packageinstaller" ||
            pkg.endsWith(".packageinstaller")
    }

    /**
     * Pure JVM-testable validation of `EXTRA_INTENT` from `STATUS_PENDING_USER_ACTION`.
     * Rejects non-system apps, non-installer system apps, and self-targeting intents,
     * and strips all `FLAG_GRANT_*_URI_PERMISSION` flags.
     */
    fun validateConfirmIntentTarget(
        ownPackageName: String,
        rawFlags: Int,
        target: ResolvedConfirmTarget?
    ): ConfirmIntentSanitizationResult {
        if (target == null || target.packageName.isBlank() || target.className.isBlank()) {
            return ConfirmIntentSanitizationResult(
                allowed = false,
                rejectionReason = "Installations-Intent konnte keiner System-Komponente zugeordnet werden."
            )
        }
        if (target.packageName.equals(ownPackageName, ignoreCase = true)) {
            return ConfirmIntentSanitizationResult(
                allowed = false,
                rejectionReason = "Installations-Intent darf niemals auf TelePort selbst zurückverweisen."
            )
        }
        if (!target.isSystemApp) {
            return ConfirmIntentSanitizationResult(
                allowed = false,
                rejectionReason = "Installations-Intent verweist auf keine System-App (${target.packageName})."
            )
        }
        if (!target.hasInstallPackagesPermission && !isKnownSystemPackageInstallerPackage(target.packageName)) {
            return ConfirmIntentSanitizationResult(
                allowed = false,
                rejectionReason = "Ziel-App (${target.packageName}) ist kein autorisierter System-PackageInstaller."
            )
        }
        val cleanedFlags = rawFlags and GRANT_URI_FLAGS_MASK.inv()
        return ConfirmIntentSanitizationResult(
            allowed = true,
            sanitizedFlags = cleanedFlags,
            resolvedPackage = target.packageName,
            resolvedClass = target.className
        )
    }

    /**
     * Sanitizes and validates the `EXTRA_INTENT` returned by `PackageInstaller.STATUS_PENDING_USER_ACTION`.
     * Strips all `FLAG_GRANT_*_URI_PERMISSION` flags, clears `selector` and `clipData`, verifies the resolved
     * target is the System PackageInstaller, and pins the explicit resolved `ComponentName`.
     */
    fun sanitizeAndValidateConfirmIntent(context: Context, rawIntent: Intent?): Intent? {
        if (rawIntent == null) return null
        val sanitized = Intent(rawIntent)
        sanitized.flags = sanitized.flags and GRANT_URI_FLAGS_MASK.inv()
        sanitized.selector = null
        sanitized.clipData = null
        sanitized.sourceBounds = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            sanitized.identifier = null
        }
        if (sanitized.component?.packageName.equals(context.packageName, ignoreCase = true) ||
            sanitized.`package`.equals(context.packageName, ignoreCase = true)
        ) {
            return null
        }
        val testResolver = confirmIntentTargetResolverForTesting
        val resolvedTarget = if (testResolver != null) {
            try {
                testResolver(context, sanitized)
            } catch (_e: Exception) {
                null
            }
        } else {
            val pm = context.packageManager
            val resolved = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.resolveActivity(sanitized, PackageManager.ResolveInfoFlags.of(0L))
                } else {
                    @Suppress("DEPRECATION")
                    pm.resolveActivity(sanitized, 0)
                }
            } catch (_e: Exception) {
                null
            }
            val actInfo = resolved?.activityInfo
            if (actInfo == null) {
                null
            } else {
                val appFlags = actInfo.applicationInfo?.flags ?: 0
                val isSystemApp = (appFlags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
                val hasInstallPerm = try {
                    pm.checkPermission(Manifest.permission.INSTALL_PACKAGES, actInfo.packageName) == PackageManager.PERMISSION_GRANTED
                } catch (_e: Exception) {
                    false
                }
                ResolvedConfirmTarget(
                    packageName = actInfo.packageName,
                    className = actInfo.name,
                    isSystemApp = isSystemApp,
                    hasInstallPackagesPermission = hasInstallPerm
                )
            }
        }
        val verdict = validateConfirmIntentTarget(
            ownPackageName = context.packageName,
            rawFlags = sanitized.flags,
            target = resolvedTarget
        )
        if (!verdict.allowed) return null
        val resolvedPkg = verdict.resolvedPackage ?: return null
        val resolvedCls = verdict.resolvedClass ?: return null
        sanitized.flags = verdict.sanitizedFlags
        sanitized.component = ComponentName(resolvedPkg, resolvedCls)
        sanitized.setPackage(resolvedPkg)
        return sanitized
    }

    /**
     * Streams a previously verified APK file into a `PackageInstaller` session and commits it.
     * MUST be called from a background IO thread (performs streaming file reads and `session.fsync`).
     * Uses a dedicated non-exported [TeleportApkInstallResultReceiver] with a single-use CSPRNG nonce
     * and expected `sessionId` bound BEFORE `session.commit()`.
     */
    fun commitPackageInstallerSession(context: Context, verifiedApkFile: File): InstallLaunchResult {
        if (!verifiedApkFile.isFile || verifiedApkFile.length() <= 0L) {
            return InstallLaunchResult.Failed("Verifizierte APK-Datei nicht mehr vorhanden.")
        }
        if (!canRequestPackageInstalls(context)) {
            return InstallLaunchResult.NeedsUnknownSourcesPermission
        }
        val appCtx = context.applicationContext ?: context
        // Primary path: PackageInstaller session (works across API 24-35 mobile + Android TV)
        var createdSessionId = -1
        val installer = appCtx.packageManager.packageInstaller
        return try {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(appCtx.packageName)
                setSize(verifiedApkFile.length())
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    setInstallReason(PackageManager.INSTALL_REASON_USER)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
            }
            createdSessionId = installer.createSession(params)
            val callbackNonce = generateInstallCallbackNonce()
            registerPendingInstallSession(appCtx, createdSessionId, callbackNonce)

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
                // Explicit Intent targeting non-exported BroadcastReceiver (safe for API 24-35 & FLAG_MUTABLE on API 31+)
                val callbackIntent = Intent(appCtx, TeleportApkInstallResultReceiver::class.java).apply {
                    action = ACTION_APK_INSTALL_RESULT
                    putExtra(EXTRA_INSTALL_CALLBACK_NONCE, callbackNonce)
                }
                val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                val pendingIntent = PendingIntent.getBroadcast(appCtx, createdSessionId, callbackIntent, flags)
                session.commit(pendingIntent.intentSender)
            }
            InstallLaunchResult.SessionCommitted
        } catch (_pkgInstallerErr: Exception) {
            clearPendingInstallSession(appCtx)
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

    /**
     * Authenticates a `PackageInstaller` broadcast received by the non-exported
     * [TeleportApkInstallResultReceiver] against `(expectedSessionId, csprngNonce)` in constant time
     * and validates/sanitizes `EXTRA_INTENT` on `STATUS_PENDING_USER_ACTION`.
     */
    fun verifyAndParsePackageInstallerCallback(context: Context, intent: Intent?): InstallCallbackOutcome? {
        if (intent == null || intent.action != ACTION_APK_INSTALL_RESULT) return null
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        val nonce = intent.getStringExtra(EXTRA_INSTALL_CALLBACK_NONCE)
        if (!verifyAndConsumePendingInstallSession(context, sessionId, nonce, status)) {
            return null
        }
        val statusMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        return when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val rawConfirmIntent = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                val sanitizedConfirm = sanitizeAndValidateConfirmIntent(context, rawConfirmIntent)
                if (sanitizedConfirm != null) {
                    InstallCallbackOutcome.PendingUserAction(sanitizedConfirm)
                } else {
                    clearPendingInstallSession(context)
                    InstallCallbackOutcome.Failure(
                        status = status,
                        message = "Ungültiger oder nicht vertrauenswürdiger System-Installationsdialog wurde blockiert.",
                        allowFileProviderFallback = false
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

    private fun postToMainThread(action: () -> Unit): Boolean {
        val runnable = Runnable { action() }
        val testDispatcher = mainThreadDispatcherForTesting
        if (testDispatcher != null) {
            return try {
                testDispatcher(runnable)
                true
            } catch (_e: Exception) {
                false
            }
        }
        if (isMainThreadSafe()) {
            return try {
                runnable.run()
                true
            } catch (_e: Exception) {
                false
            }
        }
        return try {
            Handler(Looper.getMainLooper()).post(runnable)
        } catch (_e: Exception) {
            false
        }
    }

    private fun runDiskBarrier(onComplete: (() -> Unit)?) {
        if (onComplete == null) return
        pendingSessionDiskExecutor.execute {
            try {
            } finally {
                onComplete()
            }
        }
    }

    private fun createCompletionBarrier(parts: Int, onComplete: (() -> Unit)?): () -> Unit {
        if (onComplete == null) return {}
        val remaining = AtomicInteger(parts)
        return {
            if (remaining.decrementAndGet() == 0) {
                onComplete()
            }
        }
    }

    internal fun dispatchVerifiedInstallCallback(
        appContext: Context,
        outcome: InstallCallbackOutcome,
        onBackgroundWorkComplete: (() -> Unit)? = null
    ): PendingUserActionDispatchRoute? {
        val appCtx = appContext.applicationContext ?: appContext
        var listener: InstallResultListener? = null
        var isForeground = false
        var dispatchGeneration = 0L
        synchronized(listenerLock) {
            listener = activeInstallResultListenerRef?.get()
            isForeground = isInstallListenerInForeground && listener != null
            dispatchGeneration = deferredConfirmGeneration
        }
        when (outcome) {
            is InstallCallbackOutcome.PendingUserAction -> {
                val activeFgListener = if (isForeground) listener else null
                if (activeFgListener != null) {
                    val markDone = createCompletionBarrier(2, onBackgroundWorkComplete)
                    val dispatchedInForeground = postToMainThread {
                        try {
                            var stillCurrent = false
                            var currentFgListener: InstallResultListener? = null
                            synchronized(listenerLock) {
                                stillCurrent = (deferredConfirmGeneration == dispatchGeneration)
                                val active = activeInstallResultListenerRef?.get()
                                if (stillCurrent && isInstallListenerInForeground && active != null) {
                                    currentFgListener = active
                                }
                            }
                            if (stillCurrent) {
                                val fg = currentFgListener
                                if (fg != null) {
                                    fg.onInstallCallbackOutcome(outcome)
                                } else {
                                    // Activity moved to background before runnable ran -> fall back to BAL-safe notification/deferral
                                    handleBackgroundPendingUserAction(appCtx, outcome.confirmIntent, expectedGeneration = dispatchGeneration)
                                }
                            }
                        } finally {
                            markDone()
                        }
                    }
                    if (dispatchedInForeground) {
                        runDiskBarrier(markDone)
                        return PendingUserActionDispatchRoute.FOREGROUND_LISTENER
                    }
                    // Main-thread enqueue failed -> handle immediately in background and complete goAsync() after disk barrier
                    val fallbackRoute = handleBackgroundPendingUserAction(
                        appCtx,
                        outcome.confirmIntent,
                        expectedGeneration = dispatchGeneration
                    )
                    runDiskBarrier(onBackgroundWorkComplete)
                    return fallbackRoute
                }
                val route = handleBackgroundPendingUserAction(
                    appCtx,
                    outcome.confirmIntent,
                    expectedGeneration = dispatchGeneration
                )
                runDiskBarrier(onBackgroundWorkComplete)
                return route
            }
            is InstallCallbackOutcome.Success -> {
                clearDeferredConfirmIntent(appCtx)
                val targetListener = listener
                if (targetListener != null) {
                    val markDone = createCompletionBarrier(2, onBackgroundWorkComplete)
                    val posted = postToMainThread {
                        try {
                            targetListener.onInstallCallbackOutcome(outcome)
                        } finally {
                            markDone()
                        }
                    }
                    if (!posted) {
                        markDone()
                    }
                    // Guaranteed cleanup on dedicated disk executor even if MainActivity is finishing, destroyed, or backgrounded.
                    scheduleCleanupStagedApks(appCtx, markDone)
                } else {
                    scheduleCleanupStagedApks(appCtx, onBackgroundWorkComplete)
                }
                return null
            }
            is InstallCallbackOutcome.Failure -> {
                clearDeferredConfirmIntent(appCtx)
                val targetListener = listener
                // Leak path 1: listener == null -> always clean up staged APKs even when allowFileProviderFallback == true
                if (targetListener == null) {
                    scheduleCleanupStagedApks(appCtx, onBackgroundWorkComplete)
                    return null
                }
                // Leak path 2: non-fallbackable failure OR listener is already in background -> clean up immediately & disable fallback
                if (!outcome.allowFileProviderFallback || !isForeground) {
                    val deliveredOutcome = if (outcome.allowFileProviderFallback) {
                        outcome.copy(allowFileProviderFallback = false)
                    } else {
                        outcome
                    }
                    val markDone = createCompletionBarrier(2, onBackgroundWorkComplete)
                    val posted = postToMainThread {
                        try {
                            targetListener.onInstallCallbackOutcome(deliveredOutcome)
                        } finally {
                            markDone()
                        }
                    }
                    if (!posted) {
                        markDone()
                    }
                    scheduleCleanupStagedApks(appCtx, markDone)
                    return null
                }
                // Leak path 3: fallbackable failure with foreground listener -> wait for foreground delivery & re-verify foreground state
                val markDone = createCompletionBarrier(2, onBackgroundWorkComplete)
                val posted = postToMainThread {
                    var needsBackgroundCleanup = false
                    try {
                        val stillForeground = synchronized(listenerLock) {
                            isInstallListenerInForeground && activeInstallResultListenerRef?.get() === targetListener
                        }
                        if (stillForeground) {
                            targetListener.onInstallCallbackOutcome(outcome)
                        } else {
                            needsBackgroundCleanup = true
                            targetListener.onInstallCallbackOutcome(outcome.copy(allowFileProviderFallback = false))
                        }
                    } finally {
                        if (needsBackgroundCleanup) {
                            scheduleCleanupStagedApks(appCtx, markDone)
                        } else {
                            markDone()
                        }
                    }
                }
                if (posted) {
                    runDiskBarrier(markDone)
                } else {
                    scheduleCleanupStagedApks(appCtx, onBackgroundWorkComplete)
                }
                return null
            }
        }
    }
}
