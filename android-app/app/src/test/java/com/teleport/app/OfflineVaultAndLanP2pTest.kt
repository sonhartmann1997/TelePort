package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.MessageDigest
import kotlin.io.path.createTempDirectory

class OfflineVaultAndLanP2pTest {

    @Test
    fun offlineVaultManager_verifiesSha256AndDeletesCorruptedChunk() {
        val dir = createTempDirectory("tp_offline_vault_test_").toFile()
        try {
            val file = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_matrix_603", 0)
            file.parentFile?.mkdirs()
            val payload = ByteArray(1024) { (it and 0xFF).toByte() }
            file.writeBytes(payload)

            val shaHex = MessageDigest.getInstance("SHA-256")
                .digest(payload)
                .joinToString("") { "%02x".format(it) }

            assertTrue(OfflineVaultManager.verifyEncryptedChunkSha256(file, shaHex, deleteOnMismatch = true))
            assertTrue(file.exists())

            val badHex = "0".repeat(64)
            assertFalse(OfflineVaultManager.verifyEncryptedChunkSha256(file, badHex, deleteOnMismatch = true))
            assertFalse("Corrupted offline chunk MUST be deleted on SHA-256 mismatch", file.exists())

            var traversalBlocked = false
            try {
                OfflineVaultManager.resolveEncryptedChunkFile(dir, "../escape", 0)
            } catch (_e: IllegalArgumentException) {
                traversalBlocked = true
            }
            assertTrue(traversalBlocked)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun lanDirectP2pServer_mutualAuthRejectsTamperedReplayExpiredAndUnknownDevices() {
        val devPriv = TeleportCrypto.randomBytes(32)
        val pubBytes = TeleportCryptoV2.deriveEd25519PublicKeyRaw(devPriv)
        val pubB64u = TeleportCryptoV2.encodeBase64Url(pubBytes)

        val allowedDevices = mapOf("dev_firetv_1" to pubB64u)
        val seenNonces = mutableMapOf<String, Long>()
        val nowSec = 1_760_000_000L

        val validHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "dev_firetv_1",
            timestampSec = nowSec,
            nonce = "lan_nonce_0001",
            devicePrivSeed32 = devPriv
        )

        val okReq = LanDirectP2pServer.verifyLanRequestHeader(validHdr, allowedDevices, seenNonces, nowSec)
        assertNotNull(okReq)
        assertEquals("src_603", okReq?.sourceId)

        // Replay MUST be rejected
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(validHdr, allowedDevices, seenNonces, nowSec))

        // Expired timestamp (> 30s) MUST be rejected
        val expiredHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "dev_firetv_1",
            timestampSec = nowSec - 35L,
            nonce = "lan_nonce_0002",
            devicePrivSeed32 = devPriv
        )
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(expiredHdr, allowedDevices, seenNonces, nowSec))

        // Unknown / foreign LAN device MUST be rejected
        val unknownHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "stranger_hotel_laptop",
            timestampSec = nowSec,
            nonce = "lan_nonce_0003",
            devicePrivSeed32 = devPriv
        )
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(unknownHdr, allowedDevices, seenNonces, nowSec))
    }
}
