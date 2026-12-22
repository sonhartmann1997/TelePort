package com.teleport.app

import org.conscrypt.Conscrypt
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.Security

/**
 * TelePort V1.4-Final (Phase 0) — JVM Unit Test verifying all 5 Golden Test Vectors (A-E)
 * and 32-Byte Raw Key / RFC-8032 / X25519 Small-Subgroup invariants from shared
 * `tests/crypto-vectors.json` using Conscrypt (AES-CTR, AES-GCM, SHA-256, HMAC-SHA256)
 * and Google Tink (`tink-android`: Ed25519Sign/Verify, X25519).
 */
class TeleportCryptoV2Test {

    companion object {
        private lateinit var vectors: Map<String, Any?>

        @JvmStatic
        @BeforeClass
        fun setUpConscryptAndLoadVectors() {
            if (Security.getProvider("Conscrypt") == null) {
                Security.insertProviderAt(Conscrypt.newProvider(), 1)
            }
            val provider = TeleportCryptoV2.resolveSymmetricProvider()
            assertNotNull("Conscrypt provider must be installed for JVM tests", provider)
            assertEquals("Conscrypt", provider!!.name)

            val candidatePaths = listOf(
                File("../../tests/crypto-vectors.json"),
                File("../tests/crypto-vectors.json"),
                File("tests/crypto-vectors.json")
            )
            val file = candidatePaths.firstOrNull { it.isFile }
                ?: error("Could not locate shared tests/crypto-vectors.json from ${File(".").absolutePath}")

            @Suppress("UNCHECKED_CAST")
            vectors = MinimalJsonParser(file.readText(Charsets.UTF_8)).parse() as Map<String, Any?>
        }

        @Suppress("UNCHECKED_CAST")
        private fun section(key: String): Map<String, Any?> =
            vectors[key] as? Map<String, Any?> ?: error("Missing section '$key' in crypto-vectors.json")

        private fun Map<String, Any?>.str(key: String): String =
            this[key] as? String ?: error("Missing string '$key'")

        private fun Map<String, Any?>.longVal(key: String): Long =
            (this[key] as? Number)?.toLong() ?: error("Missing long '$key'")

        private fun Map<String, Any?>.intVal(key: String): Int =
            (this[key] as? Number)?.toInt() ?: error("Missing int '$key'")

        @Suppress("UNCHECKED_CAST")
        private fun Map<String, Any?>.strList(key: String): List<String> =
            (this[key] as? List<Any?>)?.map { it as String } ?: error("Missing string list '$key'")
    }

    @Test
    fun testVectorA_Ctr200MiB() {
        val v = section("vector_a_ctr_200mib")
        val key = TeleportCryptoV2.hexToBytes(v.str("key_hex"))
        val iv = TeleportCryptoV2.hexToBytes(v.str("initial_iv_hex"))
        val offset = v.longVal("global_offset")

        val seek = TeleportCryptoV2.computeCtrSeekParams(iv, offset)
        assertEquals(v.longVal("expected_block_index"), seek.blockIndex)
        assertEquals(v.intVal("expected_intra_block_skip"), seek.intraBlockSkip)
        assertEquals(v.str("expected_counter_block_hex"), TeleportCryptoV2.bytesToHex(seek.counterBlock))

        val alignedOffset = offset - seek.intraBlockSkip.toLong()
        val keystreamBlock = TeleportCryptoV2.xcryptCtrAtOffset(key, iv, alignedOffset, ByteArray(16))
        assertEquals(v.str("expected_keystream_block_hex"), TeleportCryptoV2.bytesToHex(keystreamBlock))

        val pt = v.str("plaintext_utf8").toByteArray(Charsets.UTF_8)
        assertEquals(v.str("plaintext_hex"), TeleportCryptoV2.bytesToHex(pt))

        val ct = TeleportCryptoV2.xcryptCtrAtOffset(key, iv, offset, pt)
        assertEquals(v.str("expected_ciphertext_hex"), TeleportCryptoV2.bytesToHex(ct))

        val dec = TeleportCryptoV2.xcryptCtrAtOffset(key, iv, offset, ct)
        assertEquals(v.str("plaintext_utf8"), String(dec, Charsets.UTF_8))
    }

    @Test
    fun testVectorB_CtrV2_5GiB() {
        val v = section("vector_b_ctr_v2_5gib")
        val masterKey = TeleportCryptoV2.hexToBytes(v.str("media_master_key_hex"))
        val salt = TeleportCryptoV2.hexToBytes(v.str("source_salt_hex"))
        assertEquals(v.str("source_salt_b64u"), TeleportCryptoV2.encodeBase64Url(salt))

        val mat = TeleportCryptoV2.deriveMediaCtrV2Material(masterKey, salt)
        assertEquals(v.str("expected_key_check_value_hex"), TeleportCryptoV2.bytesToHex(mat.keyCheckValue))
        assertEquals(v.str("expected_key_check_value_b64u"), TeleportCryptoV2.encodeBase64Url(mat.keyCheckValue))
        assertEquals(v.str("expected_enc_key_hex"), TeleportCryptoV2.bytesToHex(mat.encKey))
        assertEquals(v.str("expected_nonce8_hex"), TeleportCryptoV2.bytesToHex(mat.nonce8))
        assertEquals(v.str("expected_stream_iv_hex"), TeleportCryptoV2.bytesToHex(mat.streamIv))

        assertTrue(TeleportCryptoV2.verifyKeyCheckValue(masterKey, salt, mat.keyCheckValue))
        val badKcv = mat.keyCheckValue.copyOf().apply { this[0] = (this[0].toInt() xor 0x01).toByte() }
        assertFalse(TeleportCryptoV2.verifyKeyCheckValue(masterKey, salt, badKcv))

        val offset = v.longVal("global_offset")
        assertTrue("5 GiB offset must exceed 32-bit unsigned max", offset > 0xFFFFFFFFL)
        val seek = TeleportCryptoV2.computeCtrSeekParams(mat.streamIv, offset)
        assertEquals(v.longVal("expected_block_index"), seek.blockIndex)
        assertEquals(v.intVal("expected_intra_block_skip"), seek.intraBlockSkip)
        assertEquals(v.str("expected_counter_block_hex"), TeleportCryptoV2.bytesToHex(seek.counterBlock))

        val pt = v.str("plaintext_utf8").toByteArray(Charsets.UTF_8)
        assertEquals(v.str("plaintext_hex"), TeleportCryptoV2.bytesToHex(pt))

        val ct = TeleportCryptoV2.xcryptCtrAtOffset(mat.encKey, mat.streamIv, offset, pt)
        assertEquals(v.str("expected_ciphertext_hex"), TeleportCryptoV2.bytesToHex(ct))

        val dec = TeleportCryptoV2.xcryptCtrAtOffset(mat.encKey, mat.streamIv, offset, ct)
        assertEquals(v.str("plaintext_utf8"), String(dec, Charsets.UTF_8))
    }

    @Test
    fun testVectorC_SlabHeader8KiB() {
        val v = section("vector_c_slab_header")
        assertEquals(v.intVal("header_size"), TeleportCryptoV2.SLAB_HEADER_SIZE)
        assertEquals(v.intVal("slot_size"), TeleportCryptoV2.SLAB_SLOT_SIZE)
        assertEquals(v.intVal("slot_count"), TeleportCryptoV2.SLAB_SLOTS_PER_SLAB)
        assertEquals(v.intVal("total_slab_size"), TeleportCryptoV2.SLAB_TOTAL_SIZE)

        val slabId = TeleportCryptoV2.hexToBytes(v.str("slab_id_hex"))
        val slot0 = ByteArray(TeleportCryptoV2.SLAB_SLOT_SIZE) { v.intVal("slot0_fill_byte").toByte() }
        val slotZero = ByteArray(TeleportCryptoV2.SLAB_SLOT_SIZE) { v.intVal("slots_1_to_191_fill_byte").toByte() }

        val slotHashes = MutableList(TeleportCryptoV2.SLAB_SLOTS_PER_SLAB) { idx ->
            if (idx == 0) {
                TeleportCryptoV2.computeSlabSlotHash(slabId, 0, slot0)
            } else {
                TeleportCryptoV2.computeSlabSlotHash(slabId, idx, slotZero)
            }
        }
        assertEquals(v.str("expected_slot_hash_0_hex"), TeleportCryptoV2.bytesToHex(slotHashes[0]))
        assertEquals(v.str("expected_slot_hash_1_hex"), TeleportCryptoV2.bytesToHex(slotHashes[1]))

        val header = TeleportCryptoV2.buildSlabHeader8KiB(slabId, slotHashes)
        assertEquals(TeleportCryptoV2.SLAB_HEADER_SIZE, header.size)

        val slabRoot = TeleportCryptoV2.computeSlabRoot(header)
        assertEquals(v.str("expected_slab_root_hex"), TeleportCryptoV2.bytesToHex(slabRoot))

        val verifiedHashes = TeleportCryptoV2.verifySlabHeader8KiB(
            header8KiB = header,
            expectedSlabIdHex = v.str("slab_id_hex"),
            expectedSlabRootHex = v.str("expected_slab_root_hex")
        )
        assertEquals(TeleportCryptoV2.SLAB_SLOTS_PER_SLAB, verifiedHashes.size)
        assertEquals(v.str("expected_slot_hash_0_hex"), TeleportCryptoV2.bytesToHex(verifiedHashes[0]))

        val tampered = header.copyOf().apply { this[8191] = (this[8191].toInt() xor 0x01).toByte() }
        try {
            TeleportCryptoV2.verifySlabHeader8KiB(tampered, v.str("slab_id_hex"), v.str("expected_slab_root_hex"))
            fail("Expected SecurityException for tampered reserved byte in slab header")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_ROOT_MISMATCH", expected.message)
        }
    }

