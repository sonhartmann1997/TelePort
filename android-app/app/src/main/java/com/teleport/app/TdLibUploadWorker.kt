package com.teleport.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Teleport V1 – Schritt 3.6:
 * Fire OS 6/7 (API 25/28) through Android 14/15 (`targetSdk 35`) Safe Foreground-Service Upload Worker
 * & Android-15 `onTimeout`-Safe Foreground Service Wrapper.
 *
 * Implements:
 * 1. `ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC` passed to `ForegroundInfo` strictly behind
 *    `if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)` (never crashes on Fire OS 6 / 7!).
 * 2. Clean handling of Android 15 (`API 35`) `dataSync` Foreground Service timeout (`onTimeout(startId, fgsType)`
 *    and WorkManager cancellation) — releases WakeLock/WifiLock cleanly, keeps encrypted resume checkpoint
 *    in `context.noBackupFilesDir`, and schedules seamless continuation.
 * 3. `PARTIAL_WAKE_LOCK` + `WifiLock(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF)`.
 * 4. Default Wi-Fi requirement (`NetworkType.UNMETERED`, switchable to `NetworkType.CONNECTED`)
 *    and live adjustable Upload-Bremse (`KB/s` token-bucket rate limiter).
 */
class TdLibUploadWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    companion object {
        const val NOTIFICATION_CHANNEL_ID = "teleport_v1_tdlib_upload_channel"
        const val NOTIFICATION_ID_BASE = 41020

        private const val PREFS_NAME = "teleport_v1_upload_worker_prefs"
        private const val PREF_REQUIRE_UNMETERED_WIFI = "require_unmetered_wifi_default_true"
        private const val PREF_UPLOAD_RATE_LIMIT_KBPS = "upload_rate_limit_kbps"
        internal const val MAX_CLOCK_SYNC_RETRY_ATTEMPTS = 8

        internal fun resolveClockNotSyncedResult(
            runAttemptCount: Int,
            errorMessage: String? = null
        ): ListenableWorker.Result {
            return if (runAttemptCount < MAX_CLOCK_SYNC_RETRY_ATTEMPTS) {
                ListenableWorker.Result.retry()
            } else {
                ListenableWorker.Result.failure(
                    Data.Builder()
                        .putString(
                            "error",
                            errorMessage ?: "Geräteuhr nach mehreren Versuchen nicht synchronisiert (NTP-Zeit fehlt)."
                        )
                        .build()
                )
            }
        }

        const val KEY_JOB_ID = "job_id"
        const val KEY_SOURCE_MODE = "source_mode"
        const val KEY_SAF_URI = "saf_uri"
        const val INPUT_TARGET_CHANNEL_ID = "target_channel_id"
        const val KEY_MEDIA_ID = "media_id"
        const val KEY_TMDB_ID = "tmdb_id"
        const val KEY_MEDIA_TYPE = "media_type"
        const val KEY_SEASON = "season"
        const val KEY_EPISODE = "episode"
        const val KEY_ORIG_MIME_TYPE = "orig_mime_type"
        const val KEY_RESOLUTION = "resolution"
        const val KEY_HDR = "hdr"
        const val KEY_CODEC = "codec"
        const val KEY_LANGUAGES_JSON = "languages_json"
        const val KEY_ZONE = "zone"
        const val KEY_ACCOUNT_SLOT = "account_slot"
        const val KEY_DC_ID = "dc_id"
        const val KEY_TARGET_REPLICAS = "target_replicas"
        const val INPUT_CATALOG_META_JSON = "catalog_meta_json"
        const val INPUT_EXISTING_SOURCES_JSON = "existing_sources_json"
        const val INPUT_LEGACY_SOURCE_ID = "legacy_source_id"
        const val INPUT_LEGACY_CHUNKS_JSON = "legacy_chunks_json"
        const val INPUT_LEGACY_TOTAL_SIZE = "legacy_total_size"
        const val KEY_MAX_RATE_KBPS = "max_rate_kbps"
        const val INPUT_CLIENT_BASE_REVISION_ID = "client_base_revision_id"

