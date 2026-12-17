package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CinemaOffsetProcessorTest {

    @Test
    fun audioAndSubtitleOffsets_clampAndSnapToExactSteps() {
        assertEquals(0, BluetoothAudioDelayProcessor.clampAudioOffsetMs(0))
        assertEquals(25, BluetoothAudioDelayProcessor.clampAudioOffsetMs(20))
        assertEquals(-500, BluetoothAudioDelayProcessor.clampAudioOffsetMs(-900))
        assertEquals(500, BluetoothAudioDelayProcessor.clampAudioOffsetMs(750))

        assertEquals(100, BluetoothAudioDelayProcessor.clampSubtitleOffsetMs(120))
        assertEquals(-5000, BluetoothAudioDelayProcessor.clampSubtitleOffsetMs(-9999))
        assertEquals(5000, BluetoothAudioDelayProcessor.clampSubtitleOffsetMs(9999))
    }

    @Test
    fun ringBufferDelayBytes_respectsFrameAlignmentAnd256KibCap() {
        // 48 kHz stereo PCM16 (4 bytes/frame), 100 ms -> 4800 frames * 4 = 19,200 bytes
        val b100 = BluetoothAudioDelayProcessor.computeDelayBytes(48_000, 4, 100)
        assertEquals(19_200, b100)
        assertEquals(0, b100 % 4)

        // 500 ms * 6ch * 48kHz * 2B = 288,000 B -> capped strictly <= 256 KiB and frame-aligned
        val bCap = BluetoothAudioDelayProcessor.computeDelayBytes(48_000, 12, 500)
        assertTrue(bCap <= BluetoothAudioDelayProcessor.MAX_RING_BUFFER_BYTES)
        assertEquals(0, bCap % 12)
        assertEquals(0, BluetoothAudioDelayProcessor.computeDelayBytes(48_000, 4, -200))
    }
}
