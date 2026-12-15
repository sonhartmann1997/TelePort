package com.teleport.app

import org.bouncycastle.math.ec.rfc7748.X25519
import org.bouncycastle.math.ec.rfc8032.Ed25519
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Arrays
import java.util.zip.Deflater
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Teleport V1 – Canonical Cryptography Implementation (100% Byte-compatible with docs/CONTRACT.md).
 *
 * Uses BouncyCastle low-level RFC 7748 (X25519) & RFC 8032 (Ed25519) primitives so that
 * Fire OS 6 (Android 7.1 / API 25) and Fire OS 7 (Android 9 / API 28) never fail with
 * NoSuchAlgorithmException on KeyPairGenerator.getInstance("X25519" / "Ed25519").
 */
object TeleportCrypto {

    const val ENVELOPE_VERSION_V1: Byte = 0x01
    const val GCM_SALT_BYTES = 16
    const val GCM_IV_BYTES = 12
    const val GCM_TAG_BITS = 128
    const val GCM_TAG_BYTES = 16
    const val GCM_PADDING_BLOCK_BYTES = 256
    const val MAX_INFLATE_BYTES = 16 * 1024 * 1024 // 16 MB safety guard
    const val KEY_BYTES_256 = 32
    const val CTR_BLOCK_BYTES = 16
    const val SAS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    const val SAS_LENGTH = 5
    const val KEY_SLOT_USER = "user"

    private val TWO_POW_128: BigInteger = BigInteger.ONE.shiftLeft(128)
    private val secureRandom = SecureRandom()

    data class KeyPairBytes(
        val privateKey: ByteArray,
        val publicKey: ByteArray
    ) {
        val publicKeyB64u: String get() = encodeBase64Url(publicKey)
    }

    data class StreamKeyIv(
        val streamKey: ByteArray,
        val streamIv: ByteArray
    ) {
        val streamKeyB64u: String get() = encodeBase64Url(streamKey)
        val streamIvB64u: String get() = encodeBase64Url(streamIv)
    }

    data class CtrSeekParams(
        val requestedOffset: Long,
        val alignedOffset: Long,
        val blockIndex: Long,
        val intraBlockSkip: Int,
        val counterBlock: ByteArray
    )

    // =========================================================================
    // 1. Canonical AAD Builders & Canonical Ed25519 Signing Strings (§4.1, §5.1)
    // =========================================================================

    private val SAFE_AAD_TOKEN_REGEX = Regex("^[A-Za-z0-9_-]+$")

    private fun requireSafeAadToken(value: String, label: String, maxLen: Int = 64) {
        require(value.isNotEmpty() && value.length <= maxLen && SAFE_AAD_TOKEN_REGEX.matches(value)) {
            "$label contains disallowed characters or invalid length for canonical AAD/binding"
        }
    }

    fun buildMediaCatalogAad(mediaId: String, keyVersion: Int): String {
        requireSafeAadToken(mediaId, "mediaId", 64)
        require(keyVersion >= 1) { "keyVersion must be >= 1" }
        return "v1|media_catalog|$mediaId|$keyVersion"
    }

    fun buildMediaSourcesAad(
        mediaId: String,
        season: Int = 0,
        episode: Int = 0,
        keyVersion: Int
    ): String {
        requireSafeAadToken(mediaId, "mediaId", 64)
        require(season >= 0 && episode >= 0) { "season and episode must be >= 0" }
        require(keyVersion >= 1) { "keyVersion must be >= 1" }
        return "v1|media_sources|$mediaId:$season:$episode|$keyVersion"
    }

    fun buildWatchProgressAad(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0,
        keyVersion: Int
    ): String {
        requireSafeAadToken(userHash, "userHash", 128)
        requireSafeAadToken(profileId, "profileId", 64)
        requireSafeAadToken(mediaId, "mediaId", 64)
        require(season >= 0 && episode >= 0) { "season and episode must be >= 0" }
        require(keyVersion >= 1) { "keyVersion must be >= 1" }
        return "v1|watch_progress|$userHash:$profileId:$mediaId:$season:$episode|$keyVersion"
    }

    fun buildWatchlistAad(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        keyVersion: Int
    ): String {
        requireSafeAadToken(userHash, "userHash", 128)
        requireSafeAadToken(profileId, "profileId", 64)
        requireSafeAadToken(mediaId, "mediaId", 64)
        require(keyVersion >= 1) { "keyVersion must be >= 1" }
        return "v1|watchlist|$userHash:$profileId:$mediaId|$keyVersion"
    }

    fun buildEncKeyBindPayload(deviceId: String, encPubKeyB64u: String): ByteArray {
        requireSafeAadToken(deviceId, "deviceId", 64)
        requireSafeAadToken(encPubKeyB64u, "encPubKeyB64u", 128)
        return "TP_ENC_BIND:$deviceId:$encPubKeyB64u".toByteArray(Charsets.UTF_8)
    }

