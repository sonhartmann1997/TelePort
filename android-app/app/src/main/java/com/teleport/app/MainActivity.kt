package com.teleport.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.text.NumberFormat
import java.util.Arrays
import java.util.Locale
import com.teleport.app.TeleportKeystoreVault.Companion.ClockNotSyncedException
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sqrt

class MainActivity : Activity() {

    companion object {
        const val EXTRA_PLAYBACK_SESSION_HANDLE = "com.teleport.app.EXTRA_PLAYBACK_SESSION_HANDLE"
        const val LOCAL_ASSET_DOMAIN = "appassets.androidplatform.net"
        const val LOCAL_ASSET_ORIGIN = "https://$LOCAL_ASSET_DOMAIN"
        const val LOCAL_SHELL_INDEX_URL = "$LOCAL_ASSET_ORIGIN/shell/index.html"
        internal const val PREFS_TDLIB_STATE = "teleport_native_tdlib_state"
        internal const val PREF_TDLIB_SESSION_READY = "tdlib_is_authorized"
        internal const val PREF_TDLIB_QR_LINK = "tdlib_pending_qr_link"
        internal const val PREF_NOTIF_PERM_REQUESTED = "post_notifications_requested_once"
        internal const val REQUEST_CODE_SAF_VIDEO_PICK = 9401
        internal const val REQUEST_CODE_POST_NOTIFICATIONS = 9402
        internal const val CLOCK_SKEW_WARN_THRESHOLD_MS = 180_000L
        internal const val GAMEPAD_AXIS_DEADZONE = 0.5f
        internal const val GAMEPAD_AXIS_REPEAT_INITIAL_MS = 280L
        internal const val GAMEPAD_AXIS_REPEAT_INTERVAL_MS = 120L

        /**
         * Resolves analog left-stick (`AXIS_X`/`AXIS_Y`) and D-Pad hat (`AXIS_HAT_X`/`AXIS_HAT_Y`)
         * axes to a single D-Pad `KeyEvent` keycode using a symmetric deadzone. Pure JVM helper.
         */
        fun resolveGamepadDirectionKey(
            axisX: Float,
            axisY: Float,
            hatX: Float,
            hatY: Float,
            deadzone: Float = GAMEPAD_AXIS_DEADZONE
        ): Int {
            val axHatX = abs(hatX)
            val axHatY = abs(hatY)
            if (axHatX >= deadzone || axHatY >= deadzone) {
                return if (axHatX >= axHatY) {
                    if (hatX < 0f) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_RIGHT
                } else {
                    if (hatY < 0f) KeyEvent.KEYCODE_DPAD_UP else KeyEvent.KEYCODE_DPAD_DOWN
                }
            }
            val axX = abs(axisX)
            val axY = abs(axisY)
            if (axX >= deadzone || axY >= deadzone) {
                return if (axX >= axY) {
                    if (axisX < 0f) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_RIGHT
                } else {
                    if (axisY < 0f) KeyEvent.KEYCODE_DPAD_UP else KeyEvent.KEYCODE_DPAD_DOWN
                }
            }
            return KeyEvent.KEYCODE_UNKNOWN
        }

        /**
         * Computes 5 % TV overscan safe-area padding (horizontal & vertical) on Fire TV / Android TV,
         * while keeping compact touch margins on phones/tablets. Pure JVM helper (unit-tested).
         */
        fun computeTvOverscanPaddingPx(
            screenWidthPx: Int,
            screenHeightPx: Int,
            isTv: Boolean,
            fallbackHorizPx: Int,
            fallbackVertPx: Int
        ): Pair<Int, Int> {
            val safeFallbackH = fallbackHorizPx.coerceAtLeast(0)
            val safeFallbackV = fallbackVertPx.coerceAtLeast(0)
            if (!isTv) return Pair(safeFallbackH, safeFallbackV)
            val overscanH = ((screenWidthPx.coerceAtLeast(0)) * 0.05f).toInt()
            val overscanV = ((screenHeightPx.coerceAtLeast(0)) * 0.05f).toInt()
            return Pair(maxOf(overscanH, safeFallbackH), maxOf(overscanV, safeFallbackV))
        }

        /**
         * Formats the 5-character SAS verification code in uppercase with clear space grouping
         * (e.g. `K7M9P` -> `K 7 M 9 P`) for 10-foot living-room legibility.
         */
        fun formatSasCodeForDisplay(rawSas: String?): String {
            val clean = rawSas?.filter { !it.isWhitespace() }?.trim()?.uppercase(Locale.US).orEmpty()
            if (clean.isEmpty()) return "— — — — —"
            return clean.toCharArray().joinToString(" ")
        }
    }

    internal lateinit var rootContainer: FrameLayout
    internal lateinit var mainContentColumn: LinearLayout
    internal lateinit var statusBarContainer: LinearLayout
    internal lateinit var updateBannerContainer: LinearLayout
    internal lateinit var updateBannerText: TextView
    internal lateinit var updateBannerInstallBtn: Button
    internal lateinit var updateBannerDismissBtn: Button
    internal var pendingBannerUpdateInfo: TeleportAppUpdater.UpdateCheckInfo? = null
    internal var dismissedUpdateBannerKey: String? = null
    internal lateinit var statusServerPill: TextView
    internal lateinit var statusProfilePill: TextView
    internal lateinit var statusVipPill: TextView
    internal lateinit var statusTdlibPill: TextView
    internal lateinit var statusUploadPill: TextView
    internal lateinit var statusMenuPill: TextView
    internal var statusBarUserHidden: Boolean = true
    internal lateinit var webView: WebView
    internal lateinit var fullscreenContainer: FrameLayout
    internal lateinit var setupOverlay: ScrollView
    internal lateinit var pairingOverlay: ScrollView
    internal lateinit var errorOverlay: LinearLayout
    internal lateinit var errorMessageText: TextView
    internal lateinit var errorRetryHintText: TextView
    internal lateinit var errorRetryBtn: Button
    internal lateinit var errorBotStartBtn: Button
    internal var errorBotStartUsername: String? = null
    internal var refreshErrorOverlayFocusCallback: (() -> Unit)? = null

    internal lateinit var keystoreVault: TeleportKeystoreVault
    internal lateinit var authClient: TeleportAuthClient
    internal lateinit var catalogDb: TeleportLocalCatalogDb
    internal lateinit var offlineShellManager: TeleportOfflineShellManager
    internal lateinit var webViewAssetLoader: WebViewAssetLoader

    internal val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    internal var shellLoadJob: Job? = null
    internal var pairingPollJob: Job? = null
    internal var deltaSyncJob: Job? = null
    internal var initialSyncJob: Job? = null
    internal var initialSyncActive: Boolean = false
    internal var isInitialSyncOverlayVisible: Boolean = false
    @Volatile
    internal var cachedPairedKeyringState: Boolean? = null
    @Volatile
    internal var cachedVipState: Boolean = false
    internal var activeTdLibLoginDialog: TdLibLoginDialog? = null
    internal var selectedSafVideoUri: Uri? = null
    internal var safSelectionCallback: ((Uri) -> Unit)? = null

    internal var customVideoView: View? = null
    internal var customViewCallback: WebChromeClient.CustomViewCallback? = null

    internal val mainHandler = Handler(Looper.getMainLooper())
    internal var platformName: String = "Mobile"
    internal var configuredServerOrigin: String? = null
    @Volatile
    internal var currentWebViewOrigin: String? = null

    internal var lanQrSetupServer: LanQrSetupServer? = null
    @Volatile
    internal var lanP2pServer: LanDirectP2pServer? = null
    @Volatile
    internal var lanP2pDisposed: Boolean = false
    internal var latestUploadProgress: TdLibSinglePassUploader.UploadProgressStatus? = null
    internal var uploadDialogProgressBar: ProgressBar? = null
    internal var uploadDialogProgressText: TextView? = null
    internal var activeProfileLastSyncedId: String = HouseholdProfileStore.DEFAULT_PROFILE_ID
    internal var lastBackPressAt: Long = 0L
    internal var lastNativeBackTriggerAt: Long = 0L
    internal var backInvokedCallback: Any? = null
    internal var mainFrameHadError: Boolean = false
    internal var sysMarginLeft: Int = 0
    internal var sysMarginTop: Int = 0
    internal var sysMarginRight: Int = 0
    internal var sysMarginBottom: Int = 0
    internal var jsKeepScreenOnRequested: Boolean = false
    internal var sensitiveOverlaySecureActive: Boolean = false
    internal var returnedFromPlayerActivity: Boolean = false
    internal var lastPlayedMediaId: String = ""
    internal var lastPlayedProfileId: String = "default"
    internal var lastPlayedSeason: Int = 0
    internal var lastPlayedEpisode: Int = 0
    internal var pendingPlaybackPayloadAfterTdlibAuth: String? = null
    internal var setupQrHostRef: LinearLayout? = null
    internal var setupUrlReceivedHandler: ((String) -> Unit)? = null
    internal var autoRetryAttemptCount: Int = 0
    internal var lastErrorAllowAutoRetry: Boolean = false
    internal var autoRetryRunnable: Runnable? = null
    internal val autoRetryDelaysMs = longArrayOf(2500L, 5000L)
    internal var sensorManager: SensorManager? = null
    internal var accelerometerSensor: Sensor? = null
    internal var shakeSensorRegistered: Boolean = false
    internal var lastShakePeakAt: Long = 0L
    internal var shakePeakCount: Int = 0
    internal var lastShakeDispatchedAt: Long = 0L
    internal var lastFocusedViewBeforeNativeOverlay: View? = null
    internal var activeClockSkewDialog: AlertDialog? = null
    internal var activeDeviceRevokedDialog: AlertDialog? = null
    internal var activePendingKeyRotationDialog: AlertDialog? = null
    internal var lastNotifiedRotatedKeyVersion: Int = 0
    private var lastResumeCatalogSyncAtMs: Long = 0L
    private var lastSilentApkUpdateCheckAtMs: Long = 0L
    internal var lastClockSkewPromptedAtMs: Long = 0L
    internal var pendingVerifiedUpdateApkFile: File? = null
    internal var awaitingUnknownSourcesPermissionForApkInstall: Boolean = false
    internal var activeApkUpdateJob: Job? = null
    @Volatile
    internal var isActivityForeground: Boolean = false
    private val apkInstallResultListener = TeleportAppUpdater.InstallResultListener { outcome ->
        handleVerifiedApkInstallOutcome(outcome)
    }

    internal var activeGamepadDirectionKey: Int = KeyEvent.KEYCODE_UNKNOWN
    private var activeGamepadDirectionRepeatCount: Int = 0
    private var gamepadDirectionRepeatRunnable: Runnable? = null

    internal fun setNativeOverlayVisibility(overlay: View, visible: Boolean) {
        val targetVisibility = if (visible) View.VISIBLE else View.GONE
        if (overlay.visibility != targetVisibility) {
            overlay.visibility = targetVisibility
        }
        syncMainContentOverlayFocusTrap()
    }

    internal fun syncMainContentOverlayFocusTrap() {
        if (!::mainContentColumn.isInitialized) return
        val blocked = isAnyNativeOverlayVisible()
        mainContentColumn.descendantFocusability = if (blocked) {
            ViewGroup.FOCUS_BLOCK_DESCENDANTS
        } else {
            ViewGroup.FOCUS_AFTER_DESCENDANTS
        }
        mainContentColumn.importantForAccessibility = if (blocked) {
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }
    }

    internal fun findFirstFocusableDescendant(root: View): View? {
        if (root.visibility != View.VISIBLE) return null
        if (root !is ScrollView && root !is HorizontalScrollView && root.isFocusable && root.isEnabled) {
            if (root !is ViewGroup || root.descendantFocusability != ViewGroup.FOCUS_BLOCK_DESCENDANTS) {
                return root
            }
        }
        if (root is ViewGroup) {
            if (root.descendantFocusability == ViewGroup.FOCUS_BLOCK_DESCENDANTS) return null
            for (i in 0 until root.childCount) {
                val candidate = findFirstFocusableDescendant(root.getChildAt(i))
                if (candidate != null) return candidate
            }
        }
        return null
    }

    internal fun rememberFocusBeforeNativeOverlay() {
        val focused = currentFocus ?: return
        val inSetup = ::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE
        val inPairing = ::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE
        val inError = ::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE
        if (!inSetup && !inPairing && !inError) {
            lastFocusedViewBeforeNativeOverlay = focused
        }
    }

    internal fun restoreFocusAfterNativeOverlay() {
        if (isFinishing || isDestroyed) {
            lastFocusedViewBeforeNativeOverlay = null
            return
        }
        syncMainContentOverlayFocusTrap()
        if (activeTdLibLoginDialog?.isShowing() == true) {
            return
        }
        val activeOverlay: View? = when {
            ::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE -> pairingOverlay
            ::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE -> setupOverlay
            ::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE -> errorOverlay
            else -> null
        }
        if (activeOverlay != null) {
            // Never steal D-Pad focus into the hidden WebView underneath an active native overlay!
            val focused = currentFocus
            var belongsToOverlay = false
            var p: View? = focused
            while (p != null) {
                if (p === activeOverlay) {
                    belongsToOverlay = true
                    break
                }
                p = p.parent as? View
            }
            if (!belongsToOverlay || focused === activeOverlay || focused is ScrollView) {
                findFirstFocusableDescendant(activeOverlay)?.requestFocus()
            }
            return
        }
        val prev = lastFocusedViewBeforeNativeOverlay
        lastFocusedViewBeforeNativeOverlay = null
        if (prev != null && prev.isAttachedToWindow && prev.visibility == View.VISIBLE && prev.isFocusable) {
            if (prev.requestFocus()) {
                return
            }
        }
        if (::webView.isInitialized && webView.visibility == View.VISIBLE) {
            webView.requestFocus()
            evaluateJsOnTrustedOrigin("window.__restoreLastFocus&&window.__restoreLastFocus();")
        }
    }

    internal fun tvOverscanPaddingPx(fallbackHorizDp: Int, fallbackVertDp: Int): Pair<Int, Int> {
        val dm = resources.displayMetrics
        return computeTvOverscanPaddingPx(
            screenWidthPx = dm.widthPixels,
            screenHeightPx = dm.heightPixels,
            isTv = isTvPlatform(),
            fallbackHorizPx = dp(fallbackHorizDp),
            fallbackVertPx = dp(fallbackVertDp)
        )
    }

