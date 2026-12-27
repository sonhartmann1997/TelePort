package com.teleport.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.drinkless.tdlib.Client
import org.drinkless.tdlib.TdApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.KeyStore
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * TelePort V1.5 – Step 4.6: Sequential Secondary-Account Keep-Alive Worker ("Schichtdienst").
 *
 * Guarantees zero permanent RAM overhead on 1-GB Fire TV devices:
 * - Never keeps two TDLib instances open at the same time.
 * - Immediately retries via `Result.retry()` if playback is active, an upload is running,
 *   or no unmetered Wi-Fi is connected.
 * - Stores isolated per-slot sessions exclusively under `noBackupFilesDir/tdlib_keepalive/acc_<slotId>`.
 */
class AccountKeepAliveWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    data class KeepAliveSlot(
        val slotId: String,
        val label: String,
        val lastWokenAtMs: Long,
        val lastStatus: String
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("slot_id", slotId)
            put("label", label)
            put("last_woken_at_ms", lastWokenAtMs)
            put("last_status", lastStatus)
        }
    }

    companion object {
        const val WORK_NAME = "teleport_v15_account_keepalive_14d"
        const val PREFS_NAME = "teleport_v15_account_keepalive_prefs"
        const val PLAYER_LOCK_FILENAME = "player_active.lock"
        private const val KEY_SLOTS_JSON = "slots_json"
        private const val KEY_DB_KEY_PREFIX = "enc_db_key_"
        private const val VAULT_STORE_ALIAS = "teleport_v15_keepalive_db_v1"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val PLAYER_LOCK_STALE_MS = 15L * 60L * 1000L
        private val SLOT_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,32}$")

        fun resolveIsolatedSlotDir(noBackupFilesDir: File, slotId: String): File {
            val clean = slotId.trim()
            require(SLOT_ID_REGEX.matches(clean)) { "INVALID_KEEPALIVE_SLOT_ID" }
            return File(File(noBackupFilesDir, "tdlib_keepalive"), "acc_$clean")
        }

        fun evaluateSafetyGate(
            playerActive: Boolean,
            uploadActive: Boolean,
            unmeteredWifi: Boolean
        ): Boolean {
            return !playerActive && !uploadActive && unmeteredWifi
        }

        fun isPlayerPlaybackActive(context: Context, nowMs: Long = System.currentTimeMillis()): Boolean {
            return try {
                val lock = File(context.applicationContext.noBackupFilesDir, PLAYER_LOCK_FILENAME)
                if (!lock.isFile) return false
                val writtenAt = lock.readText(Charsets.UTF_8).trim().toLongOrNull() ?: lock.lastModified()
                writtenAt > 0L && (nowMs - writtenAt) < PLAYER_LOCK_STALE_MS
            } catch (_e: Exception) {
                false
            }
        }

        fun isUnmeteredWifiConnected(context: Context): Boolean {
            return try {
                val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                    ?: return false
                val active = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(active) ?: return false
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            } catch (_e: Exception) {
                false
            }
        }

        fun schedulePeriodicKeepAlive(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.UNMETERED)
                .build()
            val req = PeriodicWorkRequestBuilder<AccountKeepAliveWorker>(14L, TimeUnit.DAYS)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }

        fun listSlots(context: Context): List<KeepAliveSlot> {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_SLOTS_JSON, "[]") ?: "[]"
            val arr = try {
                JSONArray(raw)
            } catch (_e: Exception) {
                return emptyList()
            }
            val out = mutableListOf<KeepAliveSlot>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("slot_id", "").trim()
                if (!SLOT_ID_REGEX.matches(id)) continue
                out.add(
                    KeepAliveSlot(
                        slotId = id,
                        label = obj.optString("label", id).trim().ifEmpty { id },
                        lastWokenAtMs = obj.optLong("last_woken_at_ms", 0L),
                        lastStatus = obj.optString("last_status", "Noch nicht geweckt")
                    )
                )
            }
            return out
        }

        fun listSlotsJsonString(context: Context): String {
            val arr = JSONArray()
            for (slot in listSlots(context)) {
                arr.put(slot.toJson())
            }
            return arr.toString()
        }

        fun addSlot(context: Context, slotId: String, label: String): KeepAliveSlot {
            val cleanId = slotId.trim()
            require(SLOT_ID_REGEX.matches(cleanId)) { "INVALID_KEEPALIVE_SLOT_ID" }
            val cleanLabel = label.trim().take(48).ifEmpty { cleanId }
            val appCtx = context.applicationContext
            val current = listSlots(appCtx).filterNot { it.slotId == cleanId }.toMutableList()
            val added = KeepAliveSlot(
                slotId = cleanId,
                label = cleanLabel,
                lastWokenAtMs = 0L,
                lastStatus = "Bereit für Schichtdienst"
            )
            current.add(added)
            saveSlots(appCtx, current)
            return added
        }

        fun removeSlot(context: Context, slotId: String) {
            val cleanId = slotId.trim()
            val appCtx = context.applicationContext
            val remaining = listSlots(appCtx).filterNot { it.slotId == cleanId }
            saveSlots(appCtx, remaining)
            appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_DB_KEY_PREFIX + cleanId)
                .apply()
            if (SLOT_ID_REGEX.matches(cleanId)) {
                try {
                    resolveIsolatedSlotDir(appCtx.noBackupFilesDir, cleanId).deleteRecursively()
                } catch (_e: Exception) {
                }
            }
        }

        fun recordSlotResult(context: Context, slotId: String, status: String, wokenAtMs: Long) {
            val appCtx = context.applicationContext
            val updated = listSlots(appCtx).map { slot ->
                if (slot.slotId == slotId) {
                    slot.copy(
                        lastWokenAtMs = if (wokenAtMs > 0L) wokenAtMs else slot.lastWokenAtMs,
                        lastStatus = status
                    )
                } else {
                    slot
                }
            }
            saveSlots(appCtx, updated)
        }

        private fun saveSlots(context: Context, slots: List<KeepAliveSlot>) {
            val arr = JSONArray()
            for (s in slots) arr.put(s.toJson())
            context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_SLOTS_JSON, arr.toString())
                .apply()
        }

        private fun getOrCreateSlotDbKey(context: Context, slotId: String): ByteArray {
            val vault = TelePortApplication.from(context).keystoreVault
            vault.ensureClockValidForExternalKeystore()
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val secretKey = try {
                val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
                (ks.getEntry(VAULT_STORE_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
                    ?: run {
                        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
                        gen.init(
                            KeyGenParameterSpec.Builder(
                                VAULT_STORE_ALIAS,
                                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                            )
                                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                                .setKeySize(256)
                                .setUserAuthenticationRequired(false)
                                .build()
                        )
                        gen.generateKey()
                    }
            } catch (e: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                throw e
            } catch (e: Exception) {
                if (!vault.isClockSyncedForKeystore()) {
                    throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                        "Geräteuhr während KeepAlive-Keystore-Zugriff nicht synchronisiert (Pre-NTP)."
                    )
                }
                throw IOException("KeepAlive-Keystore-Schlüssel konnte nicht geladen werden.", e)
            }

            val existingB64u = prefs.getString(KEY_DB_KEY_PREFIX + slotId, null)
            if (!existingB64u.isNullOrBlank()) {
                try {
                    val blob = TeleportCrypto.decodeBase64Url(existingB64u)
                    if (blob.size <= 12) {
                        throw IOException("Ungültige KeepAlive-Slot-Key-Blob-Größe (${blob.size} B).")
                    }
                    val iv = blob.copyOfRange(0, 12)
                    val ct = blob.copyOfRange(12, blob.size)
                    val dec = Cipher.getInstance("AES/GCM/NoPadding")
                    dec.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
                    val raw = dec.doFinal(ct)
                    if (raw.size != 32) {
                        raw.fill(0)
                        throw IOException("Entschlüsselter KeepAlive-Slot-Key hat ungültige Länge (${raw.size} B).")
                    }
                    return raw
                } catch (e: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                    throw e
                } catch (e: Exception) {
                    if (!vault.isClockSyncedForKeystore()) {
                        throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                            "Geräteuhr während KeepAlive-Slot-Key-Entschlüsselung nicht synchronisiert (Pre-NTP)."
                        )
                    }
                    // Never silently overwrite an existing encrypted slot DB key on decryption failure
                    throw IOException("KeepAlive-Slot-Key für $slotId konnte nicht entschlüsselt werden.", e)
                }
            }

            val newKey = TeleportCrypto.randomBytes(32)
            try {
                val enc = Cipher.getInstance("AES/GCM/NoPadding")
                enc.init(Cipher.ENCRYPT_MODE, secretKey)
                val ct = enc.doFinal(newKey)
                val combined = ByteArray(12 + ct.size)
                System.arraycopy(enc.iv, 0, combined, 0, 12)
                System.arraycopy(ct, 0, combined, 12, ct.size)
                val saved = prefs.edit()
                    .putString(KEY_DB_KEY_PREFIX + slotId, TeleportCrypto.encodeBase64Url(combined))
                    .commit()
                if (!saved) {
                    throw IOException("KeepAlive-Slot-Key für $slotId konnte nicht synchron gespeichert werden.")
                }
                return newKey
            } catch (err: Throwable) {
                newKey.fill(0)
                if (err is TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                    throw err
                }
                if (!vault.isClockSyncedForKeystore()) {
                    throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                        "Geräteuhr während KeepAlive-Slot-Key-Verschlüsselung nicht synchronisiert (Pre-NTP)."
                    )
                }
                throw err
            }
        }
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (!checkSafetyGateNow()) {
            return@withContext Result.retry()
        }
        val slots = listSlots(applicationContext)
        if (slots.isEmpty()) {
            return@withContext Result.success()
        }

        val creds = try {
            TelePortApplication.from(applicationContext)
                .keystoreVault
                .resolveEffectiveTdLibCredentials()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            return@withContext if (runAttemptCount < 8) Result.retry() else Result.failure()
        } ?: return@withContext Result.retry()

        val fmt = SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.GERMANY)
        for ((index, slot) in slots.withIndex()) {
            if (!checkSafetyGateNow()) {
                return@withContext Result.retry()
            }
            val slotDir = try {
                resolveIsolatedSlotDir(applicationContext.noBackupFilesDir, slot.slotId)
            } catch (_e: Exception) {
                continue
            }
            val wokenOk = try {
                wakeSingleSlotSequentially(slot.slotId, slotDir, creds.apiId, creds.apiHash)
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                return@withContext if (runAttemptCount < 8) Result.retry() else Result.failure()
            } catch (_e: Exception) {
                false
            }
            val nowMs = System.currentTimeMillis()
            if (wokenOk) {
                recordSlotResult(
                    applicationContext,
                    slot.slotId,
                    "Zuletzt erfolgreich geweckt am ${fmt.format(Date(nowMs))}",
                    nowMs
                )
            } else {
                recordSlotResult(
                    applicationContext,
                    slot.slotId,
                    "Wartet auf Erst-Login oder Timeout",
                    0L
                )
            }
            if (index < slots.lastIndex) {
                delay(2_000L)
            }
        }
        Result.success()
    }

    private fun checkSafetyGateNow(): Boolean {
        val activeTdLibClient = try {
            TelePortApplication.tdLibManager(applicationContext).hasActiveClient()
        } catch (_e: Exception) {
            false
        }
        return evaluateSafetyGate(
            playerActive = isPlayerPlaybackActive(applicationContext),
            uploadActive = TdLibUploadWorker.isUploadActive() || activeTdLibClient,
            unmeteredWifi = isUnmeteredWifiConnected(applicationContext)
        )
    }

    private suspend fun wakeSingleSlotSequentially(
        slotId: String,
        slotDir: File,
        apiId: Int,
        apiHash: String
    ): Boolean {
        val dbDir = File(slotDir, "db").apply { mkdirs() }
        val filesDir = File(slotDir, "files").apply { mkdirs() }
        val encKey = getOrCreateSlotDbKey(applicationContext, slotId)
        return try {
            val readyDeferred = CompletableDeferred<Boolean>()
            val closedDeferred = CompletableDeferred<Boolean>()
            val clientRef = java.util.concurrent.atomic.AtomicReference<Client?>(null)
            val waitParamsPending = java.util.concurrent.atomic.AtomicBoolean(false)
            val buildParams: () -> TdApi.SetTdlibParameters = {
                TdApi.SetTdlibParameters().apply {
                    useTestDc = false
                    databaseDirectory = dbDir.absolutePath
                    filesDirectory = filesDir.absolutePath
                    databaseEncryptionKey = encKey
                    useFileDatabase = false
                    useChatInfoDatabase = false
                    useMessageDatabase = false
                    useSecretChats = false
                    this.apiId = apiId
                    this.apiHash = apiHash
                    systemLanguageCode = Locale.getDefault().language.ifEmpty { "de" }
                    deviceModel = (Build.MODEL ?: "").ifEmpty { "TelePort KeepAlive" }
                    systemVersion = (Build.VERSION.RELEASE ?: "").ifEmpty { Build.VERSION.SDK_INT.toString() }
                    applicationVersion = BuildConfig.VERSION_NAME
                }
            }

            val updatesHandler = Client.ResultHandler { obj ->
                if (obj is TdApi.UpdateAuthorizationState) {
                    when (obj.authorizationState) {
                        is TdApi.AuthorizationStateWaitTdlibParameters -> {
                            val active = clientRef.get()
                            if (active != null) {
                                active.send(buildParams(), {}, {})
                            } else {
                                waitParamsPending.set(true)
                            }
                        }

                        is TdApi.AuthorizationStateReady -> {
                            if (!readyDeferred.isCompleted) readyDeferred.complete(true)
                        }

                        is TdApi.AuthorizationStateWaitPhoneNumber -> {
                            if (!readyDeferred.isCompleted) readyDeferred.complete(false)
                        }

                        is TdApi.AuthorizationStateClosed -> {
                            if (!closedDeferred.isCompleted) closedDeferred.complete(true)
                        }
                    }
                }
            }
            val errHandler = Client.ExceptionHandler { }

            val client = Client.create(updatesHandler, errHandler, errHandler)
            clientRef.set(client)
            if (waitParamsPending.compareAndSet(true, false)) {
                client.send(buildParams(), {}, {})
            }
            val isReady = withTimeoutOrNull(10_000L) { readyDeferred.await() } ?: false
            if (isReady) {
                val getMeDone = CompletableDeferred<Boolean>()
                client.send(TdApi.GetMe(), { getMeDone.complete(true) }, { getMeDone.complete(false) })
                withTimeoutOrNull(3_000L) { getMeDone.await() }

                val onlineDone = CompletableDeferred<Boolean>()
                client.send(
                    TdApi.SetOption("online", TdApi.OptionValueBoolean(true)),
                    { onlineDone.complete(true) },
                    { onlineDone.complete(false) }
                )
                withTimeoutOrNull(3_000L) { onlineDone.await() }
            }
            client.send(TdApi.Close(), {}, {})
            withTimeoutOrNull(5_000L) { closedDeferred.await() }
            isReady
        } finally {
            encKey.fill(0)
        }
    }
}