    @Test
    fun testVectorD_GcmV2KeyCommitting() {
        val v = section("vector_d_gcm_v2")
        val masterKey = TeleportCryptoV2.hexToBytes(v.str("master_key_hex"))
        val salt = TeleportCryptoV2.hexToBytes(v.str("salt_hex"))
        val aad = v.str("aad_utf8")
        val nonce = TeleportCryptoV2.hexToBytes(v.str("deterministic_gcm_nonce_hex"))

        val mat = TeleportCryptoV2.deriveGcmV2KeyMaterial(masterKey, salt, aad)
        assertEquals(v.str("expected_subkey_hex"), TeleportCryptoV2.bytesToHex(mat.subkey))
        assertEquals(v.str("expected_kcommit_hex"), TeleportCryptoV2.bytesToHex(mat.kcommit))

        val rawPt = v.str("deterministic_raw_plaintext_utf8").toByteArray(Charsets.UTF_8)
        val rawCt = TeleportCryptoV2.encryptGcmV2Raw(mat.subkey, nonce, aad, rawPt)
        assertEquals(v.str("expected_raw_ciphertext_with_tag_hex"), TeleportCryptoV2.bytesToHex(rawCt))
        val rawDec = TeleportCryptoV2.decryptGcmV2Raw(mat.subkey, nonce, aad, rawCt)
        assertEquals(v.str("deterministic_raw_plaintext_utf8"), String(rawDec, Charsets.UTF_8))

        val sampleJson = """{"media_id":"m_603","added_at":1734220800000}"""
        val envB64u = TeleportCryptoV2.encryptGcmV2Envelope(
            plaintextUtf8 = sampleJson,
            masterKey32 = masterKey,
            aadUtf8 = aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE,
            salt16 = salt,
            nonce12 = nonce
        )
        val roundtrip = TeleportCryptoV2.decryptGcmV2Envelope(
            envelopeB64u = envB64u,
            masterKey32 = masterKey,
            aadUtf8 = aad,
            bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
        )
        assertEquals(sampleJson, roundtrip)

        // Rollback AAD (revision 42 -> 41) must fail kcommit before decrypt
        try {
            TeleportCryptoV2.decryptGcmV2Envelope(
                envelopeB64u = envB64u,
                masterKey32 = masterKey,
                aadUtf8 = "v2|watchlist|uh_1:default:m_603|1|41",
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
            )
            fail("Expected SecurityException on AAD rollback")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_KCOMMIT_MISMATCH", expected.message)
        }

        // Strict 0x00 bucket padding check & anti-deflate-bomb guard
        val padded = TeleportCryptoV2.packBucketPaddedDeflate(
            sampleJson.toByteArray(Charsets.UTF_8),
            TeleportCryptoV2.BUCKET_SIZE_USER_STATE
        )
        padded[padded.size - 1] = 0x01
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(padded, TeleportCryptoV2.BUCKET_SIZE_USER_STATE, 512 * 1024)
            fail("Expected SecurityException for non-zero padding byte")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_NON_ZERO_PADDING", expected.message)
        }

