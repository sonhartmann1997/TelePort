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
import android.widget.CheckBox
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

internal fun MainActivity.buildOnboardingThreeStepHeader(activeStep: Int): LinearLayout {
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

internal fun MainActivity.hidePairingOverlay() {
    pairingPollJob?.cancel()
    pairingPollJob = null
    if (isPairingOverlayInitialized()) {
        pairingOverlay.removeAllViews()
        setNativeOverlayVisibility(pairingOverlay, false)
    }
    updateSensitiveOverlayFlagSecure()
    updateKeepScreenOnFlag()
    updateStatusBarVisibility()
    if (!isSetupOverlayInitialized() || setupOverlay.visibility != View.VISIBLE) {
        restoreFocusAfterNativeOverlay()
    }
}

/**
 * Central plain-German dialog router for critical onboarding/pairing/sync errors:
 * - `TOFU_ADMIN_KEY_MISMATCH`: displays both 8-char fingerprints + 2-step reset
 * - `BOOTSTRAP_ALREADY_COMPLETED`: explains existing primary device & routes to QR/SAS pairing
 * - `D1_DAILY_WRITE_LIMIT_EXCEEDED`: explains 01:00 MEZ reset & offline fallback
 */
internal fun MainActivity.handleOnboardingTranslatedError(
    translated: TeleportErrorTranslator.TranslatedError,
    preferredOrigin: String? = null,
    onAfterTofuReset: (() -> Unit)? = null
): Boolean {
    return when (translated.errorCode) {
        TeleportErrorTranslator.CODE_TOFU_ADMIN_KEY_MISMATCH -> {
            showTofuAdminKeyMismatchDialog(
                pinnedFingerprint8 = translated.pinnedFingerprint8,
                serverFingerprint8 = translated.serverFingerprint8,
                onResetCompleted = onAfterTofuReset
            )
            true
        }
        TeleportErrorTranslator.CODE_BOOTSTRAP_ALREADY_COMPLETED -> {
            showBootstrapAlreadyCompletedDialog(preferredOrigin = preferredOrigin)
            true
        }
        TeleportErrorTranslator.CODE_BOOTSTRAP_INVITE_KEY_REQUIRED -> {
            val targetOrigin = preferredOrigin ?: configuredServerOrigin
            if (!targetOrigin.isNullOrBlank()) {
                showNativeTvLivePairingOverlay(
                    origin = targetOrigin,
                    autoAdvanceToTdlibQr = true,
                    autoAdvanceToInitialSync = true
                )
            } else {
                showServerSetupScreen(canCancel = configuredServerOrigin != null)
            }
            true
        }
        TeleportErrorTranslator.CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED -> {
            showD1WriteLimitExceededDialog()
            true
        }
        else -> false
    }
}

/**
 * Plain-German Fire-TV & Mobile 2-Step TOFU Admin Key Mismatch Dialog.
 * Displays BOTH 8-character fingerprints (locally pinned vs. incoming server key) in high-contrast
 * Monospace and requires an explicit 2-step confirmation before resetting the local TOFU pin off-main-thread.
 */
internal fun MainActivity.showTofuAdminKeyMismatchDialog(
    pinnedFingerprint8: String?,
    serverFingerprint8: String?,
    onResetCompleted: (() -> Unit)? = null
) {
    if (isFinishing || isDestroyed) return
    var suppressFocusRestoreOnDismiss = false
    val dialog = createStandardTvDialog(
        shouldRestoreFocusOnDismiss = { !suppressFocusRestoreOnDismiss }
    )
    val isTv = isTvPlatform()
    val scroll = ScrollView(this).apply { isFillViewport = true }
    val container = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#0F172A"))
            cornerRadius = dp(16).toFloat()
            setStroke(dp(2), Color.parseColor("#EF4444"))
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
        text = "⚠️ Server-Admin-Schlüssel geändert (TOFU)"
        setTextColor(Color.parseColor("#FCA5A5"))
        textSize = if (isTv) 21f else 19f
        typeface = Typeface.DEFAULT_BOLD
    }
    val descView = TextView(this).apply {
        text = "Der kryptografische Admin-Schlüssel dieses Servers stimmt nicht mehr mit dem lokal gespeicherten Sicherheits-Pin überein. Das passiert bei einem bewussten Server-Wechsel oder bei einer Manipulation. Vergleiche beide 8-stelligen Fingerprints sorgfältig:"
        setTextColor(Color.parseColor("#E2E8F0"))
        textSize = if (isTv) 15f else 14f
        setPadding(0, dp(10), 0, dp(12))
    }

    val fpCard = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#060A14"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(1), Color.parseColor("#7F1D1D"))
        }
        setPadding(dp(14), dp(12), dp(14), dp(12))
    }
    val pinnedSafe = pinnedFingerprint8?.trim()?.ifEmpty { "—" } ?: "—"
    val serverSafe = serverFingerprint8?.trim()?.ifEmpty { "—" } ?: "—"
    val pinnedRow = TextView(this).apply {
        text = "Lokal gespeichert (Alt):   $pinnedSafe…"
        setTextColor(Color.parseColor("#FBBF24"))
        textSize = if (isTv) 17f else 15.5f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    }
    val serverRow = TextView(this).apply {
        text = "Neuer Server (Empfangen): $serverSafe…"
        setTextColor(Color.parseColor("#38BDF8"))
        textSize = if (isTv) 17f else 15.5f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        setPadding(0, dp(8), 0, 0)
    }
    fpCard.addView(pinnedRow)
    fpCard.addView(serverRow)

    val step1Box = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = btnLp(dp(14))
    }
    val step2Box = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        visibility = View.GONE
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#2A1215"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(2), Color.parseColor("#F87171"))
        }
        setPadding(dp(14), dp(12), dp(14), dp(12))
        layoutParams = btnLp(dp(14))
    }

    val step2Warn = TextView(this).apply {
        text = "Bestätigung erforderlich (Schritt 2 von 2):\nDer gespeicherte TOFU-Pin, die aktive Sitzung und lokale Schlüssel werden sauber entfernt, damit du dieses Gerät mit dem neuen Server neu koppeln kannst."
        setTextColor(Color.parseColor("#FECACA"))
        textSize = if (isTv) 14.5f else 13.5f
        setPadding(0, 0, 0, dp(10))
    }

    val step2ConfirmBtn = createCinemaButton("Ja, TOFU-Pin endgültig zurücksetzen (Schritt 2/2)", primary = true) {
        // Executed inside click below after disabling button
    }
    val step2BackBtn = createCinemaButton("← Zurück (Nicht zurücksetzen)", primary = false) {
        step2Box.visibility = View.GONE
        step1Box.visibility = View.VISIBLE
        step1Box.getChildAt(step1Box.childCount - 1)?.requestFocus()
    }
    step2ConfirmBtn.setOnClickListener {
        step2ConfirmBtn.isEnabled = false
        step2BackBtn.isEnabled = false
        step2ConfirmBtn.text = "Setze lokalen TOFU-Pin zurück …"
        activityScope.launch {
            val resetResult = withContext(Dispatchers.IO) {
                runCatching {
                    keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true)
                    keystoreVault.resetTofuPinForServerSwitch()
                }
            }
            if (isFinishing || isDestroyed) return@launch
            resetResult.onSuccess {
                cachedPairedKeyringState = false
                notifyWebViewNativeStatusChanged()
                if (onResetCompleted != null) {
                    suppressFocusRestoreOnDismiss = true
                }
                dialog.dismiss()
                Toast.makeText(
                    this@showTofuAdminKeyMismatchDialog,
                    "TOFU-Pin zurückgesetzt ✓ – du kannst dich jetzt neu verbinden.",
                    Toast.LENGTH_LONG
                ).show()
                onResetCompleted?.invoke()
            }.onFailure { err ->
                step2ConfirmBtn.isEnabled = true
                step2BackBtn.isEnabled = true
                step2ConfirmBtn.text = "Ja, TOFU-Pin endgültig zurücksetzen (Schritt 2/2)"
                val tr = TeleportErrorTranslator.translateThrowable(err)
                Toast.makeText(this@showTofuAdminKeyMismatchDialog, tr.userMessage, Toast.LENGTH_LONG).show()
            }
        }
    }
    step2Box.addView(step2Warn)
    step2Box.addView(step2ConfirmBtn, btnLp(0))
    step2Box.addView(step2BackBtn, btnLp(dp(8)))
    chainVerticalFocusOrder(listOf(step2ConfirmBtn, step2BackBtn))

    val step1ResetBtn = createCinemaButton("Alten lokalen TOFU-Pin zurücksetzen (Schritt 1/2)", primary = true) {
        step1Box.visibility = View.GONE
        step2Box.visibility = View.VISIBLE
        step2ConfirmBtn.requestFocus()
    }
    val step1ServerBtn = createCinemaButton("Server-URL prüfen / ändern", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showServerSetupScreen(canCancel = configuredServerOrigin != null)
    }
    val step1CancelBtn = createCinemaButton("Abbrechen (Pin behalten)", primary = false) {
        dialog.dismiss()
    }
    step1Box.addView(step1ResetBtn, btnLp(0))
    step1Box.addView(step1ServerBtn, btnLp(dp(8)))
    step1Box.addView(step1CancelBtn, btnLp(dp(8)))
    chainVerticalFocusOrder(listOf(step1ResetBtn, step1ServerBtn, step1CancelBtn))

    container.addView(titleView)
    container.addView(descView)
    container.addView(fpCard)
    container.addView(step1Box)
    container.addView(step2Box)

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = step1CancelBtn)
}

