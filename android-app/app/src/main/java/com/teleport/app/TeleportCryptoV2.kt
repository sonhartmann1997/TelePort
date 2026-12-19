package com.teleport.app

import com.google.crypto.tink.subtle.Ed25519Sign
import com.google.crypto.tink.subtle.Ed25519Verify
import com.google.crypto.tink.subtle.X25519
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.util.Arrays
import java.util.zip.DataFormatException
import java.util.zip.Deflater
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * TelePort V1.4-Final (Phase 0) — Canonical V2 Cryptography Primitives (Kotlin).
 * Single Source of Truth: docs/CONTRACT.md (V1.4-Final).
 *
 * Strict Fire OS 6/7/8 Provider Separation (§0.6):
 * - Symmetric & Hash (AES/CTR/NoPadding, AES/GCM/NoPadding, SHA-256, HmacSHA256):
 *   Android system Conscrypt ("AndroidOpenSSL") / JVM Conscrypt ("Conscrypt") — NEVER "BC".
 * - Asymmetric (Ed25519 & X25519):
 *   Google Tink (`com.google.crypto.tink:tink-android`) operating natively on 32-byte raw keys.
 */
object TeleportCryptoV2 {

    const val ENVELOPE_VERSION_V2: Byte = 0x02
    const val GCM_SALT_BYTES = 16
    const val GCM_NONCE_BYTES = 12
    const val GCM_KCOMMIT_BYTES = 16
    const val GCM_TAG_BITS = 128
    const val GCM_TAG_BYTES = 16
    const val BUCKET_SIZE_CATALOG = 1024
    const val BUCKET_SIZE_USER_STATE = 4096

    const val SLAB_HEADER_SIZE = 8192
    const val SLAB_SLOT_SIZE = 1_048_576 // 1 MiB
    const val SLAB_SLOTS_PER_SLAB = 192
    const val SLAB_PAYLOAD_SIZE = SLAB_SLOTS_PER_SLAB * SLAB_SLOT_SIZE // 201,326,592
    const val SLAB_TOTAL_SIZE = SLAB_HEADER_SIZE + SLAB_PAYLOAD_SIZE // 201,334,784
    const val SLAB_MAGIC = "TPS1"
    const val SLAB_FORMAT_VERSION_V1: Byte = 0x01
    const val SLAB_HASH_ALG_SHA256: Byte = 0x01

    const val RAW_KEY_BYTES = 32
    const val RAW_KEY_B64U_LENGTH = 43

    // CRITICAL: Use \A...\z (NEVER ^...$) because Java/Kotlin Regex $ matches before a trailing '\n'!
    private val CONTRACT_ID_REGEX = Regex("\\A[a-zA-Z0-9_-]{1,64}\\z")
    private val RAW_KEY_B64U_REGEX = Regex("\\A[A-Za-z0-9_-]{43}\\z")
    private val HEX_32_LOWER_REGEX = Regex("\\A[0-9a-f]{32}\\z")
    private val HEX_64_LOWER_REGEX = Regex("\\A[0-9a-f]{64}\\z")
    private val ZERO_32 = ByteArray(32)
    private val TWO_POW_128: BigInteger = BigInteger.ONE.shiftLeft(128)
    private val secureRandom = SecureRandom()

    /**
     * Memory-safe wrapper for sensitive key material (non-data class; never leaks bytes in toString).
     */
    class SecretBytes(source: ByteArray) : AutoCloseable {
        private val buffer: ByteBuffer = ByteBuffer.allocateDirect(source.size).apply {
            put(source)
            flip()
        }
        private var closed = false

        val size: Int
            @Synchronized
            get() {
                check(!closed) { "SecretBytes already zeroized" }
                return buffer.capacity()
            }

        @Synchronized
        fun copyOut(): ByteArray {
            check(!closed) { "SecretBytes already zeroized" }
            val dup = buffer.duplicate()
            dup.rewind()
            val out = ByteArray(dup.remaining())
            dup.get(out)
            return out
        }

        @Synchronized
        override fun close() {
            if (!closed) {
                closed = true
                val dup = buffer.duplicate()
                dup.clear()
                while (dup.hasRemaining()) {
                    dup.put(0.toByte())
                }
            }
        }

        override fun toString(): String = "SecretBytes[REDACTED]"

        companion object {
            fun takeAndZeroize(source: ByteArray): SecretBytes {
                return try {
                    SecretBytes(source)
                } finally {
                    Arrays.fill(source, 0.toByte())
                }
            }
        }
    }

    // =========================================================================
    // 1. Provider Resolution (Conscrypt for Symmetric/Hash, NEVER BouncyCastle)
    // =========================================================================

    fun resolveSymmetricProvider(): Provider? {
        return Security.getProvider("Conscrypt")
            ?: Security.getProvider("AndroidOpenSSL")
    }

    private fun newSha256(): MessageDigest {
        val prov = resolveSymmetricProvider()
        val md = if (prov != null) MessageDigest.getInstance("SHA-256", prov) else MessageDigest.getInstance("SHA-256")
        check(md.provider.name != "BC") { "Forbidden BouncyCastle provider for SHA-256" }
        return md
    }

    private fun newHmacSha256(): Mac {
        val prov = resolveSymmetricProvider()
        val mac = if (prov != null) Mac.getInstance("HmacSHA256", prov) else Mac.getInstance("HmacSHA256")
        check(mac.provider.name != "BC") { "Forbidden BouncyCastle provider for HmacSHA256" }
        return mac
    }

    private fun newAesCipher(transformation: String): Cipher {
        val prov = resolveSymmetricProvider()
        val cipher = if (prov != null) Cipher.getInstance(transformation, prov) else Cipher.getInstance(transformation)
        check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for $transformation" }
        return cipher
    }

    // =========================================================================
    // 2. Encoding, ID/Raw-Key Validation & Constant-Time Helpers (§0)
    // =========================================================================