        val bombPadded = TeleportCryptoV2.packBucketPaddedDeflate(
            ByteArray(256 * 1024),
            TeleportCryptoV2.BUCKET_SIZE_USER_STATE
        )
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(bombPadded, TeleportCryptoV2.BUCKET_SIZE_USER_STATE, 64 * 1024)
            fail("Expected SecurityException for deflate bomb")
        } catch (expected: SecurityException) {
            assertTrue(expected.message?.startsWith("GCM_V2_INFLATE_LIMIT_EXCEEDED") == true)
        }
    }

    @Test
    fun testVectorE_PqPskDualCombinerX25519() {
        val v = section("vector_e_pq_psk_x25519")
        val userPsk = TeleportCryptoV2.hexToBytes(v.str("user_psk_hex"))
        val ephPriv = TeleportCryptoV2.hexToBytes(v.str("eph_priv_hex"))
        val devPriv = TeleportCryptoV2.hexToBytes(v.str("dev_priv_hex"))
        val hkdfSalt = TeleportCryptoV2.hexToBytes(v.str("hkdf_salt_hex"))
        val gcmNonce = TeleportCryptoV2.hexToBytes(v.str("deterministic_gcm_nonce_hex"))
        val liveAppKey = TeleportCryptoV2.hexToBytes(v.str("sample_live_app_key_hex"))

        val devicePsk = TeleportCryptoV2.deriveDevicePsk(userPsk, v.str("user_hash"), v.str("device_id"))
        assertEquals(v.str("expected_device_psk_hex"), TeleportCryptoV2.bytesToHex(devicePsk))

        val ephPub = TeleportCryptoV2.deriveX25519PublicKeyRaw(ephPriv)
        val devPub = TeleportCryptoV2.deriveX25519PublicKeyRaw(devPriv)
        assertEquals(v.str("expected_eph_pub_hex"), TeleportCryptoV2.bytesToHex(ephPub))
        assertEquals(v.str("expected_eph_pub_b64u"), TeleportCryptoV2.encodeBase64Url(ephPub))
        assertEquals(v.str("expected_dev_pub_hex"), TeleportCryptoV2.bytesToHex(devPub))
        assertEquals(v.str("expected_dev_pub_b64u"), TeleportCryptoV2.encodeBase64Url(devPub))

        val shared = TeleportCryptoV2.computeX25519SharedSecretStrict(ephPriv, devPub)
        assertEquals(v.str("expected_x25519_shared_hex"), TeleportCryptoV2.bytesToHex(shared))
        val sharedReverse = TeleportCryptoV2.computeX25519SharedSecretStrict(devPriv, ephPub)
        assertEquals(v.str("expected_x25519_shared_hex"), TeleportCryptoV2.bytesToHex(sharedReverse))

        val wrapMat = TeleportCryptoV2.deriveX25519DualWrapMaterial(
            x25519Shared32 = shared,
            activePsk32 = devicePsk,
            hkdfSalt16 = hkdfSalt,
            userHash = v.str("user_hash"),
            deviceId = v.str("device_id"),
            keySlot = v.str("key_slot"),
            ephPubB64u = v.str("expected_eph_pub_b64u"),
            recipientEncPubB64u = v.str("expected_dev_pub_b64u")
        )
        assertEquals(v.str("expected_info_utf8"), wrapMat.infoUtf8)
        assertEquals(v.str("expected_wrap_key_hex"), TeleportCryptoV2.bytesToHex(wrapMat.wrapKey))
        assertEquals(v.str("expected_kcommit_hex"), TeleportCryptoV2.bytesToHex(wrapMat.kcommit))

        val envB64u = TeleportCryptoV2.wrapKeyEnvelopeV2(
            plaintextKeyBytes = liveAppKey,
            recipientEncPubB64u = v.str("expected_dev_pub_b64u"),
            activePsk32 = devicePsk,
            userHash = v.str("user_hash"),
            deviceId = v.str("device_id"),
            keySlot = v.str("key_slot"),
            ephPriv32 = ephPriv,
            hkdfSalt16 = hkdfSalt,
            gcmNonce12 = gcmNonce
        )
        assertEquals(v.str("expected_envelope_v2_b64u"), envB64u)

        val unwrapped = TeleportCryptoV2.unwrapKeyEnvelopeV2(
            envelopeB64u = envB64u,
            recipientEncPriv32 = devPriv,
            activePsk32 = devicePsk,
            userHash = v.str("user_hash"),
            deviceId = v.str("device_id"),
            keySlot = v.str("key_slot")
        )
        assertArrayEquals(liveAppKey, unwrapped)

        val wrongPsk = devicePsk.copyOf().apply { this[31] = (this[31].toInt() xor 0xFF).toByte() }
        try {
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = envB64u,
                recipientEncPriv32 = devPriv,
                activePsk32 = wrongPsk,
                userHash = v.str("user_hash"),
                deviceId = v.str("device_id"),
                keySlot = v.str("key_slot")
            )
            fail("Expected SecurityException for wrong device_psk")
        } catch (expected: SecurityException) {
            assertEquals("WRAP_V2_KCOMMIT_MISMATCH", expected.message)
        }
    }

    @Test
    fun testRaw32ByteKeyAndCurveInvariants() {
        val r = section("raw_key_and_curve_invariants")

        for (validKey in r.strList("valid_raw_keys_b64u")) {
            val raw = TeleportCryptoV2.decodeRawPublicKey32(validKey)
            assertEquals(32, raw.size)
        }

        for (badKey in r.strList("invalid_raw_keys_b64u")) {
            try {
                TeleportCryptoV2.decodeRawPublicKey32(badKey)
                fail("Expected IllegalArgumentException for invalid raw key '$badKey'")
            } catch (_expected: IllegalArgumentException) {
                // Expected (SPKI DER / padded / bad chars / wrong length rejected)
            }
        }

        val devPriv = TeleportCryptoV2.hexToBytes(section("vector_e_pq_psk_x25519").str("dev_priv_hex"))
        val devPub = TeleportCryptoV2.deriveX25519PublicKeyRaw(devPriv)
        assertArrayEquals(devPub, TeleportCryptoV2.decodeX25519PublicKey32(TeleportCryptoV2.encodeBase64Url(devPub)))
        val nonCanonX25519 = devPub.copyOf().apply { this[31] = (this[31].toInt() or 0x80).toByte() }
        try {
            TeleportCryptoV2.decodeX25519PublicKey32(TeleportCryptoV2.encodeBase64Url(nonCanonX25519))
            fail("Expected X25519_NON_CANONICAL_KEY_REJECTED for bit-255-set X25519 key")
        } catch (expected: SecurityException) {
            assertEquals("X25519_NON_CANONICAL_KEY_REJECTED", expected.message)
        }
        for (lowOrderHex in r.strList("x25519_low_order_peers_hex")) {
            val lowBytes = TeleportCryptoV2.hexToBytes(lowOrderHex)
            try {
                TeleportCryptoV2.decodeX25519PublicKey32(TeleportCryptoV2.encodeBase64Url(lowBytes))
                fail("Expected SecurityException in decodeX25519PublicKey32 for $lowOrderHex")
            } catch (expected: SecurityException) {
                assertTrue(
                    expected.message == "X25519_SMALL_SUBGROUP_REJECTED" ||
                        expected.message == "X25519_NON_CANONICAL_KEY_REJECTED"
                )
            }
            try {
                TeleportCryptoV2.computeX25519SharedSecretStrict(devPriv, lowBytes)
                fail("Expected SecurityException for low-order X25519 peer $lowOrderHex")
            } catch (expected: SecurityException) {
                assertEquals("X25519_SMALL_SUBGROUP_REJECTED", expected.message)
            }
        }

        val edSeed = TeleportCryptoV2.hexToBytes(r.str("ed25519_seed_hex"))
        val edPub = TeleportCryptoV2.deriveEd25519PublicKeyRaw(edSeed)
        assertEquals(r.str("expected_ed25519_pub_hex"), TeleportCryptoV2.bytesToHex(edPub))
        assertEquals(r.str("expected_ed25519_pub_b64u"), TeleportCryptoV2.encodeBase64Url(edPub))

        val msg = r.str("ed25519_bind_message_utf8").toByteArray(Charsets.UTF_8)
        val sig = TeleportCryptoV2.ed25519SignRaw(edSeed, msg)
        assertEquals(r.str("expected_ed25519_bind_sig_hex"), TeleportCryptoV2.bytesToHex(sig))
        assertEquals(r.str("expected_ed25519_bind_sig_b64u"), TeleportCryptoV2.encodeBase64Url(sig))
        assertTrue(TeleportCryptoV2.ed25519VerifyRaw(r.str("expected_ed25519_pub_b64u"), sig, msg))

        // Malleated S + L (non-canonical S >= L) MUST be rejected under strict RFC-8032!
        val lOrder = BigInteger("1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed", 16)
        val sLittleEndian = sig.copyOfRange(32, 64)
        val sBigEndian = sLittleEndian.reversedArray()
        val sPlusL = BigInteger(1, sBigEndian).add(lOrder)
        val sPlusLBe = sPlusL.toByteArray()
        val nonCanonicalSig = sig.copyOf()
        for (i in 0 until 32) {
            val beIdx = sPlusLBe.size - 1 - i
            nonCanonicalSig[32 + i] = if (beIdx >= 0) sPlusLBe[beIdx] else 0
        }
        assertFalse(TeleportCryptoV2.ed25519VerifyRaw(r.str("expected_ed25519_pub_b64u"), nonCanonicalSig, msg))

        // All 8 Ed25519 small-order public keys MUST be rejected at registration & verification (§5.1)
        for (smallHex in r.strList("ed25519_small_order_keys_hex")) {
            val smallB64u = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.hexToBytes(smallHex))
            try {
                TeleportCryptoV2.decodeEd25519PublicKey32(smallB64u)
                fail("Expected SecurityException for small-order Ed25519 key $smallHex")
            } catch (expected: SecurityException) {
                assertEquals("ED25519_SMALL_ORDER_KEY_REJECTED", expected.message)
            }
            assertFalse(TeleportCryptoV2.ed25519VerifyRaw(smallB64u, sig, msg))
        }

        // Non-canonical Ed25519 public keys with y >= p = 2^255 - 19 MUST be rejected
        for (nonCanonHex in r.strList("ed25519_non_canonical_keys_hex")) {
            val nonCanonB64u = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.hexToBytes(nonCanonHex))
            try {
                TeleportCryptoV2.decodeEd25519PublicKey32(nonCanonB64u)
                fail("Expected SecurityException for non-canonical Ed25519 key $nonCanonHex")
            } catch (expected: SecurityException) {
                assertEquals("ED25519_NON_CANONICAL_KEY_REJECTED", expected.message)
            }
            assertFalse(TeleportCryptoV2.ed25519VerifyRaw(nonCanonB64u, sig, msg))
        }

        // Off-curve Ed25519 public keys (y < p, not on Twisted Edwards25519) MUST be rejected
        for (offCurveHex in r.strList("ed25519_off_curve_keys_hex")) {
            val offCurveB64u = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.hexToBytes(offCurveHex))
            try {
                TeleportCryptoV2.decodeEd25519PublicKey32(offCurveB64u)
                fail("Expected SecurityException for off-curve Ed25519 key $offCurveHex")
            } catch (expected: SecurityException) {
                assertEquals("ED25519_INVALID_CURVE_POINT", expected.message)
            }
            assertFalse(TeleportCryptoV2.ed25519VerifyRaw(offCurveB64u, sig, msg))
        }

        // Memory-hygiene check for SecretBytes wrapper
        val secret = TeleportCryptoV2.SecretBytes(byteArrayOf(1, 2, 3, 4))
        assertEquals("SecretBytes[REDACTED]", secret.toString())
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), secret.copyOut())
        secret.close()
        try {
            secret.copyOut()
            fail("Expected IllegalStateException after SecretBytes.close()")
        } catch (_expected: IllegalStateException) {
            // Expected
        }
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun testDeepEdgeCases() {
        val e = section("edge_cases")

        // 1. 128-bit CTR wrap-around across block boundary (ffff...ffff -> 0000...0000)
        val w = e["ctr_128bit_wrap"] as Map<String, Any?>
        val wKey = TeleportCryptoV2.hexToBytes(w.str("key_hex"))
        val wIv = TeleportCryptoV2.hexToBytes(w.str("initial_iv_hex"))
        val wOff = w.longVal("global_offset")
        val wSeek = TeleportCryptoV2.computeCtrSeekParams(wIv, wOff)
        assertEquals(w.str("expected_counter_block_hex"), TeleportCryptoV2.bytesToHex(wSeek.counterBlock))
        val wCt = TeleportCryptoV2.xcryptCtrAtOffset(wKey, wIv, wOff, w.str("plaintext_utf8").toByteArray(Charsets.UTF_8))
        assertEquals(w.str("expected_ciphertext_hex"), TeleportCryptoV2.bytesToHex(wCt))
        val wDec = TeleportCryptoV2.xcryptCtrAtOffset(wKey, wIv, wOff, wCt)
        assertEquals(w.str("plaintext_utf8"), String(wDec, Charsets.UTF_8))

        // 2. Non-canonical Base64URL trailing bits rejected (RFC 4648 §3.5)
        for (badB64u in e.strList("non_canonical_b64u")) {
            try {
                TeleportCryptoV2.decodeBase64Url(badB64u)
                fail("Expected IllegalArgumentException for non-canonical Base64URL '$badB64u'")
            } catch (_expected: IllegalArgumentException) {
                // Expected
            }
        }

        // 3. Contract ID injection & wildcard rejection (§0.1, §5.2 device_id != '*')
        for (badId in e.strList("invalid_contract_ids")) {
            try {
                TeleportCryptoV2.requireValidContractId(badId, "id")
                fail("Expected IllegalArgumentException for invalid contract ID '$badId'")
            } catch (_expected: IllegalArgumentException) {
                // Expected
            }
        }

        // 4. Verify-before-Decrypt 1-MiB slot single-bit tamper + slab flags/reserved non-zero rejection
        val vc = section("vector_c_slab_header")
        val slabId = TeleportCryptoV2.hexToBytes(vc.str("slab_id_hex"))
        val slot0 = ByteArray(TeleportCryptoV2.SLAB_SLOT_SIZE) { vc.intVal("slot0_fill_byte").toByte() }
        val slot0Hash = TeleportCryptoV2.hexToBytes(vc.str("expected_slot_hash_0_hex"))
        TeleportCryptoV2.verifySlabSlot1MiB(slabId, 0, slot0, slot0Hash)
        slot0[slot0.size - 1] = (slot0[slot0.size - 1].toInt() xor 0x01).toByte()
        try {
            TeleportCryptoV2.verifySlabSlot1MiB(slabId, 0, slot0, slot0Hash)
            fail("Expected SLAB_SLOT_HASH_MISMATCH on 1-bit tamper")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_SLOT_HASH_MISMATCH", expected.message)
        }

        val zeroHashes = List(TeleportCryptoV2.SLAB_SLOTS_PER_SLAB) { ByteArray(32) }
        val badFlagsHeader = TeleportCryptoV2.buildSlabHeader8KiB(slabId, zeroHashes)
        badFlagsHeader[31] = 0x01
        val badFlagsRoot = TeleportCryptoV2.bytesToHex(TeleportCryptoV2.computeSlabRoot(badFlagsHeader))
        try {
            TeleportCryptoV2.verifySlabHeader8KiB(badFlagsHeader, vc.str("slab_id_hex"), badFlagsRoot)
            fail("Expected SLAB_FLAGS_NON_ZERO")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_FLAGS_NON_ZERO", expected.message)
        }

        val badResHeader = TeleportCryptoV2.buildSlabHeader8KiB(slabId, zeroHashes)
        badResHeader[6176] = 0x01
        val badResRoot = TeleportCryptoV2.bytesToHex(TeleportCryptoV2.computeSlabRoot(badResHeader))
        try {
            TeleportCryptoV2.verifySlabHeader8KiB(badResHeader, vc.str("slab_id_hex"), badResRoot)
            fail("Expected SLAB_RESERVED_NON_ZERO")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_RESERVED_NON_ZERO", expected.message)
        }

        // 5. GCM v2 1024-B catalog bucket, Int.MAX_VALUE deflateLen overflow guard & truncated deflate rejection
        val catMaster = TeleportCryptoV2.hexToBytes(section("vector_d_gcm_v2").str("master_key_hex"))
        val catAad = "v2|media_catalog|m_603|1|7"
        val catEnv = TeleportCryptoV2.encryptGcmV2Envelope("""{"t":"Matrix"}""", catMaster, catAad, TeleportCryptoV2.BUCKET_SIZE_CATALOG)
        assertEquals("""{"t":"Matrix"}""", TeleportCryptoV2.decryptGcmV2Envelope(catEnv, catMaster, catAad, TeleportCryptoV2.BUCKET_SIZE_CATALOG))

        val maxLenBucket = ByteArray(TeleportCryptoV2.BUCKET_SIZE_CATALOG)
        ByteBuffer.wrap(maxLenBucket).order(ByteOrder.BIG_ENDIAN).putInt(0, Int.MAX_VALUE)
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(maxLenBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 64 * 1024)
            fail("Expected GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS on Int.MAX_VALUE deflateLen")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS", expected.message)
        }

        val truncBucket = TeleportCryptoV2.packBucketPaddedDeflate(
            "teleport truncated deflate stream test".toByteArray(Charsets.UTF_8),
            TeleportCryptoV2.BUCKET_SIZE_CATALOG
        )
        val origDefLen = ByteBuffer.wrap(truncBucket).order(ByteOrder.BIG_ENDIAN).getInt(0)
        val newDefLen = maxOf(1, origDefLen - 4)
        ByteBuffer.wrap(truncBucket).order(ByteOrder.BIG_ENDIAN).putInt(0, newDefLen)
        for (i in (4 + newDefLen) until truncBucket.size) truncBucket[i] = 0
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(truncBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 64 * 1024)
            fail("Expected SecurityException on truncated deflate stream")
        } catch (_expected: SecurityException) {
            // Expected GCM_V2_INCOMPLETE_DEFLATE
        }

        // 6. Wrapped user-key binary payload format (§5.2 #4: Leaf 65 B vs Primary 97 B)
        val uk = ByteArray(32) { 0x11 }
        val dp = ByteArray(32) { 0x22 }
        val up = ByteArray(32) { 0x33 }
        val leafBytes = TeleportCryptoV2.encodeWrappedUserKeyPayload(
            TeleportCryptoV2.WrappedUserKeyPayload(isPrimary = false, userPrivateKey32 = uk, devicePsk32 = dp)
        )
        assertEquals(65, leafBytes.size)
        assertEquals(0x01.toByte(), leafBytes[0])
        val leafDec = TeleportCryptoV2.decodeWrappedUserKeyPayload(leafBytes)
        assertFalse(leafDec.isPrimary)
        assertEquals(null, leafDec.userPsk32)

        try {
            TeleportCryptoV2.encodeWrappedUserKeyPayload(
                TeleportCryptoV2.WrappedUserKeyPayload(isPrimary = false, userPrivateKey32 = uk, devicePsk32 = dp, userPsk32 = up)
            )
            fail("Expected LEAF_MUST_NOT_RECEIVE_USER_PSK")
        } catch (expected: SecurityException) {
            assertEquals("LEAF_MUST_NOT_RECEIVE_USER_PSK", expected.message)
        }

        val primBytes = TeleportCryptoV2.encodeWrappedUserKeyPayload(
            TeleportCryptoV2.WrappedUserKeyPayload(isPrimary = true, userPrivateKey32 = uk, devicePsk32 = dp, userPsk32 = up)
        )
        assertEquals(97, primBytes.size)
        assertEquals(0x02.toByte(), primBytes[0])
        val primDec = TeleportCryptoV2.decodeWrappedUserKeyPayload(primBytes)
        assertTrue(primDec.isPrimary)
        assertArrayEquals(up, primDec.userPsk32)

        // 7. Pre-crypto GCM v2 bucket alignment guard & strict fatal UTF-8 rejection
        val unalignedRaw = ByteArray(1 + 16 + 12 + 16 + 100 + 16)
        unalignedRaw[0] = TeleportCryptoV2.ENVELOPE_VERSION_V2
        try {
            TeleportCryptoV2.decryptGcmV2Envelope(
                TeleportCryptoV2.encodeBase64Url(unalignedRaw),
                catMaster,
                catAad,
                TeleportCryptoV2.BUCKET_SIZE_CATALOG
            )
            fail("Expected GCM_V2_ENVELOPE_UNALIGNED")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_ENVELOPE_UNALIGNED", expected.message)
        }

        val vd = section("vector_d_gcm_v2")
        val badUtf8Salt = TeleportCryptoV2.hexToBytes(vd.str("salt_hex"))
        val badUtf8Nonce = TeleportCryptoV2.hexToBytes(vd.str("deterministic_gcm_nonce_hex"))
        val badUtf8Mat = TeleportCryptoV2.deriveGcmV2KeyMaterial(catMaster, badUtf8Salt, catAad)
        val badUtf8Padded = TeleportCryptoV2.packBucketPaddedDeflate(
            byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x80.toByte()),
            TeleportCryptoV2.BUCKET_SIZE_CATALOG
        )
        val badUtf8Ct = TeleportCryptoV2.encryptGcmV2Raw(badUtf8Mat.subkey, badUtf8Nonce, catAad, badUtf8Padded)
        val badUtf8Env = ByteArray(45 + badUtf8Ct.size)
        badUtf8Env[0] = TeleportCryptoV2.ENVELOPE_VERSION_V2
        System.arraycopy(badUtf8Salt, 0, badUtf8Env, 1, 16)
        System.arraycopy(badUtf8Nonce, 0, badUtf8Env, 17, 12)
        System.arraycopy(badUtf8Mat.kcommit, 0, badUtf8Env, 29, 16)
        System.arraycopy(badUtf8Ct, 0, badUtf8Env, 45, badUtf8Ct.size)
        try {
            TeleportCryptoV2.decryptGcmV2Envelope(
                TeleportCryptoV2.encodeBase64Url(badUtf8Env),
                catMaster,
                catAad,
                TeleportCryptoV2.BUCKET_SIZE_CATALOG
            )
            fail("Expected GCM_V2_INVALID_UTF8")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_INVALID_UTF8", expected.message)
        }

        // 8. §2.2 validateSlabExtents anti-truncation, bounds, overlap & root-conflict checks
        val sId1 = vc.str("slab_id_hex")
        val sRoot1 = vc.str("expected_slab_root_hex")
        val sId2 = "a91f4028cc1000229988776655443322"
        val sRoot2 = "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4"
        val sId3 = "3e119f00112233445566778899aabbcc"
        val sRoot3 = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"
        val validExtents = listOf(
            TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot1, 0, 192),
            TeleportCryptoV2.SlabExtentDescriptor(sId2, sRoot2, 0, 192),
            TeleportCryptoV2.SlabExtentDescriptor(sId3, sRoot3, 0, 66)
        )
        assertEquals(450L, TeleportCryptoV2.validateSlabExtents(validExtents, 471_230_412L))
        try {
            TeleportCryptoV2.validateSlabExtents(emptyList(), 1024L)
            fail("Expected SLAB_EXTENTS_EMPTY")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENTS_EMPTY", expected.message)
        }
        try {
            TeleportCryptoV2.validateSlabExtents(
                listOf(TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot1, 190, 3)),
                3L * 1_048_576L
            )
            fail("Expected SLAB_EXTENT_SLOT_BOUNDS_INVALID")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENT_SLOT_BOUNDS_INVALID", expected.message)
        }
        try {
            TeleportCryptoV2.validateSlabExtents(
                listOf(
                    TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot1, 0, 2),
                    TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot1, 1, 2)
                ),
                4L * 1_048_576L
            )
            fail("Expected SLAB_EXTENT_SLOT_OVERLAP")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENT_SLOT_OVERLAP", expected.message)
        }
        try {
            TeleportCryptoV2.validateSlabExtents(
                listOf(
                    TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot1, 0, 1),
                    TeleportCryptoV2.SlabExtentDescriptor(sId1, sRoot2, 1, 1)
                ),
                2L * 1_048_576L
            )
            fail("Expected SLAB_EXTENT_ROOT_CONFLICT")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENT_ROOT_CONFLICT", expected.message)
        }
        try {
            TeleportCryptoV2.validateSlabExtents(validExtents, 450L * 1_048_576L + 1L)
            fail("Expected SLAB_EXTENTS_TRUNCATED")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENTS_TRUNCATED", expected.message)
        }
        try {
            TeleportCryptoV2.validateSlabExtents(validExtents, 449L * 1_048_576L)
            fail("Expected SLAB_EXTENTS_OVERALLOCATED")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_EXTENTS_OVERALLOCATED", expected.message)
        }

        // 9. Post-EOF trailing deflate garbage rejection (RFC 1951 smuggling guard)
        val cleanBucket = TeleportCryptoV2.packBucketPaddedDeflate(
            """{"clean":true}""".toByteArray(Charsets.UTF_8),
            TeleportCryptoV2.BUCKET_SIZE_CATALOG
        )
        val cleanDefLen = ByteBuffer.wrap(cleanBucket).order(ByteOrder.BIG_ENDIAN).getInt(0)
        val smuggleBucket = cleanBucket.copyOf()
        ByteBuffer.wrap(smuggleBucket).order(ByteOrder.BIG_ENDIAN).putInt(0, cleanDefLen + 4)
        smuggleBucket[4 + cleanDefLen] = 0xDE.toByte()
        smuggleBucket[4 + cleanDefLen + 1] = 0xAD.toByte()
        smuggleBucket[4 + cleanDefLen + 2] = 0xBE.toByte()
        smuggleBucket[4 + cleanDefLen + 3] = 0xEF.toByte()
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(smuggleBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 64 * 1024)
            fail("Expected GCM_V2_TRAILING_DEFLATE_BYTES")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_TRAILING_DEFLATE_BYTES", expected.message)
        }

        // 10. CTR streaming-split parity across 16-byte block boundary at 5 GiB + empty-input validation
        val vb = section("vector_b_ctr_v2_5gib")
        val vbMat = TeleportCryptoV2.deriveMediaCtrV2Material(
            TeleportCryptoV2.hexToBytes(vb.str("media_master_key_hex")),
            TeleportCryptoV2.hexToBytes(vb.str("source_salt_hex"))
        )
        val vbPt = vb.str("plaintext_utf8").toByteArray(Charsets.UTF_8)
        val vbOff = vb.longVal("global_offset")
        val part1 = TeleportCryptoV2.xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, vbOff, vbPt.copyOfRange(0, 3))
        val part2 = TeleportCryptoV2.xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, vbOff + 3L, vbPt.copyOfRange(3, vbPt.size))
        assertEquals(vb.str("expected_ciphertext_hex"), TeleportCryptoV2.bytesToHex(part1 + part2))
        try {
            TeleportCryptoV2.xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, -1L, ByteArray(0))
            fail("Expected IllegalArgumentException for negative offset with empty data")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
        try {
            TeleportCryptoV2.xcryptCtrAtOffset(vbMat.encKey, ByteArray(12), 0L, ByteArray(0))
            fail("Expected IllegalArgumentException for short IV with empty data")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }

        // 11. Ed25519 Taming-the-Many-EdDSAs: exact S == L, non-canonical R (y >= p), and small-order R
        val r = section("raw_key_and_curve_invariants")
        val edPubB64u = r.str("expected_ed25519_pub_b64u")
        val validSig = TeleportCryptoV2.hexToBytes(r.str("expected_ed25519_bind_sig_hex"))
        val edMsg = r.str("ed25519_bind_message_utf8").toByteArray(Charsets.UTF_8)
        val sigExactL = validSig.copyOf()
        val lBytes = TeleportCryptoV2.hexToBytes("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010")
        System.arraycopy(lBytes, 0, sigExactL, 32, 32)
        assertFalse(TeleportCryptoV2.ed25519VerifyRaw(edPubB64u, sigExactL, edMsg))
        val sigNonCanonR = validSig.copyOf()
        System.arraycopy(TeleportCryptoV2.hexToBytes("edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f"), 0, sigNonCanonR, 0, 32)
        assertFalse(TeleportCryptoV2.ed25519VerifyRaw(edPubB64u, sigNonCanonR, edMsg))
        val sigSmallOrderR = validSig.copyOf()
        System.arraycopy(TeleportCryptoV2.hexToBytes("0100000000000000000000000000000000000000000000000000000000000000"), 0, sigSmallOrderR, 0, 32)
        assertFalse(TeleportCryptoV2.ed25519VerifyRaw(edPubB64u, sigSmallOrderR, edMsg))

        // 12. Envelope 0x02 tamper matrix (nonce/ct/tag bitflip, keySlot swap, expectedPlaintextLength, low-order ephPub)
        val ve = section("vector_e_pq_psk_x25519")
        val veDevPriv = TeleportCryptoV2.hexToBytes(ve.str("dev_priv_hex"))
        val veDevPsk = TeleportCryptoV2.hexToBytes(ve.str("expected_device_psk_hex"))
        val veEnvB64u = ve.str("expected_envelope_v2_b64u")
        val veEnvBytes = TeleportCryptoV2.decodeBase64Url(veEnvB64u)

        val unwrapped32 = TeleportCryptoV2.unwrapKeyEnvelopeV2(
            envelopeB64u = veEnvB64u,
            recipientEncPriv32 = veDevPriv,
            activePsk32 = veDevPsk,
            userHash = ve.str("user_hash"),
            deviceId = ve.str("device_id"),
            keySlot = ve.str("key_slot"),
            expectedPlaintextLength = 32
        )
        assertEquals(32, unwrapped32.size)

        try {
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = veEnvB64u,
                recipientEncPriv32 = veDevPriv,
                activePsk32 = veDevPsk,
                userHash = ve.str("user_hash"),
                deviceId = ve.str("device_id"),
                keySlot = ve.str("key_slot"),
                expectedPlaintextLength = 65
            )
            fail("Expected WRAP_V2_PAYLOAD_LENGTH_MISMATCH")
        } catch (expected: SecurityException) {
            assertEquals("WRAP_V2_PAYLOAD_LENGTH_MISMATCH", expected.message)
        }

        for (flipOffset in intArrayOf(49, 77, veEnvBytes.size - 1)) {
            val mutated = veEnvBytes.copyOf()
            mutated[flipOffset] = (mutated[flipOffset].toInt() xor 0x01).toByte()
            try {
                TeleportCryptoV2.unwrapKeyEnvelopeV2(
                    envelopeB64u = TeleportCryptoV2.encodeBase64Url(mutated),
                    recipientEncPriv32 = veDevPriv,
                    activePsk32 = veDevPsk,
                    userHash = ve.str("user_hash"),
                    deviceId = ve.str("device_id"),
                    keySlot = ve.str("key_slot")
                )
                fail("Expected exception on envelope tamper at offset $flipOffset")
            } catch (_expected: Exception) {
                // Expected AEADBadTagException / GeneralSecurityException
            }
        }

        val lowOrderEnv = veEnvBytes.copyOf()
        for (i in 1 until 33) lowOrderEnv[i] = 0
        try {
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = TeleportCryptoV2.encodeBase64Url(lowOrderEnv),
                recipientEncPriv32 = veDevPriv,
                activePsk32 = veDevPsk,
                userHash = ve.str("user_hash"),
                deviceId = ve.str("device_id"),
                keySlot = ve.str("key_slot")
            )
            fail("Expected X25519_SMALL_SUBGROUP_REJECTED")
        } catch (expected: SecurityException) {
            assertEquals("X25519_SMALL_SUBGROUP_REJECTED", expected.message)
        }

        try {
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = veEnvB64u,
                recipientEncPriv32 = veDevPriv,
                activePsk32 = veDevPsk,
                userHash = ve.str("user_hash"),
                deviceId = ve.str("device_id"),
                keySlot = "2"
            )
            fail("Expected WRAP_V2_KCOMMIT_MISMATCH on keySlot swap")
        } catch (expected: SecurityException) {
            assertEquals("WRAP_V2_KCOMMIT_MISMATCH", expected.message)
        }

        // 13. unpackBucketPaddedDeflate zero/negative guards, strict lowercase slab hex & SecretBytes.takeAndZeroize
        for (badBucket in intArrayOf(0, -TeleportCryptoV2.BUCKET_SIZE_CATALOG)) {
            try {
                TeleportCryptoV2.unpackBucketPaddedDeflate(cleanBucket, badBucket, 64 * 1024)
                fail("Expected IllegalArgumentException for bucketSize=$badBucket")
            } catch (_expected: IllegalArgumentException) {
                // Expected
            }
        }
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(cleanBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 0)
            fail("Expected IllegalArgumentException for maxInflateBytes=0")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
        val validHeader = TeleportCryptoV2.buildSlabHeader8KiB(slabId, zeroHashes)
        val validRootLower = TeleportCryptoV2.bytesToHex(TeleportCryptoV2.computeSlabRoot(validHeader))
        try {
            TeleportCryptoV2.verifySlabHeader8KiB(validHeader, vc.str("slab_id_hex"), validRootLower.uppercase())
            fail("Expected SLAB_ROOT_MISMATCH for uppercase slab_root_hex")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_ROOT_MISMATCH", expected.message)
        }
        val rawSecretSrc = byteArrayOf(9, 8, 7, 6)
        TeleportCryptoV2.SecretBytes.takeAndZeroize(rawSecretSrc).use { sb ->
            assertArrayEquals(byteArrayOf(0, 0, 0, 0), rawSecretSrc)
            assertArrayEquals(byteArrayOf(9, 8, 7, 6), sb.copyOut())
        }

        // 14. Corrupt deflate normalization, exact maxInflateBytes boundary, short GCM ct & CTR end-offset overflow
        val corruptBucket = ByteArray(TeleportCryptoV2.BUCKET_SIZE_CATALOG)
        ByteBuffer.wrap(corruptBucket).order(ByteOrder.BIG_ENDIAN).putInt(0, 4)
        for (i in 4 until 8) corruptBucket[i] = 0xFF.toByte()
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(corruptBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 64 * 1024)
            fail("Expected GCM_V2_DEFLATE_CORRUPT")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_DEFLATE_CORRUPT", expected.message)
        }

        val exactPayload = ByteArray(256) { 0x41 }
        val exactBucket = TeleportCryptoV2.packBucketPaddedDeflate(exactPayload, TeleportCryptoV2.BUCKET_SIZE_CATALOG)
        assertEquals(256, TeleportCryptoV2.unpackBucketPaddedDeflate(exactBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 256).size)
        try {
            TeleportCryptoV2.unpackBucketPaddedDeflate(exactBucket, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 255)
            fail("Expected GCM_V2_INFLATE_LIMIT_EXCEEDED:255")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_INFLATE_LIMIT_EXCEEDED:255", expected.message)
        }

        try {
            TeleportCryptoV2.decryptGcmV2Raw(catMaster, badUtf8Nonce, catAad, ByteArray(15))
            fail("Expected GCM_V2_CIPHERTEXT_TOO_SHORT")
        } catch (expected: SecurityException) {
            assertEquals("GCM_V2_CIPHERTEXT_TOO_SHORT", expected.message)
        }
        try {
            TeleportCryptoV2.xcryptCtrAtOffset(wKey, wIv, Long.MAX_VALUE, byteArrayOf(0x01))
            fail("Expected IllegalArgumentException for CTR end-offset overflow")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }

        // 15. Java/Kotlin Regex \z trailing-LF guard & strict ASCII hexToBytes (rejects fullwidth Unicode digits)
        try {
            TeleportCryptoV2.verifySlabHeader8KiB(validHeader, vc.str("slab_id_hex") + "\n", validRootLower)
            fail("Expected SLAB_ID_MISMATCH on trailing newline")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_ID_MISMATCH", expected.message)
        }
        for (badHex in listOf("\uFF10\uFF10", "0x0Xabcd", "\u0000abcd\u0000")) {
            try {
                TeleportCryptoV2.hexToBytes(badHex)
                fail("Expected IllegalArgumentException for malformed hex '$badHex'")
            } catch (_expected: IllegalArgumentException) {
                // Expected
            }
        }

        // 16. Non-canonical X25519 recipient key rejected in wrapKeyEnvelopeV2 & pre-crypto param guards
        val badRecipPub = TeleportCryptoV2.hexToBytes(ve.str("expected_dev_pub_hex")).apply {
            this[31] = (this[31].toInt() or 0x80).toByte()
        }
        try {
            TeleportCryptoV2.wrapKeyEnvelopeV2(
                plaintextKeyBytes = ByteArray(32) { 0x55 },
                recipientEncPubB64u = TeleportCryptoV2.encodeBase64Url(badRecipPub),
                activePsk32 = veDevPsk,
                userHash = ve.str("user_hash"),
                deviceId = ve.str("device_id"),
                keySlot = "1"
            )
            fail("Expected X25519_NON_CANONICAL_KEY_REJECTED in wrapKeyEnvelopeV2")
        } catch (expected: SecurityException) {
            assertEquals("X25519_NON_CANONICAL_KEY_REJECTED", expected.message)
        }
        try {
            TeleportCryptoV2.decryptGcmV2Envelope("invalid", catMaster, catAad, TeleportCryptoV2.BUCKET_SIZE_CATALOG, 0)
            fail("Expected IllegalArgumentException for maxInflateBytes=0")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
        try {
            TeleportCryptoV2.unwrapKeyEnvelopeV2(
                envelopeB64u = "invalid",
                recipientEncPriv32 = TeleportCryptoV2.hexToBytes(ve.str("dev_priv_hex")),
                activePsk32 = veDevPsk,
                userHash = ve.str("user_hash"),
                deviceId = ve.str("device_id"),
                keySlot = "1",
                expectedPlaintextLength = 0
            )
            fail("Expected IllegalArgumentException for expectedPlaintextLength=0")
        } catch (_expected: IllegalArgumentException) {
            // Expected
        }
    }

    @Test
    fun testByoTgApiTransferPayloadAndEnvelopeV2() {
        val sampleApiId = 24681357
        val sampleApiHash = "0123456789abcdef0123456789abcdef"

        val payload = TeleportCryptoV2.ByoTgApiTransferPayload(sampleApiId, sampleApiHash)
        assertEquals("ByoTgApiTransferPayload[REDACTED]", payload.toString())

        val encoded = TeleportCryptoV2.encodeByoTgApiTransferPayload(sampleApiId, sampleApiHash)
        assertEquals(TeleportCryptoV2.BYO_PAIRING_PAYLOAD_BYTES, encoded.size)
        assertEquals(TeleportCryptoV2.BYO_PAIRING_PAYLOAD_VERSION, encoded[0])

        val decoded = TeleportCryptoV2.decodeByoTgApiTransferPayload(encoded)
        assertEquals(sampleApiId, decoded.apiId)
        assertEquals(sampleApiHash, decoded.apiHash)

        // Non-zero padding byte must be rejected fail-closed
        val tamperedPad = encoded.copyOf().apply { this[63] = 0x01 }
        try {
            TeleportCryptoV2.decodeByoTgApiTransferPayload(tamperedPad)
            fail("Expected BYO_PAIRING_PAYLOAD_NON_ZERO_PADDING")
        } catch (expected: SecurityException) {
            assertEquals("BYO_PAIRING_PAYLOAD_NON_ZERO_PADDING", expected.message)
        }

        // Round-trip via 0x02 X25519 + pair_psk envelope (strictly separate from Leaf 0x01 user_key)
        val ve = section("vector_e_pq_psk_x25519")
        val tvEncPriv = TeleportCryptoV2.hexToBytes(ve.str("dev_priv_hex"))
        val tvEncPubB64u = ve.str("expected_dev_pub_b64u")
        val pairPsk = ByteArray(32) { idx -> (0xA0 + idx).toByte() }
        val userHash = ve.str("user_hash")
        val tvDeviceId = "dev_firetv_leaf_01"

        val wrappedB64u = TeleportCryptoV2.wrapByoTgApiEnvelopeV2(
            apiId = sampleApiId,
            apiHash = sampleApiHash,
            recipientEncPubB64u = tvEncPubB64u,
            pairPsk32 = pairPsk,
            userHash = userHash,
            deviceId = tvDeviceId
        )
        val unwrapped = TeleportCryptoV2.unwrapByoTgApiEnvelopeV2(
            envelopeB64u = wrappedB64u,
            recipientEncPriv32 = tvEncPriv,
            pairPsk32 = pairPsk,
            userHash = userHash,
            deviceId = tvDeviceId
        )
        assertEquals(sampleApiId, unwrapped.apiId)
        assertEquals(sampleApiHash, unwrapped.apiHash)

        val wrongPairPsk = pairPsk.copyOf().apply { this[0] = (this[0].toInt() xor 0xFF).toByte() }
        try {
            TeleportCryptoV2.unwrapByoTgApiEnvelopeV2(
                envelopeB64u = wrappedB64u,
                recipientEncPriv32 = tvEncPriv,
                pairPsk32 = wrongPairPsk,
                userHash = userHash,
                deviceId = tvDeviceId
            )
            fail("Expected WRAP_V2_KCOMMIT_MISMATCH for wrong pair_psk")
        } catch (expected: SecurityException) {
            assertEquals("WRAP_V2_KCOMMIT_MISMATCH", expected.message)
        }
    }

    /**
     * Zero-dependency JSON parser for JVM unit tests (avoids Android stubbed org.json.JSONObject).
     */
    private class MinimalJsonParser(private val src: String) {
        private var pos = 0

        fun parse(): Any? {
            skipWs()
            return parseValue()
        }

        private fun parseValue(): Any? {
            skipWs()
            return when (val ch = src[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't', 'f' -> parseBoolean()
                'n' -> { pos += 4; null }
                '-', in '0'..'9' -> parseNumber()
                else -> error("Unexpected JSON char '$ch' at $pos")
            }
        }

        private fun parseObject(): Map<String, Any?> {
            pos++ // '{'
            val map = LinkedHashMap<String, Any?>()
            skipWs()
            if (src[pos] == '}') { pos++; return map }
            while (true) {
                skipWs()
                val key = parseString()
                skipWs()
                require(src[pos++] == ':')
                map[key] = parseValue()
                skipWs()
                when (src[pos++]) {
                    ',' -> continue
                    '}' -> return map
                    else -> error("Expected ',' or '}' at $pos")
                }
            }
        }

        private fun parseArray(): List<Any?> {
            pos++ // '['
            val list = ArrayList<Any?>()
            skipWs()
            if (src[pos] == ']') { pos++; return list }
            while (true) {
                list.add(parseValue())
                skipWs()
                when (src[pos++]) {
                    ',' -> continue
                    ']' -> return list
                    else -> error("Expected ',' or ']' at $pos")
                }
            }
        }

        private fun parseString(): String {
            pos++ // '"'
            val sb = StringBuilder()
            while (pos < src.length) {
                when (val ch = src[pos++]) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        when (val esc = src[pos++]) {
                            '"', '\\', '/' -> sb.append(esc)
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                val hex = src.substring(pos, pos + 4)
                                sb.append(hex.toInt(16).toChar())
                                pos += 4
                            }
                            else -> error("Invalid escape \\$esc")
                        }
                    }
                    else -> sb.append(ch)
                }
            }
            error("Unterminated JSON string")
        }

        private fun parseBoolean(): Boolean {
            return if (src.startsWith("true", pos)) { pos += 4; true }
            else { pos += 5; false }
        }

        private fun parseNumber(): Number {
            val start = pos
            if (src[pos] == '-') pos++
            while (pos < src.length && src[pos] in '0'..'9') pos++
            var isFloat = false
            if (pos < src.length && src[pos] == '.') {
                isFloat = true
                pos++
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            val token = src.substring(start, pos)
            return if (isFloat) token.toDouble() else token.toLong()
        }

        private fun skipWs() {
            while (pos < src.length && src[pos].isWhitespace()) pos++
        }
    }

    // =========================================================================
    // K5 Cross-Language Parity Tests (Golden Vectors F, G, J + Live-Pairing + R2)
    // =========================================================================

    @Test
    fun testGoldenVectorF_VipInviteCodeAndWelcomeEnvelopeParity() {
        // Exact Vector F values from tests/crypto-v2.test.ts
        val codeBytes = TeleportCryptoV2.hexToBytes("0123456789abcdef0123")
        val formatted = TeleportCryptoV2.encodeVipInviteCode16FromBytes(codeBytes)
        assertEquals("04HM-ASW9-NF6Y-Y093", formatted)
        assertArrayEquals(codeBytes, TeleportCryptoV2.decodeVipInviteCode16ToBytes("o4hm asw9 nf6y y093"))
        assertEquals("04HMASW9NF6YY093", TeleportCryptoV2.normalizeVipInviteCode16("O4HM-ASW9-NF6Y-Y093"))

        val inviteId = "inv_k1_vector_01"
        TeleportCryptoV2.deriveWelcomeEnvelopeKeys(formatted, inviteId).use { mat ->
            assertEquals(
                "e2b475fdf1d61edf6e65adf77024256b6c4b670285c77ae0e7c50f2866ffa27e",
                TeleportCryptoV2.bytesToHex(mat.encKey)
            )
            assertEquals(
                "47606e5ff20ab3053861488d9f87e11f1d7d3c761e4374a2c15674e56c412959",
                TeleportCryptoV2.bytesToHex(mat.claimToken)
            )
            assertEquals(
                "5pqiUC8mKPUtddWtfs-d3Hyw5zGYmu87B5zJ_XrqaYw",
                mat.claimTokenHashB64u
            )
        }

        // Roundtrip seal/open Welcome Envelope V1 (trusted with multi-version v1..v2 keys + R2 URL)
        val adminSeed = ByteArray(32) { (it + 11).toByte() }
        val adminPub = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.deriveEd25519PublicKeyRaw(adminSeed))
        val keyV1 = TeleportCryptoV2.encodeBase64Url(ByteArray(32) { 0x11 })
        val keyV2 = TeleportCryptoV2.encodeBase64Url(ByteArray(32) { 0x22 })
        val userKey = TeleportCryptoV2.encodeBase64Url(ByteArray(32) { 0x33 })
        val userPsk = TeleportCryptoV2.encodeBase64Url(ByteArray(32) { 0x44 })

        val trustedPayload = TeleportCryptoV2.WelcomeEnvelopePayloadV1(
            deviceTier = "trusted",
            appKeys = mapOf(1 to keyV1, 2 to keyV2),
            activeAppKeyVersion = 2,
            userKeyB64u = userKey,
            userPskB64u = userPsk,
            adminEd25519Pubkey = adminPub,
            r2SnapshotPublicUrl = "https://pub-abc123.r2.dev/"
        )
        val sealed = TeleportCryptoV2.sealWelcomeEnvelopeV1(formatted, inviteId, trustedPayload)
        assertEquals("5pqiUC8mKPUtddWtfs-d3Hyw5zGYmu87B5zJ_XrqaYw", sealed.claimTokenHashB64u)
        val opened = TeleportCryptoV2.openWelcomeEnvelopeV1(sealed.envelopeB64u, formatted, inviteId, "trusted")
        assertEquals(2, opened.activeAppKeyVersion)
        assertEquals(keyV1, opened.appKeys[1])
        assertEquals(keyV2, opened.appKeys[2])
        assertEquals(userPsk, opened.userPskB64u)
        assertEquals("https://pub-abc123.r2.dev", opened.r2SnapshotPublicUrl)

        // Strict Leaf isolation: leaf envelope must NEVER contain user_psk
        try {
            TeleportCryptoV2.validateWelcomeEnvelopePayloadV1(
                TeleportCryptoV2.WelcomeEnvelopePayloadV1(
                    deviceTier = "leaf",
                    appKeys = mapOf(1 to keyV1),
                    activeAppKeyVersion = 1,
                    userKeyB64u = userKey,
                    userPskB64u = userPsk,
                    adminEd25519Pubkey = adminPub
                )
            )
            fail("Expected WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK")
        } catch (e: SecurityException) {
            assertEquals("WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK", e.message)
        }
    }

    @Test
    fun testGoldenVectorG_VisualSas3Parity() {
        assertEquals(32, TeleportCryptoV2.VISUAL_SAS_SYMBOLS_32.size)
        val r1 = TeleportCryptoV2.deriveVisualSas3("TELEPORT_SAS_K1_TEST")
        assertEquals(listOf(9, 19, 18), r1.indices)
        assertEquals("⭐ Stern · 🚀 Rakete · 🚂 Zug", r1.display)

        val r2 = TeleportCryptoV2.deriveVisualSas3(TeleportCryptoV2.hexToBytes("000102030405060708090a0b0c0d0e0f"))
        assertEquals(listOf(23, 25, 2), r2.indices)
        assertEquals("🎁 Geschenk · 🌻 Blume · 🌲 Baum", r2.display)
    }

    @Test
    fun testGoldenVectorJ_ClubCardAndMagicLinkParity() {
        val secret32 = TeleportCryptoV2.hexToBytes("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f")
        val card256Str = "TPCARD1:cc_k1_vector_01.${TeleportCryptoV2.encodeBase64Url(secret32)}"
        TeleportCryptoV2.parseClubCardPayloadV1(card256Str).use { parsed ->
            assertEquals("secret256", parsed.mode)
            TeleportCryptoV2.deriveClubCardKeysV1(parsed).use { mat ->
                assertEquals(
                    "deba6f28ea85b141cb46f2a7265e1ea723cc52983a929d70dc03b893cc69ee5b",
                    TeleportCryptoV2.bytesToHex(mat.encKey)
                )
                assertEquals("D1djr3I02bMejc1G3AHRveRMesn2kh0-LwdP4WWukZk", mat.claimTokenHashB64u)
            }
        }

        val card16Str = "https://kino.example.com/app#card=TPCARD1:cc_k1_vector_02.04HM-ASW9-NF6Y-Y093"
        TeleportCryptoV2.parseClubCardPayloadV1(card16Str).use { parsed ->
            assertEquals("code16", parsed.mode)
            TeleportCryptoV2.deriveClubCardKeysV1(parsed).use { mat ->
                assertEquals(
                    "f8d5e34fda0ae674bd953ff4a9f4beb4dc20cc2edd806e3556c041ef65839d13",
                    TeleportCryptoV2.bytesToHex(mat.encKey)
                )
                assertEquals("giO5Zd0LShw6aQZxlEVGNtHwKGapMPyR82XnjSIoUrk", mat.claimTokenHashB64u)
            }
        }

        val invMagic = TeleportCryptoV2.parseMagicLinkFragment("https://kino.example.com/app#inv=inv_abc123.04HM-ASW9-NF6Y-Y093")
        assertTrue(invMagic != null)
        assertEquals("invite", invMagic!!.kind)
        assertEquals("inv_abc123", invMagic.id)
        assertEquals("04HM-ASW9-NF6Y-Y093", invMagic.secret)
        assertEquals("https://kino.example.com", invMagic.originHint)
    }

    @Test
    fun testLivePairingWelcomeWrapUnwrapAndR2SnapshotManifestVerification() {
        // 1. Live-Pairing Wrap/Unwrap roundtrip (Leaf TV)
        val tvPriv = com.google.crypto.tink.subtle.X25519.generatePrivateKey()
        val tvPub = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.deriveX25519PublicKeyRaw(tvPriv))
        val adminSeed = ByteArray(32) { (it + 31).toByte() }
        val adminPub = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.deriveEd25519PublicKeyRaw(adminSeed))
        val appKeyV1 = ByteArray(32) { (it + 71).toByte() }
        val leafPayload = TeleportCryptoV2.WelcomeEnvelopePayloadV1(
            deviceTier = "leaf",
            appKeys = mapOf(1 to TeleportCryptoV2.encodeBase64Url(appKeyV1)),
            activeAppKeyVersion = 1,
            userKeyB64u = TeleportCryptoV2.encodeBase64Url(ByteArray(32) { 0x55 }),
            userPskB64u = null,
            adminEd25519Pubkey = adminPub,
            r2SnapshotPublicUrl = "https://cdn.example.com"
        )
        val wrapped = TeleportCryptoV2.wrapLivePairingWelcomeEnvelope(leafPayload, tvPub, "482917", "dev_firetv_01")
        val unwrapped = TeleportCryptoV2.unwrapLivePairingWelcomeEnvelope(wrapped, tvPriv, "482917", "dev_firetv_01", "leaf")
        assertEquals("leaf", unwrapped.deviceTier)
        assertEquals(null, unwrapped.userPskB64u)
        assertEquals("https://cdn.example.com", unwrapped.r2SnapshotPublicUrl)

        // Wrong ticket code must fail kcommit/GCM
        try {
            TeleportCryptoV2.unwrapLivePairingWelcomeEnvelope(wrapped, tvPriv, "999999", "dev_firetv_01", "leaf")
            fail("Expected LIVE_PAIRING_KCOMMIT_MISMATCH")
        } catch (e: SecurityException) {
            assertEquals("LIVE_PAIRING_KCOMMIT_MISMATCH", e.message)
        }

        // 2. 0-Worker-R2 Snapshot Paths, URL hygiene & Ed25519 Manifest Signing/Verification
        assertEquals("https://pub-r2.example.com", TeleportCryptoV2.normalizePublicHttpsOriginUrl("https://pub-r2.example.com/"))
        assertEquals(null, TeleportCryptoV2.normalizePublicHttpsOriginUrl("http://pub-r2.example.com"))
        assertEquals(null, TeleportCryptoV2.normalizePublicHttpsOriginUrl("https://127.0.0.1"))
        assertEquals(null, TeleportCryptoV2.normalizePublicHttpsOriginUrl("https://192.168.1.5"))

        val paths1 = TeleportCryptoV2.deriveR2SnapshotPaths(appKeyV1, 42L)
        val paths2 = TeleportCryptoV2.deriveR2SnapshotPaths(appKeyV1, 99L)
        assertEquals(paths1.manifestPath, paths2.manifestPath) // Stable manifest path regardless of rev!
        assertEquals("m/fb036e1e19f6cf7636cbdeed8332cf87/tp-snap-manifest.json", paths1.manifestPath)
        assertEquals("s/cdb87c32e3b4e688ebbfeb6a3d19c32c/", paths1.chunkPrefix)
        assertTrue(paths1.chunkPrefix != paths2.chunkPrefix)

        val chunkSha = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.sha256("chunk-data".toByteArray()))
        val unsigned = TeleportCryptoV2.R2SnapshotManifestUnsigned(
            snapshotRev = 42L,
            keyVersion = 1,
            chunkPrefix = paths1.chunkPrefix,
            dbEpochId = "ep_r2_test",
            totalItems = 1200,
            createdAtMs = 1730000000000L,
            chunks = listOf(TeleportCryptoV2.R2SnapshotChunkEntry("tp-snap-0001.bin", chunkSha, 4096L, 1200))
        )
        val signed = TeleportCryptoV2.signR2SnapshotManifest(unsigned, adminSeed)
        assertEquals(
            "9eH3MbU5hubebA8FlV8hkdN8RR4O2hUI_aQdUQu2ZECrsPaSwWSZCjPjpfZelSECU3ObMPwm5uPoVzWfCX3zBg",
            signed.adminSigB64u
        )
        assertTrue(TeleportCryptoV2.verifyR2SnapshotManifest(signed, adminPub))
        // Tampering snapshot_rev must invalidate signature
        val tampered = signed.copy(snapshotRev = 43L)
        assertFalse(TeleportCryptoV2.verifyR2SnapshotManifest(tampered, adminPub))
    }
}

