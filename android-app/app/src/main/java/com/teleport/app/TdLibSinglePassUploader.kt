package com.teleport.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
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
import java.nio.CharBuffer
import java.security.KeyStore
import java.security.MessageDigest
import java.security.NoSuchAlgorithmException
import java.security.SecureRandom
import java.util.Arrays
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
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
    private val tdLibManager: TdLibManager = TelePortApplication.from(context).tdLibManager,
    private val authClient: TeleportAuthClient = TelePortApplication.from(context).authClient,
    private val keystoreVault: TeleportKeystoreVault = TelePortApplication.from(context).keystoreVault
) {

    companion object {
        /**
         * Canonical 200 MB chunk size for encrypted `aes-256-ctr` sources (`CONTRACT.md` §2):
         * `200 * 1024 * 1024 = 209_715_200` bytes (strictly 16-byte aligned: `209715200 % 16 == 0`).
         */
        const val CHUNK_SIZE_BYTES: Long = 200L * 1024L * 1024L // 209,715,200 bytes
        const val IO_BUFFER_BYTES: Int = 256 * 1024 // 256 KB aligned streaming buffer
        const val CHECKPOINT_FINGERPRINT_BYTES: Int = 64 * 1024 // First 64 KB SHA-256 nonce-reuse guard

        private const val MIN_INTER_PART_PAUSE_MS = 3_000L
        private const val MAX_INTER_PART_PAUSE_MS = 6_000L
        private const val MAX_INTER_PART_JITTER_MS = 850L

        private const val TAG = "TdLibSinglePassUploader"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val CHECKPOINT_VAULT_ALIAS = "teleport_v1_upload_checkpoint_aes256gcm"
        private const val CHECKPOINT_MAGIC_V1: Byte = 0x01
        internal const val CHECKPOINT_DIR_NAME = "upload_checkpoints_v1"
        internal const val STAGING_SUBDIR_NAME = "upload_staging"

        private const val ADMIN_VAULT_FILE_NAME = "admin_ed25519_local_passphrase_vault_v1.enc"
        private const val ADMIN_VAULT_MAGIC_V1: Byte = 0x01
        private const val ADMIN_VAULT_MAGIC_V2: Byte = 0x02
        private const val ADMIN_PBKDF2_ITERATIONS_V1 = 210_000
        private const val ADMIN_PBKDF2_ITERATIONS_V2 = 600_000
        private const val ADMIN_SALT_BYTES = 16
        private const val ADMIN_IV_BYTES = 12
        private val ADMIN_VAULT_AAD = "tp-v1-admin-ed25519-local-passphrase-vault".toByteArray(Charsets.UTF_8)

        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val TG_URI_REGEX = Regex("^tg://(-100\\d+)/(\\d+)$")

        /**
         * Zero-Knowledge staging filename (`tp_<32_random_hex>.bin`, 16 random bytes / 128-bit entropy):
         * Strictly cryptographically random without movie title, TMDB ID, or chunk index.
         */
        fun generateZeroKnowledgeStagingFilename(): String {
            return "tp_${TeleportCrypto.bytesToHex(TeleportCrypto.randomBytes(16))}.bin"
        }

        internal val jobExecutionMutexes = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.sync.Mutex>()

        internal fun mutexForJob(jobId: String): kotlinx.coroutines.sync.Mutex {
            return jobExecutionMutexes.computeIfAbsent(sanitizeJobId(jobId)) { kotlinx.coroutines.sync.Mutex() }
        }

        internal fun sanitizeJobId(jobId: String): String {
            val safe = jobId.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .replace("..", "_")
                .take(128)
            return if (safe.isEmpty() || safe == "." || safe == "..") "job" else safe
        }

        internal fun resolveJobStagingDirectory(stagingRoot: File, jobId: String): File {
            val safeJobId = sanitizeJobId(jobId)
            val baseDir = stagingRoot.apply { if (!exists()) mkdirs() }.canonicalFile
            val candidate = File(baseDir, safeJobId).canonicalFile
            if (candidate.parentFile != baseDir) {
                throw SecurityException("Ungültiger Staging-Pfad außerhalb des Staging-Verzeichnisses.")
            }
            if (!candidate.exists()) {
                candidate.mkdirs()
            }
            return candidate
        }

        internal fun sweepOrphanStagingFilesInDirectory(
            targetDir: File,
            isActivePath: (File) -> Boolean,
            onUnregister: (File) -> Unit = {}
        ): Int {
            val files = targetDir.listFiles() ?: return 0
            var deleted = 0
            for (f in files) {
                if (f.isFile && f.name.endsWith(".bin")) {
                    if (isActivePath(f)) {
                        continue
                    }
                    onUnregister(f)
                    if (f.delete()) {
                        deleted++
                    }
                }
            }
            return deleted
        }

        internal fun deleteJobStagingDirectory(
            stagingRoot: File,
            jobId: String,
            isActivePath: (File) -> Boolean = { false },
            onUnregister: (File) -> Unit = {}
        ): Boolean {
            if (!stagingRoot.exists()) return false
            val safeJobId = sanitizeJobId(jobId)
            val baseDir = stagingRoot.canonicalFile
            val candidate = File(baseDir, safeJobId).canonicalFile
            if (candidate.parentFile != baseDir || !candidate.exists()) {
                return false
            }
            if (isActivePath(candidate)) {
                return false
            }
            var allRemoved = true
            candidate.listFiles()?.forEach { child ->
                if (isActivePath(child)) {
                    allRemoved = false
                } else {
                    onUnregister(child)
                    if (!child.deleteRecursively()) {
                        allRemoved = false
                    }
                }
            }
            if (!allRemoved) {
                return false
            }
            onUnregister(candidate)
            return candidate.delete()
        }

        internal fun deleteCheckpointFilesAndStaging(
            checkpointDir: File,
            stagingRoot: File,
            jobId: String,
            isActivePath: (File) -> Boolean = { false },
            onUnregister: (File) -> Unit = {}
        ) {
            val safeJobId = sanitizeJobId(jobId)
            val baseCpDir = checkpointDir.apply { if (!exists()) mkdirs() }.canonicalFile
            val target = File(baseCpDir, "cp_${safeJobId}.enc").canonicalFile
            if (target.parentFile != baseCpDir) {
                throw SecurityException("Ungültiger Checkpoint-Pfad außerhalb des Checkpoint-Verzeichnisses.")
            }
            val tmp = File(target.parentFile, "${target.name}.tmp")
            if (tmp.exists()) tmp.delete()
            if (target.exists()) target.delete()
            try {
                deleteJobStagingDirectory(
                    stagingRoot = stagingRoot,
                    jobId = jobId,
                    isActivePath = isActivePath,
                    onUnregister = onUnregister
                )
            } catch (_e: Exception) {
                // Best-effort staging cleanup; never break checkpoint deletion
            }
        }

        /**
         * Hard size + constant-time SHA-256 verification before Swarm community re-seeding
         * so poisoned or truncated local cache chunks can never enter backup channels.
         */
        fun verifyCachedChunkBeforeReseed(
            file: File,
            expectedSizeBytes: Long,
            expectedSha256Hex: String
        ): Boolean {
            if (expectedSizeBytes <= 0L || !file.isFile || file.length() != expectedSizeBytes) {
                return false
            }
            val cleanHex = expectedSha256Hex.trim().lowercase(Locale.US)
            if (!Regex("^[0-9a-f]{64}$").matches(cleanHex)) {
                return false
            }
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(65536)
            FileInputStream(file).use { fis ->
                while (true) {
                    val read = fis.read(buffer)
                    if (read <= 0) break
                    digest.update(buffer, 0, read)
                }
            }
            val actualBytes = digest.digest()
            val expectedBytes = ByteArray(32) { i ->
                cleanHex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
            return MessageDigest.isEqual(actualBytes, expectedBytes)
        }

        /**
         * Generates fresh `(stream_key_32, stream_iv_16)` with `[8B random || 8B 0x00]`
         * for independent secondary-zone encryption (100% distinct Telegram file hash).
         */
        fun generateFreshZoneStreamEncryption(): Pair<ByteArray, ByteArray> {
            var streamKey: ByteArray? = null
            var nonce8: ByteArray? = null
            var completed = false
            try {
                val key = TeleportCrypto.randomBytes(32)
                streamKey = key
                val streamIv = ByteArray(16)
                val n8 = TeleportCrypto.randomBytes(8)
                nonce8 = n8
                System.arraycopy(n8, 0, streamIv, 0, 8)
                completed = true
                return key to streamIv
            } finally {
                nonce8?.let { Arrays.fill(it, 0.toByte()) }
                if (!completed) {
                    streamKey?.let { Arrays.fill(it, 0.toByte()) }
                }
            }
        }

        /**
         * Verifies that a persisted resume checkpoint matches the exact source `(sourceSize, first64KbSha256)`.
         * Prevents AES-256-CTR `(stream_key, stream_iv)` nonce reuse if a file was replaced or modified in place.
         */
        fun isCheckpointCompatibleWithSource(
            checkpoint: UploadResumeCheckpoint,
            sourceSize: Long,
            first64KbSha256: String
        ): Boolean {
            if (sourceSize <= 0L) return false
            val expectedHash = first64KbSha256.trim()
            val storedHash = checkpoint.first64KbSha256.trim()
            if (expectedHash.isEmpty() || storedHash.isEmpty()) return false
            return checkpoint.totalSize == sourceSize &&
                storedHash.equals(expectedHash, ignoreCase = true)
        }

        /**
         * Deterministic SHA-256 fingerprint for Mode B Telegram mirror sources over their immutable chunk descriptors.
         */
        fun computeModeBSourceFingerprint(
            chunks: List<UnencryptedTelegramSourceChunk>,
            totalSize: Long
        ): String {
            val canonical = buildString {
                append("mode_b|")
                append(totalSize)
                for (c in chunks.sortedBy { it.offset }) {
                    append('|')
                    append(c.uri.trim())
                    append(':')
                    append(c.channelId)
                    append(':')
                    append(c.botApiMsgId)
                    append(':')
                    append(c.offset)
                    append(':')
                    append(c.size)
                }
            }
            return TeleportCrypto.sha256Hex(canonical.toByteArray(Charsets.UTF_8))
        }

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
     * Thrown right before `POST /api/v1/admin/batch` if all Telegram 200-MB parts are uploaded and
     * persisted in the encrypted checkpoint, while the Admin Ed25519 passphrase vault is locked in RAM.
     */
    class AdminVaultLockedPendingCommitException(
        val jobId: String,
        val mediaId: String,
        val totalParts: Int
    ) : IllegalStateException(
        "Alle Telegram-Parts hochgeladen – bitte Admin-Tresor entsperren für Katalog-Commit (Job: $jobId, Media: $mediaId, Parts: $totalParts)."
    )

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
        val first64KbSha256: String = "",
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
        val updatedAtMs: Long = System.currentTimeMillis(),
        val maxRateKbps: Int = 0,
        val clientBaseRevisionId: Long = 0L
    ) {
        fun toUploadJobSpec(rateLimitOverrideKbps: Int? = null): UploadJobSpec {
            val effectiveRate = rateLimitOverrideKbps ?: maxRateKbps
            return UploadJobSpec(
                jobId = jobId,
                sourceMode = sourceMode,
                safUri = if (sourceMode == SourceMode.MODE_A_LOCAL_SAF && uri.isNotBlank()) {
                    Uri.parse(uri)
                } else {
                    null
                },
                targetChannelId = targetChannelId,
                mediaId = mediaId,
                tmdbId = tmdbId,
                mediaType = mediaType,
                season = season,
                episode = episode,
                origMimeType = origMimeType,
                resolution = resolution,
                hdr = hdr,
                codec = codec,
                languages = languages,
                zone = zone,
                accountSlot = accountSlot,
                dcId = dcId,
                targetReplicas = targetReplicas,
                catalogMetaPlainJson = catalogMetaPlainJson,
                existingSourcesArrayPlainJson = existingUnencryptedSourcesJson,
                legacySourceIdForMirror = legacySourceIdForMirror,
                legacySourceChunks = legacySourceChunks,
                legacyTotalSize = totalSize,
                maxRateKbps = effectiveRate.coerceAtLeast(0),
                clientBaseRevisionId = clientBaseRevisionId
            )
        }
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
                put("first_64kb_sha256", first64KbSha256)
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
                put("max_rate_kbps", maxRateKbps.coerceAtLeast(0))
                put("client_base_revision_id", clientBaseRevisionId.coerceAtLeast(0L))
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
                    first64KbSha256 = obj.optString("first_64kb_sha256", "").trim(),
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
                    updatedAtMs = obj.optLong("updated_at_ms", System.currentTimeMillis()),
                    maxRateKbps = obj.optInt("max_rate_kbps", 0).coerceAtLeast(0),
                    clientBaseRevisionId = obj.optLong("client_base_revision_id", 0L).coerceAtLeast(0L)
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
        private const val ADMIN_RAM_IDLE_TIMEOUT_MS: Long = 10L * 60L * 1000L // CONTRACT.md §6.2 #3: 10 min idle lock

        private val ramLock = Any()

        private val autoLockScheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "tp-admin-vault-autolock").apply { isDaemon = true }
        }

        private var autoLockFuture: ScheduledFuture<*>? = null
        private var lastActivityElapsedMs: Long = 0L

        @Volatile
        private var unlockedAdminEd25519PrivKey32: ByteArray? = null

        @Volatile
        private var unlockedAdminEd25519PubKeyB64u: String? = null

        private fun getVaultFile(context: Context): File {
            return File(context.applicationContext.noBackupFilesDir, ADMIN_VAULT_FILE_NAME)
        }

        private fun zeroizeLocked() {
            autoLockFuture?.cancel(false)
            autoLockFuture = null
            lastActivityElapsedMs = 0L
            unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
            unlockedAdminEd25519PrivKey32 = null
            unlockedAdminEd25519PubKeyB64u = null
        }

        private fun evictIfIdleLocked() {
            if (
                unlockedAdminEd25519PrivKey32 != null &&
                lastActivityElapsedMs > 0L &&
                (SystemClock.elapsedRealtime() - lastActivityElapsedMs) >= ADMIN_RAM_IDLE_TIMEOUT_MS
            ) {
                zeroizeLocked()
            }
        }

        private fun scheduleAutoLockLocked() {
            autoLockFuture?.cancel(false)
            lastActivityElapsedMs = SystemClock.elapsedRealtime()
            autoLockFuture = autoLockScheduler.schedule(
                { lockAndZeroize() },
                ADMIN_RAM_IDLE_TIMEOUT_MS,
                TimeUnit.MILLISECONDS
            )
        }

        fun hasEncryptedAdminKeyOnDevice(context: Context): Boolean {
            val file = getVaultFile(context)
            return file.exists() && file.isFile && file.length() > (1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES + 16)
        }

        fun isUnlockedInRam(): Boolean = synchronized(ramLock) {
            evictIfIdleLocked()
            unlockedAdminEd25519PrivKey32?.size == 32
        }

        fun getUnlockedPublicKeyB64u(): String? = synchronized(ramLock) {
            evictIfIdleLocked()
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
            var wrapKey: ByteArray? = null
            try {
                require(privBytes.size == 32) {
                    "Ed25519 Private-Key muss exakt 32 Bytes lang sein (erhalten: ${privBytes.size} Bytes)."
                }

                val salt = TeleportCrypto.randomBytes(ADMIN_SALT_BYTES)
                val iv = TeleportCrypto.randomBytes(ADMIN_IV_BYTES)
                val derivedWrapKey = derivePassphraseWrapKey(passphrase, salt, ADMIN_PBKDF2_ITERATIONS_V2)
                wrapKey = derivedWrapKey

                val pubBytes = TeleportCrypto.deriveEd25519PublicKey(privBytes)
                val pubB64u = TeleportCrypto.encodeBase64Url(pubBytes)

                val cipher = newSoftwareAesGcmCipher()
                cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(derivedWrapKey, "AES"), GCMParameterSpec(128, iv))
                cipher.updateAAD(ADMIN_VAULT_AAD)
                val cipherWithTag = cipher.doFinal(privBytes)

                val envelope = ByteArray(1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES + cipherWithTag.size)
                envelope[0] = ADMIN_VAULT_MAGIC_V2
                System.arraycopy(salt, 0, envelope, 1, ADMIN_SALT_BYTES)
                System.arraycopy(iv, 0, envelope, 1 + ADMIN_SALT_BYTES, ADMIN_IV_BYTES)
                System.arraycopy(cipherWithTag, 0, envelope, 1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES, cipherWithTag.size)

                val file = getVaultFile(context)
                val tmp = File(file.parentFile, "${file.name}.tmp")
                TeleportKeystoreVault.atomicWriteBytes(target = file, tmp = tmp, bytes = envelope)

                synchronized(ramLock) {
                    unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
                    unlockedAdminEd25519PrivKey32 = privBytes.copyOf()
                    unlockedAdminEd25519PubKeyB64u = pubB64u
                    scheduleAutoLockLocked()
                }
                return pubB64u
            } finally {
                Arrays.fill(privBytes, 0.toByte())
                wrapKey?.let { Arrays.fill(it, 0.toByte()) }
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
            require(file.length() in 1L..1024L) {
                "Ungültige Größe des lokalen Admin-Schlüssel-Tresors."
            }
            val envelope = file.readBytes()
            val headerLen = 1 + ADMIN_SALT_BYTES + ADMIN_IV_BYTES
            val iterations = when (envelope.firstOrNull()) {
                ADMIN_VAULT_MAGIC_V2 -> ADMIN_PBKDF2_ITERATIONS_V2
                ADMIN_VAULT_MAGIC_V1 -> ADMIN_PBKDF2_ITERATIONS_V1
                else -> throw IllegalArgumentException("Ungültiges Format des lokalen Admin-Schlüssel-Tresors.")
            }
            require(envelope.size == headerLen + 32 + 16) {
                "Ungültiges Format des lokalen Admin-Schlüssel-Tresors."
            }

            val salt = envelope.copyOfRange(1, 1 + ADMIN_SALT_BYTES)
            val iv = envelope.copyOfRange(1 + ADMIN_SALT_BYTES, headerLen)
            val cipherWithTag = envelope.copyOfRange(headerLen, envelope.size)

            var wrapKey: ByteArray? = null
            var decryptedPriv32: ByteArray? = null
            var handedOff = false
            try {
                val derivedWrapKey = derivePassphraseWrapKey(passphrase, salt, iterations)
                wrapKey = derivedWrapKey
                val cipher = newSoftwareAesGcmCipher()
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(derivedWrapKey, "AES"), GCMParameterSpec(128, iv))
                cipher.updateAAD(ADMIN_VAULT_AAD)
                val decrypted = cipher.doFinal(cipherWithTag)
                decryptedPriv32 = decrypted
                require(decrypted.size == 32) {
                    "Entschlüsselter Admin-Key hat ungültige Länge (${decrypted.size})."
                }
                val pubB64u = TeleportCrypto.encodeBase64Url(TeleportCrypto.deriveEd25519PublicKey(decrypted))

                synchronized(ramLock) {
                    unlockedAdminEd25519PrivKey32?.let { Arrays.fill(it, 0.toByte()) }
                    unlockedAdminEd25519PrivKey32 = decrypted
                    unlockedAdminEd25519PubKeyB64u = pubB64u
                    scheduleAutoLockLocked()
                    handedOff = true
                }
                return pubB64u
            } finally {
                if (!handedOff) {
                    decryptedPriv32?.let { Arrays.fill(it, 0.toByte()) }
                }
                wrapKey?.let { Arrays.fill(it, 0.toByte()) }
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
                evictIfIdleLocked()
                val current = unlockedAdminEd25519PrivKey32
                    ?: throw IllegalStateException(
                        "Admin-Ed25519-Key ist gesperrt. Bitte zuerst lokal per Passphrase auf dem Admin-Handy entsperren."
                    )
                scheduleAutoLockLocked()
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
                zeroizeLocked()
            }
        }

        private fun newSoftwareAesGcmCipher(): Cipher {
            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            val cipher = if (prov != null) {
                Cipher.getInstance("AES/GCM/NoPadding", prov)
            } else {
                Cipher.getInstance("AES/GCM/NoPadding")
            }
            check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for AES/GCM/NoPadding" }
            return cipher
        }

        private fun pbkdf2HmacSha256Fallback32(
            passphrase: CharArray,
            salt: ByteArray,
            iterations: Int
        ): ByteArray {
            require(iterations > 0) { "PBKDF2 iterations must be positive" }
            var passwordBytes: ByteArray? = null
            var saltBlock: ByteArray? = null
            var u: ByteArray? = null
            var out: ByteArray? = null
            var completed = false
            try {
                val bb = Charsets.UTF_8.encode(CharBuffer.wrap(passphrase))
                try {
                    val pw = ByteArray(bb.remaining())
                    passwordBytes = pw
                    bb.get(pw)
                } finally {
                    if (bb.hasArray()) {
                        Arrays.fill(bb.array(), 0.toByte())
                    }
                }
                val sb = ByteArray(salt.size + 4)
                saltBlock = sb
                System.arraycopy(salt, 0, sb, 0, salt.size)
                sb[salt.size + 3] = 1.toByte() // RFC 2898 block index 1 (32-byte DK = 1 SHA-256 block)

                val prov = TeleportCryptoV2.resolveSymmetricProvider()
                val mac = if (prov != null) Mac.getInstance("HmacSHA256", prov) else Mac.getInstance("HmacSHA256")
                check(mac.provider.name != "BC") { "Forbidden BouncyCastle provider for HmacSHA256" }
                mac.init(SecretKeySpec(passwordBytes!!, "HmacSHA256"))
                var prev = mac.doFinal(sb)
                u = prev
                val acc = prev.copyOf()
                out = acc
                for (iter in 2..iterations) {
                    val next = mac.doFinal(prev)
                    Arrays.fill(prev, 0.toByte())
                    prev = next
                    u = next
                    for (j in acc.indices) {
                        acc[j] = (acc[j].toInt() xor next[j].toInt()).toByte()
                    }
                }
                completed = true
                return acc
            } finally {
                u?.let { Arrays.fill(it, 0.toByte()) }
                if (!completed) {
                    out?.let { Arrays.fill(it, 0.toByte()) }
                }
                passwordBytes?.let { Arrays.fill(it, 0.toByte()) }
                saltBlock?.let { Arrays.fill(it, 0.toByte()) }
            }
        }

        private fun derivePassphraseWrapKey(
            passphrase: CharArray,
            salt: ByteArray,
            iterations: Int = ADMIN_PBKDF2_ITERATIONS_V2
        ): ByteArray {
            val pbkdf2Bytes = try {
                val spec = PBEKeySpec(passphrase, salt, iterations, 256)
                try {
                    val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                    factory.generateSecret(spec).encoded
                } finally {
                    spec.clearPassword()
                }
            } catch (_: NoSuchAlgorithmException) {
                // Android API 24/25 (Fire OS 6) lacks PBKDF2WithHmacSHA256 in SecretKeyFactory.
                pbkdf2HmacSha256Fallback32(passphrase, salt, iterations)
            }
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
        keystoreVault.ensureClockValidForExternalKeystore()
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getEntry(CHECKPOINT_VAULT_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            CHECKPOINT_VAULT_ALIAS,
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

    private fun requireContentSafUri(uri: Uri) {
        if (!uri.scheme.equals("content", ignoreCase = true)) {
            throw SecurityException("Unzulässiges URI-Schema für SAF-Upload (nur content:// erlaubt).")
        }
    }

    internal fun stagingDirectoryForJob(jobId: String): File {
        return resolveJobStagingDirectory(stagingDirectory, jobId)
    }

    private fun checkpointFileForJob(jobId: String): File {
        val safeJobId = sanitizeJobId(jobId)
        val baseDir = checkpointDirectory.canonicalFile
        val candidate = File(baseDir, "cp_${safeJobId}.enc").canonicalFile
        if (candidate.parentFile != baseDir) {
            throw SecurityException("Ungültiger Checkpoint-Pfad außerhalb des Checkpoint-Verzeichnisses.")
        }
        return candidate
    }

    private fun checkpointAadForJob(jobId: String): ByteArray {
        return "tp-v1-upload-checkpoint|${sanitizeJobId(jobId)}".toByteArray(Charsets.UTF_8)
    }

    /**
     * Saves the resume checkpoint encrypted via AndroidKeyStore `AES-256-GCM` strictly in `context.noBackupFilesDir`.
     */
    fun saveEncryptedCheckpoint(checkpoint: UploadResumeCheckpoint) {
        val plainBytes = checkpoint.toJsonString().toByteArray(Charsets.UTF_8)
        val blob = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateCheckpointSecretKey())
            cipher.updateAAD(checkpointAadForJob(checkpoint.jobId))
            val iv = cipher.iv ?: throw IllegalStateException("Missing GCM IV for checkpoint")
            val cipherWithTag = cipher.doFinal(plainBytes)

            val out = ByteArray(2 + iv.size + cipherWithTag.size)
            out[0] = CHECKPOINT_MAGIC_V1
            out[1] = iv.size.toByte()
            System.arraycopy(iv, 0, out, 2, iv.size)
            System.arraycopy(cipherWithTag, 0, out, 2 + iv.size, cipherWithTag.size)
            out
        } finally {
            Arrays.fill(plainBytes, 0.toByte())
        }

        val target = checkpointFileForJob(checkpoint.jobId)
        val tmp = File(target.parentFile, "${target.name}.tmp")
        TeleportKeystoreVault.atomicWriteBytes(target = target, tmp = tmp, bytes = blob)
    }

    /**
     * Loads and decrypts an existing resume checkpoint for `jobId` from `context.noBackupFilesDir`, or returns `null`.
     */
    fun loadEncryptedCheckpoint(jobId: String): UploadResumeCheckpoint? {
        val target = checkpointFileForJob(jobId)
        val fileLen = target.length()
        if (!target.exists() || !target.isFile || fileLen <= (2L + 12L + 16L) || fileLen > (4L * 1024L * 1024L)) {
            return null
        }
        return try {
            val blob = target.readBytes()
            require(blob.size > 2 + 12 + 16 && blob[0] == CHECKPOINT_MAGIC_V1) { "Invalid checkpoint version" }
            val ivLen = blob[1].toInt() and 0xFF
            require(ivLen in 12..16 && 2 + ivLen + 16 < blob.size) { "Invalid checkpoint IV length: $ivLen" }
            val iv = blob.copyOfRange(2, 2 + ivLen)
            val cipherWithTag = blob.copyOfRange(2 + ivLen, blob.size)

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateCheckpointSecretKey(), GCMParameterSpec(128, iv))
            cipher.updateAAD(checkpointAadForJob(jobId))
            val plainBytes = cipher.doFinal(cipherWithTag)
            try {
                UploadResumeCheckpoint.fromJsonString(String(plainBytes, Charsets.UTF_8))
            } finally {
                Arrays.fill(plainBytes, 0.toByte())
            }
        } catch (e: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            throw e
        } catch (e: Exception) {
            if (!keystoreVault.isClockSyncedForKeystore()) {
                throw TeleportKeystoreVault.Companion.ClockNotSyncedException(
                    "Checkpoint-Keystore-Fehler bei unsynchronisierter Geräteuhr – kein Datenverlust."
                )
            }
            Log.w(TAG, "Failed to decrypt upload checkpoint for jobId=$jobId (${e.javaClass.simpleName})")
            null
        }
    }

    fun deleteCheckpoint(jobId: String) {
        val stagingRoot = File(tdLibManager.tdlibFilesDirectory, STAGING_SUBDIR_NAME)
        deleteCheckpointFilesAndStaging(
            checkpointDir = checkpointDirectory,
            stagingRoot = stagingRoot,
            jobId = jobId,
            isActivePath = { f -> tdLibManager.isActiveUploadStagingPath(f) },
            onUnregister = { f -> tdLibManager.unregisterUploadStagingFile(f) }
        )
    }

    fun listActiveCheckpoints(): List<UploadResumeCheckpoint> {
        val files = checkpointDirectory.listFiles() ?: return emptyList()
        val cpFiles = files.filter { it.isFile && it.name.startsWith("cp_") && it.name.endsWith(".enc") }
        if (cpFiles.isEmpty()) return emptyList()
        keystoreVault.ensureClockValidForExternalKeystore()
        val list = ArrayList<UploadResumeCheckpoint>()
        for (f in cpFiles) {
            val jobId = f.name.removePrefix("cp_").removeSuffix(".enc")
            loadEncryptedCheckpoint(jobId)?.let { list.add(it) }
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

        val jobLock = mutexForJob(spec.jobId)
        jobLock.lock()
        try {
        // Ensure TDLib user session is started and ready (do NOT block Telegram part uploads if Admin Vault is locked!)
        tdLibManager.ensureStarted()
        val authState = tdLibManager.authUiState.value
        require(authState is TdLibManager.AuthUiState.Ready) {
            "TDLib-User-Account ist nicht eingeloggt (aktueller Status: ${authState.javaClass.simpleName}). " +
                "Uploads müssen zwingend über den eingeloggten TDLib-User-Account erfolgen!"
        }

        val checkpoint = loadOrInitializeCheckpoint(spec)
        val streamKey = TeleportCrypto.decodeBase64Url(checkpoint.streamKeyB64u)
        val streamIv = TeleportCrypto.decodeBase64Url(checkpoint.streamIvB64u)
        try {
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
            val jobStagingDir = stagingDirectoryForJob(checkpoint.jobId)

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

                // 1-Part Sliding Window: Ensure any leftover temporary .bin files in this job's staging directory are cleaned first
                sweepOrphanStagingFiles(jobStagingDir)

                val stagingFile = File(jobStagingDir, generateZeroKnowledgeStagingFilename())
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
                    val uploadProgressMutex = Mutex()
                    val halfPartSize = expectedPartSize / 2L
                    val uploadHalfSize = expectedPartSize - halfPartSize
                    val confirmedUpload = coroutineScope {
                        tdLibManager.sendChannelDocumentAndAwaitServerMessage(
                            channelId = checkpoint.targetChannelId,
                            stagingFile = stagingFile
                        ) { uploadedBytes, partTotalBytes ->
                            val now = System.currentTimeMillis()
                            val prev = lastProgressReportMs.get()
                            if (prev == Long.MAX_VALUE) return@sendChannelDocumentAndAwaitServerMessage
                            val isComplete = partTotalBytes > 0L && uploadedBytes >= partTotalBytes
                            val shouldEmit = if (isComplete) {
                                lastProgressReportMs.getAndSet(Long.MAX_VALUE) != Long.MAX_VALUE
                            } else {
                                now - prev >= 500L && lastProgressReportMs.compareAndSet(prev, now)
                            }
                            if (shouldEmit) {
                                val effectivePartTotal = max(1L, if (partTotalBytes > 0L) partTotalBytes else expectedPartSize)
                                val clampedUploaded = uploadedBytes.coerceIn(0L, effectivePartTotal)
                                val uploadedHalfProgress = (clampedUploaded * uploadHalfSize) / effectivePartTotal
                                val progressStatus = UploadProgressStatus(
                                    jobId = spec.jobId,
                                    sourceMode = checkpoint.sourceMode,
                                    currentPartIndex = partIndex + 1,
                                    totalParts = totalParts,
                                    bytesProcessedGlobal = partGlobalOffset + halfPartSize + uploadedHalfProgress,
                                    totalBytesGlobal = totalSize,
                                    phase = "Lade Part ${partIndex + 1}/$totalParts zu Telegram hoch",
                                    rateLimitKbps = rateLimiter.getRateLimitKbps()
                                )
                                if (onProgress != null) {
                                    launch {
                                        uploadProgressMutex.withLock {
                                            try {
                                                onProgress.invoke(progressStatus)
                                            } catch (_e: Exception) {
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Step C: Delete staging file immediately after UpdateMessageSendSucceeded (<400 MB flash footprint!)
                    if (stagingFile.exists()) {
                        stagingFile.delete()
                    }
                    if (confirmedUpload.uploadedFileId != 0) {
                        tdLibManager.deleteTdFile(confirmedUpload.uploadedFileId)
                    }

                    val finalTdLibMsgId = confirmedUpload.tdlibServerMsgId
                    require(finalTdLibMsgId > 0L && (finalTdLibMsgId and 0xFFFFFL) == 0L) {
                        "Bit-Shift-Invariante vor Checkpoint-Speicherung verletzt: finalTdLibMsgId=$finalTdLibMsgId"
                    }
                    val validatedBotApiMsgId = TdLibManager.validateAndExtractBotApiMessageId(finalTdLibMsgId)
                    require(validatedBotApiMsgId == confirmedUpload.botApiMsgId) {
                        "Inkonsistente bot_api_message_id: erwartet $validatedBotApiMsgId, erhalten ${confirmedUpload.botApiMsgId}"
                    }

                    val chunkRecord = UploadedChunkRecord(
                        chunkIndex = partIndex,
                        uri = confirmedUpload.canonicalTgUri,
                        size = expectedPartSize,
                        offset = partGlobalOffset,
                        sha256 = partSha256Hex,
                        channelId = checkpoint.targetChannelId,
                        botApiMessageId = validatedBotApiMsgId,
                        tdlibMessageId = finalTdLibMsgId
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

            // Background resilience: check Admin passphrase vault ONLY right before commit!
            // All 200-MB parts are already uploaded and safely persisted in the encrypted checkpoint.
            if (!AdminLocalPassphraseVault.isUnlockedInRam()) {
                throw AdminVaultLockedPendingCommitException(
                    jobId = currentCheckpoint.jobId,
                    mediaId = currentCheckpoint.mediaId,
                    totalParts = totalParts
                )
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
                clientBaseRevisionId = if (spec.clientBaseRevisionId > 0L) spec.clientBaseRevisionId else currentCheckpoint.clientBaseRevisionId
            )

            // Delete encrypted checkpoint after successful POST /api/v1/admin/batch commit
            deleteCheckpoint(spec.jobId)
            if (jobStagingDir.exists() && jobStagingDir.listFiles()?.isEmpty() == true) {
                jobStagingDir.delete()
            }
            commitResult
        } finally {
            Arrays.fill(streamKey, 0.toByte())
            Arrays.fill(streamIv, 0.toByte())
        }
        } finally {
            jobLock.unlock()
        }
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

        val symProv = TeleportCryptoV2.resolveSymmetricProvider()
        val cipher = if (symProv != null) {
            Cipher.getInstance("AES/CTR/NoPadding", symProv)
        } else {
            Cipher.getInstance("AES/CTR/NoPadding")
        }
        check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for AES/CTR/NoPadding" }
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(counterBlock)
        )
        val sha256 = if (symProv != null) {
            MessageDigest.getInstance("SHA-256", symProv)
        } else {
            MessageDigest.getInstance("SHA-256")
        }
        check(sha256.provider.name != "BC") { "Forbidden BouncyCastle provider for SHA-256" }

        requireContentSafUri(safUri)
        val pfd: ParcelFileDescriptor = appContext.contentResolver.openFileDescriptor(safUri, "r")
            ?: throw IOException("openFileDescriptor(uri, \"r\") lieferte null für SAF-URI: $safUri")

        pfd.use { descriptor ->
            FileInputStream(descriptor.fileDescriptor).use { fis ->
                val channel = fis.channel
                channel.position(partGlobalOffset)

                BufferedOutputStream(FileOutputStream(stagingFile), IO_BUFFER_BYTES).use { bos ->
                    val inBuf = ByteArray(IO_BUFFER_BYTES)
                    val outBuf = ByteArray(IO_BUFFER_BYTES + 32)
                    var remaining = partSize
                    var stagedSoFar = 0L

                    try {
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

                            val encLen = cipher.update(inBuf, 0, readCount, outBuf, 0)
                            if (encLen > 0) {
                                sha256.update(outBuf, 0, encLen)
                                bos.write(outBuf, 0, encLen)
                            }

                            remaining -= readCount.toLong()
                            stagedSoFar += readCount.toLong()
                            onStagedBytes(stagedSoFar)
                        }

                        val finalLen = cipher.doFinal(outBuf, 0)
                        if (finalLen > 0) {
                            sha256.update(outBuf, 0, finalLen)
                            bos.write(outBuf, 0, finalLen)
                        }
                        bos.flush()
                    } finally {
                        Arrays.fill(inBuf, 0.toByte())
                        Arrays.fill(outBuf, 0.toByte())
                    }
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

        val symProv = TeleportCryptoV2.resolveSymmetricProvider()
        val cipher = if (symProv != null) {
            Cipher.getInstance("AES/CTR/NoPadding", symProv)
        } else {
            Cipher.getInstance("AES/CTR/NoPadding")
        }
        check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for AES/CTR/NoPadding" }
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(streamKey, "AES"),
            IvParameterSpec(counterBlock)
        )
        val sha256 = if (symProv != null) {
            MessageDigest.getInstance("SHA-256", symProv)
        } else {
            MessageDigest.getInstance("SHA-256")
        }
        check(sha256.provider.name != "BC") { "Forbidden BouncyCastle provider for SHA-256" }

        val windowStart = partGlobalOffset
        val windowEndExclusive = partGlobalOffset + partSize

        BufferedOutputStream(FileOutputStream(stagingFile), IO_BUFFER_BYTES).use { bos ->
            val readBuf = ByteArray(IO_BUFFER_BYTES)
            val outBuf = ByteArray(IO_BUFFER_BYTES + 32)
            var stagedSoFar = 0L

            try {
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

                            val encLen = cipher.update(readBuf, 0, n, outBuf, 0)
                            if (encLen > 0) {
                                sha256.update(outBuf, 0, encLen)
                                bos.write(outBuf, 0, encLen)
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

                val finalLen = cipher.doFinal(outBuf, 0)
                if (finalLen > 0) {
                    sha256.update(outBuf, 0, finalLen)
                    bos.write(outBuf, 0, finalLen)
                }
                bos.flush()
            } finally {
                Arrays.fill(readBuf, 0.toByte())
                Arrays.fill(outBuf, 0.toByte())
            }
        }

        return TeleportCrypto.bytesToHex(sha256.digest())
    }

    // =========================================================================
    // 5. Local `Live-App-Key` AES-256-GCM Encryption & Ed25519 Signed `POST /api/v1/admin/batch`
    // =========================================================================

    /**
     * Fetches existing `media_sources` for `(mediaId, season, episode)` from the Worker via
     * `GET /api/media/$mediaId/sources?season=$season&episode=$episode` and decrypts them with the
     * matching `Live-App-Key`, falling back to `localDb.getMediaSourcesJson(...)` if offline/unavailable.
     */
    private suspend fun fetchAndDecryptExistingSourcesForMerge(
        mediaId: String,
        season: Int,
        episode: Int,
        localDb: TeleportLocalCatalogDb
    ): List<JSONObject> {
        val result = ArrayList<JSONObject>()
        val seenIds = LinkedHashSet<String>()

        fun absorbSourcesArray(arr: JSONArray?) {
            if (arr == null) return
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                val sid = item.optString("source_id", "").trim()
                if (sid.isNotEmpty()) {
                    if (seenIds.add(sid)) {
                        result.add(item)
                    }
                } else {
                    result.add(item)
                }
            }
        }

        fun decryptRowAndAbsorb(rowObj: JSONObject) {
            val encB64u = rowObj.optString("encrypted_sources_b64u", "").trim()
            if (encB64u.isEmpty()) {
                absorbSourcesArray(rowObj.optJSONArray("sources"))
                return
            }
            val rowMediaId = rowObj.optString("media_id", mediaId).trim().ifEmpty { mediaId }
            val rowSeason = rowObj.optInt("season", season).coerceAtLeast(0)
            val rowEpisode = rowObj.optInt("episode", episode).coerceAtLeast(0)
            val rowRevId = rowObj.optLong("revision_id", 0L).coerceAtLeast(0L)
            val rowKv = rowObj.optInt("key_version", max(1, keystoreVault.getCurrentKeyVersion())).coerceAtLeast(1)
            val appKey = keystoreVault.getLiveAppKey(rowKv)
                ?: throw IllegalStateException("Fehlender App-Key (v$rowKv) beim Zusammenführen bestehender Quellen für $mediaId.")
            try {
                val aadV2Primary = TeleportCrypto.buildMediaSourcesAadV2(rowMediaId, rowSeason, rowEpisode, rowKv, rowRevId)
                val aadV1Primary = TeleportCrypto.buildMediaSourcesAad(rowMediaId, rowSeason, rowEpisode, rowKv)
                val plain = try {
                    TeleportCrypto.decryptGcmEnvelopeAuto(
                        envelopeB64u = encB64u,
                        masterKey = appKey,
                        aadV2 = aadV2Primary,
                        aadV1 = aadV1Primary,
                        bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                        maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                    )
                } catch (decErr: Exception) {
                    if (rowMediaId != mediaId) {
                        val aadV2Alt = TeleportCrypto.buildMediaSourcesAadV2(mediaId, rowSeason, rowEpisode, rowKv, rowRevId)
                        val aadV1Alt = TeleportCrypto.buildMediaSourcesAad(mediaId, rowSeason, rowEpisode, rowKv)
                        TeleportCrypto.decryptGcmEnvelopeAuto(
                            envelopeB64u = encB64u,
                            masterKey = appKey,
                            aadV2 = aadV2Alt,
                            aadV1 = aadV1Alt,
                            bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                            maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                        )
                    } else {
                        throw decErr
                    }
                }
                val parsed = JSONObject(plain)
                absorbSourcesArray(parsed.optJSONArray("sources"))
            } finally {
                Arrays.fill(appKey, 0.toByte())
            }
        }

        // 1. Primary: Fetch authoritative existing media_sources from Worker (fail closed on non-404 errors)
        val activeBaseUrl = ServerConfigStore.getActiveUrl(appContext)?.trim().orEmpty()
        val origin = ServerConfigStore.extractOrigin(activeBaseUrl)
        if (!origin.isNullOrBlank() && !ServerConfigStore.isOfflineOrigin(origin)) {
            val url = "$origin/api/media/${Uri.encode(mediaId)}/sources?season=${max(0, season)}&episode=${max(0, episode)}"
            val resp = try {
                authClient.executeAuthenticatedRequestWithAutoRetry(
                    method = "GET",
                    url = url,
                    payload = null
                )
            } catch (apiEx: TeleportWorkerApiException) {
                if (apiEx.statusCode == 404) null else throw apiEx
            }
            if (resp != null && !resp.isSuccessful && resp.statusCode != 404) {
                throw IOException("Bestehende Quellen konnten nicht geladen werden (HTTP ${resp.statusCode}) — Commit abgebrochen, um Datenverlust zu verhindern.")
            }
            if (resp != null && resp.isSuccessful && resp.json != null) {
                val root = resp.json
                val topEnc = root.optString("encrypted_sources_b64u", "").trim()
                if (topEnc.isNotEmpty()) {
                    decryptRowAndAbsorb(root)
                } else {
                    val rowsArr = root.optJSONArray("items") ?: root.optJSONArray("sources")
                    if (rowsArr != null) {
                        for (i in 0 until rowsArr.length()) {
                            val item = rowsArr.optJSONObject(i) ?: continue
                            if (item.has("encrypted_sources_b64u")) {
                                decryptRowAndAbsorb(item)
                            } else if (item.has("source_id") || item.has("chunks")) {
                                absorbSourcesArray(JSONArray().put(item))
                            }
                        }
                    }
                }
            }
        }

        // 2. Fallback / Supplement: Merge cached decrypted media_sources from local catalogDb
        if (result.isEmpty()) {
            try {
                val localJson = JSONObject(localDb.getMediaSourcesJson(mediaId, season, episode))
                absorbSourcesArray(localJson.optJSONArray("sources"))
            } catch (_e: Exception) {
            }
        }

        return result
    }

    /**
     * Encrypts `media_catalog` and `media_sources` locally with `Live-App-Key` (`AES-256-GCM`, canonical AADs
     * per `CONTRACT.md` §4.1 & §4.2), merges existing qualities & `stream_enc: null` fallbacks in both
     * Mode A and Mode B, preserves rich `catalogDb` metadata (`poster_path`, `backdrop_path`, `overview`,
     * `episodes_index`), syncs server clock with 1x `401` retry, signs the batch payload with the Admin's
     * locally unlocked Ed25519 key (`CONTRACT.md` §5.1.3), and commits atomically to `POST /api/v1/admin/batch`.
     */
    private suspend fun commitEncryptedCatalogAndSourcesToAdminBatch(
        checkpoint: UploadResumeCheckpoint,
        confirmedChunks: List<UploadedChunkRecord>,
        clientBaseRevisionId: Long
    ): UploadCommitResult = withContext(Dispatchers.IO) {
        val localDb = TelePortApplication.from(appContext).catalogDb
        var activeKeyVersion = max(1, keystoreVault.getCurrentKeyVersion())
        var activeLiveAppKey: ByteArray? = null

        try {
            activeLiveAppKey = keystoreVault.getLiveAppKey(activeKeyVersion)
                ?: throw IllegalStateException(
                    "Kein Live-App-Key für key_version=$activeKeyVersion im lokalen Keystore-Tresor verfügbar."
                )
            // 1. Build canonical encrypted_sources_b64u JSON (CONTRACT.md §2)
            //    Merge remote/local existing media_sources AND checkpoint's existingUnencryptedSourcesJson
            //    so existing qualities and `stream_enc: null` fallbacks are always preserved!
            val mergedSourcesArray = JSONArray()
            val mergedSourceIds = LinkedHashSet<String>()

            fun appendExistingSource(item: JSONObject) {
                val itemSourceId = item.optString("source_id", "").trim()
                if (itemSourceId == checkpoint.sourceId) return
                if (itemSourceId.isNotEmpty()) {
                    if (mergedSourceIds.add(itemSourceId)) {
                        mergedSourcesArray.put(item)
                    }
                } else {
                    mergedSourcesArray.put(item)
                }
            }

            if (checkpoint.existingUnencryptedSourcesJson.isNotBlank()) {
                try {
                    val existingArr = JSONArray(checkpoint.existingUnencryptedSourcesJson)
                    for (i in 0 until existingArr.length()) {
                        existingArr.optJSONObject(i)?.let { appendExistingSource(it) }
                    }
                } catch (_e: Exception) {
                }
            }

            val fetchedExistingSources = fetchAndDecryptExistingSourcesForMerge(
                mediaId = checkpoint.mediaId,
                season = checkpoint.season,
                episode = checkpoint.episode,
                localDb = localDb
            )
            for (existingSrc in fetchedExistingSources) {
                appendExistingSource(existingSrc)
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

            // 2. Build canonical encrypted_meta_b64u for media_catalog (CONTRACT.md §4.1)
            //    Preserve rich catalogDb metadata (`poster_path`, `backdrop_path`, `overview`, `episodes_index`, etc.)!
            val normalizedBatchMediaType = if (
                checkpoint.mediaType.equals("tv", ignoreCase = true) ||
                checkpoint.mediaType.equals("series", ignoreCase = true)
            ) {
                "tv"
            } else {
                "movie"
            }
            val baseMetaObj = JSONObject()
            try {
                val existingLocalMeta = localDb.getDecryptedMetaJsonObject(checkpoint.mediaId)
                if (existingLocalMeta != null) {
                    val keysIter = existingLocalMeta.keys()
                    while (keysIter.hasNext()) {
                        val k = keysIter.next()
                        baseMetaObj.put(k, existingLocalMeta.get(k))
                    }
                }
            } catch (_e: Exception) {}

            val incomingMetaObj = if (checkpoint.catalogMetaPlainJson.isNotBlank()) {
                try { JSONObject(checkpoint.catalogMetaPlainJson) } catch (_e: Exception) { null }
            } else {
                null
            }
            if (incomingMetaObj != null) {
                val keysIter = incomingMetaObj.keys()
                while (keysIter.hasNext()) {
                    val k = keysIter.next()
                    if (k == "episodes_index") continue
                    val v = incomingMetaObj.opt(k)
                    val isMeaningful = when {
                        v == null || v == JSONObject.NULL -> false
                        v is String -> v.trim().isNotEmpty()
                        v is JSONArray -> v.length() > 0
                        v is JSONObject -> v.length() > 0
                        else -> v.toString().isNotBlank()
                    }
                    if (isMeaningful) {
                        baseMetaObj.put(k, v)
                    }
                }
            }
            if (!baseMetaObj.has("schema_version")) baseMetaObj.put("schema_version", 1)
            baseMetaObj.put("media_id", checkpoint.mediaId)
            baseMetaObj.put("tmdb_id", checkpoint.tmdbId)
            baseMetaObj.put("media_type", normalizedBatchMediaType)

            if (normalizedBatchMediaType == "tv") {
                val mergedIndexMap = sortedMapOf<Int, MutableSet<Int>>()
                fun absorbIndex(obj: JSONObject?) {
                    if (obj == null) return
                    val it = obj.keys()
                    while (it.hasNext()) {
                        val sKey = it.next()
                        val sNum = sKey.toIntOrNull() ?: continue
                        if (sNum < 0) continue
                        val arr = obj.optJSONArray(sKey) ?: continue
                        val set = mergedIndexMap.getOrPut(sNum) { sortedSetOf() }
                        for (i in 0 until arr.length()) {
                            val epNum = arr.optInt(i, 0)
                            if (epNum > 0) set.add(epNum)
                        }
                    }
                }
                absorbIndex(baseMetaObj.optJSONObject("episodes_index"))
                absorbIndex(incomingMetaObj?.optJSONObject("episodes_index"))
                if (checkpoint.episode > 0) {
                    val targetSeason = checkpoint.season.coerceAtLeast(0)
                    mergedIndexMap.getOrPut(targetSeason) { sortedSetOf() }.add(checkpoint.episode)
                }
                if (mergedIndexMap.isNotEmpty()) {
                    val episodesIndexJson = JSONObject()
                    var totalEps = 0
                    var regularSeasons = 0
                    for ((sNum, epSet) in mergedIndexMap) {
                        if (epSet.isEmpty()) continue
                        val epArr = JSONArray()
                        for (ep in epSet) {
                            epArr.put(ep)
                            totalEps++
                        }
                        if (sNum > 0) regularSeasons++
                        episodesIndexJson.put(sNum.toString(), epArr)
                    }
                    baseMetaObj.put("episodes_index", episodesIndexJson)
                    if (regularSeasons > 0) {
                        baseMetaObj.put("number_of_seasons", maxOf(baseMetaObj.optInt("number_of_seasons", 0), regularSeasons))
                    }
                    if (totalEps > 0) {
                        baseMetaObj.put("number_of_episodes", maxOf(baseMetaObj.optInt("number_of_episodes", 0), totalEps))
                    }
                }
            }

            val nowMs = System.currentTimeMillis()
            val resolvedTitle = baseMetaObj.optString("title", baseMetaObj.optString("name", "")).trim()
                .ifEmpty {
                    val derivedFileName = if (checkpoint.uri.startsWith("tg://", ignoreCase = true)) {
                        ""
                    } else {
                        Uri.parse(checkpoint.uri).lastPathSegment.orEmpty().substringAfterLast('/')
                    }
                    derivedFileName
                        .substringBeforeLast('.')
                        .replace('.', ' ')
                        .replace('_', ' ')
                        .trim()
                        .ifEmpty { checkpoint.mediaId }
                }
            val resolvedOriginalTitle = baseMetaObj.optString(
                "original_title",
                baseMetaObj.optString("original_name", resolvedTitle)
            ).trim().ifEmpty { resolvedTitle }
            val resolvedYear = sequenceOf(
                baseMetaObj.optInt("year", 0),
                baseMetaObj.optInt("release_year", 0),
                baseMetaObj.optString("release_date", "").take(4).toIntOrNull() ?: 0,
                baseMetaObj.optString("first_air_date", "").take(4).toIntOrNull() ?: 0
            ).firstOrNull { it > 1800 } ?: 0
            val resolvedGenresArr = when (val rawGenres = baseMetaObj.opt("genres")) {
                is JSONArray -> rawGenres
                is String -> JSONArray().apply {
                    rawGenres.split(',', '|', '/').map { it.trim() }.filter { it.isNotEmpty() }.forEach { put(it) }
                }
                else -> JSONArray()
            }
            val resolvedVoteAverage = baseMetaObj.optDouble(
                "vote_average",
                baseMetaObj.optDouble("rating", 0.0)
            ).let { if (it.isFinite() && it >= 0.0) it else 0.0 }

            baseMetaObj.put("title", resolvedTitle)
            baseMetaObj.put("original_title", resolvedOriginalTitle)
            if (resolvedYear > 1800) {
                baseMetaObj.put("year", resolvedYear)
                baseMetaObj.put("release_year", resolvedYear)
            } else if (!baseMetaObj.has("year")) {
                baseMetaObj.put("year", JSONObject.NULL)
            }
            baseMetaObj.put("overview", baseMetaObj.optString("overview", "").trim())
            baseMetaObj.put("genres", resolvedGenresArr)
            baseMetaObj.put("vote_average", resolvedVoteAverage)
            baseMetaObj.put("poster_path", baseMetaObj.optString("poster_path", "").trim())
            baseMetaObj.put("backdrop_path", baseMetaObj.optString("backdrop_path", "").trim())
            if (!baseMetaObj.has("episodes_index") || baseMetaObj.optJSONObject("episodes_index") == null) {
                baseMetaObj.put("episodes_index", JSONObject())
            }
            baseMetaObj.put("updated_at", nowMs)

            val catalogPlainJson = baseMetaObj.toString()

            val endpointPath = "/api/v1/admin/batch"
            val baseUrl = ServerConfigStore.getActiveUrl(appContext)
                ?: throw IllegalStateException("Keine Server-URL konfiguriert.")
            val baseOrigin = ServerConfigStore.extractOrigin(baseUrl)
                ?: throw IllegalStateException("Ungültige Server-URL konfiguriert.")
            val fullUrl = baseOrigin + endpointPath
            val deviceIdentity = keystoreVault.getOrCreateDeviceIdentity()
            val deviceId = deviceIdentity.deviceId
            Arrays.fill(deviceIdentity.ed25519PrivateKey, 0.toByte())
            Arrays.fill(deviceIdentity.x25519PrivateKey, 0.toByte())

            // 3. Build encrypted POST /api/v1/admin/batch request body (re-buildable for 409 retries)
            var activeClientBaseRevisionId = clientBaseRevisionId
            fun buildEncryptedBatchBodyBytes(kv: Int, appKey: ByteArray, baseRevId: Long): ByteArray {
                val expectedRev = baseRevId.coerceAtLeast(0L)
                val nextRev = expectedRev + 1L
                val mediaSourcesAadV2 = TeleportCrypto.buildMediaSourcesAadV2(
                    mediaId = checkpoint.mediaId,
                    season = checkpoint.season,
                    episode = checkpoint.episode,
                    keyVersion = kv,
                    revisionId = nextRev
                )
                val encryptedSourcesB64u = TeleportCryptoV2.encryptGcmV2Envelope(
                    plaintextUtf8 = sourcesManifestPlainJson,
                    masterKey32 = appKey,
                    aadUtf8 = mediaSourcesAadV2,
                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG
                )
                val mediaCatalogAadV2 = TeleportCrypto.buildMediaCatalogAadV2(
                    mediaId = checkpoint.mediaId,
                    keyVersion = kv,
                    revisionId = nextRev
                )
                val encryptedMetaB64u = TeleportCryptoV2.encryptGcmV2Envelope(
                    plaintextUtf8 = catalogPlainJson,
                    masterKey32 = appKey,
                    aadUtf8 = mediaCatalogAadV2,
                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG
                )
                val batchPayload = JSONObject().apply {
                    put("key_version", kv)
                    put("expected_catalog_revision_id", expectedRev)
                    if (expectedRev > 0L) {
                        put("client_base_revision_id", expectedRev)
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
                            put("key_version", kv)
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
                            put("key_version", kv)
                            put("is_deleted", 0)
                            put("encrypted_sources_b64u", encryptedSourcesB64u)
                            put("updated_at", nowMs)
                        })
                    })
                    put("active_stream_chunks", JSONArray().apply {
                        for (c in confirmedChunks) {
                            val finalTdLibMsgId = c.tdlibMessageId
                            require(finalTdLibMsgId > 0L && (finalTdLibMsgId and 0xFFFFFL) == 0L) {
                                "Bit-Shift-Invariante vor Batch-Commit verletzt: chunkIndex=${c.chunkIndex}, finalTdLibMsgId=$finalTdLibMsgId"
                            }
                            val validatedBotApiMsgId = TdLibManager.validateAndExtractBotApiMessageId(finalTdLibMsgId)
                            put(JSONObject().apply {
                                put("source_id", checkpoint.sourceId)
                                put("chunk_index", c.chunkIndex)
                                put("channel_id", c.channelId.toString())
                                put("message_id", validatedBotApiMsgId)
                                put("bot_api_message_id", validatedBotApiMsgId)
                                put("tdlib_message_id", finalTdLibMsgId)
                                put("byte_offset", c.offset)
                                put("byte_size", c.size)
                                put("sha256", c.sha256)
                                put("created_at", nowMs)
                                put("updated_at", nowMs)
                            })
                        }
                    })
                }
                return batchPayload.toString().toByteArray(Charsets.UTF_8)
            }

            var rawBodyBytes = buildEncryptedBatchBodyBytes(
                kv = activeKeyVersion,
                appKey = activeLiveAppKey!!,
                baseRevId = activeClientBaseRevisionId
            )

            // 4. Sync server clock offset before signing, with 1x automatic 401/409 retries
            try {
                authClient.syncServerClockOffset(serverUrl = baseOrigin, force = false)
            } catch (_e: Exception) {
            }

            suspend fun executeSignedBatchAttempt(): Pair<Int, String> {
                val timestampMs = authClient.adjustedCurrentTimeMillis()
                val nonce = TeleportCrypto.encodeBase64Url(TeleportCrypto.randomBytes(18))
                val adminSigB64u = AdminLocalPassphraseVault.signAdminRequest(
                    method = "POST",
                    pathWithSearch = endpointPath,
                    rawBodyBytes = rawBodyBytes,
                    timestampMs = timestampMs,
                    nonce = nonce
                )

                val requestBuilder = Request.Builder()
                    .url(fullUrl)
                    .post(rawBodyBytes.toRequestBody(JSON_MEDIA_TYPE))
                    .header("X-Device-Id", deviceId)
                    .header("X-Admin-Timestamp", timestampMs.toString())
                    .header("X-Admin-Nonce", nonce)
                    .header("X-Admin-Signature", adminSigB64u)

                keystoreVault.getSessionToken()?.takeIf { it.isNotBlank() }?.let { token ->
                    requestBuilder.header("Authorization", "Bearer $token")
                }
                keystoreVault.getUserHash()?.takeIf { it.isNotBlank() }?.let { uh ->
                    requestBuilder.header("X-User-Hash", uh)
                }

                val rawResp = authClient.executeCancellableCall(requestBuilder.build())
                authClient.recordServerDateHeader(rawResp.dateHeader)
                return Pair(rawResp.statusCode, rawResp.bodyText)
            }

            var retried401 = false
            var retriedKeyVersionStale = false
            var statusCode: Int
            var respBody: String

            while (true) {
                val attemptResult = executeSignedBatchAttempt()
                statusCode = attemptResult.first
                respBody = attemptResult.second

                if (statusCode == 401 && !retried401) {
                    retried401 = true
                    try {
                        authClient.syncServerClockOffset(serverUrl = baseOrigin, force = true)
                    } catch (_e: Exception) {
                    }
                    try {
                        authClient.authenticateWithEd25519Challenge(baseOrigin)
                    } catch (_e: Exception) {
                    }
                    continue
                }

                if (statusCode == 409) {
                    val errJson = try {
                        JSONObject(respBody)
                    } catch (_e: Exception) {
                        null
                    }
                    val errCode = errJson?.optString("error", "")?.trim().orEmpty()
                    if (errCode == "KEY_VERSION_STALE" && !retriedKeyVersionStale) {
                        retriedKeyVersionStale = true
                        try {
                            val refreshedKeys = authClient.refreshStaleKeyEnvelopes(baseOrigin)
                            refreshedKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                        } catch (_e: Exception) {
                        }
                        val refreshedKv = max(1, keystoreVault.getCurrentKeyVersion())
                        val refreshedKey = keystoreVault.getLiveAppKey(refreshedKv)
                        if (refreshedKey != null) {
                            activeLiveAppKey?.let { prev ->
                                if (prev !== refreshedKey) {
                                    Arrays.fill(prev, 0.toByte())
                                }
                            }
                            activeKeyVersion = refreshedKv
                            activeLiveAppKey = refreshedKey
                            rawBodyBytes = buildEncryptedBatchBodyBytes(
                                kv = activeKeyVersion,
                                appKey = refreshedKey,
                                baseRevId = activeClientBaseRevisionId
                            )
                            continue
                        }
                    } else if (errCode == "VERSION_CONFLICT") {
                        // Fail closed instead of blindly rebasing stale catalog/sources over a newer server revision.
                        throw IOException(
                            "VERSION_CONFLICT auf Server (neuere Revision vorhanden) — bitte Upload-Commit erneut ausführen, damit aktuelle Quellen neu zusammengeführt werden."
                        )
                    }
                }
                break
            }

            if (statusCode !in 200..299) {
                throw IOException(
                    "POST /api/v1/admin/batch fehlgeschlagen (HTTP $statusCode): $respBody"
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
                keyVersionUsed = activeKeyVersion
            )
        } finally {
            activeLiveAppKey?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    // =========================================================================
    // 6. Checkpoint Initialization & Source Size Inspection
    // =========================================================================

    /**
     * Persists (or loads an existing matching) AndroidKeyStore-encrypted resume checkpoint in
     * `context.noBackupFilesDir` BEFORE WorkManager scheduling so WorkManager `Data` only ever
     * carries `KEY_JOB_ID` (preventing 10-KB Data crashes and plaintext key leaks in `workdb`).
     */
    fun prepareAndSaveInitialCheckpoint(spec: UploadJobSpec): UploadResumeCheckpoint {
        return loadOrInitializeCheckpoint(spec)
    }

    private fun loadOrInitializeCheckpoint(spec: UploadJobSpec): UploadResumeCheckpoint {
        val resolvedTotalSize: Long
        val resolvedUriString: String
        val resolvedFirst64KbSha256: String
        when (spec.sourceMode) {
            SourceMode.MODE_A_LOCAL_SAF -> {
                val uri = spec.safUri
                    ?: throw IllegalArgumentException("Modus A erfordert eine gültige SAF-Datei-URI (Intent.ACTION_OPEN_DOCUMENT).")
                takePersistableReadPermission(appContext, uri)
                resolvedTotalSize = querySafFileSize(uri)
                resolvedUriString = uri.toString()
                resolvedFirst64KbSha256 = computeSafFirst64KbSha256(uri)
            }

            SourceMode.MODE_B_TELEGRAM_MIRROR -> {
                require(spec.legacySourceChunks.isNotEmpty()) {
                    "Modus B erfordert die bestehenden unverschlüsselten Telegram-Quell-Chunks (stream_enc == null)."
                }
                val sumSize = spec.legacySourceChunks.sumOf { it.size }
                resolvedTotalSize = if (spec.legacyTotalSize > 0L) spec.legacyTotalSize else sumSize
                resolvedUriString = spec.legacySourceChunks.first().uri
                resolvedFirst64KbSha256 = computeModeBSourceFingerprint(spec.legacySourceChunks, resolvedTotalSize)
            }
        }

        require(resolvedTotalSize > 0L) {
            "Ermittelte Gesamtgröße der Quelle ist ungültig ($resolvedTotalSize Bytes)."
        }

        val existing = loadEncryptedCheckpoint(spec.jobId)
        if (existing != null) {
            val metadataMatches =
                existing.sourceMode == spec.sourceMode &&
                    existing.tmdbId == spec.tmdbId &&
                    existing.season == spec.normalizedSeason &&
                    existing.episode == spec.normalizedEpisode &&
                    existing.targetChannelId == spec.targetChannelId &&
                    isCheckpointCompatibleWithSource(existing, resolvedTotalSize, resolvedFirst64KbSha256)
            if (metadataMatches) {
                return existing
            }
            // Source size or first-64KB SHA-256 changed: discard stale checkpoint & rotate stream_key/stream_iv
            // so an AES-256-CTR nonce is NEVER reused for different plaintext!
            deleteCheckpoint(spec.jobId)
        }

        // Generate fresh 32B stream_key and 16B stream_iv = [8B SecureRandom || 8B 0x00] (CONTRACT.md §2 & §3.1)
        val freshKeyIv = TeleportCrypto.generateStreamKeyIv()
        val freshStreamKeyB64u: String
        val freshStreamIvB64u: String
        try {
            freshStreamKeyB64u = freshKeyIv.streamKeyB64u
            freshStreamIvB64u = freshKeyIv.streamIvB64u
        } finally {
            Arrays.fill(freshKeyIv.streamKey, 0.toByte())
            Arrays.fill(freshKeyIv.streamIv, 0.toByte())
        }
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
            first64KbSha256 = resolvedFirst64KbSha256,
            streamKeyB64u = freshStreamKeyB64u,
            streamIvB64u = freshStreamIvB64u,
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
            updatedAtMs = System.currentTimeMillis(),
            maxRateKbps = spec.maxRateKbps.coerceAtLeast(0),
            clientBaseRevisionId = spec.clientBaseRevisionId.coerceAtLeast(0L)
        )
        saveEncryptedCheckpoint(initialCheckpoint)
        return initialCheckpoint
    }

    private fun computeSafFirst64KbSha256(uri: Uri): String {
        requireContentSafUri(uri)
        val pfd = appContext.contentResolver.openFileDescriptor(uri, "r")
            ?: throw IOException("Konnte SAF-Dateideskriptor für SHA-256-Prüfung nicht öffnen: $uri")
        pfd.use { descriptor ->
            FileInputStream(descriptor.fileDescriptor).use { fis ->
                val md = MessageDigest.getInstance("SHA-256")
                val buf = ByteArray(16 * 1024)
                var remaining = CHECKPOINT_FINGERPRINT_BYTES
                var totalRead = 0
                while (remaining > 0) {
                    val toRead = min(buf.size, remaining)
                    val read = fis.read(buf, 0, toRead)
                    if (read <= 0) break
                    md.update(buf, 0, read)
                    remaining -= read
                    totalRead += read
                }
                if (totalRead <= 0) {
                    throw IOException("Quelldatei ist leer oder nicht lesbar (first64KbSha256): $uri")
                }
                return TeleportCrypto.bytesToHex(md.digest())
            }
        }
    }

    private fun querySafFileSize(uri: Uri): Long {
        requireContentSafUri(uri)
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

    private fun sweepOrphanStagingFiles(targetDir: File) {
        sweepOrphanStagingFilesInDirectory(
            targetDir = targetDir,
            isActivePath = { file -> tdLibManager.isActiveUploadStagingPath(file) },
            onUnregister = { file -> tdLibManager.unregisterUploadStagingFile(file) }
        )
    }
}