internal fun MainActivity.showBootstrapAlreadyCompletedDialog(preferredOrigin: String? = null) {
    if (isFinishing || isDestroyed) return
    var suppressFocusRestoreOnDismiss = false
    val dialog = createStandardTvDialog(
        shouldRestoreFocusOnDismiss = { !suppressFocusRestoreOnDismiss }
    )
    val isTv = isTvPlatform()
    val scroll = ScrollView(this).apply { isFillViewport = true }
    val container = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#0F172A"))
            cornerRadius = dp(16).toFloat()
            setStroke(dp(2), Color.parseColor("#38BDF8"))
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
        text = "Erstgerät bereits registriert"
        setTextColor(Color.WHITE)
        textSize = if (isTv) 21f else 19f
        typeface = Typeface.DEFAULT_BOLD
    }
    val msgView = TextView(this).apply {
        text = "${TeleportErrorTranslator.MSG_BOOTSTRAP_ALREADY_COMPLETED}\n\n" +
            "• Zweitgerät / Fire TV: Wähle „Per QR-/SAS-Code koppeln“ und gib dieses Gerät auf deinem Hauptgerät frei.\n" +
            "• Altes Hauptgerät verloren? Verbinde dich per 6-stelligem Live-Code oder lass dir eine neue ★ VIP-Einladung ausstellen."
        setTextColor(Color.parseColor("#E2E8F0"))
        textSize = if (isTv) 15f else 14f
        setPadding(0, dp(10), 0, dp(14))
    }

    val pairBtn = createCinemaButton("Per QR-/SAS-Code mit Hauptgerät koppeln", primary = true) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        if (!preferredOrigin.isNullOrBlank()) {
            configuredServerOrigin = ServerConfigStore.extractOrigin(preferredOrigin) ?: configuredServerOrigin
        }
        showNativeSasPairingOverlay(autoAdvanceToTdlibQr = true, autoAdvanceToInitialSync = true)
    }
    val setupBtn = createCinemaButton("Server-Einstellungen öffnen", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showServerSetupScreen(canCancel = configuredServerOrigin != null)
    }
    val closeBtn = createCinemaButton("Schließen", primary = false) {
        dialog.dismiss()
    }
    chainVerticalFocusOrder(listOf(pairBtn, setupBtn, closeBtn))

    container.addView(titleView)
    container.addView(msgView)
    container.addView(pairBtn, btnLp(0))
    container.addView(setupBtn, btnLp(dp(8)))
    container.addView(closeBtn, btnLp(dp(8)))

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = pairBtn)
}

internal fun MainActivity.showD1WriteLimitExceededDialog() {
    if (isFinishing || isDestroyed) return
    var suppressFocusRestoreOnDismiss = false
    val dialog = createStandardTvDialog(
        shouldRestoreFocusOnDismiss = { !suppressFocusRestoreOnDismiss }
    )
    val isTv = isTvPlatform()
    val scroll = ScrollView(this).apply { isFillViewport = true }
    val container = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#0F172A"))
            cornerRadius = dp(16).toFloat()
            setStroke(dp(2), Color.parseColor("#F59E0B"))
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
        text = "⏳ Cloudflare D1-Tageslimit erreicht"
        setTextColor(Color.parseColor("#FBBF24"))
        textSize = if (isTv) 21f else 19f
        typeface = Typeface.DEFAULT_BOLD
    }
    val msgView = TextView(this).apply {
        text = "${TeleportErrorTranslator.MSG_D1_DAILY_WRITE_LIMIT_EXCEEDED}\n\n" +
            "Schreibende Aktionen (z. B. neue Kopplungen, Fortschritts-Updates oder Sync-Marker) sind ab 01:00 Uhr MEZ automatisch wieder frei. Deine lokale Mediathek und bereits geladene Filme funktionieren ohne Server weiter."
        setTextColor(Color.parseColor("#E2E8F0"))
        textSize = if (isTv) 15f else 14f
        setPadding(0, dp(10), 0, dp(14))
    }

    val offlineBtn = createCinemaButton("Lokale Offline-Bibliothek nutzen", primary = true) {
        dialog.dismiss()
        hidePairingOverlay()
        loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
    }
    val statusBtn = createCinemaButton("System-Status (4-Punkte-Ampel) prüfen", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        openNativeStatusAmpelDialog()
    }
    val closeBtn = createCinemaButton("Schließen", primary = false) {
        dialog.dismiss()
    }
    chainVerticalFocusOrder(listOf(offlineBtn, statusBtn, closeBtn))

    container.addView(titleView)
    container.addView(msgView)
    container.addView(offlineBtn, btnLp(0))
    container.addView(statusBtn, btnLp(dp(8)))
    container.addView(closeBtn, btnLp(dp(8)))

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = offlineBtn)
}

/**
 * Step 2 of the 3-Step First-Start Card:
 * Native 2-Step-SAS-Pairing Overlay (`POST /api/v1/pairing/start` -> `/api/v1/pairing/poll`).
 * Shows a large QR code + pairing code + 5-character SAS comparison code, enables `FLAG_SECURE`
 * while visible, translates Worker/network errors cleanly, and advances to Step 3 (Initial Catalog Sync).
 */
internal fun MainActivity.showNativeSasPairingOverlay(
    autoAdvanceToTdlibQr: Boolean = true,
    autoAdvanceToInitialSync: Boolean = true,
    preferLegacyPhoneQr: Boolean = false
) {
    val origin = configuredServerOrigin
        ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
    if (origin.isNullOrBlank() || origin == TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN) {
        showServerSetupScreen(canCancel = true)
        return
    }
    configuredServerOrigin = origin

    val isTv = ServerConfigStore.isTvPlatform(platformName)
    if (isTv && !preferLegacyPhoneQr) {
        showNativeTvLivePairingOverlay(
            origin = origin,
            autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
            autoAdvanceToInitialSync = autoAdvanceToInitialSync
        )
        return
    }

    rememberFocusBeforeNativeOverlay()
    pairingPollJob?.cancel()
    setNativeOverlayVisibility(setupOverlay, false)
    pairingOverlay.removeAllViews()
    setNativeOverlayVisibility(pairingOverlay, true)
    updateSensitiveOverlayFlagSecure()
    updateKeepScreenOnFlag()
    updateStatusBarVisibility()
    val outer = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(if (isTv) 20 else 16), dp(16), dp(if (isTv) 20 else 16), dp(20))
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
            if (isTv) minOf(dp(780), (resources.displayMetrics.widthPixels * 0.90f).toInt()) else LinearLayout.LayoutParams.MATCH_PARENT,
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
        textSize = if (isTv) 15f else 14f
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
        textSize = if (isTv) 20f else 19f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    }

    val sasLabelView = TextView(this).apply {
        text = "5-stelliger SAS-Vergleichscode:"
        setTextColor(Color.parseColor("#94A3B8"))
        textSize = if (isTv) 14f else 13f
        setPadding(0, dp(10), 0, dp(6))
    }

    val sasBadgeView = TextView(this).apply {
        text = MainActivity.formatSasCodeForDisplay(null)
        setTextColor(Color.WHITE)
        textSize = if (isTv) 36f else 30f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        gravity = Gravity.CENTER
        letterSpacing = 0.08f
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#064E3B"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(3), Color.parseColor("#34D399"))
        }
        setPadding(dp(16), dp(12), dp(16), dp(12))
    }

    val statusHintView = TextView(this).apply {
        text = "Verbinde mit $origin …"
        setTextColor(Color.parseColor("#38BDF8"))
        textSize = if (isTv) 14.5f else 13.5f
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

    val pairingByoBtn = createCinemaButton(
        "Eigene Telegram API-Daten (BYO) eingeben",
        primary = false
    ) {
        showNativeTdlibQrOverlay()
    }.apply {
        val waitingByo = TelePortApplication.tdLibManager(this@showNativeSasPairingOverlay).authUiState.value is TdLibManager.AuthUiState.WaitingForApiCredentials
        visibility = if (waitingByo) View.VISIBLE else View.GONE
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

    var inviteCodeBtnRef: Button? = null
    var liveCodeBtnRef: Button? = null
    if (isTv) {
        btnRow.addView(refreshCodeBtn)
        btnRow.addView(spaceView(dp(10)))
        btnRow.addView(backToStep1Btn)
        btnRow.addView(spaceView(dp(10)))
        btnRow.addView(skipOrCloseBtn)
    } else {
        val liveCodeBtn = createCinemaButton("6-stelligen Live-Code (Setup Studio)", primary = false) {
            showNativeTvLivePairingOverlay(
                origin = origin,
                autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                autoAdvanceToInitialSync = autoAdvanceToInitialSync
            )
        }
        val inviteCodeBtn = createCinemaButton("★ VIP-Zugangscode / Link eingeben", primary = false) {
            showNativeInviteCodeDialog(preferredOrigin = origin)
        }
        liveCodeBtnRef = liveCodeBtn
        inviteCodeBtnRef = inviteCodeBtn
        btnRow.addView(refreshCodeBtn, fullWidthLp(0))
        btnRow.addView(liveCodeBtn, fullWidthLp(dp(10)))
        btnRow.addView(inviteCodeBtn, fullWidthLp(dp(10)))
        btnRow.addView(backToStep1Btn, fullWidthLp(dp(10)))
        btnRow.addView(skipOrCloseBtn, fullWidthLp(dp(10)))
    }
    fun refreshPairingFocusOrder() {
        if (isTv) {
            val rowButtons = listOf(refreshCodeBtn, backToStep1Btn, skipOrCloseBtn)
            chainHorizontalFocusOrder(rowButtons)
            val extraButtons = listOf(pairingBotStartBtn, pairingOfflineBtn, pairingByoBtn)
            chainVerticalFocusOrder(extraButtons + listOf(refreshCodeBtn))
            val lastVisibleExtra = extraButtons.lastOrNull { it.visibility == View.VISIBLE }
            backToStep1Btn.nextFocusUpId = lastVisibleExtra?.id ?: backToStep1Btn.id
            skipOrCloseBtn.nextFocusUpId = lastVisibleExtra?.id ?: skipOrCloseBtn.id
            backToStep1Btn.nextFocusDownId = backToStep1Btn.id
            skipOrCloseBtn.nextFocusDownId = skipOrCloseBtn.id
        } else {
            val order = buildList {
                add(pairingBotStartBtn)
                add(pairingOfflineBtn)
                add(pairingByoBtn)
                add(refreshCodeBtn)
                liveCodeBtnRef?.let { add(it) }
                inviteCodeBtnRef?.let { add(it) }
                add(backToStep1Btn)
                add(skipOrCloseBtn)
            }
            chainVerticalFocusOrder(order)
        }
    }
    refreshPairingFocusOrder()

    card.addView(threeStepHeader)
    card.addView(titleView)
    card.addView(descView)
    card.addView(contentRow)
    card.addView(pairingBotStartBtn, fullWidthLp(dp(12)))
    card.addView(pairingOfflineBtn, fullWidthLp(dp(8)))
    card.addView(pairingByoBtn, fullWidthLp(dp(8)))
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
                        sasBadgeView.text = MainActivity.formatSasCodeForDisplay(pollState.sasCode)
                        statusHintView.setTextColor(Color.parseColor("#34D399"))
                        statusHintView.text = "2. Handy erkannt! Bitte bestätige auf dem Handy, dass der 5-stellige SAS-Code exakt übereinstimmt."
                    }
                    is TeleportAuthClient.PairingPollState.Approved -> {
                        lanP2pDisposed = false
                        cachedPairedKeyringState = true
                        sasBadgeView.text = "✓ GEKOPPELT"
                        statusHintView.setTextColor(Color.parseColor("#34D399"))
                        val byoSuffix = if (pollState.byoCredentialsImported) {
                            "\n✓ Eigene Telegram API-Daten (BYO) verschlüsselt vom Handy übernommen (TV bleibt Leaf 0x01)."
                        } else {
                            ""
                        }
                        statusHintView.text = "Schlüsselbund (Key v${pollState.currentKeyVersion}) entschlüsselt & im Hardware-KeyStore gesichert!$byoSuffix"
                        if (pollState.byoCredentialsImported) {
                            TelePortApplication.tdLibManager(this@showNativeSasPairingOverlay).ensureStartedAsync(origin)
                        }
                        Toast.makeText(
                            this@showNativeSasPairingOverlay,
                            if (pollState.byoCredentialsImported) {
                                "Kopplung & BYO-API-Übertragung erfolgreich! Starte Schritt 3 …"
                            } else {
                                "Kopplung erfolgreich! Starte Schritt 3: Erster Katalog-Sync …"
                            },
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
            refreshPairingFocusOrder()
            val openedDedicatedDialog = handleOnboardingTranslatedError(
                translated = translated,
                preferredOrigin = origin,
                onAfterTofuReset = {
                    showNativeSasPairingOverlay(
                        autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                        autoAdvanceToInitialSync = autoAdvanceToInitialSync
                    )
                }
            )
            if (!openedDedicatedDialog) {
                if (translated.showOpenBotStartButton) {
                    pairingBotStartBtn.requestFocus()
                } else {
                    refreshCodeBtn.requestFocus()
                }
            }
        }
    }
}

