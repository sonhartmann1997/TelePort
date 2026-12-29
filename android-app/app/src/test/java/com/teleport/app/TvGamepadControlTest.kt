package com.teleport.app

import android.view.KeyEvent
import androidx.media3.common.util.UnstableApi
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Pure-JVM unit tests verifying analog stick, D-Pad HAT, and analog trigger mapping
 * across `MainActivity` and `PlayerActivity` (deadzone 0.5, dominant-axis selection,
 * HAT precedence, and trigger seek step escalation).
 */
@UnstableApi
class TvGamepadControlTest {

    @Test
    fun mainActivity_gamepadAxisDeadzoneAndDirections() {
        assertEquals(
            KeyEvent.KEYCODE_UNKNOWN,
            MainActivity.resolveGamepadDirectionKey(0f, 0f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_UNKNOWN,
            MainActivity.resolveGamepadDirectionKey(0.49f, -0.49f, 0.49f, 0.49f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_RIGHT,
            MainActivity.resolveGamepadDirectionKey(0.5f, 0f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_LEFT,
            MainActivity.resolveGamepadDirectionKey(-0.75f, 0.2f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_DOWN,
            MainActivity.resolveGamepadDirectionKey(0.3f, 0.85f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_UP,
            MainActivity.resolveGamepadDirectionKey(-0.4f, -0.9f, 0f, 0f)
        )
    }

    @Test
    fun mainActivity_gamepadHatTakesPrecedenceOverStick() {
        assertEquals(
            KeyEvent.KEYCODE_DPAD_UP,
            MainActivity.resolveGamepadDirectionKey(axisX = 0.9f, axisY = 0f, hatX = 0f, hatY = -1f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_LEFT,
            MainActivity.resolveGamepadDirectionKey(axisX = 0f, axisY = 0.9f, hatX = -1f, hatY = 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_DOWN,
            MainActivity.resolveGamepadDirectionKey(axisX = -0.9f, axisY = 0f, hatX = 0f, hatY = 1f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_RIGHT,
            MainActivity.resolveGamepadDirectionKey(axisX = 0f, axisY = -0.9f, hatX = 1f, hatY = 0f)
        )
        // Strict HAT precedence even when orthogonal stick deflection has larger magnitude
        assertEquals(
            KeyEvent.KEYCODE_DPAD_DOWN,
            MainActivity.resolveGamepadDirectionKey(axisX = 0.9f, axisY = 0f, hatX = 0f, hatY = 0.6f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_DOWN,
            PlayerActivity.resolveGamepadDirectionKey(axisX = 0.9f, axisY = 0f, hatX = 0f, hatY = 0.6f)
        )
    }

    @Test
    fun playerActivity_gamepadDirectionMatchesMainActivity() {
        assertEquals(
            KeyEvent.KEYCODE_UNKNOWN,
            PlayerActivity.resolveGamepadDirectionKey(0.45f, -0.45f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_RIGHT,
            PlayerActivity.resolveGamepadDirectionKey(0.6f, 0.2f, 0f, 0f)
        )
        assertEquals(
            KeyEvent.KEYCODE_DPAD_UP,
            PlayerActivity.resolveGamepadDirectionKey(0.9f, 0.9f, 0f, -1f)
        )
    }

    @Test
    fun playerActivity_gamepadTriggerSeekStepsAndDeadzone() {
        // Below deadzone -> no seek
        assertEquals(0L, PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0f, 0f))
        assertEquals(0L, PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.49f, 0.49f))

        // Left trigger -> -10s (standard) and -30s (full press)
        assertEquals(
            -PlayerActivity.SEEK_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.5f, 0f)
        )
        assertEquals(
            -PlayerActivity.SEEK_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.84f, 0f)
        )
        assertEquals(
            -PlayerActivity.SEEK_ACCELERATED_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.85f, 0f)
        )
        assertEquals(
            -PlayerActivity.SEEK_ACCELERATED_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(1.0f, 0.1f)
        )

        // Right trigger -> +10s (standard) and +30s (full press)
        assertEquals(
            PlayerActivity.SEEK_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0f, 0.5f)
        )
        assertEquals(
            PlayerActivity.SEEK_ACCELERATED_STEP_MS,
            PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.2f, 0.95f)
        )

        // Both triggers pressed simultaneously -> cancel out to 0
        assertEquals(0L, PlayerActivity.resolveGamepadTriggerSeekDeltaMs(0.9f, 0.9f))
    }
}
