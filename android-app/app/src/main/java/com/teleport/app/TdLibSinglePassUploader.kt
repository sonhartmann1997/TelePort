package com.teleport.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Arrays
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.max
import kotlin.math.min

/**
 * Teleport V1 – Schritt 3.6:
 * Single-Pass TDLib 200-MB Chunk Uploader, Telegram->Telegram Crypted-Mirror Converter,
 * Encrypted Resume-Checkpoint Store (`context.noBackupFilesDir`), KB/s Token-Bucket Rate Limiter,
 * and Local Passphrase-Unlocked Admin Ed25519 Key Manager.
 *
 * Security Invariant:
 * `ADMIN_ED25519_PRIVATE_KEY` is NEVER compiled into the APK, BuildConfig, or GitHub Secrets.
 * The admin unlocks their 32-byte Ed25519 private key exclusively locally via passphrase on their admin phone!
 */
class TdLibSinglePassUploader(
    context: Context,
    private val tdLibManager: TdLibManager = TdLibManager.getInstance(context),
    private val authClient: TeleportAuthClient = TeleportAuthClient(context, TeleportKeystoreVault(context)),
    private val keystoreVault: TeleportKeystoreVault = TeleportKeystoreVault(context)
) {

    companion object {
        /**
         * Canonical 200 MB chunk size for encrypted `aes-256-ctr` sources (`CONTRACT.md` §2):
         * `200 * 1024 * 1024 = 209_715_200` bytes (strictly 16-byte aligned: `209715200 % 16 == 0`).
         */
        const val CHUNK_SIZE_BYTES: Long = 200L * 1024L * 1024L // 209,715,200 bytes
        const val IO_BUFFER_BYTES: Int = 256 * 1024 // 256 KB aligned streaming buffer

        private const val MIN_INTER_PART_PAUSE_MS = 3_000L
        private const val MAX_INTER_PART_PAUSE_MS = 6_000L
        private const val MAX_INTER_PART_JITTER_MS = 850L

        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val CHECKPOINT_KEYSTORE_ALIAS = "teleport_v1_upload_checkpoint_aes256gcm"
        private const val CHECKPOINT_MAGIC_V1: Byte = 0x01
        private const val CHECKPOINT_DIR_NAME = "upload_checkpoints_v1"
        private const val STAGING_SUBDIR_NAME = "upload_staging"

        private const val ADMIN_VAULT_FILE_NAME = "admin_ed25519_local_passphrase_vault_v1.enc"
        private const val ADMIN_PBKDF2_ITERATIONS = 210_000
        private const val ADMIN_SALT_BYTES = 16
        private const val ADMIN_IV_BYTES = 12
        private val ADMIN_VAULT_AAD = "tp-v1-admin-ed25519-local-passphrase-vault".toByteArray(Charsets.UTF_8)

        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val TG_URI_REGEX = Regex("^tg://(-100\\d+)/(\\d+)$")

        /**
         * Creates the SAF file-picker intent (`Intent.ACTION_OPEN_DOCUMENT`) for Mode A.
         */
        fun createSafOpenDocumentIntent(): Intent {
            return Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                putExtra(
                    Intent.EXTRA_MIME_TYPES,
                    arrayOf("video/*", "application/octet-stream", "video/mp4", "video/x-matroska")
                )
                addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                )
            }
        }

        /**
         * Secures persistable read permission (`takePersistableUriPermission`) on a SAF URI selected in Mode A
         * so background foreground-service uploads and multi-part resumes survive process restarts.
         */
        fun takePersistableReadPermission(context: Context, uri: Uri) {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION
            try {
                context.contentResolver.takePersistableUriPermission(uri, flags)
            } catch (_e: SecurityException) {
                // Best effort if provider does not support persistable grants
            }
        }
    }

    private val appContext: Context = context.applicationContext
    private val secureRandom = SecureRandom()

    enum class SourceMode(val wireName: String) {
        MODE_A_LOCAL_SAF("mode_a_local_saf"),
        MODE_B_TELEGRAM_MIRROR("mode_b_telegram_mirror");

        companion object {
            fun fromWireName(value: String): SourceMode {
                return entries.firstOrNull { it.wireName.equals(value.trim(), ignoreCase = true) }
                    ?: MODE_A_LOCAL_SAF
            }
        }
    }

    /**
     * Canonical chunk entry in `sources[].chunks[]` (`CONTRACT.md` §2).
     */
    data class UploadedChunkRecord(
        val chunkIndex: Int,
        val uri: String,
        val size: Long,
        val offset: Long,
        val sha256: String,
        val channelId: Long,
        val botApiMessageId: Long,
        val tdlibMessageId: Long
    ) {
        fun toContractChunkJson(): JSONObject {
            return JSONObject().apply {
                put("uri", uri)
                put("size", size)
                put("offset", offset)
                put("sha256", sha256)
            }
        }

        fun toCheckpointJson(): JSONObject {
            return JSONObject().apply {
                put("chunk_index", chunkIndex)
                put("uri", uri)
                put("size", size)
                put("offset", offset)
                put("sha256", sha256)
                put("channel_id", channelId.toString())
                put("bot_api_message_id", botApiMessageId)
                put("tdlib_message_id", tdlibMessageId)
            }
        }

        companion object {
            fun fromCheckpointJson(obj: JSONObject): UploadedChunkRecord {
                return UploadedChunkRecord(
                    chunkIndex = obj.getInt("chunk_index"),
                    uri = obj.getString("uri"),
                    size = obj.getLong("size"),
                    offset = obj.getLong("offset"),
                    sha256 = obj.getString("sha256"),
                    channelId = obj.getString("channel_id").toLong(),
                    botApiMessageId = obj.getLong("bot_api_message_id"),
                    tdlibMessageId = obj.getLong("tdlib_message_id")
                )
            }
        }
    }

    /**
     * Source chunk descriptor for Mode B (converting an existing unencrypted `stream_enc == null` Telegram source).
     */
    data class UnencryptedTelegramSourceChunk(
        val uri: String,
        val channelId: Long,
        val botApiMsgId: Long,
        val size: Long,
        val offset: Long
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("uri", uri)
            put("channel_id", channelId.toString())
            put("bot_api_msg_id", botApiMsgId)
            put("size", size)
            put("offset", offset)
        }

        companion object {
            fun fromJson(obj: JSONObject): UnencryptedTelegramSourceChunk {
                val uri = obj.getString("uri").trim()
                val parsed = parseCanonicalTgChannelUri(uri)
                val channelId = obj.optString("channel_id", "").toLongOrNull() ?: parsed.first
                val botApiMsgId = obj.optLong("bot_api_msg_id", 0L).takeIf { it > 0L } ?: parsed.second
                return UnencryptedTelegramSourceChunk(
                    uri = uri,
                    channelId = channelId,
                    botApiMsgId = botApiMsgId,
                    size = obj.getLong("size"),
                    offset = obj.getLong("offset")
                )
            }

            fun parseCanonicalTgChannelUri(uri: String): Pair<Long, Long> {
                val match = TG_URI_REGEX.matchEntire(uri.trim())
                    ?: throw IllegalArgumentException("Ungültige kanonische Kanal-URI (erwartet tg://-100.../<msgId>): $uri")
                val chId = match.groupValues[1].toLong()
                val msgId = match.groupValues[2].toLong()
                require(chId < 0L && msgId > 0L) {
                    "Ungültige Kanal-/Nachrichten-ID in URI: $uri"
                }
                return Pair(chId, msgId)
            }
        }
    }

    /**
     * Encrypted resume checkpoint stored strictly inside `context.noBackupFilesDir` after every confirmed 200-MB part.
     */
    data class UploadResumeCheckpoint(
        val jobId: String,
        val sourceMode: SourceMode,
        val uri: String,
        val targetChannelId: Long,
        val mediaId: String,
        val tmdbId: Int,
        val mediaType: String,
        val season: Int,
        val episode: Int,
        val sourceId: String,
        val totalSize: Long,
        val streamKeyB64u: String,
        val streamIvB64u: String,
        val origMimeType: String,
        val resolution: String,
        val hdr: String,
        val codec: String,
        val languages: List<String>,
        val zone: String,
        val accountSlot: Int,
        val dcId: Int,
        val targetReplicas: Int,
        val catalogMetaPlainJson: String,
        val existingUnencryptedSourcesJson: String,
        val legacySourceIdForMirror: String?,
        val legacySourceChunks: List<UnencryptedTelegramSourceChunk>,
        val confirmedChunks: List<UploadedChunkRecord>,
        val updatedAtMs: Long = System.currentTimeMillis()
    ) {
        fun toJsonString(): String {
            val root = JSONObject().apply {
                put("schema_version", 1)
                put("job_id", jobId)
                put("source_mode", sourceMode.wireName)
                put("uri", uri)
                put("target_channel_id", targetChannelId.toString())
                put("media_id", mediaId)
                put("tmdb_id", tmdbId)
                put("media_type", mediaType)
                put("season", season)
                put("episode", episode)
                put("source_id", sourceId)
                put("total_size", totalSize)
                put("stream_key", streamKeyB64u)
                put("stream_iv", streamIvB64u)
                put("orig_mime_type", origMimeType)
                put("resolution", resolution)
                put("hdr", hdr)
                put("codec", codec)
                put("languages", JSONArray(languages))
                put("zone", zone)
                put("account_slot", accountSlot)
                put("dc_id", dcId)
                put("target_replicas", targetReplicas)
                put("catalog_meta_plain_json", catalogMetaPlainJson)
                put("existing_unencrypted_sources_json", existingUnencryptedSourcesJson)
                put("legacy_source_id_for_mirror", legacySourceIdForMirror ?: "")
                put("legacy_source_chunks", JSONArray().apply {
                    legacySourceChunks.forEach { put(it.toJson()) }
                })
                put("chunks", JSONArray().apply {
                    confirmedChunks.sortedBy { it.chunkIndex }.forEach { put(it.toCheckpointJson()) }
                })
                put("updated_at_ms", updatedAtMs)
            }
            return root.toString()
        }

        companion object {
            fun fromJsonString(jsonStr: String): UploadResumeCheckpoint {
                val obj = JSONObject(jsonStr)
                val langsArr = obj.optJSONArray("languages") ?: JSONArray()
                val langs = ArrayList<String>(langsArr.length())
                for (i in 0 until langsArr.length()) {
                    val l = langsArr.optString(i, "").trim()
                    if (l.isNotEmpty()) langs.add(l)
                }

                val legacyArr = obj.optJSONArray("legacy_source_chunks") ?: JSONArray()
                val legacyChunks = ArrayList<UnencryptedTelegramSourceChunk>(legacyArr.length())
                for (i in 0 until legacyArr.length()) {
                    legacyArr.optJSONObject(i)?.let {
                        legacyChunks.add(UnencryptedTelegramSourceChunk.fromJson(it))
                    }
                }

                val chunksArr = obj.optJSONArray("chunks") ?: JSONArray()
                val confirmed = ArrayList<UploadedChunkRecord>(chunksArr.length())
                for (i in 0 until chunksArr.length()) {
                    chunksArr.optJSONObject(i)?.let {
                        confirmed.add(UploadedChunkRecord.fromCheckpointJson(it))
                    }
                }

                return UploadResumeCheckpoint(
                    jobId = obj.getString("job_id"),
                    sourceMode = SourceMode.fromWireName(obj.optString("source_mode", SourceMode.MODE_A_LOCAL_SAF.wireName)),
                    uri = obj.getString("uri"),
                    targetChannelId = obj.getString("target_channel_id").toLong(),
                    mediaId = obj.getString("media_id"),
                    tmdbId = obj.getInt("tmdb_id"),
                    mediaType = obj.optString("media_type", "movie").trim().lowercase(Locale.ROOT).let {
                        if (it == "tv" || it == "series") "tv" else "movie"
                    },
                    season = obj.optInt("season", 0),
                    episode = obj.optInt("episode", 0),
                    sourceId = obj.getString("source_id"),
                    totalSize = obj.getLong("total_size"),
                    streamKeyB64u = obj.getString("stream_key"),
                    streamIvB64u = obj.getString("stream_iv"),
                    origMimeType = obj.optString("orig_mime_type", "video/mp4"),
                    resolution = obj.optString("resolution", "1080p"),
                    hdr = obj.optString("hdr", "sdr"),
                    codec = obj.optString("codec", "h264"),
                    languages = if (langs.isEmpty()) listOf("de") else langs,
                    zone = obj.optString("zone", "eu-central"),
                    accountSlot = obj.optInt("account_slot", 1),
                    dcId = obj.optInt("dc_id", 2),
                    targetReplicas = obj.optInt("target_replicas", 3).coerceIn(1, 5),
                    catalogMetaPlainJson = obj.optString("catalog_meta_plain_json", "{}"),
                    existingUnencryptedSourcesJson = obj.optString("existing_unencrypted_sources_json", "[]"),
                    legacySourceIdForMirror = obj.optString("legacy_source_id_for_mirror", "").ifBlank { null },
                    legacySourceChunks = legacyChunks,
                    confirmedChunks = confirmed.sortedBy { it.chunkIndex },
                    updatedAtMs = obj.optLong("updated_at_ms", System.currentTimeMillis())
                )
            }
        }
    }

    /**
     * Upload request specification supporting both Mode A (SAF URI) and Mode B (Telegram->Telegram Crypted-Mirror).
     */
    data class UploadJobSpec(
        val jobId: String,
        val sourceMode: SourceMode,
        val safUri: Uri? = null,
        val targetChannelId: Long,
        val mediaId: String = "",
        val tmdbId: Int,
        val mediaType: String = "movie",
        val season: Int = 0,
        val episode: Int = 0,
        val origMimeType: String = "video/mp4",
        val resolution: String = "1080p",
        val hdr: String = "sdr",
        val codec: String = "h264",
        val languages: List<String> = listOf("de"),
        val zone: String = "eu-central",
        val accountSlot: Int = 1,
        val dcId: Int = 2,
        val targetReplicas: Int = 3,
        val catalogMetaPlainJson: String = "{}",
        val existingSourcesArrayPlainJson: String = "[]",
        val legacySourceIdForMirror: String? = null,
        val legacySourceChunks: List<UnencryptedTelegramSourceChunk> = emptyList(),
        val legacyTotalSize: Long = 0L,
        val maxRateKbps: Int = 0, // 0 = unlimited, > 0 = KB/s token-bucket limit
        val clientBaseRevisionId: Long = 0L
    ) {
        val normalizedMediaType: String
            get() = if (
                mediaType.equals("tv", ignoreCase = true) ||
                mediaType.equals("series", ignoreCase = true)
            ) {
                "tv"
            } else {
                "movie"
            }

        val canonicalMediaId: String
            get() = mediaId.trim().ifEmpty {
                if (normalizedMediaType == "tv") "tv_$tmdbId" else "m_$tmdbId"
            }

        val normalizedSeason: Int
            get() = if (normalizedMediaType == "movie") 0 else max(0, season)

        val normalizedEpisode: Int
            get() = if (normalizedMediaType == "movie") 0 else max(0, episode)
    }

    /**
     * Live progress callback payload for Foreground Service Notification & Admin UI.
     */
    data class UploadProgressStatus(
        val jobId: String,
        val sourceMode: SourceMode,
        val currentPartIndex: Int,
        val totalParts: Int,
        val bytesProcessedGlobal: Long,
        val totalBytesGlobal: Long,
        val phase: String,
        val rateLimitKbps: Int
    ) {
        val percent: Int
            get() = if (totalBytesGlobal <= 0L) 0 else ((bytesProcessedGlobal * 100L) / totalBytesGlobal).toInt().coerceIn(0, 100)
    }

    /**
     * Final result after all 200-MB parts are confirmed via `UpdateMessageSendSucceeded` and committed
     * via `POST /api/v1/admin/batch`.
     */
    data class UploadCommitResult(
        val jobId: String,
        val mediaId: String,
        val tmdbId: Int,
        val season: Int,
        val episode: Int,
        val sourceId: String,
        val totalSize: Long,
        val confirmedChunks: List<UploadedChunkRecord>,
        val newServerRevisionId: Long,
        val keyVersionUsed: Int
    )

    // =========================================================================
    // 1. Adjustable KB/s Token-Bucket Upload Rate Limiter ("Upload-Bremse")
    // =========================================================================

    /**
     * Token-Bucket rate limiter (`KB/s`) that throttles single-pass staging & upload throughput
     * so background uploads never saturate the user's uplink or interrupt Fire TV playback on the LAN.
     * `rateKbps <= 0` disables throttling.
     */
    class TokenBucketRateLimiter(initialRateKbps: Int = 0) {
        @Volatile
        private var rateBytesPerSec: Long = max(0, initialRateKbps).toLong() * 1024L

        private var availableTokensBytes: Double = 0.0
        private var lastRefillNano: Long = System.nanoTime()
        private val lock = Mutex()

        fun setRateLimitKbps(kbps: Int) {
            rateBytesPerSec = max(0, kbps).toLong() * 1024L
        }

        fun getRateLimitKbps(): Int = (rateBytesPerSec / 1024L).toInt()

        suspend fun consumeBytes(byteCount: Int) {
            if (byteCount <= 0) return
            val currentRate = rateBytesPerSec
            if (currentRate <= 0L) return

            var remaining = byteCount.toDouble()
            while (remaining > 0.0) {
                val sleepMs = lock.withLock {
                    val rate = rateBytesPerSec
                    if (rate <= 0L) {
                        remaining = 0.0
                        return@withLock 0L
                    }
                    val nowNano = System.nanoTime()
                    val elapsedSec = max(0L, nowNano - lastRefillNano) / 1_000_000_000.0
                    lastRefillNano = nowNano

                    val maxBurst = max(rate.toDouble(), IO_BUFFER_BYTES.toDouble())
                    availableTokensBytes = min(maxBurst, availableTokensBytes + elapsedSec * rate.toDouble())

                    if (availableTokensBytes >= remaining) {
                        availableTokensBytes -= remaining
                        remaining = 0.0
                        0L
                    } else if (availableTokensBytes > 0.0) {
                        remaining -= availableTokensBytes
                        availableTokensBytes = 0.0
                        val neededSec = remaining / rate.toDouble()
                        max(10L, (neededSec * 1000.0).toLong().coerceAtMost(250L))
                    } else {
                        val neededSec = remaining / rate.toDouble()
                        max(10L, (neededSec * 1000.0).toLong().coerceAtMost(250L))
                    }
                }
                if (sleepMs > 0L) {
                    delay(sleepMs)
                }
            }
        }
    }

    // =========================================================================
    // 2. Local Passphrase-Unlocked Admin Ed25519 Key Vault (NEVER in APK / CI!)
    // =========================================================================

    /**
     * Local Admin Ed25519 Key Manager:
     * - The Admin's 32-byte Ed25519 private key is encrypted at rest in `context.noBackupFilesDir`
     *   using a key derived from the Admin's local passphrase via `PBKDF2WithHmacSHA256` (210,000 iterations)
     *   + `HKDF-SHA256` + `AES-256-GCM`.
     * - When the Admin performs an upload on their Admin phone, they unlock the key into RAM with their passphrase.
     * - The key is NEVER embedded in the APK, `BuildConfig`, or GitHub Secrets!
     */
    object AdminLocalPassphraseVault {
        private val ramLock = Any()

        @Volatile
        private var unlockedAdminEd25519PrivKey32: ByteArray? = null

        @Volatile
        private var unlockedAdminEd25519PubKeyB64u: String? = null

        private fun getVaultFile(context: Context): File {
            return File(context.applicationContext.noBackupFilesDir, ADMIN_VAULT_FILE_NAME)
        }

        fun hasEncryptedAdminKeyOnDevice(context: Context): Boolean {
            val file = getVaultFile(context)
            return file.exists() && file.isFile && file.length() > (1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES + 16)
        }

        fun isUnlockedInRam(): Boolean = synchronized(ramLock) {
            unlockedAdminEd25519PrivKey32?.size == 32
        }

        fun getUnlockedPublicKeyB64u(): String? = synchronized(ramLock) {
            unlockedAdminEd25519PubKeyB64u
        }

        /**
         * Stores the Admin's 32-byte Ed25519 private key (provided as Base64URL or 64-char Hex by the admin)
         * encrypted solely with their local passphrase in `context.noBackupFilesDir`.
         */
        fun provisionAdminKeyWithPassphrase(
            context: Context,
            rawPrivateKeyB64uOrHex: String,
            passphrase: CharArray
        ): String {
            require(passphrase.isNotEmpty()) { "Admin-Passphrase darf nicht leer sein." }
            val clean = rawPrivateKeyB64uOrHex.trim()
            val privBytes = if (clean.length == 64 && clean.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) {
                TeleportCrypto.hexToBytes(clean)
            } else {
                TeleportCrypto.decodeBase64Url(clean)
            }
            require(privBytes.size == 32) {
                "Ed25519 Private-Key muss exakt 32 Bytes lang sein (erhalten: ${privBytes.size} Bytes)."
            }

            val salt = TeleportCrypto.randomBytes(ADMIN_SALT_BYTES)
            val iv = TeleportCrypto.randomBytes(ADMIN_IV_BYTES)
            val wrapKey = derivePassphraseWrapKey(passphrase, salt)

            try {
                val pubBytes = TeleportCrypto.deriveEd25519PublicKey(privBytes)
                val pubB64u = TeleportCrypto.encodeBase64Url(pubBytes)

                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(wrapKey, "AES"), GCMParameterSpec(128, iv))
                cipher.updateAAD(ADMIN_VAULT_AAD)
                val cipherWithTag = cipher.doFinal(privBytes)

                val envelope = ByteArray(1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES + cipherWithTag.size)
                envelope[0] = CHECKPOINT_MAGIC_V1
                System.arraycopy(salt, 0, envelope, 1, ADMIN_SALT_BYTES)
                System.arraycopy(iv, 0, envelope, 1 + ADMIN_SALT_BYTES, ADMIN_IV_BYTES)
                System.arraycopy(cipherWithTag, 0, envelope, 1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES, cipherWithTag.size)

                val file = getVaultFile(context)
                val tmp = File(file.parentFile, "${file.name}.tmp")
                FileOutputStream(tmp).use { fos ->
                    fos.write(envelope)
                    fos.fd.sync()
                }
                if (!tmp.renameTo(file)) {
                    FileOutputStream(file).use { fos ->
                        fos.write(envelope)
                        fos.fd.sync()
                    }
                    tmp.delete()
                }

                synchronized(ramLock) {
                    unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
                    unlockedAdminEd25519PrivKey32 = privBytes.copyOf()
                    unlockedAdminEd25519PubKeyB64u = pubB64u
                }
                return pubB64u
            } finally {
                Arrays.fill(privBytes, 0.toByte())
                Arrays.fill(wrapKey, 0.toByte())
            }
        }

        /**
         * Unlocks the Admin's Ed25519 private key into RAM using their local passphrase.
         */
        fun unlockWithPassphrase(context: Context, passphrase: CharArray): String {
            require(passphrase.isNotEmpty()) { "Bitte Admin-Passphrase eingeben." }
            val file = getVaultFile(context)
            require(file.exists() && file.isFile) {
                "Kein lokaler Admin-Ed25519-Schlüssel auf diesem Gerät hinterlegt."
            }
            val envelope = file.readBytes()
            val headerLen = 1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES
            require(envelope.size >= headerLen + 32 + 16 && envelope[0] == CHECKPOINT_MAGIC_V1) {
                "Ungültiges Format des lokalen Admin-Schlüssel-Tresors."
            }

            val salt = envelope.copyOfRange(1, 1 + ADMIN_SALT_BYTES)
            val iv = envelope.copyOfRange(1 + ADMIN_SALT_BYTES, headerLen)
            val cipherWithTag = envelope.copyOfRange(headerLen, envelope.size)
            val wrapKey = derivePassphraseWrapKey(passphrase, salt)

            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(wrapKey, "AES"), GCMParameterSpec(128, iv))
                cipher.updateAAD(ADMIN_VAULT_AAD)
                val decryptedPriv32 = cipher.doFinal(cipherWithTag)
                require(decryptedPriv32.size == 32) {
                    "Entschlüsselter Admin-Key hat ungültige Länge (${decryptedPriv32.size})."
                }
                val pubB64u = TeleportCrypto.encodeBase64Url(TeleportCrypto.deriveEd25519PublicKey(decryptedPriv32))

                synchronized(ramLock) {
                    unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
                    unlockedAdminEd25519PrivKey32 = decryptedPriv32
                    unlockedAdminEd25519PubKeyB64u = pubB64u
                }
                return pubB64u
            } finally {
                Arrays.fill(wrapKey, 0.toByte())
            }
        }

        /**
         * Signs a canonical admin HTTP request (`CONTRACT.md` §5.1.3) using the in-memory unlocked Admin Ed25519 key.
         */
        fun signAdminRequest(
            method: String,
            pathWithSearch: String,
            rawBodyBytes: ByteArray,
            timestampMs: Long,
            nonce: String
        ): String {
            val privCopy = synchronized(ramLock) {
                val current = unlockedAdminEd25519PrivKey32
                    ?: throw IllegalStateException(
                        "Admin-Ed25519-Key ist gesperrt. Bitte zuerst lokal per Passphrase auf dem Admin-Handy entsperren."
                    )
                current.copyOf()
            }
            try {
                val payload = TeleportCrypto.buildAdminSignedRequestPayload(
                    method = method,
                    pathWithSearch = pathWithSearch,
                    rawBodyBytes = rawBodyBytes,
                    timestampMs = timestampMs,
                    nonce = nonce
                )
                return TeleportCrypto.signEd25519B64u(privCopy, payload)
            } finally {
                Arrays.fill(privCopy, 0.toByte())
            }
        }

        /**
         * Zeroizes the unlocked Admin Ed25519 private key in RAM.
         */
        fun lockAndZeroize() {
            synchronized(ramLock) {
                unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
                unlockedAdminEd25519PrivKey32 = null
                unlockedAdminEd25519PubKeyB64u = null
            }
        }

        private fun derivePassphraseWrapKey(passphrase: CharArray, salt: ByteArray): ByteArray {
            val spec = PBEKeySpec(passphrase, salt, ADMIN_PBKDF2_ITERATIONS, 256)
            try {
                val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                val pbkdf2Bytes = factory.generateSecret(spec).encoded
                try {
                    return TeleportCrypto.hkdfSha256(
                        ikm = pbkdf2Bytes,
                        salt = salt,
                        info = ADMIN_VAULT_AAD,
                        length = 32
                    )
                } finally {
                    Arrays.fill(pbkdf2Bytes, 0.toByte())
                }
            } finally {
                spec.clearPassword()
            }
        }
    }

    // =========================================================================
    // 3. Encrypted Resume-Checkpoint Persistence in `context.noBackupFilesDir`
    // =========================================================================

    private val checkpointDirectory: File
        get() = File(appContext.noBackupFilesDir, CHECKPOINT_DIR_NAME).apply {
            if (!exists()) mkdirs()
        }

    /**
     * Staging directory for the 1-part sliding window (`<randomHex>.bin`, max 1 file of 200 MB at any time).
     * Located inside `tdLibManager.tdlibFilesDirectory/upload_staging` which is explicitly spared by the Startup-Janitor!
     */
    val stagingDirectory: File
        get() = File(tdLibManager.tdlibFilesDirectory, STAGING_SUBDIR_NAME).apply {
            if (!exists()) mkdirs()
        }

    private fun getOrCreateCheckpointSecretKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getEntry(CHECKPOINT_KEYSTORE_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            CHECKPOINT_KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun checkpointFileForJob(jobId: String): File {
        val safeJobId = jobId.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return File(checkpointDirectory, "cp_${safeJobId}.enc")
    }

    private fun checkpointAadForJob(jobId: String): ByteArray {
        return "tp-v1-upload-checkpoint|$jobId".toByteArray(Charsets.UTF_8)
    }

    /**
     * Saves the resume checkpoint encrypted via AndroidKeyStore `AES-256-GCM` strictly in `context.noBackupFilesDir`.
     */
    fun saveEncryptedCheckpoint(checkpoint: UploadResumeCheckpoint) {
        val plainBytes = checkpoint.toJsonString().toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateCheckpointSecretKey())
        cipher.updateAAD(checkpointAadForJob(checkpoint.jobId))
        val iv = cipher.iv ?: throw IllegalStateException("Missing GCM IV for checkpoint")
        val cipherWithTag = cipher.doFinal(plainBytes)

        val blob = ByteArray(2 + iv.size + cipherWithTag.size)
        blob[0] = CHECKPOINT_MAGIC_V1
        blob[1] = iv.size.toByte()
        System.arraycopy(iv, 0, blob, 2, iv.size)
        System.arraycopy(cipherWithTag, 0, blob, 2 + iv.size, cipherWithTag.size)

        val target = checkpointFileForJob(checkpoint.jobId)
        val tmp = File(target.parentFile, "${target.name}.tmp")
        FileOutputStream(tmp).use { fos ->
            fos.write(blob)
            fos.fd.sync()
        }
        if (!tmp.renameTo(target)) {
            FileOutputStream(target).use { fos ->
                fos.write(blob)
                fos.fd.sync()
            }
            tmp.delete()
        }
    }

    /**
     * Loads and decrypts an existing resume checkpoint for `jobId` from `context.noBackupFilesDir`, or returns `null`.
     */
    fun loadEncryptedCheckpoint(jobId: String): UploadResumeCheckpoint? {
        val target = checkpointFileForJob(jobId)
        if (!target.exists() || !target.isFile || target.length() <= 2 + 12 + 16) {
            return null
        }
        return try {
            val blob = target.readBytes()
            require(blob[0] == CHECKPOINT_MAGIC_V1) { "Invalid checkpoint version" }
            val ivLen = blob[1].toInt() and 0xFF
            val iv = blob.copyOfRange(2, 2 + ivLen)
            val cipherWithTag = blob.copyOfRange(2 + ivLen, blob.size)

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateCheckpointSecretKey(), GCMParameterSpec(128, iv))
            cipher.updateAAD(checkpointAadForJob(jobId))
            val plainBytes = cipher.doFinal(cipherWithTag)
            UploadResumeCheckpoint.fromJsonString(String(plainBytes, Charsets.UTF_8))
        } catch (_e: Exception) {
            null
        }
    }

    fun deleteCheckpoint(jobId: String) {
        val target = checkpointFileForJob(jobId)
        val tmp = File(target.parentFile, "${target.name}.tmp")
        if (tmp.exists()) tmp.delete()
        if (target.exists()) target.delete()
    }

    fun listActiveCheckpoints(): List<UploadResumeCheckpoint> {
        val files = checkpointDirectory.listFiles() ?: return emptyList()
        val list = ArrayList<UploadResumeCheckpoint>()
        for (f in files) {
            if (f.isFile && f.name.startsWith("cp_") && f.name.endsWith(".enc")) {
                val jobId = f.name.removePrefix("cp_").removeSuffix(".enc")
                loadEncryptedCheckpoint(jobId)?.let { list.add(it) }
            }
        }
        return list.sortedByDescending { it.updatedAtMs }
    }

    // =========================================================================
    // 4. Single-Pass 200-MB Sliding-Window Pipeline (Mode A: SAF & Mode B: Telegram Mirror)
    // =========================================================================

    /**
     * Executes the complete single-pass 200-MB upload or Telegram->Telegram Crypted-Mirror conversion:
     * 1. Ensures TDLib user account is logged in (`AuthorizationStateReady`).
     * 2. Loads existing encrypted checkpoint from `context.noBackupFilesDir` or creates a fresh one
     *    with `stream_key` (32B) and `stream_iv = [8B SecureRandom || 8B 0x00]` (16B).
     * 3. Iterates over missing 200-MB (`209_715_200` B) parts:
     *    - Mode A: opens SAF `ParcelFileDescriptor` via `openFileDescriptor(uri, "r")`, seeks to `partGlobalOffset`,
     *      and streams 200 MB in a single pass through `AES-256-CTR` (continuous global file byte offset!) + `SHA-256`
     *      into `<randomHex>.bin`.
     *    - Mode B: downloads only the 200-MB window `[partGlobalOffset, partGlobalOffset + partSize)` from the
     *      unencrypted Telegram source chunks (`stream_enc == null`) via TDLib, encrypts on-the-fly in a single pass
     *      with `AES-256-CTR` + `SHA-256` into `<randomHex>.bin`, and deletes completed source window files immediately.
     *    - Sends `<randomHex>.bin` via `TdApi.InputMessageDocument` (`disableContentTypeDetection = true`, caption `""`)
     *      to the private storage/mirror channel (`-100...`).
     *    - Strictly awaits `TdApi.UpdateMessageSendSucceeded(message, oldMessageId)` for that exact `oldMessageId`
     *      and computes `val botApiMsgId = (message.id ushr 20)` -> `"tg://$targetChannelId/$botApiMsgId"`.
     *    - Deletes `<randomHex>.bin` immediately after `UpdateMessageSendSucceeded`.
     *    - Persists the updated encrypted checkpoint in `context.noBackupFilesDir`.
     *    - Pauses 3–6 seconds (+ jitter) before the next part.
     * 4. After the final part is confirmed, encrypts `media_catalog` + `media_sources` locally with `Live-App-Key`
     *    (`AES-256-GCM`) and commits them Ed25519-signed to `POST /api/v1/admin/batch`!
     */
    suspend fun executeUploadOrMirrorJob(
        spec: UploadJobSpec,
        rateLimiter: TokenBucketRateLimiter = TokenBucketRateLimiter(spec.maxRateKbps),
        onProgress: (suspend (UploadProgressStatus) -> Unit)? = null
    ): UploadCommitResult = withContext(Dispatchers.IO) {
        val channelStr = spec.targetChannelId.toString()
        require(spec.targetChannelId < 0L && channelStr.startsWith("-100")) {
            "Speicher-/Mirror-Kanal muss eine Supergroup-/Kanal-ID (-100...) sein (erhalten: ${spec.targetChannelId})."
        }
        require(AdminLocalPassphraseVault.isUnlockedInRam()) {
            "Admin-Ed25519-Key muss vor dem Upload lokal per Passphrase entsperrt sein."
        }

        // Ensure TDLib user session is started and ready
        tdLibManager.ensureStarted()
        val authState = tdLibManager.authUiState.value
        require(authState is TdLibManager.AuthUiState.Ready) {
            "TDLib-User-Account ist nicht eingeloggt (aktueller Status: ${authState.javaClass.simpleName}). " +
                "Uploads müssen zwingend über den eingeloggten TDLib-User-Account erfolgen!"
        }

        val checkpoint = loadOrInitializeCheckpoint(spec)
        val streamKey = TeleportCrypto.decodeBase64Url(checkpoint.streamKeyB64u)
        val streamIv = TeleportCrypto.decodeBase64Url(checkpoint.streamIvB64u)
        require(streamKey.size == TeleportCrypto.KEY_BYTES_256) { "Ungültige streamKey-Länge in Checkpoint" }
        require(streamIv.size == TeleportCrypto.CTR_BLOCK_BYTES) { "Ungültige streamIv-Länge in Checkpoint" }

        val totalSize = checkpoint.totalSize
        require(totalSize > 0L) { "Quelldateigröße muss > 0 Bytes sein." }

        val totalParts = ((totalSize + CHUNK_SIZE_BYTES - 1L) / CHUNK_SIZE_BYTES).toInt()
        val confirmedByIndex = LinkedHashMap<Int, UploadedChunkRecord>()
        for (c in checkpoint.confirmedChunks) {
            confirmedByIndex[c.chunkIndex] = c
        }

        var currentCheckpoint = checkpoint

        for (partIndex in 0 until totalParts) {
            currentCoroutineContext().ensureActive()

            val partGlobalOffset = partIndex.toLong() * CHUNK_SIZE_BYTES
            val expectedPartSize = min(CHUNK_SIZE_BYTES, totalSize - partGlobalOffset)
            require(expectedPartSize > 0L) {
                "Ungültige berechnete Part-Größe ($expectedPartSize) bei Part $partIndex."
            }
            if (partIndex < totalParts - 1) {
                require(expectedPartSize == CHUNK_SIZE_BYTES && expectedPartSize % 16L == 0L) {
                    "Alle nicht-finalen AES-256-CTR-Parts müssen exakt 209.715.200 Bytes (16-Byte-aligned) groß sein!"
                }
            }

            // Skip already confirmed parts from our encrypted resume checkpoint
            val alreadyConfirmed = confirmedByIndex[partIndex]
            if (alreadyConfirmed != null &&
                alreadyConfirmed.offset == partGlobalOffset &&
                alreadyConfirmed.size == expectedPartSize &&
                alreadyConfirmed.uri.startsWith("tg://-100")
            ) {
                onProgress?.invoke(
                    UploadProgressStatus(
                        jobId = spec.jobId,
                        sourceMode = checkpoint.sourceMode,
                        currentPartIndex = partIndex + 1,
                        totalParts = totalParts,
                        bytesProcessedGlobal = partGlobalOffset + expectedPartSize,
                        totalBytesGlobal = totalSize,
                        phase = "Part ${partIndex + 1}/$totalParts aus Resume-Checkpoint wiederhergestellt",
                        rateLimitKbps = rateLimiter.getRateLimitKbps()
                    )
                )
                continue
            }

            // 1-Part Sliding Window: Ensure any leftover temporary .bin files in stagingDirectory are cleaned first
            sweepOrphanStagingFiles()

            val randomHex = TeleportCrypto.bytesToHex(TeleportCrypto.randomBytes(12))
            val stagingFile = File(stagingDirectory, "$randomHex.bin")
            tdLibManager.registerUploadStagingFile(stagingFile)

            try {
                // Step A: Stream 200-MB window from source (Mode A SAF or Mode B Telegram unencrypted source),
                // encrypt in a single pass with AES-256-CTR at continuous global byte offset `partGlobalOffset`,
                // and compute SHA-256 over the encrypted part into `<randomHex>.bin`.
                val partSha256Hex = when (checkpoint.sourceMode) {
                    SourceMode.MODE_A_LOCAL_SAF -> {
                        val safUri = Uri.parse(checkpoint.uri)
                        stagePartFromSafUriSinglePass(
                            safUri = safUri,
                            partGlobalOffset = partGlobalOffset,
                            partSize = expectedPartSize,
                            streamKey = streamKey,
                            streamIv = streamIv,
                            stagingFile = stagingFile,
                            rateLimiter = rateLimiter
                        ) { stagedInPart ->
                            onProgress?.invoke(
                                UploadProgressStatus(
                                    jobId = spec.jobId,
                                    sourceMode = checkpoint.sourceMode,
                                    currentPartIndex = partIndex + 1,
                                    totalParts = totalParts,
                                    bytesProcessedGlobal = partGlobalOffset + (stagedInPart / 2L),
                                    totalBytesGlobal = totalSize,
                                    phase = "Verschlüssele Part ${partIndex + 1}/$totalParts (AES-256-CTR + SHA-256)",
                                    rateLimitKbps = rateLimiter.getRateLimitKbps()
                                )
                            )
                        }
                    }

                    SourceMode.MODE_B_TELEGRAM_MIRROR -> {
                        stagePartFromUnencryptedTelegramSourceWindowed(
                            legacyChunks = checkpoint.legacySourceChunks,
                            partGlobalOffset = partGlobalOffset,
                            partSize = expectedPartSize,
                            streamKey = streamKey,
                            streamIv = streamIv,
                            stagingFile = stagingFile,
                            rateLimiter = rateLimiter,
                            isFinalPart = (partIndex == totalParts - 1)
                        ) { stagedInPart ->
                            onProgress?.invoke(
                                UploadProgressStatus(
                                    jobId = spec.jobId,
                                    sourceMode = checkpoint.sourceMode,
                                    currentPartIndex = partIndex + 1,
                                    totalParts = totalParts,
                                    bytesProcessedGlobal = partGlobalOffset + (stagedInPart / 2L),
                                    totalBytesGlobal = totalSize,
                                    phase = "Mirror-Fenster ${partIndex + 1}/$totalParts (200 MB Download + AES-256-CTR)",
                                    rateLimitKbps = rateLimiter.getRateLimitKbps()
                                )
                            )
                        }
                    }
                }

                require(stagingFile.exists() && stagingFile.length() == expectedPartSize) {
                    "Staging-Datei ${stagingFile.name} hat unerwartete Größe (${stagingFile.length()} != $expectedPartSize)."
                }

                // Step B: Upload `<randomHex>.bin` via TDLib as InputMessageDocument (disableContentTypeDetection = true, caption = "")
                // and strictly await UpdateMessageSendSucceeded(message, oldMessageId) -> botApiMsgId = (message.id ushr 20)
                val lastProgressReportMs = AtomicLong(0L)
                val confirmedUpload = tdLibManager.sendChannelDocumentAndAwaitServerMessage(
                    channelId = checkpoint.targetChannelId,
                    stagingFile = stagingFile
                ) { uploadedBytes, partTotalBytes ->
                    val now = System.currentTimeMillis()
                    if (uploadedBytes >= partTotalBytes || now - lastProgressReportMs.get() >= 350L) {
                        lastProgressReportMs.set(now)
                    }
                }

                // Step C: Delete staging file immediately after UpdateMessageSendSucceeded (<400 MB flash footprint!)
                if (stagingFile.exists()) {
                    stagingFile.delete()
                }
                if (confirmedUpload.uploadedFileId != 0) {
                    tdLibManager.deleteTdFile(confirmedUpload.uploadedFileId)
                }

                val chunkRecord = UploadedChunkRecord(
                    chunkIndex = partIndex,
                    uri = confirmedUpload.canonicalTgUri,
                    size = expectedPartSize,
                    offset = partGlobalOffset,
                    sha256 = partSha256Hex,
                    channelId = checkpoint.targetChannelId,
                    botApiMessageId = confirmedUpload.botApiMsgId,
                    tdlibMessageId = confirmedUpload.tdlibServerMsgId
                )
                confirmedByIndex[partIndex] = chunkRecord

                // Step D: Persist updated encrypted checkpoint in context.noBackupFilesDir
                currentCheckpoint = currentCheckpoint.copy(
                    confirmedChunks = confirmedByIndex.values.sortedBy { it.chunkIndex },
                    updatedAtMs = System.currentTimeMillis()
                )
                saveEncryptedCheckpoint(currentCheckpoint)

                onProgress?.invoke(
                    UploadProgressStatus(
                        jobId = spec.jobId,
                        sourceMode = checkpoint.sourceMode,
                        currentPartIndex = partIndex + 1,
                        totalParts = totalParts,
                        bytesProcessedGlobal = partGlobalOffset + expectedPartSize,
                        totalBytesGlobal = totalSize,
                        phase = "Part ${partIndex + 1}/$totalParts bestätigt (${confirmedUpload.canonicalTgUri})",
                        rateLimitKbps = rateLimiter.getRateLimitKbps()
                    )
                )
            } finally {
                tdLibManager.unregisterUploadStagingFile(stagingFile)
                if (stagingFile.exists()) {
                    stagingFile.delete()
                }
            }

            // Step E: Pause 3–6 seconds (+ jitter) before the next part (except after the final part)
            if (partIndex < totalParts - 1) {
                val baseDelayMs = MIN_INTER_PART_PAUSE_MS +
                    (secureRandom.nextDouble() * (MAX_INTER_PART_PAUSE_MS - MIN_INTER_PART_PAUSE_MS)).toLong()
                val jitterMs = (secureRandom.nextDouble() * MAX_INTER_PART_JITTER_MS).toLong()
                delay(baseDelayMs + jitterMs)
            }
        }

        val finalOrderedChunks = confirmedByIndex.values.sortedBy { it.chunkIndex }
        require(finalOrderedChunks.size == totalParts) {
            "Unvollständige Chunk-Liste (${finalOrderedChunks.size} / $totalParts Parts bestätigt)."
        }

        onProgress?.invoke(
            UploadProgressStatus(
                jobId = spec.jobId,
                sourceMode = checkpoint.sourceMode,
                currentPartIndex = totalParts,
                totalParts = totalParts,
                bytesProcessedGlobal = totalSize,
                totalBytesGlobal = totalSize,
                phase = "Signiere & committe Katalog + Quellen an POST /api/v1/admin/batch",
                rateLimitKbps = rateLimiter.getRateLimitKbps()
            )
        )

        // Step F: Only after the final part is confirmed, encrypt media_catalog + media_sources locally
        // with Live-App-Key (AES-256-GCM) and commit Ed25519-signed to POST /api/v1/admin/batch!
        val commitResult = commitEncryptedCatalogAndSourcesToAdminBatch(
            checkpoint = currentCheckpoint,
            confirmedChunks = finalOrderedChunks,
            clientBaseRevisionId = spec.clientBaseRevisionId
        )

        // Delete encrypted checkpoint after successful POST /api/v1/admin/batch commit
        deleteCheckpoint(spec.jobId)
        commitResult
    }

    /**
     * Mode A: Opens the local SAF URI via `contentResolver.openFileDescriptor(uri, "r")`,
     * seeks to `partGlobalOffset`, and encrypts `partSize` bytes in a single pass using
     * `AES-256-CTR` (with continuous 128-bit Big-Endian block counter at `partGlobalOffset / 16`)
     * while updating `MessageDigest("SHA-256")` and writing directly to `stagingFile`.
     */
    private suspend fun stagePartFromSafUriSinglePass(
        safUri: Uri,
        partGlobalOffset: Long,
        partSize: Long,
        streamKey: ByteArray,
        streamIv: ByteArray,
        stagingFile: File,
        rateLimiter: TokenBucketRateLimiter,
        onStagedBytes: suspend (Long) -> Unit
    ): String {
        require(partGlobalOffset % TeleportCrypto.CTR_BLOCK_BYTES == 0L) {
            "partGlobalOffset ($partGlobalOffset) muss auf 16-Byte-AES-CTR-Blockgrenze liegen."
        }
        val blockIndex = partGlobalOffset / TeleportCrypto.CTR_BLOCK_BYTES
        val counterBlock = TeleportCrypto.computeCtrCounterBlock(streamIv, blockIndex)

        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(counterBlock)
        )
        val sha256 = MessageDigest.getInstance("SHA-256")

        val pfd: ParcelFileDescriptor = appContext.contentResolver.openFileDescriptor(safUri, "r")
            ?: throw IOException("openFileDescriptor(uri, \"r\") lieferte null für SAF-URI: $safUri")

        pfd.use { descriptor ->
            FileInputStream(descriptor.fileDescriptor).use { fis ->
                val channel = fis.channel
                channel.position(partGlobalOffset)

                BufferedOutputStream(FileOutputStream(stagingFile), IO_BUFFER_BYTES).use { bos ->
                    val inBuf = ByteArray(IO_BUFFER_BYTES)
                    var remaining = partSize
                    var stagedSoFar = 0L

                    while (remaining > 0L) {
                        currentCoroutineContext().ensureActive()
                        val toRead = min(inBuf.size.toLong(), remaining).toInt()
                        val readCount = fis.read(inBuf, 0, toRead)
                        if (readCount <= 0) {
                            throw IOException(
                                "Unerwartetes Dateiende (EOF) beim Lesen von SAF-URI bei Offset ${partGlobalOffset + stagedSoFar} (noch $remaining Bytes erwartet)."
                            )
                        }

                        rateLimiter.consumeBytes(readCount)

                        val encryptedSlice = cipher.update(inBuf, 0, readCount)
                        if (encryptedSlice != null && encryptedSlice.isNotEmpty()) {
                            sha256.update(encryptedSlice)
                            bos.write(encryptedSlice)
                        }

                        remaining -= readCount.toLong()
                        stagedSoFar += readCount.toLong()
                        onStagedBytes(stagedSoFar)
                    }

                    val finalEncrypted = cipher.doFinal()
                    if (finalEncrypted != null && finalEncrypted.isNotEmpty()) {
                        sha256.update(finalEncrypted)
                        bos.write(finalEncrypted)
                    }
                    bos.flush()
                }
            }
        }

        return TeleportCrypto.bytesToHex(sha256.digest())
    }

    /**
     * Mode B (Telegram -> Telegram Crypted-Mirror Converter without PC/hard drive!):
     * Reads strictly the 200-MB window `[partGlobalOffset, partGlobalOffset + partSize)` across the existing
     * unencrypted (`stream_enc == null`) Telegram source chunks via TDLib, encrypts on-the-fly in a single pass
     * with `AES-256-CTR` (continuous global file byte offset) + `SHA-256` into `stagingFile`,
     * and deletes local TDLib source chunk cache files as soon as their window is consumed (<400 MB flash usage!).
     */
    private suspend fun stagePartFromUnencryptedTelegramSourceWindowed(
        legacyChunks: List<UnencryptedTelegramSourceChunk>,
        partGlobalOffset: Long,
        partSize: Long,
        streamKey: ByteArray,
        streamIv: ByteArray,
        stagingFile: File,
        rateLimiter: TokenBucketRateLimiter,
        isFinalPart: Boolean,
        onStagedBytes: suspend (Long) -> Unit
    ): String {
        require(legacyChunks.isNotEmpty()) {
            "Modus B erfordert mindestens einen bestehenden unverschlüsselten Telegram-Quell-Chunk (stream_enc == null)."
        }
        require(partGlobalOffset % TeleportCrypto.CTR_BLOCK_BYTES == 0L) {
            "partGlobalOffset ($partGlobalOffset) muss auf 16-Byte-AES-CTR-Blockgrenze liegen."
        }

        val blockIndex = partGlobalOffset / TeleportCrypto.CTR_BLOCK_BYTES
        val counterBlock = TeleportCrypto.computeCtrCounterBlock(streamIv, blockIndex)

        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(counterBlock)
        )
        val sha256 = MessageDigest.getInstance("SHA-256")

        val windowStart = partGlobalOffset
        val windowEndExclusive = partGlobalOffset + partSize

        BufferedOutputStream(FileOutputStream(stagingFile), IO_BUFFER_BYTES).use { bos ->
            val readBuf = ByteArray(IO_BUFFER_BYTES)
            var stagedSoFar = 0L

            for (srcChunk in legacyChunks) {
                val srcStart = srcChunk.offset
                val srcEndExclusive = srcChunk.offset + srcChunk.size
                if (srcEndExclusive <= windowStart || srcStart >= windowEndExclusive) {
                    continue
                }

                val overlapStartGlobal = max(windowStart, srcStart)
                val overlapEndGlobal = min(windowEndExclusive, srcEndExclusive)
                val offsetInSrcChunk = overlapStartGlobal - srcStart
                val bytesFromThisSrcChunk = overlapEndGlobal - overlapStartGlobal
                if (bytesFromThisSrcChunk <= 0L) continue

                // Resolve the unencrypted source message directly from the source channel (-100...) via TDLib
                val resolvedMsg = tdLibManager.resolveChunkDirectFromSourceChannel(
                    sourceChatId = srcChunk.channelId,
                    botApiMsgId = srcChunk.botApiMsgId
                )
                var activeFileId = resolvedMsg.file.id

                // Download ONLY the required byte window [offsetInSrcChunk, offsetInSrcChunk + bytesFromThisSrcChunk)
                val downloadedFile = try {
                    tdLibManager.awaitFileRangeDownloaded(
                        fileId = activeFileId,
                        offset = offsetInSrcChunk,
                        limit = bytesFromThisSrcChunk,
                        priority = 32
                    )
                } catch (e: TdLibManager.TdLibRpcException) {
                    if (e.message.contains("FILE_REFERENCE", ignoreCase = true)) {
                        val refreshed = tdLibManager.refreshExpiredFileReference(
                            chatId = resolvedMsg.chatId,
                            localMsgId = resolvedMsg.localMsgId
                        )
                        activeFileId = refreshed.id
                        tdLibManager.awaitFileRangeDownloaded(
                            fileId = activeFileId,
                            offset = offsetInSrcChunk,
                            limit = bytesFromThisSrcChunk,
                            priority = 32
                        )
                    } else {
                        throw e
                    }
                }

                val localPath = downloadedFile.local?.path.orEmpty()
                val localFile = File(localPath)
                if (localPath.isBlank() || !localFile.exists()) {
                    throw IOException("TDLib-Quellfenster für ${srcChunk.uri} wurde nicht unter '$localPath' bereitgestellt.")
                }

                RandomAccessFile(localFile, "r").use { raf ->
                    raf.seek(offsetInSrcChunk)
                    var remainingInSlice = bytesFromThisSrcChunk
                    while (remainingInSlice > 0L) {
                        currentCoroutineContext().ensureActive()
                        val toRead = min(readBuf.size.toLong(), remainingInSlice).toInt()
                        val n = raf.read(readBuf, 0, toRead)
                        if (n <= 0) {
                            throw IOException(
                                "Unerwartetes EOF in TDLib-Quelldatei ${srcChunk.uri} bei Quell-Offset ${offsetInSrcChunk + (bytesFromThisSrcChunk - remainingInSlice)}."
                            )
                        }

                        rateLimiter.consumeBytes(n)

                        val encryptedSlice = cipher.update(readBuf, 0, n)
                        if (encryptedSlice != null && encryptedSlice.isNotEmpty()) {
                            sha256.update(encryptedSlice)
                            bos.write(encryptedSlice)
                        }

                        remainingInSlice -= n.toLong()
                        stagedSoFar += n.toLong()
                        onStagedBytes(stagedSoFar)
                    }
                }

                // Evict the downloaded source window from TDLib cache if we reached the end of this source chunk
                // or if this 200-MB window was a partial slice of a giant 2-GB legacy file so flash usage stays <400 MB!
                val consumedEntireSourceChunk = (overlapEndGlobal >= srcEndExclusive)
                if (consumedEntireSourceChunk || isFinalPart || srcChunk.size > CHUNK_SIZE_BYTES) {
                    tdLibManager.cancelDownloadFile(activeFileId, onlyIfPending = false)
                    tdLibManager.deleteTdFile(activeFileId)
                }
            }

            if (stagedSoFar != partSize) {
                throw IOException(
                    "Modus-B-Fenster unvollständig: $stagedSoFar von $partSize Bytes gelesen (partGlobalOffset=$partGlobalOffset)."
                )
            }

            val finalEncrypted = cipher.doFinal()
            if (finalEncrypted != null && finalEncrypted.isNotEmpty()) {
                sha256.update(finalEncrypted)
                bos.write(finalEncrypted)
            }
            bos.flush()
        }

        return TeleportCrypto.bytesToHex(sha256.digest())
    }

    // =========================================================================
    // 5. Local `Live-App-Key` AES-256-GCM Encryption & Ed25519 Signed `POST /api/v1/admin/batch`
    // =========================================================================

    /**
     * Encrypts `media_catalog` and `media_sources` locally with `Live-App-Key` (`AES-256-GCM`, canonical AADs
     * per `CONTRACT.md` §4.1 & §4.2), preserves any existing `stream_enc: null` fallback sources in Mode B,
     * signs the batch payload with the Admin's locally unlocked Ed25519 key (`CONTRACT.md` §5.1.3),
     * and commits atomically to `POST /api/v1/admin/batch`.
     */
    private suspend fun commitEncryptedCatalogAndSourcesToAdminBatch(
        checkpoint: UploadResumeCheckpoint,
        confirmedChunks: List<UploadedChunkRecord>,
        clientBaseRevisionId: Long
    ): UploadCommitResult = withContext(Dispatchers.IO) {
        val currentKeyVersion = max(1, keystoreVault.getCurrentKeyVersion())
        val liveAppKey = keystoreVault.getLiveAppKey(currentKeyVersion)
            ?: throw IllegalStateException(
                "Kein Live-App-Key für key_version=$currentKeyVersion im lokalen Keystore-Tresor verfügbar."
            )

        try {
            // 1. Build canonical encrypted_sources_b64u JSON (CONTRACT.md §2)
            // In Mode B, append the new aes-256-ctr source in addition to existing stream_enc: null sources!
            val mergedSourcesArray = JSONArray()
            if (checkpoint.existingUnencryptedSourcesJson.isNotBlank()) {
                try {
                    val existingArr = JSONArray(checkpoint.existingUnencryptedSourcesJson)
                    for (i in 0 until existingArr.length()) {
                        val item = existingArr.optJSONObject(i) ?: continue
                        val itemSourceId = item.optString("source_id", "")
                        if (itemSourceId != checkpoint.sourceId) {
                            mergedSourcesArray.put(item)
                        }
                    }
                } catch (_e: Exception) {
                }
            }

            val newEncryptedSourceObj = JSONObject().apply {
                put("source_id", checkpoint.sourceId)
                put("zone", checkpoint.zone)
                put("account_slot", checkpoint.accountSlot)
                put("delivery_mode", "bot_bridge")
                put("resolution", checkpoint.resolution)
                put("hdr", checkpoint.hdr)
                put("codec", checkpoint.codec)
                put("languages", JSONArray(checkpoint.languages))
                put("dc_id", checkpoint.dcId)
                put("target_replicas", checkpoint.targetReplicas.coerceIn(1, 5))
                put("stream_enc", "aes-256-ctr")
                put("stream_key", checkpoint.streamKeyB64u)
                put("stream_iv", checkpoint.streamIvB64u)
                put("orig_mime_type", checkpoint.origMimeType)
                put("total_size", checkpoint.totalSize)
                put("chunks", JSONArray().apply {
                    for (chunk in confirmedChunks) {
                        put(chunk.toContractChunkJson())
                    }
                })
            }
            mergedSourcesArray.put(newEncryptedSourceObj)

            val sourcesManifestPlainJson = JSONObject().apply {
                put("schema_version", 1)
                put("tmdb_id", checkpoint.tmdbId)
                put("season", checkpoint.season)
                put("episode", checkpoint.episode)
                put("sources", mergedSourcesArray)
            }.toString()

            val mediaSourcesAad = TeleportCrypto.buildMediaSourcesAad(
                mediaId = checkpoint.mediaId,
                season = checkpoint.season,
                episode = checkpoint.episode,
                keyVersion = currentKeyVersion
            )
            val encryptedSourcesB64u = TeleportCrypto.encryptGcmEnvelope(
                plaintextUtf8 = sourcesManifestPlainJson,
                masterKey = liveAppKey,
                aad = mediaSourcesAad
            )

            // 2. Build canonical encrypted_meta_b64u for media_catalog (CONTRACT.md §4.1)
            val normalizedBatchMediaType = if (
                checkpoint.mediaType.equals("tv", ignoreCase = true) ||
                checkpoint.mediaType.equals("series", ignoreCase = true)
            ) {
                "tv"
            } else {
                "movie"
            }
            val catalogPlainJson = checkpoint.catalogMetaPlainJson.ifBlank {
                JSONObject().apply {
                    put("schema_version", 1)
                    put("media_id", checkpoint.mediaId)
                    put("tmdb_id", checkpoint.tmdbId)
                    put("media_type", normalizedBatchMediaType)
                }.toString()
            }
            val mediaCatalogAad = TeleportCrypto.buildMediaCatalogAad(
                mediaId = checkpoint.mediaId,
                keyVersion = currentKeyVersion
            )
            val encryptedMetaB64u = TeleportCrypto.encryptGcmEnvelope(
                plaintextUtf8 = catalogPlainJson,
                masterKey = liveAppKey,
                aad = mediaCatalogAad
            )

            // 3. Build POST /api/v1/admin/batch request body
            val nowMs = System.currentTimeMillis()
            val batchPayload = JSONObject().apply {
                put("key_version", currentKeyVersion)
                if (clientBaseRevisionId > 0L) {
                    put("client_base_revision_id", clientBaseRevisionId)
                }
                put("storage_channels", JSONArray().apply {
                    put(JSONObject().apply {
                        put("channel_id", checkpoint.targetChannelId.toString())
                        put("role", "storage")
                        put("zone", checkpoint.zone)
                        put("account_slot", checkpoint.accountSlot)
                        put("dc_id", checkpoint.dcId)
                        put("is_active", 1)
                    })
                })
                put("media_catalog", JSONArray().apply {
                    put(JSONObject().apply {
                        put("media_id", checkpoint.mediaId)
                        put("tmdb_id", checkpoint.tmdbId)
                        put("media_type", normalizedBatchMediaType)
                        put("key_version", currentKeyVersion)
                        put("is_deleted", 0)
                        put("encrypted_meta_b64u", encryptedMetaB64u)
                        put("updated_at", nowMs)
                    })
                })
                put("media_sources", JSONArray().apply {
                    put(JSONObject().apply {
                        put("media_id", checkpoint.mediaId)
                        put("tmdb_id", checkpoint.tmdbId)
                        put("season", checkpoint.season)
                        put("episode", checkpoint.episode)
                        put("key_version", currentKeyVersion)
                        put("is_deleted", 0)
                        put("encrypted_sources_b64u", encryptedSourcesB64u)
                        put("updated_at", nowMs)
                    })
                })
                put("active_stream_chunks", JSONArray().apply {
                    for (c in confirmedChunks) {
                        put(JSONObject().apply {
                            put("source_id", checkpoint.sourceId)
                            put("chunk_index", c.chunkIndex)
                            put("channel_id", c.channelId.toString())
                            put("message_id", c.botApiMessageId)
                            put("bot_api_message_id", c.botApiMessageId)
                            put("tdlib_message_id", c.tdlibMessageId)
                            put("byte_offset", c.offset)
                            put("byte_size", c.size)
                            put("sha256", c.sha256)
                            put("updated_at", nowMs)
                        })
                    }
                })
            }

            val rawBodyBytes = batchPayload.toString().toByteArray(Charsets.UTF_8)
            val endpointPath = "/api/v1/admin/batch"
            val timestampMs = authClient.adjustedCurrentTimeMillis()
            val nonce = TeleportCrypto.encodeBase64Url(TeleportCrypto.randomBytes(18))

            // 4. Canonical Admin Ed25519 signature (CONTRACT.md §5.1.3)
            val adminSigB64u = AdminLocalPassphraseVault.signAdminRequest(
                method = "POST",
                pathWithSearch = endpointPath,
                rawBodyBytes = rawBodyBytes,
                timestampMs = timestampMs,
                nonce = nonce
            )

            val baseUrl = ServerConfigStore.getActiveUrl(appContext)
                ?: throw IllegalStateException("Keine Server-URL konfiguriert.")
            val fullUrl = baseUrl.trimEnd('/') + endpointPath

            val requestBuilder = Request.Builder()
                .url(fullUrl)
                .post(rawBodyBytes.toRequestBody(JSON_MEDIA_TYPE))
                .header("X-Admin-Timestamp", timestampMs.toString())
                .header("X-Admin-Nonce", nonce)
                .header("X-Admin-Signature", adminSigB64u)

            keystoreVault.getSessionToken()?.takeIf { it.isNotBlank() }?.let { token ->
                requestBuilder.header("Authorization", "Bearer $token")
            }
            keystoreVault.getUserHash()?.takeIf { it.isNotBlank() }?.let { uh ->
                requestBuilder.header("X-User-Hash", uh)
            }

            authClient.httpClient.newCall(requestBuilder.build()).execute().use { response ->
                authClient.recordServerDateHeader(response.header("Date"))
                val respBody = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    throw IOException(
                        "POST /api/v1/admin/batch fehlgeschlagen (HTTP ${response.code}): $respBody"
                    )
                }
                val respJson = try {
                    JSONObject(respBody)
                } catch (_e: Exception) {
                    JSONObject()
                }
                val revId = respJson.optLong("catalog_revision_id", respJson.optLong("revision_id", 1L))
                UploadCommitResult(
                    jobId = checkpoint.jobId,
                    mediaId = checkpoint.mediaId,
                    tmdbId = checkpoint.tmdbId,
                    season = checkpoint.season,
                    episode = checkpoint.episode,
                    sourceId = checkpoint.sourceId,
                    totalSize = checkpoint.totalSize,
                    confirmedChunks = confirmedChunks,
                    newServerRevisionId = revId,
                    keyVersionUsed = currentKeyVersion
                )
            }
        } finally {
            Arrays.fill(liveAppKey, 0.toByte())
        }
    }

    // =========================================================================
    // 6. Checkpoint Initialization & Source Size Inspection
    // =========================================================================

    private fun loadOrInitializeCheckpoint(spec: UploadJobSpec): UploadResumeCheckpoint {
        val existing = loadEncryptedCheckpoint(spec.jobId)
        if (existing != null &&
            existing.tmdbId == spec.tmdbId &&
            existing.season == spec.normalizedSeason &&
            existing.episode == spec.normalizedEpisode &&
            existing.targetChannelId == spec.targetChannelId
        ) {
            return existing
        }

        val resolvedTotalSize: Long
        val resolvedUriString: String
        when (spec.sourceMode) {
            SourceMode.MODE_A_LOCAL_SAF -> {
                val uri = spec.safUri
                    ?: throw IllegalArgumentException("Modus A erfordert eine gültige SAF-Datei-URI (Intent.ACTION_OPEN_DOCUMENT).")
                takePersistableReadPermission(appContext, uri)
                resolvedTotalSize = querySafFileSize(uri)
                resolvedUriString = uri.toString()
            }

            SourceMode.MODE_B_TELEGRAM_MIRROR -> {
                require(spec.legacySourceChunks.isNotEmpty()) {
                    "Modus B erfordert die bestehenden unverschlüsselten Telegram-Quell-Chunks (stream_enc == null)."
                }
                val sumSize = spec.legacySourceChunks.sumOf { it.size }
                resolvedTotalSize = if (spec.legacyTotalSize > 0L) spec.legacyTotalSize else sumSize
                resolvedUriString = spec.legacySourceChunks.first().uri
            }
        }

        require(resolvedTotalSize > 0L) {
            "Ermittelte Gesamtgröße der Quelle ist ungültig ($resolvedTotalSize Bytes)."
        }

        // Generate fresh 32B stream_key and 16B stream_iv = [8B SecureRandom || 8B 0x00] (CONTRACT.md §2 & §3.1)
        val freshKeyIv = TeleportCrypto.generateStreamKeyIv()
        val generatedSourceId = "src_" + UUID.randomUUID().toString().replace("-", "").uppercase(Locale.ROOT).take(26)

        val initialCheckpoint = UploadResumeCheckpoint(
            jobId = spec.jobId,
            sourceMode = spec.sourceMode,
            uri = resolvedUriString,
            targetChannelId = spec.targetChannelId,
            mediaId = spec.canonicalMediaId,
            tmdbId = spec.tmdbId,
            mediaType = spec.normalizedMediaType,
            season = spec.normalizedSeason,
            episode = spec.normalizedEpisode,
            sourceId = generatedSourceId,
            totalSize = resolvedTotalSize,
            streamKeyB64u = freshKeyIv.streamKeyB64u,
            streamIvB64u = freshKeyIv.streamIvB64u,
            origMimeType = spec.origMimeType,
            resolution = spec.resolution,
            hdr = spec.hdr,
            codec = spec.codec,
            languages = spec.languages.ifEmpty { listOf("de") },
            zone = spec.zone,
            accountSlot = spec.accountSlot,
            dcId = spec.dcId,
            targetReplicas = spec.targetReplicas.coerceIn(1, 5),
            catalogMetaPlainJson = spec.catalogMetaPlainJson,
            existingUnencryptedSourcesJson = spec.existingSourcesArrayPlainJson,
            legacySourceIdForMirror = spec.legacySourceIdForMirror,
            legacySourceChunks = spec.legacySourceChunks,
            confirmedChunks = emptyList(),
            updatedAtMs = System.currentTimeMillis()
        )
        saveEncryptedCheckpoint(initialCheckpoint)
        return initialCheckpoint
    }

    private fun querySafFileSize(uri: Uri): Long {
        val pfd = appContext.contentResolver.openFileDescriptor(uri, "r")
            ?: throw IOException("Konnte SAF-Dateideskriptor nicht öffnen: $uri")
        pfd.use { descriptor ->
            val statSize = descriptor.statSize
            if (statSize > 0L) {
                return statSize
            }
            FileInputStream(descriptor.fileDescriptor).use { fis ->
                val chSize = fis.channel.size()
                if (chSize > 0L) {
                    return chSize
                }
            }
        }
        throw IOException("Dateigröße für SAF-URI konnte nicht bestimmt werden: $uri")
    }

    private fun sweepOrphanStagingFiles() {
        val dir = stagingDirectory
        val files = dir.listFiles() ?: return
        for (f in files) {
            if (f.isFile && f.name.endsWith(".bin")) {
                tdLibManager.unregisterUploadStagingFile(f)
                f.delete()
            }
        }
    }
}
