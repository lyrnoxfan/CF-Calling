package com.lyrnox.qingliao.core

import android.content.Context
import androidx.room.Room
import com.lyrnox.qingliao.core.storage.AppDatabase
import com.lyrnox.qingliao.data.ChatRepository
import com.lyrnox.qingliao.data.model.AuthState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch

/** Keep direct message rows and drafts out of the shared, on-disk legacy conversation store. */
internal class DirectStore(
    private val context: Context,
    private val container: AppContainer,
    private val appScope: CoroutineScope,
) {
    private class Cache(val owner: String, context: Context, app: AppContainer) {
        val job = SupervisorJob()
        val scope = CoroutineScope(job + Dispatchers.IO)
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        val repository = ChatRepository(
            api = app.api, db = db, prefs = app.preferences, networkMonitor = app.networkMonitor,
            scope = scope, authState = app.authRepository.authState,
            onSessionExpired = { app.authRepository.expireSession() },
        )
    }

    private var cache: Cache? = null

    @Synchronized
    fun forIdentity(id: String): ChatRepository? {
        if (id.isBlank() || currentIdentity() != id) return null
        discardIfChanged()
        return (cache ?: Cache(id, context, container).also { cache = it }).repository
    }

    private fun currentIdentity() =
        (container.authRepository.authState.value as? AuthState.SignedIn)?.profile?.id

    @Synchronized
    fun discardIfChanged() {
        val old = cache ?: return
        if (old.owner == currentIdentity()) return
        cache = null
        appScope.launch {
            try {
                old.repository.activeRoomId.value?.let { old.repository.closeRoom(it) }
            } finally {
                old.job.cancelAndJoin()
                old.db.close()
            }
        }
    }
}
