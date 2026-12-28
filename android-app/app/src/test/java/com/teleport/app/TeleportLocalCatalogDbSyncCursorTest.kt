package com.teleport.app

import android.content.Context
import android.database.Cursor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy

/**
 * Runtime JVM unit tests for `TeleportLocalCatalogDb` sync-cursor invariants:
 * - When a catalog row or `media_sources` row references a `key_version` whose Live-App-Key
 *   envelope is not yet present in `TeleportKeystoreVault`, `last_revision_id` (`last_catalog_rev`)
 *   and `last_media_id` MUST NOT advance past the missing-envelope row (even if the server
 *   supplies a higher `explicitNextCursorObj` or `serverCatalogHeadRev`), and `last_etag` is
 *   cleared to `""` so the next sync re-fetches once the missing key envelope arrives.
 */
class TeleportLocalCatalogDbSyncCursorTest {

    private lateinit var tempDir: File
    private lateinit var fakeContext: IsolatedAndroidTestRuntime.TestFakeContext

    @Before
    fun setUp() {
        IsolatedAndroidTestRuntime.ensureConscryptInstalled()
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.install()
        tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_sync_cursor_test_")
        fakeContext = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
    }

    @After
    fun tearDown() {
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.uninstall()
        IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
    }

    private fun deterministicKey32(seedByte: Int): ByteArray {
        return ByteArray(32) { idx -> (((idx * 31) + seedByte) and 0xFF).toByte() }
    }

    private class InMemorySupportSqliteHarness(
        private val cl: ClassLoader,
        initialEpochId: String,
        initialLastRev: Long,
        initialLastMediaId: String,
        initialSourcesRev: Long,
        initialEtag: String
    ) {
        var dbEpochId: String = initialEpochId
        var lastRevisionId: Long = initialLastRev
        var lastMediaId: String = initialLastMediaId
        var lastSourcesRevisionId: Long = initialSourcesRev
        var lastEtag: String = initialEtag
        var updatedAt: Long = 1_700_000_000_000L

        val catalogRows = LinkedHashMap<String, Map<String, Any?>>()
        val ftsRows = LinkedHashMap<String, Map<String, Any?>>()
        val sourceRows = LinkedHashMap<String, Map<String, Any?>>()

        private var inTx = false
        private var txSuccessful = false
        private var snapEpoch = ""
        private var snapLastRev = 0L
        private var snapLastMediaId = ""
        private var snapSourcesRev = 0L
        private var snapEtag = ""
        private var snapUpdatedAt = 0L
        private var snapCatalog = LinkedHashMap<String, Map<String, Any?>>()
        private var snapFts = LinkedHashMap<String, Map<String, Any?>>()
        private var snapSources = LinkedHashMap<String, Map<String, Any?>>()

        val helperProxy: Any

        init {
            val dbInterface = cl.loadClass("androidx.sqlite.db.SupportSQLiteDatabase")
            val helperInterface = cl.loadClass("androidx.sqlite.db.SupportSQLiteOpenHelper")

            val dbProxy = Proxy.newProxyInstance(
                cl,
                arrayOf(dbInterface),
                InvocationHandler { _, method, args ->
                    when (method.name) {
                        "beginTransaction", "beginTransactionNonExclusive" -> {
                            inTx = true
                            txSuccessful = false
                            snapEpoch = dbEpochId
                            snapLastRev = lastRevisionId
                            snapLastMediaId = lastMediaId
                            snapSourcesRev = lastSourcesRevisionId
                            snapEtag = lastEtag
                            snapUpdatedAt = updatedAt
                            snapCatalog = LinkedHashMap(catalogRows)
                            snapFts = LinkedHashMap(ftsRows)
                            snapSources = LinkedHashMap(sourceRows)
                            null
                        }
                        "setTransactionSuccessful" -> {
                            txSuccessful = true
                            null
                        }
                        "endTransaction" -> {
                            if (inTx && !txSuccessful) {
                                dbEpochId = snapEpoch
                                lastRevisionId = snapLastRev
                                lastMediaId = snapLastMediaId
                                lastSourcesRevisionId = snapSourcesRev
                                lastEtag = snapEtag
                                updatedAt = snapUpdatedAt
                                catalogRows.clear()
                                catalogRows.putAll(snapCatalog)
                                ftsRows.clear()
                                ftsRows.putAll(snapFts)
                                sourceRows.clear()
                                sourceRows.putAll(snapSources)
                            }
                            inTx = false
                            txSuccessful = false
                            null
                        }
                        "delete" -> {
                            val table = args!![0] as String
                            val whereClause = args[1] as? String ?: ""
                            @Suppress("UNCHECKED_CAST")
                            val whereArgs = args[2] as? Array<out Any?>
                            handleDelete(table, whereClause, whereArgs)
                        }
                        "insert" -> {
                            val table = args!![0] as String
                            val cvObj = args[2]!!
                            val map = extractContentValuesMap(cvObj)
                            handleInsert(table, map)
                        }
                        "update" -> {
                            val table = args!![0] as String
                            val cvObj = args[2]!!
                            val map = extractContentValuesMap(cvObj)
                            handleUpdate(table, map)
                        }
                        "execSQL" -> {
                            val sql = (args?.firstOrNull() as? String).orEmpty().trim()
                            when {
                                sql.startsWith("DELETE FROM media_catalog_fts", ignoreCase = true) -> ftsRows.clear()
                                sql.startsWith("DELETE FROM media_catalog", ignoreCase = true) -> catalogRows.clear()
                                sql.startsWith("DELETE FROM media_sources", ignoreCase = true) -> sourceRows.clear()
                            }
                            null
                        }
                        "query" -> {
                            val sql = (args?.firstOrNull() as? String).orEmpty()
                            buildCursorProxy(sql)
                        }
                        "isReadOnly" -> false
                        "isOpen" -> true
                        "close" -> null
                        "toString" -> "InMemorySupportSQLiteDatabase"
                        "hashCode" -> System.identityHashCode(this)
                        "equals" -> false
                        else -> defaultReturnValue(method.returnType)
                    }
                }
            )

            helperProxy = Proxy.newProxyInstance(
                cl,
                arrayOf(helperInterface),
                InvocationHandler { _, method, _ ->
                    when (method.name) {
                        "getWritableDatabase", "getReadableDatabase" -> dbProxy
                        "close" -> null
                        "getDatabaseName" -> "teleport_v2_catalog.db"
                        "toString" -> "InMemorySupportSQLiteOpenHelper"
                        "hashCode" -> System.identityHashCode(this)
                        "equals" -> false
                        else -> defaultReturnValue(method.returnType)
                    }
                }
            )
        }

        @Suppress("UNCHECKED_CAST")
        private fun extractContentValuesMap(cvObj: Any): Map<String, Any?> {
            val m = IsolatedAndroidTestRuntime.findMethod(cvObj.javaClass, "snapshotMap", 0)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(cvObj, m) as Map<String, Any?>
        }

        private fun handleDelete(table: String, whereClause: String, whereArgs: Array<out Any?>?): Int {
            when (table) {
                "media_catalog" -> {
                    if (whereClause.contains("media_id = ?") && whereArgs != null && whereArgs.isNotEmpty()) {
                        val id = whereArgs[0]?.toString() ?: return 0
                        return if (catalogRows.remove(id) != null) 1 else 0
                    }
                    if (whereClause.contains("tmdb_id = ?") && whereArgs != null && whereArgs.size >= 3) {
                        val tmdbId = whereArgs[0]?.toString()?.toIntOrNull()
                        val mediaType = whereArgs[1]?.toString()
                        val keepId = whereArgs[2]?.toString()
                        val toRemove = catalogRows.entries.filter { (k, v) ->
                            k != keepId &&
                                (v["tmdb_id"] as? Number)?.toInt() == tmdbId &&
                                v["media_type"]?.toString() == mediaType
                        }.map { it.key }
                        toRemove.forEach { catalogRows.remove(it) }
                        return toRemove.size
                    }
                }
                "media_catalog_fts" -> {
                    if (whereArgs != null && whereArgs.isNotEmpty()) {
                        val id = whereArgs[0]?.toString() ?: return 0
                        return if (ftsRows.remove(id) != null) 1 else 0
                    }
                }
                "media_sources" -> {
                    if (whereClause.contains("season = ?") && whereArgs != null && whereArgs.size >= 3) {
                        val key = "${whereArgs[0]}:${whereArgs[1]}:${whereArgs[2]}"
                        return if (sourceRows.remove(key) != null) 1 else 0
                    } else if (whereArgs != null && whereArgs.isNotEmpty()) {
                        val prefix = "${whereArgs[0]}:"
                        val toRemove = sourceRows.keys.filter { it.startsWith(prefix) }
                        toRemove.forEach { sourceRows.remove(it) }
                        return toRemove.size
                    }
                }
            }
            return 0
        }

        private fun handleInsert(table: String, cv: Map<String, Any?>): Long {
            when (table) {
                "media_catalog" -> {
                    val mediaId = cv["media_id"]?.toString() ?: return -1L
                    catalogRows[mediaId] = cv
                    return 1L
                }
                "media_catalog_fts" -> {
                    val mediaId = cv["media_id"]?.toString() ?: return -1L
                    ftsRows[mediaId] = cv
                    return 1L
                }
                "media_sources" -> {
                    val key = "${cv["media_id"]}:${cv["season"]}:${cv["episode"]}"
                    sourceRows[key] = cv
                    return 1L
                }
            }
            return 1L
        }

        private fun handleUpdate(table: String, cv: Map<String, Any?>): Int {
            if (table == "local_sync_meta") {
                if (cv.containsKey("db_epoch_id")) {
                    dbEpochId = cv["db_epoch_id"]?.toString().orEmpty()
                }
                if (cv.containsKey("last_revision_id")) {
                    lastRevisionId = (cv["last_revision_id"] as Number).toLong()
                }
                if (cv.containsKey("last_media_id")) {
                    lastMediaId = cv["last_media_id"]?.toString().orEmpty()
                }
                if (cv.containsKey("last_sources_revision_id")) {
                    lastSourcesRevisionId = (cv["last_sources_revision_id"] as Number).toLong()
                }
                if (cv.containsKey("last_etag")) {
                    lastEtag = cv["last_etag"]?.toString().orEmpty()
                }
                if (cv.containsKey("updated_at")) {
                    updatedAt = (cv["updated_at"] as Number).toLong()
                }
                return 1
            }
            return 0
        }

        private fun buildCursorProxy(sql: String): Cursor {
            val isSyncMetaQuery = sql.contains("FROM local_sync_meta")
            var position = -1
            return Proxy.newProxyInstance(
                Cursor::class.java.classLoader,
                arrayOf(Cursor::class.java),
                InvocationHandler { _, method, args ->
                    when (method.name) {
                        "moveToFirst" -> {
                            if (isSyncMetaQuery) {
                                position = 0
                                true
                            } else {
                                false
                            }
                        }
                        "moveToNext" -> {
                            if (isSyncMetaQuery && position < 0) {
                                position = 0
                                true
                            } else {
                                false
                            }
                        }
                        "getString" -> {
                            when (args!![0] as Int) {
                                0 -> dbEpochId
                                2 -> lastMediaId
                                4 -> lastEtag
                                else -> ""
                            }
                        }
                        "getLong" -> {
                            when (args!![0] as Int) {
                                1 -> lastRevisionId
                                3 -> lastSourcesRevisionId
                                5 -> updatedAt
                                else -> 0L
                            }
                        }
                        "getInt" -> 0
                        "close" -> null
                        "isClosed" -> false
                        else -> defaultReturnValue(method.returnType)
                    }
                }
            ) as Cursor
        }

        private fun defaultReturnValue(returnType: Class<*>): Any? = when (returnType) {
            java.lang.Boolean.TYPE -> false
            java.lang.Integer.TYPE -> 0
            java.lang.Long.TYPE -> 0L
            java.lang.Double.TYPE -> 0.0
            java.lang.Float.TYPE -> 0.0f
            java.lang.Short.TYPE -> 0.toShort()
            java.lang.Byte.TYPE -> 0.toByte()
            else -> null
        }
    }

