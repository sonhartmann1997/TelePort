package com.teleport.app

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.abs

/**
 * TelePort V2.0 – Step 5.5: Lightweight Media3 Bluetooth Audio Delay Processor & Sub/Audio Offset Helper.
 *
 * - Stores Audio offset (`-500..+500 ms` in `25 ms` steps) and Subtitle offset (`-5000..+5000 ms` in `100 ms` steps)
 *   per `SharedPreferences("teleport_player_cinema_v1")`.
 * - Positive audio delay uses a compact ring buffer capped strictly at `MAX_RING_BUFFER_BYTES = 262_144` (256 KiB)
 *   so 1-GB Fire TV sticks never experience heap pressure.
 */
@UnstableApi
class BluetoothAudioDelayProcessor(
    initialDelayMs: Int = 0
) : BaseAudioProcessor() {

    companion object {
        const val MIN_AUDIO_OFFSET_MS = -500
        const val MAX_AUDIO_OFFSET_MS = 500
        const val AUDIO_STEP_MS = 25

        const val MIN_SUB_OFFSET_MS = -5000
        const val MAX_SUB_OFFSET_MS = 5000
        const val SUB_STEP_MS = 100

        const val MAX_RING_BUFFER_BYTES = 256 * 1024 // 256 KiB cap for 1-GB Fire TV RAM safety
        const val BINGE_PRELOAD_RATIO_THRESHOLD = 0.93
        const val BINGE_COUNTDOWN_SECONDS = 10
        private const val PREFS_NAME = "teleport_player_cinema_v1"
        private const val KEY_AUDIO_OFFSET_MS = "audio_offset_ms"
        private const val KEY_SUB_OFFSET_MS = "sub_offset_ms"
        private const val PREF_NIGHT_MODE_ENABLED = "night_mode_enabled"
        private const val PREF_AFR_24P_ENABLED = "afr_24p_enabled"
        private const val PREF_BINGE_PRELOAD_ENABLED = "binge_preload_enabled"

        fun clampAudioOffsetMs(rawMs: Int): Int {
            val snapped = (Math.round(rawMs / AUDIO_STEP_MS.toFloat()) * AUDIO_STEP_MS)
            return snapped.coerceIn(MIN_AUDIO_OFFSET_MS, MAX_AUDIO_OFFSET_MS)
        }

        fun clampSubtitleOffsetMs(rawMs: Int): Int {
            val snapped = (Math.round(rawMs / SUB_STEP_MS.toFloat()) * SUB_STEP_MS)
            return snapped.coerceIn(MIN_SUB_OFFSET_MS, MAX_SUB_OFFSET_MS)
        }

        fun computeDelayBytes(sampleRate: Int, bytesPerFrame: Int, delayMs: Int): Int {
            if (delayMs <= 0 || sampleRate <= 0 || bytesPerFrame <= 0) return 0
            val frames = (sampleRate.toLong() * delayMs.toLong()) / 1000L
            val rawBytes = frames * bytesPerFrame.toLong()
            val maxAligned = (MAX_RING_BUFFER_BYTES / bytesPerFrame) * bytesPerFrame
            return rawBytes.coerceIn(0L, maxAligned.toLong()).toInt()
        }

        fun loadAudioOffsetMs(context: Context): Int {
            val v = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getInt(KEY_AUDIO_OFFSET_MS, 0)
            return clampAudioOffsetMs(v)
        }

        fun saveAudioOffsetMs(context: Context, offsetMs: Int): Int {
            val clamped = clampAudioOffsetMs(offsetMs)
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putInt(KEY_AUDIO_OFFSET_MS, clamped)
                .apply()
            return clamped
        }

        fun loadSubtitleOffsetMs(context: Context): Int {
            val v = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getInt(KEY_SUB_OFFSET_MS, 0)
            return clampSubtitleOffsetMs(v)
        }

        fun saveSubtitleOffsetMs(context: Context, offsetMs: Int): Int {
            val clamped = clampSubtitleOffsetMs(offsetMs)
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putInt(KEY_SUB_OFFSET_MS, clamped)
                .apply()
            return clamped
        }

        fun loadNightModeEnabled(context: Context): Boolean {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(PREF_NIGHT_MODE_ENABLED, false)
        }

        fun saveNightModeEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_NIGHT_MODE_ENABLED, enabled)
                .apply()
        }

        fun loadAfr24pEnabled(context: Context): Boolean {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(PREF_AFR_24P_ENABLED, false)
        }

        fun saveAfr24pEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_AFR_24P_ENABLED, enabled)
                .apply()
        }

        fun loadBingePreloadEnabled(context: Context): Boolean {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(PREF_BINGE_PRELOAD_ENABLED, true)
        }

        fun saveBingePreloadEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_BINGE_PRELOAD_ENABLED, enabled)
                .apply()
        }

        fun isCinema24pFrameRate(fps: Float): Boolean {
            return fps in 23.5f..24.5f
        }

        fun shouldTriggerBingePrompt(
            positionMs: Long,
            durationMs: Long,
            isEpisode: Boolean,
            hasNextEpisode: Boolean,
            bingeEnabled: Boolean,
            dismissed: Boolean
        ): Boolean {
            if (!isEpisode || !hasNextEpisode || !bingeEnabled || dismissed) return false
            if (durationMs < 60_000L || positionMs <= 0L) return false
            val progressRatio = positionMs.toDouble() / durationMs.toDouble()
            return progressRatio >= BINGE_PRELOAD_RATIO_THRESHOLD
        }
    }

    @Volatile
    private var delayMs: Int = clampAudioOffsetMs(initialDelayMs)
    private var ringBuffer: ByteArray = ByteArray(0)
    private var ringSizeBytes: Int = 0
    private var ringWritePos: Int = 0
    private var ringFilledBytes: Int = 0
    private var bytesPerFrame: Int = 4

    fun setOffsetMs(offsetMs: Int) {
        delayMs = clampAudioOffsetMs(offsetMs)
        rebuildRingForActiveFormat()
    }

    fun getOffsetMs(): Int = delayMs

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        bytesPerFrame = inputAudioFormat.bytesPerFrame.coerceAtLeast(2)
        rebuildRingForActiveFormat()
        return inputAudioFormat
    }

    private fun rebuildRingForActiveFormat() {
        val positiveMs = delayMs.coerceAtLeast(0)
        val needed = computeDelayBytes(inputAudioFormat.sampleRate, bytesPerFrame, positiveMs)
        if (needed <= 0) {
            ringSizeBytes = 0
            ringWritePos = 0
            ringFilledBytes = 0
            ringBuffer = ByteArray(0)
        } else if (needed != ringSizeBytes) {
            ringBuffer = ByteArray(needed)
            ringSizeBytes = needed
            ringWritePos = 0
            ringFilledBytes = 0
        }
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining <= 0) return
        val targetRing = ringSizeBytes
        if (targetRing <= 0) {
            val out = replaceOutputBuffer(remaining)
            out.put(inputBuffer)
            out.flip()
            return
        }

        val out = replaceOutputBuffer(remaining)
        val step = abs(1)
        while (inputBuffer.hasRemaining()) {
            val inByte = inputBuffer.get()
            if (ringFilledBytes < targetRing) {
                out.put(0.toByte())
                ringBuffer[ringWritePos] = inByte
                ringWritePos = (ringWritePos + step) % targetRing
                ringFilledBytes++
            } else {
                val delayedByte = ringBuffer[ringWritePos]
                ringBuffer[ringWritePos] = inByte
                ringWritePos = (ringWritePos + step) % targetRing
                out.put(delayedByte)
            }
        }
        out.flip()
    }

    override fun onFlush() {
        ringWritePos = 0
        ringFilledBytes = 0
        if (ringBuffer.isNotEmpty()) ringBuffer.fill(0)
    }

    override fun onReset() {
        ringSizeBytes = 0
        ringWritePos = 0
        ringFilledBytes = 0
        ringBuffer = ByteArray(0)
    }
}
