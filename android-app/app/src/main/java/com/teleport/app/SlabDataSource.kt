package com.teleport.app

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.os.storage.StorageManager
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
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
import java.security.MessageDigest
import java.util.Arrays
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Thrown immediately when an 8-KiB Slab Header (`slab_root_hex` / `TPS1` / `slab_id` / fields)
 * or a 1-MiB Slot Ciphertext Hash fails Verify-before-Decrypt (`docs/CONTRACT.md` §3.1.2).
 * Callers treat this as a hard integrity fault (0 unverified bytes released; triggers 410 / 4+1-XOR repair).
 */
class SlabIntegrityException(
    val slabId: String,
    val reasonCode: String,
    message: String,
    cause: Throwable? = null
) : IOException("$reasonCode (slab_id=$slabId): $message", cause)

/**
 * TelePort V1.4-Final (Phase 0) — Media3 `SlabDataSource` (`docs/CONTRACT.md` §2.1, §2.2, §3.1, §6.1, §6.3).
 *
 * Non-negotiable Fire TV (1 GB RAM / 32-Bit) & Cryptographic Invariants:
 * 1. **Header-First Verification:** Downloads strictly `8.192` B (`offset = 0, limit = 8192`) on first slab
 *    access and validates `slab_root_hex` + header fields (`magic="TPS1"`, `format_version=0x01`,
 *    `hash_alg=0x01`, `slot_count=192`, `slot_size=1048576`, `flags=0`, `reserved=0`, `slab_id`) via
 *    `TeleportCryptoV2.verifySlabHeader8KiB` before decrypting any payload byte.
 * 2. **Verify-before-Decrypt per 1-MiB Slot (TOCTOU-free):** Streams each `1-MiB` slot via `FileChannel.read()`
 *    using a reused `256-KiB` direct `ByteBuffer` (zero `mmap` on 32-bit!), hashes the exact ciphertext bytes
 *    against `header.slot_hashes[s]` in constant time (`MessageDigest.isEqual`), and ONLY then decrypts in-place
 *    in `256-KiB` slices via Conscrypt `AES/CTR/NoPadding` (never `"BC"`).
 * 3. **TDLib 4-MiB Range Grid:** Rounds `DownloadFile(fileId, priority = 32, offset, limit)` to `4-MiB` slot
 *    boundaries (`8192 + (s & ~3) * 1_048_576`) to suppress fine-grained intro/seek fingerprinting.
 * 4. **Exact `real_total_size` Cap & Off-Heap Key Hygiene:** Rejects truncated/overallocated extents via
 *    `TeleportCryptoV2.validateSlabExtents`, verifies `key_check_value` before decrypting, stores keys in
 *    `TeleportCryptoV2.SecretBytes` (zeroized on `release()`), and caps output strictly at `real_total_size`.
 * 5. **3-Slab Local Storage Window (`<= 576 MiB`):** Checks free space via `StorageManager.getAllocatableBytes()`
 *    (API 26+, `StatFs` fallback API 24–25; never `File.length()`) and evicts older slabs cleanly.
 */
