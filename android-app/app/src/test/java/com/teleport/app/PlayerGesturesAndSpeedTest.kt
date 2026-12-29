package com.teleport.app

import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Pure-JVM unit tests for native `PlayerActivity` enhancements:
 * 1. 2-finger pinch-to-zoom hysteresis (`RESIZE_MODE_FIT` <-> `RESIZE_MODE_ZOOM`, deadband, FILL preservation, labels).
 * 2. Playback speed validation & formatting (`0.75×`, `1.0×`, `1.25×`, `1.5×`, `2.0×`).
 * 3. Mobile-only brightness/volume vertical touch-swipe gating (disabled on TV, multi-touch, and open track overlay)
 *    and range clamping.
 */
@UnstableApi
class PlayerGesturesAndSpeedTest {

    @Test
    fun pinchZoomHysteresis_switchesOnlyBeyondThresholdsAndPreservesDeadband() {
        // Inside hysteresis deadband (0.85 < scale < 1.15): keeps current mode unchanged
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT, 1.0f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT, 1.14f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM, 0.86f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL, 1.05f)
        )

        // Pinch-out (>= 1.15f) -> RESIZE_MODE_ZOOM (Ausfüllen)
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT, 1.15f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL, 1.40f)
        )

        // Pinch-in (<= 0.85f) -> RESIZE_MODE_FIT (Original)
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM, 0.85f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL, 0.70f)
        )

        // Non-finite or non-positive scale factors keep sanitized current mode
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM, Float.NaN)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM, Float.POSITIVE_INFINITY)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT, 0f)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.resolvePinchResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT, -1.5f)
        )
    }

    @Test
    fun videoResizeModeSanitizationAndLabels_coverFitZoomFillAndFallback() {
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.sanitizeVideoResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            PlayerActivity.sanitizeVideoResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
            PlayerActivity.sanitizeVideoResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL)
        )
        // Unsupported resize modes (e.g. FIXED_WIDTH or invalid ints) fall back to FIT
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.sanitizeVideoResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIXED_WIDTH)
        )
        assertEquals(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            PlayerActivity.sanitizeVideoResizeMode(-99)
        )

        assertEquals("Bildformat: Original", PlayerActivity.videoResizeModeOsdLabel(AspectRatioFrameLayout.RESIZE_MODE_FIT))
        assertEquals("Bildformat: Ausfüllen", PlayerActivity.videoResizeModeOsdLabel(AspectRatioFrameLayout.RESIZE_MODE_ZOOM))
        assertEquals("Bildformat: Strecken", PlayerActivity.videoResizeModeOsdLabel(AspectRatioFrameLayout.RESIZE_MODE_FILL))

        assertEquals("Fit", PlayerActivity.videoResizeModeShortLabel(AspectRatioFrameLayout.RESIZE_MODE_FIT))
        assertEquals("Zoom", PlayerActivity.videoResizeModeShortLabel(AspectRatioFrameLayout.RESIZE_MODE_ZOOM))
        assertEquals("Fill", PlayerActivity.videoResizeModeShortLabel(AspectRatioFrameLayout.RESIZE_MODE_FILL))
    }

    @Test
    fun playbackSpeedValidation_snapsValidPresetsAndRejectsInvalidInputs() {
        assertArrayEquals(
            floatArrayOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f),
            PlayerActivity.SUPPORTED_PLAYBACK_SPEEDS,
            0.0001f
        )

        // Exact preset round-trip & labels
        assertEquals(0.75f, PlayerActivity.sanitizePlaybackSpeed(0.75f), 0.0001f)
        assertEquals("0.75×", PlayerActivity.formatPlaybackSpeedLabel(0.75f))

        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(1.0f), 0.0001f)
        assertEquals("1.0×", PlayerActivity.formatPlaybackSpeedLabel(1.0f))

        assertEquals(1.25f, PlayerActivity.sanitizePlaybackSpeed(1.25f), 0.0001f)
        assertEquals("1.25×", PlayerActivity.formatPlaybackSpeedLabel(1.25f))

        assertEquals(1.5f, PlayerActivity.sanitizePlaybackSpeed(1.5f), 0.0001f)
        assertEquals("1.5×", PlayerActivity.formatPlaybackSpeedLabel(1.5f))

        assertEquals(2.0f, PlayerActivity.sanitizePlaybackSpeed(2.0f), 0.0001f)
        assertEquals("2.0×", PlayerActivity.formatPlaybackSpeedLabel(2.0f))

        // Out-of-range positive values clamp to nearest supported preset
        assertEquals(0.75f, PlayerActivity.sanitizePlaybackSpeed(0.25f), 0.0001f)
        assertEquals(2.0f, PlayerActivity.sanitizePlaybackSpeed(4.0f), 0.0001f)
        assertEquals(1.25f, PlayerActivity.sanitizePlaybackSpeed(1.24f), 0.0001f)

        // Invalid / non-finite / non-positive speeds fall back strictly to 1.0f
        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(0f), 0.0001f)
        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(-1.25f), 0.0001f)
        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(Float.NaN), 0.0001f)
        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(Float.POSITIVE_INFINITY), 0.0001f)
        assertEquals(1.0f, PlayerActivity.sanitizePlaybackSpeed(Float.NEGATIVE_INFINITY), 0.0001f)
    }

    @Test
    fun touchSwipeMode_strictlyDisabledOnTvTrackOverlayAndMultiTouch() {
        // Mobile, overlay closed, single pointer: left = brightness, right = volume
        assertEquals(
            PlayerActivity.TouchSwipeMode.BRIGHTNESS,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 1080f
            )
        )
        assertEquals(
            PlayerActivity.TouchSwipeMode.VOLUME,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 800f,
                viewWidth = 1080f
            )
        )

        // Disabled on TV devices
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = true,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 1920f
            )
        )

        // Disabled while track overlay is open
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = true,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 1080f
            )
        )

        // Disabled when pointerCount > 1 (2-finger pinch has priority!)
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 2,
                startX = 200f,
                viewWidth = 1080f
            )
        )

        // Invalid dimensions
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 0f
            )
        )

        // System gesture edge exclusion (top notification shade & bottom nav bar)
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 1080f,
                startY = 30f,
                viewHeight = 1000f,
                edgeExclusionPx = 40f
            )
        )
        assertEquals(
            PlayerActivity.TouchSwipeMode.NONE,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 800f,
                viewWidth = 1080f,
                startY = 960f,
                viewHeight = 1000f,
                edgeExclusionPx = 40f
            )
        )
        assertEquals(
            PlayerActivity.TouchSwipeMode.BRIGHTNESS,
            PlayerActivity.resolveTouchSwipeMode(
                isTvDevice = false,
                isTrackOverlayVisible = false,
                pointerCount = 1,
                startX = 200f,
                viewWidth = 1080f,
                startY = 500f,
                viewHeight = 1000f,
                edgeExclusionPx = 40f
            )
        )
    }

    @Test
    fun touchSwipeBrightnessAndVolume_clampCleanlyWithinSafeBounds() {
        // OEM system brightness normalization across 8-bit, 10-bit, and 12-bit backlight panels
        assertEquals(PlayerActivity.MIN_WINDOW_BRIGHTNESS, PlayerActivity.normalizeSystemBrightness(0), 0.0001f)
        assertEquals(0.502f, PlayerActivity.normalizeSystemBrightness(128), 0.01f)
        assertEquals(1.0f, PlayerActivity.normalizeSystemBrightness(255), 0.0001f)
        assertEquals(0.5f, PlayerActivity.normalizeSystemBrightness(512), 0.01f)
        assertEquals(0.5f, PlayerActivity.normalizeSystemBrightness(2048), 0.01f)
        assertEquals(0.5f, PlayerActivity.normalizeSystemBrightness(16383), 0.0001f)

        // Brightness swipe up increases and caps at 1.0f; swipe down floors at MIN_WINDOW_BRIGHTNESS (0.01f)
        assertEquals(
            1.0f,
            PlayerActivity.computeAdjustedBrightness(startBrightness = 0.5f, deltaY = 1000f, viewHeight = 1000f),
            0.0001f
        )
        assertEquals(
            PlayerActivity.MIN_WINDOW_BRIGHTNESS,
            PlayerActivity.computeAdjustedBrightness(startBrightness = 0.5f, deltaY = -1000f, viewHeight = 1000f),
            0.0001f
        )
        assertEquals(
            0.5f,
            PlayerActivity.computeAdjustedBrightness(startBrightness = -1f, deltaY = 0f, viewHeight = 1000f),
            0.0001f
        )

        // Volume swipe up/down clamps strictly within 0..maxVolume
        assertEquals(
            15,
            PlayerActivity.computeAdjustedVolumeIndex(startVolume = 7, maxVolume = 15, deltaY = 1000f, viewHeight = 1000f)
        )
        assertEquals(
            0,
            PlayerActivity.computeAdjustedVolumeIndex(startVolume = 7, maxVolume = 15, deltaY = -1000f, viewHeight = 1000f)
        )
        assertEquals(
            0,
            PlayerActivity.computeAdjustedVolumeIndex(startVolume = 5, maxVolume = 0, deltaY = 200f, viewHeight = 1000f)
        )
    }
}
