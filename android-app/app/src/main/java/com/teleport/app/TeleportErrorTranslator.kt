package com.teleport.app

import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException

/**
 * Structured HTTP/Worker API exception carrying parsed Worker error codes (e.g.
 * `D1_DAILY_WRITE_LIMIT_EXCEEDED`, `POW_EXPIRED`, `BOT_CHAT_NOT_STARTED`,
 * `PROTECT_CONTENT_ENABLED`, `BOT_MISSING_CHANNEL_ADMIN`) and optional `bot_username`.
 * Subclasses `IOException` so existing network error handlers stay 100% compatible.
 */
class TeleportWorkerApiException(
    val statusCode: Int,
    val errorCode: String?,
    val rawBody: String = "",
    val botUsername: String? = null,
    val retryAfterMs: Long? = null,
    detailMessage: String? = null
) : IOException(
    detailMessage ?: TeleportErrorTranslator.translateApiError(
        statusCode = statusCode,
        errorCode = errorCode,
        rawBody = rawBody,
        botUsername = botUsername
    ).userMessage
)

/**
 * Raised when a `409 DEVICE_ID_CONFLICT` occurs while this device already holds an active local
 * telegram-free `br_` account with live keys. Requires explicit user confirmation before
 * rotating/replacing the existing local account keys.
 */
class ExistingBrAccountReplaceConfirmationRequiredException(
    val existingUserHash: String,
    detailMessage: String = "Auf diesem Gerät ist bereits ein aktives TelePort-Konto ohne Telegram eingerichtet. Möchtest du das bestehende Konto wirklich ersetzen?"
) : IOException(detailMessage)

/**
 * Central German error translator for Cloudflare Worker & network errors across
 * Pairing, Catalog-Sync, Delivery, and Setup UIs (Smartphone Touch & Fire TV D-Pad).
 */
object TeleportErrorTranslator {

    const val CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED = "D1_DAILY_WRITE_LIMIT_EXCEEDED"
    const val CODE_POW_EXPIRED = "POW_EXPIRED"
    const val CODE_BOT_CHAT_NOT_STARTED = "BOT_CHAT_NOT_STARTED"
    const val CODE_PROTECT_CONTENT_ENABLED = "PROTECT_CONTENT_ENABLED"
    const val CODE_BOT_MISSING_CHANNEL_ADMIN = "BOT_MISSING_CHANNEL_ADMIN"
    const val CODE_BOOTSTRAP_ALREADY_COMPLETED = "BOOTSTRAP_ALREADY_COMPLETED"
    const val CODE_BOOTSTRAP_INVITE_KEY_REQUIRED = "BOOT" + "STRAP_INVITE_KEY_REQUIRED"
    const val CODE_TOFU_ADMIN_KEY_MISMATCH = "TOFU_" + "ADMIN_KEY_MISMATCH"

    const val MSG_D1_DAILY_WRITE_LIMIT_EXCEEDED =
        "Cloudflare-Tageslimit erreicht (Reset um 01:00 Uhr MEZ). Bereits geladene Filme bleiben offline nutzbar."
    const val MSG_PROTECT_CONTENT_ENABLED =
        "Im Telegram-Speicherkanal ist ‚Inhalte schützen‘ aktiv — bitte dort ausschalten."
    const val MSG_BOT_MISSING_CHANNEL_ADMIN =
        "Liefer-Bot hat keine Admin-Rechte im Speicherkanal."
    const val MSG_BOT_CHAT_NOT_STARTED =
        "Der TelePort-Bot wurde in Telegram noch nicht gestartet. Bitte einmalig auf „Bot in Telegram öffnen (/start)“ tippen."
    const val MSG_BOOTSTRAP_ALREADY_COMPLETED =
        "Für dein Konto ist bereits ein vertrauenswürdiges Erstgerät eingerichtet. Kopple dieses Gerät bitte per QR-/SAS-Code über dein Hauptgerät."
    const val MSG_TOFU_ADMIN_KEY_MISMATCH =
        "Achtung: Der kryptografische Admin-Schlüssel dieses Servers stimmt nicht mit dem lokal gespeicherten TOFU-Pin überein."
    const val LABEL_OPEN_BOT_START_BUTTON = "Bot in Telegram öffnen (/start)"

