package com.teleport.app

import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaCodecList
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Display
import android.view.GestureDetector
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.MediaSession
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Teleport V1+ – Native Fullscreen `PlayerActivity` (Media3 1.9.0 + Jellyfin FFmpeg + Fire TV 1-GB RAM Protection).
 *
 * Includes trickplay thumbnail previews, audio/subtitle delay controls, and offline vault playback support:
 * 1. **Media3 1.9.0 & Jellyfin FFmpeg Decoder (`org.jellyfin.media3:media3-ffmpeg-decoder:1.9.0+1`)**:
 *    - Enforces `DefaultRenderersFactory(context).setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON).setEnableDecoderFallback(true)`
 *      so AC3 / EAC3 / DTS / TrueHD / FLAC audio tracks are decoded via Jellyfin FFmpeg whenever hardware passthrough is unavailable.
 *    - Passes `selectedSource.origMimeType` explicitly to `MediaItem.Builder().setMimeType(...)`.
 * 2. **Fire TV 1-GB RAM Protection, `onStop()` Hardware Decoder Release & Zero-Loss Progress Sync**:
 *    - Renders onto a true `SurfaceView` (dedicated hardware overlay plane for 4K/HDR).
 *    - Hard-caps `DefaultLoadControl`: on `ActivityManager.isLowRamDevice` `targetBufferBytes = 18 * 1024 * 1024`
 *      (otherwise `28 * 1024 * 1024`), `minBufferMs = 10_000`, `maxBufferMs = 20_000`,
 *      `bufferForPlaybackMs = 1_500`, `bufferForPlaybackAfterRebufferMs = 2_500`, `prioritizeTimeOverSizeThresholds = false`.
 *    - Releases the 4K hardware decoder slot **immediately inside `onStop()`** (never waiting for `onDestroy()`!)
 *      by executing `player.clearVideoSurface()` and `player.release()`.
 *    - Tracks playback position every 5 seconds locally; on pause and inside `onStop()` writes synchronously (<2 ms)
 *      to local SQLite (`TeleportLocalCatalogDb.saveWatchProgressFast`) and dispatches the E2E-encrypted
 *      `POST /api/user/progress` upload (OCC + LWW-Merge on `409`) via a `OneTimeWorkRequest` in `WorkManager`.
 * 3. **HDR / Codec Capability Inspection, German Track Preference & Audio Focus**:
 *    - Configures `DefaultTrackSelector` with automatic German preference (`"de"`, `"deu"`, `"ger"`) for audio
 *      as well as forced subtitles (`SELECTION_FLAG_FORCED` / underrun fallback), plus a D-Pad overlay for audio/subtitle track switching.
 *    - Inspects `Display.hdrCapabilities` and `MediaCodecList` (HEVC Main10 / VP9 Profile 2 / AV1 Main10),
 *      enables HDMI audio passthrough if supported by the connected TV (with automatic FFmpeg PCM fallback),
 *      and enforces `setAudioAttributes(..., /* handleAudioFocus = */ true)` + `setHandleAudioBecomingNoisy(true)`.
 * 4. **Fire TV Remote, 350-ms Debounced D-Pad Scrubbing, HDMI-CEC & Screen-Saver Protection**:
 *    - Debounces D-Pad Left/Right & Rewind/FastForward seeks by **350 ms** to prevent TDLib seek storms!
 *    - Full support for `KEYCODE_MEDIA_PLAY_PAUSE`, `KEYCODE_MEDIA_PLAY`, `KEYCODE_MEDIA_PAUSE`,
 *      `KEYCODE_MEDIA_FAST_FORWARD`, `KEYCODE_MEDIA_REWIND` + Media3 `MediaSession` for TV HDMI-CEC.
 *    - Sets `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON` **strictly** while
 *      `playbackState == Player.STATE_READY && playWhenReady` and clears it immediately on pause, buffering stall, or playback end.
 */
@UnstableApi
class PlayerActivity : Activity() {

    internal enum class AutoTextTrackDecision {
        KEEP_MANUAL,
        SELECT_FORCED_GERMAN,
        SELECT_FULL_GERMAN,
        DISABLE_TEXT
    }

    internal enum class TouchSwipeMode {
        NONE,
        BRIGHTNESS,
        VOLUME
    }

    companion object {
        // Hard-capped DefaultLoadControl constants (tiered for 1-GB & 1.5-GB Fire TV / Android TV sticks)
        const val LOW_RAM_TARGET_BUFFER_BYTES: Int = 20 * 1024 * 1024 // 20 MB ceiling on 1-GB Fire TV sticks
        const val MID_LOW_RAM_TARGET_BUFFER_BYTES: Int = 32 * 1024 * 1024 // 32 MB ceiling on 1.5-GB Fire TV 4K sticks
        const val STANDARD_TARGET_BUFFER_BYTES: Int = 64 * 1024 * 1024 // 64 MB on >=2-GB TV / mobile devices
        const val LOW_RAM_MIN_BUFFER_MS: Int = 8_000
        const val LOW_RAM_MAX_BUFFER_MS: Int = 12_000
        const val MID_LOW_RAM_MAX_BUFFER_MS: Int = 15_000
        const val MIN_BUFFER_MS: Int = 10_000
        const val MAX_BUFFER_MS: Int = 20_000
        const val BUFFER_FOR_PLAYBACK_MS: Int = 1_500
        const val BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS: Int = 2_500

        // 350-ms D-Pad seek debounce & 5-second local progress tick (Rules 2 & 4)
        const val DPAD_SEEK_DEBOUNCE_MS: Long = 350L
        const val SEEK_STEP_MS: Long = 10_000L
        const val SEEK_ACCELERATED_STEP_MS: Long = 30_000L
        const val GAMEPAD_AXIS_DEADZONE: Float = 0.5f
        const val GAMEPAD_TRIGGER_ACCEL_THRESHOLD: Float = 0.85f
        const val GAMEPAD_AXIS_REPEAT_INITIAL_MS: Long = 320L
        const val GAMEPAD_AXIS_REPEAT_INTERVAL_MS: Long = 135L
        const val GAMEPAD_TRIGGER_REPEAT_INTERVAL_MS: Long = 220L
        const val PROGRESS_LOCAL_SAVE_INTERVAL_MS: Long = 5_000L
        const val PROGRESS_FLUSH_TIMEOUT_MS: Long = 1_500L
        const val HUD_AUTO_HIDE_MS: Long = 4_500L
        const val OSD_FEEDBACK_DURATION_MS: Long = 2_600L
        const val TRICKPLAY_MAX_BYTES: Int = 2 * 1024 * 1024 // 2 MiB hard ceiling on 1-GB Fire TV sticks
        const val PINCH_ZOOM_OUT_THRESHOLD: Float = 1.15f
        const val PINCH_ZOOM_IN_THRESHOLD: Float = 0.85f
        const val DEFAULT_PLAYBACK_SPEED: Float = 1.0f
        val SUPPORTED_PLAYBACK_SPEEDS: FloatArray = floatArrayOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
        const val TOUCH_SWIPE_VERTICAL_RATIO: Float = 1.35f
        const val TOUCH_SWIPE_FULL_RANGE_FRACTION: Float = 0.65f
        const val TOUCH_SWIPE_EDGE_EXCLUSION_FRACTION: Float = 0.08f
        const val MIN_WINDOW_BRIGHTNESS: Float = 0.01f
        private const val CONFIG_HANDOVER_TTL_MS: Long = 10_000L

        private val PREFERRED_GERMAN_LANGUAGES = arrayOf("de", "deu", "ger")

        internal fun resolveGamepadDirectionKey(
            axisX: Float,
            axisY: Float,
            hatX: Float,
            hatY: Float,
            deadzone: Float = GAMEPAD_AXIS_DEADZONE
        ): Int {
            val axHatX = kotlin.math.abs(hatX)
            val axHatY = kotlin.math.abs(hatY)
            if (axHatX >= deadzone || axHatY >= deadzone) {
                return if (axHatX >= axHatY) {
                    if (hatX < 0f) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_RIGHT
                } else {
                    if (hatY < 0f) KeyEvent.KEYCODE_DPAD_UP else KeyEvent.KEYCODE_DPAD_DOWN
                }
            }
            val axX = kotlin.math.abs(axisX)
            val axY = kotlin.math.abs(axisY)
            if (axX >= deadzone || axY >= deadzone) {
                return if (axX >= axY) {
                    if (axisX < 0f) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_RIGHT
                } else {
                    if (axisY < 0f) KeyEvent.KEYCODE_DPAD_UP else KeyEvent.KEYCODE_DPAD_DOWN
                }
            }
            return KeyEvent.KEYCODE_UNKNOWN
        }

        internal fun resolveGamepadTriggerSeekDeltaMs(
            leftTrigger: Float,
            rightTrigger: Float,
            deadzone: Float = GAMEPAD_AXIS_DEADZONE,
            accelThreshold: Float = GAMEPAD_TRIGGER_ACCEL_THRESHOLD,
            baseStepMs: Long = SEEK_STEP_MS,
            accelStepMs: Long = SEEK_ACCELERATED_STEP_MS
        ): Long {
            val l = leftTrigger.coerceIn(0f, 1f)
            val r = rightTrigger.coerceIn(0f, 1f)
            val leftActive = l >= deadzone
            val rightActive = r >= deadzone
            if (leftActive == rightActive) return 0L
            return if (leftActive) {
                if (l >= accelThreshold) -accelStepMs else -baseStepMs
            } else {
                if (r >= accelThreshold) accelStepMs else baseStepMs
            }
        }

        // Strictly process-local (:player RAM only, never savedInstanceState/Disk) handover across OEM Activity recreation
        private val configHandoverLock = Any()
        private var retainedConfigHandover: RetainedConfigHandover? = null

        internal fun zeroizeCandidates(candidates: List<PlayableSourceCandidate>) {
            for (src in candidates) {
                when (src) {
                    is PlayableSourceCandidate.SlabV2 -> {
                        try {
                            src.manifest.close()
                        } catch (_e: Exception) {}
                    }
                    is PlayableSourceCandidate.LegacyV1 -> {
                        src.manifest.streamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
                        src.manifest.streamIv?.let { java.util.Arrays.fill(it, 0.toByte()) }
                    }
                }
            }
        }

        private fun storeConfigHandover(handover: RetainedConfigHandover) {
            val replaced: RetainedConfigHandover?
            synchronized(configHandoverLock) {
                replaced = retainedConfigHandover
                retainedConfigHandover = handover
            }
            if (replaced != null) {
                zeroizeCandidates(replaced.sourcesList)
            }
        }

        private fun consumeConfigHandover(token: String, nowMs: Long = System.currentTimeMillis()): RetainedConfigHandover? {
            val expired: RetainedConfigHandover?
            val matched: RetainedConfigHandover?
            synchronized(configHandoverLock) {
                val cur = retainedConfigHandover
                if (cur == null) {
                    return null
                }
                if (nowMs - cur.createdAtMs > CONFIG_HANDOVER_TTL_MS) {
                    retainedConfigHandover = null
                    expired = cur
                    matched = null
                } else if (cur.token == token) {
                    retainedConfigHandover = null
                    expired = null
                    matched = cur
                } else {
                    expired = null
                    matched = null
                }
            }
            if (expired != null) {
                zeroizeCandidates(expired.sourcesList)
            }
            return matched
        }

        /**
         * Pure-JVM helper guaranteeing native AudioEffect release when configuration/enable throws
         * (`IllegalStateException` / `SecurityException` on Xiaomi HyperOS, Fire OS 6/7, or passthrough switches).
         */
        internal fun <T : Any> safeActivateAudioEffect(
            create: () -> T,
            configureAndEnable: (T) -> Unit,
            release: (T) -> Unit
        ): T? {
            var effect: T? = null
            return try {
                val created = create()
                effect = created
                configureAndEnable(created)
                created
            } catch (_t: Throwable) {
                effect?.let { created ->
                    try {
                        release(created)
                    } catch (_ignored: Throwable) {}
                }
                null
            }
        }

        /**
         * Pure-JVM helper guaranteeing `release()` runs even if `setEnabled(false)` throws `IllegalStateException`.
         */
        internal fun <T : Any> safeReleaseAudioEffect(
            effect: T?,
            disable: (T) -> Unit,
            release: (T) -> Unit
        ) {
            if (effect == null) return
            try {
                disable(effect)
            } catch (_ignored: Throwable) {
            } finally {
                try {
                    release(effect)
                } catch (_ignored: Throwable) {}
            }
        }

        /**
         * Pure-JVM decision helper for hardware pause broadcasts:
         * - Pauses on `ACTION_SCREEN_OFF` and `ACTION_AUDIO_BECOMING_NOISY` (Bluetooth disconnect).
         * - Pauses on `ACTION_HDMI_AUDIO_PLUG` with `state == 0` ONLY when NOT an initial sticky broadcast
         *   (prevents false pause at startup on phones/non-HDMI devices).
         */
        internal fun shouldPauseForHardwareBroadcast(
            action: String?,
            hdmiPlugStateExtra: Int,
            isInitialStickyBroadcast: Boolean
        ): Boolean {
            return when (action) {
                Intent.ACTION_SCREEN_OFF -> true
                AudioManager.ACTION_AUDIO_BECOMING_NOISY -> true
                AudioManager.ACTION_HDMI_AUDIO_PLUG -> !isInitialStickyBroadcast && hdmiPlugStateExtra == 0
                else -> false
            }
        }

        /**
         * Hard-capped streaming reader (<= 2 MiB) so malicious or oversized Trickplay sprites
         * never allocate unbounded RAM on 1-GB Fire TV sticks.
         */
        internal fun readBoundedStreamBytes(
            input: InputStream,
            maxBytes: Int = TRICKPLAY_MAX_BYTES,
            declaredContentLength: Long = -1L
        ): ByteArray? {
            if (declaredContentLength > maxBytes.toLong()) return null
            val out = ByteArrayOutputStream(minOf(maxBytes, 64 * 1024))
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                total += n
                if (total > maxBytes) return null
                out.write(buf, 0, n)
            }
            return out.toByteArray()
        }

        /**
         * Computes the display aspect ratio for `AspectRatioFrameLayout` (`RESIZE_MODE_FIT`),
         * safely handling anamorphic pixel aspect ratios and 90°/270° rotated videos.
         */
        internal fun computeDisplayAspectRatio(
            width: Int,
            height: Int,
            pixelWidthHeightRatio: Float,
            unappliedRotationDegrees: Int = 0
        ): Float? {
            if (width <= 0 || height <= 0) return null
            val safePar = if (pixelWidthHeightRatio.isFinite() && pixelWidthHeightRatio > 0f) {
                pixelWidthHeightRatio
            } else {
                1f
            }
            val normalizedRot = ((unappliedRotationDegrees % 360) + 360) % 360
            val swapAxes = normalizedRot == 90 || normalizedRot == 270
            val ratio = if (swapAxes) {
                height.toFloat() / (width.toFloat() * safePar)
            } else {
                (width.toFloat() * safePar) / height.toFloat()
            }
            return if (ratio.isFinite() && ratio > 0f) ratio else null
        }

        /**
         * Pure-JVM decision helper ensuring full subtitles are never forced over German audio
         * while strictly respecting manual subtitle selections (`userChangedTextTrackManually`).
         */
        internal fun decideAutoTextTrackAction(
            userChangedTextTrackManually: Boolean,
            germanAudioActive: Boolean,
            hasForcedGermanSubtitle: Boolean,
            hasFullGermanSubtitle: Boolean
        ): AutoTextTrackDecision {
            if (userChangedTextTrackManually) return AutoTextTrackDecision.KEEP_MANUAL
            return when {
                hasForcedGermanSubtitle -> AutoTextTrackDecision.SELECT_FORCED_GERMAN
                !germanAudioActive && hasFullGermanSubtitle -> AutoTextTrackDecision.SELECT_FULL_GERMAN
                else -> AutoTextTrackDecision.DISABLE_TEXT
            }
        }

        /**
         * Detects permanent or transient audio-focus loss / noisy audio output transitions
         * so playback pauses cleanly and persists watch progress.
         */
        internal fun isAudioFocusLossReason(
            playWhenReady: Boolean,
            playWhenReadyChangeReason: Int,
            playbackSuppressionReason: Int
        ): Boolean {
            if (playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS) {
                return true
            }
            return !playWhenReady && (
                playWhenReadyChangeReason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS ||
                    playWhenReadyChangeReason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY
                )
        }

        /**
         * Reliable WakeLock (`FLAG_KEEP_SCREEN_ON`) policy:
         * active only while the Activity is resumed, not suppressed by audio focus loss,
         * and either actively playing or actively buffering with `playWhenReady == true`.
         */
        internal fun shouldKeepScreenOn(
            playbackState: Int,
            playWhenReady: Boolean,
            isPlaying: Boolean,
            isActivityResumed: Boolean,
            playbackSuppressionReason: Int = Player.PLAYBACK_SUPPRESSION_REASON_NONE
        ): Boolean {
            if (!isActivityResumed) return false
            if (playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE) return false
            if (isPlaying) return true
            return playWhenReady && (playbackState == Player.STATE_READY || playbackState == Player.STATE_BUFFERING)
        }

        /**
         * Restricts aspect-ratio resize mode to the three supported SurfaceView-safe modes
         * (`FIT`, `ZOOM`, `FILL`). Unknown/unsupported modes fall back to `RESIZE_MODE_FIT`.
         */
        internal fun sanitizeVideoResizeMode(mode: Int): Int {
            return when (mode) {
                AspectRatioFrameLayout.RESIZE_MODE_FIT,
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
                AspectRatioFrameLayout.RESIZE_MODE_FILL -> mode
                else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
            }
        }

        /**
         * Pure-JVM pinch-to-zoom hysteresis resolver:
         * - Pinch-Out (`cumulativeScaleFactor >= zoomOutThreshold`) switches to `RESIZE_MODE_ZOOM` (Ausfüllen).
         * - Pinch-In (`cumulativeScaleFactor <= zoomInThreshold`) switches back to `RESIZE_MODE_FIT` (Original).
         * - Within the hysteresis deadband or for non-finite/non-positive factors, keeps `currentResizeMode`.
         */
        internal fun resolvePinchResizeMode(
            currentResizeMode: Int,
            cumulativeScaleFactor: Float,
            zoomOutThreshold: Float = PINCH_ZOOM_OUT_THRESHOLD,
            zoomInThreshold: Float = PINCH_ZOOM_IN_THRESHOLD
        ): Int {
            val safeCurrent = sanitizeVideoResizeMode(currentResizeMode)
            if (!cumulativeScaleFactor.isFinite() || cumulativeScaleFactor <= 0f) {
                return safeCurrent
            }
            return when {
                cumulativeScaleFactor >= zoomOutThreshold -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                cumulativeScaleFactor <= zoomInThreshold -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                else -> safeCurrent
            }
        }

        internal fun videoResizeModeOsdLabel(mode: Int): String {
            return when (sanitizeVideoResizeMode(mode)) {
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM -> "Bildformat: Ausfüllen"
                AspectRatioFrameLayout.RESIZE_MODE_FILL -> "Bildformat: Strecken"
                else -> "Bildformat: Original"
            }
        }

        internal fun videoResizeModeShortLabel(mode: Int): String {
            return when (sanitizeVideoResizeMode(mode)) {
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM -> "Zoom"
                AspectRatioFrameLayout.RESIZE_MODE_FILL -> "Fill"
                else -> "Fit"
            }
        }

        /**
         * Validates and snaps a requested playback speed to the supported preset list
         * (`0.75×`, `1.0×`, `1.25×`, `1.5×`, `2.0×`). Non-finite or non-positive inputs fall back to `1.0f`.
         */
        internal fun sanitizePlaybackSpeed(speed: Float): Float {
            if (!speed.isFinite() || speed <= 0f) return DEFAULT_PLAYBACK_SPEED
            var closest = DEFAULT_PLAYBACK_SPEED
            var bestDiff = Float.MAX_VALUE
            for (candidate in SUPPORTED_PLAYBACK_SPEEDS) {
                val diff = abs(candidate - speed)
                if (diff < bestDiff) {
                    bestDiff = diff
                    closest = candidate
                }
            }
            return closest
        }

        internal fun formatPlaybackSpeedLabel(speed: Float): String {
            return when (sanitizePlaybackSpeed(speed)) {
                0.75f -> "0.75×"
                1.25f -> "1.25×"
                1.5f -> "1.5×"
                2.0f -> "2.0×"
                else -> "1.0×"
            }
        }

        /**
         * Determines whether a single-finger vertical swipe should adjust brightness (left half)
         * or media volume (right half). Strictly disabled on TV devices, while the track overlay
         * is open, whenever more than one pointer is active (pinch takes precedence), or inside
         * the top/bottom system gesture edge zone (notification shade / nav bar).
         */
        internal fun resolveTouchSwipeMode(
            isTvDevice: Boolean,
            isTrackOverlayVisible: Boolean,
            pointerCount: Int,
            startX: Float,
            viewWidth: Float,
            startY: Float = -1f,
            viewHeight: Float = 0f,
            edgeExclusionPx: Float = 0f
        ): TouchSwipeMode {
            if (isTvDevice || isTrackOverlayVisible || pointerCount != 1) return TouchSwipeMode.NONE
            if (!startX.isFinite() || !viewWidth.isFinite() || viewWidth <= 0f) return TouchSwipeMode.NONE
            if (viewHeight.isFinite() && viewHeight > 0f && startY.isFinite() && startY >= 0f) {
                val safeEdge = maxOf(
                    if (edgeExclusionPx.isFinite()) edgeExclusionPx.coerceAtLeast(0f) else 0f,
                    viewHeight * TOUCH_SWIPE_EDGE_EXCLUSION_FRACTION
                ).coerceAtMost(viewHeight * 0.25f)
                if (startY < safeEdge || startY > viewHeight - safeEdge) {
                    return TouchSwipeMode.NONE
                }
            }
            return if (startX < viewWidth * 0.5f) TouchSwipeMode.BRIGHTNESS else TouchSwipeMode.VOLUME
        }

