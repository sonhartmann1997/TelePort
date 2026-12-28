package com.teleport.app.testfakes.androidx.core.app

import android.content.Context
import com.teleport.app.testfakes.android.app.Notification
import com.teleport.app.testfakes.android.app.PendingIntent

object NotificationCompat {
    const val CATEGORY_STATUS: String = "status"
    const val PRIORITY_HIGH: Int = 1

    open class Style

    class BigTextStyle : Style() {
        var bigTextValue: CharSequence? = null
            private set

        fun bigText(cs: CharSequence?): BigTextStyle {
            bigTextValue = cs
            return this
        }
    }

    class Builder(
        private val context: Context,
        private val channelId: String
    ) {
        private var smallIcon: Int = 0
        private var contentTitle: CharSequence? = null
        private var contentText: CharSequence? = null
        private var style: Style? = null
        private var category: String? = null
        private var priority: Int = 0
        private var autoCancel: Boolean = false
        private var onlyAlertOnce: Boolean = false
        private var contentIntent: PendingIntent? = null
        private var deleteIntent: PendingIntent? = null

        fun setSmallIcon(icon: Int): Builder {
            smallIcon = icon
            return this
        }

        fun setContentTitle(title: CharSequence?): Builder {
            contentTitle = title
            return this
        }

        fun setContentText(text: CharSequence?): Builder {
            contentText = text
            return this
        }

        fun setStyle(style: Style?): Builder {
            this.style = style
            return this
        }

        fun setCategory(category: String?): Builder {
            this.category = category
            return this
        }

        fun setPriority(pri: Int): Builder {
            this.priority = pri
            return this
        }

        fun setAutoCancel(autoCancel: Boolean): Builder {
            this.autoCancel = autoCancel
            return this
        }

        fun setOnlyAlertOnce(onlyAlertOnce: Boolean): Builder {
            this.onlyAlertOnce = onlyAlertOnce
            return this
        }

        fun setContentIntent(intent: PendingIntent?): Builder {
            this.contentIntent = intent
            return this
        }

        fun setDeleteIntent(intent: PendingIntent?): Builder {
            this.deleteIntent = intent
            return this
        }

        fun build(): Notification {
            return Notification(
                channelId = channelId,
                smallIcon = smallIcon,
                contentTitle = contentTitle,
                contentText = contentText,
                category = category,
                priority = priority,
                autoCancel = autoCancel,
                onlyAlertOnce = onlyAlertOnce,
                contentIntent = contentIntent,
                deleteIntent = deleteIntent
            )
        }
    }
}

class NotificationManagerCompat private constructor() {
    companion object {
        @JvmStatic
        var notificationsEnabled: Boolean = true

        @JvmStatic
        fun from(context: Context): NotificationManagerCompat = NotificationManagerCompat()
    }

    fun areNotificationsEnabled(): Boolean = notificationsEnabled
}
