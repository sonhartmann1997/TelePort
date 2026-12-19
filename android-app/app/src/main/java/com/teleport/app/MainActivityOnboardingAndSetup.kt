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
        pairingOverlay.visibility = View.GONE
    }
    updateSensitiveOverlayFlagSecure()
    updateKeepScreenOnFlag()
    updateStatusBarVisibility()
    if (isWebViewInitialized() && setupOverlay.visibility != View.VISIBLE) {
        webView.requestFocus()
    }
}

/**
 * Step 2 of the 3-Step First-Start Card:
 * Native 2-Step-SAS-Pairing Overlay (`POST /api/v1/pairing/start` -> `/api/v1/pairing/poll`).
 * Shows a large QR code + pairing code + 5-character SAS comparison code, enables `FLAG_SECURE`
 * while visible, translates Worker/network errors cleanly, and advances to Step 3 (Initial Catalog Sync).
 */
internal fun MainActivity.showNativeSasPairingOverlay(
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
                            this@showNativeSasPairingOverlay,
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
internal fun MainActivity.showNativeInviteCodeDialog(preferredOrigin: String? = null) {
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
                        val saved = ServerConfigStore.saveActiveUrl(this@showNativeInviteCodeDialog, res.workerOrigin)
                        if (!saved.isNullOrBlank()) {
                            configuredServerOrigin = ServerConfigStore.extractOrigin(saved)
                        }
                    }
                    Toast.makeText(this@showNativeInviteCodeDialog, res.message, Toast.LENGTH_LONG).show()
                    if (res.hasLiveAppKey) {
                        cachedPairedKeyringState = true
                        hidePairingOverlay()
                        reloadOrLoadActiveUrl()
                    }
                } catch (err: Exception) {
                    Toast.makeText(
                        this@showNativeInviteCodeDialog,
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
internal fun MainActivity.showNativeApprovePairingDialog(preferredOrigin: String? = null) {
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
                    val sasDialog = AlertDialog.Builder(this@showNativeApprovePairingDialog)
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
                                        this@showNativeApprovePairingDialog,
                                        "Gerät „${lookup.deviceName}“ erfolgreich gekoppelt & 0x02-Schlüssel übertragen!",
                                        Toast.LENGTH_LONG
                                    ).show()
                                } catch (commitErr: Exception) {
                                    Toast.makeText(
                                        this@showNativeApprovePairingDialog,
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
                        this@showNativeApprovePairingDialog,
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
internal fun MainActivity.showNativeTdlibQrOverlay(customQrLink: String? = null) {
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
            if (isWebViewInitialized()) {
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
            if (isWebViewInitialized()) {
                webView.requestFocus()
            }
        }
    )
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
                currentWebViewOrigin = MainActivity.LOCAL_ASSET_ORIGIN
                freshWebView.loadUrl(MainActivity.LOCAL_SHELL_INDEX_URL)
                freshWebView.requestFocus()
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
        errorOverlay.visibility = View.GONE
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

internal fun MainActivity.buildErrorOverlay(): LinearLayout {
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

internal fun MainActivity.showServerSetupScreen(canCancel: Boolean) {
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
    setupOverlay.visibility = View.VISIBLE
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
