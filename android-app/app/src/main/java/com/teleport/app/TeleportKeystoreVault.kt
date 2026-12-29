package com.teleport.app

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.KeyStore
import java.util.Arrays
import java.util.UUID
import javax.crypto.AEADBadTagException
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
        private const val MASTER_VAULT_ALIAS = "teleport_v1_hardware_master_aes256gcm"
        private const val VAULT_FILE_NAME = "teleport_v1_keystore_vault.bin"
        private const val VAULT_TMP_FILE_NAME = "teleport_v1_keystore_vault.bin.tmp"
        private const val VAULT_VERSION: Byte = 0x01
        private const val GCM_TAG_BITS = 128
        private const val MAX_VAULT_FILE_BYTES = 2L * 1024L * 1024L
        private const val PRE_NTP_WAIT_TIMEOUT_MS = 15_000L
        private const val PRE_NTP_POLL_INTERVAL_MS = 500L
        private val VAULT_AAD = "teleport_v1_android_keystore_vault_aad_v1".toByteArray(Charsets.UTF_8)

        /**
         * Thrown when the device clock is stuck before `BuildConfig.BUILD_TIMESTAMP_MS` (e.g. Fire TV 1970 RTC reset)
         * and neither Android NTP nor Server-Time (`/health`) has synchronized yet.
         * Prevents AndroidKeyStore access & prevents any accidental auto-wipe of the vault.
         */
        class ClockNotSyncedException(message: String) : IOException(message)

        val TG_API_ID_REGEX = Regex("^\\d{4,12}$")
        val TG_API_HASH_REGEX = Regex("^[a-fA-F0-9]{32}$")

        fun isValidTgApiId(apiId: Int?): Boolean {
            return apiId != null && apiId > 0 && TG_API_ID_REGEX.matches(apiId.toString())
        }

        fun parseValidTgApiId(raw: String?): Int? {
            val clean = raw?.trim().orEmpty()
            if (!TG_API_ID_REGEX.matches(clean)) return null
            val parsed = clean.toIntOrNull() ?: return null
            return parsed.takeIf { it > 0 }
        }

        fun normalizeValidTgApiHash(raw: String?): String? {
            val clean = raw?.trim().orEmpty()
            return clean.takeIf { TG_API_HASH_REGEX.matches(it) }
        }

        fun formatShortFingerprint8(rawPubkeyB64u: String?): String {
            val clean = rawPubkeyB64u?.trim().orEmpty()
            if (clean.isEmpty()) return "—"
            val canonical = try {
                val decoded = TeleportCrypto.decodeBase64Url(clean)
                if (decoded.size == 32) TeleportCrypto.encodeBase64Url(decoded) else clean
            } catch (_e: Exception) {
                clean
            }
            return canonical.take(8)
        }

        /**
         * Structured TOFU violation thrown when the server's `admin_ed25519_pubkey` differs
         * from the locally pinned key. Subclasses `SecurityException` for full compatibility
         * while exposing both 8-character fingerprints for the 2-step reset dialog.
         */
        class TofuAdminKeyMismatchException(
            val pinnedPubkeyB64u: String,
            val serverPubkeyB64u: String,
            val pinnedFingerprint8: String = formatShortFingerprint8(pinnedPubkeyB64u),
            val serverFingerprint8: String = formatShortFingerprint8(serverPubkeyB64u),
            message: String =
                "TOFU violation: admin_ed25519_pubkey changed from pinned key ($pinnedPubkeyB64u != $serverPubkeyB64u)"
        ) : SecurityException(message)

        fun maskTgApiHash(raw: String?): String {
            val clean = raw?.trim().orEmpty()
            if (clean.length < 10) return ""
            return "${clean.take(4)}••••••••••••••••••••••••${clean.takeLast(4)}"
        }

        /**
         * Strictly atomic file persistence (`tmp -> fsync -> atomic rename`).
         * Never falls back to direct in-place truncation/overwrite of `target`, preventing
         * corrupted/empty files on Fire TV power loss (Steckerziehen).
         */
        @Throws(IOException::class)
        internal fun atomicWriteBytes(target: File, tmp: File, bytes: ByteArray) {
            target.parentFile?.let { parent ->
                if (!parent.exists()) {
                    parent.mkdirs()
                }
            }
            var moved = false
            try {
                FileOutputStream(tmp).use { fos ->
                    fos.write(bytes)
                    fos.fd.sync()
                }
                if (tmp.renameTo(target)) {
                    moved = true
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    try {
                        Files.move(
                            tmp.toPath(),
                            target.toPath(),
                            StandardCopyOption.REPLACE_EXISTING,
                            StandardCopyOption.ATOMIC_MOVE
                        )
                        moved = true
                    } catch (_atomicUnsupported: Exception) {
                        Files.move(
                            tmp.toPath(),
                            target.toPath(),
                            StandardCopyOption.REPLACE_EXISTING
                        )
                        moved = true
                    }
                }
                if (!moved) {
                    throw IOException("Atomic rename failed for ${target.name}")
                }
            } finally {
                if (!moved && tmp.exists()) {
                    tmp.delete()
                }
            }
        }
    }

    enum class TdLibCredentialSource(val wireName: String) {
        CUSTOM("custom"),
        SERVER("server")
    }

    data class ResolvedTdLibCredentials(
        val apiId: Int,
        val apiHash: String,
        val source: TdLibCredentialSource
    )

    class DeviceIdentity(
        val deviceId: String,
        val ed25519PrivateKey: ByteArray,
        val ed25519PublicKey: ByteArray,
        val x25519PrivateKey: ByteArray,
        val x25519PublicKey: ByteArray
    ) {
        val devicePubkeyB64u: String get() = TeleportCrypto.encodeBase64Url(ed25519PublicKey)
        val deviceEncPubKeyB64u: String get() = TeleportCrypto.encodeBase64Url(x25519PublicKey)

        fun zeroizeSensitiveCopies() {
            Arrays.fill(ed25519PrivateKey, 0.toByte())
            Arrays.fill(x25519PrivateKey, 0.toByte())
        }

        override fun toString(): String = "DeviceIdentity[deviceId=$deviceId, keys=REDACTED]"
    }

    data class TofuVaultConfig(
        val adminEd25519PubkeyB64u: String,
        val beaconChatId: String,
        val apiId: Int?,
        val apiHash: String?
    )

    class VaultSnapshot(
        val deviceId: String,
        val ed25519PrivateKey: ByteArray,
        val ed25519PublicKey: ByteArray,
        val x25519PrivateKey: ByteArray,
        val x25519PublicKey: ByteArray,
        val liveAppKeys: Map<Int, ByteArray>,
        val currentKeyVersion: Int,
        val highestSeenKeyVersion: Int = 0,
        val userPrivateKey: ByteArray?,
        val sessionToken: String?,
        val userHash: String?,
        val adminEd25519PubkeyB64u: String?,
        val beaconChatId: String?,
        val serverApiId: Int?,
        val serverApiHash: String?,
        val customApiId: Int?,
        val customApiHash: String?,
        val dbEpochId: String?,
        val devicePsk: ByteArray? = null,
        val userPsk: ByteArray? = null,
        val pendingPairPsk: ByteArray? = null,
        val localDbKey: ByteArray? = null,
        val r2SnapshotPublicUrl: String? = null,
        val adminEscrowX25519PubkeyB64u: String? = null,
        val isVip: Boolean = false
    ) {
        val apiId: Int? get() = serverApiId
        val apiHash: String? get() = serverApiHash

        internal fun copy(
            deviceId: String = this.deviceId,
            ed25519PrivateKey: ByteArray = this.ed25519PrivateKey,
            ed25519PublicKey: ByteArray = this.ed25519PublicKey,
            x25519PrivateKey: ByteArray = this.x25519PrivateKey,
            x25519PublicKey: ByteArray = this.x25519PublicKey,
            liveAppKeys: Map<Int, ByteArray> = this.liveAppKeys,
            currentKeyVersion: Int = this.currentKeyVersion,
            highestSeenKeyVersion: Int = this.highestSeenKeyVersion,
            userPrivateKey: ByteArray? = this.userPrivateKey,
            sessionToken: String? = this.sessionToken,
            userHash: String? = this.userHash,
            adminEd25519PubkeyB64u: String? = this.adminEd25519PubkeyB64u,
            beaconChatId: String? = this.beaconChatId,
            serverApiId: Int? = this.serverApiId,
            serverApiHash: String? = this.serverApiHash,
            customApiId: Int? = this.customApiId,
            customApiHash: String? = this.customApiHash,
            dbEpochId: String? = this.dbEpochId,
            devicePsk: ByteArray? = this.devicePsk,
            userPsk: ByteArray? = this.userPsk,
            pendingPairPsk: ByteArray? = this.pendingPairPsk,
            localDbKey: ByteArray? = this.localDbKey,
            r2SnapshotPublicUrl: String? = this.r2SnapshotPublicUrl,
            adminEscrowX25519PubkeyB64u: String? = this.adminEscrowX25519PubkeyB64u,
            isVip: Boolean = this.isVip
        ): VaultSnapshot = VaultSnapshot(
            deviceId = deviceId,
            ed25519PrivateKey = ed25519PrivateKey,
            ed25519PublicKey = ed25519PublicKey,
            x25519PrivateKey = x25519PrivateKey,
            x25519PublicKey = x25519PublicKey,
            liveAppKeys = liveAppKeys,
            currentKeyVersion = currentKeyVersion,
            highestSeenKeyVersion = highestSeenKeyVersion,
            userPrivateKey = userPrivateKey,
            sessionToken = sessionToken,
            userHash = userHash,
            adminEd25519PubkeyB64u = adminEd25519PubkeyB64u,
            beaconChatId = beaconChatId,
            serverApiId = serverApiId,
            serverApiHash = serverApiHash,
            customApiId = customApiId,
            customApiHash = customApiHash,
            dbEpochId = dbEpochId,
            devicePsk = devicePsk,
            userPsk = userPsk,
            pendingPairPsk = pendingPairPsk,
            localDbKey = localDbKey,
            r2SnapshotPublicUrl = r2SnapshotPublicUrl,
            adminEscrowX25519PubkeyB64u = adminEscrowX25519PubkeyB64u,
            isVip = isVip
        )

        fun zeroizeSensitiveCopies() {
            Arrays.fill(ed25519PrivateKey, 0.toByte())
            Arrays.fill(x25519PrivateKey, 0.toByte())
            liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
            userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            devicePsk?.let { Arrays.fill(it, 0.toByte()) }
            userPsk?.let { Arrays.fill(it, 0.toByte()) }
            pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
            localDbKey?.let { Arrays.fill(it, 0.toByte()) }
        }

        override fun toString(): String =
            "VaultSnapshot[deviceId=$deviceId, kv=$currentKeyVersion, secrets=REDACTED]"
    }

    private val appContext = context.applicationContext
    private val lock = Any()
    private var cachedSnapshot: VaultSnapshot? = null

    private fun vaultFile(): File = File(appContext.noBackupFilesDir, VAULT_FILE_NAME)
    private fun vaultTmpFile(): File = File(appContext.noBackupFilesDir, VAULT_TMP_FILE_NAME)

    private fun isClockValidForKeystore(): Boolean {
        val nowMs = System.currentTimeMillis()
        if (nowMs >= BuildConfig.BUILD_TIMESTAMP_MS) return true
        if (TeleportAuthClient.hasGlobalSyncedClock()) {
            val adjustedMs = nowMs + TeleportAuthClient.getGlobalServerTimeOffsetMs()
            if (adjustedMs >= BuildConfig.BUILD_TIMESTAMP_MS) return true
        }
        return false
    }

    /**
     * Non-blocking check whether the device clock (or server-time offset) is already >= BUILD_TIMESTAMP_MS.
     */
    fun isClockSyncedForKeystore(): Boolean = isClockValidForKeystore()

    /**
     * Public Pre-NTP Guard (`docs/CONTRACT.md` §6.1) for callers that access `AndroidKeyStore`
     * directly (e.g. `TdLibManager`, `TdLibSinglePassUploader`, `AccountKeepAliveWorker`).
     */
    @Throws(ClockNotSyncedException::class)
    fun ensureClockValidForExternalKeystore(maxWaitMs: Long = PRE_NTP_WAIT_TIMEOUT_MS) {
        ensureClockValidBeforeKeystore(maxWaitMs)
    }

    /**
     * Pre-NTP Guard (`docs/CONTRACT.md` §6.1):
     * Fire TV sticks without RTC battery boot at 1970-01-01 after power loss. Before accessing
     * AndroidKeyStore (which could otherwise fail or trigger an erroneous vault wipe), wait for
     * OS NTP or Server-Time (`/health`) synchronization whenever `now < BuildConfig.BUILD_TIMESTAMP_MS`.
     */
    @Throws(ClockNotSyncedException::class)
    private fun ensureClockValidBeforeKeystore(maxWaitMs: Long = PRE_NTP_WAIT_TIMEOUT_MS) {
        if (isClockValidForKeystore()) return

        // Avoid blocking the Android UI thread; fail cleanly without wiping the vault
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            throw ClockNotSyncedException(
                "Geräteuhr ist nicht synchronisiert (Pre-NTP < BUILD_TIMESTAMP_MS). Warte auf NTP/Server-Zeit."
            )
        }

        val deadlineNanos = System.nanoTime() + maxWaitMs * 1_000_000L
        var attemptedHealthSync = false
        while (!isClockValidForKeystore()) {
            if (!attemptedHealthSync) {
                attemptedHealthSync = true
                try {
                    val activeServer = ServerConfigStore.getActiveUrl(appContext)
                    if (!activeServer.isNullOrBlank() && !ServerConfigStore.isOfflineOrigin(activeServer)) {
                        val origin = ServerConfigStore.extractOrigin(activeServer)
                        if (!origin.isNullOrBlank()) {
                            val req = okhttp3.Request.Builder()
                                .url("$origin/health")
                                .get()
                                .build()
                            TeleportAuthClient.buildOkHttpClient(appContext).newCall(req).execute().use { resp ->
                                if (resp.isSuccessful) {
                                    val body = TeleportAuthClient.readBoundedResponseBody(resp.body, 64 * 1024)
                                    val serverMs = JSONObject(body).optLong("server_time_ms", 0L)
                                    if (serverMs >= BuildConfig.BUILD_TIMESTAMP_MS) {
                                        TeleportAuthClient.recordServerTimeMs(serverMs)
                                    }
                                }
                            }
                        }
                    }
                } catch (_e: Exception) {
                    // Network may still be coming up on Fire TV cold boot; continue polling OS NTP
                }
                if (isClockValidForKeystore()) return
            }

            if (System.nanoTime() >= deadlineNanos) {
                throw ClockNotSyncedException(
                    "Geräteuhr vor BUILD_TIMESTAMP_MS – warte auf NTP/Server-Zeit (kein Keystore-Wipe)."
                )
            }
            try {
                Thread.sleep(PRE_NTP_POLL_INTERVAL_MS)
            } catch (_ie: InterruptedException) {
                Thread.currentThread().interrupt()
                throw ClockNotSyncedException("Warten auf NTP/Server-Zeit unterbrochen.")
            }
        }
    }

    private fun getOrCreateHardwareMasterKey(): SecretKey {
        ensureClockValidBeforeKeystore()
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getEntry(MASTER_VAULT_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            MASTER_VAULT_ALIAS,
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

    private fun copySnapshotDefensive(s: VaultSnapshot): VaultSnapshot {
        return VaultSnapshot(
            deviceId = s.deviceId,
            ed25519PrivateKey = s.ed25519PrivateKey.copyOf(),
            ed25519PublicKey = s.ed25519PublicKey.copyOf(),
            x25519PrivateKey = s.x25519PrivateKey.copyOf(),
            x25519PublicKey = s.x25519PublicKey.copyOf(),
            liveAppKeys = s.liveAppKeys.mapValues { it.value.copyOf() },
            currentKeyVersion = s.currentKeyVersion,
            highestSeenKeyVersion = s.highestSeenKeyVersion,
            userPrivateKey = s.userPrivateKey?.copyOf(),
            sessionToken = s.sessionToken,
            userHash = s.userHash,
            adminEd25519PubkeyB64u = s.adminEd25519PubkeyB64u,
            beaconChatId = s.beaconChatId,
            serverApiId = s.serverApiId,
            serverApiHash = s.serverApiHash,
            customApiId = s.customApiId,
            customApiHash = s.customApiHash,
            dbEpochId = s.dbEpochId,
            devicePsk = s.devicePsk?.copyOf(),
            userPsk = s.userPsk?.copyOf(),
            pendingPairPsk = s.pendingPairPsk?.copyOf(),
            localDbKey = s.localDbKey?.copyOf(),
            r2SnapshotPublicUrl = s.r2SnapshotPublicUrl,
            adminEscrowX25519PubkeyB64u = s.adminEscrowX25519PubkeyB64u,
            isVip = s.isVip
        )
    }

    private fun getSnapshotLocked(): VaultSnapshot {
        cachedSnapshot?.let { return it }
        val loaded = loadFromDiskOrCreateNewLocked()
        cachedSnapshot = loaded
        return loaded
    }

    fun getSnapshot(): VaultSnapshot {
        return synchronized(lock) {
            copySnapshotDefensive(getSnapshotLocked())
        }
    }

    /**
     * Returns a defensive 32-byte copy of the hardware-vault-protected SQLCipher KEK/passphrase
     * for `TeleportLocalCatalogDb`. Caller MUST zeroize the returned `ByteArray` immediately after use.
     */
    fun getOrCreateLocalDbKey(): ByteArray {
        return synchronized(lock) {
            val current = getSnapshotLocked()
            val existing = current.localDbKey
            if (existing != null && existing.size == TeleportCrypto.KEY_BYTES_256) {
                return existing.copyOf()
            }
            val freshKey = TeleportCrypto.randomBytes(TeleportCrypto.KEY_BYTES_256)
            try {
                persistSnapshotLocked(current.copy(localDbKey = freshKey))
            } catch (err: Throwable) {
                Arrays.fill(freshKey, 0.toByte())
                throw err
            }
            freshKey.copyOf()
        }
    }

    fun getOrCreateDeviceIdentity(): DeviceIdentity {
        return synchronized(lock) {
            val snap = getSnapshotLocked()
            DeviceIdentity(
                deviceId = snap.deviceId,
                ed25519PrivateKey = snap.ed25519PrivateKey.copyOf(),
                ed25519PublicKey = snap.ed25519PublicKey.copyOf(),
                x25519PrivateKey = snap.x25519PrivateKey.copyOf(),
                x25519PublicKey = snap.x25519PublicKey.copyOf()
            )
        }
    }

    fun getLiveAppKey(keyVersion: Int): ByteArray? {
        return synchronized(lock) {
            getSnapshotLocked().liveAppKeys[keyVersion]?.copyOf()
        }
    }

    fun getCurrentKeyVersion(): Int {
        return synchronized(lock) {
            getSnapshotLocked().currentKeyVersion
        }
    }

    fun getHighestSeenKeyVersion(): Int {
        return synchronized(lock) {
            getSnapshotLocked().highestSeenKeyVersion
        }
    }

    /**
     * Enforces monotonic `key_version` progression against server rollback/downgrade attacks.
     * Throws `SecurityException` if `serverKeyVersion < highestSeenKeyVersion`.
     * Returns `true` if the local vault already holds the Live-App-Key for `serverKeyVersion`.
     */
    fun verifyAndUpdateMonotonicKeyVersion(serverKeyVersion: Int): Boolean {
        if (serverKeyVersion < 1) return false
        return synchronized(lock) {
            val current = getSnapshotLocked()
            if (current.highestSeenKeyVersion > 0 && serverKeyVersion < current.highestSeenKeyVersion) {
                throw SecurityException(
                    "Key-version rollback detected: server reported v$serverKeyVersion, local highest seen is v${current.highestSeenKeyVersion}"
                )
            }
            if (serverKeyVersion > current.highestSeenKeyVersion) {
                persistSnapshotLocked(current.copy(highestSeenKeyVersion = serverKeyVersion))
            }
            current.liveAppKeys.containsKey(serverKeyVersion)
        }
    }

    fun getAllLiveAppKeys(): Map<Int, ByteArray> {
        return synchronized(lock) {
            getSnapshotLocked().liveAppKeys.mapValues { it.value.copyOf() }
        }
    }

    fun hasAnyLiveAppKey(): Boolean {
        return synchronized(lock) {
            getSnapshotLocked().liveAppKeys.isNotEmpty()
        }
    }

    fun getUserPrivateKey(): ByteArray? {
        return synchronized(lock) {
            getSnapshotLocked().userPrivateKey?.copyOf()
        }
    }

    fun getDevicePsk(): ByteArray? {
        return synchronized(lock) {
            getSnapshotLocked().devicePsk?.copyOf()
        }
    }

    fun getUserPsk(): ByteArray? {
        return synchronized(lock) {
            getSnapshotLocked().userPsk?.copyOf()
        }
    }

    fun getPendingPairPsk(): ByteArray? {
        return synchronized(lock) {
            getSnapshotLocked().pendingPairPsk?.copyOf()
        }
    }

    private fun isAllZeroBytes(bytes: ByteArray): Boolean {
        var acc = 0
        for (b in bytes) {
            acc = acc or (b.toInt() and 0xFF)
        }
        return acc == 0
    }

    private fun requireValidKey32(bytes: ByteArray, label: String) {
        require(bytes.size == TeleportCrypto.KEY_BYTES_256) { "$label must be 32 bytes" }
        if (isAllZeroBytes(bytes)) {
            throw SecurityException("$label must not be all-zero")
        }
    }

    fun savePendingPairPsk(pairPsk32: ByteArray) {
        synchronized(lock) {
            requireValidKey32(pairPsk32, "pair_psk")
            val current = getSnapshotLocked()
            val copy = pairPsk32.copyOf()
            try {
                persistSnapshotLocked(current.copy(pendingPairPsk = copy))
            } catch (err: Throwable) {
                Arrays.fill(copy, 0.toByte())
                throw err
            }
            current.pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun clearPendingPairPsk() {
        synchronized(lock) {
            val current = getSnapshotLocked()
            val old = current.pendingPairPsk ?: return
            persistSnapshotLocked(current.copy(pendingPairPsk = null))
            Arrays.fill(old, 0.toByte())
        }
    }

    fun clearPendingPairPskIfMatches(expectedPairPsk32: ByteArray) {
        synchronized(lock) {
            val current = getSnapshotLocked()
            val old = current.pendingPairPsk ?: return
            if (!java.security.MessageDigest.isEqual(old, expectedPairPsk32)) {
                return
            }
            persistSnapshotLocked(current.copy(pendingPairPsk = null))
            Arrays.fill(old, 0.toByte())
        }
    }

    fun getSessionToken(): String? {
        return synchronized(lock) {
            getSnapshotLocked().sessionToken
        }
    }

    fun getUserHash(): String? {
        return synchronized(lock) {
            getSnapshotLocked().userHash
        }
    }

    fun getR2SnapshotPublicUrl(): String? {
        return synchronized(lock) {
            getSnapshotLocked().r2SnapshotPublicUrl
        }
    }

    fun getAdminEscrowX25519PubkeyB64u(): String? {
        return synchronized(lock) {
            getSnapshotLocked().adminEscrowX25519PubkeyB64u
        }
    }

    fun isVipUser(): Boolean {
        return synchronized(lock) {
            val s = getSnapshotLocked()
            s.isVip || (s.liveAppKeys.isNotEmpty() && !s.userHash.isNullOrBlank())
        }
    }

    fun updateR2SnapshotPublicUrl(rawUrl: String?) {
        synchronized(lock) {
            val normalized = if (rawUrl.isNullOrBlank()) {
                null
            } else {
                TeleportCryptoV2.normalizePublicHttpsOriginUrl(rawUrl) ?: return
            }
            val current = getSnapshotLocked()
            if (current.r2SnapshotPublicUrl == normalized) return
            persistSnapshotLocked(current.copy(r2SnapshotPublicUrl = normalized))
        }
    }

    /**
     * Re-reads the persisted encrypted vault directly from disk and verifies that `liveAppKeys[keyVersion]`
     * survived the hardware keystore wrap + atomic fsync/rename intact (required before sending `/welcome/ack`).
     */
    fun verifyLiveAppKeyPersistedReadback(keyVersion: Int, expectedKey32: ByteArray): Boolean {
        if (keyVersion < 1 || expectedKey32.size != TeleportCrypto.KEY_BYTES_256) return false
        return synchronized(lock) {
            ensureClockValidBeforeKeystore()
            val file = vaultFile()
            if (!file.exists() || file.length() <= 0L || file.length() > MAX_VAULT_FILE_BYTES) {
                return@synchronized false
            }
            var decryptedBytes: ByteArray? = null
            var readback: VaultSnapshot? = null
            try {
                decryptedBytes = decryptWithHardwareKey(file.readBytes())
                readback = parseSnapshotJson(String(decryptedBytes, Charsets.UTF_8))
                val diskKey = readback.liveAppKeys[keyVersion] ?: return@synchronized false
                TeleportCryptoV2.constantTimeEquals(diskKey, expectedKey32)
            } catch (_: Exception) {
                false
            } finally {
                decryptedBytes?.let { Arrays.fill(it, 0.toByte()) }
                readback?.zeroizeSensitiveCopies()
            }
        }
    }

    /**
     * Atomically persists a validated K1/K2 `WelcomeEnvelopePayloadV1` (from Welcome Invite, Club Card,
     * or Live-Pairing) into the hardware-backed Keystore vault.
     * Enforces TOFU `admin_ed25519_pubkey` pinning, monotonic `key_version`, and strict Leaf TV `user_psk == null`.
     */
    fun saveWelcomeEnvelopeMaterial(
        payload: TeleportCryptoV2.WelcomeEnvelopePayloadV1,
        userHash: String,
        sessionToken: String?,
        isLeafTvDevice: Boolean,
        allowTofuReplace: Boolean = false
    ) {
        synchronized(lock) {
            val validated = TeleportCryptoV2.validateWelcomeEnvelopePayloadV1(payload)
            require(userHash.isNotBlank()) { "userHash must not be blank" }
            if (isLeafTvDevice && (validated.deviceTier != "leaf" || validated.userPskB64u != null)) {
                throw SecurityException("WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK")
            }

            val current = getSnapshotLocked()
            val canonicalAdminPub = TeleportCrypto.encodeBase64Url(
                TeleportCryptoV2.decodeEd25519PublicKey32(validated.adminEd25519Pubkey, "admin_ed25519_pubkey")
            )
            val existingAdminPub = current.adminEd25519PubkeyB64u?.trim()?.ifBlank { null }
            if (!allowTofuReplace && existingAdminPub != null) {
                val existingCanonical = try {
                    val b = TeleportCrypto.decodeBase64Url(existingAdminPub)
                    if (b.size == 32) TeleportCrypto.encodeBase64Url(b) else existingAdminPub
                } catch (_: Exception) {
                    existingAdminPub
                }
                if (existingCanonical != canonicalAdminPub) {
                    throw TofuAdminKeyMismatchException(
                        pinnedPubkeyB64u = existingCanonical,
                        serverPubkeyB64u = canonicalAdminPub
                    )
                }
            }

            val isSameUser = current.userHash.isNullOrBlank() || current.userHash == userHash
            val baselineHighest = if (isSameUser) current.highestSeenKeyVersion else 0
            if (baselineHighest > 0 && validated.activeAppKeyVersion < baselineHighest) {
                throw SecurityException(
                    "Key-version rollback detected in welcome envelope: v${validated.activeAppKeyVersion} < v$baselineHighest"
                )
            }

            val mergedAppKeys = if (isSameUser) current.liveAppKeys.toMutableMap() else mutableMapOf()
            val overwrittenKeys = mutableListOf<ByteArray>()
            val newlyAllocated = mutableListOf<ByteArray>()
            try {
                for ((kv, b64u) in validated.appKeys) {
                    val raw = TeleportCryptoV2.decodeRawPublicKey32(b64u, "welcome_app_key_v$kv")
                    newlyAllocated.add(raw)
                    if (isSameUser) {
                        current.liveAppKeys[kv]?.let { overwrittenKeys.add(it) }
                    }
                    mergedAppKeys[kv] = raw
                }
                val userKeyBytes = TeleportCryptoV2.decodeRawPublicKey32(validated.userKeyB64u, "welcome_user_key")
                newlyAllocated.add(userKeyBytes)

                // Strictly forbid user_psk persistence on Leaf/TV devices (CONTRACT.md §5.2 #4)
                val isLeafTarget = isLeafTvDevice || validated.deviceTier == "leaf"
                val userPskBytes: ByteArray? = if (!isLeafTarget && validated.deviceTier == "trusted" && validated.userPskB64u != null) {
                    TeleportCryptoV2.decodeRawPublicKey32(validated.userPskB64u, "welcome_user_psk")
                        .also { newlyAllocated.add(it) }
                } else {
                    null
                }
                val devicePskBytes: ByteArray? = when {
                    isLeafTarget -> null
                    userPskBytes != null -> TeleportCryptoV2.deriveDevicePsk(userPskBytes, userHash, current.deviceId)
                        .also { newlyAllocated.add(it) }
                    isSameUser -> current.devicePsk
                    else -> null
                }

                val effectiveKv = maxOf(validated.activeAppKeyVersion, mergedAppKeys.keys.maxOrNull() ?: 1)
                val effectiveR2Url = if (isSameUser) {
                    validated.r2SnapshotPublicUrl ?: current.r2SnapshotPublicUrl
                } else {
                    validated.r2SnapshotPublicUrl
                }
                val effectiveEscrow = if (isSameUser) {
                    validated.adminEscrowX25519Pubkey ?: current.adminEscrowX25519PubkeyB64u
                } else {
                    validated.adminEscrowX25519Pubkey
                }

                val updated = current.copy(
                    userHash = userHash,
                    sessionToken = if (!sessionToken.isNullOrBlank()) {
                        sessionToken
                    } else if (isSameUser) {
                        current.sessionToken
                    } else {
                        null
                    },
                    adminEd25519PubkeyB64u = canonicalAdminPub,
                    adminEscrowX25519PubkeyB64u = effectiveEscrow,
                    r2SnapshotPublicUrl = effectiveR2Url,
                    currentKeyVersion = effectiveKv,
                    highestSeenKeyVersion = maxOf(baselineHighest, effectiveKv),
                    liveAppKeys = mergedAppKeys,
                    userPrivateKey = userKeyBytes,
                    dbEpochId = if (isSameUser) current.dbEpochId else null,
                    devicePsk = devicePskBytes,
                    userPsk = userPskBytes,
                    pendingPairPsk = null,
                    isVip = true
                )
                persistSnapshotLocked(updated)
            } catch (err: Throwable) {
                newlyAllocated.forEach { Arrays.fill(it, 0.toByte()) }
                throw err
            }
            if (!isSameUser) {
                current.liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
            } else {
                overwrittenKeys.forEach { Arrays.fill(it, 0.toByte()) }
                if (isLeafTvDevice || validated.deviceTier == "leaf") {
                    current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
                    current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                } else if (validated.deviceTier == "trusted" && validated.userPskB64u != null) {
                    current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
                    current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                }
            }
            current.userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            current.pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun getTofuConfig(): TofuVaultConfig? {
        return synchronized(lock) {
            val s = getSnapshotLocked()
            val adminPub = s.adminEd25519PubkeyB64u
            val beacon = s.beaconChatId
            if (!adminPub.isNullOrBlank() && !beacon.isNullOrBlank()) {
                TofuVaultConfig(
                    adminEd25519PubkeyB64u = adminPub,
                    beaconChatId = beacon,
                    apiId = s.serverApiId,
                    apiHash = s.serverApiHash
                )
            } else {
                null
            }
        }
    }

    /**
     * Resolves the effective TDLib API credentials with strict priority:
     * 1. User-supplied custom credentials (`customApiId` / `customApiHash`) if valid
     *    (protects an active TDLib session from later server-side config changes).
     * 2. Server-provided credentials (`serverApiId` / `serverApiHash`) if valid.
     * 3. `null` if neither is configured.
     */
    fun resolveEffectiveTdLibCredentials(): ResolvedTdLibCredentials? {
        return synchronized(lock) {
            val s = getSnapshotLocked()
            val customId = s.customApiId
            val validCustomHash = normalizeValidTgApiHash(s.customApiHash)
            if (customId != null && isValidTgApiId(customId) && validCustomHash != null) {
                return ResolvedTdLibCredentials(
                    apiId = customId,
                    apiHash = validCustomHash,
                    source = TdLibCredentialSource.CUSTOM
                )
            }
            val serverId = s.serverApiId
            val validServerHash = normalizeValidTgApiHash(s.serverApiHash)
            if (serverId != null && isValidTgApiId(serverId) && validServerHash != null) {
                return ResolvedTdLibCredentials(
                    apiId = serverId,
                    apiHash = validServerHash,
                    source = TdLibCredentialSource.SERVER
                )
            }
            null
        }
    }

    /**
     * Returns ONLY server-provided Telegram API credentials (ignoring custom BYO credentials),
     * used to preview the fallback target before atomically clearing custom credentials.
     */
    fun getServerTdLibCredentials(): ResolvedTdLibCredentials? {
        return synchronized(lock) {
            val s = getSnapshotLocked()
            val serverId = s.serverApiId
            val validServerHash = normalizeValidTgApiHash(s.serverApiHash)
            if (serverId != null && isValidTgApiId(serverId) && validServerHash != null) {
                ResolvedTdLibCredentials(
                    apiId = serverId,
                    apiHash = validServerHash,
                    source = TdLibCredentialSource.SERVER
                )
            } else {
                null
            }
        }
    }

    /**
     * Returns ONLY user-supplied BYO Telegram API credentials (`customApiId`/`customApiHash`),
     * or `null` if none are stored. Never returns server-provided credentials.
     */
    fun getCustomTgApiCredentials(): Pair<Int, String>? {
        return synchronized(lock) {
            val s = getSnapshotLocked()
            val customId = s.customApiId
            val validCustomHash = normalizeValidTgApiHash(s.customApiHash)
            if (customId != null && isValidTgApiId(customId) && validCustomHash != null) {
                Pair(customId, validCustomHash)
            } else {
                null
            }
        }
    }

    fun hasCustomTgApiCredentials(): Boolean = getCustomTgApiCredentials() != null

    /**
     * Encrypts and stores user-supplied custom Telegram API credentials in AndroidKeyStore,
     * strictly separate from server-provided credentials. Never transmitted to the Worker.
     */
    fun setCustomTgApiCredentials(apiId: Int, apiHash: String): ResolvedTdLibCredentials {
        return synchronized(lock) {
            require(isValidTgApiId(apiId)) { "API-ID muss aus 4 bis 12 Ziffern bestehen." }
            val cleanHash = normalizeValidTgApiHash(apiHash)
                ?: throw IllegalArgumentException("API-Hash muss exakt 32 Hex-Zeichen (0-9, a-f) enthalten.")
            val current = getSnapshotLocked()
            val updated = current.copy(
                customApiId = apiId,
                customApiHash = cleanHash
            )
            persistSnapshotLocked(updated)
            ResolvedTdLibCredentials(
                apiId = apiId,
                apiHash = cleanHash,
                source = TdLibCredentialSource.CUSTOM
            )
        }
    }

    /**
     * Removes only the user-supplied custom Telegram API credentials, leaving server credentials untouched.
     */
    fun clearCustomTgApiCredentials() {
        synchronized(lock) {
            val current = getSnapshotLocked()
            if (current.customApiId == null && current.customApiHash == null) return
            val updated = current.copy(
                customApiId = null,
                customApiHash = null
            )
            persistSnapshotLocked(updated)
        }
    }

    /**
     * Updates ONLY the server-provided Telegram API credentials from `/api/tma/vault/config`,
     * never overwriting user-supplied `customApiId`/`customApiHash`.
     */
    fun updateServerTgApiCredentials(serverApiId: Int?, serverApiHash: String?) {
        synchronized(lock) {
            val validHash = normalizeValidTgApiHash(serverApiHash)
            val hasValidPair = isValidTgApiId(serverApiId) && validHash != null
            val nextServerId = if (hasValidPair) serverApiId else null
            val nextServerHash = if (hasValidPair) validHash else null
            val current = getSnapshotLocked()
            if (current.serverApiId == nextServerId && current.serverApiHash == nextServerHash) return
            val updated = current.copy(
                serverApiId = nextServerId,
                serverApiHash = nextServerHash
            )
            persistSnapshotLocked(updated)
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
        unwrappedUserPrivateKey: ByteArray,
        devicePsk: ByteArray? = null,
        userPsk: ByteArray? = null
    ) {
        synchronized(lock) {
            require(userHash.isNotBlank()) { "userHash must not be blank" }
            requireValidKey32(unwrappedUserPrivateKey, "User-Private-Key")
            if (devicePsk != null) {
                requireValidKey32(devicePsk, "device_psk")
            }
            if (userPsk != null) {
                requireValidKey32(userPsk, "user_psk")
            }
            val current = getSnapshotLocked()
            val isSameUser = current.userHash.isNullOrBlank() || current.userHash == userHash
            val isLeafReparing = devicePsk != null && userPsk == null
            val baselineHighest = if (isSameUser) current.highestSeenKeyVersion else 0
            if (baselineHighest > 0 && currentKeyVersion in 1 until baselineHighest) {
                throw SecurityException(
                    "Key-version rollback detected during pairing: server reported v$currentKeyVersion, local highest seen is v$baselineHighest"
                )
            }
            val mergedAppKeys = if (isSameUser) current.liveAppKeys.toMutableMap() else mutableMapOf()
            val overwrittenKeys = mutableListOf<ByteArray>()
            val newlyCopiedKeys = mutableListOf<ByteArray>()
            try {
                for ((kv, keyBytes) in unwrappedAppKeys) {
                    require(kv >= 1) { "Invalid key_version: $kv" }
                    requireValidKey32(keyBytes, "Live-App-Key v$kv")
                    if (isSameUser) {
                        current.liveAppKeys[kv]?.let { overwrittenKeys.add(it) }
                    }
                    val copy = keyBytes.copyOf()
                    newlyCopiedKeys.add(copy)
                    mergedAppKeys[kv] = copy
                }
                val copiedUserKey = unwrappedUserPrivateKey.copyOf()
                newlyCopiedKeys.add(copiedUserKey)
                val copiedDevicePsk = when {
                    devicePsk != null -> devicePsk.copyOf().also { newlyCopiedKeys.add(it) }
                    isSameUser -> current.devicePsk
                    else -> null
                }
                val copiedUserPsk = when {
                    userPsk != null -> userPsk.copyOf().also { newlyCopiedKeys.add(it) }
                    isLeafReparing -> null
                    isSameUser -> current.userPsk
                    else -> null
                }
                val effectiveKv = maxOf(currentKeyVersion, mergedAppKeys.keys.maxOrNull() ?: 1)
                val updated = current.copy(
                    userHash = userHash,
                    sessionToken = if (!sessionToken.isNullOrBlank()) {
                        sessionToken
                    } else if (isSameUser) {
                        current.sessionToken
                    } else {
                        null
                    },
                    currentKeyVersion = effectiveKv,
                    highestSeenKeyVersion = maxOf(baselineHighest, effectiveKv),
                    liveAppKeys = mergedAppKeys,
                    userPrivateKey = copiedUserKey,
                    dbEpochId = if (isSameUser) current.dbEpochId else null,
                    devicePsk = copiedDevicePsk,
                    userPsk = copiedUserPsk,
                    pendingPairPsk = null, // Always delete ephemeral pair_psk atomically after approval
                    r2SnapshotPublicUrl = if (isSameUser) current.r2SnapshotPublicUrl else null,
                    adminEscrowX25519PubkeyB64u = if (isSameUser) current.adminEscrowX25519PubkeyB64u else null,
                    isVip = if (isSameUser) (current.isVip || mergedAppKeys.isNotEmpty()) else mergedAppKeys.isNotEmpty()
                )
                persistSnapshotLocked(updated)
            } catch (err: Throwable) {
                newlyCopiedKeys.forEach { Arrays.fill(it, 0.toByte()) }
                throw err
            }
            if (!isSameUser) {
                current.liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
            } else {
                overwrittenKeys.forEach { Arrays.fill(it, 0.toByte()) }
                if (devicePsk != null) current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
                if (userPsk != null || isLeafReparing) current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
            }
            current.userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            current.pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun saveLiveAppKeys(
        newAppKeys: Map<Int, ByteArray>,
        currentKeyVersion: Int? = null,
        unwrappedUserPrivateKey: ByteArray? = null,
        devicePsk: ByteArray? = null,
        userPsk: ByteArray? = null
    ) {
        synchronized(lock) {
            val current = getSnapshotLocked()
            if (currentKeyVersion != null && current.highestSeenKeyVersion > 0 && currentKeyVersion in 1 until current.highestSeenKeyVersion) {
                throw SecurityException(
                    "Key-version rollback detected: server reported v$currentKeyVersion, local highest seen is v${current.highestSeenKeyVersion}"
                )
            }
            val merged = current.liveAppKeys.toMutableMap()
            val overwrittenKeys = mutableListOf<ByteArray>()
            val newlyCopiedKeys = mutableListOf<ByteArray>()
            try {
                for ((kv, keyBytes) in newAppKeys) {
                    require(kv >= 1) { "Invalid key_version: $kv" }
                    requireValidKey32(keyBytes, "Live-App-Key v$kv")
                    val prevKey = current.liveAppKeys[kv]
                    if (prevKey != null) {
                        overwrittenKeys.add(prevKey)
                    }
                    val copy = keyBytes.copyOf()
                    newlyCopiedKeys.add(copy)
                    merged[kv] = copy
                }
                val copiedUserKey = if (unwrappedUserPrivateKey != null) {
                    requireValidKey32(unwrappedUserPrivateKey, "User-Private-Key")
                    current.userPrivateKey?.let { overwrittenKeys.add(it) }
                    unwrappedUserPrivateKey.copyOf().also { newlyCopiedKeys.add(it) }
                } else {
                    current.userPrivateKey
                }
                val copiedDevicePsk = if (devicePsk != null) {
                    requireValidKey32(devicePsk, "device_psk")
                    current.devicePsk?.let { overwrittenKeys.add(it) }
                    devicePsk.copyOf().also { newlyCopiedKeys.add(it) }
                } else {
                    current.devicePsk
                }
                val copiedUserPsk = if (userPsk != null) {
                    requireValidKey32(userPsk, "user_psk")
                    current.userPsk?.let { overwrittenKeys.add(it) }
                    userPsk.copyOf().also { newlyCopiedKeys.add(it) }
                } else {
                    current.userPsk
                }
                val maxKv = currentKeyVersion ?: merged.keys.maxOrNull() ?: current.currentKeyVersion
                val effectiveKv = maxOf(current.currentKeyVersion, maxKv)
                val updated = current.copy(
                    liveAppKeys = merged,
                    currentKeyVersion = effectiveKv,
                    highestSeenKeyVersion = maxOf(current.highestSeenKeyVersion, effectiveKv),
                    userPrivateKey = copiedUserKey,
                    devicePsk = copiedDevicePsk,
                    userPsk = copiedUserPsk
                )
                persistSnapshotLocked(updated)
            } catch (err: Throwable) {
                newlyCopiedKeys.forEach { Arrays.fill(it, 0.toByte()) }
                throw err
            }
            overwrittenKeys.forEach { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun updateSessionToken(sessionToken: String, dbEpochId: String? = null) {
        synchronized(lock) {
            require(sessionToken.isNotBlank()) { "sessionToken must not be blank" }
            val current = getSnapshotLocked()
            val updated = current.copy(
                sessionToken = sessionToken,
                dbEpochId = dbEpochId ?: current.dbEpochId
            )
            persistSnapshotLocked(updated)
        }
    }

    /**
     * Enforces TOFU (Trust-On-First-Use) pinning for `admin_ed25519_pubkey` and `beacon_chat_id`,
     * and stores optional server `api_id` and `api_hash` fetched dynamically from `GET /api/tma/vault/config`.
     * Never overwrites user-supplied `customApiId`/`customApiHash`.
     */
    fun pinOrVerifyTofuVaultConfig(
        adminEd25519PubkeyB64u: String,
        beaconChatId: String,
        apiId: Int?,
        apiHash: String?
    ): TofuVaultConfig {
        return synchronized(lock) {
            val cleanAdminPub = adminEd25519PubkeyB64u.trim()
            val cleanBeacon = beaconChatId.trim()
            require(cleanAdminPub.isNotEmpty()) { "admin_ed25519_pubkey missing in vault config" }
            val adminPubBytes = TeleportCrypto.decodeBase64Url(cleanAdminPub)
            require(adminPubBytes.size == 32) { "admin_ed25519_pubkey must decode to 32 bytes" }
            val canonicalAdminPub = TeleportCrypto.encodeBase64Url(adminPubBytes)

            val validServerHash = normalizeValidTgApiHash(apiHash)
            val hasValidServerCreds = isValidTgApiId(apiId) && validServerHash != null
            val nextServerApiId = if (hasValidServerCreds) apiId else null
            val nextServerApiHash = if (hasValidServerCreds) validServerHash else null

            val current = getSnapshotLocked()
            val existingAdminPubRaw = current.adminEd25519PubkeyB64u?.trim()
            val existingAdminPubCanonical = if (!existingAdminPubRaw.isNullOrBlank()) {
                try {
                    val existingBytes = TeleportCrypto.decodeBase64Url(existingAdminPubRaw)
                    if (existingBytes.size == 32) TeleportCrypto.encodeBase64Url(existingBytes) else existingAdminPubRaw
                } catch (_e: Exception) {
                    existingAdminPubRaw
                }
            } else {
                null
            }
            if (!existingAdminPubCanonical.isNullOrBlank() && existingAdminPubCanonical != canonicalAdminPub) {
                throw TofuAdminKeyMismatchException(
                    pinnedPubkeyB64u = existingAdminPubCanonical,
                    serverPubkeyB64u = canonicalAdminPub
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
                adminEd25519PubkeyB64u = canonicalAdminPub,
                beaconChatId = effectiveBeacon,
                serverApiId = nextServerApiId,
                serverApiHash = nextServerApiHash
            )
            persistSnapshotLocked(updated)
            TofuVaultConfig(
                adminEd25519PubkeyB64u = canonicalAdminPub,
                beaconChatId = effectiveBeacon,
                apiId = nextServerApiId,
                apiHash = nextServerApiHash
            )
        }
    }

    /**
     * Returns true if this device currently holds an active telegram-free `br_` account
     * with live catalog keys (`liveAppKeys`). Used to protect working `br_` accounts against
     * accidental silent rotation/wipe when another invite/club card triggers `409 DEVICE_ID_CONFLICT`.
     */
    fun hasActiveLocalBrAccountWithLiveKeys(): Boolean {
        synchronized(lock) {
            val snap = getSnapshotLocked()
            val uh = snap.userHash?.trim().orEmpty()
            return uh.startsWith("br_") && snap.liveAppKeys.isNotEmpty()
        }
    }

    /**
     * Rotates ONLY the device identity (`deviceId`, Ed25519/X25519 keypairs) and clears session/app keys,
     * strictly preserving `localDbKey` (SQLCipher catalog), `adminEd25519PubkeyB64u`/`beaconChatId` (TOFU pin),
     * server API config, and user-supplied BYO Telegram credentials.
     */
    fun rotateDeviceIdentityOnly() {
        synchronized(lock) {
            val current = getSnapshotLocked()
            val edPair = TeleportCrypto.generateEd25519KeyPair()
            val xPair = TeleportCrypto.generateX25519KeyPair()
            val rotated = VaultSnapshot(
                deviceId = "dev_" + UUID.randomUUID().toString().replace("-", ""),
                ed25519PrivateKey = edPair.privateKey,
                ed25519PublicKey = edPair.publicKey,
                x25519PrivateKey = xPair.privateKey,
                x25519PublicKey = xPair.publicKey,
                liveAppKeys = emptyMap(),
                currentKeyVersion = 1,
                highestSeenKeyVersion = 0,
                userPrivateKey = null,
                sessionToken = null,
                userHash = null,
                adminEd25519PubkeyB64u = current.adminEd25519PubkeyB64u,
                beaconChatId = current.beaconChatId,
                serverApiId = current.serverApiId,
                serverApiHash = current.serverApiHash,
                customApiId = current.customApiId,
                customApiHash = current.customApiHash,
                dbEpochId = null,
                devicePsk = null,
                userPsk = null,
                pendingPairPsk = null,
                localDbKey = current.localDbKey,
                r2SnapshotPublicUrl = current.r2SnapshotPublicUrl,
                adminEscrowX25519PubkeyB64u = current.adminEscrowX25519PubkeyB64u,
                isVip = false
            )
            try {
                persistSnapshotLocked(rotated)
            } catch (err: Throwable) {
                Arrays.fill(edPair.privateKey, 0.toByte())
                Arrays.fill(xPair.privateKey, 0.toByte())
                throw err
            }
            Arrays.fill(current.ed25519PrivateKey, 0.toByte())
            Arrays.fill(current.x25519PrivateKey, 0.toByte())
            current.liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
            current.userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
            current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
            current.pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun clearSessionAndKeys(preserveDeviceIdentity: Boolean = true) {
        synchronized(lock) {
            if (!preserveDeviceIdentity) {
                cachedSnapshot?.zeroizeSensitiveCopies()
                vaultFile().delete()
                vaultTmpFile().delete()
                cachedSnapshot = null
                loadFromDiskOrCreateNewLocked().also { cachedSnapshot = it }
                return
            }
            val current = getSnapshotLocked()
            val cleared = VaultSnapshot(
                deviceId = current.deviceId,
                ed25519PrivateKey = current.ed25519PrivateKey,
                ed25519PublicKey = current.ed25519PublicKey,
                x25519PrivateKey = current.x25519PrivateKey,
                x25519PublicKey = current.x25519PublicKey,
                liveAppKeys = emptyMap(),
                currentKeyVersion = 1,
                highestSeenKeyVersion = 0,
                userPrivateKey = null,
                sessionToken = null,
                userHash = null,
                adminEd25519PubkeyB64u = current.adminEd25519PubkeyB64u,
                beaconChatId = current.beaconChatId,
                serverApiId = current.serverApiId,
                serverApiHash = current.serverApiHash,
                customApiId = current.customApiId,
                customApiHash = current.customApiHash,
                dbEpochId = null,
                devicePsk = null,
                userPsk = null,
                pendingPairPsk = null,
                localDbKey = current.localDbKey,
                r2SnapshotPublicUrl = current.r2SnapshotPublicUrl,
                adminEscrowX25519PubkeyB64u = current.adminEscrowX25519PubkeyB64u,
                isVip = false
            )
            persistSnapshotLocked(cleared)
            current.liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
            current.userPrivateKey?.let { Arrays.fill(it, 0.toByte()) }
            current.devicePsk?.let { Arrays.fill(it, 0.toByte()) }
            current.userPsk?.let { Arrays.fill(it, 0.toByte()) }
            current.pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun resetTofuPinForServerSwitch() {
        synchronized(lock) {
            val current = getSnapshotLocked()
            if (current.adminEd25519PubkeyB64u == null &&
                current.beaconChatId == null &&
                current.serverApiId == null &&
                current.serverApiHash == null &&
                current.r2SnapshotPublicUrl == null &&
                current.adminEscrowX25519PubkeyB64u == null
            ) {
                return
            }
            persistSnapshotLocked(
                current.copy(
                    adminEd25519PubkeyB64u = null,
                    beaconChatId = null,
                    serverApiId = null,
                    serverApiHash = null,
                    r2SnapshotPublicUrl = null,
                    adminEscrowX25519PubkeyB64u = null
                )
            )
        }
    }

    private fun loadFromDiskOrCreateNewLocked(): VaultSnapshot {
        // Pre-NTP Guard: never touch AndroidKeyStore or trigger vault wipe/recreation on 1970 RTC reset
        ensureClockValidBeforeKeystore()

        val file = vaultFile()
        if (file.exists() && file.length() > 0L) {
            var lastTransientErr: Exception? = null
            var isPermanentCorruption = false
            for (attempt in 0..2) {
                var decryptedBytes: ByteArray? = null
                try {
                    val fileLen = file.length()
                    if (fileLen > MAX_VAULT_FILE_BYTES) {
                        throw IllegalArgumentException("Keystore vault file exceeds safe maximum size: $fileLen")
                    }
                    val encryptedBytes = file.readBytes()
                    decryptedBytes = decryptWithHardwareKey(encryptedBytes)
                    return parseSnapshotJson(String(decryptedBytes, Charsets.UTF_8))
                } catch (e: ClockNotSyncedException) {
                    throw e
                } catch (e: Exception) {
                    if (!isClockValidForKeystore()) {
                        throw ClockNotSyncedException("Keystore-Fehler bei unsynchronisierter Geräteuhr – kein Auto-Wipe.")
                    }
                    val permanent = e is AEADBadTagException ||
                        e is KeyPermanentlyInvalidatedException ||
                        e is IllegalArgumentException ||
                        e is JSONException
                    if (permanent) {
                        isPermanentCorruption = true
                        break
                    }
                    lastTransientErr = e
                    if (attempt < 2) {
                        try {
                            Thread.sleep(150L)
                        } catch (_ie: InterruptedException) {
                            Thread.currentThread().interrupt()
                            throw e
                        }
                    }
                } finally {
                    decryptedBytes?.let { Arrays.fill(it, 0.toByte()) }
                }
            }
            if (!isPermanentCorruption && lastTransientErr != null) {
                throw lastTransientErr
            }
            // Genuine cryptographic/structural corruption: back up old file before recreating vault
            try {
                val backupFile = File(
                    appContext.noBackupFilesDir,
                    "teleport_v1_keystore_vault.bin.corrupt.${System.currentTimeMillis()}.bak"
                )
                if (!file.renameTo(backupFile)) {
                    file.copyTo(backupFile, overwrite = true)
                    file.delete()
                }
            } catch (_bakErr: Exception) {
            }
        }
        val edPair = TeleportCrypto.generateEd25519KeyPair()
        val xPair = TeleportCrypto.generateX25519KeyPair()
        val localDbKey = TeleportCrypto.randomBytes(TeleportCrypto.KEY_BYTES_256)
        val fresh = VaultSnapshot(
            deviceId = "dev_" + UUID.randomUUID().toString().replace("-", ""),
            ed25519PrivateKey = edPair.privateKey,
            ed25519PublicKey = edPair.publicKey,
            x25519PrivateKey = xPair.privateKey,
            x25519PublicKey = xPair.publicKey,
            liveAppKeys = emptyMap(),
            currentKeyVersion = 1,
            highestSeenKeyVersion = 0,
            userPrivateKey = null,
            sessionToken = null,
            userHash = null,
            adminEd25519PubkeyB64u = null,
            beaconChatId = null,
            serverApiId = null,
            serverApiHash = null,
            customApiId = null,
            customApiHash = null,
            dbEpochId = null,
            localDbKey = localDbKey
        )
        try {
            persistSnapshotLocked(fresh)
        } catch (err: Throwable) {
            fresh.zeroizeSensitiveCopies()
            throw err
        }
        return fresh
    }

    private fun persistSnapshotLocked(snapshot: VaultSnapshot) {
        val json = serializeSnapshotJson(snapshot)
        val plaintextBytes = json.toByteArray(Charsets.UTF_8)
        val encrypted = try {
            encryptWithHardwareKey(plaintextBytes)
        } finally {
            Arrays.fill(plaintextBytes, 0.toByte())
        }
        val dir = appContext.noBackupFilesDir
        if (!dir.exists()) {
            dir.mkdirs()
        }
        val tmp = vaultTmpFile()
        val target = vaultFile()
        atomicWriteBytes(target = target, tmp = tmp, bytes = encrypted)
        cachedSnapshot = snapshot
    }

    private fun serializeSnapshotJson(s: VaultSnapshot): String {
        val root = JSONObject()
        root.put("device_id", s.deviceId)
        root.put("ed25519_priv_b64u", TeleportCrypto.encodeBase64Url(s.ed25519PrivateKey))
        root.put("x25519_priv_b64u", TeleportCrypto.encodeBase64Url(s.x25519PrivateKey))
        root.put("current_key_version", s.currentKeyVersion)
        root.put("highest_seen_key_version", s.highestSeenKeyVersion)

        val appKeysObj = JSONObject()
        for ((kv, keyBytes) in s.liveAppKeys) {
            appKeysObj.put(kv.toString(), TeleportCrypto.encodeBase64Url(keyBytes))
        }
        root.put("live_app_keys", appKeysObj)

        s.userPrivateKey?.let {
            root.put("user_private_key_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.devicePsk?.let {
            root.put("device_psk_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.userPsk?.let {
            root.put("user_psk_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.pendingPairPsk?.let {
            root.put("pending_pair_psk_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.localDbKey?.let {
            root.put("local_db_key_b64u", TeleportCrypto.encodeBase64Url(it))
        }
        s.sessionToken?.let { root.put("session_token", it) }
        s.userHash?.let { root.put("user_hash", it) }
        s.adminEd25519PubkeyB64u?.let { root.put("admin_ed25519_pubkey", it) }
        s.beaconChatId?.let { root.put("beacon_chat_id", it) }
        s.serverApiId?.let { root.put("server_api_id", it) }
        s.serverApiHash?.let { root.put("server_api_hash", it) }
        s.customApiId?.let { root.put("custom_api_id", it) }
        s.customApiHash?.let { root.put("custom_api_hash", it) }
        s.dbEpochId?.let { root.put("db_epoch_id", it) }
        s.r2SnapshotPublicUrl?.let { root.put("r2_snapshot_public_url", it) }
        s.adminEscrowX25519PubkeyB64u?.let { root.put("admin_escrow_x25519_pubkey", it) }
        if (s.isVip) root.put("is_vip", true)
        return root.toString()
    }

    private fun parseSnapshotJson(jsonStr: String): VaultSnapshot {
        val root = JSONObject(jsonStr)
        val deviceId = root.getString("device_id")
        var edPriv: ByteArray? = null
        var xPriv: ByteArray? = null
        val appKeys = mutableMapOf<Int, ByteArray>()
        var userKey: ByteArray? = null
        var devicePsk: ByteArray? = null
        var userPsk: ByteArray? = null
        var pendingPairPsk: ByteArray? = null
        var localDbKey: ByteArray? = null
        try {
            edPriv = TeleportCrypto.decodeBase64Url(root.getString("ed25519_priv_b64u"))
            val edPub = TeleportCrypto.deriveEd25519PublicKey(edPriv)
            xPriv = TeleportCrypto.decodeBase64Url(root.getString("x25519_priv_b64u"))
            val xPub = TeleportCrypto.deriveX25519PublicKey(xPriv)
            val currentKv = root.optInt("current_key_version", 1).coerceAtLeast(1)

            val appKeysObj = root.optJSONObject("live_app_keys")
            if (appKeysObj != null) {
                val iter = appKeysObj.keys()
                while (iter.hasNext()) {
                    val k = iter.next()
                    val kv = k.toIntOrNull() ?: continue
                    if (kv < 1) continue
                    val keyB64u = appKeysObj.optString(k, "")
                    if (keyB64u.isNotBlank()) {
                        val decoded = TeleportCrypto.decodeBase64Url(keyB64u)
                        if (decoded.size == TeleportCrypto.KEY_BYTES_256) {
                            appKeys.put(kv, decoded)?.let { Arrays.fill(it, 0.toByte()) }
                        } else {
                            Arrays.fill(decoded, 0.toByte())
                        }
                    }
                }
            }
            // Backwards-compatible migration from legacy single-key vault fields (`live_app_key_b64u` / `app_key_b64u` -> v1)
            if (appKeys.isEmpty()) {
                val legacySingleB64u = root.optString("live_app_key_b64u", "")
                    .ifBlank { root.optString("app_key_b64u", "") }
                if (legacySingleB64u.isNotBlank()) {
                    val decoded = TeleportCrypto.decodeBase64Url(legacySingleB64u)
                    if (decoded.size == TeleportCrypto.KEY_BYTES_256) {
                        appKeys[1] = decoded
                    } else {
                        Arrays.fill(decoded, 0.toByte())
                    }
                }
            }

            fun decodeOptionalKey32(field: String): ByteArray? {
                val b64u = root.optString(field, "")
                if (b64u.isBlank()) return null
                val decoded = TeleportCrypto.decodeBase64Url(b64u)
                return if (decoded.size == TeleportCrypto.KEY_BYTES_256) {
                    decoded
                } else {
                    Arrays.fill(decoded, 0.toByte())
                    null
                }
            }
            userKey = decodeOptionalKey32("user_private_key_b64u")
            devicePsk = decodeOptionalKey32("device_psk_b64u")
            userPsk = decodeOptionalKey32("user_psk_b64u")
            pendingPairPsk = decodeOptionalKey32("pending_pair_psk_b64u")
            localDbKey = decodeOptionalKey32("local_db_key_b64u")

            val rawServerApiId = when {
                root.has("server_api_id") && !root.isNull("server_api_id") -> root.optInt("server_api_id", 0)
                root.has("api_id") && !root.isNull("api_id") -> root.optInt("api_id", 0)
                else -> 0
            }.takeIf { isValidTgApiId(it) }
            val rawServerApiHash = normalizeValidTgApiHash(
                if (root.has("server_api_hash") && !root.isNull("server_api_hash")) {
                    root.optString("server_api_hash", "")
                } else if (root.has("api_hash") && !root.isNull("api_hash")) {
                    root.optString("api_hash", "")
                } else {
                    ""
                }
            )
            val serverPairValid = rawServerApiId != null && rawServerApiHash != null

            val rawCustomApiId = if (root.has("custom_api_id") && !root.isNull("custom_api_id")) {
                root.optInt("custom_api_id", 0).takeIf { isValidTgApiId(it) }
            } else {
                null
            }
            val rawCustomApiHash = normalizeValidTgApiHash(
                if (root.has("custom_api_hash") && !root.isNull("custom_api_hash")) {
                    root.optString("custom_api_hash", "")
                } else {
                    ""
                }
            )
            val customPairValid = rawCustomApiId != null && rawCustomApiHash != null

            val defaultHighestKv = maxOf(
                if (appKeys.isNotEmpty()) currentKv else 0,
                appKeys.keys.maxOrNull() ?: 0
            )
            val highestSeenKv = if (root.has("highest_seen_key_version") && !root.isNull("highest_seen_key_version")) {
                maxOf(root.optInt("highest_seen_key_version", defaultHighestKv), defaultHighestKv)
            } else {
                defaultHighestKv
            }

            return VaultSnapshot(
                deviceId = deviceId,
                ed25519PrivateKey = edPriv,
                ed25519PublicKey = edPub,
                x25519PrivateKey = xPriv,
                x25519PublicKey = xPub,
                liveAppKeys = appKeys,
                currentKeyVersion = currentKv,
                highestSeenKeyVersion = highestSeenKv,
                userPrivateKey = userKey,
                sessionToken = root.optString("session_token", "").ifBlank { null },
                userHash = root.optString("user_hash", "").ifBlank { null },
                adminEd25519PubkeyB64u = root.optString("admin_ed25519_pubkey", "").ifBlank { null },
                beaconChatId = root.optString("beacon_chat_id", "").ifBlank { null },
                serverApiId = if (serverPairValid) rawServerApiId else null,
                serverApiHash = if (serverPairValid) rawServerApiHash else null,
                customApiId = if (customPairValid) rawCustomApiId else null,
                customApiHash = if (customPairValid) rawCustomApiHash else null,
                dbEpochId = root.optString("db_epoch_id", "").ifBlank { null },
                devicePsk = devicePsk,
                userPsk = userPsk,
                pendingPairPsk = pendingPairPsk,
                localDbKey = localDbKey,
                r2SnapshotPublicUrl = TeleportCryptoV2.normalizePublicHttpsOriginUrl(
                    root.optString("r2_snapshot_public_url", "").ifBlank { null }
                ),
                adminEscrowX25519PubkeyB64u = root.optString("admin_escrow_x25519_pubkey", "").ifBlank { null },
                isVip = root.optBoolean("is_vip", false) ||
                    (appKeys.isNotEmpty() && !root.optString("user_hash", "").isNullOrBlank())
            )
        } catch (err: Throwable) {
            edPriv?.let { Arrays.fill(it, 0.toByte()) }
            xPriv?.let { Arrays.fill(it, 0.toByte()) }
            appKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
            userKey?.let { Arrays.fill(it, 0.toByte()) }
            devicePsk?.let { Arrays.fill(it, 0.toByte()) }
            userPsk?.let { Arrays.fill(it, 0.toByte()) }
            pendingPairPsk?.let { Arrays.fill(it, 0.toByte()) }
            localDbKey?.let { Arrays.fill(it, 0.toByte()) }
            throw err
        }
    }
}
