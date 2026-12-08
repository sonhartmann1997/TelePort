package com.teleport.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed AndroidKeyStore AES-256-GCM Secret Vault stored in `context.noBackupFilesDir`.
 *
 * CRITICAL FIRE OS / TV RULE:
 * Never sets `setUserAuthenticationRequired(true)` because Fire TV / Android TV devices frequently
 * run without lockscreen credentials or biometric hardware, which would throw KeyStoreException.
 *
 * Encrypts and persists all local secrets:
 * - Ed25519 Device Private & Public Key
 * - X25519 Device Private & Public Key
 * - `Map<Int, ByteArray>` Live-App-Keys (`key_version -> 32B key`)
 * - `User-Private-Key` (32B)
 * - `session_token` & `user_hash`
 * - TOFU-pinned `admin_ed25519_pubkey`, `beacon_chat_id`, `api_id`, `api_hash` (from `GET /api/tma/vault/config`)
 */
class TeleportKeystoreVault(context: Context) {

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val MASTER_KEY_ALIAS = "teleport_v1_hardware_master_aes256gcm"
        private const val VAULT_FILE_NAME = "teleport_v1_keystore_vault.bin"
        private const val VAULT_TMP_FILE_NAME = "teleport_v1_keystore_vault.bin.tmp"
        private const val VAULT_VERSION: Byte = 0x01
        private const val GCM_TAG_BITS = 128
        private val VAULT_AAD = "teleport_v1_android_keystore_vault_aad_v1".toByteArray(Charsets.UTF_8)
    }

    data class DeviceIdentity(
        val deviceId: String,
        val ed25519PrivateKey: ByteArray,
        val ed25519PublicKey: ByteArray,
        val x25519PrivateKey: ByteArray,
        val x25519PublicKey: ByteArray
    ) {
        val devicePubkeyB64u: String get() = TeleportCrypto.encodeBase64Url(ed25519PublicKey)
        val deviceEncPubKeyB64u: String get() = TeleportCrypto.encodeBase64Url(x25519PublicKey)
    }

    data class TofuVaultConfig(
        val adminEd25519PubkeyB64u: String,
        val beaconChatId: String,
        val apiId: Int,
        val apiHash: String
    )

    data class VaultSnapshot(
        val deviceId: String,
        val ed25519PrivateKey: ByteArray,
        val ed25519PublicKey: ByteArray,
        val x25519PrivateKey: ByteArray,
        val x25519PublicKey: ByteArray,
        val liveAppKeys: Map<Int, ByteArray>,
        val currentKeyVersion: Int,
        val userPrivateKey: ByteArray?,
        val sessionToken: String?,
        val userHash: String?,
        val adminEd25519PubkeyB64u: String?,
        val beaconChatId: String?,
        val apiId: Int?,
        val apiHash: String?,
        val dbEpochId: String?
    )

    private val appContext = context.applicationContext
    private val lock = Any()
    private var cachedSnapshot: VaultSnapshot? = null

    private fun vaultFile(): File = File(appContext.noBackupFilesDir, VAULT_FILE_NAME)
    private fun vaultTmpFile(): File = File(appContext.noBackupFilesDir, VAULT_TMP_FILE_NAME)

    private fun getOrCreateHardwareMasterKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getEntry(MASTER_KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            MASTER_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false) // Strictly false for TV / Fire OS
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    private fun encryptWithHardwareKey(plaintextJsonBytes: ByteArray): ByteArray {
        val secretKey = getOrCreateHardwareMasterKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey)
        cipher.updateAAD(VAULT_AAD)
        val iv = cipher.iv ?: throw IllegalStateException("AndroidKeyStore AES-GCM did not provide IV")
        require(iv.size in 12..16) { "Unexpected AndroidKeyStore GCM IV size: ${iv.size}" }
        val cipherWithTag = cipher.doFinal(plaintextJsonBytes)

        val out = ByteArray(2 + iv.size + cipherWithTag.size)
        out[0] = VAULT_VERSION
        out[1] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2, iv.size)
        System.arraycopy(cipherWithTag, 0, out, 2 + iv.size, cipherWithTag.size)
        return out
    }

    private fun decryptWithHardwareKey(blob: ByteArray): ByteArray {
        require(blob.size > 2 + 12 + 16) { "Keystore vault file is truncated" }
        require(blob[0] == VAULT_VERSION) { "Unsupported keystore vault version: ${blob[0]}" }
        val ivLen = blob[1].toInt() and 0xFF
        require(ivLen in 12..16 && blob.size > 2 + ivLen + 16) { "Invalid IV length in keystore vault: $ivLen" }
        val iv = blob.copyOfRange(2, 2 + ivLen)
        val cipherWithTag = blob.copyOfRange(2 + ivLen, blob.size)

        val secretKey = getOrCreateHardwareMasterKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(VAULT_AAD)
        return cipher.doFinal(cipherWithTag)
    }

    fun getSnapshot(): VaultSnapshot = synchronized(lock) {
        cachedSnapshot?.let { return it }
        val loaded = loadFromDiskOrCreateNewLocked()
        cachedSnapshot = loaded
        return loaded
    }

    fun getOrCreateDeviceIdentity(): DeviceIdentity = synchronized(lock) {
        val snap = getSnapshot()
        return DeviceIdentity(
            deviceId = snap.deviceId,
            ed25519PrivateKey = snap.ed25519PrivateKey.copyOf(),
            ed25519PublicKey = snap.ed25519PublicKey.copyOf(),
            x25519PrivateKey = snap.x25519PrivateKey.copyOf(),
            x25519PublicKey = snap.x25519PublicKey.copyOf()
        )
    }

    fun getLiveAppKey(keyVersion: Int): ByteArray? = synchronized(lock) {
        getSnapshot().liveAppKeys[keyVersion]?.copyOf()
    }

    fun getCurrentKeyVersion(): Int = getSnapshot().currentKeyVersion

    fun getAllLiveAppKeys(): Map<Int, ByteArray> = synchronized(lock) {
        getSnapshot().liveAppKeys.mapValues { it.value.copyOf() }
    }

    fun getUserPrivateKey(): ByteArray? = synchronized(lock) {
        getSnapshot().userPrivateKey?.copyOf()
    }

    fun getSessionToken(): String? = synchronized(lock) {
        getSnapshot().sessionToken
    }

    fun getUserHash(): String? = synchronized(lock) {
        getSnapshot().userHash
    }

    fun getTofuConfig(): TofuVaultConfig? = synchronized(lock) {
        val s = getSnapshot()
        val adminPub = s.adminEd25519PubkeyB64u
        val beacon = s.beaconChatId
        val apiId = s.apiId
        val apiHash = s.apiHash
        if (!adminPub.isNullOrBlank() && !beacon.isNullOrBlank() && apiId != null && apiId > 0 && !apiHash.isNullOrBlank()) {
            TofuVaultConfig(
                adminEd25519PubkeyB64u = adminPub,
                beaconChatId = beacon,
                apiId = apiId,
                apiHash = apiHash
            )
        } else {
            null
        }
    }

    /**
     * Persists unwrapped keys and session credentials after SAS pairing approval or key refresh.
     */
    fun saveApprovedPairingMaterial(
        userHash: String,
        sessionToken: String?,
        currentKeyVersion: Int,
        unwrappedAppKeys: Map<Int, ByteArray>,
        unwrappedUserPrivateKey: ByteArray
    ) = synchronized(lock) {
        require(userHash.isNotBlank()) { "userHash must not be blank" }
        require(unwrappedUserPrivateKey.size == TeleportCrypto.KEY_BYTES_256) {
            "User-Private-Key must be 32 bytes"
        }
        val current = getSnapshot()
        val mergedAppKeys = current.liveAppKeys.toMutableMap()
        for ((kv, keyBytes) in unwrappedAppKeys) {
            require(kv >= 1) { "Invalid key_version: $kv" }
            require(keyBytes.size == TeleportCrypto.KEY_BYTES_256) {
                "Live-App-Key v$kv must be 32 bytes"
            }
            mergedAppKeys[kv] = keyBytes.copyOf()
        }
        val updated = current.copy(
            userHash = userHash,
            sessionToken = if (!sessionToken.isNullOrBlank()) sessionToken else current.sessionToken,
            currentKeyVersion = maxOf(currentKeyVersion, mergedAppKeys.keys.maxOrNull() ?: 1),
            liveAppKeys = mergedAppKeys,
            userPrivateKey = unwrappedUserPrivateKey.copyOf()
        )
        persistSnapshotLocked(updated)
    }

    fun saveLiveAppKeys(
        newAppKeys: Map<Int, ByteArray>,
        currentKeyVersion: Int? = null,
        unwrappedUserPrivateKey: ByteArray? = null
    ) = synchronized(lock) {
        val current = getSnapshot()
        val merged = current.liveAppKeys.toMutableMap()
        for ((kv, keyBytes) in newAppKeys) {
            require(kv >= 1 && keyBytes.size == TeleportCrypto.KEY_BYTES_256) {
                "Invalid Live-App-Key for version $kv"
            }
            merged[kv] = keyBytes.copyOf()
        }
        if (unwrappedUserPrivateKey != null) {
            require(unwrappedUserPrivateKey.size == TeleportCrypto.KEY_BYTES_256) {
                "User-Private-Key must be 32 bytes"
            }
        }
        val maxKv = currentKeyVersion ?: merged.keys.maxOrNull() ?: current.currentKeyVersion
        val updated = current.copy(
            liveAppKeys = merged,
            currentKeyVersion = maxOf(current.currentKeyVersion, maxKv),
            userPrivateKey = unwrappedUserPrivateKey?.copyOf() ?: current.userPrivateKey
        )
        persistSnapshotLocked(updated)
    }

    fun updateSessionToken(sessionToken: String, dbEpochId: String? = null) = synchronized(lock) {
        require(sessionToken.isNotBlank()) { "sessionToken must not be blank" }
        val current = getSnapshot()
        val updated = current.copy(
            sessionToken = sessionToken,
            dbEpochId = dbEpochId ?: current.dbEpochId
        )
        persistSnapshotLocked(updated)
    }

    /**
     * Enforces TOFU (Trust-On-First-Use) pinning for `admin_ed25519_pubkey` and `beacon_chat_id`,
     * and stores `api_id` and `api_hash` fetched dynamically from `GET /api/tma/vault/config`.
     */
    fun pinOrVerifyTofuVaultConfig(
        adminEd25519PubkeyB64u: String,
        beaconChatId: String,
        apiId: Int,
        apiHash: String
    ): TofuVaultConfig = synchronized(lock) {
        val cleanAdminPub = adminEd25519PubkeyB64u.trim()
        val cleanBeacon = beaconChatId.trim()
        val cleanApiHash = apiHash.trim()
        require(cleanAdminPub.isNotEmpty()) { "admin_ed25519_pubkey missing in vault config" }
        val adminPubBytes = TeleportCrypto.decodeBase64Url(cleanAdminPub)
        require(adminPubBytes.size == 32) { "admin_ed25519_pubkey must decode to 32 bytes" }
        require(apiId > 0) { "api_id must be a positive integer" }
        require(cleanApiHash.length >= 16) { "api_hash is invalid" }

        val current = getSnapshot()
        val existingAdminPub = current.adminEd25519PubkeyB64u
        if (!existingAdminPub.isNullOrBlank() && existingAdminPub != cleanAdminPub) {
            throw SecurityException(
                "TOFU violation: admin_ed25519_pubkey changed from pinned key ($existingAdminPub != $cleanAdminPub)"
            )
        }
        val existingBeacon = current.beaconChatId
        if (!existingBeacon.isNullOrBlank() && cleanBeacon.isNotEmpty() && existingBeacon != cleanBeacon) {
            throw SecurityException(
                "TOFU violation: beacon_chat_id changed from pinned value ($existingBeacon != $cleanBeacon)"
            )
        }

        val effectiveBeacon = cleanBeacon.ifEmpty { existingBeacon.orEmpty() }
        val updated = current.copy(
            adminEd25519PubkeyB64u = cleanAdminPub,
            beaconChatId = effectiveBeacon,
            apiId = apiId,
            apiHash = cleanApiHash
        )
        persistSnapshotLocked(updated)
        return TofuVaultConfig(
            adminEd25519PubkeyB64u = cleanAdminPub,
            beaconChatId = effectiveBeacon,
            apiId = apiId,
            apiHash = cleanApiHash
        )
    }

    fun clearSessionAndKeys(preserveDeviceIdentity: Boolean = true) = synchronized(lock) {
        if (!preserveDeviceIdentity) {
            vaultFile().delete()
            vaultTmpFile().delete()
            cachedSnapshot = null
            loadFromDiskOrCreateNewLocked().also { cachedSnapshot = it }
            return
        }
        val current = getSnapshot()
        val cleared = VaultSnapshot(
            deviceId = current.deviceId,
            ed25519PrivateKey = current.ed25519PrivateKey,
            ed25519PublicKey = current.ed25519PublicKey,
            x25519PrivateKey = current.x25519PrivateKey,
            x25519PublicKey = current.x25519PublicKey,
            liveAppKeys = emptyMap(),
            currentKeyVersion = 1,
            userPrivateKey = null,
            sessionToken = null,
            userHash = null,
            adminEd25519PubkeyB64u = current.adminEd25519PubkeyB64u,
            beaconChatId = current.beaconChatId,
            apiId = current.apiId,
            apiHash = current.apiHash,
            dbEpochId = null
        )
        persistSnapshotLocked(cleared)
    }

    private fun loadFromDiskOrCreateNewLocked(): VaultSnapshot {
        val file = vaultFile()
        if (file.exists() && file.length() > 0L) {
            try {
                val encryptedBytes = file.readBytes()
                val decryptedBytes = decryptWithHardwareKey(encryptedBytes)
                return parseSnapshotJson(String(decryptedBytes, Charsets.UTF_8))
            } catch (_e: Exception) {
                // Corrupt or unreadable hardware key state: fall through to fresh identity generation
            }
        }
        val edPair = TeleportCrypto.generateEd25519KeyPair()
        val xPair = TeleportCrypto.generateX25519KeyPair()
        val fresh = VaultSnapshot(
            deviceId = "dev_" + UUID.randomUUID().toString().replace("-", ""),
            ed25519PrivateKey = edPair.privateKey,
            ed25519PublicKey = edPair.publicKey,
            x25519PrivateKey = xPair.privateKey,
            x25519PublicKey = xPair.publicKey,
            liveAppKeys = emptyMap(),
            currentKeyVersion = 1,
            userPrivateKey = null,
            sessionToken = null,
            userHash = null,
            adminEd25519PubkeyB64u = null,
            beaconChatId = null,
            apiId = null,
            apiHash = null,
            dbEpochId = null
        )
        persistSnapshotLocked(fresh)
        return fresh
    }

    private fun persistSnapshotLocked(snapshot: VaultSnapshot) {
        val json = serializeSnapshotJson(snapshot)
        val encrypted = encryptWithHardwareKey(json.toByteArray(Charsets.UTF_8))
        val dir = appContext.noBackupFilesDir
        if (!dir.exists()) {
            dir.mkdirs()
        }
        val tmp = vaultTmpFile()
        val target = vaultFile()
        FileOutputStream(tmp).use { fos ->
            fos.write(encrypted)
            fos.fd.sync()
        }
        if (!tmp.renameTo(target)) {
            FileOutputStream(target).use { fos ->
                fos.write(encrypted)
                fos.fd.sync()
            }
            tmp.delete()
        }
        cachedSnapshot = snapshot
    }

    private fun serializeSnapshotJson(s: VaultSnapshot): String {
        val root = JSONObject()
        root.put("device_id", s.deviceId)
        root.put("ed25519_priv_b64u", TeleportCrypto.encodeBase64Url(s.ed25519PrivateKey))
        root.put("x25519_priv_b64u", TeleportCrypto.encodeBase64Url(s.x25519PrivateKey))
        root.put("current_key_version", s.currentKeyVersion)

        val appKeysObj = JSONObject()
        for ((kv, keyBytes) in s.liveAppKeys) {
            appKeysObj.put(kv.toString(), TeleportCrypto.encodeBase64Url(keyBytes))
        }
        root.put("live_app_keys", appKeysObj)

        s.userPrivateKey?.let {
            root.put("user_private_key_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.sessionToken?.let { root.put("session_token", it) }
        s.userHash?.let { root.put("user_hash", it) }
        s.adminEd25519PubkeyB64u?.let { root.put("admin_ed25519_pubkey", it) }
        s.beaconChatId?.let { root.put("beacon_chat_id", it) }
        s.apiId?.let { root.put("api_id", it) }
        s.apiHash?.let { root.put("api_hash", it) }
        s.dbEpochId?.let { root.put("db_epoch_id", it) }
        return root.toString()
    }

    private fun parseSnapshotJson(jsonStr: String): VaultSnapshot {
        val root = JSONObject(jsonStr)
        val deviceId = root.getString("device_id")
        val edPriv = TeleportCrypto.decodeBase64Url(root.getString("ed25519_priv_b64u"))
        val edPub = TeleportCrypto.deriveEd25519PublicKey(edPriv)
        val xPriv = TeleportCrypto.decodeBase64Url(root.getString("x25519_priv_b64u"))
        val xPub = TeleportCrypto.deriveX25519PublicKey(xPriv)
        val currentKv = root.optInt("current_key_version", 1)

        val appKeys = mutableMapOf<Int, ByteArray>()
        val appKeysObj = root.optJSONObject("live_app_keys")
        if (appKeysObj != null) {
            val iter = appKeysObj.keys()
            while (iter.hasNext()) {
                val k = iter.next()
                val kv = k.toIntOrNull() ?: continue
                val keyB64u = appKeysObj.optString(k, "")
                if (keyB64u.isNotBlank()) {
                    val decoded = TeleportCrypto.decodeBase64Url(keyB64u)
                    if (decoded.size == TeleportCrypto.KEY_BYTES_256) {
                        appKeys[kv] = decoded
                    }
                }
            }
        }

        val userKeyB64u = root.optString("user_private_key_b64u", "")
        val userKey = if (userKeyB64u.isNotBlank()) {
            TeleportCrypto.decodeBase64Url(userKeyB64u).takeIf { it.size == TeleportCrypto.KEY_BYTES_256 }
        } else {
            null
        }

        return VaultSnapshot(
            deviceId = deviceId,
            ed25519PrivateKey = edPriv,
            ed25519PublicKey = edPub,
            x25519PrivateKey = xPriv,
            x25519PublicKey = xPub,
            liveAppKeys = appKeys,
            currentKeyVersion = currentKv,
            userPrivateKey = userKey,
            sessionToken = root.optString("session_token", "").ifBlank { null },
            userHash = root.optString("user_hash", "").ifBlank { null },
            adminEd25519PubkeyB64u = root.optString("admin_ed25519_pubkey", "").ifBlank { null },
            beaconChatId = root.optString("beacon_chat_id", "").ifBlank { null },
            apiId = if (root.has("api_id")) root.optInt("api_id").takeIf { it > 0 } else null,
            apiHash = root.optString("api_hash", "").ifBlank { null },
            dbEpochId = root.optString("db_epoch_id", "").ifBlank { null }
        )
    }
}
