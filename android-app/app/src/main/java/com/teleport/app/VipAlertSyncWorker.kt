package com.teleport.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * TelePort – Native Android VIP Availability Notification Worker & Helper.
 *
 * Cloudflare Worker Free & D1 Free Tier friendly:
 * - Only scheduled when the user has at least 1 active watched title locally (auto-cancels when empty).
 * - Polls at most once every 6 hours on connected network via `GET /api/v1/alerts` (server-cached per-user RAM).
 * - Zero-Knowledge: matches server `media_id` (`m_<id>` / `tv_<id>`) against locally stored titles so
 *   D1 never stores plaintext movie/series titles.
 */
class VipAlertSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    data class WatchedAlertItem(
        val mediaId: String,
        val typeCode: String,
        val tmdbId: Int,
        val title: String
    )

    companion object {
        const val WORK_NAME = "teleport_vip_availability_alerts_6h"
        const val CHANNEL_ID = "teleport_vip_alerts"
        const val EXTRA_OPEN_MEDIA_TYPE = "com.teleport.app.EXTRA_OPEN_MEDIA_TYPE"
        const val EXTRA_OPEN_TMDB_ID = "com.teleport.app.EXTRA_OPEN_TMDB_ID"

        private const val PREFS_NAME = "teleport_vip_watch_alerts_prefs"
        private const val PREF_WATCHED_ALERTS = "watched_alerts"
        private const val PREF_NOTIFIED_IDS = "notified_ids"
        private const val MAX_WATCHED_ALERTS = 100
        private const val NOTIFICATION_BASE_ID = 44200
        private val MEDIA_ID_REGEX = Regex("^(m|tv)_([1-9]\\d{0,9})$")

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val appCtx = context.applicationContext ?: context
                val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        "VIP-Verfügbarkeit",
                        NotificationManager.IMPORTANCE_DEFAULT
                    ).apply {
                        description = "Benachrichtigungen, sobald vorgemerkte Filme oder Serien im VIP-Katalog verfügbar sind"
                        setShowBadge(true)
                    }
                    nm.createNotificationChannel(channel)
                }
            }
        }

        fun canPostAlerts(context: Context): Boolean {
            val appCtx = context.applicationContext ?: context
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = try {
                    ContextCompat.checkSelfPermission(appCtx, Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED
                } catch (_e: Exception) {
                    false
                }
                if (!granted) return false
            }
            return try {
                if (!NotificationManagerCompat.from(appCtx).areNotificationsEnabled()) {
                    return false
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
                    val ch = nm.getNotificationChannel(CHANNEL_ID)
                    if (ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE) {
                        return false
                    }
                }
                true
            } catch (_e: Exception) {
                false
            }
        }

        fun postVipAvailableNotification(
            context: Context,
            mediaId: String,
            typeCode: String,
            tmdbId: Int,
            title: String,
            quality: String = ""
        ): Boolean {
            val cleanMid = mediaId.trim()
            val cleanType = if (typeCode == "s" || typeCode == "tv") "s" else if (typeCode == "m" || typeCode == "movie") "m" else ""
            if (!MEDIA_ID_REGEX.matches(cleanMid) || cleanType.isEmpty() || tmdbId <= 0) return false

            val appCtx = context.applicationContext ?: context
            ensureNotificationChannel(appCtx)
            if (!canPostAlerts(appCtx)) return false

            val safeTitle = title.trim().take(120).ifEmpty {
                if (cleanType == "s") "Serie #$tmdbId" else "Film #$tmdbId"
            }
            val cleanQual = quality.trim().take(24)
            val bodyText = if (cleanQual.isNotEmpty()) {
                "„$safeTitle“ ($cleanQual) ist jetzt im VIP-Katalog verfügbar!"
            } else {
                "„$safeTitle“ ist jetzt im VIP-Katalog verfügbar!"
            }

            val launchIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
                putExtra(EXTRA_OPEN_MEDIA_TYPE, cleanType)
                putExtra(EXTRA_OPEN_TMDB_ID, tmdbId)
            }
            val notificationId = NOTIFICATION_BASE_ID + (cleanMid.hashCode() and 0x3FFF)
            val pendingIntent = PendingIntent.getActivity(
                appCtx,
                notificationId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val notification = NotificationCompat.Builder(appCtx, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("TelePort VIP verfügbar")
                .setContentText(bodyText)
                .setStyle(NotificationCompat.BigTextStyle().bigText(bodyText))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setContentIntent(pendingIntent)
                .build()

            return try {
                NotificationManagerCompat.from(appCtx).notify(notificationId, notification)
                true
            } catch (_secErr: SecurityException) {
                false
            } catch (_e: Exception) {
                false
            }
        }

        fun saveWatchedAlertsAndSchedule(context: Context, alertsJson: String?): Int {
            val appCtx = context.applicationContext ?: context
            val parsed = parseWatchedAlerts(alertsJson)
            val sanitizedArray = JSONArray()
            for (item in parsed) {
                sanitizedArray.put(
                    JSONObject().apply {
                        put("mediaId", item.mediaId)
                        put("typeCode", item.typeCode)
                        put("tmdbId", item.tmdbId)
                        put("title", item.title)
                    }
                )
            }
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(PREF_WATCHED_ALERTS, sanitizedArray.toString()).apply()

            val wm = WorkManager.getInstance(appCtx)
            if (parsed.isEmpty()) {
                wm.cancelUniqueWork(WORK_NAME)
            } else {
                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
                val req = PeriodicWorkRequestBuilder<VipAlertSyncWorker>(6L, TimeUnit.HOURS)
                    .setConstraints(constraints)
                    .addTag("tp_vip_alerts")
                    .build()
                wm.enqueueUniquePeriodicWork(
                    WORK_NAME,
                    ExistingPeriodicWorkPolicy.KEEP,
                    req
                )
            }
            return parsed.size
        }

        private fun parseWatchedAlerts(rawJson: String?): List<WatchedAlertItem> {
            val raw = rawJson?.trim().orEmpty()
            if (raw.isEmpty()) return emptyList()
            return try {
                val arr = JSONArray(raw)
                val out = ArrayList<WatchedAlertItem>(minOf(arr.length(), MAX_WATCHED_ALERTS))
                val seen = HashSet<String>()
                for (i in 0 until minOf(arr.length(), MAX_WATCHED_ALERTS)) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val mid = obj.optString("mediaId", "").trim()
                    val m = MEDIA_ID_REGEX.matchEntire(mid) ?: continue
                    if (!seen.add(mid)) continue
                    val typeCode = if (m.groupValues[1] == "tv") "s" else "m"
                    val tmdbId = m.groupValues[2].toIntOrNull() ?: continue
                    if (tmdbId <= 0) continue
                    val title = obj.optString("title", "").trim().take(120)
                    out.add(WatchedAlertItem(mid, typeCode, tmdbId, title))
                }
                out
            } catch (_e: Exception) {
                emptyList()
            }
        }

        private fun loadWatchedAlertsMap(context: Context): Map<String, WatchedAlertItem> {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val list = parseWatchedAlerts(prefs.getString(PREF_WATCHED_ALERTS, null))
            val map = LinkedHashMap<String, WatchedAlertItem>(list.size)
            for (item in list) map[item.mediaId] = item
            return map
        }

        private fun loadAlreadyNotifiedIds(context: Context): MutableSet<String> {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(PREF_NOTIFIED_IDS, null).orEmpty()
            val set = LinkedHashSet<String>()
            try {
                val arr = JSONArray(raw)
                for (i in 0 until minOf(arr.length(), 200)) {
                    val s = arr.optString(i, "").trim()
                    if (s.isNotEmpty()) set.add(s)
                }
            } catch (_e: Exception) {
            }
            return set
        }

        private fun saveAlreadyNotifiedIds(context: Context, ids: Set<String>) {
            val trimmed = ids.toList().takeLast(200)
            val arr = JSONArray()
            for (id in trimmed) arr.put(id)
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(PREF_NOTIFIED_IDS, arr.toString()).apply()
        }
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val appCtx = applicationContext
        if (HouseholdProfileStore.getActiveProfile(appCtx).isGuest) {
            return@withContext Result.success()
        }
        val watchedMap = loadWatchedAlertsMap(appCtx)
        if (watchedMap.isEmpty()) {
            WorkManager.getInstance(appCtx).cancelUniqueWork(WORK_NAME)
            return@withContext Result.success()
        }
        if (!canPostAlerts(appCtx)) {
            return@withContext Result.success()
        }

        val serverOrigin = ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(appCtx))
        if (serverOrigin.isNullOrBlank() || ServerConfigStore.isOfflineOrigin(serverOrigin)) {
            return@withContext Result.success()
        }

        val app = TelePortApplication.from(appCtx)
        val keystoreVault = app.keystoreVault
        val authClient = app.authClient

        return@withContext try {
            val userHash = keystoreVault.getUserHash()?.trim().orEmpty()
            if (userHash.isEmpty()) {
                return@withContext Result.success()
            }

            val resp = authClient.executeAuthenticatedRequestWithAutoRetry(
                method = "GET",
                url = "$serverOrigin/api/v1/alerts",
                payload = null,
                serverUrl = serverOrigin
            )
            if (resp.statusCode == 304) {
                return@withContext Result.success()
            }
            if (!resp.isSuccessful) {
                return@withContext if (resp.statusCode in 500..599 && runAttemptCount < 3) Result.retry() else Result.success()
            }
            val alertsArr = resp.json?.optJSONArray("alerts") ?: return@withContext Result.success()
            val notifiedIds = loadAlreadyNotifiedIds(appCtx)
            var postedAny = false
            var postedCount = 0

            for (i in 0 until alertsArr.length()) {
                if (postedCount >= 3) break
                val row = alertsArr.optJSONObject(i) ?: continue
                val status = row.optString("status", "")
                val notifyApp = row.optBoolean("notify_app", false)
                val appAckedAt = row.optLong("app_acked_at", 0L)
                val mid = row.optString("media_id", "").trim()
                if (status != "available" || !notifyApp || appAckedAt > 0L) continue
                if (mid.isEmpty() || notifiedIds.contains(mid)) continue

                val m = MEDIA_ID_REGEX.matchEntire(mid) ?: continue
                val typeCode = if (m.groupValues[1] == "tv") "s" else "m"
                val tmdbId = m.groupValues[2].toIntOrNull() ?: continue
                val localTitle = watchedMap[mid]?.title.orEmpty()

                if (postVipAvailableNotification(appCtx, mid, typeCode, tmdbId, localTitle)) {
                    notifiedIds.add(mid)
                    postedAny = true
                    postedCount += 1
                }
            }
            if (postedAny) {
                saveAlreadyNotifiedIds(appCtx, notifiedIds)
            }
            Result.success()
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            Result.success()
        } catch (_e: Exception) {
            if (runAttemptCount < 3) Result.retry() else Result.success()
        }
    }
}
