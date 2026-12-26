package com.lyrnox.qingliao.core.notification

import android.content.Context
import androidx.room.withTransaction
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.lyrnox.qingliao.QingliaoApplication
import com.lyrnox.qingliao.core.network.ApiException
import kotlinx.coroutines.flow.first

/** 复用现有 Cookie，仅访问仍有权限的会话，后台不创建身份、不自动重入房间。 */
class ReminderWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = (applicationContext as QingliaoApplication).container
        if (!app.storageReady.await().ready) return Result.success()
        val reminders = app.reminders
        val owner = app.preferences.identity()
        val since = reminders.enabledAt
        fun allowed() = !reminders.foreground && reminders.enabled(owner) && reminders.enabledAt == since
        if (!allowed() || !reminders.permitted()) return Result.success()
        val dao = app.database.conversationDao()
        val batch = reminderBatch(dao.observeActive().first(), reminders.cursor)
        if (batch.isEmpty()) return Result.success()
        try {
            if (app.api.getSession()?.id != owner) return Result.success()
            for (id in batch) {
                if (!allowed()) break
                val page = try {
                    app.api.history(id).messages
                } catch (e: ApiException) {
                    if (e.status != 403 && e.status != 404) throw e
                    reminders.cursor = id
                    continue
                }
                val changed = app.database.withTransaction {
                    val next = dao.getById(id)?.withIncoming(page, owner, since, System.currentTimeMillis())
                    if (next == null || !allowed()) return@withTransaction false
                    dao.upsert(next)
                    true
                }
                if (changed && allowed()) reminders.show(id, owner)
                reminders.cursor = id
            }
        } catch (e: ApiException) {
            if (e.retryable && runAttemptCount < 2) return Result.retry()
        }
        return Result.success()
    }
}