    private class SyncTestFixture(
        val cl: ClassLoader,
        val vault: Any,
        val catalogDb: Any,
        val harness: InMemorySupportSqliteHarness
    ) {
        val vaultClass: Class<*> = vault.javaClass
        val dbClass: Class<*> = catalogDb.javaClass
        val jsonObjectClass: Class<*> = cl.loadClass("org.json.JSONObject")
        val jsonArrayClass: Class<*> = cl.loadClass("org.json.JSONArray")
        val cursorClass: Class<*> = cl.loadClass("com.teleport.app.TeleportLocalCatalogDb\$CompositeCursor")
        val cryptoClass: Class<*> = cl.loadClass("com.teleport.app.TeleportCrypto")
        val cryptoV2Class: Class<*> = cl.loadClass("com.teleport.app.TeleportCryptoV2")

        fun saveLiveAppKeys(keys: Map<Int, ByteArray>, currentKeyVersion: Int) {
            val m = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveLiveAppKeys", 5)
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, m, keys, currentKeyVersion, null, null, null)
        }

        fun newJsonObject(raw: String): Any {
            return jsonObjectClass.getConstructor(String::class.java).newInstance(raw)
        }

        fun newJsonArray(vararg jsonObjects: Any): Any {
            val arr = jsonArrayClass.getConstructor().newInstance()
            val put = IsolatedAndroidTestRuntime.findMethodByTypes(jsonArrayClass, "put", Any::class.java)
            for (obj in jsonObjects) {
                IsolatedAndroidTestRuntime.invokeUnwrapping(arr, put, obj)
            }
            return arr
        }

        fun newCompositeCursor(rev: Long, mediaId: String): Any {
            return cursorClass.getConstructor(java.lang.Long.TYPE, String::class.java).newInstance(rev, mediaId)
        }

        fun encryptCatalogMetaV2(
            mediaId: String,
            keyVersion: Int,
            revisionId: Long,
            masterKey32: ByteArray,
            title: String
        ): String {
            val cryptoInst = cryptoClass.getDeclaredField("INSTANCE").get(null)
            val buildAad = IsolatedAndroidTestRuntime.findMethod(cryptoClass, "buildMediaCatalogAadV2", 3)
            val aadV2 = IsolatedAndroidTestRuntime.invokeUnwrapping(
                cryptoInst,
                buildAad,
                mediaId,
                keyVersion,
                revisionId
            ) as String

            val cryptoV2Inst = cryptoV2Class.getDeclaredField("INSTANCE").get(null)
            val bucketSize = cryptoV2Class.getDeclaredField("BUCKET_SIZE_CATALOG").getInt(null)
            val encrypt = IsolatedAndroidTestRuntime.findMethod(cryptoV2Class, "encryptGcmV2Envelope", 6)
            val salt16 = ByteArray(16) { idx -> ((revisionId.toInt() + idx) and 0xFF).toByte() }
            val nonce12 = ByteArray(12) { idx -> ((keyVersion * 13 + idx) and 0xFF).toByte() }
            val plaintext = "{\"title\":\"$title\",\"year\":2025}"
            return IsolatedAndroidTestRuntime.invokeUnwrapping(
                cryptoV2Inst,
                encrypt,
                plaintext,
                masterKey32,
                aadV2,
                bucketSize,
                salt16,
                nonce12
            ) as String
        }

