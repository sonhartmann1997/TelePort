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
import kotlinx.coroutines.ensureActive
import android.text.InputType
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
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
import kotlinx.coroutines.CancellationException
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
import java.security.NoSuchAlgorithmException
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Arrays
import java.util.Date
import java.util.Locale
import com.teleport.app.TeleportKeystoreVault.Companion.ClockNotSyncedException
import kotlin.math.sqrt

private data class NativeStatusAmpelData(
    val clockNotSynced: Boolean,
    val paired: Boolean,
    val userHashShort: String,
    val currentKeyVersion: Int,
    val hasUserKey: Boolean,
    val hasSessionToken: Boolean,
    val serverOrigin: String,
    val isOfflineMode: Boolean,
    val tofuFingerprint8: String,
    val serverClockOffsetMs: Long,
    val isTvLeaf: Boolean,
    val deviceIdShort: String,
    val tdlibReady: Boolean,
    val tdlibWaitingForByo: Boolean,
    val tdlibStateLabel: String,
    val tgApiSourceLabel: String,
    val catalogCount: Int,
    val movieCount: Int = 0,
    val seriesCount: Int = 0,
    val lastRevisionId: Long,
    val dbEpochId: String,
    val lastSyncUpdatedAt: Long
)

internal fun MainActivity.createStandardTvDialog(
    flagSecure: Boolean = false,
    cancelable: Boolean = true,
    rememberFocus: Boolean = true,
    shouldRestoreFocusOnDismiss: () -> Boolean = { true },
    onDismissExtra: (() -> Unit)? = null,
    configureBuilder: ((AlertDialog.Builder) -> Unit)? = null
): AlertDialog {
    if (rememberFocus) {
        rememberFocusBeforeNativeOverlay()
    }
    val builder = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
    configureBuilder?.invoke(builder)
    val dialog = builder.create()
    dialog.setCancelable(cancelable)
    if (flagSecure) {
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    dialog.setOnKeyListener { dlg, keyCode, event ->
        if (keyCode == KeyEvent.KEYCODE_BUTTON_B) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && cancelable) {
                dlg.dismiss()
            }
            true
        } else {
            false
        }
    }
    dialog.setOnDismissListener {
        onDismissExtra?.invoke()
        if (rememberFocus && shouldRestoreFocusOnDismiss()) {
            restoreFocusAfterNativeOverlay()
        }
    }
    return dialog
}

