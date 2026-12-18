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
        private const val PREFS_TDLIB_STATE = "teleport_native_tdlib_state"
        private const val PREF_TDLIB_SESSION_READY = "tdlib_is_authorized"
        private const val PREF_TDLIB_QR_LINK = "tdlib_pending_qr_link"
        private const val PREF_NOTIF_PERM_REQUESTED = "post_notifications_requested_once"
        private const val REQUEST_CODE_SAF_VIDEO_PICK = 9401
        private const val REQUEST_CODE_POST_NOTIFICATIONS = 9402
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var mainContentColumn: LinearLayout
    private lateinit var statusBarContainer: LinearLayout
    private lateinit var statusServerPill: TextView
    private lateinit var statusProfilePill: TextView
    private lateinit var statusTdlibPill: TextView
    private lateinit var statusUploadPill: TextView
    private lateinit var statusMenuPill: TextView
    private var statusBarUserHidden: Boolean = false
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var setupOverlay: ScrollView
    private lateinit var pairingOverlay: ScrollView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorMessageText: TextView
    private lateinit var errorRetryHintText: TextView
    private lateinit var errorRetryBtn: Button
    private lateinit var errorBotStartBtn: Button
    private var errorBotStartUsername: String? = null

    private lateinit var keystoreVault: TeleportKeystoreVault
    private lateinit var authClient: TeleportAuthClient
    private lateinit var catalogDb: TeleportLocalCatalogDb
    private lateinit var offlineShellManager: TeleportOfflineShellManager
    private lateinit var webViewAssetLoader: WebViewAssetLoader

    private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var shellLoadJob: Job? = null
    private var pairingPollJob: Job? = null
    private var deltaSyncJob: Job? = null
    private var initialSyncJob: Job? = null
    private var initialSyncActive: Boolean = false
    private var isInitialSyncOverlayVisible: Boolean = false
    @Volatile
    private var cachedPairedKeyringState: Boolean? = null
    private var activeTdLibLoginDialog: TdLibLoginDialog? = null
    private var selectedSafVideoUri: Uri? = null
    private var safSelectionCallback: ((Uri) -> Unit)? = null

    private var customVideoView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var platformName: String = "Mobile"
    private var configuredServerOrigin: String? = null
    @Volatile
    private var currentWebViewOrigin: String? = null

    private var lanQrSetupServer: LanQrSetupServer? = null
    private var lanP2pServer: LanDirectP2pServer? = null
    private var latestUploadProgress: TdLibSinglePassUploader.UploadProgressStatus? = null
    private var uploadDialogProgressBar: ProgressBar? = null
    private var uploadDialogProgressText: TextView? = null
    private var activeProfileLastSyncedId: String = HouseholdProfileStore.DEFAULT_PROFILE_ID
    private var lastBackPressAt: Long = 0L
    private var lastNativeBackTriggerAt: Long = 0L
    private var backInvokedCallback: OnBackInvokedCallback? = null
    private var mainFrameHadError: Boolean = false
    private var sysMarginLeft: Int = 0
    private var sysMarginTop: Int = 0
    private var sysMarginRight: Int = 0
    private var sysMarginBottom: Int = 0
    private var jsKeepScreenOnRequested: Boolean = false
    private var sensitiveOverlaySecureActive: Boolean = false
    private var returnedFromPlayerActivity: Boolean = false
    private var lastPlayedMediaId: String = ""
    private var lastPlayedProfileId: String = "default"
    private var lastPlayedSeason: Int = 0
    private var lastPlayedEpisode: Int = 0
    private var pendingPlaybackPayloadAfterTdlibAuth: String? = null
    private var setupQrHostRef: LinearLayout? = null
    private var setupUrlReceivedHandler: ((String) -> Unit)? = null
    private var autoRetryAttemptCount: Int = 0
    private var lastErrorAllowAutoRetry: Boolean = false
    private var autoRetryRunnable: Runnable? = null
    private val autoRetryDelaysMs = longArrayOf(2500L, 5000L)
    private var sensorManager: SensorManager? = null
    private var accelerometerSensor: Sensor? = null
    private var shakeSensorRegistered: Boolean = false
    private var lastShakePeakAt: Long = 0L
    private var shakePeakCount: Int = 0
    private var lastShakeDispatchedAt: Long = 0L

    private val shakeSensorListener = object : SensorEventListener {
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

    private fun isTvPlatform(): Boolean {
        return platformName.equals("AndroidTV", ignoreCase = true) ||
            platformName.equals("FireTV", ignoreCase = true)
    }

    /**
     * Checks that the current WebView frame origin strictly matches the local `WebViewAssetLoader`
     * Secure-Context origin (`https://appassets.androidplatform.net`) or offline shell origin.
     */
    private fun isTrustedOriginString(origin: String?): Boolean {
        if (origin.isNullOrBlank()) return false
        return origin == LOCAL_ASSET_ORIGIN ||
            origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN
    }

    private fun isTrustedBridgeOrigin(): Boolean {
        return isTrustedOriginString(currentWebViewOrigin)
    }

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

    private fun escapeJsonForJs(rawJson: String): String {
        return rawJson
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
    }

    private fun evaluateJsOnTrustedOrigin(script: String, resultCallback: ((String?) -> Unit)? = null): Boolean {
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

    private var pendingClockSyncBootstrapJob: Job? = null
    @Volatile
    private var pendingClockSyncAutoWizard: Boolean = false
    @Volatile
    private var pendingClockSyncTargetOrigin: String? = null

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
    private fun scheduleClockSyncBootstrapRetry(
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

    private val isTdlibSessionReady: Boolean
        get() = TelePortApplication.tdLibManager(this).authUiState.value is TdLibManager.AuthUiState.Ready

    private fun isTdlibNativeAuthorized(): Boolean = isTdlibSessionReady

    private fun setTdlibNativeAuthorized(authorized: Boolean) {
        getSharedPreferences(PREFS_TDLIB_STATE, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREF_TDLIB_SESSION_READY, authorized)
            .apply()
    }

    private fun notifyWebViewNativeStatusChanged() {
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
    private fun updateSensitiveOverlayFlagSecure() {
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

    private fun registerShakeDetectorIfMobile() {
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

    private fun unregisterShakeDetector() {
        if (!shakeSensorRegistered) return
        try {
            sensorManager?.unregisterListener(shakeSensorListener)
        } catch (_e: Exception) {}
        shakeSensorRegistered = false
        shakePeakCount = 0
    }

    @Suppress("DEPRECATION")
    private fun triggerNativeHaptic(rawStyle: String?) {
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
            setupOverlay.setPadding(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
            pairingOverlay.setPadding(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
            val errBase = dp(24)
            errorOverlay.setPadding(
                errBase + safeBars.left,
                errBase + safeBars.top,
                errBase + safeBars.right,
                errBase + safeBars.bottom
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
    private fun configureWebView(wv: WebView) {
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

    private fun updateKeepScreenOnFlag() {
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

    private fun exitCustomVideoFullscreen() {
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
    private fun hideSystemBarsForVideo(hide: Boolean) {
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

    private fun loadTelePortUrl(httpsUrl: String, autoStartWizardIfUnpaired: Boolean = false) {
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
    private fun loadLocalOfflineShellGui(forceBuiltinOfflineGui: Boolean = false) {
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

    private fun openTelegramBotStartAction(botUsername: String? = null) {
        val url = TeleportErrorTranslator.buildTelegramBotStartUrl(
            botUsername ?: authClient.getCachedBotUsername()
        )
        openSafeExternalIntent(url, isTelegram = true)
    }

    private fun formatCountDe(value: Int): String {
        return NumberFormat.getIntegerInstance(Locale.GERMANY).format(value.coerceAtLeast(0))
    }

    private fun showSyncErrorFeedbackDialog(translated: TeleportErrorTranslator.TranslatedError) {
        if (isFinishing || isDestroyed) return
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
            textSize = 18.5f
            typeface = Typeface.DEFAULT_BOLD
        }
        val msgView = TextView(this).apply {
            text = translated.userMessage
            setTextColor(Color.parseColor("#E2E8F0"))
            textSize = 14.5f
            setPadding(0, dp(10), 0, dp(14))
        }
        container.addView(titleView)
        container.addView(msgView)

        var primaryFocusView: View? = null
        if (translated.showOpenBotStartButton) {
            val botBtn = createCinemaButton(TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON, primary = true) {
                dialog.dismiss()
                openTelegramBotStartAction(translated.botUsername)
            }
            container.addView(botBtn, btnLp(0))
            primaryFocusView = botBtn
        }
        if (translated.showOfflineFallbackHint) {
            val offlineBtn = createCinemaButton("Lokale Offline-GUI öffnen", primary = primaryFocusView == null) {
                dialog.dismiss()
                loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
            }
            container.addView(offlineBtn, btnLp(if (primaryFocusView == null) 0 else dp(8)))
            if (primaryFocusView == null) primaryFocusView = offlineBtn
        }
        val retryBtn = createCinemaButton("Sync erneut versuchen", primary = primaryFocusView == null) {
            dialog.dismiss()
            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
        }
        container.addView(retryBtn, btnLp(if (primaryFocusView == null) 0 else dp(8)))
        if (primaryFocusView == null) primaryFocusView = retryBtn

        val closeBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }
        container.addView(closeBtn, btnLp(dp(8)))

        dialog.setView(scroll)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        primaryFocusView?.requestFocus()
    }

    private fun triggerBackgroundCatalogDeltaSync(showFeedbackOnError: Boolean = false) {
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
    private fun buildOnboardingThreeStepHeader(activeStep: Int): LinearLayout {
        val isTv = ServerConfigStore.isTvPlatform(platformName)
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), Color.parseColor("#1E293B"))
            }
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(14)
            }
        }

        val steps = listOf(
            Triple(1, "Server-URL", "1. Server-URL prüfen"),
            Triple(2, "QR/Code", "2. QR/Code koppeln"),
            Triple(3, "Katalog-Sync", "3. Erster Katalog-Sync")
        )

        val pillsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val barRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(4)
            ).apply {
                topMargin = dp(8)
            }
        }

        steps.forEachIndexed { idx, (stepNum, shortLabel, fullLabel) ->
            val isCompleted = stepNum < activeStep
            val isCurrent = stepNum == activeStep
            val prefix = when {
                isCompleted -> "✓ "
                isCurrent -> "● "
                else -> ""
            }
            val labelText = if (isTv) "$prefix$fullLabel" else "$prefix$stepNum. $shortLabel"
            val stepView = TextView(this).apply {
                text = labelText
                gravity = Gravity.CENTER
                textSize = if (isTv) 12.5f else 11.5f
                typeface = if (isCurrent || isCompleted) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
                setTextColor(
                    when {
                        isCompleted -> Color.parseColor("#34D399")
                        isCurrent -> Color.parseColor("#38BDF8")
                        else -> Color.parseColor("#64748B")
                    }
                )
                setPadding(dp(4), dp(2), dp(4), dp(2))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            pillsRow.addView(stepView)

            val seg = View(this).apply {
                background = GradientDrawable().apply {
                    cornerRadius = dp(2).toFloat()
                    setColor(
                        when {
                            isCompleted -> Color.parseColor("#10B981")
                            isCurrent -> Color.parseColor("#38BDF8")
                            else -> Color.parseColor("#1E293B")
                        }
                    )
                }
                layoutParams = LinearLayout.LayoutParams(0, dp(4), 1f).apply {
                    if (idx > 0) leftMargin = dp(6)
                }
            }
            barRow.addView(seg)
        }

        wrapper.addView(pillsRow)
        wrapper.addView(barRow)
        return wrapper
    }

    // =========================================================================
    // Geführter 3-Schritt-Start-Assistent:
    // Schritt 1 (Server-URL) -> Schritt 2 (QR/Code-Pairing) -> Schritt 3 (Erster Katalog-Sync mit Prozentbalken)
    // =========================================================================

    private fun hidePairingOverlay() {
        pairingPollJob?.cancel()
        pairingPollJob = null
        if (::pairingOverlay.isInitialized) {
            pairingOverlay.removeAllViews()
            pairingOverlay.visibility = View.GONE
        }
        updateSensitiveOverlayFlagSecure()
        updateKeepScreenOnFlag()
        updateStatusBarVisibility()
        if (::webView.isInitialized && setupOverlay.visibility != View.VISIBLE) {
            webView.requestFocus()
        }
    }

    /**
     * Step 2 of the 3-Step First-Start Card:
     * Native 2-Step-SAS-Pairing Overlay (`POST /api/v1/pairing/start` -> `/api/v1/pairing/poll`).
     * Shows a large QR code + pairing code + 5-character SAS comparison code, enables `FLAG_SECURE`
     * while visible, translates Worker/network errors cleanly, and advances to Step 3 (Initial Catalog Sync).
     */
    private fun showNativeSasPairingOverlay(
        autoAdvanceToTdlibQr: Boolean = true,
        autoAdvanceToInitialSync: Boolean = true
    ) {
        val origin = configuredServerOrigin
            ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
        if (origin.isNullOrBlank() || origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN) {
            showServerSetupScreen(canCancel = true)
            return
        }
        configuredServerOrigin = origin

        pairingPollJob?.cancel()
        setupOverlay.visibility = View.GONE
        pairingOverlay.removeAllViews()
        pairingOverlay.visibility = View.VISIBLE
        updateSensitiveOverlayFlagSecure()
        updateKeepScreenOnFlag()
        updateStatusBarVisibility()

        val isTv = ServerConfigStore.isTvPlatform(platformName)
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(if (isTv) 24 else 16), dp(20), dp(if (isTv) 24 else 16), dp(24))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(2), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(if (isTv) 24 else 18), dp(20), dp(if (isTv) 24 else 18), dp(20))
            layoutParams = LinearLayout.LayoutParams(
                if (isTv) dp(760) else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val threeStepHeader = buildOnboardingThreeStepHeader(activeStep = 2)

        val titleView = TextView(this).apply {
            text = "Schritt 2: Gerät per QR-Code oder Code koppeln"
            setTextColor(Color.WHITE)
            textSize = if (isTv) 22f else 20f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(2), 0, dp(6))
        }
        val descView = TextView(this).apply {
            text = "Scanne den QR-Code mit deinem bereits angemeldeten Smartphone (oder gib den Code dort ein) und vergleiche den 5-stelligen SAS-Sicherheitscode."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 14f
            setPadding(0, 0, 0, dp(14))
        }

        val contentRow = LinearLayout(this).apply {
            orientation = if (isTv) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1), Color.parseColor("#1E3A8A"))
            }
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }

        val qrImageView = ImageView(this).apply {
            setBackgroundColor(Color.WHITE)
            setPadding(dp(8), dp(8), dp(8), dp(8))
            layoutParams = LinearLayout.LayoutParams(dp(196), dp(196)).apply {
                if (!isTv) gravity = Gravity.CENTER_HORIZONTAL
            }
        }

        val rightCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(if (isTv) dp(20) else 0, if (isTv) 0 else dp(14), 0, 0)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val pairingCodeView = TextView(this).apply {
            text = "Code wird angefordert …"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.MONOSPACE
        }

        val sasLabelView = TextView(this).apply {
            text = "5-stelliger SAS-Vergleichscode:"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            setPadding(0, dp(10), 0, dp(4))
        }

        val sasBadgeView = TextView(this).apply {
            text = "— — — — —"
            setTextColor(Color.parseColor("#34D399"))
            textSize = 28f
            typeface = Typeface.MONOSPACE
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#052E16"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#10B981"))
            }
            setPadding(dp(14), dp(8), dp(14), dp(8))
        }

        val statusHintView = TextView(this).apply {
            text = "Verbinde mit $origin …"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 13.5f
            setPadding(0, dp(10), 0, 0)
        }

        rightCol.addView(pairingCodeView)
        rightCol.addView(sasLabelView)
        rightCol.addView(sasBadgeView)
        rightCol.addView(statusHintView)

        contentRow.addView(qrImageView)
        contentRow.addView(rightCol)

        var pairingErrorBotUsername: String? = null
        val pairingBotStartBtn = createCinemaButton(
            TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON,
            primary = true
        ) {
            openTelegramBotStartAction(pairingErrorBotUsername)
        }.apply {
            visibility = View.GONE
        }

        val pairingOfflineBtn = createCinemaButton(
            "Lokale Offline-GUI öffnen",
            primary = false
        ) {
            hidePairingOverlay()
            loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
        }.apply {
            visibility = View.GONE
        }

        val btnRow = LinearLayout(this).apply {
            orientation = if (isTv) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.START
            setPadding(0, dp(16), 0, 0)
        }

        val refreshCodeBtn = createCinemaButton("Neuen QR-Code erzeugen", primary = true) {
            showNativeSasPairingOverlay(
                autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                autoAdvanceToInitialSync = autoAdvanceToInitialSync
            )
        }
        val backToStep1Btn = createCinemaButton("← Schritt 1: Server-URL", primary = false) {
            hidePairingOverlay()
            showServerSetupScreen(canCancel = configuredServerOrigin != null)
        }
        val skipOrCloseBtn = createCinemaButton("Später / Schließen", primary = false) {
            hidePairingOverlay()
        }

        val fullWidthLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        if (isTv) {
            btnRow.addView(refreshCodeBtn)
            btnRow.addView(spaceView(dp(10)))
            btnRow.addView(backToStep1Btn)
            btnRow.addView(spaceView(dp(10)))
            btnRow.addView(skipOrCloseBtn)
        } else {
            val inviteCodeBtn = createCinemaButton("Einladungs-Code (TPKEY1) eingeben", primary = false) {
                showNativeInviteCodeDialog(preferredOrigin = origin)
            }
            btnRow.addView(refreshCodeBtn, fullWidthLp(0))
            btnRow.addView(inviteCodeBtn, fullWidthLp(dp(10)))
            btnRow.addView(backToStep1Btn, fullWidthLp(dp(10)))
            btnRow.addView(skipOrCloseBtn, fullWidthLp(dp(10)))
        }

        card.addView(threeStepHeader)
        card.addView(titleView)
        card.addView(descView)
        card.addView(contentRow)
        card.addView(pairingBotStartBtn, fullWidthLp(dp(12)))
        card.addView(pairingOfflineBtn, fullWidthLp(dp(8)))
        card.addView(btnRow)
        outer.addView(card)
        pairingOverlay.addView(outer)
        refreshCodeBtn.requestFocus()

        pairingPollJob = activityScope.launch {
            try {
                val startResp = authClient.startPairing(serverUrl = origin)
                val pairUrl = startResp.qrUri.ifBlank { "$origin/app#c=${Uri.encode(startResp.pairingCode)}" }
                val qrBmp = withContext(Dispatchers.Default) {
                    LanQrSetupServer.generateQrBitmap(pairUrl, dp(196))
                }
                if (qrBmp != null) {
                    qrImageView.setImageBitmap(qrBmp)
                }
                pairingCodeView.text = "Pairing-Code: ${startResp.pairingCode}"
                statusHintView.setTextColor(Color.parseColor("#38BDF8"))
                statusHintView.text = "1. Scanne den QR-Code mit deinem Handy …"

                while (isActive) {
                    delay(1800L)
                    when (val pollState = authClient.pollPairing(startResp.pairingCode, serverUrl = origin)) {
                        is TeleportAuthClient.PairingPollState.Pending -> {
                            statusHintView.setTextColor(Color.parseColor("#38BDF8"))
                            statusHintView.text = "Warte auf QR-Scan vom Handy …"
                        }
                        is TeleportAuthClient.PairingPollState.SasReady -> {
                            val spacedSas = pollState.sasCode.toCharArray().joinToString(" ")
                            sasBadgeView.text = spacedSas
                            statusHintView.setTextColor(Color.parseColor("#34D399"))
                            statusHintView.text = "2. Handy erkannt! Bitte bestätige auf dem Handy, dass der 5-stellige SAS-Code exakt übereinstimmt."
                        }
                        is TeleportAuthClient.PairingPollState.Approved -> {
                            cachedPairedKeyringState = true
                            sasBadgeView.text = "✓ GEKOPPELT"
                            statusHintView.setTextColor(Color.parseColor("#34D399"))
                            statusHintView.text = "Schlüsselbund (Key v${pollState.currentKeyVersion}) entschlüsselt & im Hardware-KeyStore gesichert!"
                            Toast.makeText(
                                this@MainActivity,
                                "Kopplung erfolgreich! Starte Schritt 3: Erster Katalog-Sync …",
                                Toast.LENGTH_SHORT
                            ).show()
                            evaluateJsOnTrustedOrigin(
                                "if(typeof window.__tpOnNativePaired==='function'){window.__tpOnNativePaired();}"
                            )
                            delay(450L)
                            if (autoAdvanceToInitialSync) {
                                showInitialCatalogSyncOverlay(
                                    serverOrigin = origin,
                                    offerTdlibAfterSync = autoAdvanceToTdlibQr
                                )
                            } else {
                                triggerBackgroundCatalogDeltaSync()
                                if (autoAdvanceToTdlibQr && !isTdlibNativeAuthorized()) {
                                    showNativeTdlibQrOverlay()
                                } else {
                                    hidePairingOverlay()
                                    reloadOrLoadActiveUrl()
                                }
                            }
                            break
                        }
                        is TeleportAuthClient.PairingPollState.Expired -> {
                            statusHintView.setTextColor(Color.parseColor("#F87171"))
                            statusHintView.text = "Der Pairing-Code ist abgelaufen. Wähle „Neuen QR-Code erzeugen“."
                            refreshCodeBtn.requestFocus()
                            break
                        }
                    }
                }
            } catch (e: Exception) {
                val translated = TeleportErrorTranslator.translateThrowable(
                    throwable = e,
                    fallbackBotUsername = authClient.getCachedBotUsername()
                )
                pairingErrorBotUsername = translated.botUsername
                statusHintView.setTextColor(Color.parseColor("#F87171"))
                statusHintView.text = translated.userMessage
                pairingBotStartBtn.visibility = if (translated.showOpenBotStartButton) View.VISIBLE else View.GONE
                pairingOfflineBtn.visibility = if (translated.showOfflineFallbackHint) View.VISIBLE else View.GONE
                if (translated.showOpenBotStartButton) {
                    pairingBotStartBtn.requestFocus()
                } else {
                    refreshCodeBtn.requestFocus()
                }
            }
        }
    }

    /**
     * Android Mobile only (`!isTvPlatform()`): FLAG_SECURE dialog to paste a `TPKEY1:...`
     * invite code or `#tp_invite=TPKEY1:...` PWA link. Strictly disabled on Fire TV Leaf devices.
     */
    private fun showNativeInviteCodeDialog(preferredOrigin: String? = null) {
        if (isTvPlatform()) {
            Toast.makeText(
                this,
                "Fire TV nutzt QR-/SAS-Kopplung über dein Smartphone (kein TPKEY1 auf TV).",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        val input = EditText(this).apply {
            hint = "TPKEY1:... Code oder Einladungs-Link"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(false)
            maxLines = 4
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Einladungs-Schlüssel (TPKEY1)")
            .setMessage("Füge den vom Admin erhaltenen TPKEY1-Code oder Link ein. Der Schlüssel bleibt ausschließlich im lokalen Hardware-Tresor.")
            .setView(input)
            .setPositiveButton("Prüfen & Speichern") { _, _ ->
                val rawCode = input.text?.toString()?.trim().orEmpty()
                input.text?.clear()
                if (rawCode.isBlank()) {
                    Toast.makeText(this, "Bitte einen gültigen TPKEY1-Code einfügen.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                activityScope.launch {
                    try {
                        val res = authClient.importInviteBundleAndBootstrap(
                            rawInput = rawCode,
                            serverUrl = preferredOrigin ?: configuredServerOrigin
                        )
                        if (configuredServerOrigin.isNullOrBlank() && !res.workerOrigin.isNullOrBlank()) {
                            val saved = ServerConfigStore.saveActiveUrl(this@MainActivity, res.workerOrigin)
                            if (!saved.isNullOrBlank()) {
                                configuredServerOrigin = ServerConfigStore.extractOrigin(saved)
                            }
                        }
                        Toast.makeText(this@MainActivity, res.message, Toast.LENGTH_LONG).show()
                        if (res.hasLiveAppKey) {
                            cachedPairedKeyringState = true
                            hidePairingOverlay()
                            reloadOrLoadActiveUrl()
                        }
                    } catch (err: Exception) {
                        Toast.makeText(
                            this@MainActivity,
                            err.message ?: "Einladungs-Code ungültig.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
            .setNegativeButton("Abbrechen", null)
            .create()
        dialog.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
    }

    /**
     * Android Mobile only (`!isTvPlatform()`): FLAG_SECURE 2-step dialog to approve a 2nd device
     * (e.g. Fire TV or 2nd browser/PWA) by pasting its full V1.4 `#c=...&p=...&d=...&h=...` link,
     * verifying `TP_ENC_BIND` + 5-char SAS code, and transmitting `0x02` Leaf envelopes.
     */
    private fun showNativeApprovePairingDialog(preferredOrigin: String? = null) {
        if (isTvPlatform()) {
            Toast.makeText(
                this,
                "Fire TV ist ein Leaf-Gerät (0x01) und kann keine weiteren Geräte freigeben.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        val origin = preferredOrigin?.trim()?.ifBlank { null }
            ?: configuredServerOrigin
            ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
        if (origin.isNullOrBlank() || origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN) {
            Toast.makeText(this, "Bitte zuerst eine gültige Server-URL verbinden.", Toast.LENGTH_LONG).show()
            return
        }
        val hasPrimaryUserPsk = try {
            val psk = keystoreVault.getUserPsk()
            if (psk != null) {
                Arrays.fill(psk, 0.toByte())
                true
            } else {
                false
            }
        } catch (_e: Exception) {
            false
        }
        if (!hasPrimaryUserPsk) {
            Toast.makeText(
                this,
                "Dieses Handy hat noch keinen Einladungs-Schlüssel (TPKEY1). Bitte zuerst TPKEY1 importieren.",
                Toast.LENGTH_LONG
            ).show()
            return
        }

        val input = EditText(this).apply {
            hint = "https://…#c=K7M9P2X4&p=… (Kopplungs-Link vom 2. Gerät)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine(false)
            maxLines = 4
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("TV / 2. Gerät freigeben (V1.4)")
            .setMessage("Füge den vollständigen Kopplungs-Link (#c=…&p=…) vom 2. Gerät ein. Dein Handy prüft zuerst die Ed25519-Gerätesignatur (TP_ENC_BIND) und zeigt den 5-stelligen SAS-Code.")
            .setView(input)
            .setPositiveButton("Link prüfen & SAS anzeigen") { _, _ ->
                val rawLink = input.text?.toString()?.trim().orEmpty()
                input.text?.clear()
                if (rawLink.isBlank()) {
                    Toast.makeText(this, "Bitte den vollständigen Kopplungs-Link einfügen.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val pairPskSecret = try {
                    authClient.extractPairPskSecretFromQrUri(rawLink)
                } catch (err: Exception) {
                    Toast.makeText(
                        this,
                        err.message ?: "Kopplungs-Link ungültig (pair_psk im #fragment fehlt).",
                        Toast.LENGTH_LONG
                    ).show()
                    return@setPositiveButton
                }
                val secretClosed = java.util.concurrent.atomic.AtomicBoolean(false)
                val closeSecretOnce = {
                    if (secretClosed.compareAndSet(false, true)) {
                        pairPskSecret.close()
                    }
                }
                activityScope.launch {
                    try {
                        val lookup = authClient.lookupPairingSessionFromQr(
                            qrUriString = rawLink,
                            serverUrl = origin
                        )
                        if (isFinishing || isDestroyed) {
                            closeSecretOnce()
                            return@launch
                        }
                        val spacedSas = lookup.sasCode.toCharArray().joinToString(" ")
                        val commitStarted = java.util.concurrent.atomic.AtomicBoolean(false)
                        val sasDialog = AlertDialog.Builder(this@MainActivity)
                            .setTitle("SAS-Code vergleichen")
                            .setMessage(
                                "Ed25519-Signatur verifiziert:\n" +
                                    "Gerät: ${lookup.deviceName} (${lookup.platform})\n" +
                                    "ID: ${lookup.deviceId}\n\n" +
                                    "5-stelliger SAS-Sicherheitscode:\n$spacedSas\n\n" +
                                    "Stimmt dieser Code exakt mit deinem 2. Gerät überein?"
                            )
                            .setPositiveButton("Ja, Schlüssel übertragen") { _, _ ->
                                commitStarted.set(true)
                                activityScope.launch {
                                    try {
                                        authClient.commitPairingSessionFromPhone(
                                            target = lookup,
                                            pairPsk = pairPskSecret,
                                            serverUrl = origin
                                        )
                                        Toast.makeText(
                                            this@MainActivity,
                                            "Gerät „${lookup.deviceName}“ erfolgreich gekoppelt & 0x02-Schlüssel übertragen!",
                                            Toast.LENGTH_LONG
                                        ).show()
                                    } catch (commitErr: Exception) {
                                        Toast.makeText(
                                            this@MainActivity,
                                            commitErr.message ?: "Schlüsselübertragung fehlgeschlagen.",
                                            Toast.LENGTH_LONG
                                        ).show()
                                    } finally {
                                        closeSecretOnce()
                                    }
                                }
                            }
                            .setNegativeButton("Abbrechen") { _, _ ->
                                closeSecretOnce()
                            }
                            .setOnDismissListener {
                                if (!commitStarted.get()) {
                                    closeSecretOnce()
                                }
                            }
                            .create()
                        sasDialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        sasDialog.show()
                    } catch (err: Exception) {
                        closeSecretOnce()
                        Toast.makeText(
                            this@MainActivity,
                            err.message ?: "Kopplungs-Link konnte nicht geprüft werden.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
            .setNeutralButton("Aus Zwischenablage", null)
            .setNegativeButton("Abbrechen", null)
            .create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL)?.setOnClickListener {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
            val clipText = cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
            if (clipText.isNotEmpty()) {
                input.setText(clipText)
                input.setSelection(clipText.length)
            } else {
                Toast.makeText(this, "Zwischenablage ist leer.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    /**
     * Step 3 of the 3-Step First-Start Card:
     * Initial Catalog Sync with live percentage ProgressBar & formatted title counters
     * designed for large catalogs (32,000+ titles), with translated German errors & Touch/D-Pad controls.
     */
    private fun showInitialCatalogSyncOverlay(
        serverOrigin: String,
        offerTdlibAfterSync: Boolean = true
    ) {
        hidePairingOverlay()
        stopLanQrSetupServer()
        cancelScheduledAutoRetry()
        initialSyncJob?.cancel()
        initialSyncJob = null
        initialSyncActive = true
        isInitialSyncOverlayVisible = true
        setupQrHostRef = null
        setupUrlReceivedHandler = null
        errorOverlay.visibility = View.GONE
        setupOverlay.removeAllViews()
        setupOverlay.visibility = View.VISIBLE
        updateKeepScreenOnFlag()
        updateStatusBarVisibility()

        val isTv = ServerConfigStore.isTvPlatform(platformName)
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(if (isTv) 24 else 16), dp(24), dp(if (isTv) 24 else 16), dp(32))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(2), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(if (isTv) 24 else 18), dp(20), dp(if (isTv) 24 else 18), dp(20))
            layoutParams = LinearLayout.LayoutParams(
                if (isTv) dp(720) else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val threeStepHeader = buildOnboardingThreeStepHeader(activeStep = 3)

        val titleView = TextView(this).apply {
            text = "Schritt 3: Erster Katalog-Sync"
            setTextColor(Color.WHITE)
            textSize = if (isTv) 22f else 20f
            typeface = Typeface.DEFAULT_BOLD
        }
        val subtitleView = TextView(this).apply {
            text = "Deine verschlüsselte Mediathek wird seitenweise geladen und lokal im SQLCipher-Tresor indiziert. Auch große Kataloge (32.000+ Titel) bleiben dabei flüssig und jederzeit fortsetzbar."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13.5f
            setPadding(0, dp(6), 0, dp(16))
        }

        val progressCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1), Color.parseColor("#1E3A8A"))
            }
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }

        val percentHeaderRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val phaseLabelView = TextView(this).apply {
            text = "Verbinde mit Server …"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 14.5f
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val percentBadgeView = TextView(this).apply {
            text = "0 %"
            setTextColor(Color.WHITE)
            textSize = 20f
            typeface = Typeface.MONOSPACE
        }
        percentHeaderRow.addView(phaseLabelView)
        percentHeaderRow.addView(percentBadgeView)

        val syncProgressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            isIndeterminate = true
            progressTintList = ColorStateList.valueOf(Color.parseColor("#38BDF8"))
            indeterminateTintList = ColorStateList.valueOf(Color.parseColor("#38BDF8"))
            progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#1E293B"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(16)
            ).apply {
                topMargin = dp(10)
                bottomMargin = dp(10)
            }
        }

        val counterDetailView = TextView(this).apply {
            text = "Starte ersten Delta-Sync …"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
        }

        progressCard.addView(percentHeaderRow)
        progressCard.addView(syncProgressBar)
        progressCard.addView(counterDetailView)

        val errorBannerView = TextView(this).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#FCA5A5"))
            textSize = 13.5f
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#2A1215"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#EF4444"))
            }
            setPadding(dp(14), dp(10), dp(14), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }

        var syncErrorBotUsername: String? = null
        val botStartBtn = createCinemaButton(
            TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON,
            primary = true
        ) {
            openTelegramBotStartAction(syncErrorBotUsername)
        }.apply {
            visibility = View.GONE
        }

        val fullWidthLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        lateinit var openLibraryBtn: Button
        lateinit var retrySyncBtn: Button
        lateinit var tdlibOptionalBtn: Button
        lateinit var backgroundContinueBtn: Button

        fun closeStep3AndOpenLibrary(continueInBackground: Boolean) {
            initialSyncActive = false
            isInitialSyncOverlayVisible = false
            initialSyncJob?.cancel()
            initialSyncJob = null
            if (continueInBackground) {
                triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
            }
            setupOverlay.removeAllViews()
            setupOverlay.visibility = View.GONE
            updateKeepScreenOnFlag()
            updateStatusBarVisibility()
            reloadOrLoadActiveUrl()
        }

        openLibraryBtn = createCinemaButton("Mediathek öffnen", primary = true) {
            closeStep3AndOpenLibrary(continueInBackground = false)
        }.apply {
            visibility = View.GONE
        }

        retrySyncBtn = createCinemaButton("Erneut versuchen", primary = true) {
            showInitialCatalogSyncOverlay(
                serverOrigin = serverOrigin,
                offerTdlibAfterSync = offerTdlibAfterSync
            )
        }.apply {
            visibility = View.GONE
        }

        tdlibOptionalBtn = createCinemaButton("Optional: Telegram Direct-Stream (TDLib) einrichten", primary = false) {
            initialSyncActive = false
            isInitialSyncOverlayVisible = false
            initialSyncJob?.cancel()
            initialSyncJob = null
            setupOverlay.removeAllViews()
            setupOverlay.visibility = View.GONE
            updateKeepScreenOnFlag()
            updateStatusBarVisibility()
            showNativeTdlibQrOverlay()
        }.apply {
            visibility = View.GONE
        }

        backgroundContinueBtn = createCinemaButton("Im Hintergrund weiter & Mediathek öffnen", primary = false) {
            closeStep3AndOpenLibrary(continueInBackground = true)
        }

        card.addView(threeStepHeader)
        card.addView(titleView)
        card.addView(subtitleView)
        card.addView(progressCard)
        card.addView(errorBannerView)
        card.addView(botStartBtn, fullWidthLp(dp(12)))
        card.addView(openLibraryBtn, fullWidthLp(dp(14)))
        card.addView(retrySyncBtn, fullWidthLp(dp(12)))
        card.addView(tdlibOptionalBtn, fullWidthLp(dp(8)))
        card.addView(backgroundContinueBtn, fullWidthLp(dp(10)))
        outer.addView(card)
        setupOverlay.addView(outer)
        backgroundContinueBtn.requestFocus()

        initialSyncJob = activityScope.launch {
            var pagesBeforeRun = 0
            var lastKnownTotal: Int? = null
            try {
                while (isActive) {
                    var pagesInThisBatch = 0
                    val res = catalogDb.runDeltaSync(
                        serverUrl = serverOrigin,
                        batchLimit = 200,
                        maxPages = 500,
                        onProgress = { upd ->
                            pagesInThisBatch = upd.pageNumber
                            if (upd.estimatedTotalItems != null && upd.estimatedTotalItems > 0) {
                                lastKnownTotal = upd.estimatedTotalItems
                            }
                            val totalPageNum = pagesBeforeRun + upd.pageNumber
                            mainHandler.post {
                                if (isFinishing || isDestroyed || !initialSyncActive) return@post
                                val pct = upd.percent
                                if (pct != null) {
                                    syncProgressBar.isIndeterminate = false
                                    syncProgressBar.progress = pct.coerceIn(0, 100)
                                    percentBadgeView.text = "$pct %"
                                } else {
                                    syncProgressBar.isIndeterminate = true
                                    percentBadgeView.text = "…"
                                }
                                phaseLabelView.setTextColor(Color.parseColor("#38BDF8"))
                                phaseLabelView.text = if (upd.hasMore) {
                                    "Synchronisiere Katalog …"
                                } else {
                                    "Schließe Indexierung ab …"
                                }
                                val syncedFmt = formatCountDe(upd.syncedItemsCount)
                                val estTotal = lastKnownTotal
                                counterDetailView.text = if (estTotal != null && estTotal > 0) {
                                    "$syncedFmt / ${formatCountDe(estTotal)} Titel lokal gesichert · Seite $totalPageNum"
                                } else {
                                    "$syncedFmt Titel lokal gesichert · Seite $totalPageNum"
                                }
                            }
                        }
                    )
                    pagesBeforeRun += pagesInThisBatch

                    if (res.status == "synced" && res.hasMore) {
                        evaluateJsOnTrustedOrigin(
                            "if(typeof window.__tpOnCatalogSynced==='function'){window.__tpOnCatalogSynced(${res.totalCatalogCount});}"
                        )
                        continue
                    }

                    initialSyncActive = false
                    updateKeepScreenOnFlag()

                    when (res.status) {
                        "synced", "up_to_date_304" -> {
                            syncProgressBar.isIndeterminate = false
                            syncProgressBar.progress = 100
                            percentBadgeView.text = "100 %"
                            phaseLabelView.setTextColor(Color.parseColor("#34D399"))
                            phaseLabelView.text = "✓ Erster Katalog-Sync abgeschlossen"
                            counterDetailView.text = "${formatCountDe(res.totalCatalogCount)} Titel lokal verschlüsselt bereit."
                            errorBannerView.visibility = View.GONE
                            botStartBtn.visibility = View.GONE
                            retrySyncBtn.visibility = View.GONE
                            backgroundContinueBtn.visibility = View.GONE
                            openLibraryBtn.visibility = View.VISIBLE
                            if (offerTdlibAfterSync && !isTdlibNativeAuthorized()) {
                                tdlibOptionalBtn.visibility = View.VISIBLE
                            }
                            evaluateJsOnTrustedOrigin(
                                "if(typeof window.__tpOnCatalogSynced==='function'){window.__tpOnCatalogSynced(${res.totalCatalogCount});}"
                            )
                            openLibraryBtn.requestFocus()
                        }
                        "paused_low_storage" -> {
                            syncProgressBar.isIndeterminate = false
                            phaseLabelView.setTextColor(Color.parseColor("#FBBF24"))
                            phaseLabelView.text = "Sync pausiert (Speicherplatz)"
                            errorBannerView.text = res.errorMessage
                                ?: "Weniger als 300 MB freier Speicher — Katalog-Sync wurde pausiert."
                            errorBannerView.visibility = View.VISIBLE
                            retrySyncBtn.visibility = View.VISIBLE
                            backgroundContinueBtn.text = "Mediathek mit bisherigem Stand öffnen"
                            retrySyncBtn.requestFocus()
                        }
                        "clock_not_synced" -> {
                            scheduleClockSyncBootstrapRetry()
                            syncProgressBar.isIndeterminate = false
                            phaseLabelView.setTextColor(Color.parseColor("#FBBF24"))
                            phaseLabelView.text = "Warte auf Uhrzeit-Sync (Pre-NTP)"
                            errorBannerView.text = res.errorMessage
                                ?: "Geräteuhr noch nicht synchronisiert (Pre-NTP) – bitte in wenigen Sekunden erneut versuchen."
                            errorBannerView.visibility = View.VISIBLE
                            retrySyncBtn.visibility = View.VISIBLE
                            backgroundContinueBtn.text = "Mediathek mit bisherigem Stand öffnen"
                            retrySyncBtn.requestFocus()
                        }
                        else -> {
                            syncProgressBar.isIndeterminate = false
                            val translated = TeleportErrorTranslator.translateApiError(
                                statusCode = res.httpStatusCode,
                                errorCode = res.errorCode,
                                rawBody = res.errorMessage,
                                botUsername = res.botUsername ?: authClient.getCachedBotUsername()
                            )
                            syncErrorBotUsername = translated.botUsername
                            phaseLabelView.setTextColor(Color.parseColor("#F87171"))
                            phaseLabelView.text = "Sync unterbrochen"
                            errorBannerView.text = translated.userMessage
                            errorBannerView.visibility = View.VISIBLE
                            botStartBtn.visibility = if (translated.showOpenBotStartButton) View.VISIBLE else View.GONE
                            retrySyncBtn.visibility = View.VISIBLE
                            backgroundContinueBtn.text = if (translated.showOfflineFallbackHint) {
                                "Mediathek offline öffnen"
                            } else {
                                "Mediathek mit bisherigem Stand öffnen"
                            }
                            if (translated.showOpenBotStartButton) {
                                botStartBtn.requestFocus()
                            } else {
                                retrySyncBtn.requestFocus()
                            }
                        }
                    }
                    break
                }
            } catch (_clockErr: ClockNotSyncedException) {
                if (!isActive || isFinishing || isDestroyed) return@launch
                initialSyncActive = false
                updateKeepScreenOnFlag()
                scheduleClockSyncBootstrapRetry()
                syncProgressBar.isIndeterminate = false
                phaseLabelView.setTextColor(Color.parseColor("#FBBF24"))
                phaseLabelView.text = "Warte auf Uhrzeit-Sync (Pre-NTP)"
                errorBannerView.text = "Geräteuhr noch nicht synchronisiert (Pre-NTP) – bitte in wenigen Sekunden erneut versuchen."
                errorBannerView.visibility = View.VISIBLE
                retrySyncBtn.visibility = View.VISIBLE
                backgroundContinueBtn.text = "Mediathek mit bisherigem Stand öffnen"
                retrySyncBtn.requestFocus()
            } catch (e: Exception) {
                if (!isActive || isFinishing || isDestroyed) return@launch
                initialSyncActive = false
                updateKeepScreenOnFlag()
                syncProgressBar.isIndeterminate = false
                val translated = TeleportErrorTranslator.translateThrowable(
                    throwable = e,
                    fallbackBotUsername = authClient.getCachedBotUsername()
                )
                syncErrorBotUsername = translated.botUsername
                phaseLabelView.setTextColor(Color.parseColor("#F87171"))
                phaseLabelView.text = "Sync fehlgeschlagen"
                errorBannerView.text = translated.userMessage
                errorBannerView.visibility = View.VISIBLE
                botStartBtn.visibility = if (translated.showOpenBotStartButton) View.VISIBLE else View.GONE
                retrySyncBtn.visibility = View.VISIBLE
                backgroundContinueBtn.text = if (translated.showOfflineFallbackHint) {
                    "Mediathek offline öffnen"
                } else {
                    "Mediathek öffnen"
                }
                if (translated.showOpenBotStartButton) {
                    botStartBtn.requestFocus()
                } else {
                    retrySyncBtn.requestFocus()
                }
            }
        }
    }

    /**
     * Step 3 of the 3-Step 0-Typing TV Wizard:
     * Native TDLib-QR-Login Dialog (`TdLibLoginDialog`). Connects to the real `TdLibManager`
     * authorization state machine (`WaitOtherDeviceConfirmation` QR / Phone / Code / 2FA) with
     * `FLAG_SECURE` and full D-Pad focus for Fire TV.
     */
    private fun showNativeTdlibQrOverlay(customQrLink: String? = null) {
        pairingPollJob?.cancel()
        hidePairingOverlay()
        activeTdLibLoginDialog?.dismiss()

        val loginDialog = TdLibLoginDialog(
            activity = this,
            onAuthenticated = { tgUserId ->
                setTdlibNativeAuthorized(true)
                Toast.makeText(
                    this,
                    "TDLib Direct-Stream aktiv (Telegram-ID #$tgUserId)",
                    Toast.LENGTH_SHORT
                ).show()
                if (::webView.isInitialized) {
                    evaluateJsOnTrustedOrigin(
                        "if(typeof window.__tpOnNativeTdlibReady==='function'){window.__tpOnNativeTdlibReady($tgUserId);}"
                    )
                    webView.requestFocus()
                }
                notifyWebViewNativeStatusChanged()
                val pendingPayload = pendingPlaybackPayloadAfterTdlibAuth
                pendingPlaybackPayloadAfterTdlibAuth = null
                if (!pendingPayload.isNullOrBlank()) {
                    mainHandler.post {
                        if (!isFinishing && !isDestroyed) {
                            launchNativePlayerWithPayload(pendingPayload)
                        }
                    }
                } else {
                    reloadOrLoadActiveUrl()
                }
            },
            onDismissed = {
                pendingPlaybackPayloadAfterTdlibAuth = null
                notifyWebViewNativeStatusChanged()
                if (::webView.isInitialized) {
                    webView.requestFocus()
                }
            }
        )
        activeTdLibLoginDialog = loginDialog
        loginDialog.show()
    }

    private fun recoverWebViewAfterRendererCrash() {
        mainHandler.post {
            if (isFinishing || isDestroyed) return@post
            jsKeepScreenOnRequested = false
            exitCustomVideoFullscreen()
            updateKeepScreenOnFlag()
            val savedOrigin = configuredServerOrigin ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
            val lastUrl = try {
                webView.url?.takeIf { candidate ->
                    candidate.startsWith("https://", ignoreCase = true) &&
                        savedOrigin != null &&
                        ServerConfigStore.extractOrigin(candidate) == savedOrigin
                }
            } catch (_e: Exception) {
                null
            } ?: ServerConfigStore.getActiveUrl(this) ?: savedOrigin

            try {
                rootContainer.removeView(webView)
                webView.stopLoading()
                webView.removeJavascriptInterface("TelePortNative")
                webView.destroy()
            } catch (_e: Exception) {}

            val freshWebView = WebView(this).apply {
                setBackgroundColor(Color.parseColor("#060A14"))
                filterTouchesWhenObscured = true
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                ).apply {
                    setMargins(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
                }
                isFocusable = true
                isFocusableInTouchMode = true
            }
            configureWebView(freshWebView)
            webView = freshWebView
            rootContainer.addView(freshWebView, 0)

            if (!savedOrigin.isNullOrBlank()) {
                configuredServerOrigin = savedOrigin
                shellLoadJob?.cancel()
                shellLoadJob = activityScope.launch {
                    withContext(Dispatchers.IO) {
                        offlineShellManager.ensureLocalShellIndexFile(savedOrigin, forceBuiltinOfflineGui = false)
                    }
                    if (isFinishing || isDestroyed || webView !== freshWebView) return@launch
                    currentWebViewOrigin = LOCAL_ASSET_ORIGIN
                    freshWebView.loadUrl(LOCAL_SHELL_INDEX_URL)
                    freshWebView.requestFocus()
                }
            } else {
                showServerSetupScreen(canCancel = false)
            }
        }
    }

    private fun cancelScheduledAutoRetry() {
        autoRetryRunnable?.let { mainHandler.removeCallbacks(it) }
        autoRetryRunnable = null
        if (::errorRetryHintText.isInitialized) {
            errorRetryHintText.text = ""
            errorRetryHintText.visibility = View.GONE
        }
    }

    private fun reloadOrLoadActiveUrl() {
        val currentLocal = try {
            webView.url?.takeIf { url ->
                ServerConfigStore.extractOrigin(url) == LOCAL_ASSET_ORIGIN
            }
        } catch (_e: Exception) {
            null
        }
        if (!currentLocal.isNullOrBlank()) {
            webView.reload()
        } else {
            loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
            return
        }
        webView.requestFocus()
    }

    private fun scheduleAutoRetryIfEligible() {
        cancelScheduledAutoRetry()
        if (isFinishing || isDestroyed) return
        if (!lastErrorAllowAutoRetry || setupOverlay.visibility == View.VISIBLE || errorOverlay.visibility != View.VISIBLE) return
        if (autoRetryAttemptCount >= autoRetryDelaysMs.size) return

        val delayMs = autoRetryDelaysMs[autoRetryAttemptCount]
        val attemptNum = autoRetryAttemptCount + 1
        val maxAttempts = autoRetryDelaysMs.size
        val delayLabel = if (delayMs == 2500L) "2,5 s" else "${delayMs / 1000} s"

        errorRetryHintText.text = "⏳ WLAN-Wiederverbindung – automatischer Versuch $attemptNum/$maxAttempts in $delayLabel …"
        errorRetryHintText.visibility = View.VISIBLE

        val task = Runnable {
            autoRetryRunnable = null
            if (isFinishing || isDestroyed) return@Runnable
            if (setupOverlay.visibility == View.VISIBLE || errorOverlay.visibility != View.VISIBLE) return@Runnable
            autoRetryAttemptCount = attemptNum
            errorRetryHintText.visibility = View.GONE
            errorOverlay.visibility = View.GONE
            reloadOrLoadActiveUrl()
        }
        autoRetryRunnable = task
        mainHandler.postDelayed(task, delayMs)
    }

    private fun showErrorOverlay(
        message: String,
        allowAutoRetry: Boolean = false,
        botUsername: String? = null
    ) {
        mainHandler.post {
            if (isFinishing || isDestroyed) return@post
            val translated = TeleportErrorTranslator.translateMessage(
                rawMessage = message,
                fallbackBotUsername = botUsername ?: authClient.getCachedBotUsername()
            )
            lastErrorAllowAutoRetry = allowAutoRetry
            errorMessageText.text = translated.userMessage
            errorBotStartUsername = translated.botUsername
            errorBotStartBtn.visibility = if (translated.showOpenBotStartButton) View.VISIBLE else View.GONE
            errorOverlay.visibility = View.VISIBLE
            updateStatusBarVisibility()
            if (translated.showOpenBotStartButton) {
                errorBotStartBtn.requestFocus()
            } else {
                errorRetryBtn.requestFocus()
            }
            if (allowAutoRetry) {
                scheduleAutoRetryIfEligible()
            } else {
                cancelScheduledAutoRetry()
            }
        }
    }

    private fun buildErrorOverlay(): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#EE060A14"))
            setPadding(dp(28), dp(28), dp(28), dp(28))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        val title = TextView(this).apply {
            text = "Verbindung unterbrochen"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        errorMessageText = TextView(this).apply {
            text = "Server konnte nicht erreicht werden."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(12))
        }
        errorRetryHintText = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 13.5f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(16))
            visibility = View.GONE
        }
        errorBotStartBtn = createCinemaButton(
            TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON,
            primary = true
        ) {
            openTelegramBotStartAction(errorBotStartUsername)
        }.apply {
            visibility = View.GONE
        }
        val isTv = ServerConfigStore.isTvPlatform(platformName)
        val btnRow = LinearLayout(this).apply {
            orientation = if (isTv) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                if (isTv) LinearLayout.LayoutParams.WRAP_CONTENT else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        errorRetryBtn = createCinemaButton("Erneut versuchen", primary = true) {
            autoRetryAttemptCount = 0
            cancelScheduledAutoRetry()
            errorOverlay.visibility = View.GONE
            updateStatusBarVisibility()
            reloadOrLoadActiveUrl()
        }
        val offlineGuiBtn = createCinemaButton("Lokale Offline-GUI öffnen", primary = false) {
            cancelScheduledAutoRetry()
            errorOverlay.visibility = View.GONE
            updateStatusBarVisibility()
            loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
        }
        val changeUrlBtn = createCinemaButton("Server-URL ändern", primary = false) {
            cancelScheduledAutoRetry()
            errorOverlay.visibility = View.GONE
            updateStatusBarVisibility()
            showServerSetupScreen(canCancel = configuredServerOrigin != null)
        }
        val clearCacheBtn = createCinemaButton("Cache leeren", primary = false) {
            autoRetryAttemptCount = 0
            cancelScheduledAutoRetry()
            webView.clearCache(true)
            TeleportImageCache.clearAllCaches(this)
            Toast.makeText(this, "WebView- & Poster-Cache geleert", Toast.LENGTH_SHORT).show()
            errorOverlay.visibility = View.GONE
            updateStatusBarVisibility()
            reloadOrLoadActiveUrl()
        }
        if (isTv) {
            btnRow.addView(errorRetryBtn)
            btnRow.addView(spaceView(dp(10), 1))
            btnRow.addView(offlineGuiBtn)
            btnRow.addView(spaceView(dp(10), 1))
            btnRow.addView(changeUrlBtn)
            btnRow.addView(spaceView(dp(10), 1))
            btnRow.addView(clearCacheBtn)
        } else {
            val mobileBtnLp = { topGap: Int ->
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = topGap }
            }
            btnRow.addView(errorRetryBtn, mobileBtnLp(0))
            btnRow.addView(offlineGuiBtn, mobileBtnLp(dp(10)))
            btnRow.addView(changeUrlBtn, mobileBtnLp(dp(10)))
            btnRow.addView(clearCacheBtn, mobileBtnLp(dp(10)))
        }

        box.addView(title)
        box.addView(errorMessageText)
        box.addView(errorRetryHintText)
        box.addView(
            errorBotStartBtn,
            LinearLayout.LayoutParams(
                if (isTv) LinearLayout.LayoutParams.WRAP_CONTENT else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        )
        box.addView(btnRow)
        return box
    }

    private fun showServerSetupScreen(canCancel: Boolean) {
        stopLanQrSetupServer()
        initialSyncJob?.cancel()
        initialSyncJob = null
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        cancelScheduledAutoRetry()
        errorOverlay.visibility = View.GONE
        setupOverlay.removeAllViews()
        updateKeepScreenOnFlag()

        val isTvSetup = ServerConfigStore.isTvPlatform(platformName)
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(if (isTvSetup) 24 else 16), dp(22), dp(if (isTvSetup) 24 else 16), dp(36))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(if (isTvSetup) 22 else 18), dp(20), dp(if (isTvSetup) 22 else 18), dp(20))
            layoutParams = LinearLayout.LayoutParams(
                if (isTvSetup) dp(720) else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val threeStepHeader = buildOnboardingThreeStepHeader(activeStep = 1)

        val heading = TextView(this).apply {
            text = "Willkommen bei TelePort · Schritt 1: Server-URL prüfen"
            setTextColor(Color.WHITE)
            textSize = if (isTvSetup) 22f else 20f
            typeface = Typeface.DEFAULT_BOLD
        }
        val sub = TextView(this).apply {
            val devLabel = when (platformName) {
                "FireTV" -> "Amazon Fire TV"
                "AndroidTV" -> "Android TV"
                else -> "Android Smartphone"
            }
            text = "$devLabel · v${BuildConfig.VERSION_NAME} · In 3 Schritten startklar: 1. Server-URL prüfen → 2. QR/Code koppeln → 3. Erster Katalog-Sync. Auf TV kannst du die URL per Handy-QR ohne Tippen senden."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13.5f
            setPadding(0, dp(6), 0, dp(14))
        }

        val urlInput = EditText(this).apply {
            hint = "https://teleport.deinname.workers.dev"
            setText(ServerConfigStore.getActiveUrl(this@MainActivity) ?: "")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            textSize = 16f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_DONE
            setSingleLine(true)
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = createFocusCardDrawable("#060A14", "#475569", cornerDp = 10)
        }

        val feedbackText = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 13.5f
            setPadding(0, dp(8), 0, dp(10))
        }

        var setupErrorBotUsername: String? = null
        val setupBotStartBtn = createCinemaButton(
            TeleportErrorTranslator.LABEL_OPEN_BOT_START_BUTTON,
            primary = true
        ) {
            openTelegramBotStartAction(setupErrorBotUsername)
        }.apply {
            visibility = View.GONE
        }

        lateinit var connectBtn: Button
        fun triggerConnect(rawUrl: String, @Suppress("UNUSED_PARAMETER") receivedFromPhoneQr: Boolean = false) {
            if (!connectBtn.isEnabled) return
            val normalized = ServerConfigStore.normalizeAndValidateHttpsUrl(rawUrl)
            if (normalized == null) {
                setupBotStartBtn.visibility = View.GONE
                feedbackText.setTextColor(Color.parseColor("#F87171"))
                feedbackText.text = "Bitte eine gültige HTTPS-URL eingeben (z. B. https://dein-worker.workers.dev)."
                return
            }
            connectBtn.isEnabled = false
            setupBotStartBtn.visibility = View.GONE
            feedbackText.setTextColor(Color.parseColor("#38BDF8"))
            feedbackText.text = "Prüfe Erreichbarkeit (GET /health) & Uhrzeit auf $normalized …"
            Thread {
                val (ok, msg) = ServerConfigStore.testServerReachability(normalized, this@MainActivity)
                val previousOrigin = ServerConfigStore.extractOrigin(
                    ServerConfigStore.getActiveUrl(this@MainActivity)
                ) ?: configuredServerOrigin
                val nextOrigin = ServerConfigStore.extractOrigin(normalized)
                var tofuResetClockNotSynced = false
                var tofuResetFailureMsg: String? = null
                if (ok &&
                    !previousOrigin.isNullOrBlank() &&
                    !ServerConfigStore.isOfflineOrigin(previousOrigin) &&
                    !nextOrigin.isNullOrBlank() &&
                    !previousOrigin.equals(nextOrigin, ignoreCase = true)
                ) {
                    try {
                        keystoreVault.resetTofuPinForServerSwitch()
                    } catch (_clockErr: ClockNotSyncedException) {
                        tofuResetClockNotSynced = true
                        tofuResetFailureMsg =
                            "Geräteuhr noch nicht synchronisiert (Pre-NTP) – TOFU-Pin konnte für den Server-Wechsel noch nicht zurückgesetzt werden. Bitte in wenigen Sekunden erneut verbinden."
                    } catch (e: Exception) {
                        tofuResetFailureMsg =
                            "TOFU-Schlüssel-Pin konnte für den Server-Wechsel nicht zurückgesetzt werden (${e.javaClass.simpleName}). Bitte erneut versuchen."
                    }
                }
                mainHandler.post {
                    if (isFinishing || isDestroyed || setupOverlay.visibility != View.VISIBLE) return@post
                    connectBtn.isEnabled = true
                    if (ok && tofuResetFailureMsg == null) {
                        ServerConfigStore.saveActiveUrl(this@MainActivity, normalized)
                        configuredServerOrigin = nextOrigin
                        Toast.makeText(this@MainActivity, "Server geprüft ✓ — weiter zu Schritt 2 …", Toast.LENGTH_SHORT).show()
                        loadTelePortUrl(normalized, autoStartWizardIfUnpaired = true)
                    } else if (ok && tofuResetFailureMsg != null) {
                        if (tofuResetClockNotSynced) {
                            scheduleClockSyncBootstrapRetry()
                        }
                        setupBotStartBtn.visibility = View.GONE
                        feedbackText.setTextColor(
                            Color.parseColor(if (tofuResetClockNotSynced) "#FBBF24" else "#F87171")
                        )
                        feedbackText.text = tofuResetFailureMsg
                    } else {
                        val translated = TeleportErrorTranslator.translateMessage(
                            rawMessage = msg,
                            fallbackBotUsername = authClient.getCachedBotUsername()
                        )
                        setupErrorBotUsername = translated.botUsername
                        feedbackText.setTextColor(Color.parseColor("#F87171"))
                        feedbackText.text = translated.userMessage
                        setupBotStartBtn.visibility = if (translated.showOpenBotStartButton) View.VISIBLE else View.GONE
                        if (translated.showOpenBotStartButton) {
                            setupBotStartBtn.requestFocus()
                        }
                    }
                }
            }.start()
        }

        urlInput.setOnEditorActionListener { _, actionId, event ->
            val isImeConfirm = actionId == EditorInfo.IME_ACTION_DONE ||
                actionId == EditorInfo.IME_ACTION_GO ||
                actionId == EditorInfo.IME_ACTION_SEND
            val isEnterKey = event != null && event.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
            if (isImeConfirm || isEnterKey) {
                triggerConnect(urlInput.text.toString(), receivedFromPhoneQr = false)
                true
            } else {
                false
            }
        }

        connectBtn = createCinemaButton("Server prüfen & weiter (Schritt 2)", primary = true) {
            triggerConnect(urlInput.text.toString(), receivedFromPhoneQr = false)
        }

        val offlineModeBtn = createCinemaButton("Lokale Offline-GUI (0-Worker)", primary = false) {
            loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
        }

        val actionRow = LinearLayout(this).apply {
            orientation = if (isTvSetup) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.START
        }
        val cancelSetupBtn = if (canCancel) {
            createCinemaButton("Abbrechen", primary = false) {
                stopLanQrSetupServer()
                setupOverlay.visibility = View.GONE
                updateStatusBarVisibility()
                webView.requestFocus()
            }
        } else {
            null
        }
        if (isTvSetup) {
            actionRow.addView(connectBtn)
            actionRow.addView(spaceView(dp(10)))
            actionRow.addView(offlineModeBtn)
            if (cancelSetupBtn != null) {
                actionRow.addView(spaceView(dp(10)))
                actionRow.addView(cancelSetupBtn)
            }
        } else {
            val mobileBtnLp = { topGap: Int ->
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = topGap }
            }
            actionRow.addView(connectBtn, mobileBtnLp(0))
            val hasLocalKey = cachedPairedKeyringState == true || try {
                keystoreVault.hasAnyLiveAppKey()
            } catch (_e: Exception) {
                false
            }
            if (hasLocalKey) {
                val approveSecondDeviceBtn = createCinemaButton("TV / 2. Gerät freigeben (V1.4)", primary = false) {
                    showNativeApprovePairingDialog(preferredOrigin = configuredServerOrigin)
                }
                actionRow.addView(approveSecondDeviceBtn, mobileBtnLp(dp(10)))
            }
            actionRow.addView(offlineModeBtn, mobileBtnLp(dp(10)))
            if (cancelSetupBtn != null) {
                actionRow.addView(cancelSetupBtn, mobileBtnLp(dp(10)))
            }
        }

        card.addView(threeStepHeader)
        card.addView(heading)
        card.addView(sub)
        card.addView(urlInput)
        card.addView(feedbackText)
        card.addView(
            setupBotStartBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        )
        card.addView(actionRow)

        // Letzte Server-URLs (1-Klick-Wechsel)
        val recents = ServerConfigStore.getRecentUrls(this)
        if (recents.isNotEmpty()) {
            val recentHeader = TextView(this).apply {
                text = "Zuletzt genutzte Server:"
                setTextColor(Color.parseColor("#94A3B8"))
                textSize = 13f
                setPadding(0, dp(16), 0, dp(6))
            }
            card.addView(recentHeader)
            for (recentUrl in recents) {
                val recBtn = createCinemaButton(recentUrl, primary = false) {
                    urlInput.setText(recentUrl)
                    triggerConnect(recentUrl, receivedFromPhoneQr = false)
                }
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(6) }
                card.addView(recBtn, lp)
            }
        }

        // Lokaler WLAN-QR-Code zum Senden der URL vom Handy (0 Worker-Last!) -> Wechselt automatisch in Schritt 2 (SAS-Pairing)!
        val onQrUrlReceived: (String) -> Unit = { receivedUrl ->
            mainHandler.post {
                if (isFinishing || isDestroyed || setupOverlay.visibility != View.VISIBLE) return@post
                if (!connectBtn.isEnabled) return@post
                urlInput.setText(receivedUrl)
                Toast.makeText(
                    this@MainActivity,
                    "Server-URL vom Handy empfangen! Starte Schritt 2 (QR/Code-Kopplung) …",
                    Toast.LENGTH_SHORT
                ).show()
                triggerConnect(receivedUrl, receivedFromPhoneQr = true)
            }
        }
        val qrHost = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(18) }
        }
        setupQrHostRef = qrHost
        setupUrlReceivedHandler = onQrUrlReceived
        refreshLanQrSetupSectionInPlace()
        card.addView(qrHost)

        outer.addView(card)
        setupOverlay.addView(outer)
        setupOverlay.visibility = View.VISIBLE
        updateStatusBarVisibility()
        if (isTvSetup) {
            connectBtn.requestFocus()
        } else {
            urlInput.requestFocus()
        }
    }

    private fun refreshLanQrSetupSectionInPlace() {
        val qrHost = setupQrHostRef ?: return
        val handler = setupUrlReceivedHandler ?: return
        qrHost.removeAllViews()
        val qrSection = buildLanQrSetupSection(handler)
        if (qrSection != null) {
            qrHost.addView(
                qrSection,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            )
            qrHost.visibility = View.VISIBLE
        } else {
            qrHost.visibility = View.GONE
        }
    }

    private fun buildLanQrSetupSection(onUrlReceived: (String) -> Unit): View? {
        stopLanQrSetupServer()
        val server = LanQrSetupServer(onUrlReceived)
        if (!server.start()) return null
        val localUrl = server.setupUrl
        if (localUrl.isNullOrBlank()) {
            server.stop()
            return null
        }
        val pin = server.pinCode
        val qrBmp = LanQrSetupServer.generateQrBitmap(localUrl, dp(156))
        if (qrBmp == null) {
            server.stop()
            return null
        }
        lanQrSetupServer = server

        val box = LinearLayout(this).apply {
            orientation = if (ServerConfigStore.isTvPlatform(platformName)) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1), Color.parseColor("#1E3A8A"))
            }
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }

        val qrImage = ImageView(this).apply {
            setImageBitmap(qrBmp)
            setBackgroundColor(Color.WHITE)
            setPadding(dp(6), dp(6), dp(6), dp(6))
            layoutParams = LinearLayout.LayoutParams(dp(156), dp(156))
        }

        val infoCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(if (ServerConfigStore.isTvPlatform(platformName)) dp(16) else 0, dp(8), 0, 0)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        val qrTitle = TextView(this).apply {
            text = "Schnell-Einrichtung per Handy-QR (im WLAN)"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
        }
        val qrDesc = TextView(this).apply {
            text = "Scanne den QR-Code mit deiner Handy-Kamera, füge deine Worker-URL ein und bestätige mit diesem Einmal-PIN:"
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13f
            setPadding(0, dp(6), 0, dp(8))
        }
        val pinBadge = TextView(this).apply {
            text = "PIN: $pin"
            setTextColor(Color.parseColor("#34D399"))
            textSize = 24f
            typeface = Typeface.MONOSPACE
            setPadding(0, dp(2), 0, dp(4))
        }
        val addrHint = TextView(this).apply {
            text = "Lokal aktiv: $localUrl"
            setTextColor(Color.parseColor("#64748B"))
            textSize = 11.5f
        }

        infoCol.addView(qrTitle)
        infoCol.addView(qrDesc)
        infoCol.addView(pinBadge)
        infoCol.addView(addrHint)

        box.addView(qrImage)
        box.addView(infoCol)
        return box
    }

    private fun stopLanQrSetupServer() {
        lanQrSetupServer?.stop()
        lanQrSetupServer = null
    }

    private fun createFocusCardDrawable(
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

    private fun createActionCardButton(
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

    private fun createStatusPillView(initialText: String, accentHex: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = initialText
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 12.5f else 11.5f
            typeface = Typeface.DEFAULT_BOLD
            isSingleLine = true
            isFocusable = true
            isClickable = true
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(if (isTvPlatform()) 34 else 30)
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

    private fun buildCompactStatusBar(): LinearLayout {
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
        statusServerPill = createStatusPillView("🟢 Bereit", "#34D399") {
            openNativeOptionsDialog()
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

    private fun startLiveStatusObservers() {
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

    private fun refreshStatusBarPills() {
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
        updateStatusBarVisibility()
    }

    private fun updateStatusBarVisibility() {
        if (!::statusBarContainer.isInitialized) return
        val hideForOverlay =
            statusBarUserHidden ||
                customVideoView != null ||
                (::setupOverlay.isInitialized && setupOverlay.visibility == View.VISIBLE) ||
                (::errorOverlay.isInitialized && errorOverlay.visibility == View.VISIBLE) ||
                (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)
        statusBarContainer.visibility = if (hideForOverlay) View.GONE else View.VISIBLE
    }

    private fun openNativeOptionsDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()

        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }
        scroll.addView(container)

        val titleView = TextView(this).apply {
            text = "TelePort Kontrollzentrum"
            setTextColor(Color.WHITE)
            textSize = if (isTvPlatform()) 21f else 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val catalogCount = try { catalogDb.getTotalActiveCatalogCount() } catch (_e: Exception) { 0 }
        val activeProfile = HouseholdProfileStore.getActiveProfile(this)
        val tdReady = isTdlibSessionReady
        val subtitleView = TextView(this).apply {
            text = "v${BuildConfig.VERSION_NAME} · $platformName · Katalog: $catalogCount Filme/Serien\nProfil: ${activeProfile.avatarEmoji} ${activeProfile.name} · Telegram (TDLib): ${if (tdReady) "Verbunden" else "Nicht angemeldet"}"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12.5f
            setPadding(0, dp(4), 0, dp(10))
        }
        container.addView(titleView)
        container.addView(subtitleView)

        fun secHeader(label: String) {
            container.addView(
                TextView(this).apply {
                    text = label
                    setTextColor(Color.parseColor("#38BDF8"))
                    textSize = 13f
                    typeface = Typeface.DEFAULT_BOLD
                    setPadding(0, dp(10), 0, dp(6))
                }
            )
        }

        val cardLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        secHeader("1. Haushalt, Jugendschutz & Upload")
        val profilesCard = createActionCardButton(
            emoji = "👤",
            title = "Profile, FSK-PIN & Gastpass",
            subtitle = "Profile wechseln (max. 5), Kinder-FSK-PIN setzen oder 24h/7d-Gastpass verwalten",
            badgeText = "${activeProfile.avatarEmoji} FSK ${activeProfile.maxFskAge}",
            primary = true
        ) {
            dialog.dismiss()
            openNativeProfilesAndFskDialog()
        }
        val uploadBadge = latestUploadProgress?.let { "${it.percent}%" } ?: "Bereit"
        val uploaderCard = createActionCardButton(
            emoji = "⬆️",
            title = "Upload-Center (Filme & Mirrors)",
            subtitle = "Lokale Videos hochladen, unverschlüsselte Quellen verschlüsseln, Tempo & WLAN regeln",
            badgeText = uploadBadge,
            primary = false
        ) {
            dialog.dismiss()
            openNativeAdminUploaderAndVaultDialog()
        }
        val offlineLanCard = createActionCardButton(
            emoji = "📦",
            title = "Offline-Koffer & Heim-WLAN-Beam",
            subtitle = "Heruntergeladene Teile prüfen (1-GiB-Schutz) oder per Heimnetz verschlüsselt streamen",
            badgeText = if (lanP2pServer?.isRunning() == true) "LAN AN" else "LAN AUS",
            primary = false
        ) {
            dialog.dismiss()
            openNativeOfflineAndLanDialog()
        }
        val cinemaCard = createActionCardButton(
            emoji = "🎛️",
            title = "Wohnzimmer-Kino & Bild/Ton-Luxus",
            subtitle = "Nachtmodus (Dialog-Boost), 24p Auto-Frame-Rate, Bluetooth-Sync & Binge-Autoplay",
            badgeText = if (BluetoothAudioDelayProcessor.loadNightModeEnabled(this)) "Nacht AN" else "Kino",
            primary = false
        ) {
            dialog.dismiss()
            openNativeCinemaSettingsDialog()
        }
        container.addView(profilesCard, cardLp(0))
        container.addView(uploaderCard, cardLp(dp(8)))
        container.addView(offlineLanCard, cardLp(dp(8)))
        container.addView(cinemaCard, cardLp(dp(8)))

        secHeader("2. Gerät verknüpfen & Telegram")
        val sasPairCard = createActionCardButton(
            emoji = "🔑",
            title = "2-Schritt-SAS-Pairing & TV-Assistent",
            subtitle = "Dieses Gerät sicher per Zahlencode mit deinem Hauptgerät & Schlüssel koppeln",
            primary = false
        ) {
            dialog.dismiss()
            showNativeSasPairingOverlay(autoAdvanceToTdlibQr = true)
        }
        val tdlibQrCard = createActionCardButton(
            emoji = "⚡",
            title = "Telegram-Konto (TDLib QR-Login)",
            subtitle = "Für schnelles Direkt-Streaming, Uploads und 14-Tage-Account-Keep-Alive",
            badgeText = if (tdReady) "Verbunden" else "Login nötig",
            primary = false
        ) {
            dialog.dismiss()
            showNativeTdlibQrOverlay()
        }
        val setupCard = createActionCardButton(
            emoji = "🌐",
            title = "Server-Adresse & QR-Setup",
            subtitle = "Cloudflare-Worker-URL ändern oder ohne Tippen vom Smartphone scannen",
            primary = false
        ) {
            dialog.dismiss()
            showServerSetupScreen(canCancel = configuredServerOrigin != null)
        }
        container.addView(sasPairCard, cardLp(0))
        container.addView(tdlibQrCard, cardLp(dp(8)))
        container.addView(setupCard, cardLp(dp(8)))

        secHeader("3. Sync, Offline-GUI & Wartung")
        val reloadCard = createActionCardButton(
            emoji = "🔄",
            title = "Katalog abgleichen & Seite neu laden",
            subtitle = "Lädt die neuesten Filme, Serien und verschlüsselten Quellen vom Server",
            primary = false
        ) {
            dialog.dismiss()
            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
            reloadOrLoadActiveUrl()
        }
        val offlineGuiCard = createActionCardButton(
            emoji = "📴",
            title = "Lokale Offline-GUI öffnen (0-Worker)",
            subtitle = "Startet TelePort direkt aus dem Gerätespeicher — funktioniert auch ohne Server",
            primary = false
        ) {
            dialog.dismiss()
            loadLocalOfflineShellGui(forceBuiltinOfflineGui = true)
        }
        val cacheCard = createActionCardButton(
            emoji = "🧹",
            title = "Bild- & Browser-Cache leeren",
            subtitle = "Gibt Zwischenspeicher auf 1-GB-TV-Sticks frei (Logins & Keys bleiben sicher)",
            primary = false
        ) {
            dialog.dismiss()
            webView.clearCache(true)
            TeleportImageCache.clearAllCaches(this)
            Toast.makeText(this, "Cache geleert", Toast.LENGTH_SHORT).show()
            reloadOrLoadActiveUrl()
        }
        container.addView(reloadCard, cardLp(0))
        container.addView(offlineGuiCard, cardLp(dp(8)))
        container.addView(cacheCard, cardLp(dp(8)))

        val closeBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }
        container.addView(closeBtn, cardLp(dp(14)))

        dialog.setView(scroll)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        profilesCard.requestFocus()
    }

    private fun openNativeCinemaSettingsDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }
        scroll.addView(container)
        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Wohnzimmer-Kino (Stufe 1.1)"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val infoView = TextView(this).apply {
            text = "Alle Optionen werden sofort gespeichert und beim nächsten Filmstart automatisch angewendet (100 % RAM-schonend für 1-GB Fire TV Sticks)."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12.5f
            setPadding(0, dp(4), 0, dp(10))
        }
        container.addView(titleView)
        container.addView(infoView)

        var nightBtnRef: Button? = null
        var afrBtnRef: Button? = null
        var bingeBtnRef: Button? = null
        fun syncLabels() {
            val night = BluetoothAudioDelayProcessor.loadNightModeEnabled(this)
            val afr = BluetoothAudioDelayProcessor.loadAfr24pEnabled(this)
            val binge = BluetoothAudioDelayProcessor.loadBingePreloadEnabled(this)
            nightBtnRef?.text = "🌙 Nachtmodus / Dialog-Boost (5.1 → TV): ${if (night) "AKTIV ✓" else "AUS"}"
            afrBtnRef?.text = "🎞️ 24p Auto-Frame-Rate-Matching (AFR): ${if (afr) "AKTIV ✓" else "AUS"}"
            bingeBtnRef?.text = "⏭️ Binge-Autoplay (Nächste Folge in 10 s): ${if (binge) "AKTIV ✓" else "AUS"}"
        }

        val nightBtn = createCinemaButton("🌙 Nachtmodus / Dialog-Boost", primary = true) {
            val next = !BluetoothAudioDelayProcessor.loadNightModeEnabled(this)
            BluetoothAudioDelayProcessor.saveNightModeEnabled(this, next)
            syncLabels()
        }
        nightBtnRef = nightBtn

        val afrBtn = createCinemaButton("🎞️ 24p Auto-Frame-Rate", primary = false) {
            val next = !BluetoothAudioDelayProcessor.loadAfr24pEnabled(this)
            BluetoothAudioDelayProcessor.saveAfr24pEnabled(this, next)
            syncLabels()
        }
        afrBtnRef = afrBtn

        val bingeBtn = createCinemaButton("⏭️ Binge-Autoplay", primary = false) {
            val next = !BluetoothAudioDelayProcessor.loadBingePreloadEnabled(this)
            BluetoothAudioDelayProcessor.saveBingePreloadEnabled(this, next)
            syncLabels()
        }
        bingeBtnRef = bingeBtn

        val offsetInfo = TextView(this).apply {
            val aMs = BluetoothAudioDelayProcessor.loadAudioOffsetMs(this@MainActivity)
            val sMs = BluetoothAudioDelayProcessor.loadSubtitleOffsetMs(this@MainActivity)
            text = "Aktueller Sync: Bluetooth-Audio ${if (aMs >= 0) "+$aMs" else "$aMs"} ms · Untertitel ${if (sMs >= 0) "+$sMs" else "$sMs"} ms\n(Feinjustierung jederzeit live im Player über «Tonspur / Untertitel / Sync»)"
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 12f
            setPadding(0, dp(10), 0, dp(4))
        }

        val closeBtn = createCinemaButton("Schließen", primary = false) { dialog.dismiss() }
        container.addView(nightBtn, btnLp(0))
        container.addView(afrBtn, btnLp(dp(8)))
        container.addView(bingeBtn, btnLp(dp(8)))
        container.addView(offsetInfo)
        container.addView(closeBtn, btnLp(dp(12)))

        syncLabels()
        dialog.setView(scroll)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        nightBtn.requestFocus()
    }

    private fun openNativeProfilesAndFskDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }
        scroll.addView(container)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Haushalts-Profile, FSK-PIN & Gastpass"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val infoView = TextView(this).apply {
            text = "Jedes Profil (max. 5) trennt Merksliste & Fortschritt sauber ab. Mit einer 4-stelligen FSK-PIN schützt du Kinder-Profile (PBKDF2-gesichert)."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12.5f
            setPadding(0, dp(4), 0, dp(10))
        }
        container.addView(titleView)
        container.addView(infoView)

        val listContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        container.addView(listContainer, btnLp(0))

        fun rebuildProfileList() {
            listContainer.removeAllViews()
            val profiles = HouseholdProfileStore.listProfiles(this)
            val active = HouseholdProfileStore.getActiveProfile(this)
            val pinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this)
            for (p in profiles) {
                val isAct = p.id == active.id
                val badge = when {
                    p.isGuest -> "🎟️ Gast · FSK ${p.maxFskAge}"
                    p.hasPin && isAct && pinUnlocked -> "FSK ${p.maxFskAge} · 🔓 Entsperrt"
                    p.hasPin -> "FSK ${p.maxFskAge} · 🔒 PIN"
                    else -> "FSK ${p.maxFskAge}"
                }
                val card = createActionCardButton(
                    emoji = p.avatarEmoji,
                    title = if (isAct) "${p.name} (Aktiv)" else p.name,
                    subtitle = if (p.isGuest) "Lese-Modus ohne Hauptschlüssel · Merkliste & Profil-Bearbeitung gesperrt" else "Klicken/OK zum Wechseln auf dieses Profil",
                    badgeText = badge,
                    primary = isAct
                ) {
                    val switched = HouseholdProfileStore.setActiveProfileId(this, p.id)
                    if (switched != null) {
                        lastPlayedProfileId = switched.id
                        refreshStatusBarPills()
                        notifyWebViewNativeStatusChanged()
                        Toast.makeText(this, "Profil gewechselt: ${switched.avatarEmoji} ${switched.name}", Toast.LENGTH_SHORT).show()
                        rebuildProfileList()
                    }
                }
                listContainer.addView(card, btnLp(dp(6)))
            }
            if (active.hasPin && !pinUnlocked) {
                val pinInput = EditText(this).apply {
                    hint = "4-stellige FSK-PIN eingeben zum Entsperren"
                    setTextColor(Color.WHITE)
                    setHintTextColor(Color.parseColor("#64748B"))
                    isSingleLine = true
                    isFocusable = true
                    isFocusableInTouchMode = true
                    minimumHeight = dp(48)
                    inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
                    background = createFocusCardDrawable("#060A14", "#334155")
                    setPadding(dp(12), dp(10), dp(12), dp(10))
                }
                val unlockBtn = createCinemaButton("🔓 FSK-PIN prüfen & 30 Min. entsperren", primary = true) {
                    val pin = pinInput.text?.toString().orEmpty()
                    val check = HouseholdProfileStore.verifyAndUnlockActivePin(this, pin)
                    if (check.success) {
                        pinInput.setText("")
                        refreshStatusBarPills()
                        notifyWebViewNativeStatusChanged()
                        Toast.makeText(this, "FSK-Sperre für 30 Min. entsperrt ✓", Toast.LENGTH_SHORT).show()
                        rebuildProfileList()
                    } else if (check.cooldownRemainingMs > 0L) {
                        val sec = (check.cooldownRemainingMs / 1000L).coerceAtLeast(1L)
                        Toast.makeText(this, "Zu viele Fehlversuche — bitte $sec Sek. warten.", Toast.LENGTH_LONG).show()
                    } else {
                        Toast.makeText(this, "Falsche PIN (${check.failedAttempts}/${HouseholdProfileStore.MAX_PIN_ATTEMPTS}).", Toast.LENGTH_SHORT).show()
                    }
                }
                listContainer.addView(pinInput, btnLp(dp(10)))
                listContainer.addView(unlockBtn, btnLp(dp(6)))
            }
        }
        rebuildProfileList()

        // Neues / angepasstes Profil anlegen
        container.addView(
            TextView(this).apply {
                text = "Neues Profil anlegen / bearbeiten"
                setTextColor(Color.parseColor("#38BDF8"))
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                setPadding(0, dp(14), 0, dp(6))
            }
        )
        fun field(hintText: String, init: String = "", num: Boolean = false, pass: Boolean = false): EditText {
            return EditText(this).apply {
                hint = hintText
                setText(init)
                setTextColor(Color.WHITE)
                setHintTextColor(Color.parseColor("#64748B"))
                textSize = 14f
                isSingleLine = true
                isFocusable = true
                isFocusableInTouchMode = true
                minimumHeight = dp(48)
                inputType = when {
                    num && pass -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
                    num -> InputType.TYPE_CLASS_NUMBER
                    else -> InputType.TYPE_CLASS_TEXT
                }
                background = createFocusCardDrawable("#060A14", "#334155")
                setPadding(dp(12), dp(9), dp(12), dp(9))
            }
        }
        val nameIn = field("Profilname (z. B. Kinder oder Wohnzimmer)")
        val fskIn = field("Max. FSK-Alter (0, 6, 12, 16 oder 18)", "6", num = true)
        val newPinIn = field("Optional: 4-stellige FSK-PIN", "", num = true, pass = true)
        val saveProfileBtn = createCinemaButton("➕ Profil speichern (max. 5)", primary = false) {
            val rawName = nameIn.text?.toString()?.trim().orEmpty()
            if (rawName.isEmpty()) {
                Toast.makeText(this, "Bitte einen Profilnamen eingeben.", Toast.LENGTH_SHORT).show()
                return@createCinemaButton
            }
            val safeId = rawName.lowercase()
                .replace(Regex("[^a-z0-9_-]+"), "_")
                .trim('_')
                .ifBlank { "profil_${System.currentTimeMillis() % 1000}" }
                .take(32)
            val fskVal = (fskIn.text?.toString()?.trim()?.toIntOrNull() ?: 18).coerceIn(0, 18)
            val pinVal = newPinIn.text?.toString()?.trim().orEmpty()
            if (pinVal.isNotEmpty() && !HouseholdProfileStore.isValidPinFormat(pinVal)) {
                Toast.makeText(this, "Die FSK-PIN muss genau 4 Ziffern haben.", Toast.LENGTH_SHORT).show()
                return@createCinemaButton
            }
            val res = HouseholdProfileStore.upsertProfile(
                context = this,
                id = safeId,
                name = rawName,
                avatarEmoji = if (fskVal <= 12) "🧒" else "👤",
                maxFskAge = fskVal,
                newPinOrNull = pinVal.ifEmpty { null }
            )
            if (res.isSuccess) {
                nameIn.setText("")
                newPinIn.setText("")
                refreshStatusBarPills()
                notifyWebViewNativeStatusChanged()
                Toast.makeText(this, "Profil «$rawName» (FSK $fskVal) gespeichert ✓", Toast.LENGTH_SHORT).show()
                rebuildProfileList()
            } else {
                Toast.makeText(this, res.exceptionOrNull()?.localizedMessage ?: "Fehler", Toast.LENGTH_LONG).show()
            }
        }
        container.addView(nameIn, btnLp(dp(4)))
        container.addView(fskIn, btnLp(dp(6)))
        container.addView(newPinIn, btnLp(dp(6)))
        container.addView(saveProfileBtn, btnLp(dp(8)))

        val guestBtn = createCinemaButton("🎟️ Gast-Modus aktivieren (24h · FSK 16 · Lese-Schutz)", primary = false) {
            HouseholdProfileStore.activateLocalGuestMode(
                context = this,
                label = "Gast (24h)",
                expiresAtMs = System.currentTimeMillis() + 24L * 3600L * 1000L
            )
            refreshStatusBarPills()
            notifyWebViewNativeStatusChanged()
            Toast.makeText(this, "Gast-Modus aktiviert (FSK 16, kein Zugriff auf Merkliste/Keys) ✓", Toast.LENGTH_LONG).show()
            rebuildProfileList()
        }
        container.addView(guestBtn, btnLp(dp(10)))

        val closeBtn = createCinemaButton("Schließen", primary = false) { dialog.dismiss() }
        container.addView(closeBtn, btnLp(dp(12)))

        dialog.setView(scroll)
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        (listContainer.getChildAt(0) ?: closeBtn).requestFocus()
    }

    private fun openNativeOfflineAndLanDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }
        scroll.addView(container)
        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val titleView = TextView(this).apply {
            text = "Offline-Koffer & Heim-WLAN-Beam"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val statusText = TextView(this).apply {
            text = "Prüfe lokalen Offline-Speicher..."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13f
            setPadding(0, dp(6), 0, dp(10))
        }
        val explainView = TextView(this).apply {
            text = "Alle Offline-Teile liegen AES-256-CTR-verschlüsselt mit SHA-256-Prüfung und 1-GiB-Speicherbremse in deinem App-Tresor. Der Heim-WLAN-Beam nutzt ein signiertes TPLAN1-Protokoll (nur privates WLAN, niemals ungeschütztes HTTP)."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
            setPadding(0, 0, 0, dp(10))
        }
        container.addView(titleView)
        container.addView(statusText)
        container.addView(explainView)

        var toggleLanBtnRef: Button? = null
        fun refreshOfflineLanUi() {
            activityScope.launch {
                val stats = withContext(Dispatchers.IO) {
                    val usedMb = OfflineVaultManager.getTotalUsedBytes(noBackupFilesDir) / (1024L * 1024L)
                    val spaceOk = OfflineVaultManager.hasSufficientFreeSpace(noBackupFilesDir)
                    val lanIp = LanDirectP2pServer.findLocalLanIpv4()
                    Triple(usedMb, spaceOk, lanIp)
                }
                if (isFinishing || isDestroyed || !dialog.isShowing) return@launch
                val srv = lanP2pServer
                val lanLine = if (srv != null && srv.isRunning()) {
                    "Heim-WLAN-Beam: AKTIV auf ${srv.boundHost}:${srv.boundPort} (TPLAN1)"
                } else {
                    "Heim-WLAN-Beam: Aus (Gefundene Heim-IP: ${stats.third ?: "Kein privates WLAN"})"
                }
                statusText.text = "Offline-Koffer belegt: ${stats.first} MB · 1-GiB-Schutzbremse: ${if (stats.second) "Genug Platz ✓" else "Unter 1 GiB (Download gestoppt!)"}\n$lanLine"
                toggleLanBtnRef?.text = if (srv != null && srv.isRunning()) {
                    "⏹️ Heim-WLAN-Beam stoppen"
                } else {
                    "📡 Heim-WLAN-Beam starten (RFC1918 + Ed25519)"
                }
            }
        }

        val toggleLanBtn = createCinemaButton("📡 Heim-WLAN-Beam starten", primary = true) {
            val srv = lanP2pServer
            if (srv != null && srv.isRunning()) {
                srv.stop()
                lanP2pServer = null
                Toast.makeText(this, "Heim-WLAN-Beam gestoppt.", Toast.LENGTH_SHORT).show()
                refreshOfflineLanUi()
            } else {
                activityScope.launch {
                    val startedPair = withContext(Dispatchers.IO) {
                        val allowMap = runCatching {
                            val identity = keystoreVault.getOrCreateDeviceIdentity()
                            try {
                                mapOf(identity.deviceId to identity.devicePubkeyB64u)
                            } finally {
                                identity.zeroizeSensitiveCopies()
                            }
                        }.getOrDefault(emptyMap())
                        val newSrv = LanDirectP2pServer()
                        val res = newSrv.start(noBackupFilesDir, allowMap)
                        if (res == null) newSrv.stop() else lanP2pServer = newSrv
                        res
                    }
                    if (isFinishing || isDestroyed) return@launch
                    if (startedPair != null) {
                        Toast.makeText(this@MainActivity, "LAN-Beam aktiv: ${startedPair.first}:${startedPair.second} ✓", Toast.LENGTH_LONG).show()
                    } else {
                        Toast.makeText(this@MainActivity, "Kein privates Heim-WLAN (RFC1918) gefunden.", Toast.LENGTH_LONG).show()
                    }
                    refreshOfflineLanUi()
                }
            }
        }
        toggleLanBtnRef = toggleLanBtn

        container.addView(
            TextView(this).apply {
                text = "Empfänger-Modus (z. B. Fire TV Stick im selben Heim-WLAN)"
                setTextColor(Color.parseColor("#38BDF8"))
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                setPadding(0, dp(14), 0, dp(4))
            }
        )
        val savedPeer = LanDirectP2pClient.getPeerConfig(this)
        val peerIpInput = EditText(this).apply {
            hint = "Sender Heim-IP (z. B. 192.168.178.42)"
            setText(savedPeer?.host.orEmpty())
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            textSize = 14f
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            background = createFocusCardDrawable("#060A14", "#334155")
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }
        val peerPortInput = EditText(this).apply {
            hint = "Sender Port (z. B. 41234)"
            setText(savedPeer?.port?.takeIf { it > 0 }?.toString().orEmpty())
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            textSize = 14f
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            inputType = InputType.TYPE_CLASS_NUMBER
            background = createFocusCardDrawable("#060A14", "#334155")
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }
        val connectPeerBtn = createCinemaButton("🔗 Heim-WLAN-Beam testen & aktivieren", primary = false) {
            val h = peerIpInput.text?.toString()?.trim().orEmpty()
            val p = peerPortInput.text?.toString()?.trim()?.toIntOrNull() ?: 0
            if (!LanDirectP2pServer.isPrivateRfc1918Ipv4(h) || p !in 1..65535) {
                Toast.makeText(this, "Bitte gültige private IP (192.168.x.x / 10.x.x.x) und Port eingeben.", Toast.LENGTH_LONG).show()
                return@createCinemaButton
            }
            activityScope.launch {
                val reachable = withContext(Dispatchers.IO) {
                    LanDirectP2pClient.probePeerReachable(h, p)
                }
                if (isFinishing || isDestroyed) return@launch
                LanDirectP2pClient.savePeerConfig(this@MainActivity, h, p, enabled = true)
                Toast.makeText(
                    this@MainActivity,
                    if (reachable) "Verbunden & aktiv ($h:$p) ✓" else "Gespeichert ($h:$p) — Sender gerade nicht erreichbar (Fallback auf Telegram aktiv).",
                    Toast.LENGTH_LONG
                ).show()
                refreshOfflineLanUi()
            }
        }
        val disablePeerBtn = createCinemaButton("Empfänger-LAN-Beam ausschalten", primary = false) {
            LanDirectP2pClient.setPeerEnabled(this, false)
            Toast.makeText(this, "Empfänger-LAN-Beam deaktiviert.", Toast.LENGTH_SHORT).show()
            refreshOfflineLanUi()
        }

        val closeBtn = createCinemaButton("Schließen", primary = false) { dialog.dismiss() }
        container.addView(toggleLanBtn, btnLp(dp(4)))
        container.addView(peerIpInput, btnLp(dp(4)))
        container.addView(peerPortInput, btnLp(dp(6)))
        container.addView(connectPeerBtn, btnLp(dp(8)))
        container.addView(disablePeerBtn, btnLp(dp(6)))
        container.addView(closeBtn, btnLp(dp(12)))

        dialog.setView(scroll)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        refreshOfflineLanUi()
        toggleLanBtn.requestFocus()
    }

    /**
     * Step 3.6 Native Admin-Uploader & Vault Submenu (D-Pad & Touch controllable):
     * 1. Initialize/provision or unlock/lock the local 32-Byte Ed25519 Admin Key in `AdminLocalPassphraseVault`.
     * 2. Mode A: Select local video file via SAF (`Intent.ACTION_OPEN_DOCUMENT` + `takePersistableUriPermission`) + metadata + target `channel_id` -> start `TdLibUploadWorker`.
     * 3. Mode B: Telegram->Telegram Crypted-Mirror conversion for existing unencrypted `media_id`/`source_id` -> start `TdLibUploadWorker`.
     * 4. Configure Wi-Fi requirement (`NetworkType.UNMETERED`) & Upload rate-limiter (`KB/s`) and inspect/resume open checkpoints.
     */
    private fun openNativeAdminUploaderAndVaultDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()
        val scroll = ScrollView(this).apply {
            isFillViewport = true
        }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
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

        fun createSectionHeader(title: String): TextView {
            return TextView(this).apply {
                text = title
                setTextColor(Color.parseColor("#38BDF8"))
                textSize = 14.5f
                typeface = Typeface.DEFAULT_BOLD
                setPadding(0, dp(14), 0, dp(6))
            }
        }

        fun createInputField(hintText: String, initialValue: String = "", isPassword: Boolean = false, isNumeric: Boolean = false): EditText {
            return EditText(this).apply {
                hint = hintText
                setText(initialValue)
                setTextColor(Color.WHITE)
                setHintTextColor(Color.parseColor("#64748B"))
                textSize = 14f
                isSingleLine = true
                isFocusable = true
                isFocusableInTouchMode = true
                minimumHeight = dp(48)
                inputType = when {
                    isPassword -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                    isNumeric -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED
                    else -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                }
                background = createFocusCardDrawable("#060A14", "#334155", cornerDp = 10)
                setPadding(dp(14), dp(10), dp(14), dp(10))
            }
        }

        val titleView = TextView(this).apply {
            text = "Upload-Center (Filme & Crypted-Mirror)"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
        }
        val vaultStatusView = TextView(this).apply {
            setTextColor(Color.parseColor("#34D399"))
            textSize = 12.5f
            setPadding(0, dp(4), 0, dp(8))
        }
        val liveCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = createFocusCardDrawable("#0B1220", "#1E293B")
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val liveProgressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = latestUploadProgress?.percent ?: 0
        }
        val liveProgressText = TextView(this).apply {
            val cur = latestUploadProgress
            text = if (cur == null) {
                "Status: Bereit — wähle unten Modus A (eigene Datei) oder Modus B (Telegram-Mirror)."
            } else {
                val mbDone = cur.bytesProcessedGlobal / (1024L * 1024L)
                val mbTotal = (cur.totalBytesGlobal / (1024L * 1024L)).coerceAtLeast(1L)
                "${cur.phase} · ${cur.percent}% ($mbDone/$mbTotal MB · Teil ${cur.currentPartIndex + 1}/${cur.totalParts})"
            }
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 12f
            setPadding(0, dp(4), 0, 0)
        }
        liveCard.addView(liveProgressBar)
        liveCard.addView(liveProgressText)
        uploadDialogProgressBar = liveProgressBar
        uploadDialogProgressText = liveProgressText
        var toggleWifiBtnRef: Button? = null
        fun refreshAdminDialogStatusHeader() {
            val prov = TdLibSinglePassUploader.AdminLocalPassphraseVault.hasEncryptedAdminKeyOnDevice(this@MainActivity)
            val unlocked = TdLibSinglePassUploader.AdminLocalPassphraseVault.isUnlockedInRam()
            val wifiReq = TdLibUploadWorker.isWifiOnlyRequired(this@MainActivity)
            val kbps = TdLibUploadWorker.getUploadRateLimitKbps(this@MainActivity)
            vaultStatusView.text =
                "Admin-Tresor: ${if (prov) "Provisioniert" else "Noch leer"} · ${if (unlocked) "Entsperrt ✓" else "Gesperrt 🔒"} · WLAN-Pflicht: ${if (wifiReq) "AN" else "AUS"} · Tempo: ${if (kbps > 0) "$kbps KB/s" else "Unbegrenzt"}"
            toggleWifiBtnRef?.text = if (wifiReq) {
                "WLAN-Pflicht: AKTIV (nur im WLAN) — Umschalten"
            } else {
                "WLAN-Pflicht: AUS (auch Mobilfunk) — Umschalten"
            }
        }
        refreshAdminDialogStatusHeader()
        container.addView(titleView)
        container.addView(vaultStatusView)
        container.addView(liveCard, btnLp(dp(4)))

        // 1. AdminLocalPassphraseVault (32-Byte Ed25519 Key Initialize / Unlock / Lock)
        container.addView(createSectionHeader("Schritt 1: Admin-Tresor mit Passphrase entsperren"))
        val adminPrivKeyInput = createInputField(
            hintText = "Optional: 32-Byte Ed25519 Private-Key (Hex/Base64URL zum Initialisieren)",
            isPassword = true
        )
        val adminPassphraseInput = createInputField(
            hintText = "Admin-Vault Passphrase (mind. 8 Zeichen)",
            isPassword = true
        )
        var unlockOrInitVaultBtnRef: Button? = null
        val unlockOrInitVaultBtn = createCinemaButton("Vault initialisieren / entsperren", primary = true) {
            val passStr = adminPassphraseInput.text?.toString().orEmpty()
            val privKeyStr = adminPrivKeyInput.text?.toString()?.trim().orEmpty()
            if (passStr.length < 8) {
                Toast.makeText(this, "Passphrase muss mindestens 8 Zeichen lang sein.", Toast.LENGTH_SHORT).show()
                return@createCinemaButton
            }
            val passChars = passStr.toCharArray()
            unlockOrInitVaultBtnRef?.isEnabled = false
            unlockOrInitVaultBtnRef?.text = "Leite Schlüssel ab (PBKDF2)..."
            activityScope.launch {
                val opResult = withContext(Dispatchers.Default) {
                    try {
                        if (privKeyStr.isNotEmpty()) {
                            TdLibSinglePassUploader.AdminLocalPassphraseVault.provisionAdminKeyWithPassphrase(
                                context = this@MainActivity,
                                rawPrivateKeyB64uOrHex = privKeyStr,
                                passphrase = passChars
                            )
                            Pair(true, "32-Byte Ed25519 Admin-Key initialisiert & im RAM entsperrt ✓")
                        } else {
                            TdLibSinglePassUploader.AdminLocalPassphraseVault.unlockWithPassphrase(
                                context = this@MainActivity,
                                passphrase = passChars
                            )
                            Pair(true, "Admin-Key Vault im RAM entsperrt ✓")
                        }
                    } catch (e: Exception) {
                        Pair(false, "Vault-Fehler: ${e.localizedMessage ?: "Unbekannter Fehler"}")
                    } finally {
                        passChars.fill('\u0000')
                    }
                }
                if (isFinishing || isDestroyed) return@launch
                unlockOrInitVaultBtnRef?.isEnabled = true
                unlockOrInitVaultBtnRef?.text = "Vault initialisieren / entsperren"
                if (opResult.first) {
                    if (privKeyStr.isNotEmpty()) adminPrivKeyInput.setText("")
                    adminPassphraseInput.setText("")
                    refreshAdminDialogStatusHeader()
                    Toast.makeText(this@MainActivity, opResult.second, Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this@MainActivity, opResult.second, Toast.LENGTH_LONG).show()
                }
            }
        }
        unlockOrInitVaultBtnRef = unlockOrInitVaultBtn
        val lockVaultBtn = createCinemaButton("Vault im RAM sperren (Zeroize)", primary = false) {
            TdLibSinglePassUploader.AdminLocalPassphraseVault.lockAndZeroize()
            refreshAdminDialogStatusHeader()
            Toast.makeText(this, "Admin-Key im RAM genullt & gesperrt.", Toast.LENGTH_SHORT).show()
        }
        container.addView(adminPrivKeyInput, btnLp(dp(4)))
        container.addView(adminPassphraseInput, btnLp(dp(6)))
        container.addView(unlockOrInitVaultBtn, btnLp(dp(8)))
        container.addView(lockVaultBtn, btnLp(dp(6)))

        // 2. WLAN-Pflicht (NetworkType.UNMETERED) & Upload-Bremse (KB/s)
        container.addView(createSectionHeader("2. WLAN-Pflicht (NetworkType.UNMETERED) & Upload-Bremse (KB/s)"))
        val currentWifiOnly = TdLibUploadWorker.isWifiOnlyRequired(this)
        val toggleWifiBtn = createCinemaButton(
            label = if (currentWifiOnly) "WLAN-Pflicht: AKTIV (NetworkType.UNMETERED) — Umschalten" else "WLAN-Pflicht: AUS (Mobilfunk erlaubt) — Umschalten",
            primary = false
        ) {
            val next = !TdLibUploadWorker.isWifiOnlyRequired(this)
            TdLibUploadWorker.setWifiOnlyRequired(this, next)
            refreshAdminDialogStatusHeader()
            Toast.makeText(
                this,
                if (next) "WLAN-Pflicht (NetworkType.UNMETERED) aktiviert" else "WLAN-Pflicht deaktiviert",
                Toast.LENGTH_SHORT
            ).show()
        }
        toggleWifiBtnRef = toggleWifiBtn
        val rateLimitInput = createInputField(
            hintText = "Upload-Bremse in KB/s (0 = unbegrenzt, z. B. 2048)",
            initialValue = TdLibUploadWorker.getUploadRateLimitKbps(this).toString(),
            isNumeric = true
        )
        val saveRateLimitBtn = createCinemaButton("Upload-Bremse (KB/s) speichern", primary = false) {
            val kbps = rateLimitInput.text?.toString()?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            TdLibUploadWorker.setUploadRateLimitKbps(this, kbps)
            refreshAdminDialogStatusHeader()
            Toast.makeText(
                this,
                if (kbps > 0) "Upload-Bremse auf $kbps KB/s gesetzt" else "Upload-Bremse deaktiviert (Unbegrenzt)",
                Toast.LENGTH_SHORT
            ).show()
        }
        container.addView(toggleWifiBtn, btnLp(dp(4)))
        val presetRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val presetLp = {
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(4)
            }
        }
        listOf(
            "Max" to 0,
            "1 MB/s" to 1024,
            "2 MB/s" to 2048,
            "5 MB/s" to 5120
        ).forEach { (lbl, kbpsVal) ->
            val pBtn = createCinemaButton(lbl, primary = false) {
                rateLimitInput.setText(kbpsVal.toString())
                TdLibUploadWorker.setUploadRateLimitKbps(this, kbpsVal)
                refreshAdminDialogStatusHeader()
                Toast.makeText(
                    this,
                    if (kbpsVal > 0) "Tempo-Limit: $lbl ($kbpsVal KB/s)" else "Tempo-Limit: Unbegrenzt",
                    Toast.LENGTH_SHORT
                ).show()
            }.apply {
                setPadding(dp(6), dp(10), dp(6), dp(10))
                textSize = 13f
            }
            presetRow.addView(pBtn, presetLp())
        }
        container.addView(presetRow, btnLp(dp(6)))
        container.addView(rateLimitInput, btnLp(dp(6)))
        container.addView(saveRateLimitBtn, btnLp(dp(6)))

        // 3. Modus A (Lokale Videodatei via SAF + Metadaten + Ziel-channel_id -> TdLibUploadWorker)
        container.addView(createSectionHeader("3. Modus A: Lokale Videodatei (SAF) → Single-Pass Upload"))
        val safUriStatusView = TextView(this).apply {
            text = selectedSafVideoUri?.let { "SAF-URI: $it" } ?: "Noch keine lokale Videodatei ausgewählt."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 12.5f
            setPadding(0, dp(2), 0, dp(6))
        }
        val pickSafBtn = createCinemaButton("Lokale Videodatei auswählen (SAF ACTION_OPEN_DOCUMENT)", primary = false) {
            safSelectionCallback = { uri ->
                safUriStatusView.text = "SAF-URI: $uri"
            }
            launchSafVideoDocumentPicker()
        }
        val modeATmdbInput = createInputField("TMDb-ID (z. B. 550)", isNumeric = true)
        val modeAMediaTypeInput = createInputField("Medientyp (movie oder tv)", initialValue = "movie")
        val modeASeasonInput = createInputField("Staffel (0 bei Film, >=1 bei Serie)", initialValue = "0", isNumeric = true)
        val modeAEpisodeInput = createInputField("Episode (0 bei Film, >=1 bei Serie)", initialValue = "0", isNumeric = true)
        val modeAResolutionInput = createInputField("Auflösung (1080p, 2160p, 720p)", initialValue = "1080p")
        val modeATitleInput = createInputField("Titel für verschlüsselten Katalog (optional)")
        val modeAChannelInput = createInputField("Ziel-Storage-Channel-ID (-100...)", isNumeric = true)

        var startModeABtnRef: Button? = null
        val startModeABtn = createCinemaButton("Modus A Upload starten (TdLibUploadWorker)", primary = true) {
            val safUri = selectedSafVideoUri
            if (safUri == null) {
                Toast.makeText(this, "Bitte zuerst eine lokale Videodatei über SAF auswählen.", Toast.LENGTH_SHORT).show()
                return@createCinemaButton
            }
            val tmdbId = modeATmdbInput.text?.toString()?.trim()?.toIntOrNull() ?: 0
            val rawMediaType = modeAMediaTypeInput.text?.toString()?.trim()?.lowercase().orEmpty().ifEmpty { "movie" }
            val mediaType = if (rawMediaType == "tv" || rawMediaType == "series") "tv" else "movie"
            val season = modeASeasonInput.text?.toString()?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val episode = modeAEpisodeInput.text?.toString()?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val resolution = modeAResolutionInput.text?.toString()?.trim().orEmpty().ifEmpty { "1080p" }
            val title = modeATitleInput.text?.toString()?.trim().orEmpty()
            val targetChannelId = modeAChannelInput.text?.toString()?.trim()?.toLongOrNull() ?: 0L

            if (tmdbId <= 0 || targetChannelId >= 0L || !targetChannelId.toString().startsWith("-100")) {
                Toast.makeText(this, "Gültige TMDb-ID (>0) und Ziel-Channel-ID (-100...) erforderlich.", Toast.LENGTH_LONG).show()
                return@createCinemaButton
            }
            val catalogMetaJson = JSONObject().apply {
                put("tmdb_id", tmdbId)
                put("media_type", mediaType)
                if (title.isNotEmpty()) put("title", title)
            }.toString()
            val jobId = "saf_${mediaType}_${tmdbId}_s${season}e${episode}_${System.currentTimeMillis()}"
            val wifiOnly = TdLibUploadWorker.isWifiOnlyRequired(this)
            val uploadSpec = TdLibSinglePassUploader.UploadJobSpec(
                jobId = jobId,
                sourceMode = TdLibSinglePassUploader.SourceMode.MODE_A_LOCAL_SAF,
                safUri = safUri,
                targetChannelId = targetChannelId,
                tmdbId = tmdbId,
                mediaType = mediaType,
                season = season,
                episode = episode,
                resolution = resolution,
                catalogMetaPlainJson = catalogMetaJson,
                maxRateKbps = TdLibUploadWorker.getUploadRateLimitKbps(this)
            )
            requestPostNotificationsPermissionIfNeeded()
            startModeABtnRef?.isEnabled = false
            startModeABtnRef?.text = "Erstelle verschlüsselten Checkpoint..."
            activityScope.launch {
                val enqueueErr = withContext(Dispatchers.IO) {
                    try {
                        TdLibUploadWorker.enqueueUploadJob(
                            context = this@MainActivity,
                            spec = uploadSpec,
                            requireUnmeteredWifiOverride = wifiOnly
                        )
                        null
                    } catch (e: Exception) {
                        e.localizedMessage ?: "Upload-Start fehlgeschlagen"
                    }
                }
                if (isFinishing || isDestroyed) return@launch
                startModeABtnRef?.isEnabled = true
                startModeABtnRef?.text = "Modus A Upload starten (TdLibUploadWorker)"
                if (enqueueErr == null) {
                    Toast.makeText(this@MainActivity, "Modus A Upload-Job ($jobId) in WorkManager eingereiht ✓", Toast.LENGTH_LONG).show()
                    dialog.dismiss()
                } else {
                    Toast.makeText(this@MainActivity, "Modus A Fehler: $enqueueErr", Toast.LENGTH_LONG).show()
                }
            }
        }
        startModeABtnRef = startModeABtn
        container.addView(safUriStatusView)
        container.addView(pickSafBtn, btnLp(dp(4)))
        container.addView(modeATmdbInput, btnLp(dp(6)))
        container.addView(modeAMediaTypeInput, btnLp(dp(6)))
        container.addView(modeASeasonInput, btnLp(dp(6)))
        container.addView(modeAEpisodeInput, btnLp(dp(6)))
        container.addView(modeAResolutionInput, btnLp(dp(6)))
        container.addView(modeATitleInput, btnLp(dp(6)))
        container.addView(modeAChannelInput, btnLp(dp(6)))
        container.addView(startModeABtn, btnLp(dp(8)))

        // 4. Modus B (Telegram -> Telegram Crypted-Mirror-Konvertierung für bestehende media_id/source_id)
        container.addView(createSectionHeader("4. Modus B: Telegram→Telegram Crypted-Mirror"))
        val modeBMediaIdInput = createInputField("Bestehende media_id (z. B. m_550 oder tv_1399)")
        val modeBSeasonInput = createInputField("Staffel (0 für Film)", isNumeric = true)
        val modeBEpisodeInput = createInputField("Episode (0 für Film)", isNumeric = true)
        val modeBSourceIdInput = createInputField("Bestehende source_id (oder leer für erste unverschlüsselte Quelle)")
        val modeBSourceChatInput = createInputField("Alternativ: Quell-Channel-ID (-100...) falls nicht im lokalen Katalog", isNumeric = true)
        val modeBSourceMsgInput = createInputField("Alternativ: Quell-Bot-API-Message-ID", isNumeric = true)
        val modeBTargetChannelInput = createInputField("Ziel-Storage-Channel-ID (-100...)", isNumeric = true)

        var startModeBBtnRef: Button? = null
        val startModeBBtn = createCinemaButton("Modus B Crypted-Mirror starten (TdLibUploadWorker)", primary = true) {
            val mediaIdRaw = modeBMediaIdInput.text?.toString()?.trim().orEmpty()
            val seasonRaw = modeBSeasonInput.text?.toString()?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val episodeRaw = modeBEpisodeInput.text?.toString()?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0
            val sourceIdRaw = modeBSourceIdInput.text?.toString()?.trim().orEmpty()
            val fallbackChatId = modeBSourceChatInput.text?.toString()?.trim()?.toLongOrNull() ?: 0L
            val fallbackBotApiMsgId = modeBSourceMsgInput.text?.toString()?.trim()?.toLongOrNull() ?: 0L
            val targetChannelId = modeBTargetChannelInput.text?.toString()?.trim()?.toLongOrNull() ?: 0L

            if (targetChannelId >= 0L || !targetChannelId.toString().startsWith("-100")) {
                Toast.makeText(this, "Bitte eine gültige Ziel-Channel-ID (-100...) angeben.", Toast.LENGTH_LONG).show()
                return@createCinemaButton
            }

            requestPostNotificationsPermissionIfNeeded()
            startModeBBtnRef?.isEnabled = false
            startModeBBtnRef?.text = "Ermittle Quellen & Dateigröße..."
            activityScope.launch {
                val resultJson = withContext(Dispatchers.IO) {
                    enqueueModeBMirrorJobFromInputs(
                        mediaId = mediaIdRaw,
                        sourceId = sourceIdRaw,
                        fallbackSourceChatId = fallbackChatId,
                        fallbackSourceBotApiMessageId = fallbackBotApiMsgId,
                        targetChannelId = targetChannelId,
                        requestedSeason = seasonRaw,
                        requestedEpisode = episodeRaw
                    )
                }
                if (isFinishing || isDestroyed) return@launch
                startModeBBtnRef?.isEnabled = true
                startModeBBtnRef?.text = "Modus B Crypted-Mirror starten (TdLibUploadWorker)"
                if (resultJson.optBoolean("ok", false)) {
                    Toast.makeText(
                        this@MainActivity,
                        "Modus B Crypted-Mirror (${resultJson.optString("job_id")}) gestartet ✓",
                        Toast.LENGTH_LONG
                    ).show()
                    dialog.dismiss()
                } else {
                    Toast.makeText(
                        this@MainActivity,
                        "Modus B Fehler: ${resultJson.optString("error")}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
        startModeBBtnRef = startModeBBtn
        container.addView(modeBMediaIdInput, btnLp(dp(4)))
        container.addView(modeBSeasonInput, btnLp(dp(6)))
        container.addView(modeBEpisodeInput, btnLp(dp(6)))
        container.addView(modeBSourceIdInput, btnLp(dp(6)))
        container.addView(modeBSourceChatInput, btnLp(dp(6)))
        container.addView(modeBSourceMsgInput, btnLp(dp(6)))
        container.addView(modeBTargetChannelInput, btnLp(dp(6)))
        container.addView(startModeBBtn, btnLp(dp(8)))

        // 5. Offene Resume-Checkpoints einsehen & fortsetzen (asynchron & in-place aktualisiert)
        container.addView(createSectionHeader("5. Offene Upload-Resume-Checkpoints"))
        val checkpointsContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        container.addView(checkpointsContainer, btnLp(dp(2)))

        val uploader = TdLibSinglePassUploader(this)
        fun reloadCheckpointsInPlace() {
            checkpointsContainer.removeAllViews()
            val loadingView = TextView(this@MainActivity).apply {
                text = "Lade offene Checkpoints..."
                setTextColor(Color.parseColor("#94A3B8"))
                textSize = 13f
                setPadding(0, dp(2), 0, dp(8))
            }
            checkpointsContainer.addView(loadingView)
            activityScope.launch {
                var checkpointsClockNotSynced = false
                val checkpoints = withContext(Dispatchers.IO) {
                    if (!keystoreVault.isClockSyncedForKeystore()) {
                        checkpointsClockNotSynced = true
                        emptyList()
                    } else {
                        try {
                            uploader.listActiveCheckpoints()
                        } catch (_clockErr: ClockNotSyncedException) {
                            checkpointsClockNotSynced = true
                            emptyList()
                        } catch (_e: Exception) {
                            emptyList()
                        }
                    }
                }
                if (isFinishing || isDestroyed || !dialog.isShowing) return@launch
                checkpointsContainer.removeAllViews()
                if (checkpointsClockNotSynced) {
                    scheduleClockSyncBootstrapRetry()
                    val clockSyncCpView = TextView(this@MainActivity).apply {
                        text = "Geräteuhr wird noch synchronisiert (Pre-NTP) – offene Checkpoints sind sicher gespeichert und verfügbar, sobald NTP/Server-Zeit steht."
                        setTextColor(Color.parseColor("#FBBF24"))
                        textSize = 13f
                        setPadding(0, dp(2), 0, dp(8))
                    }
                    checkpointsContainer.addView(clockSyncCpView)
                } else if (checkpoints.isEmpty()) {
                    val emptyCpView = TextView(this@MainActivity).apply {
                        text = "Keine offenen Resume-Checkpoints vorhanden."
                        setTextColor(Color.parseColor("#94A3B8"))
                        textSize = 13f
                        setPadding(0, dp(2), 0, dp(8))
                    }
                    checkpointsContainer.addView(emptyCpView)
                } else {
                    for (cp in checkpoints) {
                        val totalParts = ((cp.totalSize + TdLibSinglePassUploader.CHUNK_SIZE_BYTES - 1L) / TdLibSinglePassUploader.CHUNK_SIZE_BYTES)
                            .toInt()
                            .coerceAtLeast(1)
                        val cpInfo = TextView(this@MainActivity).apply {
                            text = "• Job: ${cp.jobId} (${cp.sourceMode.wireName})\n  Media: ${cp.mediaId} · Chunks: ${cp.confirmedChunks.size}/$totalParts · Ziel: ${cp.targetChannelId}"
                            setTextColor(Color.parseColor("#E2E8F0"))
                            textSize = 12.5f
                            setPadding(0, dp(6), 0, dp(4))
                        }
                        var resumeBtnRef: Button? = null
                        val resumeBtn = createCinemaButton("Checkpoint fortsetzen (${cp.jobId.take(18)})", primary = true) {
                            resumeBtnRef?.isEnabled = false
                            activityScope.launch {
                                val resumeResult = withContext(Dispatchers.IO) {
                                    resumeUploadCheckpointById(cp.jobId)
                                }
                                if (isFinishing || isDestroyed) return@launch
                                resumeBtnRef?.isEnabled = true
                                when (resumeResult) {
                                    CheckpointResumeResult.RESUMED -> {
                                        Toast.makeText(this@MainActivity, "Checkpoint ${cp.jobId} wird fortgesetzt ✓", Toast.LENGTH_SHORT).show()
                                        dialog.dismiss()
                                    }
                                    CheckpointResumeResult.CLOCK_NOT_SYNCED -> {
                                        Toast.makeText(
                                            this@MainActivity,
                                            "Geräteuhr noch nicht synchronisiert (Pre-NTP) – Checkpoint bleibt gesichert, bitte in wenigen Sekunden erneut fortsetzen.",
                                            Toast.LENGTH_LONG
                                        ).show()
                                    }
                                    CheckpointResumeResult.NOT_FOUND_OR_INVALID -> {
                                        Toast.makeText(this@MainActivity, "Checkpoint ${cp.jobId} konnte nicht geladen werden.", Toast.LENGTH_LONG).show()
                                        reloadCheckpointsInPlace()
                                    }
                                }
                            }
                        }
                        resumeBtnRef = resumeBtn
                        val deleteBtn = createCinemaButton("Checkpoint verwerfen", primary = false) {
                            activityScope.launch {
                                withContext(Dispatchers.IO) {
                                    uploader.deleteCheckpoint(cp.jobId)
                                }
                                if (isFinishing || isDestroyed) return@launch
                                Toast.makeText(this@MainActivity, "Checkpoint ${cp.jobId} gelöscht.", Toast.LENGTH_SHORT).show()
                                reloadCheckpointsInPlace()
                            }
                        }
                        checkpointsContainer.addView(cpInfo)
                        checkpointsContainer.addView(resumeBtn, btnLp(dp(4)))
                        checkpointsContainer.addView(deleteBtn, btnLp(dp(4)))
                    }
                }
            }
        }

        val closeSubmenuBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }
        container.addView(closeSubmenuBtn, btnLp(dp(14)))

        dialog.setView(scroll)
        dialog.setOnDismissListener {
            uploadDialogProgressBar = null
            uploadDialogProgressText = null
        }
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
        configureResponsiveDialogWindow(dialog)
        reloadCheckpointsInPlace()
        unlockOrInitVaultBtn.requestFocus()
    }

    private fun launchSafVideoDocumentPicker() {
        try {
            val intent = TdLibSinglePassUploader.createSafOpenDocumentIntent()
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQUEST_CODE_SAF_VIDEO_PICK)
        } catch (e: Exception) {
            Toast.makeText(this, "SAF-Dateiauswahl konnte nicht geöffnet werden: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
        }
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

    private fun parseLegacyTelegramSourceChunk(
        ch: JSONObject,
        fallbackChatId: Long,
        fallbackBotApiMsgId: Long,
        runningOffset: Long
    ): TdLibSinglePassUploader.UnencryptedTelegramSourceChunk? {
        val rawUri = ch.optString("uri", "").trim()
        if (rawUri.startsWith("tg://-100") && ch.has("size") && ch.has("offset")) {
            return try {
                TdLibSinglePassUploader.UnencryptedTelegramSourceChunk.fromJson(ch)
            } catch (_e: Exception) {
                null
            }
        }
        val parsedPair = if (rawUri.startsWith("tg://-100")) {
            try {
                TdLibSinglePassUploader.UnencryptedTelegramSourceChunk.parseCanonicalTgChannelUri(rawUri)
            } catch (_e: Exception) {
                null
            }
        } else {
            null
        }
        val channelId = ch.optString("channel_id", "").trim().toLongOrNull()
            ?: ch.optLong("channel_id", 0L).takeIf { it < 0L }
            ?: ch.optLong("source_chat_id", 0L).takeIf { it < 0L }
            ?: parsedPair?.first
            ?: fallbackChatId
        val botApiMsgId = ch.optLong("bot_api_msg_id", 0L).takeIf { it > 0L }
            ?: ch.optLong("bot_api_message_id", 0L).takeIf { it > 0L }
            ?: ch.optLong("source_bot_api_message_id", 0L).takeIf { it > 0L }
            ?: ch.optLong("message_id", 0L).takeIf { it > 0L }
            ?: parsedPair?.second
            ?: fallbackBotApiMsgId
        val size = ch.optLong("size", ch.optLong("expected_size", 0L)).coerceAtLeast(0L)
        val offset = if (ch.has("offset")) ch.optLong("offset", runningOffset).coerceAtLeast(0L) else runningOffset
        if (channelId >= 0L || !channelId.toString().startsWith("-100") || botApiMsgId <= 0L) {
            return null
        }
        return TdLibSinglePassUploader.UnencryptedTelegramSourceChunk(
            uri = "tg://$channelId/$botApiMsgId",
            channelId = channelId,
            botApiMsgId = botApiMsgId,
            size = size,
            offset = offset
        )
    }

    private suspend fun fetchAndDecryptRemoteSourcesForModeB(
        mediaId: String,
        season: Int,
        episode: Int
    ): JSONArray {
        val outEpisodeRows = JSONArray()
        try {
            val activeUrl = ServerConfigStore.getActiveUrl(this)?.trim().orEmpty()
            val origin = ServerConfigStore.extractOrigin(activeUrl) ?: return outEpisodeRows
            if (ServerConfigStore.isOfflineOrigin(origin)) return outEpisodeRows

            val url = "$origin/api/media/${Uri.encode(mediaId)}/sources?season=${season.coerceAtLeast(0)}&episode=${episode.coerceAtLeast(0)}"
            val resp = authClient.executeAuthenticatedRequestWithAutoRetry(
                method = "GET",
                url = url,
                payload = null
            )
            if (!resp.isSuccessful || resp.json == null) return outEpisodeRows

            val root = resp.json
            fun decryptRowToEpisodeEntry(rowObj: JSONObject) {
                val rowMediaId = rowObj.optString("media_id", mediaId).trim().ifEmpty { mediaId }
                val rowSeason = rowObj.optInt("season", season).coerceAtLeast(0)
                val rowEpisode = rowObj.optInt("episode", episode).coerceAtLeast(0)
                val encB64u = rowObj.optString("encrypted_sources_b64u", "").trim()
                if (encB64u.isEmpty()) {
                    val plainSources = rowObj.optJSONArray("sources")
                    if (plainSources != null && plainSources.length() > 0) {
                        outEpisodeRows.put(JSONObject().apply {
                            put("season", rowSeason)
                            put("episode", rowEpisode)
                            put("sources", plainSources)
                        })
                    }
                    return
                }
                val rowRevId = rowObj.optLong("revision_id", 0L).coerceAtLeast(0L)
                val kv = rowObj.optInt("key_version", keystoreVault.getCurrentKeyVersion().coerceAtLeast(1)).coerceAtLeast(1)
                val appKey = keystoreVault.getLiveAppKey(kv) ?: return
                try {
                    val aadV2Primary = TeleportCrypto.buildMediaSourcesAadV2(rowMediaId, rowSeason, rowEpisode, kv, rowRevId)
                    val aadV1Primary = TeleportCrypto.buildMediaSourcesAad(rowMediaId, rowSeason, rowEpisode, kv)
                    val plain = try {
                        TeleportCrypto.decryptGcmEnvelopeAuto(
                            envelopeB64u = encB64u,
                            masterKey = appKey,
                            aadV2 = aadV2Primary,
                            aadV1 = aadV1Primary,
                            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                            maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                        )
                    } catch (_e: Exception) {
                        if (rowMediaId != mediaId) {
                            val aadV2Alt = TeleportCrypto.buildMediaSourcesAadV2(mediaId, rowSeason, rowEpisode, kv, rowRevId)
                            val aadV1Alt = TeleportCrypto.buildMediaSourcesAad(mediaId, rowSeason, rowEpisode, kv)
                            TeleportCrypto.decryptGcmEnvelopeAuto(
                                envelopeB64u = encB64u,
                                masterKey = appKey,
                                aadV2 = aadV2Alt,
                                aadV1 = aadV1Alt,
                                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                                maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                            )
                        } else {
                            return
                        }
                    }
                    val parsed = JSONObject(plain)
                    val innerSources = parsed.optJSONArray("sources")
                    if (innerSources != null && innerSources.length() > 0) {
                        outEpisodeRows.put(JSONObject().apply {
                            put("season", rowSeason)
                            put("episode", rowEpisode)
                            put("sources", innerSources)
                        })
                    }
                } catch (_e: Exception) {
                } finally {
                    Arrays.fill(appKey, 0.toByte())
                }
            }

            if (root.optString("encrypted_sources_b64u", "").trim().isNotEmpty()) {
                decryptRowToEpisodeEntry(root)
            } else {
                val items = root.optJSONArray("items") ?: root.optJSONArray("sources")
                if (items != null) {
                    for (i in 0 until items.length()) {
                        items.optJSONObject(i)?.let { decryptRowToEpisodeEntry(it) }
                    }
                }
            }
        } catch (_e: Exception) {
        }
        return outEpisodeRows
    }

    private suspend fun enqueueModeBMirrorJobFromInputs(
        mediaId: String,
        sourceId: String,
        fallbackSourceChatId: Long,
        fallbackSourceBotApiMessageId: Long,
        targetChannelId: Long,
        explicitMirrorChunksJson: String? = null,
        fallbackExpectedSize: Long = 0L,
        wifiOnlyOverride: Boolean? = null,
        requestedSeason: Int = 0,
        requestedEpisode: Int = 0
    ): JSONObject {
        return try {
            if (targetChannelId >= 0L || !targetChannelId.toString().startsWith("-100")) {
                return JSONObject().put("ok", false).put("error", "Ungültige Ziel-Channel-ID (-100... erforderlich).")
            }

            var resolvedTmdbId = 0
            var resolvedMediaType = if (mediaId.startsWith("tv_") || mediaId.startsWith("s_") || requestedSeason > 0 || requestedEpisode > 0) "tv" else "movie"
            var resolvedSeason = requestedSeason.coerceAtLeast(0)
            var resolvedEpisode = requestedEpisode.coerceAtLeast(0)
            var resolvedOrigMimeType = "video/mp4"
            var resolvedResolution = "1080p"
            var resolvedHdr = "sdr"
            var resolvedCodec = "h264"
            var resolvedLanguages: List<String> = listOf("de")
            var resolvedZone = "eu-central"
            var resolvedAccountSlot = 1
            var resolvedDcId = 2
            var resolvedTargetReplicas = 3
            var resolvedCatalogMetaJson = "{}"
            var resolvedExistingSourcesJson = "[]"
            var resolvedLegacySourceId: String? = sourceId.ifBlank { null }
            var resolvedTotalSize = fallbackExpectedSize.coerceAtLeast(0L)
            val legacyChunks = ArrayList<TdLibSinglePassUploader.UnencryptedTelegramSourceChunk>()

            if (!explicitMirrorChunksJson.isNullOrBlank()) {
                val explicitArr = JSONArray(explicitMirrorChunksJson)
                var runningOffset = 0L
                for (i in 0 until explicitArr.length()) {
                    val ch = explicitArr.optJSONObject(i) ?: continue
                    val parsedChunk = parseLegacyTelegramSourceChunk(
                        ch = ch,
                        fallbackChatId = fallbackSourceChatId,
                        fallbackBotApiMsgId = fallbackSourceBotApiMessageId,
                        runningOffset = runningOffset
                    )
                    if (parsedChunk != null) {
                        legacyChunks.add(parsedChunk)
                        runningOffset = parsedChunk.offset + parsedChunk.size
                    }
                }
            }

            fun absorbFromEpisodeRows(episodeRowsArr: JSONArray, enforceSeasonEpisodeMatch: Boolean) {
                for (i in 0 until episodeRowsArr.length()) {
                    val row = episodeRowsArr.optJSONObject(i) ?: continue
                    val rowSeason = row.optInt("season", 0)
                    val rowEpisode = row.optInt("episode", 0)
                    if (enforceSeasonEpisodeMatch && (requestedSeason > 0 || requestedEpisode > 0)) {
                        if (rowSeason != requestedSeason || rowEpisode != requestedEpisode) continue
                    }
                    val innerSources = row.optJSONArray("sources") ?: continue
                    for (j in 0 until innerSources.length()) {
                        val src = innerSources.optJSONObject(j) ?: continue
                        val candidateSourceId = src.optString("source_id", "").trim()
                        if (sourceId.isNotBlank() && candidateSourceId != sourceId) continue
                        val streamEnc = src.optString("stream_enc", "").trim()
                        val isUnencrypted = src.isNull("stream_enc") ||
                            streamEnc.isEmpty() ||
                            streamEnc.equals("null", ignoreCase = true) ||
                            streamEnc.equals("none", ignoreCase = true)
                        if (sourceId.isBlank() && !isUnencrypted) continue

                        val candidateChunks = ArrayList<TdLibSinglePassUploader.UnencryptedTelegramSourceChunk>()
                        if (legacyChunks.isEmpty()) {
                            val chunksArr = src.optJSONArray("chunks") ?: JSONArray()
                            var runningOffset = 0L
                            for (k in 0 until chunksArr.length()) {
                                val ch = chunksArr.optJSONObject(k) ?: continue
                                val parsedChunk = parseLegacyTelegramSourceChunk(
                                    ch = ch,
                                    fallbackChatId = fallbackSourceChatId,
                                    fallbackBotApiMsgId = fallbackSourceBotApiMessageId,
                                    runningOffset = runningOffset
                                )
                                if (parsedChunk != null) {
                                    candidateChunks.add(parsedChunk)
                                    runningOffset = parsedChunk.offset + parsedChunk.size
                                }
                            }
                        }

                        if (legacyChunks.isNotEmpty() || candidateChunks.isNotEmpty()) {
                            if (legacyChunks.isEmpty()) {
                                legacyChunks.addAll(candidateChunks)
                            }
                            resolvedSeason = rowSeason
                            resolvedEpisode = rowEpisode
                            resolvedExistingSourcesJson = innerSources.toString()
                            resolvedLegacySourceId = candidateSourceId.ifBlank { resolvedLegacySourceId }
                            resolvedOrigMimeType = src.optString("orig_mime_type", resolvedOrigMimeType).ifBlank { resolvedOrigMimeType }
                            resolvedResolution = src.optString("resolution", resolvedResolution).ifBlank { resolvedResolution }
                            resolvedHdr = src.optString("hdr", resolvedHdr).ifBlank { resolvedHdr }
                            resolvedCodec = src.optString("codec", resolvedCodec).ifBlank { resolvedCodec }
                            resolvedZone = src.optString("zone", resolvedZone).ifBlank { resolvedZone }
                            resolvedAccountSlot = src.optInt("account_slot", resolvedAccountSlot).coerceAtLeast(1)
                            resolvedDcId = src.optInt("dc_id", resolvedDcId).coerceAtLeast(1)
                            resolvedTargetReplicas = src.optInt("target_replicas", resolvedTargetReplicas).coerceIn(1, 5)
                            val srcTotalSize = src.optLong("total_size", 0L)
                            if (srcTotalSize > 0L) {
                                resolvedTotalSize = srcTotalSize
                            }
                            val langsArr = src.optJSONArray("languages")
                            if (langsArr != null && langsArr.length() > 0) {
                                val parsedLangs = ArrayList<String>(langsArr.length())
                                for (lIdx in 0 until langsArr.length()) {
                                    val l = langsArr.optString(lIdx, "").trim()
                                    if (l.isNotEmpty()) parsedLangs.add(l)
                                }
                                if (parsedLangs.isNotEmpty()) {
                                    resolvedLanguages = parsedLangs
                                }
                            }
                            break
                        }
                    }
                    if (legacyChunks.isNotEmpty() && resolvedExistingSourcesJson != "[]") break
                }
            }

            if (mediaId.isNotBlank()) {
                val numericPart = mediaId.substringAfter("_", "").toIntOrNull()
                if (numericPart != null && numericPart > 0) {
                    resolvedTmdbId = numericPart
                }
                val detailJsonStr = catalogDb.getMediaDetailWithSourcesJson(mediaId)
                val detailObj = JSONObject(detailJsonStr)
                val detailTmdb = detailObj.optInt("tmdb_id", 0)
                if (detailTmdb > 0) {
                    resolvedTmdbId = detailTmdb
                }
                val rawType = detailObj.optString("media_type", resolvedMediaType).trim().lowercase()
                resolvedMediaType = if (rawType == "tv" || rawType == "series" || requestedSeason > 0 || requestedEpisode > 0) "tv" else "movie"
                detailObj.optJSONObject("meta")?.let { metaObj ->
                    resolvedCatalogMetaJson = metaObj.toString()
                } ?: run {
                    val title = detailObj.optString("title", "").trim()
                    if (resolvedTmdbId > 0) {
                        resolvedCatalogMetaJson = JSONObject().apply {
                            put("schema_version", 1)
                            put("media_id", mediaId)
                            put("tmdb_id", resolvedTmdbId)
                            put("media_type", resolvedMediaType)
                            if (title.isNotEmpty()) put("title", title)
                        }.toString()
                    }
                }

                val localEpisodeRowsArr = detailObj.optJSONArray("episodes_sources")
                    ?: detailObj.optJSONArray("sources")
                    ?: JSONArray()
                if (localEpisodeRowsArr.length() > 0) {
                    absorbFromEpisodeRows(localEpisodeRowsArr, enforceSeasonEpisodeMatch = true)
                    if (legacyChunks.isEmpty() && requestedSeason == 0 && requestedEpisode == 0) {
                        absorbFromEpisodeRows(localEpisodeRowsArr, enforceSeasonEpisodeMatch = false)
                    }
                }

                // If no matching episodes_sources are cached locally in catalogDb, fetch GET /api/media/$mediaId/sources?season=$s&episode=$e from Worker and decrypt!
                if (legacyChunks.isEmpty()) {
                    val remoteRows = fetchAndDecryptRemoteSourcesForModeB(
                        mediaId = mediaId,
                        season = resolvedSeason,
                        episode = resolvedEpisode
                    )
                    if (remoteRows.length() > 0) {
                        absorbFromEpisodeRows(remoteRows, enforceSeasonEpisodeMatch = false)
                    }
                }
            }

            if (legacyChunks.isEmpty() &&
                fallbackSourceChatId < 0L &&
                fallbackSourceChatId.toString().startsWith("-100") &&
                fallbackSourceBotApiMessageId > 0L
            ) {
                if (resolvedTotalSize <= 0L) {
                    val resolvedFile = TelePortApplication.tdLibManager(this).resolveChunkDirectFromSourceChannel(
                        sourceChatId = fallbackSourceChatId,
                        botApiMsgId = fallbackSourceBotApiMessageId
                    ).file
                    val realSize = if (resolvedFile.size > 0L) resolvedFile.size else resolvedFile.expectedSize
                    if (realSize > 0L) {
                        resolvedTotalSize = realSize
                    }
                }
                legacyChunks.add(
                    TdLibSinglePassUploader.UnencryptedTelegramSourceChunk(
                        uri = "tg://$fallbackSourceChatId/$fallbackSourceBotApiMessageId",
                        channelId = fallbackSourceChatId,
                        botApiMsgId = fallbackSourceBotApiMessageId,
                        size = resolvedTotalSize,
                        offset = 0L
                    )
                )
            }

            // Ensure every legacy chunk has a real positive size (resolve via TDLib if size <= 0L)
            if (legacyChunks.any { it.size <= 0L }) {
                var runningOffset = 0L
                for (idx in legacyChunks.indices) {
                    val chunk = legacyChunks[idx]
                    val resolvedChunkSize = if (chunk.size > 0L) {
                        chunk.size
                    } else {
                        val f = TelePortApplication.tdLibManager(this).resolveChunkDirectFromSourceChannel(
                            sourceChatId = chunk.channelId,
                            botApiMsgId = chunk.botApiMsgId
                        ).file
                        if (f.size > 0L) f.size else f.expectedSize
                    }
                    legacyChunks[idx] = chunk.copy(size = resolvedChunkSize, offset = runningOffset)
                    runningOffset += resolvedChunkSize.coerceAtLeast(0L)
                }
            }

            if (legacyChunks.isEmpty()) {
                return JSONObject().put("ok", false).put("error", "Keine unverschlüsselten Quell-Chunks für Modus B gefunden.")
            }
            if (resolvedTmdbId <= 0) {
                resolvedTmdbId = mediaId.filter { it.isDigit() }.toIntOrNull() ?: 1
            }
            if (resolvedTotalSize <= 0L) {
                resolvedTotalSize = legacyChunks.sumOf { it.size }
            }
            if (resolvedTotalSize <= 0L) {
                return JSONObject().put("ok", false).put("error", "Dateigröße der Quell-Chunks konnte über TDLib nicht ermittelt werden.")
            }

            val jobId = "mirror_${resolvedMediaType}_${resolvedTmdbId}_s${resolvedSeason}e${resolvedEpisode}_${System.currentTimeMillis()}"
            val wifiOnly = wifiOnlyOverride ?: TdLibUploadWorker.isWifiOnlyRequired(this)
            val uploadSpec = TdLibSinglePassUploader.UploadJobSpec(
                jobId = jobId,
                sourceMode = TdLibSinglePassUploader.SourceMode.MODE_B_TELEGRAM_MIRROR,
                safUri = null,
                targetChannelId = targetChannelId,
                mediaId = mediaId,
                tmdbId = resolvedTmdbId,
                mediaType = resolvedMediaType,
                season = resolvedSeason,
                episode = resolvedEpisode,
                origMimeType = resolvedOrigMimeType,
                resolution = resolvedResolution,
                hdr = resolvedHdr,
                codec = resolvedCodec,
                languages = resolvedLanguages,
                zone = resolvedZone,
                accountSlot = resolvedAccountSlot,
                dcId = resolvedDcId,
                targetReplicas = resolvedTargetReplicas,
                catalogMetaPlainJson = resolvedCatalogMetaJson,
                existingSourcesArrayPlainJson = resolvedExistingSourcesJson,
                legacySourceIdForMirror = resolvedLegacySourceId,
                legacySourceChunks = legacyChunks,
                legacyTotalSize = resolvedTotalSize,
                maxRateKbps = TdLibUploadWorker.getUploadRateLimitKbps(this)
            )
            TdLibUploadWorker.enqueueUploadJob(
                context = this,
                spec = uploadSpec,
                requireUnmeteredWifiOverride = wifiOnly
            )
            JSONObject()
                .put("ok", true)
                .put("job_id", jobId)
                .put("chunks_count", legacyChunks.size)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Modus B Start fehlgeschlagen")
        }
    }

    private fun requestPostNotificationsPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        val prefs = getSharedPreferences(PREFS_TDLIB_STATE, Context.MODE_PRIVATE)
        if (prefs.getBoolean(PREF_NOTIF_PERM_REQUESTED, false)) return
        prefs.edit().putBoolean(PREF_NOTIF_PERM_REQUESTED, true).apply()
        mainHandler.post {
            if (isFinishing || isDestroyed) return@post
            try {
                requestPermissions(
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQUEST_CODE_POST_NOTIFICATIONS
                )
            } catch (_e: Exception) {
            }
        }
    }

    private enum class CheckpointResumeResult {
        RESUMED,
        NOT_FOUND_OR_INVALID,
        CLOCK_NOT_SYNCED
    }

    private fun resumeUploadCheckpointById(jobId: String): CheckpointResumeResult {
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

    private fun openSafeExternalIntent(url: String, isTelegram: Boolean = false, isOtpAuth: Boolean = false) {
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
    private fun launchNativePlayerWithPayload(jsonPayload: String) {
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
    private suspend fun resolveNativePlaybackSourcesPayload(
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

    private fun configureResponsiveDialogWindow(dialog: AlertDialog) {
        val win = dialog.window ?: return
        win.setBackgroundDrawableResource(android.R.color.transparent)
        val screenW = resources.displayMetrics.widthPixels
        val targetW = if (isTvPlatform()) {
            minOf(dp(660), (screenW * 0.92f).toInt())
        } else {
            (screenW * 0.96f).toInt()
        }
        win.setLayout(targetW.coerceAtLeast(dp(280)), ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    private fun createCinemaButton(label: String, primary: Boolean, onClick: () -> Unit): Button {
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

    private fun spaceView(widthPx: Int, heightPx: Int = 1): View {
        return View(this).apply {
            layoutParams = LinearLayout.LayoutParams(widthPx, heightPx)
        }
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val isBackHardwareKey =
            code == KeyEvent.KEYCODE_BACK ||
                code == KeyEvent.KEYCODE_ESCAPE ||
                code == KeyEvent.KEYCODE_BUTTON_B

        val anyNativeOverlayOpen =
            setupOverlay.visibility == View.VISIBLE ||
                errorOverlay.visibility == View.VISIBLE ||
                (::pairingOverlay.isInitialized && pairingOverlay.visibility == View.VISIBLE)

        if (isBackHardwareKey && !anyNativeOverlayOpen) {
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

    private fun dispatchJsMediaKey(keyName: String) {
        val safeKey = keyName.replace(Regex("[^A-Za-z0-9]"), "")
        if (safeKey.isEmpty()) return
        evaluateJsOnTrustedOrigin(
            "window.dispatchEvent(new KeyboardEvent('keydown',{key:'$safeKey',bubbles:true}));"
        )
    }

    private fun handleNativeBackPress() {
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
        if (setupOverlay.visibility == View.VISIBLE) {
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
                webView.requestFocus()
                return
            }
            if (configuredServerOrigin != null) {
                stopLanQrSetupServer()
                setupOverlay.visibility = View.GONE
                updateStatusBarVisibility()
                webView.requestFocus()
                return
            }
            finish()
            return
        }
        if (errorOverlay.visibility == View.VISIBLE) {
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
            if (webView.canGoBack()) {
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
        webView.onPause()
        webView.pauseTimers()
    }

    override fun onResume() {
        super.onResume()
        refreshStatusBarPills()
        registerShakeDetectorIfMobile()
        if (cachedPairedKeyringState == null && ::keystoreVault.isInitialized && !keystoreVault.isClockSyncedForKeystore()) {
            scheduleClockSyncBootstrapRetry()
        }
        webView.resumeTimers()
        webView.onResume()
        if (setupOverlay.visibility == View.VISIBLE && !isInitialSyncOverlayVisible && lanQrSetupServer == null) {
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
        jsKeepScreenOnRequested = false
        exitCustomVideoFullscreen()
        try {
            rootContainer.removeView(webView)
            webView.stopLoading()
            webView.removeJavascriptInterface("TelePortNative")
            webView.destroy()
        } catch (_e: Exception) {}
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
        fun setStatusBarVisible(visible: Boolean) {
            if (!isTrustedBridgeOrigin()) return
            mainHandler.post {
                statusBarUserHidden = !visible
                updateStatusBarVisibility()
            }
        }
    }
}
