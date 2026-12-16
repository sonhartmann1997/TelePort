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
}
