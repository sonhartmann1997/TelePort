package com.teleport.app

import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.telephony.TelephonyManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.drinkless.tdlib.Client
import org.drinkless.tdlib.TdApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.KeyStore
import java.util.Arrays
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.ceil

/**
 * Teleport V1 – Process-Wide TDLib Singleton, Polymorphic 60s Ring Buffer & Fire TV Stability Engine.
 *
 * Implements strictly V1 requirements:
 * 1. Dynamic `api_id` & `api_hash` fetched after authentication from `GET /api/tma/vault/config` (never hardcoded!).
 * 2. Strict Fire TV path separation & lean parameters:
 *    - `filesDirectory` strictly under `File(context.cacheDir, "tdlib_files")` (ext4/f2fs for fast sparse files, OS-reclaimable).
 *    - `databaseDirectory` AND the encrypted minimal auth snapshot strictly under `File(context.noBackupFilesDir, "tdlib_db")`.
 *    - `useFileDatabase = false`, `useMessageDatabase = false`, `useChatInfoDatabase = false`, `useSecretChats = false`,
 *      real `Build.MODEL` and `Build.VERSION.RELEASE`.
 * 3. QR-Code login (`RequestQrCodeAuthentication`) preferred on Fire TV / Android TV + fallback to Phone/Code/2FA.
 * 4. Secondary Fire TV account registration: Once `AuthorizationStateReady` is reached, queries `GetMe().id`
 *    and reports it once via `POST /api/devices/self/delivery-target` (0 cleartext IDs in D1).
 * 5. `FLOOD_WAIT`-free Bot resolution: Caches `botChatId` for `active_bot_username`, verifies via `GetChat(savedBotChatId)`
 *    first, and invokes `SearchPublicChat(active_bot_username)` ONLY on first run, bot switch, or `400 Chat not found`.
 * 6. Polymorphic 60-second RAM ring buffer (`ConcurrentHashMap` + synchronized LRU with timestamp):
 *    Extracts caption & `TdApi.File` from every incoming `UpdateNewMessage` across all 4 media types:
 *    - `TdApi.MessageDocument` (`content.caption.text`, `content.document.document`) — encrypted `.bin` uploads
 *    - `TdApi.MessageVideo` (`content.caption.text`, `content.video.video`) — imported `result.json` legacy movies
 *    - `TdApi.MessageAnimation` (`content.caption.text`, `content.animation.animation`)
 *    - `TdApi.MessageAudio` (`content.caption.text`, `content.audio.audio`)
 *    Matches `"tp:"` prefix without EVER using Bot-API message IDs or `shl 20` in private 1:1 chats!
 * 7. Power-loss protection (`DATABASE_BROKEN` auto-recovery from encrypted auth snapshot in `noBackupFilesDir/tdlib_db`),
 *    `ConnectivityManager.NetworkCallback` (`SetNetworkType` + OkHttp `ConnectionPool.evictAll()`),
 *    persisted `FLOOD_WAIT` cooldowns (+20% safety buffer), and Startup-Janitor (cache files sparing upload staging
 *    + `DeleteMessages(botChatId, localMsgIds, true)` for leftover `tp:*` messages).
 */
typealias TdAuthUiState = TdLibManager.AuthUiState

