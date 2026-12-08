package com.teleport.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import java.util.concurrent.atomic.AtomicBoolean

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
        private const val KEY_REQUIRE_UNMETERED_WIFI = "require_unmetered_wifi_default_true"
        private const val KEY_UPLOAD_RATE_LIMIT_KBPS = "upload_rate_limit_kbps"

        const val KEY_JOB_ID = "job_id"
        const val KEY_SOURCE_MODE = "source_mode"
        const val KEY_SAF_URI = "saf_uri"
        const val KEY_TARGET_CHANNEL_ID = "target_channel_id"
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
        const val KEY_CATALOG_META_JSON = "catalog_meta_json"
        const val KEY_EXISTING_SOURCES_JSON = "existing_sources_json"
        const val KEY_LEGACY_SOURCE_ID = "legacy_source_id"
        const val KEY_LEGACY_CHUNKS_JSON = "legacy_chunks_json"
        const val KEY_LEGACY_TOTAL_SIZE = "legacy_total_size"
        const val KEY_MAX_RATE_KBPS = "max_rate_kbps"
        const val KEY_CLIENT_BASE_REVISION_ID = "client_base_revision_id"

        private val sharedRateLimiter = TdLibSinglePassUploader.TokenBucketRateLimiter(0)

        private val _liveProgressFlow = MutableStateFlow<TdLibSinglePassUploader.UploadProgressStatus?>(null)
        val liveProgressFlow: StateFlow<TdLibSinglePassUploader.UploadProgressStatus?> = _liveProgressFlow.asStateFlow()

        fun isWifiOnlyRequired(context: Context): Boolean {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getBoolean(KEY_REQUIRE_UNMETERED_WIFI, true)
        }

        fun setWifiOnlyRequired(context: Context, requireUnmeteredWifi: Boolean) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(KEY_REQUIRE_UNMETERED_WIFI, requireUnmeteredWifi).apply()
        }

        fun getUploadRateLimitKbps(context: Context): Int {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getInt(KEY_UPLOAD_RATE_LIMIT_KBPS, 0).coerceAtLeast(0)
        }

        /**
         * Updates the live KB/s Token-Bucket upload rate limiter ("Upload-Bremse") immediately
         * even while a 200-MB part is currently streaming.
         */
        fun setUploadRateLimitKbps(context: Context, rateKbps: Int) {
            val clean = rateKbps.coerceAtLeast(0)
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putInt(KEY_UPLOAD_RATE_LIMIT_KBPS, clean).apply()
            sharedRateLimiter.setRateLimitKbps(clean)
        }

        /**
         * Enqueues a single-pass TDLib upload (Mode A SAF or Mode B Telegram->Telegram Crypted-Mirror)
         * via WorkManager with default `NetworkType.UNMETERED` (switchable to `NetworkType.CONNECTED`).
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

            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .build()

            val legacyChunksArr = JSONArray().apply {
                spec.legacySourceChunks.forEach { put(it.toJson()) }
            }

            val inputData = Data.Builder()
                .putString(KEY_JOB_ID, spec.jobId)
                .putString(KEY_SOURCE_MODE, spec.sourceMode.wireName)
                .putString(KEY_SAF_URI, spec.safUri?.toString().orEmpty())
                .putLong(KEY_TARGET_CHANNEL_ID, spec.targetChannelId)
                .putString(KEY_MEDIA_ID, spec.canonicalMediaId)
                .putInt(KEY_TMDB_ID, spec.tmdbId)
                .putString(KEY_MEDIA_TYPE, spec.mediaType)
                .putInt(KEY_SEASON, spec.normalizedSeason)
                .putInt(KEY_EPISODE, spec.normalizedEpisode)
                .putString(KEY_ORIG_MIME_TYPE, spec.origMimeType)
                .putString(KEY_RESOLUTION, spec.resolution)
                .putString(KEY_HDR, spec.hdr)
                .putString(KEY_CODEC, spec.codec)
                .putString(KEY_LANGUAGES_JSON, JSONArray(spec.languages).toString())
                .putString(KEY_ZONE, spec.zone)
                .putInt(KEY_ACCOUNT_SLOT, spec.accountSlot)
                .putInt(KEY_DC_ID, spec.dcId)
                .putInt(KEY_TARGET_REPLICAS, spec.targetReplicas)
                .putString(KEY_CATALOG_META_JSON, spec.catalogMetaPlainJson)
                .putString(KEY_EXISTING_SOURCES_JSON, spec.existingSourcesArrayPlainJson)
                .putString(KEY_LEGACY_SOURCE_ID, spec.legacySourceIdForMirror.orEmpty())
                .putString(KEY_LEGACY_CHUNKS_JSON, legacyChunksArr.toString())
                .putLong(KEY_LEGACY_TOTAL_SIZE, spec.legacyTotalSize)
                .putInt(KEY_MAX_RATE_KBPS, effectiveRateKbps)
                .putLong(KEY_CLIENT_BASE_REVISION_ID, spec.clientBaseRevisionId)
                .build()

            val workRequest = OneTimeWorkRequestBuilder<TdLibUploadWorker>()
                .setConstraints(constraints)
                .setInputData(inputData)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .addTag("tdlib_upload_${spec.jobId}")
                .build()

            WorkManager.getInstance(appCtx).enqueueUniqueWork(
                "teleport_v1_upload_${spec.jobId}",
                ExistingWorkPolicy.KEEP,
                workRequest
            )
            return spec.jobId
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
        val spec = parseSpecFromInputData(inputData)
            ?: return Result.failure()

        val notifId = NOTIFICATION_ID_BASE + (spec.jobId.hashCode() and 0x0FFF)
        val initialRate = if (spec.maxRateKbps > 0) spec.maxRateKbps else getUploadRateLimitKbps(applicationContext)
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
        } catch (_e: Exception) {
            // Continue even if system momentarily defers foreground promotion
        }

        val (wakeLock, wifiLock) = acquireUploadWakeAndWifiLocks(applicationContext, spec.jobId)
        val uploader = TdLibSinglePassUploader(applicationContext)

        return try {
            val commitResult = uploader.executeUploadOrMirrorJob(
                spec = spec,
                rateLimiter = sharedRateLimiter
            ) { progress ->
                _liveProgressFlow.value = progress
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
                } catch (_e: Exception) {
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
        } catch (cancelErr: CancellationException) {
            // Android 15 (API 35) dataSync FGS timeout or network constraint change:
            // Encrypted resume checkpoint in context.noBackupFilesDir is already persisted after each 200-MB part,
            // so Result.retry() seamlessly continues from the next unconfirmed 200-MB part!
            Result.retry()
        } catch (floodErr: TdLibManager.TdLibFloodWaitException) {
            Result.retry()
        } catch (e: Exception) {
            // If at least one part was already confirmed in noBackupFilesDir checkpoint, retry seamlessly
            val existingCp = uploader.loadEncryptedCheckpoint(spec.jobId)
            if (existingCp != null && existingCp.confirmedChunks.isNotEmpty()) {
                Result.retry()
            } else {
                Result.failure(
                    Data.Builder()
                        .putString("error", e.localizedMessage ?: "TDLib-Upload fehlgeschlagen")
                        .build()
                )
            }
        } finally {
            releaseWakeAndWifiLocks(wakeLock, wifiLock)
        }
    }

    private fun parseSpecFromInputData(data: Data): TdLibSinglePassUploader.UploadJobSpec? {
        val jobId = data.getString(KEY_JOB_ID)?.trim().orEmpty()
        val targetChannelId = data.getLong(KEY_TARGET_CHANNEL_ID, 0L)
        val tmdbId = data.getInt(KEY_TMDB_ID, 0)
        if (jobId.isEmpty() || targetChannelId == 0L || tmdbId <= 0) {
            return null
        }

        val sourceMode = TdLibSinglePassUploader.SourceMode.fromWireName(
            data.getString(KEY_SOURCE_MODE).orEmpty()
        )
        val safUriStr = data.getString(KEY_SAF_URI)?.trim().orEmpty()
        val safUri = if (safUriStr.isNotEmpty()) Uri.parse(safUriStr) else null

        val langsJson = data.getString(KEY_LANGUAGES_JSON).orEmpty()
        val langs = ArrayList<String>()
        if (langsJson.isNotEmpty()) {
            try {
                val arr = JSONArray(langsJson)
                for (i in 0 until arr.length()) {
                    val l = arr.optString(i, "").trim()
                    if (l.isNotEmpty()) langs.add(l)
                }
            } catch (_e: Exception) {
            }
        }

        val legacyChunksJson = data.getString(KEY_LEGACY_CHUNKS_JSON).orEmpty()
        val legacyChunks = ArrayList<TdLibSinglePassUploader.UnencryptedTelegramSourceChunk>()
        if (legacyChunksJson.isNotEmpty()) {
            try {
                val arr = JSONArray(legacyChunksJson)
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let {
                        legacyChunks.add(TdLibSinglePassUploader.UnencryptedTelegramSourceChunk.fromJson(it))
                    }
                }
            } catch (_e: Exception) {
            }
        }

        return TdLibSinglePassUploader.UploadJobSpec(
            jobId = jobId,
            sourceMode = sourceMode,
            safUri = safUri,
            targetChannelId = targetChannelId,
            mediaId = data.getString(KEY_MEDIA_ID).orEmpty(),
            tmdbId = tmdbId,
            mediaType = data.getString(KEY_MEDIA_TYPE).orEmpty().ifEmpty { "movie" },
            season = data.getInt(KEY_SEASON, 0),
            episode = data.getInt(KEY_EPISODE, 0),
            origMimeType = data.getString(KEY_ORIG_MIME_TYPE).orEmpty().ifEmpty { "video/mp4" },
            resolution = data.getString(KEY_RESOLUTION).orEmpty().ifEmpty { "1080p" },
            hdr = data.getString(KEY_HDR).orEmpty().ifEmpty { "sdr" },
            codec = data.getString(KEY_CODEC).orEmpty().ifEmpty { "h264" },
            languages = if (langs.isEmpty()) listOf("de") else langs,
            zone = data.getString(KEY_ZONE).orEmpty().ifEmpty { "eu-central" },
            accountSlot = data.getInt(KEY_ACCOUNT_SLOT, 1),
            dcId = data.getInt(KEY_DC_ID, 2),
            targetReplicas = data.getInt(KEY_TARGET_REPLICAS, 3),
            catalogMetaPlainJson = data.getString(KEY_CATALOG_META_JSON).orEmpty().ifEmpty { "{}" },
            existingSourcesArrayPlainJson = data.getString(KEY_EXISTING_SOURCES_JSON).orEmpty().ifEmpty { "[]" },
            legacySourceIdForMirror = data.getString(KEY_LEGACY_SOURCE_ID).orEmpty().ifBlank { null },
            legacySourceChunks = legacyChunks,
            legacyTotalSize = data.getLong(KEY_LEGACY_TOTAL_SIZE, 0L),
            maxRateKbps = data.getInt(KEY_MAX_RATE_KBPS, 0),
            clientBaseRevisionId = data.getLong(KEY_CLIENT_BASE_REVISION_ID, 0L)
        )
    }
}

/**
 * Dedicated Android 14/15 (`targetSdk 35`) `dataSync` Foreground Service with explicit
 * `onTimeout(startId: Int, fgsType: Int)` handling so Android 15 never throws
 * `ForegroundServiceDidNotStopInTimeException`, while remaining 100% compatible with Fire OS 6/7 (`API 25/28`).
 */
class TeleportUploadForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var activeJob: Job? = null
    private var activeJobSpec: TdLibSinglePassUploader.UploadJobSpec? = null
    private var heldWakeLock: PowerManager.WakeLock? = null
    private var heldWifiLock: WifiManager.WifiLock? = null
    private val isStoppingOnTimeout = AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        TdLibUploadWorker.ensureNotificationChannel(this)
        val notification = TdLibUploadWorker.buildUploadNotification(
            context = this,
            title = "TelePort TDLib-Upload aktiv",
            statusText = "200-MB Single-Pass AES-256-CTR läuft...",
            progressPercent = 0
        )

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                TdLibUploadWorker.NOTIFICATION_ID_BASE,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(TdLibUploadWorker.NOTIFICATION_ID_BASE, notification)
        }

        val jobId = intent?.getStringExtra(TdLibUploadWorker.KEY_JOB_ID)?.trim().orEmpty()
        if (jobId.isEmpty()) {
            stopForegroundAndSelf(startId)
            return START_NOT_STICKY
        }

        val uploader = TdLibSinglePassUploader(this)
        val existingCp = uploader.loadEncryptedCheckpoint(jobId)
        if (existingCp == null) {
            stopForegroundAndSelf(startId)
            return START_NOT_STICKY
        }

        val resumedSpec = TdLibSinglePassUploader.UploadJobSpec(
            jobId = existingCp.jobId,
            sourceMode = existingCp.sourceMode,
            safUri = if (existingCp.sourceMode == TdLibSinglePassUploader.SourceMode.MODE_A_LOCAL_SAF) {
                Uri.parse(existingCp.uri)
            } else {
                null
            },
            targetChannelId = existingCp.targetChannelId,
            mediaId = existingCp.mediaId,
            tmdbId = existingCp.tmdbId,
            mediaType = existingCp.mediaType,
            season = existingCp.season,
            episode = existingCp.episode,
            origMimeType = existingCp.origMimeType,
            resolution = existingCp.resolution,
            hdr = existingCp.hdr,
            codec = existingCp.codec,
            languages = existingCp.languages,
            zone = existingCp.zone,
            accountSlot = existingCp.accountSlot,
            dcId = existingCp.dcId,
            targetReplicas = existingCp.targetReplicas,
            catalogMetaPlainJson = existingCp.catalogMetaPlainJson,
            existingSourcesArrayPlainJson = existingCp.existingUnencryptedSourcesJson,
            legacySourceIdForMirror = existingCp.legacySourceIdForMirror,
            legacySourceChunks = existingCp.legacySourceChunks,
            legacyTotalSize = existingCp.totalSize,
            maxRateKbps = TdLibUploadWorker.getUploadRateLimitKbps(this)
        )
        activeJobSpec = resumedSpec

        val locks = TdLibUploadWorker.acquireUploadWakeAndWifiLocks(this, jobId)
        heldWakeLock = locks.first
        heldWifiLock = locks.second

        activeJob?.cancel()
        activeJob = serviceScope.launch {
            try {
                val limiter = TdLibSinglePassUploader.TokenBucketRateLimiter(
                    TdLibUploadWorker.getUploadRateLimitKbps(this@TeleportUploadForegroundService)
                )
                uploader.executeUploadOrMirrorJob(
                    spec = resumedSpec,
                    rateLimiter = limiter
                ) { progress ->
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
                }
            } catch (_e: Exception) {
                // Checkpoint remains safely encrypted in noBackupFilesDir
            } finally {
                if (!isStoppingOnTimeout.get()) {
                    stopForegroundAndSelf(startId)
                }
            }
        }

        return START_REDELIVER_INTENT
    }

    /**
     * Android 14 / Android 15 (`API 34/35`) Foreground-Service timeout callback (`dataSync` limit).
     * Cleanly cancels the in-flight coroutine, releases WakeLock & WifiLock, reschedules continuation
     * from the encrypted checkpoint in `context.noBackupFilesDir` via WorkManager, and calls `stopSelf(startId)`
     * immediately to prevent `ForegroundServiceDidNotStopInTimeException`.
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        isStoppingOnTimeout.set(true)
        activeJob?.cancel(CancellationException("Android 15 FGS dataSync onTimeout reached"))
        TdLibUploadWorker.releaseWakeAndWifiLocks(heldWakeLock, heldWifiLock)
        heldWakeLock = null
        heldWifiLock = null

        activeJobSpec?.let { spec ->
            try {
                TdLibUploadWorker.enqueueUploadJob(applicationContext, spec)
            } catch (_e: Exception) {
            }
        }

        stopForegroundAndSelf(startId)
    }

    override fun onDestroy() {
        activeJob?.cancel()
        TdLibUploadWorker.releaseWakeAndWifiLocks(heldWakeLock, heldWifiLock)
        heldWakeLock = null
        heldWifiLock = null
        super.onDestroy()
    }

    private fun stopForegroundAndSelf(startId: Int) {
        TdLibUploadWorker.releaseWakeAndWifiLocks(heldWakeLock, heldWifiLock)
        heldWakeLock = null
        heldWifiLock = null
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