internal fun MainActivity.showStandardTvDialog(
    dialog: AlertDialog,
    flagSecure: Boolean = false,
    applyResponsiveWindow: Boolean = true,
    initialFocusView: View? = null
) {
    if (flagSecure) {
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    dialog.show()
    if (flagSecure) {
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    if (applyResponsiveWindow) {
        configureResponsiveDialogWindow(dialog)
    }
    initialFocusView?.requestFocus()
}

internal fun MainActivity.hideSoftKeyboardFromView(view: View?) {
    val target = view ?: currentFocus ?: return
    try {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(target.windowToken, 0)
    } catch (_e: Exception) {}
}

internal fun MainActivity.configureTvEditTextIme(
    editText: EditText,
    imeAction: Int,
    nextFocusTarget: (() -> View?)? = null,
    onDoneAction: (() -> Unit)? = null
) {
    editText.imeOptions = imeAction or EditorInfo.IME_FLAG_NO_EXTRACT_UI
    editText.setOnEditorActionListener { v, actionId, event ->
        val isEnterKey = event != null &&
            event.action == KeyEvent.ACTION_DOWN &&
            (event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)
        val matchesAction = actionId == imeAction ||
            actionId == EditorInfo.IME_ACTION_DONE ||
            actionId == EditorInfo.IME_ACTION_GO ||
            actionId == EditorInfo.IME_ACTION_NEXT ||
            isEnterKey
        if (!matchesAction) return@setOnEditorActionListener false
        if (imeAction == EditorInfo.IME_ACTION_NEXT) {
            val nextView = nextFocusTarget?.invoke()
            if (nextView != null) {
                if (nextView !is EditText) {
                    hideSoftKeyboardFromView(v)
                }
                nextView.requestFocus()
                return@setOnEditorActionListener true
            }
        }
        hideSoftKeyboardFromView(v)
        onDoneAction?.invoke()
        true
    }
}

private fun isViewDescendantOf(view: View?, ancestor: View): Boolean {
    var current: View? = view
    while (current != null) {
        if (current === ancestor) return true
        current = current.parent as? View
    }
    return false
}

/**
 * 4-Point System Status Dialog analogous to the Web App Status Ampel:
 * 1. Anmeldung & Schlüsselbund
 * 2. Server & TOFU-Schutz (8-Zeichen-Fingerprint)
 * 3. Gerät (Leaf 0x01 / Primary) & Telegram/BYO-API-Status
 * 4. Lokaler SQLCipher-Katalogstand & letzter Sync-Zeitpunkt
 *
 * Loaded 100 % asynchronously on `Dispatchers.IO` — ZERO Keystore, SQLCipher, or file I/O on Main Thread.
 */
internal fun MainActivity.openNativeStatusAmpelDialog() {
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
        setPadding(dp(20), dp(18), dp(20), dp(18))
    }
    scroll.addView(container)

    val lpFull = { topGap: Int ->
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = topGap }
    }

    val titleView = TextView(this).apply {
        text = "🚦 System-Status (4-Punkte-Ampel)"
        setTextColor(Color.WHITE)
        textSize = if (isTv) 21f else 19f
        typeface = Typeface.DEFAULT_BOLD
    }
    val subView = TextView(this).apply {
        text = "v${BuildConfig.VERSION_NAME} · $platformName · Alle Daten werden verschlüsselt im Hintergrund geladen"
        setTextColor(Color.parseColor("#94A3B8"))
        textSize = 12.5f
        setPadding(0, dp(4), 0, dp(12))
    }
    container.addView(titleView)
    container.addView(subView)

    val cardsHost = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
    }
    val loadingView = TextView(this).apply {
        text = "⏳ Lese Hardware-Tresor, TOFU-Pin, Telegram/BYO-Status & SQLCipher-Katalogstand …"
        setTextColor(Color.parseColor("#38BDF8"))
        textSize = 14f
        setPadding(dp(12), dp(16), dp(12), dp(16))
    }
    cardsHost.addView(loadingView)
    container.addView(cardsHost, lpFull(0))

    fun buildStatusPointCard(
        indexTitle: String,
        badgeLabel: String,
        badgeColorHex: String,
        bodyText: String
    ): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#060A14"))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), Color.parseColor("#1E293B"))
            }
            setPadding(dp(14), dp(11), dp(14), dp(11))
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = indexTitle
            setTextColor(Color.WHITE)
            textSize = if (isTv) 15.5f else 14.5f
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val badgeTv = TextView(this).apply {
            text = badgeLabel
            setTextColor(Color.WHITE)
            textSize = 11.5f
            typeface = Typeface.DEFAULT_BOLD
            background = GradientDrawable().apply {
                setColor(Color.parseColor(badgeColorHex))
                cornerRadius = dp(10).toFloat()
            }
            setPadding(dp(9), dp(3), dp(9), dp(3))
        }
        header.addView(titleTv)
        header.addView(badgeTv)

        val bodyTv = TextView(this).apply {
            text = bodyText
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = if (isTv) 13.5f else 12.5f
            setPadding(0, dp(6), 0, 0)
        }
        card.addView(header)
        card.addView(bodyTv)
        return card
    }

    val syncNowBtn = createCinemaButton("🔄 Katalog jetzt synchronisieren", primary = true) {
        dialog.dismiss()
        triggerBackgroundCatalogDeltaSync(showFeedbackOnError = true)
    }
    val repairSyncBtn = createCinemaButton("🛠️ Voll-Sync (Self-Heal / Lücken schließen)", primary = false) {
        dialog.dismiss()
        triggerFullCatalogRepairSync()
    }
    val tdlibByoBtn = createCinemaButton("⚡ Telegram / BYO-API-Daten verwalten", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showNativeTdlibQrOverlay()
    }
    val pairBtn = createCinemaButton("🔑 2-Schritt-SAS-Pairing / Kopplung", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showNativeSasPairingOverlay(autoAdvanceToTdlibQr = true)
    }
    val serverBtn = createCinemaButton("🌐 Server-URL & Einrichtung", primary = false) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showServerSetupScreen(canCancel = configuredServerOrigin != null)
    }
    val closeBtn = createCinemaButton("Schließen", primary = false) {
        dialog.dismiss()
    }

    container.addView(syncNowBtn, lpFull(dp(14)))
    container.addView(repairSyncBtn, lpFull(dp(8)))
    container.addView(tdlibByoBtn, lpFull(dp(8)))
    container.addView(pairBtn, lpFull(dp(8)))
    container.addView(serverBtn, lpFull(dp(8)))
    container.addView(closeBtn, lpFull(dp(8)))
    chainVerticalFocusOrder(listOf(syncNowBtn, repairSyncBtn, tdlibByoBtn, pairBtn, serverBtn, closeBtn))

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = syncNowBtn)

    activityScope.launch {
        val statusData = withContext(Dispatchers.IO) {
            val activeOrigin = configuredServerOrigin
                ?: ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(this@openNativeStatusAmpelDialog))
                ?: TeleportOfflineShellManager.DEFAULT_OFFLINE_HTTPS_ORIGIN
            val isOffline = ServerConfigStore.isOfflineOrigin(activeOrigin)
            val tdManager = TelePortApplication.tdLibManager(this@openNativeStatusAmpelDialog)
            val tdState = tdManager.authUiState.value
            val tdReady = tdState is TdLibManager.AuthUiState.Ready
            val tdWaitingByo = tdState is TdLibManager.AuthUiState.WaitingForApiCredentials
            val tdStateLabel = when (tdState) {
                is TdLibManager.AuthUiState.Ready -> "Verbunden (ID #${tdState.tgUserId})"
                is TdLibManager.AuthUiState.WaitingForApiCredentials -> "Eigene Telegram API-Daten (BYO) erforderlich"
                is TdLibManager.AuthUiState.WaitQrCode -> "Wartet auf QR-Code-Scan"
                is TdLibManager.AuthUiState.WaitPhoneNumber -> "Wartet auf Telefonnummer"
                is TdLibManager.AuthUiState.WaitCode -> "Wartet auf Bestätigungscode"
                is TdLibManager.AuthUiState.WaitPassword -> "Wartet auf 2FA-Passwort"
                is TdLibManager.AuthUiState.FatalError -> "Fehler: ${TeleportErrorTranslator.translateMessage(tdState.message).userMessage.take(80)}"
                else -> "Initialisiert / Bereit für Login"
            }

            if (!keystoreVault.isClockSyncedForKeystore()) {
                return@withContext NativeStatusAmpelData(
                    clockNotSynced = true,
                    paired = cachedPairedKeyringState == true,
                    userHashShort = "—",
                    currentKeyVersion = 0,
                    hasUserKey = false,
                    hasSessionToken = false,
                    serverOrigin = activeOrigin,
                    isOfflineMode = isOffline,
                    tofuFingerprint8 = "—",
                    serverClockOffsetMs = authClient.getServerTimeOffsetMs(),
                    isTvLeaf = isTv,
                    deviceIdShort = "—",
                    tdlibReady = tdReady,
                    tdlibWaitingForByo = tdWaitingByo,
                    tdlibStateLabel = tdStateLabel,
                    tgApiSourceLabel = "Wartet auf Geräteuhr (NTP)",
                    catalogCount = 0,
                    lastRevisionId = 0L,
                    dbEpochId = "—",
                    lastSyncUpdatedAt = 0L
                )
            }

            try {
                val snap = keystoreVault.getSnapshot()
                try {
                    val tgApiStatus = runCatching { tdManager.getTgApiCredentialStatusJson() }.getOrNull()
                    val apiSource = tgApiStatus?.optString("source", "none").orEmpty()
                    val customId = tgApiStatus?.optInt("custom_api_id", 0) ?: 0
                    val serverId = tgApiStatus?.optInt("server_api_id", 0) ?: 0
                    val apiLabel = when (apiSource) {
                        "custom" -> "Eigene BYO-Daten (API-ID #$customId · Hardware-Keystore)"
                        "server" -> "Server-API (API-ID #$serverId · /vault/config)"
                        else -> "Nicht konfiguriert — bitte eigene BYO-API-Daten eingeben"
                    }
                    val syncMeta = runCatching { catalogDb.getSyncMeta() }.getOrNull()
                    val count = runCatching { catalogDb.getTotalActiveCatalogCount() }.getOrDefault(0)
                    val movieCnt = runCatching { catalogDb.getCatalogCountByType("movie") }.getOrDefault(0)
                    val seriesCnt = runCatching { catalogDb.getCatalogCountByType("tv") }.getOrDefault(0)
                    NativeStatusAmpelData(
                        clockNotSynced = false,
                        paired = !snap.userHash.isNullOrBlank() && snap.liveAppKeys.isNotEmpty(),
                        userHashShort = snap.userHash?.take(10)?.ifBlank { "—" } ?: "—",
                        currentKeyVersion = snap.currentKeyVersion,
                        hasUserKey = snap.userPrivateKey != null,
                        hasSessionToken = !snap.sessionToken.isNullOrBlank(),
                        serverOrigin = activeOrigin,
                        isOfflineMode = isOffline,
                        tofuFingerprint8 = TeleportKeystoreVault.formatShortFingerprint8(snap.adminEd25519PubkeyB64u),
                        serverClockOffsetMs = authClient.getServerTimeOffsetMs(),
                        isTvLeaf = isTv,
                        deviceIdShort = snap.deviceId.take(12),
                        tdlibReady = tdReady,
                        tdlibWaitingForByo = tdWaitingByo,
                        tdlibStateLabel = tdStateLabel,
                        tgApiSourceLabel = apiLabel,
                        catalogCount = count,
                        movieCount = movieCnt,
                        seriesCount = seriesCnt,
                        lastRevisionId = syncMeta?.lastRevisionId ?: 0L,
                        dbEpochId = syncMeta?.dbEpochId?.ifBlank { "—" } ?: "—",
                        lastSyncUpdatedAt = syncMeta?.updatedAt ?: 0L
                    )
                } finally {
                    snap.zeroizeSensitiveCopies()
                }
            } catch (_clockErr: ClockNotSyncedException) {
                NativeStatusAmpelData(
                    clockNotSynced = true,
                    paired = cachedPairedKeyringState == true,
                    userHashShort = "—",
                    currentKeyVersion = 0,
                    hasUserKey = false,
                    hasSessionToken = false,
                    serverOrigin = activeOrigin,
                    isOfflineMode = isOffline,
                    tofuFingerprint8 = "—",
                    serverClockOffsetMs = authClient.getServerTimeOffsetMs(),
                    isTvLeaf = isTv,
                    deviceIdShort = "—",
                    tdlibReady = tdReady,
                    tdlibWaitingForByo = tdWaitingByo,
                    tdlibStateLabel = tdStateLabel,
                    tgApiSourceLabel = "Wartet auf Geräteuhr (NTP)",
                    catalogCount = 0,
                    lastRevisionId = 0L,
                    dbEpochId = "—",
                    lastSyncUpdatedAt = 0L
                )
            }
        }
        if (isFinishing || isDestroyed || !dialog.isShowing) return@launch
        cardsHost.removeAllViews()

        // Punkt 1: Anmeldung & Schlüsselbund
        val p1Badge = when {
            statusData.clockNotSynced -> Pair("NTP wartet", "#D97706")
            statusData.paired -> Pair("Aktiv ✓", "#059669")
            else -> Pair("Nicht gekoppelt", "#DC2626")
        }
        val p1Body = when {
            statusData.clockNotSynced ->
                "Geräteuhr noch nicht synchronisiert (Pre-NTP). Lokaler Tresor bleibt geschützt und wird automatisch geladen."
            statusData.paired ->
                "Konto: ${statusData.userHashShort}… · Key-Version v${statusData.currentKeyVersion} · " +
                    "Sitzung: ${if (statusData.hasSessionToken) "Aktiv" else "Wird erneuert"} · " +
                    "Privatschlüssel: ${if (statusData.hasUserKey) "Im Hardware-Keystore" else "Fehlt"}"
            else ->
                "Noch kein Schlüsselbund vorhanden. Starte das 2-Schritt-SAS-Pairing über dein Hauptgerät."
        }
        cardsHost.addView(buildStatusPointCard("1. Anmeldung & Schlüsselbund", p1Badge.first, p1Badge.second, p1Body), lpFull(0))

        // Punkt 2: Server & TOFU-Pin
        val p2Badge = when {
            statusData.isOfflineMode -> Pair("0-Worker Offline", "#D97706")
            statusData.tofuFingerprint8 != "—" -> Pair("TOFU gepinnt ✓", "#059669")
            else -> Pair("Pin ausstehend", "#D97706")
        }
        val p2Body = if (statusData.isOfflineMode) {
            "Modus: Lokale Offline-GUI (0-Worker)\nTOFU-Admin-Pin: ${statusData.tofuFingerprint8}${if (statusData.tofuFingerprint8 != "—") "…" else ""}"
        } else {
            val offsetSec = statusData.serverClockOffsetMs / 1000L
            "Server: ${statusData.serverOrigin}\n" +
                "Admin-TOFU-Fingerprint: ${statusData.tofuFingerprint8}${if (statusData.tofuFingerprint8 != "—") "…" else ""} · Uhr-Abweichung: ${if (offsetSec >= 0) "+$offsetSec" else "$offsetSec"} s"
        }
        cardsHost.addView(buildStatusPointCard("2. Server & TOFU-Sicherheit", p2Badge.first, p2Badge.second, p2Body), lpFull(dp(8)))

        // Punkt 3: Gerät (Leaf/Primary) & Telegram/BYO-Status
        val p3Badge = when {
            statusData.tdlibReady -> Pair("TDLib bereit ✓", "#059669")
            statusData.tdlibWaitingForByo -> Pair("BYO nötig", "#DC2626")
            else -> Pair("Login offen", "#D97706")
        }
        val roleText = if (statusData.isTvLeaf) {
            "Fire TV / Android TV (Leaf 0x01 · strikt ohne user_psk)"
        } else {
            "Smartphone / Tablet (Primary-fähig)"
        }
        val p3Body = "Rolle: $roleText · Geräte-ID: ${statusData.deviceIdShort}…\n" +
            "Telegram (TDLib): ${statusData.tdlibStateLabel}\n" +
            "API-Quelle: ${statusData.tgApiSourceLabel}"
        cardsHost.addView(buildStatusPointCard("3. Gerät & Telegram / BYO-API", p3Badge.first, p3Badge.second, p3Body), lpFull(dp(8)))

        // Punkt 4: Lokaler SQLCipher-Katalogstand & letzter Sync-Zeitpunkt
        val p4Badge = when {
            statusData.catalogCount > 0 -> Pair("${formatCountDe(statusData.catalogCount)} Titel", "#059669")
            else -> Pair("Leer / Sync offen", "#D97706")
        }
        val syncTimeStr = if (statusData.lastSyncUpdatedAt > 0L) {
            try {
                SimpleDateFormat("dd.MM.yyyy, HH:mm 'Uhr'", Locale.GERMANY).format(Date(statusData.lastSyncUpdatedAt))
            } catch (_e: Exception) {
                "Vorhanden"
            }
        } else {
            "Noch kein Sync abgeschlossen"
        }
        val splitSuffix = if (statusData.movieCount > 0 || statusData.seriesCount > 0) {
            " (${formatCountDe(statusData.movieCount)} Filme · ${formatCountDe(statusData.seriesCount)} Serien)"
        } else {
            ""
        }
        val p4Body = "SQLCipher-Katalog: ${formatCountDe(statusData.catalogCount)} Titel$splitSuffix · Rev #${statusData.lastRevisionId}\n" +
            "Letzter Sync: $syncTimeStr · Epoche: ${statusData.dbEpochId.take(12)}"
        cardsHost.addView(buildStatusPointCard("4. Lokaler Katalog & Sync", p4Badge.first, p4Badge.second, p4Body), lpFull(dp(8)))

        if (statusData.tdlibWaitingForByo) {
            tdlibByoBtn.text = "⚠️ Eigene Telegram API-Daten (BYO) jetzt eingeben"
        }
    }
}

