package com.teleport.app

import android.content.SharedPreferences
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class TdLibFloodWaitAndUploadStagingTest {

    private class InMemorySharedPreferences : SharedPreferences {
        private val data = LinkedHashMap<String, Any?>()

        override fun getAll(): MutableMap<String, *> = LinkedHashMap(data)
        override fun getString(key: String?, defValue: String?): String? =
            (data[key] as? String) ?: defValue

        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            (data[key] as? MutableSet<String>) ?: defValues

        override fun getInt(key: String?, defValue: Int): Int = (data[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (data[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (data[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            (data[key] as? Boolean) ?: defValue

        override fun contains(key: String?): Boolean = data.containsKey(key)

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pending = LinkedHashMap<String, Any?>()
            private val removals = LinkedHashSet<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }

            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = values?.toMutableSet()
                }
            }

            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }

            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }

            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }

            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }

            override fun remove(key: String?): SharedPreferences.Editor = apply {
                if (key != null) {
                    pending.remove(key)
                    removals.add(key)
                }
            }

            override fun clear(): SharedPreferences.Editor = apply {
                clearAll = true
                pending.clear()
                removals.clear()
            }

            override fun commit(): Boolean {
                apply()
                return true
            }

            override fun apply() {
                if (clearAll) data.clear()
                for (k in removals) data.remove(k)
                for ((k, v) in pending) {
                    if (v == null) data.remove(k) else data[k] = v
                }
            }
        }

        override fun registerOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?
        ) {}

        override fun unregisterOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?
        ) {}
    }

    @Test
    fun persistFloodWaits_doesNotPromoteMethodSpecificCooldownToGlobalAfterRestart() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val managerClass = loader.loadClass("com.teleport.app.TdLibManager")
        val companion = IsolatedAndroidTestRuntime.getCompanion(managerClass)
        val persistMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "persistFloodWaitMapToPrefs",
            3
        )
        val loadMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "loadPersistedFloodWaitMapFromPrefs",
            3
        )
        val remainingMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "computeRemainingFloodWaitMs",
            3
        )

        val prefs = InMemorySharedPreferences()
        val now = 1_750_000_000_000L
        val methodMap = ConcurrentHashMap<String, Long>().apply {
            put("sendMessage", now + 120_000L)
        }

        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, persistMethod, prefs, methodMap, now)

        assertFalse(prefs.contains(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS))
        assertEquals(0L, prefs.getLong(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS, 0L))

        val reloaded = ConcurrentHashMap<String, Long>()
        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, loadMethod, prefs, reloaded, now + 1_000L)

        val setParamsWait = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            remainingMethod,
            reloaded,
            "setTdlibParameters",
            now + 1_000L
        ) as Long
        val sendMsgWait = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            remainingMethod,
            reloaded,
            "sendMessage",
            now + 1_000L
        ) as Long

        assertEquals(0L, setParamsWait)
        assertEquals(119_000L, sendMsgWait)
    }

    @Test
    fun persistFloodWaits_persistsOnlyExplicitGlobalEntryAndClearsWhenExpired() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val managerClass = loader.loadClass("com.teleport.app.TdLibManager")
        val companion = IsolatedAndroidTestRuntime.getCompanion(managerClass)
        val persistMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "persistFloodWaitMapToPrefs",
            3
        )
        val loadMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "loadPersistedFloodWaitMapFromPrefs",
            3
        )
        val remainingMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "computeRemainingFloodWaitMs",
            3
        )

        val prefs = InMemorySharedPreferences()
        val now = 1_750_000_000_000L
        val floodMap = ConcurrentHashMap<String, Long>().apply {
            put(TdLibManager.GLOBAL_FLOOD_WAIT_KEY, now + 15_000L)
            put("sendMessage", now + 120_000L)
        }

        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, persistMethod, prefs, floodMap, now)

        assertEquals(now + 15_000L, prefs.getLong(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS, 0L))

        val reloadedActive = ConcurrentHashMap<String, Long>()
        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, loadMethod, prefs, reloadedActive, now + 5_000L)
        assertEquals(
            10_000L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloadedActive,
                "setTdlibParameters",
                now + 5_000L
            )
        )
        assertEquals(
            115_000L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloadedActive,
                "sendMessage",
                now + 5_000L
            )
        )

        // Once the explicit global cooldown has expired, persisting removes PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            persistMethod,
            prefs,
            reloadedActive,
            now + 20_000L
        )
        assertFalse(prefs.contains(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS))

        val reloadedAfterExpiry = ConcurrentHashMap<String, Long>()
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            loadMethod,
            prefs,
            reloadedAfterExpiry,
            now + 20_000L
        )
        assertEquals(
            0L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloadedAfterExpiry,
                "setTdlibParameters",
                now + 20_000L
            )
        )
        assertEquals(
            100_000L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloadedAfterExpiry,
                "sendMessage",
                now + 20_000L
            )
        )
    }

    @Test
    fun loadPersistedFloodWaits_ignoresLegacyPollutedGlobalPrefWhenJsonLacksGlobalKey() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val managerClass = loader.loadClass("com.teleport.app.TdLibManager")
        val companion = IsolatedAndroidTestRuntime.getCompanion(managerClass)
        val loadMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "loadPersistedFloodWaitMapFromPrefs",
            3
        )
        val remainingMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "computeRemainingFloodWaitMs",
            3
        )

        val now = 1_750_000_000_000L
        val prefs = InMemorySharedPreferences()
        prefs.edit()
            .putLong(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS, now + 90_000L)
            .putString(TdLibManager.PREF_FLOOD_WAIT_MAP_JSON, """{"sendMessage":${now + 90_000L}}""")
            .apply()

        val reloaded = ConcurrentHashMap<String, Long>()
        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, loadMethod, prefs, reloaded, now + 1_000L)

        assertEquals(
            0L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloaded,
                "setTdlibParameters",
                now + 1_000L
            )
        )
        assertEquals(
            89_000L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                companion,
                remainingMethod,
                reloaded,
                "sendMessage",
                now + 1_000L
            )
        )
    }

    @Test
    fun stagingDirectoryIsolation_preventsParallelJobsFromDeletingEachOthersBinFiles() {
        val tempRoot = IsolatedAndroidTestRuntime.createTempDir("tp_staging_isolation")
        try {
            val stagingRoot = File(tempRoot, "upload_staging")
            val jobADir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_alpha")
            val jobBDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_beta")
            val traversalDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "../evil/job")

            assertTrue(jobADir.isDirectory)
            assertTrue(jobBDir.isDirectory)
            assertFalse(jobADir.canonicalPath == jobBDir.canonicalPath)
            assertEquals(stagingRoot.canonicalFile, jobADir.parentFile)
            assertEquals(stagingRoot.canonicalFile, jobBDir.parentFile)
            assertEquals(stagingRoot.canonicalFile, traversalDir.parentFile)

            val jobAActiveBin = File(jobADir, "tp_0001.bin").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
            val jobBOrphanBin = File(jobBDir, "tp_0002.bin").apply { writeBytes(byteArrayOf(5, 6, 7, 8)) }

            val deletedInJobB = TdLibSinglePassUploader.sweepOrphanStagingFilesInDirectory(
                targetDir = jobBDir,
                isActivePath = { false }
            )

            assertEquals(1, deletedInJobB)
            assertFalse(jobBOrphanBin.exists())
            assertTrue("Parallel job A's staging .bin must never be deleted by job B", jobAActiveBin.exists())
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempRoot)
        }
    }

    @Test
    fun sweepOrphanStagingFilesInDirectory_skipsActiveStagingPathsAndNonBinFiles() {
        val tempRoot = IsolatedAndroidTestRuntime.createTempDir("tp_staging_active_guard")
        try {
            val jobDir = TdLibSinglePassUploader.resolveJobStagingDirectory(
                File(tempRoot, "upload_staging"),
                "job_same"
            )
            val activeBin = File(jobDir, "tp_active.bin").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            val orphanBin = File(jobDir, "tp_orphan.bin").apply { writeBytes(byteArrayOf(4, 5, 6)) }
            val nonBinFile = File(jobDir, "marker.tmp").apply { writeText("keep") }

            val activePaths = setOf(activeBin.absolutePath)
            val unregistered = ArrayList<File>()

            val deleted = TdLibSinglePassUploader.sweepOrphanStagingFilesInDirectory(
                targetDir = jobDir,
                isActivePath = { f -> f.absolutePath in activePaths },
                onUnregister = { f -> unregistered.add(f) }
            )

            assertEquals(1, deleted)
            assertTrue(activeBin.exists())
            assertFalse(orphanBin.exists())
            assertTrue(nonBinFile.exists())
            assertEquals(listOf(orphanBin), unregistered)
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempRoot)
        }
    }

    @Test
    fun isDatabaseBrokenError_rejectsTransientLockAndDiskFullErrorsAndAcceptsRealCorruption() {
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "Database is locked"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "SQLITE_BUSY: database is locked"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "database or disk is full"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "Failed to write binlog: ENOSPC no space left on device"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "Internal database timeout"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "Temporary database error"))
        assertFalse(TdLibManager.isDatabaseBrokenError(500, "Failed to open binlog: permission denied"))

        assertTrue(TdLibManager.isDatabaseBrokenError(500, "DATABASE_BROKEN"))
        assertTrue(TdLibManager.isDatabaseBrokenError(500, "SQLITE_CORRUPT: database disk image is malformed"))
        assertTrue(TdLibManager.isDatabaseBrokenError(500, "Binlog is corrupted"))
        assertTrue(TdLibManager.isDatabaseBrokenError(500, "Binlog broken during recovery"))
        assertTrue(TdLibManager.isDatabaseBrokenError(500, "file is encrypted or is not a database"))
    }

    @Test
    fun globalErrorFloodWait_doesNotLockGlobalKeyOrUnrelatedMethods() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val managerClass = loader.loadClass("com.teleport.app.TdLibManager")
        val companion = IsolatedAndroidTestRuntime.getCompanion(managerClass)
        val resolveKeyMethod = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "resolveGlobalErrorFloodWaitKey", 1)
        val recordMethod = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "recordFloodWaitIntoMap", 5)
        val persistMethod = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "persistFloodWaitMapToPrefs", 3)
        val remainingMethod = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "computeRemainingFloodWaitMs", 3)

        val now = 1_750_000_000_000L
        val floodMap = ConcurrentHashMap<String, Long>()
        val prefs = InMemorySharedPreferences()

        val genericKey = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            resolveKeyMethod,
            "Too Many Requests: retry after 600"
        ) as String
        assertFalse("Unsolicited 429 must never map to global key", genericKey == TdLibManager.GLOBAL_FLOOD_WAIT_KEY)
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            recordMethod,
            floodMap,
            genericKey,
            429,
            "Too Many Requests: retry after 600",
            now
        )

        val sendMsgKey = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            resolveKeyMethod,
            "Too Many Requests: retry after 120 (sendMessage)"
        ) as String
        assertEquals("sendMessage", sendMsgKey)
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            recordMethod,
            floodMap,
            sendMsgKey,
            429,
            "Too Many Requests: retry after 120 (sendMessage)",
            now
        )

        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, persistMethod, prefs, floodMap, now)
        assertFalse(
            "Global flood-wait pref must not be polluted by unsolicited 429s",
            prefs.contains(TdLibManager.PREF_GLOBAL_FLOOD_WAIT_UNTIL_MS)
        )
        assertEquals(
            0L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(companion, remainingMethod, floodMap, "setTdlibParameters", now + 1_000L)
        )
        assertEquals(
            0L,
            IsolatedAndroidTestRuntime.invokeUnwrapping(companion, remainingMethod, floodMap, "DownloadFile", now + 1_000L)
        )
        val sendMsgRemaining = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            remainingMethod,
            floodMap,
            "sendMessage",
            now + 1_000L
        ) as Long
        assertTrue(sendMsgRemaining > 100_000L)
    }

    @Test
    fun startupJanitor_deletesOnlyOrphanUploadStagingDirsOlderThan24hAndPreservesActiveAndCheckpointed() {
        val tempRoot = IsolatedAndroidTestRuntime.createTempDir("tp_janitor_staging")
        try {
            val stagingRoot = File(tempRoot, "upload_staging").apply { mkdirs() }
            val checkpointDir = File(tempRoot, "upload_checkpoints_v1").apply { mkdirs() }
            val now = 1_760_000_000_000L
            val oldTime = now - (25L * 60L * 60L * 1000L)
            val recentTime = now - (2L * 60L * 60L * 1000L)

            // 1. Orphan older than 24h -> must be deleted
            val orphanOldDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_orphan_old")
            val orphanOldBin = File(orphanOldDir, "tp_old.bin").apply {
                writeBytes(byteArrayOf(1, 2, 3))
                setLastModified(oldTime)
            }
            orphanOldDir.setLastModified(oldTime)

            // 2. Orphan newer than 24h -> must be preserved
            val orphanRecentDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_orphan_recent")
            val orphanRecentBin = File(orphanRecentDir, "tp_recent.bin").apply {
                writeBytes(byteArrayOf(4, 5, 6))
                setLastModified(recentTime)
            }
            orphanRecentDir.setLastModified(recentTime)

            // 3. Checkpointed dir older than 24h -> must be preserved
            val checkpointedDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_with_cp")
            val checkpointedBin = File(checkpointedDir, "tp_cp.bin").apply {
                writeBytes(byteArrayOf(7, 8, 9))
                setLastModified(oldTime)
            }
            checkpointedDir.setLastModified(oldTime)
            File(checkpointDir, "cp_job_with_cp.enc").writeBytes(byteArrayOf(0x01, 0x02))

            // 4. Active dir older than 24h without checkpoint -> must be preserved
            val activeDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_active")
            val activeBin = File(activeDir, "tp_active.bin").apply {
                writeBytes(byteArrayOf(10, 11, 12))
                setLastModified(oldTime)
            }
            activeDir.setLastModified(oldTime)

            val deleted = TdLibManager.sweepOrphanUploadStagingDirectories(
                stagingRoot = stagingRoot,
                checkpointDir = checkpointDir,
                nowMs = now,
                isActivePath = { f -> f.canonicalPath == activeBin.canonicalPath }
            )

            assertEquals(1, deleted)
            assertFalse("Orphaned staging dir older than 24h must be deleted", orphanOldDir.exists())
            assertFalse(orphanOldBin.exists())
            assertTrue("Recent orphan dir (<24h) must be spared", orphanRecentBin.exists())
            assertTrue("Checkpointed staging dir must be spared", checkpointedBin.exists())
            assertTrue("Active staging dir must be spared", activeBin.exists())
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempRoot)
        }
    }

    @Test
    fun deleteCheckpointFilesAndStaging_removesCheckpointAndJobStagingDirectory() {
        val tempRoot = IsolatedAndroidTestRuntime.createTempDir("tp_delete_cp_staging")
        try {
            val checkpointDir = File(tempRoot, "upload_checkpoints_v1").apply { mkdirs() }
            val stagingRoot = File(tempRoot, "upload_staging").apply { mkdirs() }

            val cpFile = File(checkpointDir, "cp_job_cleanup.enc").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            val cpTmp = File(checkpointDir, "cp_job_cleanup.enc.tmp").apply { writeBytes(byteArrayOf(4, 5)) }
            val jobStagingDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_cleanup")
            val jobStagingBin = File(jobStagingDir, "tp_chunk.bin").apply { writeBytes(byteArrayOf(9, 8, 7)) }

            val siblingStagingDir = TdLibSinglePassUploader.resolveJobStagingDirectory(stagingRoot, "job_sibling")
            val siblingBin = File(siblingStagingDir, "tp_keep.bin").apply { writeBytes(byteArrayOf(6, 5, 4)) }

            val unregistered = ArrayList<File>()
            TdLibSinglePassUploader.deleteCheckpointFilesAndStaging(
                checkpointDir = checkpointDir,
                stagingRoot = stagingRoot,
                jobId = "job_cleanup",
                isActivePath = { false },
                onUnregister = { f -> unregistered.add(f) }
            )

            assertFalse(cpFile.exists())
            assertFalse(cpTmp.exists())
            assertFalse(jobStagingBin.exists())
            assertFalse("deleteCheckpoint must remove upload_staging/<jobId>/", jobStagingDir.exists())
            assertTrue("Sibling job staging directory must stay untouched", siblingBin.exists())
            assertTrue(unregistered.isNotEmpty())
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempRoot)
        }
    }

    @Test
    fun uploadWorker_clockNotSyncedRetryIsCappedAtMaxAttempts() {
        assertEquals(
            androidx.work.ListenableWorker.Result.retry(),
            TdLibUploadWorker.resolveClockNotSyncedResult(0)
        )
        assertEquals(
            androidx.work.ListenableWorker.Result.retry(),
            TdLibUploadWorker.resolveClockNotSyncedResult(TdLibUploadWorker.MAX_CLOCK_SYNC_RETRY_ATTEMPTS - 1)
        )
        val capped = TdLibUploadWorker.resolveClockNotSyncedResult(
            TdLibUploadWorker.MAX_CLOCK_SYNC_RETRY_ATTEMPTS,
            "Clock unsynced"
        )
        val expectedFailure = androidx.work.ListenableWorker.Result.failure(
            androidx.work.Data.Builder().putString("error", "Clock unsynced").build()
        )
        assertEquals(
            "ClockNotSyncedException must stop retrying once runAttemptCount reaches cap",
            expectedFailure,
            capped
        )
    }

    @Test
    fun handoverCloseGuard_preservesLockAndClientOnTimeoutAndReleasesOnlyOnConfirmedClose() = runBlocking {
        // 1. Timeout path: tdClient & handoverFileLock MUST remain held (onConfirmedClosed NOT called)
        val neverClosed = CompletableDeferred<Unit>()
        val sendCloseInvoked = AtomicBoolean(false)
        val releasedOnTimeout = AtomicBoolean(false)

        val closedOnTimeout = TdLibManager.awaitClientCloseWithLockGuard(
            timeoutMs = 80L,
            sendClose = { sendCloseInvoked.set(true) },
            awaitClosed = { neverClosed.await() },
            onConfirmedClosed = { releasedOnTimeout.set(true) }
        )

        assertTrue("sendClose must have been called before awaiting close", sendCloseInvoked.get())
        assertFalse("Handover close guard MUST return false on timeout", closedOnTimeout)
        assertFalse(
            "onConfirmedClosed (lock/client release or DB wipe) MUST NOT run when AuthorizationStateClosed times out",
            releasedOnTimeout.get()
        )

        // 2. Confirmed close path: lock/client release runs once AuthorizationStateClosed arrives in time
        val timelyClosed = CompletableDeferred<Unit>()
        val releasedOnSuccess = AtomicBoolean(false)

        val closedInTime = TdLibManager.awaitClientCloseWithLockGuard(
            timeoutMs = 1_500L,
            sendClose = {
                launch {
                    delay(20L)
                    timelyClosed.complete(Unit)
                }
            },
            awaitClosed = { timelyClosed.await() },
            onConfirmedClosed = { releasedOnSuccess.set(true) }
        )

        assertTrue("Handover close guard must return true when closed before timeout", closedInTime)
        assertTrue("onConfirmedClosed must execute once TDLib confirms AuthorizationStateClosed", releasedOnSuccess.get())

        // 3. sendClose throws (e.g. already closing), yet AuthorizationStateClosed still completes -> releases cleanly
        val alreadyClosingDeferred = CompletableDeferred<Unit>()
        alreadyClosingDeferred.complete(Unit)
        val releasedAfterSendError = AtomicBoolean(false)

        val closedAfterSendError = TdLibManager.awaitClientCloseWithLockGuard(
            timeoutMs = 500L,
            sendClose = { throw IllegalStateException("Client already closing") },
            awaitClosed = { alreadyClosingDeferred.await() },
            onConfirmedClosed = { releasedAfterSendError.set(true) }
        )

        assertTrue(closedAfterSendError)
        assertTrue(releasedAfterSendError.get())
    }

    @Test
    fun fileStateLruEviction_capsAt512EntriesAndProtectsActiveRingBufferAndListeners() {
        val map = ConcurrentHashMap<Int, String>()
        val order = LinkedHashSet<Int>()
        val lruLock = Any()
        val protectedIds = setOf(1, 2, 10)

        assertEquals(512, TdLibManager.FILE_STATE_MAX_ENTRIES)

        // Fill up to capacity (1..512)
        for (id in 1..TdLibManager.FILE_STATE_MAX_ENTRIES) {
            TdLibManager.putBoundedLruEntry(
                map = map,
                order = order,
                lruLock = lruLock,
                fileId = id,
                value = "file_$id",
                maxEntries = TdLibManager.FILE_STATE_MAX_ENTRIES,
                protectedFileIdsProvider = { protectedIds }
            )
        }
        assertEquals(512, map.size)
        assertEquals(512, order.size)

        // Refresh unprotected fileId=3 so it moves to MRU and survives subsequent evictions
        TdLibManager.putBoundedLruEntry(
            map = map,
            order = order,
            lruLock = lruLock,
            fileId = 3,
            value = "file_3_refreshed",
            maxEntries = TdLibManager.FILE_STATE_MAX_ENTRIES,
            protectedFileIdsProvider = { protectedIds }
        )

        // Insert 88 more entries (513..600) to force 88 LRU evictions
        for (id in 513..600) {
            TdLibManager.putBoundedLruEntry(
                map = map,
                order = order,
                lruLock = lruLock,
                fileId = id,
                value = "file_$id",
                maxEntries = TdLibManager.FILE_STATE_MAX_ENTRIES,
                protectedFileIdsProvider = { protectedIds }
            )
        }

        assertEquals(TdLibManager.FILE_STATE_MAX_ENTRIES, map.size)
        assertEquals(TdLibManager.FILE_STATE_MAX_ENTRIES, order.size)

        // Active ring-buffer & download-listener file IDs MUST never be evicted
        for (protectedId in protectedIds) {
            assertTrue("Protected fileId=$protectedId must not be evicted", map.containsKey(protectedId))
            assertTrue("Protected fileId=$protectedId must stay in LRU order", order.contains(protectedId))
        }

        // Refreshed MRU entry must survive
        assertEquals("file_3_refreshed", map[3])

        // Oldest unprotected entries (4..9, 11..90) must have been evicted
        assertFalse("Oldest unprotected fileId=4 must be evicted", map.containsKey(4))
        assertFalse("Oldest unprotected fileId=9 must be evicted", map.containsKey(9))
        assertFalse("Oldest unprotected fileId=11 must be evicted", map.containsKey(11))

        // Most recent entries must be retained
        assertEquals("file_513", map[513])
        assertEquals("file_600", map[600])
    }
}
