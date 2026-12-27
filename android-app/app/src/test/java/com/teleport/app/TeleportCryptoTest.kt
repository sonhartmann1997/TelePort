package com.teleport.app

import androidx.media3.common.util.UnstableApi
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

@UnstableApi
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

        // Verify 64-bit WebCrypto (length: 64) and 128-bit JCE CTR counter parity for large media offsets
        val testOffsets = longArrayOf(0L, 209_715_207L, 100L * 1024L * 1024L * 1024L + 13L)
        for (offset in testOffsets) {
            val seek = TeleportCrypto.computeCtrSeekParams(generated.streamIv, offset)
            // Upper 8 bytes (nonce prefix) must NEVER mutate for any realistic media file offset
            assertArrayEquals(
                generated.streamIv.copyOfRange(0, 8),
                seek.counterBlock.copyOfRange(0, 8)
            )
            // Lower 8 bytes must equal exact 64-bit Big-Endian blockIndex
            var decodedLow64 = 0L
            for (b in 8 until 16) {
                decodedLow64 = (decodedLow64 shl 8) or (seek.counterBlock[b].toLong() and 0xFFL)
            }
            assertEquals(offset ushr 4, decodedLow64)
        }

        // Verify full 128-bit Big-Endian addition carry from lower 64 bits into upper 64 bits
        val ivNear64BitBoundary = TeleportCrypto.hexToBytes("0000000000000001fffffffffffffffe")
        val counterAfterCarry = TeleportCrypto.computeCtrCounterBlock(ivNear64BitBoundary, 5L)
        assertEquals("00000000000000020000000000000003", TeleportCrypto.bytesToHex(counterAfterCarry))
    }

    @Test
    fun testUploadCheckpointFingerprintBindingPreventsNonceReuse() {
        val validHash = TeleportCrypto.sha256Hex("sample-first-64kb-bytes".toByteArray(Charsets.UTF_8))
        val otherHash = TeleportCrypto.sha256Hex("modified-first-64kb-bytes".toByteArray(Charsets.UTF_8))
        val checkpoint = TdLibSinglePassUploader.UploadResumeCheckpoint(
            jobId = "job_test_1",
            sourceMode = TdLibSinglePassUploader.SourceMode.MODE_A_LOCAL_SAF,
            uri = "content://example/video.mp4",
            targetChannelId = -1001234567890L,
            mediaId = "m_603",
            tmdbId = 603,
            mediaType = "movie",
            season = 0,
            episode = 0,
            sourceId = "src_test_1",
            totalSize = 1_500_000_000L,
            first64KbSha256 = validHash,
            streamKeyB64u = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            streamIvB64u = "BBBBBBBBBBBAAAAAAAAAAA",
            origMimeType = "video/mp4",
            resolution = "1080p",
            hdr = "sdr",
            codec = "h264",
            languages = listOf("de"),
            zone = "eu-central",
            accountSlot = 1,
            dcId = 2,
            targetReplicas = 3,
            catalogMetaPlainJson = "{}",
            existingUnencryptedSourcesJson = "[]",
            legacySourceIdForMirror = null,
            legacySourceChunks = emptyList(),
            confirmedChunks = emptyList()
        )

        assertTrue(
            TdLibSinglePassUploader.isCheckpointCompatibleWithSource(
                checkpoint = checkpoint,
                sourceSize = 1_500_000_000L,
                first64KbSha256 = validHash.uppercase()
            )
        )
        assertFalse(
            TdLibSinglePassUploader.isCheckpointCompatibleWithSource(
                checkpoint = checkpoint,
                sourceSize = 1_500_000_001L,
                first64KbSha256 = validHash
            )
        )
        assertFalse(
            TdLibSinglePassUploader.isCheckpointCompatibleWithSource(
                checkpoint = checkpoint,
                sourceSize = 1_500_000_000L,
                first64KbSha256 = otherHash
            )
        )
        assertFalse(
            TdLibSinglePassUploader.isCheckpointCompatibleWithSource(
                checkpoint = checkpoint.copy(first64KbSha256 = ""),
                sourceSize = 1_500_000_000L,
                first64KbSha256 = validHash
            )
        )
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
    fun testDecryptGcmEnvelopeAutoByteArrayOverloadMatchesStringForV1AndV2AndRejectsTampering() {
        IsolatedAndroidTestRuntime.ensureConscryptInstalled()
        val masterKey = TeleportCrypto.hexToBytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")

        // 1. V2 (0x02) catalog chunk binary envelope (1024-byte bucket)
        val v2Aad = "v2|snapshot_chunk|0|1|1700000000000"
        val v2Plain = """[{"id":"m_603","title":"Matrix","year":1999},{"id":"tv_1396","title":"Breaking Bad","year":2008}]"""
        val v2B64u = TeleportCryptoV2.encryptGcmV2Envelope(
            plaintextUtf8 = v2Plain,
            masterKey32 = masterKey,
            aadUtf8 = v2Aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG
        )
        val v2RawBytes = TeleportCryptoV2.decodeBase64Url(v2B64u)
        assertEquals(TeleportCryptoV2.ENVELOPE_VERSION_V2, v2RawBytes[0])

        val v2FromBytes = TeleportCrypto.decryptGcmEnvelopeAuto(
            envelopeBytes = v2RawBytes,
            masterKey = masterKey,
            aadV2 = v2Aad,
            aadV1 = v2Aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
            maxBytes = TeleportCrypto.INFLATE_MAX_SNAPSHOT_CHUNK_BYTES
        )
        val v2FromString = TeleportCrypto.decryptGcmEnvelopeAuto(
            envelopeB64u = v2B64u,
            masterKey = masterKey,
            aadV2 = v2Aad,
            aadV1 = v2Aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
            maxBytes = TeleportCrypto.INFLATE_MAX_SNAPSHOT_CHUNK_BYTES
        )
        assertEquals(v2Plain, v2FromBytes)
        assertEquals(v2FromString, v2FromBytes)

        // V2 4096-byte snapshot/user-state bucket via ByteArray overload
        val v2UserAad = "v2|watch_progress|uh_1:default:m_603:0:0|1|5"
        val v2UserPlain = """{"position_sec":1420,"duration_sec":8160}"""
        val v2UserRaw = TeleportCryptoV2.decodeBase64Url(
            TeleportCryptoV2.encryptGcmV2Envelope(
                plaintextUtf8 = v2UserPlain,
                masterKey32 = masterKey,
                aadUtf8 = v2UserAad,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
            )
        )
        assertEquals(
            v2UserPlain,
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = v2UserRaw,
                masterKey = masterKey,
                aadV2 = v2UserAad,
                aadV1 = v2UserAad,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE,
                maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
            )
        )

        // V2 wrong AAD must fail KCOMMIT before decryption
        try {
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = v2RawBytes,
                masterKey = masterKey,
                aadV2 = "v2|snapshot_chunk|1|1|1700000000000",
                aadV1 = "v2|snapshot_chunk|1|1|1700000000000",
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                maxBytes = TeleportCrypto.INFLATE_MAX_SNAPSHOT_CHUNK_BYTES
            )
            fail("Expected SecurityException for mismatched V2 AAD on ByteArray overload")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_KCOMMIT_MISMATCH", expected.message)
        }

        // V2 tampered ciphertext/tag byte must fail GCM authentication
        val v2Tampered = v2RawBytes.copyOf().apply {
            this[size - 1] = (this[size - 1].toInt() xor 0x01).toByte()
        }
        try {
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = v2Tampered,
                masterKey = masterKey,
                aadV2 = v2Aad,
                aadV1 = v2Aad,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                maxBytes = TeleportCrypto.INFLATE_MAX_SNAPSHOT_CHUNK_BYTES
            )
            fail("Expected authentication failure on tampered V2 ByteArray envelope")
        } catch (_expected: Exception) {
            // Expected AEADBadTagException / GeneralSecurityException
        }

        // 2. V1 (0x01) legacy binary envelope via ByteArray overload
        val v1Aad = TeleportCrypto.buildMediaCatalogAad("m_603", 1)
        val v1Plain = """{"schema_version":1,"id":"m_603","title":"Matrix"}"""
        val v1B64u = TeleportCrypto.encryptGcmEnvelope(v1Plain, masterKey, v1Aad)
        val v1RawBytes = TeleportCrypto.decodeBase64Url(v1B64u)
        assertEquals(TeleportCrypto.ENVELOPE_VERSION_V1, v1RawBytes[0])

        val v1FromBytes = TeleportCrypto.decryptGcmEnvelopeAuto(
            envelopeBytes = v1RawBytes,
            masterKey = masterKey,
            aadV2 = v2Aad,
            aadV1 = v1Aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
            maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
        )
        val v1FromString = TeleportCrypto.decryptGcmEnvelopeAuto(
            envelopeB64u = v1B64u,
            masterKey = masterKey,
            aadV2 = v2Aad,
            aadV1 = v1Aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
            maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
        )
        assertEquals(v1Plain, v1FromBytes)
        assertEquals(v1FromString, v1FromBytes)

        // V1 wrong AAD must fail
        try {
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = v1RawBytes,
                masterKey = masterKey,
                aadV2 = v2Aad,
                aadV1 = TeleportCrypto.buildMediaCatalogAad("m_603", 2),
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
            )
            fail("Expected GCM failure on wrong V1 AAD")
        } catch (_expected: Exception) {
            // Expected
        }

        // 3. Unsupported version byte (0x03) and empty ByteArray must be rejected cleanly
        val badVer = v2RawBytes.copyOf().apply { this[0] = 0x03 }
        try {
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = badVer,
                masterKey = masterKey,
                aadV2 = v2Aad,
                aadV1 = v1Aad,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
            )
            fail("Expected IllegalArgumentException for unsupported envelope version 0x03")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message?.contains("Unsupported GCM envelope version") == true)
        }

        try {
            TeleportCrypto.decryptGcmEnvelopeAuto(
                envelopeBytes = ByteArray(0),
                masterKey = masterKey,
                aadV2 = v2Aad,
                aadV1 = v1Aad,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
            )
            fail("Expected IllegalArgumentException for empty envelope ByteArray")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
    }

    @Test
    fun testX25519KeyWrapUnwrapAndSmallSubgroupRejection() {
        val tvEncPair = TeleportCrypto.generateX25519KeyPair()
        val tvSignPair = TeleportCrypto.generateEd25519KeyPair()
        val deviceId = "dev_firetv_4k_max"
        // docs/CONTRACT.md §0.1: user_hash must strictly match ^[A-Za-z0-9_-]{1,64}$ (64-hex HMAC-SHA256)
        val userHash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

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

        // Ed25519 == X25519 key reuse must be rejected even with a valid signature
        val reuseSigB64u = TeleportCrypto.signDeviceEncKeyBinding(
            ed25519PrivateKey32 = tvSignPair.privateKey,
            deviceId = deviceId,
            encPubKeyB64u = tvSignPair.publicKeyB64u
        )
        assertFalse(
            TeleportCrypto.verifyDeviceEncKeyBinding(
                ed25519PublicKeyB64u = tvSignPair.publicKeyB64u,
                deviceId = deviceId,
                encPubKeyB64u = tvSignPair.publicKeyB64u,
                encKeySigB64u = reuseSigB64u
            )
        )

        // All-zero X25519 public key must be rejected even with a valid signature
        val zeroEncPubB64u = TeleportCrypto.encodeBase64Url(ByteArray(32))
        val zeroBindSigB64u = TeleportCrypto.signDeviceEncKeyBinding(
            ed25519PrivateKey32 = tvSignPair.privateKey,
            deviceId = deviceId,
            encPubKeyB64u = zeroEncPubB64u
        )
        assertFalse(
            TeleportCrypto.verifyDeviceEncKeyBinding(
                ed25519PublicKeyB64u = tvSignPair.publicKeyB64u,
                deviceId = deviceId,
                encPubKeyB64u = zeroEncPubB64u,
                encKeySigB64u = zeroBindSigB64u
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
    fun testX25519KeyWrapRejectsAadTokensExceeding64Chars() {
        val tvEncPair = TeleportCrypto.generateX25519KeyPair()
        val rawKey = TeleportCrypto.randomBytes(32)
        val valid64 = "a".repeat(64)
        val tooLong65 = "a".repeat(65)
        val legacy67UserHash = "uh_9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

        // Boundary check: exact 64-char tokens must succeed
        val wrapped = TeleportCrypto.wrapKeyX25519(
            rawKeyToWrap = rawKey,
            recipientEncPubKey32 = tvEncPair.publicKey,
            userHash = valid64,
            deviceId = valid64,
            keySlot = valid64
        )
        assertArrayEquals(
            rawKey,
            TeleportCrypto.unwrapKeyX25519(
                wrappedEnvelopeB64u = wrapped,
                myEncPrivateKey32 = tvEncPair.privateKey,
                userHash = valid64,
                deviceId = valid64,
                keySlot = valid64
            )
        )

        // >64 chars for userHash, deviceId, or keySlot must throw IllegalArgumentException
        val invalidCases = listOf(
            Triple(legacy67UserHash, "dev_1", "1"),
            Triple(tooLong65, "dev_1", "1"),
            Triple(valid64, tooLong65, "1"),
            Triple(valid64, "dev_1", tooLong65)
        )
        for ((badUserHash, badDeviceId, badKeySlot) in invalidCases) {
            try {
                TeleportCrypto.wrapKeyX25519(
                    rawKeyToWrap = rawKey,
                    recipientEncPubKey32 = tvEncPair.publicKey,
                    userHash = badUserHash,
                    deviceId = badDeviceId,
                    keySlot = badKeySlot
                )
                fail("Expected IllegalArgumentException for >64-char AAD token")
            } catch (_expected: IllegalArgumentException) {
                // Expected per docs/CONTRACT.md §0.1
            }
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

    @Test
    fun testCrossChunkAes256CtrSeamlessBoundary200Mb() {
        val key = TeleportCrypto.hexToBytes("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4")
        val iv = TeleportCrypto.hexToBytes("6bc1bee22e409f96e93d7e1172cb172a")
        val chunk0Size = TdLibSinglePassUploader.CHUNK_SIZE_BYTES // 209_715_200L (200 MB)
        val chunk1Start = chunk0Size
        val readStart = chunk0Size - 37L
        val totalSpan = 37 + 91 // chunk0.end - 37 .. chunk1.start + 91 (128 bytes across chunk boundary)

        val expectedPlain = ByteArray(totalSpan) { idx -> ((idx * 37 + 19) and 0xFF).toByte() }
        val chunk0TailPlain = expectedPlain.copyOfRange(0, 37)
        val chunk1HeadPlain = expectedPlain.copyOfRange(37, totalSpan)

        // Encrypt each chunk independently at its exact continuous global offset (as uploader does per 200-MB part)
        val chunk0TailCipher = xcryptCtrAtGlobalOffset(key, iv, readStart, chunk0TailPlain)
        val chunk1HeadCipher = xcryptCtrAtGlobalOffset(key, iv, chunk1Start, chunk1HeadPlain)

        // Stitch ciphertext across the 200-MB boundary and decrypt via a single continuous AES-CTR seek at chunk0.end - 37
        val stitchedCipher = ByteArray(totalSpan)
        System.arraycopy(chunk0TailCipher, 0, stitchedCipher, 0, 37)
        System.arraycopy(chunk1HeadCipher, 0, stitchedCipher, 37, 91)

        val decryptedContinuous = xcryptCtrAtGlobalOffset(key, iv, readStart, stitchedCipher)
        assertArrayEquals(expectedPlain, decryptedContinuous)

        // Also verify splitting decryption strictly at chunk boundary (as AesCtrMultiChunkDataSource transitions k -> k+1)
        val decryptedPart0 = xcryptCtrAtGlobalOffset(key, iv, readStart, chunk0TailCipher)
        val decryptedPart1 = xcryptCtrAtGlobalOffset(key, iv, chunk1Start, chunk1HeadCipher)
        val combinedDecrypted = ByteArray(totalSpan)
        System.arraycopy(decryptedPart0, 0, combinedDecrypted, 0, 37)
        System.arraycopy(decryptedPart1, 0, combinedDecrypted, 37, 91)
        assertArrayEquals(expectedPlain, combinedDecrypted)
    }

    @Test
    fun testCrossChunkAes256CtrAbove2GbNo32BitOverflow() {
        val key = TeleportCrypto.hexToBytes("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff")
        val iv = TeleportCrypto.hexToBytes("0102030405060708090a0b0cffffffff") // forces carry across low 32 bits!
        // Boundary at 11 * 200 MB = 2_306_867_200L (> Int.MAX_VALUE = 2_147_483_647)
        val boundaryAbove2Gb = 11L * TdLibSinglePassUploader.CHUNK_SIZE_BYTES
        assertTrue(boundaryAbove2Gb > Int.MAX_VALUE.toLong())

        val readStart = boundaryAbove2Gb - 37L
        val totalSpan = 37 + 91

        val seekBefore = TeleportCrypto.computeCtrSeekParams(iv, readStart)
        assertEquals(readStart / 16L, seekBefore.blockIndex)
        assertEquals((readStart % 16L).toInt(), seekBefore.intraBlockSkip)

        val expectedPlain = ByteArray(totalSpan) { idx -> ((idx * 53 + 7) and 0xFF).toByte() }
        val leftCipher = xcryptCtrAtGlobalOffset(key, iv, readStart, expectedPlain.copyOfRange(0, 37))
        val rightCipher = xcryptCtrAtGlobalOffset(key, iv, boundaryAbove2Gb, expectedPlain.copyOfRange(37, totalSpan))

        val stitchedCipher = ByteArray(totalSpan)
        System.arraycopy(leftCipher, 0, stitchedCipher, 0, 37)
        System.arraycopy(rightCipher, 0, stitchedCipher, 37, 91)

        val decrypted = xcryptCtrAtGlobalOffset(key, iv, readStart, stitchedCipher)
        assertArrayEquals(expectedPlain, decrypted)
    }

    @Test
    fun testZeroKnowledgeStagingFilenameFormat() {
        val pattern = Regex("^tp_[0-9a-f]{32}\\.bin$")
        val generated = HashSet<String>()
        repeat(16) {
            val name = TdLibSinglePassUploader.generateZeroKnowledgeStagingFilename()
            assertTrue("Staging filename '$name' must match tp_<32_random_hex>.bin", pattern.matches(name))
            generated.add(name)
        }
        assertEquals("Random staging filenames should be unique", 16, generated.size)
    }

    @Test
    fun testNonPublicIpFilterAndRedactedKeyContainers() {
        val blockedIps = listOf(
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.5",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.10"
        )
        for (ip in blockedIps) {
            assertTrue(
                "Expected non-public IP $ip to be rejected",
                TeleportAuthClient.isNonPublicIpAddress(java.net.InetAddress.getByName(ip))
            )
        }
        val publicIps = listOf("1.1.1.1", "8.8.8.8", "104.18.10.10", "2606:4700:4700::1111")
        for (ip in publicIps) {
            assertFalse(
                "Expected public IP $ip to be allowed",
                TeleportAuthClient.isNonPublicIpAddress(java.net.InetAddress.getByName(ip))
            )
        }

        val edKp = TeleportCrypto.generateEd25519KeyPair()
        val skIv = TeleportCrypto.generateStreamKeyIv()
        assertFalse(edKp.toString().contains(TeleportCrypto.encodeBase64Url(edKp.privateKey)))
        assertTrue(edKp.toString().contains("REDACTED"))
        assertFalse(skIv.toString().contains(skIv.streamKeyB64u))
        assertTrue(skIv.toString().contains("REDACTED"))

        val manifest = AesCtrMultiChunkDataSource.StreamSourceManifest(
            sourceId = "src_redact_1",
            streamEnc = "aes-256-ctr",
            streamKey = skIv.streamKey,
            streamIv = skIv.streamIv,
            totalSize = 1024L,
            chunks = emptyList()
        )
        assertTrue(manifest.toString().contains("REDACTED"))
        assertFalse(manifest.toString().contains(skIv.streamKeyB64u))
    }

    @Test
    fun testBotApiMessageIdBitshiftAndTailProbeDownloadLimit() {
        assertEquals(12345L shl 20, TdLibManager.botApiMessageIdToTdLib(12345L))
        assertEquals(1L shl 20, TdLibManager.botApiMessageIdToTdLib(1L))

        val chunkSize = TdLibSinglePassUploader.CHUNK_SIZE_BYTES // 209_715_200L
        val tailOffset = chunkSize - 65_536L // MP4 moov read at tail of 200-MB chunk
        val tailLimit = AesCtrMultiChunkDataSource.computeDownloadWindowLimit(
            localAlignedOffset = tailOffset,
            chunkSize = chunkSize,
            requestedLength = 65_536L,
            slidingWindowBytes = AesCtrMultiChunkDataSource.DEFAULT_SLIDING_WINDOW_BYTES
        )
        assertEquals(65_536L, tailLimit)

        // Small bounded probe mid-chunk must stay tight (~256 KB) instead of pulling 16 MB
        val midProbeLimit = AesCtrMultiChunkDataSource.computeDownloadWindowLimit(
            localAlignedOffset = 100_000_000L,
            chunkSize = chunkSize,
            requestedLength = 32_768L,
            slidingWindowBytes = AesCtrMultiChunkDataSource.DEFAULT_SLIDING_WINDOW_BYTES
        )
        assertEquals(AesCtrMultiChunkDataSource.SMALL_PROBE_TAIL_MIN_LIMIT_BYTES, midProbeLimit)
    }

    @Test
    fun testTdLibBitShiftInvariantRejectsTemporaryIds() {
        val validFinalId = 987654L shl 20
        assertEquals(987654L, TdLibManager.validateAndExtractBotApiMessageId(validFinalId))

        val invalidIds = listOf(
            0L,
            -1048576L,
            1L,
            1048575L,
            (987654L shl 20) or 1L,
            (987654L shl 20) or 0x1234L
        )
        for (badId in invalidIds) {
            try {
                TdLibManager.validateAndExtractBotApiMessageId(badId)
                fail("Expected IllegalArgumentException for non-shifted/invalid TDLib message id=$badId")
            } catch (_expected: IllegalArgumentException) {
                // Expected: lower 20 bits must be 0 and id > 0
            }
        }
    }

    @Test
    fun testSelectPreferredSourcePrioritizesEncryptedV1AndSupportsLegacyPassthrough() {
        val legacyChunk = AesCtrMultiChunkDataSource.StreamChunkSpec(
            index = 0,
            uri = "tg://-1001987654321/42",
            sourceChatId = -1001987654321L,
            botApiMessageId = 42L,
            offset = 0L,
            size = 10_000_000L
        )
        val legacySource = AesCtrMultiChunkDataSource.StreamSourceManifest(
            sourceId = "src_legacy_42",
            streamEnc = null,
            streamKey = null,
            streamIv = null,
            origMimeType = "video/mp4",
            totalSize = 10_000_000L,
            chunks = listOf(legacyChunk)
        )
        assertTrue(legacySource.isPassthrough)
        assertFalse(legacySource.isAes256Ctr)

        val v1Key = ByteArray(32) { (it + 1).toByte() }
        val v1Iv = ByteArray(16) { (it + 11).toByte() }
        val encryptedSource = AesCtrMultiChunkDataSource.StreamSourceManifest(
            sourceId = "src_v1_enc_99",
            streamEnc = "aes-256-ctr",
            streamKey = v1Key,
            streamIv = v1Iv,
            origMimeType = "video/mp4",
            totalSize = 10_000_000L,
            chunks = listOf(legacyChunk.copy(uri = "tg://-1001987654321/99", botApiMessageId = 99L))
        )
        assertTrue(encryptedSource.isAes256Ctr)
        assertFalse(encryptedSource.isPassthrough)

        // Encrypted V1 source must be prioritized even when legacy source comes first
        val picked = AesCtrMultiChunkDataSource.selectPreferredSource(listOf(legacySource, encryptedSource))
        assertEquals("src_v1_enc_99", picked.sourceId)

        // Legacy passthrough source must work cleanly as fallback when no encrypted V1 source exists
        val fallbackPicked = AesCtrMultiChunkDataSource.selectPreferredSource(listOf(legacySource))
        assertEquals("src_legacy_42", fallbackPicked.sourceId)
        assertTrue(fallbackPicked.isPassthrough)
    }

    @Test
    fun testPhase5ImageUrlSanitizerBlocksCssInjectionSvgAndSpoofedTmdbHost() {
        // Legitimate TMDB paths and raster data URIs continue working
        assertEquals(
            "https://image.tmdb.org/t/p/w342/abc123.jpg",
            TeleportImageCache.resolveTmdbImageUrl("/abc123.jpg", "w342")
        )
        assertEquals(
            "https://image.tmdb.org/t/p/w500/abc123.jpg",
            TeleportImageCache.resolveTmdbImageUrl("https://image.tmdb.org/t/p/original/abc123.jpg", "w500")
        )
        assertEquals(
            "data:image/png;base64,iVBORw0KGgo=",
            TeleportImageCache.resolveTmdbImageUrl("data:image/png;base64,iVBORw0KGgo=", "w342")
        )

        // CSS injection payloads & SVG data URIs must be rejected
        assertEquals(
            "",
            TeleportImageCache.resolveTmdbImageUrl("https://image.tmdb.org/t/p/w500/a.jpg\");background:url(https://evil.example/x)", "w500")
        )
        assertEquals(
            "",
            TeleportImageCache.resolveTmdbImageUrl("https://cdn.example/poster.jpg'()", "w500")
        )
        assertEquals(
            "",
            TeleportImageCache.resolveTmdbImageUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "w342")
        )
        assertEquals(
            "",
            TeleportImageCache.resolveTmdbImageUrl("data:image/svg+xml,<svg onload=alert(1)>", "w342")
        )

        // Strict TMDB host check must reject spoofed hosts, userinfo, non-443 ports, and http
        assertTrue(TeleportImageCache.isAllowedTmdbImageUrl("https://image.tmdb.org/t/p/w342/test.jpg"))
        assertFalse(TeleportImageCache.isAllowedTmdbImageUrl("http://image.tmdb.org/t/p/w342/test.jpg"))
        assertFalse(TeleportImageCache.isAllowedTmdbImageUrl("https://image.tmdb.org.evil.example/t/p/w342/test.jpg"))
        assertFalse(TeleportImageCache.isAllowedTmdbImageUrl("https://image.tmdb.org@evil.example/t/p/w342/test.jpg"))
        assertFalse(TeleportImageCache.isAllowedTmdbImageUrl("https://image.tmdb.org:8443/t/p/w342/test.jpg"))
    }

    @Test
    fun testInflateRawTrailingAndTruncatedRejection() {
        val original = "TelePort Fire OS 6 raw-deflate round-trip payload!".toByteArray(Charsets.UTF_8)
        val deflated = TeleportCrypto.deflateRaw(original)
        assertArrayEquals(original, TeleportCrypto.inflateRaw(deflated))

        // Trailing garbage after valid raw-deflate stream must be rejected
        val withTrailing = ByteArray(deflated.size + 1)
        System.arraycopy(deflated, 0, withTrailing, 0, deflated.size)
        withTrailing[deflated.size] = 0x42.toByte()
        try {
            TeleportCrypto.inflateRaw(withTrailing)
            fail("Expected IllegalArgumentException for trailing bytes after raw-deflate stream")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }

        // Truncated raw-deflate stream must be rejected
        val truncated = deflated.copyOf(maxOf(1, deflated.size - 2))
        try {
            TeleportCrypto.inflateRaw(truncated)
            fail("Expected IllegalArgumentException for truncated raw-deflate stream")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
    }

    private fun xcryptCtrAtGlobalOffset(
        key: ByteArray,
        iv: ByteArray,
        globalOffset: Long,
        input: ByteArray
    ): ByteArray {
        val seek = TeleportCrypto.computeCtrSeekParams(iv, globalOffset)
        val cipher = javax.crypto.Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(
            javax.crypto.Cipher.DECRYPT_MODE,
            javax.crypto.spec.SecretKeySpec(key, "AES"),
            javax.crypto.spec.IvParameterSpec(seek.counterBlock)
        )
        if (seek.intraBlockSkip > 0) {
            val skipIn = ByteArray(seek.intraBlockSkip)
            val skipOut = ByteArray(seek.intraBlockSkip)
            cipher.update(skipIn, 0, seek.intraBlockSkip, skipOut, 0)
        }
        val out = ByteArray(input.size)
        val produced = cipher.update(input, 0, input.size, out, 0)
        assertEquals(input.size, produced)
        return out
    }
}