internal fun MainActivity.openNativeOptionsDialog() {
    var suppressFocusRestoreOnDismiss = false
    val dialog = createStandardTvDialog(
        shouldRestoreFocusOnDismiss = { !suppressFocusRestoreOnDismiss }
    )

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
    val activeProfile = HouseholdProfileStore.getActiveProfile(this)
    val tdReady = isTdlibSessionReady
    val subtitleView = TextView(this).apply {
        text = "v${BuildConfig.VERSION_NAME} · $platformName · Katalog: lade …\nProfil: ${activeProfile.avatarEmoji} ${activeProfile.name} · Telegram (TDLib): ${if (tdReady) "Verbunden" else "Nicht angemeldet"}"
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

    val statusAmpelCard = createActionCardButton(
        emoji = "🚦",
        title = "System-Status (4-Punkte-Ampel)",
        subtitle = "Anmeldung, Server-TOFU-Fingerprint, Leaf/BYO-API-Status & SQLCipher-Katalogstand",
        badgeText = if (tdReady) "Bereit" else "Prüfen",
        primary = true
    ) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        openNativeStatusAmpelDialog()
    }
    container.addView(statusAmpelCard, cardLp(0))

    secHeader("1. Haushalt, Jugendschutz & Upload")
    val profilesCard = createActionCardButton(
        emoji = "👤",
        title = "Profile, FSK-PIN & Gastpass",
        subtitle = "Profile wechseln (max. 5), Kinder-FSK-PIN setzen oder 24h/7d-Gastpass verwalten",
        badgeText = "${activeProfile.avatarEmoji} FSK ${activeProfile.maxFskAge}",
        primary = false
    ) {
        suppressFocusRestoreOnDismiss = true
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
        suppressFocusRestoreOnDismiss = true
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
        suppressFocusRestoreOnDismiss = true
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
        suppressFocusRestoreOnDismiss = true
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
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showNativeSasPairingOverlay(autoAdvanceToTdlibQr = true)
    }
    val tdlibQrCard = createActionCardButton(
        emoji = "⚡",
        title = "Telegram-Konto (TDLib QR-Login & BYO)",
        subtitle = "Für schnelles Direkt-Streaming, eigene API-Daten (BYO) und 14-Tage-Keep-Alive",
        badgeText = if (tdReady) "Verbunden" else "Login nötig",
        primary = false
    ) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        showNativeTdlibQrOverlay()
    }
    val setupCard = createActionCardButton(
        emoji = "🌐",
        title = "Server-Adresse & QR-Setup",
        subtitle = "Cloudflare-Worker-URL ändern oder ohne Tippen vom Smartphone scannen",
        primary = false
    ) {
        suppressFocusRestoreOnDismiss = true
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
    val updateCard = createActionCardButton(
        emoji = "⬇️",
        title = "App-Update prüfen & installieren",
        subtitle = "Prüft deinen Server auf neue TelePort-APKs inkl. SHA-256- & Signatur-Verifikation",
        badgeText = "v${BuildConfig.VERSION_NAME}",
        primary = false
    ) {
        suppressFocusRestoreOnDismiss = true
        dialog.dismiss()
        openNativeAppUpdateDialog()
    }
    val cacheCard = createActionCardButton(
        emoji = "🧹",
        title = "Bild- & Browser-Cache leeren",
        subtitle = "Gibt Zwischenspeicher auf 1-GB-TV-Sticks frei (Logins & Keys bleiben sicher)",
        primary = false
    ) {
        dialog.dismiss()
        if (isWebViewInitialized()) {
            webView.clearCache(true)
        }
        TeleportImageCache.clearAllCaches(this)
        Toast.makeText(this, "Cache geleert", Toast.LENGTH_SHORT).show()
        reloadOrLoadActiveUrl()
    }
    val statusBarToggleCard = createActionCardButton(
        emoji = "🧭",
        title = "Native Statusleiste oben",
        subtitle = "Standardmäßig ausgeblendet für die reine TelePort-Weboberfläche (optional einblendbar)",
        badgeText = if (statusBarUserHidden) "Aus" else "Ein",
        primary = false
    ) {
        statusBarUserHidden = !statusBarUserHidden
        updateStatusBarVisibility()
        dialog.dismiss()
        Toast.makeText(
            this,
            if (statusBarUserHidden) "Native Statusleiste ausgeblendet" else "Native Statusleiste eingeblendet",
            Toast.LENGTH_SHORT
        ).show()
    }
    container.addView(reloadCard, cardLp(0))
    container.addView(offlineGuiCard, cardLp(dp(8)))
    container.addView(updateCard, cardLp(dp(8)))
    container.addView(cacheCard, cardLp(dp(8)))
    container.addView(statusBarToggleCard, cardLp(dp(8)))

    val closeBtn = createCinemaButton("Schließen", primary = false) {
        dialog.dismiss()
    }
    container.addView(closeBtn, cardLp(dp(14)))
    chainVerticalFocusOrder(
        listOf(
            statusAmpelCard,
            profilesCard,
            uploaderCard,
            offlineLanCard,
            cinemaCard,
            sasPairCard,
            tdlibQrCard,
            setupCard,
            reloadCard,
            offlineGuiCard,
            updateCard,
            cacheCard,
            statusBarToggleCard,
            closeBtn
        )
    )

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = statusAmpelCard)

    // Load local SQLCipher catalog count strictly off Main Thread!
    activityScope.launch {
        val count = withContext(Dispatchers.IO) {
            runCatching { catalogDb.getTotalActiveCatalogCount() }.getOrDefault(0)
        }
        if (!isFinishing && !isDestroyed && dialog.isShowing) {
            subtitleView.text = "v${BuildConfig.VERSION_NAME} · $platformName · Katalog: ${formatCountDe(count)} Filme/Serien\nProfil: ${activeProfile.avatarEmoji} ${activeProfile.name} · Telegram (TDLib): ${if (tdReady) "Verbunden" else "Nicht angemeldet"}"
        }
    }
}

internal fun MainActivity.openNativeAppUpdateDialog() {
    if (isFinishing || isDestroyed) return
    if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
        Toast.makeText(this, "Gast-Profil: App-Updates sind gesperrt.", Toast.LENGTH_SHORT).show()
        return
    }
    activeApkUpdateJob?.cancel()
    var downloadInFlight = false
    var handingOffVerifiedApk = false
    val dialog = createStandardTvDialog(
        onDismissExtra = {
            activeApkUpdateJob?.cancel()
            if (downloadInFlight && !handingOffVerifiedApk) {
                downloadInFlight = false
                activityScope.launch(Dispatchers.IO) {
                    TeleportAppUpdater.cleanupStaleAndFailedApks(applicationContext)
                }
            }
        }
    )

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

    val validatedOrigin = resolveValidatedUpdateOrigin()
    val titleView = TextView(this).apply {
        text = "⬇️ TelePort App-Update"
        setTextColor(Color.WHITE)
        textSize = if (isTvPlatform()) 20f else 18f
        typeface = Typeface.DEFAULT_BOLD
    }
    val metaView = TextView(this).apply {
        text = "Installiert: v${BuildConfig.VERSION_NAME} (Build #${BuildConfig.VERSION_CODE}) · $platformName\nUpdate-Server: ${validatedOrigin ?: "Nicht konfiguriert (Offline-Modus)"}"
        setTextColor(Color.parseColor("#94A3B8"))
        textSize = 12.5f
        setPadding(0, dp(4), 0, dp(10))
    }
    val statusView = TextView(this).apply {
        text = if (validatedOrigin != null) {
            "Prüfe $validatedOrigin/api/apk/version …"
        } else {
            "Kein HTTPS-Worker-Server konfiguriert. Bitte zuerst unter \"Server-Adresse & QR-Setup\" deine TelePort-URL eintragen (appassets.androidplatform.net wird für Updates blockiert)."
        }
        setTextColor(Color.parseColor("#E2E8F0"))
        textSize = 13.5f
        setPadding(dp(12), dp(10), dp(12), dp(10))
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#1E293B"))
            cornerRadius = dp(10).toFloat()
        }
    }
    val progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = 100
        progress = 0
        isIndeterminate = validatedOrigin != null
        visibility = if (validatedOrigin != null) View.VISIBLE else View.GONE
    }
    container.addView(titleView)
    container.addView(metaView)
    container.addView(statusView)
    container.addView(
        progressBar,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(10)
        }
    )

    var latestCheckInfo: TeleportAppUpdater.UpdateCheckInfo? = null

    val installBtn = createCinemaButton("⬇️ Herunterladen & verifizieren", primary = true) { }
    installBtn.visibility = View.GONE
    val recheckBtn = createCinemaButton("🔄 Erneut prüfen", primary = false) { }
    val closeBtn = createCinemaButton("Schließen", primary = false) {
        activeApkUpdateJob?.cancel()
        dialog.dismiss()
    }

    val btnLp = { topGap: Int ->
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = topGap
        }
    }
    container.addView(installBtn, btnLp(dp(12)))
    container.addView(recheckBtn, btnLp(dp(8)))
    container.addView(closeBtn, btnLp(dp(8)))

    fun refreshFocusChain() {
        val focusables = mutableListOf<View>()
        if (installBtn.visibility == View.VISIBLE && installBtn.isEnabled) focusables.add(installBtn)
        if (recheckBtn.visibility == View.VISIBLE && recheckBtn.isEnabled) focusables.add(recheckBtn)
        focusables.add(closeBtn)
        chainVerticalFocusOrder(focusables)
    }

    fun startCheck() {
        val origin = resolveValidatedUpdateOrigin()
        if (origin == null) {
            progressBar.visibility = View.GONE
            installBtn.visibility = View.GONE
            statusView.text = "Kein öffentlicher HTTPS-Server konfiguriert. Im 0-Worker-Offline-Modus sind APK-Updates deaktiviert."
            refreshFocusChain()
            return
        }
        activeApkUpdateJob?.cancel()
        downloadInFlight = false
        installBtn.visibility = View.GONE
        recheckBtn.isEnabled = false
        progressBar.visibility = View.VISIBLE
        progressBar.isIndeterminate = true
        statusView.text = "Prüfe $origin/api/apk/version …"

        activeApkUpdateJob = activityScope.launch {
            val result = withContext(Dispatchers.IO) {
                try {
                    Result.success(
                        TeleportAppUpdater.checkForUpdate(
                            context = applicationContext,
                            configuredServerOrigin = origin
                        )
                    )
                } catch (ce: CancellationException) {
                    throw ce
                } catch (err: Throwable) {
                    Result.failure(err)
                }
            }
            if (isFinishing || isDestroyed || !dialog.isShowing) return@launch
            progressBar.visibility = View.GONE
            recheckBtn.isEnabled = true

            result.onSuccess { info ->
                latestCheckInfo = info
                if (!info.configured) {
                    statusView.text = "Auf deinem Server ist noch kein APK-Download konfiguriert (APK_DOWNLOAD_URL / GITHUB_REPO fehlt)."
                    installBtn.visibility = View.GONE
                } else if (info.hasUpdate) {
                    val codeLabel = info.remoteVersionCode?.let { " (Build #$it)" } ?: ""
                    val shaLabel = if (info.expectedSha256Hex != null) {
                        "SHA-256 vom Server bereitgestellt + Signatur-Zertifikat wird geprüft."
                    } else {
                        "Signatur-Zertifikat, Paketname & Build-Nummer werden strikt gegen die installierte App geprüft."
                    }
                    statusView.text = "Neue Version verfügbar: v${info.remoteVersionName}$codeLabel\n$shaLabel"
                    installBtn.text = "⬇️ v${info.remoteVersionName} laden & installieren"
                    installBtn.isEnabled = true
                    installBtn.visibility = View.VISIBLE
                    installBtn.requestFocus()
                } else {
                    val codeLabel = info.remoteVersionCode?.let { " (Build #$it)" } ?: ""
                    statusView.text = "TelePort ist aktuell (Installiert: v${info.localVersionName}, Server: v${info.remoteVersionName}$codeLabel)."
                    installBtn.text = "⬇️ Aktuelle APK erneut laden & prüfen"
                    installBtn.isEnabled = true
                    installBtn.visibility = View.VISIBLE
                }
                refreshFocusChain()
            }.onFailure { err ->
                installBtn.visibility = View.GONE
                statusView.text = "Update-Prüfung fehlgeschlagen: ${err.localizedMessage ?: "Netzwerkfehler"}"
                refreshFocusChain()
            }
        }
    }

    installBtn.setOnClickListener {
        val info = latestCheckInfo ?: return@setOnClickListener
        if (downloadInFlight) return@setOnClickListener
        requestPostNotificationsPermissionIfNeeded()
        downloadInFlight = true
        handingOffVerifiedApk = false
        installBtn.isEnabled = false
        recheckBtn.isEnabled = false
        progressBar.visibility = View.VISIBLE
        progressBar.isIndeterminate = true
        statusView.text = "Lade APK über HTTPS von ${info.origin}${info.downloadPath} …"

        activeApkUpdateJob?.cancel()
        activeApkUpdateJob = activityScope.launch {
            val outcome = withContext(Dispatchers.IO) {
                var downloadedFile: java.io.File? = null
                try {
                    val dl = TeleportAppUpdater.downloadApkToCache(
                        context = applicationContext,
                        updateInfo = info,
                        onProgress = { downloaded, total ->
                            mainHandler.post {
                                if (!isFinishing && !isDestroyed && dialog.isShowing) {
                                    if (total > 0L) {
                                        progressBar.isIndeterminate = false
                                        progressBar.progress = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                                        val dlMb = downloaded / (1024.0 * 1024.0)
                                        val totMb = total / (1024.0 * 1024.0)
                                        statusView.text = String.format(
                                            Locale.GERMAN,
                                            "Lade Update … %.1f / %.1f MB",
                                            dlMb,
                                            totMb
                                        )
                                    } else {
                                        progressBar.isIndeterminate = true
                                        val dlMb = downloaded / (1024.0 * 1024.0)
                                        statusView.text = String.format(Locale.GERMAN, "Lade Update … %.1f MB", dlMb)
                                    }
                                }
                            }
                        }
                    )
                    downloadedFile = dl.apkFile
                    mainHandler.post {
                        if (!isFinishing && !isDestroyed && dialog.isShowing) {
                            progressBar.isIndeterminate = true
                            statusView.text = "Prüfe SHA-256 & Signatur-Zertifikat gegen installierte App …"
                        }
                    }
                    val verify = TeleportAppUpdater.verifyDownloadedApk(
                        context = applicationContext,
                        apkFile = dl.apkFile,
                        expectedSha256Hex = info.expectedSha256Hex,
                        expectedMinVersionCode = info.remoteVersionCode,
                        precomputedSha256Hex = dl.actualSha256Hex
                    )
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    Result.success(Pair(dl, verify))
                } catch (ce: CancellationException) {
                    try { downloadedFile?.delete() } catch (_e: Exception) {}
                    throw ce
                } catch (err: Throwable) {
                    try { downloadedFile?.delete() } catch (_e: Exception) {}
                    Result.failure(err)
                }
            }
            if (isFinishing || isDestroyed || !dialog.isShowing) {
                outcome.getOrNull()?.first?.apkFile?.let { f ->
                    if (pendingVerifiedUpdateApkFile?.absolutePath != f.absolutePath) {
                        try { f.delete() } catch (_e: Exception) {}
                    }
                }
                return@launch
            }
            downloadInFlight = false
            progressBar.visibility = View.GONE
            recheckBtn.isEnabled = true

            outcome.onSuccess { (dl, verify) ->
                if (!verify.ok) {
                    installBtn.isEnabled = true
                    statusView.text = "Update blockiert (Verifikation fehlgeschlagen):\n${verify.reason ?: "Unbekannter Fehler"}"
                    refreshFocusChain()
                    return@onSuccess
                }
                handingOffVerifiedApk = true
                pendingVerifiedUpdateApkFile = dl.apkFile
                dialog.dismiss()
                launchVerifiedApkInstallFlow(dl.apkFile)
            }.onFailure { err ->
                installBtn.isEnabled = true
                statusView.text = "Download abgebrochen: ${err.localizedMessage ?: "Unbekannter Fehler"}"
                refreshFocusChain()
            }
        }
    }

    recheckBtn.setOnClickListener {
        startCheck()
    }

    dialog.setView(scroll)
    refreshFocusChain()
    showStandardTvDialog(dialog, initialFocusView = closeBtn)
    if (validatedOrigin != null) {
        startCheck()
    }
}

