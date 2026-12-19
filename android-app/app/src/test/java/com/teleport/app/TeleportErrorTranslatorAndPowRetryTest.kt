package com.teleport.app

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException

class TeleportErrorTranslatorAndPowRetryTest {

    @Test
    fun translateApiError_mapsAllFiveRequiredWorkerCodesToExactGermanMessages() {
        val d1Limit = TeleportErrorTranslator.translateApiError(
            statusCode = 503,
            rawBody = """{"ok":false,"error":"D1_DAILY_WRITE_LIMIT_EXCEEDED"}"""
        )
        assertEquals("D1_DAILY_WRITE_LIMIT_EXCEEDED", d1Limit.errorCode)
        assertEquals(
            "Cloudflare-Tageslimit erreicht (Reset um 01:00 Uhr MEZ). Bereits geladene Filme bleiben offline nutzbar.",
            d1Limit.userMessage
        )
        assertTrue(d1Limit.showOfflineFallbackHint)
        assertFalse(d1Limit.showOpenBotStartButton)

        val powExpired = TeleportErrorTranslator.translateApiError(
            statusCode = 403,
            rawBody = """{"ok":false,"error":"POW_EXPIRED"}"""
        )
        assertEquals("POW_EXPIRED", powExpired.errorCode)
        assertTrue(powExpired.shouldSilentRetryPow)

        val botNotStarted = TeleportErrorTranslator.translateApiError(
            statusCode = 403,
            rawBody = """{"ok":false,"error":"BOT_CHAT_NOT_STARTED","bot_username":"@TelePortMainBot"}"""
        )
        assertEquals("BOT_CHAT_NOT_STARTED", botNotStarted.errorCode)
        assertTrue(botNotStarted.showOpenBotStartButton)
        assertEquals("TelePortMainBot", botNotStarted.botUsername)
        assertEquals(
            "https://t.me/TelePortMainBot?start=teleport",
            botNotStarted.telegramBotStartUrl()
        )
        assertTrue(botNotStarted.userMessage.contains("Bot in Telegram öffnen (/start)"))

        val protectContent = TeleportErrorTranslator.translateApiError(
            statusCode = 409,
            rawBody = """{"ok":false,"error":"PROTECT_CONTENT_ENABLED"}"""
        )
        assertEquals("PROTECT_CONTENT_ENABLED", protectContent.errorCode)
        assertEquals(
            "Im Telegram-Speicherkanal ist ‚Inhalte schützen‘ aktiv — bitte dort ausschalten.",
            protectContent.userMessage
        )

        val missingAdmin = TeleportErrorTranslator.translateApiError(
            statusCode = 502,
            rawBody = """{"ok":false,"error":"BOT_MISSING_CHANNEL_ADMIN"}"""
        )
        assertEquals("BOT_MISSING_CHANNEL_ADMIN", missingAdmin.errorCode)
        assertEquals(
            "Liefer-Bot hat keine Admin-Rechte im Speicherkanal.",
            missingAdmin.userMessage
        )
    }

    @Test
    fun translateThrowable_handlesWorkerApiExceptionAndNetworkErrors() {
        val apiEx = TeleportAuthClient.buildWorkerApiException(
            TeleportAuthClient.ApiResponse(
                statusCode = 403,
                bodyText = """{"ok":false,"error":"BOT_CHAT_NOT_STARTED"}""",
                json = null
            )
        )
        val wrapped = IOException("outer", apiEx)
        val resBot = TeleportErrorTranslator.translateThrowable(wrapped, fallbackBotUsername = "MyFallbackBot")
        assertEquals("BOT_CHAT_NOT_STARTED", resBot.errorCode)
        assertTrue(resBot.showOpenBotStartButton)
        assertEquals("MyFallbackBot", resBot.botUsername)
        assertEquals("https://t.me/MyFallbackBot?start=teleport", resBot.telegramBotStartUrl())

        val offline = TeleportErrorTranslator.translateThrowable(UnknownHostException("teleport.example.workers.dev"))
        assertEquals("NETWORK_OFFLINE", offline.errorCode)
        assertTrue(offline.showOfflineFallbackHint)

        val timeout = TeleportErrorTranslator.translateThrowable(SocketTimeoutException("timeout"))
        assertEquals("NETWORK_TIMEOUT", timeout.errorCode)
        assertTrue(timeout.showOfflineFallbackHint)

        val tls = TeleportErrorTranslator.translateThrowable(SSLHandshakeException("cert error"))
        assertEquals("TLS_ERROR", tls.errorCode)
    }