    fun buildApkAuthChallengePayload(challengeToken: String): ByteArray {
        require(challengeToken.isNotBlank()) { "challengeToken must not be blank" }
        return "TELEPORT_V1_APK_AUTH:$challengeToken".toByteArray(Charsets.UTF_8)
    }

    fun buildAdminSignedRequestPayload(
        method: String,
        pathWithSearch: String,
        rawBodyBytes: ByteArray,
        timestampMs: Long,
        nonce: String
    ): ByteArray {
        val bodyHashHex = sha256Hex(rawBodyBytes)
        val canonical = listOf(
            method.trim().uppercase(),
            pathWithSearch,
            bodyHashHex,
            timestampMs.toString(),
            nonce
        ).joinToString("\n")
        return canonical.toByteArray(Charsets.UTF_8)
    }

    fun buildKeyWrapInfo(userHash: String, deviceId: String, keySlot: String): ByteArray {
        requireSafeAadToken(userHash, "userHash", 128)
        requireSafeAadToken(deviceId, "deviceId", 64)
        requireSafeAadToken(keySlot, "keySlot", 64)
        return "tp-v1-wrap|$userHash|$deviceId|$keySlot".toByteArray(Charsets.UTF_8)
    }

    fun buildSasInfo(deviceEncPubB64u: String, phoneEncPubB64u: String): ByteArray {
        requireSafeAadToken(deviceEncPubB64u, "deviceEncPubB64u", 128)
        requireSafeAadToken(phoneEncPubB64u, "phoneEncPubB64u", 128)
        return "tp-v1-sas-v1|$deviceEncPubB64u|$phoneEncPubB64u".toByteArray(Charsets.UTF_8)
    }

    // =========================================================================
    // 2. HKDF-SHA256 (RFC 5869) & SHA-256 Helpers
    // =========================================================================

    fun hkdfSha256(
        ikm: ByteArray,
        salt: ByteArray,
        info: ByteArray,
        length: Int
    ): ByteArray {
        require(length in 1..(255 * 32)) { "Invalid HKDF output length: $length" }
        val actualSalt = if (salt.isEmpty()) ByteArray(32) else salt
        val prk = hmacSha256(actualSalt, ikm)
        try {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            val result = ByteArray(length)
            var prev = ByteArray(0)
            var offset = 0
            var counter = 1
            while (offset < length) {
                mac.reset()
                if (prev.isNotEmpty()) {
                    mac.update(prev)
                }
                if (info.isNotEmpty()) {
                    mac.update(info)
                }
                mac.update(counter.toByte())
                prev = mac.doFinal()
                val copyLen = minOf(prev.size, length - offset)
                System.arraycopy(prev, 0, result, offset, copyLen)
                offset += copyLen
                counter++
            }
            Arrays.fill(prev, 0.toByte())
            return result
        } finally {
            Arrays.fill(prk, 0.toByte())
        }
    }

    fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    fun sha256(data: ByteArray): ByteArray {
        return MessageDigest.getInstance("SHA-256").digest(data)
    }

    fun sha256Hex(data: ByteArray): String {
        return bytesToHex(sha256(data))
    }

    // =========================================================================
    // 3. AES-256-GCM Envelope with Raw-Deflate & 256-Byte Zero Padding (§4.2)
    // =========================================================================

