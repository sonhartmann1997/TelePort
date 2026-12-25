package com.teleport.app

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.drinkless.tdlib.TdApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.EOFException
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InterruptedIOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.ClosedByInterruptException
import java.nio.channels.ClosedChannelException
import java.nio.channels.FileChannel
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Teleport V1 – Media3 `AesCtrMultiChunkDataSource` (100% conformant with `docs/CONTRACT.md` §2, §3 & §6.1).
 *
 * Key architecture guarantees:
 * 1. **Variable Chunks, 1:1 Passthrough & Exact `dataSpec.length` Contract:**
 *    - Locates the start chunk for `dataSpec.position` strictly via binary search over the real
 *      `chunk.offset` and `chunk.size` values in `source.chunks` (never fixed 200 MB division —
 *      essential for `result.json` legacy movies and CD1/CD2 multi-part files).
 *    - Honors `dataSpec.length`: When `dataSpec.length != C.LENGTH_UNSET.toLong()`, `open()` returns
 *      strictly `minOf(dataSpec.length, totalSize - dataSpec.position)` and `read()` terminates
 *      after that exact byte count with `C.RESULT_END_OF_INPUT`.
 *    - Automatically prefers `stream_enc == "aes-256-ctr"` over `stream_enc == null` when selecting
 *      from `sources[]`. When `source.streamEnc == null`, `read()` streams raw bytes directly from
 *      `RandomAccessFile`/`FileChannel` without initializing any `Cipher`.
 *    - **0-Worker-Direkt-Kanal-Fallback:** If `POST /api/stream/request-chunk` fails because no Worker
 *      is running and the local TDLib account has direct read access to `sourceChatId` (`-100...`),
 *      `TdLibManager` resolves the file serverlessly via `GetMessage(sourceChatId, botApiMsgId.toLong() shl 20)`.
 * 2. **TDLib Sparse-File Safety, `CancelDownloadFile` & `InterruptedIOException`:**
 *    - Starts per active chunk a single sliding `DownloadFile(fileId, priority = 32, offset = localAlignedOffset, limit = windowBytes, synchronous = false)`.
 *    - **Hard Sparse-File Rule:** TDLib immediately allocates a sparse file of full chunk length (`200 MB` full of zeros).
 *      Bytes are read **exclusively** when `file.local.isDownloadingCompleted` OR the requested slice lies
 *      completely within `[file.local.downloadOffset, file.local.downloadOffset + file.local.downloadedPrefixSize)`.
 *      Recovers from `FileNotFoundException` (if Android cleared `cacheDir`) by re-requesting/re-starting the download.
 *    - Invokes `CancelDownloadFile(activeFileId, false)` before every seek outside the active window,
 *      on every chunk switch, and inside `close()`.
 *    - Catches `InterruptedException` while waiting for `UpdateFile`, calls `Thread.currentThread().interrupt()`,
 *      and throws `java.io.InterruptedIOException` so Media3 treats rapid D-Pad seeks as normal seek cancels
 *      rather than fatal `PlaybackException` errors.
 * 3. **Seamless Chunk Transition, 80% Lookahead & 2-Chunk Local Cache:**
 *    - Transitions at the end of Chunk `k` inside `read()` without interruption to Byte `0` of Chunk `k+1`;
 *      for `aes-256-ctr`, `globalByteOffset` continues seamlessly across the entire file (`128-Bit-BE-Counter`
 *      + `16-Byte-Alignment`, discarding the first `globalOffset % 16` bytes on open/seek).
 *    - Triggers asynchronous background prefetch of Chunk `k+1` at **80%** read progress in Chunk `k`
 *      via `POST /api/stream/request-chunk` -> `TdLibManager.resolveChunkByTag`.
 *    - Retains locally at most **2 chunks** (`k` and `k-1` for instant "10 sec rewind"); only `k-2` is
 *      removed after closing its `FileChannel` via `DeleteFile(oldFileId)`.
 * 4. **Zero-Alloc, 64 KB Tail-Cache, `FILE_REFERENCE_EXPIRED` & 6s Stall Watchdog:**
 *    - Reuses pre-allocated `ByteArray`/`ByteBuffer` buffers (0 byte allocations per `read()` call).
 *    - **Never** hashes or verifies `chunk.sha256` before live playback.
 *    - Caches the last 64 KB of the final chunk (MP4 `moov` at end / MKV `Cues`) in RAM.
 *    - Silently renews `FILE_REFERENCE_EXPIRED` via `GetMessage(chatId, localMsgId)`.
 *    - 6-second stall watchdog automatically re-triggers stalled downloads.
 */
/**
 * Thrown when Telegram returns `403 Forbidden` on Bot `copyMessage` because the user has not
 * yet started the 1:1 bot chat with `/start` (or blocked the bot).
 */
class BotChatNotStartedException(
    val botStartUrl: String,
    val botUsername: String,
    message: String
) : IOException(message)

/**
 * Thrown when playback cannot proceed because the device is offline or TDLib is reconnecting.
 * Signals `PlayerActivity` to wait for connectivity instead of blacklisting backup sources.
 */
class NetworkOfflineException(
    message: String,
    cause: Throwable? = null
) : IOException(message, cause)

/**
 * Thrown when `/api/stream/request-chunk` returns HTTP `410` or `CHUNK_SOURCE_MISSING`.
 * Treated immediately as a permanent error (0 retries) so backup sources can be tried without delay.
 */
class ChunkSourceMissingException(
    message: String,
    cause: Throwable? = null
) : IOException(message, cause)