@UnstableApi
class SlabDataSource(
    val selectedSource: SlabSourceManifest,
    private val transport: SlabTransport,
    maxRetainedSlabs: Int = DEFAULT_MAX_RETAINED_SLABS
) : BaseDataSource(/* isNetwork = */ true) {

    constructor(
        context: Context,
        tdLibManager: TdLibManager,
        authClient: TeleportAuthClient,
        source: SlabSourceManifest
    ) : this(
        selectedSource = source,
        transport = TdLibSlabTransport(tdLibManager = tdLibManager, authClient = authClient),
        maxRetainedSlabs = computeSafeMaxRetainedSlabs(queryAllocatableCacheBytes(context))
    )

    companion object {
        const val STREAM_ENC_AES_256_CTR_V2 = "aes-256-ctr-v2"
        const val DELIVERY_MODE_BOT_BRIDGE = "bot_bridge"

        const val SLAB_HEADER_SIZE_LONG: Long = TeleportCryptoV2.SLAB_HEADER_SIZE.toLong() // 8,192 B
        const val SLAB_SLOT_SIZE_LONG: Long = TeleportCryptoV2.SLAB_SLOT_SIZE.toLong() // 1,048,576 B (1 MiB)
        const val SLAB_TOTAL_SIZE_LONG: Long = TeleportCryptoV2.SLAB_TOTAL_SIZE.toLong() // 201,334,784 B
        const val IO_BUFFER_256_KIB: Int = 256 * 1024 // 262,144 B reused in-place ByteBuffer (zero mmap)
        const val DECRYPT_SCRATCH_64_KIB: Int = 64 * 1024 // 65,536 B fallback scratch buffer if provider rejects direct-buffer overlap
        const val TDLIB_RANGE_GRID_SLOTS: Int = 4 // 4-MiB TDLib download grid (s & ~3)
        const val TDLIB_DOWNLOAD_PRIORITY: Int = 32
        const val DEFAULT_MAX_RETAINED_SLABS: Int = 3 // <= 576 MiB local Fire TV window
        const val LOW_STORAGE_TWO_SLABS_THRESHOLD_BYTES: Long = 768L * 1024L * 1024L
        const val CRITICAL_STORAGE_ONE_SLAB_THRESHOLD_BYTES: Long = 384L * 1024L * 1024L
        const val STALL_WATCHDOG_TIMEOUT_MS: Long = 6_000L
        const val MAX_OFFLINE_WAIT_MS: Long = 45_000L
        const val UPDATE_WAIT_POLL_SLICE_MS: Long = 250L
        const val MAX_STALL_RETRIES_PER_WAIT: Int = 5

        private val botStartedProbeUntilMs = AtomicLong(0L)

        fun armBotStartedProbe(windowMs: Long = 90_000L) {
            val target = System.currentTimeMillis() + windowMs.coerceIn(5_000L, 180_000L)
            botStartedProbeUntilMs.updateAndGet { cur -> maxOf(cur, target) }
        }

        fun isBotStartedProbeArmed(): Boolean =
            System.currentTimeMillis() < botStartedProbeUntilMs.get()

        fun clearBotStartedProbe() {
            botStartedProbeUntilMs.set(0L)
        }

        internal fun isFileReferenceExpiredErrorMessage(message: String?): Boolean {
            val upper = (message ?: "").uppercase(Locale.ROOT)
            return upper.contains("FILE_REFERENCE") ||
                upper.contains("FILE REFERENCE") ||
                upper.contains("FILE_ID_INVALID") ||
                (upper.contains("FILE") && upper.contains("EXPIRED"))
        }

        private val SLOT_HASH_PREFIX_BYTES = "teleport:v1:slot:".toByteArray(Charsets.UTF_8)
        private val ZERO_BLOCK = ByteArray(16384) // Immutable 16-KiB zero block for fast bulk zeroing
        private val ZERO_KEY_32 = ByteArray(32)
        private val ZERO_IV_16 = ByteArray(16)

        /**
         * Computes the `4-MiB` TDLib range-grid window (`docs/CONTRACT.md` §3.1.2):
         * `alignedSlot = slotIndex and 3.inv()` (`s & ~3`)
         * `alignedOffset = 8192 + alignedSlot * 1_048_576`
         * `alignedLimit = min(4, 192 - alignedSlot) * 1_048_576`
         */
        fun computeAligned4MiBDownloadRange(slotIndex: Int): SlabDownloadRange {
            require(slotIndex in 0 until TeleportCryptoV2.SLAB_SLOTS_PER_SLAB) {
                "Invalid slab slotIndex: $slotIndex"
            }
            val alignedSlot = slotIndex and (TDLIB_RANGE_GRID_SLOTS - 1).inv()
            val windowSlots = minOf(
                TDLIB_RANGE_GRID_SLOTS,
                TeleportCryptoV2.SLAB_SLOTS_PER_SLAB - alignedSlot
            )
            val physicalOffset = SLAB_HEADER_SIZE_LONG + alignedSlot.toLong() * SLAB_SLOT_SIZE_LONG
            val limitBytes = windowSlots.toLong() * SLAB_SLOT_SIZE_LONG
            return SlabDownloadRange(
                alignedSlotStart = alignedSlot,
                slotCount = windowSlots,
                physicalOffset = physicalOffset,
                limitBytes = limitBytes
            )
        }

        /**
         * Queries allocatable bytes in `context.cacheDir` via `StorageManager.getAllocatableBytes()`
         * (API 26+, `StatFs.availableBytes` fallback on Fire OS 6 API 25) — NEVER `File.length()`.
         */
        fun queryAllocatableCacheBytes(context: Context): Long {
            val cacheDir = context.applicationContext.cacheDir
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val sm = context.applicationContext.getSystemService(StorageManager::class.java)
                    if (sm != null) {
                        val uuid = sm.getUuidForPath(cacheDir)
                        return sm.getAllocatableBytes(uuid)
                    }
                } catch (_e: Exception) {
                    // Fall through to StatFs
                }
            }
            return try {
                StatFs(cacheDir.absolutePath).availableBytes
            } catch (_e: Exception) {
                Long.MAX_VALUE
            }
        }

        fun computeSafeMaxRetainedSlabs(allocatableBytes: Long): Int {
            return when {
                allocatableBytes < CRITICAL_STORAGE_ONE_SLAB_THRESHOLD_BYTES -> 1
                allocatableBytes < LOW_STORAGE_TWO_SLABS_THRESHOLD_BYTES -> 2
                else -> DEFAULT_MAX_RETAINED_SLABS
            }
        }

        /**
         * Parses a decrypted `schema_version: 2` `media_sources` JSON payload (`docs/CONTRACT.md` §2.2).
         * Strictly rejects missing/invalid `key_check_value`, invalid `extents[]` bounds, or truncation.
         */
        fun parseSourcesManifestJson(jsonString: String): List<SlabSourceManifest> {
            val root = JSONObject(jsonString)
            val schemaVersion = root.optInt("schema_version", 1)
            require(schemaVersion == 2) {
                "SlabDataSource erfordert schema_version == 2 (erhalten: $schemaVersion)."
            }
            val arr = root.optJSONArray("sources") ?: JSONArray()
            val result = ArrayList<SlabSourceManifest>(arr.length())
            for (i in 0 until arr.length()) {
                val srcObj = arr.optJSONObject(i) ?: continue
                if (srcObj.optString("stream_enc", "").trim() == STREAM_ENC_AES_256_CTR_V2) {
                    result.add(parseSingleSourceObject(srcObj))
                }
            }
            require(result.isNotEmpty()) { "Keine gültigen aes-256-ctr-v2 Quellen in sources[] gefunden." }
            return result
        }

        fun parseSingleSourceObject(srcObj: JSONObject): SlabSourceManifest {
            val sourceId = srcObj.optString("source_id", "").trim()
            TeleportCryptoV2.requireValidContractId(sourceId, "source_id")

            val streamEnc = srcObj.optString("stream_enc", "").trim()
            require(streamEnc == STREAM_ENC_AES_256_CTR_V2) {
                "SlabDataSource unterstützt ausschließlich stream_enc='$STREAM_ENC_AES_256_CTR_V2' (erhalten: '$streamEnc')."
            }

            val masterKeyB64u = srcObj.optString("media_master_key", "").trim()
            val saltB64u = srcObj.optString("source_salt", "").trim()
            val kcvB64u = srcObj.optString("key_check_value", "").trim()
            val realTotalSize = srcObj.getLong("real_total_size")

            val extentsArr = srcObj.optJSONArray("extents")
                ?: throw IllegalArgumentException("extents[] fehlt in source_id=$sourceId")
            val rawExtents = ArrayList<TeleportCryptoV2.SlabExtentDescriptor>(extentsArr.length())
            for (i in 0 until extentsArr.length()) {
                val eObj = extentsArr.getJSONObject(i)
                require(!eObj.has("uri")) {
                    "Vertragsverletzung (§2.2): extents[$i] darf keine harte 'uri' enthalten."
                }
                rawExtents.add(
                    TeleportCryptoV2.SlabExtentDescriptor(
                        slabId = eObj.getString("slab_id").trim(),
                        slabRootHex = eObj.getString("slab_root_hex").trim(),
                        slotStart = eObj.getInt("slot_start"),
                        slotCount = eObj.getInt("slot_count")
                    )
                )
            }

            val langsArr = srcObj.optJSONArray("languages")
            val languages = ArrayList<String>()
            if (langsArr != null) {
                for (i in 0 until langsArr.length()) {
                    val lang = langsArr.optString(i, "").trim()
                    if (lang.isNotEmpty()) languages.add(lang)
                }
            }

            val masterKeyBytes = TeleportCryptoV2.decodeBase64Url(masterKeyB64u)
            val saltBytes = TeleportCryptoV2.decodeBase64Url(saltB64u)
            val kcvBytes = TeleportCryptoV2.decodeBase64Url(kcvB64u)

            return SlabSourceManifest.createAndValidate(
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
                origMimeType = srcObj.optString("orig_mime_type", "video/x-matroska"),
                realTotalSize = realTotalSize,
                mediaMasterKey32 = masterKeyBytes,
                sourceSalt16 = saltBytes,
                keyCheckValue16 = kcvBytes,
                rawExtents = rawExtents
            )
        }

        internal fun newConscryptAesCtrCipher(): Cipher {
            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            val cipher = if (prov != null) {
                Cipher.getInstance("AES/CTR/NoPadding", prov)
            } else {
                Cipher.getInstance("AES/CTR/NoPadding")
            }
            check(cipher.provider.name != "BC") { "Forbidden BouncyCastle provider for AES/CTR/NoPadding" }
            return cipher
        }

        internal fun newConscryptSha256(): MessageDigest {
            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            val md = if (prov != null) {
                MessageDigest.getInstance("SHA-256", prov)
            } else {
                MessageDigest.getInstance("SHA-256")
            }
            check(md.provider.name != "BC") { "Forbidden BouncyCastle provider for SHA-256" }
            return md
        }

        internal fun zeroizeDirectBuffer(buf: ByteBuffer) {
            val dup = buf.duplicate()
            dup.clear()
            zeroizeRemaining(dup)
        }

        internal fun zeroizeDirectBufferRange(buf: ByteBuffer, startOffset: Int, endExclusive: Int) {
            val cap = buf.capacity()
            val safeStart = startOffset.coerceIn(0, cap)
            val safeEnd = endExclusive.coerceIn(safeStart, cap)
            if (safeStart >= safeEnd) return
            val dup = buf.duplicate()
            dup.clear()
            dup.limit(safeEnd)
            dup.position(safeStart)
            zeroizeRemaining(dup)
        }

        private fun zeroizeRemaining(dup: ByteBuffer) {
            var remaining = dup.remaining()
            while (remaining > 0) {
                val chunk = minOf(remaining, ZERO_BLOCK.size)
                dup.put(ZERO_BLOCK, 0, chunk)
                remaining -= chunk
            }
        }
    }

    /**
     * 4-MiB aligned TDLib download window descriptor.
     */
    data class SlabDownloadRange(
        val alignedSlotStart: Int,
        val slotCount: Int,
        val physicalOffset: Long,
        val limitBytes: Long
    ) {
        val physicalEndExclusive: Long get() = physicalOffset + limitBytes
    }

    /**
     * Single validated extent inside a `schema_version: 2` `sources[]` entry (no `uri`!).
     */
    data class SlabExtentSpec(
        val extentIndex: Int,
        val slabId: String,
        val slabRootHex: String,
        val slotStart: Int,
        val slotCount: Int,
        val logicalStartOffset: Long,
        val logicalEndExclusive: Long
    ) {
        val byteSpan: Long get() = slotCount.toLong() * SLAB_SLOT_SIZE_LONG
    }

    /**
     * Memory-safe manifest for an `aes-256-ctr-v2` source (NOT a `data class` — keys never leak in `toString()`).
     * Holds `media_master_key` strictly off-heap in `TeleportCryptoV2.SecretBytes`.
     */
    class SlabSourceManifest private constructor(
        val sourceId: String,
        val zone: String,
        val accountSlot: Int,
        val deliveryMode: String,
        val resolution: String,
        val hdr: String,
        val codec: String,
        val languages: List<String>,
        val dcId: Int,
        val targetReplicas: Int,
        val origMimeType: String,
        val realTotalSize: Long,
        val mediaMasterKey: TeleportCryptoV2.SecretBytes,
        val sourceSalt: ByteArray,
        val keyCheckValue: ByteArray,
        val extents: List<SlabExtentSpec>
    ) : AutoCloseable {

        override fun close() {
            mediaMasterKey.close()
            Arrays.fill(sourceSalt, 0.toByte())
            Arrays.fill(keyCheckValue, 0.toByte())
        }

        override fun toString(): String =
            "SlabSourceManifest[sourceId=$sourceId, extents=${extents.size}, realTotalSize=$realTotalSize, key=REDACTED]"

        companion object {
            /**
             * Validates IDs, `key_check_value` (constant-time), `extents[]` bounds/anti-truncation,
             * takes ownership of `mediaMasterKey32` into off-heap `SecretBytes` and zeroizes the input array.
             */
            fun createAndValidate(
                sourceId: String,
                origMimeType: String,
                realTotalSize: Long,
                mediaMasterKey32: ByteArray,
                sourceSalt16: ByteArray,
                keyCheckValue16: ByteArray,
                rawExtents: List<TeleportCryptoV2.SlabExtentDescriptor>,
                zone: String = "eu-central",
                accountSlot: Int = 1,
                deliveryMode: String = DELIVERY_MODE_BOT_BRIDGE,
                resolution: String = "",
                hdr: String = "",
                codec: String = "",
                languages: List<String> = emptyList(),
                dcId: Int = 2,
                targetReplicas: Int = 3
            ): SlabSourceManifest {
                try {
                    TeleportCryptoV2.requireValidContractId(sourceId, "source_id")
                    require(mediaMasterKey32.size == TeleportCryptoV2.RAW_KEY_BYTES) {
                        "media_master_key muss exakt 32 Bytes lang sein."
                    }
                    require(sourceSalt16.size == 16) {
                        "source_salt muss exakt 16 Bytes lang sein."
                    }
                    require(keyCheckValue16.size == 16) {
                        "key_check_value muss exakt 16 Bytes lang sein."
                    }

                    // Contract §3.1.1: Verify key_check_value in constant time BEFORE any decryption!
                    if (!TeleportCryptoV2.verifyKeyCheckValue(mediaMasterKey32, sourceSalt16, keyCheckValue16)) {
                        throw SecurityException("SLAB_KCV_MISMATCH")
                    }

                    // Contract §2.2: Anti-Truncation, Bounds, Overlap & Root-Conflict check
                    TeleportCryptoV2.validateSlabExtents(rawExtents, realTotalSize)

                    val extentSpecs = ArrayList<SlabExtentSpec>(rawExtents.size)
                    var logicalCursor = 0L
                    for (idx in rawExtents.indices) {
                        val ext = rawExtents[idx]
                        val span = ext.slotCount.toLong() * SLAB_SLOT_SIZE_LONG
                        val endExcl = logicalCursor + span
                        extentSpecs.add(
                            SlabExtentSpec(
                                extentIndex = idx,
                                slabId = ext.slabId,
                                slabRootHex = ext.slabRootHex,
                                slotStart = ext.slotStart,
                                slotCount = ext.slotCount,
                                logicalStartOffset = logicalCursor,
                                logicalEndExclusive = endExcl
                            )
                        )
                        logicalCursor = endExcl
                    }

                    val secretKey = TeleportCryptoV2.SecretBytes.takeAndZeroize(mediaMasterKey32)
                    return SlabSourceManifest(
                        sourceId = sourceId,
                        zone = zone,
                        accountSlot = accountSlot,
                        deliveryMode = deliveryMode,
                        resolution = resolution,
                        hdr = hdr,
                        codec = codec,
                        languages = languages.toList(),
                        dcId = dcId,
                        targetReplicas = targetReplicas,
                        origMimeType = origMimeType,
                        realTotalSize = realTotalSize,
                        mediaMasterKey = secretKey,
                        sourceSalt = sourceSalt16.copyOf(),
                        keyCheckValue = keyCheckValue16.copyOf(),
                        extents = extentSpecs
                    )
                } catch (err: Throwable) {
                    Arrays.fill(mediaMasterKey32, 0.toByte())
                    throw err
                }
            }
        }
    }

    /**
     * Handle for a resolved slab file managed by a `SlabTransport`.
     */
    class ResolvedSlabHandle(
        val slabId: String,
        @Volatile var fileId: Int,
        @Volatile var chatId: Long,
        @Volatile var localMsgId: Long,
        @Volatile var localPath: String,
        @Volatile var expectedSize: Long = SLAB_TOTAL_SIZE_LONG
    )

    /**
     * Pluggable transport layer decoupling Media3 `SlabDataSource` verification/decryption
     * from TDLib/Worker I/O (enables pure-JVM unit tests + production TDLib streaming).
     */
    interface SlabTransport {
        @Throws(IOException::class)
        fun resolveSlab(slabId: String, forceRefresh: Boolean = false): ResolvedSlabHandle

        /**
         * Ensures the physical byte range `[physicalOffset, physicalOffset + length)` of `handle`
         * is downloaded and locally readable on disk (honoring TDLib sparse-file safety).
         * For payload reads, implementations receive already 4-MiB-aligned ranges.
         */
        @Throws(IOException::class)
        fun ensureRangeDownloaded(
            handle: ResolvedSlabHandle,
            physicalOffset: Long,
            length: Long,
            priority: Int = TDLIB_DOWNLOAD_PRIORITY
        ): File

        fun cancelDownload(fileId: Int)

        fun deleteLocalFile(fileId: Int)

        fun isOfflineOrReconnecting(): Boolean = false

        fun release() {}
    }

    /**
     * Production TDLib + Cloudflare Worker Bot-Bridge transport (`docs/CONTRACT.md` §3.1.2 & §6.1).
     *
     * - Requests delivery strictly via `slab_id` (NEVER raw `(channel_id, msg_id)`!).
     * - Enforces Hard Sparse-File Rule (`isDownloadingCompleted || [downloadOffset, downloadOffset + downloadedPrefixSize)`).
     * - Implements `FILE_REFERENCE_EXPIRED` self-heal (`refreshExpiredFileReference`, on 404 drops local
     *   cache & re-requests with `force_refresh: true`).
     */
    class TdLibSlabTransport(
        private val tdLibManager: TdLibManager,
        private val authClient: TeleportAuthClient,
        private val deliveryEndpointPath: String = "/api/v1/stream/request-slab"
    ) : SlabTransport {

        private class ActiveTdState(
            val handle: ResolvedSlabHandle,
            @Volatile var tdFile: TdApi.File,
            @Volatile var unregisterListener: (() -> Unit)? = null
        ) {
            val monitor = Object()

            @Volatile
            var activeOffset: Long = -1L

            @Volatile
            var activeLimit: Long = 0L

            @Volatile
            var isDownloading: Boolean = false

            @Volatile
            var lastProgressAtMs: Long = System.currentTimeMillis()

            @Volatile
            var lastObservedPrefix: Long = tdFile.local?.downloadedPrefixSize ?: 0L

            fun onFileUpdate(updated: TdApi.File) {
                synchronized(monitor) {
                    val prevPrefix = lastObservedPrefix
                    val prevOffset = tdFile.local?.downloadOffset ?: 0L
                    val newPrefix = updated.local?.downloadedPrefixSize ?: 0L
                    val newOffset = updated.local?.downloadOffset ?: 0L
                    if (newOffset != prevOffset || updated.local?.isDownloadingCompleted == true || newPrefix > prevPrefix) {
                        lastProgressAtMs = System.currentTimeMillis()
                    }
                    lastObservedPrefix = newPrefix
                    tdFile = updated
                    val path = updated.local?.path?.trim().orEmpty()
                    if (path.isNotEmpty()) {
                        handle.localPath = path
                    }
                    monitor.notifyAll()
                }
            }
        }

        private val statesBySlabId = ConcurrentHashMap<String, ActiveTdState>()
        private val cleanupScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val released = AtomicBoolean(false)
        private val unregisterNetworkRestoredListener: () -> Unit =
            tdLibManager.registerNetworkRestoredListener {
                val now = System.currentTimeMillis()
                for (st in statesBySlabId.values) {
                    synchronized(st.monitor) {
                        st.lastProgressAtMs = now
                        st.monitor.notifyAll()
                    }
                }
            }

        override fun isOfflineOrReconnecting(): Boolean = tdLibManager.isOfflineOrReconnecting()

        @Throws(IOException::class)
        override fun resolveSlab(slabId: String, forceRefresh: Boolean): ResolvedSlabHandle {
            TeleportCryptoV2.requireValidContractId(slabId, "slab_id")
            checkNotInterrupted()

            val previousLocalState = statesBySlabId[slabId]
            if (!forceRefresh && previousLocalState != null) {
                return previousLocalState.handle
            }

            val ticket = try {
                requestSlabFromWorker(slabId, forceRefresh = forceRefresh)
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (offline: NetworkOfflineException) {
                if (previousLocalState != null && previousLocalState.handle.localPath.isNotBlank() && File(previousLocalState.handle.localPath).exists()) {
                    return previousLocalState.handle
                }
                throw offline
            } catch (botErr: BotChatNotStartedException) {
                throw botErr
            } catch (missingErr: ChunkSourceMissingException) {
                throw missingErr
            } catch (err: IOException) {
                if (previousLocalState != null && previousLocalState.handle.localPath.isNotBlank() && File(previousLocalState.handle.localPath).exists()) {
                    return previousLocalState.handle
                }
                if (tdLibManager.isOfflineOrReconnecting()) {
                    throw NetworkOfflineException(
                        "Netzwerkverbindung unterbrochen beim Anfordern von Slab '$slabId'.",
                        err
                    )
                }
                throw err
            }
            if (forceRefresh && previousLocalState != null) {
                statesBySlabId.remove(slabId)?.let { old ->
                    old.unregisterListener?.invoke()
                    old.unregisterListener = null
                }
            }
            val resolved = try {
                runBlockingInterruptibly {
                    tdLibManager.resolveChunkByTag(
                        correlationTag = ticket.correlationTag,
                        activeBotUsername = ticket.botUsername,
                        isFreshCopy = forceRefresh || !ticket.reused
                    )
                }
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (err: Throwable) {
                if (tdLibManager.isOfflineOrReconnecting()) {
                    throw NetworkOfflineException(
                        "Netzwerkverbindung unterbrochen beim Auflösen von Slab '$slabId'.",
                        err
                    )
                }
                if (!forceRefresh && ticket.reused) {
                    // Self-heal if Worker returned cached reused=true but local message was evicted -> 1x force_refresh=true
                    val freshTicket = requestSlabFromWorker(slabId, forceRefresh = true)
                    runBlockingInterruptibly {
                        tdLibManager.resolveChunkByTag(
                            correlationTag = freshTicket.correlationTag,
                            activeBotUsername = freshTicket.botUsername,
                            isFreshCopy = true
                        )
                    }
                } else {
                    throw IOException("Slab '$slabId' konnte nicht über TDLib aufgelöst werden: ${err.message}", err)
                }
            }

            val handle = ResolvedSlabHandle(
                slabId = slabId,
                fileId = resolved.file.id,
                chatId = resolved.chatId,
                localMsgId = resolved.localMsgId,
                localPath = resolved.file.local?.path?.trim().orEmpty(),
                expectedSize = SLAB_TOTAL_SIZE_LONG
            )
            val state = ActiveTdState(handle = handle, tdFile = resolved.file)
            state.unregisterListener = tdLibManager.registerFileProgressListener(resolved.file.id) { updated ->
                state.onFileUpdate(updated)
            }
            statesBySlabId.put(slabId, state)?.let { superseded ->
                superseded.unregisterListener?.invoke()
                superseded.unregisterListener = null
                synchronized(superseded.monitor) { superseded.monitor.notifyAll() }
            }
            return handle
        }

        @Throws(IOException::class)
        override fun ensureRangeDownloaded(
            handle: ResolvedSlabHandle,
            physicalOffset: Long,
            length: Long,
            priority: Int
        ): File {
            require(physicalOffset >= 0L && length > 0L && physicalOffset + length <= SLAB_TOTAL_SIZE_LONG) {
                "Slab download range out of bounds: offset=$physicalOffset, length=$length"
            }
            checkNotInterrupted()

            var state = statesBySlabId[handle.slabId]
                ?: throw IOException("Unbekannter Slab-Status für slab_id=${handle.slabId}")

            // Fast path: range already downloaded and file exists on disk
            if (isRangeLocallyAvailable(state.tdFile, physicalOffset, length)) {
                val f = File(state.tdFile.local?.path.orEmpty())
                if (f.exists()) return f
            }

            state = startOrSlideTdDownload(state, physicalOffset, length, priority)

            var stallRetries = 0
            var offlineWaitStartedAtMs = 0L
            while (true) {
                checkNotInterrupted()

                tdLibManager.getLatestFileState(state.tdFile.id)?.let { latest ->
                    state.onFileUpdate(latest)
                }

                if (isRangeLocallyAvailable(state.tdFile, physicalOffset, length)) {
                    val localPath = state.tdFile.local?.path?.trim().orEmpty()
                    val file = File(localPath)
                    if (localPath.isNotEmpty() && file.exists()) {
                        return file
                    }
                    // CacheDir eviction recovery: cancel, delete stale file, renew ref or redeliver
                    state = recoverAfterCacheEviction(state, physicalOffset, length, priority)
                    continue
                }

                val now = System.currentTimeMillis()
                if (tdLibManager.isOfflineOrReconnecting()) {
                    if (offlineWaitStartedAtMs == 0L) {
                        offlineWaitStartedAtMs = now
                    }
                    // Während kurzem WLAN-Wechsel / Reconnect weder Stall-Retries verbrennen noch sofort abbrechen
                    state.lastProgressAtMs = now
                    if (now - offlineWaitStartedAtMs >= MAX_OFFLINE_WAIT_MS) {
                        throw NetworkOfflineException(
                            "Netzwerkverbindung unterbrochen beim Laden von Slab ${handle.slabId} (Timeout nach ${MAX_OFFLINE_WAIT_MS / 1000L}s)."
                        )
                    }
                } else {
                    offlineWaitStartedAtMs = 0L
                    val stalledMs = now - state.lastProgressAtMs
                    if (stalledMs >= STALL_WATCHDOG_TIMEOUT_MS) {
                        stallRetries++
                        if (stallRetries > MAX_STALL_RETRIES_PER_WAIT) {
                            throw IOException(
                                "TDLib Download-Stall für Slab ${handle.slabId} bei Offset=$physicalOffset (len=$length)."
                            )
                        }
                        state = retryAfterStallOrExpiredRef(state, physicalOffset, length, priority)
                        continue
                    }
                }

                synchronized(state.monitor) {
                    if (!isRangeLocallyAvailable(state.tdFile, physicalOffset, length)) {
                        try {
                            state.monitor.wait(UPDATE_WAIT_POLL_SLICE_MS)
                        } catch (ie: InterruptedException) {
                            Thread.currentThread().interrupt()
                            throw InterruptedIOException("Slab-Download durch Seek/Release unterbrochen").apply {
                                initCause(ie)
                            }
                        }
                    }
                }
            }
        }

        private fun isRangeLocallyAvailable(tdFile: TdApi.File?, offset: Long, length: Long): Boolean {
            if (tdFile == null) return false
            val local = tdFile.local ?: return false
            if (local.path.isNullOrBlank()) return false
            if (local.isDownloadingCompleted) return true
            val dlStart = local.downloadOffset
            val dlEnd = dlStart + local.downloadedPrefixSize
            return offset >= dlStart && (offset + length) <= dlEnd
        }

        private fun startOrSlideTdDownload(
            state: ActiveTdState,
            offset: Long,
            limit: Long,
            priority: Int
        ): ActiveTdState {
            val needCancel = state.isDownloading &&
                (state.activeOffset != offset || state.activeLimit < limit)
            if (needCancel) {
                cancelDownload(state.tdFile.id)
                state.isDownloading = false
            }

            try {
                state.activeOffset = offset
                state.activeLimit = limit
                state.isDownloading = true
                state.lastProgressAtMs = System.currentTimeMillis()
                val started = runBlockingInterruptibly {
                    tdLibManager.downloadFileRange(
                        fileId = state.tdFile.id,
                        priority = priority,
                        offset = offset,
                        limit = limit,
                        synchronous = false
                    )
                }
                state.onFileUpdate(started)
                return state
            } catch (interrupted: InterruptedIOException) {
                state.isDownloading = false
                throw interrupted
            } catch (err: Throwable) {
                state.isDownloading = false
                if (isFileReferenceExpiredError(err)) {
                    val refreshedState = healExpiredFileReference(state)
                    refreshedState.activeOffset = offset
                    refreshedState.activeLimit = limit
                    refreshedState.isDownloading = true
                    refreshedState.lastProgressAtMs = System.currentTimeMillis()
                    try {
                        val started = runBlockingInterruptibly {
                            tdLibManager.downloadFileRange(
                                fileId = refreshedState.tdFile.id,
                                priority = priority,
                                offset = offset,
                                limit = limit,
                                synchronous = false
                            )
                        }
                        refreshedState.onFileUpdate(started)
                        return refreshedState
                    } catch (retryInterrupted: InterruptedIOException) {
                        refreshedState.isDownloading = false
                        throw retryInterrupted
                    } catch (retryErr: Throwable) {
                        refreshedState.isDownloading = false
                        if (tdLibManager.isOfflineOrReconnecting()) {
                            throw NetworkOfflineException(
                                "Netzwerkverbindung unterbrochen nach File-Reference-Refresh für Slab ${refreshedState.handle.slabId}.",
                                retryErr
                            )
                        }
                        throw IOException(
                            "TDLib DownloadFile nach File-Reference-Refresh fehlgeschlagen für Slab ${refreshedState.handle.slabId}: ${retryErr.message}",
                            retryErr
                        )
                    }
                }
                if (tdLibManager.isOfflineOrReconnecting()) {
                    throw NetworkOfflineException(
                        "Netzwerkverbindung unterbrochen beim Start von Slab ${state.handle.slabId}.",
                        err
                    )
                }
                throw IOException("TDLib DownloadFile fehlgeschlagen für Slab ${state.handle.slabId}: ${err.message}", err)
            }
        }

        private fun syncHandleFrom(target: ResolvedSlabHandle, source: ResolvedSlabHandle) {
            target.fileId = source.fileId
            target.chatId = source.chatId
            target.localMsgId = source.localMsgId
            target.localPath = source.localPath
            target.expectedSize = source.expectedSize
        }

        /**
         * Contract §6.1.3 `FILE_REFERENCE_EXPIRED` Self-Heal:
         * 1. Call `GetMessage(chatId, localMsgId)` via `refreshExpiredFileReference`.
         * 2. On `404` / message not found -> discard local cache & call delivery endpoint with `force_refresh: true`.
         */
        private fun healExpiredFileReference(state: ActiveTdState): ActiveTdState {
            return try {
                val freshFile = runBlockingInterruptibly {
                    tdLibManager.refreshExpiredFileReference(state.handle.chatId, state.handle.localMsgId)
                }
                state.unregisterListener?.invoke()
                state.tdFile = freshFile
                state.handle.fileId = freshFile.id
                state.handle.localPath = freshFile.local?.path?.trim().orEmpty()
                state.unregisterListener = tdLibManager.registerFileProgressListener(freshFile.id) { updated ->
                    state.onFileUpdate(updated)
                }
                state
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (_err: Throwable) {
                // Local message missing (404) or unrecoverable -> force_refresh: true via Worker!
                val freshHandle = resolveSlab(state.handle.slabId, forceRefresh = true)
                syncHandleFrom(state.handle, freshHandle)
                statesBySlabId[state.handle.slabId]
                    ?: throw IOException("Re-Delivery mit force_refresh=true fehlgeschlagen für Slab ${state.handle.slabId}")
            }
        }

        private fun recoverAfterCacheEviction(
            state: ActiveTdState,
            offset: Long,
            limit: Long,
            priority: Int
        ): ActiveTdState {
            cancelDownload(state.tdFile.id)
            deleteLocalFile(state.tdFile.id)
            val refreshed = healExpiredFileReference(state)
            return startOrSlideTdDownload(refreshed, offset, limit, priority)
        }

        private fun retryAfterStallOrExpiredRef(
            state: ActiveTdState,
            offset: Long,
            limit: Long,
            priority: Int
        ): ActiveTdState {
            cancelDownload(state.tdFile.id)
            state.isDownloading = false
            val oldFileId = state.tdFile.id
            val refreshed = try {
                val freshFile = runBlockingInterruptibly {
                    tdLibManager.refreshExpiredFileReference(state.handle.chatId, state.handle.localMsgId)
                }
                state.handle.fileId = freshFile.id
                if (freshFile.id != oldFileId) {
                    state.unregisterListener?.invoke()
                    state.unregisterListener = tdLibManager.registerFileProgressListener(freshFile.id) { updated ->
                        state.onFileUpdate(updated)
                    }
                }
                state.onFileUpdate(freshFile)
                state
            } catch (interrupted: InterruptedIOException) {
                throw interrupted
            } catch (err: Throwable) {
                if (TdLibManager.isMessageNotFoundError(err)) {
                    val freshHandle = resolveSlab(state.handle.slabId, forceRefresh = true)
                    syncHandleFrom(state.handle, freshHandle)
                    statesBySlabId[state.handle.slabId] ?: state
                } else {
                    state
                }
            }
            return startOrSlideTdDownload(refreshed, offset, limit, priority)
        }

        private fun isFileReferenceExpiredError(err: Throwable?): Boolean =
            isFileReferenceExpiredErrorMessage(err?.message)

        @Throws(IOException::class)
        private fun requestSlabFromWorker(
            slabId: String,
            forceRefresh: Boolean
        ): AesCtrMultiChunkDataSource.ChunkDeliveryTicket {
            val targetTgUserId = runBlockingInterruptibly {
                tdLibManager.ensureLoggedInTgUserId()
            }

            var deliveryTargetSynced = false
            var rateLimitRetries = 0
            val maxRateLimitRetries = 3
            var effectiveForceRefresh = forceRefresh
            var excludeBotUsername: String? = null

            while (true) {
                checkNotInterrupted()
                val payload = JSONObject().apply {
                    put("slab_id", slabId)
                    put("target_chat_id", targetTgUserId.toString())
                    if (effectiveForceRefresh) {
                        put("force_refresh", true)
                    }
                    if (!excludeBotUsername.isNullOrBlank()) {
                        put("exclude_bot_username", excludeBotUsername)
                    }
                    if (isBotStartedProbeArmed()) {
                        put("probe_started", true)
                    }
                }
                val response = runBlockingInterruptibly {
                    authClient.executeAuthenticatedRequestWithAutoRetry(
                        method = "POST",
                        path = deliveryEndpointPath,
                        bodyJson = payload.toString()
                    )
                }
                val parsed = response.json ?: try {
                    val t = response.bodyText.trim()
                    if (t.startsWith("{")) JSONObject(t) else null
                } catch (_e: Exception) {
                    null
                }
                val errorCode = parsed?.optString("error", "")?.trim().orEmpty()

                if (response.statusCode == 403 && errorCode == "TARGET_CHAT_MISMATCH" && !deliveryTargetSynced && targetTgUserId > 0L) {
                    deliveryTargetSynced = true
                    val reg = runBlockingInterruptibly {
                        authClient.registerSelfDeliveryTarget(tgUserId = targetTgUserId)
                    }
                    if (reg.isSuccessful) continue
                }

                if ((response.statusCode == 429 || errorCode == "RATE_LIMITED") && rateLimitRetries < maxRateLimitRetries) {
                    rateLimitRetries++
                    excludeBotUsername = excludeBotUsername
                        ?: tdLibManager.getCachedBotUsername().trim().removePrefix("@").ifEmpty { null }
                    effectiveForceRefresh = true
                    val retryMs = (parsed?.optLong("retry_after_ms", 1250L) ?: 1250L).coerceIn(300L, 10_000L) + 50L
                    runBlockingInterruptibly { delay(retryMs) }
                    continue
                }

                if (response.statusCode == 410 || errorCode == "CHUNK_SOURCE_MISSING") {
                    throw ChunkSourceMissingException(
                        "CHUNK_SOURCE_MISSING (HTTP ${response.statusCode}) für slab_id=$slabId: ${response.bodyText}"
                    )
                }

                if (errorCode == "BOT_CHAT_NOT_STARTED") {
                    val botUser = parsed?.optString("bot_username", "")?.trim().orEmpty()
                        .ifEmpty { tdLibManager.getCachedBotUsername() }
                    val cleanUser = botUser.removePrefix("@").filter { it.isLetterOrDigit() || it == '_' }
                    val rawStartUrl = parsed?.optString("bot_start_url", "")?.trim().orEmpty()
                    val validWorkerStartUrl = rawStartUrl.takeIf {
                        Regex("^https://t\\.me/[A-Za-z0-9_]{3,64}(?:\\?[A-Za-z0-9_=&%.-]{1,128})?$").matches(it)
                    }
                    val startUrl = validWorkerStartUrl
                        ?: if (cleanUser.isNotEmpty()) "https://t.me/$cleanUser?start=play" else ""
                    throw BotChatNotStartedException(
                        botStartUrl = startUrl,
                        botUsername = cleanUser,
                        message = "Bot-Chat noch nicht gestartet (403 Forbidden)."
                    )
                }

                if (errorCode == "D1_DAILY_WRITE_LIMIT_EXCEEDED") {
                    throw IOException(
                        "Cloudflare D1 Tages-Schreiblimit erreicht (Reset um 01:00 Uhr MEZ). Bereits lokal geladene Inhalte bleiben offline abspielbar."
                    )
                }

                if (errorCode == "PROTECT_CONTENT_ENABLED") {
                    throw IOException(
                        "Im Telegram-Speicherkanal ist „Inhalte schützen“ (protect_content) aktiv — bitte in den Kanaleinstellungen deaktivieren."
                    )
                }

                if (errorCode == "BOT_MISSING_CHANNEL_ADMIN") {
                    throw IOException(
                        "Dem Liefer-Bot fehlen Administrator-Rechte im Telegram-Speicherkanal. Bitte füge den Bot dort als Admin hinzu."
                    )
                }

                if (errorCode == "STORAGE_CHANNELS_EMPTY") {
                    throw IOException(
                        "Kein aktiver Speicherkanal konfiguriert — bitte im Setup Studio mindestens einen Speicherkanal aktivieren."
                    )
                }

                if (errorCode == "DEVICE_REVOKED") {
                    throw IOException(
                        "Dieses Gerät wurde gesperrt oder entfernt. Bitte kopple das Gerät unter „Konto → Geräte“ neu."
                    )
                }

                if (!response.isSuccessful || parsed == null) {
                    throw IOException("POST $deliveryEndpointPath HTTP ${response.statusCode}: ${response.bodyText}")
                }

                val tag = parsed.optString("correlation_tag", "").trim()
                if (!tag.startsWith("tp:")) {
                    throw IOException("Ungültiger correlation_tag für slab_id=$slabId: ${response.bodyText}")
                }
                clearBotStartedProbe()
                val botUsername = if (parsed.isNull("bot_username")) {
                    null
                } else {
                    parsed.optString("bot_username", "").trim().ifEmpty { null }
                }
                if (!botUsername.isNullOrBlank()) {
                    tdLibManager.notifyActiveBotUsername(botUsername)
                }
                return AesCtrMultiChunkDataSource.ChunkDeliveryTicket(
                    correlationTag = tag,
                    botUsername = botUsername,
                    reused = parsed.optBoolean("reused", false)
                )
            }
        }

        override fun cancelDownload(fileId: Int) {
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
                if (wasInterrupted) Thread.currentThread().interrupt()
            }
        }

        override fun deleteLocalFile(fileId: Int) {
            if (fileId == 0) return
            cleanupScope.launch {
                tdLibManager.cancelDownloadFile(fileId, onlyIfPending = false)
                tdLibManager.deleteTdFile(fileId)
            }
        }

        override fun release() {
            if (!released.compareAndSet(false, true)) return
            try {
                unregisterNetworkRestoredListener()
            } catch (_e: Exception) {
            }
            val snapshot = statesBySlabId.values.toList()
            statesBySlabId.clear()
            for (st in snapshot) {
                st.unregisterListener?.invoke()
                st.unregisterListener = null
                synchronized(st.monitor) { st.monitor.notifyAll() }
                if (st.isDownloading) {
                    cancelDownload(st.tdFile.id)
                }
            }
            cleanupScope.cancel()
        }

        @Throws(InterruptedIOException::class)
        private fun checkNotInterrupted() {
            if (released.get() || Thread.currentThread().isInterrupted) {
                throw InterruptedIOException("SlabTransport operation interrupted")
            }
        }

        @Throws(InterruptedIOException::class)
        private fun <T> runBlockingInterruptibly(block: suspend CoroutineScope.() -> T): T {
            checkNotInterrupted()
            return try {
                runBlocking(Dispatchers.IO, block)
            } catch (ie: InterruptedException) {
                Thread.currentThread().interrupt()
                throw InterruptedIOException("TDLib call interrupted during seek").apply { initCause(ie) }
            } catch (iio: InterruptedIOException) {
                Thread.currentThread().interrupt()
                throw iio
            }
        }
    }

    /**
     * Pure-JVM Verify-before-Decrypt streaming engine shared by `SlabDataSource` and JVM JUnit tests.
     * Contains ZERO Android framework calls (`Uri`, `Context`, `org.json`).
     */
    class SlabVerifyDecryptReader(
        val source: SlabSourceManifest,
        private val transport: SlabTransport,
        private val maxRetainedSlabs: Int = DEFAULT_MAX_RETAINED_SLABS
    ) : AutoCloseable {

        private class VerifiedSlabSession(
            val slabId: String,
            val slabIdBytes: ByteArray,
            val slabRootHex: String,
            val handle: ResolvedSlabHandle,
            var verifiedSlotHashes: List<ByteArray>? = null,
            var randomAccessFile: RandomAccessFile? = null,
            var fileChannel: FileChannel? = null,
            var openedPath: String? = null
        ) {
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
                    openedPath = null
                }
            }
        }

        // Derived AES-256-CTR v2 key material held strictly off-heap in SecretBytes (zeroized on release())
        private val encKeySecret: TeleportCryptoV2.SecretBytes
        private val streamIvSecret: TeleportCryptoV2.SecretBytes

        // Reused Conscrypt crypto instances (never "BC")
        private val aesCtrCipher: Cipher = newConscryptAesCtrCipher()
        private val slotSha256: MessageDigest = newConscryptSha256()

        // Reused 256-KiB direct ByteBuffer for FileChannel.read() & Pass 1 hashing (ZERO mmap!)
        private val ioBuffer256KiB: ByteBuffer = ByteBuffer.allocateDirect(IO_BUFFER_256_KIB)

        // Off-heap 1-MiB buffer for TOCTOU-free Verify-before-Decrypt & direct in-place slice decryption
        private val verifiedSlotBuffer1MiB: ByteBuffer = ByteBuffer.allocateDirect(TeleportCryptoV2.SLAB_SLOT_SIZE)

        // Lazily allocated 64-KiB direct scratch buffer used ONLY if a JCA provider rejects identical direct-buffer slices
        private var decryptScratchBuffer64KiB: ByteBuffer? = null
        internal var directInPlaceSupported: Boolean = true

        // Extent-scoped cached SecretKeySpec & stream IV (avoids per-slot reallocations on sequential slots;
        // deterministically cleared & zeroized on extent switch and in release()/close()).
        private var activeExtentIndexForKey: Int = -1
        private var activeExtentKeySpec: SecretKeySpec? = null
        private var activeExtentStreamIv: ByteArray? = null
        internal var keySpecAllocationCountForTest: Int = 0

        // Currently cached verified & decrypted slot coordinates
        private var cachedSlotSlabId: String? = null
        private var cachedSlotPhysicalIndex: Int = -1
        private var cachedSlotLogicalStart: Long = -1L
        private var cachedSlotValidLength: Int = 0

        // Open verified slab sessions with bounded LRU eviction (<= 3 slabs / <= 576 MiB)
        private val slabSessions = LinkedHashMap<String, VerifiedSlabSession>(8, 0.75f, true)
        private val ioLock = Any()
        private val isReleased = AtomicBoolean(false)

        // Active Media3 DataSpec cursor state
        var currentLogicalPosition: Long = 0L
            private set
        var bytesRemaining: Long = 0L
            private set

        init {
            require(maxRetainedSlabs >= 1) { "maxRetainedSlabs must be >= 1" }
            val masterKeyCopy = source.mediaMasterKey.copyOut()
            var mat: TeleportCryptoV2.MediaCtrV2Material? = null
            try {
                if (!TeleportCryptoV2.verifyKeyCheckValue(masterKeyCopy, source.sourceSalt, source.keyCheckValue)) {
                    throw SecurityException("SLAB_KCV_MISMATCH")
                }
                mat = TeleportCryptoV2.deriveMediaCtrV2Material(masterKeyCopy, source.sourceSalt)
                val encKeyLocal = TeleportCryptoV2.SecretBytes.takeAndZeroize(mat.encKey)
                val streamIvLocal = try {
                    TeleportCryptoV2.SecretBytes.takeAndZeroize(mat.streamIv)
                } catch (t: Throwable) {
                    encKeyLocal.close()
                    throw t
                }
                encKeySecret = encKeyLocal
                streamIvSecret = streamIvLocal
            } finally {
                Arrays.fill(masterKeyCopy, 0.toByte())
                mat?.let {
                    Arrays.fill(it.encKey, 0.toByte())
                    Arrays.fill(it.streamIv, 0.toByte())
                    Arrays.fill(it.nonce8, 0.toByte())
                    Arrays.fill(it.keyCheckValue, 0.toByte())
                }
            }
        }

        /**
         * Opens a logical byte range `[position, position + length)` capped strictly at `source.realTotalSize`.
         * Immediately verifies the 8-KiB header of the starting slab when `bytesRemaining > 0`.
         */
        @Throws(IOException::class)
        fun openRange(position: Long, length: Long): Long = synchronized(ioLock) {
            checkNotInterrupted()
            val realTotal = source.realTotalSize
            if (position < 0L || position > realTotal) {
                throw IndexOutOfBoundsException("Read position $position out of range [0, $realTotal]")
            }
            if (length != C.LENGTH_UNSET.toLong() && length < 0L) {
                throw IllegalArgumentException("Negative requested length: $length")
            }

            currentLogicalPosition = position
            val available = realTotal - position
            bytesRemaining = if (length != C.LENGTH_UNSET.toLong()) {
                minOf(length, available)
            } else {
                available
            }

            if (bytesRemaining > 0L) {
                val startExtent = findExtentByLogicalOffset(position)
                ensureSlabHeaderVerified(startExtent)
            }
            bytesRemaining
        }

        /**
         * Reads up to `length` verified & decrypted plaintext bytes into `buffer[offset .. offset + length)`.
         * Strictly terminates with `C.RESULT_END_OF_INPUT` at `bytesRemaining == 0` / `real_total_size`.
         */
        @Throws(IOException::class)
        fun readBytes(buffer: ByteArray, offset: Int, length: Int): Int {
            synchronized(ioLock) {
                if (length == 0) return 0
                if (bytesRemaining <= 0L || currentLogicalPosition >= source.realTotalSize) {
                    return C.RESULT_END_OF_INPUT
                }
                checkNotInterrupted()

                val extent = findExtentByLogicalOffset(currentLogicalPosition)
                val offsetInExtent = currentLogicalPosition - extent.logicalStartOffset
                val relativeSlot = (offsetInExtent / SLAB_SLOT_SIZE_LONG).toInt()
                val physicalSlotIndex = extent.slotStart + relativeSlot
                val offsetInSlot = (offsetInExtent % SLAB_SLOT_SIZE_LONG).toInt()

                ensureSlotVerifiedAndDecrypted(extent, physicalSlotIndex)

                val availableInSlot = cachedSlotValidLength - offsetInSlot
                if (availableInSlot <= 0) {
                    bytesRemaining = 0L
                    return C.RESULT_END_OF_INPUT
                }

                val toCopy = minOf(
                    length.toLong(),
                    bytesRemaining,
                    availableInSlot.toLong()
                ).toInt()
                if (toCopy <= 0) {
                    return C.RESULT_END_OF_INPUT
                }

                val view = verifiedSlotBuffer1MiB.duplicate()
                view.position(offsetInSlot)
                view.limit(offsetInSlot + toCopy)
                view.get(buffer, offset, toCopy)

                currentLogicalPosition += toCopy.toLong()
                bytesRemaining -= toCopy.toLong()
                return toCopy
            }
        }

        /**
         * Cancels in-flight downloads for open slab sessions on Media3 `close()` without losing
         * already-verified slab headers for rapid D-Pad seeks inside the same playback session.
         */
        fun closeRange() = synchronized(ioLock) {
            bytesRemaining = 0L
            for (session in slabSessions.values) {
                transport.cancelDownload(session.handle.fileId)
            }
        }

        /**
         * Full teardown: closes all FileChannels, cancels active downloads, zeroizes off-heap
         * buffers and derived key material (`SecretBytes`), and releases transport resources.
         */
        override fun close() = release()

        fun release() {
            if (!isReleased.compareAndSet(false, true)) return
            synchronized(ioLock) {
                bytesRemaining = 0L
                cachedSlotSlabId = null
                cachedSlotPhysicalIndex = -1
                cachedSlotLogicalStart = -1L
                cachedSlotValidLength = 0

                val sessions = slabSessions.values.toList()
                slabSessions.clear()
                for (session in sessions) {
                    session.closeChannelQuietly()
                    transport.cancelDownload(session.handle.fileId)
                }

                zeroizeDirectBuffer(ioBuffer256KiB)
                zeroizeDirectBuffer(verifiedSlotBuffer1MiB)
                decryptScratchBuffer64KiB?.let { zeroizeDirectBuffer(it) }
                decryptScratchBuffer64KiB = null
                clearCachedExtentKeyMaterial()
                try {
                    aesCtrCipher.init(
                        Cipher.DECRYPT_MODE,
                        SecretKeySpec(ZERO_KEY_32, "AES"),
                        IvParameterSpec(ZERO_IV_16)
                    )
                } catch (_e: Exception) {}
                encKeySecret.close()
                streamIvSecret.close()
                transport.release()
            }
        }

        fun findExtentByLogicalOffset(logicalOffset: Long): SlabExtentSpec {
            var low = 0
            var high = source.extents.size - 1
            while (low <= high) {
                val mid = (low + high) ushr 1
                val ext = source.extents[mid]
                when {
                    logicalOffset < ext.logicalStartOffset -> high = mid - 1
                    logicalOffset >= ext.logicalEndExclusive -> low = mid + 1
                    else -> return ext
                }
            }
            throw IndexOutOfBoundsException("Kein Extent für logicalOffset=$logicalOffset gefunden.")
        }

        /**
         * Header-First Verification (`docs/CONTRACT.md` §3.1.2):
         * Downloads `[0, 8192)`, reads via `FileChannel.read()` + reused `256-KiB` `ByteBuffer`,
         * and validates `slab_root_hex` + header fields (`magic="TPS1"`, `slot_count=192`, `slab_id`, etc.).
         */
        @Throws(IOException::class)
        private fun ensureSlabHeaderVerified(extent: SlabExtentSpec): VerifiedSlabSession {
            val existing = slabSessions[extent.slabId]
            if (existing != null && existing.verifiedSlotHashes != null) {
                return existing
            }

            val handle = existing?.handle ?: transport.resolveSlab(extent.slabId, forceRefresh = false)
            val session = existing ?: VerifiedSlabSession(
                slabId = extent.slabId,
                slabIdBytes = TeleportCryptoV2.hexToBytes(extent.slabId),
                slabRootHex = extent.slabRootHex,
                handle = handle
            ).also {
                slabSessions[extent.slabId] = it
                evictExcessSlabsIfNeeded(protectedSlabId = extent.slabId)
            }

            val headerBytes = ByteArray(TeleportCryptoV2.SLAB_HEADER_SIZE)
            var headerReadAttempt = 0
            try {
                while (true) {
                    val localFile = transport.ensureRangeDownloaded(
                        handle = session.handle,
                        physicalOffset = 0L,
                        length = SLAB_HEADER_SIZE_LONG,
                        priority = TDLIB_DOWNLOAD_PRIORITY
                    )
                    try {
                        val channel = ensureOpenFileChannel(session, localFile)
                        readExactIntoIoBuffer(channel, 0L, TeleportCryptoV2.SLAB_HEADER_SIZE)
                        ioBuffer256KiB.flip()
                        ioBuffer256KiB.get(headerBytes)
                        break
                    } catch (fnf: FileNotFoundException) {
                        session.closeChannelQuietly()
                        zeroizeDirectBuffer(ioBuffer256KiB)
                        if (headerReadAttempt++ >= 1) throw fnf
                    }
                }
            } finally {
                zeroizeDirectBuffer(ioBuffer256KiB)
            }

            val verifiedHashes = try {
                TeleportCryptoV2.verifySlabHeader8KiB(
                    header8KiB = headerBytes,
                    expectedSlabIdHex = extent.slabId,
                    expectedSlabRootHex = extent.slabRootHex
                )
            } catch (secErr: SecurityException) {
                evictCorruptSlab(extent.slabId)
                throw SlabIntegrityException(
                    slabId = extent.slabId,
                    reasonCode = secErr.message ?: "SLAB_HEADER_INVALID",
                    message = "8-KiB Slab-Header-Verifikation fehlgeschlagen.",
                    cause = secErr
                )
            }

            session.verifiedSlotHashes = verifiedHashes
            return session
        }

        /**
         * Strict Verify-before-Decrypt per `1-MiB` slot (`docs/CONTRACT.md` §3.1.2 & §3.1.3):
         * 1. Rounds TDLib download to `4-MiB` range grid (`8192 + (s & ~3) * 1 MiB`).
         * 2. Pass 1: Reads `4 × 256 KiB` via `FileChannel.read(ioBuffer256KiB)` (zero `mmap`),
         *    updates SHA-256 and copies verified ciphertext into off-heap `verifiedSlotBuffer1MiB`.
         *    Checks `slot_hashes[s]` in constant time (`MessageDigest.isEqual`).
         * 3. Pass 2 (ONLY if hash matched!): Decrypts `validBytesInSlot` in `<= 256-KiB` blocks
         *    in-place inside `ioBuffer256KiB` (`cipher.update(ioBuffer256KiB, ioBuffer256KiB.duplicate())`)
         *    using Conscrypt `AES/CTR/NoPadding` and zeroizes trailing CTR-padding bytes.
         */
        @Throws(IOException::class)
        private fun ensureSlotVerifiedAndDecrypted(
            extent: SlabExtentSpec,
            physicalSlotIndex: Int
        ) {
            if (cachedSlotSlabId == extent.slabId && cachedSlotPhysicalIndex == physicalSlotIndex) {
                return
            }

            val session = ensureSlabHeaderVerified(extent)
            val expectedSlotHash = session.verifiedSlotHashes!![physicalSlotIndex]

            // 1. Round TDLib download to 4-MiB range grid (s & ~3)
            val gridRange = computeAligned4MiBDownloadRange(physicalSlotIndex)

            // Invalidate previous slot coordinates BEFORE mutating verifiedSlotBuffer1MiB so any
            // exception during Pass 1/Pass 2 can NEVER leave stale metadata pointing at unverified ciphertext.
            invalidateCachedSlot()

            try {
                // 2. Pass 1 (Verify — 4 × 256 KiB via reused direct ByteBuffer, ZERO mmap, TOCTOU-free)
                val slotPhysicalStart = SLAB_HEADER_SIZE_LONG + physicalSlotIndex.toLong() * SLAB_SLOT_SIZE_LONG
                var slotReadAttempt = 0
                while (true) {
                    val localFile = transport.ensureRangeDownloaded(
                        handle = session.handle,
                        physicalOffset = gridRange.physicalOffset,
                        length = gridRange.limitBytes,
                        priority = TDLIB_DOWNLOAD_PRIORITY
                    )
                    try {
                        val channel = ensureOpenFileChannel(session, localFile)
                        slotSha256.reset()
                        slotSha256.update(SLOT_HASH_PREFIX_BYTES)
                        slotSha256.update(session.slabIdBytes)
                        slotSha256.update(((physicalSlotIndex ushr 8) and 0xFF).toByte())
                        slotSha256.update((physicalSlotIndex and 0xFF).toByte())

                        verifiedSlotBuffer1MiB.clear()
                        var subOffset = 0
                        while (subOffset < TeleportCryptoV2.SLAB_SLOT_SIZE) {
                            checkNotInterrupted()
                            val sliceLen = minOf(IO_BUFFER_256_KIB, TeleportCryptoV2.SLAB_SLOT_SIZE - subOffset)
                            readExactIntoIoBuffer(channel, slotPhysicalStart + subOffset.toLong(), sliceLen)
                            ioBuffer256KiB.flip()
                            // Hash directly from off-heap 256-KiB ByteBuffer (0 heap copies)
                            slotSha256.update(ioBuffer256KiB.duplicate())
                            // Store exact hashed ciphertext bytes in off-heap 1-MiB buffer
                            verifiedSlotBuffer1MiB.put(ioBuffer256KiB)
                            subOffset += sliceLen
                        }
                        break
                    } catch (fnf: FileNotFoundException) {
                        session.closeChannelQuietly()
                        zeroizeDirectBuffer(ioBuffer256KiB)
                        zeroizeDirectBuffer(verifiedSlotBuffer1MiB)
                        if (slotReadAttempt++ >= 1) throw fnf
                    }
                }

                val computedSlotHash = slotSha256.digest()
                if (!TeleportCryptoV2.constantTimeEquals(computedSlotHash, expectedSlotHash)) {
                    zeroizeDirectBuffer(ioBuffer256KiB)
                    zeroizeDirectBuffer(verifiedSlotBuffer1MiB)
                    invalidateCachedSlot()
                    evictCorruptSlab(extent.slabId)
                    throw SlabIntegrityException(
                        slabId = extent.slabId,
                        reasonCode = "SLAB_SLOT_HASH_MISMATCH",
                        message = "1-MiB Slot-Hash-Mismatch bei physicalSlot=$physicalSlotIndex (Verify-before-Decrypt abgebrochen)."
                    )
                }

                // 3. Pass 2 (Direct In-Place Slice Decrypt on verifiedSlotBuffer1MiB, capped at real_total_size)
                val slotLogicalStart = extent.logicalStartOffset +
                    (physicalSlotIndex - extent.slotStart).toLong() * SLAB_SLOT_SIZE_LONG
                val validBytesInSlot = minOf(
                    SLAB_SLOT_SIZE_LONG,
                    maxOf(0L, source.realTotalSize - slotLogicalStart)
                ).toInt()

                if (validBytesInSlot > 0) {
                    initAesCtrCipherForSlot(extent.extentIndex, slotLogicalStart)
                    decryptVerifiedSlot(extent.extentIndex, slotLogicalStart, validBytesInSlot)
                }

                // Zeroize any trailing CTR-padding bytes past real_total_size in the final slot + Pass-1 IO buffer
                if (validBytesInSlot < TeleportCryptoV2.SLAB_SLOT_SIZE) {
                    zeroizeDirectBufferRange(verifiedSlotBuffer1MiB, validBytesInSlot, TeleportCryptoV2.SLAB_SLOT_SIZE)
                }
                zeroizeDirectBuffer(ioBuffer256KiB)

                cachedSlotSlabId = extent.slabId
                cachedSlotPhysicalIndex = physicalSlotIndex
                cachedSlotLogicalStart = slotLogicalStart
                cachedSlotValidLength = validBytesInSlot
            } catch (t: Throwable) {
                invalidateCachedSlot()
                zeroizeDirectBuffer(ioBuffer256KiB)
                zeroizeDirectBuffer(verifiedSlotBuffer1MiB)
                throw t
            }
        }

        private fun ensureExtentKeyMaterial(extentIndex: Int) {
            if (activeExtentIndexForKey == extentIndex &&
                activeExtentKeySpec != null &&
                activeExtentStreamIv != null
            ) {
                return
            }
            clearCachedExtentKeyMaterial()
            val encKeyBytes = encKeySecret.copyOut()
            val keySpec = try {
                SecretKeySpec(encKeyBytes, "AES")
            } finally {
                Arrays.fill(encKeyBytes, 0.toByte())
            }
            val ivBytes = streamIvSecret.copyOut()
            activeExtentIndexForKey = extentIndex
            activeExtentKeySpec = keySpec
            activeExtentStreamIv = ivBytes
            keySpecAllocationCountForTest++
        }

        private fun clearCachedExtentKeyMaterial() {
            activeExtentIndexForKey = -1
            activeExtentKeySpec = null
            activeExtentStreamIv?.let { Arrays.fill(it, 0.toByte()) }
            activeExtentStreamIv = null
        }

        private fun initAesCtrCipherForSlot(extentIndex: Int, slotLogicalStart: Long) {
            ensureExtentKeyMaterial(extentIndex)
            val keySpec = activeExtentKeySpec!!
            val streamIvBytes = activeExtentStreamIv!!
            // slotLogicalStart is always an exact multiple of 1 MiB (divisible by 16 -> intraBlockSkip == 0)
            val seekParams = TeleportCryptoV2.computeCtrSeekParams(streamIvBytes, slotLogicalStart)
            try {
                check(seekParams.intraBlockSkip == 0) {
                    "Slot logical start must be 16-byte aligned: $slotLogicalStart"
                }
                aesCtrCipher.init(
                    Cipher.DECRYPT_MODE,
                    keySpec,
                    IvParameterSpec(seekParams.counterBlock)
                )
            } finally {
                Arrays.fill(seekParams.counterBlock, 0.toByte())
            }
        }

        @Throws(IOException::class)
        private fun decryptVerifiedSlot(
            extentIndex: Int,
            slotLogicalStart: Long,
            validBytesInSlot: Int
        ) {
            if (directInPlaceSupported) {
                var decPos = 0
                val ctSlice = verifiedSlotBuffer1MiB.duplicate()
                val ptSlice = verifiedSlotBuffer1MiB.duplicate()
                while (decPos < validBytesInSlot) {
                    checkNotInterrupted()
                    val chunkLen = minOf(IO_BUFFER_256_KIB, validBytesInSlot - decPos)
                    val endPos = decPos + chunkLen

                    ctSlice.clear()
                    ctSlice.position(decPos)
                    ctSlice.limit(endPos)

                    ptSlice.clear()
                    ptSlice.position(decPos)
                    ptSlice.limit(endPos)

                    val isLastSlice = endPos >= validBytesInSlot
                    val produced = try {
                        if (isLastSlice) {
                            aesCtrCipher.doFinal(ctSlice, ptSlice)
                        } else {
                            aesCtrCipher.update(ctSlice, ptSlice)
                        }
                    } catch (overlapErr: IllegalArgumentException) {
                        if (decPos == 0) {
                            // Provider rejected overlapping DirectBuffer slices before mutating ciphertext:
                            // fall back cleanly to a 64-KiB direct scratch buffer instead of 256 KiB.
                            directInPlaceSupported = false
                            initAesCtrCipherForSlot(extentIndex, slotLogicalStart)
                            decryptVerifiedSlotViaScratch64KiB(validBytesInSlot)
                            return
                        }
                        throw overlapErr
                    }
                    if (produced != chunkLen) {
                        throw IOException("Unexpected AES-CTR in-place output length: $produced != $chunkLen")
                    }
                    decPos = endPos
                }
            } else {
                decryptVerifiedSlotViaScratch64KiB(validBytesInSlot)
            }
        }

        @Throws(IOException::class)
        private fun decryptVerifiedSlotViaScratch64KiB(validBytesInSlot: Int) {
            val scratch = decryptScratchBuffer64KiB
                ?: ByteBuffer.allocateDirect(DECRYPT_SCRATCH_64_KIB).also { decryptScratchBuffer64KiB = it }
            try {
                var decPos = 0
                val ctSlice = verifiedSlotBuffer1MiB.duplicate()
                val ptDest = verifiedSlotBuffer1MiB.duplicate()
                while (decPos < validBytesInSlot) {
                    checkNotInterrupted()
                    val chunkLen = minOf(DECRYPT_SCRATCH_64_KIB, validBytesInSlot - decPos)
                    val endPos = decPos + chunkLen

                    ctSlice.clear()
                    ctSlice.position(decPos)
                    ctSlice.limit(endPos)

                    scratch.clear()
                    scratch.limit(chunkLen)

                    val isLastSlice = endPos >= validBytesInSlot
                    val produced = if (isLastSlice) {
                        aesCtrCipher.doFinal(ctSlice, scratch)
                    } else {
                        aesCtrCipher.update(ctSlice, scratch)
                    }
                    if (produced != chunkLen) {
                        throw IOException("Unexpected AES-CTR 64-KiB scratch output length: $produced != $chunkLen")
                    }

                    scratch.flip()
                    ptDest.clear()
                    ptDest.position(decPos)
                    ptDest.limit(endPos)
                    ptDest.put(scratch)

                    decPos = endPos
                }
            } finally {
                zeroizeDirectBuffer(scratch)
            }
        }

        @Throws(IOException::class)
        private fun readExactIntoIoBuffer(
            channel: FileChannel,
            fileOffset: Long,
            byteCount: Int
        ) {
            require(byteCount in 1..IO_BUFFER_256_KIB) {
                "Invalid readExactIntoIoBuffer size: $byteCount"
            }
            ioBuffer256KiB.clear()
            ioBuffer256KiB.limit(byteCount)
            var totalRead = 0
            while (totalRead < byteCount) {
                val n = try {
                    channel.read(ioBuffer256KiB, fileOffset + totalRead.toLong())
                } catch (cbi: ClosedByInterruptException) {
                    Thread.currentThread().interrupt()
                    throw InterruptedIOException("FileChannel.read interrupted during seek").apply { initCause(cbi) }
                } catch (cc: ClosedChannelException) {
                    throw IOException("Slab FileChannel wurde unerwartet geschlossen", cc)
                }
                if (n < 0) {
                    throw EOFException(
                        "Unerwartetes Dateiende beim Lesen von Slab bei Offset=${fileOffset + totalRead} (erwartet $byteCount B)."
                    )
                }
                if (n == 0) {
                    throw EOFException("0 Bytes von FileChannel gelesen bei Offset=${fileOffset + totalRead}.")
                }
                totalRead += n
            }
        }

        @Throws(FileNotFoundException::class)
        private fun ensureOpenFileChannel(session: VerifiedSlabSession, file: File): FileChannel {
            if (!file.exists()) {
                throw FileNotFoundException("Lokale Slab-Datei fehlt: ${file.absolutePath}")
            }
            val path = file.absolutePath
            val existing = session.fileChannel
            if (existing != null && existing.isOpen && session.openedPath == path) {
                return existing
            }
            session.closeChannelQuietly()
            val raf = RandomAccessFile(file, "r")
            val channel = raf.channel
            session.randomAccessFile = raf
            session.fileChannel = channel
            session.openedPath = path
            return channel
        }

        private fun evictExcessSlabsIfNeeded(protectedSlabId: String) {
            while (slabSessions.size > maxRetainedSlabs) {
                val eldestKey = slabSessions.keys.firstOrNull { it != protectedSlabId } ?: break
                val removed = slabSessions.remove(eldestKey) ?: continue
                if (cachedSlotSlabId == eldestKey) {
                    invalidateCachedSlot()
                }
                removed.closeChannelQuietly()
                transport.cancelDownload(removed.handle.fileId)
                transport.deleteLocalFile(removed.handle.fileId)
            }
        }

        private fun evictCorruptSlab(slabId: String) {
            if (cachedSlotSlabId == slabId) {
                invalidateCachedSlot()
            }
            val removed = slabSessions.remove(slabId) ?: return
            removed.closeChannelQuietly()
            transport.cancelDownload(removed.handle.fileId)
            transport.deleteLocalFile(removed.handle.fileId)
        }

        private fun invalidateCachedSlot() {
            cachedSlotSlabId = null
            cachedSlotPhysicalIndex = -1
            cachedSlotLogicalStart = -1L
            cachedSlotValidLength = 0
        }

        @Throws(InterruptedIOException::class)
        private fun checkNotInterrupted() {
            if (isReleased.get() || Thread.currentThread().isInterrupted) {
                throw InterruptedIOException("SlabDataSource operation interrupted by seek/release")
            }
        }
    }

    /**
     * Media3 `DataSource.Factory` tracking created `SlabDataSource` instances for clean `releaseAll()`.
     */
    class Factory(
        private val source: SlabSourceManifest,
        private val transportProvider: () -> SlabTransport,
        private val maxRetainedSlabs: Int = DEFAULT_MAX_RETAINED_SLABS
    ) : DataSource.Factory {

        constructor(
            context: Context,
            tdLibManager: TdLibManager,
            authClient: TeleportAuthClient,
            source: SlabSourceManifest
        ) : this(
            source = source,
            transportProvider = { TdLibSlabTransport(tdLibManager, authClient) },
            maxRetainedSlabs = computeSafeMaxRetainedSlabs(queryAllocatableCacheBytes(context))
        )

        private val created = ConcurrentHashMap.newKeySet<SlabDataSource>()

        override fun createDataSource(): DataSource {
            return SlabDataSource(
                selectedSource = source,
                transport = transportProvider(),
                maxRetainedSlabs = maxRetainedSlabs
            ).also { created.add(it) }
        }

        fun releaseAll() {
            val snapshot = created.toList()
            created.clear()
            for (ds in snapshot) {
                try {
                    ds.release()
                } catch (_e: Exception) {
                }
            }
        }
    }

    private val reader = SlabVerifyDecryptReader(
        source = selectedSource,
        transport = transport,
        maxRetainedSlabs = maxRetainedSlabs
    )

    @Volatile
    private var currentUri: Uri? = null

    private val isOpened = AtomicBoolean(false)

    @Throws(DataSourceException::class)
    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        currentUri = dataSpec.uri
        return try {
            val remaining = reader.openRange(dataSpec.position, dataSpec.length)
            isOpened.set(true)
            transferStarted(dataSpec)
            remaining
        } catch (oob: IndexOutOfBoundsException) {
            throw DataSourceException(oob, PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        } catch (interrupted: InterruptedIOException) {
            throw DataSourceException(interrupted, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        } catch (integrity: SlabIntegrityException) {
            throw DataSourceException(integrity, PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
        } catch (e: IOException) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
        } catch (e: Exception) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        }
    }

    @Throws(DataSourceException::class)
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        return try {
            val n = reader.readBytes(buffer, offset, length)
            if (n > 0) {
                bytesTransferred(n)
            }
            n
        } catch (interrupted: InterruptedIOException) {
            throw DataSourceException(interrupted, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        } catch (integrity: SlabIntegrityException) {
            throw DataSourceException(integrity, PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
        } catch (e: IOException) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
        } catch (e: Exception) {
            throw DataSourceException(e, PlaybackException.ERROR_CODE_IO_UNSPECIFIED)
        }
    }

    override fun getUri(): Uri? = currentUri

    override fun close() {
        reader.closeRange()
        currentUri = null
        if (isOpened.compareAndSet(true, false)) {
            transferEnded()
        }
    }

    fun release() {
        close()
        reader.release()
    }
}