        internal val sharedRateLimiter = TdLibSinglePassUploader.TokenBucketRateLimiter(0)

        private val activeUploadCount = AtomicInteger(0)
        private val _liveProgressFlow = MutableStateFlow<TdLibSinglePassUploader.UploadProgressStatus?>(null)
        val liveProgressFlow: StateFlow<TdLibSinglePassUploader.UploadProgressStatus?> = _liveProgressFlow.asStateFlow()

        fun isUploadActive(): Boolean = activeUploadCount.get() > 0

        internal fun markUploadStarted() {
            activeUploadCount.incrementAndGet()
        }

        internal fun markUploadFinished() {
            val remaining = activeUploadCount.decrementAndGet()
            if (remaining <= 0) {
                activeUploadCount.compareAndSet(remaining, 0)
                _liveProgressFlow.value = null
            }
        }

        internal fun publishLiveProgress(status: TdLibSinglePassUploader.UploadProgressStatus?) {
            _liveProgressFlow.value = status
        }

        fun isWifiOnlyRequired(context: Context): Boolean {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getBoolean(PREF_REQUIRE_UNMETERED_WIFI, true)
        }

        fun setWifiOnlyRequired(context: Context, requireUnmeteredWifi: Boolean) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(PREF_REQUIRE_UNMETERED_WIFI, requireUnmeteredWifi).apply()
        }

        fun getUploadRateLimitKbps(context: Context): Int {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getInt(PREF_UPLOAD_RATE_LIMIT_KBPS, 0).coerceAtLeast(0)
        }

        /**
         * Updates the live KB/s Token-Bucket upload rate limiter ("Upload-Bremse") immediately
         * even while a 200-MB part is currently streaming.
         */
        fun setUploadRateLimitKbps(context: Context, rateKbps: Int) {
            val clean = rateKbps.coerceAtLeast(0)
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putInt(PREF_UPLOAD_RATE_LIMIT_KBPS, clean).apply()
            sharedRateLimiter.setRateLimitKbps(clean)
        }

        /**
         * Enqueues a single-pass TDLib upload (Mode A SAF or Mode B Telegram->Telegram Crypted-Mirror)
         * via WorkManager with default `NetworkType.UNMETERED` (switchable to `NetworkType.CONNECTED`).
         *
         * Security & 10-KB Data Safety:
         * Persists the AndroidKeyStore-encrypted checkpoint inside `context.noBackupFilesDir` BEFORE
         * scheduling WorkManager and passes ONLY `KEY_JOB_ID` in WorkManager `Data` (never plaintext
         * `catalogMetaPlainJson`, `existingSourcesArrayPlainJson`, `legacyChunksArr`, or `stream_key`/`stream_iv`).
         */
        fun enqueueUploadJob(
            context: Context,
            spec: TdLibSinglePassUploader.UploadJobSpec,
            requireUnmeteredWifiOverride: Boolean? = null
        ): String {
            val appCtx = context.applicationContext
            val wifiOnly = requireUnmeteredWifiOverride ?: isWifiOnlyRequired(appCtx)
            val effectiveRateKbps = if (spec.maxRateKbps > 0) {
                spec.maxRateKbps
            } else {
                getUploadRateLimitKbps(appCtx)
            }
            sharedRateLimiter.setRateLimitKbps(effectiveRateKbps)

            // Persist all job metadata & keys inside the AndroidKeyStore-encrypted checkpoint in noBackupFilesDir first
            val uploader = TdLibSinglePassUploader(appCtx)
            val persistedCheckpoint = uploader.prepareAndSaveInitialCheckpoint(
                spec.copy(maxRateKbps = effectiveRateKbps)
            )

            enqueueExistingCheckpointJob(
                context = appCtx,
                jobId = persistedCheckpoint.jobId,
                requireUnmeteredWifiOverride = wifiOnly
            )
            return persistedCheckpoint.jobId
        }

        /**
         * Lightweight continuation helper for already-persisted encrypted checkpoints (e.g. from Android 15
         * `Service.onTimeout()` on the Main Thread): enqueues WorkManager strictly with `KEY_JOB_ID` without
         * performing SAF disk I/O or AndroidKeyStore operations on the caller thread.
         */
        fun enqueueExistingCheckpointJob(
            context: Context,
            jobId: String,
            requireUnmeteredWifiOverride: Boolean? = null
        ) {
            val cleanJobId = jobId.trim()
            if (cleanJobId.isEmpty()) return
            val appCtx = context.applicationContext
            val wifiOnly = requireUnmeteredWifiOverride ?: isWifiOnlyRequired(appCtx)

            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .build()

            val inputData = Data.Builder()
                .putString(KEY_JOB_ID, cleanJobId)
                .build()

            val workRequest = OneTimeWorkRequestBuilder<TdLibUploadWorker>()
                .setConstraints(constraints)
                .setInputData(inputData)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .addTag("tdlib_upload_$cleanJobId")
                .addTag("tp_tdlib_upload")
                .build()

            WorkManager.getInstance(appCtx).enqueueUniqueWork(
                "teleport_v1_upload_$cleanJobId",
                ExistingWorkPolicy.REPLACE,
                workRequest
            )
        }

        /**
         * Builds a Fire OS 6/7 (API 25/28) and Android 14/15 (`API 34/35`) compatible `ForegroundInfo`.
         * Strictly passes `ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC` ONLY behind
         * `if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)`.
         */
        fun buildApiSafeForegroundInfo(
            context: Context,
            notificationId: Int,
            title: String,
            statusText: String,
            progressPercent: Int
        ): ForegroundInfo {
            ensureNotificationChannel(context)
            val notification = buildUploadNotification(
                context = context,
                title = title,
                statusText = statusText,
                progressPercent = progressPercent
            )
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ForegroundInfo(
                    notificationId,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                ForegroundInfo(notificationId, notification)
            }
        }

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (nm.getNotificationChannel(NOTIFICATION_CHANNEL_ID) == null) {
                    val channel = NotificationChannel(
                        NOTIFICATION_CHANNEL_ID,
                        "TelePort TDLib Upload & Crypted-Mirror",
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Hintergrund-Verschlüsselung (200-MB AES-256-CTR) und TDLib-Kanal-Upload"
                        setShowBadge(false)
                    }
                    nm.createNotificationChannel(channel)
                }
            }
        }

        fun buildUploadNotification(
            context: Context,
            title: String,
            statusText: String,
            progressPercent: Int
        ): Notification {
            return NotificationCompat.Builder(context, NOTIFICATION_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_upload)
                .setContentTitle(title)
                .setContentText(statusText)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(100, progressPercent.coerceIn(0, 100), progressPercent <= 0)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build()
        }

        fun postVaultUnlockRequiredNotification(
            context: Context,
            jobId: String,
            mediaId: String
        ) {
            try {
                ensureNotificationChannel(context)
                val notifId = NOTIFICATION_ID_BASE + 0x1000 + (jobId.hashCode() and 0x0FFF)
                val message = "Alle Telegram-Parts hochgeladen – bitte Admin-Tresor entsperren für Katalog-Commit"
                val notification = NotificationCompat.Builder(context, NOTIFICATION_CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.stat_sys_upload_done)
                    .setContentTitle("TelePort Upload bereit zum Commit ($mediaId)")
                    .setContentText(message)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .build()
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.notify(notifId, notification)
            } catch (_e: SecurityException) {
                // Android 13+ POST_NOTIFICATIONS not granted
            } catch (_e: Exception) {
            }
        }

        /**
         * Acquires `PowerManager.PARTIAL_WAKE_LOCK` and version-appropriate `WifiManager.WifiLock`:
         * `if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF`.
         */
        @Suppress("DEPRECATION")
        fun acquireUploadWakeAndWifiLocks(context: Context, tagSuffix: String): Pair<PowerManager.WakeLock?, WifiManager.WifiLock?> {
            val appCtx = context.applicationContext
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val wm = appCtx.getSystemService(Context.WIFI_SERVICE) as? WifiManager

            val wakeLock = try {
                pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TelePort:TdLibUploadWake:$tagSuffix")?.apply {
                    setReferenceCounted(false)
                    acquire(4 * 60 * 60 * 1000L) // 4h safety cap
                }
            } catch (_e: Exception) {
                null
            }

            val wifiMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }

            val wifiLock = try {
                wm?.createWifiLock(wifiMode, "TelePort:TdLibUploadWifi:$tagSuffix")?.apply {
                    setReferenceCounted(false)
                    acquire()
                }
            } catch (_e: Exception) {
                null
            }

            return Pair(wakeLock, wifiLock)
        }

        fun releaseWakeAndWifiLocks(
            wakeLock: PowerManager.WakeLock?,
            wifiLock: WifiManager.WifiLock?
        ) {
            try {
                if (wifiLock?.isHeld == true) {
                    wifiLock.release()
                }
            } catch (_e: Exception) {
            }
            try {
                if (wakeLock?.isHeld == true) {
                    wakeLock.release()
                }
            } catch (_e: Exception) {
            }
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        val jobId = inputData.getString(KEY_JOB_ID).orEmpty().ifEmpty { id.toString() }
        val notifId = NOTIFICATION_ID_BASE + (jobId.hashCode() and 0x0FFF)
        return buildApiSafeForegroundInfo(
            context = applicationContext,
            notificationId = notifId,
            title = "TelePort TDLib-Upload wird vorbereitet",
            statusText = "Initialisiere 200-MB AES-256-CTR-Pipeline...",
            progressPercent = 0
        )
    }

    override suspend fun doWork(): Result {
        val jobId = inputData.getString(KEY_JOB_ID)?.trim().orEmpty()
        if (jobId.isEmpty()) {
            return Result.failure(
                Data.Builder().putString("error", "KEY_JOB_ID fehlt in WorkManager Data.").build()
            )
        }

        val uploader = TdLibSinglePassUploader(applicationContext)
        val checkpoint = try {
            uploader.loadEncryptedCheckpoint(jobId)
        } catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            return resolveClockNotSyncedResult(runAttemptCount, clockErr.localizedMessage)
        } ?: return Result.failure(
            Data.Builder().putString("error", "Verschlüsselter Upload-Checkpoint für Job '$jobId' nicht gefunden.").build()
        )

        val initialRate = if (checkpoint.maxRateKbps > 0) {
            checkpoint.maxRateKbps
        } else {
            getUploadRateLimitKbps(applicationContext)
        }
        val spec = checkpoint.toUploadJobSpec(rateLimitOverrideKbps = initialRate)
        val notifId = NOTIFICATION_ID_BASE + (spec.jobId.hashCode() and 0x0FFF)
        sharedRateLimiter.setRateLimitKbps(initialRate)

        try {
            setForeground(
                buildApiSafeForegroundInfo(
                    context = applicationContext,
                    notificationId = notifId,
                    title = if (spec.sourceMode == TdLibSinglePassUploader.SourceMode.MODE_B_TELEGRAM_MIRROR) {
                        "TelePort Crypted-Mirror (TMDB #${spec.tmdbId})"
                    } else {
                        "TelePort TDLib-Upload (TMDB #${spec.tmdbId})"
                    },
                    statusText = "Starte 200-MB Single-Pass AES-256-CTR...",
                    progressPercent = 0
                )
            )
        } catch (cancelErr: CancellationException) {
            throw cancelErr
        } catch (_e: Exception) {
            // Continue even if system momentarily defers foreground promotion
        }

        val (wakeLock, wifiLock) = acquireUploadWakeAndWifiLocks(applicationContext, spec.jobId)
        markUploadStarted()

        return try {
            var lastForegroundUpdateMs = 0L
            var lastForegroundPart = -1
            var lastForegroundPhase = ""
            val commitResult = uploader.executeUploadOrMirrorJob(
                spec = spec,
                rateLimiter = sharedRateLimiter
            ) { progress ->
                _liveProgressFlow.value = progress
                val nowMs = System.currentTimeMillis()
                val partOrPhaseChanged = progress.currentPartIndex != lastForegroundPart || progress.phase != lastForegroundPhase
                if (partOrPhaseChanged || nowMs - lastForegroundUpdateMs >= 1000L) {
                    lastForegroundUpdateMs = nowMs
                    lastForegroundPart = progress.currentPartIndex
                    lastForegroundPhase = progress.phase
                    try {
                        setForeground(
                            buildApiSafeForegroundInfo(
                                context = applicationContext,
                                notificationId = notifId,
                                title = if (progress.sourceMode == TdLibSinglePassUploader.SourceMode.MODE_B_TELEGRAM_MIRROR) {
                                    "Crypted-Mirror Part ${progress.currentPartIndex}/${progress.totalParts}"
                                } else {
                                    "TDLib-Upload Part ${progress.currentPartIndex}/${progress.totalParts}"
                                },
                                statusText = progress.phase,
                                progressPercent = progress.percent
                            )
                        )
                    } catch (cancelErr: CancellationException) {
                        throw cancelErr
                    } catch (_e: Exception) {
                    }
                }
            }

            val output = Data.Builder()
                .putString(KEY_JOB_ID, commitResult.jobId)
                .putString(KEY_MEDIA_ID, commitResult.mediaId)
                .putInt(KEY_TMDB_ID, commitResult.tmdbId)
                .putString("source_id", commitResult.sourceId)
                .putLong("server_revision_id", commitResult.newServerRevisionId)
                .build()

            Result.success(output)
        } catch (vaultLocked: TdLibSinglePassUploader.AdminVaultLockedPendingCommitException) {
            // All Telegram parts are uploaded and persisted in the encrypted checkpoint!
            // Notify the admin and terminate cleanly without endless Result.retry() loops.
            _liveProgressFlow.value = TdLibSinglePassUploader.UploadProgressStatus(
                jobId = spec.jobId,
                sourceMode = spec.sourceMode,
                currentPartIndex = vaultLocked.totalParts,
                totalParts = vaultLocked.totalParts,
                bytesProcessedGlobal = checkpoint.totalSize,
                totalBytesGlobal = checkpoint.totalSize,
                phase = "Alle Telegram-Parts hochgeladen – bitte Admin-Tresor entsperren für Katalog-Commit",
                rateLimitKbps = sharedRateLimiter.getRateLimitKbps()
            )
            postVaultUnlockRequiredNotification(
                context = applicationContext,
                jobId = vaultLocked.jobId,
                mediaId = vaultLocked.mediaId
            )
            Result.success(
                Data.Builder()
                    .putString(KEY_JOB_ID, vaultLocked.jobId)
                    .putString(KEY_MEDIA_ID, vaultLocked.mediaId)
                    .putBoolean("pending_admin_commit", true)
                    .build()
            )
        } catch (cancelErr: CancellationException) {
            // Structured concurrency: always rethrow CancellationException so WorkManager
            // honors explicit job cancellations and handles system stops cleanly.
            // Encrypted resume checkpoint in context.noBackupFilesDir remains persisted after each 200-MB part.
            throw cancelErr
        } catch (floodErr: TdLibManager.TdLibFloodWaitException) {
            if (runAttemptCount < 20) {
                Result.retry()
            } else {
                Result.failure(
                    Data.Builder()
                        .putString("error", floodErr.localizedMessage ?: "TDLib Flood-Wait-Limit überschritten")
                        .build()
                )
            }
        } catch (e: Exception) {
            val isPermanentError = e is SecurityException ||
                e is java.io.FileNotFoundException ||
                e is IllegalArgumentException ||
                e is IllegalStateException
            if (e is TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                resolveClockNotSyncedResult(runAttemptCount, e.localizedMessage)
            } else if (isPermanentError) {
                Result.failure(
                    Data.Builder()
                        .putString("error", e.localizedMessage ?: "Permanenter TDLib-Upload-Fehler")
                        .build()
                )
            } else {
                // If at least one part was already confirmed in noBackupFilesDir checkpoint, retry up to 8 attempts
                val existingCp = try {
                    uploader.loadEncryptedCheckpoint(spec.jobId)
                } catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                    return resolveClockNotSyncedResult(runAttemptCount, clockErr.localizedMessage)
                }
                if (existingCp != null && existingCp.confirmedChunks.isNotEmpty() && runAttemptCount < 8) {
                    Result.retry()
                } else {
                    Result.failure(
                        Data.Builder()
                            .putString("error", e.localizedMessage ?: "TDLib-Upload fehlgeschlagen")
                            .build()
                    )
                }
            }
        } finally {
            markUploadFinished()
            releaseWakeAndWifiLocks(wakeLock, wifiLock)
        }
    }
}

