package com.teleport.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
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
import android.text.InputType
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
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
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.text.NumberFormat
import java.util.Arrays
import java.util.Locale
import com.teleport.app.TeleportKeystoreVault.Companion.ClockNotSyncedException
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
    internal lateinit var statusServerPill: TextView
    internal lateinit var statusProfilePill: TextView
    internal lateinit var statusTdlibPill: TextView
    internal lateinit var statusUploadPill: TextView
    internal lateinit var statusMenuPill: TextView
    internal var statusBarUserHidden: Boolean = false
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
    internal var lanP2pServer: LanDirectP2pServer? = null
    internal var latestUploadProgress: TdLibSinglePassUploader.UploadProgressStatus? = null
    internal var uploadDialogProgressBar: ProgressBar? = null
    internal var uploadDialogProgressText: TextView? = null
    internal var activeProfileLastSyncedId: String = HouseholdProfileStore.DEFAULT_PROFILE_ID
    internal var lastBackPressAt: Long = 0L
    internal var lastNativeBackTriggerAt: Long = 0L
    internal var backInvokedCallback: OnBackInvokedCallback? = null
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
            if (!belongsToOverlay) {
                activeOverlay.requestFocus()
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
                            withContext(Dispatchers.Main) {
                                if (!isFinishing && !isDestroyed) {
                                    val shouldAutoWizard = pendingClockSyncAutoWizard
                                    val origin = pendingClockSyncTargetOrigin ?: configuredServerOrigin
                                    pendingClockSyncAutoWizard = false
                                    notifyWebViewNativeStatusChanged()
                                    TelePortApplication.tdLibManager(this@MainActivity)
                                        .ensureStartedAsync(origin)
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
                            withContext(Dispatchers.Main) {
                                if (!isFinishing && !isDestroyed) {
                                    val shouldAutoWizard = pendingClockSyncAutoWizard
                                    pendingClockSyncAutoWizard = false
                                    notifyWebViewNativeStatusChanged()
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
        if (::statusProfilePill.isInitialized) {
            listOf(statusProfilePill, statusServerPill, statusTdlibPill, statusUploadPill, statusMenuPill).forEach { pill ->
                pill.nextFocusDownId = webView.id
            }
        }
        configureWebView(webView)
        mainContentColumn.addView(statusBarContainer)
        mainContentColumn.addView(webView)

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
        }
        setupOverlay = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            filterTouchesWhenObscured = true
            isFillViewport = true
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
        }
        if (savedUrl != null) {
            configuredServerOrigin = ServerConfigStore.extractOrigin(savedUrl)
            // Guided 3-Step First-Start Card (Smartphone & TV): If server URL is already saved
            // but device has no keyring yet, automatically resume at Step 2 (QR/Code Pairing).
            loadTelePortUrl(
                savedUrl,
                autoStartWizardIfUnpaired = !ServerConfigStore.isOfflineOrigin(savedUrl)
            )
        } else {
            showServerSetupScreen(canCancel = false)
        }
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
                        errorOverlay.visibility = View.GONE
                    }
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = (uri.scheme ?: "").lowercase()
                val host = (uri.host ?: "").lowercase()
                val pathLower = (uri.path ?: "").lowercase()
                val reqOrigin = ServerConfigStore.extractOrigin(uri.toString())

                // APK-Download-Links immer an den System-Browser / Paket-Installer übergeben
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
                    if (::offlineShellManager.isInitialized) {
                        mainFrameHadError = false
                        loadLocalOfflineShellGui(forceBuiltinOfflineGui = true)
                        return
                    }
                    mainFrameHadError = true
                    val desc = error?.description?.toString() ?: "Verbindung fehlgeschlagen"
                    showErrorOverlay("TelePort konnte nicht geladen werden:\n$desc", allowAutoRetry = true)
                }
            }

            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame == true) {
                    val code = errorResponse?.statusCode ?: 0
                    if (code >= 500 && ::offlineShellManager.isInitialized) {
                        mainFrameHadError = false
                        loadLocalOfflineShellGui(forceBuiltinOfflineGui = true)
                        return
                    }
                    if (code >= 400) {
                        mainFrameHadError = true
                        val transientServerErr = (code >= 500 || code == 429)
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
        setupOverlay.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE
        updateStatusBarVisibility()
        updateKeepScreenOnFlag()

        shellLoadJob?.cancel()
        shellLoadJob = activityScope.launch {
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
        setupOverlay.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE
        updateStatusBarVisibility()
        updateKeepScreenOnFlag()

        shellLoadJob?.cancel()
        shellLoadJob = activityScope.launch {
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
        rememberFocusBeforeNativeOverlay()
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()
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
        dialog.setOnDismissListener { restoreFocusAfterNativeOverlay() }
        dialog.setView(scroll)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        orderedButtons.firstOrNull()?.requestFocus()
    }

    internal fun triggerBackgroundCatalogDeltaSync(showFeedbackOnError: Boolean = false) {
        if (deltaSyncJob?.isActive == true) return
        deltaSyncJob = activityScope.launch {
            try {
                var lastRes: TeleportLocalCatalogDb.DeltaSyncResult? = null
                var loops = 0
                while (isActive && loops < 20) {
                    loops++
                    val res = catalogDb.runDeltaSync(
                        serverUrl = configuredServerOrigin,
                        batchLimit = 200,
                        maxPages = 200
                    )
                    lastRes = res
                    if (res.status == "synced") {
                        evaluateJsOnTrustedOrigin(
                            "if(typeof window.__tpOnCatalogSynced==='function'){window.__tpOnCatalogSynced(${res.totalCatalogCount});}"
                        )
                    }
                    if (res.status == "synced" && res.hasMore) {
                        continue
                    }
                    break
                }
                val finalRes = lastRes ?: return@launch
                if (finalRes.status == "clock_not_synced") {
                    scheduleClockSyncBootstrapRetry()
                    if (showFeedbackOnError && !isFinishing && !isDestroyed) {
                        Toast.makeText(
                            this@MainActivity,
                            "Geräteuhr wird noch synchronisiert (Pre-NTP) – Katalog-Sync startet danach automatisch.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                } else if (showFeedbackOnError && finalRes.status == "error") {
                    val translated = TeleportErrorTranslator.translateApiError(
                        statusCode = finalRes.httpStatusCode,
                        errorCode = finalRes.errorCode,
                        rawBody = finalRes.errorMessage,
                        botUsername = finalRes.botUsername ?: authClient.getCachedBotUsername()
                    )
                    showSyncErrorFeedbackDialog(translated)
                } else if (showFeedbackOnError && finalRes.status == "up_to_date_304") {
                    Toast.makeText(
                        this@MainActivity,
                        "Katalog ist aktuell (${formatCountDe(finalRes.totalCatalogCount)} Titel).",
                        Toast.LENGTH_SHORT
                    ).show()
                } else if (showFeedbackOnError && finalRes.status == "synced") {
                    Toast.makeText(
                        this@MainActivity,
                        "Katalog synchronisiert (${formatCountDe(finalRes.totalCatalogCount)} Titel).",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            } catch (_clockErr: ClockNotSyncedException) {
                scheduleClockSyncBootstrapRetry()
                if (showFeedbackOnError && !isFinishing && !isDestroyed) {
                    Toast.makeText(
                        this@MainActivity,
                        "Geräteuhr wird noch synchronisiert (Pre-NTP) – Katalog-Sync startet danach automatisch.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } catch (e: Exception) {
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
        return TextView(this).apply {
            text = initialText
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 12.5f else 11.5f
            typeface = Typeface.DEFAULT_BOLD
            isSingleLine = true
            isFocusable = true
            isClickable = true
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(if (isTvPlatform()) 38 else 44)
            minimumWidth = dp(44)
            background = createFocusCardDrawable(
                fillHex = "#162033",
                borderHex = accentHex,
                cornerDp = 16,
                strokeDp = 1
            )
            setPadding(dp(11), dp(4), dp(11), dp(4))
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
        val pillLp = {
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { rightMargin = dp(8) }
        }

        statusProfilePill = createStatusPillView("🎬 Standard", "#38BDF8") {
            openNativeProfilesAndFskDialog()
        }
        statusServerPill = createStatusPillView("🟢 Status", "#34D399") {
            openNativeStatusAmpelDialog()
        }
        statusTdlibPill = createStatusPillView("⚪ TDLib", "#64748B") {
            showNativeTdlibQrOverlay()
        }
        statusUploadPill = createStatusPillView("⬆️ Upload", "#FB7185") {
            openNativeAdminUploaderAndVaultDialog()
        }.apply {
            visibility = View.GONE
        }
        statusMenuPill = createStatusPillView("☰ Menü", "#0EA5E9") {
            openNativeOptionsDialog()
        }

        val barPills = listOf(statusProfilePill, statusServerPill, statusTdlibPill, statusUploadPill, statusMenuPill)
        chainHorizontalFocusOrder(barPills)

        val rowPadH = if (isTvPlatform()) tvOverscanPaddingPx(10, 6).first else dp(10)
        row.setPadding(rowPadH, dp(6), rowPadH, dp(6))
        row.addView(statusProfilePill, pillLp())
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

    internal fun chainVerticalFocusOrder(views: List<View>) {
        val visible = views.filter { it.visibility == View.VISIBLE }
        if (visible.isEmpty()) return
        visible.forEach { if (it.id == View.NO_ID) it.id = View.generateViewId() }
        for (i in visible.indices) {
            visible[i].nextFocusUpId = if (i > 0) visible[i - 1].id else View.NO_ID
            visible[i].nextFocusDownId = if (i < visible.lastIndex) visible[i + 1].id else View.NO_ID
        }
    }

    internal fun chainHorizontalFocusOrder(views: List<View>) {
        val visible = views.filter { it.visibility == View.VISIBLE }
        if (visible.isEmpty()) return
        visible.forEach { if (it.id == View.NO_ID) it.id = View.generateViewId() }
        for (i in visible.indices) {
            visible[i].nextFocusLeftId = if (i > 0) visible[i - 1].id else View.NO_ID
            visible[i].nextFocusRightId = if (i < visible.lastIndex) visible[i + 1].id else View.NO_ID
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
        if (activeProfile != null) {
            lastPlayedProfileId = activeProfile.id
            val lockIcon = when {
                activeProfile.isGuest -> " (Gast)"
                activeProfile.hasPin && pinUnlocked -> " 🔓"
                activeProfile.hasPin -> " 🔒"
                else -> ""
            }
            statusProfilePill.text = "${activeProfile.avatarEmoji} ${activeProfile.name} · FSK ${activeProfile.maxFskAge}$lockIcon"
        }

        val isOfflineOrigin = configuredServerOrigin == null || ServerConfigStore.isOfflineOrigin(configuredServerOrigin)
        statusServerPill.text = if (isOfflineOrigin) "🟡 Offline-GUI" else "🟢 Server aktiv"

        val tdReady = isTdlibSessionReady
        val tdState = TelePortApplication.tdLibManager(this).authUiState.value
        statusTdlibPill.text = when {
            tdReady -> "⚡ TDLib Bereit"
            tdState is TdLibManager.AuthUiState.WaitingForApiCredentials -> "🔑 BYO-API nötig"
            tdState is TdLibManager.AuthUiState.WaitQrCode -> "📷 QR scannen"
            else -> "⚪ TDLib Login"
        }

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
            listOf(statusProfilePill, statusServerPill, statusTdlibPill, statusUploadPill, statusMenuPill)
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
        try {
            val intent = Intent(Intent.ACTION_VIEW, parsedUri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (_e: Exception) {
            val msg = when {
                isOtpAuth -> "Keine Authenticator-App gefunden. Nutze stattdessen den manuellen Setup-Schlüssel."
                isTelegram && ServerConfigStore.isTvPlatform(platformName) ->
                    "Telegram ist auf diesem Fernseher nicht installiert. Nutze den 2-Schritt-SAS-QR-Code über dein Handy."
                else -> "Keine passende App zum Öffnen dieses Links gefunden."
            }
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
        }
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

            val profileId = parsed.optString("profile_id", "default").trim().ifEmpty { "default" }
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
                val resolvedNativePayload = resolveNativePlaybackSourcesPayload(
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
                if (!resolvedNativePayload.isNullOrBlank()) {
                    // Release main-process exclusive TDLib lock on `noBackupFilesDir/tdlib_db` before `:player` opens it
                    TelePortApplication.tdLibManager(this@MainActivity).suspendForProcessHandover(timeoutMs = 5_000L)
                }
                withContext(Dispatchers.Main) {
                    if (isFinishing || isDestroyed) return@withContext
                    if (resolvedNativePayload.isNullOrBlank()) {
                        Toast.makeText(
                            this@MainActivity,
                            "Stream-Quellen konnten nativ nicht entschlüsselt werden.",
                            Toast.LENGTH_LONG
                        ).show()
                        return@withContext
                    }

                    // Save D-Pad focus before transitioning to isolated :player process
                    evaluateJsOnTrustedOrigin(
                        "window.__saveFocusBeforeStreamClient&&window.__saveFocusBeforeStreamClient();"
                    )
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
        var resolvedSchemaVersion = 1
        var resolvedSources = JSONArray()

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
                    val json = if (resp.isSuccessful) {
                        resp.json ?: resp.bodyText.takeIf { it.isNotBlank() }?.let { JSONObject(it) }
                    } else {
                        null
                    }
                    if (json != null) {
                        val encB64u = json.optString("encrypted_sources_b64u", "").trim()
                        val kv = json.optInt("key_version", 1).coerceAtLeast(1)
                        val revId = json.optLong("revision_id", 0L)
                        val tmdbId = json.optInt("tmdb_id", 0)
                        if (encB64u.isNotEmpty()) {
                            catalogDb.upsertEncryptedMediaSourcesLocally(
                                mediaId = mediaId,
                                tmdbId = tmdbId,
                                season = season,
                                episode = episode,
                                revisionId = revId,
                                keyVersion = kv,
                                encryptedSourcesB64u = encB64u
                            )
                            val liveAppKeys = keystoreVault.getAllLiveAppKeys()
                            try {
                                val appKey = liveAppKeys[kv]
                                if (appKey != null) {
                                    val aadV2 = TeleportCrypto.buildMediaSourcesAadV2(mediaId, season, episode, kv, revId.coerceAtLeast(0L))
                                    val aadV1 = TeleportCrypto.buildMediaSourcesAad(mediaId, season, episode, kv)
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
                                    resolvedSources = decObj.optJSONArray("sources") ?: JSONArray()
                                }
                            } finally {
                                liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                            }
                        }
                    }
                } catch (_e: Exception) {}
            }
        }

        if (resolvedSources.length() == 0) return null

        return JSONObject().apply {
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

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val isBackHardwareKey =
            code == KeyEvent.KEYCODE_BACK ||
                code == KeyEvent.KEYCODE_ESCAPE ||
                code == KeyEvent.KEYCODE_BUTTON_B

        val anyNativeOverlayOpen =
            (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE) ||
                (::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE) ||
                (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)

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

        if (event.action == KeyEvent.ACTION_DOWN) {
            if (code == KeyEvent.KEYCODE_MENU) {
                openNativeOptionsDialog()
                return true
            }
            if (!anyNativeOverlayOpen) {
                when (code) {
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                    KeyEvent.KEYCODE_MEDIA_PLAY,
                    KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                        dispatchJsMediaKey("MediaPlayPause")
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

    internal fun dispatchJsMediaKey(keyName: String) {
        val safeKey = keyName.replace(Regex("[^A-Za-z0-9]"), "")
        if (safeKey.isEmpty()) return
        evaluateJsOnTrustedOrigin(
            "window.dispatchEvent(new KeyboardEvent('keydown',{key:'$safeKey',bubbles:true}));"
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
                setupOverlay.visibility = View.GONE
                updateKeepScreenOnFlag()
                updateStatusBarVisibility()
                triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
                restoreFocusAfterNativeOverlay()
                return
            }
            if (configuredServerOrigin != null) {
                stopLanQrSetupServer()
                setupOverlay.visibility = View.GONE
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

    override fun onPause() {
        super.onPause()
        unregisterShakeDetector()
        cancelScheduledAutoRetry()
        if (::webView.isInitialized) {
            webView.onPause()
            webView.pauseTimers()
        }
    }

    override fun onResume() {
        super.onResume()
        refreshStatusBarPills()
        registerShakeDetectorIfMobile()
        if (cachedPairedKeyringState == null && ::keystoreVault.isInitialized && !keystoreVault.isClockSyncedForKeystore()) {
            scheduleClockSyncBootstrapRetry()
        }
        if (::webView.isInitialized) {
            webView.resumeTimers()
            webView.onResume()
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
                    kotlinx.coroutines.delay(400L)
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
        }
    }

    override fun onStop() {
        super.onStop()
        cancelScheduledAutoRetry()
        stopLanQrSetupServer()
        CookieManager.getInstance().flush()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && ::webView.isInitialized) {
            try {
                // Nur RAM-Cache freigeben (für 1-GB Fire TV / Android TV Sticks), Disk-Cache bleibt erhalten
                webView.clearCache(false)
                TeleportImageCache.trimMemory(this)
            } catch (_e: Exception) {}
        }
    }

    override fun onDestroy() {
        unregisterShakeDetector()
        cancelScheduledAutoRetry()
        shellLoadJob?.cancel()
        pendingClockSyncBootstrapJob?.cancel()
        pairingPollJob?.cancel()
        deltaSyncJob?.cancel()
        initialSyncJob?.cancel()
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        activeTdLibLoginDialog?.dismiss()
        activeTdLibLoginDialog = null
        activityScope.cancel()
        mainHandler.removeCallbacksAndMessages(null)
        setupQrHostRef = null
        setupUrlReceivedHandler = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let { cb ->
                try {
                    onBackInvokedDispatcher.unregisterOnBackInvokedCallback(cb)
                } catch (_e: Exception) {}
            }
            backInvokedCallback = null
        }
        stopLanQrSetupServer()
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
                        put("paired", !snap.userHash.isNullOrBlank() && snap.liveAppKeys.isNotEmpty())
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

                // Persist immediately so subsequent JS status reads reflect the new BYO credentials
                keystoreVault.setCustomTgApiCredentials(parsedId, validHash)
                if (willResetSession) {
                    setTdlibNativeAuthorized(false)
                }

                // Perform clean TDLib LogOut/reset (if needed) and restart asynchronously off the bridge thread
                tdManager.applyCustomApiCredentialsAsync(
                    apiId = parsedId,
                    apiHash = validHash,
                    preferPhoneLogin = true
                ) { res ->
                    if (res.sessionReset) {
                        setTdlibNativeAuthorized(false)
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
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
            }
            return try {
                val tdManager = TelePortApplication.tdLibManager(this@MainActivity)
                val beforeStatus = tdManager.getTgApiCredentialStatusJson()
                val prevActiveApiId = beforeStatus.optInt("active_session_api_id", 0)

                keystoreVault.clearCustomTgApiCredentials()
                val nextResolved = keystoreVault.resolveEffectiveTdLibCredentials()
                val nextApiId = nextResolved?.apiId ?: 0
                val willResetSession = prevActiveApiId > 0 && prevActiveApiId != nextApiId
                if (willResetSession) {
                    setTdlibNativeAuthorized(false)
                }

                tdManager.clearCustomApiCredentialsAsync { res ->
                    if (res.sessionReset) {
                        setTdlibNativeAuthorized(false)
                    }
                    notifyWebViewNativeStatusChanged()
                }

                JSONObject().apply {
                    put("ok", true)
                    put("session_reset", willResetSession)
                    put("source", nextResolved?.source?.wireName ?: "none")
                    put("effective_api_id", nextResolved?.apiId ?: JSONObject.NULL)
                    put("waiting_for_credentials", nextResolved == null)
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
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                showNativeApprovePairingDialog(preferredOrigin = configuredServerOrigin)
            }
        }

        /**
         * Opens the native TDLib QR-Login overlay on TV (`FLAG_SECURE` protected).
         */
        @JavascriptInterface
        fun openNativeTdlibQrLogin() {
            if (!isTrustedBridgeOrigin()) return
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
            TdLibSinglePassUploader.AdminLocalPassphraseVault.lockAndZeroize()
            return true
        }

        @JavascriptInterface
        fun setUploadWifiOnly(wifiOnly: Boolean): Boolean {
            if (!isTrustedBridgeOrigin()) return false
            TdLibUploadWorker.setWifiOnlyRequired(this@MainActivity, wifiOnly)
            return TdLibUploadWorker.isWifiOnlyRequired(this@MainActivity)
        }

        @JavascriptInterface
        fun setUploadRateLimitKbps(kbps: Int): Int {
            if (!isTrustedBridgeOrigin()) return 0
            TdLibUploadWorker.setUploadRateLimitKbps(this@MainActivity, kbps.coerceAtLeast(0))
            return TdLibUploadWorker.getUploadRateLimitKbps(this@MainActivity)
        }

        @JavascriptInterface
        fun pickSafVideoForModeA() {
            if (!isTrustedBridgeOrigin()) return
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
                if (jobId.length > 128 || jobId.contains("..") || jobId.contains('/') || jobId.contains('\\')) {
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
            val id = (jobId ?: "").trim()
            if (id.isEmpty() || id.length > 128 || id.contains("..") || id.contains('/') || id.contains('\\')) {
                return JSONObject().put("ok", false).put("error", "Ungültige job_id").toString()
            }
            if (!keystoreVault.isClockSyncedForKeystore()) {
                scheduleClockSyncBootstrapRetry()
                return clockNotSyncedBridgeJson()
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
            return try {
                val resp = kotlinx.coroutines.runBlocking(Dispatchers.IO) {
                    authClient.executeAuthenticatedRequestWithAutoRetry(
                        method = "POST",
                        path = "/api/wishes",
                        bodyJson = reqBody,
                        serverUrl = origin
                    )
                }
                val parsed = resp.json ?: resp.bodyText.takeIf { it.isNotBlank() }?.let {
                    try { JSONObject(it) } catch (_e: Exception) { null }
                }
                if (resp.isSuccessful && (parsed == null || parsed.optBoolean("ok", true))) {
                    JSONObject()
                        .put("ok", true)
                        .put("wish_id", wishId)
                        .put("key_version", keyVersion)
                        .toString()
                } else {
                    JSONObject()
                        .put("ok", false)
                        .put("httpStatus", resp.statusCode)
                        .put("error", parsed?.optString("error", "HTTP_${resp.statusCode}") ?: "HTTP_${resp.statusCode}")
                        .toString()
                }
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", e.message ?: "WISH_SUBMIT_FAILED")
                    .toString()
            }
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
            mainHandler.post { openNativeOptionsDialog() }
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
            val parsedHost = try { (Uri.parse(target).host ?: "").lowercase() } catch (_e: Exception) { "" }
            val isTg = target.startsWith("tg://", ignoreCase = true) || parsedHost == "t.me" || parsedHost.endsWith(".t.me")
            mainHandler.post { openSafeExternalIntent(target, isTelegram = isTg, isOtpAuth = isOtpAuth) }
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
            mainHandler.post { openNativeProfilesAndFskDialog() }
        }

        @JavascriptInterface
        fun openUploadCenterDialog() {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post { openNativeAdminUploaderAndVaultDialog() }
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
                statusBarUserHidden = !visible
                updateStatusBarVisibility()
            }
        }
    }
}