internal fun MainActivity.openNativeCinemaSettingsDialog() {
    val dialog = createStandardTvDialog()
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
        val aMs = BluetoothAudioDelayProcessor.loadAudioOffsetMs(this@openNativeCinemaSettingsDialog)
        val sMs = BluetoothAudioDelayProcessor.loadSubtitleOffsetMs(this@openNativeCinemaSettingsDialog)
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
    chainVerticalFocusOrder(listOf(nightBtn, afrBtn, bingeBtn, closeBtn))
    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = nightBtn)
}

internal fun MainActivity.openNativeProfilesAndFskDialog() {
    val dialog = createStandardTvDialog(flagSecure = true)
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

    fun enforceProfileGuard(
        decision: HouseholdProfileStore.ProfileGuardDecision,
        actionLabel: String,
        onAuthorized: () -> Unit
    ) {
        when (decision) {
            is HouseholdProfileStore.ProfileGuardDecision.Allowed -> onAuthorized()
            is HouseholdProfileStore.ProfileGuardDecision.BlockedGuest -> {
                Toast.makeText(
                    this,
                    "Im Gast-Modus gesperrt ($actionLabel nicht erlaubt).",
                    Toast.LENGTH_LONG
                ).show()
            }
            is HouseholdProfileStore.ProfileGuardDecision.RequirePin -> {
                val guardProfile = decision.guardProfile
                val pinDialog = createStandardTvDialog(
                    flagSecure = true,
                    rememberFocus = false
                )
                val pinWrap = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = GradientDrawable().apply {
                        cornerRadius = dp(18).toFloat()
                        setColor(Color.parseColor("#0D1528"))
                        setStroke(dp(1), Color.parseColor("#38BDF8"))
                    }
                    setPadding(dp(18), dp(16), dp(18), dp(16))
                }
                pinWrap.addView(
                    TextView(this).apply {
                        text = "🔒 FSK-PIN erforderlich"
                        setTextColor(Color.WHITE)
                        textSize = 17f
                        typeface = Typeface.DEFAULT_BOLD
                    }
                )
                pinWrap.addView(
                    TextView(this).apply {
                        text = "Für $actionLabel bitte die 4-stellige PIN von «${guardProfile.name}» eingeben."
                        setTextColor(Color.parseColor("#94A3B8"))
                        textSize = 13f
                        setPadding(0, dp(6), 0, dp(10))
                    }
                )
                val guardPinInput = EditText(this).apply {
                    hint = "4-stellige PIN"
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
                val confirmPinLabel = "🔓 PIN prüfen & fortfahren"
                lateinit var confirmPinBtn: Button
                confirmPinBtn = createCinemaButton(confirmPinLabel, primary = true) {
                    if (!confirmPinBtn.isEnabled) return@createCinemaButton
                    hideSoftKeyboardFromView(guardPinInput)
                    val pin = guardPinInput.text?.toString().orEmpty()
                    val appCtx = applicationContext
                    confirmPinBtn.isEnabled = false
                    confirmPinBtn.text = "⏳ PIN wird geprüft…"
                    activityScope.launch {
                        val checkResult = withContext(Dispatchers.IO) {
                            try {
                                Result.success(HouseholdProfileStore.verifyProfilePin(appCtx, guardProfile.id, pin))
                            } catch (e: NoSuchAlgorithmException) {
                                Result.failure(e)
                            }
                        }
                        runOnUiThread {
                            if (isFinishing || isDestroyed) return@runOnUiThread
                            confirmPinBtn.isEnabled = true
                            confirmPinBtn.text = confirmPinLabel
                            val check = checkResult.getOrElse { err ->
                                if (err is NoSuchAlgorithmException) {
                                    Toast.makeText(
                                        this@openNativeProfilesAndFskDialog,
                                        "FSK-PIN-Prüfung auf diesem Gerät nicht verfügbar (Krypto-Algorithmus fehlt).",
                                        Toast.LENGTH_LONG
                                    ).show()
                                } else {
                                    Toast.makeText(
                                        this@openNativeProfilesAndFskDialog,
                                        err.localizedMessage ?: "Fehler bei der PIN-Prüfung.",
                                        Toast.LENGTH_LONG
                                    ).show()
                                }
                                return@runOnUiThread
                            }
                            if (check.success) {
                                guardPinInput.setText("")
                                if (!pinDialog.isShowing) return@runOnUiThread
                                pinDialog.dismiss()
                                onAuthorized()
                            } else if (check.cooldownRemainingMs > 0L) {
                                val sec = (check.cooldownRemainingMs / 1000L).coerceAtLeast(1L)
                                Toast.makeText(
                                    this@openNativeProfilesAndFskDialog,
                                    "Zu viele Fehlversuche — bitte $sec Sek. warten.",
                                    Toast.LENGTH_LONG
                                ).show()
                            } else {
                                Toast.makeText(
                                    this@openNativeProfilesAndFskDialog,
                                    "Falsche PIN (${check.failedAttempts}/${HouseholdProfileStore.MAX_PIN_ATTEMPTS}).",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    }
                }
                val cancelPinBtn = createCinemaButton("Abbrechen", primary = false) {
                    hideSoftKeyboardFromView(guardPinInput)
                    pinDialog.dismiss()
                }
                configureTvEditTextIme(
                    editText = guardPinInput,
                    imeAction = EditorInfo.IME_ACTION_DONE,
                    onDoneAction = { confirmPinBtn.performClick() }
                )
                pinWrap.addView(guardPinInput, btnLp(0))
                pinWrap.addView(confirmPinBtn, btnLp(dp(10)))
                pinWrap.addView(cancelPinBtn, btnLp(dp(6)))
                chainVerticalFocusOrder(listOf(guardPinInput, confirmPinBtn, cancelPinBtn))
                pinDialog.setView(pinWrap)
                showStandardTvDialog(pinDialog, flagSecure = true, initialFocusView = guardPinInput)
            }
        }
    }

    var onProfileListRebuilt: (() -> Unit)? = null

    fun rebuildProfileList() {
        val focusedBefore = dialog.currentFocus
        val focusWasInList = isViewDescendantOf(focusedBefore, listContainer)
        val focusedChildIndex = if (focusWasInList) {
            (0 until listContainer.childCount).indexOfFirst { idx ->
                isViewDescendantOf(focusedBefore, listContainer.getChildAt(idx))
            }
        } else {
            -1
        }
        listContainer.removeAllViews()
        val profiles = HouseholdProfileStore.listProfiles(this)
        val active = HouseholdProfileStore.getActiveProfile(this)
        val pinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this)
        var activeProfileCardView: View? = null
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
                val currentProfiles = HouseholdProfileStore.listProfiles(this)
                val currentActive = HouseholdProfileStore.getActiveProfile(this)
                val currentPinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this)
                val decision = HouseholdProfileStore.evaluateProfileSwitchGuard(
                    profiles = currentProfiles,
                    activeProfile = currentActive,
                    targetProfile = p,
                    isActivePinUnlocked = currentPinUnlocked,
                    guestExpiresAtMs = HouseholdProfileStore.getGuestExpiresAtMs(this)
                )
                enforceProfileGuard(decision, "Profilwechsel zu «${p.name}»") {
                    val switched = HouseholdProfileStore.setActiveProfileId(this, p.id)
                    if (switched != null) {
                        lastPlayedProfileId = switched.id
                        refreshStatusBarPills()
                        notifyWebViewNativeStatusChanged()
                        Toast.makeText(this, "Profil gewechselt: ${switched.avatarEmoji} ${switched.name}", Toast.LENGTH_SHORT).show()
                        rebuildProfileList()
                    }
                }
            }
            listContainer.addView(card, btnLp(dp(6)))
            if (isAct) {
                activeProfileCardView = card
            }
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
            val unlockLabel = "🔓 FSK-PIN prüfen & 30 Min. entsperren"
            lateinit var unlockBtn: Button
            unlockBtn = createCinemaButton(unlockLabel, primary = true) {
                if (!unlockBtn.isEnabled) return@createCinemaButton
                hideSoftKeyboardFromView(pinInput)
                val pin = pinInput.text?.toString().orEmpty()
                val appCtx = applicationContext
                unlockBtn.isEnabled = false
                unlockBtn.text = "⏳ PIN wird geprüft…"
                activityScope.launch {
                    val checkResult = withContext(Dispatchers.IO) {
                        try {
                            Result.success(HouseholdProfileStore.verifyAndUnlockActivePin(appCtx, pin))
                        } catch (e: NoSuchAlgorithmException) {
                            Result.failure(e)
                        }
                    }
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        unlockBtn.isEnabled = true
                        unlockBtn.text = unlockLabel
                        val check = checkResult.getOrElse { err ->
                            if (err is NoSuchAlgorithmException) {
                                Toast.makeText(
                                    this@openNativeProfilesAndFskDialog,
                                    "FSK-PIN-Prüfung auf diesem Gerät nicht verfügbar (Krypto-Algorithmus fehlt).",
                                    Toast.LENGTH_LONG
                                ).show()
                            } else {
                                Toast.makeText(
                                    this@openNativeProfilesAndFskDialog,
                                    err.localizedMessage ?: "Fehler bei der PIN-Prüfung.",
                                    Toast.LENGTH_LONG
                                ).show()
                            }
                            return@runOnUiThread
                        }
                        if (check.success) {
                            pinInput.setText("")
                            refreshStatusBarPills()
                            notifyWebViewNativeStatusChanged()
                            Toast.makeText(
                                this@openNativeProfilesAndFskDialog,
                                "FSK-Sperre für 30 Min. entsperrt ✓",
                                Toast.LENGTH_SHORT
                            ).show()
                            if (dialog.isShowing) {
                                rebuildProfileList()
                            }
                        } else if (check.cooldownRemainingMs > 0L) {
                            val sec = (check.cooldownRemainingMs / 1000L).coerceAtLeast(1L)
                            Toast.makeText(
                                this@openNativeProfilesAndFskDialog,
                                "Zu viele Fehlversuche — bitte $sec Sek. warten.",
                                Toast.LENGTH_LONG
                            ).show()
                        } else {
                            Toast.makeText(
                                this@openNativeProfilesAndFskDialog,
                                "Falsche PIN (${check.failedAttempts}/${HouseholdProfileStore.MAX_PIN_ATTEMPTS}).",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
            configureTvEditTextIme(
                editText = pinInput,
                imeAction = EditorInfo.IME_ACTION_DONE,
                onDoneAction = { unlockBtn.performClick() }
            )
            listContainer.addView(pinInput, btnLp(dp(10)))
            listContainer.addView(unlockBtn, btnLp(dp(6)))
        }
        onProfileListRebuilt?.invoke()
        if (dialog.isShowing) {
            if (focusWasInList) {
                val targetFocus = activeProfileCardView
                    ?: (if (focusedChildIndex in 0 until listContainer.childCount) listContainer.getChildAt(focusedChildIndex) else listContainer.getChildAt(0))
                targetFocus?.requestFocus()
            } else if (focusedBefore != null && focusedBefore.isAttachedToWindow && dialog.currentFocus !== focusedBefore) {
                focusedBefore.requestFocus()
            }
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
    val saveLabel = "➕ Profil speichern (max. 5)"
    lateinit var saveProfileBtn: Button
    saveProfileBtn = createCinemaButton(saveLabel, primary = false) {
        if (!saveProfileBtn.isEnabled) return@createCinemaButton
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
        val currentProfiles = HouseholdProfileStore.listProfiles(this)
        val currentActive = HouseholdProfileStore.getActiveProfile(this)
        val currentPinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this)
        val editDecision = HouseholdProfileStore.evaluateProfileEditGuard(
            profiles = currentProfiles,
            activeProfile = currentActive,
            targetProfileId = safeId,
            isActivePinUnlocked = currentPinUnlocked
        )
        enforceProfileGuard(editDecision, "Profil-/FSK-/PIN-Bearbeitung") {
            if (!saveProfileBtn.isEnabled) return@enforceProfileGuard
            val appCtx = applicationContext
            saveProfileBtn.isEnabled = false
            saveProfileBtn.text = "⏳ Profil wird gespeichert…"
            activityScope.launch {
                val res = withContext(Dispatchers.IO) {
                    HouseholdProfileStore.upsertProfile(
                        context = appCtx,
                        id = safeId,
                        name = rawName,
                        avatarEmoji = if (fskVal <= 12) "🧒" else "👤",
                        maxFskAge = fskVal,
                        newPinOrNull = pinVal.ifEmpty { null }
                    )
                }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    saveProfileBtn.isEnabled = true
                    saveProfileBtn.text = saveLabel
                    if (res.isSuccess) {
                        nameIn.setText("")
                        newPinIn.setText("")
                        refreshStatusBarPills()
                        notifyWebViewNativeStatusChanged()
                        Toast.makeText(
                            this@openNativeProfilesAndFskDialog,
                            "Profil «$rawName» (FSK $fskVal) gespeichert ✓",
                            Toast.LENGTH_SHORT
                        ).show()
                        if (dialog.isShowing) {
                            rebuildProfileList()
                        }
                    } else {
                        Toast.makeText(
                            this@openNativeProfilesAndFskDialog,
                            res.exceptionOrNull()?.localizedMessage ?: "Fehler",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }
    }
    container.addView(nameIn, btnLp(dp(4)))
    container.addView(fskIn, btnLp(dp(6)))
    container.addView(newPinIn, btnLp(dp(6)))
    container.addView(saveProfileBtn, btnLp(dp(8)))

    val guestBtn = createCinemaButton("🎟️ Gast-Modus aktivieren (24h · FSK 16 · Lese-Schutz)", primary = false) {
        val currentActive = HouseholdProfileStore.getActiveProfile(this)
        val currentPinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this)
        if (currentActive.isGuest) {
            Toast.makeText(this, "Gast-Modus kann nicht selbst verlängert werden.", Toast.LENGTH_LONG).show()
            return@createCinemaButton
        }
        val defaultAdminProfile = HouseholdProfileStore.listProfiles(this)
            .firstOrNull { it.id == HouseholdProfileStore.DEFAULT_PROFILE_ID }
        val guestDecision = when {
            currentActive.maxFskAge < 16 && defaultAdminProfile != null && defaultAdminProfile.hasPin ->
                HouseholdProfileStore.ProfileGuardDecision.RequirePin(defaultAdminProfile)
            currentActive.hasPin && !currentPinUnlocked && currentActive.maxFskAge < 16 ->
                HouseholdProfileStore.ProfileGuardDecision.RequirePin(currentActive)
            else -> HouseholdProfileStore.ProfileGuardDecision.Allowed
        }
        enforceProfileGuard(guestDecision, "Gast-Modus (FSK 16)") {
            val guestRes = HouseholdProfileStore.activateLocalGuestMode(
                context = this,
                label = "Gast (24h)",
                expiresAtMs = System.currentTimeMillis() + 24L * 3600L * 1000L
            )
            if (guestRes.isSuccess) {
                refreshStatusBarPills()
                notifyWebViewNativeStatusChanged()
                Toast.makeText(this, "Gast-Modus aktiviert (FSK 16, kein Zugriff auf Merkliste/Keys) ✓", Toast.LENGTH_LONG).show()
                rebuildProfileList()
            } else {
                Toast.makeText(
                    this,
                    guestRes.exceptionOrNull()?.localizedMessage ?: "Gast-Modus konnte nicht aktiviert werden.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }
    container.addView(guestBtn, btnLp(dp(10)))

    val closeBtn = createCinemaButton("Schließen", primary = false) {
        hideSoftKeyboardFromView(dialog.currentFocus)
        dialog.dismiss()
    }
    container.addView(closeBtn, btnLp(dp(12)))

    configureTvEditTextIme(
        editText = nameIn,
        imeAction = EditorInfo.IME_ACTION_NEXT,
        nextFocusTarget = { fskIn }
    )
    configureTvEditTextIme(
        editText = fskIn,
        imeAction = EditorInfo.IME_ACTION_NEXT,
        nextFocusTarget = { newPinIn }
    )
    configureTvEditTextIme(
        editText = newPinIn,
        imeAction = EditorInfo.IME_ACTION_DONE,
        onDoneAction = {
            if (nameIn.text?.toString()?.trim()?.isNotEmpty() == true) {
                saveProfileBtn.performClick()
            } else {
                saveProfileBtn.requestFocus()
            }
        }
    )

    fun refreshProfilesFocusChain() {
        val ordered = mutableListOf<View>()
        for (i in 0 until listContainer.childCount) {
            val child = listContainer.getChildAt(i)
            if (child.visibility == View.VISIBLE && child.isFocusable) {
                ordered.add(child)
            }
        }
        ordered.add(nameIn)
        ordered.add(fskIn)
        ordered.add(newPinIn)
        ordered.add(saveProfileBtn)
        ordered.add(guestBtn)
        ordered.add(closeBtn)
        chainVerticalFocusOrder(ordered)
    }
    onProfileListRebuilt = { refreshProfilesFocusChain() }
    refreshProfilesFocusChain()

    dialog.setView(scroll)
    showStandardTvDialog(
        dialog,
        flagSecure = true,
        initialFocusView = listContainer.getChildAt(0) ?: closeBtn
    )
}

private val LAN_BEAM_REVOKED_ERROR_CODES = setOf(
    "DEVICE_REVOKED",
    "DEVICE_OR_USER_REVOKED",
    "USER_REVOKED",
    "ACCOUNT_RESTRICTED",
    "GUEST_ACCESS_FORBIDDEN"
)

internal suspend fun MainActivity.fetchHouseholdLanBeamAllowlist(): LanDirectP2pServer.AllowlistRefreshResult =
    withContext(Dispatchers.IO) {
        val userHash = keystoreVault.getUserHash()?.trim().orEmpty()
        if (userHash.isEmpty()) {
            return@withContext if (lanP2pServer?.isRunning() == true) {
                LanDirectP2pServer.AllowlistRefreshResult.Revoked("UNPAIRED_OR_REVOKED")
            } else {
                LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                    "Gerät ist noch nicht gekoppelt (user_hash fehlt)."
                )
            }
        }
        val activeUrl = ServerConfigStore.getActiveUrl(this@fetchHouseholdLanBeamAllowlist)
        if (ServerConfigStore.isOfflineOrigin(activeUrl)) {
            return@withContext LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                "Offline-Modus aktiv — Server-Geräteliste nicht abrufbar."
            )
        }
        val localDeviceId = runCatching {
            val identity = keystoreVault.getOrCreateDeviceIdentity()
            try {
                identity.deviceId
            } finally {
                identity.zeroizeSensitiveCopies()
            }
        }.getOrNull()

        val resp = try {
            authClient.executeAuthenticatedRequestWithAutoRetry(
                method = "GET",
                path = "/api/v1/devices"
            )
        } catch (apiEx: TeleportWorkerApiException) {
            val code = apiEx.errorCode.orEmpty().trim().uppercase()
            if (apiEx.statusCode == 403 && code in LAN_BEAM_REVOKED_ERROR_CODES) {
                return@withContext LanDirectP2pServer.AllowlistRefreshResult.Revoked(code)
            }
            return@withContext LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                TeleportErrorTranslator.translateThrowable(apiEx).userMessage
            )
        } catch (cancelErr: kotlinx.coroutines.CancellationException) {
            throw cancelErr
        } catch (err: Exception) {
            return@withContext LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                TeleportErrorTranslator.translateThrowable(err).userMessage
            )
        }

        if (resp.statusCode == 403) {
            val code = TeleportErrorTranslator.extractErrorCode(resp.bodyText, resp.json).orEmpty().trim().uppercase()
            if (code in LAN_BEAM_REVOKED_ERROR_CODES || resp.json?.optBoolean("device_revoked", false) == true) {
                return@withContext LanDirectP2pServer.AllowlistRefreshResult.Revoked(code.ifEmpty { "DEVICE_REVOKED" })
            }
            return@withContext LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                if (code.isNotEmpty()) "Zugriff verweigert ($code)" else "Zugriff verweigert (HTTP 403)"
            )
        }
        val json = resp.json
        if (!resp.isSuccessful || json == null) {
            val code = TeleportErrorTranslator.extractErrorCode(resp.bodyText, json).orEmpty().trim()
            return@withContext LanDirectP2pServer.AllowlistRefreshResult.TransientError(
                if (code.isNotEmpty()) "$code (HTTP ${resp.statusCode})" else "HTTP ${resp.statusCode}"
            )
        }
        LanDirectP2pServer.parseHouseholdDevicesJson(
            json = json,
            expectedUserHash = userHash,
            localDeviceId = localDeviceId
        )
    }

internal fun MainActivity.openNativeOfflineAndLanDialog() {
    val dialog = createStandardTvDialog()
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
        text = "Alle Offline-Teile liegen AES-256-CTR-verschlüsselt mit SHA-256-Prüfung und 1-GiB-Speicherbremse in deinem App-Tresor. Der Heim-WLAN-Beam nutzt ein signiertes TPLAN1-Protokoll (nur privates WLAN, niemals ungeschütztes HTTP) und autorisiert automatisch alle aktiven, nicht-widerrufenen Haushaltsgeräte desselben Kontos mit TTL-Prüfung."
        setTextColor(Color.parseColor("#94A3B8"))
        textSize = 12f
        setPadding(0, 0, 0, dp(10))
    }
    container.addView(titleView)
    container.addView(statusText)
    container.addView(explainView)

    var toggleLanBtnRef: Button? = null
    var reloadAllowlistBtnRef: Button? = null
    var previewAllowedDevicesCount: Int? = null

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
                val snap = srv.getAllowlistSnapshot()
                val excludedPart = if (snap.excludedDeviceCount > 0) {
                    " · ${snap.excludedDeviceCount} gesperrt/ausgeschlossen"
                } else {
                    ""
                }
                val stateSuffix = when {
                    snap.revokedReason != null -> " · ⛔ Widerrufen (Fail-Closed)"
                    snap.isStaleFailClosed -> " · ⚠️ Allowlist abgelaufen (Fail-Closed)"
                    else -> ""
                }
                "Heim-WLAN-Beam: AKTIV auf ${srv.boundHost}:${srv.boundPort} (TPLAN1 · ${snap.activeDeviceCount} Haushaltsgerät(e) autorisiert$excludedPart$stateSuffix)"
            } else {
                val previewSuffix = previewAllowedDevicesCount?.let { " · $it Haushaltsgerät(e) bereit" }.orEmpty()
                "Heim-WLAN-Beam: Aus (Gefundene Heim-IP: ${stats.third ?: "Kein privates WLAN"}$previewSuffix)"
            }
            statusText.text = "Offline-Koffer belegt: ${stats.first} MB · 1-GiB-Schutzbremse: ${if (stats.second) "Genug Platz ✓" else "Unter 1 GiB (Download gestoppt!)"}\n$lanLine"
            toggleLanBtnRef?.text = if (srv != null && srv.isRunning()) {
                "⏹️ Heim-WLAN-Beam stoppen"
            } else {
                "📡 Heim-WLAN-Beam starten (RFC1918 + Ed25519)"
            }
            reloadAllowlistBtnRef?.text = if (srv != null && srv.isRunning()) {
                "🔄 Haushaltsgeräte-Allowlist neu laden"
            } else {
                "🔄 Haushaltsgeräte prüfen / vorladen"
            }
        }
    }

    val toggleLanBtn = createCinemaButton("📡 Heim-WLAN-Beam starten", primary = true) {
        val srv = lanP2pServer
        if (srv != null && srv.isRunning()) {
            lanP2pServer = null
            toggleLanBtnRef?.isEnabled = false
            activityScope.launch {
                withContext(Dispatchers.IO) { runCatching { srv.stop() } }
                if (!isFinishing && !isDestroyed) {
                    toggleLanBtnRef?.isEnabled = true
                    Toast.makeText(this@openNativeOfflineAndLanDialog, "Heim-WLAN-Beam gestoppt.", Toast.LENGTH_SHORT).show()
                    refreshOfflineLanUi()
                }
            }
        } else {
            toggleLanBtnRef?.isEnabled = false
            activityScope.launch {
                try {
                    val startOutcome: Triple<Pair<String, Int>?, Int, String?> = withContext(Dispatchers.IO) {
                        val lanIp = LanDirectP2pServer.findLocalLanIpv4()
                            ?: return@withContext Triple(
                                null,
                                0,
                                "Kein privates Heim-WLAN (RFC1918) gefunden."
                            )
                        val allowlistResult = fetchHouseholdLanBeamAllowlist()
                        when (allowlistResult) {
                            is LanDirectP2pServer.AllowlistRefreshResult.Revoked -> {
                                Triple(
                                    null,
                                    0,
                                    "Gerät oder Konto wurde widerrufen (${allowlistResult.reason}) — Heim-WLAN-Beam gesperrt."
                                )
                            }
                            is LanDirectP2pServer.AllowlistRefreshResult.TransientError -> {
                                Triple(
                                    null,
                                    0,
                                    "Haushaltsgeräte konnten nicht geladen werden (${allowlistResult.message}) — LAN-Beam aus Sicherheitsgründen nicht gestartet."
                                )
                            }
                            is LanDirectP2pServer.AllowlistRefreshResult.Success -> {
                                val allowMap = allowlistResult.activeDevicePubKeysB64u
                                if (allowMap.isEmpty()) {
                                    Triple(
                                        null,
                                        0,
                                        "Keine aktiven, nicht-widerrufenen Haushaltsgeräte mit Ed25519-Key gefunden — bitte zuerst Gerät koppeln."
                                    )
                                } else {
                                    val newSrv = LanDirectP2pServer()
                                    val bound = newSrv.start(
                                        noBackupFilesDir = noBackupFilesDir,
                                        allowedDevicePubKeysB64u = allowMap,
                                        allowlistRefreshProvider = {
                                            runBlocking(Dispatchers.IO) { fetchHouseholdLanBeamAllowlist() }
                                        },
                                        refreshOnStart = false,
                                        onAllowlistUpdated = { snap ->
                                            runOnUiThread {
                                                if (snap.revokedReason != null && lanP2pServer === newSrv) {
                                                    lanP2pServer = null
                                                    activityScope.launch(Dispatchers.IO) { runCatching { newSrv.stop() } }
                                                    Toast.makeText(
                                                        this@openNativeOfflineAndLanDialog,
                                                        "Widerruf erkannt (${snap.revokedReason}) — Heim-WLAN-Beam sofort gestoppt.",
                                                        Toast.LENGTH_LONG
                                                    ).show()
                                                }
                                                if (!isFinishing && !isDestroyed && dialog.isShowing) {
                                                    refreshOfflineLanUi()
                                                }
                                            }
                                        }
                                    )
                                    if (bound == null) {
                                        newSrv.stop()
                                        Triple(null, 0, "Heim-WLAN-Beam konnte auf $lanIp nicht gestartet werden.")
                                    } else if (isFinishing || isDestroyed || lanP2pDisposed || cachedPairedKeyringState == false) {
                                        newSrv.stop()
                                        Triple(null, 0, "Heim-WLAN-Beam abgebrochen (Sitzung beendet).")
                                    } else {
                                        lanP2pServer?.stop()
                                        lanP2pServer = newSrv
                                        Triple(bound, allowMap.size, null)
                                    }
                                }
                            }
                        }
                    }
                    if (isFinishing || isDestroyed) return@launch
                    val startedPair = startOutcome.first
                    if (startedPair != null) {
                        previewAllowedDevicesCount = startOutcome.second
                        Toast.makeText(
                            this@openNativeOfflineAndLanDialog,
                            "LAN-Beam aktiv: ${startedPair.first}:${startedPair.second} (${startOutcome.second} Haushaltsgerät(e) autorisiert) ✓",
                            Toast.LENGTH_LONG
                        ).show()
                    } else {
                        Toast.makeText(
                            this@openNativeOfflineAndLanDialog,
                            startOutcome.third ?: "Heim-WLAN-Beam konnte nicht gestartet werden.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                    refreshOfflineLanUi()
                } finally {
                    if (!isFinishing && !isDestroyed) {
                        toggleLanBtnRef?.isEnabled = true
                    }
                }
            }
        }
    }
    toggleLanBtnRef = toggleLanBtn

    val reloadAllowlistBtn = createCinemaButton("🔄 Haushaltsgeräte-Allowlist neu laden", primary = false) {
        reloadAllowlistBtnRef?.isEnabled = false
        activityScope.launch {
            try {
                val srv = lanP2pServer
                if (srv != null && srv.isRunning()) {
                    val res = withContext(Dispatchers.IO) { srv.refreshAllowlistNow() }
                    if (isFinishing || isDestroyed) return@launch
                    when (res) {
                        is LanDirectP2pServer.AllowlistRefreshResult.Success -> {
                            val activeCount = res.activeDevicePubKeysB64u.size
                            previewAllowedDevicesCount = activeCount
                            if (activeCount == 0) {
                                lanP2pServer = null
                                withContext(Dispatchers.IO) { runCatching { srv.stop() } }
                                if (isFinishing || isDestroyed) return@launch
                                Toast.makeText(
                                    this@openNativeOfflineAndLanDialog,
                                    "Keine aktiven Haushaltsgeräte mehr vorhanden — Heim-WLAN-Beam sicherheitshalber gestoppt.",
                                    Toast.LENGTH_LONG
                                ).show()
                            } else {
                                val exclNote = if (res.excludedCount > 0) " (${res.excludedCount} widerrufen/ausgeschlossen)" else ""
                                Toast.makeText(
                                    this@openNativeOfflineAndLanDialog,
                                    "Allowlist aktualisiert: $activeCount Haushaltsgerät(e) aktiv$exclNote ✓",
                                    Toast.LENGTH_LONG
                                ).show()
                            }
                        }
                        is LanDirectP2pServer.AllowlistRefreshResult.Revoked -> {
                            lanP2pServer = null
                            withContext(Dispatchers.IO) { runCatching { srv.stop() } }
                            if (isFinishing || isDestroyed) return@launch
                            previewAllowedDevicesCount = 0
                            Toast.makeText(
                                this@openNativeOfflineAndLanDialog,
                                "Widerruf erkannt (${res.reason}) — Heim-WLAN-Beam sofort gestoppt!",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        is LanDirectP2pServer.AllowlistRefreshResult.TransientError -> {
                            val stale = srv.getAllowlistSnapshot().isStaleFailClosed
                            val msg = if (stale) {
                                "Allowlist abgelaufen (Fail-Closed aktiv) — Neu-Laden fehlgeschlagen: ${res.message}"
                            } else {
                                "Neu-Laden fehlgeschlagen (${res.message}) — Cache noch innerhalb der TTL gültig."
                            }
                            Toast.makeText(this@openNativeOfflineAndLanDialog, msg, Toast.LENGTH_LONG).show()
                        }
                    }
                } else {
                    val res = fetchHouseholdLanBeamAllowlist()
                    if (isFinishing || isDestroyed) return@launch
                    when (res) {
                        is LanDirectP2pServer.AllowlistRefreshResult.Success -> {
                            val activeCount = res.activeDevicePubKeysB64u.size
                            previewAllowedDevicesCount = activeCount
                            val exclNote = if (res.excludedCount > 0) " · ${res.excludedCount} widerrufen" else ""
                            Toast.makeText(
                                this@openNativeOfflineAndLanDialog,
                                "$activeCount aktive(s) Haushaltsgerät(e) bereit für Heim-WLAN-Beam$exclNote ✓",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        is LanDirectP2pServer.AllowlistRefreshResult.Revoked -> {
                            previewAllowedDevicesCount = 0
                            Toast.makeText(
                                this@openNativeOfflineAndLanDialog,
                                "Gerät/Konto widerrufen (${res.reason}) — Heim-WLAN-Beam gesperrt.",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        is LanDirectP2pServer.AllowlistRefreshResult.TransientError -> {
                            Toast.makeText(
                                this@openNativeOfflineAndLanDialog,
                                "Geräteliste nicht erreichbar: ${res.message}",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
                refreshOfflineLanUi()
            } finally {
                if (!isFinishing && !isDestroyed) {
                    reloadAllowlistBtnRef?.isEnabled = true
                }
            }
        }
    }
    reloadAllowlistBtnRef = reloadAllowlistBtn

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
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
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
        hideSoftKeyboardFromView(peerPortInput)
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
            LanDirectP2pClient.savePeerConfig(this@openNativeOfflineAndLanDialog, h, p, enabled = true)
            Toast.makeText(
                this@openNativeOfflineAndLanDialog,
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

    val closeBtn = createCinemaButton("Schließen", primary = false) {
        hideSoftKeyboardFromView(dialog.currentFocus)
        dialog.dismiss()
    }
    configureTvEditTextIme(
        editText = peerIpInput,
        imeAction = EditorInfo.IME_ACTION_NEXT,
        nextFocusTarget = { peerPortInput }
    )
    configureTvEditTextIme(
        editText = peerPortInput,
        imeAction = EditorInfo.IME_ACTION_DONE,
        onDoneAction = { connectPeerBtn.performClick() }
    )

    container.addView(toggleLanBtn, btnLp(dp(4)))
    container.addView(reloadAllowlistBtn, btnLp(dp(6)))
    container.addView(peerIpInput, btnLp(dp(4)))
    container.addView(peerPortInput, btnLp(dp(6)))
    container.addView(connectPeerBtn, btnLp(dp(8)))
    container.addView(disablePeerBtn, btnLp(dp(6)))
    container.addView(closeBtn, btnLp(dp(12)))
    chainVerticalFocusOrder(
        listOf(toggleLanBtn, reloadAllowlistBtn, peerIpInput, peerPortInput, connectPeerBtn, disablePeerBtn, closeBtn)
    )

    dialog.setView(scroll)
    showStandardTvDialog(dialog, initialFocusView = toggleLanBtn)
    refreshOfflineLanUi()
}

/**
 * Step 3.6 Native Admin-Uploader & Vault Submenu (D-Pad & Touch controllable):
 * 1. Initialize/provision or unlock/lock the local 32-Byte Ed25519 Admin Key in `AdminLocalPassphraseVault`.
 * 2. Mode A: Select local video file via SAF (`Intent.ACTION_OPEN_DOCUMENT` + `takePersistableUriPermission`) + metadata + target `channel_id` -> start `TdLibUploadWorker`.
 * 3. Mode B: Telegram->Telegram Crypted-Mirror conversion for existing unencrypted `media_id`/`source_id` -> start `TdLibUploadWorker`.
 * 4. Configure Wi-Fi requirement (`NetworkType.UNMETERED`) & Upload rate-limiter (`KB/s`) and inspect/resume open checkpoints.
 */
internal fun MainActivity.openNativeAdminUploaderAndVaultDialog() {
    if (HouseholdProfileStore.getActiveProfile(this).isGuest) {
        Toast.makeText(this, "Im Gast-Modus nicht verfügbar.", Toast.LENGTH_SHORT).show()
        return
    }
    val dialog = createStandardTvDialog(
        flagSecure = true,
        onDismissExtra = {
            uploadDialogProgressBar = null
            uploadDialogProgressText = null
        }
    )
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

    fun createInputField(
        hintText: String,
        initialValue: String = "",
        isPassword: Boolean = false,
        isNumeric: Boolean = false,
        allowSigned: Boolean = false
    ): EditText {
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
                isNumeric && allowSigned -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED
                isNumeric -> InputType.TYPE_CLASS_NUMBER
                else -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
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
        val prov = TdLibSinglePassUploader.AdminLocalPassphraseVault.hasEncryptedAdminKeyOnDevice(this@openNativeAdminUploaderAndVaultDialog)
        val unlocked = TdLibSinglePassUploader.AdminLocalPassphraseVault.isUnlockedInRam()
        val wifiReq = TdLibUploadWorker.isWifiOnlyRequired(this@openNativeAdminUploaderAndVaultDialog)
        val kbps = TdLibUploadWorker.getUploadRateLimitKbps(this@openNativeAdminUploaderAndVaultDialog)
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
                            context = this@openNativeAdminUploaderAndVaultDialog,
                            rawPrivateKeyB64uOrHex = privKeyStr,
                            passphrase = passChars
                        )
                        Pair(true, "32-Byte Ed25519 Admin-Key initialisiert & im RAM entsperrt ✓")
                    } else {
                        TdLibSinglePassUploader.AdminLocalPassphraseVault.unlockWithPassphrase(
                            context = this@openNativeAdminUploaderAndVaultDialog,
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
                Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, opResult.second, Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, opResult.second, Toast.LENGTH_LONG).show()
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
    val presetButtons = mutableListOf<Button>()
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
        presetButtons.add(pBtn)
        presetRow.addView(pBtn, presetLp())
    }
    chainHorizontalFocusOrder(presetButtons)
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
    val modeAChannelInput = createInputField("Ziel-Storage-Channel-ID (-100...)", isNumeric = true, allowSigned = true)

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
                        context = this@openNativeAdminUploaderAndVaultDialog,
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
                Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, "Modus A Upload-Job ($jobId) in WorkManager eingereiht ✓", Toast.LENGTH_LONG).show()
                dialog.dismiss()
            } else {
                Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, "Modus A Fehler: $enqueueErr", Toast.LENGTH_LONG).show()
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
    val modeBSourceChatInput = createInputField("Alternativ: Quell-Channel-ID (-100...) falls nicht im lokalen Katalog", isNumeric = true, allowSigned = true)
    val modeBSourceMsgInput = createInputField("Alternativ: Quell-Bot-API-Message-ID", isNumeric = true)
    val modeBTargetChannelInput = createInputField("Ziel-Storage-Channel-ID (-100...)", isNumeric = true, allowSigned = true)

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
                    this@openNativeAdminUploaderAndVaultDialog,
                    "Modus B Crypted-Mirror (${resultJson.optString("job_id")}) gestartet ✓",
                    Toast.LENGTH_LONG
                ).show()
                dialog.dismiss()
            } else {
                Toast.makeText(
                    this@openNativeAdminUploaderAndVaultDialog,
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

    val closeSubmenuBtn = createCinemaButton("Schließen", primary = false) {
        hideSoftKeyboardFromView(dialog.currentFocus)
        dialog.dismiss()
    }

    fun refreshAdminUploaderFocusChain() {
        val upperControls = listOf<View>(
            adminPrivKeyInput,
            adminPassphraseInput,
            unlockOrInitVaultBtn,
            lockVaultBtn,
            toggleWifiBtn
        )
        chainVerticalFocusOrder(upperControls)
        chainHorizontalFocusOrder(presetButtons)

        val lowerControls = mutableListOf<View>(
            rateLimitInput,
            saveRateLimitBtn,
            pickSafBtn,
            modeATmdbInput,
            modeAMediaTypeInput,
            modeASeasonInput,
            modeAEpisodeInput,
            modeAResolutionInput,
            modeATitleInput,
            modeAChannelInput,
            startModeABtn,
            modeBMediaIdInput,
            modeBSeasonInput,
            modeBEpisodeInput,
            modeBSourceIdInput,
            modeBSourceChatInput,
            modeBSourceMsgInput,
            modeBTargetChannelInput,
            startModeBBtn
        )
        for (i in 0 until checkpointsContainer.childCount) {
            val child = checkpointsContainer.getChildAt(i)
            if (child.visibility == View.VISIBLE && child.isFocusable) {
                lowerControls.add(child)
            }
        }
        lowerControls.add(closeSubmenuBtn)
        chainVerticalFocusOrder(lowerControls)

        val firstPreset = presetButtons.firstOrNull()
        if (firstPreset != null) {
            toggleWifiBtn.nextFocusDownId = firstPreset.id
            rateLimitInput.nextFocusUpId = firstPreset.id
            presetButtons.forEach { pBtn ->
                pBtn.nextFocusUpId = toggleWifiBtn.id
                pBtn.nextFocusDownId = rateLimitInput.id
            }
        } else {
            toggleWifiBtn.nextFocusDownId = rateLimitInput.id
            rateLimitInput.nextFocusUpId = toggleWifiBtn.id
        }
    }

    val uploader = TdLibSinglePassUploader(this)
    fun reloadCheckpointsInPlace() {
        val focusedBeforeInit = dialog.currentFocus
        val focusWasInCheckpointsInit = isViewDescendantOf(focusedBeforeInit, checkpointsContainer)
        checkpointsContainer.removeAllViews()
        val loadingView = TextView(this@openNativeAdminUploaderAndVaultDialog).apply {
            text = "Lade offene Checkpoints..."
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            setPadding(0, dp(2), 0, dp(8))
        }
        checkpointsContainer.addView(loadingView)
        refreshAdminUploaderFocusChain()
        if (!focusWasInCheckpointsInit && focusedBeforeInit != null && focusedBeforeInit.isAttachedToWindow && dialog.currentFocus !== focusedBeforeInit) {
            focusedBeforeInit.requestFocus()
        }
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
            val focusedBeforeReload = dialog.currentFocus
            val focusWasInCheckpoints = focusWasInCheckpointsInit || isViewDescendantOf(focusedBeforeReload, checkpointsContainer)
            checkpointsContainer.removeAllViews()
            var firstCheckpointBtn: Button? = null
            if (checkpointsClockNotSynced) {
                scheduleClockSyncBootstrapRetry()
                val clockSyncCpView = TextView(this@openNativeAdminUploaderAndVaultDialog).apply {
                    text = "Geräteuhr wird noch synchronisiert (Pre-NTP) – offene Checkpoints sind sicher gespeichert und verfügbar, sobald NTP/Server-Zeit steht."
                    setTextColor(Color.parseColor("#FBBF24"))
                    textSize = 13f
                    setPadding(0, dp(2), 0, dp(8))
                }
                checkpointsContainer.addView(clockSyncCpView)
            } else if (checkpoints.isEmpty()) {
                val emptyCpView = TextView(this@openNativeAdminUploaderAndVaultDialog).apply {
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
                    val cpInfo = TextView(this@openNativeAdminUploaderAndVaultDialog).apply {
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
                                MainActivity.CheckpointResumeResult.RESUMED -> {
                                    Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, "Checkpoint ${cp.jobId} wird fortgesetzt ✓", Toast.LENGTH_SHORT).show()
                                    dialog.dismiss()
                                }
                                MainActivity.CheckpointResumeResult.CLOCK_NOT_SYNCED -> {
                                    Toast.makeText(
                                        this@openNativeAdminUploaderAndVaultDialog,
                                        "Geräteuhr noch nicht synchronisiert (Pre-NTP) – Checkpoint bleibt gesichert, bitte in wenigen Sekunden erneut fortsetzen.",
                                        Toast.LENGTH_LONG
                                    ).show()
                                }
                                MainActivity.CheckpointResumeResult.NOT_FOUND_OR_INVALID -> {
                                    Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, "Checkpoint ${cp.jobId} konnte nicht geladen werden.", Toast.LENGTH_LONG).show()
                                    reloadCheckpointsInPlace()
                                }
                            }
                        }
                    }
                    resumeBtnRef = resumeBtn
                    if (firstCheckpointBtn == null) firstCheckpointBtn = resumeBtn
                    val deleteBtn = createCinemaButton("Checkpoint verwerfen", primary = false) {
                        activityScope.launch {
                            withContext(Dispatchers.IO) {
                                uploader.deleteCheckpoint(cp.jobId)
                            }
                            if (isFinishing || isDestroyed) return@launch
                            Toast.makeText(this@openNativeAdminUploaderAndVaultDialog, "Checkpoint ${cp.jobId} gelöscht.", Toast.LENGTH_SHORT).show()
                            reloadCheckpointsInPlace()
                        }
                    }
                    checkpointsContainer.addView(cpInfo)
                    checkpointsContainer.addView(resumeBtn, btnLp(dp(4)))
                    checkpointsContainer.addView(deleteBtn, btnLp(dp(4)))
                }
            }
            refreshAdminUploaderFocusChain()
            if (focusWasInCheckpoints) {
                (firstCheckpointBtn ?: closeSubmenuBtn).requestFocus()
            } else if (focusedBeforeReload != null && focusedBeforeReload.isAttachedToWindow && dialog.currentFocus !== focusedBeforeReload) {
                focusedBeforeReload.requestFocus()
            }
        }
    }

    container.addView(closeSubmenuBtn, btnLp(dp(14)))

    configureTvEditTextIme(adminPrivKeyInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { adminPassphraseInput })
    configureTvEditTextIme(adminPassphraseInput, EditorInfo.IME_ACTION_DONE, onDoneAction = { unlockOrInitVaultBtn.performClick() })
    configureTvEditTextIme(rateLimitInput, EditorInfo.IME_ACTION_DONE, onDoneAction = { saveRateLimitBtn.performClick() })
    configureTvEditTextIme(modeATmdbInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeAMediaTypeInput })
    configureTvEditTextIme(modeAMediaTypeInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeASeasonInput })
    configureTvEditTextIme(modeASeasonInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeAEpisodeInput })
    configureTvEditTextIme(modeAEpisodeInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeAResolutionInput })
    configureTvEditTextIme(modeAResolutionInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeATitleInput })
    configureTvEditTextIme(modeATitleInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeAChannelInput })
    configureTvEditTextIme(modeAChannelInput, EditorInfo.IME_ACTION_DONE, onDoneAction = { startModeABtn.requestFocus() })
    configureTvEditTextIme(modeBMediaIdInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBSeasonInput })
    configureTvEditTextIme(modeBSeasonInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBEpisodeInput })
    configureTvEditTextIme(modeBEpisodeInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBSourceIdInput })
    configureTvEditTextIme(modeBSourceIdInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBSourceChatInput })
    configureTvEditTextIme(modeBSourceChatInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBSourceMsgInput })
    configureTvEditTextIme(modeBSourceMsgInput, EditorInfo.IME_ACTION_NEXT, nextFocusTarget = { modeBTargetChannelInput })
    configureTvEditTextIme(modeBTargetChannelInput, EditorInfo.IME_ACTION_DONE, onDoneAction = { startModeBBtn.requestFocus() })

    refreshAdminUploaderFocusChain()
    dialog.setView(scroll)
    showStandardTvDialog(dialog, flagSecure = true, initialFocusView = unlockOrInitVaultBtn)
    reloadCheckpointsInPlace()
}

