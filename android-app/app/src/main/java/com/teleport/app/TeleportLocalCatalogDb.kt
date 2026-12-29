package com.teleport.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import android.os.StatFs
import android.util.JsonReader
import android.util.JsonToken
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.StringReader
import java.nio.charset.CodingErrorAction
import java.security.DigestOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Arrays
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Teleport V1.4 – SQLCipher-Encrypted Local Catalog, FTS5 Search (`unicode61 remove_diacritics 2`) & Delta-Sync.
 *
 * Stored in `context.noBackupFilesDir/teleport_v2_catalog.db` encrypted with SQLCipher AES-256 using
 * a 32-byte KEK protected by `TeleportKeystoreVault` (AndroidKeyStore hardware-backed AES-GCM).
 * Plaintext `media_sources` / stream keys are NEVER persisted on disk.
 */
class TeleportLocalCatalogDb(
    context: Context,
    private val authClient: TeleportAuthClient = TeleportAuthClient(context),
    private val keystoreVault: TeleportKeystoreVault = authClient.keystoreVault
) {

    companion object {
        const val LEGACY_PLAINTEXT_DB_FILE_NAME = "teleport_v1_catalog.db"
        const val DB_FILE_NAME = "teleport_v2_catalog.db"
        const val DB_SCHEMA_VERSION = 2
        const val MIN_FREE_STORAGE_BYTES = 300L * 1024L * 1024L // 300 MB StatFs emergency brake
        const val MIN_STAGE_FREE_CACHE_BYTES = 32L * 1024L * 1024L // Minimum free space in cacheDir before chunk staging
        const val ORPHAN_STAGE_DIR_GRACE_WINDOW_MS = 30L * 60L * 1000L // 30 min grace window for active syncs
        internal const val R2_STAGE_DIR_PREFIX = "tp_r2_stage_"
        internal const val SNAP_STAGE_DIR_PREFIX = "tp_snap_stage_"
        const val MAX_R2_CHUNK_BYTES = 14L * 1024L * 1024L // Constant-RAM hard cap (< 15 MB) for 1-GB Fire TV
        const val MAX_STATIC_SNAPSHOT_PART_BYTES = 24L * 1024L * 1024L
        const val WAL_JOURNAL_BASE_RESERVE_BYTES = 16L * 1024L * 1024L
        const val MIN_PLAUSIBLE_WALL_CLOCK_MS = 1_577_836_800_000L // 2020-01-01T00:00:00Z (NTP pre-sync guard)
        const val MAX_SNAPSHOT_ITEMS_PER_CHUNK = 25_000
        const val MAX_JSON_NESTING_DEPTH = 32
        const val MAX_JSON_OBJECT_FIELDS = 256
        const val MAX_JSON_ARRAY_ELEMENTS = 1_024
        const val MAX_JSON_NODES_PER_ITEM = 4_096
        const val MAX_R2_MANIFEST_BYTES = 2 * 1024 * 1024
        const val DEFAULT_SYNC_BATCH_LIMIT = 100
        const val LARGE_BATCH_THRESHOLD = 10
        private const val MAX_SYNC_PAGES_PER_RUN = 100
        private const val MAX_RETRY_ATTEMPTS = 4
        private const val BASE_BACKOFF_MS = 1200L
        private const val MAX_BACKOFF_MS = 30_000L
        private const val META_FLAG_LEGACY_SOURCES_CLEANED = "legacy_plaintext_sources_cleaned"
        const val DEFAULT_SEARCH_PAGE_SIZE = 40
        private val jitterRandom = SecureRandom()

        private fun saturatingAdd(a: Long, b: Long): Long {
            val safeA = a.coerceAtLeast(0L)
            val safeB = b.coerceAtLeast(0L)
            return if (safeA > Long.MAX_VALUE - safeB) Long.MAX_VALUE else safeA + safeB
        }

        private fun JSONObject.optNonNull(key: String): Any? {
            if (!has(key) || isNull(key)) return null
            val v = opt(key)
            return if (v == null || v === JSONObject.NULL) null else v
        }

        private fun JSONObject.optNonNullString(key: String, fallback: String = ""): String {
            val v = optNonNull(key) ?: return fallback
            return when (v) {
                is String -> v
                else -> v.toString()
            }
        }

        private fun JSONObject.optNonNullDouble(key: String, fallback: Double = 0.0): Double {
            if (optNonNull(key) == null) return fallback
            val d = optDouble(key, fallback)
            return if (d.isNaN() || d.isInfinite()) fallback else d
        }

        fun computeSyncProgressPercent(
            syncedItemsCount: Int,
            estimatedTotalItems: Int?,
            currentRevisionId: Long,
            serverHeadRevisionId: Long,
            hasMore: Boolean
        ): Int? {
            if (!hasMore) return 100
            if (estimatedTotalItems != null && estimatedTotalItems > 0) {
                val pct = ((syncedItemsCount.coerceAtLeast(0).toLong() * 100L) / estimatedTotalItems.toLong()).toInt()
                return pct.coerceIn(0, 99)
            }
            if (serverHeadRevisionId > 0L) {
                val pct = ((currentRevisionId.coerceAtLeast(0L) * 100L) / serverHeadRevisionId).toInt()
                return pct.coerceIn(0, 99)
            }
            return null
        }

        @Volatile
        private var sqlCipherNativeLoaded = false

        private fun ensureSqlCipherLoaded() {
            if (!sqlCipherNativeLoaded) {
                synchronized(this) {
                    if (!sqlCipherNativeLoaded) {
                        System.loadLibrary("sqlcipher")
                        sqlCipherNativeLoaded = true
                    }
                }
            }
        }
    }

    data class CompositeCursor(
        val revisionId: Long,
        val mediaId: String
    )

    data class LocalSyncMeta(
        val dbEpochId: String,
        val lastRevisionId: Long,
        val lastMediaId: String,
        val lastSourcesRevisionId: Long,
        val lastEtag: String,
        val updatedAt: Long
    )

    data class SyncProgressUpdate(
        val syncedItemsCount: Int,
        val estimatedTotalItems: Int?,
        val percent: Int?,
        val pageNumber: Int,
        val currentRevisionId: Long,
        val serverHeadRevisionId: Long,
        val hasMore: Boolean,
        val snapshotMode: String? = null, // "r2" | "static" | null
        val chunkIndex: Int = 0,
        val totalChunks: Int = 0
    )

    data class DeltaSyncResult(
        val status: String, // "up_to_date_304", "synced", "pending_key_envelope", "paused_low_storage", "unpaired", "clock_not_synced", "error"
        val itemsUpserted: Int,
        val itemsDeleted: Int,
        val sourcesUpserted: Int,
        val epochResetTriggered: Boolean,
        val dbEpochId: String,
        val cursor: CompositeCursor,
        val totalCatalogCount: Int,
        val errorMessage: String? = null,
        val hasMore: Boolean = false,
        val httpStatusCode: Int = 0,
        val errorCode: String? = null,
        val botUsername: String? = null,
        val rotatedToKeyVersion: Int? = null,
        val missingKeyVersion: Int? = null
    )

    class InsufficientStorageException(val availableBytes: Long) :
        IOException("StatFs-Notbremse ausgelöst: Nur ${availableBytes / (1024 * 1024)} MB frei (mindestens 300 MB erforderlich).")

    private val appContext = context.applicationContext
    private val dbLock = Any()
    private val deltaSyncMutex = Mutex()
    private val maintenanceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val startupMaintenanceScheduled = AtomicBoolean(false)
    private val activeStageDirs: MutableSet<String> = Collections.newSetFromMap(ConcurrentHashMap())
    @Volatile
    private var ftsRowidBackfilled = false
    @Volatile
    private var supportOpenHelper: SupportSQLiteOpenHelper? = null
    private var activeDbKeyBytes: ByteArray? = null

    private fun purgeLegacyPlaintextDbFiles() {
        val dir = appContext.noBackupFilesDir
        val suffixes = arrayOf("", "-wal", "-shm", "-journal")
        for (suffix in suffixes) {
            try {
                val f = File(dir, "$LEGACY_PLAINTEXT_DB_FILE_NAME$suffix")
                if (f.exists()) f.delete()
            } catch (_e: Exception) {}
        }
    }

    private fun getOrCreateOpenHelper(): SupportSQLiteOpenHelper {
        supportOpenHelper?.let { return it }
        synchronized(dbLock) {
            supportOpenHelper?.let { return it }
            ensureSqlCipherLoaded()
            purgeLegacyPlaintextDbFiles()
            val dir = appContext.noBackupFilesDir
            if (!dir.exists()) {
                dir.mkdirs()
            }
            val dbFile = File(dir, DB_FILE_NAME)
            val dbKeyBytes = keystoreVault.getOrCreateLocalDbKey()
            var createdHelper: SupportSQLiteOpenHelper? = null
            var helperReady = false
            val helper = try {
                // Keep dbKeyBytes alive until close() because sqlcipher-android SupportOpenHelperFactory
                // stores the byte[] reference in SQLiteOpenHelper.mPassword without copying.
                val factory = SupportOpenHelperFactory(dbKeyBytes)
                val callback = object : SupportSQLiteOpenHelper.Callback(DB_SCHEMA_VERSION) {
                    override fun onConfigure(db: SupportSQLiteDatabase) {
                        onConfigureDb(db)
                    }

                    override fun onOpen(db: SupportSQLiteDatabase) {
                        onOpenDb(db)
                    }

                    override fun onCreate(db: SupportSQLiteDatabase) {
                        onCreateDb(db)
                    }

                    override fun onUpgrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) {
                        onUpgradeDb(db, oldVersion, newVersion)
                    }
                }
                val config = SupportSQLiteOpenHelper.Configuration.builder(appContext)
                    .name(dbFile.absolutePath)
                    .callback(callback)
                    .build()
                val h = factory.create(config)
                createdHelper = h
                // Force immediate SQLCipher open & schema creation before exposing helper.
                h.writableDatabase
                helperReady = true
                h
            } catch (err: Throwable) {
                try {
                    createdHelper?.close()
                } catch (_closeErr: Exception) {}
                throw err
            } finally {
                if (!helperReady) {
                    Arrays.fill(dbKeyBytes, 0.toByte())
                }
            }
            activeDbKeyBytes?.let { Arrays.fill(it, 0.toByte()) }
            activeDbKeyBytes = dbKeyBytes
            supportOpenHelper = helper
            return helper
        }
    }

    // Always open via writableDatabase so SQLCipher can run onCreate/onUpgrade/WAL setup on first open.
    private val writableDatabase: SupportSQLiteDatabase
        get() = getOrCreateOpenHelper().writableDatabase

    fun close() {
        synchronized(dbLock) {
            try {
                supportOpenHelper?.close()
            } catch (_e: Exception) {}
            supportOpenHelper = null
            activeDbKeyBytes?.let { Arrays.fill(it, 0.toByte()) }
            activeDbKeyBytes = null
            startupMaintenanceScheduled.set(false)
            ftsRowidBackfilled = false
        }
    }

    private fun onConfigureDb(db: SupportSQLiteDatabase) {
        try {
            db.enableWriteAheadLogging()
        } catch (_e: Exception) {}
        try {
            db.query("PRAGMA auto_vacuum = INCREMENTAL").use { it.moveToFirst() }
        } catch (_e: Exception) {}
        try {
            db.query("PRAGMA busy_timeout = 5000").use { it.moveToFirst() }
        } catch (_e: Exception) {}
    }

    private fun onOpenDb(@Suppress("UNUSED_PARAMETER") db: SupportSQLiteDatabase) {
        // Never block the Main-Thread (or initial resume read) with PRAGMA quick_check / legacy cleanup:
        // defer both to Dispatchers.IO once per DB open lifecycle.
        if (startupMaintenanceScheduled.compareAndSet(false, true)) {
            maintenanceScope.launch {
                runDeferredMaintenanceOnIo()
            }
        }
    }

    private fun runDeferredMaintenanceOnIo() {
        try {
            cleanupOrphanedSnapshotStageDirs()
        } catch (_e: Exception) {}
        synchronized(dbLock) {
            val helper = supportOpenHelper ?: return
            val db = try {
                helper.writableDatabase
            } catch (_e: Exception) {
                return
            }
            try {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS local_db_meta (
                        meta_key TEXT PRIMARY KEY,
                        meta_value TEXT NOT NULL
                    );
                    """.trimIndent()
                )
                val nowMs = System.currentTimeMillis()
                val lastQcMs = db.query(
                    "SELECT meta_value FROM local_db_meta WHERE meta_key = ? LIMIT 1",
                    arrayOf("last_quick_check_at")
                ).use { c -> if (c.moveToFirst()) c.getString(0)?.toLongOrNull() ?: 0L else 0L }
                if (nowMs - lastQcMs >= 24L * 60L * 60L * 1000L) {
                    db.query("PRAGMA quick_check(1)").use { it.moveToFirst() }
                    val cv = ContentValues().apply {
                        put("meta_key", "last_quick_check_at")
                        put("meta_value", nowMs.toString())
                    }
                    db.insert("local_db_meta", SQLiteDatabase.CONFLICT_REPLACE, cv)
                }
            } catch (_e: Exception) {}

            if (!db.isReadOnly) {
                try {
                    db.execSQL(
                        """
                        CREATE INDEX IF NOT EXISTS idx_local_media_catalog_year_type
                            ON media_catalog (is_deleted, media_type, release_year, updated_at DESC);
                        """.trimIndent()
                    )
                    db.execSQL(
                        """
                        CREATE INDEX IF NOT EXISTS idx_local_media_catalog_active_updated
                            ON media_catalog (is_deleted, updated_at DESC, revision_id DESC);
                        """.trimIndent()
                    )
                    db.execSQL(
                        """
                        CREATE INDEX IF NOT EXISTS idx_local_media_catalog_active_type_updated
                            ON media_catalog (is_deleted, media_type, updated_at DESC, revision_id DESC);
                        """.trimIndent()
                    )
                } catch (_e: Exception) {}
                try {
                    ensureFtsRowidMapLocked(db)
                } catch (_e: Exception) {}
                runLegacyPlaintextSourcesCleanupOnce(db)
            }
        }
    }

    private fun ensureFtsRowidMapLocked(db: SupportSQLiteDatabase) {
        if (ftsRowidBackfilled) return
        val tableExists = db.query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'media_catalog_fts_rowid' LIMIT 1",
            emptyArray()
        ).use { it.moveToFirst() }
        if (!tableExists) {
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS media_catalog_fts_rowid (
                    media_id TEXT PRIMARY KEY,
                    fts_rowid INTEGER NOT NULL
                );
                """.trimIndent()
            )
        }
        val hasRowsInMap = if (tableExists) {
            db.query("SELECT 1 FROM media_catalog_fts_rowid LIMIT 1", emptyArray()).use { it.moveToFirst() }
        } else {
            false
        }
        if (!hasRowsInMap) {
            val hasRowsInFts = db.query("SELECT 1 FROM media_catalog_fts LIMIT 1", emptyArray()).use { it.moveToFirst() }
            if (hasRowsInFts) {
                db.execSQL(
                    """
                    INSERT OR REPLACE INTO media_catalog_fts_rowid (media_id, fts_rowid)
                    SELECT media_id, rowid FROM media_catalog_fts;
                    """.trimIndent()
                )
            }
        }
        ftsRowidBackfilled = true
    }

    private fun deleteCatalogFtsEntry(db: SupportSQLiteDatabase, mediaId: String) {
        ensureFtsRowidMapLocked(db)
        var oldRowId: Long? = null
        db.query(
            "SELECT fts_rowid FROM media_catalog_fts_rowid WHERE media_id = ? LIMIT 1",
            arrayOf(mediaId)
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                oldRowId = cursor.getLong(0)
            }
        }
        if (oldRowId != null) {
            db.delete("media_catalog_fts", "rowid = ?", arrayOf(oldRowId.toString()))
            db.delete("media_catalog_fts_rowid", "media_id = ?", arrayOf(mediaId))
        }
    }

    private fun runLegacyPlaintextSourcesCleanupOnce(db: SupportSQLiteDatabase) {
        try {
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS local_db_meta (
                    meta_key TEXT PRIMARY KEY,
                    meta_value TEXT NOT NULL
                );
                """.trimIndent()
            )
            val alreadyCleaned = db.query(
                "SELECT meta_value FROM local_db_meta WHERE meta_key = ? LIMIT 1",
                arrayOf(META_FLAG_LEGACY_SOURCES_CLEANED)
            ).use { cursor ->
                cursor.moveToFirst() && cursor.getString(0) == "1"
            }
            if (alreadyCleaned) {
                return
            }

            val hasLegacyPlaintext = db.query(
                "SELECT 1 FROM media_sources WHERE decrypted_sources_json != '' LIMIT 1"
            ).use { cursor ->
                cursor.moveToFirst()
            }
            if (hasLegacyPlaintext) {
                // Strictly forbid any plaintext media_sources / stream keys in SQLite
                db.execSQL("UPDATE media_sources SET decrypted_sources_json = '' WHERE decrypted_sources_json != '';")
            }

            val cv = ContentValues().apply {
                put("meta_key", META_FLAG_LEGACY_SOURCES_CLEANED)
                put("meta_value", "1")
            }
            db.insert("local_db_meta", SQLiteDatabase.CONFLICT_REPLACE, cv)
        } catch (_e: Exception) {}
    }

    private fun onCreateDb(db: SupportSQLiteDatabase, isUpgrade: Boolean = false) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS local_db_meta (
                meta_key TEXT PRIMARY KEY,
                meta_value TEXT NOT NULL
            );
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS local_sync_meta (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                db_epoch_id TEXT NOT NULL DEFAULT '',
                last_revision_id INTEGER NOT NULL DEFAULT 0,
                last_media_id TEXT NOT NULL DEFAULT '',
                last_sources_revision_id INTEGER NOT NULL DEFAULT 0,
                last_etag TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL DEFAULT 0
            );
            """.trimIndent()
        )
        db.execSQL(
            """
            INSERT OR IGNORE INTO local_sync_meta (
                id, db_epoch_id, last_revision_id, last_media_id, last_sources_revision_id, last_etag, updated_at
            ) VALUES (1, '', 0, '', 0, '', 0);
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS media_catalog (
                media_id TEXT PRIMARY KEY,
                tmdb_id INTEGER NOT NULL,
                media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
                revision_id INTEGER NOT NULL,
                key_version INTEGER NOT NULL,
                is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
                encrypted_meta_b64u TEXT NOT NULL,
                decrypted_meta_json TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                original_title TEXT NOT NULL DEFAULT '',
                overview TEXT NOT NULL DEFAULT '',
                genres_text TEXT NOT NULL DEFAULT '',
                cast_text TEXT NOT NULL DEFAULT '',
                release_year INTEGER NOT NULL DEFAULT 0,
                poster_path TEXT NOT NULL DEFAULT '',
                backdrop_path TEXT NOT NULL DEFAULT '',
                rating REAL NOT NULL DEFAULT 0.0,
                updated_at INTEGER NOT NULL,
                UNIQUE (tmdb_id, media_type)
            );
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_catalog_revision
                ON media_catalog (revision_id, media_id, tmdb_id, media_type, key_version, is_deleted);
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_catalog_type_updated
                ON media_catalog (media_type, updated_at DESC, revision_id DESC);
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_catalog_year_type
                ON media_catalog (is_deleted, media_type, release_year, updated_at DESC);
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_catalog_active_updated
                ON media_catalog (is_deleted, updated_at DESC, revision_id DESC);
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_catalog_active_type_updated
                ON media_catalog (is_deleted, media_type, updated_at DESC, revision_id DESC);
            """.trimIndent()
        )

        // Primary FTS5 virtual table with unicode61 and remove_diacritics 2 for Umlaut-tolerant TV search
        try {
            db.execSQL(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS media_catalog_fts USING fts5(
                    media_id UNINDEXED,
                    title,
                    original_title,
                    overview,
                    genres_text,
                    cast_text,
                    tokenize = 'unicode61 remove_diacritics 2'
                );
                """.trimIndent()
            )
        } catch (_fts5Err: Exception) {
            // Safety fallback if a vendor-modified Android ROM compiled SQLite without FTS5
            db.execSQL(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS media_catalog_fts USING fts4(
                    media_id,
                    title,
                    original_title,
                    overview,
                    genres_text,
                    cast_text,
                    tokenize=unicode61 "remove_diacritics=2"
                );
                """.trimIndent()
            )
        }

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS media_catalog_fts_rowid (
                media_id TEXT PRIMARY KEY,
                fts_rowid INTEGER NOT NULL
            );
            """.trimIndent()
        )
        if (!isUpgrade) {
            ftsRowidBackfilled = true
        }

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS media_sources (
                media_id TEXT NOT NULL,
                tmdb_id INTEGER NOT NULL,
                season INTEGER NOT NULL DEFAULT 0,
                episode INTEGER NOT NULL DEFAULT 0,
                revision_id INTEGER NOT NULL,
                key_version INTEGER NOT NULL,
                is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
                encrypted_sources_b64u TEXT NOT NULL,
                decrypted_sources_json TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (media_id, season, episode)
            );
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE INDEX IF NOT EXISTS idx_local_media_sources_revision
                ON media_sources (revision_id, media_id, season, episode, key_version, is_deleted);
            """.trimIndent()
        )

        // Local watch_progress & watchlist tables (NEVER cleared on db_epoch_id change!)
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS watch_progress (
                user_hash TEXT NOT NULL,
                profile_id TEXT NOT NULL DEFAULT 'default',
                media_id TEXT NOT NULL,
                season INTEGER NOT NULL DEFAULT 0,
                episode INTEGER NOT NULL DEFAULT 0,
                revision_id INTEGER NOT NULL,
                key_version INTEGER NOT NULL,
                encrypted_state_b64u TEXT NOT NULL,
                decrypted_state_json TEXT NOT NULL DEFAULT '',
                position_sec INTEGER NOT NULL DEFAULT 0,
                duration_sec INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (user_hash, profile_id, media_id, season, episode)
            );
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS watchlist (
                user_hash TEXT NOT NULL,
                profile_id TEXT NOT NULL DEFAULT 'default',
                media_id TEXT NOT NULL,
                revision_id INTEGER NOT NULL,
                key_version INTEGER NOT NULL,
                is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
                encrypted_item_b64u TEXT NOT NULL,
                decrypted_item_json TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (user_hash, profile_id, media_id)
            );
            """.trimIndent()
        )
    }

    private fun onUpgradeDb(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) {
        onCreateDb(db, isUpgrade = true)
        ftsRowidBackfilled = false
        try {
            db.execSQL("UPDATE media_sources SET decrypted_sources_json = '' WHERE decrypted_sources_json != '';")
        } catch (_e: Exception) {}
    }

    // =========================================================================
    // 1. StatFs Emergency Brake (Minimum 300 MB Free Internal Storage)
    // =========================================================================

    fun getAvailableInternalStorageBytes(): Long {
        val dir = appContext.noBackupFilesDir
        if (!dir.exists()) {
            dir.mkdirs()
        }
        val statFs = StatFs(dir.absolutePath)
        return statFs.availableBytes
    }

    fun hasMinimumRequiredFreeStorage(minBytes: Long = MIN_FREE_STORAGE_BYTES): Boolean {
        return try {
            getAvailableInternalStorageBytes() >= minBytes
        } catch (_e: Exception) {
            false
        }
    }

    @Throws(InsufficientStorageException::class)
    fun enforceStatFsEmergencyBrake(minBytes: Long = MIN_FREE_STORAGE_BYTES) {
        val available = getAvailableInternalStorageBytes()
        if (available < minBytes) {
            throw InsufficientStorageException(available)
        }
    }

    internal fun getAvailableCacheStorageBytes(): Long {
        val dir = appContext.cacheDir
        if (!dir.exists()) {
            dir.mkdirs()
        }
        val statFs = StatFs(dir.path)
        return statFs.availableBytes
    }

    internal fun computeRequiredStageCacheBytes(
        expectedChunkBytes: Long,
        remainingCumulativeStageBytes: Long = expectedChunkBytes,
        isEpochChange: Boolean = false
    ): Long {
        val safeChunk = expectedChunkBytes.coerceIn(0L, MAX_STATIC_SNAPSHOT_PART_BYTES)
        val safeRemaining = remainingCumulativeStageBytes.coerceAtLeast(safeChunk)
        // Cumulative remaining staged chunks + 1x current chunk working headroom + SQLCipher WAL/journal reserve.
        // Epoch swaps delete + rewrite the full catalog in a single transaction, so reserve 2x WAL/journal headroom.
        val walReserve = if (isEpochChange) {
            WAL_JOURNAL_BASE_RESERVE_BYTES * 2L
        } else {
            WAL_JOURNAL_BASE_RESERVE_BYTES
        }
        val stageNeed = saturatingAdd(safeRemaining, safeChunk)
        val totalReserve = saturatingAdd(stageNeed, walReserve)
        return maxOf(MIN_STAGE_FREE_CACHE_BYTES, totalReserve)
    }

    internal fun hasSufficientCacheStorageForChunk(
        expectedChunkBytes: Long,
        remainingCumulativeStageBytes: Long = expectedChunkBytes,
        isEpochChange: Boolean = false
    ): Boolean {
        val requiredBytes = computeRequiredStageCacheBytes(
            expectedChunkBytes = expectedChunkBytes,
            remainingCumulativeStageBytes = remainingCumulativeStageBytes,
            isEpochChange = isEpochChange
        )
        return try {
            getAvailableCacheStorageBytes() >= requiredBytes
        } catch (_e: Exception) {
            false
        }
    }

    /**
     * Cleans up orphaned `tp_r2_stage_*` and `tp_snap_stage_*` directories in `cacheDir` left behind by
     * crashes or process kills, respecting an age grace window and NTP/boot clock jumps so active syncs
     * are never disturbed.
     */
    internal fun cleanupOrphanedSnapshotStageDirs(
        nowMs: Long = System.currentTimeMillis(),
        graceWindowMs: Long = ORPHAN_STAGE_DIR_GRACE_WINDOW_MS
    ): Int {
        // Pre-NTP / unsynced device wall clock guard: never delete stage dirs while wall clock is implausible
        if (nowMs < MIN_PLAUSIBLE_WALL_CLOCK_MS) return 0
        val cacheDir = appContext.cacheDir
        if (!cacheDir.exists() || !cacheDir.isDirectory) return 0
        val safeGrace = graceWindowMs.coerceAtLeast(0L)
        val entries = cacheDir.listFiles() ?: return 0
        var removedCount = 0
        for (entry in entries) {
            if (!entry.isDirectory) continue
            val name = entry.name
            if (!name.startsWith(R2_STAGE_DIR_PREFIX) && !name.startsWith(SNAP_STAGE_DIR_PREFIX)) {
                continue
            }
            if (activeStageDirs.contains(name)) {
                continue
            }
            var newestModifiedMs = entry.lastModified()
            val children = try {
                entry.listFiles()
            } catch (_e: Exception) {
                null
            }
            if (children != null) {
                for (child in children) {
                    val m = child.lastModified()
                    if (m > newestModifiedMs) newestModifiedMs = m
                }
            }
            // lastModified() == 0L indicates I/O error or unset epoch-0 mtime: never treat as expired
            if (newestModifiedMs <= 0L) {
                continue
            }
            // Boot-clock -> NTP jump guard: a stage dir created before NTP sync has a pre-2020 mtime and
            // would look decades old right after NTP adjusts wall clock. Re-stamp to nowMs so it receives
            // a full grace window under the synced clock.
            if (newestModifiedMs < MIN_PLAUSIBLE_WALL_CLOCK_MS) {
                try {
                    entry.setLastModified(nowMs)
                } catch (_e: Exception) {}
                continue
            }
            if (nowMs >= newestModifiedMs && (nowMs - newestModifiedMs) >= safeGrace) {
                try {
                    if (entry.deleteRecursively()) {
                        removedCount++
                    }
                } catch (_e: Exception) {}
            }
        }
        return removedCount
    }

    // =========================================================================
    // 2. Sync Metadata & Epoch Reset (`db_epoch_id` Rule)
    // =========================================================================

    fun getSyncMeta(): LocalSyncMeta {
        return synchronized(dbLock) {
            val db = writableDatabase
            db.query(
                "SELECT db_epoch_id, last_revision_id, last_media_id, last_sources_revision_id, last_etag, updated_at FROM local_sync_meta WHERE id = 1"
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    return LocalSyncMeta(
                        dbEpochId = cursor.getString(0).orEmpty(),
                        lastRevisionId = cursor.getLong(1),
                        lastMediaId = cursor.getString(2).orEmpty(),
                        lastSourcesRevisionId = cursor.getLong(3),
                        lastEtag = cursor.getString(4).orEmpty(),
                        updatedAt = cursor.getLong(5)
                    )
                }
            }
            LocalSyncMeta("", 0L, "", 0L, "", 0L)
        }
    }

    /**
     * Enforces the strict `db_epoch_id` contract:
     * When `newEpochId` differs from the stored `db_epoch_id`, ONLY `media_catalog`, `media_catalog_fts`,
     * and `media_sources` are cleared. Local `watch_progress` and `watchlist` tables remain 100% untouched!
     */
    fun resetCatalogIfEpochChanged(newEpochId: String): Boolean {
        return synchronized(dbLock) {
            val cleanNew = newEpochId.trim()
            if (cleanNew.isEmpty()) return false
            val currentMeta = getSyncMeta()
            val oldEpoch = currentMeta.dbEpochId.trim()
            if (oldEpoch == cleanNew) return false

            val db = writableDatabase
            db.beginTransaction()
            try {
                // Explicitly clear ONLY catalog + FTS5 + media_sources; NEVER touch watch_progress or watchlist
                db.execSQL("DELETE FROM media_catalog;")
                db.execSQL("DELETE FROM media_catalog_fts;")
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS media_catalog_fts_rowid (
                        media_id TEXT PRIMARY KEY,
                        fts_rowid INTEGER NOT NULL
                    );
                    """.trimIndent()
                )
                db.execSQL("DELETE FROM media_catalog_fts_rowid;")
                ftsRowidBackfilled = true
                db.execSQL("DELETE FROM media_sources;")

                val cv = ContentValues().apply {
                    put("db_epoch_id", cleanNew)
                    put("last_revision_id", 0L)
                    put("last_media_id", "")
                    put("last_sources_revision_id", 0L)
                    put("last_etag", "")
                    put("updated_at", System.currentTimeMillis())
                }
                db.update("local_sync_meta", SQLiteDatabase.CONFLICT_NONE, cv, "id = 1", emptyArray())
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
            try {
                db.query("PRAGMA incremental_vacuum(200)").use { it.moveToFirst() }
            } catch (_e: Exception) {}
            true
        }
    }

    private fun updateSyncCursorAndEtag(
        db: SupportSQLiteDatabase,
        dbEpochId: String?,
        lastRevisionId: Long,
        lastMediaId: String,
        lastSourcesRevisionId: Long?,
        lastEtag: String?
    ) {
        val cv = ContentValues().apply {
            if (!dbEpochId.isNullOrBlank()) {
                put("db_epoch_id", dbEpochId.trim())
            }
            put("last_revision_id", lastRevisionId)
            put("last_media_id", lastMediaId)
            if (lastSourcesRevisionId != null && lastSourcesRevisionId >= 0L) {
                put("last_sources_revision_id", lastSourcesRevisionId)
            }
            if (lastEtag != null) {
                put("last_etag", lastEtag)
            }
            put("updated_at", System.currentTimeMillis())
        }
        db.update("local_sync_meta", SQLiteDatabase.CONFLICT_NONE, cv, "id = 1", emptyArray())
    }

    // =========================================================================
    // 3. Cursor-Paginated Delta-Sync (`GET /api/catalog/sync`)
    // =========================================================================

    /**
     * Runs cursor-paginated Delta-Sync against `GET /api/catalog/sync` with:
     * - Composite cursor `(revision_id, media_id)`
     * - `ETag` (`If-None-Match`) and HTTP `304 Not Modified` support
     * - `StatFs` 300 MB free space emergency brake before batch writes
     * - `db_epoch_id` reset preserving `watch_progress` & `watchlist`
     * - Decryption via `TeleportCrypto` (with automatic `refreshStaleKeyEnvelopes` if a new `key_version` appears)
     * - Tombstone cleanup (`is_deleted == 1`)
     * - Exponential Backoff with Jitter (`Retry-After`)
     */
    suspend fun runDeltaSync(
        serverUrl: String? = null,
        batchLimit: Int = DEFAULT_SYNC_BATCH_LIMIT,
        maxPages: Int = MAX_SYNC_PAGES_PER_RUN,
        onProgress: ((SyncProgressUpdate) -> Unit)? = null
    ): DeltaSyncResult = deltaSyncMutex.withLock {
        runDeltaSyncLocked(
            serverUrl = serverUrl,
            batchLimit = batchLimit,
            maxPages = maxPages.coerceIn(1, 2000),
            onProgress = onProgress
        )
    }

    private suspend fun runDeltaSyncLocked(
        serverUrl: String? = null,
        batchLimit: Int = DEFAULT_SYNC_BATCH_LIMIT,
        maxPages: Int = MAX_SYNC_PAGES_PER_RUN,
        onProgress: ((SyncProgressUpdate) -> Unit)? = null
    ): DeltaSyncResult = withContext(Dispatchers.IO) {
        val rawUrl = serverUrl ?: ServerConfigStore.getActiveUrl(appContext)
        val origin = ServerConfigStore.extractOrigin(rawUrl)

        if (!keystoreVault.isClockSyncedForKeystore() && origin != null) {
            try {
                authClient.syncServerClockOffset(serverUrl = origin, force = false)
            } catch (_e: Exception) {
                // Non-fatal: handled below by clock_not_synced result
            }
        }
        if (!keystoreVault.isClockSyncedForKeystore()) {
            return@withContext DeltaSyncResult(
                status = "clock_not_synced",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = "",
                cursor = CompositeCursor(0L, ""),
                totalCatalogCount = 0,
                errorMessage = "Geräteuhr noch nicht synchronisiert (Pre-NTP) – Katalog-Sync wird automatisch wiederholt."
            )
        }

        val userHash = try {
            keystoreVault.getUserHash()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            return@withContext DeltaSyncResult(
                status = "clock_not_synced",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = "",
                cursor = CompositeCursor(0L, ""),
                totalCatalogCount = 0,
                errorMessage = "Geräteuhr noch nicht synchronisiert (Pre-NTP) – Katalog-Sync wird automatisch wiederholt."
            )
        }
        val hasAppKeys = try {
            keystoreVault.hasAnyLiveAppKey()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            return@withContext DeltaSyncResult(
                status = "clock_not_synced",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = "",
                cursor = CompositeCursor(0L, ""),
                totalCatalogCount = 0,
                errorMessage = "Geräteuhr noch nicht synchronisiert (Pre-NTP) – Katalog-Sync wird automatisch wiederholt."
            )
        }
        if (userHash.isNullOrBlank() || !hasAppKeys) {
            val meta = getSyncMeta()
            return@withContext DeltaSyncResult(
                status = "unpaired",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = meta.dbEpochId,
                cursor = CompositeCursor(meta.lastRevisionId, meta.lastMediaId),
                totalCatalogCount = getTotalActiveCatalogCount(),
                errorMessage = "Gerät ist noch nicht gekoppelt (Keyring leer)."
            )
        }

        // Check StatFs 300 MB emergency brake before starting sync
        if (!hasMinimumRequiredFreeStorage()) {
            val meta = getSyncMeta()
            val freeMb = getAvailableInternalStorageBytes() / (1024 * 1024)
            return@withContext DeltaSyncResult(
                status = "paused_low_storage",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = meta.dbEpochId,
                cursor = CompositeCursor(meta.lastRevisionId, meta.lastMediaId),
                totalCatalogCount = getTotalActiveCatalogCount(),
                errorMessage = "Speicherplatz unter 300 MB ($freeMb MB frei) – Delta-Sync pausiert."
            )
        }

        if (origin == null) {
            val meta = getSyncMeta()
            return@withContext DeltaSyncResult(
                status = "error",
                itemsUpserted = 0,
                itemsDeleted = 0,
                sourcesUpserted = 0,
                epochResetTriggered = false,
                dbEpochId = meta.dbEpochId,
                cursor = CompositeCursor(meta.lastRevisionId, meta.lastMediaId),
                totalCatalogCount = getTotalActiveCatalogCount(),
                errorMessage = "Keine gültige Server-Origin konfiguriert."
            )
        }

        try {
            authClient.syncServerClockOffset(serverUrl = origin, force = false)
        } catch (_e: Exception) {
            // Non-fatal: individual sync requests handle network/API errors cleanly
        }

        var meta = getSyncMeta()
        var cursorRev = meta.lastRevisionId
        var cursorMediaId = meta.lastMediaId
        var cursorSourcesRev = meta.lastSourcesRevisionId
        var currentEtag = meta.lastEtag
        var totalUpserted = 0
        var totalDeleted = 0
        var totalSourcesUpserted = 0
        var epochResetOccurred = false
        var envelopeRefreshAttempted = false
        var rotatedToKeyVersion: Int? = null
        var pendingMissingKeyVersion: Int? = null
        var pageCount = 0
        var lastHasMore = false

        // 3-Tier Snapshot Chain (cold start: cursorRev == 0L):
        // 1) 0-Worker R2 Direct Fetch (0 Worker calls, 0 D1 reads, Ed25519 verified, constant RAM < 15 MB)
        // 2) Silent Fallback: Workers Static Assets (/assets/tp-snap-manifest.json)
        // 3) D1 Delta-Sync loop below always pulls any newer deltas since snapshot_rev (or instant 304).
        if (cursorRev == 0L) {
            val snapResult = tryHydrateFromSnapshotChain(
                origin = origin,
                currentLastRev = cursorRev,
                onProgress = onProgress
            )
            if (snapResult != null && snapResult.snapshotRevisionId > 0L) {
                totalUpserted += snapResult.itemsUpserted
                meta = getSyncMeta()
                cursorRev = snapResult.snapshotRevisionId
                cursorMediaId = ""
            }
        }

        while (pageCount < maxPages) {
            pageCount++

            // Enforce StatFs emergency brake before each page batch
            try {
                enforceStatFsEmergencyBrake()
            } catch (lowStorage: InsufficientStorageException) {
                return@withContext DeltaSyncResult(
                    status = "paused_low_storage",
                    itemsUpserted = totalUpserted,
                    itemsDeleted = totalDeleted,
                    sourcesUpserted = totalSourcesUpserted,
                    epochResetTriggered = epochResetOccurred,
                    dbEpochId = getSyncMeta().dbEpochId,
                    cursor = CompositeCursor(cursorRev, cursorMediaId),
                    totalCatalogCount = getTotalActiveCatalogCount(),
                    errorMessage = lowStorage.message,
                    hasMore = true
                )
            }

            val syncUrlBuilder = Uri.parse("$origin/api/catalog/sync").buildUpon()
                .appendQueryParameter("cursor_rev", cursorRev.toString())
                .appendQueryParameter("cursor_id", cursorMediaId)
                .appendQueryParameter("after_revision_id", cursorRev.toString())
                .appendQueryParameter("after_media_id", cursorMediaId)
                .appendQueryParameter("cursor_revision_id", cursorRev.toString())
                .appendQueryParameter("cursor_media_id", cursorMediaId)
                .appendQueryParameter("after_sources_revision_id", cursorSourcesRev.toString())
                .appendQueryParameter("limit", batchLimit.coerceIn(1, 250).toString())
            if (meta.dbEpochId.isNotBlank()) {
                syncUrlBuilder.appendQueryParameter("db_epoch_id", meta.dbEpochId)
            }
            val syncUrl = syncUrlBuilder.build().toString()

            val pageResp = fetchSyncPageWithExponentialBackoff(
                url = syncUrl,
                ifNoneMatchEtag = if (pageCount == 1 && currentEtag.isNotBlank()) currentEtag else null,
                serverOrigin = origin
            )

            if (pageResp.statusCode == 304) {
                val headerEpoch304 = pageResp.dbEpochHeader?.trim().orEmpty()
                if (headerEpoch304.isNotEmpty() && meta.dbEpochId.isNotEmpty() && meta.dbEpochId != headerEpoch304) {
                    val didReset = resetCatalogIfEpochChanged(headerEpoch304)
                    if (didReset) {
                        epochResetOccurred = true
                        meta = getSyncMeta()
                        cursorRev = 0L
                        cursorMediaId = ""
                        cursorSourcesRev = 0L
                        currentEtag = ""
                        val postResetSnap = tryHydrateFromSnapshotChain(
                            origin = origin,
                            currentLastRev = 0L,
                            onProgress = onProgress
                        )
                        if (postResetSnap != null && postResetSnap.snapshotRevisionId > 0L) {
                            totalUpserted += postResetSnap.itemsUpserted
                            meta = getSyncMeta()
                            cursorRev = postResetSnap.snapshotRevisionId
                            cursorMediaId = ""
                        }
                        continue
                    }
                }
                val currentTotal = getTotalActiveCatalogCount()
                onProgress?.invoke(
                    SyncProgressUpdate(
                        syncedItemsCount = currentTotal,
                        estimatedTotalItems = currentTotal,
                        percent = 100,
                        pageNumber = pageCount,
                        currentRevisionId = cursorRev,
                        serverHeadRevisionId = cursorRev,
                        hasMore = false
                    )
                )
                return@withContext DeltaSyncResult(
                    status = "up_to_date_304",
                    itemsUpserted = totalUpserted,
                    itemsDeleted = totalDeleted,
                    sourcesUpserted = totalSourcesUpserted,
                    epochResetTriggered = epochResetOccurred,
                    dbEpochId = getSyncMeta().dbEpochId,
                    cursor = CompositeCursor(cursorRev, cursorMediaId),
                    totalCatalogCount = currentTotal,
                    hasMore = false,
                    httpStatusCode = 304
                )
            }

            if (pageResp.statusCode !in 200..299 || pageResp.json == null) {
                val translated = TeleportErrorTranslator.translateApiError(
                    statusCode = pageResp.statusCode,
                    errorCode = pageResp.errorCode,
                    rawBody = pageResp.bodyText,
                    json = pageResp.json,
                    botUsername = pageResp.botUsername ?: authClient.getCachedBotUsername()
                )
                return@withContext DeltaSyncResult(
                    status = "error",
                    itemsUpserted = totalUpserted,
                    itemsDeleted = totalDeleted,
                    sourcesUpserted = totalSourcesUpserted,
                    epochResetTriggered = epochResetOccurred,
                    dbEpochId = getSyncMeta().dbEpochId,
                    cursor = CompositeCursor(cursorRev, cursorMediaId),
                    totalCatalogCount = getTotalActiveCatalogCount(),
                    errorMessage = translated.userMessage,
                    hasMore = true,
                    httpStatusCode = pageResp.statusCode,
                    errorCode = translated.errorCode,
                    botUsername = translated.botUsername
                )
            }

            val bodyJson = pageResp.json
            val responseEtag = pageResp.etag ?: bodyJson.optString("etag", "").trim()
            val serverEpochId = bodyJson.optString("db_epoch_id", "").trim()
                .ifEmpty { pageResp.dbEpochHeader?.trim().orEmpty() }

            // Check if db_epoch_id changed -> wipe ONLY media_catalog + FTS5 + media_sources, keep watch_progress + watchlist!
            if (serverEpochId.isNotEmpty() && meta.dbEpochId != serverEpochId) {
                val didReset = resetCatalogIfEpochChanged(serverEpochId)
                if (didReset) {
                    epochResetOccurred = true
                    meta = getSyncMeta()
                    if (cursorRev > 0L || cursorMediaId.isNotEmpty()) {
                        // Restart pagination from (0, "") under the new epoch (trying snapshot chain first)
                        cursorRev = 0L
                        cursorMediaId = ""
                        cursorSourcesRev = 0L
                        currentEtag = ""
                        val postResetSnap = tryHydrateFromSnapshotChain(
                            origin = origin,
                            currentLastRev = 0L,
                            onProgress = onProgress
                        )
                        if (postResetSnap != null && postResetSnap.snapshotRevisionId > 0L) {
                            totalUpserted += postResetSnap.itemsUpserted
                            meta = getSyncMeta()
                            cursorRev = postResetSnap.snapshotRevisionId
                            cursorMediaId = ""
                        }
                        continue
                    }
                }
            }

            val itemsArr = bodyJson.optJSONArray("rows")
                ?: bodyJson.optJSONArray("items")
                ?: bodyJson.optJSONArray("catalog")
                ?: JSONArray()
            val sourcesArr = bodyJson.optJSONArray("sources")
                ?: bodyJson.optJSONArray("media_sources")
                ?: JSONArray()

            // Before applying a larger batch (> LARGE_BATCH_THRESHOLD), re-verify StatFs 300 MB emergency brake
            if (itemsArr.length() + sourcesArr.length() >= LARGE_BATCH_THRESHOLD) {
                try {
                    enforceStatFsEmergencyBrake()
                } catch (lowStorage: InsufficientStorageException) {
                    return@withContext DeltaSyncResult(
                        status = "paused_low_storage",
                        itemsUpserted = totalUpserted,
                        itemsDeleted = totalDeleted,
                        sourcesUpserted = totalSourcesUpserted,
                        epochResetTriggered = epochResetOccurred,
                        dbEpochId = serverEpochId.ifEmpty { meta.dbEpochId },
                        cursor = CompositeCursor(cursorRev, cursorMediaId),
                        totalCatalogCount = getTotalActiveCatalogCount(),
                        errorMessage = lowStorage.message,
                        hasMore = true
                    )
                }
            }

            val serverCurrentKeyVersion = bodyJson.optInt("current_key_version", 0)
            // Ensure we have all required key_version keys in TeleportKeystoreVault (1x refresh per sync run)
            if (!envelopeRefreshAttempted) {
                val kvCheck = try {
                    ensureKeyVersionsAvailable(itemsArr, sourcesArr, origin, serverCurrentKeyVersion)
                } catch (revokedEx: TeleportWorkerApiException) {
                    val codeUpper = revokedEx.errorCode?.trim()?.uppercase()
                    if (revokedEx.statusCode == 403 && isRevokedWorkerErrorCode(codeUpper)) {
                        return@withContext DeltaSyncResult(
                            status = "error",
                            itemsUpserted = totalUpserted,
                            itemsDeleted = totalDeleted,
                            sourcesUpserted = totalSourcesUpserted,
                            epochResetTriggered = epochResetOccurred,
                            dbEpochId = getSyncMeta().dbEpochId,
                            cursor = CompositeCursor(cursorRev, cursorMediaId),
                            totalCatalogCount = getTotalActiveCatalogCount(),
                            errorMessage = revokedEx.message ?: "Dieses Gerät wurde abgemeldet.",
                            hasMore = false,
                            httpStatusCode = 403,
                            errorCode = codeUpper ?: "DEVICE_REVOKED"
                        )
                    }
                    KeyVersionCheckOutcome(attemptedRefresh = true)
                }
                if (kvCheck.attemptedRefresh) {
                    envelopeRefreshAttempted = true
                }
                if (kvCheck.rotatedToKeyVersion != null) {
                    rotatedToKeyVersion = maxOf(rotatedToKeyVersion ?: 0, kvCheck.rotatedToKeyVersion)
                }
                if (kvCheck.missingKeyVersion != null) {
                    pendingMissingKeyVersion = maxOf(pendingMissingKeyVersion ?: 0, kvCheck.missingKeyVersion)
                }
            }

            val rawNextCursorObj = bodyJson.optJSONObject("next_cursor") ?: bodyJson.optJSONObject("cursor")
            val explicitNextCursorObj = JSONObject().apply {
                val parsedNextRev = when {
                    bodyJson.has("next_cursor_rev") && !bodyJson.isNull("next_cursor_rev") ->
                        bodyJson.optLong("next_cursor_rev", -1L)
                    rawNextCursorObj != null && rawNextCursorObj.has("revision_id") ->
                        rawNextCursorObj.optLong("revision_id", -1L)
                    rawNextCursorObj != null && rawNextCursorObj.has("cursor_rev") ->
                        rawNextCursorObj.optLong("cursor_rev", -1L)
                    else -> -1L
                }
                val parsedNextId = when {
                    bodyJson.has("next_cursor_id") && !bodyJson.isNull("next_cursor_id") ->
                        bodyJson.optString("next_cursor_id", "")
                    rawNextCursorObj != null && rawNextCursorObj.has("media_id") ->
                        rawNextCursorObj.optString("media_id", "")
                    rawNextCursorObj != null && rawNextCursorObj.has("cursor_id") ->
                        rawNextCursorObj.optString("cursor_id", "")
                    else -> ""
                }
                if (parsedNextRev >= 0L) put("revision_id", parsedNextRev)
                if (parsedNextId.isNotEmpty()) put("media_id", parsedNextId)
            }.takeIf { it.length() > 0 }

            val hasMore = bodyJson.optBoolean("has_more", false)
            val effectiveEpochId = serverEpochId.ifEmpty { pageResp.dbEpochHeader?.trim().orEmpty() }.ifEmpty { meta.dbEpochId }
            val serverCatalogHeadRev = bodyJson.optLong("catalog_head_rev", 0L).takeIf { it > 0L }
                ?: bodyJson.optLong("head_rev", 0L).takeIf { it > 0L }
                ?: 0L
            val estimatedTotalItems = listOf(
                bodyJson.optInt("total_count", 0),
                bodyJson.optInt("total_items", 0),
                bodyJson.optInt("merkle_item_count", 0),
                bodyJson.optInt("catalog_count", 0)
            ).firstOrNull { it > 0 }

            val batchOutcome = applySyncBatchTransaction(
                itemsArr = itemsArr,
                sourcesArr = sourcesArr,
                serverEpochId = effectiveEpochId,
                previousCursor = CompositeCursor(cursorRev, cursorMediaId),
                previousSourcesRev = cursorSourcesRev,
                explicitNextCursorObj = explicitNextCursorObj,
                responseEtag = responseEtag,
                hasMore = hasMore,
                serverCatalogHeadRev = serverCatalogHeadRev
            )

            totalUpserted += batchOutcome.upsertedCount
            totalDeleted += batchOutcome.deletedCount
            totalSourcesUpserted += batchOutcome.sourcesUpsertedCount
            cursorRev = batchOutcome.nextCursor.revisionId
            cursorMediaId = batchOutcome.nextCursor.mediaId
            cursorSourcesRev = batchOutcome.nextSourcesRev
            if (batchOutcome.blockedByMissingKey) {
                // Stop without advancing cursor past the missing key_version row!
                currentEtag = ""
                val heldMeta = getSyncMeta()
                val missingKv = batchOutcome.missingKeyVersion ?: pendingMissingKeyVersion
                val kvLabel = if (missingKv != null && missingKv > 0) "Key v$missingKv" else "neuen Schlüssel"
                return@withContext DeltaSyncResult(
                    status = "pending_key_envelope",
                    itemsUpserted = totalUpserted,
                    itemsDeleted = totalDeleted,
                    sourcesUpserted = totalSourcesUpserted,
                    epochResetTriggered = epochResetOccurred,
                    dbEpochId = heldMeta.dbEpochId,
                    cursor = CompositeCursor(heldMeta.lastRevisionId, heldMeta.lastMediaId),
                    totalCatalogCount = getTotalActiveCatalogCount(),
                    errorMessage = "Warte auf neue Freigabe ($kvLabel) im Setup Studio",
                    hasMore = true,
                    errorCode = "KEY_VERSION_STALE",
                    rotatedToKeyVersion = rotatedToKeyVersion,
                    missingKeyVersion = missingKv
                )
            }
            if (batchOutcome.blockedByDecryptError) {
                currentEtag = ""
                val heldMeta = getSyncMeta()
                return@withContext DeltaSyncResult(
                    status = "error",
                    itemsUpserted = totalUpserted,
                    itemsDeleted = totalDeleted,
                    sourcesUpserted = totalSourcesUpserted,
                    epochResetTriggered = epochResetOccurred,
                    dbEpochId = heldMeta.dbEpochId,
                    cursor = CompositeCursor(heldMeta.lastRevisionId, heldMeta.lastMediaId),
                    totalCatalogCount = getTotalActiveCatalogCount(),
                    errorMessage = "Entschlüsselung fehlgeschlagen (${batchOutcome.decryptFailedCount} Titel) — Cursor gestoppt, bitte Schlüssel/Voll-Sync prüfen.",
                    hasMore = true,
                    errorCode = "BATCH_DECRYPT_FAILED",
                    rotatedToKeyVersion = rotatedToKeyVersion
                )
            }
            if (batchOutcome.savedEtag.isNotBlank()) {
                currentEtag = batchOutcome.savedEtag
            }

            lastHasMore = hasMore && (itemsArr.length() > 0 || sourcesArr.length() > 0)
            val syncedNow = getTotalActiveCatalogCount()
            onProgress?.invoke(
                SyncProgressUpdate(
                    syncedItemsCount = syncedNow,
                    estimatedTotalItems = estimatedTotalItems,
                    percent = computeSyncProgressPercent(
                        syncedItemsCount = syncedNow,
                        estimatedTotalItems = estimatedTotalItems,
                        currentRevisionId = cursorRev,
                        serverHeadRevisionId = serverCatalogHeadRev,
                        hasMore = lastHasMore
                    ),
                    pageNumber = pageCount,
                    currentRevisionId = cursorRev,
                    serverHeadRevisionId = serverCatalogHeadRev,
                    hasMore = lastHasMore
                )
            )

            if (!lastHasMore) {
                break
            }
        }

        val finalMeta = getSyncMeta()
        if (pendingMissingKeyVersion != null && pendingMissingKeyVersion > 0 && keystoreVault.getLiveAppKey(pendingMissingKeyVersion) == null) {
            return@withContext DeltaSyncResult(
                status = "pending_key_envelope",
                itemsUpserted = totalUpserted,
                itemsDeleted = totalDeleted,
                sourcesUpserted = totalSourcesUpserted,
                epochResetTriggered = epochResetOccurred,
                dbEpochId = finalMeta.dbEpochId,
                cursor = CompositeCursor(finalMeta.lastRevisionId, finalMeta.lastMediaId),
                totalCatalogCount = getTotalActiveCatalogCount(),
                errorMessage = "Warte auf neue Freigabe (Key v$pendingMissingKeyVersion) im Setup Studio",
                hasMore = lastHasMore,
                httpStatusCode = 200,
                errorCode = "KEY_VERSION_STALE",
                rotatedToKeyVersion = rotatedToKeyVersion,
                missingKeyVersion = pendingMissingKeyVersion
            )
        }
        DeltaSyncResult(
            status = "synced",
            itemsUpserted = totalUpserted,
            itemsDeleted = totalDeleted,
            sourcesUpserted = totalSourcesUpserted,
            epochResetTriggered = epochResetOccurred,
            dbEpochId = finalMeta.dbEpochId,
            cursor = CompositeCursor(finalMeta.lastRevisionId, finalMeta.lastMediaId),
            totalCatalogCount = getTotalActiveCatalogCount(),
            hasMore = lastHasMore,
            httpStatusCode = 200,
            rotatedToKeyVersion = rotatedToKeyVersion
        )
    }

    private data class SyncHttpPageResponse(
        val statusCode: Int,
        val bodyText: String,
        val json: JSONObject?,
        val etag: String?,
        val retryAfterMs: Long?,
        val dbEpochHeader: String? = null,
        val errorCode: String? = null,
        val botUsername: String? = null
    )

    private fun isRevokedWorkerErrorCode(code: String?): Boolean {
        return when (code?.trim()?.uppercase()) {
            "DEVICE_REVOKED",
            "DEVICE_ID_ALREADY_REVOKED",
            "DEVICE_OR_USER_REVOKED",
            "USER_REVOKED",
            "USER_REVOKED_OR_INACTIVE",
            "GUEST_PASS_OWNER_REVOKED" -> true
            else -> false
        }
    }

    private fun isNonRetryableWorkerErrorCode(code: String?): Boolean {
        if (isRevokedWorkerErrorCode(code)) return true
        return when (code?.trim()?.uppercase()) {
            TeleportErrorTranslator.CODE_D1_DAILY_WRITE_LIMIT_EXCEEDED,
            TeleportErrorTranslator.CODE_BOT_CHAT_NOT_STARTED,
            TeleportErrorTranslator.CODE_PROTECT_CONTENT_ENABLED,
            TeleportErrorTranslator.CODE_BOT_MISSING_CHANNEL_ADMIN -> true
            else -> false
        }
    }

    internal data class StaticSnapshotHydrateResult(
        val snapshotRevisionId: Long,
        val itemsUpserted: Int
    )

    /**
     * 3-Tier Snapshot Hydrator:
     * 1. 0-Worker R2 Direct Fetch (Priority 1 — 0 Worker calls, 0 D1 reads)
     * 2. Static-Assets Fallback (Priority 2 — `/assets/tp-snap-manifest.json`)
     * 3. Returns null on any miss/failure so normal D1 Delta-Sync takes over invisibly.
     */
    private suspend fun tryHydrateFromSnapshotChain(
        origin: String,
        currentLastRev: Long,
        onProgress: ((SyncProgressUpdate) -> Unit)?
    ): StaticSnapshotHydrateResult? {
        val r2Result = tryHydrateFromR2Snapshot(
            origin = origin,
            currentLastRev = currentLastRev,
            onProgress = onProgress
        )
        if (r2Result != null && r2Result.snapshotRevisionId > 0L) {
            return r2Result
        }
        return tryHydrateFromStaticSnapshot(
            origin = origin,
            currentLastRev = currentLastRev,
            onProgress = onProgress
        )
    }

    /**
     * Priority 1: Direct 0-Worker R2 Snapshot Fetcher (runs strictly on `Dispatchers.IO`).
     * Derives unguessable HKDF manifest path from `live_app_key`, fetches `tp-snap-manifest.json`
     * directly from R2 (no Worker auth headers), verifies Ed25519 signature against pinned TOFU key
     * & anti-rollback (`snapshot_rev > currentLastRev`), streams each chunk sequentially with
     * constant RAM (< 15 MB) + SHA-256 verification, decrypts `0x02`, commits chunk-by-chunk in
     * SQLCipher transactions (+ FTS5), and updates `local_sync_meta.last_revision_id` ONLY after 100% pass.
     */
    private suspend fun verifyExpectedWorkerDbEpoch(
        origin: String,
        expectedEpoch: String,
        localEpoch: String,
        cursorRev: Long
    ): Boolean {
        val cleanExpected = expectedEpoch.trim()
        val cleanLocal = localEpoch.trim()
        if (cleanExpected.isEmpty() || cleanLocal.isEmpty() || cleanExpected == cleanLocal) {
            return true
        }
        return try {
            val checkUrl = Uri.parse("$origin/api/catalog/sync").buildUpon()
                .appendQueryParameter("cursor_rev", cursorRev.coerceAtLeast(0L).toString())
                .appendQueryParameter("limit", "1")
                .appendQueryParameter("db_epoch_id", cleanLocal)
                .build()
                .toString()
            val resp = fetchSyncPageWithExponentialBackoff(
                url = checkUrl,
                ifNoneMatchEtag = null,
                serverOrigin = origin
            )
            val headerEpoch = resp.dbEpochHeader?.trim().orEmpty()
            if (headerEpoch.isNotEmpty()) {
                headerEpoch == cleanExpected
            } else if (resp.statusCode in 200..299) {
                val bodyEpoch = resp.json?.optString("db_epoch_id", "")?.trim().orEmpty()
                bodyEpoch.isNotEmpty() && bodyEpoch == cleanExpected
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    private suspend fun tryHydrateFromR2Snapshot(
        origin: String,
        currentLastRev: Long,
        onProgress: ((SyncProgressUpdate) -> Unit)?
    ): StaticSnapshotHydrateResult? {
        val rawR2Url = authClient.resolveR2SnapshotPublicUrlBestEffort(origin) ?: return null
        val r2Origin = TeleportCryptoV2.normalizePublicHttpsOriginUrl(rawR2Url) ?: return null
        val pinnedAdminPub = keystoreVault.getTofuConfig()?.adminEd25519PubkeyB64u?.trim()
            ?: run {
                val snap = keystoreVault.getSnapshot()
                try {
                    snap.adminEd25519PubkeyB64u?.trim()
                } finally {
                    snap.zeroizeSensitiveCopies()
                }
            }
        if (pinnedAdminPub.isNullOrBlank()) return null

        var liveAppKeys = keystoreVault.getAllLiveAppKeys()
        if (liveAppKeys.isEmpty()) return null
        try {
            val activeKv = keystoreVault.getCurrentKeyVersion()
            val candidateVersions = buildList {
                if (liveAppKeys.containsKey(activeKv)) add(activeKv)
                liveAppKeys.keys.sortedDescending().forEach { ver ->
                    if (ver != activeKv) add(ver)
                }
            }.take(5)
            var manifestBodyText = ""
            for (candKv in candidateVersions) {
                val candKey = liveAppKeys[candKv] ?: continue
                val manifestPaths = TeleportCryptoV2.deriveR2SnapshotPaths(candKey, 0L)
                val manifestUrl = "$r2Origin/${manifestPaths.manifestPath}"

                // Direct R2 fetch: NO Authorization, NO Cookie, NO Worker calls!
                val manifestReq = Request.Builder()
                    .url(manifestUrl)
                    .get()
                    .header("Accept", "application/json")
                    .build()
                val manifestResp = authClient.executeCancellableCall(
                    request = manifestReq,
                    maxResponseBytes = MAX_R2_MANIFEST_BYTES
                )
                if (manifestResp.statusCode in 200..299 && manifestResp.bodyText.isNotBlank()) {
                    manifestBodyText = manifestResp.bodyText
                    break
                }
            }
            if (manifestBodyText.isBlank()) {
                return null
            }

            val parsedManifest = try {
                TeleportCryptoV2.parseR2SnapshotManifestJson(manifestBodyText)
            } catch (_: Exception) {
                return null
            }
            val existingEpochForR2 = getSyncMeta().dbEpochId.trim()
            val r2Epoch = parsedManifest.dbEpochId?.trim().orEmpty()
            if (existingEpochForR2.isNotEmpty() && r2Epoch.isNotEmpty() && existingEpochForR2 != r2Epoch) {
                if (!verifyExpectedWorkerDbEpoch(origin, r2Epoch, existingEpochForR2, currentLastRev)) {
                    return null
                }
            }

            // If manifest uses a newer key_version we don't have yet, silently refresh envelopes once on IO
            if (!liveAppKeys.containsKey(parsedManifest.keyVersion)) {
                try {
                    authClient.refreshStaleKeyEnvelopes(origin)
                    liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
                    liveAppKeys = keystoreVault.getAllLiveAppKeys()
                } catch (_: Exception) {
                }
            }

            return hydrateFromR2ManifestWithFileChunkFetcher(
                manifest = parsedManifest,
                adminEd25519PubkeyB64u = pinnedAdminPub,
                liveAppKeys = liveAppKeys,
                currentLastRev = currentLastRev,
                fileChunkFetcher = { chunkPrefix, chunkEntry, targetFile ->
                    val chunkUrl = "$r2Origin/$chunkPrefix${Uri.encode(chunkEntry.file)}"
                    streamR2ChunkToFileAndVerifySha256(
                        url = chunkUrl,
                        targetFile = targetFile,
                        expectedBytes = chunkEntry.bytes,
                        expectedSha256B64u = chunkEntry.sha256B64u
                    )
                },
                onProgress = onProgress
            )
        } catch (_: Exception) {
            return null
        } finally {
            liveAppKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
        }
    }

    /**
     * Core verified 0-Worker-R2 snapshot importer (also directly unit-testable with a mock chunkFetcher).
     * Strictly enforces:
     * 1. Ed25519 signature over canonical manifest fields against TOFU-pinned `adminEd25519PubkeyB64u`
     * 2. Anti-rollback (`manifest.snapshotRev > currentLastRev`)
     * 3. HKDF `chunk_prefix` binding against `liveAppKeys[manifest.keyVersion]`
     * 4. Per-chunk StatFs `cacheDir` check, size cap (< 15 MB), exact `bytes`, and streaming SHA-256 integrity
     * 5. `0x02` AES-256-GCM decryption + streaming `android.util.JsonReader` SQLCipher transactions (+ FTS5)
     * 6. Atomic Phase-2 `db_epoch_id` re-verification & `local_sync_meta.last_revision_id` update ONLY after 100% pass!
     */
    /**
     * Streams a `0x02` (or legacy `0x01`) encrypted snapshot chunk directly from [rawInput] (raw binary OR Base64URL)
     * through [TeleportCryptoV2.withDecryptedGcmEnvelopeStream] into a strict UTF-8 [android.util.JsonReader],
     * eliminating full-file `readBytes()` and full-chunk UTF-16 `String` allocations in RAM.
     */
    private fun <T> withDecryptedSnapshotJsonReader(
        rawInput: InputStream,
        appKey: ByteArray,
        aadV2: String,
        maxEnvelopeBytes: Long,
        consumer: (JsonReader) -> T
    ): T? {
        return try {
            TeleportCryptoV2.withDecryptedGcmEnvelopeStream(
                rawInput = rawInput,
                masterKey32 = appKey,
                aadV2 = aadV2,
                aadV1 = aadV2,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE,
                maxEnvelopeBytes = maxEnvelopeBytes,
                maxInflateBytes = TeleportCrypto.INFLATE_MAX_SNAPSHOT_CHUNK_BYTES
            ) { inflatedStream ->
                val utf8Decoder = Charsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                val reader = JsonReader(
                    BufferedReader(InputStreamReader(inflatedStream, utf8Decoder), 16 * 1024)
                )
                consumer(reader)
            }
        } catch (_e: Exception) {
            null
        }
    }

    /**
     * Streams an encrypted snapshot chunk directly from [input] into [targetFile] via [DigestOutputStream]
     * using a fixed 16 KiB buffer (never pre-allocating `ByteArray(expectedLenInt)` or `ByteArrayOutputStream`).
     * Enforces [maxBytes], exact [expectedBytes] (rejecting trailing bytes), and constant-time SHA-256
     * verification (Base64URL or lowercase hex). Deletes [targetFile] immediately on any failure.
     */
    internal fun streamInputStreamToStageFileAndVerifySha256(
        input: InputStream,
        targetFile: File,
        expectedBytes: Long?,
        maxBytes: Long,
        expectedSha: String?
    ): Boolean {
        if (maxBytes <= 0L) {
            try { targetFile.delete() } catch (_: Exception) {}
            return false
        }
        if (expectedBytes != null && (expectedBytes <= 0L || expectedBytes > maxBytes)) {
            try { targetFile.delete() } catch (_: Exception) {}
            return false
        }
        val cleanExpectedSha = expectedSha?.trim().orEmpty()
        if (cleanExpectedSha.isEmpty()) {
            try { targetFile.delete() } catch (_: Exception) {}
            return false
        }
        val limitBytes = expectedBytes ?: maxBytes

        return try {
            val provider = TeleportCryptoV2.resolveSymmetricProvider()
            val md = if (provider != null) {
                MessageDigest.getInstance("SHA-256", provider)
            } else {
                MessageDigest.getInstance("SHA-256")
            }
            val buf = ByteArray(16 * 1024)
            var totalRead = 0L
            var overflowed = false

            DigestOutputStream(
                BufferedOutputStream(FileOutputStream(targetFile), 16 * 1024),
                md
            ).use { digestOut ->
                while (true) {
                    val remaining = limitBytes - totalRead
                    if (remaining <= 0L) {
                        val extra = input.read()
                        if (extra >= 0) {
                            overflowed = true
                        }
                        break
                    }
                    val toRead = minOf(buf.size.toLong(), remaining).toInt()
                    val n = input.read(buf, 0, toRead)
                    if (n < 0) break
                    if (n == 0) continue
                    digestOut.write(buf, 0, n)
                    totalRead += n.toLong()
                }
                digestOut.flush()
            }

            if (overflowed || totalRead <= 0L || (expectedBytes != null && totalRead != expectedBytes)) {
                try { targetFile.delete() } catch (_: Exception) {}
                return false
            }

            if (cleanExpectedSha.isNotEmpty()) {
                val digest = md.digest()
                val actualHex = TeleportCryptoV2.bytesToHex(digest)
                val actualB64u = TeleportCryptoV2.encodeBase64Url(digest)
                val hexMatch = TeleportCryptoV2.constantTimeEquals(
                    actualHex.toByteArray(Charsets.US_ASCII),
                    cleanExpectedSha.lowercase(java.util.Locale.ROOT).toByteArray(Charsets.US_ASCII)
                )
                val b64uMatch = TeleportCryptoV2.constantTimeEquals(
                    actualB64u.toByteArray(Charsets.US_ASCII),
                    cleanExpectedSha.toByteArray(Charsets.US_ASCII)
                )
                if (!hexMatch && !b64uMatch) {
                    try { targetFile.delete() } catch (_: Exception) {}
                    return false
                }
            }
            true
        } catch (_e: Exception) {
            try { targetFile.delete() } catch (_: Exception) {}
            false
        }
    }

    private class JsonParseBudget(var nodesRemaining: Int = MAX_JSON_NODES_PER_ITEM) {
        fun consumeNode() {
            if (nodesRemaining <= 0) {
                throw IOException("Snapshot JSON per-item node limit exceeded ($MAX_JSON_NODES_PER_ITEM)")
            }
            nodesRemaining--
        }
    }

    private fun skipAndValidateJsonValue(reader: JsonReader, depth: Int, budget: JsonParseBudget) {
        if (depth > MAX_JSON_NESTING_DEPTH) {
            throw IOException("Snapshot JSON nesting depth exceeded ($MAX_JSON_NESTING_DEPTH)")
        }
        budget.consumeNode()
        when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> {
                reader.beginObject()
                var fieldCount = 0
                while (reader.hasNext()) {
                    fieldCount++
                    if (fieldCount > MAX_JSON_OBJECT_FIELDS) {
                        throw IOException("Snapshot JSON object field limit exceeded ($MAX_JSON_OBJECT_FIELDS)")
                    }
                    reader.nextName()
                    skipAndValidateJsonValue(reader, depth + 1, budget)
                }
                reader.endObject()
            }
            JsonToken.BEGIN_ARRAY -> {
                reader.beginArray()
                var elemCount = 0
                while (reader.hasNext()) {
                    elemCount++
                    if (elemCount > MAX_JSON_ARRAY_ELEMENTS) {
                        throw IOException("Snapshot JSON array element limit exceeded ($MAX_JSON_ARRAY_ELEMENTS)")
                    }
                    skipAndValidateJsonValue(reader, depth + 1, budget)
                }
                reader.endArray()
            }
            JsonToken.STRING -> reader.nextString()
            JsonToken.NUMBER -> reader.nextString()
            JsonToken.BOOLEAN -> reader.nextBoolean()
            JsonToken.NULL -> reader.nextNull()
            else -> throw IOException("Unexpected JSON token: ${reader.peek()}")
        }
    }

    /**
     * Validates that [reader] yields a well-formed JSON array within strict item, depth, field, array,
     * and per-item node limits without materializing any `JSONArray` or `JSONObject` tree in RAM.
     */
    internal fun validateSnapshotChunkJsonStreaming(reader: JsonReader): Boolean {
        return try {
            if (reader.peek() != JsonToken.BEGIN_ARRAY) return false
            reader.beginArray()
            var itemCount = 0
            while (reader.hasNext()) {
                itemCount++
                if (itemCount > MAX_SNAPSHOT_ITEMS_PER_CHUNK) {
                    return false
                }
                skipAndValidateJsonValue(reader, depth = 0, budget = JsonParseBudget())
            }
            reader.endArray()
            reader.peek() == JsonToken.END_DOCUMENT
        } catch (_e: Exception) {
            false
        }
    }

    /**
     * String overload for [validateSnapshotChunkJsonStreaming] (retained for direct unit tests).
     */
    internal fun validateSnapshotChunkJsonStreaming(decJson: String): Boolean {
        return try {
            JsonReader(StringReader(decJson)).use { reader ->
                validateSnapshotChunkJsonStreaming(reader)
            }
        } catch (_e: Exception) {
            false
        }
    }

    private fun readSingleJsonValueFromReader(
        reader: JsonReader,
        depth: Int,
        budget: JsonParseBudget
    ): Any? {
        if (depth > MAX_JSON_NESTING_DEPTH) {
            throw IOException("Snapshot JSON nesting depth exceeded ($MAX_JSON_NESTING_DEPTH)")
        }
        budget.consumeNode()
        return when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> readSingleJsonObjectFromReader(reader, depth + 1, budget)
            JsonToken.BEGIN_ARRAY -> readSingleJsonArrayFromReader(reader, depth + 1, budget)
            JsonToken.STRING -> reader.nextString()
            JsonToken.NUMBER -> {
                val raw = reader.nextString()
                raw.toLongOrNull() ?: raw.toDoubleOrNull() ?: 0.0
            }
            JsonToken.BOOLEAN -> reader.nextBoolean()
            JsonToken.NULL -> {
                reader.nextNull()
                JSONObject.NULL
            }
            else -> throw IOException("Unexpected JSON token: ${reader.peek()}")
        }
    }

    private fun readSingleJsonObjectFromReader(
        reader: JsonReader,
        depth: Int = 0,
        budget: JsonParseBudget = JsonParseBudget()
    ): JSONObject {
        if (depth > MAX_JSON_NESTING_DEPTH) {
            throw IOException("Snapshot JSON object nesting depth exceeded ($MAX_JSON_NESTING_DEPTH)")
        }
        val obj = JSONObject()
        reader.beginObject()
        var fieldCount = 0
        while (reader.hasNext()) {
            fieldCount++
            if (fieldCount > MAX_JSON_OBJECT_FIELDS) {
                throw IOException("Snapshot JSON object field limit exceeded ($MAX_JSON_OBJECT_FIELDS)")
            }
            val name = reader.nextName()
            val value = readSingleJsonValueFromReader(reader, depth + 1, budget)
            obj.put(name, value)
        }
        reader.endObject()
        return obj
    }

    private fun readSingleJsonArrayFromReader(
        reader: JsonReader,
        depth: Int = 0,
        budget: JsonParseBudget = JsonParseBudget()
    ): JSONArray {
        if (depth > MAX_JSON_NESTING_DEPTH) {
            throw IOException("Snapshot JSON array nesting depth exceeded ($MAX_JSON_NESTING_DEPTH)")
        }
        val arr = JSONArray()
        reader.beginArray()
        var elemCount = 0
        while (reader.hasNext()) {
            elemCount++
            if (elemCount > MAX_JSON_ARRAY_ELEMENTS) {
                throw IOException("Snapshot JSON array element limit exceeded ($MAX_JSON_ARRAY_ELEMENTS)")
            }
            arr.put(readSingleJsonValueFromReader(reader, depth + 1, budget))
        }
        reader.endArray()
        return arr
    }

    private fun sumRemainingR2ChunkBytes(
        chunks: List<TeleportCryptoV2.R2SnapshotChunkEntry>,
        startIndex: Int
    ): Long {
        var total = 0L
        for (i in startIndex until chunks.size) {
            val b = chunks[i].bytes
            if (b <= 0L || b > MAX_R2_CHUNK_BYTES) return -1L
            total = saturatingAdd(total, b)
        }
        return total
    }

    /**
     * Phase-1 helper for 2-phase encrypted staging (in-memory chunkFetcher variant):
     * Verifies cumulative cache space, size, SHA-256, streaming AES-256-GCM decryption, and streaming
     * JSON structure (with element-count limits), then stages ONLY the encrypted ciphertext bytes to `cacheDir`.
     */
    private suspend fun fetchVerifyAndStageEncryptedR2Chunk(
        chunkPrefix: String,
        chunk: TeleportCryptoV2.R2SnapshotChunkEntry,
        chunkIndex: Int,
        remainingCumulativeStageBytes: Long,
        isEpochChange: Boolean,
        snapRev: Long,
        snapKv: Int,
        appKey: ByteArray,
        stageDir: File,
        chunkFetcher: suspend (chunkPrefix: String, chunk: TeleportCryptoV2.R2SnapshotChunkEntry) -> ByteArray?
    ): File? {
        if (chunk.bytes <= 0L || chunk.bytes > MAX_R2_CHUNK_BYTES) {
            return null
        }
        if (!hasSufficientCacheStorageForChunk(chunk.bytes, remainingCumulativeStageBytes, isEpochChange)) {
            return null
        }
        val rawBytes = chunkFetcher(chunkPrefix, chunk) ?: return null
        if (rawBytes.size.toLong() != chunk.bytes) {
            return null
        }
        val actualSha = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.sha256(rawBytes))
        if (!TeleportCryptoV2.constantTimeEquals(
                actualSha.toByteArray(Charsets.US_ASCII),
                chunk.sha256B64u.toByteArray(Charsets.US_ASCII)
            )
        ) {
            return null
        }
        val aadV2 = "v2|catalog_snapshot|part:${chunkIndex + 1}|$snapKv|$snapRev"
        val valid = withDecryptedSnapshotJsonReader(
            rawInput = ByteArrayInputStream(rawBytes),
            appKey = appKey,
            aadV2 = aadV2,
            maxEnvelopeBytes = MAX_R2_CHUNK_BYTES
        ) { reader ->
            validateSnapshotChunkJsonStreaming(reader)
        } ?: false
        if (!valid) {
            return null
        }
        val stagedFile = File(stageDir, "chunk_$chunkIndex.bin")
        stagedFile.writeBytes(rawBytes)
        return stagedFile
    }

    private fun readDbEpochIdLocked(db: SupportSQLiteDatabase): String {
        return db.query(
            "SELECT db_epoch_id FROM local_sync_meta WHERE id = 1"
        ).use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0).orEmpty().trim() else ""
        }
    }

    private fun decryptAndUpsertStagedEncryptedChunkInTransaction(
        db: SupportSQLiteDatabase,
        stagedFile: File,
        chunkIndex: Int,
        snapRev: Long,
        snapKv: Int,
        appKey: ByteArray,
        maxEnvelopeBytes: Long
    ): Int {
        val aadV2 = "v2|catalog_snapshot|part:${chunkIndex + 1}|$snapKv|$snapRev"
        return FileInputStream(stagedFile).use { fis ->
            withDecryptedSnapshotJsonReader(
                rawInput = fis,
                appKey = appKey,
                aadV2 = aadV2,
                maxEnvelopeBytes = maxEnvelopeBytes
            ) { reader ->
                upsertSnapshotItemsFromJsonReaderInTransaction(db, reader, snapRev, snapKv)
            } ?: throw IllegalStateException("Staged snapshot chunk decrypt failed at index $chunkIndex")
        }
    }

    /**
     * Single-chunk `!isEpochChange` fast path: atomically checks `readDbEpochIdLocked(db) == expectedExistingEpoch`,
     * streams-decrypts the single chunk directly into SQLCipher via [JsonReader], and advances `local_sync_meta`
     * all inside ONE transaction (zero staging, zero double-decrypt, zero partial commits).
     */
    private fun commitSingleNonEpochChunkAtomically(
        rawInput: InputStream,
        maxEnvelopeBytes: Long,
        chunkIndex: Int,
        expectedExistingEpoch: String,
        snapEpoch: String,
        snapRev: Long,
        snapKv: Int,
        appKey: ByteArray
    ): Int? {
        var upsertedTotal: Int? = null
        val cleanExpectedEpoch = expectedExistingEpoch.trim()
        val aadV2 = "v2|catalog_snapshot|part:${chunkIndex + 1}|$snapKv|$snapRev"
        synchronized(dbLock) {
            val db = writableDatabase
            db.beginTransaction()
            try {
                // Atomic concurrent-epoch guard inside the chunk transaction
                val currentEpochInTx = readDbEpochIdLocked(db)
                if (currentEpochInTx != cleanExpectedEpoch) {
                    upsertedTotal = null
                } else {
                    val count = withDecryptedSnapshotJsonReader(
                        rawInput = rawInput,
                        appKey = appKey,
                        aadV2 = aadV2,
                        maxEnvelopeBytes = maxEnvelopeBytes
                    ) { reader ->
                        upsertSnapshotItemsFromJsonReaderInTransaction(db, reader, snapRev, snapKv)
                    }
                    if (count != null) {
                        val cv = ContentValues().apply {
                            put("last_revision_id", snapRev)
                            put("last_media_id", "")
                            put("last_etag", "")
                            if (snapEpoch.isNotEmpty()) put("db_epoch_id", snapEpoch)
                            put("updated_at", System.currentTimeMillis())
                        }
                        db.update("local_sync_meta", SQLiteDatabase.CONFLICT_NONE, cv, "id = 1", emptyArray())
                        db.setTransactionSuccessful()
                        upsertedTotal = count
                    }
                }
            } finally {
                db.endTransaction()
            }
        }
        return upsertedTotal
    }

    /**
     * Phase-2 atomic commit for epoch swaps AND multi-chunk snapshots:
     * Atomically verifies `readDbEpochIdLocked(db) == expectedExistingEpoch` inside the SQLCipher transaction
     * BEFORE mutating any rows, optionally clears catalog/FTS/sources when [wipeExistingCatalog] is true,
     * streams every verified encrypted chunk via [FileInputStream] + [withDecryptedSnapshotJsonReader] into
     * SQLCipher, and updates `local_sync_meta` in a SINGLE transaction.
     * Local `watch_progress` and `watchlist` remain 100% untouched; any race or error rolls back cleanly
     * with ZERO partial commits.
     */
    private fun commitVerifiedSnapshotAtomically(
        stagedEncryptedFiles: List<File>,
        expectedExistingEpoch: String,
        snapEpoch: String,
        snapRev: Long,
        snapKv: Int,
        appKey: ByteArray,
        wipeExistingCatalog: Boolean,
        maxEnvelopeBytes: Long = MAX_STATIC_SNAPSHOT_PART_BYTES
    ): Int? {
        var upsertedTotal: Int? = null
        val cleanExpectedEpoch = expectedExistingEpoch.trim()
        synchronized(dbLock) {
            val db = writableDatabase
            db.beginTransaction()
            try {
                // Atomic concurrent-epoch guard: abort if another sync switched db_epoch_id during Phase 1
                val currentEpochInTx = readDbEpochIdLocked(db)
                if (currentEpochInTx != cleanExpectedEpoch) {
                    upsertedTotal = null
                } else {
                    if (wipeExistingCatalog) {
                        // Explicitly clear ONLY catalog + FTS5 + media_sources; NEVER touch watch_progress or watchlist
                        db.execSQL("DELETE FROM media_catalog;")
                        db.execSQL("DELETE FROM media_catalog_fts;")
                        db.execSQL(
                            """
                            CREATE TABLE IF NOT EXISTS media_catalog_fts_rowid (
                                media_id TEXT PRIMARY KEY,
                                fts_rowid INTEGER NOT NULL
                            );
                            """.trimIndent()
                        )
                        db.execSQL("DELETE FROM media_catalog_fts_rowid;")
                        db.execSQL("DELETE FROM media_sources;")
                    }

                    var runningTotal = 0
                    for ((cIdx, stagedFile) in stagedEncryptedFiles.withIndex()) {
                        runningTotal += decryptAndUpsertStagedEncryptedChunkInTransaction(
                            db = db,
                            stagedFile = stagedFile,
                            chunkIndex = cIdx,
                            snapRev = snapRev,
                            snapKv = snapKv,
                            appKey = appKey,
                            maxEnvelopeBytes = maxEnvelopeBytes
                        )
                    }

                    val cv = ContentValues().apply {
                        if (snapEpoch.isNotEmpty()) put("db_epoch_id", snapEpoch)
                        put("last_revision_id", snapRev)
                        put("last_media_id", "")
                        if (wipeExistingCatalog) {
                            put("last_sources_revision_id", 0L)
                        }
                        put("last_etag", "")
                        put("updated_at", System.currentTimeMillis())
                    }
                    db.update("local_sync_meta", SQLiteDatabase.CONFLICT_NONE, cv, "id = 1", emptyArray())
                    db.setTransactionSuccessful()
                    if (wipeExistingCatalog) {
                        ftsRowidBackfilled = true
                    }
                    upsertedTotal = runningTotal
                }
            } finally {
                db.endTransaction()
            }
            if (upsertedTotal != null && wipeExistingCatalog) {
                try {
                    db.query("PRAGMA incremental_vacuum(200)").use { it.moveToFirst() }
                } catch (_e: Exception) {}
            }
        }
        return upsertedTotal
    }

    internal suspend fun hydrateFromR2ManifestWithChunkFetcher(
        manifest: TeleportCryptoV2.R2SnapshotManifestSigned,
        adminEd25519PubkeyB64u: String,
        liveAppKeys: Map<Int, ByteArray>,
        currentLastRev: Long,
        chunkFetcher: suspend (chunkPrefix: String, chunk: TeleportCryptoV2.R2SnapshotChunkEntry) -> ByteArray?,
        onProgress: ((SyncProgressUpdate) -> Unit)? = null
    ): StaticSnapshotHydrateResult? {
        if (!TeleportCryptoV2.verifyR2SnapshotManifest(manifest, adminEd25519PubkeyB64u)) {
            return null
        }
        val snapRev = manifest.snapshotRev
        val snapKv = manifest.keyVersion
        val snapEpoch = manifest.dbEpochId?.trim().orEmpty()
        val existingEpoch = getSyncMeta().dbEpochId.trim()
        if (existingEpoch.isNotEmpty() && snapEpoch.isEmpty()) {
            return null
        }
        val isEpochChange = existingEpoch.isNotEmpty() && snapEpoch.isNotEmpty() && existingEpoch != snapEpoch
        if ((!isEpochChange && snapRev <= currentLastRev) || snapRev <= 0L || snapKv < 1 || manifest.chunks.isEmpty()) {
            return null
        }
        val appKey = liveAppKeys[snapKv] ?: return null
        val expectedPaths = TeleportCryptoV2.deriveR2SnapshotPaths(appKey, snapRev)
        if (expectedPaths.chunkPrefix != manifest.chunkPrefix) {
            return null
        }

        val totalChunks = manifest.chunks.size
        val totalEstimate = manifest.totalItems ?: manifest.chunks.sumOf { it.count }

        if (!isEpochChange && totalChunks == 1) {
            // Single-chunk fast path: zero disk staging, single-pass streaming decrypt, atomic epoch + items + meta commit
            val chunk = manifest.chunks[0]
            if (chunk.bytes <= 0L || chunk.bytes > MAX_R2_CHUNK_BYTES) return null
            if (!hasSufficientCacheStorageForChunk(chunk.bytes, chunk.bytes, isEpochChange = false)) return null
            val rawBytes = chunkFetcher(manifest.chunkPrefix, chunk) ?: return null
            if (rawBytes.size.toLong() != chunk.bytes) return null
            val actualSha = TeleportCryptoV2.encodeBase64Url(TeleportCryptoV2.sha256(rawBytes))
            if (!TeleportCryptoV2.constantTimeEquals(
                    actualSha.toByteArray(Charsets.US_ASCII),
                    chunk.sha256B64u.toByteArray(Charsets.US_ASCII)
                )
            ) {
                return null
            }
            val upsertedTotal = commitSingleNonEpochChunkAtomically(
                rawInput = ByteArrayInputStream(rawBytes),
                maxEnvelopeBytes = MAX_R2_CHUNK_BYTES,
                chunkIndex = 0,
                expectedExistingEpoch = existingEpoch,
                snapEpoch = snapEpoch,
                snapRev = snapRev,
                snapKv = snapKv,
                appKey = appKey
            ) ?: return null
            onProgress?.invoke(
                SyncProgressUpdate(
                    syncedItemsCount = upsertedTotal,
                    estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                    percent = 95,
                    pageNumber = 1,
                    currentRevisionId = snapRev,
                    serverHeadRevisionId = snapRev,
                    hasMore = true,
                    snapshotMode = "r2",
                    chunkIndex = 1,
                    totalChunks = 1
                )
            )
            return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
        }

        // 2-Phase Commit for epoch change AND multi-chunk !isEpochChange:
        // Phase 1 downloads, SHA-256/GCM/streaming-JSON-verifies, and stages ONLY encrypted ciphertext bytes in cacheDir.
        // Phase 2 re-verifies db_epoch_id == existingEpoch atomically, then commits all chunks + cursor in ONE transaction
        // so a mid-snapshot failure or concurrent epoch switch NEVER leaves partial commits or mixed-epoch rows.
        val stageDir = File(appContext.cacheDir, "${R2_STAGE_DIR_PREFIX}${System.nanoTime()}")
        val stagedFiles = ArrayList<File>(totalChunks)
        activeStageDirs.add(stageDir.name)
        try {
            if (!stageDir.mkdirs()) return null
            for (cIdx in 0 until totalChunks) {
                val chunk = manifest.chunks[cIdx]
                val remainingBytes = sumRemainingR2ChunkBytes(manifest.chunks, cIdx)
                if (remainingBytes <= 0L) return null
                val staged = fetchVerifyAndStageEncryptedR2Chunk(
                    chunkPrefix = manifest.chunkPrefix,
                    chunk = chunk,
                    chunkIndex = cIdx,
                    remainingCumulativeStageBytes = remainingBytes,
                    isEpochChange = isEpochChange,
                    snapRev = snapRev,
                    snapKv = snapKv,
                    appKey = appKey,
                    stageDir = stageDir,
                    chunkFetcher = chunkFetcher
                ) ?: return null
                stagedFiles.add(staged)

                val pct = (((cIdx + 1).toDouble() / totalChunks.toDouble()) * 80.0).toInt().coerceIn(5, 80)
                onProgress?.invoke(
                    SyncProgressUpdate(
                        syncedItemsCount = 0,
                        estimatedTotalItems = totalEstimate,
                        percent = pct,
                        pageNumber = cIdx + 1,
                        currentRevisionId = snapRev,
                        serverHeadRevisionId = snapRev,
                        hasMore = true,
                        snapshotMode = "r2",
                        chunkIndex = cIdx + 1,
                        totalChunks = totalChunks
                    )
                )
            }

            val upsertedTotal = commitVerifiedSnapshotAtomically(
                stagedEncryptedFiles = stagedFiles,
                expectedExistingEpoch = existingEpoch,
                snapEpoch = snapEpoch,
                snapRev = snapRev,
                snapKv = snapKv,
                appKey = appKey,
                wipeExistingCatalog = isEpochChange,
                maxEnvelopeBytes = MAX_R2_CHUNK_BYTES
            ) ?: return null
            onProgress?.invoke(
                SyncProgressUpdate(
                    syncedItemsCount = upsertedTotal,
                    estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                    percent = 95,
                    pageNumber = totalChunks,
                    currentRevisionId = snapRev,
                    serverHeadRevisionId = snapRev,
                    hasMore = true,
                    snapshotMode = "r2",
                    chunkIndex = totalChunks,
                    totalChunks = totalChunks
                )
            )
            return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
        } finally {
            activeStageDirs.remove(stageDir.name)
            try { stageDir.deleteRecursively() } catch (_cleanErr: Exception) {}
        }
    }

    /**
     * Streaming file-backed R2 manifest hydrator used by [tryHydrateFromR2Snapshot]:
     * Downloads each chunk directly into a stage file via [DigestOutputStream] (zero pre-allocated
     * `ByteArray` and zero `stagedFile.readBytes()` / `decJson: String` RAM materialization), verifies
     * cumulative `StatFs` free space (+ WAL/journal reserve) before every chunk, and commits atomically
     * with `readDbEpochIdLocked(db) == existingEpoch` inside the SQLCipher transaction.
     */
    internal suspend fun hydrateFromR2ManifestWithFileChunkFetcher(
        manifest: TeleportCryptoV2.R2SnapshotManifestSigned,
        adminEd25519PubkeyB64u: String,
        liveAppKeys: Map<Int, ByteArray>,
        currentLastRev: Long,
        fileChunkFetcher: suspend (chunkPrefix: String, chunk: TeleportCryptoV2.R2SnapshotChunkEntry, targetFile: File) -> Boolean,
        onProgress: ((SyncProgressUpdate) -> Unit)? = null
    ): StaticSnapshotHydrateResult? {
        if (!TeleportCryptoV2.verifyR2SnapshotManifest(manifest, adminEd25519PubkeyB64u)) {
            return null
        }
        val snapRev = manifest.snapshotRev
        val snapKv = manifest.keyVersion
        val snapEpoch = manifest.dbEpochId?.trim().orEmpty()
        val existingEpoch = getSyncMeta().dbEpochId.trim()
        if (existingEpoch.isNotEmpty() && snapEpoch.isEmpty()) {
            return null
        }
        val isEpochChange = existingEpoch.isNotEmpty() && snapEpoch.isNotEmpty() && existingEpoch != snapEpoch
        if ((!isEpochChange && snapRev <= currentLastRev) || snapRev <= 0L || snapKv < 1 || manifest.chunks.isEmpty()) {
            return null
        }
        val appKey = liveAppKeys[snapKv] ?: return null
        val expectedPaths = TeleportCryptoV2.deriveR2SnapshotPaths(appKey, snapRev)
        if (expectedPaths.chunkPrefix != manifest.chunkPrefix) {
            return null
        }

        val totalChunks = manifest.chunks.size
        val totalEstimate = manifest.totalItems ?: manifest.chunks.sumOf { it.count }
        val stageDir = File(appContext.cacheDir, "${R2_STAGE_DIR_PREFIX}${System.nanoTime()}")
        activeStageDirs.add(stageDir.name)

        try {
            if (!stageDir.mkdirs()) return null

            if (!isEpochChange && totalChunks == 1) {
                val chunk = manifest.chunks[0]
                if (chunk.bytes <= 0L || chunk.bytes > MAX_R2_CHUNK_BYTES) return null
                if (!hasSufficientCacheStorageForChunk(chunk.bytes, chunk.bytes, isEpochChange = false)) return null
                val singleChunkFile = File(stageDir, "chunk_0.bin")
                val downloaded = fileChunkFetcher(manifest.chunkPrefix, chunk, singleChunkFile)
                if (!downloaded || !singleChunkFile.exists() || singleChunkFile.length() != chunk.bytes) {
                    return null
                }
                val upsertedTotal = FileInputStream(singleChunkFile).use { fis ->
                    commitSingleNonEpochChunkAtomically(
                        rawInput = fis,
                        maxEnvelopeBytes = MAX_R2_CHUNK_BYTES,
                        chunkIndex = 0,
                        expectedExistingEpoch = existingEpoch,
                        snapEpoch = snapEpoch,
                        snapRev = snapRev,
                        snapKv = snapKv,
                        appKey = appKey
                    )
                } ?: return null
                onProgress?.invoke(
                    SyncProgressUpdate(
                        syncedItemsCount = upsertedTotal,
                        estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                        percent = 95,
                        pageNumber = 1,
                        currentRevisionId = snapRev,
                        serverHeadRevisionId = snapRev,
                        hasMore = true,
                        snapshotMode = "r2",
                        chunkIndex = 1,
                        totalChunks = 1
                    )
                )
                return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
            }

            val stagedFiles = ArrayList<File>(totalChunks)
            for (cIdx in 0 until totalChunks) {
                val chunk = manifest.chunks[cIdx]
                val remainingBytes = sumRemainingR2ChunkBytes(manifest.chunks, cIdx)
                if (remainingBytes <= 0L) return null
                if (!hasSufficientCacheStorageForChunk(chunk.bytes, remainingBytes, isEpochChange)) return null
                val stagedFile = File(stageDir, "chunk_$cIdx.bin")
                val downloaded = fileChunkFetcher(manifest.chunkPrefix, chunk, stagedFile)
                if (!downloaded || !stagedFile.exists() || stagedFile.length() != chunk.bytes) {
                    return null
                }
                val aadV2 = "v2|catalog_snapshot|part:${cIdx + 1}|$snapKv|$snapRev"
                val valid = FileInputStream(stagedFile).use { fis ->
                    withDecryptedSnapshotJsonReader(
                        rawInput = fis,
                        appKey = appKey,
                        aadV2 = aadV2,
                        maxEnvelopeBytes = MAX_R2_CHUNK_BYTES
                    ) { reader ->
                        validateSnapshotChunkJsonStreaming(reader)
                    }
                } ?: false
                if (!valid) return null
                stagedFiles.add(stagedFile)

                val pct = (((cIdx + 1).toDouble() / totalChunks.toDouble()) * 80.0).toInt().coerceIn(5, 80)
                onProgress?.invoke(
                    SyncProgressUpdate(
                        syncedItemsCount = 0,
                        estimatedTotalItems = totalEstimate,
                        percent = pct,
                        pageNumber = cIdx + 1,
                        currentRevisionId = snapRev,
                        serverHeadRevisionId = snapRev,
                        hasMore = true,
                        snapshotMode = "r2",
                        chunkIndex = cIdx + 1,
                        totalChunks = totalChunks
                    )
                )
            }

            val upsertedTotal = commitVerifiedSnapshotAtomically(
                stagedEncryptedFiles = stagedFiles,
                expectedExistingEpoch = existingEpoch,
                snapEpoch = snapEpoch,
                snapRev = snapRev,
                snapKv = snapKv,
                appKey = appKey,
                wipeExistingCatalog = isEpochChange,
                maxEnvelopeBytes = MAX_R2_CHUNK_BYTES
            ) ?: return null
            onProgress?.invoke(
                SyncProgressUpdate(
                    syncedItemsCount = upsertedTotal,
                    estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                    percent = 95,
                    pageNumber = totalChunks,
                    currentRevisionId = snapRev,
                    serverHeadRevisionId = snapRev,
                    hasMore = true,
                    snapshotMode = "r2",
                    chunkIndex = totalChunks,
                    totalChunks = totalChunks
                )
            )
            return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
        } finally {
            activeStageDirs.remove(stageDir.name)
            try { stageDir.deleteRecursively() } catch (_cleanErr: Exception) {}
        }
    }

    /**
     * Streams a single R2 chunk in 16 KiB slices directly into [targetFile] via [DigestOutputStream]
     * while computing SHA-256 on the fly and enforcing a strict 14 MiB hard cap (no `ByteArray(expectedLenInt)`).
     */
    private suspend fun streamR2ChunkToFileAndVerifySha256(
        url: String,
        targetFile: File,
        expectedBytes: Long,
        expectedSha256B64u: String
    ): Boolean {
        if (expectedBytes <= 0L || expectedBytes > MAX_R2_CHUNK_BYTES) return false
        val expectedShaBytes = try {
            TeleportCryptoV2.decodeBase64Url(expectedSha256B64u)
        } catch (_: Exception) {
            return false
        }
        if (expectedShaBytes.size != 32) return false

        val req = Request.Builder()
            .url(url)
            .get()
            .build()

        return suspendCancellableCoroutine { cont ->
            val call = authClient.httpClient.newCall(req)
            val resumed = AtomicBoolean(false)
            cont.invokeOnCancellation {
                try {
                    call.cancel()
                } catch (_: Throwable) {
                }
                try {
                    targetFile.delete()
                } catch (_: Throwable) {
                }
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    try { targetFile.delete() } catch (_: Exception) {}
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resume(false)
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        response.use { resp ->
                            if (!resp.isSuccessful) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val body = resp.body
                            if (body == null) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val contentLen = body.contentLength()
                            if (contentLen > MAX_R2_CHUNK_BYTES || (contentLen > 0L && contentLen != expectedBytes)) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val ok = body.byteStream().use { input ->
                                streamInputStreamToStageFileAndVerifySha256(
                                    input = input,
                                    targetFile = targetFile,
                                    expectedBytes = expectedBytes,
                                    maxBytes = MAX_R2_CHUNK_BYTES,
                                    expectedSha = expectedSha256B64u
                                )
                            }
                            if (resumed.compareAndSet(false, true) && cont.isActive) {
                                cont.resume(ok)
                            }
                        }
                    } catch (err: Throwable) {
                        try { targetFile.delete() } catch (_: Exception) {}
                        if (resumed.compareAndSet(false, true) && cont.isActive) {
                            cont.resumeWithException(err)
                        }
                    }
                }
            })
        }
    }

    /**
     * Streams catalog items from a decrypted JSON array [reader] via [android.util.JsonReader],
     * materializing at most ONE single item object at a time before upserting into SQLCipher,
     * with strict element-count limits and `JSONObject.NULL`-safe field extraction.
     */
    private fun upsertSnapshotItemsFromJsonReaderInTransaction(
        db: SupportSQLiteDatabase,
        reader: JsonReader,
        snapRev: Long,
        snapKv: Int
    ): Int {
        var count = 0
        var seenElements = 0
        if (reader.peek() != JsonToken.BEGIN_ARRAY) {
            throw IOException("Snapshot chunk payload is not a JSON array")
        }
        reader.beginArray()
        while (reader.hasNext()) {
            seenElements++
            if (seenElements > MAX_SNAPSHOT_ITEMS_PER_CHUNK) {
                throw IOException("Snapshot chunk item count exceeded ($MAX_SNAPSHOT_ITEMS_PER_CHUNK)")
            }
            if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                skipAndValidateJsonValue(reader, depth = 0, budget = JsonParseBudget())
                continue
            }
            val item = readSingleJsonObjectFromReader(reader, depth = 0, budget = JsonParseBudget())
            val mediaId = item.optNonNullString("media_id", "").trim()
            val metaJson = item.optJSONObject("meta") ?: continue
            if (mediaId.isEmpty()) continue
            val tmdbId = item.optInt("tmdb_id", 0)
            val mediaType = if (item.optNonNullString("media_type", "movie") == "tv") "tv" else "movie"
            val revId = item.optLong("revision_id", snapRev)
            val kv = item.optInt("key_version", snapKv).coerceAtLeast(1)
            val updatedAt = item.optLong("updated_at", System.currentTimeMillis())

            val title = metaJson.optNonNullString("title", metaJson.optNonNullString("name", "")).trim()
            val originalTitle = metaJson.optNonNullString(
                "original_title",
                metaJson.optNonNullString("original_name", "")
            ).trim()
            val overview = metaJson.optNonNullString("overview", "").trim()
            val genresText = jsonArrayOrStringToSearchText(metaJson.optNonNull("genres"))
            val castText = jsonArrayOrStringToSearchText(
                metaJson.optNonNull("cast") ?: metaJson.optNonNull("actors")
            )
            val releaseYear = sequenceOf(
                metaJson.optInt("year", 0),
                metaJson.optInt("release_year", 0),
                metaJson.optNonNullString("release_date", "").take(4).toIntOrNull() ?: 0,
                metaJson.optNonNullString("first_air_date", "").take(4).toIntOrNull() ?: 0
            ).firstOrNull { it > 1800 } ?: 0
            val posterPath = TeleportImageCache.pickRawPosterFromJson(metaJson)
            val backdropPath = TeleportImageCache.pickRawBackdropFromJson(metaJson)
            val rating = metaJson.optNonNullDouble(
                "vote_average",
                metaJson.optNonNullDouble("rating", 0.0)
            )

            upsertCatalogItemInTransaction(
                db = db,
                mediaId = mediaId,
                tmdbId = tmdbId,
                mediaType = mediaType,
                revisionId = revId,
                keyVersion = kv,
                encryptedMetaB64u = "",
                decryptedMetaJson = metaJson.toString(),
                title = title,
                originalTitle = originalTitle,
                overview = overview,
                genresText = genresText,
                castText = castText,
                releaseYear = releaseYear,
                posterPath = posterPath,
                backdropPath = backdropPath,
                rating = rating,
                updatedAt = updatedAt
            )
            count++
        }
        reader.endArray()
        if (reader.peek() != JsonToken.END_DOCUMENT) {
            throw IOException("Unexpected trailing tokens after snapshot chunk JSON array")
        }
        return count
    }

    /**
     * Streams a static snapshot part directly into [targetFile] via [DigestOutputStream] (no `ByteArrayOutputStream`
     * RAM materialization) and enforces constant-time SHA-256 verification (hex or Base64URL) and a hard byte cap.
     */
    private suspend fun streamStaticSnapshotPartToFileAndVerifySha256(
        url: String,
        targetFile: File,
        expectedSha: String?,
        maxBytes: Long = 24L * 1024L * 1024L
    ): Boolean {
        val req = Request.Builder()
            .url(url)
            .get()
            .build()

        return suspendCancellableCoroutine { cont ->
            val call = authClient.httpClient.newCall(req)
            val resumed = AtomicBoolean(false)
            cont.invokeOnCancellation {
                try {
                    call.cancel()
                } catch (_: Throwable) {
                }
                try {
                    targetFile.delete()
                } catch (_: Throwable) {
                }
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    try { targetFile.delete() } catch (_: Exception) {}
                    if (resumed.compareAndSet(false, true) && cont.isActive) {
                        cont.resume(false)
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        response.use { resp ->
                            if (!resp.isSuccessful) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val body = resp.body
                            if (body == null) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val contentLen = body.contentLength()
                            if (contentLen > maxBytes) {
                                if (resumed.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(false)
                                }
                                return
                            }
                            val ok = body.byteStream().use { input ->
                                streamInputStreamToStageFileAndVerifySha256(
                                    input = input,
                                    targetFile = targetFile,
                                    expectedBytes = null,
                                    maxBytes = maxBytes,
                                    expectedSha = expectedSha
                                )
                            }
                            if (resumed.compareAndSet(false, true) && cont.isActive) {
                                cont.resume(ok)
                            }
                        }
                    } catch (err: Throwable) {
                        try { targetFile.delete() } catch (_: Exception) {}
                        if (resumed.compareAndSet(false, true) && cont.isActive) {
                            cont.resumeWithException(err)
                        }
                    }
                }
            })
        }
    }

    /**
     * Priority 2 Fallback: Attempts to hydrate an empty local catalog (`cursorRev == 0`) from the Worker's encrypted
     * Static-Asset Basis-Snapshot (`/assets/tp-snap-manifest.json` + `/assets/tp-snap-*.bin`).
     * Completely optional — returns null on 404, missing key, or network error so normal D1 sync runs seamlessly.
     */
    private suspend fun tryHydrateFromStaticSnapshot(
        origin: String,
        currentLastRev: Long = 0L,
        onProgress: ((SyncProgressUpdate) -> Unit)?
    ): StaticSnapshotHydrateResult? {
        val liveAppKeys = keystoreVault.getAllLiveAppKeys()
        if (liveAppKeys.isEmpty()) return null
        val staticPartNameRegex = Regex("^tp-snap-\\d{4}\\.bin$")
        try {
            val manifestReq = Request.Builder()
                .url("$origin/assets/tp-snap-manifest.json")
                .get()
                .header("Accept", "application/json")
                .build()
            val manifestResp = authClient.executeCancellableCall(
                request = manifestReq,
                maxResponseBytes = 2 * 1024 * 1024
            )
            if (manifestResp.statusCode !in 200..299 || manifestResp.bodyText.isBlank()) {
                return null
            }
            val pinnedAdminPub = keystoreVault.getTofuConfig()?.adminEd25519PubkeyB64u?.trim()
                ?: run {
                    val snap = keystoreVault.getSnapshot()
                    try {
                        snap.adminEd25519PubkeyB64u?.trim()
                    } finally {
                        snap.zeroizeSensitiveCopies()
                    }
                }
            if (pinnedAdminPub.isNullOrBlank()) return null
            val parsedStaticManifest = try {
                TeleportCryptoV2.parseR2SnapshotManifestJson(manifestResp.bodyText)
            } catch (_: Exception) {
                return null
            }
            if (!TeleportCryptoV2.verifyR2SnapshotManifest(parsedStaticManifest, pinnedAdminPub)) {
                return null
            }
            if (parsedStaticManifest.schema != 1) return null
            val snapKv = parsedStaticManifest.keyVersion.coerceAtLeast(1)
            val snapRev = parsedStaticManifest.snapshotRev
            val snapEpoch = parsedStaticManifest.dbEpochId?.trim().orEmpty()
            val totalEstimate = parsedStaticManifest.totalItems ?: parsedStaticManifest.chunks.sumOf { it.count }
            val verifiedChunks = parsedStaticManifest.chunks
            if (verifiedChunks.size > 100) return null
            val existingEpoch = getSyncMeta().dbEpochId.trim()
            if (existingEpoch.isNotEmpty() && snapEpoch.isEmpty()) return null
            val isEpochChange = existingEpoch.isNotEmpty() && snapEpoch.isNotEmpty() && existingEpoch != snapEpoch
            if ((!isEpochChange && snapRev <= currentLastRev) || snapRev <= 0L || verifiedChunks.isEmpty()) return null
            if (isEpochChange && !verifyExpectedWorkerDbEpoch(origin, snapEpoch, existingEpoch, currentLastRev)) {
                return null
            }

            val appKey = liveAppKeys[snapKv] ?: return null
            data class StaticPartSpec(val file: String, val expectedSha: String, val estBytes: Long)
            val partSpecs = ArrayList<StaticPartSpec>(verifiedChunks.size)
            for (ch in verifiedChunks) {
                val file = ch.file.trim()
                if (!staticPartNameRegex.matches(file)) return null
                val expectedSha = ch.sha256B64u.trim()
                if (expectedSha.isEmpty()) return null
                val rawEstBytes = ch.bytes
                val estBytes = if (rawEstBytes <= 0L) {
                    MAX_STATIC_SNAPSHOT_PART_BYTES
                } else {
                    minOf(rawEstBytes, MAX_STATIC_SNAPSHOT_PART_BYTES)
                }
                partSpecs.add(StaticPartSpec(file = file, expectedSha = expectedSha, estBytes = estBytes))
            }

            val stageDir = File(appContext.cacheDir, "${SNAP_STAGE_DIR_PREFIX}${System.nanoTime()}")
            activeStageDirs.add(stageDir.name)
            try {
                if (!stageDir.mkdirs()) return null

                if (!isEpochChange && partSpecs.size == 1) {
                    val spec = partSpecs[0]
                    if (!hasSufficientCacheStorageForChunk(spec.estBytes, spec.estBytes, isEpochChange = false)) {
                        return null
                    }
                    val singlePartFile = File(stageDir, "part_0.bin")
                    val downloaded = streamStaticSnapshotPartToFileAndVerifySha256(
                        url = "$origin/assets/${Uri.encode(spec.file)}",
                        targetFile = singlePartFile,
                        expectedSha = spec.expectedSha,
                        maxBytes = MAX_STATIC_SNAPSHOT_PART_BYTES
                    )
                    if (!downloaded || !singlePartFile.exists()) return null
                    val upsertedTotal = FileInputStream(singlePartFile).use { fis ->
                        commitSingleNonEpochChunkAtomically(
                            rawInput = fis,
                            maxEnvelopeBytes = MAX_STATIC_SNAPSHOT_PART_BYTES,
                            chunkIndex = 0,
                            expectedExistingEpoch = existingEpoch,
                            snapEpoch = snapEpoch,
                            snapRev = snapRev,
                            snapKv = snapKv,
                            appKey = appKey
                        )
                    } ?: return null
                    onProgress?.invoke(
                        SyncProgressUpdate(
                            syncedItemsCount = upsertedTotal,
                            estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                            percent = 95,
                            pageNumber = 1,
                            currentRevisionId = snapRev,
                            serverHeadRevisionId = snapRev,
                            hasMore = true,
                            snapshotMode = "static",
                            chunkIndex = 1,
                            totalChunks = 1
                        )
                    )
                    return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
                }

                // Phase 1: Stream each part via DigestOutputStream, verify SHA-256, streaming AES-GCM decrypt,
                // and validate JSON via streaming JsonReader (with element-count limits) BEFORE committing.
                // Zero-Knowledge: stage ONLY encrypted ciphertext bytes in cacheDir (never plaintext JSON!).
                val stagedPartFiles = ArrayList<File>(partSpecs.size)
                for (pIdx in partSpecs.indices) {
                    val spec = partSpecs[pIdx]
                    var remainingBytes = 0L
                    for (j in pIdx until partSpecs.size) {
                        remainingBytes = saturatingAdd(remainingBytes, partSpecs[j].estBytes)
                    }
                    if (!hasSufficientCacheStorageForChunk(spec.estBytes, remainingBytes, isEpochChange)) {
                        return null
                    }

                    val stagedFile = File(stageDir, "part_$pIdx.bin")
                    val downloaded = streamStaticSnapshotPartToFileAndVerifySha256(
                        url = "$origin/assets/${Uri.encode(spec.file)}",
                        targetFile = stagedFile,
                        expectedSha = spec.expectedSha,
                        maxBytes = MAX_STATIC_SNAPSHOT_PART_BYTES
                    )
                    if (!downloaded || !stagedFile.exists()) return null
                    val aadV2 = "v2|catalog_snapshot|part:${pIdx + 1}|$snapKv|$snapRev"
                    val valid = FileInputStream(stagedFile).use { fis ->
                        withDecryptedSnapshotJsonReader(
                            rawInput = fis,
                            appKey = appKey,
                            aadV2 = aadV2,
                            maxEnvelopeBytes = MAX_STATIC_SNAPSHOT_PART_BYTES
                        ) { reader ->
                            validateSnapshotChunkJsonStreaming(reader)
                        }
                    } ?: false
                    if (!valid) return null
                    stagedPartFiles.add(stagedFile)

                    val pct = (((pIdx + 1).toDouble() / partSpecs.size.toDouble()) * 80.0).toInt().coerceIn(5, 80)
                    onProgress?.invoke(
                        SyncProgressUpdate(
                            syncedItemsCount = 0,
                            estimatedTotalItems = totalEstimate,
                            percent = pct,
                            pageNumber = pIdx + 1,
                            currentRevisionId = snapRev,
                            serverHeadRevisionId = snapRev,
                            hasMore = true,
                            snapshotMode = "static",
                            chunkIndex = pIdx + 1,
                            totalChunks = partSpecs.size
                        )
                    )
                }

                // Phase 2: All parts verified — atomically re-verify db_epoch_id & commit all parts + cursor in ONE tx
                val upsertedTotal = commitVerifiedSnapshotAtomically(
                    stagedEncryptedFiles = stagedPartFiles,
                    expectedExistingEpoch = existingEpoch,
                    snapEpoch = snapEpoch,
                    snapRev = snapRev,
                    snapKv = snapKv,
                    appKey = appKey,
                    wipeExistingCatalog = isEpochChange,
                    maxEnvelopeBytes = MAX_STATIC_SNAPSHOT_PART_BYTES
                ) ?: return null
                onProgress?.invoke(
                    SyncProgressUpdate(
                        syncedItemsCount = upsertedTotal,
                        estimatedTotalItems = maxOf(totalEstimate, upsertedTotal),
                        percent = 95,
                        pageNumber = partSpecs.size,
                        currentRevisionId = snapRev,
                        serverHeadRevisionId = snapRev,
                        hasMore = true,
                        snapshotMode = "static",
                        chunkIndex = partSpecs.size,
                        totalChunks = partSpecs.size
                    )
                )
                return StaticSnapshotHydrateResult(snapshotRevisionId = snapRev, itemsUpserted = upsertedTotal)
            } finally {
                activeStageDirs.remove(stageDir.name)
                try { stageDir.deleteRecursively() } catch (_cleanErr: Exception) {}
            }
        } catch (_e: Exception) {
            return null
        } finally {
            liveAppKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }
        }
    }

    private suspend fun fetchSyncPageWithExponentialBackoff(
        url: String,
        ifNoneMatchEtag: String?,
        serverOrigin: String
    ): SyncHttpPageResponse {
        var attempt = 0
        var lastResp: SyncHttpPageResponse? = null

        while (attempt < MAX_RETRY_ATTEMPTS) {
            attempt++
            try {
                var token = keystoreVault.getSessionToken()
                if (token.isNullOrBlank() && !keystoreVault.getUserHash().isNullOrBlank()) {
                    token = authClient.authenticateWithEd25519Challenge(serverOrigin).sessionToken
                }

                val resp = executeRawSyncGet(url, token, ifNoneMatchEtag)
                if (resp.statusCode == 304 || resp.statusCode in 200..299) {
                    return resp
                }

                // 1x Clock re-sync + Ed25519 re-auth on 401
                if (resp.statusCode == 401 && attempt == 1 && !keystoreVault.getUserHash().isNullOrBlank()) {
                    authClient.syncServerClockOffset(serverUrl = serverOrigin, force = true)
                    val freshToken = authClient.authenticateWithEd25519Challenge(serverOrigin).sessionToken
                    val retry401 = executeRawSyncGet(url, freshToken, ifNoneMatchEtag)
                    if (retry401.statusCode == 304 || retry401.statusCode in 200..299) {
                        return retry401
                    }
                    lastResp = retry401
                } else {
                    lastResp = resp
                }

                val currentResp = lastResp ?: resp
                val parsedCode = currentResp.errorCode
                    ?: TeleportErrorTranslator.extractErrorCode(currentResp.bodyText, currentResp.json)
                if (isNonRetryableWorkerErrorCode(parsedCode)) {
                    return currentResp.copy(errorCode = parsedCode)
                }

                // Non-retryable client errors (except 408 / 429)
                if (currentResp.statusCode in 400..499 && currentResp.statusCode != 408 && currentResp.statusCode != 429) {
                    return currentResp
                }

                if (attempt < MAX_RETRY_ATTEMPTS) {
                    val backoffMs = computeBackoffWithJitterMs(attempt, currentResp.retryAfterMs)
                    delay(backoffMs)
                }
            } catch (apiEx: TeleportWorkerApiException) {
                lastResp = SyncHttpPageResponse(
                    statusCode = apiEx.statusCode,
                    bodyText = apiEx.rawBody.ifBlank { apiEx.message.orEmpty() },
                    json = null,
                    etag = null,
                    retryAfterMs = apiEx.retryAfterMs,
                    errorCode = apiEx.errorCode,
                    botUsername = apiEx.botUsername
                )
                if (isNonRetryableWorkerErrorCode(apiEx.errorCode) ||
                    (apiEx.statusCode in 400..499 && apiEx.statusCode != 408 && apiEx.statusCode != 429)
                ) {
                    return lastResp
                }
                if (attempt < MAX_RETRY_ATTEMPTS) {
                    val backoffMs = computeBackoffWithJitterMs(attempt, apiEx.retryAfterMs)
                    delay(backoffMs)
                }
            } catch (ioe: IOException) {
                val translated = TeleportErrorTranslator.translateThrowable(ioe, authClient.getCachedBotUsername())
                lastResp = SyncHttpPageResponse(
                    statusCode = 0,
                    bodyText = translated.userMessage,
                    json = null,
                    etag = null,
                    retryAfterMs = null,
                    errorCode = translated.errorCode,
                    botUsername = translated.botUsername
                )
                if (attempt < MAX_RETRY_ATTEMPTS) {
                    val backoffMs = computeBackoffWithJitterMs(attempt, null)
                    delay(backoffMs)
                }
            }
        }

        return lastResp ?: SyncHttpPageResponse(0, "Sync fehlgeschlagen", null, null, null)
    }

    private fun computeBackoffWithJitterMs(attempt: Int, retryAfterMs: Long?): Long {
        val expDelay = (BASE_BACKOFF_MS * (1L shl (attempt - 1).coerceAtLeast(0))).coerceAtMost(MAX_BACKOFF_MS)
        val base = if (retryAfterMs != null && retryAfterMs > 0L) {
            maxOf(retryAfterMs.coerceAtMost(MAX_BACKOFF_MS), expDelay)
        } else {
            expDelay
        }
        val jitter = (jitterRandom.nextInt(750) + 50).toLong()
        return (base + jitter).coerceAtMost(MAX_BACKOFF_MS + 1000L)
    }

    private suspend fun executeRawSyncGet(
        url: String,
        bearerToken: String?,
        ifNoneMatchEtag: String?
    ): SyncHttpPageResponse {
        val identity = keystoreVault.getOrCreateDeviceIdentity()
        val deviceId = identity.deviceId
        Arrays.fill(identity.ed25519PrivateKey, 0.toByte())
        Arrays.fill(identity.x25519PrivateKey, 0.toByte())
        val reqBuilder = Request.Builder()
            .url(url)
            .get()
            .header("Accept", "application/json")
            .header("X-Device-Id", deviceId)
            .header("X-Client-Timestamp", authClient.adjustedCurrentTimeMillis().toString())

        if (!bearerToken.isNullOrBlank()) {
            reqBuilder.header("Authorization", "Bearer $bearerToken")
        }
        if (!ifNoneMatchEtag.isNullOrBlank()) {
            reqBuilder.header("If-None-Match", ifNoneMatchEtag)
        }

        val rawResp = authClient.executeCancellableCall(
            request = reqBuilder.build(),
            maxResponseBytes = 8 * 1024 * 1024
        )
        val code = rawResp.statusCode
        val etag = rawResp.etagHeader
        val dbEpochHeader = rawResp.dbEpochHeader
        val retryAfterHeader = rawResp.retryAfterHeader
        val bodyStr = rawResp.bodyText
        val parsedJson = if (bodyStr.trim().startsWith("{")) {
            try {
                JSONObject(bodyStr)
            } catch (_e: Exception) {
                null
            }
        } else {
            null
        }

        val retryAfterSeconds = retryAfterHeader?.toLongOrNull()
        val retryAfterMs = when {
            retryAfterSeconds != null && retryAfterSeconds > 0L -> retryAfterSeconds * 1000L
            parsedJson?.has("retry_after_ms") == true -> parsedJson.optLong("retry_after_ms", 0L).takeIf { it > 0L }
            else -> null
        }

        return SyncHttpPageResponse(
            statusCode = code,
            bodyText = bodyStr,
            json = parsedJson,
            etag = etag,
            retryAfterMs = retryAfterMs,
            dbEpochHeader = dbEpochHeader
        )
    }

    private data class KeyVersionCheckOutcome(
        val attemptedRefresh: Boolean,
        val rotatedToKeyVersion: Int? = null,
        val missingKeyVersion: Int? = null
    )

    private suspend fun ensureKeyVersionsAvailable(
        itemsArr: JSONArray,
        sourcesArr: JSONArray,
        serverOrigin: String,
        serverCurrentKeyVersion: Int = 0
    ): KeyVersionCheckOutcome {
        val currentKeys = keystoreVault.getAllLiveAppKeys()
        val prevMaxKv = currentKeys.keys.maxOrNull() ?: 0
        var highestMissingKv: Int? = null
        try {
            if (serverCurrentKeyVersion >= 1 && !currentKeys.containsKey(serverCurrentKeyVersion)) {
                highestMissingKv = serverCurrentKeyVersion
            }
            for (i in 0 until itemsArr.length()) {
                val item = itemsArr.optJSONObject(i) ?: continue
                if (item.optInt("is_deleted", 0) != 0 || item.optBoolean("is_deleted", false) || item.optLong("deleted_at", 0L) > 0L) continue
                val kv = item.optInt("key_version", 1)
                if (kv >= 1 && !currentKeys.containsKey(kv)) {
                    highestMissingKv = maxOf(highestMissingKv ?: 0, kv)
                }
            }
            for (i in 0 until sourcesArr.length()) {
                val src = sourcesArr.optJSONObject(i) ?: continue
                if (src.optInt("is_deleted", 0) != 0 || src.optBoolean("is_deleted", false) || src.optLong("deleted_at", 0L) > 0L) continue
                val kv = src.optInt("key_version", 1)
                if (kv >= 1 && !currentKeys.containsKey(kv)) {
                    highestMissingKv = maxOf(highestMissingKv ?: 0, kv)
                }
            }
        } finally {
            currentKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
        }
        if (highestMissingKv != null) {
            try {
                val refreshed = authClient.refreshStaleKeyEnvelopes(serverOrigin)
                refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }
            } catch (apiEx: TeleportWorkerApiException) {
                val codeUpper = apiEx.errorCode?.trim()?.uppercase()
                if (apiEx.statusCode == 403 && isRevokedWorkerErrorCode(codeUpper)) {
                    throw apiEx
                }
            } catch (_e: Exception) {}
            val afterKeys = keystoreVault.getAllLiveAppKeys()
            return try {
                val afterMaxKv = afterKeys.keys.maxOrNull() ?: 0
                val rotatedKv = if (afterMaxKv > prevMaxKv && prevMaxKv > 0) afterMaxKv else null
                val stillMissing = if (!afterKeys.containsKey(highestMissingKv)) highestMissingKv else null
                KeyVersionCheckOutcome(
                    attemptedRefresh = true,
                    rotatedToKeyVersion = rotatedKv,
                    missingKeyVersion = stillMissing
                )
            } finally {
                afterKeys.values.forEach { Arrays.fill(it, 0.toByte()) }
            }
        }
        return KeyVersionCheckOutcome(attemptedRefresh = false)
    }

    private data class BatchApplyOutcome(
        val upsertedCount: Int,
        val deletedCount: Int,
        val sourcesUpsertedCount: Int,
        val nextCursor: CompositeCursor,
        val nextSourcesRev: Long,
        val savedEtag: String,
        val blockedByMissingKey: Boolean = false,
        val missingKeyVersion: Int? = null,
        val decryptFailedCount: Int = 0,
        val blockedByDecryptError: Boolean = false
    )

    private fun applySyncBatchTransaction(
        itemsArr: JSONArray,
        sourcesArr: JSONArray,
        serverEpochId: String,
        previousCursor: CompositeCursor,
        previousSourcesRev: Long,
        explicitNextCursorObj: JSONObject?,
        responseEtag: String,
        hasMore: Boolean = false,
        serverCatalogHeadRev: Long = 0L
    ): BatchApplyOutcome {
        return synchronized(dbLock) {
        val liveAppKeys = keystoreVault.getAllLiveAppKeys()
        try {
        var upserted = 0
        var deleted = 0
        var sourcesUpserted = 0
        var maxRev = previousCursor.revisionId
        var maxMediaIdAtRev = previousCursor.mediaId
        var maxSourcesRev = previousSourcesRev
        var blockedByMissingKey = false
        var missingKeyVersion: Int? = null
        var decryptFailedCount = 0

        val db = writableDatabase
        db.beginTransaction()
        try {
            for (i in 0 until itemsArr.length()) {
                val item = itemsArr.optJSONObject(i) ?: continue
                val mediaId = item.optString("media_id", "").trim()
                if (mediaId.isEmpty()) continue
                val tmdbId = item.optInt("tmdb_id", 0)
                val mediaType = item.optString("media_type", "movie").lowercase().let {
                    if (it == "tv") "tv" else "movie"
                }
                val revisionId = item.optLong("revision_id", 0L)
                val keyVersion = item.optInt("key_version", 1)
                val isDeleted = if (
                    item.optInt("is_deleted", 0) != 0 ||
                    item.optBoolean("is_deleted", false) ||
                    item.optLong("deleted_at", 0L) > 0L
                ) 1 else 0
                val encryptedMetaB64u = item.optString("encrypted_meta_b64u", "").trim()
                val updatedAt = item.optLong("updated_at", System.currentTimeMillis())

                if (isDeleted == 1) {
                    // Tombstone (is_deleted / deleted_at): delete from local catalog + FTS5 + media_sources (+ legacy tv_/s_ alias)
                    val aliasMediaId = when {
                        mediaId.startsWith("tv_") -> "s_${mediaId.removePrefix("tv_")}"
                        mediaId.startsWith("s_") -> "tv_${mediaId.removePrefix("s_")}"
                        else -> null
                    }
                    db.delete("media_catalog", "media_id = ?", arrayOf(mediaId))
                    deleteCatalogFtsEntry(db, mediaId)
                    db.delete("media_sources", "media_id = ?", arrayOf(mediaId))
                    if (aliasMediaId != null) {
                        db.delete("media_catalog", "media_id = ?", arrayOf(aliasMediaId))
                        deleteCatalogFtsEntry(db, aliasMediaId)
                        db.delete("media_sources", "media_id = ?", arrayOf(aliasMediaId))
                    }
                    deleted++
                    if (revisionId > maxRev || (revisionId == maxRev && mediaId > maxMediaIdAtRev)) {
                        maxRev = revisionId
                        maxMediaIdAtRev = mediaId
                    }
                    continue
                }

                // Decrypt encrypted_meta_b64u via TeleportCrypto (Zero-Knowledge: never trust unauthenticated plaintext meta from server)
                val appKey = liveAppKeys[keyVersion]
                if (encryptedMetaB64u.isEmpty()) {
                    // Reject unauthenticated row without ciphertext envelope
                    continue
                }
                if (appKey == null) {
                    // Key-Rotation-Schutz: Cursor NIEMALS über eine Zeile mit unbekannter key_version vorrücken!
                    blockedByMissingKey = true
                    missingKeyVersion = keyVersion
                    break
                }

                var decryptedJsonStr = ""
                var title = ""
                var originalTitle = ""
                var overview = ""
                var genresText = ""
                var castText = ""
                var releaseYear = 0
                var posterPath = ""
                var backdropPath = ""
                var rating = 0.0

                try {
                    val aadV2 = TeleportCrypto.buildMediaCatalogAadV2(mediaId, keyVersion, revisionId.coerceAtLeast(0L))
                    val aadV1 = TeleportCrypto.buildMediaCatalogAad(mediaId, keyVersion)
                    decryptedJsonStr = TeleportCrypto.decryptGcmEnvelopeAuto(
                        envelopeB64u = encryptedMetaB64u,
                        masterKey = appKey,
                        aadV2 = aadV2,
                        aadV1 = aadV1,
                        bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                        maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                    )
                    val metaJson = JSONObject(decryptedJsonStr)
                    title = metaJson.optNonNullString("title", metaJson.optNonNullString("name", "")).trim()
                    originalTitle = metaJson.optNonNullString(
                        "original_title",
                        metaJson.optNonNullString("original_name", "")
                    ).trim()
                    overview = metaJson.optNonNullString("overview", "").trim()
                    genresText = jsonArrayOrStringToSearchText(metaJson.optNonNull("genres"))
                    castText = jsonArrayOrStringToSearchText(
                        metaJson.optNonNull("cast") ?: metaJson.optNonNull("actors")
                    )
                    releaseYear = sequenceOf(
                        metaJson.optInt("year", 0),
                        metaJson.optInt("release_year", 0),
                        metaJson.optNonNullString("release_date", "").take(4).toIntOrNull() ?: 0,
                        metaJson.optNonNullString("first_air_date", "").take(4).toIntOrNull() ?: 0
                    ).firstOrNull { it > 1800 } ?: 0
                    posterPath = TeleportImageCache.pickRawPosterFromJson(metaJson)
                    backdropPath = TeleportImageCache.pickRawBackdropFromJson(metaJson)
                    rating = metaJson.optNonNullDouble(
                        "vote_average",
                        metaJson.optNonNullDouble("rating", 0.0)
                    )
                } catch (decErr: Exception) {
                    // Track failed rows loudly so mass-decrypt errors never silently advance the cursor past missing items
                    decryptFailedCount++
                    if (decryptFailedCount <= 5) {
                        android.util.Log.w(
                            "TelePortSync",
                            "Catalog decrypt failed for $mediaId (rev=$revisionId, kv=$keyVersion): ${decErr.javaClass.simpleName}"
                        )
                    }
                    continue
                }

                upsertCatalogItemInTransaction(
                    db = db,
                    mediaId = mediaId,
                    tmdbId = tmdbId,
                    mediaType = mediaType,
                    revisionId = revisionId,
                    keyVersion = keyVersion,
                    encryptedMetaB64u = encryptedMetaB64u,
                    decryptedMetaJson = decryptedJsonStr,
                    title = title,
                    originalTitle = originalTitle,
                    overview = overview,
                    genresText = genresText,
                    castText = castText,
                    releaseYear = releaseYear,
                    posterPath = posterPath,
                    backdropPath = backdropPath,
                    rating = rating,
                    updatedAt = updatedAt
                )
                upserted++

                if (revisionId > maxRev || (revisionId == maxRev && mediaId > maxMediaIdAtRev)) {
                    maxRev = revisionId
                    maxMediaIdAtRev = mediaId
                }

                // If item also bundles inline `sources_rows` or `encrypted_sources_b64u`, index them as well
                val inlineSourcesB64u = item.optString("encrypted_sources_b64u", "").trim()
                if (inlineSourcesB64u.isNotEmpty()) {
                    val season = item.optInt("season", 0)
                    val episode = item.optInt("episode", 0)
                    upsertMediaSourcesInTransaction(
                        db = db,
                        mediaId = mediaId,
                        tmdbId = tmdbId,
                        season = season,
                        episode = episode,
                        revisionId = revisionId,
                        keyVersion = keyVersion,
                        isDeleted = 0,
                        encryptedSourcesB64u = inlineSourcesB64u,
                        liveAppKeys = liveAppKeys,
                        updatedAt = updatedAt
                    )
                    sourcesUpserted++
                }
            }

            // Process dedicated `media_sources` delta rows if included in `/api/catalog/sync`
            if (!blockedByMissingKey) {
                for (j in 0 until sourcesArr.length()) {
                    val srcRow = sourcesArr.optJSONObject(j) ?: continue
                    val mediaId = srcRow.optString("media_id", "").trim()
                    if (mediaId.isEmpty()) continue
                    val tmdbId = srcRow.optInt("tmdb_id", 0)
                    val season = srcRow.optInt("season", 0)
                    val episode = srcRow.optInt("episode", 0)
                    val revisionId = srcRow.optLong("revision_id", 0L)
                    val keyVersion = srcRow.optInt("key_version", 1)
                    val isDeleted = if (
                        srcRow.optInt("is_deleted", 0) != 0 ||
                        srcRow.optBoolean("is_deleted", false) ||
                        srcRow.optLong("deleted_at", 0L) > 0L
                    ) 1 else 0
                    val encryptedSourcesB64u = srcRow.optString("encrypted_sources_b64u", "").trim()
                    val updatedAt = srcRow.optLong("updated_at", System.currentTimeMillis())

                    if (isDeleted == 0 && encryptedSourcesB64u.isNotEmpty() && liveAppKeys[keyVersion] == null) {
                        blockedByMissingKey = true
                        missingKeyVersion = keyVersion
                        break
                    }

                    if (revisionId > maxSourcesRev) {
                        maxSourcesRev = revisionId
                    }

                    upsertMediaSourcesInTransaction(
                        db = db,
                        mediaId = mediaId,
                        tmdbId = tmdbId,
                        season = season,
                        episode = episode,
                        revisionId = revisionId,
                        keyVersion = keyVersion,
                        isDeleted = isDeleted,
                        encryptedSourcesB64u = encryptedSourcesB64u,
                        liveAppKeys = liveAppKeys,
                        updatedAt = updatedAt
                    )
                    if (isDeleted == 0) {
                        sourcesUpserted++
                    }
                }
            }

            val blockedByDecryptError = decryptFailedCount > 0 && itemsArr.length() > 0
            if (decryptFailedCount > 5) {
                android.util.Log.w(
                    "TelePortSync",
                    "Batch decrypt failures total=$decryptFailedCount (upserted=$upserted, deleted=$deleted, items=${itemsArr.length()})"
                )
            }
            val nextCursor = if (blockedByMissingKey || blockedByDecryptError) {
                if (blockedByDecryptError) previousCursor else CompositeCursor(maxRev, maxMediaIdAtRev)
            } else {
                val nextRev = if (explicitNextCursorObj != null && explicitNextCursorObj.has("revision_id")) {
                    explicitNextCursorObj.optLong("revision_id", maxRev)
                } else {
                    maxRev
                }
                val nextMediaId = if (explicitNextCursorObj != null && explicitNextCursorObj.has("media_id")) {
                    explicitNextCursorObj.optString("media_id", maxMediaIdAtRev).ifEmpty { maxMediaIdAtRev }
                } else {
                    maxMediaIdAtRev
                }
                CompositeCursor(nextRev, nextMediaId)
            }

            val catalogHeadRev = if (serverCatalogHeadRev > 0L) {
                maxOf(serverCatalogHeadRev, nextCursor.revisionId)
            } else {
                nextCursor.revisionId
            }
            val effectiveEtag = if (blockedByMissingKey || blockedByDecryptError) {
                ""
            } else if (!hasMore && serverEpochId.isNotEmpty()) {
                "W/\"tp1-$serverEpochId-$catalogHeadRev-head\""
            } else {
                responseEtag
            }

            if (!blockedByDecryptError) {
                updateSyncCursorAndEtag(
                    db = db,
                    dbEpochId = serverEpochId,
                    lastRevisionId = nextCursor.revisionId,
                    lastMediaId = nextCursor.mediaId,
                    lastSourcesRevisionId = maxSourcesRev,
                    lastEtag = if (blockedByMissingKey) "" else effectiveEtag.ifBlank { null }
                )
            }

            db.setTransactionSuccessful()
            return BatchApplyOutcome(
                upsertedCount = upserted,
                deletedCount = deleted,
                sourcesUpsertedCount = sourcesUpserted,
                nextCursor = nextCursor,
                nextSourcesRev = maxSourcesRev,
                savedEtag = effectiveEtag,
                blockedByMissingKey = blockedByMissingKey,
                missingKeyVersion = missingKeyVersion,
                decryptFailedCount = decryptFailedCount,
                blockedByDecryptError = blockedByDecryptError
            )
        } finally {
            db.endTransaction()
        }
        } finally {
            liveAppKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }
        }
        }
    }

    private fun upsertCatalogItemInTransaction(
        db: SupportSQLiteDatabase,
        mediaId: String,
        tmdbId: Int,
        mediaType: String,
        revisionId: Long,
        keyVersion: Int,
        encryptedMetaB64u: String,
        decryptedMetaJson: String,
        title: String,
        originalTitle: String,
        overview: String,
        genresText: String,
        castText: String,
        releaseYear: Int,
        posterPath: String,
        backdropPath: String,
        rating: Double,
        updatedAt: Long
    ) {
        // Remove conflicting (tmdb_id, media_type) if media_id was re-keyed (and clean its FTS row)
        val staleIds = mutableListOf<String>()
        db.query(
            "SELECT media_id FROM media_catalog WHERE tmdb_id = ? AND media_type = ? AND media_id != ?",
            arrayOf(tmdbId.toString(), mediaType, mediaId)
        ).use { c ->
            while (c.moveToNext()) {
                val oldId = c.getString(0)
                if (!oldId.isNullOrBlank()) staleIds.add(oldId)
            }
        }
        for (oldId in staleIds) {
            deleteCatalogFtsEntry(db, oldId)
        }
        db.delete(
            "media_catalog",
            "tmdb_id = ? AND media_type = ? AND media_id != ?",
            arrayOf(tmdbId.toString(), mediaType, mediaId)
        )

        val cv = ContentValues().apply {
            put("media_id", mediaId)
            put("tmdb_id", tmdbId)
            put("media_type", mediaType)
            put("revision_id", revisionId)
            put("key_version", keyVersion)
            put("is_deleted", 0)
            put("encrypted_meta_b64u", encryptedMetaB64u)
            put("decrypted_meta_json", decryptedMetaJson)
            put("title", title)
            put("original_title", originalTitle)
            put("overview", overview)
            put("genres_text", genresText)
            put("cast_text", castText)
            put("release_year", releaseYear)
            put("poster_path", posterPath)
            put("backdrop_path", backdropPath)
            put("rating", rating)
            put("updated_at", updatedAt)
        }
        db.insert("media_catalog", SQLiteDatabase.CONFLICT_REPLACE, cv)

        // Update FTS5/FTS4 index via indexed rowid map (avoids O(N) scan on UNINDEXED media_id)
        deleteCatalogFtsEntry(db, mediaId)
        if (
            title.isNotEmpty() ||
            originalTitle.isNotEmpty() ||
            overview.isNotEmpty() ||
            genresText.isNotEmpty() ||
            castText.isNotEmpty()
        ) {
            val ftsCv = ContentValues().apply {
                put("media_id", mediaId)
                put("title", title)
                put("original_title", originalTitle)
                put("overview", overview)
                put("genres_text", genresText)
                put("cast_text", castText)
            }
            val newFtsRowId = db.insert("media_catalog_fts", SQLiteDatabase.CONFLICT_NONE, ftsCv)
            if (newFtsRowId >= 0L) {
                val mapCv = ContentValues().apply {
                    put("media_id", mediaId)
                    put("fts_rowid", newFtsRowId)
                }
                db.insert("media_catalog_fts_rowid", SQLiteDatabase.CONFLICT_REPLACE, mapCv)
            }
        }
    }

    private fun upsertMediaSourcesInTransaction(
        db: SupportSQLiteDatabase,
        mediaId: String,
        tmdbId: Int,
        season: Int,
        episode: Int,
        revisionId: Long,
        keyVersion: Int,
        isDeleted: Int,
        encryptedSourcesB64u: String,
        liveAppKeys: Map<Int, ByteArray>,
        updatedAt: Long
    ) {
        if (isDeleted == 1) {
            db.delete(
                "media_sources",
                "media_id = ? AND season = ? AND episode = ?",
                arrayOf(mediaId, season.toString(), episode.toString())
            )
            return
        }

        // Never persist plaintext media_sources / stream keys in SQLite; decrypt strictly on demand from encrypted_sources_b64u!
        val cv = ContentValues().apply {
            put("media_id", mediaId)
            put("tmdb_id", tmdbId)
            put("season", season)
            put("episode", episode)
            put("revision_id", revisionId)
            put("key_version", keyVersion)
            put("is_deleted", 0)
            put("encrypted_sources_b64u", encryptedSourcesB64u)
            put("decrypted_sources_json", "")
            put("updated_at", updatedAt)
        }
        db.insert("media_sources", SQLiteDatabase.CONFLICT_REPLACE, cv)
    }

    private fun jsonArrayOrStringToSearchText(raw: Any?): String {
        if (raw == null || raw === JSONObject.NULL) return ""
        return when (raw) {
            is JSONArray -> {
                val sb = StringBuilder()
                for (i in 0 until raw.length()) {
                    if (raw.isNull(i)) continue
                    val elem = raw.opt(i)
                    if (elem == null || elem === JSONObject.NULL) continue
                    val token = when (elem) {
                        is JSONObject -> elem.optNonNullString(
                            "name",
                            elem.optNonNullString("title", "")
                        ).trim()
                        is String -> elem.trim()
                        else -> elem.toString().trim()
                    }
                    if (token.isNotEmpty()) {
                        if (sb.isNotEmpty()) sb.append(' ')
                        sb.append(token)
                    }
                }
                sb.toString()
            }
            is String -> raw.trim()
            else -> ""
        }
    }

    // =========================================================================
    // 4. Direct Local Upsert Helpers & FTS5 Diacritic-Insensitive Search
    // =========================================================================

    /**
     * Searches the local FTS5 virtual table (`tokenize = 'unicode61 remove_diacritics 2'`).
     * Supports 100% local Zero-Leak matching across Title, Original Title, Year, Genre, and Type,
     * with BM25 relevance ranking, German Umlaut/digraph tolerance, and strict pagination (`limit` + `offset`).
     */
    fun searchCatalogFtsJson(
        rawQuery: String?,
        limit: Int = DEFAULT_SEARCH_PAGE_SIZE,
        offset: Int = 0,
        mediaType: String? = null,
        genreFilter: String? = null
    ): String {
        return synchronized(dbLock) {
            val safeLimit = limit.coerceIn(1, 200)
            val safeOffset = offset.coerceAtLeast(0)
            val trimmedQuery = (rawQuery ?: "").trim()
            val explicitType = when (mediaType?.trim()?.lowercase()) {
                "movie", "m", "film" -> "movie"
                "tv", "s", "series", "serie" -> "tv"
                else -> null
            }
            val cleanGenreFilter = (genreFilter ?: "").trim().lowercase()

            // Extract optional standalone media type keywords (Film/Movie vs Serie/TV) when not explicitly filtered
            val rawTokens = trimmedQuery
                .split(Regex("[^\\p{L}\\p{N}]+"))
                .map { it.trim() }
                .filter { it.isNotEmpty() }
            var inferredType: String? = explicitType
            val nonTypeTokens = ArrayList<String>(rawTokens.size)
            for (tok in rawTokens) {
                val low = tok.lowercase()
                if (inferredType == null && (low == "film" || low == "filme" || low == "movie" || low == "movies" || low == "spielfilm")) {
                    inferredType = "movie"
                } else if (inferredType == null && (low == "serie" || low == "serien" || low == "tv" || low == "show" || low == "shows")) {
                    inferredType = "tv"
                } else {
                    nonTypeTokens.add(tok)
                }
            }
            val queryWithoutType = nonTypeTokens.joinToString(" ").trim()
            val yearMatch = Regex("""\b(19\d{2}|20\d{2}|21\d{2})\b""").find(queryWithoutType)
            val extractedYear = yearMatch?.value?.toIntOrNull() ?: 0
            val nonYearQuery = if (extractedYear > 0) {
                queryWithoutType.replace(Regex("""\b${extractedYear}\b"""), " ").trim()
            } else {
                queryWithoutType
            }

            val fullFtsExpr = buildSafeFts5MatchExpression(trimmedQuery)
            val textFtsExpr = buildSafeFts5MatchExpression(nonYearQuery)
            val hasAnyConstraint = fullFtsExpr.isNotEmpty() || textFtsExpr.isNotEmpty() || extractedYear > 0 || inferredType != null || cleanGenreFilter.isNotEmpty()
            if (!hasAnyConstraint) {
                return getCatalogPageJson(mediaType = explicitType, limit = safeLimit, offset = safeOffset)
            }

            val db = writableDatabase
            val results = JSONArray()
            val seenMediaIds = HashSet<String>()

            fun appendExtraFilters(whereSb: StringBuilder, args: MutableList<Any>, alias: String) {
                if (inferredType != null) {
                    whereSb.append(" AND ").append(alias).append("media_type = ?")
                    args.add(inferredType!!)
                }
                if (cleanGenreFilter.isNotEmpty()) {
                    whereSb.append(" AND LOWER(").append(alias).append("genres_text) LIKE ?")
                    args.add("%$cleanGenreFilter%")
                }
            }

            fun runPagedSelect(sql: String, args: List<Any>) {
                db.query(sql, args.toTypedArray()).use { cursor ->
                    while (cursor.moveToNext() && results.length() < safeLimit) {
                        val rowJson = cursorRowToCatalogJson(cursor)
                        if (seenMediaIds.add(rowJson.optString("media_id"))) {
                            results.put(rowJson)
                        }
                    }
                }
            }

            try {
                if (textFtsExpr.isEmpty() && (extractedYear > 0 || inferredType != null || cleanGenreFilter.isNotEmpty())) {
                    // Pure year / type / genre filter query (indexed via idx_local_media_catalog_year_type)
                    val whereSb = StringBuilder("c.is_deleted = 0")
                    val args = ArrayList<Any>()
                    if (extractedYear > 0) {
                        whereSb.append(" AND (c.release_year = ?")
                        args.add(extractedYear.toString())
                        if (fullFtsExpr.isNotEmpty()) {
                            whereSb.append(" OR c.media_id IN (SELECT media_id FROM media_catalog_fts WHERE media_catalog_fts MATCH ?)")
                            args.add(fullFtsExpr)
                        }
                        whereSb.append(")")
                    }
                    appendExtraFilters(whereSb, args, "c.")
                    val orderClause = if (extractedYear > 0) {
                        args.add(extractedYear.toString())
                        "(CASE WHEN c.release_year = ? THEN 1 ELSE 0 END) DESC, c.updated_at DESC"
                    } else {
                        "c.updated_at DESC, c.revision_id DESC"
                    }
                    args.add(safeLimit.toString())
                    args.add(safeOffset.toString())
                    val directSql = """
                        SELECT c.media_id, c.tmdb_id, c.media_type, c.revision_id, c.key_version,
                               c.title, c.original_title, c.overview, c.genres_text, c.cast_text,
                               c.release_year, c.poster_path, c.backdrop_path, c.rating,
                               c.decrypted_meta_json, c.updated_at
                        FROM media_catalog c
                        WHERE $whereSb
                        ORDER BY $orderClause
                        LIMIT ? OFFSET ?
                    """.trimIndent()
                    runPagedSelect(directSql, args)
                } else {
                    // FTS5 search with BM25 relevance ranking (Title=10, OriginalTitle=8, Overview=1, Genres=4, Cast=2)
                    val whereSb = StringBuilder("media_catalog_fts MATCH ? AND c.is_deleted = 0")
                    val args = ArrayList<Any>()
                    args.add(textFtsExpr.ifEmpty { fullFtsExpr })
                    if (extractedYear > 0) {
                        whereSb.append(" AND c.release_year = ?")
                        args.add(extractedYear.toString())
                    }
                    appendExtraFilters(whereSb, args, "c.")
                    args.add(safeLimit.toString())
                    args.add(safeOffset.toString())

                    val bm25Sql = """
                        SELECT c.media_id, c.tmdb_id, c.media_type, c.revision_id, c.key_version,
                               c.title, c.original_title, c.overview, c.genres_text, c.cast_text,
                               c.release_year, c.poster_path, c.backdrop_path, c.rating,
                               c.decrypted_meta_json, c.updated_at
                        FROM media_catalog_fts f
                        INNER JOIN media_catalog c ON c.media_id = f.media_id
                        WHERE $whereSb
                        ORDER BY bm25(media_catalog_fts, 0.0, 10.0, 8.0, 1.0, 4.0, 2.0) ASC, c.updated_at DESC
                        LIMIT ? OFFSET ?
                    """.trimIndent()
                    try {
                        runPagedSelect(bm25Sql, args)
                    } catch (_bm25Err: Exception) {
                        // FTS4 ROM fallback (no bm25() auxiliary function)
                        val fts4Sql = """
                            SELECT c.media_id, c.tmdb_id, c.media_type, c.revision_id, c.key_version,
                                   c.title, c.original_title, c.overview, c.genres_text, c.cast_text,
                                   c.release_year, c.poster_path, c.backdrop_path, c.rating,
                                   c.decrypted_meta_json, c.updated_at
                            FROM media_catalog_fts f
                            INNER JOIN media_catalog c ON c.media_id = f.media_id
                            WHERE $whereSb
                            ORDER BY c.updated_at DESC
                            LIMIT ? OFFSET ?
                        """.trimIndent()
                        runPagedSelect(fts4Sql, args)
                    }
                }
            } catch (_ftsErr: Exception) {
                // Fallback LIKE query across title, original_title, release_year, genres_text, overview, and cast_text
                val likeToken = nonYearQuery.ifEmpty { trimmedQuery }
                val likeParam = "%$likeToken%"
                val whereSb = StringBuilder("is_deleted = 0")
                val args = ArrayList<Any>()
                if (likeToken.isNotEmpty()) {
                    whereSb.append(
                        """
                         AND (
                            title LIKE ?
                            OR original_title LIKE ?
                            OR CAST(release_year AS TEXT) LIKE ?
                            OR genres_text LIKE ?
                            OR overview LIKE ?
                            OR cast_text LIKE ?
                        )
                        """.trimIndent()
                    )
                    args.add(likeParam)
                    args.add(likeParam)
                    args.add(likeParam)
                    args.add(likeParam)
                    args.add(likeParam)
                    args.add(likeParam)
                }
                if (extractedYear > 0) {
                    whereSb.append(" AND release_year = ?")
                    args.add(extractedYear.toString())
                }
                appendExtraFilters(whereSb, args, "")
                args.add(safeLimit.toString())
                args.add(safeOffset.toString())
                val fallbackSql = """
                    SELECT media_id, tmdb_id, media_type, revision_id, key_version,
                           title, original_title, overview, genres_text, cast_text,
                           release_year, poster_path, backdrop_path, rating,
                           decrypted_meta_json, updated_at
                    FROM media_catalog
                    WHERE $whereSb
                    ORDER BY updated_at DESC
                    LIMIT ? OFFSET ?
                """.trimIndent()
                runPagedSelect(fallbackSql, args)
            }
            return results.toString()
        }
    }

    fun getCatalogPageJson(
        mediaType: String? = null,
        limit: Int = 60,
        offset: Int = 0
    ): String = getCatalogPageSortedJson(mediaType = mediaType, sortMode = "default", limit = limit, offset = offset)

    fun getCatalogPageSortedJson(
        mediaType: String? = null,
        sortMode: String? = "default",
        limit: Int = 60,
        offset: Int = 0
    ): String {
        return synchronized(dbLock) {
        val safeLimit = limit.coerceIn(1, 250)
        val safeOffset = offset.coerceAtLeast(0)
        val cleanType = when (mediaType?.trim()?.lowercase()) {
            "movie", "m" -> "movie"
            "tv", "s", "series" -> "tv"
            else -> null
        }
        val orderBySql = when (sortMode?.trim()?.lowercase()) {
            "rating_desc", "vote_desc", "top" -> "rating DESC, updated_at DESC, revision_id DESC"
            "year_desc" -> "release_year DESC, updated_at DESC, revision_id DESC"
            "year_asc" -> "CASE WHEN release_year > 0 THEN release_year ELSE 9999 END ASC, updated_at DESC, revision_id DESC"
            "title_asc" -> "title COLLATE NOCASE ASC, revision_id DESC"
            "title_desc" -> "title COLLATE NOCASE DESC, revision_id DESC"
            else -> "updated_at DESC, revision_id DESC"
        }
        val db = writableDatabase
        val results = JSONArray()

        val (sql, args) = if (cleanType != null) {
            Pair(
                """
                SELECT media_id, tmdb_id, media_type, revision_id, key_version,
                       title, original_title, overview, genres_text, cast_text,
                       release_year, poster_path, backdrop_path, rating,
                       decrypted_meta_json, updated_at
                FROM media_catalog
                WHERE is_deleted = 0 AND media_type = ?
                ORDER BY $orderBySql
                LIMIT ? OFFSET ?
                """.trimIndent(),
                arrayOf<Any>(cleanType, safeLimit.toString(), safeOffset.toString())
            )
        } else {
            Pair(
                """
                SELECT media_id, tmdb_id, media_type, revision_id, key_version,
                       title, original_title, overview, genres_text, cast_text,
                       release_year, poster_path, backdrop_path, rating,
                       decrypted_meta_json, updated_at
                FROM media_catalog
                WHERE is_deleted = 0
                ORDER BY $orderBySql
                LIMIT ? OFFSET ?
                """.trimIndent(),
                arrayOf<Any>(safeLimit.toString(), safeOffset.toString())
            )
        }

        db.query(sql, args).use { cursor ->
            while (cursor.moveToNext()) {
                results.put(cursorRowToCatalogJson(cursor))
            }
        }
        return results.toString()
        }
    }

    fun getCatalogCountByType(mediaType: String? = null): Int {
        return synchronized(dbLock) {
            val cleanType = when (mediaType?.trim()?.lowercase()) {
                "movie", "m" -> "movie"
                "tv", "s", "series" -> "tv"
                else -> null
            }
            val db = writableDatabase
            val (sql, args) = if (cleanType != null) {
                Pair("SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0 AND media_type = ?", arrayOf<Any>(cleanType))
            } else {
                Pair("SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0", emptyArray<Any>())
            }
            db.query(sql, args).use { cursor ->
                if (cursor.moveToFirst()) return cursor.getInt(0)
            }
            0
        }
    }

    /**
     * Self-healing cursor reset: rewinds ONLY `local_sync_meta` (`last_revision_id = 0`, `last_etag = ''`)
     * without wiping `media_catalog`, `watch_progress`, or `watchlist`. Next `runDeltaSync()` replays
     * from revision 0 and upserts any missing or previously skipped entries while keeping offline browsing intact.
     */
    fun resetCatalogCursorForFullResync() {
        synchronized(dbLock) {
            val db = writableDatabase
            val cv = ContentValues().apply {
                put("last_revision_id", 0L)
                put("last_media_id", "")
                put("last_sources_revision_id", 0L)
                put("last_etag", "")
                put("updated_at", System.currentTimeMillis())
            }
            db.update("local_sync_meta", SQLiteDatabase.CONFLICT_NONE, cv, "id = 1", emptyArray())
        }
    }

    /**
     * Strips all cryptographic key material (`media_master_key`, `source_salt`, `key_check_value`,
     * `stream_key`, `stream_iv`, `extents`, `chunks`) before returning source descriptors to WebView JS.
     */
    private fun sanitizeSourcesForWebView(rawSources: JSONArray): JSONArray {
        val sanitized = JSONArray()
        for (i in 0 until rawSources.length()) {
            val src = rawSources.optJSONObject(i) ?: continue
            val clean = JSONObject().apply {
                put("source_id", src.optString("source_id", ""))
                put("resolution", src.optString("resolution", ""))
                put("hdr", src.optString("hdr", ""))
                put("codec", src.optString("codec", ""))
                put("orig_mime_type", src.optString("orig_mime_type", ""))
                put("stream_enc", src.optString("stream_enc", ""))
                put("zone", src.optString("zone", ""))
                src.optJSONArray("languages")?.let { put("languages", it) }
            }
            sanitized.put(clean)
        }
        return sanitized
    }

    /**
     * Returns catalog detail + sanitized UI-only source metadata (ZERO stream keys / master keys)
     * safe for exposure to the WebView via `@JavascriptInterface`.
     */
    fun getMediaDetailWithSourcesJson(mediaId: String?): String {
        return synchronized(dbLock) {
        val cleanId = (mediaId ?: "").trim()
        if (cleanId.isEmpty()) return JSONObject().put("ok", false).toString()
        val db = writableDatabase
        var itemObj: JSONObject? = null

        val sql = """
            SELECT media_id, tmdb_id, media_type, revision_id, key_version,
                   title, original_title, overview, genres_text, cast_text,
                   release_year, poster_path, backdrop_path, rating,
                   decrypted_meta_json, updated_at
            FROM media_catalog
            WHERE media_id = ? AND is_deleted = 0
            LIMIT 1
        """.trimIndent()
        db.query(sql, arrayOf(cleanId)).use { cursor ->
            if (cursor.moveToFirst()) {
                itemObj = cursorRowToCatalogJson(cursor)
            }
        }

        val root = itemObj ?: JSONObject().put("media_id", cleanId)
        val entriesByKey = LinkedHashMap<Pair<Int, Int>, JSONObject>()
        val liveAppKeys = keystoreVault.getAllLiveAppKeys()
        try {
            db.query(
                """
                SELECT season, episode, revision_id, key_version, encrypted_sources_b64u, updated_at
                FROM media_sources
                WHERE media_id = ? AND is_deleted = 0
                ORDER BY season ASC, episode ASC
                """.trimIndent(),
                arrayOf(cleanId)
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    val season = cursor.getInt(0)
                    val episode = cursor.getInt(1)
                    val revId = cursor.getLong(2)
                    val kv = cursor.getInt(3)
                    val encB64u = cursor.getString(4).orEmpty()
                    val updatedAt = cursor.getLong(5)
                    var decJson = ""

                    if (encB64u.isNotEmpty()) {
                        val appKey = liveAppKeys[kv]
                        if (appKey != null) {
                            try {
                                val aadV2 = TeleportCrypto.buildMediaSourcesAadV2(cleanId, season, episode, kv, revId.coerceAtLeast(0L))
                                val aadV1 = TeleportCrypto.buildMediaSourcesAad(cleanId, season, episode, kv)
                                decJson = TeleportCrypto.decryptGcmEnvelopeAuto(
                                    envelopeB64u = encB64u,
                                    masterKey = appKey,
                                    aadV2 = aadV2,
                                    aadV1 = aadV1,
                                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                                    maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                                )
                            } catch (_e: Exception) {}
                        }
                    }

                    var expandedPacked = false
                    if (decJson.isNotEmpty()) {
                        try {
                            val parsed = JSONObject(decJson)
                            val packedMap = parsed.optJSONObject("packed_episodes")
                            if (packedMap != null && episode == 0 && packedMap.length() > 0) {
                                val epByNum = linkedMapOf<Int, String>()
                                val keysIter = packedMap.keys()
                                while (keysIter.hasNext()) {
                                    val rawKey = keysIter.next()
                                    val epNum = rawKey.toIntOrNull()
                                    if (epNum != null && epNum > 0) {
                                        val existingKey = epByNum[epNum]
                                        if (existingKey == null || rawKey == epNum.toString()) {
                                            epByNum[epNum] = rawKey
                                        }
                                    }
                                }
                                val sortedEps = epByNum.entries.sortedBy { it.key }
                                for ((epNum, rawKey) in sortedEps) {
                                    val rawEpSources = packedMap.optJSONArray(rawKey) ?: JSONArray()
                                    val packedEntry = JSONObject().apply {
                                        put("season", season)
                                        put("episode", epNum)
                                        put("revision_id", revId)
                                        put("key_version", kv)
                                        put("updated_at", updatedAt)
                                        put("sources", sanitizeSourcesForWebView(rawEpSources))
                                    }
                                    entriesByKey[season to epNum] = packedEntry
                                    expandedPacked = true
                                }
                            }
                            if (!expandedPacked) {
                                val rawSources = parsed.optJSONArray("sources") ?: JSONArray()
                                val entry = JSONObject().apply {
                                    put("season", season)
                                    put("episode", episode)
                                    put("revision_id", revId)
                                    put("key_version", kv)
                                    put("updated_at", updatedAt)
                                    put("sources", sanitizeSourcesForWebView(rawSources))
                                }
                                entriesByKey[season to episode] = entry
                            }
                        } catch (_e: Exception) {
                            entriesByKey[season to episode] = JSONObject().apply {
                                put("season", season)
                                put("episode", episode)
                                put("revision_id", revId)
                                put("key_version", kv)
                                put("updated_at", updatedAt)
                                put("sources", JSONArray())
                            }
                        }
                    } else {
                        entriesByKey[season to episode] = JSONObject().apply {
                            put("season", season)
                            put("episode", episode)
                            put("revision_id", revId)
                            put("key_version", kv)
                            put("updated_at", updatedAt)
                            put("sources", JSONArray())
                        }
                    }
                }
            }
        } finally {
            liveAppKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }
        }

        val episodesSourcesArr = JSONArray()
        entriesByKey.entries
            .sortedWith(compareBy({ it.key.first }, { it.key.second }))
            .forEach { (_, entry) -> episodesSourcesArr.put(entry) }

        root.put("ok", itemObj != null)
        root.put("episodes_sources", episodesSourcesArr)
        return root.toString()
        }
    }

    /**
     * Native-only FSK age lookup from encrypted-at-rest `media_catalog.decrypted_meta_json`.
     * Checks `fsk_age`, `fsk`, `certification`, and `age_rating`; returns `null` if unknown/unspecified.
     */
    internal fun resolveMediaFskAge(mediaId: String?): Int? {
        val cleanId = (mediaId ?: "").trim()
        if (cleanId.isEmpty()) return null
        return synchronized(dbLock) {
            val db = writableDatabase
            val rawMeta = db.query(
                "SELECT decrypted_meta_json FROM media_catalog WHERE media_id = ? AND is_deleted = 0 LIMIT 1",
                arrayOf(cleanId)
            ).use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0).orEmpty() else ""
            }
            if (rawMeta.isBlank() || !rawMeta.trimStart().startsWith("{")) return null
            val obj = try { JSONObject(rawMeta) } catch (_e: Exception) { return null }
            if (obj.has("fsk_age") && !obj.isNull("fsk_age")) {
                val num = obj.optInt("fsk_age", -1)
                if (num in 0..18) return num
            }
            val regex = Regex("(?i)(?:fsk|ab)?\\s*(18|16|12|6|0)\\b")
            for (field in arrayOf("fsk", "certification", "age_rating")) {
                if (!obj.has(field) || obj.isNull(field)) continue
                val raw = obj.optString(field, "").trim()
                if (raw.isEmpty()) continue
                val lower = raw.lowercase(java.util.Locale.ROOT)
                if (lower.contains("keine angabe") || lower == "k. a." || lower == "k.a." || lower == "n/a") {
                    continue
                }
                val match = regex.find(raw)
                val parsed = match?.groupValues?.getOrNull(1)?.toIntOrNull()
                if (parsed != null && parsed in 0..18) return parsed
            }
            null
        }
    }

    /**
     * Native-only decrypted `media_sources` lookup for `(media_id, season, episode)`.
     * NEVER expose this method to WebView JS; used exclusively inside native Kotlin (`MainActivity`
     * opaque playback resolution & `TdLibSinglePassUploader`).
     */
    internal fun getMediaSourcesJson(mediaId: String?, season: Int = 0, episode: Int = 0): String {
        return synchronized(dbLock) {
        val cleanId = (mediaId ?: "").trim()
        if (cleanId.isEmpty()) {
            return JSONObject().put("ok", false).put("sources", JSONArray()).toString()
        }
        val db = writableDatabase
        val liveAppKeys = keystoreVault.getAllLiveAppKeys()
        var sourcesArr = JSONArray()
        var schemaVersion = 1
        var found = false
        var revId = 0L
        var keyVersion = 1

        try {
            val safeSeason = season.coerceAtLeast(0)
            val safeEpisode = episode.coerceAtLeast(0)
            db.query(
                """
                SELECT revision_id, key_version, encrypted_sources_b64u, episode
                FROM media_sources
                WHERE media_id = ? AND season = ? AND (episode = ? OR episode = 0) AND is_deleted = 0
                ORDER BY episode DESC
                LIMIT 1
                """.trimIndent(),
                arrayOf(cleanId, safeSeason.toString(), safeEpisode.toString())
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    found = true
                    revId = cursor.getLong(0)
                    keyVersion = cursor.getInt(1)
                    val encB64u = cursor.getString(2).orEmpty()
                    val rowEpisode = cursor.getInt(3).coerceAtLeast(0)
                    if (encB64u.isNotEmpty()) {
                        val appKey = liveAppKeys[keyVersion]
                        if (appKey != null) {
                            try {
                                val aadV2 = TeleportCrypto.buildMediaSourcesAadV2(cleanId, safeSeason, rowEpisode, keyVersion, revId.coerceAtLeast(0L))
                                val aadV1 = TeleportCrypto.buildMediaSourcesAad(cleanId, safeSeason, rowEpisode, keyVersion)
                                val decJson = TeleportCrypto.decryptGcmEnvelopeAuto(
                                    envelopeB64u = encB64u,
                                    masterKey = appKey,
                                    aadV2 = aadV2,
                                    aadV1 = aadV1,
                                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG,
                                    maxBytes = TeleportCrypto.INFLATE_MAX_CATALOG_BYTES
                                )
                                if (decJson.isNotEmpty()) {
                                    val parsed = JSONObject(decJson)
                                    schemaVersion = parsed.optInt("schema_version", 1)
                                    val packedMap = parsed.optJSONObject("packed_episodes")
                                    sourcesArr = if (packedMap != null && safeEpisode > 0) {
                                        packedMap.optJSONArray(safeEpisode.toString()) ?: JSONArray()
                                    } else {
                                        parsed.optJSONArray("sources") ?: JSONArray()
                                    }
                                }
                            } catch (_e: Exception) {}
                        }
                    }
                }
            }
        } finally {
            liveAppKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }
        }

        return JSONObject().apply {
            put("ok", found && sourcesArr.length() > 0)
            put("schema_version", schemaVersion)
            put("media_id", cleanId)
            put("season", season.coerceAtLeast(0))
            put("episode", episode.coerceAtLeast(0))
            put("revision_id", revId)
            put("key_version", keyVersion)
            put("sources", sourcesArr)
        }.toString()
        }
    }

    /**
     * Persists an already-encrypted `media_sources` ciphertext blob (`encrypted_sources_b64u`)
     * fetched natively from the Worker into SQLCipher. Plaintext `decrypted_sources_json` is
     * strictly forbidden on disk and always stored as `""`.
     */
    internal fun upsertEncryptedMediaSourcesLocally(
        mediaId: String,
        tmdbId: Int,
        season: Int,
        episode: Int,
        revisionId: Long,
        keyVersion: Int,
        encryptedSourcesB64u: String
    ) {
        synchronized(dbLock) {
            val cleanId = mediaId.trim()
            val cleanEnc = encryptedSourcesB64u.trim()
            if (cleanId.isEmpty() || cleanEnc.isEmpty()) return
            val safeSeason = season.coerceAtLeast(0)
            val safeEpisode = episode.coerceAtLeast(0)
            val resolvedTmdbId = if (tmdbId > 0) tmdbId else (cleanId.filter { it.isDigit() }.toIntOrNull() ?: 0)
            val cv = ContentValues().apply {
                put("media_id", cleanId)
                put("tmdb_id", resolvedTmdbId)
                put("season", safeSeason)
                put("episode", safeEpisode)
                put("revision_id", revisionId.coerceAtLeast(0L))
                put("key_version", keyVersion.coerceAtLeast(1))
                put("is_deleted", 0)
                put("encrypted_sources_b64u", cleanEnc)
                put("decrypted_sources_json", "")
                put("updated_at", System.currentTimeMillis())
            }
            writableDatabase.insert("media_sources", SQLiteDatabase.CONFLICT_REPLACE, cv)
        }
    }

    /**
     * Reads decrypted `meta` JSON for a single `media_id` (used by Android uploader to merge `episodes_index`).
     */
    fun getDecryptedMetaJsonObject(mediaId: String?): JSONObject? {
        return synchronized(dbLock) {
            val cleanId = (mediaId ?: "").trim()
            if (cleanId.isEmpty()) return null
            val db = writableDatabase
            db.query(
                "SELECT decrypted_meta_json FROM media_catalog WHERE media_id = ? AND is_deleted = 0 LIMIT 1",
                arrayOf(cleanId)
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    val raw = cursor.getString(0).orEmpty().trim()
                    if (raw.startsWith("{")) {
                        return try {
                            JSONObject(raw)
                        } catch (_e: Exception) {
                            null
                        }
                    }
                }
            }
            null
        }
    }

    fun getTotalActiveCatalogCount(): Int {
        return synchronized(dbLock) {
            val db = writableDatabase
            db.query("SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0").use { cursor ->
                if (cursor.moveToFirst()) {
                    return cursor.getInt(0)
                }
            }
            0
        }
    }

    data class WatchProgressRow(
        val userHash: String,
        val profileId: String,
        val mediaId: String,
        val season: Int,
        val episode: Int,
        val revisionId: Long,
        val keyVersion: Int,
        val encryptedStateB64u: String,
        val decryptedStateJson: String,
        val positionSec: Int,
        val durationSec: Int,
        val updatedAt: Long
    )

    /**
     * Ultra-fast synchronous (<2 ms) local SQLite write for `PlayerActivity` (every 5s, on pause, and in `onStop()`).
     * Writes `position_sec`, `duration_sec`, `decrypted_state_json`, and `updated_at` directly to the local
     * WAL-enabled SQLite `watch_progress` table while preserving the existing `revision_id` for OCC.
     * E2E AES-256-GCM encryption + network upload (`POST /api/user/progress`) is then executed asynchronously
     * by `WatchProgressSyncWorker` via Android `WorkManager`.
     */
    fun saveWatchProgressFast(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0,
        positionSec: Int,
        durationSec: Int,
        updatedAt: Long = System.currentTimeMillis()
    ): WatchProgressRow = synchronized(dbLock) {
        val cleanUserHash = userHash.trim().ifEmpty { "local_unpaired" }
        val cleanProfileId = profileId.trim().ifEmpty { "default" }
        val existing = getWatchProgressRowLocked(
            userHash = cleanUserHash,
            profileId = cleanProfileId,
            mediaId = mediaId,
            season = season,
            episode = episode
        )
        val baseRevisionId = existing?.revisionId ?: 0L
        // Contract V1.4-Final §1.2 / §4.1: watch_progress.key_version is user_key_version (independent of app_key_version)
        val userKeyVersion = (existing?.keyVersion ?: 1).coerceAtLeast(1)

        val stateJson = JSONObject().apply {
            put("media_id", mediaId)
            put("season", season)
            put("episode", episode)
            put("position_sec", positionSec)
            put("duration_sec", durationSec)
            put("updated_at", updatedAt)
        }.toString()

        val cv = ContentValues().apply {
            put("user_hash", cleanUserHash)
            put("profile_id", cleanProfileId)
            put("media_id", mediaId)
            put("season", season)
            put("episode", episode)
            put("revision_id", baseRevisionId)
            put("key_version", userKeyVersion)
            put("encrypted_state_b64u", existing?.encryptedStateB64u ?: "")
            put("decrypted_state_json", stateJson)
            put("position_sec", positionSec)
            put("duration_sec", durationSec)
            put("updated_at", updatedAt)
        }
        writableDatabase.insert("watch_progress", SQLiteDatabase.CONFLICT_REPLACE, cv)

        WatchProgressRow(
            userHash = cleanUserHash,
            profileId = cleanProfileId,
            mediaId = mediaId,
            season = season,
            episode = episode,
            revisionId = baseRevisionId,
            keyVersion = userKeyVersion,
            encryptedStateB64u = existing?.encryptedStateB64u ?: "",
            decryptedStateJson = stateJson,
            positionSec = positionSec,
            durationSec = durationSec,
            updatedAt = updatedAt
        )
    }

    fun getWatchProgressRow(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0
    ): WatchProgressRow? = synchronized(dbLock) {
        val cleanUserHash = userHash.trim().ifEmpty { "local_unpaired" }
        val cleanProfileId = profileId.trim().ifEmpty { "default" }
        getWatchProgressRowLocked(cleanUserHash, cleanProfileId, mediaId, season, episode)
    }

    private fun getWatchProgressRowLocked(
        userHash: String,
        profileId: String,
        mediaId: String,
        season: Int,
        episode: Int
    ): WatchProgressRow? {
        writableDatabase.query(
            """
            SELECT user_hash, profile_id, media_id, season, episode,
                   revision_id, key_version, encrypted_state_b64u,
                   decrypted_state_json, position_sec, duration_sec, updated_at
            FROM watch_progress
            WHERE user_hash = ? AND profile_id = ? AND media_id = ? AND season = ? AND episode = ?
            LIMIT 1
            """.trimIndent(),
            arrayOf(userHash, profileId, mediaId, season.toString(), episode.toString())
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                return WatchProgressRow(
                    userHash = cursor.getString(0).orEmpty(),
                    profileId = cursor.getString(1).orEmpty(),
                    mediaId = cursor.getString(2).orEmpty(),
                    season = cursor.getInt(3),
                    episode = cursor.getInt(4),
                    revisionId = cursor.getLong(5),
                    keyVersion = cursor.getInt(6),
                    encryptedStateB64u = cursor.getString(7).orEmpty(),
                    decryptedStateJson = cursor.getString(8).orEmpty(),
                    positionSec = cursor.getInt(9),
                    durationSec = cursor.getInt(10),
                    updatedAt = cursor.getLong(11)
                )
            }
        }
        return null
    }

    /**
     * Upserts local watch progress (encrypted with `User-Private-Key` per §4.1).
     * Never touched when `db_epoch_id` resets!
     */
    fun upsertWatchProgress(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0,
        revisionId: Long,
        keyVersion: Int,
        positionSec: Int,
        durationSec: Int,
        updatedAt: Long = System.currentTimeMillis(),
        explicitEncryptedB64u: String? = null
    ) = synchronized(dbLock) {
        val cleanUserHash = userHash.trim().ifEmpty { "local_unpaired" }
        val cleanProfileId = profileId.trim().ifEmpty { "default" }
        val stateJson = JSONObject().apply {
            put("media_id", mediaId)
            put("season", season)
            put("episode", episode)
            put("position_sec", positionSec)
            put("duration_sec", durationSec)
            put("updated_at", updatedAt)
        }.toString()

        val userKey = if (explicitEncryptedB64u == null) keystoreVault.getUserPrivateKey() else null
        val encryptedB64u = try {
            explicitEncryptedB64u ?: if (userKey != null && cleanUserHash != "local_unpaired") {
                val aadV2 = TeleportCrypto.buildWatchProgressAadV2(
                    userHash = cleanUserHash,
                    profileId = cleanProfileId,
                    mediaId = mediaId,
                    season = season,
                    episode = episode,
                    keyVersion = keyVersion.coerceAtLeast(1),
                    revisionId = revisionId.coerceAtLeast(0L)
                )
                TeleportCryptoV2.encryptGcmV2Envelope(
                    plaintextUtf8 = stateJson,
                    masterKey32 = userKey,
                    aadUtf8 = aadV2,
                    bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
                )
            } else {
                ""
            }
        } finally {
            userKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
        }

        val cv = ContentValues().apply {
            put("user_hash", cleanUserHash)
            put("profile_id", cleanProfileId)
            put("media_id", mediaId)
            put("season", season)
            put("episode", episode)
            put("revision_id", revisionId)
            put("key_version", keyVersion)
            put("encrypted_state_b64u", encryptedB64u)
            put("decrypted_state_json", stateJson)
            put("position_sec", positionSec)
            put("duration_sec", durationSec)
            put("updated_at", updatedAt)
        }
        writableDatabase.insert("watch_progress", SQLiteDatabase.CONFLICT_REPLACE, cv)
    }

    /**
     * Atomically commits a synced or server-merged watch_progress state under `dbLock`.
     * If `PlayerActivity` saved a newer local position (`existing.updatedAt > syncedUpdatedAt`) while the
     * network request was in flight, preserves the newer local playback state and only advances
     * `revision_id`/`key_version` (returning `false` so the caller immediately syncs the newer local scrub).
     */
    fun commitSyncedWatchProgress(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0,
        syncedRevisionId: Long,
        keyVersion: Int,
        syncedPositionSec: Int,
        syncedDurationSec: Int,
        syncedUpdatedAt: Long,
        explicitEncryptedB64u: String? = null
    ): Boolean {
        return synchronized(dbLock) {
            val cleanUserHash = userHash.trim().ifEmpty { "local_unpaired" }
            val cleanProfileId = profileId.trim().ifEmpty { "default" }
            val existing = getWatchProgressRowLocked(
                userHash = cleanUserHash,
                profileId = cleanProfileId,
                mediaId = mediaId,
                season = season,
                episode = episode
            )
            if (existing != null && existing.updatedAt > syncedUpdatedAt) {
                val mergedRev = maxOf(existing.revisionId, syncedRevisionId)
                val mergedKv = maxOf(existing.keyVersion, keyVersion)
                val cv = ContentValues().apply {
                    put("revision_id", mergedRev)
                    put("key_version", mergedKv)
                }
                writableDatabase.update(
                    "watch_progress",
                    SQLiteDatabase.CONFLICT_NONE,
                    cv,
                    "user_hash = ? AND profile_id = ? AND media_id = ? AND season = ? AND episode = ?",
                    arrayOf(cleanUserHash, cleanProfileId, mediaId, season.toString(), episode.toString())
                )
                false
            } else {
                val stateJson = JSONObject().apply {
                    put("media_id", mediaId)
                    put("season", season)
                    put("episode", episode)
                    put("position_sec", syncedPositionSec)
                    put("duration_sec", syncedDurationSec)
                    put("updated_at", syncedUpdatedAt)
                }.toString()
                val userKey = if (explicitEncryptedB64u == null) keystoreVault.getUserPrivateKey() else null
                val encryptedB64u = try {
                    explicitEncryptedB64u ?: if (userKey != null && cleanUserHash != "local_unpaired") {
                        val aadV2 = TeleportCrypto.buildWatchProgressAadV2(
                            userHash = cleanUserHash,
                            profileId = cleanProfileId,
                            mediaId = mediaId,
                            season = season,
                            episode = episode,
                            keyVersion = keyVersion.coerceAtLeast(1),
                            revisionId = syncedRevisionId.coerceAtLeast(0L)
                        )
                        TeleportCryptoV2.encryptGcmV2Envelope(
                            plaintextUtf8 = stateJson,
                            masterKey32 = userKey,
                            aadUtf8 = aadV2,
                            bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
                        )
                    } else {
                        ""
                    }
                } finally {
                    userKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
                }
                val cv = ContentValues().apply {
                    put("user_hash", cleanUserHash)
                    put("profile_id", cleanProfileId)
                    put("media_id", mediaId)
                    put("season", season)
                    put("episode", episode)
                    put("revision_id", syncedRevisionId)
                    put("key_version", keyVersion)
                    put("encrypted_state_b64u", encryptedB64u)
                    put("decrypted_state_json", stateJson)
                    put("position_sec", syncedPositionSec)
                    put("duration_sec", syncedDurationSec)
                    put("updated_at", syncedUpdatedAt)
                }
                writableDatabase.insert("watch_progress", SQLiteDatabase.CONFLICT_REPLACE, cv)
                true
            }
        }
    }

    fun getWatchProgressPositionSec(
        userHash: String,
        profileId: String = "default",
        mediaId: String,
        season: Int = 0,
        episode: Int = 0
    ): Int {
        return synchronized(dbLock) {
            val cleanUserHash = userHash.trim().ifEmpty { "local_unpaired" }
            val cleanProfileId = profileId.trim().ifEmpty { "default" }
            writableDatabase.query(
                """
                SELECT position_sec, duration_sec FROM watch_progress
                WHERE user_hash = ? AND profile_id = ? AND media_id = ? AND season = ? AND episode = ?
                LIMIT 1
                """.trimIndent(),
                arrayOf(cleanUserHash, cleanProfileId, mediaId, season.toString(), episode.toString())
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    val posSec = cursor.getInt(0).coerceAtLeast(0)
                    val durSec = cursor.getInt(1).coerceAtLeast(0)
                    val isCompleted = durSec > 10 && (
                        posSec >= durSec - 5 ||
                            (posSec.toDouble() / durSec.toDouble()) >= 0.95
                        )
                    return if (isCompleted) 0 else posSec
                }
            }
            0
        }
    }

    private fun cursorRowToCatalogJson(cursor: android.database.Cursor): JSONObject {
        val mediaId = cursor.getString(0).orEmpty()
        val tmdbId = cursor.getInt(1)
        val mediaType = cursor.getString(2).orEmpty()
        val revisionId = cursor.getLong(3)
        val keyVersion = cursor.getInt(4)
        val title = cursor.getString(5).orEmpty()
        val originalTitle = cursor.getString(6).orEmpty()
        val overview = cursor.getString(7).orEmpty()
        val genresText = cursor.getString(8).orEmpty()
        val castText = cursor.getString(9).orEmpty()
        val releaseYear = cursor.getInt(10)
        val posterPath = cursor.getString(11).orEmpty()
        val backdropPath = cursor.getString(12).orEmpty()
        val rating = cursor.getDouble(13)
        val decryptedMetaJson = cursor.getString(14).orEmpty()
        val updatedAt = cursor.getLong(15)

        val metaObj = if (decryptedMetaJson.isNotEmpty()) {
            try { JSONObject(decryptedMetaJson) } catch (_e: Exception) { null }
        } else {
            null
        }
        val effectivePosterRaw = posterPath.ifBlank { TeleportImageCache.pickRawPosterFromJson(metaObj) }
        val effectiveBackdropRaw = backdropPath.ifBlank { TeleportImageCache.pickRawBackdropFromJson(metaObj) }
        val posterUrl = TeleportImageCache.resolveTmdbImageUrl(effectivePosterRaw, "w342")
        val backdropUrl = TeleportImageCache.resolveTmdbImageUrl(effectiveBackdropRaw, "w780")

        val obj = JSONObject().apply {
            put("media_id", mediaId)
            put("tmdb_id", tmdbId)
            put("media_type", mediaType)
            put("revision_id", revisionId)
            put("key_version", keyVersion)
            put("title", title)
            put("original_title", originalTitle)
            put("overview", overview)
            put("genres_text", genresText)
            put("cast_text", castText)
            put("release_year", releaseYear)
            put("poster_path", effectivePosterRaw)
            put("poster_url", posterUrl)
            put("backdrop_path", effectiveBackdropRaw)
            put("backdrop_url", backdropUrl)
            put("rating", rating)
            put("updated_at", updatedAt)
        }
        if (metaObj != null) {
            obj.put("meta", metaObj)
        }
        return obj
    }

    /**
     * Converts an arbitrary user search query into a safe FTS5 `MATCH` expression with prefix matching (`token*`)
     * and German digraph expansion (`ae/oe/ue/ss` <-> `a/o/u/ß`, complementing `unicode61 remove_diacritics 2`).
     */
    private fun buildSafeFts5MatchExpression(rawQuery: String?): String {
        val cleaned = (rawQuery ?: "").trim()
        if (cleaned.isEmpty()) return ""
        val tokens = cleaned
            .split(Regex("[^\\p{L}\\p{N}]+"))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(8)
        if (tokens.isEmpty()) return ""
        return tokens.joinToString(" AND ") { rawTok ->
            val safe = rawTok.replace("\"", "")
            val low = safe.lowercase()
            val folded = low
                .replace("ae", "a")
                .replace("oe", "o")
                .replace("ue", "u")
                .replace("ß", "ss")
            if (folded.isNotEmpty() && folded != low) {
                "(\"$safe\"* OR \"$folded\"*)"
            } else {
                "\"$safe\"*"
            }
        }
    }
}
