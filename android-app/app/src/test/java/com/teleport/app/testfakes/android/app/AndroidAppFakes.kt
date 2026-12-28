package com.teleport.app.testfakes.android.app

import android.content.Context
import com.teleport.app.testfakes.android.content.Intent
import com.teleport.app.testfakes.android.os.IBinder

open class Service {
    open fun onBind(intent: Intent?): IBinder? = null

    open fun onDestroy() {}
}

class NotificationChannel(
    private val channelId: String,
    private val channelName: CharSequence,
    private var channelImportance: Int
) {
    private var channelDescription: String? = null
    private var badgeEnabled: Boolean = false

    fun getId(): String = channelId
    fun getName(): CharSequence = channelName
    fun getImportance(): Int = channelImportance
    fun setImportance(importance: Int) {
        channelImportance = importance
    }

    fun getDescription(): String? = channelDescription
    fun setDescription(description: String?) {
        channelDescription = description
    }

    fun canShowBadge(): Boolean = badgeEnabled
    fun setShowBadge(showBadge: Boolean) {
        badgeEnabled = showBadge
    }
}

class Notification(
    val channelId: String?,
    val smallIcon: Int,
    val contentTitle: CharSequence?,
    val contentText: CharSequence?,
    val category: String?,
    val priority: Int,
    val autoCancel: Boolean,
    val onlyAlertOnce: Boolean,
    val contentIntent: PendingIntent?,
    val deleteIntent: PendingIntent?
)

class NotificationManager {
    companion object {
        const val IMPORTANCE_NONE: Int = 0
        const val IMPORTANCE_HIGH: Int = 4
    }

    val channels = LinkedHashMap<String, NotificationChannel>()
    val postedNotifications = LinkedHashMap<Int, Notification>()
    val canceledIds = ArrayList<Int>()

    fun getNotificationChannel(channelId: String): NotificationChannel? = channels[channelId]

    fun createNotificationChannel(channel: NotificationChannel) {
        channels[channel.getId()] = channel
    }

    fun notify(id: Int, notification: Notification) {
        postedNotifications[id] = notification
    }

    fun cancel(id: Int) {
        canceledIds.add(id)
        postedNotifications.remove(id)
    }
}

class PendingIntent private constructor(
    val kind: String,
    val requestCode: Int,
    var intent: Intent,
    var flags: Int
) {
    var canceled: Boolean = false
        private set

    fun cancel() {
        canceled = true
        synchronized(registryLock) {
            val list = if (kind == KIND_ACTIVITY) activeActivities else activeBroadcasts
            list.removeAll { it === this }
        }
    }

    companion object {
        const val FLAG_UPDATE_CURRENT: Int = 0x08000000
        const val FLAG_NO_CREATE: Int = 0x20000000
        const val FLAG_IMMUTABLE: Int = 0x04000000
        const val FLAG_MUTABLE: Int = 0x02000000

        private const val KIND_ACTIVITY = "activity"
        private const val KIND_BROADCAST = "broadcast"

        private val registryLock = Any()
        private val activeActivities = ArrayList<PendingIntent>()
        private val activeBroadcasts = ArrayList<PendingIntent>()

        @JvmStatic
        fun resetForTesting() {
            synchronized(registryLock) {
                activeActivities.clear()
                activeBroadcasts.clear()
            }
        }

        @JvmStatic
        fun getActiveActivityCount(): Int = synchronized(registryLock) { activeActivities.size }

        @JvmStatic
        fun getActiveBroadcastCount(): Int = synchronized(registryLock) { activeBroadcasts.size }

        @JvmStatic
        fun getActivity(context: Context, requestCode: Int, intent: Intent, flags: Int): PendingIntent? {
            return lookupOrCreate(KIND_ACTIVITY, requestCode, intent, flags)
        }

        @JvmStatic
        fun getBroadcast(context: Context, requestCode: Int, intent: Intent, flags: Int): PendingIntent? {
            return lookupOrCreate(KIND_BROADCAST, requestCode, intent, flags)
        }

        private fun lookupOrCreate(
            kind: String,
            requestCode: Int,
            intent: Intent,
            flags: Int
        ): PendingIntent? {
            synchronized(registryLock) {
                val list = if (kind == KIND_ACTIVITY) activeActivities else activeBroadcasts
                val existing = list.firstOrNull {
                    it.requestCode == requestCode && it.intent.filterEquals(intent)
                }
                if ((flags and FLAG_NO_CREATE) != 0) {
                    return existing
                }
                if (existing != null) {
                    if ((flags and FLAG_UPDATE_CURRENT) != 0) {
                        existing.intent = Intent(intent)
                        existing.flags = flags
                    }
                    return existing
                }
                val created = PendingIntent(kind, requestCode, Intent(intent), flags)
                list.add(created)
                return created
            }
        }
    }
}