    @Test
    fun executeWithSilentPowRetry_retriesExactlyOnceOnPowExpiredAndSucceeds() = runBlocking {
        var powFetchCount = 0
        var submitCount = 0
        val seenChallenges = mutableListOf<String>()

        val result = TeleportAuthClient.executeWithSilentPowRetry(
            fetchAndSolvePow = {
                powFetchCount++
                Pair("chal_$powFetchCount", "nonce_$powFetchCount")
            },
            submitWithPow = { powChallenge, _ ->
                submitCount++
                seenChallenges.add(powChallenge)
                if (submitCount == 1) {
                    TeleportAuthClient.ApiResponse(
                        statusCode = 403,
                        bodyText = """{"ok":false,"error":"POW_EXPIRED"}""",
                        json = null
                    )
                } else {
                    TeleportAuthClient.ApiResponse(
                        statusCode = 200,
                        bodyText = """{"ok":true,"pairing_code":"ABCD1234"}""",
                        json = null
                    )
                }
            }
        )

        assertTrue(result.isSuccessful)
        assertEquals(200, result.statusCode)
        assertEquals(2, powFetchCount)
        assertEquals(2, submitCount)
        assertEquals(listOf("chal_1", "chal_2"), seenChallenges)
    }

    @Test
    fun executeWithSilentPowRetry_stopsAfterSingleSilentRetryWhenPowStillExpired() = runBlocking {
        var powFetchCount = 0
        var submitCount = 0

        val result = TeleportAuthClient.executeWithSilentPowRetry(
            fetchAndSolvePow = {
                powFetchCount++
                Pair("chal_$powFetchCount", "nonce_$powFetchCount")
            },
            submitWithPow = { _, _ ->
                submitCount++
                TeleportAuthClient.ApiResponse(
                    statusCode = 403,
                    bodyText = """{"ok":false,"error":"POW_EXPIRED"}""",
                    json = null
                )
            }
        )

        assertFalse(result.isSuccessful)
        assertEquals(403, result.statusCode)
        assertEquals(2, powFetchCount)
        assertEquals(2, submitCount)
        assertEquals(
            TeleportErrorTranslator.CODE_POW_EXPIRED,
            TeleportErrorTranslator.extractErrorCode(result.bodyText, result.json)
        )
    }

    @Test
    fun executeWithSilentPowRetry_doesNotRetryNonPowErrors() = runBlocking {
        var powFetchCount = 0
        var submitCount = 0

        val result = TeleportAuthClient.executeWithSilentPowRetry(
            fetchAndSolvePow = {
                powFetchCount++
                Pair("chal_$powFetchCount", "nonce_$powFetchCount")
            },
            submitWithPow = { _, _ ->
                submitCount++
                TeleportAuthClient.ApiResponse(
                    statusCode = 503,
                    bodyText = """{"ok":false,"error":"D1_DAILY_WRITE_LIMIT_EXCEEDED"}""",
                    json = null
                )
            }
        )

        assertFalse(result.isSuccessful)
        assertEquals(503, result.statusCode)
        assertEquals(1, powFetchCount)
        assertEquals(1, submitCount)
        val ex = TeleportAuthClient.buildWorkerApiException(result)
        assertEquals(TeleportErrorTranslator.CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED, ex.errorCode)
        assertEquals(TeleportErrorTranslator.MSG_D1_DAILY_WRITE_LIMIT_EXCEEDED, ex.message)
    }

    @Test
    fun computeSyncProgressPercent_handlesLarge32000PlusCatalogsAndCapsAt99WhileHasMore() {
        assertEquals(
            50,
            TeleportLocalCatalogDb.computeSyncProgressPercent(
                syncedItemsCount = 16_000,
                estimatedTotalItems = 32_000,
                currentRevisionId = 16_000L,
                serverHeadRevisionId = 32_000L,
                hasMore = true
            )
        )
        // Must cap at 99% while server still reports hasMore = true
        assertEquals(
            99,
            TeleportLocalCatalogDb.computeSyncProgressPercent(
                syncedItemsCount = 32_500,
                estimatedTotalItems = 32_000,
                currentRevisionId = 32_500L,
                serverHeadRevisionId = 32_000L,
                hasMore = true
            )
        )
        // Revision-based fallback when estimatedTotalItems is absent
        assertEquals(
            25,
            TeleportLocalCatalogDb.computeSyncProgressPercent(
                syncedItemsCount = 8_000,
                estimatedTotalItems = null,
                currentRevisionId = 10_000L,
                serverHeadRevisionId = 40_000L,
                hasMore = true
            )
        )
        // Indeterminate when neither total nor head rev is known yet
        assertNull(
            TeleportLocalCatalogDb.computeSyncProgressPercent(
                syncedItemsCount = 400,
                estimatedTotalItems = null,
                currentRevisionId = 400L,
                serverHeadRevisionId = 0L,
                hasMore = true
            )
        )
        // Always 100% once hasMore is false
        assertEquals(
            100,
            TeleportLocalCatalogDb.computeSyncProgressPercent(
                syncedItemsCount = 32_480,
                estimatedTotalItems = 32_480,
                currentRevisionId = 32_480L,
                serverHeadRevisionId = 32_480L,
                hasMore = false
            )
        )
    }

