package com.teleport.app

import com.google.crypto.tink.subtle.Ed25519Sign
import com.google.crypto.tink.subtle.Ed25519Verify
import com.google.crypto.tink.subtle.X25519
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.PushbackInputStream
import java.math.BigInteger
import java.net.URI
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
                ext.slotStart.toLong() + ext.slotCount.toLong() > SLAB_SLOTS_PER_SLAB.toLong()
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
    ): ByteArray = decryptGcmV2RawSlice(
        subkey32 = subkey32,
        nonce12 = nonce12,
        aadUtf8 = aadUtf8,
        input = ciphertextWithTag,
        offset = 0,
        length = ciphertextWithTag.size
    )

    private fun decryptGcmV2RawSlice(
        subkey32: ByteArray,
        nonce12: ByteArray,
        aadUtf8: String,
        input: ByteArray,
        offset: Int,
        length: Int
    ): ByteArray {
        require(subkey32.size == RAW_KEY_BYTES) { "Invalid GCM subkey length" }
        require(nonce12.size == GCM_NONCE_BYTES) { "Invalid GCM nonce length" }
        require(offset >= 0 && length >= 0 && length <= input.size - offset) {
            "Invalid GCM ciphertext slice bounds"
        }
        if (length < GCM_TAG_BYTES) {
            throw SecurityException("GCM_V2_CIPHERTEXT_TOO_SHORT")
        }
        val cipher = newAesCipher("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(subkey32, "AES"),
            GCMParameterSpec(GCM_TAG_BITS, nonce12)
        )
        cipher.updateAAD(aadUtf8.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(input, offset, length)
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
        val raw = decodeBase64Url(envelopeB64u)
        return decryptGcmV2Envelope(
            envelopeBytes = raw,
            masterKey32 = masterKey32,
            aadUtf8 = aadUtf8,
            bucketSize = bucketSize,
            maxInflateBytes = maxInflateBytes
        )
    }

    fun decryptGcmV2Envelope(
        envelopeBytes: ByteArray,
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
        val minHeaderAndTag = 1 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + GCM_TAG_BYTES
        if (envelopeBytes.size < minHeaderAndTag) {
            throw SecurityException("GCM_V2_ENVELOPE_TOO_SHORT")
        }
        if (envelopeBytes[0] != ENVELOPE_VERSION_V2) {
            throw SecurityException("GCM_V2_UNEXPECTED_VERSION:${envelopeBytes[0]}")
        }
        // Pre-crypto ciphertext bucket-alignment guard (blocks unaligned envelopes before HKDF/GCM)
        val ctPayloadLen = envelopeBytes.size - minHeaderAndTag
        if (ctPayloadLen < bucketSize || ctPayloadLen % bucketSize != 0) {
            throw SecurityException("GCM_V2_ENVELOPE_UNALIGNED")
        }
        val salt16 = envelopeBytes.copyOfRange(1, 17)
        val nonce12 = envelopeBytes.copyOfRange(17, 29)
        val envKcommit = envelopeBytes.copyOfRange(29, 45)

        val mat = deriveGcmV2KeyMaterial(masterKey32, salt16, aadUtf8)
        var padded: ByteArray? = null
        var inflated: ByteArray? = null
        try {
            if (!constantTimeEquals(envKcommit, mat.kcommit)) {
                throw SecurityException("GCM_V2_KCOMMIT_MISMATCH")
            }
            padded = decryptGcmV2RawSlice(
                subkey32 = mat.subkey,
                nonce12 = nonce12,
                aadUtf8 = aadUtf8,
                input = envelopeBytes,
                offset = 45,
                length = envelopeBytes.size - 45
            )
            inflated = unpackBucketPaddedDeflate(padded, bucketSize, maxInflateBytes)
            return decodeUtf8Strict(inflated)
        } finally {
            Arrays.fill(mat.subkey, 0.toByte())
            padded?.let { Arrays.fill(it, 0.toByte()) }
            inflated?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    private fun readFullyStrict(input: InputStream, dst: ByteArray): Int {
        var total = 0
        while (total < dst.size) {
            val n = input.read(dst, total, dst.size - total)
            if (n < 0) break
            total += n
        }
        return total
    }

    /**
     * Streaming RFC-4648 unpadded Base64URL decoder for encrypted snapshot files (no full-file `readBytes()`
     * or intermediate UTF-16 `String` allocation). Trims only leading/trailing ASCII whitespace and enforces
     * canonical zero trailing bits and a strict byte cap.
     */
    private class StreamingBase64UrlInputStream(
        private val source: InputStream,
        private val maxEncodedBytes: Long
    ) : InputStream() {
        private val rawBuf = ByteArray(16 * 1024)
        private val outBuf = ByteArray(12 * 1024 + 4)
        private var outPos = 0
        private var outLimit = 0
        private val quad = IntArray(4)
        private var quadLen = 0
        private var started = false
        private var sawTrailingWhitespace = false
        private var eof = false
        private var totalEncodedNonWs = 0L
        private val singleByte = ByteArray(1)

        override fun read(): Int {
            val n = read(singleByte, 0, 1)
            return if (n == -1) -1 else (singleByte[0].toInt() and 0xFF)
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            while (outPos >= outLimit) {
                if (eof) return -1
                fillOutBuffer()
            }
            val avail = outLimit - outPos
            val toCopy = minOf(avail, len)
            System.arraycopy(outBuf, outPos, b, off, toCopy)
            outPos += toCopy
            return toCopy
        }

        private fun isAsciiWhitespace(code: Int): Boolean {
            return code == ' '.code || code == '\t'.code || code == '\r'.code || code == '\n'.code
        }

        private fun fillOutBuffer() {
            outPos = 0
            outLimit = 0
            while (outLimit == 0 && !eof) {
                val n = source.read(rawBuf, 0, rawBuf.size)
                if (n < 0) {
                    eof = true
                    flushTrailingQuad()
                    return
                }
                for (i in 0 until n) {
                    val code = rawBuf[i].toInt() and 0xFF
                    if (isAsciiWhitespace(code)) {
                        if (started) {
                            sawTrailingWhitespace = true
                        }
                        continue
                    }
                    if (sawTrailingWhitespace) {
                        throw IllegalArgumentException("Unexpected non-whitespace after Base64URL payload")
                    }
                    started = true
                    totalEncodedNonWs++
                    if (totalEncodedNonWs > maxEncodedBytes) {
                        throw SecurityException("GCM_V2_ENVELOPE_TOO_LARGE")
                    }
                    val v = if (code in 0..127) B64U_DECODE[code] else -1
                    if (v < 0) {
                        throw IllegalArgumentException("Invalid Base64URL character: '${code.toChar()}'")
                    }
                    quad[quadLen++] = v
                    if (quadLen == 4) {
                        val c0 = quad[0]
                        val c1 = quad[1]
                        val c2 = quad[2]
                        val c3 = quad[3]
                        outBuf[outLimit++] = ((c0 shl 2) or (c1 ushr 4)).toByte()
                        outBuf[outLimit++] = (((c1 and 0x0F) shl 4) or (c2 ushr 2)).toByte()
                        outBuf[outLimit++] = (((c2 and 0x03) shl 6) or c3).toByte()
                        quadLen = 0
                    }
                }
            }
        }

        private fun flushTrailingQuad() {
            when (quadLen) {
                0 -> return
                1 -> throw IllegalArgumentException("Invalid Base64URL length")
                2 -> {
                    val c0 = quad[0]
                    val c1 = quad[1]
                    if ((c1 and 0x0F) != 0) {
                        throw IllegalArgumentException("Non-canonical Base64URL trailing bits")
                    }
                    outBuf[outLimit++] = ((c0 shl 2) or (c1 ushr 4)).toByte()
                    quadLen = 0
                }
                3 -> {
                    val c0 = quad[0]
                    val c1 = quad[1]
                    val c2 = quad[2]
                    if ((c2 and 0x03) != 0) {
                        throw IllegalArgumentException("Non-canonical Base64URL trailing bits")
                    }
                    outBuf[outLimit++] = ((c0 shl 2) or (c1 ushr 4)).toByte()
                    outBuf[outLimit++] = (((c1 and 0x0F) shl 4) or (c2 ushr 2)).toByte()
                    quadLen = 0
                }
            }
        }

        override fun close() {
            Arrays.fill(rawBuf, 0.toByte())
            Arrays.fill(outBuf, 0.toByte())
            singleByte[0] = 0
        }
    }

    /**
     * Streaming RFC-1951 raw-DEFLATE reader over an already-GCM-authenticated compact buffer.
     * Enforces [maxInflateBytes], Fire OS 6 dummy-EOF-byte compatibility, and trailing-byte rejection
     * without ever materializing the full inflated JSON `ByteArray` or UTF-16 `String` in RAM.
     */
    private class BoundedRawDeflateInputStream(
        private val src: ByteArray,
        srcOffset: Int,
        srcLength: Int,
        private val maxInflateBytes: Int
    ) : InputStream() {
        private val inflater = Inflater(true)
        private val singleByte = ByteArray(1)
        private var totalInflated = 0L
        private var dummyFed = false
        private var eofVerified = false
        private var closed = false

        init {
            inflater.setInput(src, srcOffset, srcLength)
        }

        override fun read(): Int {
            val n = read(singleByte, 0, 1)
            return if (n == -1) -1 else (singleByte[0].toInt() and 0xFF)
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (closed) throw IOException("BoundedRawDeflateInputStream closed")
            if (len == 0) return 0
            if (eofVerified) return -1
            while (true) {
                if (inflater.finished()) {
                    verifyEndOnce()
                    return -1
                }
                val n = try {
                    inflater.inflate(b, off, len)
                } catch (e: DataFormatException) {
                    throw SecurityException("GCM_V2_DEFLATE_CORRUPT", e)
                }
                if (n > 0) {
                    totalInflated += n.toLong()
                    if (totalInflated > maxInflateBytes.toLong()) {
                        throw SecurityException("GCM_V2_INFLATE_LIMIT_EXCEEDED:$maxInflateBytes")
                    }
                    return n
                }
                if (inflater.finished()) {
                    verifyEndOnce()
                    return -1
                }
                if (inflater.needsDictionary()) {
                    throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                }
                if (inflater.needsInput()) {
                    if (!dummyFed) {
                        dummyFed = true
                        inflater.setInput(byteArrayOf(0))
                    } else {
                        throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                    }
                }
            }
        }

        fun verifyStreamEndedCleanly() {
            if (eofVerified) return
            val drain = ByteArray(256)
            try {
                while (read(drain, 0, drain.size) != -1) {
                    // Any remaining bytes still count against maxInflateBytes and verifyEndOnce().
                }
            } finally {
                Arrays.fill(drain, 0.toByte())
            }
        }

        private fun verifyEndOnce() {
            if (eofVerified) return
            if (dummyFed) {
                if (inflater.remaining != 1) {
                    throw SecurityException("GCM_V2_INCOMPLETE_DEFLATE")
                }
            } else if (inflater.remaining != 0) {
                throw SecurityException("GCM_V2_TRAILING_DEFLATE_BYTES")
            }
            eofVerified = true
        }

        override fun close() {
            if (!closed) {
                closed = true
                singleByte[0] = 0
                inflater.end()
            }
        }
    }

    /**
     * Streams an encrypted `0x02` (or legacy `0x01`) snapshot chunk from [rawInput] (raw binary OR Base64URL text),
     * verifies `kcommit` + AES-256-GCM 128-bit authentication tag + bucket alignment + zero-padding BEFORE exposing
     * any plaintext, and then passes a streaming raw-DEFLATE [InputStream] to [consumer] so neither the full
     * encrypted file (`readBytes()`) nor the full inflated UTF-8/UTF-16 JSON ever resides in RAM.
     */
    fun <T> withDecryptedGcmEnvelopeStream(
        rawInput: InputStream,
        masterKey32: ByteArray,
        aadV2: String,
        aadV1: String,
        bucketSize: Int,
        maxEnvelopeBytes: Long,
        maxInflateBytes: Int,
        consumer: (InputStream) -> T
    ): T {
        require(masterKey32.size == RAW_KEY_BYTES) { "Invalid masterKey length" }
        require(bucketSize == BUCKET_SIZE_CATALOG || bucketSize == BUCKET_SIZE_USER_STATE) {
            "Invalid bucketSize: $bucketSize"
        }
        require(maxEnvelopeBytes > 0L) { "Invalid maxEnvelopeBytes: $maxEnvelopeBytes" }
        require(maxInflateBytes > 0) { "Invalid maxInflateBytes: $maxInflateBytes" }

        val pushback = PushbackInputStream(BufferedInputStream(rawInput, 16 * 1024), 1)
        val first = pushback.read()
        if (first < 0) {
            throw SecurityException("GCM_V2_ENVELOPE_TOO_SHORT")
        }
        pushback.unread(first)

        val isRawBinary = first.toByte() == ENVELOPE_VERSION_V2 || first.toByte() == TeleportCrypto.ENVELOPE_VERSION_V1
        val envelopeStream: InputStream = if (isRawBinary) {
            pushback
        } else {
            val maxEncodedB64uChars = if (maxEnvelopeBytes > (Long.MAX_VALUE - 4L) / 4L) {
                Long.MAX_VALUE
            } else {
                ((maxEnvelopeBytes + 2L) / 3L) * 4L + 4L
            }
            StreamingBase64UrlInputStream(pushback, maxEncodedB64uChars)
        }

        val versionByteInt = envelopeStream.read()
        if (versionByteInt < 0) {
            throw SecurityException("GCM_V2_ENVELOPE_TOO_SHORT")
        }
        val versionByte = versionByteInt.toByte()

        var subkey: ByteArray? = null
        var padded: ByteArray? = null
        val partialOut = ZeroingByteArrayOutputStream()
        val ioBuf = ByteArray(16 * 1024)
        var inflateStream: BoundedRawDeflateInputStream? = null

        return try {
            val expectedBucketSize: Int
            val cipher = newAesCipher("AES/GCM/NoPadding")

            when (versionByte) {
                ENVELOPE_VERSION_V2 -> {
                    expectedBucketSize = bucketSize
                    val header = ByteArray(GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES)
                    if (readFullyStrict(envelopeStream, header) != header.size) {
                        throw SecurityException("GCM_V2_ENVELOPE_TOO_SHORT")
                    }
                    val salt16 = header.copyOfRange(0, 16)
                    val nonce12 = header.copyOfRange(16, 28)
                    val envKcommit = header.copyOfRange(28, 44)
                    val mat = deriveGcmV2KeyMaterial(masterKey32, salt16, aadV2)
                    subkey = mat.subkey
                    if (!constantTimeEquals(envKcommit, mat.kcommit)) {
                        throw SecurityException("GCM_V2_KCOMMIT_MISMATCH")
                    }
                    cipher.init(
                        Cipher.DECRYPT_MODE,
                        SecretKeySpec(mat.subkey, "AES"),
                        GCMParameterSpec(GCM_TAG_BITS, nonce12)
                    )
                    cipher.updateAAD(aadV2.toByteArray(Charsets.UTF_8))
                }
                TeleportCrypto.ENVELOPE_VERSION_V1 -> {
                    expectedBucketSize = TeleportCrypto.GCM_PADDING_BLOCK_BYTES
                    val header = ByteArray(TeleportCrypto.GCM_SALT_BYTES + TeleportCrypto.GCM_IV_BYTES)
                    if (readFullyStrict(envelopeStream, header) != header.size) {
                        throw SecurityException("GCM_V1_ENVELOPE_TOO_SHORT")
                    }
                    val salt16 = header.copyOfRange(0, 16)
                    val iv12 = header.copyOfRange(16, 28)
                    val aadBytes = aadV1.toByteArray(Charsets.UTF_8)
                    val derivedSubkey = hkdfSha256(masterKey32, salt16, aadBytes, RAW_KEY_BYTES)
                    subkey = derivedSubkey
                    cipher.init(
                        Cipher.DECRYPT_MODE,
                        SecretKeySpec(derivedSubkey, "AES"),
                        GCMParameterSpec(GCM_TAG_BITS, iv12)
                    )
                    cipher.updateAAD(aadBytes)
                }
                else -> throw SecurityException("GCM_V2_UNEXPECTED_VERSION:$versionByte")
            }

            var totalCtAndTag = 0L
            while (true) {
                val n = envelopeStream.read(ioBuf, 0, ioBuf.size)
                if (n < 0) break
                if (n == 0) continue
                totalCtAndTag += n.toLong()
                if (totalCtAndTag > maxEnvelopeBytes) {
                    throw SecurityException("GCM_V2_ENVELOPE_TOO_LARGE")
                }
                val chunkOut = cipher.update(ioBuf, 0, n)
                if (chunkOut != null && chunkOut.isNotEmpty()) {
                    partialOut.write(chunkOut)
                    Arrays.fill(chunkOut, 0.toByte())
                }
            }

            if (totalCtAndTag < GCM_TAG_BYTES.toLong()) {
                throw SecurityException("GCM_V2_CIPHERTEXT_TOO_SHORT")
            }
            val ctPayloadLen = totalCtAndTag - GCM_TAG_BYTES.toLong()
            if (ctPayloadLen < expectedBucketSize.toLong() || ctPayloadLen % expectedBucketSize.toLong() != 0L) {
                throw SecurityException("GCM_V2_ENVELOPE_UNALIGNED")
            }

            val finalBlock = cipher.doFinal()
            val decryptedPadded = if (partialOut.size() == 0) {
                finalBlock
            } else {
                if (finalBlock != null && finalBlock.isNotEmpty()) {
                    partialOut.write(finalBlock)
                    Arrays.fill(finalBlock, 0.toByte())
                }
                partialOut.toByteArray()
            }
            padded = decryptedPadded
            partialOut.wipe()

            if (decryptedPadded.size < expectedBucketSize || decryptedPadded.size % expectedBucketSize != 0) {
                throw SecurityException("GCM_V2_PADDING_BUCKET_INVALID")
            }
            val deflateLen = ByteBuffer.wrap(decryptedPadded).order(ByteOrder.BIG_ENDIAN).getInt(0)
            if (deflateLen <= 0 || deflateLen > decryptedPadded.size - 4) {
                throw SecurityException("GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS")
            }
            var padOr = 0
            for (i in (4 + deflateLen) until decryptedPadded.size) {
                padOr = padOr or (decryptedPadded[i].toInt() and 0xFF)
            }
            if (padOr != 0) {
                throw SecurityException("GCM_V2_NON_ZERO_PADDING")
            }

            val stream = BoundedRawDeflateInputStream(
                src = decryptedPadded,
                srcOffset = 4,
                srcLength = deflateLen,
                maxInflateBytes = maxInflateBytes
            )
            inflateStream = stream
            val result = consumer(stream)
            stream.verifyStreamEndedCleanly()
            result
        } finally {
            try { inflateStream?.close() } catch (_: Exception) {}
            if (!isRawBinary) {
                try { envelopeStream.close() } catch (_: Exception) {}
            }
            Arrays.fill(ioBuf, 0.toByte())
            partialOut.wipe()
            subkey?.let { Arrays.fill(it, 0.toByte()) }
            padded?.let { Arrays.fill(it, 0.toByte()) }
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

    // =========================================================================
    // 7. K1/K2 VIP Key System & 0-Worker-R2 Snapshot Parity (CONTRACT.md §8-9)
    //    Bit-identical to src/crypto/teleport-crypto-v2.ts (Golden Vectors F-J + R2)
    // =========================================================================

    const val WELCOME_PBKDF2_ITERATIONS = 310_000
    const val WELCOME_ENVELOPE_SCHEMA_V1 = 1
    const val VIP_INVITE_CODE_BYTES = 10
    const val VIP_INVITE_CODE_CHARS = 16
    const val R2_SNAP_HKDF_SALT = "TP_R2_SNAP_V1"
    const val R2_SNAP_MANIFEST_SIG_PREFIX = "teleport:v1:sig:r2-snap-manifest:"
    const val R2_SNAP_MAX_CHUNKS = 500

    private const val CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    private val R2_SNAP_CHUNK_FILE_REGEX = Regex("\\Atp-snap-\\d{4}\\.bin\\z")
    private val R2_SNAP_CHUNK_PREFIX_REGEX = Regex("\\As/[0-9a-f]{32}/\\z")
    private val R2_SNAP_SHA256_B64U_REGEX = Regex("\\A[A-Za-z0-9_-]{43}\\z")
    private val ED25519_SIG_B64U_REGEX = Regex("\\A[A-Za-z0-9_-]{86}\\z")
    private val PRIVATE_IPV4_HOST_REGEX = Regex(
        "\\A(?:0\\.|127\\.|10\\.|192\\.168\\.|169\\.254\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.)"
    )
    private val PRIVATE_IPV6_HOST_REGEX = Regex("\\A(?:::1\\z|::\\z|::ffff:|fc|fd|fe[89ab])", RegexOption.IGNORE_CASE)
    private val URL_FORBIDDEN_CHARS_REGEX = Regex("[\\s;'\"<>\\\\\\x00-\\x1f\\x7f]")
    private val CONTROL_CHARS_REGEX = Regex("[\\x00-\\x1f\\x7f]")

    data class VisualSasSymbol(
        val index: Int,
        val emoji: String,
        val label: String
    )

    data class VisualSas3Result(
        val indices: List<Int>,
        val symbols: List<VisualSasSymbol>,
        val display: String
    )

    /**
     * Canonical 32-symbol table for Visual SAS-3 (5 bits per symbol, 3 symbols = 15 bits).
     * Order MUST stay bit-identical to `VISUAL_SAS_SYMBOLS_32` in `src/crypto/teleport-crypto-v2.ts`.
     */
    val VISUAL_SAS_SYMBOLS_32: List<VisualSasSymbol> = listOf(
        VisualSasSymbol(0, "☀️", "Sonne"),
        VisualSasSymbol(1, "🚲", "Fahrrad"),
        VisualSasSymbol(2, "🌲", "Baum"),
        VisualSasSymbol(3, "⚓", "Anker"),
        VisualSasSymbol(4, "🏠", "Haus"),
        VisualSasSymbol(5, "🔑", "Schlüssel"),
        VisualSasSymbol(6, "🎸", "Gitarre"),
        VisualSasSymbol(7, "⛵", "Schiff"),
        VisualSasSymbol(8, "🌙", "Mond"),
        VisualSasSymbol(9, "⭐", "Stern"),
        VisualSasSymbol(10, "🔥", "Feuer"),
        VisualSasSymbol(11, "☔", "Schirm"),
        VisualSasSymbol(12, "🍎", "Apfel"),
        VisualSasSymbol(13, "☕", "Kaffee"),
        VisualSasSymbol(14, "⏰", "Wecker"),
        VisualSasSymbol(15, "📖", "Buch"),
        VisualSasSymbol(16, "🔔", "Glocke"),
        VisualSasSymbol(17, "📷", "Kamera"),
        VisualSasSymbol(18, "🚂", "Zug"),
        VisualSasSymbol(19, "🚀", "Rakete"),
        VisualSasSymbol(20, "👑", "Krone"),
        VisualSasSymbol(21, "💎", "Diamant"),
        VisualSasSymbol(22, "🎈", "Ballon"),
        VisualSasSymbol(23, "🎁", "Geschenk"),
        VisualSasSymbol(24, "⚽", "Ball"),
        VisualSasSymbol(25, "🌻", "Blume"),
        VisualSasSymbol(26, "🐟", "Fisch"),
        VisualSasSymbol(27, "🐱", "Katze"),
        VisualSasSymbol(28, "🐶", "Hund"),
        VisualSasSymbol(29, "🐝", "Biene"),
        VisualSasSymbol(30, "🐸", "Frosch"),
        VisualSasSymbol(31, "⛺", "Zelt")
    )

    fun deriveVisualSas3(input: ByteArray): VisualSas3Result {
        require(input.isNotEmpty()) { "VISUAL_SAS_INVALID_INPUT" }
        val digest = sha256(input)
        val b0 = digest[0].toInt() and 0xFF
        val b1 = digest[1].toInt() and 0xFF
        val idx0 = (b0 ushr 3) and 0x1F
        val idx1 = (((b0 and 0x07) shl 2) or ((b1 ushr 6) and 0x03)) and 0x1F
        val idx2 = (b1 ushr 1) and 0x1F
        val s0 = VISUAL_SAS_SYMBOLS_32[idx0]
        val s1 = VISUAL_SAS_SYMBOLS_32[idx1]
        val s2 = VISUAL_SAS_SYMBOLS_32[idx2]
        val display = "${s0.emoji} ${s0.label} · ${s1.emoji} ${s1.label} · ${s2.emoji} ${s2.label}"
        return VisualSas3Result(
            indices = listOf(idx0, idx1, idx2),
            symbols = listOf(s0, s1, s2),
            display = display
        )
    }

    fun deriveVisualSas3(inputUtf8: String): VisualSas3Result {
        require(inputUtf8.isNotEmpty()) { "VISUAL_SAS_INVALID_INPUT" }
        return deriveVisualSas3(inputUtf8.toByteArray(Charsets.UTF_8))
    }

    private fun crockfordCharToVal(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch - '0'
        in 'A'..'H' -> ch - 'A' + 10
        'J', 'K' -> ch - 'A' + 9
        'M', 'N' -> ch - 'A' + 8
        in 'P'..'T' -> ch - 'A' + 7
        in 'V'..'Z' -> ch - 'A' + 6
        else -> -1
    }

    fun normalizeVipInviteCode16(raw: String): String {
        val sb = StringBuilder(VIP_INVITE_CODE_CHARS)
        for (ch in raw.uppercase()) {
            when (ch) {
                ' ', '\t', '\r', '\n', '-', '_', '.', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212' -> continue
                'O' -> sb.append('0')
                'I', 'L' -> sb.append('1')
                else -> {
                    if (crockfordCharToVal(ch) < 0) {
                        throw IllegalArgumentException("VIP_CODE_INVALID_CHAR")
                    }
                    sb.append(ch)
                }
            }
        }
        if (sb.length != VIP_INVITE_CODE_CHARS) {
            throw IllegalArgumentException("VIP_CODE_INVALID_LENGTH")
        }
        return sb.toString()
    }

    fun formatVipInviteCode16(raw: String): String {
        val norm = normalizeVipInviteCode16(raw)
        return "${norm.substring(0, 4)}-${norm.substring(4, 8)}-${norm.substring(8, 12)}-${norm.substring(12, 16)}"
    }

    fun encodeVipInviteCode16FromBytes(bytes10: ByteArray): String {
        require(bytes10.size == VIP_INVITE_CODE_BYTES) { "VIP_CODE_BYTES_INVALID_LENGTH" }
        val chars = CharArray(VIP_INVITE_CODE_CHARS)
        for (block in 0 until 2) {
            val o = block * 5
            val c = block * 8
            val b0 = bytes10[o].toInt() and 0xFF
            val b1 = bytes10[o + 1].toInt() and 0xFF
            val b2 = bytes10[o + 2].toInt() and 0xFF
            val b3 = bytes10[o + 3].toInt() and 0xFF
            val b4 = bytes10[o + 4].toInt() and 0xFF
            chars[c] = CROCKFORD_ALPHABET[(b0 ushr 3) and 0x1F]
            chars[c + 1] = CROCKFORD_ALPHABET[((b0 and 0x07) shl 2) or ((b1 ushr 6) and 0x03)]
            chars[c + 2] = CROCKFORD_ALPHABET[(b1 ushr 1) and 0x1F]
            chars[c + 3] = CROCKFORD_ALPHABET[((b1 and 0x01) shl 4) or ((b2 ushr 4) and 0x0F)]
            chars[c + 4] = CROCKFORD_ALPHABET[((b2 and 0x0F) shl 1) or ((b3 ushr 7) and 0x01)]
            chars[c + 5] = CROCKFORD_ALPHABET[(b3 ushr 2) and 0x1F]
            chars[c + 6] = CROCKFORD_ALPHABET[((b3 and 0x03) shl 3) or ((b4 ushr 5) and 0x07)]
            chars[c + 7] = CROCKFORD_ALPHABET[b4 and 0x1F]
        }
        return formatVipInviteCode16(String(chars))
    }

    fun decodeVipInviteCode16ToBytes(input: String): ByteArray {
        val norm = normalizeVipInviteCode16(input)
        val out = ByteArray(VIP_INVITE_CODE_BYTES)
        for (block in 0 until 2) {
            val c = block * 8
            val o = block * 5
            val v0 = crockfordCharToVal(norm[c])
            val v1 = crockfordCharToVal(norm[c + 1])
            val v2 = crockfordCharToVal(norm[c + 2])
            val v3 = crockfordCharToVal(norm[c + 3])
            val v4 = crockfordCharToVal(norm[c + 4])
            val v5 = crockfordCharToVal(norm[c + 5])
            val v6 = crockfordCharToVal(norm[c + 6])
            val v7 = crockfordCharToVal(norm[c + 7])
            out[o] = (((v0 shl 3) or (v1 ushr 2)) and 0xFF).toByte()
            out[o + 1] = ((((v1 and 0x03) shl 6) or (v2 shl 1) or (v3 ushr 4)) and 0xFF).toByte()
            out[o + 2] = ((((v3 and 0x0F) shl 4) or (v4 ushr 1)) and 0xFF).toByte()
            out[o + 3] = ((((v4 and 0x01) shl 7) or (v5 shl 2) or (v6 ushr 3)) and 0xFF).toByte()
            out[o + 4] = ((((v6 and 0x07) shl 5) or v7) and 0xFF).toByte()
        }
        return out
    }

    fun generateVipInviteCode16(): String {
        val rnd = ByteArray(VIP_INVITE_CODE_BYTES)
        secureRandom.nextBytes(rnd)
        return try {
            encodeVipInviteCode16FromBytes(rnd)
        } finally {
            Arrays.fill(rnd, 0.toByte())
        }
    }

    /**
     * API-24-safe RFC 2898 PBKDF2-HMAC-SHA256 built directly over Conscrypt `HmacSHA256`
     * (Android API 24-25 / Fire OS 6 lack `SecretKeyFactory("PBKDF2WithHmacSHA256")`, and BC must never be used).
     */
    fun pbkdf2HmacSha256(
        passwordBytes: ByteArray,
        saltBytes: ByteArray,
        iterations: Int = WELCOME_PBKDF2_ITERATIONS,
        dkLen: Int = RAW_KEY_BYTES
    ): ByteArray {
        require(passwordBytes.isNotEmpty()) { "PBKDF2 password must not be empty" }
        require(iterations > 0) { "PBKDF2 iterations must be positive" }
        require(dkLen > 0) { "PBKDF2 dkLen must be positive" }
        val hLen = 32
        val blocks = (dkLen + hLen - 1) / hLen
        val out = ByteArray(dkLen)
        val mac = newHmacSha256()
        mac.init(SecretKeySpec(passwordBytes, "HmacSHA256"))
        val blockBe = ByteArray(4)
        var offset = 0
        for (blockIdx in 1..blocks) {
            blockBe[0] = ((blockIdx ushr 24) and 0xFF).toByte()
            blockBe[1] = ((blockIdx ushr 16) and 0xFF).toByte()
            blockBe[2] = ((blockIdx ushr 8) and 0xFF).toByte()
            blockBe[3] = (blockIdx and 0xFF).toByte()
            mac.update(saltBytes)
            mac.update(blockBe)
            var u = mac.doFinal()
            val t = u.copyOf()
            try {
                for (iter in 2..iterations) {
                    val nextU = mac.doFinal(u)
                    Arrays.fill(u, 0.toByte())
                    u = nextU
                    for (j in 0 until hLen) {
                        t[j] = (t[j].toInt() xor u[j].toInt()).toByte()
                    }
                }
                val take = minOf(hLen, dkLen - offset)
                System.arraycopy(t, 0, out, offset, take)
                offset += take
            } finally {
                Arrays.fill(u, 0.toByte())
                Arrays.fill(t, 0.toByte())
            }
        }
        return out
    }

    private fun decodeNonZeroKey32B64u(b64u: String, label: String): ByteArray {
        val raw = decodeRawPublicKey32(b64u, label)
        if (constantTimeEquals(raw, ZERO_32)) {
            throw SecurityException("ALL_ZERO_KEY:$label")
        }
        return raw
    }

    /**
     * Strictly validates an optional public `https://` origin URL (no userinfo, path, query, fragment,
     * whitespace, control chars, or loopback/private hosts). Returns normalized `https://host[:port]` or `null`.
     */
    fun normalizePublicHttpsOriginUrl(rawUrl: String?): String? {
        if (rawUrl == null) return null
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty() || trimmed.length > 256 || URL_FORBIDDEN_CHARS_REGEX.containsMatchIn(trimmed)) {
            return null
        }
        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        if (!"https".equals(uri.scheme, ignoreCase = true)) return null
        if (!uri.rawUserInfo.isNullOrEmpty() || !uri.rawQuery.isNullOrEmpty() || !uri.rawFragment.isNullOrEmpty()) {
            return null
        }
        val path = uri.rawPath.orEmpty()
        if (path.isNotEmpty() && path != "/") return null
        val rawHost = uri.host ?: return null
        val host = rawHost.lowercase().removePrefix("[").removeSuffix("]").removeSuffix(".")
        if (
            host.isEmpty() ||
            host == "localhost" ||
            host == "0.0.0.0" ||
            host == "::1" ||
            host == "::" ||
            host.endsWith(".localhost") ||
            host.endsWith(".local") ||
            host.endsWith(".internal") ||
            PRIVATE_IPV4_HOST_REGEX.containsMatchIn(host) ||
            (host.contains(':') && PRIVATE_IPV6_HOST_REGEX.containsMatchIn(host))
        ) {
            return null
        }
        val port = uri.port
        if (port != -1 && (port <= 0 || port > 65535)) return null
        val formattedHost = if (rawHost.contains(':') && !rawHost.startsWith("[")) "[$host]" else host
        val portSuffix = if (port == -1 || port == 443) "" else ":$port"
        return "https://$formattedHost$portSuffix"
    }

    class WelcomeEnvelopeKeyMaterial(
        val encKey: ByteArray,
        val claimToken: ByteArray,
        val claimTokenB64u: String,
        val claimTokenHash: ByteArray,
        val claimTokenHashB64u: String
    ) : AutoCloseable {
        override fun close() {
            Arrays.fill(encKey, 0.toByte())
            Arrays.fill(claimToken, 0.toByte())
            Arrays.fill(claimTokenHash, 0.toByte())
        }
        override fun toString(): String = "WelcomeEnvelopeKeyMaterial[REDACTED]"
    }

    class WelcomeEnvelopePayloadV1(
        val schema: Int = WELCOME_ENVELOPE_SCHEMA_V1,
        val role: String = "vip",
        val deviceTier: String,
        val appKeys: Map<Int, String>,
        val activeAppKeyVersion: Int,
        val userKeyB64u: String,
        val userPskB64u: String? = null,
        val adminEd25519Pubkey: String,
        val adminEscrowX25519Pubkey: String? = null,
        val r2SnapshotPublicUrl: String? = null,
        val labelHint: String? = null
    ) {
        override fun toString(): String = "WelcomeEnvelopePayloadV1[REDACTED]"
    }

    data class SealWelcomeEnvelopeResult(
        val envelopeB64u: String,
        val aadUtf8: String,
        val claimTokenHashB64u: String
    )

    fun buildWelcomeEnvelopeAadV1(
        inviteId: String,
        deviceTier: String,
        role: String = "vip"
    ): String {
        requireValidContractId(inviteId, "invite_id")
        if (deviceTier != "leaf" && deviceTier != "trusted") {
            throw IllegalArgumentException("WELCOME_INVALID_DEVICE_TIER")
        }
        if (role != "vip") {
            throw IllegalArgumentException("WELCOME_INVALID_ROLE")
        }
        return "TP_WELCOME_AAD_V1:$inviteId:$deviceTier:$role"
    }

    fun deriveWelcomeEnvelopeKeys(
        code16: String,
        inviteId: String
    ): WelcomeEnvelopeKeyMaterial {
        val normalizedCode16 = normalizeVipInviteCode16(code16)
        requireValidContractId(inviteId, "invite_id")
        val salt = "TP_WELCOME_V1:$inviteId".toByteArray(Charsets.UTF_8)
        val codeBytes = normalizedCode16.toByteArray(Charsets.UTF_8)
        var masterInviteKey: ByteArray? = null
        var encKey: ByteArray? = null
        var claimToken: ByteArray? = null
        var claimTokenHash: ByteArray? = null
        var succeeded = false
        try {
            masterInviteKey = pbkdf2HmacSha256(codeBytes, salt, WELCOME_PBKDF2_ITERATIONS, RAW_KEY_BYTES)
            encKey = hkdfSha256(masterInviteKey, salt, "TP_WELCOME_ENC_V1".toByteArray(Charsets.UTF_8), RAW_KEY_BYTES)
            claimToken = hkdfSha256(masterInviteKey, salt, "TP_WELCOME_CLAIM_V1".toByteArray(Charsets.UTF_8), RAW_KEY_BYTES)
            claimTokenHash = sha256(claimToken)
            val mat = WelcomeEnvelopeKeyMaterial(
                encKey = encKey,
                claimToken = claimToken,
                claimTokenB64u = encodeBase64Url(claimToken),
                claimTokenHash = claimTokenHash,
                claimTokenHashB64u = encodeBase64Url(claimTokenHash)
            )
            succeeded = true
            return mat
        } finally {
            Arrays.fill(codeBytes, 0.toByte())
            masterInviteKey?.let { Arrays.fill(it, 0.toByte()) }
            if (!succeeded) {
                encKey?.let { Arrays.fill(it, 0.toByte()) }
                claimToken?.let { Arrays.fill(it, 0.toByte()) }
                claimTokenHash?.let { Arrays.fill(it, 0.toByte()) }
            }
        }
    }

    fun validateWelcomeEnvelopePayloadV1(payload: WelcomeEnvelopePayloadV1): WelcomeEnvelopePayloadV1 {
        if (payload.schema != WELCOME_ENVELOPE_SCHEMA_V1) {
            throw SecurityException("WELCOME_PAYLOAD_UNSUPPORTED_SCHEMA")
        }
        if (payload.role != "vip") {
            throw SecurityException("WELCOME_INVALID_ROLE")
        }
        if (payload.deviceTier != "leaf" && payload.deviceTier != "trusted") {
            throw SecurityException("WELCOME_INVALID_DEVICE_TIER")
        }
        if (payload.appKeys.isEmpty() || payload.appKeys.size > 64) {
            throw SecurityException("WELCOME_APP_KEYS_EMPTY")
        }
        val cleanKeys = LinkedHashMap<Int, String>()
        for ((ver, b64u) in payload.appKeys.entries.sortedBy { it.key }) {
            if (ver < 1 || ver > 1_000_000) {
                throw SecurityException("WELCOME_INVALID_APP_KEY_VERSION")
            }
            val clean = b64u.trim()
            val raw = decodeNonZeroKey32B64u(clean, "app_keys[$ver]")
            Arrays.fill(raw, 0.toByte())
            cleanKeys[ver] = clean
        }
        if (!cleanKeys.containsKey(payload.activeAppKeyVersion)) {
            throw SecurityException("WELCOME_ACTIVE_APP_KEY_VERSION_MISSING")
        }
        val cleanUserKey = payload.userKeyB64u.trim()
        val ukRaw = decodeNonZeroKey32B64u(cleanUserKey, "user_key_b64u")
        Arrays.fill(ukRaw, 0.toByte())

        val cleanUserPsk: String? = if (payload.deviceTier == "leaf") {
            if (payload.userPskB64u != null) {
                throw SecurityException("WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK")
            }
            null
        } else {
            val rawPsk = payload.userPskB64u?.trim()
                ?: throw SecurityException("WELCOME_TRUSTED_REQUIRES_USER_PSK")
            if (rawPsk.isEmpty()) throw SecurityException("WELCOME_TRUSTED_REQUIRES_USER_PSK")
            val pskBytes = decodeNonZeroKey32B64u(rawPsk, "user_psk_b64u")
            Arrays.fill(pskBytes, 0.toByte())
            rawPsk
        }

        val cleanAdminEd = payload.adminEd25519Pubkey.trim()
        decodeEd25519PublicKey32(cleanAdminEd, "admin_ed25519_pubkey")

        val cleanEscrow: String? = payload.adminEscrowX25519Pubkey?.let { raw ->
            val trimmed = raw.trim()
            decodeX25519PublicKey32(trimmed, "admin_escrow_x25519_pubkey")
            if (trimmed == cleanAdminEd) {
                throw SecurityException("ESCROW_KEY_SEPARATION_VIOLATION")
            }
            trimmed
        }

        val cleanR2: String? = payload.r2SnapshotPublicUrl?.let { raw ->
            normalizePublicHttpsOriginUrl(raw)
                ?: throw SecurityException("WELCOME_INVALID_R2_SNAPSHOT_URL")
        }

        val cleanHint: String? = payload.labelHint?.let { raw ->
            val trimmed = raw.trim()
            if (trimmed.isEmpty() || trimmed.length > 128 || CONTROL_CHARS_REGEX.containsMatchIn(trimmed)) {
                throw SecurityException("WELCOME_INVALID_LABEL_HINT")
            }
            trimmed
        }

        return WelcomeEnvelopePayloadV1(
            schema = WELCOME_ENVELOPE_SCHEMA_V1,
            role = "vip",
            deviceTier = payload.deviceTier,
            appKeys = cleanKeys,
            activeAppKeyVersion = payload.activeAppKeyVersion,
            userKeyB64u = cleanUserKey,
            userPskB64u = cleanUserPsk,
            adminEd25519Pubkey = cleanAdminEd,
            adminEscrowX25519Pubkey = cleanEscrow,
            r2SnapshotPublicUrl = cleanR2,
            labelHint = cleanHint
        )
    }

    // Minimal, strict pure-Kotlin JSON encoder/decoder so TeleportCryptoV2 stays 100% JVM-testable without org.json stubs.
    private fun escapeJsonString(value: String): String {
        val sb = StringBuilder(value.length + 2)
        sb.append('"')
        for (ch in value) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> {
                    if (ch.code < 0x20) {
                        sb.append(String.format(java.util.Locale.US, "\\u%04x", ch.code))
                    } else {
                        sb.append(ch)
                    }
                }
            }
        }
        sb.append('"')
        return sb.toString()
    }

    fun serializeWelcomeEnvelopePayloadV1(payload: WelcomeEnvelopePayloadV1): String {
        val c = validateWelcomeEnvelopePayloadV1(payload)
        val sb = StringBuilder(512)
        sb.append('{')
        sb.append("\"schema\":").append(c.schema)
        sb.append(",\"role\":").append(escapeJsonString(c.role))
        sb.append(",\"device_tier\":").append(escapeJsonString(c.deviceTier))
        sb.append(",\"app_keys\":{")
        var firstKey = true
        for ((ver, keyB64u) in c.appKeys.entries.sortedBy { it.key }) {
            if (!firstKey) sb.append(',')
            firstKey = false
            sb.append(escapeJsonString(ver.toString())).append(':').append(escapeJsonString(keyB64u))
        }
        sb.append('}')
        sb.append(",\"active_app_key_version\":").append(c.activeAppKeyVersion)
        sb.append(",\"user_key_b64u\":").append(escapeJsonString(c.userKeyB64u))
        if (c.userPskB64u != null) {
            sb.append(",\"user_psk_b64u\":").append(escapeJsonString(c.userPskB64u))
        }
        sb.append(",\"admin_ed25519_pubkey\":").append(escapeJsonString(c.adminEd25519Pubkey))
        if (c.adminEscrowX25519Pubkey != null) {
            sb.append(",\"admin_escrow_x25519_pubkey\":").append(escapeJsonString(c.adminEscrowX25519Pubkey))
        }
        if (c.r2SnapshotPublicUrl != null) {
            sb.append(",\"r2_snapshot_public_url\":").append(escapeJsonString(c.r2SnapshotPublicUrl))
        }
        if (c.labelHint != null) {
            sb.append(",\"label_hint\":").append(escapeJsonString(c.labelHint))
        }
        sb.append('}')
        return sb.toString()
    }

    private class MiniJsonParser(private val src: String) {
        private var pos = 0

        fun parseRootObject(): Map<String, Any?> {
            skipWs()
            val obj = parseObject()
            skipWs()
            if (pos != src.length) throw IllegalArgumentException("JSON_TRAILING_CHARS")
            return obj
        }

        private fun skipWs() {
            while (pos < src.length && (src[pos] == ' ' || src[pos] == '\n' || src[pos] == '\r' || src[pos] == '\t')) {
                pos++
            }
        }

        private fun parseValue(): Any? {
            skipWs()
            if (pos >= src.length) throw IllegalArgumentException("JSON_EOF")
            return when (src[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't' -> { expectLiteral("true"); true }
                'f' -> { expectLiteral("false"); false }
                'n' -> { expectLiteral("null"); null }
                '-', in '0'..'9' -> parseNumber()
                else -> throw IllegalArgumentException("JSON_UNEXPECTED_CHAR")
            }
        }

        private fun expectLiteral(lit: String) {
            if (!src.startsWith(lit, pos)) throw IllegalArgumentException("JSON_BAD_LITERAL")
            pos += lit.length
        }

        private fun parseObject(): Map<String, Any?> {
            if (pos >= src.length || src[pos] != '{') throw IllegalArgumentException("JSON_EXPECTED_OBJECT")
            pos++
            val map = LinkedHashMap<String, Any?>()
            skipWs()
            if (pos < src.length && src[pos] == '}') {
                pos++
                return map
            }
            while (true) {
                skipWs()
                val key = parseString()
                skipWs()
                if (pos >= src.length || src[pos] != ':') throw IllegalArgumentException("JSON_EXPECTED_COLON")
                pos++
                val value = parseValue()
                map[key] = value
                skipWs()
                if (pos >= src.length) throw IllegalArgumentException("JSON_UNTERMINATED_OBJECT")
                when (src[pos]) {
                    ',' -> pos++
                    '}' -> { pos++; return map }
                    else -> throw IllegalArgumentException("JSON_BAD_OBJECT_DELIM")
                }
            }
        }

        private fun parseArray(): List<Any?> {
            if (pos >= src.length || src[pos] != '[') throw IllegalArgumentException("JSON_EXPECTED_ARRAY")
            pos++
            val list = ArrayList<Any?>()
            skipWs()
            if (pos < src.length && src[pos] == ']') {
                pos++
                return list
            }
            while (true) {
                list.add(parseValue())
                skipWs()
                if (pos >= src.length) throw IllegalArgumentException("JSON_UNTERMINATED_ARRAY")
                when (src[pos]) {
                    ',' -> pos++
                    ']' -> { pos++; return list }
                    else -> throw IllegalArgumentException("JSON_BAD_ARRAY_DELIM")
                }
            }
        }

        private fun parseString(): String {
            if (pos >= src.length || src[pos] != '"') throw IllegalArgumentException("JSON_EXPECTED_STRING")
            pos++
            val sb = StringBuilder()
            while (pos < src.length) {
                val ch = src[pos++]
                when {
                    ch == '"' -> return sb.toString()
                    ch == '\\' -> {
                        if (pos >= src.length) throw IllegalArgumentException("JSON_UNTERMINATED_ESCAPE")
                        when (val esc = src[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > src.length) throw IllegalArgumentException("JSON_BAD_UNICODE_ESCAPE")
                                val hex = src.substring(pos, pos + 4)
                                pos += 4
                                sb.append(hex.toInt(16).toChar())
                            }
                            else -> throw IllegalArgumentException("JSON_BAD_ESCAPE:$esc")
                        }
                    }
                    ch.code < 0x20 -> throw IllegalArgumentException("JSON_CONTROL_IN_STRING")
                    else -> sb.append(ch)
                }
            }
            throw IllegalArgumentException("JSON_UNTERMINATED_STRING")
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
            if (pos < src.length && (src[pos] == 'e' || src[pos] == 'E')) {
                isFloat = true
                pos++
                if (pos < src.length && (src[pos] == '+' || src[pos] == '-')) pos++
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            val token = src.substring(start, pos)
            return if (isFloat) token.toDouble() else token.toLong()
        }
    }

    fun parseWelcomeEnvelopePayloadV1Json(jsonStr: String): WelcomeEnvelopePayloadV1 {
        val obj = try {
            MiniJsonParser(jsonStr).parseRootObject()
        } catch (e: Exception) {
            throw SecurityException("WELCOME_PAYLOAD_INVALID_JSON", e)
        }
        val schema = (obj["schema"] as? Number)?.toInt() ?: throw SecurityException("WELCOME_PAYLOAD_UNSUPPORTED_SCHEMA")
        val role = (obj["role"] as? String) ?: throw SecurityException("WELCOME_INVALID_ROLE")
        val deviceTier = (obj["device_tier"] as? String) ?: throw SecurityException("WELCOME_INVALID_DEVICE_TIER")

        @Suppress("UNCHECKED_CAST")
        val rawAppKeys = (obj["app_keys"] as? Map<String, Any?>)
            ?: throw SecurityException("WELCOME_APP_KEYS_EMPTY")
        val appKeys = LinkedHashMap<Int, String>()
        for ((k, v) in rawAppKeys) {
            val ver = k.trim().toIntOrNull() ?: throw SecurityException("WELCOME_INVALID_APP_KEY_VERSION")
            val valStr = (v as? String) ?: throw SecurityException("WELCOME_INVALID_APP_KEY_VALUE")
            appKeys[ver] = valStr
        }
        val activeVer = (obj["active_app_key_version"] as? Number)?.toInt()
            ?: throw SecurityException("WELCOME_ACTIVE_APP_KEY_VERSION_MISSING")
        val userKeyB64u = (obj["user_key_b64u"] as? String)
            ?: throw SecurityException("WELCOME_USER_KEY_MISSING")

        val hasUserPskKey = obj.containsKey("user_psk_b64u") && obj["user_psk_b64u"] != null
        val userPskB64u = if (hasUserPskKey) {
            (obj["user_psk_b64u"] as? String) ?: throw SecurityException("WELCOME_INVALID_USER_PSK")
        } else {
            null
        }
        val adminEd = (obj["admin_ed25519_pubkey"] as? String)
            ?: throw SecurityException("WELCOME_ADMIN_PUBKEY_MISSING")
        val adminEscrow = if (obj.containsKey("admin_escrow_x25519_pubkey") && obj["admin_escrow_x25519_pubkey"] != null) {
            (obj["admin_escrow_x25519_pubkey"] as? String) ?: throw SecurityException("WELCOME_INVALID_ESCROW_PUBKEY")
        } else {
            null
        }
        val r2Url = if (obj.containsKey("r2_snapshot_public_url") && obj["r2_snapshot_public_url"] != null) {
            (obj["r2_snapshot_public_url"] as? String) ?: throw SecurityException("WELCOME_INVALID_R2_SNAPSHOT_URL")
        } else {
            null
        }
        val labelHint = if (obj.containsKey("label_hint") && obj["label_hint"] != null) {
            (obj["label_hint"] as? String) ?: throw SecurityException("WELCOME_INVALID_LABEL_HINT")
        } else {
            null
        }

        return validateWelcomeEnvelopePayloadV1(
            WelcomeEnvelopePayloadV1(
                schema = schema,
                role = role,
                deviceTier = deviceTier,
                appKeys = appKeys,
                activeAppKeyVersion = activeVer,
                userKeyB64u = userKeyB64u,
                userPskB64u = userPskB64u,
                adminEd25519Pubkey = adminEd,
                adminEscrowX25519Pubkey = adminEscrow,
                r2SnapshotPublicUrl = r2Url,
                labelHint = labelHint
            )
        )
    }

    fun sealWelcomeEnvelopeV1(
        code16: String,
        inviteId: String,
        payload: WelcomeEnvelopePayloadV1,
        salt16: ByteArray = ByteArray(GCM_SALT_BYTES).also { secureRandom.nextBytes(it) },
        nonce12: ByteArray = ByteArray(GCM_NONCE_BYTES).also { secureRandom.nextBytes(it) }
    ): SealWelcomeEnvelopeResult {
        val canonical = validateWelcomeEnvelopePayloadV1(payload)
        val aadUtf8 = buildWelcomeEnvelopeAadV1(inviteId, canonical.deviceTier, canonical.role)
        val derived = deriveWelcomeEnvelopeKeys(code16, inviteId)
        return derived.use {
            val env = encryptGcmV2Envelope(
                plaintextUtf8 = serializeWelcomeEnvelopePayloadV1(canonical),
                masterKey32 = it.encKey,
                aadUtf8 = aadUtf8,
                bucketSize = BUCKET_SIZE_CATALOG,
                salt16 = salt16,
                nonce12 = nonce12
            )
            SealWelcomeEnvelopeResult(
                envelopeB64u = env,
                aadUtf8 = aadUtf8,
                claimTokenHashB64u = it.claimTokenHashB64u
            )
        }
    }

    fun openWelcomeEnvelopeV1(
        envelopeB64u: String,
        code16: String,
        inviteId: String,
        expectedDeviceTier: String,
        expectedRole: String = "vip"
    ): WelcomeEnvelopePayloadV1 {
        val aadUtf8 = buildWelcomeEnvelopeAadV1(inviteId, expectedDeviceTier, expectedRole)
        val derived = deriveWelcomeEnvelopeKeys(code16, inviteId)
        return derived.use {
            val jsonStr = decryptGcmV2Envelope(
                envelopeB64u = envelopeB64u,
                masterKey32 = it.encKey,
                aadUtf8 = aadUtf8,
                bucketSize = BUCKET_SIZE_CATALOG,
                maxInflateBytes = 64 * 1024
            )
            val validated = parseWelcomeEnvelopePayloadV1Json(jsonStr)
            if (validated.deviceTier != expectedDeviceTier) {
                throw SecurityException("WELCOME_DEVICE_TIER_MISMATCH")
            }
            if (validated.role != expectedRole) {
                throw SecurityException("WELCOME_ROLE_MISMATCH")
            }
            validated
        }
    }

    // --- VIP Club Card V1 ---

    class ParsedClubCardV1(
        val cardId: String,
        val mode: String, // "secret256" | "code16"
        val secret32: ByteArray? = null,
        val secretB64u: String? = null,
        val code16Normalized: String? = null,
        val code16Formatted: String? = null,
        val payloadString: String
    ) : AutoCloseable {
        override fun close() {
            secret32?.let { Arrays.fill(it, 0.toByte()) }
        }
        override fun toString(): String = "ParsedClubCardV1[cardId=$cardId,mode=$mode,REDACTED]"
    }

    fun buildClubCardEnvelopeAadV1(
        cardId: String,
        deviceTier: String,
        role: String = "vip"
    ): String {
        requireValidContractId(cardId, "card_id")
        if (deviceTier != "leaf" && deviceTier != "trusted") {
            throw IllegalArgumentException("CLUBCARD_INVALID_DEVICE_TIER")
        }
        if (role != "vip") {
            throw IllegalArgumentException("CLUBCARD_INVALID_ROLE")
        }
        return "TP_CLUBCARD_AAD_V1:$cardId:$deviceTier:$role"
    }

    fun deriveClubCardKeysV1(parsed: ParsedClubCardV1): WelcomeEnvelopeKeyMaterial {
        requireValidContractId(parsed.cardId, "card_id")
        val salt = "TP_CLUBCARD_V1:${parsed.cardId}".toByteArray(Charsets.UTF_8)
        var masterKey: ByteArray? = null
        var ownMaster = false
        var encKey: ByteArray? = null
        var claimToken: ByteArray? = null
        var claimTokenHash: ByteArray? = null
        var succeeded = false
        try {
            if (parsed.mode == "secret256") {
                val sec = parsed.secret32 ?: throw IllegalArgumentException("CLUBCARD_SECRET_MISSING")
                if (sec.size != RAW_KEY_BYTES || constantTimeEquals(sec, ZERO_32)) {
                    throw SecurityException("ALL_ZERO_KEY:clubcard_secret")
                }
                masterKey = sec
            } else {
                val norm = normalizeVipInviteCode16(
                    parsed.code16Normalized ?: parsed.code16Formatted ?: throw IllegalArgumentException("CLUBCARD_CODE_MISSING")
                )
                val codeBytes = norm.toByteArray(Charsets.UTF_8)
                try {
                    masterKey = pbkdf2HmacSha256(codeBytes, salt, WELCOME_PBKDF2_ITERATIONS, RAW_KEY_BYTES)
                    ownMaster = true
                } finally {
                    Arrays.fill(codeBytes, 0.toByte())
                }
            }
            encKey = hkdfSha256(masterKey, salt, "TP_CLUBCARD_ENC_V1".toByteArray(Charsets.UTF_8), RAW_KEY_BYTES)
            claimToken = hkdfSha256(masterKey, salt, "TP_CLUBCARD_CLAIM_V1".toByteArray(Charsets.UTF_8), RAW_KEY_BYTES)
            claimTokenHash = sha256(claimToken)
            val mat = WelcomeEnvelopeKeyMaterial(
                encKey = encKey,
                claimToken = claimToken,
                claimTokenB64u = encodeBase64Url(claimToken),
                claimTokenHash = claimTokenHash,
                claimTokenHashB64u = encodeBase64Url(claimTokenHash)
            )
            succeeded = true
            return mat
        } finally {
            if (ownMaster) masterKey?.let { Arrays.fill(it, 0.toByte()) }
            if (!succeeded) {
                encKey?.let { Arrays.fill(it, 0.toByte()) }
                claimToken?.let { Arrays.fill(it, 0.toByte()) }
                claimTokenHash?.let { Arrays.fill(it, 0.toByte()) }
            }
        }
    }

    private val CLUB_CARD_PREFIX_REGEX = Regex("TPCARD1:([a-zA-Z0-9_-]{1,64})\\.([A-Za-z0-9_\\s\\u2010-\\u2015\\u2212-]+)")
    private val BARE_PAIR_TOKEN_REGEX = Regex("\\A([a-zA-Z0-9_-]{1,64})\\.([A-Za-z0-9_\\s\\u2010-\\u2015\\u2212-]+)\\z")

    fun parseClubCardPayloadV1(rawInput: String): ParsedClubCardV1 {
        var clean = rawInput.trim()
        if (clean.isEmpty()) throw IllegalArgumentException("CLUBCARD_EMPTY")
        val hashIdx = clean.indexOf('#')
        if (hashIdx >= 0) {
            val frag = clean.substring(hashIdx + 1)
            val extracted = extractFragmentParam(frag, "card") ?: extractFragmentParam(frag, "inv")
            if (!extracted.isNullOrBlank()) {
                clean = extracted.trim()
            }
        }
        val match = CLUB_CARD_PREFIX_REGEX.find(clean) ?: BARE_PAIR_TOKEN_REGEX.find(clean)
            ?: throw IllegalArgumentException("CLUBCARD_FORMAT_INVALID")
        val cardId = match.groupValues[1]
        requireValidContractId(cardId, "card_id")
        val rawToken = match.groupValues[2].trim()

        if (rawToken.length == RAW_KEY_B64U_LENGTH && RAW_KEY_B64U_REGEX.matches(rawToken)) {
            val secret32 = decodeNonZeroKey32B64u(rawToken, "clubcard_secret")
            return ParsedClubCardV1(
                cardId = cardId,
                mode = "secret256",
                secret32 = secret32,
                secretB64u = rawToken,
                payloadString = "TPCARD1:$cardId.$rawToken"
            )
        }
        val norm = normalizeVipInviteCode16(rawToken)
        val formatted = formatVipInviteCode16(norm)
        return ParsedClubCardV1(
            cardId = cardId,
            mode = "code16",
            code16Normalized = norm,
            code16Formatted = formatted,
            payloadString = "TPCARD1:$cardId.$formatted"
        )
    }

    fun sealClubCardEnvelopeV1(
        card: ParsedClubCardV1,
        payload: WelcomeEnvelopePayloadV1,
        salt16: ByteArray = ByteArray(GCM_SALT_BYTES).also { secureRandom.nextBytes(it) },
        nonce12: ByteArray = ByteArray(GCM_NONCE_BYTES).also { secureRandom.nextBytes(it) }
    ): SealWelcomeEnvelopeResult {
        val canonical = validateWelcomeEnvelopePayloadV1(payload)
        val aadUtf8 = buildClubCardEnvelopeAadV1(card.cardId, canonical.deviceTier, canonical.role)
        val derived = deriveClubCardKeysV1(card)
        return derived.use {
            val env = encryptGcmV2Envelope(
                plaintextUtf8 = serializeWelcomeEnvelopePayloadV1(canonical),
                masterKey32 = it.encKey,
                aadUtf8 = aadUtf8,
                bucketSize = BUCKET_SIZE_CATALOG,
                salt16 = salt16,
                nonce12 = nonce12
            )
            SealWelcomeEnvelopeResult(
                envelopeB64u = env,
                aadUtf8 = aadUtf8,
                claimTokenHashB64u = it.claimTokenHashB64u
            )
        }
    }

    fun openClubCardEnvelopeV1(
        envelopeB64u: String,
        card: ParsedClubCardV1,
        expectedDeviceTier: String,
        expectedRole: String = "vip"
    ): WelcomeEnvelopePayloadV1 {
        val aadUtf8 = buildClubCardEnvelopeAadV1(card.cardId, expectedDeviceTier, expectedRole)
        val derived = deriveClubCardKeysV1(card)
        return derived.use {
            val jsonStr = decryptGcmV2Envelope(
                envelopeB64u = envelopeB64u,
                masterKey32 = it.encKey,
                aadUtf8 = aadUtf8,
                bucketSize = BUCKET_SIZE_CATALOG,
                maxInflateBytes = 64 * 1024
            )
            val validated = parseWelcomeEnvelopePayloadV1Json(jsonStr)
            if (validated.deviceTier != expectedDeviceTier) {
                throw SecurityException("CLUBCARD_DEVICE_TIER_MISMATCH")
            }
            if (validated.role != expectedRole) {
                throw SecurityException("CLUBCARD_ROLE_MISMATCH")
            }
            validated
        }
    }

    // --- Magic Link Fragment Parser (#inv=<id>.<code16> / #card=<id>.<secret>) ---

    class PendingMagicLink(
        val kind: String, // "invite" | "club_card"
        val id: String,
        val secret: String,
        val originHint: String? = null
    ) {
        override fun toString(): String = "PendingMagicLink[kind=$kind,id=$id,REDACTED]"
    }

    private fun extractFragmentParam(fragment: String, key: String): String? {
        val clean = fragment.removePrefix("#")
        for (pair in clean.split('&')) {
            val eq = pair.indexOf('=')
            if (eq <= 0) continue
            val k = pair.substring(0, eq).trim()
            if (k == key) {
                val v = pair.substring(eq + 1).trim()
                if (v.isNotEmpty()) return decodeUrlPercent(v)
            }
        }
        return null
    }

    private fun decodeUrlPercent(s: String): String {
        val out = ByteArrayOutputStream(s.length)
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            if (ch == '%' && i + 2 < s.length) {
                val hi = asciiHexNibble(s[i + 1])
                val lo = asciiHexNibble(s[i + 2])
                if (hi >= 0 && lo >= 0) {
                    out.write((hi shl 4) or lo)
                    i += 3
                    continue
                }
            } else if (ch == '+') {
                out.write(' '.code)
                i++
                continue
            }
            val bytes = ch.toString().toByteArray(Charsets.UTF_8)
            out.write(bytes)
            i++
        }
        return decodeUtf8Strict(out.toByteArray())
    }

    fun stripInvisibleKeyChars(raw: String?): String {
        if (raw.isNullOrEmpty()) return ""
        return raw
            .replace(Regex("""[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]"""), "")
            .replace('\u00A0', ' ')
    }

    fun parseMagicLinkFragment(rawUrlOrFragment: String?): PendingMagicLink? {
        if (rawUrlOrFragment.isNullOrBlank()) return null
        val trimmed = stripInvisibleKeyChars(rawUrlOrFragment).trim()
        // Extract URL/fragment token cleanly even when embedded inside a pasted chat message
        val urlTokenMatch = Regex("""https?://[^\s]+#(?:inv|card)=[^\s]+""", RegexOption.IGNORE_CASE).find(trimmed)
        val fragTokenMatch = Regex("""#?(?:inv|card)=[^\s]+""", RegexOption.IGNORE_CASE).find(trimmed)
        val candidate = (urlTokenMatch?.value ?: fragTokenMatch?.value ?: trimmed.lineSequence().firstOrNull().orEmpty()).trim()
        if (candidate.isBlank()) return null

        val originHint = try {
            val hashIdx = candidate.indexOf('#')
            val base = if (hashIdx >= 0) candidate.substring(0, hashIdx) else candidate
            if (base.startsWith("https://", ignoreCase = true)) {
                val u = URI(base)
                if (!u.host.isNullOrBlank()) {
                    val portPart = if (u.port != -1 && u.port != 443) ":${u.port}" else ""
                    "https://${u.host.lowercase()}$portPart"
                } else null
            } else null
        } catch (_: Exception) {
            null
        }
        val frag = when {
            candidate.contains('#') -> candidate.substringAfter('#').split(Regex("""\s+"""), limit = 2)[0]
            candidate.startsWith("inv=", ignoreCase = true) || candidate.startsWith("card=", ignoreCase = true) ->
                candidate.split(Regex("""\s+"""), limit = 2)[0]
            else -> return null
        }
        val cardVal = extractFragmentParam(frag, "card")
        if (!cardVal.isNullOrBlank()) {
            return try {
                val parsed = parseClubCardPayloadV1(cardVal)
                val sec = parsed.secretB64u ?: parsed.code16Formatted ?: return null
                parsed.close()
                PendingMagicLink(kind = "club_card", id = parsed.cardId, secret = sec, originHint = originHint)
            } catch (_: Exception) {
                null
            }
        }
        val invVal = extractFragmentParam(frag, "inv")
        if (!invVal.isNullOrBlank()) {
            if (invVal.startsWith("TPCARD1:", ignoreCase = true)) {
                return try {
                    val parsed = parseClubCardPayloadV1(invVal)
                    val sec = parsed.secretB64u ?: parsed.code16Formatted ?: return null
                    parsed.close()
                    PendingMagicLink(kind = "club_card", id = parsed.cardId, secret = sec, originHint = originHint)
                } catch (_: Exception) {
                    null
                }
            }
            val dotIdx = invVal.indexOf('.')
            if (dotIdx > 0 && dotIdx < invVal.length - 1) {
                val inviteId = invVal.substring(0, dotIdx).trim()
                val rawCode = invVal.substring(dotIdx + 1).trim()
                return try {
                    requireValidContractId(inviteId, "invite_id")
                    val formatted = formatVipInviteCode16(rawCode)
                    PendingMagicLink(kind = "invite", id = inviteId, secret = formatted, originHint = originHint)
                } catch (_: Exception) {
                    null
                }
            }
        }
        return null
    }

    // --- Live-Pairing Welcome Wrap / Unwrap (6-Digit + SAS-3 E2EE TV Pairing) ---

    /**
     * Wraps a `WelcomeEnvelopePayloadV1` for a Live-Pairing device using ephemeral X25519 + HKDF-SHA256 + AES-256-GCM:
     * `[0x02(1)] || ephPub(32) || salt16(16) || nonce12(12) || kcommit16(16) || ctWithTag`
     */
    fun wrapLivePairingWelcomeEnvelope(
        payload: WelcomeEnvelopePayloadV1,
        recipientX25519PubB64u: String,
        ticketCode: String,
        deviceId: String
    ): String {
        val canonical = validateWelcomeEnvelopePayloadV1(payload)
        val cleanTicket = ticketCode.trim()
        require(cleanTicket.length in 6..16) { "LIVE_PAIRING_TICKET_INVALID" }
        requireValidContractId(deviceId, "device_id")
        val recipientPub = decodeX25519PublicKey32(recipientX25519PubB64u, "recipient_x25519_pub")
        val ephPriv = X25519.generatePrivateKey()
        val ephPub = deriveX25519PublicKeyRaw(ephPriv)
        val salt16 = ByteArray(GCM_SALT_BYTES).also { secureRandom.nextBytes(it) }
        val nonce12 = ByteArray(GCM_NONCE_BYTES).also { secureRandom.nextBytes(it) }
        var shared: ByteArray? = null
        var derived: ByteArray? = null
        var encKey: ByteArray? = null
        var plainBytes: ByteArray? = null
        var padded: ByteArray? = null
        try {
            shared = computeX25519SharedSecretStrict(ephPriv, recipientPub)
            val info = "teleport:v1:live-welcome:$cleanTicket:$deviceId"
            derived = hkdfSha256(shared, salt16, info.toByteArray(Charsets.UTF_8), 48)
            encKey = derived.copyOfRange(0, 32)
            val kcommit = derived.copyOfRange(32, 48)
            plainBytes = serializeWelcomeEnvelopePayloadV1(canonical).toByteArray(Charsets.UTF_8)
            padded = packBucketPaddedDeflate(plainBytes, BUCKET_SIZE_CATALOG)
            val ctWithTag = encryptGcmV2Raw(encKey, nonce12, info, padded)
            val out = ByteArray(1 + 32 + 16 + 12 + 16 + ctWithTag.size)
            out[0] = ENVELOPE_VERSION_V2
            System.arraycopy(ephPub, 0, out, 1, 32)
            System.arraycopy(salt16, 0, out, 33, 16)
            System.arraycopy(nonce12, 0, out, 49, 12)
            System.arraycopy(kcommit, 0, out, 61, 16)
            System.arraycopy(ctWithTag, 0, out, 77, ctWithTag.size)
            return encodeBase64Url(out)
        } finally {
            Arrays.fill(ephPriv, 0.toByte())
            shared?.let { Arrays.fill(it, 0.toByte()) }
            derived?.let { Arrays.fill(it, 0.toByte()) }
            encKey?.let { Arrays.fill(it, 0.toByte()) }
            plainBytes?.let { Arrays.fill(it, 0.toByte()) }
            padded?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    /**
     * Unwraps a Live-Pairing `wrapped_welcome_b64u` envelope delivered by `/api/v1/live-pairing/poll`.
     * Enforces canonical X25519 (RFC 7748 §6.1), kcommit equality, AES-256-GCM AAD, and strict Leaf `user_psk` isolation.
     */
    fun unwrapLivePairingWelcomeEnvelope(
        wrappedB64u: String,
        recipientX25519Priv32: ByteArray,
        ticketCode: String,
        deviceId: String,
        expectedDeviceTier: String? = null
    ): WelcomeEnvelopePayloadV1 {
        require(recipientX25519Priv32.size == RAW_KEY_BYTES) { "Invalid X25519 private key length" }
        val cleanTicket = ticketCode.trim()
        require(cleanTicket.length in 6..16) { "LIVE_PAIRING_TICKET_INVALID" }
        requireValidContractId(deviceId, "device_id")

        val raw = decodeBase64Url(wrappedB64u)
        val headerLen = 1 + 32 + 16 + 12 + 16 // 77 bytes
        if (raw.size < headerLen + GCM_TAG_BYTES) {
            throw SecurityException("LIVE_PAIRING_ENVELOPE_TOO_SHORT")
        }
        if (raw[0] != ENVELOPE_VERSION_V2) {
            throw SecurityException("LIVE_PAIRING_UNEXPECTED_VERSION:${raw[0]}")
        }
        val ephPub = raw.copyOfRange(1, 33)
        assertCanonicalX25519PublicKey32(ephPub, "live_pairing_eph_pub")
        val salt16 = raw.copyOfRange(33, 49)
        val nonce12 = raw.copyOfRange(49, 61)
        val envKcommit = raw.copyOfRange(61, 77)
        val ctWithTag = raw.copyOfRange(77, raw.size)

        var shared: ByteArray? = null
        var derived: ByteArray? = null
        var encKey: ByteArray? = null
        var plainBytes: ByteArray? = null
        var inflated: ByteArray? = null
        try {
            shared = computeX25519SharedSecretStrict(recipientX25519Priv32, ephPub)
            val info = "teleport:v1:live-welcome:$cleanTicket:$deviceId"
            derived = hkdfSha256(shared, salt16, info.toByteArray(Charsets.UTF_8), 48)
            encKey = derived.copyOfRange(0, 32)
            val expectedKcommit = derived.copyOfRange(32, 48)
            if (!constantTimeEquals(envKcommit, expectedKcommit)) {
                throw SecurityException("LIVE_PAIRING_KCOMMIT_MISMATCH")
            }
            plainBytes = decryptGcmV2Raw(encKey, nonce12, info, ctWithTag)
            val jsonStr = if (plainBytes.size >= BUCKET_SIZE_CATALOG && plainBytes.size % BUCKET_SIZE_CATALOG == 0) {
                try {
                    inflated = unpackBucketPaddedDeflate(plainBytes, BUCKET_SIZE_CATALOG, 64 * 1024)
                    decodeUtf8Strict(inflated)
                } catch (_: Exception) {
                    decodeUtf8Strict(plainBytes)
                }
            } else {
                decodeUtf8Strict(plainBytes)
            }
            val validated = parseWelcomeEnvelopePayloadV1Json(jsonStr)
            if (expectedDeviceTier != null && validated.deviceTier != expectedDeviceTier) {
                throw SecurityException("LIVE_PAIRING_DEVICE_TIER_MISMATCH")
            }
            return validated
        } finally {
            shared?.let { Arrays.fill(it, 0.toByte()) }
            derived?.let { Arrays.fill(it, 0.toByte()) }
            encKey?.let { Arrays.fill(it, 0.toByte()) }
            plainBytes?.let { Arrays.fill(it, 0.toByte()) }
            inflated?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    // --- 0-Worker-R2 Snapshot Paths & Signed Manifest Verification (CONTRACT.md §9) ---

    data class R2SnapshotPaths(
        val manifestPath: String,
        val chunkPrefix: String,
        val manifestHashHex: String,
        val chunkPrefixHashHex: String
    )

    data class R2SnapshotChunkEntry(
        val file: String,
        val sha256B64u: String,
        val bytes: Long,
        val count: Int
    )

    data class R2SnapshotManifestUnsigned(
        val schema: Int = 1,
        val snapshotRev: Long,
        val keyVersion: Int,
        val chunkPrefix: String,
        val dbEpochId: String? = null,
        val totalItems: Int? = null,
        val createdAtMs: Long? = null,
        val chunks: List<R2SnapshotChunkEntry>
    )

    data class R2SnapshotManifestSigned(
        val schema: Int = 1,
        val snapshotRev: Long,
        val keyVersion: Int,
        val chunkPrefix: String,
        val dbEpochId: String? = null,
        val totalItems: Int? = null,
        val createdAtMs: Long? = null,
        val chunks: List<R2SnapshotChunkEntry>,
        val adminSigB64u: String
    ) {
        fun toUnsigned(): R2SnapshotManifestUnsigned = R2SnapshotManifestUnsigned(
            schema = schema,
            snapshotRev = snapshotRev,
            keyVersion = keyVersion,
            chunkPrefix = chunkPrefix,
            dbEpochId = dbEpochId,
            totalItems = totalItems,
            createdAtMs = createdAtMs,
            chunks = chunks
        )
    }

    fun deriveR2SnapshotPaths(appKey32: ByteArray, snapshotRev: Long): R2SnapshotPaths {
        if (appKey32.size != RAW_KEY_BYTES || constantTimeEquals(appKey32, ZERO_32)) {
            throw SecurityException("ALL_ZERO_KEY:r2_snapshot_app_key")
        }
        require(snapshotRev >= 0L) { "R2_SNAPSHOT_INVALID_REV" }
        val salt = R2_SNAP_HKDF_SALT.toByteArray(Charsets.UTF_8)
        val manifestHashBytes = hkdfSha256(appKey32, salt, "manifest".toByteArray(Charsets.UTF_8), 16)
        val chunkHashBytes = hkdfSha256(appKey32, salt, "chunks:$snapshotRev".toByteArray(Charsets.UTF_8), 16)
        val manifestHashHex = bytesToHex(manifestHashBytes)
        val chunkPrefixHashHex = bytesToHex(chunkHashBytes)
        return R2SnapshotPaths(
            manifestPath = "m/$manifestHashHex/tp-snap-manifest.json",
            chunkPrefix = "s/$chunkPrefixHashHex/",
            manifestHashHex = manifestHashHex,
            chunkPrefixHashHex = chunkPrefixHashHex
        )
    }

    private fun writeLengthPrefixedUtf8Field(out: ByteArrayOutputStream, value: String) {
        val bytes = value.toByteArray(Charsets.UTF_8)
        val len = bytes.size
        out.write((len ushr 24) and 0xFF)
        out.write((len ushr 16) and 0xFF)
        out.write((len ushr 8) and 0xFF)
        out.write(len and 0xFF)
        out.write(bytes)
    }

    fun validateR2SnapshotManifestUnsigned(manifest: R2SnapshotManifestUnsigned): R2SnapshotManifestUnsigned {
        if (manifest.schema != 1) throw SecurityException("R2_MANIFEST_UNSUPPORTED_SCHEMA")
        if (manifest.snapshotRev < 1L) throw SecurityException("R2_MANIFEST_INVALID_SNAPSHOT_REV")
        if (manifest.keyVersion < 1) throw SecurityException("R2_MANIFEST_INVALID_KEY_VERSION")
        if (!R2_SNAP_CHUNK_PREFIX_REGEX.matches(manifest.chunkPrefix)) {
            throw SecurityException("R2_MANIFEST_INVALID_CHUNK_PREFIX")
        }
        manifest.dbEpochId?.let { epoch ->
            if (epoch.length > 128 || CONTROL_CHARS_REGEX.containsMatchIn(epoch)) {
                throw SecurityException("R2_MANIFEST_INVALID_DB_EPOCH_ID")
            }
        }
        manifest.totalItems?.let { ti ->
            if (ti < 0) throw SecurityException("R2_MANIFEST_INVALID_TOTAL_ITEMS")
        }
        manifest.createdAtMs?.let { ca ->
            if (ca < 0L) throw SecurityException("R2_MANIFEST_INVALID_CREATED_AT")
        }
        if (manifest.chunks.isEmpty() || manifest.chunks.size > R2_SNAP_MAX_CHUNKS) {
            throw SecurityException("R2_MANIFEST_INVALID_CHUNKS")
        }
        val seenFiles = HashSet<String>(manifest.chunks.size)
        for (ch in manifest.chunks) {
            if (
                !R2_SNAP_CHUNK_FILE_REGEX.matches(ch.file) ||
                !seenFiles.add(ch.file) ||
                !R2_SNAP_SHA256_B64U_REGEX.matches(ch.sha256B64u) ||
                ch.bytes <= 0L ||
                ch.count < 0
            ) {
                throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            }
        }
        return manifest
    }

    fun buildR2SnapshotManifestSigningBytes(manifest: R2SnapshotManifestUnsigned): ByteArray {
        val c = validateR2SnapshotManifestUnsigned(manifest)
        val out = ByteArrayOutputStream(512)
        out.write(R2_SNAP_MANIFEST_SIG_PREFIX.toByteArray(Charsets.UTF_8))
        writeLengthPrefixedUtf8Field(out, c.schema.toString())
        writeLengthPrefixedUtf8Field(out, c.snapshotRev.toString())
        writeLengthPrefixedUtf8Field(out, c.keyVersion.toString())
        writeLengthPrefixedUtf8Field(out, c.chunkPrefix)
        writeLengthPrefixedUtf8Field(out, c.dbEpochId ?: "")
        writeLengthPrefixedUtf8Field(out, c.totalItems?.toString() ?: "")
        writeLengthPrefixedUtf8Field(out, c.createdAtMs?.toString() ?: "")
        writeLengthPrefixedUtf8Field(out, c.chunks.size.toString())
        for (ch in c.chunks) {
            writeLengthPrefixedUtf8Field(out, ch.file)
            writeLengthPrefixedUtf8Field(out, ch.sha256B64u)
            writeLengthPrefixedUtf8Field(out, ch.bytes.toString())
            writeLengthPrefixedUtf8Field(out, ch.count.toString())
        }
        return out.toByteArray()
    }

    fun signR2SnapshotManifest(
        manifest: R2SnapshotManifestUnsigned,
        adminEd25519Seed32: ByteArray
    ): R2SnapshotManifestSigned {
        val c = validateR2SnapshotManifestUnsigned(manifest)
        val msgBytes = buildR2SnapshotManifestSigningBytes(c)
        val sig64 = ed25519SignRaw(adminEd25519Seed32, msgBytes)
        return R2SnapshotManifestSigned(
            schema = c.schema,
            snapshotRev = c.snapshotRev,
            keyVersion = c.keyVersion,
            chunkPrefix = c.chunkPrefix,
            dbEpochId = c.dbEpochId,
            totalItems = c.totalItems,
            createdAtMs = c.createdAtMs,
            chunks = c.chunks,
            adminSigB64u = encodeBase64Url(sig64)
        )
    }

    fun verifyR2SnapshotManifest(
        manifest: R2SnapshotManifestSigned,
        adminEd25519PubkeyB64u: String
    ): Boolean {
        val sigB64u = manifest.adminSigB64u.trim()
        if (!ED25519_SIG_B64U_REGEX.matches(sigB64u)) return false
        val sig64 = try {
            decodeBase64Url(sigB64u)
        } catch (_: Exception) {
            return false
        }
        if (sig64.size != 64) return false
        val msgBytes = try {
            buildR2SnapshotManifestSigningBytes(manifest.toUnsigned())
        } catch (_: Exception) {
            return false
        }
        return ed25519VerifyRaw(adminEd25519PubkeyB64u, sig64, msgBytes)
    }

    fun parseR2SnapshotManifestJson(jsonStr: String): R2SnapshotManifestSigned {
        val obj = try {
            MiniJsonParser(jsonStr).parseRootObject()
        } catch (e: Exception) {
            throw SecurityException("R2_MANIFEST_INVALID_JSON", e)
        }
        val schema = (obj["schema"] as? Number)?.toInt() ?: 1
        val snapshotRev = (obj["snapshot_rev"] as? Number)?.toLong()
            ?: throw SecurityException("R2_MANIFEST_INVALID_SNAPSHOT_REV")
        val keyVersion = (obj["key_version"] as? Number)?.toInt()
            ?: throw SecurityException("R2_MANIFEST_INVALID_KEY_VERSION")
        val chunkPrefix = (obj["chunk_prefix"] as? String)
            ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_PREFIX")
        val dbEpochId = if (obj.containsKey("db_epoch_id") && obj["db_epoch_id"] != null) {
            (obj["db_epoch_id"] as? String) ?: throw SecurityException("R2_MANIFEST_INVALID_DB_EPOCH_ID")
        } else null
        val totalItems = if (obj.containsKey("total_items") && obj["total_items"] != null) {
            (obj["total_items"] as? Number)?.toInt() ?: throw SecurityException("R2_MANIFEST_INVALID_TOTAL_ITEMS")
        } else null
        val createdAtMs = if (obj.containsKey("created_at_ms") && obj["created_at_ms"] != null) {
            (obj["created_at_ms"] as? Number)?.toLong() ?: throw SecurityException("R2_MANIFEST_INVALID_CREATED_AT")
        } else null
        val adminSigB64u = (obj["admin_sig_b64u"] as? String)
            ?: throw SecurityException("R2_MANIFEST_MISSING_SIG")
        val rawChunks = (obj["chunks"] as? List<*>)
            ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNKS")
        val chunks = ArrayList<R2SnapshotChunkEntry>(rawChunks.size)
        for (item in rawChunks) {
            @Suppress("UNCHECKED_CAST")
            val chObj = (item as? Map<String, Any?>)
                ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            val file = (chObj["file"] as? String) ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            val sha = (chObj["sha256_b64u"] as? String) ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            val bytes = (chObj["bytes"] as? Number)?.toLong() ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            val count = (chObj["count"] as? Number)?.toInt() ?: throw SecurityException("R2_MANIFEST_INVALID_CHUNK_ENTRY")
            chunks.add(R2SnapshotChunkEntry(file = file, sha256B64u = sha, bytes = bytes, count = count))
        }
        val unsigned = validateR2SnapshotManifestUnsigned(
            R2SnapshotManifestUnsigned(
                schema = schema,
                snapshotRev = snapshotRev,
                keyVersion = keyVersion,
                chunkPrefix = chunkPrefix,
                dbEpochId = dbEpochId,
                totalItems = totalItems,
                createdAtMs = createdAtMs,
                chunks = chunks
            )
        )
        return R2SnapshotManifestSigned(
            schema = unsigned.schema,
            snapshotRev = unsigned.snapshotRev,
            keyVersion = unsigned.keyVersion,
            chunkPrefix = unsigned.chunkPrefix,
            dbEpochId = unsigned.dbEpochId,
            totalItems = unsigned.totalItems,
            createdAtMs = unsigned.createdAtMs,
            chunks = unsigned.chunks,
            adminSigB64u = adminSigB64u
        )
    }
}