    internal val shakeSensorListener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent?) {
            if (event == null || event.sensor.type != Sensor.TYPE_ACCELEROMETER) return
            if (customVideoView != null || !::webView.isInitialized) return
            if (!isTrustedBridgeOrigin()) return
            val gx = event.values[0] / SensorManager.GRAVITY_EARTH
            val gy = event.values[1] / SensorManager.GRAVITY_EARTH
            val gz = event.values[2] / SensorManager.GRAVITY_EARTH
            val gForce = sqrt((gx * gx + gy * gy + gz * gz).toDouble())
            if (gForce < 2.35) return
            val now = System.currentTimeMillis()
            if (now - lastShakeDispatchedAt < 2200L) return
            if (now - lastShakePeakAt > 550L) {
                shakePeakCount = 0
            }
            if (now - lastShakePeakAt < 90L) return
            lastShakePeakAt = now
            shakePeakCount++
            if (shakePeakCount >= 2) {
                shakePeakCount = 0
                lastShakeDispatchedAt = now
                mainHandler.post {
                    if (customVideoView != null) return@post
                    evaluateJsOnTrustedOrigin(
                        "if(typeof window.__tpOnNativeShake==='function'){window.__tpOnNativeShake();}"
                    )
                }
            }
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    internal fun isTvPlatform(): Boolean {
        return platformName.equals("AndroidTV", ignoreCase = true) ||
            platformName.equals("FireTV", ignoreCase = true)
    }

    /**
     * Checks that the current WebView frame origin strictly matches the local `WebViewAssetLoader`
     * Secure-Context origin (`https://appassets.androidplatform.net`) or offline shell origin.
     */
    internal fun isTrustedOriginString(origin: String?): Boolean {
        if (origin.isNullOrBlank()) return false
        return origin == LOCAL_ASSET_ORIGIN ||
            origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN
    }

    internal fun isTrustedBridgeOrigin(): Boolean {
        return isTrustedOriginString(currentWebViewOrigin)
    }

    internal fun isPairingOverlayInitialized(): Boolean = ::pairingOverlay.isInitialized
    internal fun isSetupOverlayInitialized(): Boolean = ::setupOverlay.isInitialized
    internal fun isWebViewInitialized(): Boolean = ::webView.isInitialized
    internal fun isErrorRetryHintTextInitialized(): Boolean = ::errorRetryHintText.isInitialized

    private fun isSubframeDocumentNavigationRequest(request: WebResourceRequest): Boolean {
        if (request.isForMainFrame) return false
        val headers = request.requestHeaders ?: emptyMap()
        val fetchDest = headers.entries.firstOrNull { it.key.equals("Sec-Fetch-Dest", ignoreCase = true) }?.value?.lowercase().orEmpty()
        if (fetchDest == "iframe" || fetchDest == "frame" || fetchDest == "document" || fetchDest == "fencedframe") {
            return true
        }
        val accept = headers.entries.firstOrNull { it.key.equals("Accept", ignoreCase = true) }?.value?.lowercase().orEmpty()
        return accept.contains("text/html") || accept.contains("application/xhtml+xml")
    }

    internal fun escapeJsonForJs(rawJson: String): String {
        return rawJson
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
    }

    internal fun evaluateJsOnTrustedOrigin(script: String, resultCallback: ((String?) -> Unit)? = null): Boolean {
        if (isFinishing || isDestroyed || !::webView.isInitialized || !isTrustedBridgeOrigin()) {
            return false
        }
        return try {
            webView.evaluateJavascript(script) { res ->
                resultCallback?.invoke(res)
            }
            true
        } catch (_e: Exception) {
            false
        }
    }

    private enum class KeyringPairingState {
        PAIRED,
        UNPAIRED,
        CLOCK_NOT_SYNCED,
    }

    internal var pendingClockSyncBootstrapJob: Job? = null
    @Volatile
    internal var pendingClockSyncAutoWizard: Boolean = false
    @Volatile
    internal var pendingClockSyncTargetOrigin: String? = null

    private fun probePairedKeyringStateOnce(forceRefresh: Boolean = false): KeyringPairingState {
        if (!forceRefresh) {
            cachedPairedKeyringState?.let {
                return if (it) KeyringPairingState.PAIRED else KeyringPairingState.UNPAIRED
            }
        }
        return try {
            val userHash = keystoreVault.getUserHash()
            val liveKeys = keystoreVault.getAllLiveAppKeys()
            val isActive = try {
                !userHash.isNullOrBlank() && liveKeys.isNotEmpty()
            } finally {
                liveKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }
            }
            cachedPairedKeyringState = isActive
            if (isActive) KeyringPairingState.PAIRED else KeyringPairingState.UNPAIRED
        } catch (_clockErr: ClockNotSyncedException) {
            KeyringPairingState.CLOCK_NOT_SYNCED
        }
    }

    private fun resolvePairedKeyringState(forceRefresh: Boolean = false): KeyringPairingState {
        val state = probePairedKeyringStateOnce(forceRefresh = forceRefresh)
        if (state == KeyringPairingState.CLOCK_NOT_SYNCED) {
            scheduleClockSyncBootstrapRetry()
        }
        return state
    }

    @Synchronized
    internal fun scheduleClockSyncBootstrapRetry(
        autoStartWizardIfUnpaired: Boolean = false,
        targetOrigin: String? = null
    ) {
        if (autoStartWizardIfUnpaired) {
            pendingClockSyncAutoWizard = true
        }
        if (!targetOrigin.isNullOrBlank()) {
            pendingClockSyncTargetOrigin = targetOrigin
        }
        if (pendingClockSyncBootstrapJob?.isActive == true) return
        pendingClockSyncBootstrapJob = activityScope.launch(Dispatchers.IO) {
            try {
                // Bounded retry windows off the UI thread until OS NTP or /health server_time_ms syncs (zero Keystore wipe)
                val maxAttempts = 6
                for (attempt in 1..maxAttempts) {
                    val state = probePairedKeyringStateOnce(forceRefresh = true)
                    when (state) {
                        KeyringPairingState.PAIRED -> {
                            val localCatalogCount = runCatching { catalogDb.getTotalActiveCatalogCount() }.getOrDefault(0)
                            val skewMs = abs(authClient.getServerTimeOffsetMs())
                            withContext(Dispatchers.Main) {
                                if (!isFinishing && !isDestroyed) {
                                    val shouldAutoWizard = pendingClockSyncAutoWizard
                                    val origin = pendingClockSyncTargetOrigin ?: configuredServerOrigin
                                    pendingClockSyncAutoWizard = false
                                    notifyWebViewNativeStatusChanged()
                                    TelePortApplication.tdLibManager(this@MainActivity)
                                        .ensureStartedAsync(origin)
                                    if (skewMs > CLOCK_SKEW_WARN_THRESHOLD_MS) {
                                        val skewMinutes = maxOf(1, (skewMs / 60_000.0).roundToInt())
                                        showClockSkewWarningDialog(skewMinutes = skewMinutes, offsetMs = authClient.getServerTimeOffsetMs())
                                    }
                                    if (shouldAutoWizard && localCatalogCount == 0 && !origin.isNullOrBlank()) {
                                        showInitialCatalogSyncOverlay(
                                            serverOrigin = origin,
                                            offerTdlibAfterSync = true
                                        )
                                    } else {
                                        triggerBackgroundCatalogDeltaSync()
                                    }
                                }
                            }
                            return@launch
                        }
                        KeyringPairingState.UNPAIRED -> {
                            val skewMs = abs(authClient.getServerTimeOffsetMs())
                            withContext(Dispatchers.Main) {
                                if (!isFinishing && !isDestroyed) {
                                    val shouldAutoWizard = pendingClockSyncAutoWizard
                                    pendingClockSyncAutoWizard = false
                                    notifyWebViewNativeStatusChanged()
                                    if (skewMs > CLOCK_SKEW_WARN_THRESHOLD_MS) {
                                        val skewMinutes = maxOf(1, (skewMs / 60_000.0).roundToInt())
                                        showClockSkewWarningDialog(skewMinutes = skewMinutes, offsetMs = authClient.getServerTimeOffsetMs())
                                    }
                                    if (
                                        shouldAutoWizard &&
                                        setupOverlay.visibility != View.VISIBLE &&
                                        (!::pairingOverlay.isInitialized || pairingOverlay.visibility != View.VISIBLE)
                                    ) {
                                        showNativeSasPairingOverlay(
                                            autoAdvanceToTdlibQr = true,
                                            autoAdvanceToInitialSync = true
                                        )
                                    }
                                }
                            }
                            return@launch
                        }
                        KeyringPairingState.CLOCK_NOT_SYNCED -> {
                            if (attempt < maxAttempts) {
                                kotlinx.coroutines.delay(3_000L)
                            }
                        }
                    }
                }
                // Still unsynced after bounded retries (e.g. Fire TV RTC reset without NTP): warn cleanly WITHOUT wiping Keystore!
                val fallbackOffsetMs = authClient.getServerTimeOffsetMs().let { off ->
                    if (abs(off) > CLOCK_SKEW_WARN_THRESHOLD_MS) off
                    else (BuildConfig.BUILD_TIMESTAMP_MS - System.currentTimeMillis()).coerceAtLeast(CLOCK_SKEW_WARN_THRESHOLD_MS)
                }
                val skewMinutes = maxOf(1, (abs(fallbackOffsetMs) / 60_000.0).roundToInt())
                withContext(Dispatchers.Main) {
                    if (!isFinishing && !isDestroyed) {
                        showClockSkewWarningDialog(skewMinutes = skewMinutes, offsetMs = fallbackOffsetMs)
                    }
                }
            } catch (_e: Exception) {
                // Will retry on next resume / network restore without wiping vault
            }
        }
    }

    internal val isTdlibSessionReady: Boolean
        get() = TelePortApplication.tdLibManager(this).authUiState.value is TdLibManager.AuthUiState.Ready

    internal fun isTdlibNativeAuthorized(): Boolean = isTdlibSessionReady

    internal fun setTdlibNativeAuthorized(authorized: Boolean) {
        getSharedPreferences(PREFS_TDLIB_STATE, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREF_TDLIB_SESSION_READY, authorized)
            .apply()
    }

    internal fun notifyWebViewNativeStatusChanged() {
        mainHandler.post {
            refreshStatusBarPills()
            evaluateJsOnTrustedOrigin(
                "(function(){" +
                    "if(typeof window.__tpOnNativeStatusChanged==='function'){try{window.__tpOnNativeStatusChanged();}catch(_e){}}" +
                    "if(typeof window.rerenderMountedTgApiCredsCardsClient==='function'){try{window.rerenderMountedTgApiCredsCardsClient();}catch(_e){}}" +
                    "if(typeof window.refreshTeleportStatusAmpelBannerClient==='function'){try{window.refreshTeleportStatusAmpelBannerClient();}catch(_e){}}" +
                "})();"
            )
        }
    }

    /**
     * Enforces `WindowManager.LayoutParams.FLAG_SECURE` strictly while a sensitive native
     * Pairing / Recovery / TDLib-QR overlay is visible, and clears it immediately afterwards.
     */
    internal fun updateSensitiveOverlayFlagSecure() {
        val shouldBeSecure = ::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE
        if (shouldBeSecure == sensitiveOverlaySecureActive) return
        sensitiveOverlaySecureActive = shouldBeSecure
        try {
            if (shouldBeSecure) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        } catch (_e: Exception) {}
    }

    internal fun registerShakeDetectorIfMobile() {
        if (shakeSensorRegistered || isTvPlatform()) return
        try {
            val sm = sensorManager ?: (getSystemService(Context.SENSOR_SERVICE) as? SensorManager)?.also { sensorManager = it }
            val accel = accelerometerSensor ?: sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.also { accelerometerSensor = it }
            if (sm != null && accel != null) {
                sm.registerListener(shakeSensorListener, accel, SensorManager.SENSOR_DELAY_UI)
                shakeSensorRegistered = true
            }
        } catch (_e: Exception) {}
    }

    internal fun unregisterShakeDetector() {
        if (!shakeSensorRegistered) return
        try {
            sensorManager?.unregisterListener(shakeSensorListener)
        } catch (_e: Exception) {}
        shakeSensorRegistered = false
        shakePeakCount = 0
    }

    @Suppress("DEPRECATION")
    internal fun triggerNativeHaptic(rawStyle: String?) {
        if (isFinishing || isDestroyed || isTvPlatform()) return
        val style = (rawStyle ?: "light").trim().lowercase()
        try {
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val effectId = when (style) {
                        "selection" -> VibrationEffect.EFFECT_TICK
                        "heavy" -> VibrationEffect.EFFECT_HEAVY_CLICK
                        "success" -> VibrationEffect.EFFECT_DOUBLE_CLICK
                        else -> VibrationEffect.EFFECT_CLICK
                    }
                    vibrator.vibrate(VibrationEffect.createPredefined(effectId))
                    return
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if (style == "success") {
                        vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0L, 14L, 42L, 22L), -1))
                    } else {
                        val durMs = when (style) {
                            "selection" -> 8L
                            "heavy" -> 26L
                            "medium" -> 18L
                            else -> 12L
                        }
                        val amp = when (style) {
                            "selection" -> 70
                            "heavy" -> 210
                            "medium" -> 150
                            else -> 110
                        }
                        vibrator.vibrate(VibrationEffect.createOneShot(durMs, amp))
                    }
                    return
                }
                val durMs = when (style) {
                    "selection" -> 8L
                    "heavy" -> 26L
                    "medium" -> 18L
                    "success" -> 24L
                    else -> 12L
                }
                vibrator.vibrate(durMs)
                return
            }
        } catch (_e: Exception) {}
        try {
            if (::webView.isInitialized) {
                val fbConst = when (style) {
                    "selection" -> HapticFeedbackConstants.CLOCK_TICK
                    "heavy" -> HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.VIRTUAL_KEY
                }
                webView.performHapticFeedback(fbConst, HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING)
            }
        } catch (_e: Exception) {}
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                window.setHideOverlayWindows(true)
            } catch (_e: Throwable) {
                // Fallback on OEM ROMs (e.g. Xiaomi HyperOS / Android 12-15) that restrict or reject HIDE_OVERLAY_WINDOWS
            }
        }
        platformName = ServerConfigStore.detectDevicePlatform(this)

        // Initialize Coil 2.7.0 poster cache (with Referer stripping & 1-GB Fire TV stick bounds)
        TeleportImageCache.initialize(this)
        keystoreVault = TelePortApplication.from(this).keystoreVault
        authClient = TelePortApplication.from(this).authClient
        catalogDb = TelePortApplication.from(this).catalogDb
        offlineShellManager = TeleportOfflineShellManager(this, catalogDb, authClient.httpClient)
        webViewAssetLoader = WebViewAssetLoader.Builder()
            .setDomain(LOCAL_ASSET_DOMAIN)
            .addPathHandler(
                "/shell/",
                WebViewAssetLoader.InternalStoragePathHandler(
                    this,
                    offlineShellManager.getOfflineShellDirectory()
                )
            )
            .addPathHandler(
                "/assets/",
                WebViewAssetLoader.AssetsPathHandler(this)
            )
            .build()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            filterTouchesWhenObscured = true
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        mainContentColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#060A14"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        statusBarContainer = buildCompactStatusBar()
        updateBannerContainer = buildUpdateBanner()

        webView = WebView(this).apply {
            id = View.generateViewId()
            setBackgroundColor(Color.parseColor("#060A14"))
            filterTouchesWhenObscured = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            isFocusable = true
            isFocusableInTouchMode = true
        }
        configureWebView(webView)
        mainContentColumn.addView(statusBarContainer)
        mainContentColumn.addView(updateBannerContainer)
        mainContentColumn.addView(webView)
        syncTopBarAndBannerFocusLinks()

        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            filterTouchesWhenObscured = true
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        errorOverlay = buildErrorOverlay().apply {
            filterTouchesWhenObscured = true
            isClickable = true
            isFocusable = false
            isFocusableInTouchMode = false
        }
        setupOverlay = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            filterTouchesWhenObscured = true
            isFillViewport = true
            isClickable = true
            isFocusable = false
            isFocusableInTouchMode = false
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        pairingOverlay = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#EE060A14"))
            filterTouchesWhenObscured = true
            isFillViewport = true
            isClickable = true
            isFocusable = false
            isFocusableInTouchMode = false
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        rootContainer.addView(mainContentColumn)
        rootContainer.addView(fullscreenContainer)
        rootContainer.addView(errorOverlay)
        rootContainer.addView(setupOverlay)
        rootContainer.addView(pairingOverlay)
        setContentView(rootContainer)

        // Android 15 (targetSdk 35) Edge-to-Edge Schutz: Systemleisten + Notch/DisplayCutout + Tastatur (IME), Vollbild-Video bleibt randlos
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, insets ->
            val combined = insets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    or WindowInsetsCompat.Type.displayCutout()
                    or WindowInsetsCompat.Type.ime()
            )
            val safeBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    or WindowInsetsCompat.Type.displayCutout()
            )
            sysMarginLeft = combined.left
            sysMarginTop = combined.top
            sysMarginRight = combined.right
            sysMarginBottom = combined.bottom
            val colLp = mainContentColumn.layoutParams as? FrameLayout.LayoutParams
            if (colLp != null) {
                colLp.setMargins(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
                mainContentColumn.layoutParams = colLp
            }
            val (tvOverscanH, tvOverscanV) = tvOverscanPaddingPx(fallbackHorizDp = 0, fallbackVertDp = 0)
            setupOverlay.setPadding(
                maxOf(sysMarginLeft, tvOverscanH),
                maxOf(sysMarginTop, tvOverscanV),
                maxOf(sysMarginRight, tvOverscanH),
                maxOf(sysMarginBottom, tvOverscanV)
            )
            pairingOverlay.setPadding(
                maxOf(sysMarginLeft, tvOverscanH),
                maxOf(sysMarginTop, tvOverscanV),
                maxOf(sysMarginRight, tvOverscanH),
                maxOf(sysMarginBottom, tvOverscanV)
            )
            val (errOverscanH, errOverscanV) = tvOverscanPaddingPx(fallbackHorizDp = 24, fallbackVertDp = 24)
            errorOverlay.setPadding(
                errOverscanH + safeBars.left,
                errOverscanV + safeBars.top,
                errOverscanH + safeBars.right,
                errOverscanV + safeBars.bottom
            )
            insets
        }
        ViewCompat.requestApplyInsets(rootContainer)

        startLiveStatusObservers()
        refreshStatusBarPills()
        TeleportAppUpdater.setActiveInstallResultListener(apkInstallResultListener)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val callback = OnBackInvokedCallback { handleNativeBackPress() }
            backInvokedCallback = callback
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                callback
            )
        }

        val savedUrl = ServerConfigStore.getActiveUrl(this)
        activityScope.launch(Dispatchers.IO) {
            try {
                AccountKeepAliveWorker.schedulePeriodicKeepAlive(applicationContext)
            } catch (_e: Exception) {
            }
            try {
                if (keystoreVault.isClockSyncedForKeystore()) {
                    val vip = keystoreVault.isVipUser()
                    cachedVipState = vip
                    mainHandler.post { refreshStatusBarPills() }
                }
            } catch (_e: Exception) {
            }
        }
        val handledMagicLink = maybeHandleIncomingVipMagicLinkIntent(intent)
        val handledPairingQr = if (!handledMagicLink) maybeHandleIncomingPairingQrIntent(intent) else false
        maybeHandleIncomingVipAlertIntent(intent)
        if (savedUrl != null) {
            configuredServerOrigin = ServerConfigStore.extractOrigin(savedUrl)
            // Direkt die echte TelePort-Weboberfläche laden, ohne sie automatisch durch native Pairing-Overlays zu verdecken.
            loadTelePortUrl(
                savedUrl,
                autoStartWizardIfUnpaired = false
            )
        } else if (!handledMagicLink && !handledPairingQr) {
            showServerSetupScreen(canCancel = false)
        }
    }

    private var pendingVipAlertOpenType: String? = null
    private var pendingVipAlertOpenTmdbId: Int = 0

    private fun maybeHandleIncomingVipAlertIntent(intent: Intent?): Boolean {
        val rawType = intent?.getStringExtra(VipAlertSyncWorker.EXTRA_OPEN_MEDIA_TYPE)?.trim().orEmpty()
        val tmdbId = intent?.getIntExtra(VipAlertSyncWorker.EXTRA_OPEN_TMDB_ID, 0) ?: 0
        if ((rawType != "m" && rawType != "s") || tmdbId <= 0) return false
        pendingVipAlertOpenType = rawType
        pendingVipAlertOpenTmdbId = tmdbId
        intent?.removeExtra(VipAlertSyncWorker.EXTRA_OPEN_MEDIA_TYPE)
        intent?.removeExtra(VipAlertSyncWorker.EXTRA_OPEN_TMDB_ID)
        dispatchPendingVipAlertToWebViewIfReady()
        return true
    }

    private fun dispatchPendingVipAlertToWebViewIfReady() {
        val tc = pendingVipAlertOpenType ?: return
        val id = pendingVipAlertOpenTmdbId
        if ((tc != "m" && tc != "s") || id <= 0) return
        val curOrigin = currentWebViewOrigin
        if (curOrigin.isNullOrBlank() || !isTrustedOriginString(curOrigin)) return
        pendingVipAlertOpenType = null
        pendingVipAlertOpenTmdbId = 0
        evaluateJsOnTrustedOrigin(
            "if(typeof window.__tpOpenMediaFromNativeNotification==='function'){try{window.__tpOpenMediaFromNativeNotification('$tc',$id);}catch(_e){}}"
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // Security invariant: NEVER accept ACTION_APK_INSTALL_RESULT on exported MainActivity.
        // PackageInstaller callbacks are exclusively authenticated via non-exported TeleportApkInstallResultReceiver.
        if (!maybeHandleIncomingVipMagicLinkIntent(intent)) {
            if (!maybeHandleIncomingPairingQrIntent(intent)) {
                maybeHandleIncomingVipAlertIntent(intent)
            }
        }
    }

    internal fun resolveValidatedUpdateOrigin(): String? {
        val primary = TeleportAppUpdater.resolveValidatedUpdateOrigin(configuredServerOrigin)
        if (primary != null) return primary
        val storedOrigin = ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
        return TeleportAppUpdater.resolveValidatedUpdateOrigin(storedOrigin)
    }

    /**
     * In-process callback invoked ONLY by non-exported [TeleportApkInstallResultReceiver]
     * after constant-time `(expectedSessionId, csprngNonce)` verification and System-PackageInstaller
     * `EXTRA_INTENT` sanitization. Never reachable from exported Activity intents.
     */
    internal fun handleVerifiedApkInstallOutcome(outcome: TeleportAppUpdater.InstallCallbackOutcome) {
        when (outcome) {
            is TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction -> {
                if (!isActivityForeground || isFinishing || isDestroyed) {
                    TeleportAppUpdater.handleBackgroundPendingUserAction(
                        applicationContext,
                        outcome.confirmIntent
                    )
                    return
                }
                TeleportAppUpdater.cancelUpdateConfirmNotification(applicationContext)
                try {
                    startActivity(outcome.confirmIntent)
                } catch (_e: Exception) {
                    val fallbackFile = pendingVerifiedUpdateApkFile?.takeIf { it.isFile }
                    if (fallbackFile != null) {
                        when (val fb = TeleportAppUpdater.launchFileProviderInstaller(this, fallbackFile)) {
                            is TeleportAppUpdater.InstallLaunchResult.Failed -> {
                                pendingVerifiedUpdateApkFile = null
                                awaitingUnknownSourcesPermissionForApkInstall = false
                                TeleportAppUpdater.scheduleCleanupStagedApks(applicationContext)
                                Toast.makeText(this, fb.message, Toast.LENGTH_LONG).show()
                            }
                            else -> Unit
                        }
                    } else {
                        pendingVerifiedUpdateApkFile = null
                        awaitingUnknownSourcesPermissionForApkInstall = false
                        TeleportAppUpdater.scheduleCleanupStagedApks(applicationContext)
                        Toast.makeText(
                            this,
                            "System-Installationsdialog konnte nicht geöffnet werden.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
            is TeleportAppUpdater.InstallCallbackOutcome.Success -> {
                // Staged APK cleanup is already guaranteed by TeleportAppUpdater.dispatchVerifiedInstallCallback
                pendingVerifiedUpdateApkFile = null
                awaitingUnknownSourcesPermissionForApkInstall = false
                if (isActivityForeground && !isFinishing && !isDestroyed) {
                    Toast.makeText(this, "TelePort-Update erfolgreich installiert.", Toast.LENGTH_LONG).show()
                }
            }
            is TeleportAppUpdater.InstallCallbackOutcome.Failure -> {
                val canFallbackInForeground = outcome.allowFileProviderFallback &&
                    isActivityForeground && !isFinishing && !isDestroyed
                val fallbackFile = if (canFallbackInForeground) {
                    pendingVerifiedUpdateApkFile?.takeIf { it.isFile }
                } else {
                    null
                }
                if (fallbackFile != null) {
                    when (val fb = TeleportAppUpdater.launchFileProviderInstaller(this, fallbackFile)) {
                        is TeleportAppUpdater.InstallLaunchResult.Failed -> {
                            pendingVerifiedUpdateApkFile = null
                            awaitingUnknownSourcesPermissionForApkInstall = false
                            TeleportAppUpdater.scheduleCleanupStagedApks(applicationContext)
                            Toast.makeText(this, "${outcome.message} (${fb.message})", Toast.LENGTH_LONG).show()
                        }
                        else -> Unit
                    }
                } else {
                    pendingVerifiedUpdateApkFile = null
                    awaitingUnknownSourcesPermissionForApkInstall = false
                    // Non-fallback failures are already cleaned up by TeleportAppUpdater; clean up here if a fallbackable failure had no usable foreground fallback
                    if (outcome.allowFileProviderFallback) {
                        TeleportAppUpdater.scheduleCleanupStagedApks(applicationContext)
                    }
                    if (isActivityForeground && !isFinishing && !isDestroyed) {
                        Toast.makeText(this, outcome.message, Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }

    internal fun launchVerifiedApkInstallFlow(verifiedApkFile: File) {
        if (isFinishing || isDestroyed) return
        if (!verifiedApkFile.isFile || verifiedApkFile.length() <= 0L) {
            Toast.makeText(this, "Verifizierte APK-Datei nicht mehr vorhanden.", Toast.LENGTH_LONG).show()
            return
        }
        requestPostNotificationsPermissionIfNeeded()
        if (!TeleportAppUpdater.canRequestPackageInstalls(this)) {
            pendingVerifiedUpdateApkFile = verifiedApkFile
            showUnknownSourcesPermissionPrompt()
            return
        }
        pendingVerifiedUpdateApkFile = verifiedApkFile
        awaitingUnknownSourcesPermissionForApkInstall = false
        activityScope.launch {
            val result = withContext(Dispatchers.IO) {
                TeleportAppUpdater.commitPackageInstallerSession(applicationContext, verifiedApkFile)
            }
            if (isFinishing || isDestroyed) return@launch
            when (result) {
                is TeleportAppUpdater.InstallLaunchResult.SessionCommitted -> {
                    Toast.makeText(
                        this@MainActivity,
                        "Update verifiziert — System-Installer wird geöffnet …",
                        Toast.LENGTH_SHORT
                    ).show()
                }
                is TeleportAppUpdater.InstallLaunchResult.NeedsFileProviderFallback -> {
                    when (val fb = TeleportAppUpdater.launchFileProviderInstaller(this@MainActivity, verifiedApkFile)) {
                        is TeleportAppUpdater.InstallLaunchResult.Failed -> {
                            pendingVerifiedUpdateApkFile = null
                            awaitingUnknownSourcesPermissionForApkInstall = false
                            TeleportAppUpdater.scheduleCleanupStagedApks(applicationContext)
                            Toast.makeText(this@MainActivity, fb.message, Toast.LENGTH_LONG).show()
                        }
                        else -> Unit
                    }
                }
                is TeleportAppUpdater.InstallLaunchResult.NeedsUnknownSourcesPermission -> {
                    showUnknownSourcesPermissionPrompt()
                }
                is TeleportAppUpdater.InstallLaunchResult.Failed -> {
                    Toast.makeText(this@MainActivity, result.message, Toast.LENGTH_LONG).show()
                }
                is TeleportAppUpdater.InstallLaunchResult.FallbackChooserLaunched -> Unit
            }
        }
    }

    private fun showUnknownSourcesPermissionPrompt() {
        if (isFinishing || isDestroyed) return
        val hintText = if (isTvPlatform()) {
            "Bitte erlaube für TelePort in den Android TV / Fire TV-Einstellungen die Option \"Unbekannte Apps installieren\". Danach wird das bereits verifizierte Update automatisch fortgesetzt."
        } else {
            "Bitte erlaube für TelePort einmalig \"Unbekannte Apps installieren\". Nach der Rückkehr startet die Installation des verifizierten Updates automatisch."
        }
        val dialog = createStandardTvDialog(
            configureBuilder = { builder ->
                builder
                    .setTitle("App-Installation freigeben")
                    .setMessage(hintText)
                    .setPositiveButton("Einstellungen öffnen") { _, _ ->
                        awaitingUnknownSourcesPermissionForApkInstall = true
                        if (!TeleportAppUpdater.launchUnknownAppSourcesSettings(this)) {
                            awaitingUnknownSourcesPermissionForApkInstall = false
                            Toast.makeText(
                                this,
                                "Einstellungen konnten nicht geöffnet werden — bitte manuell \"Unbekannte Apps installieren\" für TelePort aktivieren.",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                    .setNegativeButton("Abbrechen") { _, _ ->
                        awaitingUnknownSourcesPermissionForApkInstall = false
                        pendingVerifiedUpdateApkFile = null
                        activityScope.launch(Dispatchers.IO) {
                            TeleportAppUpdater.cleanupStagedApks(applicationContext)
                        }
                    }
            }
        )
        showStandardTvDialog(dialog, applyResponsiveWindow = false)
    }

    internal fun maybeHandleIncomingVipMagicLinkIntent(incomingIntent: Intent?): Boolean {
        if (isTvPlatform()) return false
        val rawUri = incomingIntent?.dataString?.trim().orEmpty()
        if (rawUri.isEmpty()) return false
        val magic = TeleportCryptoV2.parseMagicLinkFragment(rawUri) ?: return false
        // Immediately strip fragment/URI from intent so rotation/resume can never replay it blindly
        incomingIntent?.data = null
        mainHandler.post {
            if (!isFinishing && !isDestroyed) {
                showMagicLinkWelcomeConfirmDialog(magic)
            }
        }
        return true
    }

    internal fun maybeHandleIncomingPairingQrIntent(incomingIntent: Intent?): Boolean {
        if (isTvPlatform()) return false
        val rawUri = incomingIntent?.dataString?.trim().orEmpty()
        if (rawUri.isEmpty()) return false
        val parsed = runCatching { Uri.parse(rawUri) }.getOrNull() ?: return false
        if (!parsed.getQueryParameter("p").isNullOrBlank()) {
            incomingIntent?.data = null
            return false
        }
        val fragment = parsed.fragment?.trim().orEmpty()
        if (fragment.isEmpty()) return false
        val hasCode = Regex("(?:^|&)c=[A-Za-z0-9]{6,12}(?:&|$)").containsMatchIn(fragment)
        val hasPsk = Regex("(?:^|&)p=[A-Za-z0-9_-]{16,}(?:&|$)").containsMatchIn(fragment)
        if (!hasCode || !hasPsk) return false
        // Immediately strip fragment/URI from intent so rotation/resume can never replay pair_psk
        incomingIntent?.data = null
        mainHandler.post {
            if (!isFinishing && !isDestroyed) {
                showNativeApprovePairingDialog(
                    preferredOrigin = configuredServerOrigin,
                    initialPairingLink = rawUri
                )
            }
        }
        return true
    }

    @SuppressLint("SetJavaScriptEnabled")
    internal fun configureWebView(wv: WebView) {
        val ws = wv.settings
        ws.javaScriptEnabled = true
        ws.domStorageEnabled = true
        ws.databaseEnabled = true
        ws.mediaPlaybackRequiresUserGesture = false
        ws.textZoom = 100
        ws.allowFileAccess = false
        ws.allowContentAccess = false
        @Suppress("DEPRECATION")
        run {
            ws.allowFileAccessFromFileURLs = false
            ws.allowUniversalAccessFromFileURLs = false
        }
        ws.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        ws.loadWithOverviewMode = true
        ws.useWideViewPort = true
        ws.setSupportZoom(false)
        ws.builtInZoomControls = false
        ws.displayZoomControls = false
        ws.cacheMode = WebSettings.LOAD_DEFAULT
        ws.userAgentString = "${ws.userAgentString} TelePortAPK/${BuildConfig.VERSION_NAME} ($platformName)"
        if (ServerConfigStore.isTvPlatform(platformName)) {
            wv.overScrollMode = View.OVER_SCROLL_NEVER
            wv.isVerticalScrollBarEnabled = false
            wv.isHorizontalScrollBarEnabled = false
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, false)

        wv.addJavascriptInterface(TelePortNativeBridge(), "TelePortNative")
        wv.setDownloadListener { downloadUrl, _, _, _, _ ->
            val target = (downloadUrl ?: "").trim()
            if (target.startsWith("https://", ignoreCase = true)) {
                openSafeExternalIntent(target)
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                if (request != null) {
                    // Strictly block third-party subframe HTML documents inside the privileged WebView
                    // because addJavascriptInterface("TelePortNative") is exposed to all frames in this WebView.
                    if (!request.isForMainFrame) {
                        val reqOrigin = ServerConfigStore.extractOrigin(request.url?.toString())
                        if (!isTrustedOriginString(reqOrigin) && isSubframeDocumentNavigationRequest(request)) {
                            return WebResourceResponse(
                                "text/plain",
                                "utf-8",
                                403,
                                "Forbidden",
                                mapOf("Cache-Control" to "no-store"),
                                ByteArrayInputStream(ByteArray(0))
                            )
                        }
                    }
                    // 1. Let offlineShellManager handle TMDB poster proxy, tma-vault block, mirrored /assets/* & /api/catalog/local
                    if (::offlineShellManager.isInitialized) {
                        val intercepted = offlineShellManager.shouldInterceptRequest(request, configuredServerOrigin)
                        if (intercepted != null) {
                            return intercepted
                        }
                    }
                    // 2. Serve local shell & bundled assets strictly via WebViewAssetLoader (zero remote HTML execution)
                    if (::webViewAssetLoader.isInitialized) {
                        val reqUri = request.url
                        if (reqUri != null && reqUri.scheme.equals("https", ignoreCase = true) &&
                            reqUri.host.equals(LOCAL_ASSET_DOMAIN, ignoreCase = true)
                        ) {
                            val assetResp = webViewAssetLoader.shouldInterceptRequest(reqUri)
                            if (assetResp != null) {
                                return assetResp
                            }
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                mainFrameHadError = false
                jsKeepScreenOnRequested = false
                updateKeepScreenOnFlag()
                currentWebViewOrigin = ServerConfigStore.extractOrigin(url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                currentWebViewOrigin = ServerConfigStore.extractOrigin(url)
                if (!mainFrameHadError) {
                    autoRetryAttemptCount = 0
                    lastErrorAllowAutoRetry = false
                    cancelScheduledAutoRetry()
                    if (errorOverlay.visibility == View.VISIBLE) {
                        setNativeOverlayVisibility(errorOverlay, false)
                        updateStatusBarVisibility()
                        restoreFocusAfterNativeOverlay()
                    }
                    if (url == LOCAL_SHELL_INDEX_URL) {
                        evaluateJsOnTrustedOrigin(
                            "if(typeof window.__tpOnNativeStatusChanged==='function'){try{window.__tpOnNativeStatusChanged();}catch(_e){}}"
                        )
                    }
                    if (pendingVipAlertOpenType != null && pendingVipAlertOpenTmdbId > 0) {
                        mainHandler.postDelayed({
                            if (!isFinishing && !isDestroyed) {
                                dispatchPendingVipAlertToWebViewIfReady()
                            }
                        }, 600L)
                    }
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = (uri.scheme ?: "").lowercase()
                val host = (uri.host ?: "").lowercase()
                val pathLower = (uri.path ?: "").lowercase()
                val reqOrigin = ServerConfigStore.extractOrigin(uri.toString())

                // APK-Download-Links immer über den verifizierten nativen Updater (oder Gast-Sperre) routen
                if (scheme == "https" && pathLower == "/download/teleport.apk") {
                    if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                        Toast.makeText(this@MainActivity, "Gast-Profil: App-Updates sind gesperrt.", Toast.LENGTH_SHORT).show()
                        return true
                    }
                    openNativeAppUpdateDialog()
                    return true
                }
                if (scheme == "https" && (pathLower.endsWith(".apk") || pathLower.startsWith("/download/"))) {
                    openSafeExternalIntent(uri.toString())
                    return true
                }

                // Eigene Worker-Origin oder lokale HTTPS-Offline-Shell-Origin bleibt immer in der WebView
                if (scheme == "https" && isTrustedOriginString(reqOrigin)) {
                    return false
                }

                // Drittanbieter-Subframes werden im privilegierten Bridge-WebView strikt blockiert
                if (request.isForMainFrame == false) {
                    return true
                }

                // Externe Links (Telegram, YouTube, Authenticator otpauth://, APK-Download etc.) sicher über Android Intent öffnen
                if (scheme == "https" || scheme == "tg" || scheme == "otpauth") {
                    openSafeExternalIntent(
                        uri.toString(),
                        isTelegram = (scheme == "tg" || host == "t.me" || host.endsWith(".t.me")),
                        isOtpAuth = (scheme == "otpauth")
                    )
                    return true
                }
                return true
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                // Niemals unsichere Zertifikate durchwinken oder automatisch wiederholen!
                mainFrameHadError = true
                handler?.cancel()
                showErrorOverlay(
                    "Sichere HTTPS-Verbindung konnte nicht bestätigt werden (TLS-Zertifikatsfehler). Bitte Server-URL prüfen.",
                    allowAutoRetry = false
                )
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    val failedUrl = request.url?.toString() ?: ""
                    val isAlreadyLocalShell = failedUrl.startsWith(LOCAL_SHELL_INDEX_URL)
                    if (::offlineShellManager.isInitialized && !isAlreadyLocalShell) {
                        mainFrameHadError = false
                        loadLocalOfflineShellGui(forceBuiltinOfflineGui = true)
                        return
                    }
                    mainFrameHadError = true
                    val desc = error?.description?.toString() ?: "Verbindung fehlgeschlagen"
                    showErrorOverlay("TelePort konnte nicht geladen werden:\n$desc", allowAutoRetry = !isAlreadyLocalShell)
                }
            }

            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame == true) {
                    val code = errorResponse?.statusCode ?: 0
                    val failedUrl = request.url?.toString() ?: ""
                    val isAlreadyLocalShell = failedUrl.startsWith(LOCAL_SHELL_INDEX_URL)
                    if (code >= 500 && ::offlineShellManager.isInitialized && !isAlreadyLocalShell) {
                        mainFrameHadError = false
                        loadLocalOfflineShellGui(forceBuiltinOfflineGui = true)
                        return
                    }
                    if (code >= 400) {
                        mainFrameHadError = true
                        val transientServerErr = !isAlreadyLocalShell && (code >= 500 || code == 429)
                        showErrorOverlay(
                            "Server antwortete mit Fehler HTTP $code.\nBitte Verbindung oder Server-URL prüfen.",
                            allowAutoRetry = transientServerErr
                        )
                    }
                }
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                recoverWebViewAfterRendererCrash()
                return true
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (customVideoView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customVideoView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                if (view != null) {
                    fullscreenContainer.addView(
                        view,
                        FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            FrameLayout.LayoutParams.MATCH_PARENT
                        )
                    )
                }
                fullscreenContainer.visibility = View.VISIBLE
                mainContentColumn.visibility = View.GONE
                updateKeepScreenOnFlag()
                hideSystemBarsForVideo(true)
            }

            override fun onHideCustomView() {
                exitCustomVideoFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                // Kamera/Mikrofon werden nicht benötigt und strikt verweigert
                request?.deny()
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                if (consoleMessage != null) {
                    val msg = consoleMessage.message().orEmpty().take(300)
                    val src = consoleMessage.sourceId().orEmpty().substringAfterLast('/').take(80)
                    val line = consoleMessage.lineNumber()
                    when (consoleMessage.messageLevel()) {
                        ConsoleMessage.MessageLevel.ERROR -> android.util.Log.e("TelePortWeb", "$msg ($src:$line)")
                        ConsoleMessage.MessageLevel.WARNING -> android.util.Log.w("TelePortWeb", "$msg ($src:$line)")
                        else -> Unit
                    }
                }
                return super.onConsoleMessage(consoleMessage)
            }
        }
    }

    internal fun updateKeepScreenOnFlag() {
        val shouldKeepOn = (customVideoView != null) ||
            jsKeepScreenOnRequested ||
            initialSyncActive ||
            (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)
        if (shouldKeepOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    internal fun exitCustomVideoFullscreen() {
        if (customVideoView == null) return
        fullscreenContainer.visibility = View.GONE
        fullscreenContainer.removeAllViews()
        customVideoView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        mainContentColumn.visibility = View.VISIBLE
        webView.visibility = View.VISIBLE
        refreshStatusBarPills()
        updateKeepScreenOnFlag()
        hideSystemBarsForVideo(false)
    }

    @Suppress("DEPRECATION")
    internal fun hideSystemBarsForVideo(hide: Boolean) {
        if (hide) {
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                )
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
        }
    }

    internal fun loadTelePortUrl(httpsUrl: String, autoStartWizardIfUnpaired: Boolean = false) {
        stopLanQrSetupServer()
        initialSyncJob?.cancel()
        initialSyncJob = null
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        autoRetryAttemptCount = 0
        lastErrorAllowAutoRetry = false
        cancelScheduledAutoRetry()
        val targetOrigin = ServerConfigStore.extractOrigin(httpsUrl)
        configuredServerOrigin = targetOrigin
        setNativeOverlayVisibility(setupOverlay, false)
        setNativeOverlayVisibility(errorOverlay, false)
        webView.visibility = View.VISIBLE
        updateStatusBarVisibility()
        updateKeepScreenOnFlag()

        shellLoadJob?.cancel()
        shellLoadJob = activityScope.launch {
            offlineShellManager.setForceBuiltinOfflineGui(false)
            // Strictly offload local shell index write (atomicWriteBytes + fos.fd.sync()) and Keystore keyring check to Dispatchers.IO
            val (pairingState, localCatalogCount) = withContext(Dispatchers.IO) {
                offlineShellManager.ensureLocalShellIndexFile(
                    configuredServerOrigin = targetOrigin,
                    forceBuiltinOfflineGui = false
                )
                val state = probePairedKeyringStateOnce()
                val count = if (state == KeyringPairingState.PAIRED) {
                    runCatching { catalogDb.getTotalActiveCatalogCount() }.getOrDefault(0)
                } else {
                    0
                }
                Pair(state, count)
            }
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@launch
            currentWebViewOrigin = LOCAL_ASSET_ORIGIN
            webView.loadUrl(LOCAL_SHELL_INDEX_URL)
            webView.requestFocus()

            when (pairingState) {
                KeyringPairingState.PAIRED -> {
                    pendingClockSyncAutoWizard = false
                    if (autoStartWizardIfUnpaired && localCatalogCount == 0 && !targetOrigin.isNullOrBlank()) {
                        showInitialCatalogSyncOverlay(
                            serverOrigin = targetOrigin,
                            offerTdlibAfterSync = true
                        )
                    } else {
                        triggerBackgroundCatalogDeltaSync()
                    }
                }
                KeyringPairingState.UNPAIRED -> {
                    pendingClockSyncAutoWizard = false
                    if (autoStartWizardIfUnpaired) {
                        showNativeSasPairingOverlay(
                            autoAdvanceToTdlibQr = true,
                            autoAdvanceToInitialSync = true
                        )
                    }
                }
                KeyringPairingState.CLOCK_NOT_SYNCED -> {
                    // NEVER open the SAS pairing overlay while the device clock is pre-NTP (1970 RTC reset):
                    // an already-paired Fire TV stick would otherwise be falsely prompted to re-pair.
                    scheduleClockSyncBootstrapRetry(
                        autoStartWizardIfUnpaired = autoStartWizardIfUnpaired,
                        targetOrigin = targetOrigin
                    )
                    Toast.makeText(
                        this@MainActivity,
                        "Geräteuhr synchronisiert noch (NTP) – Schlüssel werden danach automatisch geladen.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    /**
     * Loads the local shell strictly via `WebViewAssetLoader` (`https://appassets.androidplatform.net/shell/index.html`)
     * under a valid `https://` Secure Context (NEVER `file:///...` and NEVER remote Worker origin).
     */
    internal fun loadLocalOfflineShellGui(forceBuiltinOfflineGui: Boolean = false) {
        stopLanQrSetupServer()
        initialSyncJob?.cancel()
        initialSyncJob = null
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        cancelScheduledAutoRetry()
        if (configuredServerOrigin == null) {
            configuredServerOrigin = ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
                ?: TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN
        }
        val targetOrigin = configuredServerOrigin
        setNativeOverlayVisibility(setupOverlay, false)
        setNativeOverlayVisibility(errorOverlay, false)
        webView.visibility = View.VISIBLE
        updateStatusBarVisibility()
        updateKeepScreenOnFlag()

        shellLoadJob?.cancel()
        shellLoadJob = activityScope.launch {
            offlineShellManager.setForceBuiltinOfflineGui(forceBuiltinOfflineGui)
            withContext(Dispatchers.IO) {
                offlineShellManager.ensureLocalShellIndexFile(
                    configuredServerOrigin = targetOrigin,
                    forceBuiltinOfflineGui = forceBuiltinOfflineGui
                )
            }
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@launch
            currentWebViewOrigin = LOCAL_ASSET_ORIGIN
            webView.loadUrl(LOCAL_SHELL_INDEX_URL)
            webView.requestFocus()
        }
    }

    internal fun openTelegramBotStartAction(botUsername: String? = null) {
        val url = TeleportErrorTranslator.buildTelegramBotStartUrl(
            botUsername ?: authClient.getCachedBotUsername()
        )
        openSafeExternalIntent(url, isTelegram = true)
    }

    internal fun formatCountDe(value: Int): String {
        return NumberFormat.getIntegerInstance(Locale.GERMANY).format(value.coerceAtLeast(0))
    }

    internal fun showSyncErrorFeedbackDialog(translated: TeleportErrorTranslator.TranslatedError) {
        if (isFinishing || isDestroyed) return
        if (handleOnboardingTranslatedError(translated, preferredOrigin = configuredServerOrigin)) {
            return
        }
        val dialog = createStandardTvDialog()
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), Color.parseColor("#F59E0B"))
            }
            setPadding(dp(20), dp(18), dp(20), dp(18))
        }
        scroll.addView(container)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Hinweis beim Katalog-Abgleich"
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 20f else 18.5f
            typeface = Typeface.DEFAULT_BOLD
        }
        val msgView = TextView(this).apply {
            text = translated.userMessage
            setTextColor(Color.parseColor("#E2E8F0"))
            textSize = if (isTvPlatform()) 15.5f else 14.5f
            setPadding(0, dp(10), 0, dp(14))
        }
        container.addView(titleView)
        container.addView(msgView)

        val orderedButtons = mutableListOf<Button>()
        if (translated.showOpenBotStartButton) {
            val botBtn = createCinemaButton(TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON, primary = true) {
                dialog.dismiss()
                openTelegramBotStartAction(translated.botUsername)
            }
            container.addView(botBtn, btnLp(0))
            orderedButtons.add(botBtn)
        }
        if (translated.showOfflineFallbackHint) {
            val offlineBtn = createCinemaButton("Lokale Offline-GUI öffnen", primary = orderedButtons.isEmpty()) {
                dialog.dismiss()
                loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
            }
            container.addView(offlineBtn, btnLp(if (orderedButtons.isEmpty()) 0 else dp(8)))
            orderedButtons.add(offlineBtn)
        }
        val retryBtn = createCinemaButton("Sync erneut versuchen", primary = orderedButtons.isEmpty()) {
            dialog.dismiss()
            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
        }
        container.addView(retryBtn, btnLp(if (orderedButtons.isEmpty()) 0 else dp(8)))
        orderedButtons.add(retryBtn)

        val closeBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }
        container.addView(closeBtn, btnLp(dp(8)))
        orderedButtons.add(closeBtn)

        chainVerticalFocusOrder(orderedButtons)
        dialog.setView(scroll)
        showStandardTvDialog(dialog, initialFocusView = orderedButtons.firstOrNull())
    }

    internal fun checkServerClockSkewAndNotify(forceResync: Boolean = false) {
        val origin = configuredServerOrigin
        if (origin.isNullOrBlank() || ServerConfigStore.isOfflineOrigin(origin)) return
        activityScope.launch(Dispatchers.IO) {
            try {
                if (forceResync || !TeleportAuthClient.hasGlobalSyncedClock()) {
                    authClient.syncServerClockOffset(serverUrl = origin, force = forceResync)
                }
                val offsetMs = authClient.getServerTimeOffsetMs()
                val absOffsetMs = abs(offsetMs)
                if (absOffsetMs > CLOCK_SKEW_WARN_THRESHOLD_MS) {
                    val skewMinutes = maxOf(1, (absOffsetMs / 60_000.0).roundToInt())
                    val now = System.currentTimeMillis()
                    if (forceResync || now - lastClockSkewPromptedAtMs > 60_000L) {
                        lastClockSkewPromptedAtMs = now
                        withContext(Dispatchers.Main) {
                            if (!isFinishing && !isDestroyed) {
                                showClockSkewWarningDialog(skewMinutes = skewMinutes, offsetMs = offsetMs)
                            }
                        }
                    }
                } else {
                    withContext(Dispatchers.Main) {
                        activeClockSkewDialog?.let { dlg ->
                            if (dlg.isShowing) dlg.dismiss()
                        }
                        activeClockSkewDialog = null
                    }
                }
            } catch (_e: Exception) {
                // Never wipe Keystore on transient clock-check failure
            }
        }
    }

    internal fun formatClockSkewHumanDe(absOffsetMs: Long): String {
        val mins = maxOf(1, (abs(absOffsetMs) / 60_000.0).roundToInt())
        if (mins >= 1440) return "mehr als 24 Std (Datum/Jahr verstellt)"
        if (mins >= 60) {
            val hours = mins / 60
            val rem = mins % 60
            return if (rem > 0) "$hours Std $rem Min" else "$hours Std"
        }
        return "$mins Min"
    }

    internal fun showClockSkewWarningDialog(skewMinutes: Int, offsetMs: Long) {
        if (isFinishing || isDestroyed) return
        if (activeClockSkewDialog?.isShowing == true) return
        val safeAbsMs = maxOf(abs(offsetMs), skewMinutes.coerceAtLeast(1).toLong() * 60_000L)
        val skewHuman = formatClockSkewHumanDe(safeAbsMs)
        lateinit var dialog: AlertDialog
        dialog = createStandardTvDialog(
            onDismissExtra = {
                if (activeClockSkewDialog === dialog) {
                    activeClockSkewDialog = null
                }
            }
        )
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), Color.parseColor("#F59E0B"))
            }
            setPadding(dp(20), dp(18), dp(20), dp(18))
        }
        scroll.addView(container)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Systemuhr weicht ab"
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 20f else 18.5f
            typeface = Typeface.DEFAULT_BOLD
        }
        val msgView = TextView(this).apply {
            text = "Systemuhr weicht um $skewHuman ab — bitte ‚Automatische Uhrzeit‘ in den Geräte-Einstellungen aktivieren.\n\nDeine lokalen Schlüssel bleiben sicher gespeichert und werden nicht gelöscht."
            setTextColor(Color.parseColor("#E2E8F0"))
            textSize = if (isTvPlatform()) 15.5f else 14.5f
            setPadding(0, dp(10), 0, dp(14))
        }
        container.addView(titleView)
        container.addView(msgView)

        val orderedButtons = mutableListOf<Button>()
        lateinit var recheckBtn: Button
        recheckBtn = createCinemaButton("Erneut prüfen", primary = true) {
            recheckBtn.isEnabled = false
            recheckBtn.text = "Prüfe Uhrzeit …"
            val origin = configuredServerOrigin
            activityScope.launch(Dispatchers.IO) {
                try {
                    if (!origin.isNullOrBlank() && !ServerConfigStore.isOfflineOrigin(origin)) {
                        authClient.syncServerClockOffset(serverUrl = origin, force = true)
                    }
                    val nextOffsetMs = authClient.getServerTimeOffsetMs()
                    val nextAbsMs = abs(nextOffsetMs)
                    val clockReadyForKeystore = keystoreVault.isClockSyncedForKeystore()
                    withContext(Dispatchers.Main) {
                        if (isFinishing || isDestroyed) return@withContext
                        recheckBtn.isEnabled = true
                        recheckBtn.text = "Erneut prüfen"
                        if (nextAbsMs <= CLOCK_SKEW_WARN_THRESHOLD_MS && clockReadyForKeystore) {
                            dialog.dismiss()
                            activeClockSkewDialog = null
                            Toast.makeText(
                                this@MainActivity,
                                "Systemuhr ist wieder synchron.",
                                Toast.LENGTH_SHORT
                            ).show()
                            scheduleClockSyncBootstrapRetry()
                            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
                        } else {
                            val updatedAbsMs = if (nextAbsMs > CLOCK_SKEW_WARN_THRESHOLD_MS) {
                                nextAbsMs
                            } else {
                                maxOf(CLOCK_SKEW_WARN_THRESHOLD_MS, BuildConfig.BUILD_TIMESTAMP_MS - System.currentTimeMillis())
                            }
                            msgView.text = "Systemuhr weicht weiterhin um ${formatClockSkewHumanDe(updatedAbsMs)} ab — bitte ‚Automatische Uhrzeit‘ in den Geräte-Einstellungen aktivieren.\n\nDeine lokalen Schlüssel bleiben sicher gespeichert und werden nicht gelöscht."
                        }
                    }
                } catch (_e: Exception) {
                    withContext(Dispatchers.Main) {
                        if (!isFinishing && !isDestroyed) {
                            recheckBtn.isEnabled = true
                            recheckBtn.text = "Erneut prüfen"
                            msgView.text = "Server-Zeit konnte gerade nicht geprüft werden (Abweichung ${formatClockSkewHumanDe(safeAbsMs)}). Bitte Netzwerk und ‚Automatische Uhrzeit‘ prüfen."
                        }
                    }
                }
            }
        }
        container.addView(recheckBtn, btnLp(0))
        orderedButtons.add(recheckBtn)

        val settingsBtn = createCinemaButton("Uhrzeit-Einstellungen öffnen", primary = false) {
            runCatching {
                startActivity(Intent(Settings.ACTION_DATE_SETTINGS))
            }.onFailure {
                Toast.makeText(
                    this@MainActivity,
                    "Bitte öffne Einstellungen → Gerät → Datum & Uhrzeit → Automatisch.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
        container.addView(settingsBtn, btnLp(dp(8)))
        orderedButtons.add(settingsBtn)

        val closeBtn = createCinemaButton("Später", primary = false) {
            dialog.dismiss()
        }
        container.addView(closeBtn, btnLp(dp(8)))
        orderedButtons.add(closeBtn)

        chainVerticalFocusOrder(orderedButtons)
        dialog.setView(scroll)
        activeClockSkewDialog = dialog
        showStandardTvDialog(dialog, initialFocusView = recheckBtn)
    }

    internal fun isNativeRevocationCode(code: String?, deviceRevokedFlag: Boolean = false): Boolean {
        if (deviceRevokedFlag) return true
        return when (code?.trim()?.uppercase()) {
            "DEVICE_REVOKED",
            "DEVICE_ID_ALREADY_REVOKED",
            "USER_REVOKED",
            "DEVICE_OR_USER_REVOKED",
            "USER_REVOKED_OR_INACTIVE",
            "GUEST_PASS_OWNER_REVOKED" -> true
            else -> false
        }
    }

    internal fun handleNativeDeviceRevoked(detail: String? = null) {
        // Stop all active background sync & polling jobs immediately
        deltaSyncJob?.cancel()
        deltaSyncJob = null
        initialSyncJob?.cancel()
        initialSyncJob = null
        initialSyncActive = false
        pendingClockSyncBootstrapJob?.cancel()
        pendingClockSyncBootstrapJob = null
        pairingPollJob?.cancel()
        pairingPollJob = null
        pendingPlaybackPayloadAfterTdlibAuth = null
        PlaybackSessionBridgeService.clearPlaybackPayload(null)
        cancelScheduledAutoRetry()
        cachedPairedKeyringState = false
        cachedVipState = false
        lanP2pDisposed = true
        lanP2pServer?.stop()
        lanP2pServer = null
        runCatching {
            val wm = androidx.work.WorkManager.getInstance(applicationContext)
            wm.cancelAllWorkByTag("tp_tdlib_upload")
            wm.cancelAllWorkByTag("tp_watch_progress")
        }
        runCatching {
            sendBroadcast(
                Intent(PlaybackSessionBridgeService.ACTION_DEVICE_REVOKED).setPackage(packageName)
            )
        }

        // Wipe local film keys & session from RAM and AndroidKeyStore off the Main-Thread
        activityScope.launch(Dispatchers.IO) {
            runCatching {
                keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true)
            }
            withContext(Dispatchers.Main) {
                if (isFinishing || isDestroyed) return@withContext
                activePendingKeyRotationDialog?.let { dlg -> if (dlg.isShowing) dlg.dismiss() }
                activePendingKeyRotationDialog = null
                refreshStatusBarPills()
                notifyWebViewNativeStatusChanged()
                evaluateJsOnTrustedOrigin(
                    "(function(){try{window.dispatchEvent(new CustomEvent('tp:v1-device-revoked',{detail:{revoked:true,source:'native'}}));}catch(_e){}})();"
                )
                showDeviceRevokedDialog(detail)
            }
        }
    }

    internal fun showDeviceRevokedDialog(detail: String? = null) {
        if (isFinishing || isDestroyed) return
        if (activeDeviceRevokedDialog?.isShowing == true) return
        lateinit var dialog: AlertDialog
        dialog = createStandardTvDialog(
            cancelable = false,
            onDismissExtra = {
                if (activeDeviceRevokedDialog === dialog) {
                    activeDeviceRevokedDialog = null
                }
            }
        )
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), Color.parseColor("#FB7185"))
            }
            setPadding(dp(22), dp(20), dp(22), dp(20))
        }
        scroll.addView(container)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Dieses Gerät wurde abgemeldet"
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 21f else 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val bodyText = if (!detail.isNullOrBlank() && !detail.contains("DEVICE_REVOKED") && !detail.contains("DEVICE_OR_USER_REVOKED")) {
            "$detail\n\nAlle lokalen Film-Schlüssel wurden sofort aus dem Speicher entfernt und laufende Abgleiche gestoppt."
        } else {
            "Die Freigabe für dieses Gerät wurde aufgehoben. Alle lokalen Film-Schlüssel wurden sofort aus dem Speicher entfernt und laufende Abgleiche gestoppt."
        }
        val msgView = TextView(this).apply {
            text = bodyText
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = if (isTvPlatform()) 15.5f else 14.5f
            setPadding(0, dp(10), 0, dp(16))
        }
        container.addView(titleView)
        container.addView(msgView)

        val pairBtn = createCinemaButton("Neu koppeln", primary = true) {
            dialog.dismiss()
            activeDeviceRevokedDialog = null
            showNativeSasPairingOverlay(
                autoAdvanceToTdlibQr = true,
                autoAdvanceToInitialSync = true
            )
        }
        val closeBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }
        container.addView(pairBtn, btnLp(0))
        container.addView(closeBtn, btnLp(dp(8)))

        chainVerticalFocusOrder(listOf(pairBtn, closeBtn))
        dialog.setView(scroll)
        activeDeviceRevokedDialog = dialog
        showStandardTvDialog(dialog, initialFocusView = pairBtn)
    }

    internal fun showPendingKeyRotationDialog(missingKeyVersion: Int?) {
        if (isFinishing || isDestroyed) return
        if (activePendingKeyRotationDialog?.isShowing == true) return
        val kvText = if (missingKeyVersion != null && missingKeyVersion > 0) "Key v$missingKeyVersion" else "neuen Key"
        lateinit var dialog: AlertDialog
        dialog = createStandardTvDialog(
            onDismissExtra = {
                if (activePendingKeyRotationDialog === dialog) {
                    activePendingKeyRotationDialog = null
                }
            }
        )
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(20), dp(18), dp(20), dp(18))
        }
        scroll.addView(container)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Warte auf neue Freigabe ($kvText) im Setup Studio"
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 19.5f else 18f
            typeface = Typeface.DEFAULT_BOLD
        }
        val msgView = TextView(this).apply {
            text = "Der Schlüssel wurde nach deiner Offline-Phase rotiert und ist für dieses Gerät noch nicht freigegeben.\n\nDein lokaler Katalog-Stand bleibt sicher unverändert, damit keine neuen Einträge verloren gehen. Sobald der neue Schlüssel im Setup Studio freigegeben wurde, tippe auf ‚Erneut prüfen‘."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = if (isTvPlatform()) 15f else 14f
            setPadding(0, dp(10), 0, dp(14))
        }
        container.addView(titleView)
        container.addView(msgView)

        val retryBtn = createCinemaButton("Erneut prüfen", primary = true) {
            dialog.dismiss()
            activePendingKeyRotationDialog = null
            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
        }
        val closeBtn = createCinemaButton("Später", primary = false) {
            dialog.dismiss()
        }
        container.addView(retryBtn, btnLp(0))
        container.addView(closeBtn, btnLp(dp(8)))

        chainVerticalFocusOrder(listOf(retryBtn, closeBtn))
        dialog.setView(scroll)
        activePendingKeyRotationDialog = dialog
        showStandardTvDialog(dialog, initialFocusView = retryBtn)
    }

    internal fun triggerFullCatalogRepairSync() {
        if (deltaSyncJob?.isActive == true) {
            Toast.makeText(this, "Sync läuft bereits — bitte kurz warten.", Toast.LENGTH_SHORT).show()
            return
        }
        Toast.makeText(this, "Starte Voll-Sync (Self-Heal) ab Revision 0 …", Toast.LENGTH_SHORT).show()
        deltaSyncJob = activityScope.launch {
            val myJob = coroutineContext[kotlinx.coroutines.Job]
            try {
                withContext(Dispatchers.IO) {
                    runCatching { catalogDb.resetCatalogCursorForFullResync() }
                }
            } finally {
                if (deltaSyncJob === myJob) {
                    deltaSyncJob = null
                }
            }
            if (!isFinishing && !isDestroyed) {
                triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
            }
        }
    }

    internal fun triggerBackgroundCatalogDeltaSync(showFeedbackOnError: Boolean = false) {
        if (deltaSyncJob?.isActive == true) return
        deltaSyncJob = activityScope.launch {
            try {
                var lastRes: TeleportLocalCatalogDb.DeltaSyncResult? = null
                var highestRotatedKv: Int? = null
                var loops = 0
                var lastJsCatalogNotifyMs = 0L
                while (isActive && loops < 20) {
                    loops++
                    val res = catalogDb.runDeltaSync(
                        serverUrl = configuredServerOrigin,
                        batchLimit = 200,
                        maxPages = 200
                    )
                    lastRes = res
                    if (res.rotatedToKeyVersion != null) {
                        highestRotatedKv = maxOf(highestRotatedKv ?: 0, res.rotatedToKeyVersion)
                    }
                    if (res.status == "synced" || res.epochResetTriggered || res.itemsDeleted > 0) {
                        val nowMs = System.currentTimeMillis()
                        if (loops == 1 || !res.hasMore || res.epochResetTriggered || res.itemsDeleted > 0 || (nowMs - lastJsCatalogNotifyMs) >= 5_000L) {
                            lastJsCatalogNotifyMs = nowMs
                            val metaJson = JSONObject().apply {
                                put("epochReset", res.epochResetTriggered)
                                put("deletedCount", res.itemsDeleted)
                                put("dbEpochId", res.dbEpochId)
                            }.toString()
                            evaluateJsOnTrustedOrigin(
                                "if(typeof window.__tpOnCatalogSynced==='function'){window.__tpOnCatalogSynced(${res.totalCatalogCount},$metaJson);}"
                            )
                        }
                    }
                    if (res.status == "synced" && res.hasMore) {
                        continue
                    }
                    break
                }
                val finalRes = lastRes ?: return@launch
                if (highestRotatedKv != null && highestRotatedKv > lastNotifiedRotatedKeyVersion && !isFinishing && !isDestroyed) {
                    lastNotifiedRotatedKeyVersion = highestRotatedKv
                    activePendingKeyRotationDialog?.let { dlg -> if (dlg.isShowing) dlg.dismiss() }
                    activePendingKeyRotationDialog = null
                    Toast.makeText(
                        this@MainActivity,
                        "Schlüssel auf v$highestRotatedKv aktualisiert",
                        Toast.LENGTH_LONG
                    ).show()
                }
                val errCodeUpper = finalRes.errorCode?.trim()?.uppercase()
                if (finalRes.status == "error" && finalRes.httpStatusCode == 403 &&
                    isNativeRevocationCode(finalRes.errorCode)
                ) {
                    handleNativeDeviceRevoked(finalRes.errorMessage)
                    return@launch
                }
                if (finalRes.status == "pending_key_envelope") {
                    showPendingKeyRotationDialog(finalRes.missingKeyVersion)
                    return@launch
                }
                if (finalRes.status == "clock_not_synced") {
                    scheduleClockSyncBootstrapRetry()
                    if (showFeedbackOnError && !isFinishing && !isDestroyed) {
                        val approxOffset = maxOf(
                            abs(authClient.getServerTimeOffsetMs()),
                            (BuildConfig.BUILD_TIMESTAMP_MS - System.currentTimeMillis()).coerceAtLeast(CLOCK_SKEW_WARN_THRESHOLD_MS)
                        )
                        showClockSkewWarningDialog(
                            skewMinutes = maxOf(1, (approxOffset / 60_000.0).roundToInt()),
                            offsetMs = approxOffset
                        )
                    }
                } else if (showFeedbackOnError && finalRes.status == "error") {
                    val translated = TeleportErrorTranslator.translateApiError(
                        statusCode = finalRes.httpStatusCode,
                        errorCode = finalRes.errorCode,
                        rawBody = finalRes.errorMessage,
                        botUsername = finalRes.botUsername ?: authClient.getCachedBotUsername()
                    )
                    showSyncErrorFeedbackDialog(translated)
                } else if (finalRes.status == "up_to_date_304") {
                    checkServerClockSkewAndNotify(forceResync = false)
                    if (showFeedbackOnError) {
                        Toast.makeText(
                            this@MainActivity,
                            "Katalog ist aktuell (${formatCountDe(finalRes.totalCatalogCount)} Titel).",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                } else if (finalRes.status == "synced") {
                    checkServerClockSkewAndNotify(forceResync = false)
                    if (showFeedbackOnError) {
                        Toast.makeText(
                            this@MainActivity,
                            "Katalog synchronisiert (${formatCountDe(finalRes.totalCatalogCount)} Titel).",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            } catch (_clockErr: ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                if (showFeedbackOnError && !isFinishing && !isDestroyed) {
                    val approxOffset = maxOf(
                        abs(authClient.getServerTimeOffsetMs()),
                        (BuildConfig.BUILD_TIMESTAMP_MS - System.currentTimeMillis()).coerceAtLeast(CLOCK_SKEW_WARN_THRESHOLD_MS)
                    )
                    showClockSkewWarningDialog(
                        skewMinutes = maxOf(1, (approxOffset / 60_000.0).roundToInt()),
                        offsetMs = approxOffset
                    )
                }
            } catch (e: Exception) {
                val caughtCode = (e as? TeleportWorkerApiException)?.errorCode?.trim()?.uppercase()
                if (e is TeleportWorkerApiException && e.statusCode == 403 &&
                    (caughtCode == "DEVICE_REVOKED" ||
                        caughtCode == "USER_REVOKED" ||
                        caughtCode == "DEVICE_OR_USER_REVOKED" ||
                        caughtCode == "USER_REVOKED_OR_INACTIVE" ||
                        caughtCode == "GUEST_PASS_OWNER_REVOKED")
                ) {
                    handleNativeDeviceRevoked(e.message)
                    return@launch
                }
                if (showFeedbackOnError && !isFinishing && !isDestroyed) {
                    val translated = TeleportErrorTranslator.translateThrowable(e, authClient.getCachedBotUsername())
                    showSyncErrorFeedbackDialog(translated)
                }
            }
        }
    }

    /**
     * Builds the clear 3-step onboarding card header for first start without Server/Pairing:
     * 1. Server-URL prüfen -> 2. QR/Code koppeln -> 3. Erster Katalog-Sync
     */
    internal fun createFocusCardDrawable(
        fillHex: String,
        borderHex: String,
        focusBorderHex: String = "#FF7A00",
        cornerDp: Int = 12,
        strokeDp: Int = 1
    ): StateListDrawable {
        val normalBg = GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(strokeDp), Color.parseColor(borderHex))
        }
        val focusedBg = GradientDrawable().apply {
            setColor(Color.parseColor("#1E293B"))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(3), Color.parseColor(focusBorderHex))
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focusedBg)
            addState(intArrayOf(android.R.attr.state_pressed), focusedBg)
            addState(intArrayOf(), normalBg)
        }
    }

    internal fun createActionCardButton(
        emoji: String,
        title: String,
        subtitle: String,
        badgeText: String = "",
        primary: Boolean = false,
        onClick: () -> Unit
    ): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            isFocusable = true
            isFocusableInTouchMode = false
            isClickable = true
            minimumHeight = dp(if (isTvPlatform()) 58 else 54)
            background = createFocusCardDrawable(
                fillHex = if (primary) "#0C4A6E" else "#162033",
                borderHex = if (primary) "#38BDF8" else "#334155"
            )
            setPadding(dp(14), dp(11), dp(14), dp(11))
            setOnClickListener { onClick() }
        }
        val iconView = TextView(this).apply {
            text = emoji
            textSize = if (isTvPlatform()) 21f else 19f
            setPadding(0, 0, dp(12), 0)
        }
        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val titleRow = TextView(this).apply {
            text = if (badgeText.isNotBlank()) "$title  ·  $badgeText" else title
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 15.5f else 14.5f
            typeface = Typeface.DEFAULT_BOLD
        }
        val subView = TextView(this).apply {
            text = subtitle
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = if (isTvPlatform()) 12.5f else 12f
            setPadding(0, dp(2), 0, 0)
        }
        textCol.addView(titleRow)
        textCol.addView(subView)

        val arrowView = TextView(this).apply {
            text = "›"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 20f
            setPadding(dp(8), 0, 0, 0)
        }
        card.addView(iconView)
        card.addView(textCol)
        card.addView(arrowView)
        return card
    }

    internal fun createStatusPillView(initialText: String, accentHex: String, onClick: () -> Unit): TextView {
        val isTv = isTvPlatform()
        return TextView(this).apply {
            text = initialText
            setTextColor(Color.WHITE)
            textSize = if (isTv) 12.5f else 11f
            typeface = Typeface.DEFAULT_BOLD
            isSingleLine = true
            isFocusable = true
            isClickable = true
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(if (isTv) 38 else 36)
            minimumWidth = dp(if (isTv) 44 else 36)
            background = createFocusCardDrawable(
                fillHex = "#162033",
                borderHex = accentHex,
                cornerDp = 16,
                strokeDp = 1
            )
            val padH = dp(if (isTv) 11 else 8)
            setPadding(padH, dp(4), padH, dp(4))
            setOnClickListener { onClick() }
        }
    }

    internal fun buildCompactStatusBar(): LinearLayout {
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B1220"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        val scroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            isFocusable = false
            isFocusableInTouchMode = false
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
        }
        val isTv = isTvPlatform()
        val pillLp = {
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { rightMargin = dp(if (isTv) 8 else 5) }
        }

        statusProfilePill = createStatusPillView("🎬 Standard", "#38BDF8") {
            openNativeProfilesAndFskDialog()
        }
        statusVipPill = createStatusPillView("★ VIP", "#F59E0B") {
            openNativeStatusAmpelDialog()
        }.apply {
            visibility = View.GONE
        }
        statusServerPill = createStatusPillView("🟢 Status", "#34D399") {
            if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
                Toast.makeText(this, "Gast-Profil: Status-Einstellungen gesperrt.", Toast.LENGTH_SHORT).show()
                return@createStatusPillView
            }
            openNativeStatusAmpelDialog()
        }
        statusTdlibPill = createStatusPillView("⚪ TDLib", "#64748B") {
            if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
                Toast.makeText(this, "Gast-Profil: TDLib-Setup gesperrt.", Toast.LENGTH_SHORT).show()
                return@createStatusPillView
            }
            showNativeTdlibQrOverlay()
        }
        statusUploadPill = createStatusPillView("⬆️ Upload", "#FB7185") {
            openNativeAdminUploaderAndVaultDialog()
        }.apply {
            visibility = View.GONE
        }
        statusMenuPill = createStatusPillView("☰ Menü", "#0EA5E9") {
            if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
                Toast.makeText(this, "Gast-Profil: Menü gesperrt.", Toast.LENGTH_SHORT).show()
                return@createStatusPillView
            }
            openNativeOptionsDialog()
        }.apply {
            gravity = Gravity.CENTER
        }

        val barPills = listOf(statusProfilePill, statusVipPill, statusServerPill, statusTdlibPill, statusUploadPill, statusMenuPill)
        chainHorizontalFocusOrder(barPills)

        val rowPadH = if (isTvPlatform()) tvOverscanPaddingPx(10, 6).first else dp(10)
        row.setPadding(rowPadH, dp(6), rowPadH, dp(6))
        row.addView(statusProfilePill, pillLp())
        row.addView(statusVipPill, pillLp())
        row.addView(statusServerPill, pillLp())
        row.addView(statusTdlibPill, pillLp())
        row.addView(statusUploadPill, pillLp())
        row.addView(statusMenuPill, pillLp())
        scroll.addView(row)

        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#1E293B"))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
        }
        outer.addView(scroll)
        outer.addView(divider)
        return outer
    }

    internal fun buildUpdateBanner(): LinearLayout {
        val isTv = isTvPlatform()
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0D1B2E"))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(
                dp(if (isTv) 16 else 10),
                dp(if (isTv) 6 else 5),
                dp(if (isTv) 16 else 10),
                dp(if (isTv) 6 else 5)
            )
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        updateBannerText = TextView(this).apply {
            text = "Update verfügbar"
            setTextColor(Color.parseColor("#E0F2FE"))
            textSize = if (isTv) 13.5f else 12.5f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(10)
            }
        }

        fun createBannerActionButton(label: String, primary: Boolean, onClick: () -> Unit): Button {
            val baseBg = GradientDrawable().apply {
                setColor(Color.parseColor(if (primary) "#0284C7" else "#1E293B"))
                cornerRadius = dp(999).toFloat()
                setStroke(dp(1), Color.parseColor(if (primary) "#38BDF8" else "#475569"))
            }
            val focusBg = GradientDrawable().apply {
                setColor(Color.parseColor(if (primary) "#0369A1" else "#334155"))
                cornerRadius = dp(999).toFloat()
                setStroke(dp(2), Color.parseColor("#7DD3FC"))
            }
            val states = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), focusBg)
                addState(intArrayOf(android.R.attr.state_pressed), focusBg)
                addState(intArrayOf(), baseBg)
            }
            return Button(this).apply {
                id = View.generateViewId()
                text = label
                isAllCaps = false
                setTextColor(Color.WHITE)
                textSize = if (isTv) 13f else 12f
                typeface = Typeface.DEFAULT_BOLD
                background = states
                minHeight = dp(if (isTv) 38 else 36)
                minimumHeight = dp(if (isTv) 38 else 36)
                minWidth = dp(44)
                minimumWidth = dp(44)
                setPadding(dp(if (isTv) 14 else 11), dp(4), dp(if (isTv) 14 else 11), dp(4))
                isFocusable = true
                isFocusableInTouchMode = false
                setOnClickListener { onClick() }
            }
        }

        updateBannerInstallBtn = createBannerActionButton("Jetzt installieren", primary = true) {
            if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
                updateUpdateBannerVisibility()
                return@createBannerActionButton
            }
            openNativeAppUpdateDialog()
        }
        updateBannerDismissBtn = createBannerActionButton("Später", primary = false) {
            val info = pendingBannerUpdateInfo
            dismissedUpdateBannerKey = info?.let { "${it.remoteVersionCode ?: -1}:${it.remoteVersionName}" }
            updateUpdateBannerVisibility()
            if (::webView.isInitialized && webView.visibility == View.VISIBLE && !isAnyNativeOverlayVisible()) {
                webView.requestFocus()
            }
        }

        row.addView(updateBannerText)
        row.addView(
            updateBannerInstallBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { rightMargin = dp(8) }
        )
        row.addView(
            updateBannerDismissBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )
        chainHorizontalFocusOrder(listOf(updateBannerInstallBtn, updateBannerDismissBtn))

        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#1D4ED8"))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
        }
        outer.addView(row)
        outer.addView(divider)
        return outer
    }

    internal fun showApkUpdateBanner(info: TeleportAppUpdater.UpdateCheckInfo) {
        if (isFinishing || isDestroyed || !::updateBannerContainer.isInitialized) return
        pendingBannerUpdateInfo = info
        val versionLabel = info.remoteVersionName.trim().ifEmpty { (info.remoteVersionCode ?: "").toString() }
        updateBannerText.text = "Update v$versionLabel verfügbar"
        updateUpdateBannerVisibility()
    }

    internal fun updateUpdateBannerVisibility() {
        if (!::updateBannerContainer.isInitialized) return
        val info = pendingBannerUpdateInfo
        val isGuest = runCatching { HouseholdProfileStore.getActiveProfile(this).isGuest }.getOrDefault(false)
        val hideForOverlay = customVideoView != null || isAnyNativeOverlayVisible()
        val bannerKey = info?.let { "${it.remoteVersionCode ?: -1}:${it.remoteVersionName}" }
        val shouldShow = info != null &&
            info.configured &&
            info.hasUpdate &&
            !isGuest &&
            !hideForOverlay &&
            bannerKey != dismissedUpdateBannerKey
        updateBannerContainer.visibility = if (shouldShow) View.VISIBLE else View.GONE
        syncTopBarAndBannerFocusLinks()
    }

    internal fun syncTopBarAndBannerFocusLinks() {
        val webId = if (::webView.isInitialized) webView.id else View.NO_ID
        val bannerVisible = ::updateBannerContainer.isInitialized && updateBannerContainer.visibility == View.VISIBLE
        val statusVisible = ::statusBarContainer.isInitialized && statusBarContainer.visibility == View.VISIBLE
        val downFromStatusId = when {
            bannerVisible && ::updateBannerInstallBtn.isInitialized -> updateBannerInstallBtn.id
            else -> webId
        }
        if (::statusProfilePill.isInitialized) {
            listOf(
                statusProfilePill,
                statusVipPill,
                statusServerPill,
                statusTdlibPill,
                statusUploadPill,
                statusMenuPill
            ).forEach { pill ->
                pill.nextFocusDownId = downFromStatusId
                pill.nextFocusUpId = pill.id
            }
        }
        if (::updateBannerInstallBtn.isInitialized && ::updateBannerDismissBtn.isInitialized) {
            chainHorizontalFocusOrder(listOf(updateBannerInstallBtn, updateBannerDismissBtn))
            val upFromBannerInstallId = if (statusVisible && ::statusProfilePill.isInitialized) {
                statusProfilePill.id
            } else {
                updateBannerInstallBtn.id
            }
            val upFromBannerDismissId = if (statusVisible && ::statusMenuPill.isInitialized) {
                statusMenuPill.id
            } else {
                updateBannerDismissBtn.id
            }
            updateBannerInstallBtn.nextFocusUpId = upFromBannerInstallId
            updateBannerDismissBtn.nextFocusUpId = upFromBannerDismissId
            updateBannerInstallBtn.nextFocusDownId = if (webId != View.NO_ID) webId else updateBannerInstallBtn.id
            updateBannerDismissBtn.nextFocusDownId = if (webId != View.NO_ID) webId else updateBannerDismissBtn.id
        }
    }

    internal fun chainVerticalFocusOrder(views: List<View>) {
        val visible = views.filter { it.visibility == View.VISIBLE }
        if (visible.isEmpty()) return
        visible.forEach { if (it.id == View.NO_ID) it.id = View.generateViewId() }
        for (i in visible.indices) {
            visible[i].nextFocusUpId = if (i > 0) visible[i - 1].id else visible[i].id
            visible[i].nextFocusDownId = if (i < visible.lastIndex) visible[i + 1].id else visible[i].id
        }
    }

    internal fun chainHorizontalFocusOrder(views: List<View>) {
        val visible = views.filter { it.visibility == View.VISIBLE }
        if (visible.isEmpty()) return
        visible.forEach { if (it.id == View.NO_ID) it.id = View.generateViewId() }
        for (i in visible.indices) {
            visible[i].nextFocusLeftId = if (i > 0) visible[i - 1].id else visible[i].id
            visible[i].nextFocusRightId = if (i < visible.lastIndex) visible[i + 1].id else visible[i].id
        }
    }

    internal fun startLiveStatusObservers() {
        activityScope.launch {
            TdLibUploadWorker.liveProgressFlow.collect { progress ->
                latestUploadProgress = progress
                refreshStatusBarPills()
                val pBar = uploadDialogProgressBar
                val pTxt = uploadDialogProgressText
                if (pBar != null && pTxt != null) {
                    if (progress == null) {
                        pBar.progress = 0
                        pTxt.text = "Kein aktiver Upload — bereit für Modus A oder Modus B."
                    } else {
                        pBar.progress = progress.percent
                        val mbDone = progress.bytesProcessedGlobal / (1024L * 1024L)
                        val mbTotal = (progress.totalBytesGlobal / (1024L * 1024L)).coerceAtLeast(1L)
                        val speedHint = if (progress.rateLimitKbps > 0) " · Limit ${progress.rateLimitKbps} KB/s" else ""
                        pTxt.text = "${progress.phase} · ${progress.percent}% ($mbDone/$mbTotal MB · Teil ${progress.currentPartIndex + 1}/${progress.totalParts}$speedHint)"
                    }
                }
            }
        }
        activityScope.launch {
            TelePortApplication.tdLibManager(this@MainActivity).authUiState.collect {
                refreshStatusBarPills()
            }
        }
    }

    internal fun refreshStatusBarPills() {
        if (!::statusBarContainer.isInitialized || isFinishing || isDestroyed) return
        val activeProfile = runCatching { HouseholdProfileStore.getActiveProfile(this) }.getOrNull()
        val pinUnlocked = runCatching { HouseholdProfileStore.isActivePinUnlocked(this) }.getOrDefault(false)
        val isTv = isTvPlatform()
        if (activeProfile != null) {
            lastPlayedProfileId = activeProfile.id
            val lockIcon = when {
                activeProfile.isGuest -> if (isTv) " (Gast)" else " Gast"
                activeProfile.hasPin && pinUnlocked -> " 🔓"
                activeProfile.hasPin -> " 🔒"
                else -> ""
            }
            statusProfilePill.text = if (isTv) {
                "${activeProfile.avatarEmoji} ${activeProfile.name} · FSK ${activeProfile.maxFskAge}$lockIcon"
            } else {
                val shortName = activeProfile.name
                    .replace(" (Admin)", "")
                    .trim()
                    .take(10)
                    .ifEmpty { "Profil" }
                "${activeProfile.avatarEmoji} $shortName · ${activeProfile.maxFskAge}$lockIcon"
            }
        }

        val isOfflineOrigin = configuredServerOrigin == null || ServerConfigStore.isOfflineOrigin(configuredServerOrigin)
        statusServerPill.text = if (isTv) {
            if (isOfflineOrigin) "🟡 Offline-GUI" else "🟢 Server aktiv"
        } else {
            if (isOfflineOrigin) "🟡 Offline" else "🟢 Online"
        }

        val tdReady = isTdlibSessionReady
        val tdState = TelePortApplication.tdLibManager(this).authUiState.value
        statusTdlibPill.text = if (isTv) {
            when {
                tdReady -> "⚡ TDLib Bereit"
                tdState is TdLibManager.AuthUiState.WaitingForApiCredentials -> "🔑 BYO-API nötig"
                tdState is TdLibManager.AuthUiState.WaitQrCode -> "📷 QR scannen"
                else -> "⚪ TDLib Login"
            }
        } else {
            when {
                tdReady -> "⚡ TDLib"
                tdState is TdLibManager.AuthUiState.WaitingForApiCredentials -> "🔑 API"
                tdState is TdLibManager.AuthUiState.WaitQrCode -> "📷 QR"
                else -> "⚪ Login"
            }
        }
        statusMenuPill.text = if (isTv) "☰ Menü" else "☰"

        val showVipBadge = cachedVipState || cachedPairedKeyringState == true
        statusVipPill.visibility = if (showVipBadge) View.VISIBLE else View.GONE

        val prog = latestUploadProgress
        if (prog != null && !prog.phase.equals("Abgeschlossen", ignoreCase = true) && prog.percent < 100) {
            statusUploadPill.visibility = View.VISIBLE
            statusUploadPill.text = "⬆️ ${prog.percent}% (${prog.currentPartIndex + 1}/${prog.totalParts})"
        } else if (prog != null && prog.percent == 100) {
            statusUploadPill.visibility = View.VISIBLE
            statusUploadPill.text = "✅ Upload 100%"
        } else {
            statusUploadPill.visibility = View.GONE
        }
        chainHorizontalFocusOrder(
            listOf(statusProfilePill, statusVipPill, statusServerPill, statusTdlibPill, statusUploadPill, statusMenuPill)
        )
        updateStatusBarVisibility()
    }

    internal fun updateStatusBarVisibility() {
        if (!::statusBarContainer.isInitialized) return
        val hideForOverlay =
            statusBarUserHidden ||
                customVideoView != null ||
                (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE) ||
                (::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE) ||
                (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)
        statusBarContainer.visibility = if (hideForOverlay) View.GONE else View.VISIBLE
        updateUpdateBannerVisibility()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_CODE_SAF_VIDEO_PICK && resultCode == RESULT_OK) {
            val uri = data?.data ?: return
            try {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_e: Exception) {
                TdLibSinglePassUploader.takePersistableReadPermission(this, uri)
            }
            selectedSafVideoUri = uri
            safSelectionCallback?.invoke(uri)
            val safeUriStr = escapeJsonForJs(JSONObject.quote(uri.toString()))
            evaluateJsOnTrustedOrigin(
                "if(typeof window.__tpOnNativeSafVideoSelected==='function'){window.__tpOnNativeSafVideoSelected($safeUriStr);}"
            )
        }
    }

    internal enum class CheckpointResumeResult {
        RESUMED,
        NOT_FOUND_OR_INVALID,
        CLOCK_NOT_SYNCED
    }

    internal fun resumeUploadCheckpointById(jobId: String): CheckpointResumeResult {
        if (!keystoreVault.isClockSyncedForKeystore()) {
            scheduleClockSyncBootstrapRetry()
            return CheckpointResumeResult.CLOCK_NOT_SYNCED
        }
        val uploader = TdLibSinglePassUploader(this)
        return try {
            val cp = uploader.loadEncryptedCheckpoint(jobId)
                ?: return CheckpointResumeResult.NOT_FOUND_OR_INVALID
            val wifiOnly = TdLibUploadWorker.isWifiOnlyRequired(this)
            val resumedSpec = cp.toUploadJobSpec(
                rateLimitOverrideKbps = TdLibUploadWorker.getUploadRateLimitKbps(this)
            )
            requestPostNotificationsPermissionIfNeeded()
            TdLibUploadWorker.enqueueUploadJob(
                context = this,
                spec = resumedSpec,
                requireUnmeteredWifiOverride = wifiOnly
            )
            CheckpointResumeResult.RESUMED
        } catch (_clockErr: ClockNotSyncedException) {
            scheduleClockSyncBootstrapRetry()
            CheckpointResumeResult.CLOCK_NOT_SYNCED
        }
    }

    private fun resolveTelegramNativeUri(parsedUri: Uri): Uri? {
        val scheme = parsedUri.scheme?.lowercase().orEmpty()
        if (scheme == "tg") return parsedUri
        val host = parsedUri.host?.lowercase().orEmpty()
        if (host != "t.me" && host != "telegram.me" && host != "www.t.me") return null
        val segments = parsedUri.pathSegments.orEmpty().filter { it.isNotBlank() }
        if (segments.isEmpty()) return null
        if (segments[0].equals("c", ignoreCase = true) && segments.size >= 2) {
            val ch = segments[1]
            if (!ch.all { it.isDigit() }) return null
            return when {
                segments.size >= 4 && segments[2].all { it.isDigit() } && segments[3].all { it.isDigit() } ->
                    Uri.parse("tg://privatepost?channel=$ch&post=${segments[3]}&thread=${segments[2]}")
                segments.size >= 3 && segments[2].all { it.isDigit() } ->
                    Uri.parse("tg://privatepost?channel=$ch&post=${segments[2]}")
                else ->
                    Uri.parse("tg://privatepost?channel=$ch")
            }
        }
        val domain = segments[0]
        if (!domain.matches(Regex("^[A-Za-z0-9_]{3,64}$"))) return null
        val post = if (segments.size >= 2 && segments[1].all { it.isDigit() }) segments[1] else ""
        val startParam = parsedUri.getQueryParameter("start").orEmpty().trim()
        val builder = Uri.Builder()
            .scheme("tg")
            .authority("resolve")
            .appendQueryParameter("domain", domain)
        if (post.isNotEmpty()) builder.appendQueryParameter("post", post)
        if (startParam.isNotEmpty()) builder.appendQueryParameter("start", startParam)
        return builder.build()
    }

    private fun preferredPackagesForExternalUri(parsedUri: Uri, isTv: Boolean): List<String> {
        val host = parsedUri.host?.lowercase().orEmpty()
        val scheme = parsedUri.scheme?.lowercase().orEmpty()
        if (scheme == "tg" || host == "t.me" || host == "telegram.me" || host == "www.t.me") {
            return listOf(
                "org.telegram.messenger",
                "org.telegram.messenger.web",
                "org.thunderdog.challegram",
                "tw.nekomimi.nekogram",
                "org.telegram.plus"
            )
        }
        return when {
            host.endsWith("netflix.com") ->
                if (isTv) listOf("com.netflix.ninja", "com.netflix.mediaclient")
                else listOf("com.netflix.mediaclient", "com.netflix.ninja")
            host.endsWith("disneyplus.com") -> listOf("com.disney.disneyplus")
            host.endsWith("amazon.de") || host.endsWith("primevideo.com") ->
                if (isTv) listOf("com.amazon.amazonvideo.livingroom", "com.amazon.firebat", "com.amazon.avod.thirdpartyclient")
                else listOf("com.amazon.avod.thirdpartyclient", "com.amazon.amazonvideo.livingroom")
            host.endsWith("tv.apple.com") ->
                listOf("com.apple.atve.androidtv.appletv", "com.apple.atve.amazon.appletv", "com.apple.atve.sony.appletv")
            host.endsWith("wowtv.de") -> listOf("com.sky.skyonline")
            host.endsWith("paramountplus.com") -> listOf("com.cbs.ca", "com.cbs.ott")
            host.endsWith("crunchyroll.com") -> listOf("com.crunchyroll.crunchyroid")
            host.endsWith("rtl.de") -> listOf("de.rtli.tvnow")
            host.endsWith("joyn.de") -> listOf("de.prosiebensat1digital.seventv")
            host.endsWith("magentatv.de") -> listOf("de.telekom.entertaintv")
            host.endsWith("ardmediathek.de") ->
                if (isTv) listOf("de.swr.avp.ard.tv", "de.swr.ard.avp.mobile.android.phone")
                else listOf("de.swr.ard.avp.mobile.android.phone", "de.swr.avp.ard.tv")
            host.endsWith("mubi.com") -> listOf("com.mubi")
            host == "youtu.be" || host == "youtube.com" || host.endsWith(".youtube.com") ->
                if (isTv) {
                    listOf(
                        "com.teamsmart.videomanager.tv",
                        "com.liskovsoft.smarttubetv.beta",
                        "com.liskovsoft.smarttubetv2.beta",
                        "com.liskovsoft.videomanager",
                        "com.google.android.youtube.tv",
                        "com.amazon.firetv.youtube",
                        "com.google.android.youtube"
                    )
                } else {
                    listOf(
                        "app.revanced.android.youtube",
                        "com.google.android.youtube",
                        "com.teamsmart.videomanager.tv",
                        "com.liskovsoft.smarttubetv.beta",
                        "com.google.android.youtube.tv"
                    )
                }
            else -> emptyList()
        }
    }

    private fun resolveYoutubeSearchQuery(parsedUri: Uri): String? {
        val host = (parsedUri.host ?: "").lowercase(Locale.ROOT)
        if (host != "youtube.com" && !host.endsWith(".youtube.com")) return null
        val path = (parsedUri.path ?: "").lowercase(Locale.ROOT)
        if (!path.startsWith("/results")) return null
        val q = (parsedUri.getQueryParameter("search_query") ?: "").trim()
        if (q.isEmpty()) return null
        return q.take(160)
    }

    internal fun openSafeExternalIntent(url: String, isTelegram: Boolean = false, isOtpAuth: Boolean = false) {
        val trimmed = url.trim()
        val parsedUri = try {
            Uri.parse(trimmed)
        } catch (_e: Exception) {
            null
        }
        val scheme = parsedUri?.scheme?.lowercase().orEmpty()
        if (parsedUri == null || (scheme != "https" && scheme != "tg" && scheme != "otpauth")) {
            return
        }
        val isTv = ServerConfigStore.isTvPlatform(platformName)
        val tgNativeUri = if (!isOtpAuth) resolveTelegramNativeUri(parsedUri) else null
        val ytSearchQuery = if (!isOtpAuth && tgNativeUri == null) resolveYoutubeSearchQuery(parsedUri) else null
        val preferredPkgs = if (!isOtpAuth) preferredPackagesForExternalUri(parsedUri, isTv) else emptyList()
        val targetUris = buildList {
            if (tgNativeUri != null) add(tgNativeUri)
            add(parsedUri)
        }

        // 1. Prefer installed native app (SmartTube / YouTube TV, Telegram client, or streaming app like Netflix / Disney+ / Prime Video)
        for (pkg in preferredPkgs) {
            if (ytSearchQuery != null) {
                // SmartTubeNext, YouTube for Android TV, Fire TV YouTube & YouTube Mobile all handle ACTION_SEARCH cleanly
                try {
                    val searchIntent = Intent(Intent.ACTION_SEARCH).apply {
                        setPackage(pkg)
                        putExtra(SearchManager.QUERY, ytSearchQuery)
                        putExtra("query", ytSearchQuery)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(searchIntent)
                    return
                } catch (_ignored: Exception) {
                    // Package not installed or does not expose ACTION_SEARCH -> try ACTION_VIEW with search_query
                }
            }
            for (candidateUri in targetUris) {
                try {
                    val targetedIntent = Intent(Intent.ACTION_VIEW, candidateUri).apply {
                        setPackage(pkg)
                        if (ytSearchQuery != null) {
                            putExtra("search_query", ytSearchQuery)
                        }
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(targetedIntent)
                    return
                } catch (_ignored: Exception) {
                    // Package not installed or URI not supported by this package -> try next candidate
                }
            }
        }

        // 2. Generic system deep-link / browser fallback
        for (candidateUri in targetUris) {
            try {
                val intent = Intent(Intent.ACTION_VIEW, candidateUri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
                return
            } catch (_ignored: Exception) {
                // Try next fallback URI
            }
        }

        val effectiveIsTelegram = isTelegram || tgNativeUri != null
        val msg = when {
            isOtpAuth -> "Keine Authenticator-App gefunden. Nutze stattdessen den manuellen Setup-Schlüssel."
            effectiveIsTelegram && isTv ->
                "Telegram ist auf diesem Fernseher nicht installiert. Nutze den 2-Schritt-SAS-QR-Code über dein Handy."
            ytSearchQuery != null && isTv ->
                "Keine YouTube- oder SmartTube-App gefunden. Installiere YouTube oder SmartTube für Trailer."
            else -> "Keine passende App zum Öffnen dieses Links gefunden."
        }
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
    }

    /**
     * Resolves opaque playback references (`media_id`, `season`, `episode`, `preferred_source_id`)
     * strictly natively via SQLCipher (`TeleportLocalCatalogDb`) or authenticated Worker fetch,
     * NEVER trusting or persisting stream keys from WebView JS, and hands off keys to the isolated
     * `:player` process via `PlaybackSessionBridgeService` (non-exported Bound Service + anonymous pipe).
     */
    internal fun launchNativePlayerWithPayload(jsonPayload: String) {
        val trimmed = jsonPayload.trim()
        if (!trimmed.startsWith("{")) return
        try {
            val parsed = JSONObject(trimmed)
            val mediaId = parsed.optString("media_id", "").trim()
            if (mediaId.isEmpty()) {
                Toast.makeText(this, "Ungültige Playback-Referenz (media_id fehlt).", Toast.LENGTH_SHORT).show()
                return
            }
            TeleportCryptoV2.requireValidContractId(mediaId, "media_id")

            val preferredSourceId = parsed.optString("preferred_source_id", "")
                .ifBlank { parsed.optString("source_id", "") }
                .trim()
            if (preferredSourceId.isNotEmpty()) {
                TeleportCryptoV2.requireValidContractId(preferredSourceId, "source_id")
            }

            val activeProfile = HouseholdProfileStore.getActiveProfile(this)
            val profileId = activeProfile.id
            val pinUnlockedNow = HouseholdProfileStore.isActivePinUnlocked(this)
            val payloadFskAge = if (parsed.has("fsk_age") && !parsed.isNull("fsk_age")) {
                parsed.optInt("fsk_age", -1).takeIf { it in 0..18 }
            } else {
                null
            }
            if (payloadFskAge != null && !HouseholdProfileStore.isContentAllowed(
                    fskAge = payloadFskAge,
                    profile = activeProfile,
                    isPinTemporarilyUnlocked = pinUnlockedNow
                )
            ) {
                Toast.makeText(
                    this,
                    "FSK $payloadFskAge ist für Profil «${activeProfile.name}» (max. FSK ${activeProfile.maxFskAge}) gesperrt.",
                    Toast.LENGTH_LONG
                ).show()
                return
            }
            val season = parsed.optInt("season", 0).coerceAtLeast(0)
            val episode = parsed.optInt("episode", 0).coerceAtLeast(0)
            val title = parsed.optString("title", "").trim()
            val episodeTitle = parsed.optString("episode_title", "").trim()
            val resumePositionSec = parsed.optInt("resume_position_sec", 0).coerceAtLeast(0)
            val startFromBeginning = parsed.optBoolean("start_from_beginning", false)

            // Strip any untrusted key fields before storing as pending reference
            val opaqueRefJson = JSONObject().apply {
                put("media_id", mediaId)
                put("profile_id", profileId)
                put("season", season)
                put("episode", episode)
                put("title", title)
                put("episode_title", episodeTitle)
                put("resume_position_sec", resumePositionSec)
                put("start_from_beginning", startFromBeginning)
                if (payloadFskAge != null) {
                    put("fsk_age", payloadFskAge)
                }
                if (preferredSourceId.isNotEmpty()) {
                    put("preferred_source_id", preferredSourceId)
                }
            }.toString()

            // Ensure TDLib is authorized (and has valid Server or BYO API credentials) before entering PlayerActivity
            if (!isTdlibNativeAuthorized()) {
                val tdState = TelePortApplication.tdLibManager(this).authUiState.value
                pendingPlaybackPayloadAfterTdlibAuth = opaqueRefJson
                val promptMsg = if (tdState is TdLibManager.AuthUiState.WaitingForApiCredentials) {
                    "Eigene Telegram API-Daten erforderlich – öffne Einrichtung…"
                } else {
                    "Telegram-Anmeldung für Direct-Stream erforderlich…"
                }
                Toast.makeText(this, promptMsg, Toast.LENGTH_SHORT).show()
                showNativeTdlibQrOverlay()
                return
            }

            activityScope.launch(Dispatchers.IO) {
                val dbFskAge = try { catalogDb.resolveMediaFskAge(mediaId) } catch (_: Exception) { null }
                val effectiveFsk = listOfNotNull(payloadFskAge, dbFskAge).maxOrNull()
                val blockedByFsk = if (effectiveFsk != null) {
                    !HouseholdProfileStore.isContentAllowed(
                        fskAge = effectiveFsk,
                        profile = activeProfile,
                        isPinTemporarilyUnlocked = HouseholdProfileStore.isActivePinUnlocked(this@MainActivity)
                    )
                } else {
                    (activeProfile.isGuest || activeProfile.maxFskAge < 18) &&
                        !HouseholdProfileStore.isActivePinUnlocked(this@MainActivity)
                }
                if (blockedByFsk) {
                    withContext(Dispatchers.Main) {
                        if (!isFinishing && !isDestroyed) {
                            val msg = if (effectiveFsk != null) {
                                "FSK $effectiveFsk ist für Profil «${activeProfile.name}» (max. FSK ${activeProfile.maxFskAge}) gesperrt."
                            } else {
                                "Altersfreigabe unbekannt – für Profil «${activeProfile.name}» (max. FSK ${activeProfile.maxFskAge}) gesperrt."
                            }
                            Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
                        }
                    }
                    return@launch
                }
                val outcome = resolveNativePlaybackSourcesOutcome(
                    mediaId = mediaId,
                    profileId = profileId,
                    season = season,
                    episode = episode,
                    title = title,
                    episodeTitle = episodeTitle,
                    resumePositionSec = resumePositionSec,
                    startFromBeginning = startFromBeginning,
                    preferredSourceId = preferredSourceId
                )
                val resolvedNativePayload = outcome.payloadJson
                var handoverSucceeded = true
                if (!resolvedNativePayload.isNullOrBlank()) {
                    // Release main-process exclusive TDLib lock on `noBackupFilesDir/tdlib_db` before `:player` opens it
                    val tdManager = TelePortApplication.tdLibManager(this@MainActivity)
                    handoverSucceeded = tdManager.suspendForProcessHandover(timeoutMs = 5_000L)
                    if (!handoverSucceeded) {
                        delay(350L)
                        handoverSucceeded = tdManager.suspendForProcessHandover(timeoutMs = 3_000L)
                    }
                }
                withContext(Dispatchers.Main) {
                    if (isFinishing || isDestroyed) return@withContext
                    if (outcome.rotatedToKeyVersion != null) {
                        Toast.makeText(
                            this@MainActivity,
                            "Schlüssel auf v${outcome.rotatedToKeyVersion} aktualisiert",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    if (outcome.deviceRevoked) {
                        handleNativeDeviceRevoked(outcome.errorMessage)
                        return@withContext
                    }
                    if (outcome.missingKeyVersion != null) {
                        showPendingKeyRotationDialog(outcome.missingKeyVersion)
                        return@withContext
                    }
                    if (outcome.botNotStarted) {
                        val translated = TeleportErrorTranslator.translateApiError(
                            statusCode = 403,
                            errorCode = TeleportErrorTranslator.CODE_BOT_CHAT_NOT_STARTED,
                            botUsername = outcome.botUsername ?: authClient.getCachedBotUsername()
                        )
                        showSyncErrorFeedbackDialog(translated)
                        return@withContext
                    }
                    if (outcome.storageChannelsEmpty) {
                        showSyncErrorFeedbackDialog(
                            TeleportErrorTranslator.TranslatedError(
                                errorCode = "STORAGE_CHANNELS_EMPTY",
                                userMessage = "Keine aktiven Speicherkanäle konfiguriert — bitte im Setup Studio mindestens einen Speicherkanal aktivieren.",
                                showOpenBotStartButton = false,
                                showOfflineFallbackHint = false
                            )
                        )
                        return@withContext
                    }
                    if (outcome.retryAfterSec != null) {
                        Toast.makeText(
                            this@MainActivity,
                            "Telegram FloodWait (429) – bitte ${outcome.retryAfterSec} s warten und erneut versuchen.",
                            Toast.LENGTH_LONG
                        ).show()
                        return@withContext
                    }
                    if (resolvedNativePayload.isNullOrBlank()) {
                        Toast.makeText(
                            this@MainActivity,
                            outcome.errorMessage ?: "Stream-Quellen konnten nativ nicht entschlüsselt werden.",
                            Toast.LENGTH_LONG
                        ).show()
                        return@withContext
                    }
                    if (!handoverSucceeded) {
                        Toast.makeText(
                            this@MainActivity,
                            "Telegram-Engine schließt noch – bitte Stream in einem Moment erneut starten.",
                            Toast.LENGTH_LONG
                        ).show()
                        return@withContext
                    }

                    // Save D-Pad focus & aggressively release offscreen posters/trailer iframes before :player allocates MediaCodec RAM
                    evaluateJsOnTrustedOrigin(
                        "window.__saveFocusBeforeStreamClient&&window.__saveFocusBeforeStreamClient();" +
                            "window.__tpTrimMemoryFromNativeClient&&window.__tpTrimMemoryFromNativeClient(true);"
                    )
                    TeleportImageCache.trimMemory(this@MainActivity)
                    val playbackToken = PlaybackSessionBridgeService.registerPlaybackPayload(resolvedNativePayload)
                    lastPlayedMediaId = mediaId
                    lastPlayedProfileId = profileId
                    lastPlayedSeason = season
                    lastPlayedEpisode = episode
                    returnedFromPlayerActivity = true

                    // Suspend WebView renderer/timers immediately before entering PlayerActivity (protects 1-GB Fire TV RAM)
                    webView.onPause()
                    webView.pauseTimers()

                    val playerIntent = Intent(this@MainActivity, PlayerActivity::class.java).apply {
                        putExtra(EXTRA_PLAYBACK_SESSION_HANDLE, playbackToken)
                    }
                    startActivity(playerIntent)
                }
            }
        } catch (e: Exception) {
            Toast.makeText(
                this,
                "Stream-Start fehlgeschlagen: ${e.localizedMessage ?: "Ungültige Referenz"}",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private data class NativePlaybackResolveOutcome(
        val payloadJson: String? = null,
        val deviceRevoked: Boolean = false,
        val botNotStarted: Boolean = false,
        val botUsername: String? = null,
        val storageChannelsEmpty: Boolean = false,
        val retryAfterSec: Int? = null,
        val missingKeyVersion: Int? = null,
        val rotatedToKeyVersion: Int? = null,
        val errorMessage: String? = null
    )

    /**
     * Resolves and decrypts `media_sources` strictly inside native Kotlin (SQLCipher local DB first,
     * falling back to authenticated Worker fetch + ciphertext-only caching). Never accepts keys from JS.
     */
    internal suspend fun resolveNativePlaybackSourcesPayload(
        mediaId: String,
        profileId: String,
        season: Int,
        episode: Int,
        title: String,
        episodeTitle: String,
        resumePositionSec: Int,
        startFromBeginning: Boolean,
        preferredSourceId: String
    ): String? {
        return resolveNativePlaybackSourcesOutcome(
            mediaId = mediaId,
            profileId = profileId,
            season = season,
            episode = episode,
            title = title,
            episodeTitle = episodeTitle,
            resumePositionSec = resumePositionSec,
            startFromBeginning = startFromBeginning,
            preferredSourceId = preferredSourceId
        ).payloadJson
    }

    private suspend fun resolveNativePlaybackSourcesOutcome(
        mediaId: String,
        profileId: String,
        season: Int,
        episode: Int,
        title: String,
        episodeTitle: String,
        resumePositionSec: Int,
        startFromBeginning: Boolean,
        preferredSourceId: String
    ): NativePlaybackResolveOutcome {
        var resolvedSchemaVersion = 1
        var resolvedSources = JSONArray()
        var rotatedToKeyVersion: Int? = null

        // 1. Primary: decrypt from local SQLCipher media_sources using TeleportKeystoreVault Live-App-Keys
        try {
            val localObj = JSONObject(catalogDb.getMediaSourcesJson(mediaId, season, episode))
            val localSources = localObj.optJSONArray("sources")
            if (localSources != null && localSources.length() > 0) {
                resolvedSchemaVersion = localObj.optInt("schema_version", 1)
                resolvedSources = localSources
            }
        } catch (_e: Exception) {}

        // 2. Fallback: fetch encrypted_sources_b64u natively from Worker, cache ciphertext only, decrypt in RAM
        if (resolvedSources.length() == 0) {
            val origin = configuredServerOrigin
                ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
            if (!origin.isNullOrBlank() && origin != TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN) {
                try {
                    val path = "/api/media/${Uri.encode(mediaId)}/sources?season=$season&episode=$episode"
                    val resp = authClient.executeAuthenticatedRequestWithAutoRetry(
                        method = "GET",
                        path = path,
                        serverUrl = origin
                    )
                    val parsedJson = resp.json ?: resp.bodyText.takeIf { it.isNotBlank() }?.let {
                        try {
                            JSONObject(it)
                        } catch (_e: Exception) {
                            null
                        }
                    }

                    if (!resp.isSuccessful) {
                        val errCode = TeleportErrorTranslator.extractErrorCode(resp.bodyText, parsedJson)
                        if (resp.statusCode == 403 &&
                            isNativeRevocationCode(errCode, parsedJson?.optBoolean("device_revoked", false) == true)
                        ) {
                            return NativePlaybackResolveOutcome(
                                deviceRevoked = true,
                                errorMessage = "Dieses Gerät wurde abgemeldet."
                            )
                        }
                        if (resp.statusCode == 403 && errCode == TeleportErrorTranslator.CODE_BOT_CHAT_NOT_STARTED) {
                            return NativePlaybackResolveOutcome(
                                botNotStarted = true,
                                botUsername = TeleportErrorTranslator.extractBotUsername(resp.bodyText, parsedJson)
                            )
                        }
                        if (resp.statusCode == 429 || errCode == "RATE_LIMITED" || errCode == "TOO_MANY_REQUESTS") {
                            val secFromJson = parsedJson?.optInt("retry_after_sec", 0) ?: 0
                            val msFromJson = parsedJson?.optLong("retry_after_ms", 0L) ?: 0L
                            val retrySec = when {
                                secFromJson > 0 -> secFromJson
                                msFromJson > 0L -> ((msFromJson + 999L) / 1000L).toInt().coerceAtLeast(1)
                                else -> 5
                            }
                            return NativePlaybackResolveOutcome(retryAfterSec = retrySec)
                        }
                        val translated = TeleportErrorTranslator.translateApiError(
                            statusCode = resp.statusCode,
                            errorCode = errCode,
                            rawBody = resp.bodyText,
                            json = parsedJson
                        )
                        return NativePlaybackResolveOutcome(errorMessage = translated.userMessage)
                    }

                    val json = parsedJson
                    if (json != null) {
                        val encB64u = json.optString("encrypted_sources_b64u", "").trim()
                        val kv = json.optInt("key_version", 1).coerceAtLeast(1)
                        val revId = json.optLong("revision_id", 0L)
                        val tmdbId = json.optInt("tmdb_id", 0)
                        val storageEmpty = json.optBoolean("storage_channels_empty", false)

                        val rowSeason = json.optInt("season", season).coerceAtLeast(0)
                        val rowEpisode = json.optInt("episode", episode).coerceAtLeast(0)
                        if (encB64u.isNotEmpty()) {
                            catalogDb.upsertEncryptedMediaSourcesLocally(
                                mediaId = mediaId,
                                tmdbId = tmdbId,
                                season = rowSeason,
                                episode = rowEpisode,
                                revisionId = revId,
                                keyVersion = kv,
                                encryptedSourcesB64u = encB64u
                            )
                            var liveAppKeys = keystoreVault.getAllLiveAppKeys()
                            var appKey = liveAppKeys[kv]
                            if (appKey == null) {
                                liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                                try {
                                    authClient.refreshStaleKeyEnvelopes(serverUrl = origin)
                                } catch (apiErr: TeleportWorkerApiException) {
                                    val apiCode = apiErr.errorCode?.trim()?.uppercase()
                                    if (
                                        apiErr.statusCode == 403 && (
                                            apiCode == "DEVICE_REVOKED" ||
                                                apiCode == "USER_REVOKED" ||
                                                apiCode == "DEVICE_OR_USER_REVOKED" ||
                                                apiCode == "USER_REVOKED_OR_INACTIVE" ||
                                                apiCode == "GUEST_PASS_OWNER_REVOKED"
                                            )
                                    ) {
                                        return NativePlaybackResolveOutcome(
                                            deviceRevoked = true,
                                            errorMessage = apiErr.message
                                        )
                                    }
                                } catch (_refreshErr: Exception) {}
                                liveAppKeys = keystoreVault.getAllLiveAppKeys()
                                appKey = liveAppKeys[kv]
                                if (appKey != null) {
                                    rotatedToKeyVersion = kv
                                }
                            }
                            try {
                                if (appKey != null) {
                                    val aadV2 = TeleportCrypto.buildMediaSourcesAadV2(mediaId, rowSeason, rowEpisode, kv, revId.coerceAtLeast(0L))
                                    val aadV1 = TeleportCrypto.buildMediaSourcesAad(mediaId, rowSeason, rowEpisode, kv)
                                    val decJson = TeleportCrypto.decryptGcmEnvelopeAuto(
                                        envelopeB64u = encB64u,
                                        masterKey = appKey,
                                        aadV2 = aadV2,
                                        aadV1 = aadV1,
                                        bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                                        maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                                    )
                                    val decObj = JSONObject(decJson)
                                    resolvedSchemaVersion = decObj.optInt("schema_version", 1)
                                    val packedMap = decObj.optJSONObject("packed_episodes")
                                    resolvedSources = if (packedMap != null && episode > 0) {
                                        packedMap.optJSONArray(episode.toString())
                                            ?: decObj.optJSONArray("sources")
                                            ?: JSONArray()
                                    } else {
                                        decObj.optJSONArray("sources") ?: JSONArray()
                                    }
                                } else {
                                    return NativePlaybackResolveOutcome(missingKeyVersion = kv)
                                }
                            } finally {
                                liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                            }
                        } else if (storageEmpty) {
                            return NativePlaybackResolveOutcome(storageChannelsEmpty = true)
                        }
                    }
                } catch (apiErr: TeleportWorkerApiException) {
                    val errCode = apiErr.errorCode?.trim()?.uppercase()
                    if (apiErr.statusCode == 403 && isNativeRevocationCode(errCode)) {
                        return NativePlaybackResolveOutcome(
                            deviceRevoked = true,
                            errorMessage = apiErr.message
                        )
                    }
                    if (apiErr.statusCode == 403 && errCode == TeleportErrorTranslator.CODE_BOT_CHAT_NOT_STARTED) {
                        return NativePlaybackResolveOutcome(
                            botNotStarted = true,
                            botUsername = apiErr.botUsername
                        )
                    }
                    if (apiErr.statusCode == 429 || errCode == "RATE_LIMITED" || errCode == "TOO_MANY_REQUESTS") {
                        val retrySec = apiErr.retryAfterMs?.let { ((it + 999L) / 1000L).toInt().coerceAtLeast(1) } ?: 5
                        return NativePlaybackResolveOutcome(retryAfterSec = retrySec)
                    }
                    return NativePlaybackResolveOutcome(errorMessage = apiErr.message)
                } catch (_e: Exception) {}
            }
        }

        if (resolvedSources.length() == 0) {
            return NativePlaybackResolveOutcome()
        }

        val payloadJson = JSONObject().apply {
            put("schema_version", resolvedSchemaVersion)
            put("media_id", mediaId)
            put("profile_id", profileId)
            put("season", season)
            put("episode", episode)
            put("title", title.ifEmpty { mediaId })
            put("episode_title", episodeTitle)
            put("resume_position_sec", resumePositionSec)
            put("start_from_beginning", startFromBeginning)
            if (preferredSourceId.isNotEmpty()) {
                put("preferred_source_id", preferredSourceId)
            }
            put("sources", resolvedSources)
        }.toString()

        return NativePlaybackResolveOutcome(
            payloadJson = payloadJson,
            rotatedToKeyVersion = rotatedToKeyVersion
        )
    }

    internal fun configureResponsiveDialogWindow(dialog: AlertDialog) {
        val win = dialog.window ?: return
        win.setBackgroundDrawableResource(android.R.color.transparent)
        val dm = resources.displayMetrics
        val screenW = dm.widthPixels
        val isTv = isTvPlatform()
        val targetW = if (isTv) {
            // Respect 5% horizontal TV overscan safe-zone on both left and right edges (max 90% screen width)
            minOf(dp(700), (screenW * 0.90f).toInt())
        } else {
            (screenW * 0.96f).toInt()
        }
        win.setLayout(targetW.coerceAtLeast(dp(280)), ViewGroup.LayoutParams.WRAP_CONTENT)
        if (isTv) {
            // Respect 5% vertical TV overscan safe-zone on top and bottom edges for tall dialogs
            val (_, overscanV) = tvOverscanPaddingPx(fallbackHorizDp = 0, fallbackVertDp = 0)
            win.decorView.setPadding(0, overscanV, 0, overscanV)
        }
    }

    internal fun createCinemaButton(label: String, primary: Boolean, onClick: () -> Unit): Button {
        val normalBg = GradientDrawable().apply {
            setColor(if (primary) Color.parseColor("#0284C7") else Color.parseColor("#1E293B"))
            cornerRadius = dp(10).toFloat()
            setStroke(dp(1), if (primary) Color.parseColor("#38BDF8") else Color.parseColor("#475569"))
        }
        val focusedBg = GradientDrawable().apply {
            setColor(if (primary) Color.parseColor("#0EA5E9") else Color.parseColor("#334155"))
            cornerRadius = dp(10).toFloat()
            setStroke(dp(3), Color.parseColor("#FF7A00"))
        }
        val selector = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focusedBg)
            addState(intArrayOf(android.R.attr.state_pressed), focusedBg)
            addState(intArrayOf(), normalBg)
        }
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(Color.WHITE)
            textSize = 14.5f
            typeface = Typeface.DEFAULT_BOLD
            background = selector
            minimumHeight = dp(48)
            setPadding(dp(16), dp(10), dp(16), dp(10))
            isFocusable = true
            isFocusableInTouchMode = false
            setOnClickListener { onClick() }
        }
    }

    internal fun spaceView(widthPx: Int, heightPx: Int = 1): View {
        return View(this).apply {
            layoutParams = LinearLayout.LayoutParams(widthPx, heightPx)
        }
    }

    internal fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }

    private fun getCenteredAxisValue(event: MotionEvent, axis: Int): Float {
        val value = event.getAxisValue(axis)
        val range = event.device?.getMotionRange(axis, event.source) ?: return value
        return if (abs(value) > range.flat) value else 0f
    }

    private fun stopGamepadDirectionRepeat() {
        activeGamepadDirectionKey = KeyEvent.KEYCODE_UNKNOWN
        activeGamepadDirectionRepeatCount = 0
        gamepadDirectionRepeatRunnable?.let { mainHandler.removeCallbacks(it) }
        gamepadDirectionRepeatRunnable = null
    }

    private fun dispatchSyntheticDpadKey(keyCode: Int, repeatCount: Int = 0) {
        if (isFinishing || isDestroyed) return
        val now = android.os.SystemClock.uptimeMillis()
        dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, repeatCount))
        dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0))
    }

    private fun scheduleGamepadDirectionRepeat(keyCode: Int, delayMs: Long) {
        gamepadDirectionRepeatRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = Runnable {
            if (isFinishing || isDestroyed || activeGamepadDirectionKey != keyCode) {
                return@Runnable
            }
            activeGamepadDirectionRepeatCount++
            dispatchSyntheticDpadKey(keyCode, activeGamepadDirectionRepeatCount)
            scheduleGamepadDirectionRepeat(keyCode, GAMEPAD_AXIS_REPEAT_INTERVAL_MS)
        }
        gamepadDirectionRepeatRunnable = r
        mainHandler.postDelayed(r, delayMs)
    }

    override fun onGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.action == MotionEvent.ACTION_MOVE &&
            (event.isFromSource(InputDevice.SOURCE_JOYSTICK) ||
                event.isFromSource(InputDevice.SOURCE_GAMEPAD) ||
                event.isFromSource(InputDevice.SOURCE_DPAD))
        ) {
            val axisX = getCenteredAxisValue(event, MotionEvent.AXIS_X)
            val axisY = getCenteredAxisValue(event, MotionEvent.AXIS_Y)
            val hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X)
            val hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y)
            val dirKey = resolveGamepadDirectionKey(axisX, axisY, hatX, hatY)
            if (dirKey != KeyEvent.KEYCODE_UNKNOWN) {
                if (dirKey != activeGamepadDirectionKey) {
                    activeGamepadDirectionKey = dirKey
                    activeGamepadDirectionRepeatCount = 0
                    dispatchSyntheticDpadKey(dirKey, 0)
                    scheduleGamepadDirectionRepeat(dirKey, GAMEPAD_AXIS_REPEAT_INITIAL_MS)
                }
                return true
            } else if (activeGamepadDirectionKey != KeyEvent.KEYCODE_UNKNOWN) {
                stopGamepadDirectionRepeat()
                return true
            }
        }
        return super.onGenericMotionEvent(event)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) {
            stopGamepadDirectionRepeat()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val isBackHardwareKey =
            code == KeyEvent.KEYCODE_BACK ||
                code == KeyEvent.KEYCODE_ESCAPE ||
                code == KeyEvent.KEYCODE_BUTTON_B

        val anyNativeOverlayOpen = isAnyNativeOverlayVisible()

        if (isBackHardwareKey) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.repeatCount == 0) {
                    handleNativeBackPress()
                }
                return true
            }
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
        }

        if (code == KeyEvent.KEYCODE_BUTTON_A) {
            val focused = currentFocus
            val webViewFocused = !anyNativeOverlayOpen &&
                ::webView.isInitialized &&
                (focused == null || focused === webView)
            val isEditableFocused = focused is EditText
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.repeatCount == 0) {
                    if (webViewFocused) {
                        dispatchJsMediaKey("Enter", "keydown")
                    } else if (focused != null && focused.isClickable && !isEditableFocused) {
                        focused.performClick()
                    } else {
                        val centerDown = KeyEvent(
                            event.downTime,
                            event.eventTime,
                            KeyEvent.ACTION_DOWN,
                            KeyEvent.KEYCODE_DPAD_CENTER,
                            0
                        )
                        super.dispatchKeyEvent(centerDown)
                    }
                }
                return true
            }
            if (event.action == KeyEvent.ACTION_UP) {
                if (webViewFocused) {
                    dispatchJsMediaKey("Enter", "keyup")
                } else if (focused == null || !focused.isClickable || isEditableFocused) {
                    val centerUp = KeyEvent(
                        event.downTime,
                        event.eventTime,
                        KeyEvent.ACTION_UP,
                        KeyEvent.KEYCODE_DPAD_CENTER,
                        0
                    )
                    super.dispatchKeyEvent(centerUp)
                }
                return true
            }
        }

        if (event.action == KeyEvent.ACTION_UP) {
            if (!anyNativeOverlayOpen && (
                code == KeyEvent.KEYCODE_MENU ||
                code == KeyEvent.KEYCODE_BUTTON_START ||
                code == KeyEvent.KEYCODE_BUTTON_X ||
                code == KeyEvent.KEYCODE_BUTTON_Y ||
                code == KeyEvent.KEYCODE_BUTTON_L1 ||
                code == KeyEvent.KEYCODE_BUTTON_R1 ||
                code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
                code == KeyEvent.KEYCODE_MEDIA_PLAY ||
                code == KeyEvent.KEYCODE_MEDIA_PAUSE ||
                code == KeyEvent.KEYCODE_MEDIA_STOP ||
                code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD ||
                code == KeyEvent.KEYCODE_MEDIA_REWIND ||
                code == KeyEvent.KEYCODE_MEDIA_NEXT ||
                code == KeyEvent.KEYCODE_MEDIA_PREVIOUS ||
                code == KeyEvent.KEYCODE_CHANNEL_UP ||
                code == KeyEvent.KEYCODE_CHANNEL_DOWN ||
                code == KeyEvent.KEYCODE_SEARCH ||
                code == KeyEvent.KEYCODE_INFO ||
                code == KeyEvent.KEYCODE_BOOKMARK ||
                code == KeyEvent.KEYCODE_GUIDE
            )) {
                return true
            }
            return super.dispatchKeyEvent(event)
        }
        if (event.action == KeyEvent.ACTION_DOWN) {
            if ((code == KeyEvent.KEYCODE_MENU || code == KeyEvent.KEYCODE_BUTTON_START) && !anyNativeOverlayOpen) {
                if (event.repeatCount > 0) return true
                if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
                    Toast.makeText(this, "Gast-Profil: Menü gesperrt.", Toast.LENGTH_SHORT).show()
                    return true
                }
                openNativeOptionsDialog()
                return true
            }
            if (!anyNativeOverlayOpen) {
                when (code) {
                    KeyEvent.KEYCODE_BUTTON_X -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("Bookmark")
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_Y -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("BrowserSearch")
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_L1 -> {
                        dispatchJsMediaKey("ChannelUp")
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_R1 -> {
                        dispatchJsMediaKey("ChannelDown")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("MediaPlayPause")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_PLAY -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("MediaPlay")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("MediaPause")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_STOP -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("MediaStop")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                        dispatchJsMediaKey("MediaFastForward")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_REWIND -> {
                        dispatchJsMediaKey("MediaRewind")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_NEXT -> {
                        dispatchJsMediaKey("MediaTrackNext")
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                        dispatchJsMediaKey("MediaTrackPrevious")
                        return true
                    }
                    KeyEvent.KEYCODE_CHANNEL_UP -> {
                        dispatchJsMediaKey("ChannelUp")
                        return true
                    }
                    KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                        dispatchJsMediaKey("ChannelDown")
                        return true
                    }
                    KeyEvent.KEYCODE_SEARCH -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("BrowserSearch")
                        return true
                    }
                    KeyEvent.KEYCODE_INFO -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("Info")
                        return true
                    }
                    KeyEvent.KEYCODE_BOOKMARK -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("Bookmark")
                        return true
                    }
                    KeyEvent.KEYCODE_GUIDE -> {
                        if (event.repeatCount == 0) dispatchJsMediaKey("Guide")
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    internal fun isAnyNativeOverlayVisible(): Boolean =
        (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE) ||
            (::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE) ||
            (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)

    internal fun dispatchJsMediaKey(keyName: String, eventType: String = "keydown") {
        val safeKey = keyName.replace(Regex("[^A-Za-z0-9]"), "")
        val safeEventType = if (eventType == "keyup") "keyup" else "keydown"
        if (safeKey.isEmpty()) return
        evaluateJsOnTrustedOrigin(
            "(function(){var t=document.activeElement||document.body||document;t.dispatchEvent(new KeyboardEvent('$safeEventType',{key:'$safeKey',bubbles:true,cancelable:true}));})();"
        )
    }

    internal fun handleNativeBackPress() {
        val triggerNow = System.currentTimeMillis()
        if (triggerNow - lastNativeBackTriggerAt < 120L) return
        lastNativeBackTriggerAt = triggerNow

        if (customVideoView != null) {
            exitCustomVideoFullscreen()
            return
        }
        if (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE) {
            hidePairingOverlay()
            return
        }
        if (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE) {
            if (isInitialSyncOverlayVisible) {
                isInitialSyncOverlayVisible = false
                initialSyncActive = false
                initialSyncJob?.cancel()
                initialSyncJob = null
                setupOverlay.removeAllViews()
                setNativeOverlayVisibility(setupOverlay, false)
                updateKeepScreenOnFlag()
                updateStatusBarVisibility()
                triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
                restoreFocusAfterNativeOverlay()
                return
            }
            if (configuredServerOrigin != null) {
                stopLanQrSetupServer()
                setNativeOverlayVisibility(setupOverlay, false)
                updateStatusBarVisibility()
                restoreFocusAfterNativeOverlay()
                return
            }
            finish()
            return
        }
        if (::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE) {
            val now = System.currentTimeMillis()
            if (now - lastBackPressAt < 2000L) {
                finish()
            } else {
                lastBackPressAt = now
                Toast.makeText(this, "Zum Beenden erneut Zurück drücken", Toast.LENGTH_SHORT).show()
            }
            return
        }
        val fallbackNativeBack = {
            if (::webView.isInitialized && webView.canGoBack()) {
                webView.goBack()
            } else {
                val now = System.currentTimeMillis()
                if (now - lastBackPressAt < 2000L) {
                    finish()
                } else {
                    lastBackPressAt = now
                    Toast.makeText(this, "Zum Beenden erneut Zurück drücken", Toast.LENGTH_SHORT).show()
                }
            }
        }
        // Zuerst geöffnete In-App-Overlays (Trailer, Detailansicht, Lightbox, Sidebar, Scroll-Position) schließen
        val dispatched = evaluateJsOnTrustedOrigin(
            "(typeof window.__tpHandleBackPress==='function'?Boolean(window.__tpHandleBackPress()):(typeof window.handleTelePortNativeBack==='function'?Boolean(window.handleTelePortNativeBack()):false))"
        ) { result ->
            if (isFinishing || isDestroyed) return@evaluateJsOnTrustedOrigin
            val handled = result?.trim()?.trim('"') == "true"
            if (handled) return@evaluateJsOnTrustedOrigin
            fallbackNativeBack()
        }
        if (!dispatched) {
            fallbackNativeBack()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleNativeBackPress()
    }

    private fun isBackgroundSleepEnabledPref(): Boolean {
        return try {
            getSharedPreferences("teleport_native_prefs", Context.MODE_PRIVATE)
                .getBoolean("teleport_bg_sleep_enabled", true)
        } catch (_e: Exception) {
            true
        }
    }

    private fun setBackgroundSleepEnabledPref(enabled: Boolean) {
        try {
            getSharedPreferences("teleport_native_prefs", Context.MODE_PRIVATE)
                .edit()
                .putBoolean("teleport_bg_sleep_enabled", enabled)
                .apply()
        } catch (_e: Exception) {}
    }

    override fun onPause() {
        super.onPause()
        stopGamepadDirectionRepeat()
        unregisterShakeDetector()
        cancelScheduledAutoRetry()
        if (::webView.isInitialized) {
            val sleepEnabled = isBackgroundSleepEnabledPref()
            if (sleepEnabled) {
                evaluateJsOnTrustedOrigin(
                    "window.__tpOnNativeBackgroundSleep&&window.__tpOnNativeBackgroundSleep(true,'native_pause');"
                )
            }
            webView.onPause()
            if (sleepEnabled) {
                webView.pauseTimers()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshStatusBarPills()
        registerShakeDetectorIfMobile()
        if (cachedPairedKeyringState == null && ::keystoreVault.isInitialized && !keystoreVault.isClockSyncedForKeystore()) {
            scheduleClockSyncBootstrapRetry()
        } else if (activeClockSkewDialog?.isShowing == true) {
            // Auto-recheck after user returns from Android/Fire TV Date & Time settings
            checkServerClockSkewAndNotify(forceResync = true)
        }
        if (::webView.isInitialized) {
            webView.resumeTimers()
            webView.onResume()
            evaluateJsOnTrustedOrigin(
                "window.__tpOnNativeBackgroundSleep&&window.__tpOnNativeBackgroundSleep(false,'native_resume');"
            )
        }
        if (awaitingUnknownSourcesPermissionForApkInstall) {
            awaitingUnknownSourcesPermissionForApkInstall = false
            val stagedApk = pendingVerifiedUpdateApkFile?.takeIf { it.isFile }
            if (stagedApk != null && TeleportAppUpdater.canRequestPackageInstalls(this)) {
                activityScope.launch {
                    val reVerify = withContext(Dispatchers.IO) {
                        TeleportAppUpdater.verifyDownloadedApk(
                            context = applicationContext,
                            apkFile = stagedApk,
                            expectedSha256Hex = null,
                            expectedMinVersionCode = null
                        )
                    }
                    if (!isFinishing && !isDestroyed) {
                        if (reVerify.ok) {
                            launchVerifiedApkInstallFlow(stagedApk)
                        } else {
                            TeleportAppUpdater.cleanupStagedApks(applicationContext)
                            pendingVerifiedUpdateApkFile = null
                            Toast.makeText(
                                this@MainActivity,
                                "Update-Prüfung fehlgeschlagen: ${reVerify.reason ?: "Unbekannt"}",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
            } else if (stagedApk != null) {
                TeleportAppUpdater.cleanupStagedApks(applicationContext)
                pendingVerifiedUpdateApkFile = null
            }
        }
        if (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE && !isInitialSyncOverlayVisible && lanQrSetupServer == null) {
            // Eingetippte URL im Eingabefeld behalten und nur den LAN-QR-Server lokal neu binden
            if (setupQrHostRef != null && setupUrlReceivedHandler != null) {
                refreshLanQrSetupSectionInPlace()
            } else {
                showServerSetupScreen(canCancel = configuredServerOrigin != null)
            }
        } else if (errorOverlay.visibility == View.VISIBLE && lastErrorAllowAutoRetry) {
            // Nach Rückkehr aus dem TV-Standby erneut sauber verbinden (max. 2 automatische Versuche)
            if (autoRetryAttemptCount >= autoRetryDelaysMs.size) {
                autoRetryAttemptCount = 0
            }
            scheduleAutoRetryIfEligible()
        } else if (setupOverlay.visibility != View.VISIBLE &&
            errorOverlay.visibility != View.VISIBLE &&
            (!::pairingOverlay.isInitialized || pairingOverlay.visibility != View.VISIBLE)
        ) {
            // Nach Rückkehr aus PlayerActivity D-Pad-Fokus exakt wiederherstellen, TDLib im Main-Prozess reaktivieren & Fortschritt melden
            val wasReturningFromPlayer = returnedFromPlayerActivity
            returnedFromPlayerActivity = false
            webView.requestFocus()
            evaluateJsOnTrustedOrigin("window.__restoreLastFocus&&window.__restoreLastFocus();")
            if (wasReturningFromPlayer) {
                activityScope.launch(Dispatchers.IO) {
                    // TdLibManager coordinates cross-process release of tdlib_db via FileLock.
                    kotlinx.coroutines.delay(50L)
                    TelePortApplication.tdLibManager(this@MainActivity).ensureStartedAsync(configuredServerOrigin)
                }
            }
            if (wasReturningFromPlayer && lastPlayedMediaId.isNotEmpty()) {
                val mediaId = lastPlayedMediaId
                val profileId = lastPlayedProfileId
                val season = lastPlayedSeason
                val episode = lastPlayedEpisode
                activityScope.launch(Dispatchers.IO) {
                    val row = try {
                        val userHash = keystoreVault.getUserHash().orEmpty().ifEmpty { "local_unpaired" }
                        catalogDb.getWatchProgressRow(
                            userHash = userHash,
                            profileId = profileId,
                            mediaId = mediaId,
                            season = season,
                            episode = episode
                        )
                    } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                        null
                    } catch (_e: Exception) {
                        null
                    }
                    if (row != null) {
                        val progressJson = escapeJsonForJs(
                            JSONObject().apply {
                                put("media_id", row.mediaId)
                                put("profile_id", row.profileId)
                                put("season", row.season)
                                put("episode", row.episode)
                                put("position_sec", row.positionSec)
                                put("duration_sec", row.durationSec)
                                put("updated_at", row.updatedAt)
                            }.toString()
                        )
                        withContext(Dispatchers.Main) {
                            evaluateJsOnTrustedOrigin(
                                "window.__tpOnNativeProgressUpdated&&window.__tpOnNativeProgressUpdated($progressJson);"
                            )
                        }
                    }
                }
            }
            val resumeNowMs = System.currentTimeMillis()
            val resumeOrigin = configuredServerOrigin
            if (resumeOrigin != null && !wasReturningFromPlayer && (resumeNowMs - lastResumeCatalogSyncAtMs) >= 60_000L) {
                lastResumeCatalogSyncAtMs = resumeNowMs
                triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
            }
            if (resumeOrigin != null && !HouseholdProfileStore.getActiveProfile(this).isGuest && (resumeNowMs - lastSilentApkUpdateCheckAtMs) >= 6L * 3600_000L) {
                val updateOrigin = resumeOrigin
                lastSilentApkUpdateCheckAtMs = resumeNowMs - (6L * 3600_000L - 10L * 60_000L)
                activityScope.launch {
                    val info = withContext(Dispatchers.IO) {
                        try {
                            TeleportAppUpdater.checkForUpdate(
                                context = applicationContext,
                                configuredServerOrigin = updateOrigin
                            )
                        } catch (_: Exception) {
                            null
                        }
                    }
                    if (info != null) {
                        lastSilentApkUpdateCheckAtMs = System.currentTimeMillis()
                    }
                    if (info != null && info.configured && info.hasUpdate && isActivityForeground && !isFinishing && !isDestroyed) {
                        showApkUpdateBanner(info)
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        if (isFinishing || isDestroyed) return
        isActivityForeground = true
        TeleportAppUpdater.onInstallListenerForeground(apkInstallResultListener)
        val deferredConfirmIntent = TeleportAppUpdater.consumeDeferredConfirmIntent(applicationContext)
        if (deferredConfirmIntent != null) {
            handleVerifiedApkInstallOutcome(
                TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction(deferredConfirmIntent)
            )
        }
    }

    override fun onStop() {
        isActivityForeground = false
        TeleportAppUpdater.onInstallListenerBackground(apkInstallResultListener)
        super.onStop()
        cancelScheduledAutoRetry()
        stopLanQrSetupServer()
        CookieManager.getInstance().flush()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE || level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
            try {
                TeleportImageCache.trimMemory(this)
            } catch (_e: Exception) {}
        }
        if (::webView.isInitialized && (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN)) {
            try {
                // Note: TRIM_MEMORY_RUNNING_CRITICAL (15) < TRIM_MEMORY_UI_HIDDEN (20) < TRIM_MEMORY_MODERATE (60)
                val isCritical = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
                    level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE
                if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
                    // Nur RAM-Cache freigeben (für 1-GB Fire TV / Android TV Sticks), Disk-Cache bleibt erhalten
                    webView.clearCache(false)
                }
                evaluateJsOnTrustedOrigin(
                    "window.__tpTrimMemoryFromNativeClient&&window.__tpTrimMemoryFromNativeClient(${if (isCritical) "true" else "false"});"
                )
            } catch (_e: Exception) {}
        }
    }

    override fun onDestroy() {
        stopGamepadDirectionRepeat()
        unregisterShakeDetector()
        cancelScheduledAutoRetry()
        shellLoadJob?.cancel()
        pendingClockSyncBootstrapJob?.cancel()
        pairingPollJob?.cancel()
        deltaSyncJob?.cancel()
        initialSyncJob?.cancel()
        activeApkUpdateJob?.cancel()
        isActivityForeground = false
        TeleportAppUpdater.clearActiveInstallResultListener(apkInstallResultListener)
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        activeTdLibLoginDialog?.dismiss()
        activeTdLibLoginDialog = null
        activeClockSkewDialog?.dismiss()
        activeClockSkewDialog = null
        activeDeviceRevokedDialog?.dismiss()
        activeDeviceRevokedDialog = null
        activePendingKeyRotationDialog?.dismiss()
        activePendingKeyRotationDialog = null
        activityScope.cancel()
        mainHandler.removeCallbacksAndMessages(null)
        setupQrHostRef = null
        setupUrlReceivedHandler = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let { cb ->
                try {
                    onBackInvokedDispatcher.unregisterOnBackInvokedCallback(cb as OnBackInvokedCallback)
                } catch (_e: Exception) {}
            }
            backInvokedCallback = null
        }
        stopLanQrSetupServer()
        lanP2pDisposed = true
        lanP2pServer?.stop()
        lanP2pServer = null
        uploadDialogProgressBar = null
        uploadDialogProgressText = null
        lastFocusedViewBeforeNativeOverlay = null
        jsKeepScreenOnRequested = false
        exitCustomVideoFullscreen()
        if (::rootContainer.isInitialized && ::webView.isInitialized) {
            try {
                rootContainer.removeView(webView)
                webView.stopLoading()
                webView.removeJavascriptInterface("TelePortNative")
                webView.destroy()
            } catch (_e: Exception) {}
        }
        super.onDestroy()
    }

    inner class TelePortNativeBridge {
        @JavascriptInterface
        fun getPlatform(): String = platformName

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getAppVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun isBackgroundSleepEnabled(): Boolean {
            if (!isTrustedBridgeOrigin()) return true
            return isBackgroundSleepEnabledPref()
        }

        @JavascriptInterface
        fun setBackgroundSleepEnabled(enabled: Boolean) {
            if (!isTrustedBridgeOrigin()) return
            setBackgroundSleepEnabledPref(enabled)
        }

        @JavascriptInterface
        fun checkAndInstallAppUpdate() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeAppUpdateDialog()
            }
        }

        /**
         * Step 2.6 Handover Hook:
         * Starts the native ExoPlayer/TDLib stream with the decrypted `source` manifest JSON payload.
         */
        @JavascriptInterface
        fun playSource(jsonPayloadString: String?) {
            if (!isTrustedBridgeOrigin()) return
            val payload = (jsonPayloadString ?: "").trim()
            if (payload.isEmpty() || payload.length > 256 * 1024) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                launchNativePlayerWithPayload(payload)
            }
        }

        private fun clockNotSyncedBridgeJson(): String = JSONObject().apply {
            put("ok", false)
            put("error", "CLOCK_NOT_SYNCED")
            put("clock_not_synced", true)
        }.toString()

        /**
         * Returns the native Pairing, Hardware-Keyring, TDLib, and local FTS5 Catalog status as JSON.
         */
        @JavascriptInterface
        fun getNativeAuthStatus(): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                val snap = keystoreVault.getSnapshot()
                try {
                    val syncMeta = catalogDb.getSyncMeta()
                    val tdlibOk = isTdlibNativeAuthorized()
                    val tgApiStatus = TelePortApplication.tdLibManager(this@MainActivity).getTgApiCredentialStatusJson()
                    val liveTdState = tgApiStatus.optString("tdlib_state", if (tdlibOk) "WaitReady" else "WaitOtherDeviceConfirmation")
                    JSONObject().apply {
                        put("ok", true)
                        put("platform", platformName)
                        put("app_version", BuildConfig.VERSION_NAME)
                        put("device_id", snap.deviceId)
                        val isPairedNow = !snap.userHash.isNullOrBlank() && snap.liveAppKeys.isNotEmpty()
                        val isVipNow = snap.isVip || isPairedNow
                        cachedVipState = isVipNow
                        put("paired", isPairedNow)
                        put("is_vip", isVipNow)
                        put("r2_snapshot_public_url", snap.r2SnapshotPublicUrl ?: "")
                        put("user_hash", snap.userHash ?: "")
                        put("current_key_version", snap.currentKeyVersion)
                        put("has_app_key", snap.liveAppKeys.isNotEmpty())
                        put("has_user_key", snap.userPrivateKey != null)
                        put("tdlib_authorized", tdlibOk)
                        put("tdlib_state", liveTdState)
                        put("tg_api_source", tgApiStatus.optString("source", "none"))
                        put("has_custom_tg_api", tgApiStatus.optBoolean("has_custom", false))
                        put("server_tg_api_configured", tgApiStatus.optBoolean("server_configured", false))
                        put("catalog_count", catalogDb.getTotalActiveCatalogCount())
                        put("db_epoch_id", syncMeta.dbEpochId)
                        put("last_revision_id", syncMeta.lastRevisionId)
                        put("last_sync_updated_at", syncMeta.updatedAt)
                        put("tofu_admin_fingerprint_8", TeleportKeystoreVault.formatShortFingerprint8(snap.adminEd25519PubkeyB64u))
                        put("server_origin", configuredServerOrigin ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this@MainActivity)).orEmpty())
                        put("server_time_offset_ms", authClient.getServerTimeOffsetMs())
                    }.toString()
                } finally {
                    snap.zeroizeSensitiveCopies()
                }
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (_e: Exception) {
                JSONObject().put("ok", false).toString()
            }
        }

        /**
         * Returns the current native Telegram API credential source & status from `TeleportKeystoreVault`
         * and `TdLibManager` (never exposes the raw `api_hash` in plaintext).
         */
        @JavascriptInterface
        fun getTgApiCredentialStatus(): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                TelePortApplication.tdLibManager(this@MainActivity)
                    .getTgApiCredentialStatusJson()
                    .toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", e.localizedMessage ?: "Statusfehler")
                    .toString()
            }
        }

        /**
         * Validates and stores user-supplied custom Telegram API credentials encrypted in
         * `TeleportKeystoreVault` (never sent to the Worker) and triggers a clean TDLib restart
         * (with `LogOut`/session reset when switching away from a different active `api_id`).
         */
        @JavascriptInterface
        fun setCustomTgApiCredentials(apiId: String?, apiHash: String?): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                val parsedId = TeleportKeystoreVault.parseValidTgApiId(apiId)
                    ?: return JSONObject()
                        .put("ok", false)
                        .put("error", "API-ID muss aus 4 bis 12 Ziffern bestehen.")
                        .toString()
                val validHash = TeleportKeystoreVault.normalizeValidTgApiHash(apiHash)
                    ?: return JSONObject()
                        .put("ok", false)
                        .put("error", "API-Hash muss exakt 32 Hex-Zeichen (0-9, a-f) enthalten.")
                        .toString()

                val tdManager = TelePortApplication.tdLibManager(this@MainActivity)
                val beforeStatus = tdManager.getTgApiCredentialStatusJson()
                val prevActiveApiId = beforeStatus.optInt("active_session_api_id", 0)
                val willResetSession = prevActiveApiId > 0 && prevActiveApiId != parsedId

                // Persist & reset TDLib atomically inside TdLibManager.clientMutex off the bridge thread
                tdManager.applyCustomApiCredentialsAsync(
                    apiId = parsedId,
                    apiHash = validHash,
                    preferPhoneLogin = true
                ) { res ->
                    if (res.sessionReset) {
                        setTdlibNativeAuthorized(false)
                    }
                    if (!res.ok && !res.error.isNullOrBlank()) {
                        mainHandler.post {
                            if (!isFinishing && !isDestroyed) {
                                Toast.makeText(this@MainActivity, res.error, Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                    notifyWebViewNativeStatusChanged()
                }

                JSONObject().apply {
                    put("ok", true)
                    put("session_reset", willResetSession)
                    put("source", TeleportKeystoreVault.TdLibCredentialSource.CUSTOM.wireName)
                    put("effective_api_id", parsedId)
                }.toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", e.localizedMessage ?: "Speichern fehlgeschlagen")
                    .toString()
            }
        }

        /**
         * Removes user-supplied custom Telegram API credentials from `TeleportKeystoreVault`,
         * cleanly logs out/resets any active TDLib session tied to the removed `api_id`,
         * and restarts TDLib with server credentials (or enters `WaitingForApiCredentials`).
         */
        @JavascriptInterface
        fun clearCustomTgApiCredentials(): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                val tdManager = TelePortApplication.tdLibManager(this@MainActivity)
                val beforeStatus = tdManager.getTgApiCredentialStatusJson()
                val prevActiveApiId = beforeStatus.optInt("active_session_api_id", 0)
                val hasServer = beforeStatus.optBoolean("server_configured", false)
                val serverApiId = beforeStatus.optInt("server_api_id", 0).takeIf { hasServer && it > 0 }
                val willResetSession = (prevActiveApiId > 0 && prevActiveApiId != (serverApiId ?: 0)) ||
                    (prevActiveApiId > 0 && !hasServer)

                // Perform vault deletion + TDLib LogOut/reset atomically inside TdLibManager.clientMutex
                tdManager.clearCustomApiCredentialsAsync { res ->
                    if (res.ok && (res.sessionReset || res.waitingForCredentials)) {
                        setTdlibNativeAuthorized(false)
                    } else if (!res.ok && !res.error.isNullOrBlank()) {
                        mainHandler.post {
                            if (!isFinishing && !isDestroyed) {
                                Toast.makeText(this@MainActivity, res.error, Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                    notifyWebViewNativeStatusChanged()
                }

                JSONObject().apply {
                    put("ok", true)
                    put("session_reset", willResetSession)
                    put("source", if (hasServer) TeleportKeystoreVault.TdLibCredentialSource.SERVER.wireName else "none")
                    put("effective_api_id", serverApiId ?: JSONObject.NULL)
                    put("waiting_for_credentials", !hasServer)
                }.toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", e.localizedMessage ?: "Zurücksetzen fehlgeschlagen")
                    .toString()
            }
        }

        @JavascriptInterface
        fun isPaired(): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            cachedPairedKeyringState?.let { return it }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return false
            }
            return resolvePairedKeyringState() == KeyringPairingState.PAIRED
        }

        @JavascriptInterface
        fun getPairingState(): String {
            if (!isTrustedBridgeOrigin()) return "unpaired"
            cachedPairedKeyringState?.let { return if (it) "paired" else "unpaired" }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return "clock_not_synced"
            }
            return when (resolvePairedKeyringState()) {
                KeyringPairingState.PAIRED -> "paired"
                KeyringPairingState.UNPAIRED -> "unpaired"
                KeyringPairingState.CLOCK_NOT_SYNCED -> "clock_not_synced"
            }
        }

        @JavascriptInterface
        fun isTdlibAuthorized(): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            return isTdlibNativeAuthorized()
        }

        /**
         * Opens the native 2-Step-SAS-Pairing overlay on TV (`FLAG_SECURE` protected).
         */
        @JavascriptInterface
        fun openNativeSasPairingOverlay() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeSasPairingOverlay(autoAdvanceToTdlibQr = true)
            }
        }

        /**
         * Opens the Android Mobile TPKEY1 invite code dialog (`FLAG_SECURE` protected, blocked on TV).
         */
        @JavascriptInterface
        fun openNativeInviteCodeDialog() {
            if (!isTrustedBridgeOrigin() || isTvPlatform()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeInviteCodeDialog(preferredOrigin = configuredServerOrigin)
            }
        }

        /**
         * Opens the Android Mobile 2nd-device pairing approval dialog (`FLAG_SECURE` protected, blocked on TV).
         */
        @JavascriptInterface
        fun openNativeApprovePairingDialog() {
            if (!isTrustedBridgeOrigin() || isTvPlatform()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeApprovePairingDialog(preferredOrigin = configuredServerOrigin)
            }
        }

        @JavascriptInterface
        fun openNativeApprovePairingDialogWithLink(initialPairingLink: String?) {
            if (!isTrustedBridgeOrigin() || isTvPlatform()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            val safeLink = initialPairingLink?.trim()?.takeIf { it.isNotEmpty() && it.length <= 2048 }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeApprovePairingDialog(
                    preferredOrigin = configuredServerOrigin,
                    initialPairingLink = safeLink
                )
            }
        }

        /**
         * Opens the native TDLib QR-Login overlay on TV (`FLAG_SECURE` protected).
         */
        @JavascriptInterface
        fun openNativeTdlibQrLogin() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeTdlibQrOverlay()
            }
        }

        /**
         * Opens the native Step 3.6 Admin-Uploader & Vault dialog (D-Pad & Touch controllable).
         */
        @JavascriptInterface
        fun openAdminUploaderDialog() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeAdminUploaderAndVaultDialog()
            }
        }

        /**
         * Returns the current Step 3.6 Admin-Vault, Upload Rate-Limiter, Wi-Fi constraint,
         * selected SAF URI, and open resume checkpoints as JSON.
         */
        @JavascriptInterface
        fun getAdminUploaderStatusJson(): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                val uploader = TdLibSinglePassUploader(this@MainActivity)
                val checkpointsArr = JSONArray()
                for (cp in uploader.listActiveCheckpoints()) {
                    val totalParts = ((cp.totalSize + TdLibSinglePassUploader.CHUNK_SIZE_BYTES - 1L) / TdLibSinglePassUploader.CHUNK_SIZE_BYTES)
                        .toInt()
                        .coerceAtLeast(1)
                    checkpointsArr.put(JSONObject().apply {
                        put("job_id", cp.jobId)
                        put("mode", cp.sourceMode.wireName)
                        put("media_id", cp.mediaId)
                        put("tmdb_id", cp.tmdbId)
                        put("media_type", cp.mediaType)
                        put("season", cp.season)
                        put("episode", cp.episode)
                        put("target_channel_id", cp.targetChannelId)
                        put("confirmed_chunks", cp.confirmedChunks.size)
                        put("total_chunks", totalParts)
                    })
                }
                JSONObject().apply {
                    put("ok", true)
                    put("vault_provisioned", TdLibSinglePassUploader.AdminLocalPassphraseVault.hasEncryptedAdminKeyOnDevice(this@MainActivity))
                    put("vault_unlocked", TdLibSinglePassUploader.AdminLocalPassphraseVault.isUnlockedInRam())
                    put("wifi_only", TdLibUploadWorker.isWifiOnlyRequired(this@MainActivity))
                    put("rate_limit_kbps", TdLibUploadWorker.getUploadRateLimitKbps(this@MainActivity))
                    put("selected_saf_uri", selectedSafVideoUri?.toString().orEmpty())
                    put("checkpoints", checkpointsArr)
                }.toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Statusfehler").toString()
            }
        }

        @JavascriptInterface
        fun lockAdminVault(): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            TdLibSinglePassUploader.AdminLocalPassphraseVault.lockAndZeroize()
            return true
        }

        @JavascriptInterface
        fun setUploadWifiOnly(wifiOnly: Boolean): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            TdLibUploadWorker.setWifiOnlyRequired(this@MainActivity, wifiOnly)
            return TdLibUploadWorker.isWifiOnlyRequired(this@MainActivity)
        }

        @JavascriptInterface
        fun setUploadRateLimitKbps(kbps: Int): Int {
            if (!isTrustedBridgeOrigin()) return 0
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return 0
            TdLibUploadWorker.setUploadRateLimitKbps(this@MainActivity, kbps.coerceAtLeast(0))
            return TdLibUploadWorker.getUploadRateLimitKbps(this@MainActivity)
        }

        @JavascriptInterface
        fun pickSafVideoForModeA() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                launchSafVideoDocumentPicker()
            }
        }

        /**
         * Enqueues a Mode A (Local SAF Video -> Single-Pass AES-256-CTR Upload) job via `TdLibUploadWorker`.
         */
        @JavascriptInterface
        fun startModeASafUpload(specJson: String?): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            return try {
                val rawSpec = (specJson ?: "{}").trim()
                if (rawSpec.length > 256 * 1024) {
                    return JSONObject().put("ok", false).put("error", "Upload-Spezifikation überschreitet das Größenlimit.").toString()
                }
                val spec = JSONObject(rawSpec)
                val safUriStr = spec.optString("saf_uri", "").trim()
                    .ifEmpty { selectedSafVideoUri?.toString().orEmpty() }
                if (safUriStr.isEmpty()) {
                    return JSONObject().put("ok", false).put("error", "Keine SAF-Videodatei ausgewählt.").toString()
                }
                val parsedSafUri = Uri.parse(safUriStr)
                if (!parsedSafUri.scheme.equals("content", ignoreCase = true)) {
                    return JSONObject().put("ok", false).put("error", "Nur SAF content://-URIs sind für Uploads erlaubt.").toString()
                }
                val tmdbId = spec.optInt("tmdb_id", 0)
                val rawMediaType = spec.optString("media_type", "movie").trim().lowercase().ifEmpty { "movie" }
                val mediaType = if (rawMediaType == "tv" || rawMediaType == "series") "tv" else "movie"
                val season = spec.optInt("season", 0).coerceAtLeast(0)
                val episode = spec.optInt("episode", 0).coerceAtLeast(0)
                val resolution = spec.optString("resolution", "1080p").trim().ifEmpty { "1080p" }
                val origMimeType = spec.optString("orig_mime_type", "video/mp4").trim().ifEmpty { "video/mp4" }
                val hdr = spec.optString("hdr", "sdr").trim().ifEmpty { "sdr" }
                val codec = spec.optString("codec", "h264").trim().ifEmpty { "h264" }
                val zone = spec.optString("zone", "eu-central").trim().ifEmpty { "eu-central" }
                val accountSlot = spec.optInt("account_slot", 1).coerceAtLeast(1)
                val dcId = spec.optInt("dc_id", 2).coerceAtLeast(1)
                val targetReplicas = spec.optInt("target_replicas", 3).coerceIn(1, 5)
                val langsArr = spec.optJSONArray("languages")
                val languages = ArrayList<String>()
                if (langsArr != null) {
                    for (i in 0 until langsArr.length()) {
                        val l = langsArr.optString(i, "").trim()
                        if (l.isNotEmpty()) languages.add(l)
                    }
                }
                val targetChannelId = spec.optLong("target_channel_id", spec.optLong("channel_id", 0L))
                if (tmdbId <= 0 || targetChannelId >= 0L || !targetChannelId.toString().startsWith("-100")) {
                    return JSONObject()
                        .put("ok", false)
                        .put("error", "Gültige tmdb_id (>0) und target_channel_id (-100...) erforderlich.")
                        .toString()
                }
                val catalogMetaJson = spec.optJSONObject("catalog_meta")?.toString()
                    ?: JSONObject().put("tmdb_id", tmdbId).put("media_type", mediaType).toString()
                val jobId = spec.optString("job_id", "").trim()
                    .ifEmpty { "saf_${mediaType}_${tmdbId}_s${season}e${episode}_${System.currentTimeMillis()}" }
                if (!Regex("^[A-Za-z0-9._-]{1,128}$").matches(jobId) || jobId.contains("..")) {
                    return JSONObject().put("ok", false).put("error", "Ungültige job_id.").toString()
                }
                val wifiOnly = spec.optBoolean("wifi_only", TdLibUploadWorker.isWifiOnlyRequired(this@MainActivity))

                val uploadSpec = TdLibSinglePassUploader.UploadJobSpec(
                    jobId = jobId,
                    sourceMode = TdLibSinglePassUploader.SourceMode.MODE_A_LOCAL_SAF,
                    safUri = parsedSafUri,
                    targetChannelId = targetChannelId,
                    mediaId = spec.optString("media_id", "").trim(),
                    tmdbId = tmdbId,
                    mediaType = mediaType,
                    season = season,
                    episode = episode,
                    origMimeType = origMimeType,
                    resolution = resolution,
                    hdr = hdr,
                    codec = codec,
                    languages = if (languages.isEmpty()) listOf("de") else languages,
                    zone = zone,
                    accountSlot = accountSlot,
                    dcId = dcId,
                    targetReplicas = targetReplicas,
                    catalogMetaPlainJson = catalogMetaJson,
                    maxRateKbps = spec.optInt("max_rate_kbps", TdLibUploadWorker.getUploadRateLimitKbps(this@MainActivity)).coerceAtLeast(0),
                    clientBaseRevisionId = spec.optLong("client_base_revision_id", 0L)
                )
                requestPostNotificationsPermissionIfNeeded()
                TdLibUploadWorker.enqueueUploadJob(
                    context = this@MainActivity,
                    spec = uploadSpec,
                    requireUnmeteredWifiOverride = wifiOnly
                )
                JSONObject().put("ok", true).put("job_id", jobId).toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Modus A Start fehlgeschlagen").toString()
            }
        }

        /**
         * Enqueues a Mode B (Telegram -> Telegram Crypted-Mirror conversion) job via `TdLibUploadWorker`.
         */
        @JavascriptInterface
        fun startModeBMirrorUpload(specJson: String?): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            return try {
                val rawSpec = (specJson ?: "{}").trim()
                if (rawSpec.length > 256 * 1024) {
                    return JSONObject().put("ok", false).put("error", "Mirror-Spezifikation überschreitet das Größenlimit.").toString()
                }
                val spec = JSONObject(rawSpec)
                val mediaId = spec.optString("media_id", "").trim()
                val sourceId = spec.optString("source_id", "").trim()
                val season = spec.optInt("season", 0).coerceAtLeast(0)
                val episode = spec.optInt("episode", 0).coerceAtLeast(0)
                val fallbackChatId = spec.optLong("source_chat_id", spec.optLong("source_channel_id", 0L))
                val fallbackBotApiMsgId = spec.optLong(
                    "source_bot_api_message_id",
                    spec.optLong("bot_api_msg_id", spec.optLong("source_tdlib_message_id", 0L))
                )
                val targetChannelId = spec.optLong("target_channel_id", spec.optLong("channel_id", 0L))
                val explicitChunks = spec.optJSONArray("chunks")?.toString()
                val fallbackExpectedSize = spec.optLong("expected_size", spec.optLong("total_size", 0L))
                val wifiOnlyOverride = if (spec.has("wifi_only")) spec.optBoolean("wifi_only") else null
                requestPostNotificationsPermissionIfNeeded()
                activityScope.launch(Dispatchers.IO) {
                    val resultJson = enqueueModeBMirrorJobFromInputs(
                        mediaId = mediaId,
                        sourceId = sourceId,
                        fallbackSourceChatId = fallbackChatId,
                        fallbackSourceBotApiMessageId = fallbackBotApiMsgId,
                        targetChannelId = targetChannelId,
                        explicitMirrorChunksJson = explicitChunks,
                        fallbackExpectedSize = fallbackExpectedSize,
                        wifiOnlyOverride = wifiOnlyOverride,
                        requestedSeason = season,
                        requestedEpisode = episode
                    )
                    val safeResultJson = escapeJsonForJs(resultJson.toString())
                    withContext(Dispatchers.Main) {
                        evaluateJsOnTrustedOrigin(
                            "if(typeof window.__tpOnNativeModeBMirrorResult==='function'){window.__tpOnNativeModeBMirrorResult($safeResultJson);}"
                        )
                    }
                }
                JSONObject().put("ok", true).put("async", true).toString()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Modus B Start fehlgeschlagen").toString()
            }
        }

        /**
         * Resumes an open encrypted upload checkpoint by `jobId` via `TdLibUploadWorker`.
         */
        @JavascriptInterface
        fun resumeUploadCheckpoint(jobId: String?): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "Im Gast-Modus gesperrt.").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            val id = (jobId ?: "").trim()
            if (id.isEmpty() || id.length > 128 || id.contains("..") || id.contains('/') || id.contains('\\')) {
                return JSONObject().put("ok", false).put("error", "Ungültige job_id").toString()
            }
            return when (resumeUploadCheckpointById(id)) {
                CheckpointResumeResult.RESUMED ->
                    JSONObject().put("ok", true).put("job_id", id).toString()
                CheckpointResumeResult.CLOCK_NOT_SYNCED ->
                    clockNotSyncedBridgeJson()
                CheckpointResumeResult.NOT_FOUND_OR_INVALID ->
                    JSONObject().put("ok", false).put("job_id", id).put("error", "Checkpoint nicht gefunden oder ungültig.").toString()
            }
        }

        /**
         * Local SQLite FTS5 Search (`unicode61 remove_diacritics 2`) for instant offline/TV search including Umlaute.
         */
        @JavascriptInterface
        fun searchLocalCatalog(query: String?, limit: Int): String {
            if (!isTrustedBridgeOrigin()) return "[]"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return "[]"
            }
            return try {
                catalogDb.searchCatalogFtsJson(query, limit)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                "[]"
            } catch (_e: Exception) {
                JSONArray().toString()
            }
        }

        /**
         * Filtered & paginated local SQLite FTS5 Search (Titel, Originaltitel, Jahr, Genre, Typ) — 100% Zero-Leak.
         */
        @JavascriptInterface
        fun searchLocalCatalogFiltered(
            query: String?,
            mediaType: String?,
            genre: String?,
            limit: Int,
            offset: Int
        ): String {
            if (!isTrustedBridgeOrigin()) return "[]"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return "[]"
            }
            return try {
                catalogDb.searchCatalogFtsJson(
                    rawQuery = query,
                    limit = limit.coerceIn(1, 120),
                    offset = offset.coerceAtLeast(0),
                    mediaType = mediaType,
                    genreFilter = genre
                )
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                "[]"
            } catch (_e: Exception) {
                JSONArray().toString()
            }
        }

        /**
         * Submits a user movie/series wish E2E-encrypted (`AES-256-GCM v2`, 1-KiB bucket,
         * `AAD = v2|media_wishes|<wish_id>|<key_version>`) to `POST /api/wishes` without exposing Live-App-Key to JS.
         */
        @JavascriptInterface
        fun submitEncryptedWish(title: String?, mediaType: String?): String {
            if (!isTrustedBridgeOrigin()) {
                return JSONObject().put("ok", false).put("error", "UNTRUSTED_ORIGIN").toString()
            }
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) {
                return JSONObject().put("ok", false).put("error", "GUEST_MODE_RESTRICTED").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            val cleanTitle = (title ?: "").trim().take(180)
            if (cleanTitle.isEmpty()) {
                return JSONObject().put("ok", false).put("error", "EMPTY_WISH_TITLE").toString()
            }
            val normalizedType = when (mediaType?.trim()?.lowercase()) {
                "tv", "s", "series" -> "tv"
                else -> "movie"
            }
            val origin = configuredServerOrigin
                ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this@MainActivity))
            if (origin.isNullOrBlank() || origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN) {
                return JSONObject().put("ok", false).put("error", "OFFLINE_NO_WORKER").toString()
            }

            // Encrypt synchronously and zeroize all key material BEFORE crossing any coroutine/suspend boundary
            val randBytes = ByteArray(12)
            java.security.SecureRandom().nextBytes(randBytes)
            val wishId = "w_" + randBytes.joinToString("") { b -> "%02x".format(b.toInt() and 0xFF) }
            val keyVersion: Int
            val encryptedWishB64u: String
            val allLiveKeys = try {
                keystoreVault.getAllLiveAppKeys()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            } catch (_e: Exception) {
                emptyMap()
            }
            try {
                val latestEntry = allLiveKeys.entries.maxByOrNull { it.key }
                if (latestEntry == null || latestEntry.value.size != 32) {
                    return JSONObject().put("ok", false).put("error", "NO_LIVE_APP_KEY").toString()
                }
                keyVersion = latestEntry.key.coerceAtLeast(1)
                val wishPayloadJson = JSONObject()
                    .put("title", cleanTitle)
                    .put("media_type", normalizedType)
                    .put("created_at", System.currentTimeMillis())
                    .toString()
                val aadUtf8 = "v2|media_wishes|$wishId|$keyVersion"
                encryptedWishB64u = TeleportCryptoV2.encryptGcmV2Envelope(
                    plaintextUtf8 = wishPayloadJson,
                    masterKey32 = latestEntry.value,
                    aadUtf8 = aadUtf8,
                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG
                )
            } finally {
                for (kBytes in allLiveKeys.values) {
                    java.util.Arrays.fill(kBytes, 0.toByte())
                }
            }

            val reqBody = JSONObject()
                .put("wish_id", wishId)
                .put("key_version", keyVersion)
                .put("encrypted_wish_b64u", encryptedWishB64u)
                .toString()
            activityScope.launch(Dispatchers.IO) {
                val resultJson = try {
                    val resp = authClient.executeAuthenticatedRequestWithAutoRetry(
                        method = "POST",
                        path = "/api/wishes",
                        bodyJson = reqBody,
                        serverUrl = origin
                    )
                    val parsed = resp.json ?: resp.bodyText.takeIf { it.isNotBlank() }?.let {
                        try { JSONObject(it) } catch (_e: Exception) { null }
                    }
                    if (resp.isSuccessful && (parsed == null || parsed.optBoolean("ok", true))) {
                        JSONObject()
                            .put("ok", true)
                            .put("wish_id", wishId)
                            .put("key_version", keyVersion)
                    } else {
                        JSONObject()
                            .put("ok", false)
                            .put("wish_id", wishId)
                            .put("httpStatus", resp.statusCode)
                            .put("error", parsed?.optString("error", "HTTP_${resp.statusCode}") ?: "HTTP_${resp.statusCode}")
                    }
                } catch (cancelErr: kotlinx.coroutines.CancellationException) {
                    throw cancelErr
                } catch (e: Exception) {
                    JSONObject()
                        .put("ok", false)
                        .put("wish_id", wishId)
                        .put("error", e.message ?: "WISH_SUBMIT_FAILED")
                }
                val safeResultJson = escapeJsonForJs(resultJson.toString())
                withContext(Dispatchers.Main) {
                    evaluateJsOnTrustedOrigin(
                        "if(typeof window.__tpOnNativeWishResult==='function'){window.__tpOnNativeWishResult($safeResultJson);}"
                    )
                    if (!resultJson.optBoolean("ok", false) && !isFinishing && !isDestroyed) {
                        val errMsg = resultJson.optString("error", "WISH_SUBMIT_FAILED")
                        Toast.makeText(
                            this@MainActivity,
                            "Wunsch konnte nicht gesendet werden ($errMsg).",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
            return JSONObject()
                .put("ok", true)
                .put("async", true)
                .put("wish_id", wishId)
                .put("key_version", keyVersion)
                .toString()
        }

        @JavascriptInterface
        fun getLocalCatalogPage(mediaType: String?, limit: Int, offset: Int): String {
            if (!isTrustedBridgeOrigin()) return "[]"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return "[]"
            }
            return try {
                catalogDb.getCatalogPageJson(mediaType, limit, offset)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                "[]"
            } catch (_e: Exception) {
                JSONArray().toString()
            }
        }

        @JavascriptInterface
        fun getLocalCatalogSortedPage(mediaType: String?, sortMode: String?, limit: Int, offset: Int): String {
            if (!isTrustedBridgeOrigin()) return "[]"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return "[]"
            }
            return try {
                catalogDb.getCatalogPageSortedJson(mediaType, sortMode, limit, offset)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                "[]"
            } catch (_e: Exception) {
                JSONArray().toString()
            }
        }

        @JavascriptInterface
        fun getLocalCatalogCount(mediaType: String?): Int {
            if (!isTrustedBridgeOrigin()) return 0
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return 0
            }
            return try {
                catalogDb.getCatalogCountByType(mediaType)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                0
            } catch (_e: Exception) {
                0
            }
        }

        @JavascriptInterface
        fun getLocalMediaDetail(mediaId: String?): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                catalogDb.getMediaDetailWithSourcesJson(mediaId)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                clockNotSyncedBridgeJson()
            } catch (_e: Exception) {
                JSONObject().put("ok", false).toString()
            }
        }

        /**
         * Clears ONLY UI/HTTP image caches (never touches TeleportKeystoreVault, TDLib session, or login).
         */
        @JavascriptInterface
        fun clearWebViewUiCache(): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                try {
                    webView.clearCache(true)
                    TeleportImageCache.clearAllCaches(this@MainActivity)
                } catch (_e: Exception) {}
            }
            return true
        }

        @JavascriptInterface
        fun triggerCatalogDeltaSync() {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                triggerBackgroundCatalogDeltaSync()
            }
        }

        @JavascriptInterface
        fun openServerSettings() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeOptionsDialog()
            }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                jsKeepScreenOnRequested = enabled
                updateKeepScreenOnFlag()
            }
        }

        @JavascriptInterface
        fun triggerHaptic(style: String?) {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post { triggerNativeHaptic(style) }
        }

        @JavascriptInterface
        fun openExternalUrl(rawUrl: String?) {
            if (!isTrustedBridgeOrigin()) return
            val target = (rawUrl ?: "").trim()
            val isOtpAuth = target.startsWith("otpauth://", ignoreCase = true)
            if (!target.startsWith("https://", ignoreCase = true) && !target.startsWith("tg://", ignoreCase = true) && !isOtpAuth) {
                return
            }
            val parsedUri = try { Uri.parse(target) } catch (_e: Exception) { null }
            val parsedHost = (parsedUri?.host ?: "").lowercase(Locale.ROOT)
            val parsedPath = (parsedUri?.path ?: "").lowercase(Locale.ROOT)
            // Intercept WebView APK download requests (including from offline appassets origin)
            // and route them through the native verified HTTPS updater against configuredServerOrigin.
            if (target.startsWith("https://", ignoreCase = true) && parsedPath == "/download/teleport.apk") {
                if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
                mainHandler.post {
                    if (isFinishing || isDestroyed) return@post
                    openNativeAppUpdateDialog()
                }
                return
            }
            val isTg = target.startsWith("tg://", ignoreCase = true) || parsedHost == "t.me" || parsedHost.endsWith(".t.me")
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openSafeExternalIntent(target, isTelegram = isTg, isOtpAuth = isOtpAuth)
            }
        }

        @JavascriptInterface
        fun getKeepAliveSlotsJson(): String {
            if (!isTrustedBridgeOrigin()) return "[]"
            return try {
                AccountKeepAliveWorker.listSlotsJsonString(applicationContext)
            } catch (_e: Exception) {
                "[]"
            }
        }

        @JavascriptInterface
        fun addKeepAliveSlot(slotId: String?, label: String?): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            val id = (slotId ?: "").trim()
            if (id.isEmpty()) return false
            return try {
                AccountKeepAliveWorker.addSlot(applicationContext, id, label ?: id)
                true
            } catch (_e: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun removeKeepAliveSlot(slotId: String?): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            val id = (slotId ?: "").trim()
            if (id.isEmpty()) return false
            return try {
                AccountKeepAliveWorker.removeSlot(applicationContext, id)
                true
            } catch (_e: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun getActiveProfileJson(): String {
            if (!isTrustedBridgeOrigin()) return "{}"
            return try {
                HouseholdProfileStore.buildActiveProfileJsonString(applicationContext)
            } catch (_e: Exception) {
                "{}"
            }
        }

        @JavascriptInterface
        fun openProfilesDialog() {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeProfilesAndFskDialog()
            }
        }

        @JavascriptInterface
        fun openUploadCenterDialog() {
            if (!isTrustedBridgeOrigin()) return
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeAdminUploaderAndVaultDialog()
            }
        }

        @JavascriptInterface
        fun openNativeStatusDialog() {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                openNativeStatusAmpelDialog()
            }
        }

        @JavascriptInterface
        fun setStatusBarVisible(visible: Boolean) {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                statusBarUserHidden = !visible
                updateStatusBarVisibility()
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission(): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                VipAlertSyncWorker.ensureNotificationChannel(applicationContext)
                return true
            }
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                VipAlertSyncWorker.ensureNotificationChannel(applicationContext)
                return true
            }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                try {
                    VipAlertSyncWorker.ensureNotificationChannel(applicationContext)
                    requestPermissions(
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQUEST_CODE_POST_NOTIFICATIONS
                    )
                } catch (_e: Exception) {
                }
            }
            return true
        }

        @JavascriptInterface
        fun showVipAvailableNotification(
            mediaId: String?,
            typeCode: String?,
            tmdbId: Int,
            title: String?,
            quality: String?
        ): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            val cleanMid = (mediaId ?: "").trim()
            val cleanType = (typeCode ?: "").trim()
            if (cleanMid.isEmpty() || tmdbId <= 0) return false
            return VipAlertSyncWorker.postVipAvailableNotification(
                context = applicationContext,
                mediaId = cleanMid,
                typeCode = cleanType,
                tmdbId = tmdbId,
                title = title ?: "",
                quality = quality ?: ""
            )
        }

        @JavascriptInterface
        fun syncWatchedVipAlerts(alertsJson: String?): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            if (HouseholdProfileStore.getActiveProfile(this@MainActivity).isGuest) return false
            val payload = alertsJson ?: "[]"
            activityScope.launch(Dispatchers.IO) {
                try {
                    VipAlertSyncWorker.saveWatchedAlertsAndSchedule(applicationContext, payload)
                } catch (_e: Exception) {
                }
            }
            return true
        }
    }
}