/**
 * Dedicated Android 14/15 (`targetSdk 35`) `dataSync` Foreground Service with explicit
 * `onTimeout(startId: Int, fgsType: Int)` handling so Android 15 never throws
 * `ForegroundServiceDidNotStopInTimeException`, while remaining 100% compatible with Fire OS 6/7 (`API 25/28`).
 */
class TeleportUploadForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val wakeLockGuard = Any()
    private var activeJob: Job? = null
    @Volatile
    private var activeJobId: String? = null
    private val activeStartId = AtomicInteger(-1)
    private var heldWakeLock: PowerManager.WakeLock? = null
    private var heldWifiLock: WifiManager.WifiLock? = null
    private val isStoppingOnTimeout = AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        isStoppingOnTimeout.set(false)
        activeStartId.set(startId)
        TdLibUploadWorker.ensureNotificationChannel(this)
        val notification = TdLibUploadWorker.buildUploadNotification(
            context = this,
            title = "TelePort TDLib-Upload aktiv",
            statusText = "200-MB Single-Pass AES-256-CTR läuft...",
            progressPercent = 0
        )

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    TdLibUploadWorker.NOTIFICATION_ID_BASE,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(TdLibUploadWorker.NOTIFICATION_ID_BASE, notification)
            }
        } catch (_e: Exception) {
            // Android 12-15 / HyperOS may reject FGS promotion (ForegroundServiceStartNotAllowedException / SecurityException / IllegalStateException)
            try {
                stopSelf(startId)
            } catch (_se: Exception) {
            }
            return START_NOT_STICKY
        }

        val jobId = intent?.getStringExtra(TdLibUploadWorker.KEY_JOB_ID)?.trim().orEmpty()
        if (jobId.isEmpty()) {
            stopForegroundAndSelf(startId)
            return START_NOT_STICKY
        }

        activeJobId = jobId
        synchronized(wakeLockGuard) {
            TdLibUploadWorker.releaseWakeAndWifiLocks(heldWakeLock, heldWifiLock)
            val locks = TdLibUploadWorker.acquireUploadWakeAndWifiLocks(this, jobId)
            heldWakeLock = locks.first
            heldWifiLock = locks.second
        }

        activeJob?.cancel()
        activeJob = serviceScope.launch {
            TdLibUploadWorker.markUploadStarted()
            try {
                val uploader = TdLibSinglePassUploader(this@TeleportUploadForegroundService)
                val existingCp = uploader.loadEncryptedCheckpoint(jobId)
                if (existingCp == null) {
                    return@launch
                }
                val configuredKbps = TdLibUploadWorker.getUploadRateLimitKbps(this@TeleportUploadForegroundService)
                val resumedSpec = existingCp.toUploadJobSpec(
                    rateLimitOverrideKbps = configuredKbps
                )
                TdLibUploadWorker.sharedRateLimiter.setRateLimitKbps(configuredKbps)
                var lastNotifyMs = 0L
                var lastPartIdx = -1
                var lastPhase = ""
                uploader.executeUploadOrMirrorJob(
                    spec = resumedSpec,
                    rateLimiter = TdLibUploadWorker.sharedRateLimiter
                ) { progress ->
                    TdLibUploadWorker.publishLiveProgress(progress)
                    val nowMs = SystemClock.elapsedRealtime()
                    val majorChange = progress.currentPartIndex != lastPartIdx || progress.phase != lastPhase || progress.percent >= 100
                    if (majorChange || (nowMs - lastNotifyMs) >= 1000L) {
                        lastNotifyMs = nowMs
                        lastPartIdx = progress.currentPartIndex
                        lastPhase = progress.phase
                        try {
                            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                            nm?.notify(
                                TdLibUploadWorker.NOTIFICATION_ID_BASE,
                                TdLibUploadWorker.buildUploadNotification(
                                    context = this@TeleportUploadForegroundService,
                                    title = "TDLib-Upload Part ${progress.currentPartIndex}/${progress.totalParts}",
                                    statusText = progress.phase,
                                    progressPercent = progress.percent
                                )
                            )
                        } catch (_notifyErr: Exception) {
                        }
                    }
                }
            } catch (vaultLocked: TdLibSinglePassUploader.AdminVaultLockedPendingCommitException) {
                try {
                    TdLibUploadWorker.postVaultUnlockRequiredNotification(
                        context = this@TeleportUploadForegroundService,
                        jobId = vaultLocked.jobId,
                        mediaId = vaultLocked.mediaId
                    )
                } catch (_notifyErr: Exception) {
                }
            } catch (cancelErr: CancellationException) {
                throw cancelErr
            } catch (_e: Exception) {
                // Checkpoint remains safely encrypted in noBackupFilesDir
            } finally {
                TdLibUploadWorker.markUploadFinished()
                if (!isStoppingOnTimeout.get() && activeStartId.get() == startId) {
                    stopForegroundAndSelf(startId)
                }
            }
        }

        return START_REDELIVER_INTENT
    }

    /**
     * Android 14 / Android 15 (`API 34/35`) Foreground-Service timeout callback (`dataSync` limit).
     * Cleanly cancels the in-flight coroutine, releases WakeLock & WifiLock, reschedules continuation
     * from the already-persisted encrypted checkpoint in `context.noBackupFilesDir` via WorkManager
     * without blocking the Main Thread on SAF/Keystore I/O, and calls `stopSelf(startId)` immediately
     * to prevent `ForegroundServiceDidNotStopInTimeException`.
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        isStoppingOnTimeout.set(true)
        activeJob?.cancel(CancellationException("Android 15 FGS dataSync onTimeout reached"))
        releaseHeldLocks()

        val jobIdToResume = activeJobId
        stopForegroundAndSelf(startId)

        if (!jobIdToResume.isNullOrBlank()) {
            try {
                TdLibUploadWorker.enqueueExistingCheckpointJob(applicationContext, jobIdToResume)
            } catch (_e: Exception) {
            }
        }
    }

    override fun onDestroy() {
        activeJob?.cancel()
        serviceScope.cancel()
        releaseHeldLocks()
        super.onDestroy()
    }

    private fun releaseHeldLocks() {
        synchronized(wakeLockGuard) {
            TdLibUploadWorker.releaseWakeAndWifiLocks(heldWakeLock, heldWifiLock)
            heldWakeLock = null
            heldWifiLock = null
        }
    }

    private fun stopForegroundAndSelf(startId: Int) {
        releaseHeldLocks()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_e: Exception) {
        }
        stopSelf(startId)
    }
}
