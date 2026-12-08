package com.teleport.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class TeleportCryptoTest {

    @Test
    fun testCanonicalAadBuilders() {
        assertEquals(
            "v1|media_catalog|m_603|1",
            TeleportCrypto.buildMediaCatalogAad("m_603", 1)
        )
        assertEquals(
            "v1|media_sources|m_603:0:0|1",
            TeleportCrypto.buildMediaSourcesAad("m_603", 0, 0, 1)
        )
        assertEquals(
            "v1|watch_progress|uh_1:default:m_603:0:0|1",
            TeleportCrypto.buildWatchProgressAad("uh_1", "default", "m_603", 0, 0, 1)
        )
        assertEquals(
            "v1|watchlist|uh_1:default:m_603|1",
            TeleportCrypto.buildWatchlistAad("uh_1", "default", "m_603", 1)
        )
    }

    @Test
    fun testGoldenVectorAes256CtrOffset200MbPlus7Bytes() {
        // docs/CONTRACT.md §3.2 Golden Test Vector (200 MB + 7 Bytes / Offset 209715207)
        val globalOffset = 209715207L // 200 * 1024 * 1024 + 7
        val key = TeleportCrypto.hexToBytes("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4")
        val initialIv = TeleportCrypto.hexToBytes("6bc1bee22e409f96e93d7e1172cb172a")

        val seekParams = TeleportCrypto.computeCtrSeekParams(initialIv, globalOffset)
        assertEquals(209715200L, seekParams.alignedOffset)
        assertEquals(13107200L, seekParams.blockIndex)
        assertEquals(7, seekParams.intraBlockSkip)
        assertEquals(
            "6bc1bee22e409f96e93d7e117393172a",
            TeleportCrypto.bytesToHex(seekParams.counterBlock)
        )

        val plaintext = "TELEPORT1".toByteArray(Charsets.UTF_8)
        assertEquals("54454c45504f525431", TeleportCrypto.bytesToHex(plaintext))

        // Encrypt at offset 209715207
        val ciphertext = TeleportCrypto.cryptCtrAtOffset(key, initialIv, globalOffset, plaintext)
        assertEquals("6843071f2e72e3d5c9", TeleportCrypto.bytesToHex(ciphertext))

        // Decrypt at offset 209715207
        val decrypted = TeleportCrypto.cryptCtrAtOffset(key, initialIv, globalOffset, ciphertext)
        assertArrayEquals(plaintext, decrypted)
        assertEquals("TELEPORT1", String(decrypted, Charsets.UTF_8))

        // Also verify aligned-stream decryption where first 7 bytes from alignedOffset are discarded
        val fullKeystreamBlock = TeleportCrypto.hexToBytes("f3eed1bdb5d2a03c064b5a7e3db181f8")
        val simulatedAlignedCipherBlock = ByteArray(16)
        for (i in 0 until 7) {
            simulatedAlignedCipherBlock[i] = fullKeystreamBlock[i] // encrypts 0x00 dummy prefix
        }
        System.arraycopy(ciphertext, 0, simulatedAlignedCipherBlock, 7, 9)

        val alignedDecrypted = TeleportCrypto.decryptCtrFromAlignedOffset(
            streamKey = key,
            streamIv = initialIv,
            requestedOffset = globalOffset,
            bytesFromAlignedOffset = simulatedAlignedCipherBlock
        )
        assertEquals("TELEPORT1", String(alignedDecrypted, Charsets.UTF_8))
    }

    @Test
    fun testStreamKeyIvFormatAnd128BitCounterCarry() {
        val generated = TeleportCrypto.generateStreamKeyIv()
        assertEquals(32, generated.streamKey.size)
        assertEquals(16, generated.streamIv.size)
        // Last 8 bytes of generated stream_iv must be 0x00
        for (i in 8 until 16) {
            assertEquals(0.toByte(), generated.streamIv[i])
        }

        // Verify full 128-bit Big-Endian addition carry from lower 64 bits into upper 64 bits
        val ivNear64BitBoundary = TeleportCrypto.hexToBytes("0000000000000001fffffffffffffffe")
        val counterAfterCarry = TeleportCrypto.computeCtrCounterBlock(ivNear64BitBoundary, 5L)
        assertEquals("00000000000000020000000000000003", TeleportCrypto.bytesToHex(counterAfterCarry))
    }

    @Test
    fun testAes256Gcm256BytePaddedEnvelopeRoundtrip() {
        val masterKey = TeleportCrypto.hexToBytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
        val aad = TeleportCrypto.buildMediaSourcesAad("m_603", 0, 0, 1)
        val payloadJson = """{"schema_version":1,"tmdb_id":603,"season":0,"episode":0,"sources":[{"source_id":"src_01","resolution":"2160p","stream_enc":"aes-256-ctr"}]}"""

        val paddedFrame = TeleportCrypto.packDeflated256Block(payloadJson.toByteArray(Charsets.UTF_8))
        assertEquals(0, paddedFrame.size % 256)
        assertTrue(paddedFrame.size >= 256)

        val envelopeB64u = TeleportCrypto.encryptGcmEnvelope(payloadJson, masterKey, aad)
        assertFalse(envelopeB64u.contains("="))

        val rawEnvelope = TeleportCrypto.decodeBase64Url(envelopeB64u)
        assertEquals(TeleportCrypto.ENVELOPE_VERSION_V1, rawEnvelope[0])
        // 1B version + 16B salt + 12B IV + 256B padded ciphertext + 16B GCM tag = 301 bytes
        assertEquals(1 + 16 + 12 + paddedFrame.size + 16, rawEnvelope.size)

        val decryptedJson = TeleportCrypto.decryptGcmEnvelope(envelopeB64u, masterKey, aad)
        assertEquals(payloadJson, decryptedJson)

        // Wrong AAD must fail GCM tag check
        try {
            val wrongAad = TeleportCrypto.buildMediaSourcesAad("m_603", 0, 0, 2)
            TeleportCrypto.decryptGcmEnvelope(envelopeB64u, masterKey, wrongAad)
            fail("Expected AEADBadTagException with wrong AAD")
        } catch (_expected: Exception) {
            // Expected
        }
    }

    @Test
    fun testX25519KeyWrapUnwrapAndSmallSubgroupRejection() {
        val tvEncPair = TeleportCrypto.generateX25519KeyPair()
        val tvSignPair = TeleportCrypto.generateEd25519KeyPair()
        val deviceId = "dev_firetv_4k_max"
        val userHash = "uh_9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

        // Ed25519 binding over "TP_ENC_BIND:" + device_id + ":" + enc_pub_key
        val bindSigB64u = TeleportCrypto.signDeviceEncKeyBinding(
            ed25519PrivateKey32 = tvSignPair.privateKey,
            deviceId = deviceId,
            encPubKeyB64u = tvEncPair.publicKeyB64u
        )
        assertTrue(
            TeleportCrypto.verifyDeviceEncKeyBinding(
                ed25519PublicKeyB64u = tvSignPair.publicKeyB64u,
                deviceId = deviceId,
                encPubKeyB64u = tvEncPair.publicKeyB64u,
                encKeySigB64u = bindSigB64u
            )
        )

        // Wrap & Unwrap Live-App-Key (key_slot = "1") and User-Private-Key (key_slot = "user")
        val liveAppKeyV1 = TeleportCrypto.randomBytes(32)
        val userPrivateKey = TeleportCrypto.randomBytes(32)

        val wrappedAppKeyV1 = TeleportCrypto.wrapKeyX25519(
            rawKeyToWrap = liveAppKeyV1,
            recipientEncPubKey32 = tvEncPair.publicKey,
            userHash = userHash,
            deviceId = deviceId,
            keySlot = "1"
        )
        val wrappedUserKey = TeleportCrypto.wrapKeyX25519(
            rawKeyToWrap = userPrivateKey,
            recipientEncPubKey32 = tvEncPair.publicKey,
            userHash = userHash,
            deviceId = deviceId,
            keySlot = TeleportCrypto.KEY_SLOT_USER
        )

        val unwrappedAppKeyV1 = TeleportCrypto.unwrapKeyX25519(
            wrappedEnvelopeB64u = wrappedAppKeyV1,
            myEncPrivateKey32 = tvEncPair.privateKey,
            userHash = userHash,
            deviceId = deviceId,
            keySlot = "1"
        )
        val unwrappedUserKey = TeleportCrypto.unwrapKeyX25519(
            wrappedEnvelopeB64u = wrappedUserKey,
            myEncPrivateKey32 = tvEncPair.privateKey,
            userHash = userHash,
            deviceId = deviceId,
            keySlot = TeleportCrypto.KEY_SLOT_USER
        )

        assertArrayEquals(liveAppKeyV1, unwrappedAppKeyV1)
        assertArrayEquals(userPrivateKey, unwrappedUserKey)

        // Wrong key_slot ("user" instead of "1") must fail GCM authentication
        try {
            TeleportCrypto.unwrapKeyX25519(
                wrappedEnvelopeB64u = wrappedAppKeyV1,
                myEncPrivateKey32 = tvEncPair.privateKey,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = TeleportCrypto.KEY_SLOT_USER
            )
            fail("Expected unwrap failure when key_slot mismatches")
        } catch (_expected: Exception) {
            // Expected
        }

        // RFC 7748 §6.1 Small-Subgroup / All-Zero peer public key must be rejected with SecurityException
        val allZeroPeerPub = ByteArray(32)
        try {
            TeleportCrypto.calculateX25519SharedSecret(tvEncPair.privateKey, allZeroPeerPub)
            fail("Expected SecurityException for all-zero X25519 peer public key")
        } catch (_expected: SecurityException) {
            // Expected
        }
    }

    @Test
    fun testDeterministic5CharSasVectorAndSymmetry() {
        val devicePriv = TeleportCrypto.hexToBytes("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a")
        val devicePub = TeleportCrypto.deriveX25519PublicKey(devicePriv)
        val phonePriv = TeleportCrypto.hexToBytes("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb")
        val phonePub = TeleportCrypto.deriveX25519PublicKey(phonePriv)

        // RFC 7748 §6.1 test vector public keys & shared secret
        assertEquals(
            "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
            TeleportCrypto.bytesToHex(devicePub)
        )
        assertEquals(
            "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f",
            TeleportCrypto.bytesToHex(phonePub)
        )
        val shared = TeleportCrypto.calculateX25519SharedSecret(devicePriv, phonePub)
        assertEquals(
            "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742",
            TeleportCrypto.bytesToHex(shared)
        )

        val devicePubB64u = TeleportCrypto.encodeBase64Url(devicePub)
        val phonePubB64u = TeleportCrypto.encodeBase64Url(phonePub)
        val pairingCode = "K7M9P2X4"

        val tvSas = TeleportCrypto.computeSasCode(
            myEncPrivateKey32 = devicePriv,
            peerEncPublicKey32 = phonePub,
            pairingCode = pairingCode,
            deviceEncPubB64u = devicePubB64u,
            phoneEncPubB64u = phonePubB64u
        )
        val phoneSas = TeleportCrypto.computeSasCode(
            myEncPrivateKey32 = phonePriv,
            peerEncPublicKey32 = devicePub,
            pairingCode = pairingCode,
            deviceEncPubB64u = devicePubB64u,
            phoneEncPubB64u = phonePubB64u
        )

        assertEquals(5, tvSas.length)
        assertEquals(tvSas, phoneSas)
        assertTrue(tvSas.all { it in TeleportCrypto.SAS_ALPHABET })

        // Verify against explicit step-by-step HKDF formula from docs/CONTRACT.md §5.3
        val expectedHkdf = TeleportCrypto.hkdfSha256(
            ikm = shared,
            salt = pairingCode.toByteArray(Charsets.UTF_8),
            info = "tp-v1-sas-v1|$devicePubB64u|$phonePubB64u".toByteArray(Charsets.UTF_8),
            length = 5
        )
        val expectedSas = expectedHkdf.map { b -> TeleportCrypto.SAS_ALPHABET[b.toInt() and 31] }.joinToString("")
        assertEquals(expectedSas, tvSas)
    }
}
