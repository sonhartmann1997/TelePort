package com.teleport.app

import android.content.Intent
import android.media.AudioManager
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Pure-JVM unit tests covering real-device OEM, playback resilience, and 1-GB Fire TV RAM guards:
 * 1. AudioEffect (`DynamicsProcessing` / `LoudnessEnhancer`) guaranteed `release()` on init or disable throw.
 * 2. Hardware pause receiver (`AUDIO_BECOMING_NOISY`, `ACTION_SCREEN_OFF`, sticky `ACTION_HDMI_AUDIO_PLUG`).
 * 3. Hard-capped 2-MiB streaming reader for Trickplay sprites (no unbounded RAM allocation).
 * 4. `FILE_REFERENCE_EXPIRED` error matching across both `SlabDataSource` and `AesCtrMultiChunkDataSource`.
 */
@UnstableApi
class PlayerHardeningEdgeCasesTest {

    @Test
    fun audioEffectActivation_releasesNativeHandleWhenConfigureOrEnableThrows() {
        val released = AtomicBoolean(false)
        val resultOnIllegalState = PlayerActivity.safeActivateAudioEffect(
            create = { "fake_dynamics_processing" },
            configureAndEnable = { throw IllegalStateException("HyperOS DSP busy") },
            release = { released.set(true) }
        )
        assertNull("Failed activation must return null", resultOnIllegalState)
        assertTrue("Native AudioEffect MUST be released when configure/enable throws IllegalStateException", released.get())

        val releasedOnSec = AtomicBoolean(false)
        val resultOnSecurity = PlayerActivity.safeActivateAudioEffect(
            create = { "fake_loudness_enhancer" },
            configureAndEnable = { throw SecurityException("OEM audiofx denied") },
            release = { releasedOnSec.set(true) }
        )
        assertNull(resultOnSecurity)
        assertTrue("Native AudioEffect MUST be released on SecurityException", releasedOnSec.get())

        val releasedOnSuccess = AtomicBoolean(false)
        val active = PlayerActivity.safeActivateAudioEffect(
            create = { "fake_ok_effect" },
            configureAndEnable = { /* ok */ },
            release = { releasedOnSuccess.set(true) }
        )
        assertEquals("fake_ok_effect", active)
        assertFalse("Successful activation must not release the active AudioEffect", releasedOnSuccess.get())
    }

    @Test
    fun audioEffectRelease_invokesReleaseEvenWhenDisableThrowsIllegalStateException() {
        val released = AtomicBoolean(false)
        PlayerActivity.safeReleaseAudioEffect(
            effect = "fake_audio_effect",
            disable = { throw IllegalStateException("AudioEffect already detached by OEM") },
            release = { released.set(true) }
        )
        assertTrue("release() MUST still run in finally even when enabled=false throws", released.get())

        // Null-safe no-op
        val nullReleased = AtomicBoolean(false)
        PlayerActivity.safeReleaseAudioEffect<String>(
            effect = null,
            disable = { throw AssertionError("Should not disable null") },
            release = { nullReleased.set(true) }
        )
        assertFalse(nullReleased.get())
    }