internal fun MainActivity.launchSafVideoDocumentPicker() {
    try {
        val intent = TdLibSinglePassUploader.createSafOpenDocumentIntent()
        @Suppress("DEPRECATION")
        startActivityForResult(intent, MainActivity.REQUEST_CODE_SAF_VIDEO_PICK)
    } catch (e: Exception) {
        Toast.makeText(this, "SAF-Dateiauswahl konnte nicht geöffnet werden: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
    }
}

internal fun MainActivity.parseLegacyTelegramSourceChunk(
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

internal suspend fun MainActivity.fetchAndDecryptRemoteSourcesForModeB(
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
                // Zero-knowledge contract: never trust unencrypted server-supplied sources in Mode B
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

internal suspend fun MainActivity.enqueueModeBMirrorJobFromInputs(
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

            val rawLocalSourcesStr = runCatching {
                catalogDb.getMediaSourcesJson(mediaId, requestedSeason, requestedEpisode)
            }.getOrDefault("{}")
            val rawLocalSourcesObj = runCatching { JSONObject(rawLocalSourcesStr) }.getOrNull()
            val rawLocalSourcesArr = rawLocalSourcesObj?.optJSONArray("sources") ?: JSONArray()
            val localEpisodeRowsArr = if (rawLocalSourcesArr.length() > 0) {
                JSONArray().put(JSONObject().apply {
                    put("season", requestedSeason)
                    put("episode", requestedEpisode)
                    put("sources", rawLocalSourcesArr)
                })
            } else {
                detailObj.optJSONArray("episodes_sources")
                    ?: detailObj.optJSONArray("sources")
                    ?: JSONArray()
            }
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

internal fun MainActivity.requestPostNotificationsPermissionIfNeeded() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
    val prefs = getSharedPreferences(MainActivity.PREFS_TDLIB_STATE, Context.MODE_PRIVATE)
    if (prefs.getBoolean(MainActivity.PREF_NOTIF_PERM_REQUESTED, false)) return
    prefs.edit().putBoolean(MainActivity.PREF_NOTIF_PERM_REQUESTED, true).apply()
    mainHandler.post {
        if (isFinishing || isDestroyed) return@post
        try {
            requestPermissions(
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                MainActivity.REQUEST_CODE_POST_NOTIFICATIONS
            )
        } catch (_e: Exception) {
        }
    }
}