@UnstableApi
class AesCtrMultiChunkDataSource(
    private val tdLibManager: TdLibManager,
    private val authClient: TeleportAuthClient,
    sourcesList: List<StreamSourceManifest>,
    preferredSourceId: String? = null,
    private val slidingWindowBytes: Long = DEFAULT_SLIDING_WINDOW_BYTES,
    private val customChunkRequester: ChunkBridgeRequester? = null
) : BaseDataSource(/* isNetwork = */ true) {

    constructor(
        tdLibManager: TdLibManager,
        authClient: TeleportAuthClient,
        singleSource: StreamSourceManifest,
        slidingWindowBytes: Long = DEFAULT_SLIDING_WINDOW_BYTES,
        customChunkRequester: ChunkBridgeRequester? = null
    ) : this(
        tdLibManager = tdLibManager,
        authClient = authClient,
        sourcesList = listOf(singleSource),
        preferredSourceId = singleSource.sourceId,
        slidingWindowBytes = slidingWindowBytes,
        customChunkRequester = customChunkRequester
    )

    companion object {
        const val STREAM_ENC_AES_256_CTR = "aes-256-ctr"
        const val DELIVERY_MODE_BOT_BRIDGE = "bot_bridge"

        const val DEFAULT_SLIDING_WINDOW_BYTES: Long = 16L * 1024L * 1024L // 16 MB sliding window
        const val PREFETCH_INITIAL_WINDOW_BYTES: Long = 8L * 1024L * 1024L // 8 MB lookahead warmup
        const val IO_SCRATCH_BUFFER_BYTES: Int = 64 * 1024 // 64 KB reusable zero-alloc read buffer
        const val FINAL_CHUNK_TAIL_CACHE_MAX_BYTES: Int = 64 * 1024 // 64 KB RAM cache for MP4 moov / MKV Cues
        const val STALL_WATCHDOG_TIMEOUT_MS: Long = 6_000L // 6-second stall watchdog
        const val MAX_OFFLINE_WAIT_MS: Long = 45_000L // wait up to 45s for network reconnect before failing
        const val UPDATE_WAIT_POLL_SLICE_MS: Long = 250L
        const val MAX_STALL_RETRIES_PER_READ: Int = 5
        const val LOOKAHEAD_TRIGGER_NUMERATOR: Long = 70L
        const val LOOKAHEAD_TRIGGER_DENOMINATOR: Long = 100L
        const val MAX_LOCAL_CACHED_CHUNKS: Int = 2 // strictly k and k-1; k-2 is evicted via DeleteFile(oldFileId)
        const val SMALL_PROBE_TAIL_MIN_LIMIT_BYTES: Long = 256L * 1024L // 256 KB tight limit for MP4 moov tail probes
        const val SMALL_PROBE_OVERHEAD_BYTES: Long = 64L * 1024L

        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val TG_URI_REGEX = Regex("^tg://(-?\\d+)/(\\d+)$")

        internal fun isFileReferenceExpiredErrorMessage(message: String?): Boolean {
            val upper = message?.uppercase(Locale.ROOT).orEmpty()
            return upper.contains("FILE_REFERENCE") ||
                upper.contains("FILE REFERENCE") ||
                upper.contains("FILE_ID_INVALID") ||
                (upper.contains("FILE") && upper.contains("EXPIRED"))
        }

        fun findVerifiedOfflineChunkFile(
            noBackupFilesDir: File?,
            sourceId: String,
            spec: StreamChunkSpec
        ): File? {
            if (noBackupFilesDir == null) return null
            val candidate = try {
                OfflineVaultManager.resolveEncryptedChunkFile(
                    noBackupFilesDir = noBackupFilesDir,
                    sourceId = sourceId,
                    chunkIndex = spec.index
                )
            } catch (_e: Exception) {
                return null
            }
            if (!candidate.isFile || candidate.length() != spec.size) return null
            val expectedSha = spec.sha256
            if (!expectedSha.isNullOrBlank()) {
                val ok = OfflineVaultManager.verifyEncryptedChunkSha256(
                    file = candidate,
                    expectedSha256Hex = expectedSha,
                    deleteOnMismatch = true
                )
                if (!ok) return null
            }
            return candidate
        }

        fun buildRequestChunkPayloadJson(
            sourceId: String,
            chunkIndex: Int,
            sourceChatId: String,
            sourceMessageId: Long,
            targetChatId: String,
            forceRedeliver: Boolean = false,
            excludeBotUsername: String? = null
        ): JSONObject = JSONObject().apply {
            put("source_id", sourceId)
            put("chunk_index", chunkIndex)
            put("source_chat_id", sourceChatId)
            put("source_message_id", sourceMessageId)
            put("target_chat_id", targetChatId)
            if (forceRedeliver) {
                put("force_redeliver", true)
            }
            val cleanExclude = excludeBotUsername.orEmpty().trim().removePrefix("@")
            if (cleanExclude.isNotEmpty()) {
                put("exclude_bot_username", cleanExclude)
            }
        }

        /**
         * Computes the `limit` passed to `TdApi.DownloadFile(fileId, priority, offset = localAlignedOffset, limit = ...)`:
         * - Always starts at the exact chunk-relative `localAlignedOffset` (never Byte 0 when seeking to EOF!).
         * - For bounded small probes (e.g. MP4 `moov` or MKV `Cues` at the tail of a 200-MB chunk),
         *   keeps `limit` tight (`max(requestedLength + 64 KB, 256 KB)`) clamped to `remainingInChunk`
         *   so TDLib fetches the tail immediately without pulling a 16-MB/200-MB window.
         */
        fun computeDownloadWindowLimit(
            localAlignedOffset: Long,
            chunkSize: Long,
            requestedLength: Long,
            slidingWindowBytes: Long = DEFAULT_SLIDING_WINDOW_BYTES
        ): Long {
            val clampedOffset = localAlignedOffset.coerceIn(0L, maxOf(0L, chunkSize))
            val remainingInChunk = maxOf(0L, chunkSize - clampedOffset)
            if (remainingInChunk == 0L) return 0L
            val maxWindow = minOf(slidingWindowBytes.coerceAtLeast(1L), remainingInChunk)
            if (requestedLength > 0L && requestedLength < maxWindow) {
                val tightProbeLimit = maxOf(
                    requestedLength + SMALL_PROBE_OVERHEAD_BYTES,
                    SMALL_PROBE_TAIL_MIN_LIMIT_BYTES
                )
                return minOf(tightProbeLimit, maxWindow)
            }
            return maxWindow
        }

        /**
         * Canonical Crypted-Mirror Preference (`docs/CONTRACT.md` §2 & Step 3.4 Rule 1):
         * Selects `stream_enc == "aes-256-ctr"` preferentially before `stream_enc == null`
         * (`result.json` legacy passthrough sources).
         */
        fun selectPreferredSource(
            sources: List<StreamSourceManifest>,
            preferredSourceId: String? = null
        ): StreamSourceManifest {
            require(sources.isNotEmpty()) { "sources[] darf nicht leer sein." }
            if (!preferredSourceId.isNullOrBlank()) {
                sources.firstOrNull { it.sourceId == preferredSourceId }?.let { return it }
            }
            // Prefer encrypted mirror ("aes-256-ctr") over unencrypted passthrough (null)
            return sources.firstOrNull { it.isAes256Ctr }
                ?: sources.first()
        }

        /**
         * Parses a canonical `tg://<chat_id>/<bot_api_message_id>` chunk URI (`docs/CONTRACT.md` §2).
         */
        fun parseTelegramChunkUri(uri: String): Pair<Long, Long> {
            val clean = uri.trim()
            val match = TG_URI_REGEX.matchEntire(clean)
                ?: throw IllegalArgumentException("Ungültige Chunk-URI (erwartet tg://<chat_id>/<msg_id>): $uri")
            val chatId = match.groupValues[1].toLongOrNull()
                ?: throw IllegalArgumentException("Ungültige chat_id in Chunk-URI: $uri")
            val botApiMsgId = match.groupValues[2].toLongOrNull()
                ?: throw IllegalArgumentException("Ungültige bot_api_message_id in Chunk-URI: $uri")
            require(botApiMsgId > 0L) { "bot_api_message_id muss > 0 sein: $uri" }
            return Pair(chatId, botApiMsgId)
        }

        /**
         * Parses the decrypted `media_sources` JSON payload (`docs/CONTRACT.md` §2) into a list of
         * `StreamSourceManifest` objects.
         */
        fun parseSourcesManifestJson(jsonString: String): List<StreamSourceManifest> {
            val root = JSONObject(jsonString)
            val arr = root.optJSONArray("sources") ?: JSONArray()
            val result = ArrayList<StreamSourceManifest>(arr.length())
            for (i in 0 until arr.length()) {
                val srcObj = arr.optJSONObject(i) ?: continue
                result.add(parseSingleSourceObject(srcObj))
            }
            require(result.isNotEmpty()) { "Keine gültigen Einträge in sources[] gefunden." }
            return result
        }

        fun parseSingleSourceObject(srcObj: JSONObject): StreamSourceManifest {
            val sourceId = srcObj.optString("source_id", "").trim()
            require(sourceId.isNotEmpty()) { "source_id fehlt im Source-Manifest." }

            val rawEnc = if (srcObj.isNull("stream_enc")) null else srcObj.optString("stream_enc", "").trim().ifEmpty { null }
            val streamEnc = when (rawEnc?.lowercase(Locale.ROOT)) {
                null, "", "null", "none" -> null
                STREAM_ENC_AES_256_CTR -> STREAM_ENC_AES_256_CTR
                else -> throw IllegalArgumentException("Nicht unterstütztes stream_enc: $rawEnc")
            }

            var streamKey: ByteArray? = null
            var streamIv: ByteArray? = null
            try {
                if (streamEnc == STREAM_ENC_AES_256_CTR) {
                    val keyB64u = srcObj.optString("stream_key", "").trim()
                    val ivB64u = srcObj.optString("stream_iv", "").trim()
                    require(keyB64u.isNotEmpty() && ivB64u.isNotEmpty()) {
                        "stream_key und stream_iv sind Pflichtfelder für stream_enc == 'aes-256-ctr'."
                    }
                    streamKey = TeleportCrypto.decodeBase64Url(keyB64u)
                    streamIv = TeleportCrypto.decodeBase64Url(ivB64u)
                    require(streamKey.size == TeleportCrypto.KEY_BYTES_256) {
                        "stream_key muss exakt 32 Bytes lang sein (ist ${streamKey.size})."
                    }
                    require(streamIv.size == TeleportCrypto.CTR_BLOCK_BYTES) {
                        "stream_iv muss exakt 16 Bytes lang sein (ist ${streamIv.size})."
                    }
                }

                val chunksArr = srcObj.optJSONArray("chunks")
                    ?: throw IllegalArgumentException("chunks[] fehlt in source_id=$sourceId")
                require(chunksArr.length() in 1..4096) {
                    "chunks[] muss zwischen 1 und 4096 Einträge enthalten (source_id=$sourceId)."
                }

                val rawChunks = ArrayList<StreamChunkSpec>(chunksArr.length())
                for (cIdx in 0 until chunksArr.length()) {
                    val cObj = chunksArr.getJSONObject(cIdx)
                    val uri = cObj.optString("uri", "").trim()
                    val (chatId, botApiMsgId) = parseTelegramChunkUri(uri)
                    val size = cObj.getLong("size")
                    val offset = cObj.getLong("offset")
                    val sha256 = if (cObj.isNull("sha256")) null else cObj.optString("sha256", "").trim().ifEmpty { null }
                    require(size > 0L && offset >= 0L) {
                        "Ungültige Chunk-Grenzen (offset=$offset, size=$size) in $uri"
                    }
                    rawChunks.add(
                        StreamChunkSpec(
                            index = cIdx,
                            uri = uri,
                            sourceChatId = chatId,
                            botApiMessageId = botApiMsgId,
                            offset = offset,
                            size = size,
                            sha256 = sha256
                        )
                    )
                }

                // Ensure chunks are strictly ordered by real offset and normalize indices
                val sortedChunks = rawChunks.sortedBy { it.offset }.mapIndexed { idx, chunk ->
                    chunk.copy(index = idx)
                }
                var expectedOffset = 0L
                for (chunk in sortedChunks) {
                    require(chunk.offset == expectedOffset) {
                        "Nicht-kontinuierlicher Chunk-Offset bei Index ${chunk.index}: erwartet $expectedOffset, gefunden ${chunk.offset}"
                    }
                    require(chunk.size <= Long.MAX_VALUE - expectedOffset) {
                        "Chunk-Größe überschreitet 64-Bit-Offset-Grenze bei Index ${chunk.index}"
                    }
                    expectedOffset += chunk.size
                }

                val declaredTotalSize = srcObj.optLong("total_size", expectedOffset)
                val totalSize = if (declaredTotalSize > 0L) declaredTotalSize else expectedOffset
                require(totalSize == expectedOffset) {
                    "total_size ($totalSize) stimmt nicht mit der Summe der Chunk-Größen ($expectedOffset) überein."
                }

                val langsArr = srcObj.optJSONArray("languages")
                val languages = ArrayList<String>()
                if (langsArr != null) {
                    for (l in 0 until langsArr.length()) {
                        val lang = langsArr.optString(l, "").trim()
                        if (lang.isNotEmpty()) languages.add(lang)
                    }
                }

                return StreamSourceManifest(
                    sourceId = sourceId,
                    zone = srcObj.optString("zone", "eu-central"),
                    accountSlot = srcObj.optInt("account_slot", 1),
                    deliveryMode = srcObj.optString("delivery_mode", DELIVERY_MODE_BOT_BRIDGE),
                    resolution = srcObj.optString("resolution", ""),
                    hdr = srcObj.optString("hdr", ""),
                    codec = srcObj.optString("codec", ""),
                    languages = languages,
                    dcId = srcObj.optInt("dc_id", 2),
                    targetReplicas = srcObj.optInt("target_replicas", 3).coerceIn(1, 5),
                    streamEnc = streamEnc,
                    streamKey = streamKey,
                    streamIv = streamIv,
                    origMimeType = srcObj.optString("orig_mime_type", "video/mp4"),
                    totalSize = totalSize,
                    chunks = sortedChunks
                )
            } catch (err: Throwable) {
                streamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
                streamIv?.let { java.util.Arrays.fill(it, 0.toByte()) }
                throw err
            }
        }

        /**
         * Binary search over real `chunk.offset` and `chunk.size` values in `chunks`
         * (never fixed 200 MB division — works for arbitrary variable chunk sizes in `result.json`).
         */
        fun findChunkIndexByGlobalOffset(chunks: List<StreamChunkSpec>, globalOffset: Long): Int {
            var low = 0
            var high = chunks.size - 1
            while (low <= high) {
                val mid = (low + high) ushr 1
                val chunk = chunks[mid]
                val chunkStart = chunk.offset
                val chunkEndExclusive = chunkStart + chunk.size
                when {
                    globalOffset < chunkStart -> high = mid - 1
                    globalOffset >= chunkEndExclusive -> low = mid + 1
                    else -> return mid
                }
            }
            throw IndexOutOfBoundsException("Kein Chunk für globalOffset=$globalOffset gefunden.")
        }

        /**
         * Hard Sparse-File Rule (`docs/CONTRACT.md` & Step 3.4 Rule 2):
         * TDLib creates a 200 MB sparse file filled with 0x00 immediately upon starting `DownloadFile`.
         * Reading is permitted ONLY when `file.local.isDownloadingCompleted` is true OR the entire
         * requested range `[localOffset, localOffset + length)` lies within
         * `[file.local.downloadOffset, file.local.downloadOffset + file.local.downloadedPrefixSize)`.
         */
        fun computeAvailableContiguousBytes(
            tdFile: TdApi.File?,
            localOffset: Long,
            chunkSize: Long
        ): Long {
            if (tdFile == null || localOffset < 0L || localOffset >= chunkSize) return 0L
            val local = tdFile.local ?: return 0L
            val path = local.path
            if (path.isNullOrBlank()) return 0L

            if (local.isDownloadingCompleted) {
                return maxOf(0L, chunkSize - localOffset)
            }

            val dlStart = local.downloadOffset
            val dlEndExclusive = dlStart + local.downloadedPrefixSize
            if (localOffset < dlStart || localOffset >= dlEndExclusive) {
                return 0L
            }
            return minOf(chunkSize, dlEndExclusive) - localOffset
        }

        /**
         * Verifies the mandatory Golden Test Vector from `docs/CONTRACT.md` §3.2
         * (odd offset `200 MB + 7 Bytes = 209715207`).
         */
        fun verifyGoldenTestVector(): Boolean {
            val globalOffset = 209_715_207L
            val key = TeleportCrypto.hexToBytes("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4")
            val iv = TeleportCrypto.hexToBytes("6bc1bee22e409f96e93d7e1172cb172a")
            val ciphertext = TeleportCrypto.hexToBytes("6843071f2e72e3d5c9")
            val expectedPlaintext = "TELEPORT1".toByteArray(Charsets.US_ASCII)

            val seek = TeleportCrypto.computeCtrSeekParams(iv, globalOffset)
            if (seek.blockIndex != 13_107_200L || seek.intraBlockSkip != 7) return false
            if (TeleportCrypto.bytesToHex(seek.counterBlock) != "6bc1bee22e409f96e93d7e117393172a") return false

            val cipher = newAesCtrCipher()
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(seek.counterBlock))
            val skipIn = ByteArray(seek.intraBlockSkip)
            val skipOut = ByteArray(seek.intraBlockSkip)
            cipher.update(skipIn, 0, seek.intraBlockSkip, skipOut, 0)
            val decrypted = ByteArray(ciphertext.size)
            val produced = cipher.update(ciphertext, 0, ciphertext.size, decrypted, 0)
            if (produced != expectedPlaintext.size) return false
            return decrypted.contentEquals(expectedPlaintext)
        }

        private fun newAesCtrCipher(): Cipher {
            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            val cipher = if (prov != null) {
                Cipher.getInstance("AES/CTR/NoPadding", prov)
            } else {
                Cipher.getInstance("AES/CTR/NoPadding")
            }
            check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for AES/CTR/NoPadding" }
            return cipher
        }
    }

    /**
     * Represents a single chunk inside `source.chunks[]` (`docs/CONTRACT.md` §2).
     * Note: `sha256` is strictly metadata for offline scrubbing and is NEVER checked before or during live streaming.
     */
    data class StreamChunkSpec(
        val index: Int,
        val uri: String,
        val sourceChatId: Long,
        val botApiMessageId: Long,
        val offset: Long,
        val size: Long,
        val sha256: String? = null
    ) {
        val endOffsetExclusive: Long get() = offset + size
        val isSupergroupOrChannel: Boolean
            get() = sourceChatId < 0L && sourceChatId.toString().startsWith("-100")
    }

    /**
     * Represents a single source inside `sources[]` (`docs/CONTRACT.md` §2).
     */
    class StreamSourceManifest(
        val sourceId: String,
        val zone: String = "eu-central",
        val accountSlot: Int = 1,
        val deliveryMode: String = DELIVERY_MODE_BOT_BRIDGE,
        val resolution: String = "",
        val hdr: String = "",
        val codec: String = "",
        val languages: List<String> = emptyList(),
        val dcId: Int = 2,
        val targetReplicas: Int = 3,
        val streamEnc: String? = STREAM_ENC_AES_256_CTR,
        val streamKey: ByteArray? = null,
        val streamIv: ByteArray? = null,
        val origMimeType: String = "video/mp4",
        val totalSize: Long,
        val chunks: List<StreamChunkSpec>
    ) {
        val isAes256Ctr: Boolean get() = streamEnc == STREAM_ENC_AES_256_CTR
        val isPassthrough: Boolean get() = streamEnc == null

        override fun toString(): String =
            "StreamSourceManifest[sourceId=$sourceId, enc=$streamEnc, chunks=${chunks.size}, totalSize=$totalSize, key=REDACTED]"
    }

    /**
     * Response from `POST /api/stream/request-chunk` (`docs/CONTRACT.md` §6.1.1).
     */
    data class ChunkDeliveryTicket(
        val correlationTag: String,
        val botUsername: String?,
        val reused: Boolean = false
    )

    /**
     * Pluggable interface for `POST /api/stream/request-chunk` so tests or custom callers can intercept.
     */
    fun interface ChunkBridgeRequester {
        @Throws(IOException::class)
        fun requestChunk(source: StreamSourceManifest, chunk: StreamChunkSpec): ChunkDeliveryTicket
    }

    /**
     * Media3 `DataSource.Factory` creating `AesCtrMultiChunkDataSource` instances for ExoPlayer.
     */
    class Factory(
        private val tdLibManager: TdLibManager,
        private val authClient: TeleportAuthClient,
        private val sourcesList: List<StreamSourceManifest>,
        private val preferredSourceId: String? = null,
        private val slidingWindowBytes: Long = DEFAULT_SLIDING_WINDOW_BYTES,
        private val customChunkRequester: ChunkBridgeRequester? = null
    ) : DataSource.Factory {
        private val createdInstances = ConcurrentHashMap.newKeySet<AesCtrMultiChunkDataSource>()

        override fun createDataSource(): DataSource {
            return AesCtrMultiChunkDataSource(
                tdLibManager = tdLibManager,
                authClient = authClient,
                sourcesList = sourcesList,
                preferredSourceId = preferredSourceId,
                slidingWindowBytes = slidingWindowBytes,
                customChunkRequester = customChunkRequester
            ).also { createdInstances.add(it) }
        }

        fun releaseAll() {
            val snapshot = createdInstances.toList()
            createdInstances.clear()
            for (ds in snapshot) {
                try {
                    ds.release()
                } catch (_e: Exception) {
                }
            }
        }
    }

    /**
     * Internal holder for a resolved TDLib chunk and its active sliding download window + `FileChannel`.
     */
    private class ActiveChunkHandle(
        val spec: StreamChunkSpec,
        @Volatile var resolved: TdLibManager.ResolvedChunkMessage,
        @Volatile var tdFile: TdApi.File,
        @Volatile var unregisterListener: (() -> Unit)? = null
    ) {
        val fileUpdateMonitor = Object()

        @Volatile
        var randomAccessFile: RandomAccessFile? = null

        @Volatile
        var fileChannel: FileChannel? = null

        @Volatile
        var openedFilePath: String? = null

        @Volatile
        var activeWindowOffset: Long = -1L

        @Volatile
        var activeWindowLimit: Long = 0L

        @Volatile
        var activeDownloadPriority: Int = 0

        @Volatile
        var isDownloadActive: Boolean = false

        @Volatile
        var lastProgressAtMs: Long = System.currentTimeMillis()

        @Volatile
        var lastObservedPrefixBytes: Long = tdFile.local?.downloadedPrefixSize ?: 0L

        val lookaheadTriggered = AtomicBoolean(false)

        fun updateFromTdFile(updated: TdApi.File) {
            synchronized(fileUpdateMonitor) {
                val prevPrefix = lastObservedPrefixBytes
                val prevOffset = tdFile.local?.downloadOffset ?: 0L
                val newPrefix = updated.local?.downloadedPrefixSize ?: 0L
                val newOffset = updated.local?.downloadOffset ?: 0L
                if (newOffset != prevOffset) {
                    lastObservedPrefixBytes = newPrefix
                    lastProgressAtMs = System.currentTimeMillis()
                } else if (updated.local?.isDownloadingCompleted == true || newPrefix > prevPrefix) {
                    lastProgressAtMs = System.currentTimeMillis()
                    lastObservedPrefixBytes = newPrefix
                } else if (newPrefix < prevPrefix) {
                    // Sync down after cancel/reset without resetting Stall Watchdog timer
                    lastObservedPrefixBytes = newPrefix
                }
                tdFile = updated
                fileUpdateMonitor.notifyAll()
            }
        }

        fun closeChannelQuietly() {
            try {
                fileChannel?.close()
            } catch (_e: Exception) {
            } finally {
                fileChannel = null
            }
            try {
                randomAccessFile?.close()
            } catch (_e: Exception) {
            } finally {
                randomAccessFile = null
                openedFilePath = null
            }
        }
    }

    // Selected source (automatically prefers stream_enc == "aes-256-ctr" over stream_enc == null)
    val selectedSource: StreamSourceManifest = selectPreferredSource(sourcesList, preferredSourceId)

    // Pre-allocated zero-allocation buffers reused across all read() calls
    private val ioScratchArray = ByteArray(IO_SCRATCH_BUFFER_BYTES)
    private val ioScratchByteBuffer: ByteBuffer = ByteBuffer.wrap(ioScratchArray)
    private val cipherOutScratchArray = ByteArray(IO_SCRATCH_BUFFER_BYTES)
    private val ctrSkipZeroBytes = ByteArray(TeleportCrypto.CTR_BLOCK_BYTES)
    private val ctrSkipOutBytes = ByteArray(TeleportCrypto.CTR_BLOCK_BYTES)

    // Last 64 KB Tail-Cache in RAM for the final chunk (MP4 moov at end / MKV Cues)
    private val finalChunkSpec: StreamChunkSpec = selectedSource.chunks.last()
    private val tailCacheCapacity: Int = minOf(FINAL_CHUNK_TAIL_CACHE_MAX_BYTES.toLong(), finalChunkSpec.size).toInt()
    private val finalChunkTailStartGlobalOffset: Long = selectedSource.totalSize - tailCacheCapacity.toLong()
    private val finalChunkTailCache = ByteArray(tailCacheCapacity)

    @Volatile
    private var isFinalChunkTailCached: Boolean = false

    // Local chunk handles & 2-chunk LRU cache (k and k-1 kept; k-2 deleted via DeleteFile)
    private val chunkHandles = ConcurrentHashMap<Int, ActiveChunkHandle>()
    private val chunkCacheOrderLock = Any()
    private val closeLock = Any()
    private val cipherLock = Any()
    private val tailCacheLock = Any()
    private val localCachedChunkIndices = LinkedHashSet<Int>()
    private val prefetchJobs = ConcurrentHashMap<Int, Job>()
    private val prefetchScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val isReleased = AtomicBoolean(false)
    private val unregisterNetworkRestoredListener: () -> Unit =
        tdLibManager.registerNetworkRestoredListener {
            val now = System.currentTimeMillis()
            for ((_, handle) in chunkHandles) {
                synchronized(handle.fileUpdateMonitor) {
                    handle.lastProgressAtMs = now
                    handle.fileUpdateMonitor.notifyAll()
                }
            }
        }

    @Volatile
    private var boundDeliveryBotUsername: String = tdLibManager.getCachedBotUsername()

    @Volatile
    private var lastActiveBotUsername: String? = tdLibManager.getCachedBotUsername().trim().ifEmpty { null }

    @Volatile
    private var boundDeliveryBotChatId: Long = tdLibManager.getCachedBotChatId()

    private fun invalidateCachedChunkHandlesOnBotSwitch(
        nextBotUsername: String?,
        nextBotChatId: Long = 0L
    ): Boolean {
        val cleanNext = nextBotUsername.orEmpty().trim().removePrefix("@").lowercase(Locale.ROOT)
        val prevUser = boundDeliveryBotUsername
        val prevChatId = boundDeliveryBotChatId
        val usernameChanged = cleanNext.isNotEmpty() && prevUser.isNotEmpty() && prevUser != cleanNext
        val chatIdChanged = nextBotChatId != 0L && prevChatId != 0L && prevChatId != nextBotChatId

        if (cleanNext.isNotEmpty()) boundDeliveryBotUsername = cleanNext
        if (nextBotChatId != 0L) boundDeliveryBotChatId = nextBotChatId

        if (!usernameChanged && !chatIdChanged) return false

        val keys = chunkHandles.keys.toList()
        for (idx in keys) {
            val h = chunkHandles[idx] ?: continue
            // Only evict bot-bridge handles (direct channel fallback uses negative supergroup chatId)
            if (h.resolved.chatId > 0L || h.resolved.correlationTag.startsWith("tp:")) {
                chunkHandles.remove(idx)?.let { removed ->
                    removed.unregisterListener?.invoke()
                    removed.closeChannelQuietly()
                }
            }
        }
        synchronized(chunkCacheOrderLock) {
            localCachedChunkIndices.clear()
        }
        return true
    }

    // Reusable AES/CTR/NoPadding Cipher instance (null when selectedSource.streamEnc == null)
    private val activeStreamKey: ByteArray? = if (selectedSource.isAes256Ctr) {
        requireNotNull(selectedSource.streamKey).copyOf()
    } else {
        null
    }
    private val activeStreamIv: ByteArray? = if (selectedSource.isAes256Ctr) {
        requireNotNull(selectedSource.streamIv).copyOf()
    } else {
        null
    }
    private val aesCtrCipher: Cipher? = if (selectedSource.isAes256Ctr) {
        newAesCtrCipher()
    } else {
        null
    }
    private val aesSecretKeySpec: SecretKeySpec? = if (selectedSource.isAes256Ctr) {
        SecretKeySpec(requireNotNull(activeStreamKey), "AES")
    } else {
        null
    }

    @Volatile
    private var currentDataSpec: DataSpec? = null

    @Volatile
    private var currentUri: Uri? = null

    private val isOpened = AtomicBoolean(false)

    @Volatile
    private var currentGlobalPosition: Long = 0L

    @Volatile
    private var cipherGlobalPosition: Long = -1L

    @Volatile
    private var bytesRemaining: Long = 0L

    @Volatile
    private var currentRequestedSpanLength: Long = C.LENGTH_UNSET.toLong()

    @Volatile
    private var activeChunkIndex: Int = -1

    private val finalChunkPrefetchTriggered = AtomicBoolean(false)

    // =========================================================================
    // 1. Media3 `open(dataSpec)` – Exact `dataSpec.length` & Binary Search Chunk Lookup
    // =========================================================================

    @Throws(DataSourceException::class)
    override fun open(dataSpec: DataSpec): Long {
        checkNotInterrupted()
        transferInitializing(dataSpec)

        val totalSize = selectedSource.totalSize
        val startPosition = dataSpec.position
        if (startPosition < 0L || startPosition > totalSize) {
            throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        }

        currentDataSpec = dataSpec
        currentUri = dataSpec.uri
        currentGlobalPosition = startPosition

        val availableFromPosition = maxOf(0L, totalSize - startPosition)
        currentRequestedSpanLength = if (dataSpec.length != C.LENGTH_UNSET.toLong()) {
            require(dataSpec.length >= 0L) { "Negative dataSpec.length: ${dataSpec.length}" }
            minOf(dataSpec.length, availableFromPosition)
        } else {
            C.LENGTH_UNSET.toLong()
        }
        bytesRemaining = if (currentRequestedSpanLength != C.LENGTH_UNSET.toLong()) {
            currentRequestedSpanLength
        } else {
            availableFromPosition
        }

        if (bytesRemaining == 0L) {
            isOpened.set(true)
            transferStarted(dataSpec)
            return 0L
        }

        if (isFinalChunkTailCached && startPosition >= finalChunkTailStartGlobalOffset) {
            isOpened.set(true)
            transferStarted(dataSpec)
            return bytesRemaining
        }

        try {
            // Find the start chunk strictly via binary search over real chunk.offset & chunk.size
            val targetChunkIndex = findChunkIndexByGlobalOffset(selectedSource.chunks, startPosition)
            val targetChunk = selectedSource.chunks[targetChunkIndex]
            val localOffsetInChunk = startPosition - targetChunk.offset

            // If we already had a different active chunk or a non-contiguous seek in the current chunk,
            // cancel the previous sliding download before positioning the new window.
            prepareChunkAndSlidingWindowForSeek(
                targetChunkIndex = targetChunkIndex,
                localOffsetInChunk = localOffsetInChunk,
                globalPosition = startPosition
            )

            // On-Demand Play-Start: Bei Multi-Chunk-Dateien neben Chunk 0 nur den letzten Chunk N-1
            // (für MP4-moov / MKV-Cues) im Hintergrund zustellen – niemals alle Chunks auf einmal!
            if (targetChunkIndex == 0 && selectedSource.chunks.size > 1) {
                maybePrefetchFinalChunkForContainerIndex()
            }

            isOpened.set(true)
            transferStarted(dataSpec)
            return bytesRemaining
        } catch (interrupted: InterruptedIOException) {
            throw DataSourceException(interrupted, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        } catch (e: DataSourceException) {
            throw e
        } catch (e: IOException) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
        } catch (e: Exception) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        }
    }

    // =========================================================================
    // 2. Media3 `read(buffer, offset, length)` – Zero-Alloc, Seamless k -> k+1 & Passthrough/CTR
    // =========================================================================

    @Throws(DataSourceException::class)
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (bytesRemaining == 0L) return C.RESULT_END_OF_INPUT

        try {
            checkNotInterrupted()

            val maxToRead = minOf(
                length.toLong(),
                bytesRemaining,
                IO_SCRATCH_BUFFER_BYTES.toLong()
            ).toInt()
            if (maxToRead <= 0) return C.RESULT_END_OF_INPUT

            // Fast path: Serve directly from 64 KB Final-Chunk Tail-Cache in RAM if already populated
            if (isFinalChunkTailCached &&
                currentGlobalPosition >= finalChunkTailStartGlobalOffset &&
                currentGlobalPosition < selectedSource.totalSize
            ) {
                var copiedFromTailCache = 0
                synchronized(tailCacheLock) {
                    if (isFinalChunkTailCached && !isReleased.get()) {
                        val cacheOffset = (currentGlobalPosition - finalChunkTailStartGlobalOffset).toInt()
                        val cacheAvailable = minOf(maxToRead, tailCacheCapacity - cacheOffset)
                        if (cacheAvailable > 0) {
                            System.arraycopy(finalChunkTailCache, cacheOffset, buffer, offset, cacheAvailable)
                            copiedFromTailCache = cacheAvailable
                        }
                    }
                }
                if (copiedFromTailCache > 0) {
                    currentGlobalPosition += copiedFromTailCache.toLong()
                    bytesRemaining -= copiedFromTailCache.toLong()
                    // Keep cipher state invalidated if we bypassed it via RAM tail cache
                    cipherGlobalPosition = -1L
                    bytesTransferred(copiedFromTailCache)
                    return copiedFromTailCache
                }
            }

            // Locate or seamlessly advance from end of Chunk k to Byte 0 of Chunk k+1 inside read()
            var chunkSpec = if (activeChunkIndex in selectedSource.chunks.indices) {
                selectedSource.chunks[activeChunkIndex]
            } else {
                val idx = findChunkIndexByGlobalOffset(selectedSource.chunks, currentGlobalPosition)
                activeChunkIndex = idx
                selectedSource.chunks[idx]
            }

            if (currentGlobalPosition >= chunkSpec.endOffsetExclusive) {
                // Seamless transition from end of Chunk k to Byte 0 of Chunk k+1 inside read()!
                val nextChunkIdx = chunkSpec.index + 1
                if (nextChunkIdx >= selectedSource.chunks.size) {
                    bytesRemaining = 0L
                    return C.RESULT_END_OF_INPUT
                }
                transitionToNextChunkSeamless(nextChunkIdx)
                chunkSpec = selectedSource.chunks[nextChunkIdx]
            } else if (currentGlobalPosition < chunkSpec.offset) {
                val idx = findChunkIndexByGlobalOffset(selectedSource.chunks, currentGlobalPosition)
                prepareChunkAndSlidingWindowForSeek(
                    targetChunkIndex = idx,
                    localOffsetInChunk = currentGlobalPosition - selectedSource.chunks[idx].offset,
                    globalPosition = currentGlobalPosition
                )
                chunkSpec = selectedSource.chunks[idx]
            }

            val localOffset = currentGlobalPosition - chunkSpec.offset
            val remainingInChunk = chunkSpec.size - localOffset
            val bytesToReadFromChunk = minOf(maxToRead.toLong(), remainingInChunk).toInt()

            var rawBytesRead = tryReadOfflineOrLanChunkBytes(
                chunkSpec = chunkSpec,
                localOffset = localOffset,
                maxByteCount = bytesToReadFromChunk
            )
            var handle: ActiveChunkHandle? = null
            if (rawBytesRead <= 0) {
                val tdHandle = ensureChunkResolvedAndRegistered(chunkSpec.index)
                handle = tdHandle

                // Trigger 80% lookahead prefetch for Chunk k+1 as soon as read progress in Chunk k reaches 80%
                maybeTrigger80PercentLookahead(chunkSpec, localOffset + bytesToReadFromChunk.toLong(), tdHandle)

                // Read raw bytes from TDLib sparse file strictly after verifying [downloadOffset, downloadOffset + downloadedPrefixSize)
                rawBytesRead = readVerifiedSparseFileBytes(
                    handle = tdHandle,
                    localOffset = localOffset,
                    maxByteCount = bytesToReadFromChunk
                )
            }
            if (rawBytesRead <= 0) {
                return C.RESULT_END_OF_INPUT
            }

            // Explicit 1:1 Passthrough branch vs. AES-256-CTR branch
            if (selectedSource.isPassthrough) {
                // Passthrough (stream_enc == null, e.g., result.json legacy movies):
                // Copy bytes directly without any Cipher initialization!
                System.arraycopy(ioScratchArray, 0, buffer, offset, rawBytesRead)
            } else {
                // AES-256-CTR (stream_enc == "aes-256-ctr"):
                // Ensure cipher is positioned at exact currentGlobalPosition (128-bit BE counter + 16-byte alignment)
                synchronized(cipherLock) {
                    checkNotInterrupted()
                    ensureCtrCipherAlignedAt(currentGlobalPosition)
                    val cipher = requireNotNull(aesCtrCipher)
                    val produced = cipher.update(ioScratchArray, 0, rawBytesRead, cipherOutScratchArray, 0)
                    if (produced > 0) {
                        System.arraycopy(cipherOutScratchArray, 0, buffer, offset, produced)
                    }
                    cipherGlobalPosition = currentGlobalPosition + rawBytesRead.toLong()
                }
            }

            // Populate 64 KB Final-Chunk Tail-Cache in RAM when reading the end of the final chunk
            if (handle != null) {
                maybePopulateFinalChunkTailCache(
                    handle = handle,
                    chunkSpec = chunkSpec,
                    readGlobalStart = currentGlobalPosition,
                    decryptedBuffer = buffer,
                    decryptedOffset = offset,
                    decryptedLength = rawBytesRead
                )
            }

            currentGlobalPosition += rawBytesRead.toLong()
            bytesRemaining -= rawBytesRead.toLong()
            bytesTransferred(rawBytesRead)

            // If we just hit the exact end of Chunk k and still have bytesRemaining > 0,
            // prepare Chunk k+1 immediately so the next read() starts at Byte 0 of Chunk k+1 with 0 stall
            if (currentGlobalPosition == chunkSpec.endOffsetExclusive &&
                bytesRemaining > 0L &&
                chunkSpec.index + 1 < selectedSource.chunks.size
            ) {
                transitionToNextChunkSeamless(chunkSpec.index + 1)
            }

            return rawBytesRead
        } catch (interrupted: InterruptedIOException) {
            // Re-throw wrapped in DataSourceException with IO_UNSPECIFIED while preserving thread interrupt flag
            throw DataSourceException(interrupted, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        } catch (e: DataSourceException) {
            throw e
        } catch (e: IOException) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
        } catch (e: Exception) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        }
    }

    override fun getUri(): Uri? = currentUri

    // =========================================================================
    // 3. Media3 `close()` – Mandatory `CancelDownloadFile(activeFileId, false)` & Channel Cleanup
    // =========================================================================

    private fun detachAndCloseHandlesCollectingActiveFileIds(): List<Int> {
        val fileIdsToCancel = ArrayList<Int>()
        synchronized(closeLock) {
            for ((_, handle) in chunkHandles) {
                handle.unregisterListener?.invoke()
                handle.unregisterListener = null
                synchronized(handle.fileUpdateMonitor) {
                    handle.fileUpdateMonitor.notifyAll()
                }
                handle.closeChannelQuietly()
                if (handle.isDownloadActive) {
                    handle.isDownloadActive = false
                    val fid = handle.tdFile.id
                    if (fid != 0) {
                        fileIdsToCancel.add(fid)
                    }
                }
            }
        }
        return fileIdsToCancel
    }

    override fun close() {
        val fileIdsToCancel = try {
            // Only cancel background prefetch jobs on final release(); ExoPlayer invokes close() -> open()
            // on every seek (including MP4 moov EOF probe right after open(0)), so keeping active prefetchJobs
            // alive lets ensureChunkResolvedAndRegistered join them instead of firing duplicate request-chunk calls.
            if (isReleased.get()) {
                for ((_, job) in prefetchJobs) {
                    job.cancel()
                }
                prefetchJobs.clear()
            }
            detachAndCloseHandlesCollectingActiveFileIds()
        } finally {
            activeChunkIndex = -1
            cipherGlobalPosition = -1L
            bytesRemaining = 0L
            currentUri = null
            currentDataSpec = null
            if (isOpened.compareAndSet(true, false)) {
                transferEnded()
            }
        }
        for (fileId in fileIdsToCancel) {
            cancelTdDownloadBlocking(fileId)
        }
    }

    /**
     * Final cleanup called when the owning ExoPlayer / Factory is released (`onStop()` / `onPlayerError()`):
     * MUST stay non-blocking because `PlayerActivity` invokes `releaseAll()` on the Android Main Thread.
     * Cancels prefetch jobs, closes local channels, wakes waiting loader threads, and dispatches TDLib
     * `CancelDownloadFile` asynchronously on `Dispatchers.IO` so the UI thread never blocks (no ANR).
     */
    fun release() {
        if (!isReleased.compareAndSet(false, true)) return
        try {
            unregisterNetworkRestoredListener()
        } catch (_e: Exception) {
        }
        val fileIdsToCancel = try {
            for ((_, job) in prefetchJobs) {
                job.cancel()
            }
            prefetchJobs.clear()
            detachAndCloseHandlesCollectingActiveFileIds().also {
                chunkHandles.clear()
                synchronized(chunkCacheOrderLock) {
                    localCachedChunkIndices.clear()
                }
            }
        } catch (_e: Exception) {
            emptyList()
        } finally {
            try {
                prefetchScope.cancel()
            } catch (_e: Exception) {
            }
        }
        synchronized(cipherLock) {
            cipherGlobalPosition = -1L
            activeStreamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
            activeStreamIv?.let { java.util.Arrays.fill(it, 0.toByte()) }
            java.util.Arrays.fill(ctrSkipOutBytes, 0.toByte())
            java.util.Arrays.fill(ioScratchArray, 0.toByte())
            java.util.Arrays.fill(cipherOutScratchArray, 0.toByte())
        }
        synchronized(tailCacheLock) {
            isFinalChunkTailCached = false
            java.util.Arrays.fill(finalChunkTailCache, 0.toByte())
        }
        if (fileIdsToCancel.isNotEmpty()) {
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                for (fileId in fileIdsToCancel) {
                    try {
                        withTimeoutOrNull(2_000L) {
                            tdLibManager.cancelDownloadFile(fileId, onlyIfPending = false)
                        }
                    } catch (_e: Exception) {
                    }
                }
            }
        }
    }

    // =========================================================================
    // 4. AES-256-CTR 128-Bit Big-Endian Counter & 16-Byte Alignment Engine
    // =========================================================================

    /**
     * Positions the reusable `AES/CTR/NoPadding` cipher at `targetGlobalOffset`:
     * - If `cipherGlobalPosition == targetGlobalOffset`, the running CTR keystream is already aligned
     *   (unless we just crossed a chunk boundary, where we still re-verify with full 128-bit BE addition
     *   so JVM providers that only increment 32/64-bit counters never drift).
     * - Computes `blockIndex = targetGlobalOffset / 16` and `intraBlockSkip = (targetGlobalOffset % 16).toInt()`.
     * - Derives the 128-bit Big-Endian counter block via `TeleportCrypto.computeCtrSeekParams(streamIv, targetGlobalOffset)`:
     *   `counterBlock = (BigInt(stream_iv_be128) + BigInt(blockIndex)) mod 2^128`.
     * - Initializes `Cipher` with `counterBlock` and discards the first `targetGlobalOffset % 16` keystream bytes
     *   using the pre-allocated `ctrSkipZeroBytes` / `ctrSkipOutBytes` arrays (0 allocations!).
     */
    private fun ensureCtrCipherAlignedAt(targetGlobalOffset: Long, forceReinit: Boolean = false) {
        if (!selectedSource.isAes256Ctr) return
        synchronized(cipherLock) {
            checkNotInterrupted()
            if (!forceReinit && cipherGlobalPosition == targetGlobalOffset) {
                return
            }

            val streamIv = requireNotNull(activeStreamIv)
            val keySpec = requireNotNull(aesSecretKeySpec)
            val cipher = requireNotNull(aesCtrCipher)

            val seekParams = TeleportCrypto.computeCtrSeekParams(streamIv, targetGlobalOffset)
            cipher.init(
                Cipher.DECRYPT_MODE,
                keySpec,
                IvParameterSpec(seekParams.counterBlock)
            )
            if (seekParams.intraBlockSkip > 0) {
                // Advance keystream by intraBlockSkip (globalOffset % 16) bytes and discard them (zero-alloc)
                cipher.update(ctrSkipZeroBytes, 0, seekParams.intraBlockSkip, ctrSkipOutBytes, 0)
            }
            cipherGlobalPosition = targetGlobalOffset
        }
    }

    // =========================================================================
    // 5. Sliding `DownloadFile`, Hard Sparse-File Guard, Watchdog & `FILE_REFERENCE_EXPIRED`
    // =========================================================================

    private fun computeLocalAlignedOffset(localOffsetInChunk: Long, chunkSpec: StreamChunkSpec? = null): Long {
        if (localOffsetInChunk <= 0L) return 0L
        // If seeking into the final 64 KB tail of the last chunk (MP4 moov / MKV Cues),
        // align the download start to include the entire final 64 KB tail so it can be cached in RAM at once.
        val effectiveLocalOffset = if (
            chunkSpec != null &&
            chunkSpec.index == finalChunkSpec.index &&
            tailCacheCapacity > 0 &&
            localOffsetInChunk >= (chunkSpec.size - tailCacheCapacity.toLong())
        ) {
            maxOf(0L, chunkSpec.size - tailCacheCapacity.toLong())
        } else {
            localOffsetInChunk
        }
        return effectiveLocalOffset - (effectiveLocalOffset % TeleportCrypto.CTR_BLOCK_BYTES)
    }

    private fun canServeChunkWithoutTdlib(chunkSpec: StreamChunkSpec): Boolean {
        val ctx = runCatching { authClient.getAppContext() }.getOrNull() ?: return false
        if (findVerifiedOfflineChunkFile(ctx.noBackupFilesDir, selectedSource.sourceId, chunkSpec) != null) {
            return true
        }
        val lanPeer = runCatching { LanDirectP2pClient.getPeerConfig(ctx) }.getOrNull()
        return lanPeer != null && lanPeer.enabled &&
            LanDirectP2pClient.probePeerReachable(lanPeer.host, lanPeer.port, timeoutMs = 450)
    }

    private fun tryReadOfflineOrLanChunkBytes(
        chunkSpec: StreamChunkSpec,
        localOffset: Long,
        maxByteCount: Int
    ): Int {
        val ctx = runCatching { authClient.getAppContext() }.getOrNull() ?: return -1
        // Stage 1: Verified local Offline Vault chunk
        val vaultRead = LanDirectP2pClient.tryReadVerifiedOfflineVaultSlice(
            noBackupFilesDir = ctx.noBackupFilesDir,
            spec = chunkSpec,
            sourceId = selectedSource.sourceId,
            localOffset = localOffset,
            maxBytes = maxByteCount,
            dest = ioScratchArray
        )
        if (vaultRead > 0) return vaultRead

        // Stage 2: Authenticated Household LAN Beam peer (TPLAN1, RFC1918 only)
        val lanPeer = runCatching { LanDirectP2pClient.getPeerConfig(ctx) }.getOrNull()
        if (lanPeer != null && lanPeer.enabled) {
            val bytes = runCatching {
                val id = authClient.keystoreVault.getOrCreateDeviceIdentity()
                try {
                    LanDirectP2pClient.fetchEncryptedChunkRange(
                        host = lanPeer.host,
                        port = lanPeer.port,
                        sourceId = selectedSource.sourceId,
                        chunkIndex = chunkSpec.index,
                        offset = localOffset,
                        length = maxByteCount.toLong(),
                        deviceId = id.deviceId,
                        devicePrivSeed32 = id.ed25519PrivateKey
                    )
                } finally {
                    id.zeroizeSensitiveCopies()
                }
            }.getOrNull()
            if (bytes != null && bytes.isNotEmpty()) {
                val copyLen = minOf(bytes.size, ioScratchArray.size, maxByteCount)
                System.arraycopy(bytes, 0, ioScratchArray, 0, copyLen)
                return copyLen
            }
        }
        return -1
    }

    private fun prepareChunkAndSlidingWindowForSeek(
        targetChunkIndex: Int,
        localOffsetInChunk: Long,
        globalPosition: Long
    ) {
        checkNotInterrupted()

        if (canServeChunkWithoutTdlib(selectedSource.chunks[targetChunkIndex])) {
            cancelAllOtherActiveDownloads(exceptChunkIndex = targetChunkIndex)
            activeChunkIndex = targetChunkIndex
            if (selectedSource.isAes256Ctr) {
                ensureCtrCipherAlignedAt(globalPosition, forceReinit = true)
            }
            return
        }

        // If switching away from a previously active chunk, cancel its download & any pending lookaheads first
        cancelAllOtherActiveDownloads(exceptChunkIndex = targetChunkIndex)

        activeChunkIndex = targetChunkIndex
        val handle = ensureChunkResolvedAndRegistered(targetChunkIndex)
        recordChunkEnteredLocalCache(targetChunkIndex)

        val latestFile = tdLibManager.getLatestFileState(handle.tdFile.id) ?: handle.tdFile
        handle.updateFromTdFile(latestFile)

        // Check if requested localOffsetInChunk is outside the current download window
        val isCompleted = latestFile.local?.isDownloadingCompleted == true
        if (!isCompleted) {
            val hasRequestedWindow = handle.isDownloadActive &&
                handle.activeWindowOffset >= 0L &&
                handle.activeWindowLimit > 0L
            val windowStart = if (hasRequestedWindow) {
                handle.activeWindowOffset
            } else {
                latestFile.local?.downloadOffset ?: 0L
            }
            val windowEnd = if (hasRequestedWindow) {
                handle.activeWindowOffset + handle.activeWindowLimit
            } else {
                windowStart + (latestFile.local?.downloadedPrefixSize ?: 0L)
            }
            val isInsideCurrentWindow = hasRequestedWindow &&
                localOffsetInChunk >= windowStart &&
                localOffsetInChunk < windowEnd

            if (!isInsideCurrentWindow) {
                // Mandatory CancelDownloadFile(activeFileId, false) before seeking outside current window
                if (handle.isDownloadActive || latestFile.local?.isDownloadingActive == true) {
                    handle.isDownloadActive = false
                    cancelTdDownloadBlocking(handle.tdFile.id)
                }
                val alignedLocalOffset = computeLocalAlignedOffset(localOffsetInChunk, handle.spec)
                startSlidingWindowDownload(handle, alignedLocalOffset)
            } else if (handle.activeDownloadPriority < 32) {
                // Promote an active priority-16 prefetch (e.g., final-chunk tail warmup or 80% lookahead)
                // to foreground playback priority 32 in-place without discarding downloaded prefix bytes.
                val promoteSpanLength = if (currentRequestedSpanLength == C.LENGTH_UNSET.toLong()) {
                    C.LENGTH_UNSET.toLong()
                } else {
                    maxOf(
                        handle.activeWindowLimit,
                        (localOffsetInChunk - handle.activeWindowOffset) + currentRequestedSpanLength
                    )
                }
                startSlidingWindowDownload(
                    handle = handle,
                    localAlignedOffset = handle.activeWindowOffset,
                    priority = 32,
                    requestedSpanLength = promoteSpanLength
                )
            }
        }

        // Re-align AES-256-CTR cipher at exact globalPosition (discarding first globalOffset % 16 bytes)
        if (selectedSource.isAes256Ctr) {
            ensureCtrCipherAlignedAt(globalPosition, forceReinit = true)
        }
    }

    /**
     * Transitions seamlessly from the end of Chunk `k` to Byte `0` of Chunk `k+1` inside `read()`.
     * Cancels any residual download on Chunk `k`, closes Chunk `k`'s `FileChannel`,
     * evicts Chunk `k-2` via `DeleteFile(oldFileId)` (keeping strictly `k` and `k-1`),
     * and ensures `globalByteOffset` continues seamlessly across the file boundary.
     */
    private fun transitionToNextChunkSeamless(nextChunkIndex: Int) {
        checkNotInterrupted()
        val nextSpec = selectedSource.chunks[nextChunkIndex]
        if (canServeChunkWithoutTdlib(nextSpec)) {
            activeChunkIndex = nextChunkIndex
            if (selectedSource.isAes256Ctr) {
                ensureCtrCipherAlignedAt(nextSpec.offset, forceReinit = true)
            }
            return
        }
        val previousChunkIndex = activeChunkIndex
        if (previousChunkIndex != -1 && previousChunkIndex != nextChunkIndex) {
            chunkHandles[previousChunkIndex]?.let { prevHandle ->
                prevHandle.closeChannelQuietly()
                if (prevHandle.isDownloadActive || prevHandle.tdFile.local?.isDownloadingActive == true) {
                    prevHandle.isDownloadActive = false
                    cancelTdDownloadBlocking(prevHandle.tdFile.id)
                }
            }
        }

        activeChunkIndex = nextChunkIndex
        val nextHandle = ensureChunkResolvedAndRegistered(nextChunkIndex)
        recordChunkEnteredLocalCache(nextChunkIndex)

        val latestFile = tdLibManager.getLatestFileState(nextHandle.tdFile.id) ?: nextHandle.tdFile
        nextHandle.updateFromTdFile(latestFile)

        // Ensure sliding download from Byte 0 of Chunk k+1 is running at playback priority (32)
        // and full sliding window without needlessly cancelling an active 80%-lookahead download at offset 0.
        if (latestFile.local?.isDownloadingCompleted != true) {
            val desiredWindowLimit = computeDownloadWindowLimit(
                localAlignedOffset = 0L,
                chunkSize = nextHandle.spec.size,
                requestedLength = currentRequestedSpanLength,
                slidingWindowBytes = slidingWindowBytes
            )
            if (nextHandle.isDownloadActive && nextHandle.activeWindowOffset == 0L) {
                if (nextHandle.activeWindowLimit < desiredWindowLimit || nextHandle.activeDownloadPriority < 32) {
                    // Promote in-place (TDLib updates priority & limit at the same offset without discarding progress)
                    startSlidingWindowDownload(nextHandle, localAlignedOffset = 0L, priority = 32)
                }
            } else {
                if (nextHandle.isDownloadActive || latestFile.local?.isDownloadingActive == true) {
                    nextHandle.isDownloadActive = false
                    cancelTdDownloadBlocking(nextHandle.tdFile.id)
                }
                startSlidingWindowDownload(nextHandle, localAlignedOffset = 0L, priority = 32)
            }
        }

        // Seamless AES-256-CTR continuation across chunk boundary using full 128-bit BE counter addition
        if (selectedSource.isAes256Ctr) {
            ensureCtrCipherAlignedAt(nextHandle.spec.offset, forceReinit = true)
        }
    }

    /**
     * Starts a single sliding `DownloadFile(fileId, priority = 32, offset = localAlignedOffset, limit = windowBytes, synchronous = false)`
     * per active chunk. Automatically handles `FILE_REFERENCE_EXPIRED` via `GetMessage(chatId, localMsgId)`.
     */
    private fun startSlidingWindowDownload(
        handle: ActiveChunkHandle,
        localAlignedOffset: Long,
        priority: Int = 32,
        requestedSpanLength: Long = currentRequestedSpanLength
    ) {
        checkNotInterrupted()
        val chunkSize = handle.spec.size
        val clampedOffset = localAlignedOffset.coerceIn(0L, maxOf(0L, chunkSize - 1L))
        val effectiveLimit = computeDownloadWindowLimit(
            localAlignedOffset = clampedOffset,
            chunkSize = chunkSize,
            requestedLength = requestedSpanLength,
            slidingWindowBytes = slidingWindowBytes
        )

        handle.activeWindowOffset = clampedOffset
        handle.activeWindowLimit = effectiveLimit
        handle.activeDownloadPriority = priority
        handle.lastProgressAtMs = System.currentTimeMillis()
        handle.isDownloadActive = true

        try {
            val updatedFile = runBlockingInterruptibly {
                tdLibManager.downloadFileRange(
                    fileId = handle.tdFile.id,
                    priority = priority,
                    offset = clampedOffset,
                    limit = effectiveLimit,
                    synchronous = false
                )
            }
            handle.updateFromTdFile(updatedFile)
        } catch (interrupted: InterruptedIOException) {
            handle.isDownloadActive = false
            throw interrupted
        } catch (rpcErr: TdLibManager.TdLibRpcException) {
            if (isFileReferenceExpiredError(rpcErr)) {
                // Silent FILE_REFERENCE_EXPIRED renewal via GetMessage(chatId, localMsgId);
                // if the local Bot-DM message was deleted (404 MESSAGE_NOT_FOUND), fall back to force_redeliver!
                try {
                    renewExpiredFileReferenceAndRestartDownload(
                        handle = handle,
                        localAlignedOffset = clampedOffset,
                        windowLimit = effectiveLimit,
                        priority = priority
                    )
                } catch (interrupted: InterruptedIOException) {
                    handle.isDownloadActive = false
                    throw interrupted
                } catch (renewErr: Throwable) {
                    handle.isDownloadActive = false
                    if (tdLibManager.isOfflineOrReconnecting()) {
                        throw NetworkOfflineException(
                            "Netzwerkverbindung unterbrochen bei File-Reference-Erneuerung.",
                            renewErr
                        )
                    }
                    try {
                        redeliverChunkHandleAndRestartDownload(
                            handle = handle,
                            localAlignedOffset = clampedOffset,
                            excludeBotUsername = lastActiveBotUsername
                        )
                    } catch (interrupted: InterruptedIOException) {
                        throw interrupted
                    } catch (botNotStarted: BotChatNotStartedException) {
                        throw botNotStarted
                    } catch (missingErr: ChunkSourceMissingException) {
                        throw missingErr
                    } catch (offlineErr: NetworkOfflineException) {
                        throw offlineErr
                    } catch (_redeliverErr: Throwable) {
                        throw renewErr
                    }
                }
            } else {
                handle.isDownloadActive = false
                throw rpcErr
            }
        } catch (other: Throwable) {
            handle.isDownloadActive = false
            throw other
        }
    }

    private fun isFileReferenceExpiredError(err: Throwable): Boolean =
        isFileReferenceExpiredErrorMessage(err.message)

    /**
     * Silently renews an expired `file_reference` via `GetMessage(chatId, localMsgId)`,
     * re-binds the `UpdateFile` progress listener if `file.id` changed, and re-triggers `DownloadFile`.
     */
    private fun renewExpiredFileReferenceAndRestartDownload(
        handle: ActiveChunkHandle,
        localAlignedOffset: Long,
        windowLimit: Long,
        priority: Int = 32
    ) {
        checkNotInterrupted()
        val oldFileId = handle.tdFile.id
        val freshFile = runBlockingInterruptibly {
            tdLibManager.refreshExpiredFileReference(
                chatId = handle.resolved.chatId,
                localMsgId = handle.resolved.localMsgId
            )
        }

        handle.resolved = handle.resolved.copy(file = freshFile, receivedAtMs = System.currentTimeMillis())
        if (freshFile.id != oldFileId) {
            handle.unregisterListener?.invoke()
            handle.unregisterListener = tdLibManager.registerFileProgressListener(freshFile.id) { updated ->
                handle.updateFromTdFile(updated)
            }
        }
        handle.updateFromTdFile(freshFile)
        handle.closeChannelQuietly()

        val restartedFile = runBlockingInterruptibly {
            tdLibManager.downloadFileRange(
                fileId = freshFile.id,
                priority = priority,
                offset = localAlignedOffset,
                limit = windowLimit,
                synchronous = false
            )
        }
        handle.activeWindowOffset = localAlignedOffset
        handle.activeWindowLimit = windowLimit
        handle.activeDownloadPriority = priority
        handle.lastProgressAtMs = System.currentTimeMillis()
        handle.isDownloadActive = true
        handle.updateFromTdFile(restartedFile)
    }

    /**
     * Enforces the **Hard TDLib Sparse-File Rule**, **6-Second Stall Watchdog**, **`FileNotFoundException` Recovery**,
     * and **`InterruptedIOException` Seek-Interrupt Handling**:
     *
     * 1. Never trusts `File.length()` (which is immediately 200 MB of sparse zeros!).
     * 2. Waits until `file.local.isDownloadingCompleted` OR `[localOffset, localOffset + readable)` is
     *    completely inside `[file.local.downloadOffset, file.local.downloadOffset + file.local.downloadedPrefixSize)`.
     * 3. If 6 seconds pass without download progress, the Stall Watchdog cancels the stalled download,
     *    refreshes the file reference via `GetMessage(chatId, localMsgId)`, and re-triggers `DownloadFile`.
     * 4. If `FileNotFoundException` occurs (because Android evicted `cacheDir`), closes the channel,
     *    re-requests/re-starts the download at `localAlignedOffset`, and retries transparently.
     */
    @Throws(IOException::class)
    private fun readVerifiedSparseFileBytes(
        handle: ActiveChunkHandle,
        localOffset: Long,
        maxByteCount: Int
    ): Int {
        var stallRetryCount = 0
        var cacheEvictionRetryCount = 0
        var closedChannelRetryCount = 0
        var offlineWaitStartedAtMs = 0L

        while (true) {
            checkNotInterrupted()

            // Refresh latest file snapshot from TdLibManager
            tdLibManager.getLatestFileState(handle.tdFile.id)?.let { latest ->
                handle.updateFromTdFile(latest)
            }

            var availableBytes = computeAvailableContiguousBytes(
                tdFile = handle.tdFile,
                localOffset = localOffset,
                chunkSize = handle.spec.size
            )

            // If we reached the end of the current sliding window while the chunk is not yet completed,
            // slide the DownloadFile window forward to localAlignedOffset!
            if (availableBytes <= 0L) {
                val local = handle.tdFile.local
                val isUsablyCompleted = local?.isDownloadingCompleted == true && !local.path.isNullOrBlank()
                if (!isUsablyCompleted) {
                    val hasActiveRequestedWindow = handle.isDownloadActive &&
                        handle.activeWindowOffset >= 0L &&
                        handle.activeWindowLimit > 0L
                    val windowStart = handle.activeWindowOffset
                    val windowEnd = windowStart + handle.activeWindowLimit

                    // Only start a new window when no window is active or localOffset actually moved
                    // outside [activeWindowOffset, activeWindowOffset + activeWindowLimit).
                    // Never cancel/restart solely due to transient async local.isDownloadingActive == false
                    // or stale local.downloadOffset before UpdateFile arrives; genuine stalls are handled
                    // by the 6-second Stall Watchdog below.
                    val needNewWindow = !hasActiveRequestedWindow ||
                        localOffset < windowStart ||
                        localOffset >= windowEnd

                    if (needNewWindow) {
                        if (handle.isDownloadActive || local?.isDownloadingActive == true) {
                            handle.isDownloadActive = false
                            cancelTdDownloadBlocking(handle.tdFile.id)
                        }
                        val alignedOffset = computeLocalAlignedOffset(localOffset, handle.spec)
                        startSlidingWindowDownload(handle, alignedOffset)
                    }
                }

                // Wait for UpdateFile with offline-aware 6-second Stall Watchdog & clean InterruptedIOException handling
                val now = System.currentTimeMillis()
                val isOfflineNow = tdLibManager.isOfflineOrReconnecting()
                if (isOfflineNow) {
                    if (offlineWaitStartedAtMs == 0L) {
                        offlineWaitStartedAtMs = now
                    }
                    // Während Offline-/Reconnect-Phase weder Download abbrechen noch force_redeliver/Stall-Retries verbrennen!
                    handle.lastProgressAtMs = now
                    if (now - offlineWaitStartedAtMs >= MAX_OFFLINE_WAIT_MS) {
                        throw NetworkOfflineException(
                            "Netzwerkverbindung unterbrochen – Timeout nach ${MAX_OFFLINE_WAIT_MS / 1000L}s Wartezeit."
                        )
                    }
                } else {
                    offlineWaitStartedAtMs = 0L
                    val elapsedSinceProgress = now - handle.lastProgressAtMs
                    if (elapsedSinceProgress >= STALL_WATCHDOG_TIMEOUT_MS) {
                        stallRetryCount++
                        if (stallRetryCount > MAX_STALL_RETRIES_PER_READ) {
                            throw IOException(
                                "TDLib-Download-Watchdog: Chunk ${handle.spec.index} (Offset $localOffset) nach $stallRetryCount Versuchen blockiert."
                            )
                        }
                        // 6-Second Stall Watchdog: Cancel stalled download, refresh file reference via GetMessage,
                        // or force_redeliver via Worker if the Bot-DM message was deleted/evicted!
                        handle.isDownloadActive = false
                        cancelTdDownloadBlocking(handle.tdFile.id)
                        val alignedOffset = computeLocalAlignedOffset(localOffset, handle.spec)
                        val effectiveLimit = computeDownloadWindowLimit(
                            localAlignedOffset = alignedOffset,
                            chunkSize = handle.spec.size,
                            requestedLength = currentRequestedSpanLength,
                            slidingWindowBytes = slidingWindowBytes
                        )
                        try {
                            if (stallRetryCount >= 2 && !lastActiveBotUsername.isNullOrBlank()) {
                                redeliverChunkHandleAndRestartDownload(
                                    handle = handle,
                                    localAlignedOffset = alignedOffset,
                                    excludeBotUsername = lastActiveBotUsername
                                )
                            } else {
                                renewExpiredFileReferenceAndRestartDownload(
                                    handle = handle,
                                    localAlignedOffset = alignedOffset,
                                    windowLimit = effectiveLimit
                                )
                            }
                        } catch (interrupted: InterruptedIOException) {
                            throw interrupted
                        } catch (_renewErr: Exception) {
                            if (tdLibManager.isOfflineOrReconnecting()) {
                                handle.lastProgressAtMs = System.currentTimeMillis()
                                continue
                            }
                            try {
                                redeliverChunkHandleAndRestartDownload(
                                    handle = handle,
                                    localAlignedOffset = alignedOffset,
                                    excludeBotUsername = lastActiveBotUsername
                                )
                            } catch (interrupted: InterruptedIOException) {
                                throw interrupted
                            } catch (botNotStarted: BotChatNotStartedException) {
                                throw botNotStarted
                            } catch (missingErr: ChunkSourceMissingException) {
                                throw missingErr
                            } catch (offlineErr: NetworkOfflineException) {
                                throw offlineErr
                            } catch (_redeliverErr: Exception) {
                                startSlidingWindowDownload(handle, alignedOffset)
                            }
                        }
                        continue
                    }
                }

                // Wait on fileUpdateMonitor for up to UPDATE_WAIT_POLL_SLICE_MS
                synchronized(handle.fileUpdateMonitor) {
                    val recheckAvail = computeAvailableContiguousBytes(
                        tdFile = handle.tdFile,
                        localOffset = localOffset,
                        chunkSize = handle.spec.size
                    )
                    if (recheckAvail <= 0L) {
                        try {
                            handle.fileUpdateMonitor.wait(UPDATE_WAIT_POLL_SLICE_MS)
                        } catch (ie: InterruptedException) {
                            // MANDATORY Seek-Interrupt Rule:
                            // Restore Thread.currentThread().interrupt() and throw InterruptedIOException!
                            Thread.currentThread().interrupt()
                            throw InterruptedIOException("Media3 seek interrupted TDLib UpdateFile wait").apply {
                                initCause(ie)
                            }
                        }
                    }
                }
                continue
            }

            // We have verified availableBytes > 0 inside [downloadOffset, downloadOffset + downloadedPrefixSize)
            // (or isDownloadingCompleted == true). Now read strictly up to minOf(maxByteCount, availableBytes)!
            val bytesToReadNow = minOf(
                maxByteCount.toLong(),
                availableBytes,
                IO_SCRATCH_BUFFER_BYTES.toLong()
            ).toInt()

            try {
                val channel = ensureOpenFileChannel(handle)
                ioScratchByteBuffer.clear()
                ioScratchByteBuffer.limit(bytesToReadNow)

                var totalReadFromChannel = 0
                while (totalReadFromChannel < bytesToReadNow) {
                    checkNotInterrupted()
                    val n = channel.read(ioScratchByteBuffer, localOffset + totalReadFromChannel.toLong())
                    if (n < 0) {
                        if (totalReadFromChannel > 0) break
                        throw EOFException("Unerwartetes Dateiende in Sparse-Chunk ${handle.spec.index} bei Offset $localOffset")
                    }
                    if (n == 0) break
                    totalReadFromChannel += n
                }

                if (totalReadFromChannel > 0) {
                    // Slide window ahead proactively if remaining downloaded prefix in current window is low
                    maybeSlideWindowProactively(handle, localOffset + totalReadFromChannel.toLong())
                    return totalReadFromChannel
                }
            } catch (interrupted: ClosedByInterruptException) {
                Thread.currentThread().interrupt()
                throw InterruptedIOException("Media3 seek interrupted FileChannel read").apply {
                    initCause(interrupted)
                }
            } catch (closed: ClosedChannelException) {
                handle.closeChannelQuietly()
                if (isReleased.get() || Thread.currentThread().isInterrupted) {
                    throw InterruptedIOException("FileChannel closed during Media3 seek/release").apply {
                        initCause(closed)
                    }
                }
                closedChannelRetryCount++
                if (closedChannelRetryCount > 3) {
                    throw InterruptedIOException("FileChannel closed repeatedly during read").apply {
                        initCause(closed)
                    }
                }
            } catch (fnf: FileNotFoundException) {
                // Android OS cleared cacheDir! Close stale channel, delete/reset TDLib file entry, and re-download.
                handle.closeChannelQuietly()
                cacheEvictionRetryCount++
                if (cacheEvictionRetryCount > 3) {
                    throw fnf
                }
                recoverFromCacheDirEviction(handle, localOffset)
            }
        }
    }

    /**
     * Opens or reuses the `RandomAccessFile` / `FileChannel` for `handle.tdFile.local.path`.
     * Throws `FileNotFoundException` if Android evicted the file from `cacheDir/tdlib_files`.
     */
    @Throws(FileNotFoundException::class)
    private fun ensureOpenFileChannel(handle: ActiveChunkHandle): FileChannel {
        val localPath = handle.tdFile.local?.path?.trim().orEmpty()
        if (localPath.isEmpty()) {
            throw FileNotFoundException("TDLib local.path ist leer für fileId=${handle.tdFile.id}")
        }
        val fileOnDisk = File(localPath)
        if (!fileOnDisk.exists()) {
            throw FileNotFoundException("TDLib-Cache-Datei wurde vom OS entfernt: $localPath")
        }

        val existingChannel = handle.fileChannel
        if (existingChannel != null && existingChannel.isOpen && handle.openedFilePath == localPath) {
            return existingChannel
        }

        handle.closeChannelQuietly()
        val raf = RandomAccessFile(fileOnDisk, "r")
        val channel = raf.channel
        handle.randomAccessFile = raf
        handle.fileChannel = channel
        handle.openedFilePath = localPath
        return channel
    }

    private fun cancelAllOtherActiveDownloads(exceptChunkIndex: Int) {
        for ((idx, job) in prefetchJobs) {
            if (idx != exceptChunkIndex) {
                job.cancel()
                prefetchJobs.remove(idx, job)
            }
        }
        for ((idx, otherHandle) in chunkHandles) {
            if (idx == exceptChunkIndex) continue
            otherHandle.closeChannelQuietly()
            if (otherHandle.isDownloadActive || otherHandle.tdFile.local?.isDownloadingActive == true) {
                otherHandle.isDownloadActive = false
                cancelTdDownloadBlocking(otherHandle.tdFile.id)
            }
        }
    }

    private fun redeliverChunkHandleAndRestartDownload(
        handle: ActiveChunkHandle,
        localAlignedOffset: Long,
        excludeBotUsername: String? = null
    ) {
        checkNotInterrupted()
        val reResolved = resolveChunkViaBridgeOrDirectFallback(
            spec = handle.spec,
            forceRedeliver = true,
            excludeBotUsername = excludeBotUsername
        )
        handle.closeChannelQuietly()
        handle.unregisterListener?.invoke()
        handle.resolved = reResolved
        handle.tdFile = reResolved.file
        handle.lastObservedPrefixBytes = reResolved.file.local?.downloadedPrefixSize ?: 0L
        handle.lastProgressAtMs = System.currentTimeMillis()
        handle.unregisterListener = tdLibManager.registerFileProgressListener(reResolved.file.id) { updated ->
            handle.updateFromTdFile(updated)
        }
        startSlidingWindowDownload(handle, localAlignedOffset)
    }

    /**
     * Recovers when Android cleared `cacheDir` (`FileNotFoundException`):
     * Cancels any stale download, deletes the stale TDLib file state, refreshes the file reference
     * (or re-requests the chunk with `force_redeliver`), and restarts `DownloadFile` at `localAlignedOffset`.
     */
    private fun recoverFromCacheDirEviction(handle: ActiveChunkHandle, localOffset: Long) {
        checkNotInterrupted()
        val oldFileId = handle.tdFile.id
        handle.isDownloadActive = false
        cancelTdDownloadBlocking(oldFileId)
        runBlockingInterruptibly {
            tdLibManager.deleteTdFile(oldFileId)
        }

        val alignedOffset = computeLocalAlignedOffset(localOffset, handle.spec)
        val effectiveLimit = computeDownloadWindowLimit(
            localAlignedOffset = alignedOffset,
            chunkSize = handle.spec.size,
            requestedLength = currentRequestedSpanLength,
            slidingWindowBytes = slidingWindowBytes
        )

        try {
            renewExpiredFileReferenceAndRestartDownload(
                handle = handle,
                localAlignedOffset = alignedOffset,
                windowLimit = effectiveLimit
            )
        } catch (interrupted: InterruptedIOException) {
            throw interrupted
        } catch (_e: Exception) {
            // Re-deliver the chunk via Worker (force_redeliver = true) / 0-Worker fallback and restart download
            redeliverChunkHandleAndRestartDownload(handle, alignedOffset)
        }
    }

    /**
     * Proactively advances the sliding `DownloadFile` window inside the current chunk when the current
     * window has finished downloading (`downloadedPrefixSize >= activeWindowLimit`) and the read cursor
     * is within the last 25% of that window.
     */
    private fun maybeSlideWindowProactively(handle: ActiveChunkHandle, nextLocalReadOffset: Long) {
        val local = handle.tdFile.local ?: return
        if (local.isDownloadingCompleted) return
        if (handle.activeWindowLimit <= 0L) return

        val currentWindowStart = handle.activeWindowOffset
        val currentWindowEnd = currentWindowStart + handle.activeWindowLimit
        if (currentWindowEnd >= handle.spec.size) return

        val dlStart = local.downloadOffset
        val dlEnd = dlStart + local.downloadedPrefixSize
        val currentWindowFullyDownloaded = dlStart <= currentWindowStart && dlEnd >= currentWindowEnd
        val remainingInWindow = currentWindowEnd - nextLocalReadOffset

        if (currentWindowFullyDownloaded && remainingInWindow <= (slidingWindowBytes / 4L)) {
            try {
                handle.isDownloadActive = false
                cancelTdDownloadBlocking(handle.tdFile.id)
                val newAlignedStart = computeLocalAlignedOffset(nextLocalReadOffset, handle.spec)
                startSlidingWindowDownload(handle, newAlignedStart)
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (_e: Exception) {
                // Best-effort proactive slide; bytes for this read() are already in ioScratchArray.
                // If the window still needs advancing on the next read(), readVerifiedSparseFileBytes handles it.
                handle.isDownloadActive = false
            }
        }
    }

    // =========================================================================
    // 6. Chunk Resolution (`POST /api/stream/request-chunk` + 0-Worker-Direkt-Kanal-Fallback)
    // =========================================================================

    private fun rebindFileProgressListenerIfNeeded(handle: ActiveChunkHandle): ActiveChunkHandle {
        if (handle.unregisterListener == null) {
            tdLibManager.getLatestFileState(handle.tdFile.id)?.let { latest ->
                handle.updateFromTdFile(latest)
            }
            handle.unregisterListener = tdLibManager.registerFileProgressListener(handle.tdFile.id) { updated ->
                handle.updateFromTdFile(updated)
            }
        }
        return handle
    }

    private fun ensureChunkResolvedAndRegistered(chunkIndex: Int): ActiveChunkHandle {
        invalidateCachedChunkHandlesOnBotSwitch(
            nextBotUsername = tdLibManager.getCachedBotUsername(),
            nextBotChatId = tdLibManager.getCachedBotChatId()
        )
        chunkHandles[chunkIndex]?.let { existingHandle ->
            val currentBotChatId = tdLibManager.getCachedBotChatId()
            val isStaleBotHandle = currentBotChatId != 0L &&
                existingHandle.resolved.chatId > 0L &&
                existingHandle.resolved.chatId != currentBotChatId
            if (!isStaleBotHandle) {
                return rebindFileProgressListenerIfNeeded(existingHandle)
            }
            chunkHandles.remove(chunkIndex)?.let { stale ->
                stale.unregisterListener?.invoke()
                stale.closeChannelQuietly()
            }
        }

        // If a background 80% lookahead job is currently resolving this chunk, wait for it interruptibly
        prefetchJobs[chunkIndex]?.let { job ->
            if (job.isActive) {
                runBlockingInterruptibly {
                    job.join()
                }
            }
            chunkHandles[chunkIndex]?.let { existingHandle ->
                return rebindFileProgressListenerIfNeeded(existingHandle)
            }
        }

        val spec = selectedSource.chunks[chunkIndex]
        val resolved = resolveChunkViaBridgeOrDirectFallback(spec)
        val handle = ActiveChunkHandle(
            spec = spec,
            resolved = resolved,
            tdFile = resolved.file
        )
        handle.unregisterListener = tdLibManager.registerFileProgressListener(resolved.file.id) { updated ->
            handle.updateFromTdFile(updated)
        }
        val existing = chunkHandles.putIfAbsent(chunkIndex, handle)
        if (existing != null) {
            handle.unregisterListener?.invoke()
            return rebindFileProgressListenerIfNeeded(existing)
        }
        return handle
    }

    /**
     * Resolves Chunk `spec`:
     * 1. Requests private-chat delivery via `POST /api/stream/request-chunk` and resolves the incoming
     *    message by its `correlation_tag` (`"tp:<16-hex>"`) via `TdLibManager.resolveChunkByTag`.
     * 2. **0-Worker-Direkt-Kanal-Fallback:** If `POST /api/stream/request-chunk` fails because no Worker
     *    is running (or network/Worker error) AND `spec.sourceChatId` is a supergroup/channel (`-100...`)
     *    where the local TDLib account has direct read access, resolves the file directly and serverlessly
     *    via `TdLibManager.resolveChunkDirectFromSourceChannel(sourceChatId, botApiMessageId)`
     *    (`GetMessage(sourceChatId, botApiMsgId.toLong() shl 20)`).
     */
    @Throws(IOException::class)
    private fun resolveChunkViaBridgeOrDirectFallback(
        spec: StreamChunkSpec,
        forceRedeliver: Boolean = false,
        excludeBotUsername: String? = null
    ): TdLibManager.ResolvedChunkMessage {
        checkNotInterrupted()
        var workerBridgeError: Throwable? = null

        try {
            val ticket = requestChunkFromWorkerBridge(
                source = selectedSource,
                chunk = spec,
                forceRedeliver = forceRedeliver,
                excludeBotUsername = excludeBotUsername
            )
            return try {
                runBlockingInterruptibly {
                    tdLibManager.resolveChunkByTag(
                        correlationTag = ticket.correlationTag,
                        activeBotUsername = ticket.botUsername,
                        isFreshCopy = forceRedeliver || !ticket.reused
                    )
                }
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (resolveErr: Throwable) {
                if (!forceRedeliver && ticket.reused && customChunkRequester == null) {
                    // Self-healing: Worker returned cached reused=true, but local bot message was deleted/missing -> 1x force_redeliver!
                    val redeliveredTicket = requestChunkFromWorkerBridge(
                        source = selectedSource,
                        chunk = spec,
                        forceRedeliver = true,
                        excludeBotUsername = excludeBotUsername
                    )
                    runBlockingInterruptibly {
                        tdLibManager.resolveChunkByTag(
                            correlationTag = redeliveredTicket.correlationTag,
                            activeBotUsername = redeliveredTicket.botUsername,
                            isFreshCopy = true
                        )
                    }
                } else {
                    throw resolveErr
                }
            }
        } catch (interrupted: InterruptedIOException) {
            throw interrupted
        } catch (botNotStarted: BotChatNotStartedException) {
            // 403 Forbidden: Bot-Chat muss zuerst mit /start geöffnet werden -> direkt an PlayerActivity melden!
            throw botNotStarted
        } catch (missingErr: ChunkSourceMissingException) {
            // 410 Gone / CHUNK_SOURCE_MISSING: Permanenter Fehler (0 Retries) -> sofort weiterwerfen!
            throw missingErr
        } catch (bridgeErr: Throwable) {
            workerBridgeError = bridgeErr
        }

        // 0-Worker-Direkt-Kanal-Fallback:
        // Only applicable when sourceChatId is a supergroup/channel (-100...)
        if (spec.isSupergroupOrChannel) {
            try {
                return runBlockingInterruptibly {
                    tdLibManager.resolveChunkDirectFromSourceChannel(
                        sourceChatId = spec.sourceChatId,
                        botApiMsgId = spec.botApiMessageId
                    )
                }
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (fallbackErr: Throwable) {
                if (tdLibManager.isOfflineOrReconnecting()) {
                    throw NetworkOfflineException(
                        "Netzwerkverbindung unterbrochen – Chunk ${spec.index} konnte nicht geladen werden.",
                        fallbackErr
                    )
                }
                throw IOException(
                    "Worker-Chunk-Anfrage fehlgeschlagen (${workerBridgeError?.message}) und 0-Worker-Direkt-Kanal-Fallback " +
                        "für ${spec.uri} nicht verfügbar (${fallbackErr.message}).",
                    fallbackErr
                )
            }
        }

        if (tdLibManager.isOfflineOrReconnecting()) {
            throw NetworkOfflineException(
                "Netzwerkverbindung unterbrochen – Chunk ${spec.index} konnte nicht geladen werden.",
                workerBridgeError
            )
        }
        throw IOException(
            "Chunk ${spec.index} (${spec.uri}) konnte nicht über POST /api/stream/request-chunk aufgelöst werden: " +
                (workerBridgeError?.message ?: "Unbekannter Fehler"),
            workerBridgeError
        )
    }

    /**
     * Calls `POST /api/stream/request-chunk` on the Cloudflare Worker (`docs/CONTRACT.md` §6.1.1).
     */
    @Throws(IOException::class)
    private fun requestChunkFromWorkerBridge(
        source: StreamSourceManifest,
        chunk: StreamChunkSpec,
        forceRedeliver: Boolean = false,
        excludeBotUsername: String? = null
    ): ChunkDeliveryTicket {
        customChunkRequester?.let { requester ->
            return requester.requestChunk(source, chunk)
        }

        val targetTgUserId = runBlockingInterruptibly {
            tdLibManager.ensureLoggedInTgUserId()
        }
        val targetChatId = targetTgUserId.toString()

        var activeExcludeBot = excludeBotUsername?.trim()?.removePrefix("@")?.ifEmpty { null }
        var effectiveForceRedeliver = forceRedeliver

        fun sendRequestChunk(): TeleportAuthClient.ApiResponse {
            val payloadJson = buildRequestChunkPayloadJson(
                sourceId = source.sourceId,
                chunkIndex = chunk.index,
                sourceChatId = chunk.sourceChatId.toString(),
                sourceMessageId = chunk.botApiMessageId,
                targetChatId = targetChatId,
                forceRedeliver = effectiveForceRedeliver,
                excludeBotUsername = activeExcludeBot
            )
            if (SlabDataSource.isBotStartedProbeArmed()) {
                payloadJson.put("probe_started", true)
            }
            return runBlockingInterruptibly {
                authClient.executeAuthenticatedRequestWithAutoRetry(
                    method = "POST",
                    path = "/api/stream/request-chunk",
                    bodyJson = payloadJson.toString()
                )
            }
        }

        fun parseResponseJson(resp: TeleportAuthClient.ApiResponse): JSONObject? {
            return resp.json ?: try {
                val trimmed = resp.bodyText.trim()
                if (trimmed.startsWith("{")) JSONObject(trimmed) else null
            } catch (_e: Exception) {
                null
            }
        }

        var response: TeleportAuthClient.ApiResponse
        var rawBody: String
        var parsedJson: JSONObject?
        var errorCode: String
        var deliveryTargetSynced = false
        var rateLimitRetries = 0
        val maxRateLimitRetries = 3

        while (true) {
            checkNotInterrupted()
            response = sendRequestChunk()
            rawBody = response.bodyText
            parsedJson = parseResponseJson(response)
            errorCode = parsedJson?.optString("error", "")?.trim().orEmpty()

            // Secondary Telegram account auto-registration (mirrors Web tma-vault.ts TARGET_CHAT_MISMATCH flow)
            if (response.statusCode == 403 && errorCode == "TARGET_CHAT_MISMATCH" && !deliveryTargetSynced && targetTgUserId > 0L) {
                deliveryTargetSynced = true
                val regResp = try {
                    runBlockingInterruptibly {
                        authClient.registerSelfDeliveryTarget(tgUserId = targetTgUserId)
                    }
                } catch (interrupted: InterruptedIOException) {
                    throw interrupted
                } catch (_e: Exception) {
                    null
                }
                if (regResp?.isSuccessful == true) {
                    continue
                }
            }

            // Respect Worker 429 RATE_LIMITED pacing (e.g. Chunk 0 + Chunk N-1 startup burst) interruptibly
            // and automatically fail over to another healthy pool bot via exclude_bot_username.
            if ((response.statusCode == 429 || errorCode == "RATE_LIMITED") && rateLimitRetries < maxRateLimitRetries) {
                rateLimitRetries++
                activeExcludeBot = activeExcludeBot ?: lastActiveBotUsername
                effectiveForceRedeliver = true
                val rawRetryMs = parsedJson?.optLong("retry_after_ms", 1250L) ?: 1250L
                val waitMs = rawRetryMs.coerceIn(300L, 10_000L) + 50L
                runBlockingInterruptibly {
                    delay(waitMs)
                }
                continue
            }

            break
        }

        if (response.statusCode == 410 || errorCode == "CHUNK_SOURCE_MISSING") {
            throw ChunkSourceMissingException(
                "CHUNK_SOURCE_MISSING (HTTP ${response.statusCode}) für Chunk ${chunk.index}: $rawBody"
            )
        }

        val isBotChatNotStarted = errorCode == "BOT_CHAT_NOT_STARTED"
        if (isBotChatNotStarted) {
            val botUser = parsedJson?.optString("bot_username", "")?.trim().orEmpty()
                .ifEmpty { tdLibManager.getCachedBotUsername() }
            if (botUser.isNotEmpty()) {
                tdLibManager.notifyActiveBotUsername(botUser)
                invalidateCachedChunkHandlesOnBotSwitch(botUser, 0L)
            }
            val cleanBotUser = botUser.removePrefix("@").filter { it.isLetterOrDigit() || it == '_' }
            val rawStartUrl = parsedJson?.optString("bot_start_url", "")?.trim().orEmpty()
            val validTelegramStartUrl = rawStartUrl.takeIf {
                Regex("^https://t\\.me/[A-Za-z0-9_]{3,64}(?:\\?[A-Za-z0-9_=&%.-]{1,128})?$").matches(it)
            }
            val startUrl = validTelegramStartUrl
                ?: if (cleanBotUser.isNotEmpty()) "https://t.me/$cleanBotUser?start=play" else ""
            val errMsg = if (cleanBotUser.isNotEmpty()) {
                "Bot-Chat mit @$cleanBotUser noch nicht gestartet (403 Forbidden). Bitte öffne @$cleanBotUser in Telegram und tippe auf /start."
            } else {
                "Bot-Chat noch nicht gestartet (403 Forbidden). Bitte öffne den TelePort-Bot in Telegram und tippe auf /start."
            }
            throw BotChatNotStartedException(
                botStartUrl = startUrl,
                botUsername = cleanBotUser,
                message = errMsg
            )
        }

        if (!response.isSuccessful) {
            throw IOException("POST /api/stream/request-chunk HTTP ${response.statusCode}: $rawBody")
        }
        val json = parsedJson
            ?: throw IOException("Ungültige JSON-Antwort von /api/stream/request-chunk: $rawBody")
        val correlationTag = json.optString("correlation_tag", "").trim()
        if (!correlationTag.startsWith("tp:")) {
            throw IOException("Fehlender oder ungültiger correlation_tag in /api/stream/request-chunk: $rawBody")
        }
        val botUsername = if (json.isNull("bot_username")) {
            null
        } else {
            json.optString("bot_username", "").trim().ifEmpty { null }
        }
        if (!botUsername.isNullOrBlank()) {
            lastActiveBotUsername = botUsername.trim().removePrefix("@").ifEmpty { null }
            tdLibManager.notifyActiveBotUsername(botUsername)
            invalidateCachedChunkHandlesOnBotSwitch(botUsername, tdLibManager.getCachedBotChatId())
        }
        return ChunkDeliveryTicket(
            correlationTag = correlationTag,
            botUsername = botUsername,
            reused = json.optBoolean("reused", false)
        )
    }

    /**
     * For multi-chunk files, delivers ONLY the last chunk `N-1` (MP4 `moov` / MKV `Cues`) right after
     * Chunk `0` starts, and warms up solely its final tail window (not Byte 0 of a 200-MB chunk!).
     */
    private fun maybePrefetchFinalChunkForContainerIndex() {
        val lastIdx = selectedSource.chunks.lastIndex
        if (lastIdx <= 0) return
        if (isReleased.get()) return
        if (!finalChunkPrefetchTriggered.compareAndSet(false, true)) return
        if (chunkHandles.containsKey(lastIdx) || prefetchJobs[lastIdx]?.isActive == true) return

        val lastSpec = selectedSource.chunks[lastIdx]
        var jobRef: Job? = null
        val job = prefetchScope.launch(start = CoroutineStart.LAZY) {
            try {
                if (!isActive || isReleased.get() || chunkHandles.containsKey(lastIdx)) return@launch
                val resolved = resolveChunkViaBridgeOrDirectFallback(lastSpec)
                if (!isActive || isReleased.get()) return@launch
                val lastHandle = ActiveChunkHandle(
                    spec = lastSpec,
                    resolved = resolved,
                    tdFile = resolved.file
                )
                lastHandle.unregisterListener = tdLibManager.registerFileProgressListener(resolved.file.id) { updated ->
                    lastHandle.updateFromTdFile(updated)
                }
                val existing = chunkHandles.putIfAbsent(lastIdx, lastHandle)
                if (existing != null) {
                    // Foreground playback already resolved/registered this chunk; never downgrade or hijack it.
                    lastHandle.unregisterListener?.invoke()
                    lastHandle.unregisterListener = null
                    return@launch
                }
                if (!isActive || isReleased.get()) {
                    chunkHandles.remove(lastIdx, lastHandle)
                    lastHandle.unregisterListener?.invoke()
                    lastHandle.unregisterListener = null
                    return@launch
                }
                // Warm up only the tail of chunk N-1 (for MP4 moov / MKV Cues) at exact chunk-relative offset
                val tailProbeWindow = minOf(SMALL_PROBE_TAIL_MIN_LIMIT_BYTES, lastSpec.size)
                val rawTailOffset = maxOf(0L, lastSpec.size - tailProbeWindow)
                val alignedTailOffset = rawTailOffset - (rawTailOffset % TeleportCrypto.CTR_BLOCK_BYTES)
                val effectiveLimit = computeDownloadWindowLimit(
                    localAlignedOffset = alignedTailOffset,
                    chunkSize = lastSpec.size,
                    requestedLength = tailProbeWindow,
                    slidingWindowBytes = slidingWindowBytes
                )
                lastHandle.activeWindowOffset = alignedTailOffset
                lastHandle.activeWindowLimit = effectiveLimit
                lastHandle.activeDownloadPriority = 16
                lastHandle.isDownloadActive = true
                val startedFile = try {
                    tdLibManager.downloadFileRange(
                        fileId = lastHandle.tdFile.id,
                        priority = 16,
                        offset = alignedTailOffset,
                        limit = effectiveLimit,
                        synchronous = false
                    )
                } catch (dlErr: Throwable) {
                    lastHandle.isDownloadActive = false
                    if (!isActive || isReleased.get()) {
                        chunkHandles.remove(lastIdx, lastHandle)
                        lastHandle.unregisterListener?.invoke()
                        lastHandle.unregisterListener = null
                        withContext(NonCancellable) {
                            tdLibManager.cancelDownloadFile(lastHandle.tdFile.id, onlyIfPending = false)
                        }
                    }
                    throw dlErr
                }
                lastHandle.updateFromTdFile(startedFile)
                if (!isActive || isReleased.get()) {
                    lastHandle.isDownloadActive = false
                    chunkHandles.remove(lastIdx, lastHandle)
                    lastHandle.unregisterListener?.invoke()
                    lastHandle.unregisterListener = null
                    withContext(NonCancellable) {
                        tdLibManager.cancelDownloadFile(lastHandle.tdFile.id, onlyIfPending = false)
                    }
                }
            } catch (_e: Exception) {
                if (!isReleased.get()) {
                    finalChunkPrefetchTriggered.set(false)
                }
            } finally {
                val currentJob = jobRef
                if (currentJob != null) {
                    prefetchJobs.remove(lastIdx, currentJob)
                }
            }
        }
        jobRef = job
        prefetchJobs[lastIdx] = job
        if (isReleased.get()) {
            prefetchJobs.remove(lastIdx, job)
            job.cancel()
            return
        }
        job.start()
    }

    // =========================================================================
    // 7. 80% Asynchronous Lookahead Prefetch & 2-Chunk Local Cache (`k`, `k-1`, evict `k-2`)
    // =========================================================================

    /**
     * When read progress inside Chunk `k` reaches >= **80%** (`localReadEnd * 100 >= chunk.size * 80`),
     * asynchronously requests and warms up Chunk `k+1` in the background via
     * `POST /api/stream/request-chunk` -> `TdLibManager.resolveChunkByTag` (with 0-Worker fallback).
     */
    private fun maybeTrigger80PercentLookahead(
        currentChunk: StreamChunkSpec,
        localReadEndOffset: Long,
        currentHandle: ActiveChunkHandle
    ) {
        val nextChunkIndex = currentChunk.index + 1
        if (nextChunkIndex >= selectedSource.chunks.size) return

        // Check >= 80% progress threshold using exact integer math
        val reached80Percent = (localReadEndOffset * LOOKAHEAD_TRIGGER_DENOMINATOR) >=
            (currentChunk.size * LOOKAHEAD_TRIGGER_NUMERATOR)
        if (!reached80Percent) return

        if (isReleased.get()) return
        if (!currentHandle.lookaheadTriggered.compareAndSet(false, true)) return
        if (chunkHandles.containsKey(nextChunkIndex) || prefetchJobs[nextChunkIndex]?.isActive == true) return

        val nextSpec = selectedSource.chunks[nextChunkIndex]
        var jobRef: Job? = null
        val job = prefetchScope.launch(start = CoroutineStart.LAZY) {
            try {
                if (!isActive || isReleased.get() || chunkHandles.containsKey(nextChunkIndex)) return@launch
                val resolved = resolveChunkViaBridgeOrDirectFallback(nextSpec)
                if (!isActive || isReleased.get()) return@launch
                val nextHandle = ActiveChunkHandle(
                    spec = nextSpec,
                    resolved = resolved,
                    tdFile = resolved.file
                )
                nextHandle.unregisterListener = tdLibManager.registerFileProgressListener(resolved.file.id) { updated ->
                    nextHandle.updateFromTdFile(updated)
                }
                val existing = chunkHandles.putIfAbsent(nextChunkIndex, nextHandle)
                if (existing != null) {
                    // Foreground playback already resolved/registered this chunk; never downgrade or hijack it.
                    nextHandle.unregisterListener?.invoke()
                    nextHandle.unregisterListener = null
                    return@launch
                }
                if (!isActive || isReleased.get()) {
                    chunkHandles.remove(nextChunkIndex, nextHandle)
                    nextHandle.unregisterListener?.invoke()
                    nextHandle.unregisterListener = null
                    return@launch
                }

                // Warm up initial bytes of Chunk k+1 at Byte 0 with lower priority (16) so Chunk k (priority 32) isn't starved
                val initialWarmupBytes = minOf(PREFETCH_INITIAL_WINDOW_BYTES, nextSpec.size)
                nextHandle.activeWindowOffset = 0L
                nextHandle.activeWindowLimit = initialWarmupBytes
                nextHandle.activeDownloadPriority = 16
                nextHandle.isDownloadActive = true
                val startedFile = try {
                    tdLibManager.downloadFileRange(
                        fileId = nextHandle.tdFile.id,
                        priority = 16,
                        offset = 0L,
                        limit = initialWarmupBytes,
                        synchronous = false
                    )
                } catch (dlErr: Throwable) {
                    nextHandle.isDownloadActive = false
                    if (!isActive || isReleased.get()) {
                        chunkHandles.remove(nextChunkIndex, nextHandle)
                        nextHandle.unregisterListener?.invoke()
                        nextHandle.unregisterListener = null
                        withContext(NonCancellable) {
                            tdLibManager.cancelDownloadFile(nextHandle.tdFile.id, onlyIfPending = false)
                        }
                    }
                    throw dlErr
                }
                nextHandle.updateFromTdFile(startedFile)
                if (!isActive || isReleased.get()) {
                    nextHandle.isDownloadActive = false
                    chunkHandles.remove(nextChunkIndex, nextHandle)
                    nextHandle.unregisterListener?.invoke()
                    nextHandle.unregisterListener = null
                    withContext(NonCancellable) {
                        tdLibManager.cancelDownloadFile(nextHandle.tdFile.id, onlyIfPending = false)
                    }
                }
            } catch (_e: Exception) {
                // Allow retry when read() actually reaches Chunk k+1
                if (!isReleased.get()) {
                    currentHandle.lookaheadTriggered.set(false)
                }
            } finally {
                val currentJob = jobRef
                if (currentJob != null) {
                    prefetchJobs.remove(nextChunkIndex, currentJob)
                }
            }
        }
        jobRef = job
        prefetchJobs[nextChunkIndex] = job
        if (isReleased.get()) {
            prefetchJobs.remove(nextChunkIndex, job)
            job.cancel()
            return
        }
        job.start()
    }

    /**
     * Enforces the strict Fire TV storage-cap eviction window (`[current - 1, current + 2]` & 2-chunk LRU):
     * - Actively evicts and deletes via `TdApi.DeleteFile(fileId)` every chunk outside
     *   `chunkIndex < currentChunkIndex - 1 || chunkIndex > currentChunkIndex + 2`
     *   (including stale prefetch handles or distant seek artifacts) so Fire TV sticks never hit `ENOSPC`.
     * - Also enforces `MAX_LOCAL_CACHED_CHUNKS` for already-read chunks while keeping `k` and `k-1`
     *   for instant 10-second rewind.
     */
    private fun recordChunkEnteredLocalCache(currentChunkIndex: Int) {
        val toEvict = ArrayList<ActiveChunkHandle>()
        val minKeepIdx = currentChunkIndex - 1
        val maxKeepIdx = currentChunkIndex + 2

        fun isProtectedStartupProbeChunk(idx: Int): Boolean {
            if (finalChunkSpec.index <= 0) return false
            // Keep Chunk N-1 while opening Chunk 0, and keep Chunk 0 during initial MP4 moov / MKV Cues
            // tail probe on Chunk N-1 so ExoPlayer's immediate jump back to Byte 0 doesn't re-deliver Chunk 0.
            return (currentChunkIndex == 0 && idx == finalChunkSpec.index) ||
                (currentChunkIndex == finalChunkSpec.index && idx == 0)
        }

        // Cancel any background prefetch jobs outside the active window [current - 1, current + 2]
        // (preserving the startup Chunk 0 <-> Chunk N-1 probe pair)
        for ((prefIdx, job) in prefetchJobs.entries.toList()) {
            if (!isProtectedStartupProbeChunk(prefIdx) && (prefIdx < minKeepIdx || prefIdx > maxKeepIdx)) {
                if (prefetchJobs.remove(prefIdx, job)) {
                    job.cancel()
                }
            }
        }

        synchronized(chunkCacheOrderLock) {
            localCachedChunkIndices.remove(currentChunkIndex)
            localCachedChunkIndices.add(currentChunkIndex)

            // 1. Actively purge every handle outside [current - 1, current + 2] (even if prefetched or seek-orphaned)
            for (handleIdx in chunkHandles.keys.toList()) {
                if (!isProtectedStartupProbeChunk(handleIdx) && (handleIdx < minKeepIdx || handleIdx > maxKeepIdx)) {
                    localCachedChunkIndices.remove(handleIdx)
                    chunkHandles.remove(handleIdx)?.let { toEvict.add(it) }
                }
            }

            val allowedRewindIndices = HashSet<Int>(3).apply {
                add(currentChunkIndex)
                if (currentChunkIndex - 1 >= 0) {
                    add(currentChunkIndex - 1) // Keep k-1 for instant 10-second rewind
                }
            }

            // 2. Evict any already-read chunk beyond the 2-chunk window (e.g. k-2 or older seeks)
            val iterator = localCachedChunkIndices.iterator()
            while (iterator.hasNext()) {
                val cachedIdx = iterator.next()
                if (isProtectedStartupProbeChunk(cachedIdx) && localCachedChunkIndices.size <= MAX_LOCAL_CACHED_CHUNKS) {
                    continue
                }
                val outsideWindow = cachedIdx < minKeepIdx || cachedIdx > maxKeepIdx
                val keepForRewind = allowedRewindIndices.contains(cachedIdx) &&
                    localCachedChunkIndices.size <= MAX_LOCAL_CACHED_CHUNKS
                if (outsideWindow || (!keepForRewind && cachedIdx != currentChunkIndex && cachedIdx != (currentChunkIndex - 1))) {
                    iterator.remove()
                    chunkHandles.remove(cachedIdx)?.let { toEvict.add(it) }
                }
            }

            // 3. Ensure total retained chunks in localCachedChunkIndices never exceeds MAX_LOCAL_CACHED_CHUNKS (2)
            while (localCachedChunkIndices.size > MAX_LOCAL_CACHED_CHUNKS) {
                val eldestIdx = localCachedChunkIndices.firstOrNull() ?: break
                if (eldestIdx == currentChunkIndex) break
                localCachedChunkIndices.remove(eldestIdx)
                chunkHandles.remove(eldestIdx)?.let { toEvict.add(it) }
            }
        }

        for (evictedHandle in toEvict) {
            evictChunkHandleAndDeleteFile(evictedHandle)
        }
    }

    private fun evictChunkHandleAndDeleteFile(evictedHandle: ActiveChunkHandle) {
        // 1. Unregister file progress listener & close FileChannel BEFORE DeleteFile(oldFileId)
        evictedHandle.unregisterListener?.invoke()
        evictedHandle.unregisterListener = null
        evictedHandle.closeChannelQuietly()

        val oldFileId = evictedHandle.tdFile.id

        prefetchScope.launch {
            // 2. CancelDownloadFile(oldFileId, false)
            tdLibManager.cancelDownloadFile(oldFileId, onlyIfPending = false)
            // 3. DeleteFile(oldFileId) from cacheDir/tdlib_files (protects 1-GB Fire TV sticks from ENOSPC)
            tdLibManager.deleteTdFile(oldFileId)
            // Bot-DM messages are intentionally NOT revoked client-side: the Cloudflare Worker owns
            // active_delivery_chunks LRU-3 eviction & cross-device refcounting (matches Web tma-vault.ts).
        }
    }

    // =========================================================================
    // 8. 64 KB Final-Chunk Tail-Cache in RAM (MP4 `moov` at end / MKV `Cues`)
    // =========================================================================

    private fun maybePopulateFinalChunkTailCache(
        handle: ActiveChunkHandle,
        chunkSpec: StreamChunkSpec,
        readGlobalStart: Long,
        decryptedBuffer: ByteArray,
        decryptedOffset: Int,
        decryptedLength: Int
    ) {
        if (isFinalChunkTailCached || tailCacheCapacity <= 0) return
        if (chunkSpec.index != finalChunkSpec.index) return

        val readGlobalEnd = readGlobalStart + decryptedLength.toLong()
        if (readGlobalEnd <= finalChunkTailStartGlobalOffset) return

        // Fast path 1: Current read buffer already covers the entire 64 KB tail region
        if (readGlobalStart <= finalChunkTailStartGlobalOffset && readGlobalEnd >= selectedSource.totalSize) {
            val srcShift = (finalChunkTailStartGlobalOffset - readGlobalStart).toInt()
            synchronized(tailCacheLock) {
                if (!isReleased.get() && !isFinalChunkTailCached) {
                    System.arraycopy(
                        decryptedBuffer,
                        decryptedOffset + srcShift,
                        finalChunkTailCache,
                        0,
                        tailCacheCapacity
                    )
                    isFinalChunkTailCached = true
                }
            }
            return
        }

        // Fast path 2: Media3 read a smaller slice inside the last 64 KB (e.g., 4 KB/16 KB MKV Cues or MP4 moov header),
        // and the full 64 KB tail region is already downloaded in the TDLib sparse file -> populate all 64 KB into RAM at once!
        val tailLocalStart = finalChunkSpec.size - tailCacheCapacity.toLong()
        val availableTailBytes = computeAvailableContiguousBytes(
            tdFile = handle.tdFile,
            localOffset = tailLocalStart,
            chunkSize = finalChunkSpec.size
        )
        if (availableTailBytes >= tailCacheCapacity.toLong()) {
            try {
                val channel = ensureOpenFileChannel(handle)
                ioScratchByteBuffer.clear()
                ioScratchByteBuffer.limit(tailCacheCapacity)
                var totalRead = 0
                while (totalRead < tailCacheCapacity) {
                    val n = channel.read(ioScratchByteBuffer, tailLocalStart + totalRead.toLong())
                    if (n <= 0) break
                    totalRead += n
                }
                if (totalRead == tailCacheCapacity) {
                    if (selectedSource.isPassthrough) {
                        synchronized(tailCacheLock) {
                            if (!isReleased.get() && !isFinalChunkTailCached) {
                                System.arraycopy(ioScratchArray, 0, finalChunkTailCache, 0, tailCacheCapacity)
                                isFinalChunkTailCached = true
                            }
                        }
                    } else {
                        synchronized(cipherLock) {
                            checkNotInterrupted()
                            ensureCtrCipherAlignedAt(finalChunkTailStartGlobalOffset, forceReinit = true)
                            val cipher = requireNotNull(aesCtrCipher)
                            cipher.update(ioScratchArray, 0, tailCacheCapacity, cipherOutScratchArray, 0)
                            // Invalidate cipherGlobalPosition so the next read() re-aligns cleanly
                            cipherGlobalPosition = -1L
                        }
                        synchronized(tailCacheLock) {
                            if (!isReleased.get() && !isFinalChunkTailCached) {
                                System.arraycopy(cipherOutScratchArray, 0, finalChunkTailCache, 0, tailCacheCapacity)
                                isFinalChunkTailCached = true
                            }
                        }
                    }
                }
            } catch (_e: Exception) {
                // Best-effort RAM tail cache population
            }
        }
    }

    // =========================================================================
    // 9. Interrupt-Safe Blocking Helpers (`InterruptedException` -> `InterruptedIOException`)
    // =========================================================================

    @Throws(InterruptedIOException::class)
    private fun checkNotInterrupted() {
        if (isReleased.get() || Thread.currentThread().isInterrupted) {
            throw InterruptedIOException("Media3 DataSource operation interrupted by seek/release")
        }
    }

    private fun cancelTdDownloadBlocking(fileId: Int) {
        if (fileId == 0) return
        val wasInterrupted = Thread.interrupted()
        try {
            runBlocking(Dispatchers.IO) {
                withTimeoutOrNull(2_000L) {
                    tdLibManager.cancelDownloadFile(fileId, onlyIfPending = false)
                }
            }
        } catch (_e: Exception) {
        } finally {
            if (wasInterrupted) {
                Thread.currentThread().interrupt()
            }
        }
    }

    /**
     * Executes a suspending TDLib call on the Media3 loader thread and strictly converts
     * `InterruptedException` into `java.io.InterruptedIOException` with `Thread.currentThread().interrupt()`
     * restored so Media3 never treats rapid D-Pad seeks as fatal `PlaybackException` errors.
     */
    @Throws(InterruptedIOException::class)
    private fun <T> runBlockingInterruptibly(block: suspend CoroutineScope.() -> T): T {
        checkNotInterrupted()
        return try {
            runBlocking(Dispatchers.IO, block)
        } catch (ie: InterruptedException) {
            Thread.currentThread().interrupt()
            throw InterruptedIOException("Media3 seek interrupted TDLib operation").apply {
                initCause(ie)
            }
        } catch (iio: InterruptedIOException) {
            Thread.currentThread().interrupt()
            throw iio
        }
    }
}