    fun deflateRaw(input: ByteArray): ByteArray {
        val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true) // nowrap = true (RFC 1951 raw)
        val buffer = ByteArray(4096)
        try {
            deflater.setInput(input)
            deflater.finish()
            val out = ByteArrayOutputStream(maxOf(64, input.size))
            while (!deflater.finished()) {
                val count = deflater.deflate(buffer)
                if (count > 0) {
                    out.write(buffer, 0, count)
                } else if (deflater.needsInput()) {
                    break
                }
            }
            return out.toByteArray()
        } finally {
            Arrays.fill(buffer, 0.toByte())
            deflater.end()
        }
    }

    fun inflateRaw(deflated: ByteArray, offset: Int = 0, length: Int = deflated.size - offset): ByteArray {
        require(offset >= 0 && length >= 0 && offset + length <= deflated.size) {
            "Invalid deflate slice bounds"
        }
        val inflater = Inflater(true) // nowrap = true (RFC 1951 raw)
        val buffer = ByteArray(4096)
        try {
            inflater.setInput(deflated, offset, length)
            val out = ByteArrayOutputStream(maxOf(128, length * 2))
            var totalBytes = 0
            while (!inflater.finished()) {
                val count = inflater.inflate(buffer)
                if (count > 0) {
                    totalBytes += count
                    if (totalBytes > MAX_INFLATE_BYTES) {
                        throw SecurityException("Inflated payload exceeds maximum allowed size ($MAX_INFLATE_BYTES bytes)")
                    }
                    out.write(buffer, 0, count)
                } else if (inflater.needsInput() || inflater.needsDictionary()) {
                    break
                }
            }
            if (!inflater.finished()) {
                throw IllegalArgumentException("Truncated or invalid raw-deflate stream")
            }
            return out.toByteArray()
        } finally {
            Arrays.fill(buffer, 0.toByte())
            inflater.end()
        }
    }

    /**
     * Builds the 256-byte-aligned plaintext frame:
     * `[uint32_be(deflateLen)][deflate-raw][0x00 padding to next multiple of 256]`
     */
    fun packDeflated256Block(utf8Plaintext: ByteArray): ByteArray {
        val deflated = deflateRaw(utf8Plaintext)
        try {
            val deflateLen = deflated.size
            val unpaddedLen = 4 + deflateLen
            val rem = unpaddedLen % GCM_PADDING_BLOCK_BYTES
            val paddedLen = if (rem == 0) unpaddedLen else unpaddedLen + (GCM_PADDING_BLOCK_BYTES - rem)
            val frame = ByteArray(paddedLen) // zero-initialized (0x00 padding)
            frame[0] = ((deflateLen ushr 24) and 0xFF).toByte()
            frame[1] = ((deflateLen ushr 16) and 0xFF).toByte()
            frame[2] = ((deflateLen ushr 8) and 0xFF).toByte()
            frame[3] = (deflateLen and 0xFF).toByte()
            System.arraycopy(deflated, 0, frame, 4, deflateLen)
            return frame
        } finally {
            Arrays.fill(deflated, 0.toByte())
        }
    }

    /**
     * Unpacks the 256-byte-aligned plaintext frame and raw-inflates the payload.
     */
    fun unpackDeflated256Block(paddedFrame: ByteArray): ByteArray {
        require(paddedFrame.size >= GCM_PADDING_BLOCK_BYTES && paddedFrame.size % GCM_PADDING_BLOCK_BYTES == 0) {
            "Invalid padded frame size: ${paddedFrame.size} (must be multiple of 256)"
        }
        val deflateLenLong =
            ((paddedFrame[0].toLong() and 0xFFL) shl 24) or
            ((paddedFrame[1].toLong() and 0xFFL) shl 16) or
            ((paddedFrame[2].toLong() and 0xFFL) shl 8) or
            (paddedFrame[3].toLong() and 0xFFL)
        require(deflateLenLong in 1L..(paddedFrame.size - 4).toLong()) {
            "Invalid deflateLen header in padded frame: $deflateLenLong (frame size ${paddedFrame.size})"
        }
        val deflateLen = deflateLenLong.toInt()
        for (i in (4 + deflateLen) until paddedFrame.size) {
            if (paddedFrame[i] != 0.toByte()) {
                throw SecurityException("Non-zero byte in 256B padding region at index $i")
            }
        }
        return inflateRaw(paddedFrame, 4, deflateLen)
    }

    /**
     * Encrypts UTF-8 string into canonical Teleport V1 AES-256-GCM Base64URL envelope:
     * `[0x01][16B salt][12B fresh random IV][ciphertext + 16B tag]`
     */
    fun encryptGcmEnvelope(
        plaintextUtf8: String,
        masterKey: ByteArray,
        aad: String,
        customSalt: ByteArray? = null,
        customIv: ByteArray? = null
    ): String {
        val plaintextBytes = plaintextUtf8.toByteArray(Charsets.UTF_8)
        return try {
            encryptGcmEnvelopeBytes(
                plaintextBytes = plaintextBytes,
                masterKey = masterKey,
                aad = aad,
                customSalt = customSalt,
                customIv = customIv
            )
        } finally {
            Arrays.fill(plaintextBytes, 0.toByte())
        }
    }

    fun encryptGcmEnvelopeBytes(
        plaintextBytes: ByteArray,
        masterKey: ByteArray,
        aad: String,
        customSalt: ByteArray? = null,
        customIv: ByteArray? = null
    ): String {
        require(masterKey.size == KEY_BYTES_256) { "masterKey must be 32 bytes" }
        val salt = customSalt ?: randomBytes(GCM_SALT_BYTES)
        val iv = customIv ?: randomBytes(GCM_IV_BYTES)
        require(salt.size == GCM_SALT_BYTES) { "salt must be 16 bytes" }
        require(iv.size == GCM_IV_BYTES) { "iv must be 12 bytes" }

        val aadBytes = aad.toByteArray(Charsets.UTF_8)
        val paddedFrame = packDeflated256Block(plaintextBytes)
        val subkey = hkdfSha256(ikm = masterKey, salt = salt, info = aadBytes, length = KEY_BYTES_256)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(subkey, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.updateAAD(aadBytes)
            val cipherWithTag = cipher.doFinal(paddedFrame)

            val envelope = ByteArray(1 + GCM_SALT_BYTES + GCM_IV_BYTES + cipherWithTag.size)
            envelope[0] = ENVELOPE_VERSION_V1
            System.arraycopy(salt, 0, envelope, 1, GCM_SALT_BYTES)
            System.arraycopy(iv, 0, envelope, 1 + GCM_SALT_BYTES, GCM_IV_BYTES)
            System.arraycopy(cipherWithTag, 0, envelope, 1 + GCM_SALT_BYTES + GCM_IV_BYTES, cipherWithTag.size)
            return encodeBase64Url(envelope)
        } finally {
            Arrays.fill(subkey, 0.toByte())
            Arrays.fill(paddedFrame, 0.toByte())
        }
    }

    fun decryptGcmEnvelope(
        envelopeB64u: String,
        masterKey: ByteArray,
        aad: String
    ): String {
        val bytes = decryptGcmEnvelopeBytes(envelopeB64u, masterKey, aad)
        return try {
            String(bytes, Charsets.UTF_8)
        } finally {
            Arrays.fill(bytes, 0.toByte())
        }
    }

    fun decryptGcmEnvelopeBytes(
        envelopeB64u: String,
        masterKey: ByteArray,
        aad: String
    ): ByteArray {
        require(masterKey.size == KEY_BYTES_256) { "masterKey must be 32 bytes" }
        val envelope = decodeBase64Url(envelopeB64u)
        val headerLen = 1 + GCM_SALT_BYTES + GCM_IV_BYTES
        require(envelope.size >= headerLen + GCM_PADDING_BLOCK_BYTES + GCM_TAG_BYTES) {
            "GCM envelope too short (${envelope.size} bytes)"
        }
        require(envelope[0] == ENVELOPE_VERSION_V1) {
            "Unsupported GCM envelope version: 0x${String.format("%02x", envelope[0])}"
        }

        val salt = envelope.copyOfRange(1, 1 + GCM_SALT_BYTES)
        val iv = envelope.copyOfRange(1 + GCM_SALT_BYTES, headerLen)
        val cipherWithTag = envelope.copyOfRange(headerLen, envelope.size)
        val aadBytes = aad.toByteArray(Charsets.UTF_8)

        val subkey = hkdfSha256(ikm = masterKey, salt = salt, info = aadBytes, length = KEY_BYTES_256)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(subkey, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.updateAAD(aadBytes)
            val paddedFrame = cipher.doFinal(cipherWithTag)
            try {
                return unpackDeflated256Block(paddedFrame)
            } finally {
                Arrays.fill(paddedFrame, 0.toByte())
            }
        } finally {
            Arrays.fill(subkey, 0.toByte())
        }
    }

    // =========================================================================
    // 4. BouncyCastle Low-Level Ed25519 & X25519 (Fire OS 6/7 Safe) (§5.1 - §5.3)
    // =========================================================================

    fun generateEd25519KeyPair(): KeyPairBytes {
        val priv = ByteArray(Ed25519.SECRET_KEY_SIZE)
        Ed25519.generatePrivateKey(secureRandom, priv)
        val pub = ByteArray(Ed25519.PUBLIC_KEY_SIZE)
        Ed25519.generatePublicKey(priv, 0, pub, 0)
        return KeyPairBytes(privateKey = priv, publicKey = pub)
    }

    fun deriveEd25519PublicKey(privateKey32: ByteArray): ByteArray {
        require(privateKey32.size == Ed25519.SECRET_KEY_SIZE) { "Ed25519 private key must be 32 bytes" }
        val pub = ByteArray(Ed25519.PUBLIC_KEY_SIZE)
        Ed25519.generatePublicKey(privateKey32, 0, pub, 0)
        return pub
    }

    fun signEd25519(privateKey32: ByteArray, message: ByteArray): ByteArray {
        require(privateKey32.size == Ed25519.SECRET_KEY_SIZE) { "Ed25519 private key must be 32 bytes" }
        val sig = ByteArray(Ed25519.SIGNATURE_SIZE)
        Ed25519.sign(privateKey32, 0, message, 0, message.size, sig, 0)
        return sig
    }

    fun signEd25519B64u(privateKey32: ByteArray, message: ByteArray): String {
        return encodeBase64Url(signEd25519(privateKey32, message))
    }

    fun verifyEd25519(publicKey32: ByteArray, message: ByteArray, signature64: ByteArray): Boolean {
        if (publicKey32.size != Ed25519.PUBLIC_KEY_SIZE || signature64.size != Ed25519.SIGNATURE_SIZE) {
            return false
        }
        return try {
            Ed25519.verify(signature64, 0, publicKey32, 0, message, 0, message.size)
        } catch (_e: Exception) {
            false
        }
    }

    fun signDeviceEncKeyBinding(
        ed25519PrivateKey32: ByteArray,
        deviceId: String,
        encPubKeyB64u: String
    ): String {
        val payload = buildEncKeyBindPayload(deviceId, encPubKeyB64u)
        return signEd25519B64u(ed25519PrivateKey32, payload)
    }

    fun verifyDeviceEncKeyBinding(
        ed25519PublicKeyB64u: String,
        deviceId: String,
        encPubKeyB64u: String,
        encKeySigB64u: String
    ): Boolean {
        return try {
            val pub = decodeBase64Url(ed25519PublicKeyB64u)
            val sig = decodeBase64Url(encKeySigB64u)
            val payload = buildEncKeyBindPayload(deviceId, encPubKeyB64u)
            verifyEd25519(pub, payload, sig)
        } catch (_e: Exception) {
            false
        }
    }

    fun signApkChallenge(ed25519PrivateKey32: ByteArray, challengeToken: String): String {
        val payload = buildApkAuthChallengePayload(challengeToken)
        return signEd25519B64u(ed25519PrivateKey32, payload)
    }

    fun generateX25519KeyPair(): KeyPairBytes {
        val priv = ByteArray(X25519.SCALAR_SIZE)
        X25519.generatePrivateKey(secureRandom, priv)
        val pub = ByteArray(X25519.POINT_SIZE)
        X25519.generatePublicKey(priv, 0, pub, 0)
        return KeyPairBytes(privateKey = priv, publicKey = pub)
    }

    fun deriveX25519PublicKey(privateKey32: ByteArray): ByteArray {
        require(privateKey32.size == X25519.SCALAR_SIZE) { "X25519 private key must be 32 bytes" }
        val pub = ByteArray(X25519.POINT_SIZE)
        X25519.generatePublicKey(privateKey32, 0, pub, 0)
        return pub
    }

    /**
     * Computes X25519 ECDH shared secret and strictly rejects all-zero shared secrets
     * (RFC 7748 §6.1 small-subgroup / low-order point protection).
     */
    fun calculateX25519SharedSecret(myPrivateKey32: ByteArray, peerPublicKey32: ByteArray): ByteArray {
        require(myPrivateKey32.size == X25519.SCALAR_SIZE) { "X25519 private key must be 32 bytes" }
        require(peerPublicKey32.size == X25519.POINT_SIZE) { "X25519 peer public key must be 32 bytes" }
        val shared = ByteArray(X25519.POINT_SIZE)
        val nonZeroFromBc = X25519.calculateAgreement(myPrivateKey32, 0, peerPublicKey32, 0, shared, 0)
        var orAccumulator = 0
        for (b in shared) {
            orAccumulator = orAccumulator or (b.toInt() and 0xFF)
        }
        if (!nonZeroFromBc || orAccumulator == 0) {
            Arrays.fill(shared, 0.toByte())
            throw SecurityException("Rejected all-zero X25519 shared secret (RFC 7748 §6.1 small-subgroup protection)")
        }
        return shared
    }

    /**
     * Canonical X25519 Key-Wrapping (ECIES-HKDF-AES256GCM, §5.2):
     * `[0x01] || ephemeral_x25519_pub (32B) || hkdf_salt (16B) || gcm_nonce (12B) || aes_256_gcm_cipher_with_tag`
     */
    fun wrapKeyX25519(
        rawKeyToWrap: ByteArray,
        recipientEncPubKey32: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String,
        customEphemeralPriv32: ByteArray? = null,
        customHkdfSalt16: ByteArray? = null,
        customGcmNonce12: ByteArray? = null
    ): String {
        require(rawKeyToWrap.isNotEmpty()) { "rawKeyToWrap must not be empty" }
        require(recipientEncPubKey32.size == X25519.POINT_SIZE) { "recipientEncPubKey32 must be 32 bytes" }

        val ephPriv = customEphemeralPriv32?.copyOf() ?: run {
            val priv = ByteArray(X25519.SCALAR_SIZE)
            X25519.generatePrivateKey(secureRandom, priv)
            priv
        }
        var ikm: ByteArray? = null
        var wrapKey: ByteArray? = null
        try {
            require(ephPriv.size == X25519.SCALAR_SIZE) { "Ephemeral private key must be 32 bytes" }
            val ephPub = deriveX25519PublicKey(ephPriv)
            val hkdfSalt = customHkdfSalt16 ?: randomBytes(GCM_SALT_BYTES)
            val gcmNonce = customGcmNonce12 ?: randomBytes(GCM_IV_BYTES)
            require(hkdfSalt.size == GCM_SALT_BYTES) { "hkdfSalt must be 16 bytes" }
            require(gcmNonce.size == GCM_IV_BYTES) { "gcmNonce must be 12 bytes" }

            val shared = calculateX25519SharedSecret(ephPriv, recipientEncPubKey32)
            ikm = shared
            val info = buildKeyWrapInfo(userHash, deviceId, keySlot)
            val derivedWrapKey = hkdfSha256(ikm = shared, salt = hkdfSalt, info = info, length = KEY_BYTES_256)
            wrapKey = derivedWrapKey

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(derivedWrapKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, gcmNonce))
            cipher.updateAAD(info)
            val cipherWithTag = cipher.doFinal(rawKeyToWrap)

            val envelope = ByteArray(1 + X25519.POINT_SIZE + GCM_SALT_BYTES + GCM_IV_BYTES + cipherWithTag.size)
            envelope[0] = ENVELOPE_VERSION_V1
            System.arraycopy(ephPub, 0, envelope, 1, X25519.POINT_SIZE)
            System.arraycopy(hkdfSalt, 0, envelope, 1 + X25519.POINT_SIZE, GCM_SALT_BYTES)
            System.arraycopy(gcmNonce, 0, envelope, 1 + X25519.POINT_SIZE + GCM_SALT_BYTES, GCM_IV_BYTES)
            System.arraycopy(
                cipherWithTag,
                0,
                envelope,
                1 + X25519.POINT_SIZE + GCM_SALT_BYTES + GCM_IV_BYTES,
                cipherWithTag.size
            )
            return encodeBase64Url(envelope)
        } finally {
            Arrays.fill(ephPriv, 0.toByte())
            ikm?.let { Arrays.fill(it, 0.toByte()) }
            wrapKey?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    /**
     * Unwraps a canonical X25519-wrapped key (`key_slot = String(key_version)` or `"user"`).
     */
    fun unwrapKeyX25519(
        wrappedEnvelopeB64u: String,
        myEncPrivateKey32: ByteArray,
        userHash: String,
        deviceId: String,
        keySlot: String
    ): ByteArray {
        require(myEncPrivateKey32.size == X25519.SCALAR_SIZE) { "myEncPrivateKey32 must be 32 bytes" }
        val envelope = decodeBase64Url(wrappedEnvelopeB64u)
        val headerLen = 1 + X25519.POINT_SIZE + GCM_SALT_BYTES + GCM_IV_BYTES
        require(envelope.size > headerLen + GCM_TAG_BYTES) {
            "Wrapped key envelope too short (${envelope.size} bytes)"
        }
        require(envelope[0] == ENVELOPE_VERSION_V1) {
            "Unsupported wrapped key version: 0x${String.format("%02x", envelope[0])}"
        }

        val ephPub = envelope.copyOfRange(1, 1 + X25519.POINT_SIZE)
        val hkdfSalt = envelope.copyOfRange(1 + X25519.POINT_SIZE, 1 + X25519.POINT_SIZE + GCM_SALT_BYTES)
        val gcmNonce = envelope.copyOfRange(1 + X25519.POINT_SIZE + GCM_SALT_BYTES, headerLen)
        val cipherWithTag = envelope.copyOfRange(headerLen, envelope.size)

        val ikm = calculateX25519SharedSecret(myEncPrivateKey32, ephPub)
        var wrapKey: ByteArray? = null
        try {
            val info = buildKeyWrapInfo(userHash, deviceId, keySlot)
            val derivedWrapKey = hkdfSha256(ikm = ikm, salt = hkdfSalt, info = info, length = KEY_BYTES_256)
            wrapKey = derivedWrapKey
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(derivedWrapKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, gcmNonce))
            cipher.updateAAD(info)
            return cipher.doFinal(cipherWithTag)
        } finally {
            Arrays.fill(ikm, 0.toByte())
            wrapKey?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    /**
     * Canonical 5-Character SAS Calculation (§5.3):
     * - `ikm = X25519(my_enc_priv, peer_enc_pub)`
     * - `salt = UTF8(pairing_code)` (uppercase)
     * - `info = UTF8("tp-v1-sas-v1|" + device_enc_pub_b64u + "|" + phone_enc_pub_b64u)`
     * - `hkdfBytes = HKDF-SHA256(ikm, salt, info, 5)`
     * - `SAS = hkdfBytes[0..4].map(b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b & 31]).join("")`
     */
    fun computeSasCode(
        myEncPrivateKey32: ByteArray,
        peerEncPublicKey32: ByteArray,
        pairingCode: String,
        deviceEncPubB64u: String,
        phoneEncPubB64u: String
    ): String {
        val normalizedPairingCode = pairingCode.trim().uppercase()
        require(normalizedPairingCode.isNotEmpty()) { "pairingCode must not be empty" }
        val ikm = calculateX25519SharedSecret(myEncPrivateKey32, peerEncPublicKey32)
        var hkdfBytes: ByteArray? = null
        try {
            val salt = normalizedPairingCode.toByteArray(Charsets.UTF_8)
            val info = buildSasInfo(deviceEncPubB64u, phoneEncPubB64u)
            val derived = hkdfSha256(ikm = ikm, salt = salt, info = info, length = SAS_LENGTH)
            hkdfBytes = derived
            val sb = StringBuilder(SAS_LENGTH)
            for (i in 0 until SAS_LENGTH) {
                val idx = derived[i].toInt() and 31
                sb.append(SAS_ALPHABET[idx])
            }
            return sb.toString()
        } finally {
            Arrays.fill(ikm, 0.toByte())
            hkdfBytes?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    // =========================================================================
    // 5. AES-256-CTR Stream Encryption & Arbitrary Byte-Offset Seek (§3.1, §3.2)
    // =========================================================================

    /**
     * Generates a fresh 32-byte `stream_key` and 16-byte `stream_iv = [8B SecureRandom || 8B 0x00]`.
     */
    fun generateStreamKeyIv(): StreamKeyIv {
        val streamKey = randomBytes(KEY_BYTES_256)
        val streamIv = ByteArray(CTR_BLOCK_BYTES) // bytes 8..15 remain 0x00
        val randomPrefix = randomBytes(8)
        System.arraycopy(randomPrefix, 0, streamIv, 0, 8)
        return StreamKeyIv(streamKey = streamKey, streamIv = streamIv)
    }

    /**
     * Full 128-bit Big-Endian addition:
     * `counterBlock = (BigInteger(1, streamIv) + BigInteger.valueOf(blockIndex)) mod 2^128`
     * padded to exact 16 bytes big-endian.
     */
    fun computeCtrCounterBlock(streamIv: ByteArray, blockIndex: Long): ByteArray {
        require(streamIv.size == CTR_BLOCK_BYTES) { "streamIv must be 16 bytes" }
        require(blockIndex >= 0L) { "blockIndex must be >= 0" }
        val sum = BigInteger(1, streamIv)
            .add(BigInteger.valueOf(blockIndex))
            .mod(TWO_POW_128)
        val raw = sum.toByteArray()
        val counterBlock = ByteArray(CTR_BLOCK_BYTES)
        val srcPos = maxOf(0, raw.size - CTR_BLOCK_BYTES)
        val copyLen = minOf(CTR_BLOCK_BYTES, raw.size)
        val dstPos = CTR_BLOCK_BYTES - copyLen
        System.arraycopy(raw, srcPos, counterBlock, dstPos, copyLen)
        return counterBlock
    }

    /**
     * Calculates aligned offset, block index, intra-block skip, and 128-bit counter block
     * for arbitrary byte-offset seeks (§3.1 Rule 5):
     * - `blockIndex = offset / 16`
     * - `intraBlockSkip = (offset % 16).toInt()`
     * - `alignedOffset = offset - (offset % 16)`
     */
    fun computeCtrSeekParams(streamIv: ByteArray, offset: Long): CtrSeekParams {
        require(offset >= 0L) { "offset must be >= 0" }
        val intraBlockMod = offset % CTR_BLOCK_BYTES
        val alignedOffset = offset - intraBlockMod
        val blockIndex = offset / CTR_BLOCK_BYTES
        val intraBlockSkip = intraBlockMod.toInt()
        val counterBlock = computeCtrCounterBlock(streamIv, blockIndex)
        return CtrSeekParams(
            requestedOffset = offset,
            alignedOffset = alignedOffset,
            blockIndex = blockIndex,
            intraBlockSkip = intraBlockSkip,
            counterBlock = counterBlock
        )
    }

    /**
     * Encrypts or decrypts `dataAtOffset` starting at arbitrary byte `offset` using
     * `Cipher.getInstance("AES/CTR/NoPadding")`, starting from `alignedOffset = offset - (offset % 16)`
     * and discarding the first `(offset % 16).toInt()` keystream bytes.
     */
    fun cryptCtrAtOffset(
        streamKey: ByteArray,
        streamIv: ByteArray,
        offset: Long,
        dataAtOffset: ByteArray
    ): ByteArray {
        require(streamKey.size == KEY_BYTES_256) { "streamKey must be 32 bytes" }
        val seek = computeCtrSeekParams(streamIv, offset)
        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(seek.counterBlock)
        )
        if (seek.intraBlockSkip == 0) {
            return cipher.doFinal(dataAtOffset)
        }
        val alignedBuffer = ByteArray(seek.intraBlockSkip + dataAtOffset.size)
        var fullOut: ByteArray? = null
        return try {
            System.arraycopy(dataAtOffset, 0, alignedBuffer, seek.intraBlockSkip, dataAtOffset.size)
            val out = cipher.doFinal(alignedBuffer)
            fullOut = out
            out.copyOfRange(seek.intraBlockSkip, out.size)
        } finally {
            Arrays.fill(alignedBuffer, 0.toByte())
            fullOut?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    /**
     * Decrypts a chunk that was read starting at `alignedOffset = offset - (offset % 16)`
     * and discards the first `(offset % 16).toInt()` decrypted bytes.
     */
    fun decryptCtrFromAlignedOffset(
        streamKey: ByteArray,
        streamIv: ByteArray,
        requestedOffset: Long,
        bytesFromAlignedOffset: ByteArray
    ): ByteArray {
        require(streamKey.size == KEY_BYTES_256) { "streamKey must be 32 bytes" }
        val seek = computeCtrSeekParams(streamIv, requestedOffset)
        require(bytesFromAlignedOffset.size >= seek.intraBlockSkip) {
            "bytesFromAlignedOffset (${bytesFromAlignedOffset.size}) shorter than intraBlockSkip (${seek.intraBlockSkip})"
        }
        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(seek.counterBlock)
        )
        val decryptedAligned = cipher.doFinal(bytesFromAlignedOffset)
        return try {
            decryptedAligned.copyOfRange(seek.intraBlockSkip, decryptedAligned.size)
        } finally {
            Arrays.fill(decryptedAligned, 0.toByte())
        }
    }

    // =========================================================================
    // 6. Base64URL (RFC 4648 §5, No Padding '=') & Hex Utilities (minSdk 24 + JVM Safe)
    // =========================================================================

    private val B64URL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray()
    private val B64URL_LOOKUP = IntArray(256) { -1 }.apply {
        for (i in B64URL_CHARS.indices) {
            this[B64URL_CHARS[i].code] = i
        }
        this['+'.code] = 62
        this['/'.code] = 63
    }

    fun encodeBase64Url(data: ByteArray): String {
        if (data.isEmpty()) return ""
        val sb = StringBuilder(((data.size + 2) / 3) * 4)
        var i = 0
        while (i < data.size) {
            val b0 = data[i].toInt() and 0xFF
            if (i + 1 < data.size) {
                val b1 = data[i + 1].toInt() and 0xFF
                if (i + 2 < data.size) {
                    val b2 = data[i + 2].toInt() and 0xFF
                    sb.append(B64URL_CHARS[(b0 ushr 2) and 0x3F])
                    sb.append(B64URL_CHARS[((b0 and 0x03) shl 4) or ((b1 ushr 4) and 0x0F)])
                    sb.append(B64URL_CHARS[((b1 and 0x0F) shl 2) or ((b2 ushr 6) and 0x03)])
                    sb.append(B64URL_CHARS[b2 and 0x3F])
                    i += 3
                } else {
                    sb.append(B64URL_CHARS[(b0 ushr 2) and 0x3F])
                    sb.append(B64URL_CHARS[((b0 and 0x03) shl 4) or ((b1 ushr 4) and 0x0F)])
                    sb.append(B64URL_CHARS[((b1 and 0x0F) shl 2) and 0x3F])
                    i += 2
                }
            } else {
                sb.append(B64URL_CHARS[(b0 ushr 2) and 0x3F])
                sb.append(B64URL_CHARS[(b0 and 0x03) shl 4])
                i += 1
            }
        }
        return sb.toString()
    }

    fun decodeBase64Url(input: String): ByteArray {
        val clean = input.trim().trimEnd('=')
        if (clean.isEmpty()) return ByteArray(0)
        val rem = clean.length % 4
        require(rem != 1) { "Invalid Base64URL length: ${clean.length}" }
        val outLen = (clean.length * 3) / 4
        val out = ByteArray(outLen)
        var outIdx = 0
        var i = 0
        while (i < clean.length) {
            val v0 = charToB64Val(clean[i])
            val v1 = charToB64Val(clean[i + 1])
            out[outIdx++] = ((v0 shl 2) or (v1 ushr 4)).toByte()
            if (i + 2 < clean.length) {
                val v2 = charToB64Val(clean[i + 2])
                out[outIdx++] = (((v1 and 0x0F) shl 4) or (v2 ushr 2)).toByte()
                if (i + 3 < clean.length) {
                    val v3 = charToB64Val(clean[i + 3])
                    out[outIdx++] = (((v2 and 0x03) shl 6) or v3).toByte()
                }
            }
            i += 4
        }
        return out
    }

    private fun charToB64Val(c: Char): Int {
        val code = c.code
        val v = if (code in 0..255) B64URL_LOOKUP[code] else -1
        require(v >= 0) { "Invalid Base64URL character: '$c'" }
        return v
    }

    fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim()
        require(clean.length % 2 == 0) { "Hex string must have even length" }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = Character.digit(clean[i * 2], 16)
            val lo = Character.digit(clean[i * 2 + 1], 16)
            require(hi >= 0 && lo >= 0) { "Invalid hex character at index ${i * 2}" }
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    fun bytesToHex(bytes: ByteArray): String {
        val hexChars = "0123456789abcdef".toCharArray()
        val out = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            out[i * 2] = hexChars[v ushr 4]
            out[i * 2 + 1] = hexChars[v and 0x0F]
        }
        return String(out)
    }

    fun randomBytes(length: Int): ByteArray {
        val bytes = ByteArray(length)
        secureRandom.nextBytes(bytes)
        return bytes
    }
}
