package com.teleport.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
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
import kotlin.math.sqrt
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
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : Activity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var setupOverlay: ScrollView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorMessageText: TextView
    private lateinit var errorRetryHintText: TextView
    private lateinit var errorRetryBtn: Button

    private var customVideoView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var platformName: String = "Mobile"
    private var configuredServerOrigin: String? = null
    @Volatile
    private var currentWebViewOrigin: String? = null

    private var lanQrSetupServer: LanQrSetupServer? = null
    private var lastBackPressAt: Long = 0L
    private var lastNativeBackTriggerAt: Long = 0L
    private var backInvokedCallback: OnBackInvokedCallback? = null
    private var mainFrameHadError: Boolean = false
    private var sysMarginLeft: Int = 0
    private var sysMarginTop: Int = 0
    private var sysMarginRight: Int = 0
    private var sysMarginBottom: Int = 0
    private var jsKeepScreenOnRequested: Boolean = false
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
            if (configuredServerOrigin == null || currentWebViewOrigin != configuredServerOrigin) return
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
                    if (isFinishing || isDestroyed || customVideoView != null || !::webView.isInitialized) return@post
                    try {
                        webView.evaluateJavascript(
                            "if(typeof window.__tpOnNativeShake==='function'){window.__tpOnNativeShake();}",
                            null
                        )
                    } catch (_e: Exception) {}
                }
            }
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    private fun isTvPlatform(): Boolean {
        return platformName.equals("AndroidTV", ignoreCase = true) ||
            platformName.equals("FireTV", ignoreCase = true)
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
        platformName = ServerConfigStore.detectDevicePlatform(this)

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            isFocusable = true
            isFocusableInTouchMode = true
        }
        configureWebView(webView)

        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        errorOverlay = buildErrorOverlay()
        setupOverlay = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#060A14"))
            isFillViewport = true
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        rootContainer.addView(webView)
        rootContainer.addView(fullscreenContainer)
        rootContainer.addView(errorOverlay)
        rootContainer.addView(setupOverlay)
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
            val wvLp = webView.layoutParams as? FrameLayout.LayoutParams
            if (wvLp != null) {
                wvLp.setMargins(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
                webView.layoutParams = wvLp
            }
            setupOverlay.setPadding(sysMarginLeft, sysMarginTop, sysMarginRight, sysMarginBottom)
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

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val callback = OnBackInvokedCallback { handleNativeBackPress() }
            backInvokedCallback = callback
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                callback
            )
        }

        val savedUrl = ServerConfigStore.getActiveUrl(this)
        if (savedUrl != null) {
            loadTelePortUrl(savedUrl)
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
        cookieManager.setAcceptThirdPartyCookies(wv, true)

        wv.addJavascriptInterface(TelePortNativeBridge(), "TelePortNative")
        wv.setDownloadListener { downloadUrl, _, _, _, _ ->
            val target = (downloadUrl ?: "").trim()
            if (target.startsWith("https://", ignoreCase = true)) {
                openSafeExternalIntent(target)
            }
        }

        wv.webViewClient = object : WebViewClient() {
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

                // Eigene Worker-Origin bleibt immer in der WebView
                if (scheme == "https" && configuredServerOrigin != null && reqOrigin == configuredServerOrigin) {
                    return false
                }

                // Telegram-Login-Widget / YouTube-Embed-Navigationen in Subframes nicht abwürgen
                if (request.isForMainFrame == false && scheme == "https") {
                    return false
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
                    mainFrameHadError = true
                    val desc = error?.description?.toString() ?: "Verbindung fehlgeschlagen"
                    showErrorOverlay("TelePort konnte nicht geladen werden:\n$desc", allowAutoRetry = true)
                }
            }

            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame == true) {
                    val code = errorResponse?.statusCode ?: 0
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
                webView.visibility = View.GONE
                updateKeepScreenOnFlag()
                hideSystemBarsForVideo(true)
            }

            override fun onHideCustomView() {
                exitCustomVideoFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                // Kamera/Mikrofon werden nicht benötigt und strikt verweigert (WebRTC DataChannel braucht keine Medienrechte)
                request?.deny()
            }
        }
    }

    private fun updateKeepScreenOnFlag() {
        val shouldKeepOn = (customVideoView != null) || jsKeepScreenOnRequested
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
        webView.visibility = View.VISIBLE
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

    private fun loadTelePortUrl(httpsUrl: String) {
        stopLanQrSetupServer()
        autoRetryAttemptCount = 0
        lastErrorAllowAutoRetry = false
        cancelScheduledAutoRetry()
        configuredServerOrigin = ServerConfigStore.extractOrigin(httpsUrl)
        setupOverlay.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.loadUrl(httpsUrl)
        webView.requestFocus()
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

            if (!lastUrl.isNullOrBlank()) {
                configuredServerOrigin = savedOrigin ?: ServerConfigStore.extractOrigin(lastUrl)
                freshWebView.loadUrl(lastUrl)
                freshWebView.requestFocus()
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
        val currentHttps = try {
            webView.url?.takeIf { url ->
                url.startsWith("https://", ignoreCase = true) &&
                    (configuredServerOrigin.isNullOrBlank() ||
                        ServerConfigStore.extractOrigin(url) == configuredServerOrigin)
            }
        } catch (_e: Exception) {
            null
        }
        if (!currentHttps.isNullOrBlank()) {
            webView.reload()
        } else {
            val fallbackUrl = ServerConfigStore.getActiveUrl(this) ?: configuredServerOrigin
            if (!fallbackUrl.isNullOrBlank()) {
                webView.loadUrl(fallbackUrl)
            } else {
                showServerSetupScreen(canCancel = false)
                return
            }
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

    private fun showErrorOverlay(message: String, allowAutoRetry: Boolean = false) {
        mainHandler.post {
            if (isFinishing || isDestroyed) return@post
            lastErrorAllowAutoRetry = allowAutoRetry
            errorMessageText.text = message
            errorOverlay.visibility = View.VISIBLE
            errorRetryBtn.requestFocus()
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
            reloadOrLoadActiveUrl()
        }
        val changeUrlBtn = createCinemaButton("Server-URL ändern", primary = false) {
            cancelScheduledAutoRetry()
            errorOverlay.visibility = View.GONE
            showServerSetupScreen(canCancel = configuredServerOrigin != null)
        }
        val clearCacheBtn = createCinemaButton("Cache leeren", primary = false) {
            autoRetryAttemptCount = 0
            cancelScheduledAutoRetry()
            webView.clearCache(true)
            Toast.makeText(this, "WebView-Cache geleert", Toast.LENGTH_SHORT).show()
            errorOverlay.visibility = View.GONE
            reloadOrLoadActiveUrl()
        }
        if (isTv) {
            btnRow.addView(errorRetryBtn)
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
            btnRow.addView(changeUrlBtn, mobileBtnLp(dp(10)))
            btnRow.addView(clearCacheBtn, mobileBtnLp(dp(10)))
        }

        box.addView(title)
        box.addView(errorMessageText)
        box.addView(errorRetryHintText)
        box.addView(btnRow)
        return box
    }

    private fun showServerSetupScreen(canCancel: Boolean) {
        stopLanQrSetupServer()
        cancelScheduledAutoRetry()
        errorOverlay.visibility = View.GONE
        setupOverlay.removeAllViews()

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(28), dp(24), dp(36))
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
            setPadding(dp(22), dp(22), dp(22), dp(22))
            layoutParams = LinearLayout.LayoutParams(
                if (ServerConfigStore.isTvPlatform(platformName)) dp(700) else LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val heading = TextView(this).apply {
            text = "TelePort verbinden"
            setTextColor(Color.WHITE)
            textSize = 24f
            typeface = Typeface.DEFAULT_BOLD
        }
        val sub = TextView(this).apply {
            val devLabel = when (platformName) {
                "FireTV" -> "Amazon Fire TV"
                "AndroidTV" -> "Android TV"
                else -> "Android Smartphone"
            }
            text = "$devLabel · v${BuildConfig.VERSION_NAME} · Gib deine Cloudflare-Worker-URL ein oder sende sie per QR-Code vom Handy."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 14f
            setPadding(0, dp(6), 0, dp(16))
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
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#475569"))
            }
        }

        val feedbackText = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 13.5f
            setPadding(0, dp(8), 0, dp(10))
        }

        lateinit var connectBtn: Button
        fun triggerConnect(rawUrl: String) {
            if (!connectBtn.isEnabled) return
            val normalized = ServerConfigStore.normalizeAndValidateHttpsUrl(rawUrl)
            if (normalized == null) {
                feedbackText.setTextColor(Color.parseColor("#F87171"))
                feedbackText.text = "Bitte eine gültige HTTPS-URL eingeben (z. B. https://dein-worker.workers.dev)."
                return
            }
            connectBtn.isEnabled = false
            feedbackText.setTextColor(Color.parseColor("#38BDF8"))
            feedbackText.text = "Prüfe HTTPS-Verbindung zu $normalized …"
            Thread {
                val (ok, msg) = ServerConfigStore.testServerReachability(normalized)
                mainHandler.post {
                    if (isFinishing || isDestroyed || setupOverlay.visibility != View.VISIBLE) return@post
                    connectBtn.isEnabled = true
                    if (ok) {
                        ServerConfigStore.saveActiveUrl(this@MainActivity, normalized)
                        Toast.makeText(this@MainActivity, "Verbunden!", Toast.LENGTH_SHORT).show()
                        loadTelePortUrl(normalized)
                    } else {
                        feedbackText.setTextColor(Color.parseColor("#F87171"))
                        feedbackText.text = "Verbindung fehlgeschlagen: $msg"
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
                triggerConnect(urlInput.text.toString())
                true
            } else {
                false
            }
        }

        connectBtn = createCinemaButton("Verbinden & Speichern", primary = true) {
            triggerConnect(urlInput.text.toString())
        }

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.START
        }
        actionRow.addView(connectBtn)

        if (canCancel) {
            actionRow.addView(spaceView(dp(10)))
            actionRow.addView(createCinemaButton("Abbrechen", primary = false) {
                stopLanQrSetupServer()
                setupOverlay.visibility = View.GONE
                webView.requestFocus()
            })
        }

        card.addView(heading)
        card.addView(sub)
        card.addView(urlInput)
        card.addView(feedbackText)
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
                    triggerConnect(recentUrl)
                }
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(6) }
                card.addView(recBtn, lp)
            }
        }

        // Lokaler WLAN-QR-Code zum Senden der URL vom Handy (0 Worker-Last!)
        val onQrUrlReceived: (String) -> Unit = { receivedUrl ->
            mainHandler.post {
                if (isFinishing || isDestroyed || setupOverlay.visibility != View.VISIBLE) return@post
                if (!connectBtn.isEnabled) return@post
                urlInput.setText(receivedUrl)
                Toast.makeText(this@MainActivity, "Server-URL vom Handy empfangen!", Toast.LENGTH_SHORT).show()
                triggerConnect(receivedUrl)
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
        if (ServerConfigStore.isTvPlatform(platformName)) {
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

    private fun openNativeOptionsDialog() {
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).create()

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(20), dp(18), dp(20), dp(18))
        }

        val titleView = TextView(this).apply {
            text = "TelePort App-Optionen"
            setTextColor(Color.WHITE)
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
        }
        val subtitleView = TextView(this).apply {
            text = "v${BuildConfig.VERSION_NAME} · $platformName · ${configuredServerOrigin ?: "Kein Server"}"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12.5f
            setPadding(0, dp(4), 0, dp(14))
        }
        container.addView(titleView)
        container.addView(subtitleView)

        val btnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }

        val setupBtn = createCinemaButton("Server-URL ändern / QR-Setup", primary = true) {
            dialog.dismiss()
            showServerSetupScreen(canCancel = configuredServerOrigin != null)
        }
        val reloadBtn = createCinemaButton("Seite neu laden", primary = false) {
            dialog.dismiss()
            reloadOrLoadActiveUrl()
        }
        val cacheBtn = createCinemaButton("WebView-Cache leeren", primary = false) {
            dialog.dismiss()
            webView.clearCache(true)
            Toast.makeText(this, "Cache geleert", Toast.LENGTH_SHORT).show()
            reloadOrLoadActiveUrl()
        }
        val closeBtn = createCinemaButton("Schließen", primary = false) {
            dialog.dismiss()
        }

        container.addView(setupBtn, btnLp(0))
        container.addView(reloadBtn, btnLp(dp(8)))
        container.addView(cacheBtn, btnLp(dp(8)))
        container.addView(closeBtn, btnLp(dp(12)))

        dialog.setView(container)
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        dialog.show()
        setupBtn.requestFocus()
    }

    private fun openSafeExternalIntent(url: String, isTelegram: Boolean = false, isOtpAuth: Boolean = false) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (_e: Exception) {
            val msg = when {
                isOtpAuth -> "Keine Authenticator-App gefunden. Nutze stattdessen den manuellen Setup-Schlüssel."
                isTelegram && ServerConfigStore.isTvPlatform(platformName) ->
                    "Telegram ist auf diesem Fernseher nicht installiert. Nutze den 6-stelligen TV-Code über dein Handy."
                else -> "Keine passende App zum Öffnen dieses Links gefunden."
            }
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
        }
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
            setPadding(dp(16), dp(10), dp(16), dp(10))
            isFocusable = true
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

        if (isBackHardwareKey && setupOverlay.visibility != View.VISIBLE && errorOverlay.visibility != View.VISIBLE) {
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
            if (setupOverlay.visibility != View.VISIBLE && errorOverlay.visibility != View.VISIBLE) {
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
        val safeKey = keyName.replace("'", "")
        webView.evaluateJavascript(
            "window.dispatchEvent(new KeyboardEvent('keydown',{key:'$safeKey',bubbles:true}));",
            null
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
        if (setupOverlay.visibility == View.VISIBLE) {
            if (configuredServerOrigin != null) {
                stopLanQrSetupServer()
                setupOverlay.visibility = View.GONE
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
        // Zuerst geöffnete In-App-Overlays (Trailer, Detailansicht, Lightbox, Sidebar, Scroll-Position) schließen
        webView.evaluateJavascript("(typeof window.handleTelePortNativeBack==='function'?window.handleTelePortNativeBack():false)") { result ->
            if (isFinishing || isDestroyed) return@evaluateJavascript
            val handled = result?.trim()?.trim('"') == "true"
            if (handled) return@evaluateJavascript
            if (webView.canGoBack()) {
                webView.goBack()
                return@evaluateJavascript
            }
            val now = System.currentTimeMillis()
            if (now - lastBackPressAt < 2000L) {
                finish()
            } else {
                lastBackPressAt = now
                Toast.makeText(this, "Zum Beenden erneut Zurück drücken", Toast.LENGTH_SHORT).show()
            }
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
        registerShakeDetectorIfMobile()
        webView.resumeTimers()
        webView.onResume()
        if (setupOverlay.visibility == View.VISIBLE && lanQrSetupServer == null) {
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
            } catch (_e: Exception) {}
        }
    }

    override fun onDestroy() {
        unregisterShakeDetector()
        cancelScheduledAutoRetry()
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

        @JavascriptInterface
        fun openServerSettings() {
            if (configuredServerOrigin == null || currentWebViewOrigin != configuredServerOrigin) return
            mainHandler.post { openNativeOptionsDialog() }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            if (configuredServerOrigin == null || currentWebViewOrigin != configuredServerOrigin) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                jsKeepScreenOnRequested = enabled
                updateKeepScreenOnFlag()
            }
        }

        @JavascriptInterface
        fun triggerHaptic(style: String?) {
            if (configuredServerOrigin == null || currentWebViewOrigin != configuredServerOrigin) return
            mainHandler.post { triggerNativeHaptic(style) }
        }

        @JavascriptInterface
        fun openExternalUrl(rawUrl: String?) {
            if (configuredServerOrigin == null || currentWebViewOrigin != configuredServerOrigin) return
            val target = (rawUrl ?: "").trim()
            val isOtpAuth = target.startsWith("otpauth://", ignoreCase = true)
            if (!target.startsWith("https://", ignoreCase = true) && !target.startsWith("tg://", ignoreCase = true) && !isOtpAuth) {
                return
            }
            val parsedHost = try { (Uri.parse(target).host ?: "").lowercase() } catch (_e: Exception) { "" }
            val isTg = target.startsWith("tg://", ignoreCase = true) || parsedHost == "t.me" || parsedHost.endsWith(".t.me")
            mainHandler.post { openSafeExternalIntent(target, isTelegram = isTg, isOtpAuth = isOtpAuth) }
        }
    }
}