/**
 * Fire TV / Android TV 10-Foot Fullscreen Live-Pairing (5% overscan, 3-meter legibility):
 * - Left: 6 giant monospace digits (`482 917`) + 3 large everyday symbols with German words (`☀️ Sonne · 🚲 Fahrrad · 🌲 Baum`)
 * - Right: Large QR code (`220dp`)
 * - Bottom: Single calm sentence + D-Pad focusable controls (TV stays strictly Leaf `0x01`, NEVER stores `user_psk`).
 */
internal fun MainActivity.showConfirmReplaceExistingBrAccountDialog(onConfirm: () -> Unit) {
    val dialog = createStandardTvDialog(
        flagSecure = true,
        configureBuilder = { builder ->
            builder
                .setTitle("Bestehendes Konto ersetzen?")
                .setMessage(
                    "Auf diesem Gerät ist bereits ein aktives TelePort-Konto ohne Telegram eingerichtet. " +
                        "Wenn du fortfährst, wird die Geräte-Identität erneuert und der bisherige lokale Zugang auf diesem Gerät überschrieben."
                )
                .setPositiveButton("Bestehendes Konto ersetzen") { _, _ ->
                    onConfirm()
                }
                .setNegativeButton("Abbrechen", null)
        }
    )
    showStandardTvDialog(dialog, flagSecure = true, applyResponsiveWindow = false)
}

internal fun MainActivity.showNativeTvLivePairingOverlay(
    origin: String,
    autoAdvanceToTdlibQr: Boolean = true,
    autoAdvanceToInitialSync: Boolean = true,
    allowReplaceExistingAccount: Boolean = false
) {
    rememberFocusBeforeNativeOverlay()
    pairingPollJob?.cancel()
    setNativeOverlayVisibility(setupOverlay, false)
    pairingOverlay.removeAllViews()
    setNativeOverlayVisibility(pairingOverlay, true)
    updateSensitiveOverlayFlagSecure()
    updateKeepScreenOnFlag()
    updateStatusBarVisibility()

    val isTv = ServerConfigStore.isTvPlatform(platformName)
    val tvOverscanV = if (isTv) (resources.displayMetrics.heightPixels * 0.05f).toInt().coerceAtLeast(dp(24)) else dp(16)
    val tvOverscanH = if (isTv) (resources.displayMetrics.widthPixels * 0.05f).toInt().coerceAtLeast(dp(28)) else dp(16)
    val outer = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(tvOverscanH, tvOverscanV, tvOverscanH, tvOverscanV)
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )
    }

    val card = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#0F172A"))
            cornerRadius = dp(20).toFloat()
            setStroke(dp(2), Color.parseColor("#38BDF8"))
        }
        setPadding(dp(if (isTv) 28 else 18), dp(22), dp(if (isTv) 28 else 18), dp(22))
        layoutParams = LinearLayout.LayoutParams(
            if (isTv) minOf(dp(860), (resources.displayMetrics.widthPixels * 0.90f).toInt()) else LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
    }

    val threeStepHeader = buildOnboardingThreeStepHeader(activeStep = 2)

    val vipBadgeHeader = TextView(this).apply {
        text = if (isTv) "★ VIP-Kino koppeln" else "★ 6-stellige Freigabe (Setup Studio)"
        setTextColor(Color.parseColor("#FBBF24"))
        textSize = 18f
        typeface = Typeface.DEFAULT_BOLD
        setPadding(0, dp(4), 0, dp(14))
    }

    val splitRow = LinearLayout(this).apply {
        orientation = if (isTv) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#060A14"))
            cornerRadius = dp(16).toFloat()
            setStroke(dp(1), Color.parseColor("#1E3A8A"))
        }
        setPadding(dp(if (isTv) 24 else 16), dp(20), dp(if (isTv) 24 else 16), dp(20))
    }

    val leftCol = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        layoutParams = if (isTv) {
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(24)
            }
        } else {
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(16)
            }
        }
    }

    val digitsView = TextView(this).apply {
        text = "··· ···"
        setTextColor(Color.WHITE)
        textSize = if (isTv) 52f else 38f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        letterSpacing = 0.12f
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#111C33"))
            cornerRadius = dp(14).toFloat()
            setStroke(dp(2), Color.parseColor("#38BDF8"))
        }
        setPadding(dp(20), dp(14), dp(20), dp(14))
    }

    val sas3View = TextView(this).apply {
        text = "Sicherheits-Symbole werden erzeugt …"
        setTextColor(Color.WHITE)
        textSize = if (isTv) 24f else 18f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#064E3B"))
            cornerRadius = dp(14).toFloat()
            setStroke(dp(2), Color.parseColor("#34D399"))
        }
        setPadding(dp(16), dp(14), dp(16), dp(14))
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            topMargin = dp(14)
        }
    }

    val statusHintView = TextView(this).apply {
        text = "Verbinde mit deinem Kino-Server …"
        setTextColor(Color.parseColor("#38BDF8"))
        textSize = if (isTv) 15f else 14f
        setPadding(0, dp(12), 0, 0)
    }

    leftCol.addView(digitsView)
    leftCol.addView(sas3View)
    leftCol.addView(statusHintView)

    val qrImageView = ImageView(this).apply {
        setBackgroundColor(Color.WHITE)
        setPadding(dp(10), dp(10), dp(10), dp(10))
        layoutParams = LinearLayout.LayoutParams(dp(if (isTv) 220 else 180), dp(if (isTv) 220 else 180)).apply {
            if (!isTv) gravity = Gravity.CENTER_HORIZONTAL
        }
    }

    splitRow.addView(leftCol)
    splitRow.addView(qrImageView)

    val calmBottomSentence = TextView(this).apply {
        text = if (isTv) {
            "Sag diese 6 Zahlen kurz durch — danach startet dein ★ VIP-Kino automatisch"
        } else {
            "Gib diese 6 Zahlen im Setup Studio ein & vergleiche die 3 Symbole — klappt komplett ohne PSK"
        }
        setTextColor(Color.parseColor("#E2E8F0"))
        textSize = if (isTv) 18f else 15f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(0, dp(16), 0, dp(16))
    }

    val btnRow = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
    }

    val refreshCodeBtn = createCinemaButton("Neuen Code erzeugen", primary = true) {
        showNativeTvLivePairingOverlay(
            origin = origin,
            autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
            autoAdvanceToInitialSync = autoAdvanceToInitialSync
        )
    }
    val phoneQrFallbackBtn = createCinemaButton("Mit Smartphone-QR koppeln", primary = false) {
        showNativeSasPairingOverlay(
            autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
            autoAdvanceToInitialSync = autoAdvanceToInitialSync,
            preferLegacyPhoneQr = true
        )
    }
    val serverStepBtn = createCinemaButton("Schritt 1: Server", primary = false) {
        hidePairingOverlay()
        showServerSetupScreen(canCancel = true)
    }
    val cancelBtn = createCinemaButton("Später", primary = false) {
        hidePairingOverlay()
    }

    val tvButtons = listOf(refreshCodeBtn, phoneQrFallbackBtn, serverStepBtn, cancelBtn)
    if (isTv) {
        val gridCellLp = { rightGapPx: Int ->
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = rightGapPx
            }
        }
        val topGridRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            addView(refreshCodeBtn, gridCellLp(dp(10)))
            addView(phoneQrFallbackBtn, gridCellLp(0))
        }
        val bottomGridRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
            addView(serverStepBtn, gridCellLp(dp(10)))
            addView(cancelBtn, gridCellLp(0))
        }
        btnRow.addView(topGridRow)
        btnRow.addView(bottomGridRow)
        chainHorizontalFocusOrder(listOf(refreshCodeBtn, phoneQrFallbackBtn))
        chainHorizontalFocusOrder(listOf(serverStepBtn, cancelBtn))
        chainVerticalFocusOrder(listOf(refreshCodeBtn, serverStepBtn))
        chainVerticalFocusOrder(listOf(phoneQrFallbackBtn, cancelBtn))
    } else {
        val mobileBtnLp = {
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(8)
            }
        }
        chainVerticalFocusOrder(tvButtons)
        tvButtons.forEach { btnRow.addView(it, mobileBtnLp()) }
    }

    card.addView(threeStepHeader)
    card.addView(vipBadgeHeader)
    card.addView(splitRow)
    card.addView(calmBottomSentence)
    card.addView(btnRow)
    outer.addView(card)
    pairingOverlay.addView(outer)
    refreshCodeBtn.requestFocus()

    pairingPollJob = activityScope.launch {
        try {
            val ticket = authClient.openLivePairingTicket(
                serverUrl = origin,
                allowReplaceExistingAccount = allowReplaceExistingAccount
            )
            digitsView.text = ticket.formattedTicketCode
            sas3View.text = ticket.visualSas3.display
            statusHintView.setTextColor(Color.parseColor("#38BDF8"))
            statusHintView.text = "Warte auf Bestätigung …"
            val qrBmp = withContext(Dispatchers.Default) {
                LanQrSetupServer.generateQrBitmap(ticket.qrUri, dp(220))
            }
            if (qrBmp != null) {
                qrImageView.setImageBitmap(qrBmp)
            }

            while (isActive) {
                delay(2500L)
                when (val poll = authClient.pollLivePairingTicket(ticketCode = ticket.ticketCode, serverUrl = origin)) {
                    is TeleportAuthClient.LivePairingPollState.Waiting -> {
                        val remainSec = ((poll.expiresAtMs - System.currentTimeMillis()) / 1000L).coerceAtLeast(0L)
                        statusHintView.setTextColor(Color.parseColor("#94A3B8"))
                        statusHintView.text = if (remainSec > 0L) {
                            "Warte auf Freigabe … (${remainSec / 60}:${String.format(java.util.Locale.US, "%02d", remainSec % 60)})"
                        } else {
                            "Warte auf Freigabe …"
                        }
                    }
                    is TeleportAuthClient.LivePairingPollState.Approved -> {
                        lanP2pDisposed = false
                        cachedPairedKeyringState = true
                        cachedVipState = true
                        refreshStatusBarPills()
                        evaluateJsOnTrustedOrigin(
                            "if(typeof window.__tpOnNativePaired==='function'){window.__tpOnNativePaired();}"
                        )
                        statusHintView.setTextColor(Color.parseColor("#34D399"))
                        statusHintView.text = "★ VIP-Kino freigeschaltet! Starte Katalog …"
                        delay(450L)
                        hidePairingOverlay()
                        if (autoAdvanceToInitialSync) {
                            showInitialCatalogSyncOverlay(
                                serverOrigin = origin,
                                offerTdlibAfterSync = autoAdvanceToTdlibQr
                            )
                        } else {
                            reloadOrLoadActiveUrl()
                        }
                        break
                    }
                    is TeleportAuthClient.LivePairingPollState.Expired -> {
                        statusHintView.setTextColor(Color.parseColor("#F87171"))
                        statusHintView.text = poll.reason
                        refreshCodeBtn.requestFocus()
                        break
                    }
                }
            }
        } catch (ce: kotlinx.coroutines.CancellationException) {
            throw ce
        } catch (replaceErr: ExistingBrAccountReplaceConfirmationRequiredException) {
            statusHintView.setTextColor(Color.parseColor("#F59E0B"))
            statusHintView.text = replaceErr.message ?: "Bestehendes Konto auf diesem Gerät gefunden."
            showConfirmReplaceExistingBrAccountDialog {
                showNativeTvLivePairingOverlay(
                    origin = origin,
                    autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                    autoAdvanceToInitialSync = autoAdvanceToInitialSync,
                    allowReplaceExistingAccount = true
                )
            }
        } catch (e: Exception) {
            val translated = TeleportErrorTranslator.translateThrowable(
                throwable = e,
                fallbackBotUsername = authClient.getCachedBotUsername()
            )
            statusHintView.setTextColor(Color.parseColor("#F87171"))
            statusHintView.text = translated.userMessage
            val handled = handleOnboardingTranslatedError(
                translated = translated,
                preferredOrigin = origin,
                onAfterTofuReset = {
                    if (authClient.hasPendingLivePairingTofu()) {
                        activityScope.launch {
                            try {
                                val approved = authClient.confirmPendingLivePairingTofu(serverUrl = origin)
                                if (approved != null) {
                                    cachedPairedKeyringState = true
                                    cachedVipState = true
                                    refreshStatusBarPills()
                                    evaluateJsOnTrustedOrigin(
                                        "if(typeof window.__tpOnNativePaired==='function'){window.__tpOnNativePaired();}"
                                    )
                                    statusHintView.setTextColor(Color.parseColor("#34D399"))
                                    statusHintView.text = "★ VIP-Kino freigeschaltet! Starte Katalog …"
                                    delay(450L)
                                    hidePairingOverlay()
                                    if (autoAdvanceToInitialSync) {
                                        showInitialCatalogSyncOverlay(
                                            serverOrigin = origin,
                                            offerTdlibAfterSync = autoAdvanceToTdlibQr
                                        )
                                    } else {
                                        reloadOrLoadActiveUrl()
                                    }
                                    return@launch
                                }
                            } catch (_confirmErr: Exception) {
                                authClient.clearPendingLivePairingTofu()
                            }
                            showNativeTvLivePairingOverlay(
                                origin = origin,
                                autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                                autoAdvanceToInitialSync = autoAdvanceToInitialSync
                            )
                        }
                    } else {
                        showNativeTvLivePairingOverlay(
                            origin = origin,
                            autoAdvanceToTdlibQr = autoAdvanceToTdlibQr,
                            autoAdvanceToInitialSync = autoAdvanceToInitialSync
                        )
                    }
                }
            )
            if (!handled) {
                refreshCodeBtn.requestFocus()
            }
        }
    }
}