class TdLibManager private constructor(
    context: Context,
    private val authClient: TeleportAuthClient,
    private val keystoreVault: TeleportKeystoreVault
) {

    companion object {
        private const val PREFS_NAME = "teleport_tdlib_singleton_prefs"
        private const val PREF_BOT_USERNAME = "cached_active_bot_username"
        private const val KEY_BOT_CHAT_ID = "cached_active_bot_chat_id"
        private const val PREF_REPORTED_DELIVERY_TG_ID = "reported_delivery_tg_user_id"
        private const val PREF_REPORTED_DELIVERY_USER_HASH = "reported_delivery_user_hash"
        private const val PREF_DB_ENC_BLOB_B64U = "tdlib_db_enc_key_blob_b64u"
        internal const val PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS = "flood_wait_global_until_ms"
        internal const val PREF_FLOOD_WAIT_MAP_JSON = "flood_wait_method_map_json"
        internal const val GLOBAL_FLOOD_WAIT_KEY = "global"
        private const val KEY_PREFER_QR_ON_LOGIN = "prefer_qr_on_login"
        private const val KEY_LAST_TDLIB_SESSION_API_ID = "tdlib_last_session_api_id"

        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val TDLIB_SNAPSHOT_STORE_ALIAS = "teleport_v1_tdlib_auth_snapshot_aes256gcm"
        private const val SNAPSHOT_MAGIC_VERSION: Byte = 0x01
        private val SNAPSHOT_AAD = "teleport_v1_tdlib_db_auth_snapshot_aad".toByteArray(Charsets.UTF_8)

        const val RING_BUFFER_TTL_MS = 60_000L
        private const val RING_BUFFER_MAX_ENTRIES = 256
        internal const val FILE_STATE_MAX_ENTRIES = 512
        private const val DEFAULT_TAG_AWAIT_TIMEOUT_MS = 3_500L
        private const val DEFAULT_RPC_TIMEOUT_MS = 20_000L
        private const val STALE_CACHE_FILE_MAX_AGE_MS = 15 * 60 * 1000L // 15 minutes
        internal const val ORPHAN_UPLOAD_STAGING_MAX_AGE_MS = 24L * 60L * 60L * 1000L // 24 hours
        internal const val UNSOLICITED_FLOOD_WAIT_METHOD = "update_err"
        const val BOT_API_MSG_ID_SHIFT = 20
        val PROPAGATION_RETRY_DELAYS_MS = longArrayOf(250L, 600L, 1200L)

        /**
         * Inserts/refreshes a file state entry with bounded LRU eviction while protecting
         * actively referenced ring-buffer and download-listener file IDs from eviction.
         */
        internal fun <V> putBoundedLruEntry(
            map: ConcurrentHashMap<Int, V>,
            order: LinkedHashSet<Int>,
            lruLock: Any,
            fileId: Int,
            value: V,
            maxEntries: Int = FILE_STATE_MAX_ENTRIES,
            protectedFileIdsProvider: () -> Set<Int> = { emptySet() }
        ) {
            synchronized(lruLock) {
                map[fileId] = value
                order.remove(fileId)
                order.add(fileId)
                if (order.size > maxEntries) {
                    val protectedIds = protectedFileIdsProvider()
                    val iter = order.iterator()
                    while (order.size > maxEntries && iter.hasNext()) {
                        val candidateId = iter.next()
                        if (candidateId == fileId || candidateId in protectedIds) {
                            continue
                        }
                        iter.remove()
                        map.remove(candidateId)
                    }
                }
            }
        }

        /**
         * Sends TDLib Close() and awaits AuthorizationStateClosed within [timeoutMs].
         * Invokes [onConfirmedClosed] ONLY when close actually completed before timeout,
         * preventing premature tdClient/handoverFileLock release or DB wipes while TDLib is still closing.
         */
        internal suspend fun awaitClientCloseWithLockGuard(
            timeoutMs: Long,
            sendClose: suspend () -> Unit,
            awaitClosed: suspend () -> Unit,
            onConfirmedClosed: () -> Unit
        ): Boolean {
            val closed = withTimeoutOrNull(timeoutMs) {
                try {
                    sendClose()
                } catch (_e: Exception) {
                    // Client may already be closing/closed; still await AuthorizationStateClosed
                }
                awaitClosed()
                true
            } ?: false
            if (closed) {
                onConfirmedClosed()
            }
            return closed
        }

        /**
         * Converts a Bot-API `message_id` into TDLib's internal 20-bit shifted message ID (`botApiMsgId shl 20`).
         */
        fun botApiMessageIdToTdLib(botApiMsgId: Long): Long {
            require(botApiMsgId > 0L) {
                "Ungültige Bot-API message_id für TDLib-Umrechnung: $botApiMsgId"
            }
            return botApiMsgId shl BOT_API_MSG_ID_SHIFT
        }

        /**
         * Enforces the hard TDLib server message ID bit-shift invariant:
         * Final confirmed Telegram server message IDs always have all lower 20 bits equal to 0 (`(id and 0xFFFFFL) == 0L`).
         * Rejects temporary local TDLib IDs before any checkpoint or D1 batch can be persisted!
         */
        fun validateAndExtractBotApiMessageId(finalTdLibMsgId: Long): Long {
            require(finalTdLibMsgId > 0L && (finalTdLibMsgId and 0xFFFFFL) == 0L) {
                "Bit-Shift-Invariante verletzt: temporäre oder korrupte TDLib-message.id=$finalTdLibMsgId (untere 20 Bits müssen 0 sein)."
            }
            val botApiMsgId = finalTdLibMsgId ushr BOT_API_MSG_ID_SHIFT
            require(botApiMsgId > 0L) {
                "Ungültige berechnete bot_api_message_id=$botApiMsgId aus finalTdLibMsgId=$finalTdLibMsgId."
            }
            return botApiMsgId
        }

        fun isMessageNotFoundError(err: Throwable?): Boolean {
            if (err == null) return false
            val upper = (err.message ?: "").uppercase(Locale.ROOT)
            return (err is TdLibRpcException && err.code == 404) ||
                upper.contains("MESSAGE_NOT_FOUND") ||
                upper.contains("MESSAGE NOT FOUND") ||
                upper.contains("MESSAGE_ID_INVALID") ||
                upper.contains("MSG_ID_INVALID") ||
                upper.contains("404")
        }

        private val FLOOD_WAIT_REGEX = Regex(
            pattern = "(?:FLOOD_WAIT_|Too Many Requests:\\s*retry after\\s*)(\\d+)",
            option = RegexOption.IGNORE_CASE
        )

        internal fun persistFloodWaitMapToPrefs(
            prefs: SharedPreferences,
            floodWaitMap: ConcurrentHashMap<String, Long>,
            nowMs: Long = System.currentTimeMillis()
        ) {
            val obj = JSONObject()
            var globalUntil = 0L
            for ((k, until) in floodWaitMap) {
                if (until > nowMs) {
                    obj.put(k, until)
                    if (k == GLOBAL_FLOOD_WAIT_KEY && until > globalUntil) {
                        globalUntil = until
                    }
                } else {
                    floodWaitMap.remove(k, until)
                }
            }
            val editor = prefs.edit()
                .putString(PREF_FLOOD_WAIT_MAP_JSON, obj.toString())
            if (globalUntil > nowMs) {
                editor.putLong(PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS, globalUntil)
            } else {
                editor.remove(PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS)
            }
            editor.apply()
        }

        internal fun loadPersistedFloodWaitMapFromPrefs(
            prefs: SharedPreferences,
            floodWaitMap: ConcurrentHashMap<String, Long>,
            nowMs: Long = System.currentTimeMillis()
        ) {
            val globalUntil = prefs.getLong(PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS, 0L)
            val rawJson = prefs.getString(PREF_FLOOD_WAIT_MAP_JSON, null)
            if (rawJson == null) {
                if (globalUntil > nowMs) {
                    floodWaitMap[GLOBAL_FLOOD_WAIT_KEY] = globalUntil
                }
                return
            }
            try {
                val obj = JSONObject(rawJson)
                var hasGlobalEntry = false
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val until = obj.optLong(k, 0L)
                    if (k == GLOBAL_FLOOD_WAIT_KEY) {
                        hasGlobalEntry = true
                    }
                    if (until > nowMs) {
                        floodWaitMap[k] = until
                    }
                }
                if (hasGlobalEntry && globalUntil > nowMs) {
                    val existing = floodWaitMap[GLOBAL_FLOOD_WAIT_KEY] ?: 0L
                    if (globalUntil > existing) {
                        floodWaitMap[GLOBAL_FLOOD_WAIT_KEY] = globalUntil
                    }
                }
            } catch (_e: Exception) {
                if (globalUntil > nowMs) {
                    floodWaitMap[GLOBAL_FLOOD_WAIT_KEY] = globalUntil
                }
            }
        }

        internal fun computeRemainingFloodWaitMs(
            floodWaitMap: Map<String, Long>,
            methodKey: String,
            nowMs: Long = System.currentTimeMillis()
        ): Long {
            val normKey = if (methodKey == GLOBAL_FLOOD_WAIT_KEY) GLOBAL_FLOOD_WAIT_KEY else methodKey.trim().lowercase(Locale.ROOT)
            val methodUntil = maxOf(floodWaitMap[methodKey] ?: 0L, floodWaitMap[normKey] ?: 0L)
            val globalUntil = floodWaitMap[GLOBAL_FLOOD_WAIT_KEY] ?: 0L
            val effectiveUntil = maxOf(methodUntil, globalUntil)
            return maxOf(0L, effectiveUntil - nowMs)
        }

        internal fun resolveGlobalErrorFloodWaitKey(message: String): String {
            val lower = message.lowercase(Locale.ROOT)
            return when {
                lower.contains("sendmessage") || lower.contains("send_message") -> "sendMessage"
                lower.contains("searchpublicchat") || lower.contains("resolveusername") -> "SearchPublicChat"
                lower.contains("downloadfile") -> "DownloadFile"
                lower.contains("getchathistory") -> "GetChatHistory"
                lower.contains("auth") || lower.contains("sendcode") || lower.contains("phone") -> "SetAuthenticationPhoneNumber"
                else -> UNSOLICITED_FLOOD_WAIT_METHOD
            }
        }

        internal fun recordFloodWaitIntoMap(
            floodWaitMap: ConcurrentHashMap<String, Long>,
            methodKey: String,
            code: Int,
            message: String,
            nowMs: Long = System.currentTimeMillis()
        ): Long {
            val match = FLOOD_WAIT_REGEX.find(message)
            if (code != 429 && match == null) return 0L

            val rawSeconds = match?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 5L
            val bufferedSeconds = maxOf(1L, ceil(rawSeconds.toDouble() * 1.20).toLong())
            val unblockAtMs = nowMs + (bufferedSeconds * 1000L)

            val normKey = if (methodKey == GLOBAL_FLOOD_WAIT_KEY) GLOBAL_FLOOD_WAIT_KEY else methodKey.trim().lowercase(Locale.ROOT)
            floodWaitMap.merge(normKey, unblockAtMs) { old, new -> maxOf(old, new) }
            return floodWaitMap[normKey] ?: unblockAtMs
        }

        internal fun isDatabaseBrokenError(code: Int, message: String): Boolean {
            val msg = message.trim().uppercase(Locale.ROOT)
            if (msg.isEmpty()) return false
            if (msg.contains("DATABASE_BROKEN")) return true

            val isTransientStorageOrLockError =
                msg.contains("LOCK") ||
                    msg.contains("BUSY") ||
                    msg.contains("DISK FULL") ||
                    msg.contains("DISK_FULL") ||
                    msg.contains("DISK IS FULL") ||
                    msg.contains("NO SPACE") ||
                    msg.contains("ENOSPC") ||
                    msg.contains("EDQUOT") ||
                    msg.contains("TIMEOUT") ||
                    msg.contains("TIMED OUT") ||
                    msg.contains("READONLY") ||
                    msg.contains("READ-ONLY") ||
                    msg.contains("PERMISSION")
            if (isTransientStorageOrLockError) return false

            return msg.contains("DATABASE_CORRUPT") ||
                msg.contains("DATABASE IS CORRUPT") ||
                msg.contains("DATABASE DISK IMAGE IS MALFORMED") ||
                msg.contains("SQLITE_CORRUPT") ||
                msg.contains("SQLITE_NOTADB") ||
                msg.contains("FILE IS NOT A DATABASE") ||
                msg.contains("FILE IS ENCRYPTED OR IS NOT A DATABASE") ||
                (msg.contains("BINLOG") && (
                    msg.contains("CORRUPT") ||
                        msg.contains("BROKEN") ||
                        msg.contains("MALFORMED") ||
                        msg.contains("WRONG KEY") ||
                        msg.contains("INVALID")
                    ))
        }

        internal fun sweepOrphanUploadStagingDirectories(
            stagingRoot: File,
            checkpointDir: File?,
            nowMs: Long = System.currentTimeMillis(),
            maxAgeMs: Long = ORPHAN_UPLOAD_STAGING_MAX_AGE_MS,
            isActivePath: (File) -> Boolean = { false }
        ): Int {
            if (!stagingRoot.exists() || !stagingRoot.isDirectory) return 0
            val canonicalRoot = try {
                stagingRoot.canonicalFile
            } catch (_e: Exception) {
                return 0
            }
            val children = canonicalRoot.listFiles() ?: return 0
            var deletedCount = 0

            fun hasCheckpointForJob(safeJobId: String): Boolean {
                val cpDir = checkpointDir ?: return false
                if (!cpDir.exists() || !cpDir.isDirectory) return false
                return File(cpDir, "cp_${safeJobId}.enc").exists() ||
                    File(cpDir, "cp_${safeJobId}.enc.tmp").exists()
            }

            fun hasAnyCheckpoint(): Boolean {
                val cpDir = checkpointDir ?: return false
                if (!cpDir.exists() || !cpDir.isDirectory) return false
                return cpDir.listFiles()?.any {
                    it.isFile && it.name.startsWith("cp_") &&
                        (it.name.endsWith(".enc") || it.name.endsWith(".enc.tmp"))
                } == true
            }

            fun latestModifiedAndActiveCheck(dir: File): Pair<Long, Boolean> {
                var latest = dir.lastModified()
                if (isActivePath(dir)) return Pair(latest, true)
                val stack = ArrayDeque<File>()
                stack.add(dir)
                while (stack.isNotEmpty()) {
                    val current = stack.removeLast()
                    val sub = current.listFiles() ?: continue
                    for (entry in sub) {
                        if (isActivePath(entry)) {
                            return Pair(latest, true)
                        }
                        val lm = entry.lastModified()
                        if (lm > latest) latest = lm
                        if (entry.isDirectory) {
                            stack.add(entry)
                        }
                    }
                }
                return Pair(latest, false)
            }

            fun countFiles(file: File): Int {
                if (file.isFile) return 1
                var count = 0
                val stack = ArrayDeque<File>()
                stack.add(file)
                while (stack.isNotEmpty()) {
                    val cur = stack.removeLast()
                    val sub = cur.listFiles() ?: continue
                    for (entry in sub) {
                        if (entry.isFile) count++
                        else if (entry.isDirectory) stack.add(entry)
                    }
                }
                return count.coerceAtLeast(1)
            }

            for (child in children) {
                val canonicalChild = try {
                    child.canonicalFile
                } catch (_e: Exception) {
                    continue
                }
                if (canonicalChild.parentFile != canonicalRoot) continue

                if (canonicalChild.isDirectory) {
                    val jobIdName = canonicalChild.name
                    if (hasCheckpointForJob(jobIdName)) {
                        continue
                    }
                    val (latestModMs, hasActive) = latestModifiedAndActiveCheck(canonicalChild)
                    if (hasActive) {
                        continue
                    }
                    if (nowMs - latestModMs >= maxAgeMs) {
                        val fileCount = countFiles(canonicalChild)
                        if (canonicalChild.deleteRecursively()) {
                            deletedCount += fileCount
                        }
                    }
                } else if (canonicalChild.isFile) {
                    if (isActivePath(canonicalChild) || hasAnyCheckpoint()) {
                        continue
                    }
                    if (nowMs - canonicalChild.lastModified() >= maxAgeMs) {
                        if (canonicalChild.delete()) {
                            deletedCount++
                        }
                    }
                }
            }
            return deletedCount
        }

        @Volatile
        private var instance: TdLibManager? = null

        fun getInstance(
            context: Context,
            authClient: TeleportAuthClient? = null,
            keystoreVault: TeleportKeystoreVault? = null
        ): TdLibManager {
            instance?.let { return it }
            return synchronized(this) {
                instance?.let { return it }
                val appCtx = context.applicationContext
                val vault = keystoreVault ?: TeleportKeystoreVault(appCtx)
                val client = authClient ?: TeleportAuthClient(appCtx, vault)
                TdLibManager(appCtx, client, vault).also { instance = it }
            }
        }
    }

    /**
     * Resolved chunk entry buffered in the 60-second RAM ring buffer.
     * Uses strictly the local TDLib `localMsgId = msg.id` (never Bot-API IDs or `shl 20` in private chat!).
     */
    data class ResolvedChunkMessage(
        val correlationTag: String,
        val chatId: Long,
        val localMsgId: Long,
        val file: TdApi.File,
        val receivedAtMs: Long = System.currentTimeMillis()
    )

    /**
     * Polymorphic media extraction result across all 4 supported TDLib message content types.
     */
    data class PolymorphicMediaExtract(
        val captionText: String,
        val file: TdApi.File,
        val contentTypeName: String
    )

    /**
     * Confirmed channel document upload result after `TdApi.UpdateMessageSendSucceeded(message, oldMessageId)`.
     * Canonical Bot-API channel message ID is strictly `botApiMsgId = (tdlibServerMsgId ushr 20)`.
     */
    data class ConfirmedChannelUpload(
        val channelId: Long,
        val oldLocalMsgId: Long,
        val tdlibServerMsgId: Long,
        val botApiMsgId: Long,
        val canonicalTgUri: String,
        val uploadedFileId: Int
    )

    /**
     * Authentication state exposed to the Fire TV D-Pad / Touch TDLib Login Dialog.
     */
    sealed class AuthUiState {
        object Uninitialized : AuthUiState()
        object InitializingParameters : AuthUiState()
        data class WaitingForApiCredentials(val errorHint: String? = null) : AuthUiState()
        data class WaitQrCode(val qrLink: String) : AuthUiState()
        data class WaitPhoneNumber(val errorHint: String? = null) : AuthUiState()
        data class WaitCode(
            val phoneNumber: String,
            val codeLength: Int = 0,
            val errorHint: String? = null
        ) : AuthUiState()
        data class WaitPassword(
            val passwordHint: String,
            val hasRecoveryEmail: Boolean,
            val errorHint: String? = null
        ) : AuthUiState()
        data class Ready(val tgUserId: Long) : AuthUiState()
        object LoggingOut : AuthUiState()
        object Closed : AuthUiState()
        data class FatalError(val message: String) : AuthUiState()
    }

    data class ApiCredentialChangeResult(
        val ok: Boolean,
        val sessionReset: Boolean,
        val source: String,
        val effectiveApiId: Int?,
        val waitingForCredentials: Boolean,
        val error: String? = null
    )

    class TdLibRpcException(
        val code: Int,
        override val message: String
    ) : IOException("TDLib error $code: $message")

    class TdLibFloodWaitException(
        val methodKey: String,
        val retryAfterMs: Long,
        val unblockAtEpochMs: Long
    ) : IOException("TDLib FLOOD_WAIT active for $methodKey (${retryAfterMs}ms remaining)")

    private val appContext: Context = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val clientMutex = Mutex()
    private val botResolveMutex = Mutex()

    @Volatile
    private var tdClient: Client? = null

    fun hasActiveClient(): Boolean = tdClient != null

    private val handoverLockGuard = Any()
    private var handoverLockStream: java.io.RandomAccessFile? = null
    private var handoverFileLock: java.nio.channels.FileLock? = null

    private val clientClosedDeferreds = ConcurrentHashMap<Client, CompletableDeferred<Unit>>()

    @Volatile
    private var dynamicConfig: TeleportAuthClient.TdLibDynamicConfig? = null

    @Volatile
    private var activeTdLibApiId: Int = 0

    @Volatile
    private var activeTdLibApiHash: String = ""

    private val _authUiState = MutableStateFlow<AuthUiState>(AuthUiState.Uninitialized)
    val authUiState: StateFlow<AuthUiState> = _authUiState.asStateFlow()

    private val preferQrLogin = AtomicBoolean(loadInitialPreferQrSetting())
    private val lastSubmittedPhone = AtomicStateString("")
    private val recoveryAttemptCount = AtomicInteger(0)
    private val networkCallbackRegistered = AtomicBoolean(false)
    private val lastActiveNetworkHandle = AtomicLong(0L)
    private val loggedInTgUserId = AtomicLong(0L)
    private val isDefaultNetworkOnline = AtomicBoolean(true)

    @Volatile
    private var latestConnectionState: TdApi.ConnectionState? = null
    private val networkRestoredListeners = CopyOnWriteArraySet<() -> Unit>()

    fun isOfflineOrReconnecting(): Boolean {
        if (!isDefaultNetworkOnline.get()) return true
        val conn = latestConnectionState ?: return false
        return conn is TdApi.ConnectionStateWaitingForNetwork ||
            conn is TdApi.ConnectionStateConnecting ||
            conn is TdApi.ConnectionStateConnectingToProxy
    }

    fun registerNetworkRestoredListener(listener: () -> Unit): () -> Unit {
        networkRestoredListeners.add(listener)
        return {
            networkRestoredListeners.remove(listener)
        }
    }

    private fun notifyNetworkRestoredListeners() {
        for (listener in networkRestoredListeners) {
            try {
                listener()
            } catch (_e: Exception) {
            }
        }
    }

    // -------------------------------------------------------------------------
    // 1. Strict Fire-TV Path Separation
    // -------------------------------------------------------------------------

    /**
     * ONLY `filesDirectory` resides under `File(context.cacheDir, "tdlib_files")`
     * (`ext4`/`f2fs` for fast sparse streaming files; Android may evict when storage is low).
     */
    val tdlibFilesDirectory: File
        get() = File(appContext.cacheDir, "tdlib_files").apply {
            if (!exists()) mkdirs()
        }

    /**
     * `databaseDirectory` resides strictly under `File(context.noBackupFilesDir, "tdlib_db")`
     * so Android never clears the auth session during cache cleanups and never backs it up to cloud.
     */
    val tdlibDatabaseDirectory: File
        get() = File(appContext.noBackupFilesDir, "tdlib_db").apply {
            if (!exists()) mkdirs()
        }

    /**
     * Encrypted minimal auth-session snapshot file stored strictly inside `File(context.noBackupFilesDir, "tdlib_db")`
     * for automatic recovery if `DATABASE_BROKEN` occurs after a Fire TV power plug pull.
     */
    private val authSnapshotFile: File
        get() = File(tdlibDatabaseDirectory, "tdlib_auth_snapshot_v1.enc")

    private val authSnapshotTmpFile: File
        get() = File(tdlibDatabaseDirectory, "tdlib_auth_snapshot_v1.enc.tmp")

    // Active upload-staging file paths spared by the Startup-Janitor
    private val activeUploadStagingPaths = ConcurrentHashMap.newKeySet<String>()

    // -------------------------------------------------------------------------
    // 2. 60-Second RAM Ring Buffer & File Update Tracking
    // -------------------------------------------------------------------------

    private val chunkRingBuffer = ConcurrentHashMap<String, ResolvedChunkMessage>()
    private val ringBufferLruLock = Any()
    private val ringBufferOrder = LinkedHashSet<String>()
    private val pendingTagWaiters = ConcurrentHashMap<String, CompletableDeferred<ResolvedChunkMessage>>()
    private val fileStateById = ConcurrentHashMap<Int, TdApi.File>()
    private val fileStateLruLock = Any()
    private val fileStateOrder = LinkedHashSet<Int>()
    private val fileProgressListeners = ConcurrentHashMap<Int, MutableSet<(TdApi.File) -> Unit>>()

    private fun collectProtectedFileStateIds(): Set<Int> {
        val protectedIds = HashSet<Int>()
        for (entry in chunkRingBuffer.values) {
            protectedIds.add(entry.file.id)
        }
        for ((id, listeners) in fileProgressListeners) {
            val hasListeners = synchronized(listeners) { listeners.isNotEmpty() }
            if (hasListeners) {
                protectedIds.add(id)
            }
        }
        return protectedIds
    }

    private fun putFileState(file: TdApi.File) {
        putBoundedLruEntry(
            map = fileStateById,
            order = fileStateOrder,
            lruLock = fileStateLruLock,
            fileId = file.id,
            value = file,
            maxEntries = FILE_STATE_MAX_ENTRIES,
            protectedFileIdsProvider = ::collectProtectedFileStateIds
        )
    }

    private fun removeFileState(fileId: Int) {
        synchronized(fileStateLruLock) {
            fileStateById.remove(fileId)
            fileStateOrder.remove(fileId)
        }
    }

    private fun clearFileStateCache() {
        synchronized(fileStateLruLock) {
            fileStateById.clear()
            fileStateOrder.clear()
        }
    }

    // Tracking for SendMessage -> UpdateMessageSendSucceeded(message, oldMessageId)
    private val pendingMessageSendWaiters = ConcurrentHashMap<Long, CompletableDeferred<TdApi.Message>>()
    private val recentSucceededMessagesByOldId = ConcurrentHashMap<Long, Pair<TdApi.Message, Long>>()
    private val recentFailedMessagesByOldId = ConcurrentHashMap<Long, Pair<TdLibRpcException, Long>>()

    // Persisted FLOOD_WAIT map: methodKey -> unblockEpochMs
    private val floodWaitMap = ConcurrentHashMap<String, Long>()
    private val startedBotChatIds = ConcurrentHashMap<String, Long>()

    init {
        loadPersistedFloodWaits()
    }

    private fun loadInitialPreferQrSetting(): Boolean {
        val defaultTv = ServerConfigStore.isTvPlatform(ServerConfigStore.detectDevicePlatform(appContext))
        return prefs.getBoolean(KEY_PREFER_QR_ON_LOGIN, defaultTv)
    }

    fun setPreferQrAuthentication(preferQr: Boolean) {
        preferQrLogin.set(preferQr)
        prefs.edit().putBoolean(KEY_PREFER_QR_ON_LOGIN, preferQr).apply()
    }

    fun isPreferQrAuthentication(): Boolean = preferQrLogin.get()

    // =========================================================================
    // 3. Process-Singleton Startup & Dynamic `GET /api/tma/vault/config` Bootstrap
    // =========================================================================

    fun ensureStartedAsync(serverUrl: String? = null) {
        scope.launch {
            try {
                ensureStarted(serverUrl)
            } catch (e: Exception) {
                if (_authUiState.value is AuthUiState.Uninitialized) {
                    _authUiState.value = AuthUiState.FatalError(
                        e.localizedMessage ?: "TDLib-Initialisierung fehlgeschlagen."
                    )
                }
            }
        }
    }

    /**
     * Fetches dynamic server config from `GET /api/tma/vault/config` (updating `active_bot_username`
     * and `serverApiId`/`serverApiHash` without overwriting user-supplied custom credentials),
     * resolves effective credentials (`custom` > `server` > `null`), and either transitions cleanly
     * to `AuthUiState.WaitingForApiCredentials` or creates the singleton TDLib `Client`.
     */
    suspend fun ensureStarted(serverUrl: String? = null) = clientMutex.withLock {
        val curState = _authUiState.value
        if (tdClient != null &&
            curState !is AuthUiState.Closed &&
            curState !is AuthUiState.FatalError &&
            curState !is AuthUiState.WaitingForApiCredentials
        ) {
            return@withLock
        }

        val existingClient = tdClient
        if (existingClient != null) {
            val closed = closeClientAndAwaitClosed(
                targetClient = existingClient,
                timeoutMs = 4_000L,
                onConfirmedClosed = {
                    if (tdClient === existingClient) {
                        tdClient = null
                    }
                    releaseHandoverLock()
                }
            )
            if (!closed) {
                _authUiState.value = AuthUiState.FatalError("Vorheriger TDLib-Client wird noch geschlossen — bitte kurz erneut versuchen.")
                return@withLock
            }
        }

        // Best-effort refresh of server vault config (active_bot_username + serverApiId/serverApiHash)
        var configFetchError: Exception? = null
        val fetchedConfig = try {
            authClient.fetchDynamicTdLibConfig(serverUrl).also { cfg ->
                dynamicConfig = cfg
                if (!cfg.activeBotUsername.isNullOrBlank()) {
                    updateActiveBotUsernameIfChanged(cfg.activeBotUsername)
                }
            }
        } catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            throw clockErr
        } catch (e: Exception) {
            configFetchError = e
            null
        }

        // Resolve effective TDLib credentials with strict priority: custom > server > null
        val resolved = keystoreVault.resolveEffectiveTdLibCredentials()
        if (resolved == null) {
            if (fetchedConfig == null && configFetchError != null) {
                _authUiState.value = AuthUiState.WaitingForApiCredentials(
                    errorHint = "Server-Konfiguration derzeit nicht erreichbar – bitte eigene Telegram API-Daten eingeben oder später erneut versuchen."
                )
            } else {
                _authUiState.value = AuthUiState.WaitingForApiCredentials()
            }
            return@withLock
        }

        // If local TDLib DB belongs to a different api_id, cleanly reset DB before starting
        val lastSavedApiId = prefs.getInt(KEY_LAST_TDLIB_SESSION_API_ID, 0)
        if (lastSavedApiId > 0 && lastSavedApiId != resolved.apiId) {
            wipeLocalTdLibDatabaseLocked()
        }

        activeTdLibApiId = resolved.apiId
        createAndBindTdClientLocked()
    }

    /**
     * Cleanly closes the active TDLib client and awaits `AuthorizationStateClosed` so the OS file
     * lock on `noBackupFilesDir/tdlib_db` is released before handing off to / returning from the
     * isolated `:player` process (never cloning `tdlib/`).
     */
    private fun acquireHandoverLock(timeoutMs: Long = 4_500L): Boolean {
        val lockFile = File(appContext.noBackupFilesDir, "tdlib_db.handover.lock")
        val deadlineNanos = System.nanoTime() + timeoutMs * 1_000_000L
        while (true) {
            synchronized(handoverLockGuard) {
                if (handoverFileLock?.isValid == true) {
                    return true
                }
                try {
                    val raf = handoverLockStream ?: java.io.RandomAccessFile(lockFile, "rw").also {
                        handoverLockStream = it
                    }
                    val fl = raf.channel.tryLock()
                    if (fl != null) {
                        handoverFileLock = fl
                        return true
                    }
                } catch (_ovl: java.nio.channels.OverlappingFileLockException) {
                    return true
                } catch (_io: Exception) {
                    return false
                }
            }
            if (System.nanoTime() >= deadlineNanos) {
                return false
            }
            try {
                Thread.sleep(100L)
            } catch (_ie: InterruptedException) {
                Thread.currentThread().interrupt()
                return false
            }
        }
    }

    private fun releaseHandoverLock() {
        synchronized(handoverLockGuard) {
            try {
                handoverFileLock?.release()
            } catch (_e: Exception) {}
            handoverFileLock = null
            try {
                handoverLockStream?.close()
            } catch (_e: Exception) {}
            handoverLockStream = null
        }
    }

    private suspend fun closeClientAndAwaitClosed(
        targetClient: Client,
        timeoutMs: Long = 4_000L,
        onConfirmedClosed: () -> Unit = {}
    ): Boolean {
        val closedSignal = clientClosedDeferreds[targetClient]
        if (closedSignal == null) {
            onConfirmedClosed()
            return true
        }
        if (closedSignal.isCompleted) {
            clientClosedDeferreds.remove(targetClient, closedSignal)
            onConfirmedClosed()
            return true
        }
        return awaitClientCloseWithLockGuard(
            timeoutMs = timeoutMs,
            sendClose = { sendOnClientSuspend(targetClient, TdApi.Close()) },
            awaitClosed = { closedSignal.await() },
            onConfirmedClosed = {
                clientClosedDeferreds.remove(targetClient, closedSignal)
                onConfirmedClosed()
            }
        )
    }

    suspend fun suspendForProcessHandover(timeoutMs: Long = 5_000L): Boolean = clientMutex.withLock {
        val current = tdClient
        if (current == null) {
            releaseHandoverLock()
            if (_authUiState.value !is AuthUiState.Closed) {
                _authUiState.value = AuthUiState.Closed
            }
            clearTransientRuntimeStateForHandover()
            return@withLock true
        }
        return@withLock closeClientAndAwaitClosed(
            targetClient = current,
            timeoutMs = timeoutMs,
            onConfirmedClosed = {
                if (tdClient === current) {
                    tdClient = null
                }
                releaseHandoverLock()
                if (_authUiState.value !is AuthUiState.Closed) {
                    _authUiState.value = AuthUiState.Closed
                }
                clearTransientRuntimeStateForHandover()
            }
        )
    }

    private fun clearTransientRuntimeStateForHandover() {
        clearFileStateCache()
        chunkRingBuffer.clear()
        synchronized(ringBufferLruLock) {
            ringBufferOrder.clear()
        }
        for ((tag, waiter) in pendingTagWaiters.entries.toList()) {
            if (pendingTagWaiters.remove(tag, waiter)) {
                waiter.cancel()
            }
        }
        for ((oldId, waiter) in pendingMessageSendWaiters.entries.toList()) {
            if (pendingMessageSendWaiters.remove(oldId, waiter)) {
                waiter.cancel()
            }
        }
    }

    /**
     * Ensures TDLib is started and waits up to `timeoutMs` for `AuthUiState.Ready` (used by `:player`
     * after taking over `tdlib_db` from the main process).
     */
    suspend fun ensureStartedAndAwaitReady(serverUrl: String? = null, timeoutMs: Long = 10_000L): Boolean {
        ensureStarted(serverUrl)
        if (_authUiState.value is AuthUiState.Ready) return true
        val reached = withTimeoutOrNull(timeoutMs) {
            _authUiState.first {
                it is AuthUiState.Ready ||
                    it is AuthUiState.WaitQrCode ||
                    it is AuthUiState.WaitPhoneNumber ||
                    it is AuthUiState.WaitingForApiCredentials ||
                    it is AuthUiState.FatalError
            }
        }
        return reached is AuthUiState.Ready
    }

    fun getTgApiCredentialStatusJson(): JSONObject {
        val snap = keystoreVault.getSnapshot()
        try {
            val resolved = keystoreVault.resolveEffectiveTdLibCredentials()
            val hasCustom = TeleportKeystoreVault.isValidTgApiId(snap.customApiId) &&
                TeleportKeystoreVault.normalizeValidTgApiHash(snap.customApiHash) != null
            val hasServer = TeleportKeystoreVault.isValidTgApiId(snap.serverApiId) &&
                TeleportKeystoreVault.normalizeValidTgApiHash(snap.serverApiHash) != null
            val stateName = when (_authUiState.value) {
                is AuthUiState.Uninitialized -> "Uninitialized"
                is AuthUiState.InitializingParameters -> "InitializingParameters"
                is AuthUiState.WaitingForApiCredentials -> "WaitingForApiCredentials"
                is AuthUiState.WaitQrCode -> "WaitOtherDeviceConfirmation"
                is AuthUiState.WaitPhoneNumber -> "WaitPhoneNumber"
                is AuthUiState.WaitCode -> "WaitCode"
                is AuthUiState.WaitPassword -> "WaitPassword"
                is AuthUiState.Ready -> "WaitReady"
                is AuthUiState.LoggingOut -> "LoggingOut"
                is AuthUiState.Closed -> "Closed"
                is AuthUiState.FatalError -> "FatalError"
            }
            return JSONObject().apply {
                put("ok", true)
                put("source", resolved?.source?.wireName ?: "none")
                put("has_custom", hasCustom)
                put("custom_api_id", if (hasCustom) snap.customApiId else JSONObject.NULL)
                put("custom_api_hash_masked", if (hasCustom) TeleportKeystoreVault.maskTgApiHash(snap.customApiHash) else "")
                put("server_configured", hasServer)
                put("server_api_id", if (hasServer) snap.serverApiId else JSONObject.NULL)
                put("effective_api_id", resolved?.apiId ?: JSONObject.NULL)
                put("active_session_api_id", activeTdLibApiId.takeIf { it > 0 } ?: prefs.getInt(KEY_LAST_TDLIB_SESSION_API_ID, 0).takeIf { it > 0 } ?: JSONObject.NULL)
                put("tdlib_state", stateName)
            }
        } finally {
            snap.zeroizeSensitiveCopies()
        }
    }

    /**
     * Saves user-supplied BYO Telegram API credentials into `TeleportKeystoreVault`,
     * runs a clean TDLib `LogOut` + session reset if switching away from a different active `api_id`,
     * and restarts `ensureStarted()` so TDLib proceeds directly with `SetTdlibParameters`.
     */
    suspend fun applyCustomApiCredentialsAndRestart(
        apiId: Int,
        apiHash: String,
        preferPhoneLogin: Boolean = true,
        serverUrl: String? = null
    ): ApiCredentialChangeResult {
        val validHash = TeleportKeystoreVault.normalizeValidTgApiHash(apiHash)
        if (!TeleportKeystoreVault.isValidTgApiId(apiId) || validHash == null) {
            return ApiCredentialChangeResult(
                ok = false,
                sessionReset = false,
                source = keystoreVault.resolveEffectiveTdLibCredentials()?.source?.wireName ?: "none",
                effectiveApiId = keystoreVault.resolveEffectiveTdLibCredentials()?.apiId,
                waitingForCredentials = _authUiState.value is AuthUiState.WaitingForApiCredentials,
                error = "Ungültige Telegram API-Daten (API-ID: 4–12 Ziffern, API-Hash: 32 Hex-Zeichen)."
            )
        }

        var didResetSession = false
        var closeFailureError: String? = null
        clientMutex.withLock {
            val prevSessionApiId = activeTdLibApiId.takeIf { it > 0 }
                ?: prefs.getInt(KEY_LAST_TDLIB_SESSION_API_ID, 0)
            val wasWaitingForCreds = _authUiState.value is AuthUiState.WaitingForApiCredentials
            val isDifferentActiveApiId = (prevSessionApiId > 0 && prevSessionApiId != apiId) ||
                (tdClient != null && prevSessionApiId != apiId)
            val isDifferentActiveHash = tdClient != null && !isDifferentActiveApiId &&
                activeTdLibApiHash != validHash

            if (isDifferentActiveApiId) {
                if (!logoutAndResetSessionLocked()) {
                    closeFailureError = "TDLib-Client konnte vor dem Wechsel der API-ID nicht rechtzeitig geschlossen werden. Bitte erneut versuchen."
                    return@withLock
                }
                didResetSession = true
            } else if (isDifferentActiveHash) {
                // Same api_id, updated/corrected api_hash -> cleanly close & await AuthorizationStateClosed before restarting
                val existingClient = tdClient
                if (existingClient != null) {
                    val closed = closeClientAndAwaitClosed(
                        targetClient = existingClient,
                        timeoutMs = 4_000L,
                        onConfirmedClosed = {
                            if (tdClient === existingClient) {
                                tdClient = null
                            }
                            releaseHandoverLock()
                        }
                    )
                    if (!closed) {
                        closeFailureError = "TDLib-Client konnte vor dem Aktualisieren des API-Hash nicht rechtzeitig geschlossen werden. Bitte erneut versuchen."
                        return@withLock
                    }
                }
                activeTdLibApiHash = ""
            }

            keystoreVault.setCustomTgApiCredentials(apiId, validHash)

            if (wasWaitingForCreds && preferPhoneLogin) {
                // Proceed directly to phone number login after SetTdlibParameters (QR remains 1-click available)
                setPreferQrAuthentication(false)
            }
        }

        if (closeFailureError != null) {
            return ApiCredentialChangeResult(
                ok = false,
                sessionReset = false,
                source = TeleportKeystoreVault.TdLibCredentialSource.CUSTOM.wireName,
                effectiveApiId = apiId,
                waitingForCredentials = _authUiState.value is AuthUiState.WaitingForApiCredentials,
                error = closeFailureError
            )
        }

        ensureStarted(serverUrl)

        return ApiCredentialChangeResult(
            ok = true,
            sessionReset = didResetSession,
            source = TeleportKeystoreVault.TdLibCredentialSource.CUSTOM.wireName,
            effectiveApiId = apiId,
            waitingForCredentials = false
        )
    }

    fun applyCustomApiCredentialsAsync(
        apiId: Int,
        apiHash: String,
        preferPhoneLogin: Boolean = true,
        serverUrl: String? = null,
        onComplete: ((ApiCredentialChangeResult) -> Unit)? = null
    ) {
        scope.launch {
            val result = try {
                applyCustomApiCredentialsAndRestart(
                    apiId = apiId,
                    apiHash = apiHash,
                    preferPhoneLogin = preferPhoneLogin,
                    serverUrl = serverUrl
                )
            } catch (e: Exception) {
                ApiCredentialChangeResult(
                    ok = false,
                    sessionReset = false,
                    source = keystoreVault.resolveEffectiveTdLibCredentials()?.source?.wireName ?: "none",
                    effectiveApiId = keystoreVault.resolveEffectiveTdLibCredentials()?.apiId,
                    waitingForCredentials = _authUiState.value is AuthUiState.WaitingForApiCredentials,
                    error = e.localizedMessage ?: "Speichern der API-Daten fehlgeschlagen."
                )
            }
            onComplete?.invoke(result)
        }
    }

    /**
     * Removes user-supplied custom Telegram API credentials, runs a clean TDLib `LogOut` + session reset
     * if the effective `api_id` changes or becomes unavailable, and either restarts with server credentials
     * or transitions cleanly to `AuthUiState.WaitingForApiCredentials`.
     */
    suspend fun clearCustomApiCredentialsAndRestart(
        serverUrl: String? = null
    ): ApiCredentialChangeResult {
        var didResetSession = false
        var nextResolved: TeleportKeystoreVault.ResolvedTdLibCredentials? = null
        var closeFailureError: String? = null

        clientMutex.withLock {
            val prevSessionApiId = activeTdLibApiId.takeIf { it > 0 }
                ?: prefs.getInt(KEY_LAST_TDLIB_SESSION_API_ID, 0)
            val fallbackServerCreds = keystoreVault.getServerTdLibCredentials()
            val nextApiIdPreview = fallbackServerCreds?.apiId ?: 0
            val needsReset = (prevSessionApiId > 0 && prevSessionApiId != nextApiIdPreview) ||
                (tdClient != null && fallbackServerCreds == null)

            if (needsReset) {
                if (!logoutAndResetSessionLocked()) {
                    closeFailureError = "TDLib-Client konnte vor dem Zurücksetzen nicht rechtzeitig geschlossen werden. Bitte erneut versuchen."
                    return@withLock
                }
                didResetSession = true
            }
            keystoreVault.clearCustomTgApiCredentials()
            nextResolved = keystoreVault.resolveEffectiveTdLibCredentials()
            if (nextResolved == null) {
                _authUiState.value = AuthUiState.WaitingForApiCredentials()
            }
        }

        if (closeFailureError != null) {
            val resolvedNow = keystoreVault.resolveEffectiveTdLibCredentials()
            return ApiCredentialChangeResult(
                ok = false,
                sessionReset = false,
                source = resolvedNow?.source?.wireName ?: "none",
                effectiveApiId = resolvedNow?.apiId,
                waitingForCredentials = resolvedNow == null,
                error = closeFailureError
            )
        }

        if (nextResolved != null) {
            ensureStarted(serverUrl)
        }

        val resolvedNow = keystoreVault.resolveEffectiveTdLibCredentials()
        return ApiCredentialChangeResult(
            ok = true,
            sessionReset = didResetSession,
            source = resolvedNow?.source?.wireName ?: "none",
            effectiveApiId = resolvedNow?.apiId,
            waitingForCredentials = resolvedNow == null
        )
    }

    fun clearCustomApiCredentialsAsync(
        serverUrl: String? = null,
        onComplete: ((ApiCredentialChangeResult) -> Unit)? = null
    ) {
        scope.launch {
            val result = try {
                clearCustomApiCredentialsAndRestart(serverUrl)
            } catch (e: Exception) {
                ApiCredentialChangeResult(
                    ok = false,
                    sessionReset = false,
                    source = keystoreVault.resolveEffectiveTdLibCredentials()?.source?.wireName ?: "none",
                    effectiveApiId = keystoreVault.resolveEffectiveTdLibCredentials()?.apiId,
                    waitingForCredentials = _authUiState.value is AuthUiState.WaitingForApiCredentials,
                    error = e.localizedMessage ?: "Zurücksetzen der API-Daten fehlgeschlagen."
                )
            }
            onComplete?.invoke(result)
        }
    }

    /**
     * Performs a clean TDLib `LogOut` + `Close`, awaits `AuthorizationStateClosed` via
     * `clientClosedDeferreds`, and ONLY wipes the local TDLib session database + releases
     * `handoverFileLock` once the native client is confirmed closed.
     */
    private suspend fun logoutAndResetSessionLocked(): Boolean {
        val existingClient = tdClient
        if (existingClient != null) {
            _authUiState.value = AuthUiState.LoggingOut
            try {
                withTimeoutOrNull(4_000L) {
                    sendOnClientSuspend(existingClient, TdApi.LogOut())
                }
            } catch (_e: Exception) {
            }
            val closed = closeClientAndAwaitClosed(
                targetClient = existingClient,
                timeoutMs = 4_000L,
                onConfirmedClosed = {
                    if (tdClient === existingClient) {
                        tdClient = null
                    }
                    releaseHandoverLock()
                }
            )
            if (!closed) {
                return false
            }
        } else {
            releaseHandoverLock()
        }
        loggedInTgUserId.set(0L)
        activeTdLibApiId = 0
        activeTdLibApiHash = ""
        wipeLocalTdLibDatabaseLocked()
        return true
    }

    private fun wipeLocalTdLibDatabaseLocked() {
        try {
            authSnapshotFile.delete()
            authSnapshotTmpFile.delete()
        } catch (_e: Exception) {
        }
        try {
            val dbDir = tdlibDatabaseDirectory
            dbDir.listFiles()?.forEach { child ->
                try {
                    child.deleteRecursively()
                } catch (_e: Exception) {
                }
            }
        } catch (_e: Exception) {
        }
        prefs.edit()
            .remove(KEY_LAST_TDLIB_SESSION_API_ID)
            .remove(PREF_REPORTED_DELIVERY_TG_ID)
            .remove(PREF_REPORTED_DELIVERY_USER_HASH)
            .remove(KEY_BOT_CHAT_ID)
            .apply()
    }

    private suspend fun sendOnClientSuspend(client: Client, query: TdApi.Function<*>): TdApi.Object? {
        return suspendCancellableCoroutine { cont ->
            val resumed = AtomicBoolean(false)
            try {
                client.send(query, { obj ->
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resume(obj)
                    }
                }, { err ->
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resumeWithException(err ?: IOException("TDLib Fehler"))
                    }
                })
            } catch (e: Exception) {
                if (resumed.compareAndSet(false, true) && cont.isActive) {
                    cont.resumeWithException(e)
                }
            }
        }
    }

    private fun createAndBindTdClientLocked() {
        if (!acquireHandoverLock(timeoutMs = 4_500L)) {
            _authUiState.value = AuthUiState.Closed
            return
        }
        try {
            Client.execute(TdApi.SetLogVerbosityLevel(1))
        } catch (_e: Throwable) {
            // Native library log verbosity setting is best-effort
        }

        _authUiState.value = AuthUiState.InitializingParameters

        val bindLock = Any()
        var boundClient: Client? = null
        val preBindQueue = java.util.ArrayDeque<TdApi.Object>()
        val updatesHandler = Client.ResultHandler { obj ->
            val src = synchronized(bindLock) {
                val c = boundClient
                if (c == null) {
                    if (obj != null) preBindQueue.addLast(obj)
                    return@ResultHandler
                }
                c
            }
            handleIncomingTdLibObject(obj, src)
        }
        val exceptionHandler = Client.ExceptionHandler { err ->
            handleTdLibException(err)
        }

        val created = try {
            Client.create(updatesHandler, exceptionHandler, exceptionHandler)
        } catch (err: Throwable) {
            releaseHandoverLock()
            throw err
        }
        val drained = mutableListOf<TdApi.Object>()
        synchronized(bindLock) {
            clientClosedDeferreds[created] = CompletableDeferred()
            tdClient = created
            boundClient = created
            while (preBindQueue.isNotEmpty()) {
                drained.add(preBindQueue.removeFirst())
            }
        }
        for (queued in drained) {
            handleIncomingTdLibObject(queued, created)
        }
        applyCurrentNetworkTypeToTdLib()
    }

    // =========================================================================
    // 4. TDLib Update & Authorization State Machine
    // =========================================================================

    private fun handleIncomingTdLibObject(obj: TdApi.Object?, sourceClient: Client? = null) {
        if (obj is TdApi.UpdateAuthorizationState) {
            if (obj.authorizationState is TdApi.AuthorizationStateClosed && sourceClient != null) {
                clientClosedDeferreds[sourceClient]?.complete(Unit)
                if (clientClosedDeferreds.size > 16) {
                    for ((clientKey, deferred) in clientClosedDeferreds.entries) {
                        if (clientKey !== tdClient && clientKey !== sourceClient && deferred.isCompleted) {
                            clientClosedDeferreds.remove(clientKey, deferred)
                        }
                    }
                }
            }
            if (sourceClient != null && sourceClient !== tdClient) {
                return
            }
            handleAuthorizationState(obj.authorizationState, sourceClient)
            return
        }
        if (sourceClient != null && sourceClient !== tdClient) {
            return
        }
        when (obj) {

            is TdApi.UpdateConnectionState -> {
                val prev = latestConnectionState
                latestConnectionState = obj.state
                val wasDisconnected = prev is TdApi.ConnectionStateWaitingForNetwork ||
                    prev is TdApi.ConnectionStateConnecting ||
                    prev is TdApi.ConnectionStateConnectingToProxy
                if (obj.state is TdApi.ConnectionStateReady && wasDisconnected) {
                    notifyNetworkRestoredListeners()
                }
            }

            is TdApi.UpdateNewMessage -> {
                handleUpdateNewMessage(obj.message)
            }

            is TdApi.UpdateFile -> {
                handleUpdateFile(obj.file)
            }

            is TdApi.UpdateMessageSendSucceeded -> {
                handleUpdateMessageSendSucceeded(obj.message, obj.oldMessageId)
            }

            is TdApi.UpdateMessageSendFailed -> {
                handleUpdateMessageSendFailed(obj.message, obj.oldMessageId, obj.error)
            }

            is TdApi.Error -> {
                handleGlobalTdLibError(obj)
            }
        }
    }

    private fun handleAuthorizationState(state: TdApi.AuthorizationState?, sourceClient: Client? = null) {
        when (state) {
            is TdApi.AuthorizationStateWaitTdlibParameters -> {
                scope.launch {
                    sendFireTvTdlibParameters()
                }
            }

            is TdApi.AuthorizationStateWaitPhoneNumber -> {
                if (preferQrLogin.get()) {
                    requestQrCodeAuthentication()
                } else {
                    _authUiState.value = AuthUiState.WaitPhoneNumber()
                }
            }

            is TdApi.AuthorizationStateWaitOtherDeviceConfirmation -> {
                _authUiState.value = AuthUiState.WaitQrCode(qrLink = state.link.orEmpty())
            }

            is TdApi.AuthorizationStateWaitCode -> {
                val phone = state.codeInfo?.phoneNumber?.ifBlank { lastSubmittedPhone.get() } ?: lastSubmittedPhone.get()
                val len = when (val t = state.codeInfo?.type) {
                    is TdApi.AuthenticationCodeTypeTelegramMessage -> t.length
                    is TdApi.AuthenticationCodeTypeSms -> t.length
                    else -> 0
                }
                _authUiState.value = AuthUiState.WaitCode(phoneNumber = phone, codeLength = len)
            }

            is TdApi.AuthorizationStateWaitPassword -> {
                _authUiState.value = AuthUiState.WaitPassword(
                    passwordHint = state.passwordHint.orEmpty(),
                    hasRecoveryEmail = state.hasRecoveryEmailAddress
                )
            }

            is TdApi.AuthorizationStateReady -> {
                val expectedClient = sourceClient ?: tdClient
                recoveryAttemptCount.set(0)
                scope.launch {
                    onAuthorizationStateReady(expectedClient)
                }
            }

            is TdApi.AuthorizationStateLoggingOut -> {
                _authUiState.value = AuthUiState.LoggingOut
            }

            is TdApi.AuthorizationStateClosing -> {
                _authUiState.value = AuthUiState.LoggingOut
            }

            is TdApi.AuthorizationStateClosed -> {
                if (sourceClient == null || tdClient === sourceClient) {
                    _authUiState.value = AuthUiState.Closed
                    tdClient = null
                    releaseHandoverLock()
                }
            }
        }
    }

    /**
     * Sends lean Fire-TV TDLib parameters with strict path separation:
     * - `filesDirectory = File(context.cacheDir, "tdlib_files")`
     * - `databaseDirectory = File(context.noBackupFilesDir, "tdlib_db")`
     * - `useFileDatabase = false`, `useChatInfoDatabase = false`, `useMessageDatabase = false`, `useSecretChats = false`
     * - real `Build.MODEL` & `Build.VERSION.RELEASE`
     * - dynamic `apiId` & `apiHash` from `GET /api/tma/vault/config`
     */
    private suspend fun sendFireTvTdlibParameters() {
        var resolved = try {
            keystoreVault.resolveEffectiveTdLibCredentials()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            closeClientWithoutWipeForClockSync()
            return
        }
        if (resolved == null) {
            try {
                authClient.fetchDynamicTdLibConfig().also { dynamicConfig = it }
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                closeClientWithoutWipeForClockSync()
                return
            } catch (_e: Exception) {
            }
            resolved = try {
                keystoreVault.resolveEffectiveTdLibCredentials()
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                closeClientWithoutWipeForClockSync()
                return
            }
        }
        if (resolved == null) {
            _authUiState.value = AuthUiState.WaitingForApiCredentials()
            return
        }

        val dbDir = tdlibDatabaseDirectory
        val filesDir = tdlibFilesDirectory
        val dbEncKey = try {
            getOrCreateDatabaseEncryptionKey()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            closeClientWithoutWipeForClockSync()
            return
        } catch (e: Exception) {
            _authUiState.value = AuthUiState.FatalError("TDLib-Startfehler: ${e.localizedMessage}")
            return
        }
        try {
            val realModel = (Build.MODEL ?: "").trim().ifEmpty { "Fire TV" }
            val realRelease = (Build.VERSION.RELEASE ?: "").trim().ifEmpty { Build.VERSION.SDK_INT.toString() }
            val langCode = Locale.getDefault().language.trim().ifEmpty { "de" }

            val params = TdApi.SetTdlibParameters().apply {
                useTestDc = false
                databaseDirectory = dbDir.absolutePath
                filesDirectory = filesDir.absolutePath
                databaseEncryptionKey = dbEncKey
                useFileDatabase = false
                useChatInfoDatabase = false
                useMessageDatabase = false
                useSecretChats = false
                apiId = resolved.apiId
                apiHash = resolved.apiHash
                systemLanguageCode = langCode
                deviceModel = realModel
                systemVersion = realRelease
                applicationVersion = BuildConfig.VERSION_NAME
            }

            executeTdFunction<TdApi.Ok>(params, methodKey = "setTdlibParameters")
            activeTdLibApiId = resolved.apiId
            activeTdLibApiHash = resolved.apiHash
            prefs.edit().putInt(KEY_LAST_TDLIB_SESSION_API_ID, resolved.apiId).apply()
        } catch (e: TdLibRpcException) {
            val msgUpper = (e.message ?: "").uppercase(Locale.ROOT)
            val isInvalidApiCreds = msgUpper.contains("API_ID") ||
                msgUpper.contains("API_HASH") ||
                msgUpper.contains("APP_ID")
            if (isDatabaseBrokenError(e.code, e.message)) {
                recoverFromBrokenDatabaseAndRestart()
            } else if (isInvalidApiCreds) {
                activeTdLibApiId = 0
                activeTdLibApiHash = ""
                clientMutex.withLock {
                    val failedClient = tdClient
                    val closed = if (failedClient != null) {
                        closeClientAndAwaitClosed(
                            targetClient = failedClient,
                            timeoutMs = 4_000L,
                            onConfirmedClosed = {
                                if (tdClient === failedClient) {
                                    tdClient = null
                                }
                                releaseHandoverLock()
                            }
                        )
                    } else {
                        releaseHandoverLock()
                        true
                    }
                    if (closed) {
                        _authUiState.value = AuthUiState.WaitingForApiCredentials(
                            errorHint = "Telegram lehnt API-ID oder API-Hash ab (${e.message}). Bitte Eingabe prüfen."
                        )
                    } else {
                        _authUiState.value = AuthUiState.FatalError(
                            "Telegram lehnt API-Daten ab (${e.message}), und der TDLib-Client wird noch geschlossen."
                        )
                    }
                }
            } else {
                _authUiState.value = AuthUiState.FatalError("TDLib-Parameter-Fehler: ${e.message}")
            }
        } catch (e: Exception) {
            _authUiState.value = AuthUiState.FatalError("TDLib-Startfehler: ${e.localizedMessage}")
        } finally {
            java.util.Arrays.fill(dbEncKey, 0.toByte())
        }
    }

    private suspend fun closeClientWithoutWipeForClockSync() = clientMutex.withLock {
        val currentClient = tdClient
        if (currentClient != null) {
            closeClientAndAwaitClosed(
                targetClient = currentClient,
                timeoutMs = 4_000L,
                onConfirmedClosed = {
                    if (tdClient === currentClient) {
                        tdClient = null
                    }
                    releaseHandoverLock()
                    _authUiState.value = AuthUiState.Uninitialized
                }
            )
        } else {
            releaseHandoverLock()
            _authUiState.value = AuthUiState.Uninitialized
        }
    }

    // =========================================================================
    // 5. QR-Code & Phone/Code/2FA Authentication Actions (Fire TV D-Pad Ready)
    // =========================================================================

    /**
     * Switches to QR-Code authentication (`RequestQrCodeAuthentication`), the preferred TV flow.
     */
    fun requestQrCodeAuthentication() {
        setPreferQrAuthentication(true)
        scope.launch {
            try {
                executeTdFunction<TdApi.Object>(
                    TdApi.RequestQrCodeAuthentication(LongArray(0)),
                    methodKey = "requestQrCodeAuthentication"
                )
            } catch (e: Exception) {
                _authUiState.value = AuthUiState.WaitPhoneNumber(
                    errorHint = "QR-Login nicht verfügbar (${e.localizedMessage}). Bitte Telefonnummer nutzen."
                )
            }
        }
    }

    /**
     * Switches the UI to Phone Number entry mode as a fallback on TV or primary option on mobile.
     */
    fun switchToPhoneNumberLogin() {
        setPreferQrAuthentication(false)
        _authUiState.value = AuthUiState.WaitPhoneNumber()
    }

    /**
     * Submits the user's phone number via `SetAuthenticationPhoneNumber`.
     */
    fun submitPhoneNumber(rawPhoneNumber: String) {
        val cleanPhone = rawPhoneNumber.trim()
        if (cleanPhone.isEmpty()) {
            _authUiState.value = AuthUiState.WaitPhoneNumber("Bitte eine gültige Telefonnummer eingeben.")
            return
        }
        setPreferQrAuthentication(false)
        lastSubmittedPhone.set(cleanPhone)
        scope.launch {
            try {
                val settings = TdApi.PhoneNumberAuthenticationSettings().apply {
                    allowFlashCall = false
                    allowMissedCall = false
                    isCurrentPhoneNumber = false
                    allowSmsRetrieverApi = false
                }
                executeTdFunction<TdApi.Ok>(
                    TdApi.SetAuthenticationPhoneNumber(cleanPhone, settings),
                    methodKey = "setAuthenticationPhoneNumber"
                )
            } catch (e: Exception) {
                _authUiState.value = AuthUiState.WaitPhoneNumber(
                    errorHint = e.localizedMessage ?: "Telefonnummer abgelehnt."
                )
            }
        }
    }

    /**
     * Submits the Telegram login confirmation code via `CheckAuthenticationCode`.
     */
    fun submitAuthenticationCode(rawCode: String) {
        val cleanCode = rawCode.trim()
        if (cleanCode.isEmpty()) {
            val current = _authUiState.value as? AuthUiState.WaitCode
            _authUiState.value = AuthUiState.WaitCode(
                phoneNumber = current?.phoneNumber ?: lastSubmittedPhone.get(),
                codeLength = current?.codeLength ?: 0,
                errorHint = "Bitte den Bestätigungscode eingeben."
            )
            return
        }
        scope.launch {
            try {
                executeTdFunction<TdApi.Ok>(
                    TdApi.CheckAuthenticationCode(cleanCode),
                    methodKey = "checkAuthenticationCode"
                )
            } catch (e: Exception) {
                val current = _authUiState.value as? AuthUiState.WaitCode
                _authUiState.value = AuthUiState.WaitCode(
                    phoneNumber = current?.phoneNumber ?: lastSubmittedPhone.get(),
                    codeLength = current?.codeLength ?: 0,
                    errorHint = e.localizedMessage ?: "Ungültiger Code."
                )
            }
        }
    }

    /**
     * Submits the 2FA Cloud Password via `CheckAuthenticationPassword`.
     */
    fun submitTwoFactorPassword(password: String) {
        if (password.isEmpty()) {
            val current = _authUiState.value as? AuthUiState.WaitPassword
            _authUiState.value = AuthUiState.WaitPassword(
                passwordHint = current?.passwordHint.orEmpty(),
                hasRecoveryEmail = current?.hasRecoveryEmail ?: false,
                errorHint = "Bitte das 2FA-Passwort eingeben."
            )
            return
        }
        scope.launch {
            try {
                executeTdFunction<TdApi.Ok>(
                    TdApi.CheckAuthenticationPassword(password),
                    methodKey = "checkAuthenticationPassword"
                )
            } catch (e: Exception) {
                val current = _authUiState.value as? AuthUiState.WaitPassword
                _authUiState.value = AuthUiState.WaitPassword(
                    passwordHint = current?.passwordHint.orEmpty(),
                    hasRecoveryEmail = current?.hasRecoveryEmail ?: false,
                    errorHint = e.localizedMessage ?: "2FA-Passwort falsch."
                )
            }
        }
    }

    // =========================================================================
    // 6. Post-Auth Ready Flow: Second-Account Registration, Snapshot & Janitor
    // =========================================================================

    /**
     * Cold-start guard: ensures TDLib client startup has been triggered and waits up to 10 seconds
     * if TDLib is still in `TdAuthUiState.InitializingParameters` before firing RPC calls.
     */
    private suspend fun awaitTdLibInitializedForColdStart() {
        ensureStarted()
        if (authUiState.value is AuthUiState.InitializingParameters) {
            withTimeoutOrNull(10_000L) {
                authUiState.first { it !is AuthUiState.InitializingParameters }
            }
        }
    }

    /**
     * Returns the cached `loggedInTgUserId` if already known (> 0L), or queries `TdApi.GetMe()`
     * once, caches the user ID, and ensures secondary delivery-target registration.
     */
    suspend fun ensureLoggedInTgUserId(): Long = withContext(Dispatchers.IO) {
        awaitTdLibInitializedForColdStart()
        val cached = loggedInTgUserId.get()
        if (cached > 0L) return@withContext cached
        val me = executeTdFunction<TdApi.User>(TdApi.GetMe(), methodKey = "getMe")
        loggedInTgUserId.set(me.id)
        registerSecondaryAccountDeliveryTargetOnce(me.id)
        me.id
    }

    private suspend fun onAuthorizationStateReady(expectedClient: Client?) {
        if (expectedClient == null || tdClient !== expectedClient) {
            return
        }
        try {
            val me = executeTdFunction<TdApi.User>(TdApi.GetMe(), methodKey = "getMe")
            if (tdClient !== expectedClient) {
                return
            }
            loggedInTgUserId.set(me.id)
            _authUiState.value = AuthUiState.Ready(tgUserId = me.id)

            // 1. Report GetMe().id once to POST /api/devices/self/delivery-target
            registerSecondaryAccountDeliveryTargetOnce(me.id)

            if (tdClient !== expectedClient) {
                return
            }
            // 2. Save encrypted minimal auth-session snapshot in noBackupFilesDir/tdlib_db for DATABASE_BROKEN recovery
            saveEncryptedAuthSnapshot()

            // 3. Bot-DM cleanup is owned exclusively by the Cloudflare Worker's active_delivery_chunks LRU-3
            //    eviction & cross-device refcounting (never revoke active 36h tp:* messages on app startup).

            if (tdClient !== expectedClient) {
                return
            }
            // 4. Cap TDLib file cache (~350 MB) via OptimizeStorage so Fire TV Sticks never hit ENOSPC
            optimizeStorageForFireTv()
        } catch (_e: Exception) {
            if (tdClient === expectedClient) {
                _authUiState.value = AuthUiState.Ready(tgUserId = loggedInTgUserId.get())
            }
        }
    }

    /**
     * Calls `TdApi.OptimizeStorage` after startup with a safe ~350 MB ceiling so low-storage
     * Fire TV Sticks never run out of disk space (`ENOSPC`).
     */
    suspend fun optimizeStorageForFireTv(maxSizeBytes: Long = 350L * 1024L * 1024L) {
        try {
            val req = TdApi.OptimizeStorage().apply {
                size = maxSizeBytes
                ttl = 6 * 3600
                count = 200
                immunityDelay = 120
                returnDeletedFileStatistics = false
                chatLimit = 20
            }
            executeTdFunction<TdApi.StorageStatistics>(req, methodKey = "optimizeStorage")
        } catch (_e: Exception) {
            // Best-effort storage guard; never block playback or login
        }
    }

    /**
     * Reports `GetMe().id` once per logged-in Telegram account & user_hash to
     * `POST /api/devices/self/delivery-target` so Fire TV secondary accounts are authorized to receive
     * bot-bridge chunks (0 cleartext Telegram IDs stored in D1!).
     */
    private suspend fun registerSecondaryAccountDeliveryTargetOnce(
        tgUserId: Long,
        force: Boolean = false
    ) {
        if (tgUserId <= 0L) return
        val currentUserHash = keystoreVault.getUserHash().orEmpty()
        if (currentUserHash.isBlank()) return

        val lastReportedTgId = prefs.getLong(PREF_REPORTED_DELIVERY_TG_ID, 0L)
        val lastReportedUserHash = prefs.getString(PREF_REPORTED_DELIVERY_USER_HASH, "").orEmpty()
        if (!force && lastReportedTgId == tgUserId && lastReportedUserHash == currentUserHash) {
            return
        }

        try {
            val resp = authClient.registerSelfDeliveryTarget(tgUserId = tgUserId)
            if (resp.isSuccessful) {
                prefs.edit()
                    .putLong(PREF_REPORTED_DELIVERY_TG_ID, tgUserId)
                    .putString(PREF_REPORTED_DELIVERY_USER_HASH, currentUserHash)
                    .apply()
            }
        } catch (_e: Exception) {
            // Will retry on next session ready or explicit chunk delivery request
        }
    }

    // =========================================================================
    // 7. `FLOOD_WAIT`-Free Bot Resolution (`GetChat` -> `SearchPublicChat` Fallback)
    // =========================================================================

    private fun normalizeBotUsername(rawUsername: String?): String {
        return (rawUsername ?: "")
            .trim()
            .removePrefix("@")
            .lowercase(Locale.ROOT)
    }

    fun getCachedBotChatId(): Long = prefs.getLong(KEY_BOT_CHAT_ID, 0L)

    fun getCachedBotUsername(): String = prefs.getString(PREF_BOT_USERNAME, "").orEmpty()

    fun notifyActiveBotUsername(newBotUsername: String?): Boolean {
        return updateActiveBotUsernameIfChanged(newBotUsername.orEmpty())
    }

    fun invalidateDeliveryCachesForBotSwitch(newBotUsername: String, newBotChatId: Long = 0L) {
        val clean = normalizeBotUsername(newBotUsername)
        chunkRingBuffer.clear()
        synchronized(ringBufferLruLock) {
            ringBufferOrder.clear()
        }
        for ((tag, waiter) in pendingTagWaiters.entries.toList()) {
            if (pendingTagWaiters.remove(tag, waiter)) {
                waiter.cancel()
            }
        }
        val editor = prefs.edit()
        if (clean.isNotEmpty()) {
            editor.putString(PREF_BOT_USERNAME, clean)
        }
        editor.putLong(KEY_BOT_CHAT_ID, newBotChatId)
        editor.apply()
    }

    private fun updateActiveBotUsernameIfChanged(newBotUsername: String): Boolean {
        val clean = normalizeBotUsername(newBotUsername)
        if (clean.isEmpty()) return false
        val existing = getCachedBotUsername()
        if (existing.isNotEmpty() && existing != clean) {
            // Bot username changed: invalidate saved botChatId AND all cached delivery ring-buffer mappings immediately!
            invalidateDeliveryCachesForBotSwitch(clean, 0L)
            return true
        } else if (existing.isEmpty()) {
            prefs.edit().putString(PREF_BOT_USERNAME, clean).apply()
        }
        return false
    }

    /**
     * Resolves `botChatId` for `activeBotUsername` without triggering `FLOOD_WAIT` on `contacts.resolveUsername`:
     * 1. Checks local cache (`savedBotChatId` & `savedBotUsername`).
     * 2. If `savedBotChatId != 0L` and username matches, verifies with local/lightweight `TdApi.GetChat(savedBotChatId)`.
     * 3. Calls `TdApi.SearchPublicChat(cleanUsername)` ONLY on the very first run, when `active_bot_username`
     *    changes, or when `GetChat(savedBotChatId)` returns `400 Chat not found` (or fails).
     */
    suspend fun resolveBotChatId(activeBotUsername: String? = null): Long = botResolveMutex.withLock {
        val requestedUsername = normalizeBotUsername(
            activeBotUsername
                ?: dynamicConfig?.activeBotUsername
                ?: getCachedBotUsername()
        )
        val savedUsername = getCachedBotUsername()
        val savedChatId = getCachedBotChatId()
        val isBotSwitch = requestedUsername.isNotEmpty() && savedUsername.isNotEmpty() && requestedUsername != savedUsername
        if (isBotSwitch) {
            invalidateDeliveryCachesForBotSwitch(requestedUsername, 0L)
        }

        if (savedChatId != 0L && !isBotSwitch) {
            try {
                val existingChat = executeTdFunction<TdApi.Chat>(
                    TdApi.GetChat(savedChatId),
                    methodKey = "getChat"
                )
                if (existingChat.id != 0L) {
                    if (requestedUsername.isNotEmpty() && savedUsername != requestedUsername) {
                        prefs.edit().putString(PREF_BOT_USERNAME, requestedUsername).apply()
                    }
                    return@withLock existingChat.id
                }
            } catch (e: TdLibRpcException) {
                // Only fall through to SearchPublicChat on 400 Chat not found (or invalid chat ID)
                if (e.code != 400 && !e.message.contains("Chat not found", ignoreCase = true)) {
                    throw e
                }
            }
        }

        val targetUsername = requestedUsername.ifEmpty {
            // Refresh dynamic config to see if active_bot_username was updated on server
            val refreshed = authClient.fetchDynamicTdLibConfig()
            dynamicConfig = refreshed
            normalizeBotUsername(refreshed.activeBotUsername)
        }
        require(targetUsername.isNotEmpty()) {
            "Kein active_bot_username für SearchPublicChat verfügbar."
        }

        val resolvedChat = executeTdFunction<TdApi.Chat>(
            TdApi.SearchPublicChat(targetUsername),
            methodKey = "searchPublicChat"
        )
        require(resolvedChat.id != 0L) {
            "SearchPublicChat($targetUsername) lieferte keine gültige chat_id."
        }

        if (isBotSwitch || (savedChatId != 0L && savedChatId != resolvedChat.id)) {
            invalidateDeliveryCachesForBotSwitch(targetUsername, resolvedChat.id)
        } else {
            prefs.edit()
                .putString(PREF_BOT_USERNAME, targetUsername)
                .putLong(KEY_BOT_CHAT_ID, resolvedChat.id)
                .apply()
        }

        return@withLock resolvedChat.id
    }

    /**
     * Stage 2 (4.4): Resolves & sends `TdApi.SendBotStartMessage` once per pool/friend bot username
     * (cached in `startedBotChatIds` so repeat requests make zero redundant TDLib calls).
     */
    suspend fun ensurePoolBotStarted(botUsername: String, startParam: String = ""): Long? {
        val clean = normalizeBotUsername(botUsername)
        if (clean.isEmpty()) return null
        startedBotChatIds[clean]?.let { cached ->
            if (cached != 0L) return cached
        }
        return try {
            val chat = executeTdFunction<TdApi.Chat>(
                TdApi.SearchPublicChat(clean),
                methodKey = "searchPublicChat"
            )
            val botUserId = (chat.type as? TdApi.ChatTypePrivate)?.userId ?: 0L
            if (chat.id != 0L && botUserId != 0L) {
                try {
                    executeTdFunction<TdApi.Message>(
                        TdApi.SendBotStartMessage(botUserId, chat.id, startParam),
                        methodKey = "sendBotStartMessage"
                    )
                } catch (_e: Exception) {
                    // Bot already started or non-fatal
                }
                startedBotChatIds[clean] = chat.id
                chat.id
            } else {
                null
            }
        } catch (_e: Exception) {
            null
        }
    }

    // =========================================================================
    // 8. Polymorphic 60s RAM Ring Buffer (`UpdateNewMessage` + `GetChatHistory`)
    // =========================================================================

    /**
     * Polymorphically extracts `(caption, TdApi.File)` from all four V1 media message types:
     * - `TdApi.MessageDocument` (`content.caption.text`, `content.document.document`) — encrypted `.bin` uploads!
     * - `TdApi.MessageVideo` (`content.caption.text`, `content.video.video`) — imported `result.json` legacy movies!
     * - `TdApi.MessageAnimation` (`content.caption.text`, `content.animation.animation`)
     * - `TdApi.MessageAudio` (`content.caption.text`, `content.audio.audio`)
     */
    fun extractPolymorphicMedia(content: TdApi.MessageContent?): PolymorphicMediaExtract? {
        return when (content) {
            is TdApi.MessageDocument -> {
                val file = content.document?.document ?: return null
                val caption = content.caption?.text.orEmpty()
                PolymorphicMediaExtract(captionText = caption, file = file, contentTypeName = "MessageDocument")
            }

            is TdApi.MessageVideo -> {
                val file = content.video?.video ?: return null
                val caption = content.caption?.text.orEmpty()
                PolymorphicMediaExtract(captionText = caption, file = file, contentTypeName = "MessageVideo")
            }

            is TdApi.MessageAnimation -> {
                val file = content.animation?.animation ?: return null
                val caption = content.caption?.text.orEmpty()
                PolymorphicMediaExtract(captionText = caption, file = file, contentTypeName = "MessageAnimation")
            }

            is TdApi.MessageAudio -> {
                val file = content.audio?.audio ?: return null
                val caption = content.caption?.text.orEmpty()
                PolymorphicMediaExtract(captionText = caption, file = file, contentTypeName = "MessageAudio")
            }

            else -> null
        }
    }

    private fun handleUpdateNewMessage(msg: TdApi.Message?) {
        if (msg == null) return
        // Bot-DM deliveries always arrive in private chats (positive chatId)
        if (msg.chatId <= 0L) return
        val cachedBotChat = getCachedBotChatId()
        // Accept messages from cached botChatId, or buffer private chats before resolveBotChatId caches it
        // (NEVER pin KEY_BOT_CHAT_ID from an unverified UpdateNewMessage — resolveBotChatId is authoritative!)
        if (cachedBotChat != 0L && msg.chatId != cachedBotChat) {
            return
        }

        val extracted = extractPolymorphicMedia(msg.content) ?: return
        val trimmedCaption = extracted.captionText.trim()
        if (!trimmedCaption.startsWith("tp:")) {
            if (cachedBotChat == 0L) {
                return
            }
            putFileState(extracted.file)
            return
        }
        putFileState(extracted.file)

        val resolved = ResolvedChunkMessage(
            correlationTag = trimmedCaption,
            chatId = msg.chatId,
            localMsgId = msg.id, // Strictly local TDLib message ID; NEVER Bot-API ID or shl 20!
            file = extracted.file,
            receivedAtMs = System.currentTimeMillis()
        )
        putInRingBuffer(trimmedCaption, resolved)
    }

    private fun putInRingBuffer(tag: String, entry: ResolvedChunkMessage) {
        val now = System.currentTimeMillis()
        chunkRingBuffer[tag] = entry
        synchronized(ringBufferLruLock) {
            ringBufferOrder.remove(tag)
            ringBufferOrder.add(tag)
            evictExpiredAndOverflowRingBufferLocked(now)
        }
        pendingTagWaiters.remove(tag)?.complete(entry)
    }

    private fun getFromRingBuffer(tag: String, expectedBotChatId: Long = 0L): ResolvedChunkMessage? {
        val now = System.currentTimeMillis()
        val entry = chunkRingBuffer[tag] ?: return null
        if (now - entry.receivedAtMs > RING_BUFFER_TTL_MS) {
            chunkRingBuffer.remove(tag, entry)
            synchronized(ringBufferLruLock) {
                ringBufferOrder.remove(tag)
            }
            return null
        }
        if (expectedBotChatId != 0L && entry.chatId != expectedBotChatId) {
            return null
        }
        // Refresh TdApi.File state if UpdateFile updated it in the meantime
        val latestFile = fileStateById[entry.file.id]
        return if (latestFile != null) {
            entry.copy(file = latestFile)
        } else {
            entry
        }
    }

    private fun evictExpiredAndOverflowRingBufferLocked(nowMs: Long = System.currentTimeMillis()) {
        val iter = ringBufferOrder.iterator()
        while (iter.hasNext()) {
            val key = iter.next()
            val item = chunkRingBuffer[key]
            if (item == null || (nowMs - item.receivedAtMs) > RING_BUFFER_TTL_MS) {
                iter.remove()
                chunkRingBuffer.remove(key)
            }
        }
        while (ringBufferOrder.size > RING_BUFFER_MAX_ENTRIES) {
            val eldest = ringBufferOrder.firstOrNull() ?: break
            ringBufferOrder.remove(eldest)
            chunkRingBuffer.remove(eldest)
        }
    }

    /**
     * Resolves an incoming private-chat bot-bridge chunk by its exact `correlation_tag` (`"tp:<16-hex>"`):
     * 1. Checks if `activeBotUsername` switched and invalidates stale delivery caches immediately.
     * 2. Checks the 60-second RAM ring buffer first (bound to the active bot chat).
     * 3. If not yet present, awaits incoming `UpdateNewMessage` events for up to `awaitTimeoutMs`.
     * 4. Only after timeout falls back to `GetChatHistory(botChatId, 0, 0, 10, false)` and scans
     *    polymorphically (`MessageDocument`, `MessageVideo`, `MessageAnimation`, `MessageAudio`).
     *
     * Strictly uses TDLib local message IDs (`msg.id`) and NEVER uses Bot-API message IDs or `shl 20` in private chat!
     */
    suspend fun resolveChunkByTag(
        correlationTag: String,
        activeBotUsername: String? = null,
        awaitTimeoutMs: Long = DEFAULT_TAG_AWAIT_TIMEOUT_MS,
        isFreshCopy: Boolean = true
    ): ResolvedChunkMessage = withContext(Dispatchers.IO) {
        val cleanTag = correlationTag.trim()
        require(cleanTag.startsWith("tp:")) {
            "Ungültiger correlation_tag (muss mit 'tp:' beginnen): $cleanTag"
        }

        // Bind delivery cache strictly to activeBotUsername (immediate invalidation on bot switch)
        if (!activeBotUsername.isNullOrBlank()) {
            updateActiveBotUsernameIfChanged(activeBotUsername)
        }
        var expectedBotChatId = getCachedBotChatId()
        if (expectedBotChatId == 0L && !activeBotUsername.isNullOrBlank()) {
            // Authoritatively resolve botChatId once on cold start or right after a bot switch
            // so UpdateNewMessage / ring-buffer lookups strictly match the active bot chat.
            expectedBotChatId = try {
                resolveBotChatId(activeBotUsername)
            } catch (ce: CancellationException) {
                throw ce
            } catch (_e: Exception) {
                0L
            }
        }

        // 1. Check 60s RAM Ring Buffer immediately (strictly matching active bot chat if known)
        getFromRingBuffer(cleanTag, expectedBotChatId)?.let { return@withContext it }

        // 2. Only await incoming UpdateNewMessage when Worker actually sent a fresh copyMessage
        //    (when isFreshCopy == false / reused == true, no push event will arrive -> scan GetChatHistory immediately!)
        if (isFreshCopy && awaitTimeoutMs > 0L) {
            val deferred = CompletableDeferred<ResolvedChunkMessage>()
            val existingDeferred = pendingTagWaiters.putIfAbsent(cleanTag, deferred) ?: deferred

            // Double-check ring buffer after registering waiter to prevent race condition
            getFromRingBuffer(cleanTag, expectedBotChatId)?.let { found ->
                pendingTagWaiters.remove(cleanTag, existingDeferred)
                existingDeferred.complete(found)
                return@withContext found
            }

            val awaited = try {
                withTimeoutOrNull(awaitTimeoutMs) {
                    existingDeferred.await()
                }
            } catch (ce: CancellationException) {
                if (!isActive) throw ce
                null
            } finally {
                pendingTagWaiters.remove(cleanTag, existingDeferred)
            }
            if (awaited != null && (expectedBotChatId == 0L || awaited.chatId == expectedBotChatId)) {
                return@withContext awaited
            }
        }

        // 3. Fallback: resolve bot chat (automatically via TdApi.SearchPublicChat if unknown)
        //    and scan GetChatHistory with short propagation backoff (250ms -> 600ms -> 1200ms) on fresh copyMessage
        val botChatId = if (expectedBotChatId != 0L) expectedBotChatId else resolveBotChatId(activeBotUsername)
        val retryDelays = if (isFreshCopy) PROPAGATION_RETRY_DELAYS_MS else LongArray(0)

        var lastHistoryErr: Throwable? = null
        for (attempt in 0..retryDelays.size) {
            if (attempt > 0) {
                delay(retryDelays[attempt - 1])
                getFromRingBuffer(cleanTag, botChatId)?.let { return@withContext it }
            }

            try {
                val history = executeTdFunction<TdApi.Messages>(
                    TdApi.GetChatHistory(botChatId, 0L, 0, 10, false),
                    methodKey = "getChatHistory"
                )

                var matched: ResolvedChunkMessage? = null
                val messages = history.messages ?: emptyArray()
                for (msg in messages) {
                    if (msg == null) continue
                    val extracted = extractPolymorphicMedia(msg.content) ?: continue
                    putFileState(extracted.file)
                    val cap = extracted.captionText.trim()
                    if (cap.startsWith("tp:")) {
                        val entry = ResolvedChunkMessage(
                            correlationTag = cap,
                            chatId = msg.chatId,
                            localMsgId = msg.id,
                            file = extracted.file,
                            receivedAtMs = System.currentTimeMillis()
                        )
                        putInRingBuffer(cap, entry)
                        if (cap == cleanTag && matched == null) {
                            matched = entry
                        }
                    }
                }

                val hit = matched ?: getFromRingBuffer(cleanTag, botChatId)
                if (hit != null) {
                    return@withContext hit
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (err: Exception) {
                lastHistoryErr = err
                if (!isMessageNotFoundError(err) && attempt == retryDelays.size) {
                    throw err
                }
            }
        }

        throw IOException(
            "MESSAGE_NOT_FOUND: Chunk mit correlation_tag '$cleanTag' weder im 60s-Ringpuffer noch in GetChatHistory gefunden.",
            lastHistoryErr
        )
    }

    // =========================================================================
    // 9. File Updates, Download Management & Local Message Cleanup
    // =========================================================================

    private fun handleUpdateFile(file: TdApi.File?) {
        if (file == null) return
        putFileState(file)

        // Update matching file references inside the 60s RAM ring buffer
        for ((tag, existing) in chunkRingBuffer) {
            if (existing.file.id == file.id) {
                chunkRingBuffer.replace(tag, existing, existing.copy(file = file))
            }
        }

        val listeners = fileProgressListeners[file.id] ?: return
        val snapshot = synchronized(listeners) { listeners.toList() }
        for (listener in snapshot) {
            try {
                listener(file)
            } catch (_e: Exception) {
            }
        }
    }

    fun registerFileProgressListener(fileId: Int, listener: (TdApi.File) -> Unit): () -> Unit {
        while (true) {
            val set = fileProgressListeners.getOrPut(fileId) { linkedSetOf() }
            val added = synchronized(set) {
                if (fileProgressListeners[fileId] === set) {
                    set.add(listener)
                    true
                } else {
                    false
                }
            }
            if (added) break
        }
        fileStateById[fileId]?.let { current ->
            try {
                listener(current)
            } catch (_e: Exception) {
            }
        }
        return {
            fileProgressListeners[fileId]?.let { existingSet ->
                synchronized(existingSet) {
                    existingSet.remove(listener)
                    if (existingSet.isEmpty()) {
                        fileProgressListeners.remove(fileId, existingSet)
                    }
                }
            }
        }
    }

    suspend fun downloadFileRange(
        fileId: Int,
        priority: Int = 32,
        offset: Long = 0L,
        limit: Long = 0L,
        synchronous: Boolean = false
    ): TdApi.File {
        val file = executeTdFunction<TdApi.File>(
            TdApi.DownloadFile(fileId, priority, offset, limit, synchronous),
            methodKey = "downloadFile"
        )
        putFileState(file)
        return file
    }

    suspend fun cancelDownloadFile(fileId: Int, onlyIfPending: Boolean = false) {
        try {
            executeTdFunction<TdApi.Ok>(
                TdApi.CancelDownloadFile(fileId, onlyIfPending),
                methodKey = "cancelDownloadFile"
            )
        } catch (_e: Exception) {
        }
    }

    /**
     * Deletes delivered `tp:*` chunk messages locally in the private bot chat via
     * `TdApi.DeleteMessages(botChatId, localMsgIds, true)`.
     */
    suspend fun deleteLocalBotMessages(localMsgIds: LongArray, botChatIdOverride: Long? = null) {
        if (localMsgIds.isEmpty()) return
        val chatId = botChatIdOverride ?: getCachedBotChatId()
        if (chatId == 0L) return
        try {
            executeTdFunction<TdApi.Ok>(
                TdApi.DeleteMessages(chatId, localMsgIds, true),
                methodKey = "deleteMessages"
            )
        } catch (_e: Exception) {
        }
    }

    /**
     * Returns the latest in-memory `TdApi.File` state tracked via `UpdateFile`.
     */
    fun getLatestFileState(fileId: Int): TdApi.File? = fileStateById[fileId]

    /**
     * Queries TDLib for the current `TdApi.File` state and updates `fileStateById`.
     */
    suspend fun queryTdFile(fileId: Int): TdApi.File {
        val file = executeTdFunction<TdApi.File>(
            TdApi.GetFile(fileId),
            methodKey = "getFile"
        )
        putFileState(file)
        return file
    }

    /**
     * Removes a local chunk file from `cacheDir/tdlib_files` via `TdApi.DeleteFile(oldFileId)`
     * once it leaves the 2-chunk local cache (`k-2`).
     */
    suspend fun deleteTdFile(fileId: Int) {
        if (fileId == 0) return
        try {
            executeTdFunction<TdApi.Ok>(
                TdApi.DeleteFile(fileId),
                methodKey = "deleteFile"
            )
        } catch (_e: Exception) {
        } finally {
            removeFileState(fileId)
            val staleTags = mutableListOf<String>()
            for ((tag, entry) in chunkRingBuffer) {
                if (entry.file.id == fileId && chunkRingBuffer.remove(tag, entry)) {
                    staleTags.add(tag)
                }
            }
            if (staleTags.isNotEmpty()) {
                synchronized(ringBufferLruLock) {
                    for (tag in staleTags) {
                        ringBufferOrder.remove(tag)
                    }
                }
            }
        }
    }

    /**
     * 0-Worker-Direkt-Kanal-Fallback (CONTRACT.md §6.1.2):
     * If `POST /api/stream/request-chunk` fails because no Worker is running, and the local
     * TDLib account has direct read access to the supergroup/channel `sourceChatId` (`-100...`),
     * resolves the chunk serverlessly via `TdApi.GetMessage(sourceChatId, botApiMsgId.toLong() shl 20)`.
     */
    suspend fun resolveChunkDirectFromSourceChannel(
        sourceChatId: Long,
        botApiMsgId: Long
    ): ResolvedChunkMessage = withContext(Dispatchers.IO) {
        awaitTdLibInitializedForColdStart()
        val chatIdStr = sourceChatId.toString()
        require(sourceChatId < 0L && chatIdStr.startsWith("-100")) {
            "0-Worker-Direkt-Kanal-Fallback ist strikt auf Supergroups/Kanäle (-100...) beschränkt (sourceChatId=$sourceChatId)."
        }
        require(botApiMsgId > 0L) {
            "Ungültige botApiMsgId für Kanal-Bitshift: $botApiMsgId"
        }

        val tdlibMsgId = botApiMsgId shl 20

        fun isChannelAccessError(err: Throwable): Boolean {
            val upper = (err.message ?: "").uppercase(Locale.ROOT)
            return upper.contains("CHANNEL_PRIVATE") ||
                upper.contains("CHAT NOT FOUND") ||
                upper.contains("CHAT_NOT_FOUND") ||
                upper.contains("CHAT_ID_INVALID") ||
                upper.contains("CHANNEL_INVALID") ||
                upper.contains("PEER_ID_INVALID") ||
                upper.contains("USER_NOT_PARTICIPANT")
        }

        // Ensure TDLib knows about the channel before GetMessage
        try {
            executeTdFunction<TdApi.Chat>(
                TdApi.GetChat(sourceChatId),
                methodKey = "getChatDirectFallback"
            )
        } catch (_e: Exception) {
            // Proceed to GetMessage; if chat is not loaded yet we will trigger LoadChats + GetChat retry below
        }

        val msg = try {
            executeTdFunction<TdApi.Message>(
                TdApi.GetMessage(sourceChatId, tdlibMsgId),
                methodKey = "getMessageDirectFallback"
            )
        } catch (firstErr: Exception) {
            if (!isChannelAccessError(firstErr)) {
                throw firstErr
            }
            // Automatic LoadChats + GetChat retry on CHANNEL_PRIVATE / Chat not found
            try {
                executeTdFunction<TdApi.Ok>(
                    TdApi.LoadChats(TdApi.ChatListMain(), 100),
                    methodKey = "loadChatsDirectFallback"
                )
            } catch (_loadErr: Exception) {
                // 404 from LoadChats simply means all chats are already loaded
            }
            try {
                executeTdFunction<TdApi.Chat>(
                    TdApi.GetChat(sourceChatId),
                    methodKey = "getChatDirectFallbackRetry"
                )
            } catch (_chatRetryErr: Exception) {
            }
            try {
                executeTdFunction<TdApi.Message>(
                    TdApi.GetMessage(sourceChatId, tdlibMsgId),
                    methodKey = "getMessageDirectFallbackRetry"
                )
            } catch (retryErr: Exception) {
                if (isChannelAccessError(retryErr) || isChannelAccessError(firstErr)) {
                    throw IOException(
                        "Kein Zugriff auf den privaten Telegram-Speicherkanal ($sourceChatId) im 0-Worker-Notfallmodus " +
                            "(CHANNEL_PRIVATE / Chat nicht gefunden). Bitte stelle sicher, dass dein Telegram-Konto Mitglied dieses Kanals ist.",
                        retryErr
                    )
                }
                throw retryErr
            }
        }
        val extracted = extractPolymorphicMedia(msg.content)
            ?: throw IOException(
                "Kanal-Nachricht ($sourceChatId / botMsgId=$botApiMsgId / tdlibMsgId=$tdlibMsgId) enthält keine unterstützte Mediendatei."
            )

        putFileState(extracted.file)
        ResolvedChunkMessage(
            correlationTag = "direct:$sourceChatId:$botApiMsgId",
            chatId = sourceChatId,
            localMsgId = msg.id,
            file = extracted.file,
            receivedAtMs = System.currentTimeMillis()
        )
    }

    /**
     * Silently renews an expired TDLib `file_reference` (`FILE_REFERENCE_EXPIRED`) by re-fetching
     * the underlying message via `TdApi.GetMessage(chatId, localMsgId)` (botChatId or sourceChatId).
     */
    suspend fun refreshExpiredFileReference(
        chatId: Long,
        localMsgId: Long
    ): TdApi.File = withContext(Dispatchers.IO) {
        val refreshedMsg = executeTdFunction<TdApi.Message>(
            TdApi.GetMessage(chatId, localMsgId),
            methodKey = "getMessageRefreshFileRef"
        )
        val extracted = extractPolymorphicMedia(refreshedMsg.content)
            ?: throw IOException("Nachricht ($chatId / $localMsgId) bei FILE_REFERENCE_EXPIRED-Erneuerung ohne Medieninhalt.")

        val freshFile = extracted.file
        putFileState(freshFile)

        // Update matching entry in 60s ring buffer if present
        for ((tag, existing) in chunkRingBuffer) {
            if (existing.chatId == chatId && existing.localMsgId == localMsgId) {
                chunkRingBuffer.replace(
                    tag,
                    existing,
                    existing.copy(file = freshFile, receivedAtMs = System.currentTimeMillis())
                )
            }
        }
        freshFile
    }

    // =========================================================================
    // 9b. Channel Upload (`UpdateMessageSendSucceeded` + `ushr 20`) & Windowed Range Download
    // =========================================================================

    private fun handleUpdateMessageSendSucceeded(message: TdApi.Message?, oldMessageId: Long) {
        if (message == null || oldMessageId == 0L) return
        val now = System.currentTimeMillis()
        extractPolymorphicMedia(message.content)?.let { extracted ->
            putFileState(extracted.file)
        }
        recentSucceededMessagesByOldId[oldMessageId] = Pair(message, now)
        evictStaleMessageSendCaches(now)
        pendingMessageSendWaiters.remove(oldMessageId)?.complete(message)
    }

    private fun handleUpdateMessageSendFailed(
        message: TdApi.Message?,
        oldMessageId: Long,
        error: TdApi.Error?
    ) {
        if (oldMessageId == 0L) return
        val now = System.currentTimeMillis()
        val errCode = error?.code ?: 500
        val errMsg = error?.message ?: "UpdateMessageSendFailed (chatId=${message?.chatId ?: 0L})"
        RecordFloodWaitIfApplicable("sendMessage", errCode, errMsg)
        RecordFloodWaitIfApplicable("sendMessageDocument", errCode, errMsg)
        val rpcErr = TdLibRpcException(code = errCode, message = errMsg)
        recentFailedMessagesByOldId[oldMessageId] = Pair(rpcErr, now)
        evictStaleMessageSendCaches(now)
        pendingMessageSendWaiters.remove(oldMessageId)?.completeExceptionally(rpcErr)
    }

    private fun evictStaleMessageSendCaches(nowMs: Long = System.currentTimeMillis()) {
        val ttlMs = 5 * 60 * 1000L
        for ((oldId, pair) in recentSucceededMessagesByOldId) {
            if (nowMs - pair.second > ttlMs) {
                recentSucceededMessagesByOldId.remove(oldId, pair)
            }
        }
        for ((oldId, pair) in recentFailedMessagesByOldId) {
            if (nowMs - pair.second > ttlMs) {
                recentFailedMessagesByOldId.remove(oldId, pair)
            }
        }
    }

    /**
     * Uploads a local staging `.bin` file into a private Telegram storage/mirror channel (`-100...`)
     * strictly via the logged-in TDLib user account (never Bot-API!):
     * 1. Sends `TdApi.InputMessageDocument` with `disableContentTypeDetection = true` and empty caption `""`.
     * 2. Receives temporary local TDLib message ID (`oldMessageId = tempMessage.id`).
     * 3. Strictly awaits `TdApi.UpdateMessageSendSucceeded(message, oldMessageId)` for that exact `oldMessageId`.
     * 4. Computes the canonical Bot-API channel message ID via `val botApiMsgId = (message.id ushr 20)`
     *    and formats `"tg://$channelId/$botApiMsgId"`.
     */
    suspend fun sendChannelDocumentAndAwaitServerMessage(
        channelId: Long,
        stagingFile: File,
        uploadTimeoutMs: Long = 45 * 60 * 1000L,
        onUploadProgress: ((uploadedBytes: Long, totalBytes: Long) -> Unit)? = null
    ): ConfirmedChannelUpload = withContext(Dispatchers.IO) {
        awaitTdLibInitializedForColdStart()
        val channelIdStr = channelId.toString()
        require(channelId < 0L && channelIdStr.startsWith("-100")) {
            "TDLib-Kanal-Upload erfordert zwingend eine Supergroup-/Kanal-ID (-100...), erhalten: $channelId"
        }
        require(stagingFile.exists() && stagingFile.isFile && stagingFile.length() > 0L) {
            "Staging-Datei existiert nicht oder ist leer: ${stagingFile.absolutePath}"
        }

        registerUploadStagingFile(stagingFile)
        var unregisterProgress: (() -> Unit)? = null
        var oldMessageId = 0L

        try {
            // Ensure TDLib has loaded the target storage channel into its local chat cache
            try {
                executeTdFunction<TdApi.Chat>(
                    TdApi.GetChat(channelId),
                    methodKey = "getChatUploadTarget"
                )
            } catch (_firstChatErr: Exception) {
                // Automatic LoadChats + GetChat retry on Chat not found / cold TDLib chat cache
                try {
                    executeTdFunction<TdApi.Ok>(
                        TdApi.LoadChats(TdApi.ChatListMain(), 100),
                        methodKey = "loadChatsUploadTargetFallback"
                    )
                } catch (_loadErr: Exception) {
                    // 404 from LoadChats simply means all chats are already loaded
                }
                try {
                    executeTdFunction<TdApi.Chat>(
                        TdApi.GetChat(channelId),
                        methodKey = "getChatUploadTargetRetry"
                    )
                } catch (_chatRetryErr: Exception) {
                    // Proceed to SendMessage; TDLib will return a clear RPC error if channel is inaccessible
                }
            }

            val wrappedDoc = TdApi.InputDocument(
                TdApi.InputFileLocal(stagingFile.absolutePath),
                null,
                true
            )
            val inputDocument = TdApi.InputMessageDocument(
                wrappedDoc,
                TdApi.FormattedText("", emptyArray())
            )
            val sendOptions = TdApi.MessageSendOptions().apply {
                disableNotification = true
                fromBackground = true
            }

            val tempMessage = executeTdFunction<TdApi.Message>(
                TdApi.SendMessage().apply {
                    chatId = channelId
                    options = sendOptions
                    inputMessageContent = inputDocument
                },
                methodKey = "sendMessageDocument"
            )

            oldMessageId = tempMessage.id
            require(oldMessageId != 0L) {
                "SendMessage lieferte keine gültige temporäre oldMessageId."
            }

            val deferred = CompletableDeferred<TdApi.Message>()
            val waiter = pendingMessageSendWaiters.putIfAbsent(oldMessageId, deferred) ?: deferred

            // Check if UpdateMessageSendSucceeded or UpdateMessageSendFailed already arrived before waiter registration
            recentSucceededMessagesByOldId.remove(oldMessageId)?.let { (succeededMsg, _) ->
                pendingMessageSendWaiters.remove(oldMessageId, waiter)
                waiter.complete(succeededMsg)
            }
            recentFailedMessagesByOldId.remove(oldMessageId)?.let { (failedErr, _) ->
                pendingMessageSendWaiters.remove(oldMessageId, waiter)
                waiter.completeExceptionally(failedErr)
            }

            val tempExtracted = extractPolymorphicMedia(tempMessage.content)
            val totalSize = stagingFile.length()
            if (tempExtracted != null && onUploadProgress != null) {
                val fileId = tempExtracted.file.id
                unregisterProgress = registerFileProgressListener(fileId) { updatedFile ->
                    val remoteUploaded = updatedFile.remote?.uploadedSize ?: 0L
                    onUploadProgress(minOf(totalSize, maxOf(0L, remoteUploaded)), totalSize)
                }
            }

            val confirmedMessage = withTimeoutOrNull(uploadTimeoutMs) {
                waiter.await()
            } ?: throw IOException(
                "Timeout (${uploadTimeoutMs}ms) beim Warten auf UpdateMessageSendSucceeded für oldMessageId=$oldMessageId."
            )

            val finalTdLibMsgId = confirmedMessage.id
            require(finalTdLibMsgId > 0L && (finalTdLibMsgId and 0xFFFFFL) == 0L) {
                "UpdateMessageSendSucceeded verletzt Bit-Shift-Invariante (temporäre TDLib-ID): finalTdLibMsgId=$finalTdLibMsgId, oldMessageId=$oldMessageId."
            }
            require(finalTdLibMsgId != oldMessageId) {
                "UpdateMessageSendSucceeded lieferte keine neue Server-message.id (finalTdLibMsgId=$finalTdLibMsgId, oldMessageId=$oldMessageId)."
            }
            val botApiMsgId = validateAndExtractBotApiMessageId(finalTdLibMsgId)
            val serverTdlibMsgId = finalTdLibMsgId

            val confirmedMedia = extractPolymorphicMedia(confirmedMessage.content)
            val uploadedFileId = confirmedMedia?.file?.id ?: tempExtracted?.file?.id ?: 0

            onUploadProgress?.invoke(totalSize, totalSize)

            ConfirmedChannelUpload(
                channelId = channelId,
                oldLocalMsgId = oldMessageId,
                tdlibServerMsgId = serverTdlibMsgId,
                botApiMsgId = botApiMsgId,
                canonicalTgUri = "tg://$channelId/$botApiMsgId",
                uploadedFileId = uploadedFileId
            )
        } finally {
            unregisterProgress?.invoke()
            if (oldMessageId != 0L) {
                pendingMessageSendWaiters.remove(oldMessageId)
            }
            unregisterUploadStagingFile(stagingFile)
        }
    }

    /**
     * Downloads an exact byte window `[offset, offset + limit)` of a TDLib `fileId` and suspends
     * until the requested range is available on disk in `file.local.path`.
     */
    suspend fun awaitFileRangeDownloaded(
        fileId: Int,
        offset: Long,
        limit: Long,
        priority: Int = 32,
        timeoutMs: Long = 30 * 60 * 1000L,
        onDownloadProgress: ((downloadedInWindow: Long, windowBytes: Long) -> Unit)? = null
    ): TdApi.File = withContext(Dispatchers.IO) {
        require(fileId != 0) { "Ungültige TDLib fileId: 0" }
        require(offset >= 0L) { "offset muss >= 0 sein: $offset" }
        require(limit > 0L) { "limit muss > 0 sein: $limit" }

        fun isRangeSatisfied(f: TdApi.File): Boolean {
            val local = f.local ?: return false
            val path = local.path.orEmpty()
            if (path.isBlank() || !File(path).exists()) return false
            if (local.isDownloadingCompleted) return true
            val dlOffset = local.downloadOffset
            val dlPrefix = local.downloadedPrefixSize
            val knownTotal = when {
                f.expectedSize > 0L -> f.expectedSize
                f.size > 0L -> f.size
                else -> Long.MAX_VALUE
            }
            val effectiveTargetEnd = minOf(offset + limit, knownTotal)
            val requiredLenFromOffset = maxOf(0L, effectiveTargetEnd - offset)
            return dlOffset <= offset && (dlOffset + dlPrefix) >= (offset + requiredLenFromOffset)
        }

        val readyDeferred = CompletableDeferred<TdApi.File>()
        val unregister = registerFileProgressListener(fileId) { updated ->
            val local = updated.local
            if (local != null && onDownloadProgress != null) {
                val availableFromOffset = if (local.isDownloadingCompleted) {
                    limit
                } else if (local.downloadOffset <= offset) {
                    maxOf(0L, minOf(limit, (local.downloadOffset + local.downloadedPrefixSize) - offset))
                } else {
                    0L
                }
                onDownloadProgress(availableFromOffset, limit)
            }
            if (isRangeSatisfied(updated)) {
                readyDeferred.complete(updated)
            }
        }

        try {
            val initial = downloadFileRange(
                fileId = fileId,
                priority = priority,
                offset = offset,
                limit = limit,
                synchronous = false
            )
            if (isRangeSatisfied(initial)) {
                onDownloadProgress?.invoke(limit, limit)
                return@withContext initial
            }

            val completedFile = withTimeoutOrNull(timeoutMs) {
                readyDeferred.await()
            } ?: throw IOException(
                "Timeout (${timeoutMs}ms) beim fensterweisen TDLib-Download (fileId=$fileId, offset=$offset, limit=$limit)."
            )

            onDownloadProgress?.invoke(limit, limit)
            completedFile
        } finally {
            unregister()
        }
    }

    // =========================================================================
    // 10. Power-Loss Protection: Encrypted Auth Snapshot & `DATABASE_BROKEN` Recovery
    // =========================================================================

    private fun getOrCreateSnapshotSecretKey(): SecretKey {
        keystoreVault.ensureClockValidForExternalKeystore()
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getEntry(TDLIB_SNAPSHOT_STORE_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            TDLIB_SNAPSHOT_STORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false) // Strictly false for Fire TV / Android TV
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encryptWithSnapshotKey(plainBytes: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSnapshotSecretKey())
        cipher.updateAAD(SNAPSHOT_AAD)
        val iv = cipher.iv ?: throw IllegalStateException("Missing GCM IV")
        val cipherWithTag = cipher.doFinal(plainBytes)
        val out = ByteArray(2 + iv.size + cipherWithTag.size)
        out[0] = SNAPSHOT_MAGIC_VERSION
        out[1] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2, iv.size)
        System.arraycopy(cipherWithTag, 0, out, 2 + iv.size, cipherWithTag.size)
        return out
    }

    private fun decryptWithSnapshotKey(blob: ByteArray): ByteArray {
        require(blob.size > 2 + 12 + 16 && blob[0] == SNAPSHOT_MAGIC_VERSION) {
            "Ungültiger TDLib-Auth-Snapshot-Header"
        }
        val ivLen = blob[1].toInt() and 0xFF
        require(ivLen in 12..16 && 2 + ivLen + 16 < blob.size) {
            "Ungültige TDLib-Auth-Snapshot-IV-Länge: $ivLen"
        }
        val iv = blob.copyOfRange(2, 2 + ivLen)
        val cipherWithTag = blob.copyOfRange(2 + ivLen, blob.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateSnapshotSecretKey(), GCMParameterSpec(128, iv))
        cipher.updateAAD(SNAPSHOT_AAD)
        return cipher.doFinal(cipherWithTag)
    }

    private fun getOrCreateDatabaseEncryptionKey(): ByteArray {
        val savedB64u = prefs.getString(PREF_DB_ENC_BLOB_B64U, null)
        var mustResetCorruptDb = false
        if (!savedB64u.isNullOrBlank()) {
            var lastTransientErr: Exception? = null
            var isPermanentCorruption = false
            for (attempt in 0..2) {
                try {
                    val decrypted = decryptWithSnapshotKey(TeleportCrypto.decodeBase64Url(savedB64u))
                    if (decrypted.size == 32) {
                        return decrypted
                    }
                    java.util.Arrays.fill(decrypted, 0.toByte())
                    isPermanentCorruption = true
                    break
                } catch (e: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                    // Never treat Pre-NTP clock errors as permanent corruption or overwrite existing DB key!
                    throw e
                } catch (e: Exception) {
                    if (!keystoreVault.isClockSyncedForKeystore()) {
                        throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                            "Geräteuhr während TDLib-Datenbankschlüssel-Entschlüsselung nicht synchronisiert (Pre-NTP)."
                        )
                    }
                    val permanent = e is AEADBadTagException ||
                        e is KeyPermanentlyInvalidatedException ||
                        e is IllegalArgumentException ||
                        e is IndexOutOfBoundsException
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
                }
            }
            if (!isPermanentCorruption && lastTransientErr != null) {
                throw lastTransientErr
            }
            mustResetCorruptDb = isPermanentCorruption
        }
        val freshKey = TeleportCrypto.randomBytes(32)
        try {
            val encryptedBlob = encryptWithSnapshotKey(freshKey)
            val saved = prefs.edit()
                .putString(PREF_DB_ENC_BLOB_B64U, TeleportCrypto.encodeBase64Url(encryptedBlob))
                .commit()
            if (!saved) {
                throw IOException("Konnte TDLib-Datenbankschlüssel nicht persistent speichern.")
            }
            if (mustResetCorruptDb) {
                wipeLocalTdLibDatabaseLocked()
            }
        } catch (e: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            java.util.Arrays.fill(freshKey, 0.toByte())
            throw e
        } catch (e: Exception) {
            java.util.Arrays.fill(freshKey, 0.toByte())
            if (!keystoreVault.isClockSyncedForKeystore()) {
                throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                    "Geräteuhr während TDLib-Datenbankschlüssel-Erzeugung nicht synchronisiert (Pre-NTP)."
                )
            }
            throw IllegalStateException("TDLib-Datenbankschlüssel konnte nicht sicher im AndroidKeyStore verschlüsselt/gespeichert werden.", e)
        }
        return freshKey
    }

    /**
     * Saves an AndroidKeyStore AES-256-GCM encrypted snapshot of the minimal TDLib auth state files
     * (`td.binlog` / auth key state) inside `File(context.noBackupFilesDir, "tdlib_db")`
     * after successful login (`AuthorizationStateReady`).
     */
    suspend fun saveEncryptedAuthSnapshot() = withContext(Dispatchers.IO) {
        try {
            val dbDir = tdlibDatabaseDirectory
            // Never copy a live WAL-mode db.sqlite file while uncommitted WAL frames exist;
            // doing so produces an inconsistent snapshot that can immediately re-trigger DATABASE_BROKEN.
            val dbSqliteWal = File(dbDir, "db.sqlite-wal")
            val hasActiveSqliteWal = dbSqliteWal.exists() && dbSqliteWal.length() > 0L

            val candidateFiles = dbDir.listFiles()?.filter { file ->
                file.isFile &&
                    file.name != authSnapshotFile.name &&
                    file.name != authSnapshotTmpFile.name &&
                    !file.name.endsWith("-journal") &&
                    !file.name.endsWith("-wal") &&
                    !file.name.endsWith("-shm") &&
                    (
                        file.name.startsWith("td.binlog") ||
                            (!hasActiveSqliteWal && file.name == "db.sqlite")
                        ) &&
                    file.length() in 1L..(4 * 1024 * 1024L)
            }.orEmpty()

            if (candidateFiles.isEmpty()) return@withContext

            val zipBuffer = ByteArrayOutputStream()
            ZipOutputStream(zipBuffer).use { zos ->
                for (file in candidateFiles) {
                    val bytes = file.readBytes()
                    try {
                        val entry = ZipEntry(file.name)
                        entry.time = file.lastModified()
                        zos.putNextEntry(entry)
                        zos.write(bytes)
                        zos.closeEntry()
                    } finally {
                        Arrays.fill(bytes, 0.toByte())
                    }
                }
            }

            val zipBytes = zipBuffer.toByteArray()
            val encryptedBytes = try {
                encryptWithSnapshotKey(zipBytes)
            } finally {
                Arrays.fill(zipBytes, 0.toByte())
            }
            TeleportKeystoreVault.atomicWriteBytes(
                target = authSnapshotFile,
                tmp = authSnapshotTmpFile,
                bytes = encryptedBytes
            )
        } catch (_e: Exception) {
            // Non-fatal: snapshot will be updated on next clean start
        }
    }

    private fun isDatabaseBrokenError(code: Int, message: String): Boolean {
        return Companion.isDatabaseBrokenError(code, message)
    }

    /**
     * Auto-Recovery when Fire TV suffers power loss (Steckerziehen) and TDLib reports `DATABASE_BROKEN`:
     * 1. Closes the broken TDLib client instance.
     * 2. Restores the encrypted auth snapshot from `noBackupFilesDir/tdlib_db/tdlib_auth_snapshot_v1.enc`
     *    (or cleans corrupt SQLite/binlog journal files if no snapshot exists yet).
     * 3. Re-initializes the TDLib singleton client seamlessly.
     */
    private suspend fun recoverFromBrokenDatabaseAndRestart() = clientMutex.withLock {
        val attempt = recoveryAttemptCount.incrementAndGet()
        if (attempt > 2) {
            _authUiState.value = AuthUiState.FatalError(
                "TDLib-Datenbank nach Stromausfall beschädigt (Auto-Recovery erschöpft)."
            )
            return@withLock
        }

        val oldClient = tdClient
        if (oldClient != null) {
            val closed = closeClientAndAwaitClosed(
                targetClient = oldClient,
                timeoutMs = 4_000L,
                onConfirmedClosed = {
                    if (tdClient === oldClient) {
                        tdClient = null
                    }
                    releaseHandoverLock()
                }
            )
            if (!closed) {
                _authUiState.value = AuthUiState.FatalError(
                    "TDLib-Client konnte vor dem Datenbank-Recovery nicht rechtzeitig geschlossen werden."
                )
                return@withLock
            }
        } else {
            releaseHandoverLock()
        }
        val dbDir = tdlibDatabaseDirectory
        val maxEncryptedSnapshotBytes = 16L * 1024L * 1024L
        val snapshotBytes = if (authSnapshotFile.exists() && authSnapshotFile.length() in 1L..maxEncryptedSnapshotBytes) {
            try {
                decryptWithSnapshotKey(authSnapshotFile.readBytes())
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                // Never wipe tdlib_db when Keystore snapshot decryption only failed due to Pre-NTP clock reset!
                recoveryAttemptCount.decrementAndGet()
                _authUiState.value = AuthUiState.Uninitialized
                return@withLock
            } catch (_e: Exception) {
                if (!keystoreVault.isClockSyncedForKeystore()) {
                    recoveryAttemptCount.decrementAndGet()
                    _authUiState.value = AuthUiState.Uninitialized
                    return@withLock
                }
                null
            }
        } else {
            null
        }

        try {
            // Remove broken database & binlog files inside noBackupFilesDir/tdlib_db (preserving the encrypted snapshot)
            dbDir.listFiles()?.forEach { file ->
                if (file.name != authSnapshotFile.name) {
                    file.deleteRecursively()
                }
            }

            if (snapshotBytes != null && attempt == 1) {
                try {
                    ZipInputStream(ByteArrayInputStream(snapshotBytes)).use { zis ->
                        var entry = zis.nextEntry
                        var totalExtractedBytes = 0L
                        val maxTotalExtractedBytes = 16L * 1024L * 1024L // 16 MB Zip-Bomb-Schutz
                        val maxEntries = 32
                        var entryCount = 0
                        val copyBuf = ByteArray(16 * 1024)
                        try {
                            while (entry != null) {
                                if (++entryCount > maxEntries) {
                                    throw IOException("Snapshot überschreitet maximale Eintragsanzahl.")
                                }
                                if (!entry.isDirectory) {
                                    val safeName = File(entry.name).name
                                    val isAllowedName = safeName.isNotEmpty() &&
                                        !safeName.contains("..") &&
                                        (safeName.startsWith("td.binlog") || safeName.startsWith("db.sqlite"))
                                    if (isAllowedName) {
                                        val targetFile = File(dbDir, safeName)
                                        FileOutputStream(targetFile).use { fos ->
                                            while (true) {
                                                val n = zis.read(copyBuf)
                                                if (n <= 0) break
                                                totalExtractedBytes += n.toLong()
                                                if (totalExtractedBytes > maxTotalExtractedBytes) {
                                                    throw IOException("Snapshot überschreitet maximales Entpack-Limit.")
                                                }
                                                fos.write(copyBuf, 0, n)
                                            }
                                            fos.fd.sync()
                                        }
                                    }
                                }
                                zis.closeEntry()
                                entry = zis.nextEntry
                            }
                        } finally {
                            Arrays.fill(copyBuf, 0.toByte())
                        }
                    }
                } catch (_e: Exception) {
                    // If snapshot unzip fails, start with a clean tdlib_db directory
                    dbDir.listFiles()?.forEach { file ->
                        if (file.name != authSnapshotFile.name) {
                            file.deleteRecursively()
                        }
                    }
                }
            }
        } finally {
            snapshotBytes?.let { Arrays.fill(it, 0.toByte()) }
        }

        createAndBindTdClientLocked()
    }

    private fun handleGlobalTdLibError(error: TdApi.Error) {
        val msg = error.message.orEmpty()
        val floodKey = resolveGlobalErrorFloodWaitKey(msg)
        RecordFloodWaitIfApplicable(floodKey, error.code, msg)
        if (isDatabaseBrokenError(error.code, msg)) {
            scope.launch {
                recoverFromBrokenDatabaseAndRestart()
            }
        }
    }

    private fun handleTdLibException(err: Throwable?) {
        val msg = err?.message.orEmpty()
        if (isDatabaseBrokenError(500, msg)) {
            scope.launch {
                recoverFromBrokenDatabaseAndRestart()
            }
        }
    }

    // =========================================================================
    // 11. NetworkCallback (`SetNetworkType` + OkHttp Pool Eviction) & `FLOOD_WAIT` (+20%)
    // =========================================================================

    private fun safeNetworkHandle(network: Network): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            network.networkHandle
        } else {
            network.hashCode().toLong()
        }
    }

    fun registerNetworkCallback() {
        if (!networkCallbackRegistered.compareAndSet(false, true)) return
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: run {
            networkCallbackRegistered.set(false)
            return
        }
        isDefaultNetworkOnline.set(resolveTdNetworkType() !is TdApi.NetworkTypeNone)
        try {
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val handle = safeNetworkHandle(network)
                    val wasOffline = !isDefaultNetworkOnline.getAndSet(true)
                    val prevHandle = lastActiveNetworkHandle.getAndSet(handle)
                    if (wasOffline || (prevHandle != 0L && prevHandle != handle)) {
                        // Network switched or recovered: evict stale sockets from OkHttp ConnectionPool
                        try {
                            authClient.httpClient.connectionPool.evictAll()
                        } catch (_e: Exception) {
                        }
                    }
                    val netCaps = try {
                        cm.getNetworkCapabilities(network)
                    } catch (_e: Exception) {
                        null
                    }
                    if (netCaps != null) {
                        applyCurrentNetworkTypeToTdLib(netCaps)
                    } else {
                        // Android 11-15 / HyperOS may fire onAvailable() before capabilities are populated;
                        // avoid falsely reverting isDefaultNetworkOnline to false until onCapabilitiesChanged arrives.
                        val fallbackNetType = resolveTdNetworkType(null)
                        applyExplicitNetworkTypeToTdLib(
                            if (fallbackNetType is TdApi.NetworkTypeNone) TdApi.NetworkTypeOther() else fallbackNetType
                        )
                    }
                    if (isDefaultNetworkOnline.get() && (wasOffline || (prevHandle != 0L && prevHandle != handle))) {
                        notifyNetworkRestoredListeners()
                    }
                }

                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                    val netHandle = safeNetworkHandle(network)
                    val activeHandle = lastActiveNetworkHandle.get()
                    if (activeHandle != 0L && activeHandle != netHandle) {
                        // Ignore stale capability updates from a superseded network during Wi-Fi/cellular handoff
                        return
                    }
                    val hasInternet = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    if (activeHandle == 0L && hasInternet) {
                        lastActiveNetworkHandle.compareAndSet(0L, netHandle)
                    }
                    val wasOffline = !isDefaultNetworkOnline.getAndSet(hasInternet)
                    applyCurrentNetworkTypeToTdLib(networkCapabilities)
                    if (wasOffline && hasInternet) {
                        notifyNetworkRestoredListeners()
                    }
                }

                override fun onLost(network: Network) {
                    val lostHandle = safeNetworkHandle(network)
                    val activeHandle = lastActiveNetworkHandle.get()
                    if (activeHandle != 0L && activeHandle != lostHandle) {
                        // A newer default network has already taken over via onAvailable(); do not tear it down!
                        return
                    }
                    // Double-check whether Android already promoted another active network with internet access
                    val replacementNet = try {
                        cm.activeNetwork
                    } catch (_e: Exception) {
                        null
                    }
                    if (replacementNet != null) {
                        val replacementHandle = safeNetworkHandle(replacementNet)
                        val replacementCaps = try {
                            cm.getNetworkCapabilities(replacementNet)
                        } catch (_e: Exception) {
                            null
                        }
                        if (replacementHandle != lostHandle &&
                            replacementCaps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
                        ) {
                            lastActiveNetworkHandle.set(replacementHandle)
                            isDefaultNetworkOnline.set(true)
                            try {
                                authClient.httpClient.connectionPool.evictAll()
                            } catch (_e: Exception) {
                            }
                            applyCurrentNetworkTypeToTdLib(replacementCaps)
                            notifyNetworkRestoredListeners()
                            return
                        }
                    }

                    lastActiveNetworkHandle.compareAndSet(lostHandle, 0L)
                    isDefaultNetworkOnline.set(false)
                    try {
                        authClient.httpClient.connectionPool.evictAll()
                    } catch (_e: Exception) {
                    }
                    applyExplicitNetworkTypeToTdLib(TdApi.NetworkTypeNone())
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                cm.registerDefaultNetworkCallback(callback)
            } else {
                val request = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build()
                cm.registerNetworkCallback(request, callback)
            }
        } catch (_e: Exception) {
            networkCallbackRegistered.set(false)
        }
    }

    private fun resolveTdNetworkType(explicitCaps: NetworkCapabilities? = null): TdApi.NetworkType {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return TdApi.NetworkTypeOther()
        val caps = explicitCaps ?: try {
            val activeNet = cm.activeNetwork
            if (activeNet != null) cm.getNetworkCapabilities(activeNet) else null
        } catch (_e: Exception) {
            null
        } ?: return TdApi.NetworkTypeNone()

        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            return TdApi.NetworkTypeNone()
        }
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> TdApi.NetworkTypeWiFi()

            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> {
                val isRoaming = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
                } else {
                    val tm = appContext.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
                    tm?.isNetworkRoaming == true
                }
                if (isRoaming) TdApi.NetworkTypeMobileRoaming() else TdApi.NetworkTypeMobile()
            }

            else -> TdApi.NetworkTypeOther()
        }
    }

    private fun applyExplicitNetworkTypeToTdLib(netType: TdApi.NetworkType) {
        val client = tdClient ?: return
        try {
            client.send(TdApi.SetNetworkType(netType), { })
        } catch (_e: Exception) {
        }
    }

    private fun applyCurrentNetworkTypeToTdLib(explicitCaps: NetworkCapabilities? = null) {
        val netType = resolveTdNetworkType(explicitCaps)
        isDefaultNetworkOnline.set(netType !is TdApi.NetworkTypeNone)
        applyExplicitNetworkTypeToTdLib(netType)
    }

    /**
     * Parses `FLOOD_WAIT_<X>` or `Too Many Requests: retry after <X>` errors,
     * applies a **+20% safety buffer** (`ceil(seconds * 1.20)`), and persists the unlock timestamp.
     */
    private fun RecordFloodWaitIfApplicable(methodKey: String, code: Int, message: String): Long {
        val unblockAtMs = recordFloodWaitIntoMap(
            floodWaitMap = floodWaitMap,
            methodKey = methodKey,
            code = code,
            message = message
        )
        if (unblockAtMs > 0L) {
            persistFloodWaits()
        }
        return unblockAtMs
    }

    private fun loadPersistedFloodWaits() {
        loadPersistedFloodWaitMapFromPrefs(prefs, floodWaitMap)
    }

    private fun persistFloodWaits() {
        persistFloodWaitMapToPrefs(prefs, floodWaitMap)
    }

    fun getRemainingFloodWaitMs(methodKey: String): Long {
        return computeRemainingFloodWaitMs(floodWaitMap, methodKey)
    }

    // =========================================================================
    // 12. Startup-Janitor (Cache Files Sparing Upload-Staging + Bot-Chat `tp:*`)
    // =========================================================================

    /**
     * Marks a file or directory inside `cacheDir/tdlib_files` as an active upload-staging path
     * so the Startup-Janitor never deletes it.
     */
    private fun normalizeStagingPath(file: File): String =
        try {
            file.canonicalPath
        } catch (_e: Exception) {
            file.absolutePath
        }

    fun registerUploadStagingFile(file: File) {
        activeUploadStagingPaths.add(normalizeStagingPath(file))
    }

    fun unregisterUploadStagingFile(file: File) {
        activeUploadStagingPaths.remove(normalizeStagingPath(file))
    }

    fun isActiveUploadStagingPath(file: File): Boolean {
        val candidate = normalizeStagingPath(file)
        return activeUploadStagingPaths.any { candidate == it || candidate.startsWith("$it/") }
    }

    private fun isUploadStagingFile(file: File): Boolean {
        if (isActiveUploadStagingPath(file)) {
            return true
        }
        val nameLower = file.name.lowercase(Locale.ROOT)
        if (nameLower.startsWith("upload_staging") ||
            nameLower.startsWith("staging_") ||
            nameLower.endsWith(".upload_staging") ||
            nameLower.endsWith(".staging")
        ) {
            return true
        }
        var parent = file.parentFile
        while (parent != null && parent.absolutePath != tdlibFilesDirectory.absolutePath) {
            val pName = parent.name.lowercase(Locale.ROOT)
            if (pName == "upload_staging" || pName.startsWith("upload_staging_")) {
                return true
            }
            parent = parent.parentFile
        }
        return false
    }

    /**
     * Startup-Janitor Part 1 (Filesystem):
     * Deletes old streaming cache files in `File(context.cacheDir, "tdlib_files")` on app start,
     * strictly sparing active upload-staging files!
     */
    fun runStartupFileJanitor(deleteAllNonStagingOnStartup: Boolean = true): Int {
        val rootDir = tdlibFilesDirectory
        if (!rootDir.exists()) return 0
        val now = System.currentTimeMillis()
        var deletedCount = 0

        fun sweepDirectory(dir: File) {
            val children = dir.listFiles() ?: return
            for (child in children) {
                if (isUploadStagingFile(child)) {
                    continue
                }
                if (child.isDirectory) {
                    sweepDirectory(child)
                    val remaining = child.listFiles()
                    if (remaining != null && remaining.isEmpty()) {
                        child.delete()
                    }
                } else if (child.isFile) {
                    val ageMs = now - child.lastModified()
                    if (deleteAllNonStagingOnStartup || ageMs >= STALE_CACHE_FILE_MAX_AGE_MS) {
                        if (child.delete()) {
                            deletedCount++
                        }
                    }
                }
            }
        }

        try {
            sweepDirectory(rootDir)
        } catch (_e: Exception) {
        }
        try {
            val stagingRoot = File(rootDir, TdLibSinglePassUploader.STAGING_SUBDIR_NAME)
            val checkpointDir = File(appContext.noBackupFilesDir, TdLibSinglePassUploader.CHECKPOINT_DIR_NAME)
            deletedCount += sweepOrphanUploadStagingDirectories(
                stagingRoot = stagingRoot,
                checkpointDir = checkpointDir,
                nowMs = now,
                maxAgeMs = ORPHAN_UPLOAD_STAGING_MAX_AGE_MS,
                isActivePath = { f -> isActiveUploadStagingPath(f) }
            )
        } catch (_e: Exception) {
        }
        return deletedCount
    }

    /**
     * Retained for API compatibility as a safe no-op.
     * Bot-DM `tp:*` chunk lifecycle and message deletion are owned exclusively by the Cloudflare Worker's
     * `active_delivery_chunks` LRU-3 eviction & cross-device reference counting so startup on one device
     * never revokes active 36-hour delivery messages used by Web, Fire TV, or secondary devices.
     */
    @Suppress("UNUSED_PARAMETER")
    suspend fun cleanupStaleBotChatTpMessages(activeBotUsername: String? = null): Int = 0

    // =========================================================================
    // 13. Coroutine RPC Bridge for TDLib `Client.send` with `FLOOD_WAIT` Guard
    // =========================================================================

    @Suppress("UNCHECKED_CAST")
    suspend fun <T : TdApi.Object> executeTdFunction(
        function: TdApi.Function<*>,
        methodKey: String = function.javaClass.simpleName,
        timeoutMs: Long = DEFAULT_RPC_TIMEOUT_MS
    ): T {
        val waitMs = getRemainingFloodWaitMs(methodKey)
        if (waitMs > 0L) {
            if (waitMs <= 10_000L) {
                delay(waitMs)
            } else {
                throw TdLibFloodWaitException(
                    methodKey = methodKey,
                    retryAfterMs = waitMs,
                    unblockAtEpochMs = System.currentTimeMillis() + waitMs
                )
            }
        }

        val activeClient = tdClient
            ?: throw IllegalStateException("TDLib-Singleton ist noch nicht gestartet.")

        suspend fun invokeCancellable(): T = suspendCancellableCoroutine { cont ->
            val resumed = AtomicBoolean(false)
            try {
                activeClient.send(function, { result ->
                    if (!resumed.compareAndSet(false, true) || !cont.isActive) return@send
                    when (result) {
                        is TdApi.Error -> {
                            val unblockAt = RecordFloodWaitIfApplicable(methodKey, result.code, result.message.orEmpty())
                            if (isDatabaseBrokenError(result.code, result.message.orEmpty())) {
                                scope.launch { recoverFromBrokenDatabaseAndRestart() }
                            }
                            if (unblockAt > 0L) {
                                val rem = maxOf(0L, unblockAt - System.currentTimeMillis())
                                cont.resumeWithException(
                                    TdLibFloodWaitException(
                                        methodKey = methodKey,
                                        retryAfterMs = rem,
                                        unblockAtEpochMs = unblockAt
                                    )
                                )
                            } else {
                                cont.resumeWithException(
                                    TdLibRpcException(
                                        code = result.code,
                                        message = result.message ?: "Unbekannter TDLib-Fehler"
                                    )
                                )
                            }
                        }

                        null -> {
                            cont.resumeWithException(
                                TdLibRpcException(code = -1, message = "Leere TDLib-Antwort für $methodKey")
                            )
                        }

                        else -> {
                            try {
                                cont.resume(result as T)
                            } catch (castErr: ClassCastException) {
                                cont.resumeWithException(
                                    TdLibRpcException(
                                        code = -2,
                                        message = "Unerwarteter TDLib-Rückgabetyp ${result.javaClass.simpleName} für $methodKey"
                                    )
                                )
                            }
                        }
                    }
                }, { err ->
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resumeWithException(err ?: IOException("TDLib Fehler bei $methodKey"))
                    }
                })
            } catch (sendErr: Exception) {
                if (resumed.compareAndSet(false, true) && cont.isActive) {
                    cont.resumeWithException(sendErr)
                }
            }
        }

        return if (timeoutMs > 0L) {
            try {
                withTimeout(timeoutMs) {
                    invokeCancellable()
                }
            } catch (timeoutErr: kotlinx.coroutines.TimeoutCancellationException) {
                throw IOException("TDLib RPC Timeout (${timeoutMs}ms) für $methodKey", timeoutErr)
            }
        } else {
            invokeCancellable()
        }
    }

    private class AtomicStateString(initial: String) {
        @Volatile
        private var value: String = initial
        fun get(): String = value
        fun set(newValue: String) {
            value = newValue
        }
    }
}