        fun applySyncBatch(
            itemsArr: Any,
            sourcesArr: Any,
            serverEpochId: String,
            previousCursorRev: Long,
            previousCursorMediaId: String,
            previousSourcesRev: Long,
            explicitNextCursorJson: String?,
            responseEtag: String,
            hasMore: Boolean = false,
            serverCatalogHeadRev: Long = 0L
        ): BatchOutcomeView {
            val m = IsolatedAndroidTestRuntime.findMethod(dbClass, "applySyncBatchTransaction", 9)
            val prevCursor = newCompositeCursor(previousCursorRev, previousCursorMediaId)
            val explicitCursor = explicitNextCursorJson?.let { newJsonObject(it) }
            val outcome = IsolatedAndroidTestRuntime.invokeUnwrapping(
                catalogDb,
                m,
                itemsArr,
                sourcesArr,
                serverEpochId,
                prevCursor,
                previousSourcesRev,
                explicitCursor,
                responseEtag,
                hasMore,
                serverCatalogHeadRev
            )!!

            val oClass = outcome.javaClass
            val nextCursorObj = IsolatedAndroidTestRuntime.invokeUnwrapping(
                outcome,
                IsolatedAndroidTestRuntime.findMethod(oClass, "getNextCursor", 0)
            )!!
            return BatchOutcomeView(
                upsertedCount = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    outcome,
                    IsolatedAndroidTestRuntime.findMethod(oClass, "getUpsertedCount", 0)
                ) as Int,
                sourcesUpsertedCount = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    outcome,
                    IsolatedAndroidTestRuntime.findMethod(oClass, "getSourcesUpsertedCount", 0)
                ) as Int,
                nextRev = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    nextCursorObj,
                    IsolatedAndroidTestRuntime.findMethod(cursorClass, "getRevisionId", 0)
                ) as Long,
                nextMediaId = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    nextCursorObj,
                    IsolatedAndroidTestRuntime.findMethod(cursorClass, "getMediaId", 0)
                ) as String,
                nextSourcesRev = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    outcome,
                    IsolatedAndroidTestRuntime.findMethod(oClass, "getNextSourcesRev", 0)
                ) as Long,
                savedEtag = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    outcome,
                    IsolatedAndroidTestRuntime.findMethod(oClass, "getSavedEtag", 0)
                ) as String,
                blockedByMissingKey = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    outcome,
                    IsolatedAndroidTestRuntime.findMethod(oClass, "getBlockedByMissingKey", 0)
                ) as Boolean
            )
        }

        fun getSyncMeta(): SyncMetaView {
            val m = IsolatedAndroidTestRuntime.findMethod(dbClass, "getSyncMeta", 0)
            val meta = IsolatedAndroidTestRuntime.invokeUnwrapping(catalogDb, m)!!
            val mClass = meta.javaClass
            return SyncMetaView(
                dbEpochId = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    meta,
                    IsolatedAndroidTestRuntime.findMethod(mClass, "getDbEpochId", 0)
                ) as String,
                lastRevisionId = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    meta,
                    IsolatedAndroidTestRuntime.findMethod(mClass, "getLastRevisionId", 0)
                ) as Long,
                lastMediaId = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    meta,
                    IsolatedAndroidTestRuntime.findMethod(mClass, "getLastMediaId", 0)
                ) as String,
                lastSourcesRevisionId = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    meta,
                    IsolatedAndroidTestRuntime.findMethod(mClass, "getLastSourcesRevisionId", 0)
                ) as Long,
                lastEtag = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    meta,
                    IsolatedAndroidTestRuntime.findMethod(mClass, "getLastEtag", 0)
                ) as String
            )
        }
    }

    private data class BatchOutcomeView(
        val upsertedCount: Int,
        val sourcesUpsertedCount: Int,
        val nextRev: Long,
        val nextMediaId: String,
        val nextSourcesRev: Long,
        val savedEtag: String,
        val blockedByMissingKey: Boolean
    )

    private data class SyncMetaView(
        val dbEpochId: String,
        val lastRevisionId: Long,
        val lastMediaId: String,
        val lastSourcesRevisionId: Long,
        val lastEtag: String
    )

    private fun newFixture(
        initialEpochId: String = "ep_v14_01",
        initialLastRev: Long = 10L,
        initialLastMediaId: String = "m_100",
        initialSourcesRev: Long = 5L,
        initialEtag: String = "W/\"tp1-ep_v14_01-10-head\""
    ): SyncTestFixture {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val authClass = cl.loadClass("com.teleport.app.TeleportAuthClient")
        val dbClass = cl.loadClass("com.teleport.app.TeleportLocalCatalogDb")

        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)
        val authClient = authClass.getConstructor(Context::class.java, vaultClass).newInstance(fakeContext, vault)
        val catalogDb = dbClass.getConstructor(Context::class.java, authClass, vaultClass)
            .newInstance(fakeContext, authClient, vault)

        val harness = InMemorySupportSqliteHarness(
            cl = cl,
            initialEpochId = initialEpochId,
            initialLastRev = initialLastRev,
            initialLastMediaId = initialLastMediaId,
            initialSourcesRev = initialSourcesRev,
            initialEtag = initialEtag
        )
        val helperField = dbClass.getDeclaredField("supportOpenHelper")
        helperField.isAccessible = true
        helperField.set(catalogDb, harness.helperProxy)

        return SyncTestFixture(cl = cl, vault = vault, catalogDb = catalogDb, harness = harness)
    }

    @Test
    fun testMissingKeyEnvelopeBlocksCatalogCursorAdvancement() {
        val fx = newFixture(
            initialEpochId = "ep_v14_01",
            initialLastRev = 10L,
            initialLastMediaId = "m_100",
            initialSourcesRev = 5L,
            initialEtag = "W/\"tp1-ep_v14_01-10-head\""
        )

        val keyV1 = deterministicKey32(0x11)
        val keyV2 = deterministicKey32(0x22)
        // Vault holds ONLY key_version = 1; key_version = 2 envelope is missing!
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)

        val envV2 = fx.encryptCatalogMetaV2(
            mediaId = "m_200",
            keyVersion = 2,
            revisionId = 11L,
            masterKey32 = keyV2,
            title = "Rotated Key Movie"
        )
        val rowMissingKey = fx.newJsonObject(
            "{\"media_id\":\"m_200\",\"tmdb_id\":200,\"media_type\":\"movie\"," +
                "\"revision_id\":11,\"key_version\":2,\"is_deleted\":0," +
                "\"encrypted_meta_b64u\":\"$envV2\"}"
        )

        val outcome = fx.applySyncBatch(
            itemsArr = fx.newJsonArray(rowMissingKey),
            sourcesArr = fx.newJsonArray(),
            serverEpochId = "ep_v14_01",
            previousCursorRev = 10L,
            previousCursorMediaId = "m_100",
            previousSourcesRev = 5L,
            explicitNextCursorJson = "{\"revision_id\":42,\"media_id\":\"m_200\"}",
            responseEtag = "W/\"tp1-ep_v14_01-42-head\"",
            hasMore = false,
            serverCatalogHeadRev = 42L
        )

        assertTrue("Batch must report blockedByMissingKey = true", outcome.blockedByMissingKey)
        assertEquals(0, outcome.upsertedCount)
        assertEquals("last_catalog_rev must NOT advance when key envelope is missing", 10L, outcome.nextRev)
        assertEquals("m_100", outcome.nextMediaId)
        assertEquals("ETag must be cleared to prevent 304 skipping undecrypted rows", "", outcome.savedEtag)

        val persistedMeta = fx.getSyncMeta()
        assertEquals("Persisted last_revision_id must remain at 10", 10L, persistedMeta.lastRevisionId)
        assertEquals("m_100", persistedMeta.lastMediaId)
        assertEquals("", persistedMeta.lastEtag)
        assertTrue("No undecryptable catalog row may be persisted", fx.harness.catalogRows.isEmpty())
    }

    @Test
    fun testMixedBatchStopsStrictlyBeforeMissingEnvelopeAndResumesOnceKeyArrives() {
        val fx = newFixture(
            initialEpochId = "ep_v14_02",
            initialLastRev = 10L,
            initialLastMediaId = "m_100",
            initialSourcesRev = 0L,
            initialEtag = "W/\"tp1-ep_v14_02-10-head\""
        )

        val keyV1 = deterministicKey32(0x33)
        val keyV2 = deterministicKey32(0x44)
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)

        val env1 = fx.encryptCatalogMetaV2("m_101", 1, 11L, keyV1, "Decryptable First")
        val env2 = fx.encryptCatalogMetaV2("m_102", 2, 12L, keyV2, "Missing Key Second")
        val env3 = fx.encryptCatalogMetaV2("m_103", 1, 13L, keyV1, "After Gap Third")

        val row1 = fx.newJsonObject(
            "{\"media_id\":\"m_101\",\"tmdb_id\":101,\"media_type\":\"movie\"," +
                "\"revision_id\":11,\"key_version\":1,\"is_deleted\":0,\"encrypted_meta_b64u\":\"$env1\"}"
        )
        val row2 = fx.newJsonObject(
            "{\"media_id\":\"m_102\",\"tmdb_id\":102,\"media_type\":\"movie\"," +
                "\"revision_id\":12,\"key_version\":2,\"is_deleted\":0,\"encrypted_meta_b64u\":\"$env2\"}"
        )
        val row3 = fx.newJsonObject(
            "{\"media_id\":\"m_103\",\"tmdb_id\":103,\"media_type\":\"movie\"," +
                "\"revision_id\":13,\"key_version\":1,\"is_deleted\":0,\"encrypted_meta_b64u\":\"$env3\"}"
        )

        // First pass: row1 decrypts, row2 lacks v2 key -> batch breaks BEFORE row2 & row3
        val outcome1 = fx.applySyncBatch(
            itemsArr = fx.newJsonArray(row1, row2, row3),
            sourcesArr = fx.newJsonArray(),
            serverEpochId = "ep_v14_02",
            previousCursorRev = 10L,
            previousCursorMediaId = "m_100",
            previousSourcesRev = 0L,
            explicitNextCursorJson = "{\"revision_id\":13,\"media_id\":\"m_103\"}",
            responseEtag = "W/\"tp1-ep_v14_02-13-head\"",
            hasMore = false,
            serverCatalogHeadRev = 13L
        )

        assertTrue(outcome1.blockedByMissingKey)
        assertEquals(1, outcome1.upsertedCount)
        assertEquals("Cursor must stop at rev 11 (last decryptable row before gap)", 11L, outcome1.nextRev)
        assertEquals("m_101", outcome1.nextMediaId)
        assertEquals("", outcome1.savedEtag)

        val metaAfterGap = fx.getSyncMeta()
        assertEquals(11L, metaAfterGap.lastRevisionId)
        assertEquals("m_101", metaAfterGap.lastMediaId)
        assertEquals("", metaAfterGap.lastEtag)
        assertTrue(fx.harness.catalogRows.containsKey("m_101"))
        assertFalse(fx.harness.catalogRows.containsKey("m_102"))
        assertFalse(fx.harness.catalogRows.containsKey("m_103"))

        // Second pass after key_version = 2 envelope is unwrapped and stored in vault
        fx.saveLiveAppKeys(mapOf(2 to keyV2), currentKeyVersion = 2)
        val outcome2 = fx.applySyncBatch(
            itemsArr = fx.newJsonArray(row2, row3),
            sourcesArr = fx.newJsonArray(),
            serverEpochId = "ep_v14_02",
            previousCursorRev = metaAfterGap.lastRevisionId,
            previousCursorMediaId = metaAfterGap.lastMediaId,
            previousSourcesRev = 0L,
            explicitNextCursorJson = "{\"revision_id\":13,\"media_id\":\"m_103\"}",
            responseEtag = "W/\"tp1-ep_v14_02-13-head\"",
            hasMore = false,
            serverCatalogHeadRev = 13L
        )

        assertFalse(outcome2.blockedByMissingKey)
        assertEquals(2, outcome2.upsertedCount)
        assertEquals(13L, outcome2.nextRev)
        assertEquals("m_103", outcome2.nextMediaId)
        assertEquals(13L, fx.getSyncMeta().lastRevisionId)
        assertEquals(3, fx.harness.catalogRows.size)
    }

    @Test
    fun testMissingKeyEnvelopeInSourcesRowBlocksCursorAdvancement() {
        val fx = newFixture(
            initialEpochId = "ep_v14_03",
            initialLastRev = 20L,
            initialLastMediaId = "m_200",
            initialSourcesRev = 8L,
            initialEtag = "W/\"tp1-ep_v14_03-20-head\""
        )

        val keyV1 = deterministicKey32(0x55)
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)

        val sourceRowMissingKey = fx.newJsonObject(
            "{\"media_id\":\"m_200\",\"tmdb_id\":200,\"season\":0,\"episode\":0," +
                "\"revision_id\":25,\"key_version\":2,\"is_deleted\":0," +
                "\"encrypted_sources_b64u\":\"AgAAAAAAAAAAAAAAAAAAAAAA\"}"
        )

        val outcome = fx.applySyncBatch(
            itemsArr = fx.newJsonArray(),
            sourcesArr = fx.newJsonArray(sourceRowMissingKey),
            serverEpochId = "ep_v14_03",
            previousCursorRev = 20L,
            previousCursorMediaId = "m_200",
            previousSourcesRev = 8L,
            explicitNextCursorJson = "{\"revision_id\":25,\"media_id\":\"m_200\"}",
            responseEtag = "W/\"tp1-ep_v14_03-25-head\"",
            hasMore = false,
            serverCatalogHeadRev = 25L
        )

        assertTrue("Missing key envelope in media_sources must block cursor advancement", outcome.blockedByMissingKey)
        assertEquals(0, outcome.sourcesUpsertedCount)
        assertEquals(20L, outcome.nextRev)
        assertEquals(8L, outcome.nextSourcesRev)
        assertEquals("", outcome.savedEtag)

        val meta = fx.getSyncMeta()
        assertEquals(20L, meta.lastRevisionId)
        assertEquals(8L, meta.lastSourcesRevisionId)
        assertEquals("", meta.lastEtag)
        assertTrue(fx.harness.sourceRows.isEmpty())
    }

    @Test
    fun testR2SnapshotImportAntiRollbackAndTamperRejection() {
        val fx = newFixture(
            initialEpochId = "",
            initialLastRev = 0L,
            initialLastMediaId = "",
            initialSourcesRev = 0L,
            initialEtag = ""
        )

        val keyV2 = deterministicKey32(0x62)
        fx.saveLiveAppKeys(mapOf(2 to keyV2), currentKeyVersion = 2)

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)
        val encryptGcm = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)

        val adminSeed = deterministicKey32(0x7A)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 150L
        val r2Paths = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV2, snapRev)!!
        val chunkPrefix = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2Paths,
            IsolatedAndroidTestRuntime.findMethod(r2Paths.javaClass, "getChunkPrefix", 0)
        ) as String

        fun buildEncryptedChunk(partIdx1Based: Int, mediaId: String, tmdbId: Int, title: String): ByteArray {
            val arrJson = "[{\"media_id\":\"$mediaId\",\"tmdb_id\":$tmdbId,\"media_type\":\"movie\"," +
                "\"revision_id\":$snapRev,\"key_version\":2,\"updated_at\":1730000000000," +
                "\"meta\":{\"title\":\"$title\",\"year\":2025}}]"
            val aad = "v2|catalog_snapshot|part:$partIdx1Based|2|$snapRev"
            val salt16 = ByteArray(16) { (partIdx1Based * 7 + it).toByte() }
            val nonce12 = ByteArray(12) { (partIdx1Based * 11 + it).toByte() }
            val envB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(
                cryptoV2Inst,
                encryptGcm,
                arrJson,
                keyV2,
                aad,
                4096,
                salt16,
                nonce12
            ) as String
            return envB64u.toByteArray(Charsets.UTF_8)
        }

        val chunk1Bytes = buildEncryptedChunk(1, "m_501", 501, "R2 Turbo Film Eins")
        val chunk2Bytes = buildEncryptedChunk(2, "m_502", 502, "R2 Turbo Film Zwei")

        fun shaB64u(bytes: ByteArray): String {
            val dig = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(bytes)) as ByteArray
            return IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, dig) as String
        }

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", shaB64u(chunk1Bytes), chunk1Bytes.size.toLong(), 1)
        val ch2 = chunkCtor.newInstance("tp-snap-0002.bin", shaB64u(chunk2Bytes), chunk2Bytes.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val unsignedManifest = unsignedCtor.newInstance(
            1,
            snapRev,
            2,
            chunkPrefix,
            "ep_r2_sync_01",
            2,
            1730000000000L,
            listOf(ch1, ch2)
        )
        val signedManifest = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, signManifest, unsignedManifest, adminSeed)!!

        val hydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithChunkFetcher",
            7
        )

        fun invokeHydrate(
            manifestObj: Any,
            adminPub: String,
            currentLastRev: Long,
            chunkMap: Map<String, ByteArray>
        ): Any? {
            val fetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
                override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                    val fileName = IsolatedAndroidTestRuntime.invokeUnwrapping(
                        entry,
                        IsolatedAndroidTestRuntime.findMethod(entry.javaClass, "getFile", 0)
                    ) as String
                    return chunkMap[fileName]
                }
            }
            var result: Any? = null
            val cont = object : kotlin.coroutines.Continuation<Any?> {
                override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
                override fun resumeWith(r: Result<Any?>) {
                    result = r.getOrThrow()
                }
            }
            val ret = IsolatedAndroidTestRuntime.invokeUnwrapping(
                fx.catalogDb,
                hydrateMethod,
                manifestObj,
                adminPub,
                mapOf(2 to keyV2),
                currentLastRev,
                fetcher,
                null,
                cont
            )
            return if (ret === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) result else ret
        }

        // 1. Tampered Ed25519 admin key must reject immediately (returns null, 0 rows written, rev stays 0)
        val wrongSeed = deterministicKey32(0x11)
        val wrongPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, wrongSeed) as ByteArray
        val wrongPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, wrongPubRaw) as String
        assertEquals(null, invokeHydrate(signedManifest, wrongPubB64u, 0L, mapOf("tp-snap-0001.bin" to chunk1Bytes, "tp-snap-0002.bin" to chunk2Bytes)))
        assertEquals(0L, fx.getSyncMeta().lastRevisionId)
        assertTrue(fx.harness.catalogRows.isEmpty())

        // 2. Anti-rollback: currentLastRev >= snapshot_rev must be rejected
        assertEquals(null, invokeHydrate(signedManifest, adminPubB64u, 150L, mapOf("tp-snap-0001.bin" to chunk1Bytes, "tp-snap-0002.bin" to chunk2Bytes)))
        assertEquals(0L, fx.getSyncMeta().lastRevisionId)

        // 3. Tampered chunk 2 SHA-256 must abort BEFORE updating last_revision_id
        val corruptedChunk2 = chunk2Bytes.copyOf()
        corruptedChunk2[0] = (corruptedChunk2[0].toInt() xor 0x01).toByte()
        assertEquals(null, invokeHydrate(signedManifest, adminPubB64u, 0L, mapOf("tp-snap-0001.bin" to chunk1Bytes, "tp-snap-0002.bin" to corruptedChunk2)))
        assertEquals(0L, fx.getSyncMeta().lastRevisionId)

        // 4. Valid 2-chunk R2 import succeeds & sets last_revision_id = 150
        val okRes = invokeHydrate(signedManifest, adminPubB64u, 0L, mapOf("tp-snap-0001.bin" to chunk1Bytes, "tp-snap-0002.bin" to chunk2Bytes))
        assertTrue("Expected non-null R2 snapshot hydrate result", okRes != null)
        assertEquals(150L, fx.getSyncMeta().lastRevisionId)
        assertEquals("ep_r2_sync_01", fx.getSyncMeta().dbEpochId)
        assertTrue(fx.harness.catalogRows.containsKey("m_501"))
        assertTrue(fx.harness.catalogRows.containsKey("m_502"))
    }

    @Test
    fun testK6R2ZeroWorkerAndD1DeltaCoexistenceWithV1V2Keys() {
        val fx = newFixture(
            initialEpochId = "",
            initialLastRev = 0L,
            initialLastMediaId = "",
            initialSourcesRev = 0L,
            initialEtag = ""
        )

        val keyV1 = deterministicKey32(0x1A)
        val keyV2 = deterministicKey32(0x2B)
        // Rotated keyring: holds BOTH v1 (for existing R2 snapshot) and active v2 (for new D1 deltas)
        fx.saveLiveAppKeys(mapOf(1 to keyV1, 2 to keyV2), currentKeyVersion = 2)

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)
        val encryptGcm = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)

        val adminSeed = deterministicKey32(0x7C)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 500L
        val r2PathsV1 = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV1, snapRev)!!
        val chunkPrefixV1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2PathsV1,
            IsolatedAndroidTestRuntime.findMethod(r2PathsV1.javaClass, "getChunkPrefix", 0)
        ) as String

        val chunkJson = "[{\"media_id\":\"m_10001\",\"tmdb_id\":10001,\"media_type\":\"movie\"," +
            "\"revision_id\":500,\"key_version\":1,\"updated_at\":1745000000000," +
            "\"meta\":{\"title\":\"Altbestand V1 R2 Film\",\"year\":2024}}]"
        val aadV1 = "v2|catalog_snapshot|part:1|1|500"
        val envV1Chunk = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst,
            encryptGcm,
            chunkJson,
            keyV1,
            aadV1,
            4096,
            ByteArray(16) { (it + 3).toByte() },
            ByteArray(12) { (it + 9).toByte() }
        ) as String
        val chunkBytes = envV1Chunk.toByteArray(Charsets.UTF_8)
        val dig = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunkBytes)) as ByteArray
        val chunkSha = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, dig) as String

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", chunkSha, chunkBytes.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val unsignedManifest = unsignedCtor.newInstance(
            1,
            snapRev,
            1, // key_version = 1 while active keyring is v2!
            chunkPrefixV1,
            "ep_k6_coexist_01",
            1,
            1745000000000L,
            listOf(ch1)
        )
        val signedManifest = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, signManifest, unsignedManifest, adminSeed)!!

        val hydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithChunkFetcher",
            7
        )
        var fetchedChunks = 0
        val fetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                fetchedChunks++
                return chunkBytes
            }
        }
        var hydrateRes: Any? = null
        val cont = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) {
                hydrateRes = r.getOrThrow()
            }
        }
        val ret = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            hydrateMethod,
            signedManifest,
            adminPubB64u,
            mapOf(1 to keyV1, 2 to keyV2),
            0L,
            fetcher,
            null,
            cont
        )
        val r2Result = if (ret === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) hydrateRes else ret
        assertTrue("v1 R2 snapshot must hydrate cleanly under rotated v1+v2 keyring", r2Result != null)
        assertEquals(1, fetchedChunks)
        assertEquals(500L, fx.getSyncMeta().lastRevisionId)
        assertTrue(fx.harness.catalogRows.containsKey("m_10001"))

        // Subsequent D1 delta batch starting strictly at rev > 500 with key_version = 2
        val envV2Delta = fx.encryptCatalogMetaV2(
            mediaId = "m_99001",
            keyVersion = 2,
            revisionId = 501L,
            masterKey32 = keyV2,
            title = "Neuer V2 Delta Film"
        )
        val rowV2 = fx.newJsonObject(
            "{\"media_id\":\"m_99001\",\"tmdb_id\":99001,\"media_type\":\"movie\"," +
                "\"revision_id\":501,\"key_version\":2,\"is_deleted\":0,\"encrypted_meta_b64u\":\"$envV2Delta\"}"
        )
        val deltaOutcome = fx.applySyncBatch(
            itemsArr = fx.newJsonArray(rowV2),
            sourcesArr = fx.newJsonArray(),
            serverEpochId = "ep_k6_coexist_01",
            previousCursorRev = 500L,
            previousCursorMediaId = "",
            previousSourcesRev = 0L,
            explicitNextCursorJson = "{\"revision_id\":501,\"media_id\":\"m_99001\"}",
            responseEtag = "W/\"tp1-ep_k6_coexist_01-501-head\"",
            hasMore = false,
            serverCatalogHeadRev = 501L
        )
        assertFalse(deltaOutcome.blockedByMissingKey)
        assertEquals(1, deltaOutcome.upsertedCount)
        assertEquals(501L, deltaOutcome.nextRev)
        assertEquals(501L, fx.getSyncMeta().lastRevisionId)
        assertTrue("v1 R2 title must remain intact after v2 D1 delta", fx.harness.catalogRows.containsKey("m_10001"))
        assertTrue("v2 D1 delta title must coexist alongside v1 R2 title", fx.harness.catalogRows.containsKey("m_99001"))
    }

    @Test
    fun r2EpochChangeUsesTwoPhaseEncryptedStagingAndAtomicSwap() {
        val keyV1 = deterministicKey32(0x61)
        val fx = newFixture(
            initialEpochId = "ep_old_01",
            initialLastRev = 50L,
            initialLastMediaId = "m_old_keep",
            initialSourcesRev = 12L,
            initialEtag = "W/\"tp1-ep_old_01-50\""
        )
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)
        fx.harness.catalogRows["m_old_keep"] = mapOf(
            "media_id" to "m_old_keep",
            "tmdb_id" to 7777,
            "media_type" to "movie",
            "revision_id" to 50L,
            "key_version" to 1
        )
        fx.harness.ftsRows["m_old_keep"] = mapOf("media_id" to "m_old_keep", "title" to "Old Keep")

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val encryptV2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)

        val adminSeed = deterministicKey32(0x62)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 5L // Intentionally LOWER than initialLastRev=50 to prove epoch change still applies!
        val r2Paths = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV1, snapRev)!!
        val chunkPrefix = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2Paths,
            IsolatedAndroidTestRuntime.findMethod(r2Paths.javaClass, "getChunkPrefix", 0)
        ) as String
        val aad1 = "v2|catalog_snapshot|part:1|1|$snapRev"
        val aad2 = "v2|catalog_snapshot|part:2|1|$snapRev"

        val secretTitle1 = "ZeroKnowledgeSecretChunkOneTitle"
        val secretTitle2 = "ZeroKnowledgeSecretChunkTwoTitle"
        val chunk1Json = "[{\"media_id\":\"m_new_1\",\"tmdb_id\":101,\"media_type\":\"movie\",\"revision_id\":3,\"key_version\":1,\"meta\":{\"title\":\"$secretTitle1\",\"year\":2026}}]"
        val chunk2Json = "[{\"media_id\":\"m_new_2\",\"tmdb_id\":102,\"media_type\":\"movie\",\"revision_id\":5,\"key_version\":1,\"meta\":{\"title\":\"$secretTitle2\",\"year\":2026}}]"

        val env1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, chunk1Json, keyV1, aad1, 4096,
            ByteArray(16) { (it + 11).toByte() }, ByteArray(12) { (it + 21).toByte() }
        ) as String
        val env2 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, chunk2Json, keyV1, aad2, 4096,
            ByteArray(16) { (it + 31).toByte() }, ByteArray(12) { (it + 41).toByte() }
        ) as String

        val chunk1Bytes = env1.toByteArray(Charsets.UTF_8)
        val chunk2Bytes = env2.toByteArray(Charsets.UTF_8)
        val sha1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunk1Bytes)) as ByteArray
        ) as String
        val sha2 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunk2Bytes)) as ByteArray
        ) as String

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", sha1, chunk1Bytes.size.toLong(), 1)
        val ch2 = chunkCtor.newInstance("tp-snap-0002.bin", sha2, chunk2Bytes.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val unsignedManifest = unsignedCtor.newInstance(
            1, snapRev, 1, chunkPrefix, "ep_new_02", 2, 1755000000000L, listOf(ch1, ch2)
        )
        val signedManifest = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, signManifest, unsignedManifest, adminSeed
        )!!

        val hydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithChunkFetcher",
            7
        )

        // Phase A: Chunk 2 fails SHA-256 -> old epoch catalog MUST remain 100% intact,
        // and staged file in cacheDir MUST be encrypted .bin with ZERO plaintext JSON!
        var sawEncryptedBinInCache = false
        var sawAnyPlaintextOrJsonInCache = false
        val failingFetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                val fileGetter = IsolatedAndroidTestRuntime.findMethod(entry.javaClass, "getFile", 0)
                val fn = IsolatedAndroidTestRuntime.invokeUnwrapping(entry, fileGetter) as String
                if (fn == "tp-snap-0001.bin") {
                    return chunk1Bytes
                }
                // Inspect cacheDir while chunk 1 is staged before chunk 2 fails
                val stagedFiles = fakeContext.cacheDir.walkTopDown().filter { it.isFile }.toList()
                for (f in stagedFiles) {
                    if (f.name.endsWith(".bin")) sawEncryptedBinInCache = true
                    if (f.name.endsWith(".json")) sawAnyPlaintextOrJsonInCache = true
                    val rawText = String(f.readBytes(), Charsets.UTF_8)
                    if (rawText.contains(secretTitle1) || rawText.contains("m_new_1")) {
                        sawAnyPlaintextOrJsonInCache = true
                    }
                }
                // Tamper chunk 2 so SHA-256 verification fails
                val bad = chunk2Bytes.copyOf()
                bad[0] = (bad[0].toInt() xor 0xFF).toByte()
                return bad
            }
        }
        var resFail: Any? = null
        val contFail = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { resFail = r.getOrThrow() }
        }
        val retFail = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, hydrateMethod, signedManifest, adminPubB64u, mapOf(1 to keyV1), 50L, failingFetcher, null, contFail
        )
        val failOutcome = if (retFail === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) resFail else retFail
        assertTrue("Tampered chunk 2 must abort R2 epoch hydration", failOutcome == null)
        assertTrue("Phase 1 must stage encrypted .bin ciphertext in cacheDir", sawEncryptedBinInCache)
        assertFalse("cacheDir must NEVER contain plaintext JSON or decrypted titles", sawAnyPlaintextOrJsonInCache)
        assertTrue("Old epoch item MUST survive failed R2 epoch swap", fx.harness.catalogRows.containsKey("m_old_keep"))
        assertEquals("Old epoch id MUST remain unchanged on abort", "ep_old_01", fx.getSyncMeta().dbEpochId)
        assertEquals("Old lastRevisionId MUST remain unchanged on abort", 50L, fx.getSyncMeta().lastRevisionId)
        assertEquals(
            "Staging directory must be cleaned up on failure",
            0,
            fakeContext.cacheDir.walkTopDown().filter { it.isFile }.count()
        )

        // Phase B: Both chunks valid -> atomic transaction wipes old epoch and commits new epoch items + meta
        val validFetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                val fileGetter = IsolatedAndroidTestRuntime.findMethod(entry.javaClass, "getFile", 0)
                val fn = IsolatedAndroidTestRuntime.invokeUnwrapping(entry, fileGetter) as String
                return if (fn == "tp-snap-0001.bin") chunk1Bytes else chunk2Bytes
            }
        }
        var resOk: Any? = null
        val contOk = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { resOk = r.getOrThrow() }
        }
        val retOk = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, hydrateMethod, signedManifest, adminPubB64u, mapOf(1 to keyV1), 50L, validFetcher, null, contOk
        )
        val okOutcome = if (retOk === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) resOk else retOk
        assertTrue("Valid 2-chunk R2 epoch snapshot must commit atomically", okOutcome != null)
        assertFalse("Old epoch item must be wiped after atomic commit", fx.harness.catalogRows.containsKey("m_old_keep"))
        assertTrue("New epoch chunk 1 item must be present", fx.harness.catalogRows.containsKey("m_new_1"))
        assertTrue("New epoch chunk 2 item must be present", fx.harness.catalogRows.containsKey("m_new_2"))
        val metaAfter = fx.getSyncMeta()
        assertEquals("ep_new_02", metaAfter.dbEpochId)
        assertEquals(5L, metaAfter.lastRevisionId)
        assertEquals("", metaAfter.lastEtag)
        assertEquals(
            "Staging directory must be cleaned up after atomic commit",
            0,
            fakeContext.cacheDir.walkTopDown().filter { it.isFile }.count()
        )
    }

    @Test
    fun streamInputStreamToStageFileVerifiesSha256AndRejectsMismatchOrTrailingBytes() {
        val fx = newFixture(initialEpochId = "ep_stream_01")
        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)

        val streamMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "streamInputStreamToStageFileAndVerifySha256",
            5
        )
        val payload = ByteArray(40 * 1024) { idx -> ((idx * 31 + 7) and 0xFF).toByte() }
        val dig = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(payload)) as ByteArray
        val validSha = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, dig) as String

        val okFile = File(fakeContext.cacheDir, "stream_ok.bin")
        val okRes = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            streamMethod,
            java.io.ByteArrayInputStream(payload),
            okFile,
            payload.size.toLong(),
            14L * 1024L * 1024L,
            validSha
        ) as Boolean
        assertTrue("Valid streaming payload must pass DigestOutputStream SHA-256 verification", okRes)
        assertTrue("Verified stage file must exist", okFile.exists())
        assertEquals(payload.size.toLong(), okFile.length())
        assertTrue(payload.contentEquals(okFile.readBytes()))

        val badShaFile = File(fakeContext.cacheDir, "stream_bad_sha.bin")
        val badShaRes = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            streamMethod,
            java.io.ByteArrayInputStream(payload),
            badShaFile,
            payload.size.toLong(),
            14L * 1024L * 1024L,
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        ) as Boolean
        assertFalse("SHA-256 mismatch must fail streaming verification", badShaRes)
        assertFalse("Failed stage file must be deleted on SHA-256 mismatch", badShaFile.exists())

        val trailingBytes = payload + byteArrayOf(0x42)
        val trailingFile = File(fakeContext.cacheDir, "stream_trailing.bin")
        val trailingRes = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            streamMethod,
            java.io.ByteArrayInputStream(trailingBytes),
            trailingFile,
            payload.size.toLong(),
            14L * 1024L * 1024L,
            validSha
        ) as Boolean
        assertFalse("Stream with trailing bytes beyond expectedBytes must be rejected", trailingRes)
        assertFalse("Failed stage file must be deleted on trailing-byte overflow", trailingFile.exists())
    }

    @Test
    fun cleanupOrphanedSnapshotStageDirsRespectsGraceWindowAndPreservesUnrelatedDirs() {
        val fx = newFixture(initialEpochId = "ep_cleanup_01")
        val cleanupMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "cleanupOrphanedSnapshotStageDirs",
            2
        )
        val nowMs = 1_800_000_000_000L
        val graceMs = 30L * 60L * 1000L

        val oldR2Dir = File(fakeContext.cacheDir, "tp_r2_stage_1001").apply { mkdirs() }
        val oldR2File = File(oldR2Dir, "chunk_0.bin").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        oldR2File.setLastModified(nowMs - graceMs - 60_000L)
        oldR2Dir.setLastModified(nowMs - graceMs - 60_000L)

        val oldSnapDir = File(fakeContext.cacheDir, "tp_snap_stage_1002").apply { mkdirs() }
        oldSnapDir.setLastModified(nowMs - graceMs - 5_000L)

        val activeR2Dir = File(fakeContext.cacheDir, "tp_r2_stage_active").apply { mkdirs() }
        val activeFile = File(activeR2Dir, "chunk_0.bin").apply { writeBytes(byteArrayOf(4, 5)) }
        activeR2Dir.setLastModified(nowMs - graceMs - 60_000L)
        activeFile.setLastModified(nowMs - 5_000L) // Fresh child keeps active sync dir alive!

        val unrelatedDir = File(fakeContext.cacheDir, "image_cache_other").apply { mkdirs() }
        unrelatedDir.setLastModified(nowMs - graceMs - 120_000L)

        val removed = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            cleanupMethod,
            nowMs,
            graceMs
        ) as Int

        assertEquals("Exactly 2 orphaned stage dirs must be removed", 2, removed)
        assertFalse("Expired tp_r2_stage_* dir must be deleted", oldR2Dir.exists())
        assertFalse("Expired tp_snap_stage_* dir must be deleted", oldSnapDir.exists())
        assertTrue("Active stage dir within grace window must be preserved", activeR2Dir.exists())
        assertTrue("Unrelated cache directory must never be touched", unrelatedDir.exists())
    }

    @Test
    fun phase2EpochCommitAbortsCleanlyOnConcurrentEpochRaceAndLowCacheStorage() {
        val keyV1 = deterministicKey32(0x71)
        val fx = newFixture(
            initialEpochId = "ep_race_A",
            initialLastRev = 20L,
            initialLastMediaId = "m_orig_a",
            initialSourcesRev = 5L,
            initialEtag = "W/\"tp1-ep_race_A-20\""
        )
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)
        fx.harness.catalogRows["m_orig_a"] = mapOf(
            "media_id" to "m_orig_a",
            "tmdb_id" to 555,
            "media_type" to "movie",
            "revision_id" to 20L,
            "key_version" to 1
        )

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val encryptV2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)

        val adminSeed = deterministicKey32(0x72)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 8L
        val r2Paths = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV1, snapRev)!!
        val chunkPrefix = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2Paths,
            IsolatedAndroidTestRuntime.findMethod(r2Paths.javaClass, "getChunkPrefix", 0)
        ) as String
        val aad1 = "v2|catalog_snapshot|part:1|1|$snapRev"
        val chunk1Json = "[{\"media_id\":\"m_epoch_b_1\",\"tmdb_id\":801,\"media_type\":\"movie\",\"revision_id\":8,\"key_version\":1,\"meta\":{\"title\":\"Epoch B Race Film\",\"year\":2026}}]"
        val env1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, chunk1Json, keyV1, aad1, 4096,
            ByteArray(16) { (it + 5).toByte() }, ByteArray(12) { (it + 7).toByte() }
        ) as String
        val chunk1Bytes = env1.toByteArray(Charsets.UTF_8)
        val sha1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunk1Bytes)) as ByteArray
        ) as String

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", sha1, chunk1Bytes.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val unsignedManifest = unsignedCtor.newInstance(
            1, snapRev, 1, chunkPrefix, "ep_race_B", 1, 1756000000000L, listOf(ch1)
        )
        val signedManifest = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, signManifest, unsignedManifest, adminSeed
        )!!

        val hydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithChunkFetcher",
            7
        )

        // 1. Low cacheDir free space via StatFs override must abort BEFORE chunk fetch
        val statFsClass = fx.cl.loadClass("android.os.StatFs")
        val setAvailOverride = IsolatedAndroidTestRuntime.findMethod(statFsClass, "setAvailableBytesOverride", 1)
        var fetchedDuringLowSpace = 0
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, setAvailOverride, 4L * 1024L * 1024L)
            val lowSpaceFetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
                override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                    fetchedDuringLowSpace++
                    return chunk1Bytes
                }
            }
            var lowRes: Any? = null
            val lowCont = object : kotlin.coroutines.Continuation<Any?> {
                override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
                override fun resumeWith(r: Result<Any?>) { lowRes = r.getOrThrow() }
            }
            val lowRet = IsolatedAndroidTestRuntime.invokeUnwrapping(
                fx.catalogDb, hydrateMethod, signedManifest, adminPubB64u, mapOf(1 to keyV1), 20L, lowSpaceFetcher, null, lowCont
            )
            val lowOutcome = if (lowRet === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) lowRes else lowRet
            assertTrue("Low cacheDir free space must abort chunk hydration", lowOutcome == null)
            assertEquals("Chunk fetcher must not run when StatFs reports insufficient cache space", 0, fetchedDuringLowSpace)
        } finally {
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, setAvailOverride, null)
        }

        // 2. Concurrent epoch race: mutate db_epoch_id to ep_race_C during Phase 1 chunk fetch!
        // Phase 2 must re-check db_epoch_id == existingEpoch atomically inside the transaction and abort.
        val racingFetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                fx.harness.dbEpochId = "ep_race_C"
                fx.harness.lastRevisionId = 99L
                fx.harness.catalogRows["m_epoch_c_winner"] = mapOf(
                    "media_id" to "m_epoch_c_winner",
                    "tmdb_id" to 909,
                    "media_type" to "movie",
                    "revision_id" to 99L,
                    "key_version" to 1
                )
                return chunk1Bytes
            }
        }
        var raceRes: Any? = null
        val raceCont = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { raceRes = r.getOrThrow() }
        }
        val raceRet = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, hydrateMethod, signedManifest, adminPubB64u, mapOf(1 to keyV1), 20L, racingFetcher, null, raceCont
        )
        val raceOutcome = if (raceRet === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) raceRes else raceRet
        assertTrue("Phase 2 MUST abort when db_epoch_id changed concurrently during Phase 1", raceOutcome == null)
        assertEquals("Concurrent winner epoch MUST remain intact", "ep_race_C", fx.getSyncMeta().dbEpochId)
        assertEquals("Concurrent winner revision MUST remain intact", 99L, fx.getSyncMeta().lastRevisionId)
        assertTrue("Concurrent winner catalog item MUST survive aborted Phase 2", fx.harness.catalogRows.containsKey("m_epoch_c_winner"))
        assertFalse("Aborted Phase 2 item MUST NOT be committed", fx.harness.catalogRows.containsKey("m_epoch_b_1"))
    }

    @Test
    fun nonEpochChunkSafetyAbortsOnConcurrentEpochSwitchAndAvoidsPartialCommits() {
        val keyV1 = deterministicKey32(0x81)
        val fx = newFixture(
            initialEpochId = "ep_same_A",
            initialLastRev = 10L,
            initialLastMediaId = "m_existing_10",
            initialSourcesRev = 0L,
            initialEtag = "W/\"tp1-ep_same_A-10\""
        )
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)
        fx.harness.catalogRows["m_existing_10"] = mapOf(
            "media_id" to "m_existing_10",
            "tmdb_id" to 10,
            "media_type" to "movie",
            "revision_id" to 10L,
            "key_version" to 1
        )

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val encryptV2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)

        val adminSeed = deterministicKey32(0x82)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 40L
        val r2Paths = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV1, snapRev)!!
        val chunkPrefix = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2Paths,
            IsolatedAndroidTestRuntime.findMethod(r2Paths.javaClass, "getChunkPrefix", 0)
        ) as String

        val chunk1Json = "[{\"media_id\":\"m_ne_1\",\"tmdb_id\":401,\"media_type\":\"movie\",\"revision_id\":40,\"key_version\":1,\"meta\":{\"title\":\"Chunk One\",\"year\":2026}}]"
        val chunk2Json = "[{\"media_id\":\"m_ne_2\",\"tmdb_id\":402,\"media_type\":\"movie\",\"revision_id\":40,\"key_version\":1,\"meta\":{\"title\":\"Chunk Two\",\"year\":2026}}]"
        val env1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, chunk1Json, keyV1, "v2|catalog_snapshot|part:1|1|$snapRev", 4096,
            ByteArray(16) { (it + 1).toByte() }, ByteArray(12) { (it + 2).toByte() }
        ) as String
        val env2 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, chunk2Json, keyV1, "v2|catalog_snapshot|part:2|1|$snapRev", 4096,
            ByteArray(16) { (it + 3).toByte() }, ByteArray(12) { (it + 4).toByte() }
        ) as String
        val chunk1Bytes = env1.toByteArray(Charsets.UTF_8)
        val chunk2Bytes = env2.toByteArray(Charsets.UTF_8)
        val sha1 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunk1Bytes)) as ByteArray
        ) as String
        val sha2 = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(chunk2Bytes)) as ByteArray
        ) as String

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", sha1, chunk1Bytes.size.toLong(), 1)
        val ch2 = chunkCtor.newInstance("tp-snap-0002.bin", sha2, chunk2Bytes.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val multiUnsigned = unsignedCtor.newInstance(
            1, snapRev, 1, chunkPrefix, "ep_same_A", 2, 1756000000000L, listOf(ch1, ch2)
        )
        val multiSigned = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, signManifest, multiUnsigned, adminSeed)!!

        val singleUnsigned = unsignedCtor.newInstance(
            1, snapRev, 1, chunkPrefix, "ep_same_A", 1, 1756000000000L, listOf(ch1)
        )
        val singleSigned = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, signManifest, singleUnsigned, adminSeed)!!

        val hydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithChunkFetcher",
            7
        )

        // 1. Multi-chunk !isEpochChange abort on chunk 2 -> ZERO partial rows from chunk 1 committed!
        val abortChunk2Fetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                val fn = IsolatedAndroidTestRuntime.invokeUnwrapping(
                    entry,
                    IsolatedAndroidTestRuntime.findMethod(entry.javaClass, "getFile", 0)
                ) as String
                return if (fn == "tp-snap-0001.bin") chunk1Bytes else null
            }
        }
        var abortRes: Any? = null
        val abortCont = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { abortRes = r.getOrThrow() }
        }
        val abortRet = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, hydrateMethod, multiSigned, adminPubB64u, mapOf(1 to keyV1), 10L, abortChunk2Fetcher, null, abortCont
        )
        val abortOutcome = if (abortRet === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) abortRes else abortRet
        assertTrue("Multi-chunk !isEpochChange abort must return null", abortOutcome == null)
        assertFalse("Chunk 1 row MUST NOT be partially committed when chunk 2 fails", fx.harness.catalogRows.containsKey("m_ne_1"))
        assertEquals("Cursor must stay at 10 on aborted multi-chunk snapshot", 10L, fx.getSyncMeta().lastRevisionId)

        // 2. Concurrent epoch switch during single-chunk !isEpochChange -> atomic transaction MUST abort!
        val racingSingleFetcher = object : kotlin.jvm.functions.Function3<String, Any, kotlin.coroutines.Continuation<ByteArray?>, Any?> {
            override fun invoke(prefix: String, entry: Any, cont: kotlin.coroutines.Continuation<ByteArray?>): Any? {
                fx.harness.dbEpochId = "ep_switched_B"
                fx.harness.lastRevisionId = 1L
                fx.harness.catalogRows.clear()
                fx.harness.catalogRows["m_epoch_b_only"] = mapOf(
                    "media_id" to "m_epoch_b_only",
                    "tmdb_id" to 900,
                    "media_type" to "movie",
                    "revision_id" to 1L,
                    "key_version" to 1
                )
                return chunk1Bytes
            }
        }
        var raceRes: Any? = null
        val raceCont = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { raceRes = r.getOrThrow() }
        }
        val raceRet = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, hydrateMethod, singleSigned, adminPubB64u, mapOf(1 to keyV1), 10L, racingSingleFetcher, null, raceCont
        )
        val raceOutcome = if (raceRet === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) raceRes else raceRet
        assertTrue("Single-chunk !isEpochChange MUST abort when db_epoch_id switches concurrently", raceOutcome == null)
        assertEquals("New epoch must remain intact", "ep_switched_B", fx.getSyncMeta().dbEpochId)
        assertEquals("New epoch revision must remain intact", 1L, fx.getSyncMeta().lastRevisionId)
        assertFalse("Old-epoch chunk row MUST NOT be mixed into new epoch DB", fx.harness.catalogRows.containsKey("m_ne_1"))
        assertTrue("New epoch row must survive", fx.harness.catalogRows.containsKey("m_epoch_b_only"))
    }

    @Test
    fun streamingFileDecryptJsonLimitsAndJsonNullSafety() {
        val keyV1 = deterministicKey32(0x91)
        val fx = newFixture(initialEpochId = "", initialLastRev = 0L)
        fx.saveLiveAppKeys(mapOf(1 to keyV1), currentKeyVersion = 1)

        val cryptoV2Inst = fx.cryptoV2Class.getDeclaredField("INSTANCE").get(null)
        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encodeBase64Url", 1)
        val decB64u = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "decodeBase64Url", 1)
        val sha256Fn = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "sha256", 1)
        val deriveR2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "deriveR2SnapshotPaths", 2)
        val encryptV2 = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "encryptGcmV2Envelope", 6)
        val signManifest = IsolatedAndroidTestRuntime.findMethod(fx.cryptoV2Class, "signR2SnapshotManifest", 2)

        // 1. Validate JSON element-count limits (oversized array > 1024 and oversized object > 256)
        val validateMethod = IsolatedAndroidTestRuntime.findMethodByTypes(
            fx.dbClass,
            "validateSnapshotChunkJsonStreaming",
            String::class.java
        )
        val okSmallJson = "[{\"media_id\":\"m_1\",\"meta\":{\"title\":\"Ok\"}}]"
        assertTrue(
            "Valid small snapshot JSON must pass streaming validation",
            IsolatedAndroidTestRuntime.invokeUnwrapping(fx.catalogDb, validateMethod, okSmallJson) as Boolean
        )
        val oversizedArr = "[{\"arr\":[" + (1..1030).joinToString(",") + "]}]"
        assertFalse(
            "Snapshot JSON array > 1024 elements must be rejected",
            IsolatedAndroidTestRuntime.invokeUnwrapping(fx.catalogDb, validateMethod, oversizedArr) as Boolean
        )
        val oversizedObj = "[{" + (1..260).joinToString(",") { "\"k$it\":1" } + "}]"
        assertFalse(
            "Snapshot JSON object > 256 fields must be rejected",
            IsolatedAndroidTestRuntime.invokeUnwrapping(fx.catalogDb, validateMethod, oversizedObj) as Boolean
        )

        // 2. Streaming file-backed hydration with raw binary 0x02 envelope AND JSONObject.NULL fields
        val adminSeed = deterministicKey32(0x92)
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val snapRev = 77L
        val r2Paths = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveR2, keyV1, snapRev)!!
        val chunkPrefix = IsolatedAndroidTestRuntime.invokeUnwrapping(
            r2Paths,
            IsolatedAndroidTestRuntime.findMethod(r2Paths.javaClass, "getChunkPrefix", 0)
        ) as String
        val jsonWithNulls =
            "[{\"media_id\":\"tv_777\",\"tmdb_id\":777,\"media_type\":\"tv\",\"revision_id\":77,\"key_version\":1," +
                "\"meta\":{\"title\":null,\"name\":\"Dark Serie\",\"original_title\":null,\"original_name\":\"Dark Orig\"," +
                "\"overview\":null,\"cast\":null,\"actors\":[\"Louis Hofmann\",null,{\"name\":\"Lisa Vicari\"}]," +
                "\"genres\":[null,\"Sci-Fi\",{\"name\":null,\"title\":\"Mystery\"}]," +
                "\"poster_path\":null,\"poster\":\"/dark_poster.jpg\",\"backdrop_path\":null,\"backdrop\":\"/dark_bg.jpg\"," +
                "\"release_date\":null,\"first_air_date\":\"2017-12-01\",\"vote_average\":null,\"rating\":8.7}}]"
        val envB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encryptV2, jsonWithNulls, keyV1, "v2|catalog_snapshot|part:1|1|$snapRev", 4096,
            ByteArray(16) { (it + 15).toByte() }, ByteArray(12) { (it + 25).toByte() }
        ) as String
        // Decode to raw binary 0x02 envelope bytes to test raw-binary streaming path too
        val rawBinaryChunk = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, decB64u, envB64u) as ByteArray
        val sha = IsolatedAndroidTestRuntime.invokeUnwrapping(
            cryptoV2Inst, encB64u,
            IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, sha256Fn, arrayOf(rawBinaryChunk)) as ByteArray
        ) as String

        val chunkEntryClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotChunkEntry")
        val chunkCtor = chunkEntryClass.constructors.first { it.parameterCount == 4 }
        val ch1 = chunkCtor.newInstance("tp-snap-0001.bin", sha, rawBinaryChunk.size.toLong(), 1)

        val unsignedClass = fx.cl.loadClass("com.teleport.app.TeleportCryptoV2\$R2SnapshotManifestUnsigned")
        val unsignedCtor = unsignedClass.constructors.first { it.parameterCount == 8 }
        val unsignedManifest = unsignedCtor.newInstance(
            1, snapRev, 1, chunkPrefix, "ep_null_test", 1, 1756000000000L, listOf(ch1)
        )
        val signedManifest = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, signManifest, unsignedManifest, adminSeed)!!

        val fileHydrateMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hydrateFromR2ManifestWithFileChunkFetcher",
            7
        )
        val fileFetcher = object : kotlin.jvm.functions.Function4<String, Any, File, kotlin.coroutines.Continuation<Boolean>, Any?> {
            override fun invoke(prefix: String, entry: Any, targetFile: File, cont: kotlin.coroutines.Continuation<Boolean>): Any? {
                targetFile.writeBytes(rawBinaryChunk)
                return true
            }
        }
        var resObj: Any? = null
        val cont = object : kotlin.coroutines.Continuation<Any?> {
            override val context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext
            override fun resumeWith(r: Result<Any?>) { resObj = r.getOrThrow() }
        }
        val ret = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, fileHydrateMethod, signedManifest, adminPubB64u, mapOf(1 to keyV1), 0L, fileFetcher, null, cont
        )
        val outcome = if (ret === kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) resObj else ret
        assertTrue("Streaming raw-binary file hydration must succeed", outcome != null)

        val row = fx.harness.catalogRows["tv_777"]
        assertTrue("Expected tv_777 row in catalogRows", row != null)
        assertEquals("Dark Serie", row!!["title"])
        assertEquals("Dark Orig", row["original_title"])
        assertEquals("", row["overview"])
        assertEquals("Louis Hofmann Lisa Vicari", row["cast_text"])
        assertEquals("Sci-Fi Mystery", row["genres_text"])
        assertEquals("/dark_poster.jpg", row["poster_path"])
        assertEquals("/dark_bg.jpg", row["backdrop_path"])
        assertEquals(2017, row["release_year"])
        assertEquals(8.7, row["rating"] as Double, 0.001)
    }

    @Test
    fun cumulativeStageStorageAndNtpClockJumpCleanupProtection() {
        val fx = newFixture(initialEpochId = "ep_storage_ntp")

        // 1. Cumulative multi-chunk stage budget + WAL/journal reserve for isEpochChange
        val computeReqMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "computeRequiredStageCacheBytes",
            3
        )
        val hasStorageMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "hasSufficientCacheStorageForChunk",
            3
        )
        val chunk12MiB = 12L * 1024L * 1024L
        val cumulative48MiB = 4L * chunk12MiB
        val requiredEpoch = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb,
            computeReqMethod,
            chunk12MiB,
            cumulative48MiB,
            true
        ) as Long
        // 48 MiB cumulative + 12 MiB working headroom + 32 MiB epoch WAL reserve = 92 MiB
        assertEquals(92L * 1024L * 1024L, requiredEpoch)

        val statFsClass = fx.cl.loadClass("android.os.StatFs")
        val setAvailOverride = IsolatedAndroidTestRuntime.findMethod(statFsClass, "setAvailableBytesOverride", 1)
        try {
            // 60 MiB is enough for a single 12 MiB chunk, but NOT for 4x12 MiB cumulative epoch stage + WAL reserve
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, setAvailOverride, 60L * 1024L * 1024L)
            val singleOk = IsolatedAndroidTestRuntime.invokeUnwrapping(
                fx.catalogDb, hasStorageMethod, chunk12MiB, chunk12MiB, false
            ) as Boolean
            val epochMultiOk = IsolatedAndroidTestRuntime.invokeUnwrapping(
                fx.catalogDb, hasStorageMethod, chunk12MiB, cumulative48MiB, true
            ) as Boolean
            assertTrue("60 MiB must suffice for a single 12 MiB non-epoch chunk", singleOk)
            assertFalse("60 MiB must be rejected when cumulative epoch stage + WAL reserve requires 92 MiB", epochMultiOk)
        } finally {
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, setAvailOverride, null)
        }

        // 2. NTP / boot-clock jump protection in cleanupOrphanedSnapshotStageDirs
        val cleanupMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.dbClass,
            "cleanupOrphanedSnapshotStageDirs",
            2
        )
        val syncedNowMs = 1_800_000_000_000L
        val graceMs = 30L * 60L * 1000L

        val bootClockDir = File(fakeContext.cacheDir, "tp_r2_stage_pre_ntp").apply { mkdirs() }
        bootClockDir.setLastModified(1_000_000L) // Pre-NTP 1970 boot clock timestamp

        val zeroMtimeDir = File(fakeContext.cacheDir, "tp_snap_stage_zero_mtime").apply { mkdirs() }
        zeroMtimeDir.setLastModified(0L)

        // 2a. When nowMs itself is pre-NTP (< 2020-01-01), cleanup MUST skip everything
        val removedPreNtpNow = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, cleanupMethod, 5_000_000L, graceMs
        ) as Int
        assertEquals("Pre-NTP nowMs must skip orphan cleanup completely", 0, removedPreNtpNow)
        assertTrue(bootClockDir.exists())
        assertTrue(zeroMtimeDir.exists())

        // 2b. After NTP jumps wall clock to 2027 (syncedNowMs), pre-NTP bootClockDir must be re-stamped & preserved,
        //     and zeroMtimeDir (lastModified() == 0L) must also be preserved!
        val removedOnJump = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, cleanupMethod, syncedNowMs, graceMs
        ) as Int
        assertEquals("NTP jump must NOT delete pre-NTP or zero-mtime stage dirs", 0, removedOnJump)
        assertTrue("Pre-NTP dir must survive NTP jump", bootClockDir.exists())
        assertTrue(
            "Pre-NTP dir must be re-stamped to syncedNowMs for a fresh grace window",
            bootClockDir.lastModified() >= syncedNowMs - 1000L
        )
        assertTrue("lastModified()==0L dir must be preserved", zeroMtimeDir.exists())

        // 2c. Once full grace window elapses AFTER re-stamping, bootClockDir IS cleanly removed
        val removedAfterGrace = IsolatedAndroidTestRuntime.invokeUnwrapping(
            fx.catalogDb, cleanupMethod, syncedNowMs + graceMs + 1_000L, graceMs
        ) as Int
        assertEquals("Re-stamped dir must be cleaned up after full grace window", 1, removedAfterGrace)
        assertFalse("Re-stamped dir should now be removed", bootClockDir.exists())
        assertTrue("lastModified()==0L dir must still be preserved", zeroMtimeDir.exists())
    }
}