/**
 * Smartphone Magic-Link Shield (`#inv=<id>.<code16>` or `#card=<id>.<secret>`):
 * NEVER blind-redeems when opening a link. Presents a calm welcome confirmation card with
 * a single primary action button („Mein VIP-Kino jetzt starten“).
 */
internal fun MainActivity.showMagicLinkWelcomeConfirmDialog(magic: TeleportCryptoV2.PendingMagicLink) {
    if (isTvPlatform()) return
    val effectiveOrigin = configuredServerOrigin
        ?: magic.originHint
        ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))

    val titleText = if (magic.kind == "club_card") {
        "★ VIP-Clubkarte erkannt"
    } else {
        "★ Willkommen im VIP-Kino"
    }
    val messageText = if (magic.kind == "club_card") {
        "Deine persönliche VIP-Clubkarte ist bereit. Tippe auf den Button, um deinen Zugang sicher auf diesem Gerät zu aktivieren."
    } else {
        "Deine persönliche VIP-Einladung ist bereit. Tippe auf den Button, um dein privates Kino auf diesem Gerät zu starten."
    }

    fun startMagicRedeem(allowReplaceExistingAccount: Boolean) {
        activityScope.launch {
            try {
                if (magic.kind == "club_card") {
                    authClient.redeemClubCard(
                        rawCardInput = "TPCARD1:${magic.id}.${magic.secret}",
                        serverUrl = effectiveOrigin,
                        allowReplaceExistingAccount = allowReplaceExistingAccount
                    )
                } else {
                    authClient.redeemWelcomeInvite(
                        inviteId = magic.id,
                        code16 = magic.secret,
                        serverUrl = effectiveOrigin,
                        allowReplaceExistingAccount = allowReplaceExistingAccount
                    )
                }
                val targetOrigin = effectiveOrigin ?: configuredServerOrigin
                if (!targetOrigin.isNullOrBlank()) {
                    val saved = ServerConfigStore.saveActiveUrl(this@showMagicLinkWelcomeConfirmDialog, targetOrigin)
                    if (!saved.isNullOrBlank()) {
                        configuredServerOrigin = ServerConfigStore.extractOrigin(saved)
                    }
                }
                lanP2pDisposed = false
                cachedPairedKeyringState = true
                cachedVipState = true
                refreshStatusBarPills()
                evaluateJsOnTrustedOrigin(
                    "if(typeof window.__tpOnNativePaired==='function'){window.__tpOnNativePaired();}"
                )
                hidePairingOverlay()
                Toast.makeText(
                    this@showMagicLinkWelcomeConfirmDialog,
                    "★ VIP-Kino erfolgreich aktiviert!",
                    Toast.LENGTH_LONG
                ).show()
                val finalOrigin = configuredServerOrigin ?: targetOrigin
                if (!finalOrigin.isNullOrBlank()) {
                    showInitialCatalogSyncOverlay(serverOrigin = finalOrigin, offerTdlibAfterSync = true)
                } else {
                    reloadOrLoadActiveUrl()
                }
            } catch (ce: kotlinx.coroutines.CancellationException) {
                throw ce
            } catch (_replaceErr: ExistingBrAccountReplaceConfirmationRequiredException) {
                showConfirmReplaceExistingBrAccountDialog {
                    startMagicRedeem(allowReplaceExistingAccount = true)
                }
            } catch (err: Exception) {
                val translated = TeleportErrorTranslator.translateThrowable(
                    throwable = err,
                    fallbackBotUsername = authClient.getCachedBotUsername()
                )
                val handled = handleOnboardingTranslatedError(
                    translated = translated,
                    preferredOrigin = effectiveOrigin
                )
                if (!handled) {
                    Toast.makeText(
                        this@showMagicLinkWelcomeConfirmDialog,
                        translated.userMessage,
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    val dialog = createStandardTvDialog(
        flagSecure = true,
        configureBuilder = { builder ->
            builder
                .setTitle(titleText)
                .setMessage(messageText)
                .setPositiveButton("Mein VIP-Kino jetzt starten") { _, _ ->
                    startMagicRedeem(allowReplaceExistingAccount = false)
                }
                .setNegativeButton("Abbrechen", null)
        }
    )
    showStandardTvDialog(dialog, flagSecure = true, applyResponsiveWindow = false)
}

/**
 * Android Mobile only (`!isTvPlatform()`): FLAG_SECURE dialog for VIP Einladungslink,
 * 16-Zeichen-Zugangscode, VIP-Clubkarte (`#card=...` / `TPCARD1:...`), or silent legacy `TPKEY1:`.
 * Strictly disabled on Fire TV Leaf devices.
 */
internal fun MainActivity.showNativeInviteCodeDialog(preferredOrigin: String? = null) {
    if (isTvPlatform()) {
        Toast.makeText(
            this,
            "Am Fernseher bitte einfach die 6 Zahlen im Live-Pairing nutzen.",
            Toast.LENGTH_LONG
        ).show()
        return
    }
    val detectedHint = TextView(this).apply {
        textSize = 12f
        setTextColor(0xFF34D399.toInt())
        visibility = android.view.View.GONE
        setPadding(dp(4), dp(6), dp(4), 0)
    }
    fun updateDetectedHint(raw: String) {
        val clean = raw.trim()
        val effectiveOrigin = preferredOrigin?.trim()?.ifBlank { null }
            ?: configuredServerOrigin?.trim()?.ifBlank { null }
            ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this))
        val hasServerOrigin = !effectiveOrigin.isNullOrBlank() && !ServerConfigStore.isOfflineOrigin(effectiveOrigin)
        val parsedMagic = if (clean.isNotEmpty()) TeleportCryptoV2.parseMagicLinkFragment(clean) else null
        val isBareCodeWithoutOrigin = clean.isNotEmpty() &&
            parsedMagic?.originHint.isNullOrBlank() &&
            (
                parsedMagic != null ||
                clean.contains("TPCARD1:", ignoreCase = true) ||
                Regex("""cc_[a-zA-Z0-9_-]{4,60}\.""").containsMatchIn(clean) ||
                Regex("""\b[a-zA-Z0-9_-]{8,32}\.[A-Za-z0-9\u2010-\u2015\u2212-]{16,24}\b""").containsMatchIn(clean)
            )
        var isWarning = false
        val label = when {
            clean.isEmpty() -> ""
            !hasServerOrigin && isBareCodeWithoutOrigin -> {
                isWarning = true
                "⚠ Noch keine Server-URL verbunden — bitte den vollständigen Link mit https://…#inv= (oder #card=) einfügen, oder zuerst im Schritt 1 die Server-URL speichern."
            }
            parsedMagic?.kind == "club_card" -> "✓ VIP-Clubkarte erkannt"
            parsedMagic != null -> "✓ VIP-Einladungslink erkannt"
            clean.contains("TPCARD1:", ignoreCase = true) || Regex("""cc_[a-zA-Z0-9_-]{4,60}\.""").containsMatchIn(clean) ->
                "✓ VIP-Clubkarte erkannt"
            Regex("""TPKEY1(?::|%3A)|tp_invite=""", RegexOption.IGNORE_CASE).containsMatchIn(clean) ->
                "✓ Sicherheits-Code (TPKEY1) erkannt"
            Regex("""\b[a-zA-Z0-9_-]{8,32}\.[A-Za-z0-9\u2010-\u2015\u2212-]{16,24}\b""").containsMatchIn(clean) ->
                "✓ VIP-Zugangscode mit Einladungs-ID erkannt"
            else -> ""
        }
        if (label.isNotEmpty()) {
            detectedHint.setTextColor(if (isWarning) 0xFFF59E0B.toInt() else 0xFF34D399.toInt())
            detectedHint.text = label
            detectedHint.visibility = android.view.View.VISIBLE
        } else {
            detectedHint.text = ""
            detectedHint.visibility = android.view.View.GONE
        }
    }
    val input = EditText(this).apply {
        hint = "★ VIP-Einladungslink, Zugangscode oder Clubkarte"
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
        setSingleLine(false)
        maxLines = 4
        setPadding(dp(12), dp(12), dp(12), dp(12))
        addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                updateDetectedHint(s?.toString().orEmpty())
            }
            override fun afterTextChanged(s: android.text.Editable?) {}
        })
    }
    val container = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(8), dp(18), dp(4))
        addView(input)
        addView(detectedHint)
    }
    fun startSmartCodeRedeem(rawCode: String, allowReplaceExistingAccount: Boolean) {
        activityScope.launch {
            try {
                authClient.redeemAccessCodeSmart(
                    rawInput = rawCode,
                    serverUrl = preferredOrigin ?: configuredServerOrigin,
                    allowReplaceExistingAccount = allowReplaceExistingAccount
                )
                val magicOrigin = TeleportCryptoV2.parseMagicLinkFragment(rawCode)?.originHint
                if (configuredServerOrigin.isNullOrBlank() && !magicOrigin.isNullOrBlank()) {
                    val saved = ServerConfigStore.saveActiveUrl(this@showNativeInviteCodeDialog, magicOrigin)
                    if (!saved.isNullOrBlank()) {
                        configuredServerOrigin = ServerConfigStore.extractOrigin(saved)
                    }
                }
                lanP2pDisposed = false
                cachedPairedKeyringState = true
                cachedVipState = true
                refreshStatusBarPills()
                evaluateJsOnTrustedOrigin(
                    "if(typeof window.__tpOnNativePaired==='function'){window.__tpOnNativePaired();}"
                )
                hidePairingOverlay()
                Toast.makeText(
                    this@showNativeInviteCodeDialog,
                    "★ VIP-Kino erfolgreich aktiviert!",
                    Toast.LENGTH_LONG
                ).show()
                val activeOrigin = configuredServerOrigin ?: preferredOrigin ?: magicOrigin
                if (!activeOrigin.isNullOrBlank()) {
                    showInitialCatalogSyncOverlay(serverOrigin = activeOrigin, offerTdlibAfterSync = true)
                } else {
                    reloadOrLoadActiveUrl()
                }
            } catch (ce: kotlinx.coroutines.CancellationException) {
                throw ce
            } catch (_replaceErr: ExistingBrAccountReplaceConfirmationRequiredException) {
                showConfirmReplaceExistingBrAccountDialog {
                    startSmartCodeRedeem(rawCode, allowReplaceExistingAccount = true)
                }
            } catch (err: Exception) {
                val translated = TeleportErrorTranslator.translateThrowable(
                    throwable = err,
                    fallbackBotUsername = authClient.getCachedBotUsername()
                )
                val handled = handleOnboardingTranslatedError(
                    translated = translated,
                    preferredOrigin = preferredOrigin ?: configuredServerOrigin
                )
                if (!handled) {
                    Toast.makeText(
                        this@showNativeInviteCodeDialog,
                        translated.userMessage,
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    val dialog = createStandardTvDialog(
        flagSecure = true,
        configureBuilder = { builder ->
            builder
                .setTitle("★ VIP-Zugang aktivieren")
                .setMessage("Füge deinen persönlichen ★ VIP-Einladungslink, deinen Zugangscode oder deine VIP-Clubkarte ein. Das Format wird automatisch erkannt und sicher im geschützten Gerätespeicher abgelegt.")
                .setView(container)
                .setPositiveButton("Mein VIP-Kino jetzt starten") { _, _ ->
                    hideSoftKeyboardFromView(input)
                    val rawCode = input.text?.toString()?.trim().orEmpty()
                    input.text?.clear()
                    if (rawCode.isBlank()) {
                        Toast.makeText(this, "Bitte einen gültigen Einladungslink oder Zugangscode einfügen.", Toast.LENGTH_SHORT).show()
                        return@setPositiveButton
                    }
                    startSmartCodeRedeem(rawCode, allowReplaceExistingAccount = false)
                }
                .setNeutralButton("Aus Zwischenablage", null)
                .setNegativeButton("Abbrechen") { _, _ ->
                    hideSoftKeyboardFromView(input)
                    input.text?.clear()
                }
        }
    )
    dialog.setOnShowListener {
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL)?.setOnClickListener {
            val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
            val clipText = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
            if (clipText.isNotEmpty()) {
                input.setText(clipText)
                input.setSelection(clipText.length)
                updateDetectedHint(clipText)
            } else {
                Toast.makeText(this, "Zwischenablage ist leer.", Toast.LENGTH_SHORT).show()
            }
        }
    }
    showStandardTvDialog(dialog, flagSecure = true, applyResponsiveWindow = false)
}

/**
 * Android Mobile only (`!isTvPlatform()`): FLAG_SECURE 2-step dialog to approve a 2nd device
 * (e.g. Fire TV or 2nd browser/PWA) by pasting its full V1.4 `#c=...&p=...&d=...&h=...` link,
 * verifying `TP_ENC_BIND` + 5-char SAS code, and transmitting `0x02` Leaf envelopes (plus optional
 * E2EE BYO Telegram API credentials — TV stays strictly Leaf `0x01`, NEVER receives `user_psk`!).
 */
internal fun MainActivity.showNativeApprovePairingDialog(
    preferredOrigin: String? = null,
    initialPairingLink: String? = null
) {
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
    rememberFocusBeforeNativeOverlay()
    activityScope.launch {
        val (hasPrimaryUserPsk, hasCustomByoCreds) = withContext(Dispatchers.IO) {
            val hasPsk = try {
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
            val hasByo = runCatching { keystoreVault.hasCustomTgApiCredentials() }.getOrDefault(false)
            Pair(hasPsk, hasByo)
        }
        if (isFinishing || isDestroyed) return@launch
        if (!hasPrimaryUserPsk) {
            Toast.makeText(
                this@showNativeApprovePairingDialog,
                "Dieses Handy ist als Zweitgerät (Leaf) gekoppelt. Für ein weiteres Gerät nutze einfach den 6-stelligen Live-Code im Setup Studio oder eine neue ★ VIP-Einladung.",
                Toast.LENGTH_LONG
            ).show()
            return@launch
        }

        val input = EditText(this@showNativeApprovePairingDialog).apply {
            hint = "https://…#c=K7M9P2X4&p=… (Kopplungs-Link vom 2. Gerät)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine(false)
            maxLines = 4
            setPadding(dp(16), dp(12), dp(16), dp(12))
            val prefill = initialPairingLink?.trim().orEmpty()
            if (prefill.isNotEmpty()) {
                setText(prefill)
                setSelection(prefill.length)
            }
        }
        var advancingToSasDialog = false
        val dialog = createStandardTvDialog(
            flagSecure = true,
            rememberFocus = false,
            onDismissExtra = {
                if (!advancingToSasDialog) {
                    restoreFocusAfterNativeOverlay()
                }
            },
            configureBuilder = { builder ->
                builder
                    .setTitle("TV / 2. Gerät freigeben (V1.4)")
                    .setMessage("Füge den vollständigen Kopplungs-Link (#c=…&p=…) vom 2. Gerät ein. Dein Handy prüft zuerst die Ed25519-Gerätesignatur (TP_ENC_BIND) und zeigt den 5-stelligen SAS-Code.")
                    .setView(input)
                    .setPositiveButton("Link prüfen & SAS anzeigen") { _, _ ->
                        hideSoftKeyboardFromView(input)
                        val rawLink = input.text?.toString()?.trim().orEmpty()
                        input.text?.clear()
                        if (rawLink.isBlank()) {
                            Toast.makeText(this@showNativeApprovePairingDialog, "Bitte den vollständigen Kopplungs-Link einfügen.", Toast.LENGTH_SHORT).show()
                            return@setPositiveButton
                        }
                        val pairPskSecret = try {
                            authClient.extractPairPskSecretFromQrUri(rawLink)
                        } catch (err: Exception) {
                            Toast.makeText(
                                this@showNativeApprovePairingDialog,
                                err.message ?: "Kopplungs-Link ungültig (pair_psk im #fragment fehlt).",
                                Toast.LENGTH_LONG
                            ).show()
                            return@setPositiveButton
                        }
                        advancingToSasDialog = true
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
                                val spacedSas = MainActivity.formatSasCodeForDisplay(lookup.sasCode)
                                val commitStarted = java.util.concurrent.atomic.AtomicBoolean(false)

                                val sasDialog = createStandardTvDialog(
                                    flagSecure = true,
                                    rememberFocus = false,
                                    onDismissExtra = {
                                        if (!commitStarted.get()) {
                                            closeSecretOnce()
                                        }
                                        restoreFocusAfterNativeOverlay()
                                    }
                                )
                        val sasScroll = ScrollView(this@showNativeApprovePairingDialog).apply { isFillViewport = true }
                        val sasContainer = LinearLayout(this@showNativeApprovePairingDialog).apply {
                            orientation = LinearLayout.VERTICAL
                            background = GradientDrawable().apply {
                                setColor(Color.parseColor("#0F172A"))
                                cornerRadius = dp(16).toFloat()
                                setStroke(dp(2), Color.parseColor("#38BDF8"))
                            }
                            setPadding(dp(20), dp(18), dp(20), dp(18))
                        }
                        sasScroll.addView(sasContainer)

                        val btnLp = { topGap: Int ->
                            LinearLayout.LayoutParams(
                                LinearLayout.LayoutParams.MATCH_PARENT,
                                LinearLayout.LayoutParams.WRAP_CONTENT
                            ).apply { topMargin = topGap }
                        }

                        val sasTitle = TextView(this@showNativeApprovePairingDialog).apply {
                            text = "SAS-Code vergleichen"
                            setTextColor(Color.WHITE)
                            textSize = 20f
                            typeface = Typeface.DEFAULT_BOLD
                        }
                        val deviceMeta = TextView(this@showNativeApprovePairingDialog).apply {
                            text = "Ed25519-Signatur verifiziert ✓\nGerät: ${lookup.deviceName} (${lookup.platform})\nID: ${lookup.deviceId}"
                            setTextColor(Color.parseColor("#CBD5E1"))
                            textSize = 13.5f
                            setPadding(0, dp(8), 0, dp(12))
                        }
                        val sasCodeBox = TextView(this@showNativeApprovePairingDialog).apply {
                            text = spacedSas
                            setTextColor(Color.WHITE)
                            textSize = 32f
                            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                            gravity = Gravity.CENTER
                            letterSpacing = 0.08f
                            background = GradientDrawable().apply {
                                setColor(Color.parseColor("#064E3B"))
                                cornerRadius = dp(12).toFloat()
                                setStroke(dp(3), Color.parseColor("#34D399"))
                            }
                            setPadding(dp(16), dp(12), dp(16), dp(12))
                        }
                        val sasPrompt = TextView(this@showNativeApprovePairingDialog).apply {
                            text = "Stimmt dieser 5-stellige Code exakt mit deinem 2. Gerät überein?"
                            setTextColor(Color.parseColor("#E2E8F0"))
                            textSize = 14f
                            setPadding(0, dp(12), 0, dp(10))
                        }

                        sasContainer.addView(sasTitle)
                        sasContainer.addView(deviceMeta)
                        sasContainer.addView(sasCodeBox, btnLp(0))
                        sasContainer.addView(sasPrompt)

                        var transferByoCheckbox: CheckBox? = null
                        if (hasCustomByoCreds) {
                            val byoCard = LinearLayout(this@showNativeApprovePairingDialog).apply {
                                orientation = LinearLayout.VERTICAL
                                background = GradientDrawable().apply {
                                    setColor(Color.parseColor("#060A14"))
                                    cornerRadius = dp(12).toFloat()
                                    setStroke(dp(1), Color.parseColor("#334155"))
                                }
                                setPadding(dp(12), dp(10), dp(12), dp(10))
                            }
                            val targetDevLabel = if (lookup.platform == "android_tv") "TV" else "2. Gerät"
                            val cb = CheckBox(this@showNativeApprovePairingDialog).apply {
                                text = "Eigene Telegram API-Daten an $targetDevLabel übertragen"
                                isChecked = true
                                isFocusable = true
                                setTextColor(Color.WHITE)
                                textSize = 14.5f
                                typeface = Typeface.DEFAULT_BOLD
                                buttonTintList = ColorStateList.valueOf(Color.parseColor("#38BDF8"))
                                minimumHeight = dp(48)
                            }
                            val cbSub = TextView(this@showNativeApprovePairingDialog).apply {
                                text = "Überträgt API-ID & API-Hash Ende-zu-Ende verschlüsselt (0x02), damit du sie am $targetDevLabel nicht erneut tippen musst. Das $targetDevLabel bleibt strikt Leaf 0x01 (niemals user_psk)."
                                setTextColor(Color.parseColor("#94A3B8"))
                                textSize = 12f
                                setPadding(dp(32), dp(2), 0, 0)
                            }
                            byoCard.addView(cb)
                            byoCard.addView(cbSub)
                            sasContainer.addView(byoCard, btnLp(dp(4)))
                            transferByoCheckbox = cb
                        }

                        val confirmBtn = createCinemaButton("Ja, Schlüssel übertragen", primary = true) {
                            commitStarted.set(true)
                            val sendByo = transferByoCheckbox?.isChecked == true
                            sasDialog.dismiss()
                            activityScope.launch {
                                try {
                                    authClient.commitPairingSessionFromPhone(
                                        target = lookup,
                                        pairPsk = pairPskSecret,
                                        serverUrl = origin,
                                        includeByoTgApiCredentials = sendByo
                                    )
                                    val msg = if (sendByo) {
                                        "Gerät „${lookup.deviceName}“ gekoppelt & 0x02-Schlüssel + BYO-API-Daten verschlüsselt übertragen!"
                                    } else {
                                        "Gerät „${lookup.deviceName}“ erfolgreich gekoppelt & 0x02-Schlüssel übertragen!"
                                    }
                                    Toast.makeText(
                                        this@showNativeApprovePairingDialog,
                                        msg,
                                        Toast.LENGTH_LONG
                                    ).show()
                                } catch (commitErr: Exception) {
                                    val translated = TeleportErrorTranslator.translateThrowable(
                                        throwable = commitErr,
                                        fallbackBotUsername = authClient.getCachedBotUsername()
                                    )
                                    if (!handleOnboardingTranslatedError(translated, preferredOrigin = origin)) {
                                        Toast.makeText(
                                            this@showNativeApprovePairingDialog,
                                            translated.userMessage,
                                            Toast.LENGTH_LONG
                                        ).show()
                                    }
                                } finally {
                                    closeSecretOnce()
                                }
                            }
                        }
                        val cancelBtn = createCinemaButton("Abbrechen", primary = false) {
                            sasDialog.dismiss()
                        }

                        sasContainer.addView(confirmBtn, btnLp(dp(14)))
                        sasContainer.addView(cancelBtn, btnLp(dp(8)))
                        val focusOrder = buildList {
                            transferByoCheckbox?.let { add(it) }
                            add(confirmBtn)
                            add(cancelBtn)
                        }
                        chainVerticalFocusOrder(focusOrder)

                        sasDialog.setView(sasScroll)
                        showStandardTvDialog(sasDialog, flagSecure = true, initialFocusView = confirmBtn)
                    } catch (err: Exception) {
                        closeSecretOnce()
                        val translated = TeleportErrorTranslator.translateThrowable(
                            throwable = err,
                            fallbackBotUsername = authClient.getCachedBotUsername()
                        )
                        if (!handleOnboardingTranslatedError(translated, preferredOrigin = origin)) {
                            Toast.makeText(
                                this@showNativeApprovePairingDialog,
                                translated.userMessage,
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        restoreFocusAfterNativeOverlay()
                    }
                }
            }
            .setNeutralButton("Aus Zwischenablage", null)
            .setNegativeButton("Abbrechen", null)
            }
        )
        showStandardTvDialog(dialog, flagSecure = true, applyResponsiveWindow = false)
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL)?.setOnClickListener {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
            val clipText = cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this@showNativeApprovePairingDialog)?.toString()?.trim().orEmpty()
            if (clipText.isNotEmpty()) {
                input.setText(clipText)
                input.setSelection(clipText.length)
            } else {
                Toast.makeText(this@showNativeApprovePairingDialog, "Zwischenablage ist leer.", Toast.LENGTH_SHORT).show()
            }
        }
    }
}

/**
 * Step 3 of the 3-Step First-Start Card:
 * Initial Catalog Sync with live percentage ProgressBar & formatted title counters
 * designed for large catalogs (32,000+ titles), with translated German errors & Touch/D-Pad controls.
 */
internal fun MainActivity.showInitialCatalogSyncOverlay(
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
    setNativeOverlayVisibility(errorOverlay, false)
    setupOverlay.removeAllViews()
    setNativeOverlayVisibility(setupOverlay, true)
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

    fun closeStep3AndOpenLibrary(continueInBackground: Boolean) {
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        initialSyncJob?.cancel()
        initialSyncJob = null
        if (continueInBackground) {
            triggerBackgroundCatalogDeltaSync(showFeedbackOnError = false)
        }
        setupOverlay.removeAllViews()
        setNativeOverlayVisibility(setupOverlay, false)
        updateKeepScreenOnFlag()
        updateStatusBarVisibility()
        reloadOrLoadActiveUrl()
    }

    val openLibraryBtn = createCinemaButton("Mediathek öffnen", primary = true) {
        closeStep3AndOpenLibrary(continueInBackground = false)
    }.apply {
        visibility = View.GONE
    }

    val retrySyncBtn = createCinemaButton("Erneut versuchen", primary = true) {
        showInitialCatalogSyncOverlay(
            serverOrigin = serverOrigin,
            offerTdlibAfterSync = offerTdlibAfterSync
        )
    }.apply {
        visibility = View.GONE
    }

    val tdlibOptionalBtn = createCinemaButton("Optional: Telegram Direct-Stream (TDLib) einrichten", primary = false) {
        initialSyncActive = false
        isInitialSyncOverlayVisible = false
        initialSyncJob?.cancel()
        initialSyncJob = null
        setupOverlay.removeAllViews()
        setNativeOverlayVisibility(setupOverlay, false)
        updateKeepScreenOnFlag()
        updateStatusBarVisibility()
        showNativeTdlibQrOverlay()
    }.apply {
        visibility = View.GONE
    }

    val backgroundContinueBtn = createCinemaButton("Im Hintergrund weiter & Mediathek öffnen", primary = false) {
        closeStep3AndOpenLibrary(continueInBackground = true)
    }

    chainVerticalFocusOrder(listOf(botStartBtn, openLibraryBtn, retrySyncBtn, tdlibOptionalBtn, backgroundContinueBtn))
    fun refreshInitialSyncFocusOrder() {
        val visibleOrder = listOf(botStartBtn, openLibraryBtn, retrySyncBtn, tdlibOptionalBtn, backgroundContinueBtn)
            .filter { it.visibility == View.VISIBLE }
        if (visibleOrder.isNotEmpty()) chainVerticalFocusOrder(visibleOrder)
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
                            if (upd.snapshotMode == "r2" && upd.totalChunks > 0) {
                                phaseLabelView.setTextColor(Color.parseColor("#FBBF24"))
                                phaseLabelView.text = "Lade VIP-Katalog im Turbo-Modus: Paket ${upd.chunkIndex} / ${upd.totalChunks} · ${pct ?: 0} %"
                            } else {
                                phaseLabelView.setTextColor(Color.parseColor("#38BDF8"))
                                phaseLabelView.text = if (upd.hasMore) {
                                    "Synchronisiere Katalog …"
                                } else {
                                    "Schließe Indexierung ab …"
                                }
                            }
                            val syncedFmt = formatCountDe(upd.syncedItemsCount)
                            val estTotal = lastKnownTotal
                            counterDetailView.text = if (upd.snapshotMode == "r2" && upd.totalChunks > 0) {
                                "$syncedFmt Titel im Turbo-Modus gesichert · Paket ${upd.chunkIndex} / ${upd.totalChunks}"
                            } else if (estTotal != null && estTotal > 0) {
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
                        refreshInitialSyncFocusOrder()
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
                        refreshInitialSyncFocusOrder()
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
                        refreshInitialSyncFocusOrder()
                        retrySyncBtn.requestFocus()
                    }
                    "pending_key_envelope" -> {
                        syncProgressBar.isIndeterminate = false
                        phaseLabelView.setTextColor(Color.parseColor("#38BDF8"))
                        phaseLabelView.text = "Warte auf Schlüssel-Freigabe"
                        errorBannerView.text = res.errorMessage
                            ?: "Der Katalog-Schlüssel wurde rotiert und wartet im Setup Studio auf Freigabe."
                        errorBannerView.visibility = View.VISIBLE
                        botStartBtn.visibility = View.GONE
                        retrySyncBtn.visibility = View.VISIBLE
                        backgroundContinueBtn.text = "Mediathek mit bisherigem Stand öffnen"
                        showPendingKeyRotationDialog(res.missingKeyVersion)
                    }
                    else -> {
                        syncProgressBar.isIndeterminate = false
                        val resErrUpper = res.errorCode?.trim()?.uppercase()
                        if (res.httpStatusCode == 403 &&
                            (resErrUpper == "DEVICE_REVOKED" ||
                                resErrUpper == "USER_REVOKED" ||
                                resErrUpper == "DEVICE_OR_USER_REVOKED" ||
                                resErrUpper == "USER_REVOKED_OR_INACTIVE" ||
                                resErrUpper == "GUEST_PASS_OWNER_REVOKED")
                        ) {
                            hidePairingOverlay()
                            handleNativeDeviceRevoked(res.errorMessage)
                            break
                        }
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
                            refreshInitialSyncFocusOrder()
                            botStartBtn.requestFocus()
                        } else {
                            refreshInitialSyncFocusOrder()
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
            android.util.Log.e("TelePortSync", "Initial delta sync failed", e)
            if (!isActive || isFinishing || isDestroyed) return@launch
            initialSyncActive = false
            updateKeepScreenOnFlag()
            syncProgressBar.isIndeterminate = false
            val caughtCode = (e as? TeleportWorkerApiException)?.errorCode?.trim()?.uppercase()
            if (e is TeleportWorkerApiException && e.statusCode == 403 &&
                (caughtCode == "DEVICE_REVOKED" ||
                    caughtCode == "USER_REVOKED" ||
                    caughtCode == "DEVICE_OR_USER_REVOKED" ||
                    caughtCode == "USER_REVOKED_OR_INACTIVE" ||
                    caughtCode == "GUEST_PASS_OWNER_REVOKED")
            ) {
                hidePairingOverlay()
                handleNativeDeviceRevoked(e.message)
                return@launch
            }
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
internal fun MainActivity.showNativeTdlibQrOverlay(customQrLink: String? = null) {
    rememberFocusBeforeNativeOverlay()
    pairingPollJob?.cancel()
    hidePairingOverlay()
    activeTdLibLoginDialog?.dismiss()

    var createdDialog: TdLibLoginDialog? = null
    val loginDialog = TdLibLoginDialog(
        activity = this,
        onAuthenticated = { tgUserId ->
            setTdlibNativeAuthorized(true)
            Toast.makeText(
                this,
                "TDLib Direct-Stream aktiv (Telegram-ID #$tgUserId)",
                Toast.LENGTH_SHORT
            ).show()
            if (isWebViewInitialized()) {
                evaluateJsOnTrustedOrigin(
                    "if(typeof window.__tpOnNativeTdlibReady==='function'){window.__tpOnNativeTdlibReady($tgUserId);}"
                )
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
            if (createdDialog != null && activeTdLibLoginDialog === createdDialog) {
                activeTdLibLoginDialog = null
                pendingPlaybackPayloadAfterTdlibAuth = null
                notifyWebViewNativeStatusChanged()
                restoreFocusAfterNativeOverlay()
            }
        }
    )
    createdDialog = loginDialog
    activeTdLibLoginDialog = loginDialog
    loginDialog.show()
}

internal fun MainActivity.recoverWebViewAfterRendererCrash() {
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
            (webView.parent as? android.view.ViewGroup)?.removeView(webView)
            mainContentColumn.removeView(webView)
            webView.stopLoading()
            webView.removeJavascriptInterface("TelePortNative")
            webView.destroy()
        } catch (_e: Exception) {}

        val freshWebView = WebView(this).apply {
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
        configureWebView(freshWebView)
        webView = freshWebView
        mainContentColumn.addView(freshWebView)
        syncTopBarAndBannerFocusLinks()

        if (!savedOrigin.isNullOrBlank()) {
            configuredServerOrigin = savedOrigin
            shellLoadJob?.cancel()
            shellLoadJob = activityScope.launch {
                withContext(Dispatchers.IO) {
                    offlineShellManager.ensureLocalShellIndexFile(savedOrigin, forceBuiltinOfflineGui = false)
                }
                if (isFinishing || isDestroyed || webView !== freshWebView) return@launch
                currentWebViewOrigin = MainActivity.LOCAL_ASSET_ORIGIN
                freshWebView.loadUrl(MainActivity.LOCAL_SHELL_INDEX_URL)
                if (!isAnyNativeOverlayVisible()) {
                    freshWebView.requestFocus()
                }
            }
        } else {
            showServerSetupScreen(canCancel = false)
        }
    }
}

internal fun MainActivity.cancelScheduledAutoRetry() {
    autoRetryRunnable?.let { mainHandler.removeCallbacks(it) }
    autoRetryRunnable = null
    if (isErrorRetryHintTextInitialized()) {
        errorRetryHintText.text = ""
        errorRetryHintText.visibility = View.GONE
    }
}

internal fun MainActivity.reloadOrLoadActiveUrl() {
    val currentLocal = try {
        webView.url?.takeIf { url ->
            ServerConfigStore.extractOrigin(url) == MainActivity.LOCAL_ASSET_ORIGIN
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

internal fun MainActivity.scheduleAutoRetryIfEligible() {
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
        setNativeOverlayVisibility(errorOverlay, false)
        reloadOrLoadActiveUrl()
    }
    autoRetryRunnable = task
    mainHandler.postDelayed(task, delayMs)
}

internal fun MainActivity.showErrorOverlay(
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
        setNativeOverlayVisibility(errorOverlay, true)
        refreshErrorOverlayFocusCallback?.invoke()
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

internal fun MainActivity.buildErrorOverlay(): LinearLayout {
    val box = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(Color.parseColor("#EE060A14"))
        setPadding(dp(28), dp(28), dp(28), dp(28))
        isClickable = true
        isFocusable = false
        isFocusableInTouchMode = false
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
    val tvGridWidthPx = minOf(dp(640), (resources.displayMetrics.widthPixels * 0.88f).toInt())
    val btnRow = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        layoutParams = LinearLayout.LayoutParams(
            if (isTv) tvGridWidthPx else LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(6) }
    }
    errorRetryBtn = createCinemaButton("Erneut versuchen", primary = true) {
        autoRetryAttemptCount = 0
        cancelScheduledAutoRetry()
        setNativeOverlayVisibility(errorOverlay, false)
        updateStatusBarVisibility()
        reloadOrLoadActiveUrl()
    }
    val offlineGuiBtn = createCinemaButton("Lokale Offline-GUI öffnen", primary = false) {
        cancelScheduledAutoRetry()
        setNativeOverlayVisibility(errorOverlay, false)
        updateStatusBarVisibility()
        loadLocalOfflineShellGui(forceBuiltinOfflineGui = false)
    }
    val changeUrlBtn = createCinemaButton("Server-URL ändern", primary = false) {
        cancelScheduledAutoRetry()
        setNativeOverlayVisibility(errorOverlay, false)
        updateStatusBarVisibility()
        showServerSetupScreen(canCancel = configuredServerOrigin != null)
    }
    val clearCacheBtn = createCinemaButton("Cache leeren", primary = false) {
        autoRetryAttemptCount = 0
        cancelScheduledAutoRetry()
        webView.clearCache(true)
        TeleportImageCache.clearAllCaches(this)
        Toast.makeText(this, "WebView- & Poster-Cache geleert", Toast.LENGTH_SHORT).show()
        setNativeOverlayVisibility(errorOverlay, false)
        updateStatusBarVisibility()
        reloadOrLoadActiveUrl()
    }
    if (isTv) {
        val cellLp = { rightGapPx: Int ->
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = rightGapPx
            }
        }
        val topRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            addView(errorRetryBtn, cellLp(dp(10)))
            addView(offlineGuiBtn, cellLp(0))
        }
        val bottomRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
            addView(changeUrlBtn, cellLp(dp(10)))
            addView(clearCacheBtn, cellLp(0))
        }
        btnRow.addView(topRow)
        btnRow.addView(bottomRow)
        refreshErrorOverlayFocusCallback = {
            chainHorizontalFocusOrder(listOf(errorRetryBtn, offlineGuiBtn))
            chainHorizontalFocusOrder(listOf(changeUrlBtn, clearCacheBtn))
            if (errorBotStartBtn.visibility == View.VISIBLE) {
                chainVerticalFocusOrder(listOf(errorBotStartBtn, errorRetryBtn, changeUrlBtn))
                chainVerticalFocusOrder(listOf(errorBotStartBtn, offlineGuiBtn, clearCacheBtn))
                errorBotStartBtn.nextFocusDownId = errorRetryBtn.id
                errorBotStartBtn.nextFocusLeftId = errorBotStartBtn.id
                errorBotStartBtn.nextFocusRightId = errorBotStartBtn.id
            } else {
                chainVerticalFocusOrder(listOf(errorRetryBtn, changeUrlBtn))
                chainVerticalFocusOrder(listOf(offlineGuiBtn, clearCacheBtn))
            }
        }
        refreshErrorOverlayFocusCallback?.invoke()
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
        refreshErrorOverlayFocusCallback = {
            chainVerticalFocusOrder(listOf(errorBotStartBtn, errorRetryBtn, offlineGuiBtn, changeUrlBtn, clearCacheBtn))
        }
        refreshErrorOverlayFocusCallback?.invoke()
    }

    box.addView(title)
    box.addView(errorMessageText)
    box.addView(errorRetryHintText)
    box.addView(
        errorBotStartBtn,
        LinearLayout.LayoutParams(
            if (isTv) tvGridWidthPx else LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(10) }
    )
    box.addView(btnRow)
    return box
}

internal fun MainActivity.showServerSetupScreen(canCancel: Boolean) {
    rememberFocusBeforeNativeOverlay()
    stopLanQrSetupServer()
    initialSyncJob?.cancel()
    initialSyncJob = null
    initialSyncActive = false
    isInitialSyncOverlayVisible = false
    cancelScheduledAutoRetry()
    setNativeOverlayVisibility(errorOverlay, false)
    setupOverlay.removeAllViews()
    updateKeepScreenOnFlag()

    val isTvSetup = ServerConfigStore.isTvPlatform(platformName)
    val outer = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(dp(if (isTvSetup) 20 else 16), dp(18), dp(if (isTvSetup) 20 else 16), dp(28))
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
            if (isTvSetup) minOf(dp(740), (resources.displayMetrics.widthPixels * 0.90f).toInt()) else LinearLayout.LayoutParams.MATCH_PARENT,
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
        setText(ServerConfigStore.getActiveUrl(this@showServerSetupScreen) ?: "")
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

    var connectBtnRef: Button? = null
    var refreshSetupFocusOrderRef: (() -> Unit)? = null
    fun triggerConnect(rawUrl: String, @Suppress("UNUSED_PARAMETER") receivedFromPhoneQr: Boolean = false) {
        val activeConnectBtn = connectBtnRef ?: return
        if (!activeConnectBtn.isEnabled) return
        val normalized = ServerConfigStore.normalizeAndValidateHttpsUrl(rawUrl)
        if (normalized == null) {
            setupBotStartBtn.visibility = View.GONE
            refreshSetupFocusOrderRef?.invoke()
            feedbackText.setTextColor(Color.parseColor("#F87171"))
            feedbackText.text = "Bitte eine gültige HTTPS-URL eingeben (z. B. https://dein-worker.workers.dev)."
            return
        }
        activeConnectBtn.isEnabled = false
        setupBotStartBtn.visibility = View.GONE
        refreshSetupFocusOrderRef?.invoke()
        feedbackText.setTextColor(Color.parseColor("#38BDF8"))
        feedbackText.text = "Prüfe Erreichbarkeit (GET /health) & Uhrzeit auf $normalized …"
        Thread {
            val (ok, msg) = ServerConfigStore.testServerReachability(normalized, this@showServerSetupScreen)
            val previousOrigin = ServerConfigStore.extractOrigin(
                ServerConfigStore.getActiveUrl(this@showServerSetupScreen)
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
                    keystoreVault.clearSessionAndKeys(preserveDeviceIdentity = true)
                    keystoreVault.resetTofuPinForServerSwitch()
                    cachedPairedKeyringState = false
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
                activeConnectBtn.isEnabled = true
                if (ok && tofuResetFailureMsg == null) {
                    ServerConfigStore.saveActiveUrl(this@showServerSetupScreen, normalized)
                    configuredServerOrigin = nextOrigin
                    Toast.makeText(this@showServerSetupScreen, "Server geprüft ✓ — weiter zu Schritt 2 …", Toast.LENGTH_SHORT).show()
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
                    refreshSetupFocusOrderRef?.invoke()
                    val handledDedicated = handleOnboardingTranslatedError(
                        translated = translated,
                        preferredOrigin = normalized
                    )
                    if (!handledDedicated && translated.showOpenBotStartButton) {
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
        val isEnterKey = event != null &&
            (event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) &&
            event.action == KeyEvent.ACTION_DOWN
        if (isImeConfirm || isEnterKey) {
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager
            imm?.hideSoftInputFromWindow(urlInput.windowToken, 0)
            triggerConnect(urlInput.text.toString(), receivedFromPhoneQr = false)
            true
        } else {
            false
        }
    }

    val connectBtn = createCinemaButton("Server prüfen & weiter (Schritt 2)", primary = true) {
        triggerConnect(urlInput.text.toString(), receivedFromPhoneQr = false)
    }
    connectBtnRef = connectBtn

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
            setNativeOverlayVisibility(setupOverlay, false)
            updateStatusBarVisibility()
            restoreFocusAfterNativeOverlay()
        }
    } else {
        null
    }
    val tvRowButtons = mutableListOf<Button>()
    var approveSecondDeviceBtnRef: Button? = null
    if (isTvSetup) {
        actionRow.addView(connectBtn)
        actionRow.addView(spaceView(dp(10)))
        actionRow.addView(offlineModeBtn)
        tvRowButtons.add(connectBtn)
        tvRowButtons.add(offlineModeBtn)
        if (cancelSetupBtn != null) {
            actionRow.addView(spaceView(dp(10)))
            actionRow.addView(cancelSetupBtn)
            tvRowButtons.add(cancelSetupBtn)
        }
        chainHorizontalFocusOrder(tvRowButtons)
    } else {
        val mobileBtnLp = { topGap: Int ->
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = topGap }
        }
        actionRow.addView(connectBtn, mobileBtnLp(0))
        val approveSecondDeviceBtn = createCinemaButton("TV / 2. Gerät freigeben (V1.4)", primary = false) {
            showNativeApprovePairingDialog(preferredOrigin = configuredServerOrigin)
        }.apply {
            visibility = if (cachedPairedKeyringState == true) View.VISIBLE else View.GONE
        }
        approveSecondDeviceBtnRef = approveSecondDeviceBtn
        actionRow.addView(approveSecondDeviceBtn, mobileBtnLp(dp(10)))
        if (cachedPairedKeyringState == null) {
            // Strictly offload Keystore read off Main Thread!
            activityScope.launch(Dispatchers.IO) {
                val hasKey = runCatching { keystoreVault.hasAnyLiveAppKey() }.getOrDefault(false)
                withContext(Dispatchers.Main) {
                    if (!isFinishing && !isDestroyed && setupOverlay.visibility == View.VISIBLE) {
                        approveSecondDeviceBtn.visibility = if (hasKey) View.VISIBLE else View.GONE
                        refreshSetupFocusOrderRef?.invoke()
                    }
                }
            }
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
    val recentButtons = mutableListOf<Button>()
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
            recentButtons.add(recBtn)
        }
    }

    refreshSetupFocusOrderRef = {
        if (isTvSetup) {
            chainHorizontalFocusOrder(tvRowButtons)
            val verticalChain = buildList {
                add(urlInput)
                add(setupBotStartBtn)
                add(connectBtn)
                addAll(recentButtons)
            }
            chainVerticalFocusOrder(verticalChain)
            val upTargetId = if (setupBotStartBtn.visibility == View.VISIBLE) setupBotStartBtn.id else urlInput.id
            val firstRecentId = recentButtons.firstOrNull()?.id
            tvRowButtons.forEach { btn ->
                btn.nextFocusUpId = upTargetId
                btn.nextFocusDownId = firstRecentId ?: btn.id
            }
        } else {
            val mobileOrder = buildList {
                add(urlInput)
                add(setupBotStartBtn)
                add(connectBtn)
                approveSecondDeviceBtnRef?.let { add(it) }
                add(offlineModeBtn)
                cancelSetupBtn?.let { add(it) }
                addAll(recentButtons)
            }
            chainVerticalFocusOrder(mobileOrder)
        }
    }
    refreshSetupFocusOrderRef?.invoke()

    // Lokaler WLAN-QR-Code zum Senden der URL vom Handy (0 Worker-Last!) -> Wechselt automatisch in Schritt 2 (SAS-Pairing)!
    val onQrUrlReceived: (String) -> Unit = { receivedUrl ->
        mainHandler.post {
            if (isFinishing || isDestroyed || setupOverlay.visibility != View.VISIBLE) return@post
            if (!connectBtn.isEnabled) return@post
            urlInput.setText(receivedUrl)
            Toast.makeText(
                this@showServerSetupScreen,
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
    setNativeOverlayVisibility(setupOverlay, true)
    updateStatusBarVisibility()
    if (isTvSetup) {
        connectBtn.requestFocus()
    } else {
        urlInput.requestFocus()
    }
}

internal fun MainActivity.refreshLanQrSetupSectionInPlace() {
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

internal fun MainActivity.buildLanQrSetupSection(onUrlReceived: (String) -> Unit): View? {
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

internal fun MainActivity.stopLanQrSetupServer() {
    lanQrSetupServer?.stop()
    lanQrSetupServer = null
}
