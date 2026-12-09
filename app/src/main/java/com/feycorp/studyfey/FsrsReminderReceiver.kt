package com.feycorp.studyfey

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Fires exact FSRS spaced-repetition flashcard review notifications scheduled via AlarmManager
 * (with allowWhileIdle support) so short-interval learning steps (1m, 6m, 10m) and multi-day
 * reviews arrive on time even when the screen is off.
 */
class FsrsReminderReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        ensureNotificationChannel(context)

        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, DEFAULT_NOTIFICATION_ID)
        val title = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }
            ?: "StudyFey Review Due"
        val body = intent.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() }
            ?: "A flashcard is ready to review."
        val deckId = intent.getStringExtra(EXTRA_DECK_ID).orEmpty()
        val cardId = intent.getStringExtra(EXTRA_CARD_ID).orEmpty()

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_OPEN_FSRS_CARD
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_DECK_ID, deckId)
            putExtra(EXTRA_CARD_ID, cardId)
        }

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val contentPendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            launchIntent,
            pendingFlags
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(contentPendingIntent)
            .build()

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        manager.notify(notificationId, notification)
    }

    companion object {
        const val CHANNEL_ID = "studyfey_fsrs_reminders"
        const val ACTION_OPEN_FSRS_CARD = "com.feycorp.studyfey.ACTION_OPEN_FSRS_CARD"
        const val EXTRA_NOTIFICATION_ID = "studyfey_notif_id"
        const val EXTRA_TITLE = "studyfey_notif_title"
        const val EXTRA_BODY = "studyfey_notif_body"
        const val EXTRA_DECK_ID = "studyfey_notif_deck_id"
        const val EXTRA_CARD_ID = "studyfey_notif_card_id"
        private const val DEFAULT_NOTIFICATION_ID = 42001

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "FSRS Study Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Exact spaced-repetition flashcard review notifications"
                enableVibration(true)
                enableLights(true)
            }
            manager.createNotificationChannel(channel)
        }
    }
}