        /**
         * Normalizes Android `Settings.System.SCREEN_BRIGHTNESS` across 8-bit (`0..255`),
         * 10-bit (`0..1023`), and 12-bit (`0..4095`, e.g. Xiaomi HyperOS / Pixel / Samsung) panels.
         */
        internal fun normalizeSystemBrightness(rawValue: Int): Float {
            return when {
                rawValue <= 0 -> MIN_WINDOW_BRIGHTNESS
                rawValue <= 255 -> (rawValue.toFloat() / 255f).coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
                rawValue <= 1023 -> (rawValue.toFloat() / 1023f).coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
                rawValue <= 4095 -> (rawValue.toFloat() / 4095f).coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
                else -> 0.5f
            }
        }

        internal fun computeAdjustedBrightness(
            startBrightness: Float,
            deltaY: Float,
            viewHeight: Float
        ): Float {
            val base = if (startBrightness.isFinite() && startBrightness >= 0f) {
                startBrightness.coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
            } else {
                0.5f
            }
            if (!deltaY.isFinite() || !viewHeight.isFinite() || viewHeight <= 0f) return base
            val effectiveRange = (viewHeight * TOUCH_SWIPE_FULL_RANGE_FRACTION).coerceAtLeast(1f)
            return (base + (deltaY / effectiveRange)).coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
        }