    private val KNOWN_WORKER_CODES = listOf(
        CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED,
        CODE_POW_EXPIRED,
        CODE_BOT_CHAT_NOT_STARTED,
        CODE_PROTECT_CONTENT_ENABLED,
        CODE_BOT_MISSING_CHANNEL_ADMIN,
        CODE_BOOTSTRAP_ALREADY_COMPLETED,
        CODE_BOOTSTRAP_INVITE_KEY_REQUIRED,
        CODE_TOFU_ADMIN_KEY_MISMATCH,
        "DEVICE_ID_CONFLICT",
        "TICKET_ALREADY_CONSUMED",
        "TICKET_EXPIRED",
        "TMA_INIT_DATA_REPLAYED",
        "INCOMPLETE_STAGED_ENVELOPES",
        "INVITE_IN_USE",
        "INVITE_ALREADY_USED",
        "INVITE_EXPIRED",
        "INVITE_BURNED",
        "INVITE_REVOKED",
        "INVITE_NOT_FOUND",
        "INVITE_STRICT_TARGET_MISMATCH",
        "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING",
        "EXISTING_ACCOUNT_REPLACE_CONFIRMATION_REQUIRED",
        "CLUB_CARD_NOT_FOUND",
        "CLUB_CARD_REVOKED",
        "CLUB_CARD_EXPIRED",
        "CLUB_CARD_MAX_CLAIMS_REACHED",
        "CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM",
        "TELEGRAM_AUTH_REQUIRED",
        "INVALID_CLAIM_TOKEN",
        "INVALID_OR_EXPIRED_GUEST_PASS",
        "GUEST_PASS_BOUND_OTHER_DEVICE",
        "RATE_LIMITED",
        "TOO_MANY_REQUESTS",
        "KEY_VERSION_STALE",
        "VERSION_CONFLICT",
        "CHUNK_SOURCE_MISSING",
        "DEVICE_ID_ALREADY_REVOKED",
        "DEVICE_OR_USER_REVOKED",
        "DEVICE_REVOKED",
        "GUEST_PASS_OWNER_REVOKED",
        "USER_REVOKED_OR_INACTIVE",
        "USER_REVOKED",
        "MAX_ACTIVE_DEVICES_REACHED",
        "REVOCATION_CHURN_LIMIT_EXCEEDED",
        "INVALID_POW",
        "POW_REQUIRED",
        "PAIRING_EXPIRED",
        "PAIRING_NOT_FOUND",
        "UNAUTHORIZED",
        "TELEGRAM_COPY_FAILED",
        "TICKET_EXPIRED_" + "OR_ALREADY_APPROVED",
        "LIVE_PAIRING_" + "INCOMPLETE_PAYLOAD",
        "USER_PSK_REQUIRED_" + "FOR_PRIMARY_PAIRING_COMMIT",
        "LEAF_DEVICE_" + "CANNOT_APPROVE_PAIRING"
    )

    private val BOT_USERNAME_REGEX = Regex("^[A-Za-z0-9_]{3,64}$")
    private val ERROR_FIELD_REGEX = Regex("\"error\"\\s*:\\s*\"([A-Z0-9_]+)\"")
    private val BOT_FIELD_REGEX = Regex("\"(?:active_)?bot_username\"\\s*:\\s*\"@?([A-Za-z0-9_]{3,64})\"")
    private val HTTP_STATUS_REGEX = Regex("HTTP\\s+(\\d{3})")
    private val TOFU_MISMATCH_PAIR_REGEX = Regex("\\(([A-Za-z0-9_-]{8,64})\\s*!=\\s*([A-Za-z0-9_-]{8,64})\\)")
    private val TOFU_MISMATCH_CHANGED_REGEX = Regex("changed\\s+from\\s+([A-Za-z0-9_-]{8,64})\\s+to\\s+([A-Za-z0-9_-]{8,64})", RegexOption.IGNORE_CASE)

    data class TranslatedError(
        val errorCode: String?,
        val userMessage: String,
        val shouldSilentRetryPow: Boolean = false,
        val showOpenBotStartButton: Boolean = false,
        val botUsername: String? = null,
        val showOfflineFallbackHint: Boolean = false,
        val pinnedFingerprint8: String? = null,
        val serverFingerprint8: String? = null
    ) {
        fun telegramBotStartUrl(fallbackBotUsername: String? = null): String {
            return buildTelegramBotStartUrl(botUsername ?: fallbackBotUsername)
        }
    }