    @Test
    fun hardwarePauseBroadcast_handlesBluetoothNoisyAndIgnoresInitialStickyHdmi() {
        assertTrue(
            "Bluetooth disconnect (AUDIO_BECOMING_NOISY) must pause playback",
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = AudioManager.ACTION_AUDIO_BECOMING_NOISY,
                hdmiPlugStateExtra = 1,
                isInitialStickyBroadcast = false
            )
        )
        assertTrue(
            "Screen off must pause playback",
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = Intent.ACTION_SCREEN_OFF,
                hdmiPlugStateExtra = 1,
                isInitialStickyBroadcast = false
            )
        )
        assertFalse(
            "Initial sticky ACTION_HDMI_AUDIO_PLUG(state=0) at startup must NOT pause playback",
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = AudioManager.ACTION_HDMI_AUDIO_PLUG,
                hdmiPlugStateExtra = 0,
                isInitialStickyBroadcast = true
            )
        )
        assertTrue(
            "Live (non-sticky) ACTION_HDMI_AUDIO_PLUG(state=0) must pause playback",
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = AudioManager.ACTION_HDMI_AUDIO_PLUG,
                hdmiPlugStateExtra = 0,
                isInitialStickyBroadcast = false
            )
        )
        assertFalse(
            "HDMI plugged in (state=1) must not pause playback",
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = AudioManager.ACTION_HDMI_AUDIO_PLUG,
                hdmiPlugStateExtra = 1,
                isInitialStickyBroadcast = false
            )
        )
        assertFalse(
            PlayerActivity.shouldPauseForHardwareBroadcast(
                action = null,
                hdmiPlugStateExtra = 0,
                isInitialStickyBroadcast = false
            )
        )
    }

    @Test
    fun boundedTrickplayReader_enforcesHard2MiBLimitWithoutUnboundedReads() {
        // 1. Rejects immediately via declared Content-Length without reading a single byte
        val bytesReadOnDeclaredReject = AtomicInteger(0)
        val neverReadStream = object : InputStream() {
            override fun read(): Int {
                bytesReadOnDeclaredReject.incrementAndGet()
                return 0x42
            }
        }
        val rejectedByHeader = PlayerActivity.readBoundedStreamBytes(
            input = neverReadStream,
            maxBytes = PlayerActivity.TRICKPLAY_MAX_BYTES,
            declaredContentLength = PlayerActivity.TRICKPLAY_MAX_BYTES.toLong() + 1L
        )
        assertNull(rejectedByHeader)
        assertEquals(0, bytesReadOnDeclaredReject.get())

        // 2. Rejects chunked/unknown-length oversized stream without buffering unbounded RAM
        val bytesReadTotal = AtomicInteger(0)
        val infiniteStream = object : InputStream() {
            override fun read(): Int {
                bytesReadTotal.incrementAndGet()
                return 0x55
            }

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                b.fill(0x55.toByte(), off, off + len)
                bytesReadTotal.addAndGet(len)
                return len
            }
        }
        val rejectedOversized = PlayerActivity.readBoundedStreamBytes(
            input = infiniteStream,
            maxBytes = 64 * 1024,
            declaredContentLength = -1L
        )
        assertNull("Oversized stream must return null", rejectedOversized)
        assertTrue(
            "Reader must stop immediately upon crossing cap (read=${bytesReadTotal.get()})",
            bytesReadTotal.get() <= 64 * 1024 + 16 * 1024
        )

        // 3. Exact boundary succeeds and preserves bytes
        val validPayload = ByteArray(12_345) { (it and 0xFF).toByte() }
        val readOk = PlayerActivity.readBoundedStreamBytes(
            input = ByteArrayInputStream(validPayload),
            maxBytes = 12_345,
            declaredContentLength = 12_345L
        )
        assertNotNull(readOk)
        assertArrayEquals(validPayload, readOk)
    }

    @Test
    fun fileReferenceExpiredMatchers_detectAllTelegramVariantsAcrossBothDataSources() {
        val positiveCases = listOf(
            "400: FILE_REFERENCE_EXPIRED",
            "FILE_REFERENCE_INVALID",
            "FILE_REFERENCE_EMPTY",
            "400: File reference expired",
            "FILE_ID_INVALID",
            "Remote file expired"
        )
        for (msg in positiveCases) {
            assertTrue("AesCtr matcher should match: $msg", AesCtrMultiChunkDataSource.isFileReferenceExpiredErrorMessage(msg))
            assertTrue("Slab matcher should match: $msg", SlabDataSource.isFileReferenceExpiredErrorMessage(msg))
        }

        val negativeCases = listOf(null, "", "AUTH_KEY_UNREGISTERED", "TOKEN_EXPIRED", "NETWORK_TIMEOUT")
        for (msg in negativeCases) {
            assertFalse("AesCtr matcher should not match: $msg", AesCtrMultiChunkDataSource.isFileReferenceExpiredErrorMessage(msg))
            assertFalse("Slab matcher should not match: $msg", SlabDataSource.isFileReferenceExpiredErrorMessage(msg))
        }
    }

    @Test
    fun displayAspectRatio_handlesAnamorphicAndRotatedStreamsSafely() {
        val ratio16by9 = PlayerActivity.computeDisplayAspectRatio(1920, 1080, 1.0f, 0)
        assertNotNull(ratio16by9)
        assertEquals(16f / 9f, ratio16by9!!, 0.001f)

        val ratioCinemascope = PlayerActivity.computeDisplayAspectRatio(1920, 800, 1.0f, 0)
        assertNotNull(ratioCinemascope)
        assertEquals(2.4f, ratioCinemascope!!, 0.001f)

        // Anamorphic PAL DVD (720x576, PAR 1.4222 -> ~1.777)
        val ratioAnamorphic = PlayerActivity.computeDisplayAspectRatio(720, 576, 1.4222f, 0)
        assertNotNull(ratioAnamorphic)
        assertEquals(1.777f, ratioAnamorphic!!, 0.01f)

        // 90° rotated smartphone clip (1920x1080 stored -> 9:16 portrait display)
        val ratioPortrait = PlayerActivity.computeDisplayAspectRatio(1920, 1080, 1.0f, 90)
        assertNotNull(ratioPortrait)
        assertEquals(9f / 16f, ratioPortrait!!, 0.001f)

        // Invalid dimensions & NaN PAR fallback
        assertNull(PlayerActivity.computeDisplayAspectRatio(0, 1080, 1.0f, 0))
        assertNull(PlayerActivity.computeDisplayAspectRatio(1920, 0, 1.0f, 0))
        val ratioBadPar = PlayerActivity.computeDisplayAspectRatio(1280, 720, Float.NaN, 0)
        assertNotNull(ratioBadPar)
        assertEquals(16f / 9f, ratioBadPar!!, 0.001f)
    }

    @Test
    fun autoTextTrackDecision_preventsUnwantedFullSubsOverGermanAudioAndRespectsManualFlag() {
        // Manual override always wins (even with German audio & forced subs available)
        assertEquals(
            PlayerActivity.AutoTextTrackDecision.KEEP_MANUAL,
            PlayerActivity.decideAutoTextTrackAction(
                userChangedTextTrackManually = true,
                germanAudioActive = true,
                hasForcedGermanSubtitle = true,
                hasFullGermanSubtitle = true
            )
        )

        // German audio + ONLY full German subs -> MUST disable text (no unwanted full subtitles!)
        assertEquals(
            PlayerActivity.AutoTextTrackDecision.DISABLE_TEXT,
            PlayerActivity.decideAutoTextTrackAction(
                userChangedTextTrackManually = false,
                germanAudioActive = true,
                hasForcedGermanSubtitle = false,
                hasFullGermanSubtitle = true
            )
        )

        // German audio + forced German sub -> select forced only
        assertEquals(
            PlayerActivity.AutoTextTrackDecision.SELECT_FORCED_GERMAN,
            PlayerActivity.decideAutoTextTrackAction(
                userChangedTextTrackManually = false,
                germanAudioActive = true,
                hasForcedGermanSubtitle = true,
                hasFullGermanSubtitle = true
            )
        )

        // Non-German audio (e.g. OV English) + full German sub -> auto-enable full German sub
        assertEquals(
            PlayerActivity.AutoTextTrackDecision.SELECT_FULL_GERMAN,
            PlayerActivity.decideAutoTextTrackAction(
                userChangedTextTrackManually = false,
                germanAudioActive = false,
                hasForcedGermanSubtitle = false,
                hasFullGermanSubtitle = true
            )
        )
    }

    @Test
    fun audioFocusLossDetection_identifiesPermanentTransientAndNoisyTransitions() {
        assertTrue(
            PlayerActivity.isAudioFocusLossReason(
                playWhenReady = false,
                playWhenReadyChangeReason = Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS,
                playbackSuppressionReason = Player.PLAYBACK_SUPPRESSION_REASON_NONE
            )
        )
        assertTrue(
            PlayerActivity.isAudioFocusLossReason(
                playWhenReady = false,
                playWhenReadyChangeReason = Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY,
                playbackSuppressionReason = Player.PLAYBACK_SUPPRESSION_REASON_NONE
            )
        )
        assertTrue(
            PlayerActivity.isAudioFocusLossReason(
                playWhenReady = true,
                playWhenReadyChangeReason = Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
                playbackSuppressionReason = Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
            )
        )
        assertFalse(
            PlayerActivity.isAudioFocusLossReason(
                playWhenReady = false,
                playWhenReadyChangeReason = Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
                playbackSuppressionReason = Player.PLAYBACK_SUPPRESSION_REASON_NONE
            )
        )
    }

    @Test
    fun wakeLockPolicy_keepsScreenOnOnlyWhileResumedPlayingOrActivelyBuffering() {
        assertTrue(
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_READY,
                playWhenReady = true,
                isPlaying = true,
                isActivityResumed = true
            )
        )
        assertTrue(
            "Active buffering with playWhenReady=true should keep screen awake",
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_BUFFERING,
                playWhenReady = true,
                isPlaying = false,
                isActivityResumed = true
            )
        )
        assertFalse(
            "Paused playback must release FLAG_KEEP_SCREEN_ON",
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_READY,
                playWhenReady = false,
                isPlaying = false,
                isActivityResumed = true
            )
        )
        assertFalse(
            "Ended playback must release FLAG_KEEP_SCREEN_ON",
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_ENDED,
                playWhenReady = true,
                isPlaying = false,
                isActivityResumed = true
            )
        )
        assertFalse(
            "Backgrounded / paused Activity must never hold FLAG_KEEP_SCREEN_ON",
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_READY,
                playWhenReady = true,
                isPlaying = true,
                isActivityResumed = false
            )
        )
        assertFalse(
            "Transient audio focus loss suppression must release FLAG_KEEP_SCREEN_ON",
            PlayerActivity.shouldKeepScreenOn(
                playbackState = Player.STATE_READY,
                playWhenReady = true,
                isPlaying = false,
                isActivityResumed = true,
                playbackSuppressionReason = Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
            )
        )
    }
}
