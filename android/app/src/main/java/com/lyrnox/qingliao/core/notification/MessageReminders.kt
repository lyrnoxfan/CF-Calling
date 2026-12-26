package com.lyrnox.qingliao.core.notification

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.lyrnox.qingliao.MainActivity
import com.lyrnox.qingliao.R
import com.lyrnox.qingliao.core.storage.AppPreferences
import java.time.LocalTime
import java.util.UUID
import java.util.concurrent.TimeUnit

class MessageReminders(private val context: Context, private val account: AppPreferences) {
    private val prefs = context.getSharedPreferences("message_reminders", Context.MODE_PRIVATE)
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    @Volatile var foreground = false
    val enabledAt get() = prefs.getLong("since", 0L)
    var cursor: String
        get() = prefs.getString("cursor", "").orEmpty()
        set(value) { prefs.edit().putString("cursor", value).apply() }

    internal var quietHours: QuietHours
        get() = QuietHours(
            prefs.getBoolean("quiet", false),
            prefs.getInt("quietStart", 22 * 60),
            prefs.getInt("quietEnd", 8 * 60),
        )
        set(value) {
            prefs.edit().putBoolean("quiet", value.enabled)
                .putInt("quietStart", value.start).putInt("quietEnd", value.end).apply()
        }

    fun enabled(owner: String = account.identity()) =
        owner.isNotBlank() && !account.explicitSignOut() && owner == account.identity() &&
            owner == prefs.getString("owner", null)

    fun permitted(): Boolean =
        manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    @Synchronized
    fun enable() {
        val owner = account.identity()
        if (owner.isBlank() || account.explicitSignOut()) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "新消息", NotificationManager.IMPORTANCE_DEFAULT)
        )
        if (!permitted()) return
        prefs.edit().putString("owner", owner).putLong("since", System.currentTimeMillis()).apply()
        val request = PeriodicWorkRequestBuilder<ReminderWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            CHANNEL, ExistingPeriodicWorkPolicy.KEEP, request,
        )
    }

    @Synchronized
    fun disable() {
        if (!prefs.contains("owner")) return
        clear(null)
        prefs.edit().clear().apply()
        WorkManager.getInstance(context).cancelUniqueWork(CHANNEL)
    }

    @Synchronized
    fun show(roomId: String, owner: String) {
        if (foreground || !enabled(owner) || !permitted()) return
        if (quietHours.contains(LocalTime.now().toSecondOfDay() / 60)) return
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val key = "room:$roomId"
        val token = prefs.getString(key, null) ?: UUID.randomUUID().toString()
        prefs.edit().putString(key, token).apply()
        // Intent 仅携带一次性路由标识。外部调用不能直接指定已有私聊房间。
        val target = Intent(context, MainActivity::class.java)
            .setAction(ACTION_OPEN)
            .setData(Uri.parse("qingliao-reminder://open/$token"))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(
            context, 0, target, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_chat_notification)
            .setContentTitle("轻聊")
            .setContentText("收到新消息，点按查看")
            .setContentIntent(pending)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .build()
        try {
            manager.notify(token, 1, notification)
        } catch (_: SecurityException) {
            // 权限检查后仍可能被系统撤销。
        }
    }

    @Synchronized
    fun consume(intent: Intent?): String? {
        if (intent?.action != ACTION_OPEN || !enabled()) return null
        val token = intent.data?.lastPathSegment ?: return null
        val key = prefs.all.entries.firstOrNull { it.key.startsWith("room:") && it.value == token }?.key
            ?: return null
        return key.removePrefix("room:").also { clear(it) }
    }

    @Synchronized
    fun clear(roomId: String?) {
        if (roomId == null) {
            prefs.all.keys.filter { it.startsWith("room:") }.forEach { clear(it.removePrefix("room:")) }
            return
        }
        val key = "room:$roomId"
        val token = prefs.getString(key, null) ?: return
        manager.cancel(token, 1)
        prefs.edit().remove(key).apply()
    }

    private companion object {
        const val CHANNEL = "private_messages"
        const val ACTION_OPEN = "com.lyrnox.qingliao.OPEN_REMINDER"
    }
}