    fun normalizeBotUsername(raw: String?): String? {
        val cleaned = raw?.trim()?.removePrefix("@")?.trim().orEmpty()
        return if (cleaned.isNotEmpty() && BOT_USERNAME_REGEX.matches(cleaned)) cleaned else null
    }

    fun buildTelegramBotStartUrl(botUsername: String?): String {
        val clean = normalizeBotUsername(botUsername)
        return if (clean != null) {
            "https://t.me/$clean?start=teleport"
        } else {
            "https://t.me/"
        }
    }

    fun extractErrorCode(rawText: String?, json: JSONObject? = null): String? {
        if (json != null) {
            try {
                val fromJson = json.optString("error", "").trim().uppercase()
                if (fromJson.isNotEmpty()) return fromJson
            } catch (_e: Exception) {
                // Fall through to rawText / regex extraction on JVM stubs
            }
        }

        val text = rawText?.trim().orEmpty()
        if (text.isEmpty()) return null

        val jsonStart = text.indexOf('{')
        if (jsonStart >= 0) {
            val candidate = text.substring(jsonStart)
            try {
                val parsed = JSONObject(candidate)
                val err = parsed.optString("error", "").trim().uppercase()
                if (err.isNotEmpty()) return err
            } catch (_e: Exception) {
                // Fall through to regex extraction
            }
        }

        ERROR_FIELD_REGEX.find(text)?.groupValues?.getOrNull(1)?.uppercase()?.let { return it }

        val upper = text.uppercase()
        for (known in KNOWN_WORKER_CODES) {
            if (upper.contains(known)) {
                return known
            }
        }
        return null
    }

    fun extractBotUsername(rawText: String?, json: JSONObject? = null): String? {
        if (json != null) {
            try {
                normalizeBotUsername(json.optString("bot_username", ""))?.let { return it }
                normalizeBotUsername(json.optString("active_bot_username", ""))?.let { return it }
            } catch (_e: Exception) {
                // Fall through to rawText / regex extraction on JVM stubs
            }
        }
        val text = rawText?.trim().orEmpty()
        if (text.isEmpty()) return null
        val jsonStart = text.indexOf('{')
        if (jsonStart >= 0) {
            try {
                val parsed = JSONObject(text.substring(jsonStart))
                normalizeBotUsername(parsed.optString("bot_username", ""))?.let { return it }
                normalizeBotUsername(parsed.optString("active_bot_username", ""))?.let { return it }
            } catch (_e: Exception) {
            }
        }
        BOT_FIELD_REGEX.find(text)?.groupValues?.getOrNull(1)?.let {
            return normalizeBotUsername(it)
        }
        return null
    }

    fun extractHttpStatusCode(rawText: String?): Int {
        val text = rawText.orEmpty()
        return HTTP_STATUS_REGEX.find(text)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
    }

    fun isPowExpired(statusCode: Int, rawBody: String?, json: JSONObject? = null): Boolean {
        val code = extractErrorCode(rawBody, json)
        return code == CODE_POW_EXPIRED || (statusCode == 403 && rawBody.orEmpty().contains(CODE_POW_EXPIRED, ignoreCase = true))
    }

