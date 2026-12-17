package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate

class LivingRoomLuxuryTest {

    @Test
    fun posterDiet_rewritesHighResUrlsOnlyForLowRamOrTvDevices() {
        val posterOrig = "https://image.tmdb.org/t/p/original/abc123.jpg"
        val posterW500 = "https://image.tmdb.org/t/p/w500/abc123.jpg"
        val backdropW1280 = "https://image.tmdb.org/t/p/w1280/bg999.jpg"

        assertEquals(
            "https://image.tmdb.org/t/p/w780/abc123.jpg",
            TeleportImageCache.optimizeTmdbUrlForLowRam(posterOrig, isLowRamOrTv = true)
        )
        assertEquals(
            "https://image.tmdb.org/t/p/w342/abc123.jpg",
            TeleportImageCache.optimizeTmdbUrlForLowRam(posterW500, isLowRamOrTv = true)
        )
        assertEquals(
            "https://image.tmdb.org/t/p/w780/bg999.jpg",
            TeleportImageCache.optimizeTmdbUrlForLowRam(backdropW1280, isLowRamOrTv = true)
        )
        // High-RAM devices keep requested size untouched
        assertEquals(
            posterW500,
            TeleportImageCache.optimizeTmdbUrlForLowRam(posterW500, isLowRamOrTv = false)
        )
    }

    @Test
    fun bundledTlsRoots_includeValidIsrgX1X2AndGtsR1R4PemCertificates() {
        val cf = CertificateFactory.getInstance("X.509")
        val rawDir = File("src/main/res/raw")
        val names = listOf("isrg_root_x1.pem", "isrg_root_x2.pem", "gts_root_r1.pem", "gts_root_r4.pem")
        for (name in names) {
            val file = File(rawDir, name)
            assertTrue("Missing bundled root certificate: ${file.absolutePath}", file.isFile)
            val cert = file.inputStream().use { cf.generateCertificate(it) } as X509Certificate
            assertTrue("Root certificate $name must have positive serial", cert.serialNumber.signum() > 0)
        }
    }

    @Test
    fun bingePreload_triggersOnlyAt93PercentForEpisodesWhenEnabledAndNotDismissed() {
        assertTrue(BluetoothAudioDelayProcessor.isCinema24pFrameRate(23.976f))
        assertTrue(BluetoothAudioDelayProcessor.isCinema24pFrameRate(24.0f))
        assertFalse(BluetoothAudioDelayProcessor.isCinema24pFrameRate(60.0f))

        assertTrue(
            BluetoothAudioDelayProcessor.shouldTriggerBingePrompt(
                positionMs = 2_800_000L,
                durationMs = 3_000_000L, // 93.3%
                isEpisode = true,
                hasNextEpisode = true,
                bingeEnabled = true,
                dismissed = false
            )
        )
        assertFalse(
            BluetoothAudioDelayProcessor.shouldTriggerBingePrompt(
                positionMs = 2_500_000L,
                durationMs = 3_000_000L, // 83.3%
                isEpisode = true,
                hasNextEpisode = true,
                bingeEnabled = true,
                dismissed = false
            )
        )
        assertFalse(
            BluetoothAudioDelayProcessor.shouldTriggerBingePrompt(
                positionMs = 2_900_000L,
                durationMs = 3_000_000L,
                isEpisode = false, // Movies do not trigger binge
                hasNextEpisode = true,
                bingeEnabled = true,
                dismissed = false
            )
        )
        assertFalse(
            BluetoothAudioDelayProcessor.shouldTriggerBingePrompt(
                positionMs = 2_900_000L,
                durationMs = 3_000_000L,
                isEpisode = true,
                hasNextEpisode = true,
                bingeEnabled = true,
                dismissed = true
            )
        )
    }
}