    @Test
    fun translateApiErrorAndThrowable_mapsBootstrapAlreadyCompletedAndTofuAdminKeyMismatchWithFingerprints() {
        val bootstrapDone = TeleportErrorTranslator.translateApiError(
            statusCode = 409,
            rawBody = """{"ok":false,"error":"BOOTSTRAP_ALREADY_COMPLETED"}"""
        )
        assertEquals(TeleportErrorTranslator.CODE_BOOTSTRAP_ALREADY_COMPLETED, bootstrapDone.errorCode)
        assertEquals(TeleportErrorTranslator.MSG_BOOTSTRAP_ALREADY_COMPLETED, bootstrapDone.userMessage)
        assertTrue(bootstrapDone.userMessage.contains("Erstgerät"))

        val tofuEx = TeleportKeystoreVault.Companion.TofuAdminKeyMismatchException(
            pinnedPubkeyB64u = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            serverPubkeyB64u = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA"
        )
        val tofuTranslated = TeleportErrorTranslator.translateThrowable(IOException("wrapped", tofuEx))
        assertEquals(TeleportErrorTranslator.CODE_TOFU_ADMIN_KEY_MISMATCH, tofuTranslated.errorCode)
        assertEquals(tofuEx.pinnedFingerprint8, tofuTranslated.pinnedFingerprint8)
        assertEquals(tofuEx.serverFingerprint8, tofuTranslated.serverFingerprint8)
        assertEquals(8, tofuTranslated.pinnedFingerprint8?.length)
        assertEquals(8, tofuTranslated.serverFingerprint8?.length)
        assertTrue(tofuTranslated.pinnedFingerprint8 != tofuTranslated.serverFingerprint8)
        assertTrue(tofuTranslated.userMessage.contains("Admin-Schlüssel"))

        val legacyTofuEx = SecurityException(
            "TOFU violation: admin_ed25519_pubkey changed from AAAA111122223333444455556666777788889999AAA to BBBB111122223333444455556666777788889999BBA"
        )
        val legacyTranslated = TeleportErrorTranslator.translateThrowable(legacyTofuEx)
        assertEquals(TeleportErrorTranslator.CODE_TOFU_ADMIN_KEY_MISMATCH, legacyTranslated.errorCode)
        assertEquals(8, legacyTranslated.pinnedFingerprint8?.length)
        assertEquals(8, legacyTranslated.serverFingerprint8?.length)
        assertTrue(legacyTranslated.pinnedFingerprint8 != legacyTranslated.serverFingerprint8)
    }

    @Test
    fun formatSasCodeAndTvOverscanPadding_matchFireTv10FootRequirements() {
        assertEquals("K 7 M 9 P", MainActivity.formatSasCodeForDisplay("k7m9p"))
        assertEquals("A B 3 C 4", MainActivity.formatSasCodeForDisplay("  a b 3 c 4  "))
        assertEquals("— — — — —", MainActivity.formatSasCodeForDisplay(""))

        val tvPad = MainActivity.computeTvOverscanPaddingPx(
            screenWidthPx = 1920,
            screenHeightPx = 1080,
            isTv = true,
            fallbackHorizPx = 24,
            fallbackVertPx = 20
        )
        assertEquals(Pair(96, 54), tvPad)

        val phonePad = MainActivity.computeTvOverscanPaddingPx(
            screenWidthPx = 1080,
            screenHeightPx = 2400,
            isTv = false,
            fallbackHorizPx = 24,
            fallbackVertPx = 20
        )
        assertEquals(Pair(24, 20), phonePad)
    }
}