        internal fun computeAdjustedVolumeIndex(
            startVolume: Int,
            maxVolume: Int,
            deltaY: Float,
            viewHeight: Float
        ): Int {
            if (maxVolume <= 0) return 0
            val base = startVolume.coerceIn(0, maxVolume)
            if (!deltaY.isFinite() || !viewHeight.isFinite() || viewHeight <= 0f) return base
            val effectiveRange = (viewHeight * TOUCH_SWIPE_FULL_RANGE_FRACTION).coerceAtLeast(1f)
            val deltaSteps = ((deltaY / effectiveRange) * maxVolume.toFloat()).roundToInt()
            return (base + deltaSteps).coerceIn(0, maxVolume)
        }
    }

    private class RetainedConfigHandover(
        val token: String,
        val createdAtMs: Long,
        val mediaId: String,
        val profileId: String,
        val seasonNumber: Int,
        val episodeNumber: Int,
        val mediaTitle: String,
        val episodeTitle: String,
        val preferredSourceId: String?,
        val trickplaySpriteUri: String?,
        val sourcesList: List<PlayableSourceCandidate>,
        val selectedSource: PlayableSourceCandidate?,
        val failedSourceIds: Set<String>,
        val currentPositionMs: Long,
        val currentDurationMs: Long,
        val shouldPlayWhenReady: Boolean,
        val lastSyncedPositionSec: Int,
        val userChangedTextTrackManually: Boolean = false,
        val selectedVideoResizeMode: Int = AspectRatioFrameLayout.RESIZE_MODE_FIT,
        val selectedPlaybackSpeed: Float = DEFAULT_PLAYBACK_SPEED
    )

    data class DisplayHdrCodecReport(
        val supportsDolbyVision: Boolean,
        val supportsHdr10: Boolean,
        val supportsHdr10Plus: Boolean,
        val supportsHlg: Boolean,
        val hasHardwareHevc10Bit: Boolean,
        val hasHardwareAv1: Boolean,
        val hdmiPassthroughEncodings: List<Int>,
        val summaryBadgeText: String
    ) {
        val isHdrDisplayCapable: Boolean
            get() = supportsDolbyVision || supportsHdr10 || supportsHdr10Plus || supportsHlg
    }

    internal sealed class PlayableSourceCandidate {
        abstract val sourceId: String
        abstract val resolution: String
        abstract val hdr: String
        abstract val codec: String
        abstract val origMimeType: String
        abstract val securityRank: Int

        class SlabV2(val manifest: SlabDataSource.SlabSourceManifest) : PlayableSourceCandidate() {
            override val sourceId: String get() = manifest.sourceId
            override val resolution: String get() = manifest.resolution
            override val hdr: String get() = manifest.hdr
            override val codec: String get() = manifest.codec
            override val origMimeType: String get() = manifest.origMimeType
            override val securityRank: Int = 3 // Highest priority: aes-256-ctr-v2 (192-MiB Slabs)
        }

        class LegacyV1(val manifest: AesCtrMultiChunkDataSource.StreamSourceManifest) : PlayableSourceCandidate() {
            override val sourceId: String get() = manifest.sourceId
            override val resolution: String get() = manifest.resolution
            override val hdr: String get() = manifest.hdr
            override val codec: String get() = manifest.codec
            override val origMimeType: String get() = manifest.origMimeType
            override val securityRank: Int = if (manifest.isAes256Ctr) 2 else 1
        }
    }

    private data class ParsedResumeSpec(
        val mediaId: String,
        val profileId: String,
        val season: Int,
        val episode: Int,
        val forceStartFromBeginning: Boolean,
        val explicitResumeSec: Int
    )

    private data class ProgressSnapshot(
        val mediaId: String,
        val profileId: String,
        val season: Int,
        val episode: Int,
        val positionSec: Int,
        val durationSec: Int
    )

    // Application singletons
    private lateinit var tdLibManager: TdLibManager
    private lateinit var authClient: TeleportAuthClient
    private lateinit var keystoreVault: TeleportKeystoreVault
    private lateinit var catalogDb: TeleportLocalCatalogDb

    // Parsed stream metadata & manifest (supports Slab V2 aes-256-ctr-v2 + Legacy V1 fallback)
    private var mediaId: String = ""
    private var profileId: String = "default"
    private var seasonNumber: Int = 0
    private var episodeNumber: Int = 0
    private var mediaTitle: String = "TelePort Stream"
    private var episodeTitle: String = ""
    private var preferredSourceId: String? = null
    private var sourcesList: List<PlayableSourceCandidate> = emptyList()
    private var selectedSource: PlayableSourceCandidate? = null
    private val failedSourceIds: MutableSet<String> = LinkedHashSet()

    // Playback position state (persisted across onStop() -> onStart() lifecycle)
    private var currentPositionMs: Long = 0L
    private var currentDurationMs: Long = 0L
    private var shouldPlayWhenReady: Boolean = true
    private var lastSyncedPositionSec: Int = -1
    private var activityStarted: Boolean = false
    @Volatile
    private var activityDestroyed: Boolean = false
    private var isBoundToPayloadBridge: Boolean = false
    private var payloadLoadedFromBridge: Boolean = false
    private var savedInstancePositionOverrideMs: Long? = null
    private var savedInstancePlayWhenReadyOverride: Boolean? = null

    // 350-ms debounced D-Pad scrubbing state
    private var isScrubbingDebounceActive: Boolean = false
    private var scrubbedTargetPositionMs: Long = 0L
    private var consecutiveScrubSteps: Int = 0

    // Prompt 1 Punkt 10 & Step 5.5 Kino-Feinschliff (Bluetooth Audio Delay, Sub Offset, RGB_565 Trickplay, TV-Off Pause)
    private lateinit var audioDelayProcessor: BluetoothAudioDelayProcessor
    private var subtitleOffsetMs: Int = 0
    private var trickplaySpriteUri: String? = null
    @Volatile
    private var trickplaySpriteBitmap: Bitmap? = null
    private lateinit var trickplayPreviewImage: ImageView
    private var hardwarePauseReceiverRegistered: Boolean = false
    private val hardwarePauseReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action == PlaybackSessionBridgeService.ACTION_DEVICE_REVOKED) {
                shouldPlayWhenReady = false
                savedInstancePlayWhenReadyOverride = false
                exoPlayer?.pause()
                preparedNextEpisodePayloadJson = null
                zeroizeCandidates(sourcesList)
                sourcesList = emptyList()
                selectedSource = null
                finish()
                return
            }
            val hdmiState = intent.getIntExtra("state", 1)
            if (shouldPauseForHardwareBroadcast(action, hdmiState, isInitialStickyBroadcast)) {
                shouldPlayWhenReady = false
                savedInstancePlayWhenReadyOverride = false
                exoPlayer?.pause()
                updateScreenSaverProtectionFlag()
                saveProgressLocallyAsync()
                if (action == AudioManager.ACTION_AUDIO_BECOMING_NOISY || action == AudioManager.ACTION_HDMI_AUDIO_PLUG) {
                    showOsdFeedback("Pausiert · Audioausgabe getrennt")
                }
            }
        }
    }

    // Media3 Player, TrackSelector & HDMI-CEC MediaSession
    private var exoPlayer: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var mediaSession: MediaSession? = null
    private var activeLegacyDataSourceFactory: AesCtrMultiChunkDataSource.Factory? = null
    private var activeSlabDataSourceFactory: SlabDataSource.Factory? = null
    private lateinit var hdrCodecReport: DisplayHdrCodecReport

    // Native UI Views (AspectRatioFrameLayout + SurfaceView hardware overlay plane + SubtitleView + slim D-Pad HUD + Track Overlay)
    private lateinit var rootLayout: FrameLayout
    private lateinit var aspectRatioFrameLayout: AspectRatioFrameLayout
    private lateinit var videoSurfaceView: SurfaceView
    private lateinit var subtitleView: SubtitleView
    private lateinit var bufferingSpinner: ProgressBar
    private lateinit var hudContainer: LinearLayout
    private lateinit var titleTextView: TextView
    private lateinit var badgeTextView: TextView
    private lateinit var timeTextView: TextView
    private lateinit var seekProgressBar: ProgressBar
    private lateinit var playPauseButton: Button
    private lateinit var audioSubTrackButton: Button
    private lateinit var trackOverlayContainer: FrameLayout
    private lateinit var trackListLinear: LinearLayout
    private lateinit var osdFeedbackTextView: TextView

    private var keepScreenOnActive: Boolean = false
    private var isActivityResumed: Boolean = false
    private var userChangedTextTrackManually: Boolean = false
    private var pendingAudioFocusLossOsd: Boolean = false
    private var waitingForNetworkReconnect: Boolean = false
    private var pendingBotStartAutoRetry: Boolean = false
    private var activeBotStartDialog: AlertDialog? = null
    private var unregisterNetworkRestoredListener: (() -> Unit)? = null

    // Stufe 1.1 Wohnzimmer-Luxus: Nachtmodus (Dialog-Boost), 24p AFR & Binge-Preload
    private var isTvDevice: Boolean = false
    private var selectedVideoResizeMode: Int = AspectRatioFrameLayout.RESIZE_MODE_FIT
    private var selectedPlaybackSpeed: Float = DEFAULT_PLAYBACK_SPEED
    private var pinchGestureConsumed: Boolean = false
    private var pinchCumulativeScale: Float = 1f
    private var touchSwipeActive: Boolean = false
    private var touchSwipeDisqualified: Boolean = false
    private var touchSwipeMode: TouchSwipeMode = TouchSwipeMode.NONE
    private var touchDownX: Float = 0f
    private var touchDownY: Float = 0f
    private var touchSwipeOriginY: Float = 0f
    private var touchSwipeStartBrightness: Float = 0.5f
    private var touchSwipeStartVolume: Int = 0
    private var touchSwipeMaxVolume: Int = 0
    private var touchSwipeLastAppliedVolume: Int = -1
    private var nightModeEnabled: Boolean = false
    private var afr24pEnabled: Boolean = false
    private var bingePreloadEnabled: Boolean = true
    private var activeAudioSessionId: Int = 0
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var dynamicsProcessing: Any? = null
    private var lastAppliedFrameRateHz: Float = 0f
    private var nextEpisodeLookupDone: Boolean = false
    private var bingeDismissedForEpisode: Boolean = false
    @Volatile
    private var preparedNextEpisodePayloadJson: String? = null
    @Volatile
    private var preparedNextEpisodeLabel: String = ""
    private var bingeCountdownSec: Int = BluetoothAudioDelayProcessor.BINGE_COUNTDOWN_SECONDS
    private var bingeCountdownActive: Boolean = false
    private lateinit var bingeBannerContainer: LinearLayout
    private lateinit var bingeBannerTitle: TextView
    private lateinit var bingePlayNowBtn: Button
    private val bingeCountdownRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed || !bingeCountdownActive || bingeDismissedForEpisode) return
            if (bingeCountdownSec <= 0) {
                startPreparedNextEpisode()
                return
            }
            if (::bingeBannerTitle.isInitialized) {
                bingeBannerTitle.text = "⏭️ $preparedNextEpisodeLabel startet in ${bingeCountdownSec} s"
            }
            bingeCountdownSec--
            mainHandler.postDelayed(this, 1_000L)
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeGamepadDirectionKey: Int = KeyEvent.KEYCODE_UNKNOWN
    private var activeGamepadDirectionRepeatCount: Int = 0
    private var activeGamepadTriggerDeltaMs: Long = 0L
    private val gamepadDirectionRepeatRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed || activeGamepadDirectionKey == KeyEvent.KEYCODE_UNKNOWN) return
            activeGamepadDirectionRepeatCount++
            dispatchSyntheticGamepadKey(activeGamepadDirectionKey, activeGamepadDirectionRepeatCount)
            mainHandler.postDelayed(this, GAMEPAD_AXIS_REPEAT_INTERVAL_MS)
        }
    }
    private val gamepadTriggerRepeatRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed || activeGamepadTriggerDeltaMs == 0L || isTrackOverlayVisible()) {
                stopGamepadTriggerSeekRepeat()
                return
            }
            val delta = activeGamepadTriggerDeltaMs
            triggerDebouncedScrub(
                direction = if (delta > 0L) +1 else -1,
                customStepMs = kotlin.math.abs(delta)
            )
            mainHandler.postDelayed(this, GAMEPAD_TRIGGER_REPEAT_INTERVAL_MS)
        }
    }
    private val progressIoExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "tp-player-progress-io").apply { isDaemon = true }
    }
    @Volatile
    private var cachedUserHash: String? = null

    // Commit debounced D-Pad seek after 350 ms of D-Pad quiet time (prevents TDLib seek storms!)
    private val commitDebouncedSeekRunnable = Runnable {
        val player = exoPlayer ?: return@Runnable
        val targetMs = scrubbedTargetPositionMs.coerceAtLeast(0L)
        isScrubbingDebounceActive = false
        consecutiveScrubSteps = 0
        player.seekTo(targetMs)
        currentPositionMs = targetMs
        updateHudTimeAndProgress()
        scheduleHudAutoHide()
    }

    // Periodic 5-second local progress tracker + HUD clock updater
    private val periodicProgressTickRunnable = object : Runnable {
        override fun run() {
        val player = exoPlayer
            if (player != null) {
                if (!isScrubbingDebounceActive) {
                    currentPositionMs = player.currentPosition.coerceAtLeast(0L)
                }
                val dur = player.duration
                if (dur != C.TIME_UNSET && dur > 0L) {
                    currentDurationMs = dur
                }
                updateHudTimeAndProgress()

                // Capture position on mainHandler, execute SQLCipher write on dedicated single-thread IO executor
                if (player.playbackState == Player.STATE_READY && player.playWhenReady) {
                    saveProgressLocallyAsync()
                    checkAndTriggerBingePreloadIfReady()
                }
            }
            mainHandler.postDelayed(this, PROGRESS_LOCAL_SAVE_INTERVAL_MS)
        }
    }

    private val hudUpdateRunnable = object : Runnable {
        override fun run() {
        val player = exoPlayer
            if (player != null && hudContainer.visibility == View.VISIBLE) {
                if (!isScrubbingDebounceActive) {
                    currentPositionMs = player.currentPosition.coerceAtLeast(0L)
                }
                val dur = player.duration
                if (dur != C.TIME_UNSET && dur > 0L) {
                    currentDurationMs = dur
                }
                updateHudTimeAndProgress()
                mainHandler.postDelayed(this, 1_000L)
            }
        }
    }

    private val hideHudRunnable = Runnable {
        if (trackOverlayContainer.visibility != View.VISIBLE) {
            hudContainer.visibility = View.GONE
            mainHandler.removeCallbacks(hudUpdateRunnable)
        }
    }

    private val hideOsdFeedbackRunnable = Runnable {
        if (::osdFeedbackTextView.isInitialized && osdFeedbackTextView.visibility == View.VISIBLE) {
            osdFeedbackTextView.animate()
                .alpha(0f)
                .setDuration(220L)
                .withEndAction {
                    if (::osdFeedbackTextView.isInitialized) {
                        osdFeedbackTextView.visibility = View.GONE
                        osdFeedbackTextView.alpha = 1f
                    }
                }
                .start()
        }
    }

    private val retryAfterNetworkReconnectRunnable = Runnable {
        if (isFinishing || isDestroyed) return@Runnable
        if (!waitingForNetworkReconnect) return@Runnable
        waitingForNetworkReconnect = false
        shouldPlayWhenReady = true
        Toast.makeText(
            this@PlayerActivity,
            "Netzwerk wiederhergestellt – Wiedergabe wird fortgesetzt…",
            Toast.LENGTH_SHORT
        ).show()
        releaseMediaSessionAndPlayerInOnStop()
        initializeExoPlayerAndMediaSession()
    }

    // =========================================================================
    // 1. Lifecycle: `onCreate`, `onStart`, `onStop` (Immediate Decoder Release!) & `onDestroy`
    // =========================================================================

    private var playbackSessionToken: String? = null
    private var recreatedAfterProcessKill: Boolean = false

    private val payloadBridgeConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val token = playbackSessionToken
            if (service == null || token.isNullOrBlank()) {
                unbindPayloadBridgeSafely()
                finish()
                return
            }
            // Read the one-time anonymous pipe off the main thread so IPC never stalls the UI
            Thread({
                var payloadBytes: ByteArray? = null
                try {
                    if (activityDestroyed) return@Thread
                    payloadBytes = PlaybackSessionBridgeService.fetchPayloadViaPipe(service, token)
                    val rawPayload = payloadBytes?.toString(Charsets.UTF_8)?.trim().orEmpty()
                    if (activityDestroyed) return@Thread
                    val tdlibReady = if (rawPayload.isNotEmpty()) {
                        kotlinx.coroutines.runBlocking {
                            tdLibManager.ensureStartedAndAwaitReady(
                                serverUrl = ServerConfigStore.getActiveUrl(this@PlayerActivity),
                                timeoutMs = 10_000L
                            )
                        }
                    } else {
                        false
                    }
                    if (activityDestroyed) {
                        // Activity finished while TDLib was booting: immediately release exclusive tdlib_db lock
                        try {
                            kotlinx.coroutines.runBlocking {
                                var released = tdLibManager.suspendForProcessHandover(timeoutMs = 3_500L)
                                if (!released) {
                                    released = tdLibManager.suspendForProcessHandover(timeoutMs = 4_000L)
                                }
                                if (!released) {
                                    android.util.Log.w("TelePortPlayer", "TDLib handover release timed out after boot abort")
                                }
                            }
                        } catch (_e: Exception) {}
                        return@Thread
                    }
                    mainHandler.post {
                        unbindPayloadBridgeSafely()
                        if (isFinishing || isDestroyed) return@post
                        val parsedResume = if (rawPayload.isNotEmpty() && tdlibReady) {
                            parsePlayPayloadJson(rawPayload)
                        } else {
                            null
                        }
                        if (parsedResume == null) {
                            setPlayerActiveLock(false)
                            Toast.makeText(
                                this@PlayerActivity,
                                when {
                                    !tdlibReady && rawPayload.isNotEmpty() ->
                                        "TDLib konnte im isolierten Player-Prozess nicht gestartet werden."
                                    recreatedAfterProcessKill ->
                                        "Wiedergabe wurde vom System beendet – bitte erneut starten."
                                    else ->
                                        "Ungültiges oder abgelaufenes Stream-Manifest für PlayerActivity."
                                },
                                Toast.LENGTH_LONG
                            ).show()
                            finish()
                            return@post
                        }

                        val finishResumeAndStart: (Int) -> Unit = { localSavedSec ->
                            if (!isFinishing && !isDestroyed) {
                                val startSec = if (parsedResume.forceStartFromBeginning) {
                                    0
                                } else {
                                    maxOf(parsedResume.explicitResumeSec, localSavedSec)
                                }
                                currentPositionMs = savedInstancePositionOverrideMs ?: (startSec.toLong() * 1_000L)
                                savedInstancePlayWhenReadyOverride?.let { shouldPlayWhenReady = it }
                                payloadLoadedFromBridge = true
                                if (activityStarted && exoPlayer == null) {
                                    startPlaybackSessionIfReady()
                                }
                            }
                        }

                        // Resolve local SQLCipher watch_progress asynchronously on progressIoExecutor before starting playback
                        val needLocalDbLookup = savedInstancePositionOverrideMs == null &&
                            !parsedResume.forceStartFromBeginning &&
                            parsedResume.mediaId.isNotEmpty() &&
                            !progressIoExecutor.isShutdown
                        if (needLocalDbLookup) {
                            try {
                                progressIoExecutor.execute {
                                    val localSavedSec = try {
                                        val userHash = keystoreVault.getUserHash().orEmpty().ifEmpty { "local_unpaired" }
                                        cachedUserHash = userHash
                                        catalogDb.getWatchProgressPositionSec(
                                            userHash = userHash,
                                            profileId = parsedResume.profileId,
                                            mediaId = parsedResume.mediaId,
                                            season = parsedResume.season,
                                            episode = parsedResume.episode
                                        )
                                    } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                                        // Do not poison cachedUserHash while Fire TV clock awaits NTP sync
                                        0
                                    } catch (_e: Exception) {
                                        0
                                    }
                                    mainHandler.post {
                                        finishResumeAndStart(localSavedSec)
                                    }
                                }
                            } catch (_e: Exception) {
                                finishResumeAndStart(0)
                            }
                        } else {
                            finishResumeAndStart(0)
                        }
                    }
                } catch (_e: Exception) {
                    mainHandler.post {
                        unbindPayloadBridgeSafely()
                        if (!isFinishing && !isDestroyed) {
                            setPlayerActiveLock(false)
                            Toast.makeText(
                                this@PlayerActivity,
                                "Sichere Schlüsselübergabe zum Player fehlgeschlagen.",
                                Toast.LENGTH_LONG
                            ).show()
                            finish()
                        }
                    }
                } finally {
                    payloadBytes?.let { java.util.Arrays.fill(it, 0.toByte()) }
                }
            }, "tp-player-ipc-fetch").start()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            isBoundToPayloadBridge = false
        }

        override fun onBindingDied(name: ComponentName?) {
            mainHandler.post {
                unbindPayloadBridgeSafely()
                if (!payloadLoadedFromBridge && !isFinishing && !isDestroyed) {
                    setPlayerActiveLock(false)
                    Toast.makeText(
                        this@PlayerActivity,
                        "Wiedergabe-Service wurde vom System beendet – bitte erneut starten.",
                        Toast.LENGTH_LONG
                    ).show()
                    finish()
                }
            }
        }

        override fun onNullBinding(name: ComponentName?) {
            mainHandler.post {
                unbindPayloadBridgeSafely()
                if (!payloadLoadedFromBridge && !isFinishing && !isDestroyed) {
                    setPlayerActiveLock(false)
                    Toast.makeText(
                        this@PlayerActivity,
                        "IPC-Verbindung zum Playback-Service abgelehnt.",
                        Toast.LENGTH_LONG
                    ).show()
                    finish()
                }
            }
        }
    }

    private fun unbindPayloadBridgeSafely() {
        if (!isBoundToPayloadBridge) return
        isBoundToPayloadBridge = false
        try {
            unbindService(payloadBridgeConnection)
        } catch (_e: Exception) {}
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val app = TelePortApplication.from(this)
        tdLibManager = app.tdLibManager
        authClient = app.authClient
        keystoreVault = app.keystoreVault
        catalogDb = app.catalogDb

        configureFullscreenWindow()
        audioDelayProcessor = BluetoothAudioDelayProcessor(BluetoothAudioDelayProcessor.loadAudioOffsetMs(this))
        subtitleOffsetMs = BluetoothAudioDelayProcessor.loadSubtitleOffsetMs(this)
        nightModeEnabled = BluetoothAudioDelayProcessor.loadNightModeEnabled(this)
        afr24pEnabled = BluetoothAudioDelayProcessor.loadAfr24pEnabled(this)
        bingePreloadEnabled = BluetoothAudioDelayProcessor.loadBingePreloadEnabled(this)
        hdrCodecReport = inspectDisplayHdrAndCodecCapabilities()
        buildSurfaceAndOverlayUi()
        registerHardwarePauseReceiver()

        if (savedInstanceState != null) {
            savedInstancePositionOverrideMs = savedInstanceState.getLong("saved_position_ms", 0L)
            savedInstancePlayWhenReadyOverride = savedInstanceState.getBoolean("saved_play_when_ready", true)
        }

        playbackSessionToken = intent?.getStringExtra(MainActivity.EXTRA_PLAYBACK_SESSION_HANDLE)
        val token = playbackSessionToken?.trim().orEmpty()
        if (token.isEmpty()) {
            finish()
            return
        }

        // In-process handover across OEM Activity recreation (e.g., HyperOS multi-window/DPI change)
        val handover = consumeConfigHandover(token)
        if (handover != null) {
            mediaId = handover.mediaId
            profileId = handover.profileId
            seasonNumber = handover.seasonNumber
            episodeNumber = handover.episodeNumber
            mediaTitle = handover.mediaTitle
            episodeTitle = handover.episodeTitle
            preferredSourceId = handover.preferredSourceId
            trickplaySpriteUri = handover.trickplaySpriteUri
            sourcesList = handover.sourcesList
            selectedSource = handover.selectedSource
            failedSourceIds.clear()
            failedSourceIds.addAll(handover.failedSourceIds)
            currentPositionMs = savedInstancePositionOverrideMs ?: handover.currentPositionMs
            currentDurationMs = handover.currentDurationMs
            shouldPlayWhenReady = savedInstancePlayWhenReadyOverride ?: handover.shouldPlayWhenReady
            lastSyncedPositionSec = handover.lastSyncedPositionSec
            userChangedTextTrackManually = handover.userChangedTextTrackManually
            selectedVideoResizeMode = sanitizeVideoResizeMode(handover.selectedVideoResizeMode)
            selectedPlaybackSpeed = sanitizePlaybackSpeed(handover.selectedPlaybackSpeed)
            if (::aspectRatioFrameLayout.isInitialized) {
                aspectRatioFrameLayout.resizeMode = selectedVideoResizeMode
            }
            payloadLoadedFromBridge = true
            updateTitleAndBadgesUi()
            preloadOptionalRgb565TrickplayBitmap(trickplaySpriteUri)
            return
        }

        if (savedInstanceState != null) {
            // Process was killed by the OEM while in background: one-time pipe token is no longer valid
            recreatedAfterProcessKill = true
        }

        // Bind to the non-exported main-process Bound Service to fetch the one-time payload over an anonymous pipe
        val bridgeIntent = Intent(this, PlaybackSessionBridgeService::class.java)
        val bound = try {
            bindService(bridgeIntent, payloadBridgeConnection, Context.BIND_AUTO_CREATE)
        } catch (_e: Exception) {
            false
        }
        if (!bound) {
            setPlayerActiveLock(false)
            Toast.makeText(this, "IPC-Verbindung zum Playback-Service fehlgeschlagen.", Toast.LENGTH_LONG).show()
            finish()
            return
        }
        isBoundToPayloadBridge = true
        bufferingSpinner.visibility = View.VISIBLE
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // Never persist one-time playback session tokens into savedInstanceState Bundle
        outState.putLong("saved_position_ms", currentPositionMs)
        outState.putBoolean("saved_play_when_ready", shouldPlayWhenReady)
    }

    private fun setPlayerActiveLock(active: Boolean) {
        try {
            val lockFile = File(applicationContext.noBackupFilesDir, AccountKeepAliveWorker.PLAYER_LOCK_FILENAME)
            if (active) {
                lockFile.parentFile?.mkdirs()
                lockFile.writeText(System.currentTimeMillis().toString(), Charsets.UTF_8)
            } else {
                lockFile.delete()
            }
        } catch (_e: Exception) {
        }
    }

    override fun onStart() {
        super.onStart()
        activityStarted = true
        setPlayerActiveLock(true)
        if (isFinishing || !payloadLoadedFromBridge || selectedSource == null) return
        startPlaybackSessionIfReady()
    }

    override fun onResume() {
        super.onResume()
        isActivityResumed = true
        configureFullscreenWindow()
        updateScreenSaverProtectionFlag()
        if (pendingBotStartAutoRetry && !isFinishing && !isDestroyed && selectedSource != null) {
            pendingBotStartAutoRetry = false
            activeBotStartDialog?.dismiss()
            activeBotStartDialog = null
            SlabDataSource.armBotStartedProbe()
            shouldPlayWhenReady = true
            releaseMediaSessionAndPlayerInOnStop()
            initializeExoPlayerAndMediaSession()
        }
    }

    override fun onPause() {
        isActivityResumed = false
        stopGamepadAnalogRepeats()
        resetTouchGestureState()
        applyKeepScreenOnFlag(false)
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) {
            stopGamepadAnalogRepeats()
            resetTouchGestureState()
        }
    }

    private fun startPlaybackSessionIfReady() {
        if (isFinishing || isDestroyed || selectedSource == null) return
        unregisterNetworkRestoredListener?.invoke()
        unregisterNetworkRestoredListener = tdLibManager.registerNetworkRestoredListener {
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                if (waitingForNetworkReconnect) {
                    mainHandler.removeCallbacks(retryAfterNetworkReconnectRunnable)
                    retryAfterNetworkReconnectRunnable.run()
                }
            }
        }
        initializeExoPlayerAndMediaSession()
        mainHandler.removeCallbacks(periodicProgressTickRunnable)
        mainHandler.postDelayed(periodicProgressTickRunnable, PROGRESS_LOCAL_SAVE_INTERVAL_MS)
    }

    /**
     * Mandatory Fire TV 4K Hardware Decoder Protection & Zero-Loss Progress Sync (Step 3.5 Rule 2):
     * - Executes **inside `onStop()`** (never deferred to `onDestroy()`!):
     *   1. Reads the latest playback position before releasing the player.
     *   2. Writes progress **synchronously (<2 ms)** to local SQLite (`catalogDb.saveWatchProgressFast`).
     *   3. Enqueues the E2E-encrypted `POST /api/user/progress` upload (OCC + LWW-Merge on `409`)
     *      via a `OneTimeWorkRequest` in **`WorkManager`** (never `lifecycleScope`!).
     *   4. Clears `FLAG_KEEP_SCREEN_ON`.
     *   5. Calls **`player.clearVideoSurface()`** and **`player.release()`** immediately so the Fire TV's
     *      single 4K hardware decoder slot is freed on app switch / Home button press.
     */
    override fun onStop() {
        activityStarted = false
        isActivityResumed = false
        pendingAudioFocusLossOsd = false
        waitingForNetworkReconnect = false
        mainHandler.removeCallbacks(retryAfterNetworkReconnectRunnable)
        unregisterNetworkRestoredListener?.invoke()
        unregisterNetworkRestoredListener = null
        mainHandler.removeCallbacks(periodicProgressTickRunnable)
        mainHandler.removeCallbacks(hudUpdateRunnable)
        mainHandler.removeCallbacks(hideHudRunnable)
        mainHandler.removeCallbacks(hideOsdFeedbackRunnable)
        mainHandler.removeCallbacks(commitDebouncedSeekRunnable)
        stopGamepadAnalogRepeats()
        resetTouchGestureState()
        if (::osdFeedbackTextView.isInitialized) {
            osdFeedbackTextView.animate().cancel()
            osdFeedbackTextView.visibility = View.GONE
        }

        exoPlayer?.let { player ->
            currentPositionMs = if (isScrubbingDebounceActive) {
                scrubbedTargetPositionMs.coerceAtLeast(0L)
            } else {
                player.currentPosition.coerceAtLeast(0L)
            }
            val dur = player.duration
            if (dur != C.TIME_UNSET && dur > 0L) {
                currentDurationMs = dur
            }
            shouldPlayWhenReady = player.playWhenReady
        }
        isScrubbingDebounceActive = false

        // 1. Flush final watch progress on dedicated single-thread IO executor + 2. WorkManager E2E upload
        persistProgressAndDispatchWorkManager(awaitFlush = true)

        // 3. Clear screen-saver lock immediately
        applyKeepScreenOnFlag(false)

        // 4. Release MediaSession and free the hardware video decoder slot immediately in onStop()!
        releaseMediaSessionAndPlayerInOnStop()
        setPlayerActiveLock(false)

        super.onStop()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Re-apply immersive fullscreen flags without destroying the active ExoPlayer / MediaSession stream
        configureFullscreenWindow()
        updateScreenSaverProtectionFlag()
    }

    private fun registerHardwarePauseReceiver() {
        if (hardwarePauseReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(AudioManager.ACTION_HDMI_AUDIO_PLUG)
            addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            addAction(PlaybackSessionBridgeService.ACTION_DEVICE_REVOKED)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(hardwarePauseReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(hardwarePauseReceiver, filter)
            }
            hardwarePauseReceiverRegistered = true
        } catch (_e: Exception) {
        }
    }

    override fun onDestroy() {
        activityDestroyed = true
        isActivityResumed = false
        stopGamepadAnalogRepeats()
        applyKeepScreenOnFlag(false)
        mainHandler.removeCallbacks(hideOsdFeedbackRunnable)
        // Safety guard in case onDestroy() is reached without a paired onStart()/onStop()
        if (hardwarePauseReceiverRegistered) {
            try {
                unregisterReceiver(hardwarePauseReceiver)
            } catch (_e: Exception) {
            }
            hardwarePauseReceiverRegistered = false
        }
        if (::trickplayPreviewImage.isInitialized) {
            trickplayPreviewImage.setImageDrawable(null)
            trickplayPreviewImage.visibility = View.GONE
        }
        trickplaySpriteBitmap?.let { bmp ->
            trickplaySpriteBitmap = null
            if (!bmp.isRecycled) {
                try { bmp.recycle() } catch (_e: Exception) {}
            }
        }
        unbindPayloadBridgeSafely()
        releaseMediaSessionAndPlayerInOnStop()
        if (!progressIoExecutor.isShutdown) {
            progressIoExecutor.shutdown()
            try {
                progressIoExecutor.awaitTermination(PROGRESS_FLUSH_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            } catch (_e: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        val token = playbackSessionToken?.trim().orEmpty()
        val keepForConfigChange = isChangingConfigurations && payloadLoadedFromBridge && token.isNotEmpty() && sourcesList.isNotEmpty()
        if (keepForConfigChange) {
            storeConfigHandover(
                RetainedConfigHandover(
                    token = token,
                    createdAtMs = System.currentTimeMillis(),
                    mediaId = mediaId,
                    profileId = profileId,
                    seasonNumber = seasonNumber,
                    episodeNumber = episodeNumber,
                    mediaTitle = mediaTitle,
                    episodeTitle = episodeTitle,
                    preferredSourceId = preferredSourceId,
                    trickplaySpriteUri = trickplaySpriteUri,
                    sourcesList = sourcesList,
                    selectedSource = selectedSource,
                    failedSourceIds = failedSourceIds.toSet(),
                    currentPositionMs = currentPositionMs,
                    currentDurationMs = currentDurationMs,
                    shouldPlayWhenReady = shouldPlayWhenReady,
                    lastSyncedPositionSec = lastSyncedPositionSec,
                    userChangedTextTrackManually = userChangedTextTrackManually,
                    selectedVideoResizeMode = selectedVideoResizeMode,
                    selectedPlaybackSpeed = selectedPlaybackSpeed
                )
            )
            sourcesList = emptyList()
            selectedSource = null
            super.onDestroy()
            return
        }

        setPlayerActiveLock(false)
        zeroizeCandidates(sourcesList)
        sourcesList = emptyList()
        selectedSource = null
        // Release `:player`'s exclusive TDLib lock on `noBackupFilesDir/tdlib_db` before returning to main process
        Thread({
            try {
                kotlinx.coroutines.runBlocking {
                    var released = tdLibManager.suspendForProcessHandover(timeoutMs = 3_500L)
                    if (!released) {
                        released = tdLibManager.suspendForProcessHandover(timeoutMs = 4_000L)
                    }
                    if (!released) {
                        android.util.Log.w("TelePortPlayer", "TDLib handover release timed out in onDestroy")
                    }
                }
            } catch (_e: Exception) {}
        }, "tp-player-tdlib-close").start()
        super.onDestroy()
    }

    // =========================================================================
    // 2. Payload Parsing & Initial Resume Position Resolution
    // =========================================================================

    private fun parseSingleCandidate(
        srcObj: JSONObject,
        rootSchemaVersion: Int
    ): PlayableSourceCandidate? {
        val streamEnc = srcObj.optString("stream_enc", "").trim()
        // Contract V1.4-Final §2.2 / §3.1: schema_version == 2 MUST strictly bind SlabDataSource (never downgrade to LegacyV1)
        if (rootSchemaVersion >= 2 || streamEnc == SlabDataSource.STREAM_ENC_AES_256_CTR_V2) {
            return PlayableSourceCandidate.SlabV2(SlabDataSource.parseSingleSourceObject(srcObj))
        }
        return PlayableSourceCandidate.LegacyV1(AesCtrMultiChunkDataSource.parseSingleSourceObject(srcObj))
    }

    private fun parsePlayPayloadJson(rawJson: String): ParsedResumeSpec? {
        if (rawJson.isEmpty() || !rawJson.startsWith("{")) return null
        return try {
            val root = JSONObject(rawJson)
            val rootSchemaVersion = root.optInt("schema_version", 1)
            mediaId = root.optString("media_id", "").trim()
            profileId = root.optString("profile_id", "default").trim().ifEmpty { "default" }
            seasonNumber = root.optInt("season", 0).coerceAtLeast(0)
            episodeNumber = root.optInt("episode", 0).coerceAtLeast(0)
            mediaTitle = root.optString("title", "").trim().ifEmpty {
                mediaId.ifEmpty { "TelePort Stream" }
            }
            episodeTitle = root.optString("episode_title", "").trim()
            preferredSourceId = root.optString("preferred_source_id", "").trim().ifEmpty {
                root.optJSONObject("source")?.optString("source_id", "")?.trim()?.ifEmpty { null }
            }
            val rawTrickplay = root.optString("trickplay_sprite_uri", "").trim().ifEmpty {
                root.optJSONObject("source")?.optString("trickplay_sprite_uri", "")?.trim().orEmpty()
            }
            trickplaySpriteUri = if (rawTrickplay.startsWith("https://", ignoreCase = true)) rawTrickplay else null
            preloadOptionalRgb565TrickplayBitmap(trickplaySpriteUri)

            val parsedSources = ArrayList<PlayableSourceCandidate>()
            val sourcesArr = root.optJSONArray("sources")
            if (sourcesArr != null && sourcesArr.length() > 0) {
                for (i in 0 until sourcesArr.length()) {
                    val srcObj = sourcesArr.optJSONObject(i) ?: continue
                    try {
                        parseSingleCandidate(srcObj, rootSchemaVersion)?.let { parsedSources.add(it) }
                    } catch (_skipErr: Exception) {
                        // Skip malformed source entry; if all fail, parsedSources will be empty
                    }
                }
            }
            if (parsedSources.isEmpty()) {
                val singleObj = root.optJSONObject("source")
                if (singleObj != null) {
                    parseSingleCandidate(singleObj, rootSchemaVersion)?.let { parsedSources.add(it) }
                }
            }
            if (parsedSources.isEmpty()) return null

            sourcesList = filterOrOrderSourcesForDisplayHdr(parsedSources)
            selectedSource = selectPreferredCandidate(sourcesList, preferredSourceId)

            val forceStartFromBeginning = root.optBoolean("start_from_beginning", false)
            val explicitResumeSec = if (forceStartFromBeginning) {
                0
            } else {
                root.optInt("resume_position_sec", 0).coerceAtLeast(0)
            }
            currentPositionMs = explicitResumeSec.toLong() * 1_000L

            updateTitleAndBadgesUi()
            ParsedResumeSpec(
                mediaId = mediaId,
                profileId = profileId,
                season = seasonNumber,
                episode = episodeNumber,
                forceStartFromBeginning = forceStartFromBeginning,
                explicitResumeSec = explicitResumeSec
            )
        } catch (_e: Exception) {
            null
        }
    }

    private fun selectPreferredCandidate(
        orderedCandidates: List<PlayableSourceCandidate>,
        requestedSourceId: String?
    ): PlayableSourceCandidate? {
        if (orderedCandidates.isEmpty()) return null
        val hasSlabV2 = orderedCandidates.any { it is PlayableSourceCandidate.SlabV2 }
        if (!requestedSourceId.isNullOrBlank()) {
            val exact = orderedCandidates.firstOrNull { it.sourceId == requestedSourceId }
            // Strictly prioritize Slab V2 (`aes-256-ctr-v2`) over legacy/unencrypted fallbacks
            if (exact != null && (!hasSlabV2 || exact is PlayableSourceCandidate.SlabV2)) {
                return exact
            }
        }
        return orderedCandidates.first()
    }

    /**
     * Ranks `aes-256-ctr-v2` (Slab V2) strictly ahead of legacy `aes-256-ctr` and passthrough sources,
     * then prefers HDR profiles supported by the connected TV display & hardware codecs.
     */
    private fun filterOrOrderSourcesForDisplayHdr(
        candidates: List<PlayableSourceCandidate>
    ): List<PlayableSourceCandidate> {
        if (candidates.size <= 1) return candidates
        return candidates.sortedWith(
            compareByDescending<PlayableSourceCandidate> { it.securityRank }
                .thenByDescending { src ->
                    val hdrTag = src.hdr.uppercase(Locale.ROOT)
                    when {
                        hdrTag.isEmpty() || hdrTag == "SDR" -> true
                        hdrTag.contains("DV") || hdrTag.contains("DOLBY") -> hdrCodecReport.supportsDolbyVision
                        hdrTag.contains("HDR10+") -> hdrCodecReport.supportsHdr10Plus || hdrCodecReport.supportsHdr10
                        hdrTag.contains("HLG") -> hdrCodecReport.supportsHlg
                        hdrTag.contains("HDR") -> hdrCodecReport.supportsHdr10 && hdrCodecReport.hasHardwareHevc10Bit
                        else -> true
                    }
                }
        )
    }

    // =========================================================================
    // 3. ExoPlayer, Jellyfin FFmpeg Renderer, Hard-Capped LoadControl & MediaSession Setup
    // =========================================================================

    private fun initializeExoPlayerAndMediaSession() {
        if (exoPlayer != null) return
        val source = selectedSource ?: return

        // 1. Tiered hard-capped DefaultLoadControl for Fire TV / Android TV low-RAM safety:
        //    - <=1.25 GB RAM or isLowRamDevice -> 20 MB / 8-12s buffer (prevents LMK kills on 1-GB sticks)
        //    - <=1.75 GB RAM or memoryClass<=128 -> 32 MB / 10-15s buffer (1.5-GB Fire TV 4K sticks)
        //    - >1.75 GB RAM -> 64 MB / 10-20s buffer
        //    prioritizeTimeOverSizeThresholds = false strictly enforces targetBufferBytes!
        val activityManager = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        val totalMemBytes = try {
            activityManager?.getMemoryInfo(memInfo)
            memInfo.totalMem
        } catch (_e: Exception) {
            0L
        }
        val memClassMb = activityManager?.memoryClass ?: 128
        val isUltraLowRam = (activityManager?.isLowRamDevice == true) ||
            (totalMemBytes in 1L..(1280L * 1024L * 1024L))
        val isLowRam = isUltraLowRam ||
            (totalMemBytes in 1L..(1750L * 1024L * 1024L)) ||
            memClassMb <= 128
        val targetBufferBytes = when {
            isUltraLowRam -> LOW_RAM_TARGET_BUFFER_BYTES
            isLowRam -> MID_LOW_RAM_TARGET_BUFFER_BYTES
            else -> STANDARD_TARGET_BUFFER_BYTES
        }
        val effectiveMinBufferMs = if (isUltraLowRam) LOW_RAM_MIN_BUFFER_MS else MIN_BUFFER_MS
        val effectiveMaxBufferMs = when {
            isUltraLowRam -> LOW_RAM_MAX_BUFFER_MS
            isLowRam -> MID_LOW_RAM_MAX_BUFFER_MS
            else -> MAX_BUFFER_MS
        }

        val loadControl = DefaultLoadControl.Builder()
            .setTargetBufferBytes(targetBufferBytes)
            .setBufferDurationsMs(
                /* minBufferMs = */ effectiveMinBufferMs,
                /* maxBufferMs = */ effectiveMaxBufferMs,
                /* bufferForPlaybackMs = */ BUFFER_FOR_PLAYBACK_MS,
                /* bufferForPlaybackAfterRebufferMs = */ BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS
            )
            .setPrioritizeTimeOverSizeThresholds(false)
            .build()

        // 2. Mandatory DefaultRenderersFactory with EXTENSION_RENDERER_MODE_ON & Decoder Fallback (Rule 1)
        //    Media3 1.9.4's default AudioSink automatically manages HDMI passthrough via AudioCapabilitiesReceiver
        //    with automatic Jellyfin FFmpeg PCM fallback (Rule 3)
        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(arrayOf(audioDelayProcessor))
                    .build()
            }
        }
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true)

        // 3. DefaultTrackSelector with automatic German preference ("de", "deu", "ger") for audio.
        //    Do NOT set global preferred text languages here; forced/fallback German subtitles are
        //    controlled explicitly in ensureGermanAudioAndForcedSubtitlesSelected().
        val selector = DefaultTrackSelector(this).apply {
            val paramsBuilder = buildUponParameters()
            paramsBuilder.setPreferredAudioLanguages(*PREFERRED_GERMAN_LANGUAGES)
            paramsBuilder.setSelectUndeterminedTextLanguage(false)
            paramsBuilder.setIgnoredTextSelectionFlags(0)
            // If display does not support HDR, cap or prefer SDR / compatible codecs automatically
            if (!hdrCodecReport.hasHardwareHevc10Bit && !hdrCodecReport.isHdrDisplayCapable) {
                paramsBuilder.setExceedRendererCapabilitiesIfNecessary(false)
            }
            setParameters(paramsBuilder.build())
        }
        trackSelector = selector

        // 4. Bind SlabDataSource.Factory for schema_version == 2 / aes-256-ctr-v2, else legacy V1 DataSource
        val mediaSourceFactory: DefaultMediaSourceFactory
        val streamUri: Uri
        when (source) {
            is PlayableSourceCandidate.SlabV2 -> {
                val slabFactory = SlabDataSource.Factory(
                    context = this,
                    tdLibManager = tdLibManager,
                    authClient = authClient,
                    source = source.manifest
                )
                activeSlabDataSourceFactory = slabFactory
                activeLegacyDataSourceFactory = null
                mediaSourceFactory = DefaultMediaSourceFactory(
                    slabFactory,
                    DefaultExtractorsFactory()
                )
                streamUri = Uri.parse("teleport-slab://${source.manifest.sourceId}")
            }
            is PlayableSourceCandidate.LegacyV1 -> {
                val slidingWindowBytes = when {
                    isUltraLowRam -> 8L * 1024L * 1024L
                    isLowRam -> 12L * 1024L * 1024L
                    else -> AesCtrMultiChunkDataSource.DEFAULT_SLIDING_WINDOW_BYTES
                }
                val legacyList = sourcesList.filterIsInstance<PlayableSourceCandidate.LegacyV1>().map { it.manifest }
                val dataSourceFactory = AesCtrMultiChunkDataSource.Factory(
                    tdLibManager = tdLibManager,
                    authClient = authClient,
                    sourcesList = legacyList,
                    preferredSourceId = source.sourceId,
                    slidingWindowBytes = slidingWindowBytes
                )
                activeLegacyDataSourceFactory = dataSourceFactory
                activeSlabDataSourceFactory = null
                mediaSourceFactory = DefaultMediaSourceFactory(
                    dataSourceFactory,
                    DefaultExtractorsFactory()
                )
                streamUri = Uri.parse(source.manifest.chunks.firstOrNull()?.uri ?: "tg://0/1")
            }
        }

        // 5. Explicit movie/media AudioAttributes with handleAudioFocus = true & setHandleAudioBecomingNoisy(true)
        val mediaAudioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()
        val player = ExoPlayer.Builder(this, renderersFactory)
            .setTrackSelector(selector)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .setAudioAttributes(mediaAudioAttributes, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setSeekBackIncrementMs(SEEK_STEP_MS)
            .setSeekForwardIncrementMs(SEEK_STEP_MS)
            .build()

        try {
            // Attach true SurfaceView (hardware overlay plane for 4K/HDR)
            player.setVideoSurfaceView(videoSurfaceView)
            player.addListener(playerEventListener)

            // 6. Build MediaItem passing source.origMimeType explicitly to setMimeType(...) (Rule 1)
            // Keep system-wide MediaSession metadata strictly neutral (never leak real movie/episode titles to Lockscreen/AVRCP/Launcher!)
            val normalizedMimeType = source.origMimeType.substringBefore(';').trim().ifBlank { "video/mp4" }
            val mediaItem = MediaItem.Builder()
                .setMediaId("teleport_media_stream")
                .setUri(streamUri)
                .setMimeType(normalizedMimeType)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle("TelePort")
                        .build()
                )
                .build()

            player.setMediaItem(mediaItem, currentPositionMs.coerceAtLeast(0L))
            player.setPlaybackSpeed(selectedPlaybackSpeed)
            player.playWhenReady = shouldPlayWhenReady
            player.prepare()
            exoPlayer = player
        } catch (t: Throwable) {
            try { player.removeListener(playerEventListener) } catch (_e: Exception) {}
            try {
                if (::videoSurfaceView.isInitialized) {
                    player.clearVideoSurfaceView(videoSurfaceView)
                }
            } catch (_e: Exception) {}
            try { player.clearVideoSurface() } catch (_e: Exception) {}
            try { player.release() } catch (_e: Exception) {}
            try { activeSlabDataSourceFactory?.releaseAll() } catch (_e: Exception) {}
            try { activeLegacyDataSourceFactory?.releaseAll() } catch (_e: Exception) {}
            activeSlabDataSourceFactory = null
            activeLegacyDataSourceFactory = null
            trackSelector = null
            throw t
        }

        // 7. Initialize Media3 MediaSession for Fire TV HDMI-CEC remotes & Bluetooth headset media keys (Rule 4)
        try {
            mediaSession = MediaSession.Builder(this, player)
                .setId("TelePortPlayerSession_${System.currentTimeMillis()}")
                .setCallback(object : MediaSession.Callback {})
                .build()
        } catch (_e: Exception) {
            mediaSession = null
        }

        updateScreenSaverProtectionFlag()
    }

    /**
     * Releases `MediaSession` and `ExoPlayer` **inside `onStop()`**, calling `player.clearVideoSurface()`
     * and `player.release()` immediately so the Fire TV 4K hardware decoder is never held in background.
     */
    private fun releaseMediaSessionAndPlayerInOnStop() {
        try {
            mediaSession?.release()
        } catch (_e: Exception) {
        } finally {
            mediaSession = null
        }

        mainHandler.removeCallbacks(bingeCountdownRunnable)
        bingeCountdownActive = false
        activeAudioSessionId = 0
        releaseNightModeAudioEffect()
        resetSurfaceFrameRateIfApplied()
        val player = exoPlayer
        if (player != null) {
            exoPlayer = null
            try {
                player.removeListener(playerEventListener)
            } catch (_e: Exception) {}
            if (::videoSurfaceView.isInitialized) {
                try {
                    player.clearVideoSurfaceView(videoSurfaceView)
                } catch (_e: Exception) {}
                try {
                    player.clearVideoSurface(videoSurfaceView.holder.surface)
                } catch (_e: Exception) {}
            }
            try {
                player.clearVideoSurface()
            } catch (_e: Exception) {}
            try {
                player.release()
            } catch (_e: Exception) {}
        }
        try {
            activeSlabDataSourceFactory?.releaseAll()
        } catch (_e: Exception) {}
        try {
            activeLegacyDataSourceFactory?.releaseAll()
        } catch (_e: Exception) {}
        trackSelector = null
        activeSlabDataSourceFactory = null
        activeLegacyDataSourceFactory = null
    }

    // =========================================================================
    // 4. Player Event Listener: Screen-Saver Protection, Subtitles, Pause-Sync & Forced Subs
    // =========================================================================

    private val playerEventListener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            bufferingSpinner.visibility = if (playbackState == Player.STATE_BUFFERING) {
                View.VISIBLE
            } else {
                View.GONE
            }
            updatePlayPauseButtonLabel()
            updateScreenSaverProtectionFlag()

            if (playbackState == Player.STATE_ENDED) {
                persistProgressAndDispatchWorkManager(awaitFlush = false)
                showHudOverlay(autoHide = false)
            } else if (playbackState == Player.STATE_READY) {
                val dur = exoPlayer?.duration ?: C.TIME_UNSET
                if (dur != C.TIME_UNSET && dur > 0L) {
                    currentDurationMs = dur
                }
                updateHudTimeAndProgress()
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            shouldPlayWhenReady = playWhenReady
            updatePlayPauseButtonLabel()
            updateScreenSaverProtectionFlag()

            val suppression = exoPlayer?.playbackSuppressionReason ?: Player.PLAYBACK_SUPPRESSION_REASON_NONE
            val lostAudioFocus = pendingAudioFocusLossOsd || isAudioFocusLossReason(playWhenReady, reason, suppression)
            pendingAudioFocusLossOsd = false

            if (!playWhenReady) {
                // On Pause: offloaded SQLCipher write + WorkManager E2E upload on dedicated IO executor
                persistProgressAndDispatchWorkManager(awaitFlush = false)
                showHudOverlay(autoHide = false)
                if (lostAudioFocus) {
                    val osdMsg = if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY) {
                        "Pausiert · Audioausgabe getrennt"
                    } else {
                        "Pausiert · Audio-Fokus"
                    }
                    showOsdFeedback(osdMsg)
                }
            } else {
                scheduleHudAutoHide()
            }
        }

        override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) {
            if (playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS) {
                // Cleanly pause on transient audio-focus loss (e.g. incoming call / voice assistant).
                // Calling player.pause() synchronously clears playbackSuppressionReason before
                // onPlayWhenReadyChanged(false, USER_REQUEST) fires, so preserve the OSD cue via flag.
                val player = exoPlayer
                if (player != null && player.playWhenReady) {
                    shouldPlayWhenReady = false
                    pendingAudioFocusLossOsd = true
                    player.pause()
                }
            }
            updateScreenSaverProtectionFlag()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            updateScreenSaverProtectionFlag()
            updatePlayPauseButtonLabel()
        }

        @Suppress("DEPRECATION")
        override fun onVideoSizeChanged(videoSize: VideoSize) {
            val aspectRatio = computeDisplayAspectRatio(
                width = videoSize.width,
                height = videoSize.height,
                pixelWidthHeightRatio = videoSize.pixelWidthHeightRatio,
                unappliedRotationDegrees = videoSize.unappliedRotationDegrees
            )
            if (aspectRatio != null) {
                aspectRatioFrameLayout.resizeMode = selectedVideoResizeMode
                aspectRatioFrameLayout.setAspectRatio(aspectRatio)
            }
        }

        override fun onCues(cueGroup: androidx.media3.common.text.CueGroup) {
            subtitleView.setCues(cueGroup.cues)
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            activeAudioSessionId = audioSessionId
            if (nightModeEnabled) {
                applyNightModeAudioEffect(audioSessionId)
            }
        }

        override fun onTracksChanged(tracks: Tracks) {
            ensureGermanAudioAndForcedSubtitlesSelected(tracks)
            maybeApply24pAfrFromTracks(tracks)
            updateTitleAndBadgesUi()
        }

        override fun onPlayerError(error: PlaybackException) {
            bufferingSpinner.visibility = View.GONE
            applyKeepScreenOnFlag(false)
            persistProgressAndDispatchWorkManager(awaitFlush = false)

            // 403 Forbidden: Bot-Chat wurde noch nicht mit /start geöffnet -> kein Quellen-Failover, sondern 1-Klick-Dialog!
            val botNotStarted = generateSequence<Throwable>(error) { it.cause }
                .filterIsInstance<BotChatNotStartedException>()
                .firstOrNull()
            if (botNotStarted != null) {
                showBotChatNotStartedDialog(botNotStarted)
                showHudOverlay(autoHide = false)
                return
            }

            // Netzwerktrennung: NICHT offline durch alle Ersatzquellen rotieren & sperren,
            // sondern Position merken und automatisch fortsetzen, sobald Netz/TDLib wieder verbunden ist!
            val isOfflineError = generateSequence<Throwable>(error) { it.cause }
                .any { it is NetworkOfflineException } || tdLibManager.isOfflineOrReconnecting()
            if (isOfflineError) {
                exoPlayer?.let { p ->
                    val pos = p.currentPosition
                    if (pos > 0L) currentPositionMs = pos
                }
                val alreadyWaiting = waitingForNetworkReconnect
                waitingForNetworkReconnect = true
                bufferingSpinner.visibility = View.VISIBLE
                if (!tdLibManager.isOfflineOrReconnecting()) {
                    // Race-Guard: Falls das Netz bereits kurz vor onPlayerError zurückkam,
                    // hat der networkRestoredListener evtl. schon gefeuert -> verzögerten Auto-Resume anstoßen!
                    mainHandler.removeCallbacks(retryAfterNetworkReconnectRunnable)
                    mainHandler.postDelayed(retryAfterNetworkReconnectRunnable, 1_500L)
                }
                if (!alreadyWaiting) {
                    Toast.makeText(
                        this@PlayerActivity,
                        "Netzwerkverbindung unterbrochen – Wiedergabe wird automatisch fortgesetzt, sobald das Netz zurück ist…",
                        Toast.LENGTH_LONG
                    ).show()
                }
                showHudOverlay(autoHide = false)
                return
            }

            val failedSource = selectedSource
            if (failedSource != null) {
                failedSourceIds.add(failedSource.sourceId)
            }
            val nextCandidate = sourcesList.firstOrNull { cand ->
                cand.sourceId.isNotEmpty() && !failedSourceIds.contains(cand.sourceId)
            }
            if (nextCandidate != null) {
                exoPlayer?.let { p ->
                    val pos = p.currentPosition
                    if (pos > 0L) currentPositionMs = pos
                }
                selectedSource = nextCandidate
                preferredSourceId = nextCandidate.sourceId
                shouldPlayWhenReady = true
                val fallbackResLabel = nextCandidate.resolution.ifEmpty { "Backup" }
                showOsdFeedback("Quelle gestört · Wechsel auf Ersatzquelle ($fallbackResLabel)…", 3_400L)
                updateTitleAndBadgesUi()
                releaseMediaSessionAndPlayerInOnStop()
                initializeExoPlayerAndMediaSession()
                return
            }

            val rootCauseMsg = generateSequence<Throwable>(error) { it.cause }
                .mapNotNull { it.message?.trim()?.takeIf { msg -> msg.isNotEmpty() } }
                .firstOrNull { msg -> msg.contains("CHANNEL_PRIVATE", ignoreCase = true) || msg.contains("Speicherkanal", ignoreCase = true) }
                ?: error.localizedMessage
                ?: "Unbekannt"

            Toast.makeText(
                this@PlayerActivity,
                "Wiedergabefehler (${error.errorCodeName}): $rootCauseMsg",
                Toast.LENGTH_LONG
            ).show()
            showHudOverlay(autoHide = false)
        }
    }

    private fun showBotChatNotStartedDialog(err: BotChatNotStartedException) {
        if (isFinishing || isDestroyed) return
        val safeUrl = err.botStartUrl.trim().takeIf {
            Regex("^https://t\\.me/[A-Za-z0-9_]{3,64}(?:\\?start=[A-Za-z0-9_-]{1,64})?$").matches(it)
        }.orEmpty()
        val cleanBotUser = err.botUsername.removePrefix("@").filter { it.isLetterOrDigit() || it == '_' }
        val messageText = if (cleanBotUser.isNotEmpty()) {
            "Telegram erlaubt dem Bot @$cleanBotUser die sichere Stream-Zustellung erst, nachdem du den Bot-Chat einmalig geöffnet und auf „Starten“ (/start) getippt hast."
        } else {
            "Telegram erlaubt dem TelePort-Bot die sichere Stream-Zustellung erst, nachdem du den Bot-Chat einmalig geöffnet und /start gesendet hast."
        }

        val isTv = ServerConfigStore.isTvPlatform(ServerConfigStore.detectDevicePlatform(this))
        val (overscanH, overscanV) = MainActivity.computeTvOverscanPaddingPx(
            screenWidthPx = resources.displayMetrics.widthPixels,
            screenHeightPx = resources.displayMetrics.heightPixels,
            isTv = isTv,
            fallbackHorizPx = dp(24),
            fallbackVertPx = dp(20)
        )

        var dialogRef: AlertDialog? = null
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(dp(24), dp(22), dp(24), dp(22))
        }
        card.addView(TextView(this).apply {
            text = "Bot-Chat muss gestartet werden"
            setTextColor(Color.parseColor("#F8FAFC"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (isTv) 20f else 18f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(10))
        })
        card.addView(TextView(this).apply {
            text = messageText
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (isTv) 15f else 14f)
            setPadding(0, 0, 0, dp(14))
        })

        // Fire TV / Android TV: scannable QR code so the user can tap /start on their phone in 2 seconds
        if (isTv && safeUrl.isNotEmpty()) {
            val qrBmp = LanQrSetupServer.generateQrBitmap(safeUrl, dp(176))
            if (qrBmp != null) {
                val qrWrap = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_HORIZONTAL
                    setPadding(0, dp(4), 0, dp(14))
                }
                val qrFrame = FrameLayout(this).apply {
                    setBackgroundColor(Color.WHITE)
                    setPadding(dp(8), dp(8), dp(8), dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                }
                qrFrame.addView(ImageView(this).apply {
                    setImageBitmap(qrBmp)
                    layoutParams = FrameLayout.LayoutParams(dp(168), dp(168))
                })
                qrWrap.addView(qrFrame)
                qrWrap.addView(TextView(this).apply {
                    text = "Mit dem Handy scannen → in Telegram /start tippen → unten „Erneut versuchen“ wählen"
                    setTextColor(Color.parseColor("#94A3B8"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    gravity = Gravity.CENTER_HORIZONTAL
                    setPadding(0, dp(8), 0, 0)
                })
                card.addView(qrWrap)
            }
        }

        val buttons = mutableListOf<Button>()
        if (safeUrl.isNotEmpty() && !isTv) {
            val openBotBtn = createDpadFocusableButton("Bot öffnen & /start") {
                pendingBotStartAutoRetry = true
                SlabDataSource.armBotStartedProbe()
                dialogRef?.dismiss()
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                } catch (_e: Exception) {
                    pendingBotStartAutoRetry = false
                    Toast.makeText(
                        this,
                        "Bitte öffne $safeUrl manuell in Telegram und tippe auf /start.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(10) }
            }
            card.addView(openBotBtn)
            buttons.add(openBotBtn)
        }

        val retryBtn = createDpadFocusableButton("Erneut versuchen") {
            pendingBotStartAutoRetry = false
            SlabDataSource.armBotStartedProbe()
            dialogRef?.dismiss()
            shouldPlayWhenReady = true
            releaseMediaSessionAndPlayerInOnStop()
            initializeExoPlayerAndMediaSession()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        }
        card.addView(retryBtn)
        buttons.add(retryBtn)

        if (safeUrl.isNotEmpty() && isTv) {
            val openBotTvBtn = createDpadFocusableButton("Bot direkt auf TV öffnen") {
                pendingBotStartAutoRetry = true
                SlabDataSource.armBotStartedProbe()
                dialogRef?.dismiss()
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                } catch (_e: Exception) {
                    pendingBotStartAutoRetry = false
                    Toast.makeText(
                        this,
                        "Bitte scanne den QR-Code mit dem Handy oder öffne $safeUrl in Telegram.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(10) }
            }
            card.addView(openBotTvBtn)
            buttons.add(openBotTvBtn)
        }

        val closeBtn = createDpadFocusableButton("Schließen") {
            pendingBotStartAutoRetry = false
            dialogRef?.dismiss()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        card.addView(closeBtn)
        buttons.add(closeBtn)

        for (i in buttons.indices) {
            buttons[i].nextFocusUpId = if (i > 0) buttons[i - 1].id else buttons[i].id
            buttons[i].nextFocusDownId = if (i < buttons.lastIndex) buttons[i + 1].id else buttons[i].id
            buttons[i].nextFocusLeftId = buttons[i].id
            buttons[i].nextFocusRightId = buttons[i].id
        }

        val previousFocus = currentFocus
        activeBotStartDialog?.dismiss()
        val dlg = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setView(
                android.widget.ScrollView(this).apply {
                    isFillViewport = true
                    isFocusable = false
                    isFocusableInTouchMode = false
                    addView(card)
                }
            )
            .setCancelable(true)
            .create()
        dialogRef = dlg
        activeBotStartDialog = dlg
        dlg.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dlg.setOnKeyListener { dialog, keyCode, event ->
            if (keyCode == KeyEvent.KEYCODE_BUTTON_B) {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                    dialog.dismiss()
                }
                return@setOnKeyListener true
            }
            false
        }
        dlg.setOnDismissListener {
            if (activeBotStartDialog === dlg) {
                activeBotStartDialog = null
            }
            when {
                isTrackOverlayVisible() -> findFirstFocusableDescendant(trackOverlayContainer)?.requestFocus()
                previousFocus != null && previousFocus.isAttachedToWindow && previousFocus.isShown && previousFocus.isFocusable -> {
                    previousFocus.requestFocus()
                }
                ::playPauseButton.isInitialized && hudContainer.visibility == View.VISIBLE -> {
                    playPauseButton.requestFocus()
                }
            }
        }
        dlg.show()
        dlg.window?.let { win ->
            win.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            val maxW = (resources.displayMetrics.widthPixels - overscanH * 2).coerceAtLeast(dp(300))
            val targetW = minOf(dp(560), maxW)
            win.setLayout(targetW, ViewGroup.LayoutParams.WRAP_CONTENT)
            win.decorView.setPadding(0, overscanV, 0, overscanV)
        }
        buttons.firstOrNull()?.requestFocus()
    }

    /**
     * Keeps `FLAG_KEEP_SCREEN_ON` active only while the Activity is resumed, not suppressed by audio-focus loss,
     * and the player is actively playing or buffering with `playWhenReady == true`.
     */
    private fun updateScreenSaverProtectionFlag() {
        val player = exoPlayer
        val shouldKeepOn = if (player == null) {
            false
        } else {
            shouldKeepScreenOn(
                playbackState = player.playbackState,
                playWhenReady = player.playWhenReady,
                isPlaying = player.isPlaying,
                isActivityResumed = isActivityResumed,
                playbackSuppressionReason = player.playbackSuppressionReason
            )
        }
        applyKeepScreenOnFlag(shouldKeepOn)
    }

    private fun applyKeepScreenOnFlag(keepOn: Boolean) {
        if (keepOn == keepScreenOnActive) return
        keepScreenOnActive = keepOn
        try {
            if (keepOn) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        } catch (_e: Exception) {}
    }

    /**
     * Shows a subtle, non-focusable OSD pill at the top center (respecting TV overscan)
     * for track switches, audio-focus pauses, and automatic backup-source fallbacks.
     */
    private fun showOsdFeedback(message: String, durationMs: Long = OSD_FEEDBACK_DURATION_MS) {
        val cleanMsg = message.trim()
        if (cleanMsg.isEmpty()) return
        val render = {
            if (!isFinishing && !isDestroyed && !activityDestroyed && ::osdFeedbackTextView.isInitialized) {
                mainHandler.removeCallbacks(hideOsdFeedbackRunnable)
                osdFeedbackTextView.animate().cancel()
                osdFeedbackTextView.text = cleanMsg
                osdFeedbackTextView.alpha = 1f
                osdFeedbackTextView.visibility = View.VISIBLE
                mainHandler.postDelayed(hideOsdFeedbackRunnable, durationMs.coerceIn(1_200L, 5_000L))
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            render()
        } else {
            mainHandler.post(render)
        }
    }

    // =========================================================================
    // 5. Dedicated Single-Thread IO Local SQLCipher Write & WorkManager E2E Upload
    // =========================================================================

    private fun captureCurrentProgressSnapshotOnMain(): ProgressSnapshot? {
        if (mediaId.isEmpty()) return null
        val player = exoPlayer
        val posMs = if (isScrubbingDebounceActive) {
            scrubbedTargetPositionMs
        } else {
            player?.currentPosition ?: currentPositionMs
        }
        val durMs = player?.duration?.takeIf { it != C.TIME_UNSET && it > 0L } ?: currentDurationMs

        val posSec = (posMs.coerceAtLeast(0L) / 1_000L).toInt()
        val durSec = (durMs.coerceAtLeast(0L) / 1_000L).toInt()
        if (posSec <= 0 && lastSyncedPositionSec <= 0) return null

        lastSyncedPositionSec = posSec
        return ProgressSnapshot(
            mediaId = mediaId,
            profileId = profileId,
            season = seasonNumber,
            episode = episodeNumber,
            positionSec = posSec,
            durationSec = durSec
        )
    }

    private fun writeProgressSnapshotOnIo(
        snapshot: ProgressSnapshot,
        dispatchWorkManager: Boolean
    ): TeleportLocalCatalogDb.WatchProgressRow? {
        return try {
            val userHash = cachedUserHash?.takeIf { it.isNotBlank() }
                ?: keystoreVault.getUserHash().orEmpty().ifEmpty { "local_unpaired" }.also {
                    cachedUserHash = it
                }
            val savedRow = catalogDb.saveWatchProgressFast(
                userHash = userHash,
                profileId = snapshot.profileId,
                mediaId = snapshot.mediaId,
                season = snapshot.season,
                episode = snapshot.episode,
                positionSec = snapshot.positionSec,
                durationSec = snapshot.durationSec,
                updatedAt = authClient.adjustedCurrentTimeMillis()
            )
            if (dispatchWorkManager) {
                WatchProgressSyncWorker.enqueue(
                    context = applicationContext,
                    profileId = savedRow.profileId,
                    mediaId = savedRow.mediaId,
                    season = savedRow.season,
                    episode = savedRow.episode
                )
            }
            savedRow
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            // Skip DB write while clock is pre-NTP; avoids misattributing progress to local_unpaired
            null
        } catch (_e: Exception) {
            null
        }
    }

    private fun saveProgressLocallyAsync() {
        val snapshot = captureCurrentProgressSnapshotOnMain() ?: return
        if (progressIoExecutor.isShutdown) return
        try {
            progressIoExecutor.execute {
                writeProgressSnapshotOnIo(snapshot, dispatchWorkManager = false)
            }
        } catch (_e: Exception) {}
    }

    /**
     * Captures the latest position on `mainHandler` and offloads the local SQLCipher write +
     * `WorkManager` `OneTimeWorkRequest` (`WatchProgressSyncWorker.enqueue`) onto `progressIoExecutor`.
     * When `awaitFlush == true` (in `onStop()`), waits briefly for the FIFO queue to drain so pressing
     * the Home button never loses the final timestamp.
     */
    private fun persistProgressAndDispatchWorkManager(awaitFlush: Boolean) {
        val snapshot = captureCurrentProgressSnapshotOnMain()
        if (progressIoExecutor.isShutdown) {
            if (awaitFlush && snapshot != null) {
                writeProgressSnapshotOnIo(snapshot, dispatchWorkManager = true)
            }
            return
        }
        try {
            val future = progressIoExecutor.submit {
                if (snapshot != null) {
                    writeProgressSnapshotOnIo(snapshot, dispatchWorkManager = true)
                }
            }
            if (awaitFlush) {
                try {
                    future.get(PROGRESS_FLUSH_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                } catch (_e: Exception) {
                    // Best-effort bounded flush; never block lifecycle into ANR
                }
            }
        } catch (_e: Exception) {
            if (awaitFlush && snapshot != null) {
                writeProgressSnapshotOnIo(snapshot, dispatchWorkManager = true)
            }
        }
    }

    // =========================================================================
    // 6. HDR / Codec Inspection & German Track / Forced-Subtitle Selection (Rule 3)
    // =========================================================================

    @Suppress("DEPRECATION")
    private fun inspectDisplayHdrAndCodecCapabilities(): DisplayHdrCodecReport {
        var supportsDv = false
        var supportsHdr10 = false
        var supportsHdr10Plus = false
        var supportsHlg = false

        try {
            val display: Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                this.display
            } else {
                windowManager?.defaultDisplay
            }
            val hdrCaps = display?.hdrCapabilities
            val supportedTypes = hdrCaps?.supportedHdrTypes ?: IntArray(0)
            for (hdrType in supportedTypes) {
                when (hdrType) {
                    Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> supportsDv = true
                    Display.HdrCapabilities.HDR_TYPE_HDR10 -> supportsHdr10 = true
                    Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS -> supportsHdr10Plus = true
                    Display.HdrCapabilities.HDR_TYPE_HLG -> supportsHlg = true
                }
            }
        } catch (_e: Exception) {}

        var hasHwHevc10 = false
        var hasHwAv1 = false
        try {
            val codecInfos = MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos
            for (info in codecInfos) {
                if (info.isEncoder) continue
                val codecName = info.name.lowercase(Locale.ROOT)
                val isSoftware = codecName.startsWith("omx.google.") ||
                    codecName.startsWith("c2.android.") ||
                    codecName.contains(".sw.")
                if (isSoftware) continue

                for (type in info.supportedTypes) {
                    if (type.equals("video/hevc", ignoreCase = true)) {
                        hasHwHevc10 = true
                    } else if (type.equals("video/av01", ignoreCase = true)) {
                        hasHwAv1 = true
                    }
                }
            }
        } catch (_e: Exception) {}

        val passthroughEncodings = ArrayList<Int>()
        try {
            val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            val outputs = audioManager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS).orEmpty()
            for (dev in outputs) {
                if (dev.type == AudioDeviceInfo.TYPE_HDMI ||
                    dev.type == AudioDeviceInfo.TYPE_HDMI_ARC ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && dev.type == AudioDeviceInfo.TYPE_HDMI_EARC)
                ) {
                    for (enc in dev.encodings) {
                        if (!passthroughEncodings.contains(enc)) {
                            passthroughEncodings.add(enc)
                        }
                    }
                }
            }
        } catch (_e: Exception) {}

        val hdrParts = ArrayList<String>()
        if (supportsDv) hdrParts.add("Dolby Vision")
        if (supportsHdr10Plus) hdrParts.add("HDR10+")
        else if (supportsHdr10) hdrParts.add("HDR10")
        if (supportsHlg) hdrParts.add("HLG")
        val hdrBadge = if (hdrParts.isEmpty()) "SDR-Display" else hdrParts.joinToString("/")
        val audioBadge = if (passthroughEncodings.isNotEmpty()) "HDMI-Passthrough + FFmpeg" else "FFmpeg-PCM"

        return DisplayHdrCodecReport(
            supportsDolbyVision = supportsDv,
            supportsHdr10 = supportsHdr10,
            supportsHdr10Plus = supportsHdr10Plus,
            supportsHlg = supportsHlg,
            hasHardwareHevc10Bit = hasHwHevc10,
            hasHardwareAv1 = hasHwAv1,
            hdmiPassthroughEncodings = passthroughEncodings,
            summaryBadgeText = "$hdrBadge · $audioBadge"
        )
    }

    private fun isGermanLanguageTag(lang: String?): Boolean {
        val normalized = (lang ?: "").trim().lowercase(Locale.ROOT)
        if (normalized.isEmpty()) return false
        return PREFERRED_GERMAN_LANGUAGES.any { code ->
            normalized == code || normalized.startsWith("$code-") || normalized.startsWith("${code}_")
        } || normalized.contains("german") || normalized.contains("deutsch")
    }

    /**
     * Automatically prefers German (`"de"`, `"deu"`, `"ger"`) for Audio and German Forced-Subtitles
     * if no explicit manual override was chosen by the user yet (`userChangedTextTrackManually`).
     * Prevents unwanted full subtitles over German audio even when a container marks them as DEFAULT.
     */
    private fun ensureGermanAudioAndForcedSubtitlesSelected(tracks: Tracks) {
        if (userChangedTextTrackManually) return
        val selector = trackSelector ?: return

        var anyAudioSelected = false
        var hasGermanAudioSelected = false
        var hasAnySupportedGermanAudio = false
        var forcedGermanTextOverride: TrackSelectionOverride? = null
        var fullGermanTextOverride: TrackSelectionOverride? = null

        for (group in tracks.groups) {
            if (group.type == C.TRACK_TYPE_AUDIO) {
                for (i in 0 until group.length) {
                    if (!group.isTrackSupported(i)) continue
                    val format = group.getTrackFormat(i)
                    val isGerman = isGermanLanguageTag(format.language)
                    if (isGerman) {
                        hasAnySupportedGermanAudio = true
                    }
                    if (group.isTrackSelected(i)) {
                        anyAudioSelected = true
                        if (isGerman) {
                            hasGermanAudioSelected = true
                        }
                    }
                }
            } else if (group.type == C.TRACK_TYPE_TEXT) {
                for (i in 0 until group.length) {
                    if (!group.isTrackSupported(i)) continue
                    val format = group.getTrackFormat(i)
                    if (!isGermanLanguageTag(format.language)) continue

                    val lowerLabel = format.label?.lowercase(Locale.ROOT).orEmpty()
                    val isForced = (format.selectionFlags and C.SELECTION_FLAG_FORCED) != 0 ||
                        lowerLabel.contains("forced") ||
                        lowerLabel.contains("erzwungen") ||
                        lowerLabel.contains("zwang")
                    val candidate = TrackSelectionOverride(group.mediaTrackGroup, listOf(i))
                    if (isForced) {
                        if (forcedGermanTextOverride == null) forcedGermanTextOverride = candidate
                    } else {
                        if (fullGermanTextOverride == null) fullGermanTextOverride = candidate
                    }
                }
            }
        }

        val germanAudioActive = if (anyAudioSelected) hasGermanAudioSelected else hasAnySupportedGermanAudio
        val decision = decideAutoTextTrackAction(
            userChangedTextTrackManually = userChangedTextTrackManually,
            germanAudioActive = germanAudioActive,
            hasForcedGermanSubtitle = forcedGermanTextOverride != null,
            hasFullGermanSubtitle = fullGermanTextOverride != null
        )

        val targetTextOverride: TrackSelectionOverride? = when (decision) {
            AutoTextTrackDecision.KEEP_MANUAL -> return
            AutoTextTrackDecision.SELECT_FORCED_GERMAN -> forcedGermanTextOverride
            AutoTextTrackDecision.SELECT_FULL_GERMAN -> fullGermanTextOverride
            AutoTextTrackDecision.DISABLE_TEXT -> null
        }

        val currentParams = selector.parameters
        val isTextCurrentlyDisabled = currentParams.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
        if (targetTextOverride != null) {
            val alreadyApplied = !isTextCurrentlyDisabled &&
                currentParams.overrides[targetTextOverride.mediaTrackGroup] == targetTextOverride
            if (!alreadyApplied) {
                val newParams = selector.buildUponParameters()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    .setOverrideForType(targetTextOverride)
                    .build()
                selector.setParameters(newParams)
            }
        } else {
            val hasAnyTextOverride = currentParams.overrides.values.any { it.type == C.TRACK_TYPE_TEXT }
            if (!isTextCurrentlyDisabled || hasAnyTextOverride) {
                val newParams = selector.buildUponParameters()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
                selector.setParameters(newParams)
            }
        }
    }

    // =========================================================================
    // 7. Fire TV Remote, 350-ms Debounced D-Pad Scrubbing & Media Key Handling (Rule 4)
    // =========================================================================

    private fun getCenteredAxisValue(event: MotionEvent, axis: Int): Float {
        val value = event.getAxisValue(axis)
        val range = event.device?.getMotionRange(axis, event.source) ?: return value
        return if (kotlin.math.abs(value) > range.flat) value else 0f
    }

    private fun stopGamepadDirectionRepeat() {
        activeGamepadDirectionKey = KeyEvent.KEYCODE_UNKNOWN
        activeGamepadDirectionRepeatCount = 0
        mainHandler.removeCallbacks(gamepadDirectionRepeatRunnable)
    }

    private fun stopGamepadTriggerSeekRepeat() {
        activeGamepadTriggerDeltaMs = 0L
        mainHandler.removeCallbacks(gamepadTriggerRepeatRunnable)
    }

    private fun stopGamepadAnalogRepeats() {
        stopGamepadDirectionRepeat()
        stopGamepadTriggerSeekRepeat()
    }

    private fun dispatchSyntheticGamepadKey(keyCode: Int, repeatCount: Int = 0) {
        val now = SystemClock.uptimeMillis()
        dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, repeatCount))
        dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0))
    }

    override fun onGenericMotionEvent(event: MotionEvent): Boolean {
        val isGamepadAxisEvent =
            event.action == MotionEvent.ACTION_MOVE && (
                (event.source and InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK ||
                    (event.source and InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD ||
                    (event.source and InputDevice.SOURCE_DPAD) == InputDevice.SOURCE_DPAD
                )
        if (!isGamepadAxisEvent) {
            return super.onGenericMotionEvent(event)
        }

        val wasActive = activeGamepadDirectionKey != KeyEvent.KEYCODE_UNKNOWN || activeGamepadTriggerDeltaMs != 0L
        val nextDirKey = resolveGamepadDirectionKey(
            axisX = getCenteredAxisValue(event, MotionEvent.AXIS_X),
            axisY = getCenteredAxisValue(event, MotionEvent.AXIS_Y),
            hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X),
            hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y)
        )
        if (nextDirKey != activeGamepadDirectionKey) {
            mainHandler.removeCallbacks(gamepadDirectionRepeatRunnable)
            activeGamepadDirectionKey = nextDirKey
            activeGamepadDirectionRepeatCount = 0
            if (nextDirKey != KeyEvent.KEYCODE_UNKNOWN) {
                dispatchSyntheticGamepadKey(nextDirKey, 0)
                mainHandler.postDelayed(gamepadDirectionRepeatRunnable, GAMEPAD_AXIS_REPEAT_INITIAL_MS)
            }
        }

        val lTrigger = maxOf(
            event.getAxisValue(MotionEvent.AXIS_LTRIGGER),
            event.getAxisValue(MotionEvent.AXIS_BRAKE)
        )
        val rTrigger = maxOf(
            event.getAxisValue(MotionEvent.AXIS_RTRIGGER),
            event.getAxisValue(MotionEvent.AXIS_GAS)
        )
        val nextTriggerDeltaMs = if (isTrackOverlayVisible()) {
            0L
        } else {
            resolveGamepadTriggerSeekDeltaMs(lTrigger, rTrigger)
        }
        if (nextTriggerDeltaMs != activeGamepadTriggerDeltaMs) {
            mainHandler.removeCallbacks(gamepadTriggerRepeatRunnable)
            activeGamepadTriggerDeltaMs = nextTriggerDeltaMs
            if (nextTriggerDeltaMs != 0L) {
                triggerDebouncedScrub(
                    direction = if (nextTriggerDeltaMs > 0L) +1 else -1,
                    customStepMs = kotlin.math.abs(nextTriggerDeltaMs)
                )
                mainHandler.postDelayed(gamepadTriggerRepeatRunnable, GAMEPAD_TRIGGER_REPEAT_INTERVAL_MS)
            }
        }

        return if (nextDirKey != KeyEvent.KEYCODE_UNKNOWN || nextTriggerDeltaMs != 0L || wasActive) {
            true
        } else {
            super.onGenericMotionEvent(event)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val keyCode = event.keyCode
        val isNonRepeatActionKey = when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_MEDIA_STOP,
            KeyEvent.KEYCODE_MEDIA_NEXT,
            KeyEvent.KEYCODE_MEDIA_PREVIOUS,
            KeyEvent.KEYCODE_SPACE,
            KeyEvent.KEYCODE_MENU,
            KeyEvent.KEYCODE_INFO,
            KeyEvent.KEYCODE_CAPTIONS,
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER,
            KeyEvent.KEYCODE_BUTTON_A,
            KeyEvent.KEYCODE_BUTTON_B,
            KeyEvent.KEYCODE_BUTTON_X,
            KeyEvent.KEYCODE_BUTTON_Y,
            KeyEvent.KEYCODE_BACK,
            KeyEvent.KEYCODE_ESCAPE -> true
            else -> false
        }
        val trackOverlayOpen = isTrackOverlayVisible()
        val bingeFocused = !trackOverlayOpen &&
            ::bingeBannerContainer.isInitialized &&
            bingeBannerContainer.visibility == View.VISIBLE &&
            bingeBannerContainer.hasFocus()

        if (event.action == KeyEvent.ACTION_UP) {
            when (keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                KeyEvent.KEYCODE_MEDIA_PLAY,
                KeyEvent.KEYCODE_MEDIA_PAUSE,
                KeyEvent.KEYCODE_MEDIA_STOP,
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
                KeyEvent.KEYCODE_MEDIA_REWIND,
                KeyEvent.KEYCODE_MEDIA_NEXT,
                KeyEvent.KEYCODE_MEDIA_PREVIOUS,
                KeyEvent.KEYCODE_SPACE,
                KeyEvent.KEYCODE_MENU,
                KeyEvent.KEYCODE_INFO,
                KeyEvent.KEYCODE_CAPTIONS,
                KeyEvent.KEYCODE_BUTTON_A,
                KeyEvent.KEYCODE_BUTTON_B,
                KeyEvent.KEYCODE_BUTTON_X,
                KeyEvent.KEYCODE_BUTTON_Y,
                KeyEvent.KEYCODE_BUTTON_L1,
                KeyEvent.KEYCODE_BUTTON_R1 -> return true
                KeyEvent.KEYCODE_BACK,
                KeyEvent.KEYCODE_ESCAPE -> {
                    if (trackOverlayOpen ||
                        isScrubbingDebounceActive ||
                        hudContainer.visibility == View.VISIBLE ||
                        (::bingeBannerContainer.isInitialized && bingeBannerContainer.visibility == View.VISIBLE)
                    ) {
                        return true
                    }
                }
            }
            if (!trackOverlayOpen &&
                (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) &&
                !bingeFocused &&
                (hudContainer.visibility != View.VISIBLE ||
                    (keyCode == KeyEvent.KEYCODE_DPAD_LEFT && currentFocus != audioSubTrackButton) ||
                    (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT && currentFocus != playPauseButton))
            ) {
                return true
            }
            return super.dispatchKeyEvent(event)
        }

        if (event.action == KeyEvent.ACTION_DOWN) {
            if (isNonRepeatActionKey && event.repeatCount > 0) {
                return true
            }

            // If the Audio/Subtitle D-Pad track picker overlay is open, trap navigation & handle gamepad actions cleanly
            if (trackOverlayOpen) {
                when (keyCode) {
                    KeyEvent.KEYCODE_BACK,
                    KeyEvent.KEYCODE_ESCAPE,
                    KeyEvent.KEYCODE_BUTTON_B,
                    KeyEvent.KEYCODE_BUTTON_X,
                    KeyEvent.KEYCODE_MENU,
                    KeyEvent.KEYCODE_INFO,
                    KeyEvent.KEYCODE_CAPTIONS -> {
                        closeTrackSelectionOverlay()
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_A -> {
                        val focused = currentFocus
                        if (focused != null && isDescendantOf(focused, trackOverlayContainer) && focused.isClickable) {
                            focused.performClick()
                        } else {
                            findFirstFocusableDescendant(trackOverlayContainer)?.requestFocus()
                        }
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_Y,
                    KeyEvent.KEYCODE_BUTTON_L1,
                    KeyEvent.KEYCODE_BUTTON_R1,
                    KeyEvent.KEYCODE_MEDIA_NEXT,
                    KeyEvent.KEYCODE_MEDIA_PREVIOUS,
                    KeyEvent.KEYCODE_SPACE -> {
                        return true
                    }
                }
                return super.dispatchKeyEvent(event)
            }

            when (keyCode) {
                // Dedicated Media Play/Pause & Keyboard Spacebar
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                KeyEvent.KEYCODE_SPACE -> {
                    togglePlayPause()
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    setPlayWhenReadyState(true)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> {
                    setPlayWhenReadyState(false)
                    return true
                }
                // Dedicated Fast-Forward / Rewind & Gamepad L1 / R1 -> 350-ms debounced scrubbing (±10 s / ±30 s)
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    triggerDebouncedScrub(direction = +1)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    triggerDebouncedScrub(direction = -1)
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_R1 -> {
                    val step = if (event.repeatCount > 0) SEEK_ACCELERATED_STEP_MS else null
                    triggerDebouncedScrub(direction = +1, customStepMs = step)
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_L1 -> {
                    val step = if (event.repeatCount > 0) SEEK_ACCELERATED_STEP_MS else null
                    triggerDebouncedScrub(direction = -1, customStepMs = step)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_NEXT -> {
                    if (!preparedNextEpisodePayloadJson.isNullOrBlank()) {
                        startPreparedNextEpisode()
                    } else {
                        triggerDebouncedScrub(direction = +1, customStepMs = SEEK_ACCELERATED_STEP_MS)
                    }
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                    triggerDebouncedScrub(direction = -1, customStepMs = SEEK_ACCELERATED_STEP_MS)
                    return true
                }
                KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_INFO, KeyEvent.KEYCODE_CAPTIONS, KeyEvent.KEYCODE_BUTTON_X -> {
                    openTrackSelectionOverlay()
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_Y -> {
                    if (hudContainer.visibility == View.VISIBLE) {
                        hideHudImmediately()
                    } else {
                        showHudOverlay(autoHide = true)
                    }
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_A -> {
                    val focused = currentFocus
                    val focusedInActiveUi = (bingeFocused && focused != null && isDescendantOf(focused, bingeBannerContainer)) ||
                        (hudContainer.visibility == View.VISIBLE && focused != null && isDescendantOf(focused, hudContainer))
                    if (focusedInActiveUi && focused != null && focused.isClickable) {
                        focused.performClick()
                    } else {
                        togglePlayPause()
                    }
                    return true
                }
                // D-Pad Left / Right -> 350-ms debounced scrubbing (skip when binge banner or HUD target buttons are focused)
                KeyEvent.KEYCODE_DPAD_LEFT -> {
                    if (!bingeFocused && (hudContainer.visibility != View.VISIBLE || currentFocus != audioSubTrackButton)) {
                        triggerDebouncedScrub(direction = -1)
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (!bingeFocused && (hudContainer.visibility != View.VISIBLE || currentFocus != playPauseButton)) {
                        triggerDebouncedScrub(direction = +1)
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                    if (!bingeFocused && hudContainer.visibility != View.VISIBLE) {
                        togglePlayPause()
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                    if (!bingeFocused && hudContainer.visibility != View.VISIBLE) {
                        showHudOverlay(autoHide = true)
                        return true
                    }
                }
                KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_BUTTON_B -> {
                    if (isScrubbingDebounceActive) {
                        mainHandler.removeCallbacks(commitDebouncedSeekRunnable)
                        isScrubbingDebounceActive = false
                        consecutiveScrubSteps = 0
                        updateHudTimeAndProgress()
                        if (hudContainer.visibility == View.VISIBLE) {
                            hideHudImmediately()
                        }
                        return true
                    }
                    if (::bingeBannerContainer.isInitialized && bingeBannerContainer.visibility == View.VISIBLE) {
                        dismissBingeBanner()
                        return true
                    }
                    if (hudContainer.visibility == View.VISIBLE) {
                        hideHudImmediately()
                        return true
                    }
                    if (keyCode == KeyEvent.KEYCODE_BUTTON_B) {
                        finish()
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun hideHudImmediately() {
        mainHandler.removeCallbacks(hideHudRunnable)
        mainHandler.removeCallbacks(hudUpdateRunnable)
        if (::hudContainer.isInitialized) {
            hudContainer.visibility = View.GONE
        }
    }

    /**
     * 350-ms debounced D-Pad Left/Right & Rewind/FastForward scrubbing (Step 3.5 Rule 4):
     * - Accumulates rapid D-Pad Left/Right key presses in RAM (`scrubbedTargetPositionMs`) and updates the HUD
     *   progress bar & timestamp immediately for crisp visual feedback.
     * - Commits a **single** `player.seekTo(scrubbedTargetPositionMs)` only after **350 ms** have elapsed
     *   without another seek key press, preventing TDLib `CancelDownloadFile`/`DownloadFile` seek storms.
     */
    private fun triggerDebouncedScrub(direction: Int, customStepMs: Long? = null) {
        val player = exoPlayer ?: return
        val basePos = if (isScrubbingDebounceActive) {
            scrubbedTargetPositionMs
        } else {
            player.currentPosition.coerceAtLeast(0L)
        }
        isScrubbingDebounceActive = true
        consecutiveScrubSteps++

        val stepMs = customStepMs ?: if (consecutiveScrubSteps > 4) SEEK_ACCELERATED_STEP_MS else SEEK_STEP_MS
        val maxDur = currentDurationMs.takeIf { it > 0L } ?: Long.MAX_VALUE
        scrubbedTargetPositionMs = (basePos + direction.toLong() * stepMs).coerceIn(0L, maxDur)

        showHudOverlay(autoHide = false)
        updateHudTimeAndProgress()

        mainHandler.removeCallbacks(commitDebouncedSeekRunnable)
        mainHandler.postDelayed(commitDebouncedSeekRunnable, DPAD_SEEK_DEBOUNCE_MS)
    }

    private fun togglePlayPause() {
        val player = exoPlayer ?: return
        setPlayWhenReadyState(!player.playWhenReady)
    }

    private fun setPlayWhenReadyState(play: Boolean) {
        val player = exoPlayer ?: return
        player.playWhenReady = play
        shouldPlayWhenReady = play
        updatePlayPauseButtonLabel()
        updateScreenSaverProtectionFlag()
        showHudOverlay(autoHide = play)
    }

    // =========================================================================
    // 8. Slim Fullscreen SurfaceView UI & D-Pad Track Selection Overlay
    // =========================================================================

    @Suppress("DEPRECATION")
    private fun configureFullscreenWindow() {
        try {
            window.addFlags(
                WindowManager.LayoutParams.FLAG_FULLSCREEN or
                    WindowManager.LayoutParams.FLAG_SECURE
            )
        } catch (_e: Exception) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                window.setHideOverlayWindows(true)
            } catch (_e: Throwable) {
                // Fallback on OEM ROMs (e.g. Xiaomi HyperOS / Android 12-15) that restrict or reject HIDE_OVERLAY_WINDOWS
            }
        }
        try {
            window.statusBarColor = Color.BLACK
            window.navigationBarColor = Color.BLACK
        } catch (_e: Exception) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                window.setDecorFitsSystemWindows(false)
                window.insetsController?.let { controller ->
                    controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                    controller.systemBarsBehavior =
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                }
            } catch (_e: Exception) {
            }
        } else {
            try {
                window.decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        or View.SYSTEM_UI_FLAG_FULLSCREEN
                        or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    )
            } catch (_e: Exception) {
            }
        }
    }

    private fun resetTouchGestureState() {
        pinchGestureConsumed = false
        pinchCumulativeScale = 1f
        touchSwipeActive = false
        touchSwipeDisqualified = false
        touchSwipeMode = TouchSwipeMode.NONE
        touchSwipeLastAppliedVolume = -1
    }

    private fun applyVideoResizeMode(mode: Int, showOsd: Boolean) {
        val sanitized = sanitizeVideoResizeMode(mode)
        selectedVideoResizeMode = sanitized
        if (::aspectRatioFrameLayout.isInitialized) {
            aspectRatioFrameLayout.resizeMode = sanitized
        }
        updateTitleAndBadgesUi()
        if (showOsd) {
            showOsdFeedback(videoResizeModeOsdLabel(sanitized), 1_600L)
        }
    }

    private fun applyPlaybackSpeed(speed: Float, showOsd: Boolean) {
        val sanitized = sanitizePlaybackSpeed(speed)
        selectedPlaybackSpeed = sanitized
        exoPlayer?.setPlaybackSpeed(sanitized)
        updateTitleAndBadgesUi()
        if (showOsd) {
            showOsdFeedback("Geschwindigkeit: ${formatPlaybackSpeedLabel(sanitized)}", 1_600L)
        }
    }

    private fun resolveCurrentWindowBrightness(): Float {
        val current = try {
            window.attributes?.screenBrightness ?: WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        } catch (_e: Exception) {
            WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
        if (current.isFinite() && current >= 0f) {
            return current.coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
        }
        return try {
            val sysVal = Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
            normalizeSystemBrightness(sysVal)
        } catch (_e: Exception) {
            0.5f
        }
    }

    private fun handleRootSingleTap() {
        if (isTrackOverlayVisible()) {
            closeTrackSelectionOverlay()
        } else if (::hudContainer.isInitialized && hudContainer.visibility == View.VISIBLE) {
            hideHudImmediately()
        } else {
            showHudOverlay(autoHide = true)
        }
    }

    @Suppress("ClickableViewAccessibility")
    private fun buildSurfaceAndOverlayUi() {
        isTvDevice = ServerConfigStore.isTvPlatform(ServerConfigStore.detectDevicePlatform(this))

        val touchSlopPx = ViewConfiguration.get(this).scaledTouchSlop.coerceAtLeast(dp(12))
        val scaleGestureDetector = ScaleGestureDetector(
            this,
            object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
                override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
                    if (isTrackOverlayVisible()) return false
                    pinchGestureConsumed = true
                    pinchCumulativeScale = 1f
                    touchSwipeActive = false
                    touchSwipeMode = TouchSwipeMode.NONE
                    return true
                }

                override fun onScale(detector: ScaleGestureDetector): Boolean {
                    if (isTrackOverlayVisible()) return false
                    pinchGestureConsumed = true
                    val factor = detector.scaleFactor
                    if (factor.isFinite() && factor > 0f) {
                        pinchCumulativeScale = (pinchCumulativeScale * factor).coerceIn(0.25f, 4.0f)
                        val nextMode = resolvePinchResizeMode(selectedVideoResizeMode, pinchCumulativeScale)
                        if (nextMode != selectedVideoResizeMode) {
                            applyVideoResizeMode(nextMode, showOsd = true)
                            pinchCumulativeScale = 1f
                        }
                    }
                    return true
                }
            }
        ).apply {
            isQuickScaleEnabled = false
        }

        val singleTapDetector = GestureDetector(
            this,
            object : GestureDetector.SimpleOnGestureListener() {
                override fun onDown(e: MotionEvent): Boolean = true

                override fun onSingleTapUp(e: MotionEvent): Boolean {
                    if (pinchGestureConsumed || touchSwipeActive || isTrackOverlayVisible()) {
                        return false
                    }
                    handleRootSingleTap()
                    return true
                }
            }
        ).apply {
            setIsLongpressEnabled(false)
        }

        val edgeExclusionPx = dp(40).toFloat()

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            filterTouchesWhenObscured = true
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setOnTouchListener { view, event ->
                if (isTrackOverlayVisible()) {
                    resetTouchGestureState()
                    return@setOnTouchListener false
                }

                // 2-finger pinch always gets priority over 1-finger touch gestures
                scaleGestureDetector.onTouchEvent(event)

                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        pinchGestureConsumed = false
                        pinchCumulativeScale = 1f
                        touchSwipeActive = false
                        touchSwipeDisqualified = false
                        touchSwipeMode = TouchSwipeMode.NONE
                        touchSwipeLastAppliedVolume = -1
                        touchDownX = event.x
                        touchDownY = event.y
                    }
                    MotionEvent.ACTION_POINTER_DOWN -> {
                        pinchGestureConsumed = true
                        touchSwipeActive = false
                        touchSwipeDisqualified = true
                        touchSwipeMode = TouchSwipeMode.NONE
                    }
                    MotionEvent.ACTION_MOVE -> {
                        if (event.pointerCount > 1 || scaleGestureDetector.isInProgress || pinchGestureConsumed) {
                            pinchGestureConsumed = true
                            touchSwipeActive = false
                            touchSwipeDisqualified = true
                            touchSwipeMode = TouchSwipeMode.NONE
                        } else if (!isTvDevice) {
                            val dx = event.x - touchDownX
                            val dy = touchDownY - event.y
                            if (!touchSwipeActive && !touchSwipeDisqualified) {
                                if (abs(dx) >= touchSlopPx && abs(dx) > abs(dy) * TOUCH_SWIPE_VERTICAL_RATIO) {
                                    // Horizontal drag locks out vertical brightness/volume swipe for this gesture
                                    touchSwipeDisqualified = true
                                } else if (abs(dy) >= touchSlopPx && abs(dy) > abs(dx) * TOUCH_SWIPE_VERTICAL_RATIO) {
                                    val resolvedMode = resolveTouchSwipeMode(
                                        isTvDevice = isTvDevice,
                                        isTrackOverlayVisible = isTrackOverlayVisible(),
                                        pointerCount = event.pointerCount,
                                        startX = touchDownX,
                                        viewWidth = view.width.toFloat(),
                                        startY = touchDownY,
                                        viewHeight = view.height.toFloat(),
                                        edgeExclusionPx = edgeExclusionPx
                                    )
                                    if (resolvedMode == TouchSwipeMode.BRIGHTNESS) {
                                        touchSwipeActive = true
                                        touchSwipeMode = resolvedMode
                                        touchSwipeOriginY = event.y
                                        touchSwipeStartBrightness = resolveCurrentWindowBrightness()
                                    } else if (resolvedMode == TouchSwipeMode.VOLUME) {
                                        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                                        val isFixed = try {
                                            am?.isVolumeFixed == true
                                        } catch (_e: Exception) {
                                            false
                                        }
                                        val maxVol = am?.getStreamMaxVolume(AudioManager.STREAM_MUSIC) ?: 0
                                        if (!isFixed && maxVol > 0) {
                                            touchSwipeActive = true
                                            touchSwipeMode = resolvedMode
                                            touchSwipeOriginY = event.y
                                            touchSwipeMaxVolume = maxVol
                                            touchSwipeStartVolume = am?.getStreamVolume(AudioManager.STREAM_MUSIC) ?: 0
                                            touchSwipeLastAppliedVolume = touchSwipeStartVolume
                                        } else {
                                            touchSwipeDisqualified = true
                                        }
                                    } else {
                                        touchSwipeDisqualified = true
                                    }
                                }
                            }
                            if (touchSwipeActive) {
                                val swipeDeltaY = touchSwipeOriginY - event.y
                                val viewHeight = view.height.toFloat()
                                when (touchSwipeMode) {
                                    TouchSwipeMode.BRIGHTNESS -> {
                                        val nextBrightness = computeAdjustedBrightness(
                                            startBrightness = touchSwipeStartBrightness,
                                            deltaY = swipeDeltaY,
                                            viewHeight = viewHeight
                                        )
                                        try {
                                            val lp = window.attributes
                                            lp.screenBrightness = nextBrightness
                                            window.attributes = lp
                                        } catch (_e: Exception) {}
                                        val pct = (nextBrightness * 100f).roundToInt().coerceIn(1, 100)
                                        showOsdFeedback("☀️ Helligkeit: $pct%", 1_200L)
                                    }
                                    TouchSwipeMode.VOLUME -> {
                                        val maxVol = touchSwipeMaxVolume
                                        if (maxVol > 0) {
                                            val nextVol = computeAdjustedVolumeIndex(
                                                startVolume = touchSwipeStartVolume,
                                                maxVolume = maxVol,
                                                deltaY = swipeDeltaY,
                                                viewHeight = viewHeight
                                            )
                                            if (nextVol != touchSwipeLastAppliedVolume) {
                                                touchSwipeLastAppliedVolume = nextVol
                                                try {
                                                    val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                                                    am?.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0)
                                                } catch (_e: Exception) {}
                                            }
                                            val pct = ((nextVol * 100f) / maxVol.toFloat()).roundToInt().coerceIn(0, 100)
                                            val icon = if (nextVol == 0) "🔇" else "🔊"
                                            showOsdFeedback("$icon Lautstärke: $pct%", 1_200L)
                                        }
                                    }
                                    TouchSwipeMode.NONE -> Unit
                                }
                            }
                        }
                    }
                }

                if (!scaleGestureDetector.isInProgress) {
                    singleTapDetector.onTouchEvent(event)
                }

                if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
                    resetTouchGestureState()
                }
                true
            }
        }

        // AspectRatioFrameLayout wrapping true SurfaceView for exact aspect ratio on 4K / HDR
        aspectRatioFrameLayout = AspectRatioFrameLayout(this).apply {
            resizeMode = selectedVideoResizeMode
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
        }
        videoSurfaceView = SurfaceView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
            keepScreenOn = false // strictly controlled via window FLAG_KEEP_SCREEN_ON
        }
        videoSurfaceView.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(holder: SurfaceHolder) {
                if (afr24pEnabled) {
                    exoPlayer?.currentTracks?.let { maybeApply24pAfrFromTracks(it) }
                }
            }

            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) = Unit

            override fun surfaceDestroyed(holder: SurfaceHolder) {
                // Surface is gone -> reset AFR tracking so a newly created Surface gets re-configured cleanly
                lastAppliedFrameRateHz = 0f
            }
        })
        aspectRatioFrameLayout.addView(videoSurfaceView)
        rootLayout.addView(aspectRatioFrameLayout)

        // Media3 SubtitleView
        subtitleView = SubtitleView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setStyle(
                CaptionStyleCompat(
                    Color.WHITE,
                    Color.argb(170, 0, 0, 0),
                    Color.TRANSPARENT,
                    CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                    Color.BLACK,
                    Typeface.DEFAULT_BOLD
                )
            )
            setBottomPaddingFraction(0.08f)
        }
        rootLayout.addView(subtitleView)

        // Center Buffering Indicator
        bufferingSpinner = ProgressBar(this).apply {
            isIndeterminate = true
            layoutParams = FrameLayout.LayoutParams(dp(54), dp(54), Gravity.CENTER)
            visibility = View.VISIBLE
        }
        rootLayout.addView(bufferingSpinner)

        val isTv = isTvDevice
        val (overscanH, overscanV) = MainActivity.computeTvOverscanPaddingPx(
            screenWidthPx = resources.displayMetrics.widthPixels,
            screenHeightPx = resources.displayMetrics.heightPixels,
            isTv = isTv,
            fallbackHorizPx = dp(36),
            fallbackVertPx = dp(28)
        )

        // Bottom D-Pad HUD Overlay (5% Fire TV overscan safe zone)
        hudContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.argb(235, 6, 10, 20), Color.argb(180, 6, 10, 20), Color.TRANSPARENT)
            )
            setPadding(overscanH, dp(28), overscanH, overscanV)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
            visibility = View.GONE
        }

        titleTextView = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        hudContainer.addView(titleTextView)

        badgeTextView = TextView(this).apply {
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(0, dp(4), 0, dp(12))
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        hudContainer.addView(badgeTextView)

        trickplayPreviewImage = ImageView(this).apply {
            visibility = View.GONE
            scaleType = ImageView.ScaleType.CENTER_CROP
            layoutParams = LinearLayout.LayoutParams(dp(160), dp(90)).apply {
                bottomMargin = dp(8)
            }
        }
        hudContainer.addView(trickplayPreviewImage)

        seekProgressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 1000
            progress = 0
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(8)
            )
        }
        hudContainer.addView(seekProgressBar)

        val controlsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(14), 0, 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        playPauseButton = createDpadFocusableButton("Pause") {
            togglePlayPause()
        }
        controlsRow.addView(playPauseButton)

        audioSubTrackButton = createDpadFocusableButton("Tonspur / Untertitel / Sync") {
            openTrackSelectionOverlay()
        }.apply {
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            lp.leftMargin = dp(14)
            layoutParams = lp
        }
        controlsRow.addView(audioSubTrackButton)

        playPauseButton.nextFocusRightId = audioSubTrackButton.id
        playPauseButton.nextFocusLeftId = playPauseButton.id
        playPauseButton.nextFocusUpId = playPauseButton.id
        playPauseButton.nextFocusDownId = playPauseButton.id
        audioSubTrackButton.nextFocusLeftId = playPauseButton.id
        audioSubTrackButton.nextFocusRightId = audioSubTrackButton.id
        audioSubTrackButton.nextFocusUpId = audioSubTrackButton.id
        audioSubTrackButton.nextFocusDownId = audioSubTrackButton.id

        timeTextView = TextView(this).apply {
            setTextColor(Color.parseColor("#E2E8F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.MONOSPACE
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            text = "00:00 / 00:00"
        }
        controlsRow.addView(timeTextView)

        hudContainer.addView(controlsRow)
        rootLayout.addView(hudContainer)

        // D-Pad Track Selection Overlay (Audio & Subtitles, 5% TV overscan safe zone)
        trackOverlayContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.argb(225, 6, 10, 20))
            setPadding(overscanH, overscanV, overscanH, overscanV)
            isClickable = true
            isFocusable = false
            isFocusableInTouchMode = false
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            visibility = View.GONE
            setOnClickListener { closeTrackSelectionOverlay() }
        }

        val trackCardWidth = minOf(
            dp(560),
            (resources.displayMetrics.widthPixels - overscanH * 2).coerceAtLeast(dp(300))
        )
        val scrollView = ScrollView(this).apply {
            isClickable = true
            isFocusable = false
            isFocusableInTouchMode = false
            layoutParams = FrameLayout.LayoutParams(
                trackCardWidth,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), Color.parseColor("#334155"))
            }
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }

        trackListLinear = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        scrollView.addView(trackListLinear)
        trackOverlayContainer.addView(scrollView)
        rootLayout.addView(trackOverlayContainer)

        // Dezentes Binge-Preload Banner unten rechts („Nächste Folge in 10 s“)
        bingeBannerContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = GradientDrawable().apply {
                setColor(Color.argb(235, 15, 23, 42))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(2), Color.parseColor("#38BDF8"))
            }
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.END
            ).apply {
                rightMargin = overscanH
                bottomMargin = (overscanV + dp(58)).coerceAtLeast(dp(86))
            }
        }
        bingeBannerTitle = TextView(this).apply {
            text = "⏭️ Nächste Folge in 10 s"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(8))
        }
        val bingeBtnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        bingePlayNowBtn = createDpadFocusableButton("▶ Jetzt abspielen") {
            startPreparedNextEpisode()
        }
        val bingeDismissBtn = createDpadFocusableButton("Abbrechen") {
            dismissBingeBanner()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { leftMargin = dp(8) }
        }
        bingePlayNowBtn.nextFocusRightId = bingeDismissBtn.id
        bingePlayNowBtn.nextFocusLeftId = bingePlayNowBtn.id
        bingePlayNowBtn.nextFocusUpId = bingePlayNowBtn.id
        bingePlayNowBtn.nextFocusDownId = bingePlayNowBtn.id
        bingeDismissBtn.nextFocusLeftId = bingePlayNowBtn.id
        bingeDismissBtn.nextFocusRightId = bingeDismissBtn.id
        bingeDismissBtn.nextFocusUpId = bingeDismissBtn.id
        bingeDismissBtn.nextFocusDownId = bingeDismissBtn.id

        bingeBtnRow.addView(bingePlayNowBtn)
        bingeBtnRow.addView(bingeDismissBtn)
        bingeBannerContainer.addView(bingeBannerTitle)
        bingeBannerContainer.addView(bingeBtnRow)
        rootLayout.addView(bingeBannerContainer)

        // Subtle, non-focusable top-center OSD feedback pill (track switch, audio focus, fallback)
        osdFeedbackTextView = TextView(this).apply {
            isFocusable = false
            isClickable = false
            visibility = View.GONE
            setTextColor(Color.parseColor("#F8FAFC"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                setColor(Color.argb(215, 15, 23, 42))
                cornerRadius = dp(20).toFloat()
                setStroke(dp(1), Color.argb(180, 71, 85, 105))
            }
            setPadding(dp(16), dp(8), dp(16), dp(8))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply {
                topMargin = overscanV.coerceAtLeast(dp(20))
                leftMargin = overscanH
                rightMargin = overscanH
            }
        }
        rootLayout.addView(osdFeedbackTextView)

        // Respect smartphone notches / display cutouts & gesture bars in addition to TV 5% overscan
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            rootLayout.setOnApplyWindowInsetsListener { _, insets ->
                val cutout = insets.displayCutout
                val safeTop = maxOf(overscanV, cutout?.safeInsetTop ?: 0)
                val safeBottom = maxOf(overscanV, cutout?.safeInsetBottom ?: 0)
                val safeLeft = maxOf(overscanH, cutout?.safeInsetLeft ?: 0)
                val safeRight = maxOf(overscanH, cutout?.safeInsetRight ?: 0)
                hudContainer.setPadding(safeLeft, dp(28), safeRight, safeBottom)
                (osdFeedbackTextView.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                    lp.topMargin = safeTop.coerceAtLeast(dp(20))
                    lp.leftMargin = safeLeft
                    lp.rightMargin = safeRight
                    osdFeedbackTextView.layoutParams = lp
                }
                insets
            }
        }

        setContentView(rootLayout)
    }

    private fun createDpadFocusableButton(label: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            id = View.generateViewId()
            text = label
            isAllCaps = false
            minimumHeight = dp(46)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            isFocusable = true
            isFocusableInTouchMode = false
            setPadding(dp(18), dp(10), dp(18), dp(10))
            background = buildButtonDrawable(focused = false)
            setOnFocusChangeListener { v, hasFocus ->
                v.background = buildButtonDrawable(focused = hasFocus)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun buildButtonDrawable(focused: Boolean, selected: Boolean = false): GradientDrawable {
        return GradientDrawable().apply {
            setColor(
                when {
                    focused -> Color.parseColor("#1D4ED8")
                    selected -> Color.parseColor("#1E3A5F")
                    else -> Color.parseColor("#1E293B")
                }
            )
            cornerRadius = dp(10).toFloat()
            setStroke(
                dp(if (focused) 3 else if (selected) 2 else 1),
                when {
                    focused -> Color.parseColor("#FF7A00")
                    selected -> Color.parseColor("#38BDF8")
                    else -> Color.parseColor("#475569")
                }
            )
        }
    }

    private fun isTrackOverlayVisible(): Boolean {
        return ::trackOverlayContainer.isInitialized && trackOverlayContainer.visibility == View.VISIBLE
    }

    private fun setTrackOverlayVisible(visible: Boolean) {
        if (::trackOverlayContainer.isInitialized) {
            trackOverlayContainer.visibility = if (visible) View.VISIBLE else View.GONE
        }
        val focusability = if (visible) {
            ViewGroup.FOCUS_BLOCK_DESCENDANTS
        } else {
            ViewGroup.FOCUS_AFTER_DESCENDANTS
        }
        val accessibility = if (visible) {
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }
        if (::hudContainer.isInitialized) {
            hudContainer.descendantFocusability = focusability
            hudContainer.importantForAccessibility = accessibility
        }
        if (::bingeBannerContainer.isInitialized) {
            bingeBannerContainer.descendantFocusability = focusability
            bingeBannerContainer.importantForAccessibility = accessibility
        }
        if (visible) {
            stopGamepadTriggerSeekRepeat()
            resetTouchGestureState()
        }
    }

    private fun isDescendantOf(view: View?, ancestor: View): Boolean {
        var current: Any? = view
        while (current != null) {
            if (current === ancestor) return true
            current = if (current is View) current.parent else null
        }
        return false
    }

    private fun findFirstFocusableDescendant(root: View): View? {
        if (root.visibility != View.VISIBLE) return null
        if (root !is ViewGroup) {
            return if (root.isFocusable && root.isEnabled) root else null
        }
        if (root.descendantFocusability == ViewGroup.FOCUS_BLOCK_DESCENDANTS) {
            return if (root.isFocusable && root.isEnabled) root else null
        }
        for (i in 0 until root.childCount) {
            val match = findFirstFocusableDescendant(root.getChildAt(i))
            if (match != null) return match
        }
        return null
    }

    private fun chainTrackOverlayFocusRows(rows: List<List<View>>) {
        val visibleRows = rows.map { row ->
            row.filter { it.visibility == View.VISIBLE && it.isFocusable }
        }.filter { it.isNotEmpty() }
        if (visibleRows.isEmpty()) return

        for (row in visibleRows) {
            for (v in row) {
                if (v.id == View.NO_ID) v.id = View.generateViewId()
            }
        }
        for (r in visibleRows.indices) {
            val row = visibleRows[r]
            val prevRow = if (r > 0) visibleRows[r - 1] else null
            val nextRow = if (r < visibleRows.lastIndex) visibleRows[r + 1] else null
            for (c in row.indices) {
                val view = row[c]
                view.nextFocusLeftId = if (c > 0) row[c - 1].id else view.id
                view.nextFocusRightId = if (c < row.lastIndex) row[c + 1].id else view.id
                view.nextFocusUpId = prevRow?.get(c.coerceAtMost(prevRow.lastIndex))?.id ?: view.id
                view.nextFocusDownId = nextRow?.get(c.coerceAtMost(nextRow.lastIndex))?.id ?: view.id
            }
        }
    }

    private fun showHudOverlay(autoHide: Boolean) {
        hudContainer.visibility = View.VISIBLE
        updatePlayPauseButtonLabel()
        updateHudTimeAndProgress()
        if (!isTrackOverlayVisible() && !playPauseButton.hasFocus() && !audioSubTrackButton.hasFocus()) {
            playPauseButton.requestFocus()
        }
        mainHandler.removeCallbacks(hudUpdateRunnable)
        mainHandler.postDelayed(hudUpdateRunnable, 1_000L)
        if (autoHide) {
            scheduleHudAutoHide()
        } else {
            mainHandler.removeCallbacks(hideHudRunnable)
        }
    }

    private fun scheduleHudAutoHide() {
        mainHandler.removeCallbacks(hideHudRunnable)
        mainHandler.postDelayed(hideHudRunnable, HUD_AUTO_HIDE_MS)
    }

    private fun updatePlayPauseButtonLabel() {
        if (!::playPauseButton.isInitialized) return
        val playing = exoPlayer?.playWhenReady == true && exoPlayer?.playbackState != Player.STATE_ENDED
        playPauseButton.text = if (playing) "Pause" else "Wiedergabe"
    }

    private fun updateTitleAndBadgesUi() {
        if (!::titleTextView.isInitialized || !::badgeTextView.isInitialized) return
        val fullTitle = if (episodeTitle.isNotEmpty()) {
            if (seasonNumber > 0 || episodeNumber > 0) {
                "$mediaTitle · S${seasonNumber.toString().padStart(2, '0')}E${episodeNumber.toString().padStart(2, '0')} – $episodeTitle"
            } else {
                "$mediaTitle – $episodeTitle"
            }
        } else {
            mediaTitle
        }
        titleTextView.text = fullTitle

        val src = selectedSource
        val sourceDetails = if (src != null) {
            val encBadge = when (src) {
                is PlayableSourceCandidate.SlabV2 -> "AES-256-CTR-V2 (Slab)"
                is PlayableSourceCandidate.LegacyV1 ->
                    if (src.manifest.isAes256Ctr) "AES-256-CTR" else "1:1-Passthrough"
            }
            val resPart = src.resolution.ifBlank { "Auto" }
            val codecPart = src.codec.ifBlank { src.origMimeType }
            val hdrPart = src.hdr.ifBlank { "SDR" }
            "$resPart · $hdrPart · $codecPart · $encBadge"
        } else {
            ""
        }
        val sessionExtras = mutableListOf<String>()
        if (selectedPlaybackSpeed != DEFAULT_PLAYBACK_SPEED) {
            sessionExtras.add(formatPlaybackSpeedLabel(selectedPlaybackSpeed))
        }
        if (selectedVideoResizeMode != AspectRatioFrameLayout.RESIZE_MODE_FIT) {
            sessionExtras.add(videoResizeModeShortLabel(selectedVideoResizeMode))
        }
        val baseBadge = if (sourceDetails.isNotEmpty()) {
            "$sourceDetails  |  ${hdrCodecReport.summaryBadgeText}"
        } else {
            hdrCodecReport.summaryBadgeText
        }
        badgeTextView.text = if (sessionExtras.isNotEmpty()) {
            "$baseBadge  ·  ${sessionExtras.joinToString(" · ")}"
        } else {
            baseBadge
        }
    }

    private fun updateHudTimeAndProgress() {
        if (!::timeTextView.isInitialized || !::seekProgressBar.isInitialized) return
        val displayedPosMs = if (isScrubbingDebounceActive) {
            scrubbedTargetPositionMs
        } else {
            currentPositionMs
        }
        val durMs = currentDurationMs.coerceAtLeast(0L)
        val prefix = if (isScrubbingDebounceActive) "⏩ " else ""
        timeTextView.text = "$prefix${formatTimeMs(displayedPosMs)} / ${formatTimeMs(durMs)}"

        if (::trickplayPreviewImage.isInitialized) {
            val bmp = trickplaySpriteBitmap
            if (isScrubbingDebounceActive && bmp != null && !bmp.isRecycled) {
                trickplayPreviewImage.setImageBitmap(bmp)
                trickplayPreviewImage.visibility = View.VISIBLE
            } else {
                trickplayPreviewImage.visibility = View.GONE
            }
        }

        if (durMs > 0L) {
            val permille = ((displayedPosMs * 1000L) / durMs).coerceIn(0L, 1000L).toInt()
            seekProgressBar.progress = permille
        } else {
            seekProgressBar.progress = 0
        }
    }

    /**
     * D-Pad overlay for selecting Audio tracks (including Jellyfin FFmpeg AC3/EAC3/DTS tracks)
     * and Subtitle tracks (Forced / Full / Off).
     */
    private fun openTrackSelectionOverlay() {
        val player = exoPlayer ?: return
        val selector = trackSelector ?: return
        mainHandler.removeCallbacks(hideHudRunnable)

        trackListLinear.removeAllViews()

        val headerTitle = TextView(this).apply {
            text = "Tonspur & Untertitel wählen"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(12))
        }
        trackListLinear.addView(headerTitle)

        val tracks = player.currentTracks
        var firstFocusableButton: Button? = null
        val focusRows = mutableListOf<List<View>>()

        // 1. Audio Tracks Section
        val audioHeader = TextView(this).apply {
            text = "Tonspuren (Deutsch bevorzugt · Jellyfin FFmpeg AC3/EAC3/DTS aktiv)"
            setTextColor(Color.parseColor("#93C5FD"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(6), 0, dp(6))
        }
        trackListLinear.addView(audioHeader)

        var audioCount = 0
        for (group in tracks.groups) {
            if (group.type != C.TRACK_TYPE_AUDIO) continue
            for (i in 0 until group.length) {
                if (!group.isTrackSupported(i)) continue
                audioCount++
                val format = group.getTrackFormat(i)
                val isSelected = group.isTrackSelected(i)
                val label = buildAudioTrackLabel(format, audioCount, isSelected)
                val cleanAudioLabel = label.removePrefix("✓ ").trim()
                val btn = createDpadFocusableButton(label) {
                    val override = TrackSelectionOverride(group.mediaTrackGroup, listOf(i))
                    selector.setParameters(
                        selector.buildUponParameters()
                            .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                            .setOverrideForType(override)
                            .build()
                    )
                    closeTrackSelectionOverlay()
                    showOsdFeedback("Tonspur: $cleanAudioLabel")
                }.apply {
                    val lp = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                    lp.bottomMargin = dp(8)
                    layoutParams = lp
                }
                if (firstFocusableButton == null || isSelected) {
                    firstFocusableButton = btn
                }
                trackListLinear.addView(btn)
                focusRows.add(listOf(btn))
            }
        }
        if (audioCount == 0) {
            val emptyAudio = TextView(this).apply {
                text = "Standard-Tonspur aktiv"
                setTextColor(Color.parseColor("#94A3B8"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setPadding(0, 0, 0, dp(8))
            }
            trackListLinear.addView(emptyAudio)
        }

        // 2. Subtitle Tracks Section
        val subHeader = TextView(this).apply {
            text = "Untertitel (Forced-Subtitles & Voll-Untertitel)"
            setTextColor(Color.parseColor("#93C5FD"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(10), 0, dp(6))
        }
        trackListLinear.addView(subHeader)

        val isTextDisabled = selector.parameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
        val subOffBtn = createDpadFocusableButton(
            if (isTextDisabled) "✓ Untertitel Aus" else "Untertitel Aus"
        ) {
            userChangedTextTrackManually = true
            selector.setParameters(
                selector.buildUponParameters()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
            )
            closeTrackSelectionOverlay()
            showOsdFeedback("Untertitel: Aus")
        }.apply {
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            lp.bottomMargin = dp(8)
            layoutParams = lp
        }
        trackListLinear.addView(subOffBtn)
        focusRows.add(listOf(subOffBtn))
        if (firstFocusableButton == null) {
            firstFocusableButton = subOffBtn
        }

        var subCount = 0
        for (group in tracks.groups) {
            if (group.type != C.TRACK_TYPE_TEXT) continue
            for (i in 0 until group.length) {
                if (!group.isTrackSupported(i)) continue
                subCount++
                val format = group.getTrackFormat(i)
                val isSelected = !isTextDisabled && group.isTrackSelected(i)
                val label = buildSubtitleTrackLabel(format, subCount, isSelected)
                val cleanSubLabel = label.removePrefix("✓ ").trim()
                val btn = createDpadFocusableButton(label) {
                    userChangedTextTrackManually = true
                    val override = TrackSelectionOverride(group.mediaTrackGroup, listOf(i))
                    selector.setParameters(
                        selector.buildUponParameters()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                            .setOverrideForType(override)
                            .build()
                    )
                    closeTrackSelectionOverlay()
                    showOsdFeedback("Untertitel: $cleanSubLabel")
                }.apply {
                    val lp = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                    lp.bottomMargin = dp(8)
                    layoutParams = lp
                }
                trackListLinear.addView(btn)
                focusRows.add(listOf(btn))
            }
        }

        // 3. Kino-Sync (Bluetooth Audio Delay ±500 ms & Subtitle Offset ±5.0 s, Step 5.5)
        val syncHeader = TextView(this).apply {
            text = "Kino-Sync (Bluetooth-Audio ±500 ms & Untertitel ±5,0 s)"
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(12), 0, dp(6))
        }
        val syncStatusView = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setPadding(0, 0, 0, dp(6))
        }
        fun refreshSyncLabel() {
            val aMs = audioDelayProcessor.getOffsetMs()
            val sMs = subtitleOffsetMs
            syncStatusView.text = "Bluetooth-Audio-Offset: ${if (aMs >= 0) "+$aMs" else "$aMs"} ms · Untertitel-Offset: ${if (sMs >= 0) "+$sMs" else "$sMs"} ms"
        }
        refreshSyncLabel()
        trackListLinear.addView(syncHeader)
        trackListLinear.addView(syncStatusView)

        val audioStepRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val stepLp = {
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(6)
                bottomMargin = dp(8)
            }
        }
        val audioStepButtons = mutableListOf<View>()
        listOf(
            "Audio -25ms" to -25,
            "Audio 0" to Int.MIN_VALUE,
            "Audio +25ms" to 25
        ).forEach { (lbl, delta) ->
            val stepBtn = createDpadFocusableButton(lbl) {
                val next = if (delta == Int.MIN_VALUE) 0 else audioDelayProcessor.getOffsetMs() + delta
                val saved = BluetoothAudioDelayProcessor.saveAudioOffsetMs(this, next)
                audioDelayProcessor.setOffsetMs(saved)
                refreshSyncLabel()
            }
            audioStepRow.addView(stepBtn, stepLp())
            audioStepButtons.add(stepBtn)
        }
        trackListLinear.addView(audioStepRow)
        focusRows.add(audioStepButtons)

        val subStepRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val subStepButtons = mutableListOf<View>()
        listOf(
            "Sub -0.1s" to -100,
            "Sub 0" to Int.MIN_VALUE,
            "Sub +0.1s" to 100
        ).forEach { (lbl, delta) ->
            val stepBtn = createDpadFocusableButton(lbl) {
                val next = if (delta == Int.MIN_VALUE) 0 else subtitleOffsetMs + delta
                subtitleOffsetMs = BluetoothAudioDelayProcessor.saveSubtitleOffsetMs(this, next)
                refreshSyncLabel()
            }
            subStepRow.addView(stepBtn, stepLp())
            subStepButtons.add(stepBtn)
        }
        trackListLinear.addView(subStepRow)
        focusRows.add(subStepButtons)

        // 4. Stufe 1.1 Wohnzimmer-Luxus (Nachtmodus / Dialog-Boost, 24p AFR, Binge-Preload)
        val luxuryHeader = TextView(this).apply {
            text = "Wohnzimmer-Kino (Stufe 1.1)"
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(10), 0, dp(6))
        }
        trackListLinear.addView(luxuryHeader)

        val btnFullLp = {
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
        }
        var nightBtnRef: Button? = null
        val nightBtn = createDpadFocusableButton(
            if (nightModeEnabled) "🌙 Nachtmodus / Dialog-Boost: AN ✓" else "🌙 Nachtmodus / Dialog-Boost: AUS"
        ) {
            nightModeEnabled = !nightModeEnabled
            BluetoothAudioDelayProcessor.saveNightModeEnabled(this, nightModeEnabled)
            if (nightModeEnabled) {
                applyNightModeAudioEffect(activeAudioSessionId)
            } else {
                releaseNightModeAudioEffect()
            }
            nightBtnRef?.text = if (nightModeEnabled) "🌙 Nachtmodus / Dialog-Boost: AN ✓" else "🌙 Nachtmodus / Dialog-Boost: AUS"
        }
        nightBtnRef = nightBtn
        trackListLinear.addView(nightBtn, btnFullLp())
        focusRows.add(listOf(nightBtn))

        var afrBtnRef: Button? = null
        val afrBtn = createDpadFocusableButton(
            if (afr24pEnabled) "🎞️ 24p Auto-Frame-Rate (AFR): AN ✓" else "🎞️ 24p Auto-Frame-Rate (AFR): AUS"
        ) {
            afr24pEnabled = !afr24pEnabled
            BluetoothAudioDelayProcessor.saveAfr24pEnabled(this, afr24pEnabled)
            if (afr24pEnabled) {
                exoPlayer?.currentTracks?.let { maybeApply24pAfrFromTracks(it) }
            } else {
                resetSurfaceFrameRateIfApplied()
            }
            afrBtnRef?.text = if (afr24pEnabled) "🎞️ 24p Auto-Frame-Rate (AFR): AN ✓" else "🎞️ 24p Auto-Frame-Rate (AFR): AUS"
        }
        afrBtnRef = afrBtn
        trackListLinear.addView(afrBtn, btnFullLp())
        focusRows.add(listOf(afrBtn))

        var bingeBtnRef: Button? = null
        val bingeBtn = createDpadFocusableButton(
            if (bingePreloadEnabled) "⏭️ Binge-Autoplay (Nächste Folge): AN ✓" else "⏭️ Binge-Autoplay (Nächste Folge): AUS"
        ) {
            bingePreloadEnabled = !bingePreloadEnabled
            BluetoothAudioDelayProcessor.saveBingePreloadEnabled(this, bingePreloadEnabled)
            if (!bingePreloadEnabled) dismissBingeBanner()
            bingeBtnRef?.text = if (bingePreloadEnabled) "⏭️ Binge-Autoplay (Nächste Folge): AN ✓" else "⏭️ Binge-Autoplay (Nächste Folge): AUS"
        }
        bingeBtnRef = bingeBtn
        trackListLinear.addView(bingeBtn, btnFullLp())
        focusRows.add(listOf(bingeBtn))

        // 5. Bildformat (Fit / Zoom / Fill) — synchronisiert mit 2-Finger-Pinch-to-Zoom
        val aspectStatusView = TextView(this).apply {
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(10), 0, dp(6))
        }
        val aspectRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val aspectButtons = mutableListOf<View>()
        val aspectModeSpecs = listOf(
            AspectRatioFrameLayout.RESIZE_MODE_FIT to "Fit",
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM to "Zoom",
            AspectRatioFrameLayout.RESIZE_MODE_FILL to "Fill"
        )
        val aspectButtonPairs = mutableListOf<Pair<Int, Button>>()
        fun refreshAspectButtons() {
            aspectStatusView.text = videoResizeModeOsdLabel(selectedVideoResizeMode)
            for ((mode, shortLabel) in aspectModeSpecs) {
                val btn = aspectButtonPairs.firstOrNull { it.first == mode }?.second ?: continue
                val isSelected = selectedVideoResizeMode == mode
                btn.text = if (isSelected) "✓ $shortLabel" else shortLabel
                btn.background = buildButtonDrawable(focused = btn.hasFocus(), selected = isSelected)
            }
        }
        aspectModeSpecs.forEachIndexed { idx, (mode, shortLabel) ->
            val btn = createDpadFocusableButton(shortLabel) {
                applyVideoResizeMode(mode, showOsd = true)
                refreshAspectButtons()
            }.apply {
                minWidth = 0
                minimumWidth = 0
                maxLines = 1
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                setPadding(dp(8), dp(10), dp(8), dp(10))
                setOnFocusChangeListener { v, hasFocus ->
                    v.background = buildButtonDrawable(focused = hasFocus, selected = selectedVideoResizeMode == mode)
                }
            }
            aspectButtonPairs.add(mode to btn)
            val lp = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = if (idx < aspectModeSpecs.lastIndex) dp(6) else 0
                bottomMargin = dp(8)
            }
            aspectRow.addView(btn, lp)
            aspectButtons.add(btn)
        }
        refreshAspectButtons()
        trackListLinear.addView(aspectStatusView)
        trackListLinear.addView(aspectRow)
        focusRows.add(aspectButtons)

        // 6. Wiedergabegeschwindigkeit (0.75× / 1.0× / 1.25× / 1.5× / 2.0×)
        val speedStatusView = TextView(this).apply {
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(8), 0, dp(6))
        }
        val speedRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val speedButtons = mutableListOf<View>()
        val speedButtonPairs = mutableListOf<Pair<Float, Button>>()
        fun refreshSpeedButtons() {
            speedStatusView.text = "Wiedergabegeschwindigkeit: ${formatPlaybackSpeedLabel(selectedPlaybackSpeed)}"
            for ((spd, btn) in speedButtonPairs) {
                val isSelected = abs(selectedPlaybackSpeed - spd) < 0.01f
                val lbl = formatPlaybackSpeedLabel(spd)
                btn.text = if (isSelected) "✓$lbl" else lbl
                btn.background = buildButtonDrawable(focused = btn.hasFocus(), selected = isSelected)
            }
        }
        SUPPORTED_PLAYBACK_SPEEDS.forEachIndexed { idx, spd ->
            val lbl = formatPlaybackSpeedLabel(spd)
            val btn = createDpadFocusableButton(lbl) {
                applyPlaybackSpeed(spd, showOsd = true)
                refreshSpeedButtons()
            }.apply {
                minWidth = 0
                minimumWidth = 0
                maxLines = 1
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(4), dp(10), dp(4), dp(10))
                setOnFocusChangeListener { v, hasFocus ->
                    v.background = buildButtonDrawable(
                        focused = hasFocus,
                        selected = abs(selectedPlaybackSpeed - spd) < 0.01f
                    )
                }
            }
            speedButtonPairs.add(spd to btn)
            val lp = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = if (idx < SUPPORTED_PLAYBACK_SPEEDS.lastIndex) dp(5) else 0
                bottomMargin = dp(8)
            }
            speedRow.addView(btn, lp)
            speedButtons.add(btn)
        }
        refreshSpeedButtons()
        trackListLinear.addView(speedStatusView)
        trackListLinear.addView(speedRow)
        focusRows.add(speedButtons)

        val closeBtn = createDpadFocusableButton("Schließen (Zurück)") {
            closeTrackSelectionOverlay()
        }.apply {
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            lp.topMargin = dp(10)
            layoutParams = lp
        }
        trackListLinear.addView(closeBtn)
        focusRows.add(listOf(closeBtn))

        chainTrackOverlayFocusRows(focusRows)
        setTrackOverlayVisible(true)
        (firstFocusableButton ?: closeBtn).requestFocus()
    }

    private fun closeTrackSelectionOverlay() {
        setTrackOverlayVisible(false)
        val shouldAutoHide = exoPlayer?.playWhenReady == true && exoPlayer?.playbackState != Player.STATE_ENDED
        showHudOverlay(autoHide = shouldAutoHide)
        audioSubTrackButton.requestFocus()
    }

    private fun buildAudioTrackLabel(format: Format, index: Int, selected: Boolean): String {
        val prefix = if (selected) "✓ " else ""
        val lang = (format.language ?: "und").uppercase(Locale.ROOT)
        val langTag = if (isGermanLanguageTag(format.language)) "$lang (Deutsch)" else lang
        val labelPart = format.label?.takeIf { it.isNotBlank() } ?: "Tonspur #$index"
        val channels = if (format.channelCount != Format.NO_VALUE) "${format.channelCount}ch" else ""
        val mime = (format.sampleMimeType ?: "").substringAfterLast('/').uppercase(Locale.ROOT)
        return listOf(prefix + labelPart, langTag, mime, channels)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
    }

    private fun buildSubtitleTrackLabel(format: Format, index: Int, selected: Boolean): String {
        val prefix = if (selected) "✓ " else ""
        val lang = (format.language ?: "und").uppercase(Locale.ROOT)
        val langTag = if (isGermanLanguageTag(format.language)) "$lang (Deutsch)" else lang
        val isForced = (format.selectionFlags and C.SELECTION_FLAG_FORCED) != 0 ||
            (format.label?.lowercase(Locale.ROOT)?.contains("forced") == true)
        val forcedBadge = if (isForced) "FORCED" else ""
        val labelPart = format.label?.takeIf { it.isNotBlank() } ?: "Untertitel #$index"
        return listOf(prefix + labelPart, langTag, forcedBadge)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
    }

    private fun formatTimeMs(ms: Long): String {
        val totalSec = (ms.coerceAtLeast(0L) / 1_000L)
        val hours = totalSec / 3600L
        val minutes = (totalSec % 3600L) / 60L
        val seconds = totalSec % 60L
        return if (hours > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.US, "%02d:%02d", minutes, seconds)
        }
    }

    private fun preloadOptionalRgb565TrickplayBitmap(spriteUri: String?) {
        if (::trickplayPreviewImage.isInitialized) {
            trickplayPreviewImage.setImageDrawable(null)
            trickplayPreviewImage.visibility = View.GONE
        }
        val old = trickplaySpriteBitmap
        trickplaySpriteBitmap = null
        if (old != null && !old.isRecycled) {
            try { old.recycle() } catch (_e: Exception) {}
        }
        val cleanUrl = spriteUri?.trim().orEmpty()
        if (!cleanUrl.startsWith("https://", ignoreCase = true) || progressIoExecutor.isShutdown) return
        try {
            progressIoExecutor.execute {
                try {
                    val req = okhttp3.Request.Builder().url(cleanUrl).get().build()
                    authClient.httpClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) return@execute
                        val body = resp.body ?: return@execute
                        val bytes = body.byteStream().use { stream ->
                            readBoundedStreamBytes(
                                input = stream,
                                maxBytes = TRICKPLAY_MAX_BYTES,
                                declaredContentLength = body.contentLength()
                            )
                        } ?: return@execute
                        val opts = BitmapFactory.Options().apply {
                            inPreferredConfig = Bitmap.Config.RGB_565
                            inSampleSize = 2
                        }
                        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return@execute
                        mainHandler.post {
                            if (isFinishing || isDestroyed || activityDestroyed) {
                                if (!decoded.isRecycled) {
                                    try { decoded.recycle() } catch (_e: Exception) {}
                                }
                                return@post
                            }
                            if (::trickplayPreviewImage.isInitialized) {
                                trickplayPreviewImage.setImageDrawable(null)
                            }
                            val prev = trickplaySpriteBitmap
                            trickplaySpriteBitmap = decoded
                            if (prev != null && prev !== decoded && !prev.isRecycled) {
                                try { prev.recycle() } catch (_e: Exception) {}
                            }
                        }
                    }
                } catch (_e: Exception) {
                }
            }
        } catch (_e: Exception) {
        }
    }

    private fun applyNightModeAudioEffect(audioSessionId: Int) {
        releaseNightModeAudioEffect()
        if (!nightModeEnabled || audioSessionId <= 0) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val dp = safeActivateAudioEffect(
                create = {
                    val cfg = DynamicsProcessing.Config.Builder(
                        DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                        2,
                        false, 0,
                        true, 3,
                        false, 0,
                        true
                    ).build()
                    DynamicsProcessing(0, audioSessionId, cfg)
                },
                configureAndEnable = { it.enabled = true },
                release = { it.release() }
            )
            if (dp != null) {
                dynamicsProcessing = dp
                return
            }
        }
        loudnessEnhancer = safeActivateAudioEffect(
            create = { LoudnessEnhancer(audioSessionId) },
            configureAndEnable = { le ->
                le.setTargetGain(450) // +4.5 dB sanfter Dialog-Boost für 5.1->Stereo Downmix
                le.enabled = true
            },
            release = { it.release() }
        )
    }

    private fun releaseNightModeAudioEffect() {
        val dpRef = dynamicsProcessing
        dynamicsProcessing = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            safeReleaseAudioEffect(
                effect = dpRef as? DynamicsProcessing,
                disable = { it.enabled = false },
                release = { it.release() }
            )
        }
        val leRef = loudnessEnhancer
        loudnessEnhancer = null
        safeReleaseAudioEffect(
            effect = leRef,
            disable = { it.enabled = false },
            release = { it.release() }
        )
    }

    private fun maybeApply24pAfrFromTracks(tracks: Tracks) {
        if (!afr24pEnabled || Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !::videoSurfaceView.isInitialized) return
        val videoFormat = tracks.groups
            .firstOrNull { it.type == C.TRACK_TYPE_VIDEO && it.isSelected }
            ?.let { grp -> (0 until grp.length).firstOrNull { grp.isTrackSelected(it) }?.let { grp.getTrackFormat(it) } }
            ?: return
        val fps = videoFormat.frameRate
        if (fps <= 0f || !BluetoothAudioDelayProcessor.isCinema24pFrameRate(fps)) return
        if (kotlin.math.abs(lastAppliedFrameRateHz - fps) < 0.05f) return
        runCatching {
            val surface = videoSurfaceView.holder?.surface ?: return
            if (!surface.isValid) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                surface.setFrameRate(
                    fps,
                    Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE,
                    Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS
                )
            } else {
                @Suppress("DEPRECATION")
                surface.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE)
            }
            lastAppliedFrameRateHz = fps
        }
    }

    private fun resetSurfaceFrameRateIfApplied() {
        if (lastAppliedFrameRateHz <= 0f || Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !::videoSurfaceView.isInitialized) {
            lastAppliedFrameRateHz = 0f
            return
        }
        runCatching {
            val surface = videoSurfaceView.holder?.surface
            if (surface != null && surface.isValid) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    surface.setFrameRate(
                        0f,
                        Surface.FRAME_RATE_COMPATIBILITY_DEFAULT,
                        Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS
                    )
                } else {
                    @Suppress("DEPRECATION")
                    surface.setFrameRate(0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                }
            }
        }
        lastAppliedFrameRateHz = 0f
    }

    private fun checkAndTriggerBingePreloadIfReady() {
        val isEpisode = seasonNumber > 0 && episodeNumber > 0 && mediaId.isNotEmpty()
        if (!isEpisode || !bingePreloadEnabled) return
        val dur = currentDurationMs
        val pos = currentPositionMs
        if (dur >= 60_000L && pos.toDouble() / dur.toDouble() >= 0.85 && !nextEpisodeLookupDone && !progressIoExecutor.isShutdown) {
            nextEpisodeLookupDone = true
            val targetEp = episodeNumber + 1
            val targetSeason = seasonNumber
            val mId = mediaId
            val pId = profileId
            val mTitle = mediaTitle
            progressIoExecutor.execute {
                try {
                    val activeProfile = HouseholdProfileStore.getActiveProfile(this@PlayerActivity)
                    val pinUnlocked = HouseholdProfileStore.isActivePinUnlocked(this@PlayerActivity)
                    val dbFskAge = try { catalogDb.resolveMediaFskAge(mId) } catch (_: Exception) { null }
                    val fskBlocked = if (dbFskAge != null) {
                        !HouseholdProfileStore.isContentAllowed(dbFskAge, activeProfile, pinUnlocked)
                    } else {
                        (activeProfile.isGuest || activeProfile.maxFskAge < 18) && !pinUnlocked
                    }
                    if (fskBlocked) {
                        return@execute
                    }
                    val nextJsonStr = catalogDb.getMediaSourcesJson(mId, targetSeason, targetEp)
                    val nextObj = JSONObject(nextJsonStr)
                    if (nextObj.optBoolean("ok", false)) {
                        val nextSources = nextObj.optJSONArray("sources")
                        if (nextSources != null && nextSources.length() > 0) {
                            val nextPayload = JSONObject().apply {
                                put("schema_version", nextObj.optInt("schema_version", 1))
                                put("media_id", mId)
                                put("profile_id", pId)
                                put("season", targetSeason)
                                put("episode", targetEp)
                                put("title", mTitle)
                                if (dbFskAge != null) put("fsk_age", dbFskAge)
                                put("resume_position_sec", 0)
                                put("start_from_beginning", true)
                                put("sources", nextSources)
                            }.toString()
                            preparedNextEpisodeLabel = String.format(Locale.US, "S%02dE%02d", targetSeason, targetEp)
                            preparedNextEpisodePayloadJson = nextPayload
                        }
                    }
                } catch (_e: Exception) {
                }
            }
        }

        val hasNext = !preparedNextEpisodePayloadJson.isNullOrBlank()
        if (!bingeCountdownActive && BluetoothAudioDelayProcessor.shouldTriggerBingePrompt(
                positionMs = pos,
                durationMs = dur,
                isEpisode = true,
                hasNextEpisode = hasNext,
                bingeEnabled = bingePreloadEnabled,
                dismissed = bingeDismissedForEpisode
            )
        ) {
            bingeCountdownActive = true
            bingeCountdownSec = BluetoothAudioDelayProcessor.BINGE_COUNTDOWN_SECONDS
            if (::bingeBannerContainer.isInitialized) {
                bingeBannerContainer.visibility = View.VISIBLE
                if (trackOverlayContainer.visibility != View.VISIBLE) {
                    bingePlayNowBtn.requestFocus()
                }
            }
            mainHandler.removeCallbacks(bingeCountdownRunnable)
            mainHandler.post(bingeCountdownRunnable)
        }
    }

    private fun dismissBingeBanner() {
        bingeDismissedForEpisode = true
        bingeCountdownActive = false
        mainHandler.removeCallbacks(bingeCountdownRunnable)
        if (::bingeBannerContainer.isInitialized) {
            bingeBannerContainer.visibility = View.GONE
        }
    }

    private fun startPreparedNextEpisode() {
        val nextPayload = preparedNextEpisodePayloadJson ?: return
        mainHandler.removeCallbacks(bingeCountdownRunnable)
        bingeCountdownActive = false
        if (::bingeBannerContainer.isInitialized) {
            bingeBannerContainer.visibility = View.GONE
        }
        setTrackOverlayVisible(false)
        hideHudImmediately()
        persistProgressAndDispatchWorkManager(awaitFlush = false)
        releaseMediaSessionAndPlayerInOnStop()
        zeroizeCandidates(sourcesList)
        sourcesList = emptyList()
        selectedSource = null
        userChangedTextTrackManually = false
        nextEpisodeLookupDone = false
        bingeDismissedForEpisode = false
        preparedNextEpisodePayloadJson = null
        val activeProfileNow = HouseholdProfileStore.getActiveProfile(this)
        val pinUnlockedNow = HouseholdProfileStore.isActivePinUnlocked(this)
        val nextFsk = try {
            val obj = JSONObject(nextPayload)
            if (obj.has("fsk_age") && !obj.isNull("fsk_age")) obj.optInt("fsk_age", -1).takeIf { it >= 0 } else null
        } catch (_: Exception) { null }
        val nextFskBlocked = if (nextFsk != null) {
            !HouseholdProfileStore.isContentAllowed(nextFsk, activeProfileNow, pinUnlockedNow)
        } else {
            (activeProfileNow.isGuest || activeProfileNow.maxFskAge < 18) && !pinUnlockedNow
        }
        if (nextFskBlocked) {
            finish()
            return
        }
        val parsed = parsePlayPayloadJson(nextPayload)
        if (parsed != null) {
            currentPositionMs = 0L
            shouldPlayWhenReady = true
            if (::aspectRatioFrameLayout.isInitialized) {
                aspectRatioFrameLayout.resizeMode = selectedVideoResizeMode
            }
            initializeExoPlayerAndMediaSession()
        } else {
            finish()
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }
}
