package com.teleport.app

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Teleport V1 – Native Fire-TV D-Pad Controllable TDLib Authentication Dialog.
 *
 * Uses strictly the process-wide `TelePortApplication.tdLibManager(activity)` singleton
 * (NEVER instantiates `TdLibManager` inside an Activity!).
 *
 * Supports:
 * 1. Preferred TV QR-Code Login (`TdApi.RequestQrCodeAuthentication` -> `WaitQrCode(qrLink)`)
 *    rendered natively via ZXing with high-contrast border for living-room scanning.
 * 2. Full D-Pad / Remote Control fallback to Phone Number (`SetAuthenticationPhoneNumber`),
 *    Confirmation Code (`CheckAuthenticationCode`), and 2FA Cloud Password (`CheckAuthenticationPassword`).
 */
class TdLibLoginDialog(
    private val activity: Activity,
    private val onAuthenticated: ((tgUserId: Long) -> Unit)? = null,
    private val onDismissed: (() -> Unit)? = null
) {

    private val tdLibManager: TdLibManager = TelePortApplication.tdLibManager(activity)
    private var dialog: Dialog? = null
    private var uiScope: CoroutineScope? = null
    private var stateCollectorJob: Job? = null
    private var qrRenderJob: Job? = null
    private var apiCredsStatusLoadJob: Job? = null
    private var cachedApiCredsStatusJson: org.json.JSONObject? = null

    private lateinit var titleText: TextView
    private lateinit var subtitleText: TextView
    private lateinit var statusBannerText: TextView

    // QR section (preferred on Fire TV / Android TV)
    private lateinit var qrSectionContainer: LinearLayout
    private lateinit var qrImageView: ImageView
    private lateinit var switchToPhoneBtn: Button
    private lateinit var refreshQrBtn: Button

    // Phone / Code / 2FA fallback section
    private lateinit var inputSectionContainer: LinearLayout
    private lateinit var inputFieldLabel: TextView
    private lateinit var primaryEditText: EditText
    private lateinit var primarySubmitBtn: Button
    private lateinit var backToPhoneBtn: Button
    private lateinit var switchToQrBtn: Button

    // BYO Telegram API-ID & API-Hash section (Fire TV D-Pad & Touch friendly)
    private lateinit var apiCredentialsSectionContainer: LinearLayout
    private lateinit var apiCredsStatusInfoText: TextView
    private lateinit var apiIdEditText: EditText
    private lateinit var apiHashEditText: EditText
    private lateinit var toggleApiHashVisibilityBtn: Button
    private lateinit var apiCredsLiveHintText: TextView
    private lateinit var saveApiCredsBtn: Button
    private lateinit var clearApiCredsBtn: Button
    private lateinit var closeApiCredsFormBtn: Button
    private lateinit var openApiCredsToggleBtn: Button

    private var isApiHashVisible: Boolean = false
    private var isManualApiCredsFormOpen: Boolean = false
    private var isSubmittingAuthStep: Boolean = false
    private var currentQrBitmap: Bitmap? = null
    private var lastRenderedState: TdLibManager.AuthUiState = TdLibManager.AuthUiState.Uninitialized

    // Retry / Close controls
    private lateinit var retryBootstrapBtn: Button
    private lateinit var cancelBtn: Button

    fun show() {
        if (activity.isFinishing || activity.isDestroyed) return
        if (dialog?.isShowing == true) return

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        uiScope = scope

        val dlg = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dlg.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dlg.setCancelable(true)
        dlg.setContentView(buildRootLayout(activity))
        dlg.setOnDismissListener {
            cleanupScope()
            onDismissed?.invoke()
        }
        dlg.setOnKeyListener { _, keyCode, event ->
            val isBackOrEscape = keyCode == KeyEvent.KEYCODE_BACK ||
                keyCode == KeyEvent.KEYCODE_ESCAPE ||
                keyCode == KeyEvent.KEYCODE_BUTTON_B
            if (isBackOrEscape && event.action == KeyEvent.ACTION_UP) {
                if (isManualApiCredsFormOpen && lastRenderedState !is TdLibManager.AuthUiState.WaitingForApiCredentials) {
                    isManualApiCredsFormOpen = false
                    renderAuthState(lastRenderedState)
                } else {
                    dismiss()
                }
                true
            } else {
                false
            }
        }
        dialog = dlg
        dlg.show()

        // Ensure process-singleton TDLib is started (dynamically fetching api_id/api_hash from /api/tma/vault/config)
        tdLibManager.ensureStartedAsync()

        stateCollectorJob = scope.launch {
            tdLibManager.authUiState.collectLatest { state ->
                renderAuthState(state)
            }
        }
    }

    fun isShowing(): Boolean = dialog?.isShowing == true

    fun dismiss() {
        cleanupScope()
        try {
            if (dialog?.isShowing == true) {
                dialog?.dismiss()
            }
        } catch (_e: Exception) {
        }
        dialog = null
    }

    private fun clearSensitiveInputs() {
        try {
            if (::primaryEditText.isInitialized) {
                primaryEditText.setText("")
            }
        } catch (_e: Exception) {
        }
        try {
            if (::apiHashEditText.isInitialized) {
                apiHashEditText.setText("")
            }
        } catch (_e: Exception) {
        }
        isApiHashVisible = false
    }

    private fun releaseQrBitmap() {
        try {
            if (::qrImageView.isInitialized) {
                qrImageView.setImageDrawable(null)
            }
        } catch (_e: Exception) {
        }
        val oldBmp = currentQrBitmap
        currentQrBitmap = null
        if (oldBmp != null && !oldBmp.isRecycled) {
            try {
                oldBmp.recycle()
            } catch (_e: Exception) {
            }
        }
    }

    private fun cleanupScope() {
        clearSensitiveInputs()
        releaseQrBitmap()
        isSubmittingAuthStep = false
        qrRenderJob?.cancel()
        qrRenderJob = null
        apiCredsStatusLoadJob?.cancel()
        apiCredsStatusLoadJob = null
        stateCollectorJob?.cancel()
        stateCollectorJob = null
        uiScope?.cancel()
        uiScope = null
    }

    private fun buildRootLayout(context: Context): View {
        val isCompactPhone = context.resources.configuration.smallestScreenWidthDp < 600
        val isTv = ServerConfigStore.isTvPlatform(ServerConfigStore.detectDevicePlatform(context))
        val screenWidthPx = context.resources.displayMetrics.widthPixels
        val screenHeightPx = context.resources.displayMetrics.heightPixels
        val (overscanH, overscanV) = MainActivity.computeTvOverscanPaddingPx(
            screenWidthPx = screenWidthPx,
            screenHeightPx = screenHeightPx,
            isTv = isTv,
            fallbackHorizPx = if (isCompactPhone) dp(16) else dp(32),
            fallbackVertPx = dp(20)
        )

        val scroll = ScrollView(context).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#0B0C0F"))
        }

        val outer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(overscanH, overscanV, overscanH, overscanV.coerceAtLeast(dp(24)))
        }

        val cardWidthPx = if (isCompactPhone && !isTv) {
            ViewGroup.LayoutParams.MATCH_PARENT
        } else {
            minOf(dp(600), (screenWidthPx - overscanH * 2).coerceAtLeast(dp(320)))
        }
        val cardPad = if (isCompactPhone && !isTv) dp(18) else dp(28)

        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18).toFloat()
                setColor(Color.parseColor("#13151A"))
                setStroke(dp(1), Color.parseColor("#2A3446"))
            }
            setPadding(cardPad, dp(22), cardPad, dp(22))
            layoutParams = LinearLayout.LayoutParams(
                cardWidthPx,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        titleText = TextView(context).apply {
            text = "Telegram Direct-Stream Login (TDLib)"
            setTextColor(Color.parseColor("#F8FAFC"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            gravity = Gravity.CENTER
        }

        subtitleText = TextView(context).apply {
            text = "Verbindet den Fire-TV-Direkt-Player mit deinem Telegram-Account."
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, dp(14))
        }

        statusBannerText = TextView(context).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#FBBF24"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(10).toFloat()
                setColor(Color.parseColor("#291F0B"))
                setStroke(dp(1), Color.parseColor("#D97706"))
            }
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }

        // 1. QR Login Container (Preferred for Fire TV)
        qrSectionContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
            setPadding(0, dp(12), 0, dp(8))
        }

        qrImageView = ImageView(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(240), dp(240)).apply {
                topMargin = dp(8)
                bottomMargin = dp(12)
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(12).toFloat()
                setColor(Color.WHITE)
            }
            setPadding(dp(10), dp(10), dp(10), dp(10))
            contentDescription = "TDLib Telegram Login QR-Code"
        }

        val qrInstructions = TextView(context).apply {
            text = "1. Öffne Telegram auf dem Handy\n2. Einstellungen → Geräte → Desktop-Gerät koppeln\n3. Scanne diesen QR-Code"
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }

        refreshQrBtn = createDpadButton(context, "QR-Code erneuern", isPrimary = true).apply {
            setOnClickListener {
                tdLibManager.requestQrCodeAuthentication()
            }
        }

        switchToPhoneBtn = createDpadButton(context, "Fallback: Mit Telefonnummer anmelden", isPrimary = false).apply {
            setOnClickListener {
                tdLibManager.switchToPhoneNumberLogin()
            }
        }

        qrSectionContainer.addView(qrImageView)
        qrSectionContainer.addView(qrInstructions)
        qrSectionContainer.addView(refreshQrBtn)
        qrSectionContainer.addView(switchToPhoneBtn)

        // 2. Phone / Code / 2FA Fallback Container
        inputSectionContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
            setPadding(0, dp(12), 0, dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        inputFieldLabel = TextView(context).apply {
            text = "Telefonnummer (internationales Format, z. B. +49...):"
            setTextColor(Color.parseColor("#E2E8F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, 0, 0, dp(8))
        }

        primaryEditText = EditText(context).apply {
            id = View.generateViewId()
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            background = createFocusableInputStateDrawable()
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
        }

        primarySubmitBtn = createDpadButton(context, "Weiter", isPrimary = true)

        backToPhoneBtn = createDpadButton(context, "← Telefonnummer ändern", isPrimary = false).apply {
            visibility = View.GONE
            setOnClickListener {
                tdLibManager.switchToPhoneNumberLogin()
            }
        }

        switchToQrBtn = createDpadButton(context, "Bevorzugt für TV: QR-Code-Login nutzen", isPrimary = false).apply {
            setOnClickListener {
                tdLibManager.requestQrCodeAuthentication()
            }
        }

        inputSectionContainer.addView(inputFieldLabel)
        inputSectionContainer.addView(primaryEditText)
        inputSectionContainer.addView(primarySubmitBtn)
        inputSectionContainer.addView(backToPhoneBtn)
        inputSectionContainer.addView(switchToQrBtn)

        // 2b. BYO Telegram API-ID & API-Hash Container (WaitingForApiCredentials + Advanced Toggle)
        apiCredentialsSectionContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
            setPadding(0, dp(10), 0, dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val apiGuideBox = TextView(context).apply {
            text = "Eigene Telegram API-Daten erhalten (3 Schritte):\n" +
                "1. Öffne https://my.telegram.org und melde dich an.\n" +
                "2. Wähle „API development tools“ (App anlegen).\n" +
                "3. Trage App api_id (4–12 Ziffern) & api_hash (32 Hex-Zeichen) ein.\n" +
                "Daten bleiben verschlüsselt im lokalen Keystore (niemals auf dem Server)."
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(10).toFloat()
                setColor(Color.parseColor("#0F172A"))
                setStroke(dp(1), Color.parseColor("#334155"))
            }
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
        }

        apiCredsStatusInfoText = TextView(context).apply {
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(0, 0, 0, dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val apiIdLabel = TextView(context).apply {
            text = "Telegram API-ID (4–12 Ziffern):"
            setTextColor(Color.parseColor("#E2E8F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setPadding(0, 0, 0, dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        apiIdEditText = EditText(context).apply {
            id = View.generateViewId()
            hint = "z. B. 12345678"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
            inputType = InputType.TYPE_CLASS_NUMBER
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            background = createFocusableInputStateDrawable()
            setPadding(dp(14), dp(11), dp(14), dp(11))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
        }

        val apiHashLabel = TextView(context).apply {
            text = "Telegram API-Hash (32 Hex-Zeichen):"
            setTextColor(Color.parseColor("#E2E8F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setPadding(0, 0, 0, dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val apiHashRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(8)
            }
        }

        apiHashEditText = EditText(context).apply {
            id = View.generateViewId()
            hint = "32-stelliger Hex-Hash"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.MONOSPACE
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            minimumHeight = dp(48)
            background = createFocusableInputStateDrawable()
            setPadding(dp(14), dp(11), dp(14), dp(11))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(8)
            }
        }

        toggleApiHashVisibilityBtn = createDpadButton(context, "Anzeigen", isPrimary = false).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setPadding(dp(14), dp(11), dp(14), dp(11))
            setOnClickListener {
                isApiHashVisible = !isApiHashVisible
                val sel = apiHashEditText.selectionEnd.coerceAtLeast(0)
                apiHashEditText.inputType = if (isApiHashVisible) {
                    InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                } else {
                    InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                }
                apiHashEditText.typeface = Typeface.MONOSPACE
                apiHashEditText.setSelection(sel.coerceAtMost(apiHashEditText.text?.length ?: 0))
                text = if (isApiHashVisible) "Verbergen" else "Anzeigen"
            }
        }

        apiHashEditText.nextFocusRightId = toggleApiHashVisibilityBtn.id
        toggleApiHashVisibilityBtn.nextFocusLeftId = apiHashEditText.id

        apiHashRow.addView(apiHashEditText)
        apiHashRow.addView(toggleApiHashVisibilityBtn)

        apiCredsLiveHintText = TextView(context).apply {
            text = "Hinweis: Ein Wechsel der API-ID erfordert einen erneuten Telegram-Login."
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(0, dp(2), 0, dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val liveWatcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                updateApiCredsValidationUi()
            }
        }
        apiIdEditText.addTextChangedListener(liveWatcher)
        apiHashEditText.addTextChangedListener(liveWatcher)

        saveApiCredsBtn = createDpadButton(context, "API-Daten speichern & fortfahren", isPrimary = true).apply {
            setOnClickListener {
                submitCustomApiCredentials()
            }
        }

        clearApiCredsBtn = createDpadButton(context, "Eigene API-Daten entfernen / zurücksetzen", isPrimary = false).apply {
            visibility = View.GONE
            setOnClickListener {
                clearCustomApiCredentials()
            }
        }

        closeApiCredsFormBtn = createDpadButton(context, "Zurück zum Telegram-Login", isPrimary = false).apply {
            visibility = View.GONE
            setOnClickListener {
                isManualApiCredsFormOpen = false
                renderAuthState(lastRenderedState)
            }
        }

        apiCredentialsSectionContainer.addView(apiGuideBox)
        apiCredentialsSectionContainer.addView(apiCredsStatusInfoText)
        apiCredentialsSectionContainer.addView(apiIdLabel)
        apiCredentialsSectionContainer.addView(apiIdEditText)
        apiCredentialsSectionContainer.addView(apiHashLabel)
        apiCredentialsSectionContainer.addView(apiHashRow)
        apiCredentialsSectionContainer.addView(apiCredsLiveHintText)
        apiCredentialsSectionContainer.addView(saveApiCredsBtn)
        apiCredentialsSectionContainer.addView(clearApiCredsBtn)
        apiCredentialsSectionContainer.addView(closeApiCredsFormBtn)

        // 3. Advanced BYO Toggle, Retry & Cancel buttons
        openApiCredsToggleBtn = createDpadButton(context, "Eigene API-Daten (Erweitert)", isPrimary = false).apply {
            visibility = View.GONE
            setOnClickListener {
                isManualApiCredsFormOpen = true
                prefillApiCredsFormFromStatus()
                renderAuthState(lastRenderedState)
                apiIdEditText.requestFocus()
            }
        }

        retryBootstrapBtn = createDpadButton(context, "Erneut versuchen", isPrimary = true).apply {
            visibility = View.GONE
            setOnClickListener {
                tdLibManager.ensureStartedAsync()
            }
        }

        cancelBtn = createDpadButton(context, "Schließen", isPrimary = false).apply {
            setOnClickListener {
                dismiss()
            }
        }

        card.addView(titleText)
        card.addView(subtitleText)
        card.addView(statusBannerText)
        card.addView(qrSectionContainer)
        card.addView(inputSectionContainer)
        card.addView(apiCredentialsSectionContainer)
        card.addView(openApiCredsToggleBtn)
        card.addView(retryBootstrapBtn)
        card.addView(cancelBtn)

        outer.addView(card)
        scroll.addView(outer)
        return scroll
    }

    private fun prefillApiCredsFormFromStatus() {
        cachedApiCredsStatusJson?.let { applyApiCredsStatusToUi(it, applyFormPrefill = true) }
        refreshApiCredsStatusAsync(applyFormPrefill = true)
    }

    private fun refreshApiCredsStatusAsync(applyFormPrefill: Boolean) {
        apiCredsStatusLoadJob?.cancel()
        apiCredsStatusLoadJob = uiScope?.launch {
            val status = withContext(Dispatchers.IO) {
                tdLibManager.getTgApiCredentialStatusJson()
            }
            if (dialog?.isShowing != true) return@launch
            cachedApiCredsStatusJson = status
            applyApiCredsStatusToUi(status, applyFormPrefill = applyFormPrefill)
            updateDynamicDpadFocusChains()
        }
    }

    private fun applyApiCredsStatusToUi(status: org.json.JSONObject, applyFormPrefill: Boolean) {
        val hasCustom = status.optBoolean("has_custom", false)
        val serverConfigured = status.optBoolean("server_configured", false)
        val customId = status.optInt("custom_api_id", 0)
        val customHashMasked = status.optString("custom_api_hash_masked", "")
        val serverId = status.optInt("server_api_id", 0)

        if (::openApiCredsToggleBtn.isInitialized) {
            openApiCredsToggleBtn.text = if (hasCustom && customId > 0) {
                "Eigene API-Daten verwalten (#$customId)"
            } else {
                "Eigene API-Daten verwenden (Erweitert)"
            }
        }

        if (!applyFormPrefill) return

        if (hasCustom && customId > 0) {
            if (apiIdEditText.text.isNullOrBlank()) {
                apiIdEditText.setText(customId.toString())
            }
            apiHashEditText.hint = if (customHashMasked.isNotBlank()) "Gespeichert: $customHashMasked" else "32-stelliger Hex-Hash"
            apiCredsStatusInfoText.text = "Aktiv: Eigene API-ID #$customId (bevorzugt vor Server-Config). Wechsel der API-ID erfordert neuen Login."
            clearApiCredsBtn.visibility = View.VISIBLE
        } else if (serverConfigured && serverId > 0) {
            apiHashEditText.hint = "32-stelliger Hex-Hash"
            apiCredsStatusInfoText.text = "Aktiv: Server-API (#$serverId). Optional kannst du eigene Daten hinterlegen (Wechsel erfordert neuen Login)."
            clearApiCredsBtn.visibility = View.GONE
        } else {
            apiHashEditText.hint = "32-stelliger Hex-Hash"
            apiCredsStatusInfoText.text = "Auf dem Server sind keine Telegram API-Daten hinterlegt. Bitte gib deine eigene API-ID & API-Hash ein."
            clearApiCredsBtn.visibility = View.GONE
        }
        updateApiCredsValidationUi()
    }

    private fun updateApiCredsValidationUi() {
        val cleanId = apiIdEditText.text?.toString()?.trim().orEmpty()
        val cleanHash = apiHashEditText.text?.toString()?.trim().orEmpty()
        val parsedId = TeleportKeystoreVault.parseValidTgApiId(cleanId)
        val validHash = TeleportKeystoreVault.normalizeValidTgApiHash(cleanHash)
        val valid = parsedId != null && validHash != null

        saveApiCredsBtn.isEnabled = valid
        saveApiCredsBtn.alpha = if (valid) 1.0f else 0.55f

        when {
            cleanId.isEmpty() && cleanHash.isEmpty() -> {
                apiCredsLiveHintText.setTextColor(Color.parseColor("#94A3B8"))
                apiCredsLiveHintText.text = "Hinweis: Ein Wechsel der API-ID trennt die alte TDLib-Sitzung und erfordert einen erneuten Login."
            }
            parsedId == null -> {
                apiCredsLiveHintText.setTextColor(Color.parseColor("#FBBF24"))
                apiCredsLiveHintText.text = "API-ID muss aus 4 bis 12 Ziffern bestehen."
            }
            validHash == null -> {
                apiCredsLiveHintText.setTextColor(Color.parseColor("#FBBF24"))
                apiCredsLiveHintText.text = "API-Hash muss exakt 32 Hex-Zeichen (0–9, a–f) enthalten (${cleanHash.length}/32)."
            }
            else -> {
                apiCredsLiveHintText.setTextColor(Color.parseColor("#34D399"))
                apiCredsLiveHintText.text = "Format gültig (API-ID $parsedId · 32 Hex-Zeichen). Bereit zum Speichern."
            }
        }
    }

    private fun submitCustomApiCredentials() {
        val cleanId = apiIdEditText.text?.toString()?.trim().orEmpty()
        val cleanHash = apiHashEditText.text?.toString()?.trim().orEmpty()
        apiIdEditText.setText(cleanId)
        apiHashEditText.setText(cleanHash)

        val parsedId = TeleportKeystoreVault.parseValidTgApiId(cleanId)
        val validHash = TeleportKeystoreVault.normalizeValidTgApiHash(cleanHash)
        if (parsedId == null || validHash == null) {
            showErrorBannerIfPresent("Bitte gültige API-ID (4–12 Ziffern) und API-Hash (32 Hex-Zeichen) eingeben.")
            return
        }

        saveApiCredsBtn.isEnabled = false
        showErrorBannerIfPresent("Speichere eigene API-Daten & starte TDLib neu…")
        tdLibManager.applyCustomApiCredentialsAsync(
            apiId = parsedId,
            apiHash = validHash,
            preferPhoneLogin = true
        ) { res ->
            uiScope?.launch {
                saveApiCredsBtn.isEnabled = true
                if (res.ok) {
                    apiHashEditText.setText("")
                    isApiHashVisible = false
                    isManualApiCredsFormOpen = false
                    showErrorBannerIfPresent(null)
                    renderAuthState(tdLibManager.authUiState.value)
                } else {
                    showErrorBannerIfPresent(res.error ?: "Speichern der API-Daten fehlgeschlagen.")
                }
            }
        }
    }

    private fun clearCustomApiCredentials() {
        clearApiCredsBtn.isEnabled = false
        showErrorBannerIfPresent("Entferne eigene API-Daten & setze TDLib-Sitzung sauber zurück…")
        tdLibManager.clearCustomApiCredentialsAsync { res ->
            uiScope?.launch {
                clearApiCredsBtn.isEnabled = true
                apiIdEditText.setText("")
                apiHashEditText.setText("")
                if (res.ok) {
                    isManualApiCredsFormOpen = res.waitingForCredentials
                    prefillApiCredsFormFromStatus()
                    showErrorBannerIfPresent(
                        if (res.sessionReset) "Eigene API-Daten entfernt und bestehende Sitzung zurückgesetzt." else null
                    )
                    renderAuthState(tdLibManager.authUiState.value)
                } else {
                    showErrorBannerIfPresent(res.error ?: "Zurücksetzen fehlgeschlagen.")
                }
            }
        }
    }

    private fun renderAuthState(state: TdLibManager.AuthUiState) {
        lastRenderedState = state
        isSubmittingAuthStep = false
        if (::primarySubmitBtn.isInitialized) {
            primarySubmitBtn.isEnabled = true
        }
        if (state !is TdLibManager.AuthUiState.WaitQrCode) {
            qrRenderJob?.cancel()
            releaseQrBitmap()
        }
        cachedApiCredsStatusJson?.let { applyApiCredsStatusToUi(it, applyFormPrefill = false) }
        refreshApiCredsStatusAsync(applyFormPrefill = isManualApiCredsFormOpen || state is TdLibManager.AuthUiState.WaitingForApiCredentials)

        if (isManualApiCredsFormOpen && state !is TdLibManager.AuthUiState.Ready) {
            subtitleText.text = "Eigene Telegram API-Daten (Erweitert)"
            qrSectionContainer.visibility = View.GONE
            inputSectionContainer.visibility = View.GONE
            retryBootstrapBtn.visibility = View.GONE
            openApiCredsToggleBtn.visibility = View.GONE
            apiCredentialsSectionContainer.visibility = View.VISIBLE
            closeApiCredsFormBtn.visibility = if (state is TdLibManager.AuthUiState.WaitingForApiCredentials) View.GONE else View.VISIBLE
            prefillApiCredsFormFromStatus()
            updateDynamicDpadFocusChains()
            return
        }

        when (state) {
            is TdLibManager.AuthUiState.Uninitialized,
            is TdLibManager.AuthUiState.InitializingParameters -> {
                subtitleText.text = "Lade dynamische Vault-Konfiguration (/api/tma/vault/config) & starte TDLib..."
                statusBannerText.visibility = View.GONE
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                openApiCredsToggleBtn.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
            }

            is TdLibManager.AuthUiState.WaitingForApiCredentials -> {
                subtitleText.text = "Eigene Telegram API-Zugangsdaten erforderlich"
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                openApiCredsToggleBtn.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.VISIBLE
                closeApiCredsFormBtn.visibility = View.GONE
                prefillApiCredsFormFromStatus()
                apiIdEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitQrCode -> {
                subtitleText.text = "QR-Code Login für Fire TV / Android TV aktiv"
                statusBannerText.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                qrSectionContainer.visibility = View.VISIBLE
                openApiCredsToggleBtn.visibility = View.VISIBLE

                val targetQrLink = state.qrLink
                val qrSizePx = dp(240)
                qrRenderJob?.cancel()
                qrRenderJob = uiScope?.launch {
                    val qrBmp = withContext(Dispatchers.Default) {
                        generateQrBitmap(targetQrLink, qrSizePx)
                    }
                    val current = lastRenderedState
                    if (qrBmp != null && current is TdLibManager.AuthUiState.WaitQrCode && current.qrLink == targetQrLink) {
                        val oldBmp = currentQrBitmap
                        currentQrBitmap = qrBmp
                        qrImageView.setImageBitmap(qrBmp)
                        if (oldBmp != null && oldBmp !== qrBmp && !oldBmp.isRecycled) {
                            try {
                                oldBmp.recycle()
                            } catch (_e: Exception) {
                            }
                        }
                    } else if (qrBmp != null && !qrBmp.isRecycled) {
                        try {
                            qrBmp.recycle()
                        } catch (_e: Exception) {
                        }
                    }
                }
                switchToPhoneBtn.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitPhoneNumber -> {
                subtitleText.text = "Anmeldung per Telefonnummer"
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                backToPhoneBtn.visibility = View.GONE
                switchToQrBtn.visibility = View.VISIBLE
                openApiCredsToggleBtn.visibility = View.VISIBLE

                inputFieldLabel.text = "Telefonnummer (z. B. +491701234567):"
                primaryEditText.hint = "+49..."
                primaryEditText.inputType = InputType.TYPE_CLASS_PHONE
                primarySubmitBtn.text = "Bestätigungscode anfordern"
                primarySubmitBtn.setOnClickListener {
                    if (isSubmittingAuthStep) return@setOnClickListener
                    val phone = primaryEditText.text?.toString()?.trim().orEmpty()
                    if (phone.isEmpty()) {
                        showErrorBannerIfPresent("Bitte eine gültige Telefonnummer eingeben.")
                        return@setOnClickListener
                    }
                    isSubmittingAuthStep = true
                    primarySubmitBtn.isEnabled = false
                    primarySubmitBtn.text = "Sende Anfrage..."
                    tdLibManager.submitPhoneNumber(phone)
                }
                primaryEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitCode -> {
                val lenHint = if (state.codeLength > 0) " (${state.codeLength}-stellig)" else ""
                subtitleText.text = "Telegram hat einen Code an ${state.phoneNumber} gesendet$lenHint."
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                backToPhoneBtn.visibility = View.VISIBLE
                switchToQrBtn.visibility = View.VISIBLE
                openApiCredsToggleBtn.visibility = View.VISIBLE

                inputFieldLabel.text = "Telegram-Bestätigungscode$lenHint:"
                primaryEditText.setText("")
                primaryEditText.hint = "Code eingeben"
                primaryEditText.inputType = InputType.TYPE_CLASS_NUMBER
                primarySubmitBtn.text = "Code prüfen"
                primarySubmitBtn.setOnClickListener {
                    if (isSubmittingAuthStep) return@setOnClickListener
                    val code = primaryEditText.text?.toString()?.trim().orEmpty()
                    if (code.isEmpty()) {
                        showErrorBannerIfPresent("Bitte den Telegram-Bestätigungscode eingeben.")
                        return@setOnClickListener
                    }
                    isSubmittingAuthStep = true
                    primarySubmitBtn.isEnabled = false
                    primarySubmitBtn.text = "Prüfe Code..."
                    tdLibManager.submitAuthenticationCode(code)
                }
                primaryEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitPassword -> {
                val hintInfo = if (state.passwordHint.isNotBlank()) " (Hinweis: ${state.passwordHint})" else ""
                subtitleText.text = "Zwei-Faktor-Authentifizierung (2FA Cloud-Passwort)$hintInfo"
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                backToPhoneBtn.visibility = View.GONE
                switchToQrBtn.visibility = View.GONE
                openApiCredsToggleBtn.visibility = View.GONE

                inputFieldLabel.text = "Telegram 2FA-Passwort$hintInfo:"
                primaryEditText.setText("")
                primaryEditText.hint = "2FA-Passwort"
                primaryEditText.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                primarySubmitBtn.text = "2FA-Passwort bestätigen"
                primarySubmitBtn.setOnClickListener {
                    if (isSubmittingAuthStep) return@setOnClickListener
                    val passwordInput = primaryEditText.text?.toString().orEmpty()
                    primaryEditText.setText("")
                    if (passwordInput.isEmpty()) {
                        showErrorBannerIfPresent("Bitte das 2FA-Passwort eingeben.")
                        return@setOnClickListener
                    }
                    isSubmittingAuthStep = true
                    primarySubmitBtn.isEnabled = false
                    primarySubmitBtn.text = "Prüfe Passwort..."
                    tdLibManager.submitTwoFactorPassword(passwordInput)
                }
                primaryEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.Ready -> {
                onAuthenticated?.invoke(state.tgUserId)
                dismiss()
            }

            is TdLibManager.AuthUiState.LoggingOut,
            is TdLibManager.AuthUiState.Closed -> {
                subtitleText.text = "TDLib-Sitzung wird neu gestartet..."
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                openApiCredsToggleBtn.visibility = View.VISIBLE
                retryBootstrapBtn.visibility = View.VISIBLE
            }

            is TdLibManager.AuthUiState.FatalError -> {
                subtitleText.text = "TDLib-Verbindungsstatus"
                val translated = TeleportErrorTranslator.translateMessage(state.message)
                showErrorBannerIfPresent(translated.userMessage)
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                apiCredentialsSectionContainer.visibility = View.GONE
                openApiCredsToggleBtn.visibility = View.VISIBLE
                retryBootstrapBtn.visibility = View.VISIBLE
                retryBootstrapBtn.requestFocus()
            }
        }
        updateDynamicDpadFocusChains()
    }

    /**
     * Links only currently visible controls into clean vertical/horizontal D-Pad chains
     * so Fire TV remotes never jump into hidden (`View.GONE`) buttons.
     */
    private fun updateDynamicDpadFocusChains() {
        val visibleVertical = mutableListOf<View>()
        if (qrSectionContainer.visibility == View.VISIBLE) {
            if (refreshQrBtn.visibility == View.VISIBLE) visibleVertical.add(refreshQrBtn)
            if (switchToPhoneBtn.visibility == View.VISIBLE) visibleVertical.add(switchToPhoneBtn)
        }
        if (inputSectionContainer.visibility == View.VISIBLE) {
            if (primaryEditText.visibility == View.VISIBLE) visibleVertical.add(primaryEditText)
            if (primarySubmitBtn.visibility == View.VISIBLE) visibleVertical.add(primarySubmitBtn)
            if (backToPhoneBtn.visibility == View.VISIBLE) visibleVertical.add(backToPhoneBtn)
            if (switchToQrBtn.visibility == View.VISIBLE) visibleVertical.add(switchToQrBtn)
        }
        if (apiCredentialsSectionContainer.visibility == View.VISIBLE) {
            visibleVertical.add(apiIdEditText)
            visibleVertical.add(apiHashEditText)
            if (saveApiCredsBtn.visibility == View.VISIBLE) visibleVertical.add(saveApiCredsBtn)
            if (clearApiCredsBtn.visibility == View.VISIBLE) visibleVertical.add(clearApiCredsBtn)
            if (closeApiCredsFormBtn.visibility == View.VISIBLE) visibleVertical.add(closeApiCredsFormBtn)
        }
        if (openApiCredsToggleBtn.visibility == View.VISIBLE) visibleVertical.add(openApiCredsToggleBtn)
        if (retryBootstrapBtn.visibility == View.VISIBLE) visibleVertical.add(retryBootstrapBtn)
        if (cancelBtn.visibility == View.VISIBLE) visibleVertical.add(cancelBtn)

        visibleVertical.forEach { view ->
            if (view.id == View.NO_ID) view.id = View.generateViewId()
        }
        for (i in visibleVertical.indices) {
            val current = visibleVertical[i]
            current.nextFocusUpId = if (i > 0) visibleVertical[i - 1].id else current.id
            current.nextFocusDownId = if (i < visibleVertical.lastIndex) visibleVertical[i + 1].id else current.id
        }
        if (apiCredentialsSectionContainer.visibility == View.VISIBLE) {
            toggleApiHashVisibilityBtn.nextFocusLeftId = apiHashEditText.id
            apiHashEditText.nextFocusRightId = toggleApiHashVisibilityBtn.id
            toggleApiHashVisibilityBtn.nextFocusUpId = apiIdEditText.id
            toggleApiHashVisibilityBtn.nextFocusDownId = apiHashEditText.nextFocusDownId
        }
    }

    private fun showErrorBannerIfPresent(message: String?) {
        if (message.isNullOrBlank()) {
            statusBannerText.visibility = View.GONE
        } else {
            statusBannerText.text = message
            statusBannerText.visibility = View.VISIBLE
        }
    }

    private fun createDpadButton(context: Context, label: String, isPrimary: Boolean): Button {
        return Button(context).apply {
            id = View.generateViewId()
            text = label
            isAllCaps = false
            isFocusable = true
            isFocusableInTouchMode = false
            minimumHeight = dp(48)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            background = createFocusableButtonStateDrawable(isPrimary = isPrimary)
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(8)
            }
        }
    }

    private fun createFocusableButtonStateDrawable(isPrimary: Boolean): StateListDrawable {
        val focusedBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(12).toFloat()
            setColor(Color.parseColor(if (isPrimary) "#0EA5E9" else "#334155"))
            setStroke(dp(3), Color.parseColor("#FF7A00"))
        }
        val pressedBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(12).toFloat()
            setColor(Color.parseColor(if (isPrimary) "#0369A1" else "#475569"))
            setStroke(dp(3), Color.parseColor("#FFB74D"))
        }
        val normalBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(12).toFloat()
            setColor(Color.parseColor(if (isPrimary) "#0284C7" else "#1E293B"))
            setStroke(dp(1), Color.parseColor(if (isPrimary) "#38BDF8" else "#334155"))
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressedBg)
            addState(intArrayOf(android.R.attr.state_focused), focusedBg)
            addState(intArrayOf(), normalBg)
        }
    }

    private fun createFocusableInputStateDrawable(): StateListDrawable {
        val focusedBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(10).toFloat()
            setColor(Color.parseColor("#0F172A"))
            setStroke(dp(3), Color.parseColor("#FF7A00"))
        }
        val normalBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(10).toFloat()
            setColor(Color.parseColor("#0F172A"))
            setStroke(dp(1), Color.parseColor("#334155"))
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focusedBg)
            addState(intArrayOf(), normalBg)
        }
    }

    private fun generateQrBitmap(content: String, sizePx: Int): Bitmap? {
        if (content.isBlank() || sizePx <= 0) return null
        return try {
            val hints = mapOf(
                EncodeHintType.CHARACTER_SET to "UTF-8",
                EncodeHintType.MARGIN to 1
            )
            val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
            val width = matrix.width
            val height = matrix.height
            val pixels = IntArray(width * height)
            for (y in 0 until height) {
                val offset = y * width
                for (x in 0 until width) {
                    pixels[offset + x] = if (matrix.get(x, y)) Color.BLACK else Color.WHITE
                }
            }
            Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565).apply {
                setPixels(pixels, 0, width, 0, 0, width, height)
            }
        } catch (_e: Exception) {
            null
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics
        ).toInt()
    }
}