    fun translateApiError(
        statusCode: Int = 0,
        errorCode: String? = null,
        rawBody: String? = null,
        json: JSONObject? = null,
        botUsername: String? = null
    ): TranslatedError {
        val resolvedCode = errorCode?.trim()?.uppercase()?.ifEmpty { null }
            ?: extractErrorCode(rawBody, json)
        val resolvedBot = normalizeBotUsername(botUsername)
            ?: extractBotUsername(rawBody, json)
        val effectiveStatus = if (statusCode > 0) statusCode else extractHttpStatusCode(rawBody)

        return when (resolvedCode) {
            CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED -> TranslatedError(
                errorCode = CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED,
                userMessage = MSG_D1_DAILY_WRITE_LIMIT_EXCEEDED,
                showOfflineFallbackHint = true
            )
            CODE_POW_EXPIRED -> TranslatedError(
                errorCode = CODE_POW_EXPIRED,
                userMessage = "Sicherheits-Prüfung abgelaufen. Bitte noch einmal kurz versuchen.",
                shouldSilentRetryPow = true
            )
            CODE_BOT_CHAT_NOT_STARTED -> TranslatedError(
                errorCode = CODE_BOT_CHAT_NOT_STARTED,
                userMessage = if (resolvedBot != null) {
                    "Der TelePort-Bot (@$resolvedBot) wurde in Telegram noch nicht gestartet. Bitte einmalig auf „$LABEL_OPEN_BOT_START_BUTTON“ tippen."
                } else {
                    MSG_BOT_CHAT_NOT_STARTED
                },
                showOpenBotStartButton = true,
                botUsername = resolvedBot
            )
            CODE_PROTECT_CONTENT_ENABLED -> TranslatedError(
                errorCode = CODE_PROTECT_CONTENT_ENABLED,
                userMessage = MSG_PROTECT_CONTENT_ENABLED
            )
            CODE_BOT_MISSING_CHANNEL_ADMIN -> TranslatedError(
                errorCode = CODE_BOT_MISSING_CHANNEL_ADMIN,
                userMessage = MSG_BOT_MISSING_CHANNEL_ADMIN
            )
            CODE_BOOTSTRAP_ALREADY_COMPLETED -> TranslatedError(
                errorCode = CODE_BOOTSTRAP_ALREADY_COMPLETED,
                userMessage = MSG_BOOTSTRAP_ALREADY_COMPLETED
            )
            CODE_BOOTSTRAP_INVITE_KEY_REQUIRED -> TranslatedError(
                errorCode = CODE_BOOTSTRAP_INVITE_KEY_REQUIRED,
                userMessage = "Dein Konto ist freigeschaltet, benötigt aber noch deinen ★ VIP-Zugangscode (Einladungslink, Clubkarte oder 6-stelliger Setup-Studio-Code)."
            )
            "DEVICE_ID_CONFLICT" -> TranslatedError(
                errorCode = "DEVICE_ID_CONFLICT",
                userMessage = "Diese Geräte-ID gehört bereits zu einem anderen Konto. Bitte starte die Kopplung neu — TelePort erzeugt dabei automatisch eine frische Geräte-ID."
            )
            "TICKET_ALREADY_CONSUMED", "TICKET_EXPIRED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Dieser Verbindungscode ist abgelaufen oder bereits abgeschlossen. Bitte fordere bei Bedarf einfach einen neuen Code an."
            )
            "INVITE_IN_USE" -> TranslatedError(
                errorCode = "INVITE_IN_USE",
                userMessage = "Dieser Einladungslink wird gerade kurz auf einem anderen Gerät aktiviert (Sperre max. 90 s). Bitte warte einen Moment und versuche es erneut."
            )
            "INVITE_ALREADY_USED" -> TranslatedError(
                errorCode = "INVITE_ALREADY_USED",
                userMessage = "Dieser Einladungslink wurde bereits eingelöst. Bitte bitte um einen neuen Link oder nutze den 6-stelligen Live-Code."
            )
            "INVITE_EXPIRED" -> TranslatedError(
                errorCode = "INVITE_EXPIRED",
                userMessage = "Dieser Einladungslink ist leider abgelaufen. Bitte fordere einen neuen Link an."
            )
            "INVITE_BURNED", "INVITE_REVOKED", "CLUB_CARD_REVOKED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Dieser Zugang wurde deaktiviert, gesperrt oder nach zu vielen Fehlversuchen verbrannt."
            )
            "INVITE_NOT_FOUND", "CLUB_CARD_NOT_FOUND" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Dieser Einladungslink oder diese Clubkarte wurde nicht gefunden. Bitte prüfe den Link."
            )
            "CLUB_CARD_EXPIRED" -> TranslatedError(
                errorCode = "CLUB_CARD_EXPIRED",
                userMessage = "Diese Clubkarte ist leider abgelaufen. Bitte fordere eine neue Karte beim Gastgeber an."
            )
            "CLUB_CARD_MAX_CLAIMS_REACHED" -> TranslatedError(
                errorCode = "CLUB_CARD_MAX_CLAIMS_REACHED",
                userMessage = "Diese Clubkarte hat ihre maximale Anzahl an Einlösungen erreicht."
            )
            "CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM" -> TranslatedError(
                errorCode = "CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM",
                userMessage = "Diese Mehrfach-Clubkarte kann nicht automatisch an ein Telegram-Konto gebunden werden. Bitte bitte den Gastgeber um eine persönliche Einladung oder eine fest gebundene Karte."
            )
            "TELEGRAM_AUTH_REQUIRED" -> TranslatedError(
                errorCode = "TELEGRAM_AUTH_REQUIRED",
                userMessage = "Für diese Clubkarte ist zuerst eine Anmeldung über Telegram erforderlich. Öffne sie bitte direkt über die Telegram Mini-App."
            )
            "INVITE_STRICT_TARGET_MISMATCH" -> TranslatedError(
                errorCode = "INVITE_STRICT_TARGET_MISMATCH",
                userMessage = "Diese Einladung ist fest für ein anderes Konto reserviert und kann hier nicht eingelöst werden."
            )
            "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING" -> TranslatedError(
                errorCode = "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING",
                userMessage = "Für dein Konto existiert bereits ein aktiver Zugang. Kopple dieses weitere Gerät bitte über den 6-stelligen Live-Code, damit dein persönlicher Schlüsselbund synchron bleibt."
            )
            "EXISTING_ACCOUNT_REPLACE_CONFIRMATION_REQUIRED" -> TranslatedError(
                errorCode = "EXISTING_ACCOUNT_REPLACE_CONFIRMATION_REQUIRED",
                userMessage = "Auf diesem Gerät ist bereits ein aktives Konto gespeichert. Bitte bestätige zuerst, ob das bestehende Konto ersetzt werden soll."
            )
            "INVALID_CLAIM_TOKEN" -> TranslatedError(
                errorCode = "INVALID_CLAIM_TOKEN",
                userMessage = "Der Zugangscode stimmt leider nicht. Bitte prüfe alle Zeichen genau."
            )
            "INVALID_OR_EXPIRED_GUEST_PASS" -> TranslatedError(
                errorCode = "INVALID_OR_EXPIRED_GUEST_PASS",
                userMessage = "Dieser Gastpass ist abgelaufen, ungültig oder wurde widerrufen."
            )
            "GUEST_PASS_BOUND_OTHER_DEVICE" -> TranslatedError(
                errorCode = "GUEST_PASS_BOUND_OTHER_DEVICE",
                userMessage = "Dieser Gastpass ist bereits an ein anderes Gerät gebunden."
            )
            "TMA_INIT_DATA_REPLAYED" -> TranslatedError(
                errorCode = "TMA_INIT_DATA_REPLAYED",
                userMessage = "Die Anmeldedaten wurden bereits verarbeitet. Bitte schließe die Ansicht kurz und öffne sie erneut."
            )
            "INCOMPLETE_STAGED_ENVELOPES" -> TranslatedError(
                errorCode = "INCOMPLETE_STAGED_ENVELOPES",
                userMessage = "Die Schlüssel-Rotation war noch nicht für alle aktiven Geräte vorbereitet. Bitte im Setup Studio fortsetzen."
            )
            CODE_TOFU_ADMIN_KEY_MISMATCH -> TranslatedError(
                errorCode = CODE_TOFU_ADMIN_KEY_MISMATCH,
                userMessage = MSG_TOFU_ADMIN_KEY_MISMATCH
            )
            "RATE_LIMITED", "TOO_MANY_REQUESTS" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Zu viele Anfragen in kurzer Zeit — bitte kurz warten und erneut versuchen."
            )
            "KEY_VERSION_STALE" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Der Katalog-Schlüssel wurde aktualisiert. Schlüsselbund wird neu geladen — bitte kurz erneut versuchen."
            )
            "VERSION_CONFLICT" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Der Katalog-Stand hat sich gerade geändert. Bitte Sync erneut starten."
            )
            "CHUNK_SOURCE_MISSING" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Die Mediendatei im Telegram-Speicherkanal wurde nicht gefunden."
            )
            "DEVICE_REVOKED", "DEVICE_ID_ALREADY_REVOKED", "DEVICE_OR_USER_REVOKED", "USER_REVOKED", "USER_REVOKED_OR_INACTIVE", "GUEST_PASS_OWNER_REVOKED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = when (resolvedCode) {
                    "USER_REVOKED_OR_INACTIVE", "USER_REVOKED" ->
                        "Dieses Konto wurde gesperrt oder deaktiviert. Bitte im Setup Studio prüfen."
                    "GUEST_PASS_OWNER_REVOKED" ->
                        "Dieser Gastpass wurde widerrufen. Bitte beim Besitzer nachfragen."
                    else ->
                        "Dieses Gerät wurde gesperrt oder widerrufen. Bitte über dein Hauptgerät neu koppeln."
                }
            )
            "MAX_ACTIVE_DEVICES_REACHED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Die maximale Geräteanzahl für dieses Konto ist erreicht. Bitte zuerst ein nicht mehr genutztes Gerät entfernen."
            )
            "REVOCATION_CHURN_LIMIT_EXCEEDED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Zu viele Gerätewechsel in den letzten 30 Tagen. Ein Admin kann das Gerät direkt im Setup Studio freigeben."
            )
            "INVALID_POW", "POW_REQUIRED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Sicherheits-Prüfung (PoW) fehlgeschlagen. Bitte einen neuen QR-Code erzeugen."
            )
            "PAIRING_EXPIRED", "PAIRING_NOT_FOUND" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Der Pairing-Code ist abgelaufen. Bitte einen neuen QR-Code erzeugen."
            )
            "UNAUTHORIZED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Anmeldung abgelaufen oder Geräteuhr weicht ab. Bitte erneut versuchen oder Gerät neu koppeln."
            )
            "TELEGRAM_COPY_FAILED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Telegram konnte die Datei gerade nicht weiterleiten. Bitte kurz warten und erneut versuchen."
            )
            "TICKET_EXPIRED_" + "OR_ALREADY_APPROVED" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Dieser 6-stellige Freigabe-Code wurde bereits bestätigt oder ist abgelaufen. Bitte bei Bedarf einen neuen Code erzeugen."
            )
            "LIVE_PAIRING_" + "INCOMPLETE_PAYLOAD" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Die Freigabe-Antwort vom Server war unvollständig. Bitte die 6-stellige Kopplung noch einmal starten."
            )
            "USER_PSK_REQUIRED_" + "FOR_PRIMARY_PAIRING_COMMIT" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Dieses Gerät ist ohne Haupt-PSK gekoppelt und kann keine weiteren Geräte direkt freigeben. Nutze am neuen Gerät einfach den 6-stelligen Setup-Studio-Code."
            )
            "LEAF_DEVICE_" + "CANNOT_APPROVE_PAIRING" -> TranslatedError(
                errorCode = resolvedCode,
                userMessage = "Fire TV / Android TV ist ein Leaf-Gerät (0x01) und kann keine weiteren Geräte freigeben."
            )
            else -> translateByStatusOrFallback(effectiveStatus, rawBody, resolvedBot)
        }
    }

    fun translateThrowable(
        throwable: Throwable?,
        fallbackBotUsername: String? = null
    ): TranslatedError {
        if (throwable == null) {
            return TranslatedError(
                errorCode = null,
                userMessage = "Unbekannter Verbindungsfehler. Bitte erneut versuchen."
            )
        }
        val unwrapped = unwrapRelevantCause(throwable)
        if (unwrapped is TeleportWorkerApiException) {
            val base = translateApiError(
                statusCode = unwrapped.statusCode,
                errorCode = unwrapped.errorCode,
                rawBody = unwrapped.rawBody,
                botUsername = unwrapped.botUsername ?: fallbackBotUsername
            )
            return if (base.botUsername == null && fallbackBotUsername != null) {
                base.copy(botUsername = normalizeBotUsername(fallbackBotUsername))
            } else {
                base
            }
        }

        if (unwrapped is TeleportKeystoreVault.Companion.TofuAdminKeyMismatchException) {
            return TranslatedError(
                errorCode = CODE_TOFU_ADMIN_KEY_MISMATCH,
                userMessage = "$MSG_TOFU_ADMIN_KEY_MISMATCH (Lokal: ${unwrapped.pinnedFingerprint8}… · Server: ${unwrapped.serverFingerprint8}…)",
                pinnedFingerprint8 = unwrapped.pinnedFingerprint8,
                serverFingerprint8 = unwrapped.serverFingerprint8
            )
        }
        if (unwrapped is TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            return TranslatedError(
                errorCode = "CLOCK_NOT_SYNCED",
                userMessage = "Geräteuhr ist noch nicht synchronisiert (NTP). Bitte kurz warten und erneut versuchen."
            )
        }
        if (unwrapped is ExistingBrAccountReplaceConfirmationRequiredException) {
            return TranslatedError(
                errorCode = "EXISTING_ACCOUNT_REPLACE_CONFIRMATION_REQUIRED",
                userMessage = unwrapped.message
                    ?: "Auf diesem Gerät ist bereits ein aktives Konto gespeichert. Bitte bestätige zuerst, ob das bestehende Konto ersetzt werden soll."
            )
        }
        if (unwrapped is TeleportLocalCatalogDb.InsufficientStorageException) {
            return TranslatedError(
                errorCode = "LOW_STORAGE",
                userMessage = "Weniger als 300 MB freier Speicher — Katalog-Sync wurde zum Schutz pausiert."
            )
        }

        val rawMsg = unwrapped.localizedMessage ?: unwrapped.message ?: throwable.localizedMessage.orEmpty()
        if (rawMsg.contains("TOFU violation", ignoreCase = true) && rawMsg.contains("admin_ed25519_pubkey", ignoreCase = true)) {
            val match = TOFU_MISMATCH_PAIR_REGEX.find(rawMsg) ?: TOFU_MISMATCH_CHANGED_REGEX.find(rawMsg)
            val pinnedFp = match?.groupValues?.getOrNull(1)?.let { TeleportKeystoreVault.formatShortFingerprint8(it) } ?: "—"
            val serverFp = match?.groupValues?.getOrNull(2)?.let { TeleportKeystoreVault.formatShortFingerprint8(it) } ?: "—"
            return TranslatedError(
                errorCode = CODE_TOFU_ADMIN_KEY_MISMATCH,
                userMessage = "$MSG_TOFU_ADMIN_KEY_MISMATCH (Lokal: ${pinnedFp}… · Server: ${serverFp}…)",
                pinnedFingerprint8 = pinnedFp,
                serverFingerprint8 = serverFp
            )
        }
        val parsedCode = extractErrorCode(rawMsg, null)
        if (parsedCode != null) {
            return translateApiError(
                statusCode = extractHttpStatusCode(rawMsg),
                errorCode = parsedCode,
                rawBody = rawMsg,
                botUsername = extractBotUsername(rawMsg, null) ?: fallbackBotUsername
            )
        }

        return when (unwrapped) {
            is SSLHandshakeException, is SSLException -> TranslatedError(
                errorCode = "TLS_ERROR",
                userMessage = "Sichere HTTPS-Verbindung fehlgeschlagen (TLS-Zertifikat oder falsche Systemuhr). Bitte Uhrzeit & Server-URL prüfen."
            )
            is UnknownHostException -> TranslatedError(
                errorCode = "NETWORK_OFFLINE",
                userMessage = "Server nicht erreichbar (DNS/WLAN prüfen). Bereits geladene Filme bleiben offline nutzbar.",
                showOfflineFallbackHint = true
            )
            is SocketTimeoutException -> TranslatedError(
                errorCode = "NETWORK_TIMEOUT",
                userMessage = "Zeitüberschreitung beim Verbinden mit dem Server. Bitte Netzwerk prüfen und erneut versuchen.",
                showOfflineFallbackHint = true
            )
            is ConnectException -> TranslatedError(
                errorCode = "NETWORK_CONNECT_FAILED",
                userMessage = "Verbindung zum Server abgelehnt. Bitte Server-URL und Internetverbindung prüfen.",
                showOfflineFallbackHint = true
            )
            is SecurityException -> TranslatedError(
                errorCode = "SECURITY_ERROR",
                userMessage = "Sicherheitsprüfung fehlgeschlagen (${rawMsg.take(120).ifBlank { "Signatur oder Schlüssel ungültig" }})."
            )
            else -> translateByStatusOrFallback(
                statusCode = extractHttpStatusCode(rawMsg),
                rawBody = rawMsg,
                botUsername = fallbackBotUsername
            )
        }
    }

    fun translateMessage(
        rawMessage: String?,
        statusCode: Int = 0,
        fallbackBotUsername: String? = null
    ): TranslatedError {
        val raw = rawMessage?.trim().orEmpty()
        val code = extractErrorCode(raw, null)
        val bot = extractBotUsername(raw, null) ?: fallbackBotUsername
        val httpCode = if (statusCode > 0) statusCode else extractHttpStatusCode(raw)
        if (code != null) {
            return translateApiError(
                statusCode = httpCode,
                errorCode = code,
                rawBody = raw,
                botUsername = bot
            )
        }
        val lower = raw.lowercase()
        return when {
            lower.contains("unable to resolve host") || lower.contains("unknownhost") || lower.contains("no address associated") ->
                TranslatedError(
                    errorCode = "NETWORK_OFFLINE",
                    userMessage = "Server nicht erreichbar (DNS/WLAN prüfen). Bereits geladene Filme bleiben offline nutzbar.",
                    showOfflineFallbackHint = true
                )
            lower.contains("timeout") || lower.contains("timed out") ->
                TranslatedError(
                    errorCode = "NETWORK_TIMEOUT",
                    userMessage = "Zeitüberschreitung beim Verbinden mit dem Server. Bitte kurz warten und erneut versuchen.",
                    showOfflineFallbackHint = true
                )
            lower.contains("ssl") || lower.contains("certpath") || lower.contains("handshake") || lower.contains("x509") ->
                TranslatedError(
                    errorCode = "TLS_ERROR",
                    userMessage = "Sichere HTTPS-Verbindung fehlgeschlagen (TLS-Zertifikat oder Systemuhr prüfen)."
                )
            else -> translateByStatusOrFallback(httpCode, raw, bot)
        }
    }

    private fun unwrapRelevantCause(throwable: Throwable): Throwable {
        var cur: Throwable = throwable
        var depth = 0
        while (depth < 6) {
            if (cur is TeleportWorkerApiException ||
                cur is ExistingBrAccountReplaceConfirmationRequiredException ||
                cur is TeleportKeystoreVault.Companion.TofuAdminKeyMismatchException ||
                cur is TeleportKeystoreVault.Companion.ClockNotSyncedException ||
                cur is TeleportLocalCatalogDb.InsufficientStorageException ||
                cur is SSLHandshakeException ||
                cur is SSLException ||
                cur is UnknownHostException ||
                cur is SocketTimeoutException ||
                cur is ConnectException
            ) {
                return cur
            }
            val next = cur.cause ?: break
            if (next === cur) break
            cur = next
            depth++
        }
        return throwable
    }

    private fun translateByStatusOrFallback(
        statusCode: Int,
        rawBody: String?,
        botUsername: String?
    ): TranslatedError {
        return when (statusCode) {
            401 -> TranslatedError(
                errorCode = "HTTP_401",
                userMessage = "Anmeldung abgelaufen oder Geräteuhr weicht ab. Bitte erneut versuchen."
            )
            403 -> TranslatedError(
                errorCode = "HTTP_403",
                userMessage = "Zugriff vom Server abgelehnt (HTTP 403). Bitte Kopplung oder Rechte prüfen."
            )
            404 -> TranslatedError(
                errorCode = "HTTP_404",
                userMessage = "Server-Endpunkt nicht gefunden (HTTP 404). Bitte die Server-URL prüfen."
            )
            409 -> TranslatedError(
                errorCode = "HTTP_409",
                userMessage = "Konflikt bei den Serverdaten (HTTP 409). Bitte kurz erneut versuchen."
            )
            410 -> TranslatedError(
                errorCode = "HTTP_410",
                userMessage = "Eintrag oder Pairing-Code ist abgelaufen (HTTP 410)."
            )
            429 -> TranslatedError(
                errorCode = "RATE_LIMITED",
                userMessage = "Zu viele Anfragen (HTTP 429) — bitte kurz warten und erneut versuchen."
            )
            in 500..599 -> TranslatedError(
                errorCode = "HTTP_$statusCode",
                userMessage = "Server vorübergehend nicht erreichbar (HTTP $statusCode). Bereits geladene Filme bleiben offline nutzbar.",
                showOfflineFallbackHint = true
            )
            else -> {
                val cleaned = rawBody?.trim().orEmpty()
                val looksLikeRawJson = cleaned.contains("{\"") || cleaned.contains("\"ok\":false")
                val safeMsg = if (cleaned.isEmpty() || looksLikeRawJson) {
                    "Verbindung zum Server fehlgeschlagen. Bitte Netzwerk prüfen und erneut versuchen."
                } else {
                    cleaned.take(200)
                }
                TranslatedError(
                    errorCode = null,
                    userMessage = safeMsg,
                    botUsername = normalizeBotUsername(botUsername)
                )
            }
        }
    }
}