    fun bytesToHex(bytes: ByteArray): String {
        val hexChars = "0123456789abcdef"
        val out = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            out[i * 2] = hexChars[v ushr 4]
            out[i * 2 + 1] = hexChars[v and 0x0F]
        }
        return String(out)
    }

    private fun asciiHexNibble(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch.code - '0'.code
        in 'a'..'f' -> ch.code - 'a'.code + 10
        in 'A'..'F' -> ch.code - 'A'.code + 10
        else -> -1
    }

    fun hexToBytes(hex: String): ByteArray {
        val trimmed = hex.trim { it == ' ' || it == '\t' || it == '\r' || it == '\n' }
        val clean = when {
            trimmed.startsWith("0x") || trimmed.startsWith("0X") -> trimmed.substring(2)
            else -> trimmed
        }
        require(clean.length % 2 == 0) { "Invalid hex length" }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = asciiHexNibble(clean[i * 2])
            val lo = asciiHexNibble(clean[i * 2 + 1])
            require(hi >= 0 && lo >= 0) { "Invalid hex character" }
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    private const val B64U_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    private val B64U_DECODE = IntArray(128) { -1 }.apply {
        for (i in B64U_ALPHABET.indices) {
            this[B64U_ALPHABET[i].code] = i
        }
    }

    /**
     * Pure-Kotlin unpadded RFC-4648 Base64URL encoder (works identically on Fire OS 6 API 25 & JVM).
     */
    fun encodeBase64Url(input: ByteArray): String {
        if (input.isEmpty()) return ""
        val sb = StringBuilder(((input.size + 2) / 3) * 4)
        var i = 0
        while (i < input.size) {
            val b0 = input[i].toInt() and 0xFF
            val hasB1 = i + 1 < input.size
            val hasB2 = i + 2 < input.size
            val b1 = if (hasB1) input[i + 1].toInt() and 0xFF else 0
            val b2 = if (hasB2) input[i + 2].toInt() and 0xFF else 0

            sb.append(B64U_ALPHABET[b0 ushr 2])
            sb.append(B64U_ALPHABET[((b0 and 0x03) shl 4) or (b1 ushr 4)])
            if (hasB1) sb.append(B64U_ALPHABET[((b1 and 0x0F) shl 2) or (b2 ushr 6)])
            if (hasB2) sb.append(B64U_ALPHABET[b2 and 0x3F])
            i += 3
        }
        return sb.toString()
    }

    /**
     * Strict unpadded Base64URL decoder (rejects '=', '+', '/', whitespace, invalid lengths).
     */
    fun decodeBase64Url(b64u: String): ByteArray {
        val len = b64u.length
        if (len == 0) return ByteArray(0)
        val mod = len % 4
        require(mod != 1) { "Invalid Base64URL length" }

        val outLen = (len / 4) * 3 + if (mod == 0) 0 else mod - 1
        val out = ByteArray(outLen)
        var outPos = 0
        var i = 0
        while (i < len) {
            val c0 = decodeB64uChar(b64u[i])
            val c1 = decodeB64uChar(b64u[i + 1])
            val has2 = i + 2 < len
            val has3 = i + 3 < len
            val c2 = if (has2) decodeB64uChar(b64u[i + 2]) else 0
            val c3 = if (has3) decodeB64uChar(b64u[i + 3]) else 0

            // RFC 4648 §3.5: Unused trailing bits MUST be zero (prevents Base64URL malleability)
            if (!has2) {
                require((c1 and 0x0F) == 0) { "Non-canonical Base64URL trailing bits" }
            } else if (!has3) {
                require((c2 and 0x03) == 0) { "Non-canonical Base64URL trailing bits" }
            }

            out[outPos++] = ((c0 shl 2) or (c1 ushr 4)).toByte()
            if (has2 && outPos < outLen) {
                out[outPos++] = (((c1 and 0x0F) shl 4) or (c2 ushr 2)).toByte()
            }
            if (has3 && outPos < outLen) {
                out[outPos++] = (((c2 and 0x03) shl 6) or c3).toByte()
            }
            i += 4
        }
        return out
    }

    private fun decodeB64uChar(ch: Char): Int {
        val code = ch.code
        val v = if (code in 0..127) B64U_DECODE[code] else -1
        require(v >= 0) { "Invalid Base64URL character: '$ch'" }
        return v
    }

    fun requireValidContractId(id: String, label: String = "id") {
        require(CONTRACT_ID_REGEX.matches(id)) {
            "Invalid $label: must match ^[a-zA-Z0-9_-]{1,64}$"
        }
    }

    /**
     * Strict 32-byte raw Ed25519/X25519 public key check (§0.6):
     * Must be exact 43 unpadded Base64URL chars (32 raw bytes, never 44-byte X.509 SPKI DER).
     */
    fun decodeRawPublicKey32(b64u: String, label: String = "public_key"): ByteArray {
        require(b64u.length == RAW_KEY_B64U_LENGTH && RAW_KEY_B64U_REGEX.matches(b64u)) {
            "Invalid $label: must be 43 unpadded Base64URL chars (32 raw bytes, never SPKI DER)"
        }
        val raw = decodeBase64Url(b64u)
        require(raw.size == RAW_KEY_BYTES) {
            "Invalid $label: expected $RAW_KEY_BYTES bytes, got ${raw.size}"
        }
        require(encodeBase64Url(raw) == b64u) {
            "Invalid $label: non-canonical Base64URL encoding"
        }
        return raw
    }

    fun constantTimeEquals(a: ByteArray, b: ByteArray): Boolean = MessageDigest.isEqual(a, b)

    fun decodeUtf8Strict(bytes: ByteArray): String {
        val decoder = Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            decoder.decode(ByteBuffer.wrap(bytes)).toString()
        } catch (e: CharacterCodingException) {
            throw SecurityException("GCM_V2_INVALID_UTF8", e)
        }
    }

    fun sha256(vararg parts: ByteArray): ByteArray {
        val md = newSha256()
        for (p in parts) md.update(p)
        return md.digest()
    }

    fun hmacSha256(key: ByteArray, vararg parts: ByteArray): ByteArray {
        val mac = newHmacSha256()
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        for (p in parts) mac.update(p)
        return mac.doFinal()
    }

    private class ZeroingByteArrayOutputStream : ByteArrayOutputStream() {
        fun wipe() {
            Arrays.fill(buf, 0.toByte())
            count = 0
        }
    }

    fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        require(ikm.isNotEmpty()) { "Invalid HKDF IKM: must be non-empty" }
        require(length in 1..(255 * 32)) { "Invalid HKDF length: $length" }
        val effectiveSalt = if (salt.isEmpty()) ByteArray(32) else salt
        val prk = hmacSha256(effectiveSalt, ikm)
        var prev = ByteArray(0)
        val out = ByteArray(length)
        var succeeded = false
        try {
            var offset = 0
            var counter = 1
            while (offset < length) {
                val block = hmacSha256(prk, prev, info, byteArrayOf(counter.toByte()))
                Arrays.fill(prev, 0.toByte())
                val copyLen = minOf(block.size, length - offset)
                System.arraycopy(block, 0, out, offset, copyLen)
                offset += copyLen
                prev = block
                counter++
            }
            succeeded = true
            return out
        } finally {
            Arrays.fill(prev, 0.toByte())
            Arrays.fill(prk, 0.toByte())
            if (!succeeded) {
                Arrays.fill(out, 0.toByte())
            }
        }
    }

    // =========================================================================
    // 3. AES-256-CTR & aes-256-ctr-v2 (Vectors A & B, §3.1)
    // =========================================================================

    class CtrSeekParams(
        val logicalOffset: Long,
        val blockIndex: Long,
        val intraBlockSkip: Int,
        val counterBlock: ByteArray
    )

    fun computeCtrSeekParams(initialIv16: ByteArray, logicalOffset: Long): CtrSeekParams {
        require(initialIv16.size == 16) { "Invalid AES-CTR IV length: ${initialIv16.size}" }
        require(logicalOffset >= 0L) { "logicalOffset must be >= 0" }

        // Contract §3.1: unsigned right shift on 64-bit Long
        val blockIndex = logicalOffset ushr 4
        val intraBlockSkip = (logicalOffset and 0xFL).toInt()

        val ivBig = BigInteger(1, initialIv16)
        val counterBig = ivBig.add(BigInteger.valueOf(blockIndex)).mod(TWO_POW_128)
        val rawCounter = counterBig.toByteArray()
        val counterBlock = ByteArray(16)
        if (rawCounter.size >= 16) {
            System.arraycopy(rawCounter, rawCounter.size - 16, counterBlock, 0, 16)
        } else {
            System.arraycopy(rawCounter, 0, counterBlock, 16 - rawCounter.size, rawCounter.size)
        }
        return CtrSeekParams(logicalOffset, blockIndex, intraBlockSkip, counterBlock)
    }

    fun xcryptCtrAtOffset(
        key32: ByteArray,
        initialIv16: ByteArray,
        logicalOffset: Long,
        data: ByteArray
    ): ByteArray {
        require(key32.size == RAW_KEY_BYTES) { "Invalid CTR key length: ${key32.size}" }
        val seek = computeCtrSeekParams(initialIv16, logicalOffset)
        require(data.size.toLong() <= Long.MAX_VALUE - logicalOffset) {
            "CTR range exceeds 64-bit signed offset limit"
        }
        if (data.isEmpty()) return ByteArray(0)
        val cipher = newAesCipher("AES/CTR/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(key32, "AES"),
            IvParameterSpec(seek.counterBlock)
        )
        var skipKeystream: ByteArray? = null
        val out = ByteArray(data.size)
        var succeeded = false
        try {
            if (seek.intraBlockSkip > 0) {
                val skipBuf = ByteArray(seek.intraBlockSkip)
                skipKeystream = cipher.update(skipBuf)
            }
            val produced = cipher.doFinal(data, 0, data.size, out, 0)
            check(produced == data.size) { "Unexpected CTR output size: $produced != ${data.size}" }
            succeeded = true
            return out
        } finally {
            skipKeystream?.let { Arrays.fill(it, 0.toByte()) }
            if (!succeeded) {
                Arrays.fill(out, 0.toByte())
            }
        }
    }

    class MediaCtrV2Material(
        val encKey: ByteArray,
        val nonce8: ByteArray,
        val streamIv: ByteArray,
        val keyCheckValue: ByteArray
    )

    fun deriveMediaCtrV2Material(mediaMasterKey32: ByteArray, sourceSalt16: ByteArray): MediaCtrV2Material {
        require(mediaMasterKey32.size == RAW_KEY_BYTES) { "Invalid media_master_key length" }
        require(sourceSalt16.size == 16) { "Invalid source_salt length" }

        var encKey: ByteArray? = null
        var nonce8: ByteArray? = null
        var streamIv: ByteArray? = null
        var kcvFull: ByteArray? = null
        var succeeded = false
        try {
            val derivedEncKey = hkdfSha256(
                ikm = mediaMasterKey32,
                salt = sourceSalt16,
                info = "teleport:v1:media-ctr:key".toByteArray(Charsets.UTF_8),
                length = 32
            )
            encKey = derivedEncKey
            val derivedNonce8 = hkdfSha256(
                ikm = mediaMasterKey32,
                salt = sourceSalt16,
                info = "teleport:v1:media-ctr:nonce".toByteArray(Charsets.UTF_8),
                length = 8
            )
            nonce8 = derivedNonce8
            val builtStreamIv = ByteArray(16)
            System.arraycopy(derivedNonce8, 0, builtStreamIv, 0, 8)
            streamIv = builtStreamIv

            val fullMac = hmacSha256(
                key = mediaMasterKey32,
                "teleport:v1:kcv:".toByteArray(Charsets.UTF_8),
                sourceSalt16
            )
            kcvFull = fullMac
            val kcv = fullMac.copyOfRange(0, 16)
            succeeded = true
            return MediaCtrV2Material(derivedEncKey, derivedNonce8, builtStreamIv, kcv)
        } finally {
            kcvFull?.let { Arrays.fill(it, 0.toByte()) }
            if (!succeeded) {
                encKey?.let { Arrays.fill(it, 0.toByte()) }
                nonce8?.let { Arrays.fill(it, 0.toByte()) }
                streamIv?.let { Arrays.fill(it, 0.toByte()) }
            }
        }
    }

    fun verifyKeyCheckValue(
        mediaMasterKey32: ByteArray,
        sourceSalt16: ByteArray,
        expectedKcv16: ByteArray
    ): Boolean {
        require(mediaMasterKey32.size == RAW_KEY_BYTES) { "Invalid media_master_key length" }
        require(sourceSalt16.size == 16) { "Invalid source_salt length" }
        if (expectedKcv16.size != 16) return false
        val kcvFull = hmacSha256(
            key = mediaMasterKey32,
            "teleport:v1:kcv:".toByteArray(Charsets.UTF_8),
            sourceSalt16
        )
        val kcvPrefix = kcvFull.copyOfRange(0, 16)
        return try {
            constantTimeEquals(kcvPrefix, expectedKcv16)
        } finally {
            Arrays.fill(kcvFull, 0.toByte())
            Arrays.fill(kcvPrefix, 0.toByte())
        }
    }

    // =========================================================================
    // 4. 8-KiB Slab Header, 1-MiB Slot Hashes & slab_root (Vector C, §2.1)
    // =========================================================================

    fun computeSlabSlotHash(
        slabId16: ByteArray,
        slotIndex: Int,
        slotCiphertext1MiB: ByteArray
    ): ByteArray {
        require(slabId16.size == 16) { "Invalid slab_id length: ${slabId16.size}" }
        require(slotIndex in 0 until SLAB_SLOTS_PER_SLAB) { "Invalid slot index: $slotIndex" }
        require(slotCiphertext1MiB.size == SLAB_SLOT_SIZE) {
            "Invalid slot ciphertext size: ${slotCiphertext1MiB.size}"
        }
        val slotBe = byteArrayOf(((slotIndex ushr 8) and 0xFF).toByte(), (slotIndex and 0xFF).toByte())
        return sha256(
            "teleport:v1:slot:".toByteArray(Charsets.UTF_8),
            slabId16,
            slotBe,
            slotCiphertext1MiB
        )
    }

    fun buildSlabHeader8KiB(slabId16: ByteArray, slotHashes: List<ByteArray>): ByteArray {
        require(slabId16.size == 16) { "Invalid slab_id length" }
        require(slotHashes.size == SLAB_SLOTS_PER_SLAB) { "Expected $SLAB_SLOTS_PER_SLAB slot hashes" }

        val header = ByteArray(SLAB_HEADER_SIZE) // zero-filled (reserved 6176..8191 = 0x00)
        val bb = ByteBuffer.wrap(header).order(ByteOrder.BIG_ENDIAN)
        bb.put(SLAB_MAGIC.toByteArray(Charsets.US_ASCII)) // 0..3
        bb.put(SLAB_FORMAT_VERSION_V1)                    // 4
        bb.put(SLAB_HASH_ALG_SHA256)                      // 5
        bb.putShort(SLAB_SLOTS_PER_SLAB.toShort())        // 6..7
        bb.putInt(SLAB_SLOT_SIZE)                         // 8..11
        bb.put(slabId16)                                  // 12..27
        bb.putInt(0)                                      // 28..31 flags

        for (i in 0 until SLAB_SLOTS_PER_SLAB) {
            val h = slotHashes[i]
            require(h.size == 32) { "Invalid slot_hashes[$i] size: ${h.size}" }
            System.arraycopy(h, 0, header, 32 + i * 32, 32)
        }
        return header
    }

    fun computeSlabRoot(header8KiB: ByteArray): ByteArray {
        require(header8KiB.size == SLAB_HEADER_SIZE) { "Invalid header size: ${header8KiB.size}" }
        return sha256("teleport:v1:slab:".toByteArray(Charsets.UTF_8), header8KiB)
    }

    fun verifySlabHeader8KiB(
        header8KiB: ByteArray,
        expectedSlabIdHex: String,
        expectedSlabRootHex: String
    ): List<ByteArray> {
        if (header8KiB.size != SLAB_HEADER_SIZE) throw SecurityException("SLAB_HEADER_INVALID_SIZE")
        if (!HEX_64_LOWER_REGEX.matches(expectedSlabRootHex)) throw SecurityException("SLAB_ROOT_MISMATCH")
        val expectedRoot = hexToBytes(expectedSlabRootHex)
        val actualRoot = computeSlabRoot(header8KiB)
        if (!constantTimeEquals(actualRoot, expectedRoot)) {
            throw SecurityException("SLAB_ROOT_MISMATCH")
        }
        val bb = ByteBuffer.wrap(header8KiB).order(ByteOrder.BIG_ENDIAN)
        if (
            header8KiB[0] != 0x54.toByte() ||
            header8KiB[1] != 0x50.toByte() ||
            header8KiB[2] != 0x53.toByte() ||
            header8KiB[3] != 0x31.toByte()
        ) {
            throw SecurityException("SLAB_MAGIC_MISMATCH")
        }
        if (header8KiB[4] != SLAB_FORMAT_VERSION_V1) throw SecurityException("SLAB_VERSION_UNSUPPORTED")
        if (header8KiB[5] != SLAB_HASH_ALG_SHA256) throw SecurityException("SLAB_HASH_ALG_UNSUPPORTED")
        if ((bb.getShort(6).toInt() and 0xFFFF) != SLAB_SLOTS_PER_SLAB) throw SecurityException("SLAB_SLOT_COUNT_MISMATCH")
        if (bb.getInt(8) != SLAB_SLOT_SIZE) throw SecurityException("SLAB_SLOT_SIZE_MISMATCH")
        if (bb.getInt(28) != 0) throw SecurityException("SLAB_FLAGS_NON_ZERO")

        // Contract §2.1: reserved bytes 6176..8191 must be 0x00
        var reservedOr = 0
        for (i in 6176 until SLAB_HEADER_SIZE) {
            reservedOr = reservedOr or (header8KiB[i].toInt() and 0xFF)
        }
        if (reservedOr != 0) throw SecurityException("SLAB_RESERVED_NON_ZERO")

        if (!HEX_32_LOWER_REGEX.matches(expectedSlabIdHex)) throw SecurityException("SLAB_ID_MISMATCH")
        val expectedSlabId = hexToBytes(expectedSlabIdHex)
        val headerSlabId = header8KiB.copyOfRange(12, 28)
        if (!constantTimeEquals(headerSlabId, expectedSlabId)) {
            throw SecurityException("SLAB_ID_MISMATCH")
        }
        return List(SLAB_SLOTS_PER_SLAB) { i ->
            header8KiB.copyOfRange(32 + i * 32, 32 + (i + 1) * 32)
        }
    }

    fun verifySlabSlot1MiB(
        slabId16: ByteArray,
        slotIndex: Int,
        slotCiphertext1MiB: ByteArray,
        expectedSlotHash32: ByteArray
    ) {
        if (expectedSlotHash32.size != 32) throw SecurityException("SLAB_SLOT_HASH_MISMATCH")
        val actual = computeSlabSlotHash(slabId16, slotIndex, slotCiphertext1MiB)
        if (!constantTimeEquals(actual, expectedSlotHash32)) {
            throw SecurityException("SLAB_SLOT_HASH_MISMATCH")
        }
    }

    class SlabExtentDescriptor(
        val slabId: String,
        val slabRootHex: String,
        val slotStart: Int,
        val slotCount: Int
    )

    /**
     * Contract §2.2 Anti-Truncation & Bounds Validator for media_sources extents[].
     * Verifies exact slot coverage: totalSlots * 1 MiB >= realTotalSize && < realTotalSize + 1 MiB.
     */
    fun validateSlabExtents(extents: List<SlabExtentDescriptor>, realTotalSize: Long): Long {
        if (realTotalSize <= 0L) {
            throw SecurityException("SLAB_EXTENTS_INVALID_TOTAL_SIZE")
        }
        if (extents.isEmpty()) {
            throw SecurityException("SLAB_EXTENTS_EMPTY")
        }
        var totalSlots = 0L
        val slabRoots = HashMap<String, String>()
        val slabUsedSlots = HashMap<String, BooleanArray>()
        for (ext in extents) {
            if (!HEX_32_LOWER_REGEX.matches(ext.slabId)) {
                throw SecurityException("SLAB_EXTENT_INVALID_SLAB_ID")
            }
            if (!HEX_64_LOWER_REGEX.matches(ext.slabRootHex)) {
                throw SecurityException("SLAB_EXTENT_INVALID_SLAB_ROOT")
            }
            if (
                ext.slotStart < 0 ||
                ext.slotStart >= SLAB_SLOTS_PER_SLAB ||
                ext.slotCount < 1 ||
                ext.slotStart + ext.slotCount > SLAB_SLOTS_PER_SLAB
            ) {
                throw SecurityException("SLAB_EXTENT_SLOT_BOUNDS_INVALID")
            }
            val existingRoot = slabRoots[ext.slabId]
            if (existingRoot != null && existingRoot != ext.slabRootHex) {
                throw SecurityException("SLAB_EXTENT_ROOT_CONFLICT")
            }
            slabRoots[ext.slabId] = ext.slabRootHex

            val used = slabUsedSlots.getOrPut(ext.slabId) { BooleanArray(SLAB_SLOTS_PER_SLAB) }
            for (s in ext.slotStart until (ext.slotStart + ext.slotCount)) {
                if (used[s]) {
                    throw SecurityException("SLAB_EXTENT_SLOT_OVERLAP")
                }
                used[s] = true
            }
            totalSlots += ext.slotCount.toLong()
        }
        val requiredSlots = ((realTotalSize - 1L) / SLAB_SLOT_SIZE.toLong()) + 1L
        if (totalSlots < requiredSlots) {
            throw SecurityException("SLAB_EXTENTS_TRUNCATED")
        }
        if (totalSlots > requiredSlots) {
            throw SecurityException("SLAB_EXTENTS_OVERALLOCATED")
        }
        return totalSlots
    }

    // =========================================================================
    // 5. AES-256-GCM v2 Key-Committing Envelope 0x02 (Vector D, §4.1-4.2)
    // =========================================================================

    class GcmV2KeyMaterial(
        val subkey: ByteArray,
        val kcommit: ByteArray
    )

    fun deriveGcmV2KeyMaterial(
        masterKey32: ByteArray,
        salt16: ByteArray,
        aadUtf8: String
    ): GcmV2KeyMaterial {
        require(masterKey32.size == RAW_KEY_BYTES) { "Invalid masterKey length" }
        require(salt16.size == GCM_SALT_BYTES) { "Invalid salt length" }
        val okm = hkdfSha256(masterKey32, salt16, aadUtf8.toByteArray(Charsets.UTF_8), 48)
        return try {
            GcmV2KeyMaterial(
                subkey = okm.copyOfRange(0, 32),
                kcommit = okm.copyOfRange(32, 48)
            )
        } finally {
            Arrays.fill(okm, 0.toByte())
        }
    }

    fun encryptGcmV2Raw(
        subkey32: ByteArray,
        nonce12: ByteArray,
        aadUtf8: String,
        plaintext: ByteArray
    ): ByteArray {
        require(subkey32.size == RAW_KEY_BYTES) { "Invalid GCM subkey length" }
        require(nonce12.size == GCM_NONCE_BYTES) { "Invalid GCM nonce length" }
        val cipher = newAesCipher("AES/GCM/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(subkey32, "AES"),
            GCMParameterSpec(GCM_TAG_BITS, nonce12)
        )
        cipher.updateAAD(aadUtf8.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(plaintext)
    }

    fun decryptGcmV2Raw(
        subkey32: ByteArray,
        nonce12: ByteArray,
        aadUtf8: String,
        ciphertextWithTag: ByteArray
    ): ByteArray {
        require(subkey32.size == RAW_KEY_BYTES) { "Invalid GCM subkey length" }
        require(nonce12.size == GCM_NONCE_BYTES) { "Invalid GCM nonce length" }
        if (ciphertextWithTag.size < GCM_TAG_BYTES) {
            throw SecurityException("GCM_V2_CIPHERTEXT_TOO_SHORT")
        }
        val cipher = newAesCipher("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(subkey32, "AES"),
            GCMParameterSpec(GCM_TAG_BITS, nonce12)
        )
        cipher.updateAAD(aadUtf8.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(ciphertextWithTag)
    }

    fun packBucketPaddedDeflate(plaintextUtf8: ByteArray, bucketSize: Int): ByteArray {
        require(bucketSize == BUCKET_SIZE_CATALOG || bucketSize == BUCKET_SIZE_USER_STATE) {
            "Invalid bucketSize: $bucketSize"
        }
        val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
        val baos = ZeroingByteArrayOutputStream()
        val buf = ByteArray(4096)
        val deflated = try {
            deflater.setInput(plaintextUtf8)
            deflater.finish()
            while (!deflater.finished()) {
                val n = deflater.deflate(buf)
                if (n > 0) baos.write(buf, 0, n)
            }
            baos.toByteArray()
        } finally {
            Arrays.fill(buf, 0.toByte())
            baos.wipe()
            deflater.end()
        }
        return try {
            val rawLen = 4 + deflated.size
            val paddedLen = maxOf(bucketSize, ((rawLen + bucketSize - 1) / bucketSize) * bucketSize)
            val out = ByteArray(paddedLen) // zero-filled
            ByteBuffer.wrap(out).order(ByteOrder.BIG_ENDIAN).putInt(0, deflated.size)
            System.arraycopy(deflated, 0, out, 4, deflated.size)
            out
        } finally {
            Arrays.fill(deflated, 0.toByte())
        }
    }

    fun unpackBucketPaddedDeflate(
        padded: ByteArray,
        bucketSize: Int,
        maxInflateBytes: Int
    ): ByteArray {
        require(bucketSize == BUCKET_SIZE_CATALOG || bucketSize == BUCKET_SIZE_USER_STATE) {
            "Invalid bucketSize: $bucketSize"
        }
        require(maxInflateBytes > 0) {
            "Invalid maxInflateBytes: $maxInflateBytes"
        }
        if (padded.size < bucketSize || padded.size % bucketSize != 0) {
            throw SecurityException("GCM_V2_PADDING_BUCKET_INVALID")
        }
        val deflateLen = ByteBuffer.wrap(padded).order(ByteOrder.BIG_ENDIAN).getInt(0)
        // Overflow-safe check: prevents signed 32-bit Int wrap when deflateLen >= Int.MAX_VALUE - 3
        if (deflateLen < 0 || deflateLen > padded.size - 4) {
            throw SecurityException("GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS")
        }
        var padOr = 0
        for (i in (4 + deflateLen) until padded.size) {
            padOr = padOr or (padded[i].toInt() and 0xFF)
        }
        if (padOr != 0) {
            throw SecurityException("GCM_V2_NON_ZERO_PADDING")
        }
        if (deflateLen == 0) {
            throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
        }
        val inflater = Inflater(true)
        val baos = ZeroingByteArrayOutputStream()
        val buf = ByteArray(4096)
        return try {
            inflater.setInput(padded, 4, deflateLen)
            var total = 0
            var dummyFed = false
            while (!inflater.finished()) {
                val n = try {
                    inflater.inflate(buf)
                } catch (e: DataFormatException) {
                    throw SecurityException("GCM_V2_DEFLATE_CORRUPT", e)
                }
                if (n == 0) {
                    if (inflater.needsDictionary()) {
                        throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                    }
                    if (inflater.needsInput()) {
                        // Android API 25 (Fire OS 6) zlib Inflater(nowrap=true) may require 1 dummy byte at EOF.
                        // If the stream was actually truncated, zlib consumes the dummy byte (remaining == 0) -> rejected below.
                        if (!dummyFed) {
                            dummyFed = true
                            inflater.setInput(byteArrayOf(0))
                        } else {
                            throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                        }
                    }
                } else {
                    if (n > maxInflateBytes - total) {
                        throw SecurityException("GCM_V2_INFLATE_LIMIT_EXCEEDED:$maxInflateBytes")
                    }
                    total += n
                    baos.write(buf, 0, n)
                }
            }
            if (dummyFed) {
                if (inflater.remaining != 1) {
                    throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                }
            } else if (inflater.remaining != 0) {
                throw SecurityException("GCM_V2_TRAILING_DEFLATE_BYTES")
            }
            baos.toByteArray()
        } finally {
            Arrays.fill(buf, 0.toByte())
            baos.wipe()
            inflater.end()
        }
    }

    fun encryptGcmV2Envelope(
        plaintextUtf8: String,
        masterKey32: ByteArray,
        aadUtf8: String,
        bucketSize: Int,
        salt16: ByteArray = ByteArray(GCM_SALT_BYTES).also { secureRandom.nextBytes(it) },
        nonce12: ByteArray = ByteArray(GCM_NONCE_BYTES).also { secureRandom.nextBytes(it) }
    ): String {
        val mat = deriveGcmV2KeyMaterial(masterKey32, salt16, aadUtf8)
        var plainBytes: ByteArray? = null
        var padded: ByteArray? = null
        try {
            plainBytes = plaintextUtf8.toByteArray(Charsets.UTF_8)
            padded = packBucketPaddedDeflate(plainBytes, bucketSize)
            val ctWithTag = encryptGcmV2Raw(mat.subkey, nonce12, aadUtf8, padded)
            val env = ByteArray(1 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + ctWithTag.size)
            env[0] = ENVELOPE_VERSION_V2
            System.arraycopy(salt16, 0, env, 1, GCM_SALT_BYTES)
            System.arraycopy(nonce12, 0, env, 17, GCM_NONCE_BYTES)
            System.arraycopy(mat.kcommit, 0, env, 29, GCM_KCOMMIT_BYTES)
            System.arraycopy(ctWithTag, 0, env, 45, ctWithTag.size)
            return encodeBase64Url(env)
        } finally {
            Arrays.fill(mat.subkey, 0.toByte())
            plainBytes?.let { Arrays.fill(it, 0.toByte()) }
            padded?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun decryptGcmV2Envelope(
        envelopeB64u: String,
        masterKey32: ByteArray,
        aadUtf8: String,
        bucketSize: Int,
        maxInflateBytes: Int = 512 * 1024
    ): String {
        require(bucketSize == BUCKET_SIZE_CATALOG || bucketSize == BUCKET_SIZE_USER_STATE) {
            "Invalid bucketSize: $bucketSize"
        }
        require(maxInflateBytes > 0) {
            "Invalid maxInflateBytes: $maxInflateBytes"
        }
        val raw = decodeBase64Url(envelopeB64u)
        val minHeaderAndTag = 1 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + GCM_TAG_BYTES
        if (raw.size < minHeaderAndTag) {
            throw SecurityException("GCM_V2_ENVELOPE_TOO_SHORT")
        }
        if (raw[0] != ENVELOPE_VERSION_V2) {
            throw SecurityException("GCM_V2_UNEXPECTED_VERSION:${raw[0]}")
        }
        // Pre-crypto ciphertext bucket-alignment guard (blocks unaligned envelopes before HKDF/GCM)
        val ctPayloadLen = raw.size - minHeaderAndTag
        if (ctPayloadLen < bucketSize || ctPayloadLen % bucketSize != 0) {
            throw SecurityException("GCM_V2_ENVELOPE_UNALIGNED")
        }
        val salt16 = raw.copyOfRange(1, 17)
        val nonce12 = raw.copyOfRange(17, 29)
        val envKcommit = raw.copyOfRange(29, 45)
        val ctWithTag = raw.copyOfRange(45, raw.size)

        val mat = deriveGcmV2KeyMaterial(masterKey32, salt16, aadUtf8)
        var padded: ByteArray? = null
        var inflated: ByteArray? = null
        try {
            if (!constantTimeEquals(envKcommit, mat.kcommit)) {
                throw SecurityException("GCM_V2_KCOMMIT_MISMATCH")
            }
            padded = decryptGcmV2Raw(mat.subkey, nonce12, aadUtf8, ctWithTag)
            inflated = unpackBucketPaddedDeflate(padded, bucketSize, maxInflateBytes)
            return decodeUtf8Strict(inflated)
        } finally {
            Arrays.fill(mat.subkey, 0.toByte())
            padded?.let { Arrays.fill(it, 0.toByte()) }
            inflated?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    // =========================================================================
    // 6. 2-Stage PQ PSK, Dual-Combiner X25519 & RFC-8032 Ed25519 via Google Tink
    //    (Vector E & Raw Key Invariants, §0.6, §5.1-5.2)
    // =========================================================================

    fun deriveDevicePsk(userPsk32: ByteArray, userHash: String, deviceId: String): ByteArray {
        require(userPsk32.size == RAW_KEY_BYTES) { "Invalid user_psk length" }
        requireValidContractId(userHash, "user_hash")
        requireValidContractId(deviceId, "device_id")
        return hkdfSha256(
            ikm = userPsk32,
            salt = "tp-v2-device-psk".toByteArray(Charsets.UTF_8),
            info = "$userHash|$deviceId".toByteArray(Charsets.UTF_8),
            length = 32
        )
    }

    /**
     * Contract §5.2 #6 Invite Registration MAC:
     * `HMAC-SHA256(user_psk, UTF8("tp-v2-invite-mac|" || device_id || "|" || device_pubkey_b64u || "|" || device_enc_pub_key || "|" || ADMIN_ED25519_PUBLIC_KEY))`
     * encoded as 43-char unpadded Base64URL. Uses Android Conscrypt HmacSHA256 (never "BC").
     */
    fun computeInviteRegMacB64u(
        userPsk32: ByteArray,
        deviceId: String,
        deviceEd25519PubB64u: String,
        deviceX25519PubB64u: String,
        adminEd25519PubB64u: String
    ): String {
        require(userPsk32.size == RAW_KEY_BYTES) { "Invalid user_psk length" }
        require(!constantTimeEquals(userPsk32, ZERO_32)) { "All-zero user_psk rejected" }
        requireValidContractId(deviceId, "device_id")
        decodeEd25519PublicKey32(deviceEd25519PubB64u, "device_pubkey_b64u")
        decodeX25519PublicKey32(deviceX25519PubB64u, "enc_pub_key")
        decodeEd25519PublicKey32(adminEd25519PubB64u, "admin_ed25519_pubkey")
        require(deviceEd25519PubB64u != deviceX25519PubB64u) { "KEY_SEPARATION_VIOLATION" }
        val msg = "tp-v2-invite-mac|$deviceId|$deviceEd25519PubB64u|$deviceX25519PubB64u|$adminEd25519PubB64u"
            .toByteArray(Charsets.UTF_8)
        val mac = hmacSha256(userPsk32, msg)
        return try {
            encodeBase64Url(mac)
        } finally {
            Arrays.fill(mac, 0.toByte())
        }
    }

    private val X25519_LOW_ORDER_CANONICAL_POINTS: List<ByteArray> = listOf(
        hexToBytes("0000000000000000000000000000000000000000000000000000000000000000"),
        hexToBytes("0100000000000000000000000000000000000000000000000000000000000000"),
        hexToBytes("e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800"),
        hexToBytes("5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157"),
        hexToBytes("ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f")
    )

    private fun isNonCanonicalX25519U(pub32: ByteArray): Boolean {
        // Canonical X25519 u-coordinate MUST have bit 255 == 0 and u < p = 2^255 - 19
        if ((pub32[31].toInt() and 0x80) != 0) return true
        if ((pub32[31].toInt() and 0xFF) != 0x7F) return false
        for (i in 1 until 31) {
            if ((pub32[i].toInt() and 0xFF) != 0xFF) return false
        }
        return (pub32[0].toInt() and 0xFF) >= 0xED
    }

    fun assertCanonicalX25519PublicKey32(pub32: ByteArray, label: String = "x25519_public_key") {
        require(pub32.size == RAW_KEY_BYTES) { "Invalid $label length: ${pub32.size}" }
        if (isNonCanonicalX25519U(pub32)) {
            throw SecurityException("X25519_NON_CANONICAL_KEY_REJECTED")
        }
        for (lowOrder in X25519_LOW_ORDER_CANONICAL_POINTS) {
            if (constantTimeEquals(pub32, lowOrder)) {
                throw SecurityException("X25519_SMALL_SUBGROUP_REJECTED")
            }
        }
    }

    fun decodeX25519PublicKey32(publicKeyB64u: String, label: String = "x25519_public_key"): ByteArray {
        val pub32 = decodeRawPublicKey32(publicKeyB64u, label)
        assertCanonicalX25519PublicKey32(pub32, label)
        return pub32
    }

    fun deriveX25519PublicKeyRaw(privateKey32: ByteArray): ByteArray {
        require(privateKey32.size == RAW_KEY_BYTES) { "Invalid X25519 private key length" }
        return X25519.publicFromPrivate(privateKey32)
    }

    fun computeX25519SharedSecretStrict(privateKey32: ByteArray, peerPublicKey32: ByteArray): ByteArray {
        require(privateKey32.size == RAW_KEY_BYTES) { "Invalid X25519 private key length" }
        require(peerPublicKey32.size == RAW_KEY_BYTES) { "Invalid X25519 peer public key length" }
        val shared = try {
            X25519.computeSharedSecret(privateKey32, peerPublicKey32)
        } catch (e: GeneralSecurityException) {
            throw SecurityException("X25519_SMALL_SUBGROUP_REJECTED", e)
        }
        if (constantTimeEquals(shared, ZERO_32)) {
            throw SecurityException("X25519_SMALL_SUBGROUP_REJECTED")
        }
        return shared
    }

    class DualCombinerWrapMaterial(
        val infoUtf8: String,
        val wrapKey: ByteArray,
        val kcommit: ByteArray
    )

    fun deriveX25519DualWrapMaterial(
        x25519Shared32: ByteArray,
        activePsk32: ByteArray,
        hkdfSalt16: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String,
        ephPubB64u: String,
        recipientEncPubB64u: String
    ): DualCombinerWrapMaterial {
        require(x25519Shared32.size == RAW_KEY_BYTES) { "Invalid x25519Shared length" }
        if (constantTimeEquals(x25519Shared32, ZERO_32)) {
            throw SecurityException("X25519_SMALL_SUBGROUP_REJECTED")
        }
        require(activePsk32.size == RAW_KEY_BYTES) { "Invalid activePsk length" }
        require(hkdfSalt16.size == GCM_SALT_BYTES) { "Invalid hkdfSalt length" }
        requireValidContractId(userHash, "user_hash")
        requireValidContractId(deviceId, "device_id")
        requireValidContractId(keySlot, "key_slot")
        decodeX25519PublicKey32(ephPubB64u, "eph_pub_b64u")
        decodeX25519PublicKey32(recipientEncPubB64u, "recipient_enc_pub_b64u")

        val ikm = ByteArray(64)
        System.arraycopy(x25519Shared32, 0, ikm, 0, 32)
        System.arraycopy(activePsk32, 0, ikm, 32, 32)
        val infoUtf8 = "tp-v2-wrap|$userHash|$deviceId|$keySlot|$ephPubB64u|$recipientEncPubB64u"
        val okm = try {
            hkdfSha256(ikm, hkdfSalt16, infoUtf8.toByteArray(Charsets.UTF_8), 48)
        } finally {
            Arrays.fill(ikm, 0.toByte())
        }
        return try {
            DualCombinerWrapMaterial(
                infoUtf8 = infoUtf8,
                wrapKey = okm.copyOfRange(0, 32),
                kcommit = okm.copyOfRange(32, 48)
            )
        } finally {
            Arrays.fill(okm, 0.toByte())
        }
    }

    fun wrapKeyEnvelopeV2(
        plaintextKeyBytes: ByteArray,
        recipientEncPubB64u: String,
        activePsk32: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String,
        ephPriv32: ByteArray? = null,
        hkdfSalt16: ByteArray = ByteArray(GCM_SALT_BYTES).also { secureRandom.nextBytes(it) },
        gcmNonce12: ByteArray = ByteArray(GCM_NONCE_BYTES).also { secureRandom.nextBytes(it) }
    ): String {
        if (plaintextKeyBytes.isEmpty()) {
            throw SecurityException("WRAP_V2_EMPTY_PLAINTEXT")
        }
        val recipientPub32 = decodeX25519PublicKey32(recipientEncPubB64u, "recipient_enc_pub_b64u")
        val ownsEphPriv = ephPriv32 == null
        val actualEphPriv = ephPriv32 ?: X25519.generatePrivateKey()
        val ephPub32: ByteArray
        val shared: ByteArray
        try {
            ephPub32 = deriveX25519PublicKeyRaw(actualEphPriv)
            shared = computeX25519SharedSecretStrict(actualEphPriv, recipientPub32)
        } finally {
            if (ownsEphPriv) {
                Arrays.fill(actualEphPriv, 0.toByte())
            }
        }
        val mat = try {
            val ephPubB64u = encodeBase64Url(ephPub32)
            deriveX25519DualWrapMaterial(
                x25519Shared32 = shared,
                activePsk32 = activePsk32,
                hkdfSalt16 = hkdfSalt16,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = keySlot,
                ephPubB64u = ephPubB64u,
                recipientEncPubB64u = recipientEncPubB64u
            )
        } finally {
            Arrays.fill(shared, 0.toByte())
        }
        try {
            val ctWithTag = encryptGcmV2Raw(mat.wrapKey, gcmNonce12, mat.infoUtf8, plaintextKeyBytes)
            val env = ByteArray(1 + 32 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + ctWithTag.size)
            env[0] = ENVELOPE_VERSION_V2
            System.arraycopy(ephPub32, 0, env, 1, 32)
            System.arraycopy(hkdfSalt16, 0, env, 33, GCM_SALT_BYTES)
            System.arraycopy(gcmNonce12, 0, env, 49, GCM_NONCE_BYTES)
            System.arraycopy(mat.kcommit, 0, env, 61, GCM_KCOMMIT_BYTES)
            System.arraycopy(ctWithTag, 0, env, 77, ctWithTag.size)
            return encodeBase64Url(env)
        } finally {
            Arrays.fill(mat.wrapKey, 0.toByte())
        }
    }

    fun unwrapKeyEnvelopeV2(
        envelopeB64u: String,
        recipientEncPriv32: ByteArray,
        activePsk32: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String,
        expectedPlaintextLength: Int? = null
    ): ByteArray {
        require(recipientEncPriv32.size == RAW_KEY_BYTES) { "Invalid recipientEncPriv length" }
        if (expectedPlaintextLength != null) {
            require(expectedPlaintextLength >= 1) { "Invalid expectedPlaintextLength: $expectedPlaintextLength" }
        }
        val raw = decodeBase64Url(envelopeB64u)
        val headerAndTagLen = 1 + 32 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + GCM_TAG_BYTES
        if (raw.size < headerAndTagLen + 1) {
            throw SecurityException("WRAP_V2_ENVELOPE_TOO_SHORT")
        }
        if (raw[0] != ENVELOPE_VERSION_V2) {
            throw SecurityException("WRAP_V2_UNEXPECTED_VERSION:${raw[0]}")
        }
        val actualPlaintextLen = raw.size - headerAndTagLen
        if (expectedPlaintextLength != null && actualPlaintextLen != expectedPlaintextLength) {
            throw SecurityException("WRAP_V2_PAYLOAD_LENGTH_MISMATCH")
        }
        val ephPub32 = raw.copyOfRange(1, 33)
        assertCanonicalX25519PublicKey32(ephPub32, "eph_pub")
        val hkdfSalt16 = raw.copyOfRange(33, 49)
        val gcmNonce12 = raw.copyOfRange(49, 61)
        val envKcommit = raw.copyOfRange(61, 77)
        val ctWithTag = raw.copyOfRange(77, raw.size)

        val recipientPub32 = deriveX25519PublicKeyRaw(recipientEncPriv32)
        val shared = computeX25519SharedSecretStrict(recipientEncPriv32, ephPub32)
        val mat = try {
            deriveX25519DualWrapMaterial(
                x25519Shared32 = shared,
                activePsk32 = activePsk32,
                hkdfSalt16 = hkdfSalt16,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = keySlot,
                ephPubB64u = encodeBase64Url(ephPub32),
                recipientEncPubB64u = encodeBase64Url(recipientPub32)
            )
        } finally {
            Arrays.fill(shared, 0.toByte())
        }
        try {
            if (!constantTimeEquals(envKcommit, mat.kcommit)) {
                throw SecurityException("WRAP_V2_KCOMMIT_MISMATCH")
            }
            return decryptGcmV2Raw(mat.wrapKey, gcmNonce12, mat.infoUtf8, ctWithTag)
        } finally {
            Arrays.fill(mat.wrapKey, 0.toByte())
        }
    }

    private val ED25519_SMALL_ORDER_POINTS: List<ByteArray> = listOf(
        hexToBytes("0100000000000000000000000000000000000000000000000000000000000000"),
        hexToBytes("0100000000000000000000000000000000000000000000000000000000000080"), // non-canonical x=0, sign=1
        hexToBytes("ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f"),
        hexToBytes("ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"), // non-canonical x=0, sign=1
        hexToBytes("0000000000000000000000000000000000000000000000000000000000000000"),
        hexToBytes("0000000000000000000000000000000000000000000000000000000000000080"),
        hexToBytes("c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a"),
        hexToBytes("c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa"),
        hexToBytes("26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05"),
        hexToBytes("26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85")
    )

    private fun isNonCanonicalEd25519Y(pub32: ByteArray): Boolean {
        // Reject y >= p = 2^255 - 19 (little-endian: ed ff ... ff 7f, ignoring sign bit 255)
        if ((pub32[31].toInt() and 0x7F) != 0x7F) return false
        for (i in 1 until 31) {
            if ((pub32[i].toInt() and 0xFF) != 0xFF) return false
        }
        return (pub32[0].toInt() and 0xFF) >= 0xED
    }

    // Ed25519 subgroup order L = 2^252 + 27742317777372353535851937790883648493 (little-endian)
    private val ED25519_L_LE = hexToBytes("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010")

    private fun isCanonicalEd25519ScalarS(s32: ByteArray): Boolean {
        for (i in 31 downTo 0) {
            val sv = s32[i].toInt() and 0xFF
            val lv = ED25519_L_LE[i].toInt() and 0xFF
            if (sv < lv) return true
            if (sv > lv) return false
        }
        return false // S == L is non-canonical
    }

    private fun isSmallOrderEd25519Point(point32: ByteArray): Boolean {
        for (smallOrder in ED25519_SMALL_ORDER_POINTS) {
            if (constantTimeEquals(point32, smallOrder)) {
                return true
            }
        }
        return false
    }

    // RFC 8032 §5.1.3 Twisted Edwards25519 field constants for exact curve-membership verification
    private val ED25519_P: BigInteger = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19))
    private val ED25519_D: BigInteger = BigInteger(
        "37095705934669439343138083508754565189542113879843219016388785533085940283555"
    )
    private val ED25519_EXP: BigInteger = ED25519_P.subtract(BigInteger.valueOf(5)).shiftRight(3)
    private val ED25519_SQRT_M1: BigInteger = BigInteger(
        "19681161376707505956807079304988542015446066515923890162744021073123829784752"
    )

    private fun isOnEd25519Curve(pub32: ByteArray): Boolean {
        val signBit = (pub32[31].toInt() ushr 7) and 1
        val yBe = ByteArray(32)
        for (i in 0 until 32) {
            val b = pub32[31 - i].toInt() and 0xFF
            yBe[i] = (if (i == 0) (b and 0x7F) else b).toByte()
        }
        val y = BigInteger(1, yBe)
        if (y >= ED25519_P) return false
        val y2 = y.multiply(y).mod(ED25519_P)
        val u = y2.subtract(BigInteger.ONE).mod(ED25519_P)
        val v = ED25519_D.multiply(y2).add(BigInteger.ONE).mod(ED25519_P)
        val v3 = v.multiply(v).mod(ED25519_P).multiply(v).mod(ED25519_P)
        val v7 = v3.multiply(v3).mod(ED25519_P).multiply(v).mod(ED25519_P)
        val uv3 = u.multiply(v3).mod(ED25519_P)
        val uv7 = u.multiply(v7).mod(ED25519_P)
        var x = uv3.multiply(uv7.modPow(ED25519_EXP, ED25519_P)).mod(ED25519_P)
        val vx2 = v.multiply(x.multiply(x).mod(ED25519_P)).mod(ED25519_P)
        val negU = if (u.signum() == 0) BigInteger.ZERO else ED25519_P.subtract(u)
        if (vx2 == u) {
            // valid candidate root
        } else if (vx2 == negU) {
            x = x.multiply(ED25519_SQRT_M1).mod(ED25519_P)
        } else {
            return false
        }
        return !(x.signum() == 0 && signBit == 1)
    }

    fun decodeEd25519PublicKey32(publicKeyB64u: String, label: String = "ed25519_public_key"): ByteArray {
        val pub32 = decodeRawPublicKey32(publicKeyB64u, label)
        if (isNonCanonicalEd25519Y(pub32)) {
            throw SecurityException("ED25519_NON_CANONICAL_KEY_REJECTED")
        }
        if (isSmallOrderEd25519Point(pub32)) {
            throw SecurityException("ED25519_SMALL_ORDER_KEY_REJECTED")
        }
        if (!isOnEd25519Curve(pub32)) {
            throw SecurityException("ED25519_INVALID_CURVE_POINT")
        }
        return pub32
    }

    fun deriveEd25519PublicKeyRaw(seed32: ByteArray): ByteArray {
        require(seed32.size == RAW_KEY_BYTES) { "Invalid Ed25519 seed length" }
        return Ed25519Sign.KeyPair.newKeyPairFromSeed(seed32).publicKey
    }

    fun ed25519SignRaw(seed32: ByteArray, message: ByteArray): ByteArray {
        require(seed32.size == RAW_KEY_BYTES) { "Invalid Ed25519 seed length" }
        return Ed25519Sign(seed32).sign(message)
    }

    fun ed25519VerifyRaw(publicKeyB64u: String, signature64: ByteArray, message: ByteArray): Boolean {
        val pub32 = try {
            decodeEd25519PublicKey32(publicKeyB64u, "ed25519_public_key")
        } catch (_: Exception) {
            return false
        }
        if (signature64.size != 64) return false
        val r32 = signature64.copyOfRange(0, 32)
        val s32 = signature64.copyOfRange(32, 64)
        // Taming-the-Many-EdDSAs consensus guards (JS <-> Kotlin Tink bit-identical):
        if (isNonCanonicalEd25519Y(r32) || isSmallOrderEd25519Point(r32) || !isCanonicalEd25519ScalarS(s32)) {
            return false
        }
        return try {
            Ed25519Verify(pub32).verify(signature64, message)
            true
        } catch (_: GeneralSecurityException) {
            false
        }
    }

    class WrappedUserKeyPayload(
        val isPrimary: Boolean,
        val userPrivateKey32: ByteArray,
        val devicePsk32: ByteArray,
        val userPsk32: ByteArray? = null
    )

    /**
     * Contract §5.2 #4 exact binary payload inside wrapped_user_key_b64u:
     * - Leaf (Fire TV):    65 B = [0x01] || user_private_key(32) || device_psk(32)
     * - Primary (Phone):   97 B = [0x02] || user_private_key(32) || device_psk(32) || user_psk(32)
     */
    fun encodeWrappedUserKeyPayload(payload: WrappedUserKeyPayload): ByteArray {
        require(payload.userPrivateKey32.size == RAW_KEY_BYTES) { "Invalid user_private_key length" }
        require(payload.devicePsk32.size == RAW_KEY_BYTES) { "Invalid device_psk length" }
        if (!payload.isPrimary) {
            if (payload.userPsk32 != null) throw SecurityException("LEAF_MUST_NOT_RECEIVE_USER_PSK")
            val out = ByteArray(65)
            out[0] = 0x01
            System.arraycopy(payload.userPrivateKey32, 0, out, 1, 32)
            System.arraycopy(payload.devicePsk32, 0, out, 33, 32)
            return out
        }
        val userPsk = payload.userPsk32 ?: throw SecurityException("PRIMARY_REQUIRES_USER_PSK")
        require(userPsk.size == RAW_KEY_BYTES) { "Invalid user_psk length" }
        val out = ByteArray(97)
        out[0] = 0x02
        System.arraycopy(payload.userPrivateKey32, 0, out, 1, 32)
        System.arraycopy(payload.devicePsk32, 0, out, 33, 32)
        System.arraycopy(userPsk, 0, out, 65, 32)
        return out
    }

    fun decodeWrappedUserKeyPayload(raw: ByteArray): WrappedUserKeyPayload {
        if (raw.size == 65 && raw[0] == 0x01.toByte()) {
            return WrappedUserKeyPayload(
                isPrimary = false,
                userPrivateKey32 = raw.copyOfRange(1, 33),
                devicePsk32 = raw.copyOfRange(33, 65),
                userPsk32 = null
            )
        }
        if (raw.size == 97 && raw[0] == 0x02.toByte()) {
            return WrappedUserKeyPayload(
                isPrimary = true,
                userPrivateKey32 = raw.copyOfRange(1, 33),
                devicePsk32 = raw.copyOfRange(33, 65),
                userPsk32 = raw.copyOfRange(65, 97)
            )
        }
        throw SecurityException("WRAPPED_USER_KEY_PAYLOAD_INVALID")
    }

    const val BYO_PAIRING_PAYLOAD_BYTES = 64
    const val BYO_PAIRING_PAYLOAD_VERSION: Byte = 0x01
    const val KEY_SLOT_PAIR_BYO_TG_API = "pair-byo-tg-api"

    /**
     * Redacted container for optional Phone -> Fire TV BYO Telegram API transfer during SAS pairing.
     * Strictly contains ONLY user-entered BYO `api_id` & `api_hash` — NEVER `user_psk`.
     */
    class ByoTgApiTransferPayload(
        val apiId: Int,
        val apiHash: String
    ) {
        override fun toString(): String = "ByoTgApiTransferPayload[REDACTED]"
    }

    /**
     * Fixed-size 64-byte binary layout for E2EE BYO Telegram API transfer:
     * `[0x01 (1B) || api_id uint32 BE (4B) || api_hash lowercase ASCII hex (32B) || zero_pad (27B)]`
     */
    fun encodeByoTgApiTransferPayload(apiId: Int, apiHash: String): ByteArray {
        require(TeleportKeystoreVault.isValidTgApiId(apiId)) { "Invalid BYO Telegram api_id" }
        val cleanHash = TeleportKeystoreVault.normalizeValidTgApiHash(apiHash)?.lowercase()
            ?: throw IllegalArgumentException("Invalid BYO Telegram api_hash")
        val hashAscii = cleanHash.toByteArray(Charsets.US_ASCII)
        require(hashAscii.size == 32) { "Invalid BYO Telegram api_hash length" }
        val out = ByteArray(BYO_PAIRING_PAYLOAD_BYTES) // zero-filled (27B trailing padding = 0x00)
        out[0] = BYO_PAIRING_PAYLOAD_VERSION
        ByteBuffer.wrap(out, 1, 4).order(ByteOrder.BIG_ENDIAN).putInt(apiId)
        System.arraycopy(hashAscii, 0, out, 5, 32)
        Arrays.fill(hashAscii, 0.toByte())
        return out
    }

    fun decodeByoTgApiTransferPayload(raw: ByteArray): ByoTgApiTransferPayload {
        if (raw.size != BYO_PAIRING_PAYLOAD_BYTES || raw[0] != BYO_PAIRING_PAYLOAD_VERSION) {
            throw SecurityException("BYO_PAIRING_PAYLOAD_INVALID")
        }
        var padOr = 0
        for (i in 37 until BYO_PAIRING_PAYLOAD_BYTES) {
            padOr = padOr or (raw[i].toInt() and 0xFF)
        }
        if (padOr != 0) {
            throw SecurityException("BYO_PAIRING_PAYLOAD_NON_ZERO_PADDING")
        }
        val apiId = ByteBuffer.wrap(raw, 1, 4).order(ByteOrder.BIG_ENDIAN).int
        if (!TeleportKeystoreVault.isValidTgApiId(apiId)) {
            throw SecurityException("BYO_PAIRING_PAYLOAD_INVALID_API_ID")
        }
        val hashStr = String(raw, 5, 32, Charsets.US_ASCII)
        if (!HEX_32_LOWER_REGEX.matches(hashStr)) {
            throw SecurityException("BYO_PAIRING_PAYLOAD_INVALID_API_HASH")
        }
        return ByoTgApiTransferPayload(apiId = apiId, apiHash = hashStr)
    }

    fun wrapByoTgApiEnvelopeV2(
        apiId: Int,
        apiHash: String,
        recipientEncPubB64u: String,
        pairPsk32: ByteArray,
        userHash: String,
        deviceId: String
    ): String {
        val plaintext = encodeByoTgApiTransferPayload(apiId, apiHash)
        return try {
            wrapKeyEnvelopeV2(
                plaintextKeyBytes = plaintext,
                recipientEncPubB64u = recipientEncPubB64u,
                activePsk32 = pairPsk32,
                userHash = userHash,
                deviceId = deviceId,
                keySlot = KEY_SLOT_PAIR_BYO_TG_API
            )
        } finally {
            Arrays.fill(plaintext, 0.toByte())
        }
    }

    fun unwrapByoTgApiEnvelopeV2(
        envelopeB64u: String,
        recipientEncPriv32: ByteArray,
        pairPsk32: ByteArray,
        userHash: String,
        deviceId: String
    ): ByoTgApiTransferPayload {
        val plaintext = unwrapKeyEnvelopeV2(
            envelopeB64u = envelopeB64u,
            recipientEncPriv32 = recipientEncPriv32,
            activePsk32 = pairPsk32,
            userHash = userHash,
            deviceId = deviceId,
            keySlot = KEY_SLOT_PAIR_BYO_TG_API,
            expectedPlaintextLength = BYO_PAIRING_PAYLOAD_BYTES
        )
        return try {
            decodeByoTgApiTransferPayload(plaintext)
        } finally {
            Arrays.fill(plaintext, 0.toByte())
        }
    }
}

