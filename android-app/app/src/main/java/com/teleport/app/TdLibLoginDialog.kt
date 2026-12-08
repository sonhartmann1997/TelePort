package com.teleport.app

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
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
    private lateinit var switchToQrBtn: Button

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
            if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                dismiss()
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

    private fun cleanupScope() {
        stateCollectorJob?.cancel()
        stateCollectorJob = null
        uiScope?.cancel()
        uiScope = null
    }

    private fun buildRootLayout(context: Context): View {
        val scroll = ScrollView(context).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#0B0F17"))
        }

        val outer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(24), dp(32), dp(24))
        }

        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18).toFloat()
                setColor(Color.parseColor("#151C28"))
                setStroke(dp(2), Color.parseColor("#2A364F"))
            }
            setPadding(dp(28), dp(24), dp(28), dp(24))
            layoutParams = LinearLayout.LayoutParams(
                dp(580),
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
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            isSingleLine = true
            isFocusable = true
            isFocusableInTouchMode = true
            background = createFocusableInputBackground(false)
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.background = createFocusableInputBackground(hasFocus)
            }
        }

        primarySubmitBtn = createDpadButton(context, "Weiter", isPrimary = true)

        switchToQrBtn = createDpadButton(context, "Bevorzugt für TV: QR-Code-Login nutzen", isPrimary = false).apply {
            setOnClickListener {
                tdLibManager.requestQrCodeAuthentication()
            }
        }

        inputSectionContainer.addView(inputFieldLabel)
        inputSectionContainer.addView(primaryEditText)
        inputSectionContainer.addView(primarySubmitBtn)
        inputSectionContainer.addView(switchToQrBtn)

        // 3. Retry & Cancel buttons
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
        card.addView(retryBootstrapBtn)
        card.addView(cancelBtn)

        outer.addView(card)
        scroll.addView(outer)
        return scroll
    }

    private fun renderAuthState(state: TdLibManager.AuthUiState) {
        when (state) {
            is TdLibManager.AuthUiState.Uninitialized,
            is TdLibManager.AuthUiState.InitializingParameters -> {
                subtitleText.text = "Lade dynamische Vault-Konfiguration (/api/tma/vault/config) & starte TDLib..."
                statusBannerText.visibility = View.GONE
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
            }

            is TdLibManager.AuthUiState.WaitQrCode -> {
                subtitleText.text = "QR-Code Login für Fire TV / Android TV aktiv"
                statusBannerText.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                qrSectionContainer.visibility = View.VISIBLE

                val qrBmp = generateQrBitmap(state.qrLink, dp(240))
                if (qrBmp != null) {
                    qrImageView.setImageBitmap(qrBmp)
                }
                switchToPhoneBtn.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitPhoneNumber -> {
                subtitleText.text = "Anmeldung per Telefonnummer (Fallback)"
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                switchToQrBtn.visibility = View.VISIBLE

                inputFieldLabel.text = "Telefonnummer (z. B. +491701234567):"
                primaryEditText.hint = "+49..."
                primaryEditText.inputType = InputType.TYPE_CLASS_PHONE
                primarySubmitBtn.text = "Bestätigungscode anfordern"
                primarySubmitBtn.setOnClickListener {
                    tdLibManager.submitPhoneNumber(primaryEditText.text?.toString().orEmpty())
                }
                primaryEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitCode -> {
                val lenHint = if (state.codeLength > 0) " (${state.codeLength}-stellig)" else ""
                subtitleText.text = "Telegram hat einen Code an ${state.phoneNumber} gesendet$lenHint."
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                switchToQrBtn.visibility = View.VISIBLE

                inputFieldLabel.text = "Telegram-Bestätigungscode$lenHint:"
                primaryEditText.setText("")
                primaryEditText.hint = "Code eingeben"
                primaryEditText.inputType = InputType.TYPE_CLASS_NUMBER
                primarySubmitBtn.text = "Code prüfen"
                primarySubmitBtn.setOnClickListener {
                    tdLibManager.submitAuthenticationCode(primaryEditText.text?.toString().orEmpty())
                }
                primaryEditText.requestFocus()
            }

            is TdLibManager.AuthUiState.WaitPassword -> {
                val hintInfo = if (state.passwordHint.isNotBlank()) " (Hinweis: ${state.passwordHint})" else ""
                subtitleText.text = "Zwei-Faktor-Authentifizierung (2FA Cloud-Passwort)$hintInfo"
                showErrorBannerIfPresent(state.errorHint)
                qrSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.GONE
                inputSectionContainer.visibility = View.VISIBLE
                switchToQrBtn.visibility = View.GONE

                inputFieldLabel.text = "Telegram 2FA-Passwort$hintInfo:"
                primaryEditText.setText("")
                primaryEditText.hint = "2FA-Passwort"
                primaryEditText.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                primarySubmitBtn.text = "2FA-Passwort bestätigen"
                primarySubmitBtn.setOnClickListener {
                    tdLibManager.submitTwoFactorPassword(primaryEditText.text?.toString().orEmpty())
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
                retryBootstrapBtn.visibility = View.VISIBLE
            }

            is TdLibManager.AuthUiState.FatalError -> {
                subtitleText.text = "TDLib-Verbindungsstatus"
                showErrorBannerIfPresent(state.message)
                qrSectionContainer.visibility = View.GONE
                inputSectionContainer.visibility = View.GONE
                retryBootstrapBtn.visibility = View.VISIBLE
                retryBootstrapBtn.requestFocus()
            }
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
            text = label
            isAllCaps = false
            isFocusable = true
            isFocusableInTouchMode = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            background = createFocusableButtonBackground(isPrimary = isPrimary, hasFocus = false)
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(8)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.background = createFocusableButtonBackground(isPrimary = isPrimary, hasFocus = hasFocus)
                v.scaleX = if (hasFocus) 1.03f else 1.0f
                v.scaleY = if (hasFocus) 1.03f else 1.0f
            }
        }
    }

    private fun createFocusableButtonBackground(isPrimary: Boolean, hasFocus: Boolean): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(12).toFloat()
            val fillColor = when {
                isPrimary && hasFocus -> Color.parseColor("#3B82F6")
                isPrimary -> Color.parseColor("#2563EB")
                hasFocus -> Color.parseColor("#334155")
                else -> Color.parseColor("#1E293B")
            }
            val strokeColor = if (hasFocus) Color.parseColor("#38BDF8") else Color.parseColor("#475569")
            val strokeWidth = if (hasFocus) dp(3) else dp(1)
            setColor(fillColor)
            setStroke(strokeWidth, strokeColor)
        }
    }

    private fun createFocusableInputBackground(hasFocus: Boolean): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(10).toFloat()
            setColor(Color.parseColor("#0F172A"))
            val strokeColor = if (hasFocus) Color.parseColor("#38BDF8") else Color.parseColor("#334155")
            val strokeWidth = if (hasFocus) dp(3) else dp(1)
            setStroke(strokeWidth, strokeColor)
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
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply {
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
