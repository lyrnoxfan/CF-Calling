package com.lyrnox.qingliao.core

import android.content.Context
import com.lyrnox.qingliao.core.notification.MessageReminders
import com.lyrnox.qingliao.data.model.AuthState
import kotlinx.coroutines.launch
import com.lyrnox.qingliao.core.network.AndroidNetworkMonitor
import com.lyrnox.qingliao.core.network.ApiClient
import com.lyrnox.qingliao.core.network.NetworkMonitor
import com.lyrnox.qingliao.core.network.QingliaoApi
import com.lyrnox.qingliao.core.network.SessionCookieStore
import com.lyrnox.qingliao.core.security.AndroidKeystoreCipher
import com.lyrnox.qingliao.core.security.CredentialCipher
import com.lyrnox.qingliao.core.storage.AppDatabase
import com.lyrnox.qingliao.core.storage.AppPreferences
import com.lyrnox.qingliao.core.storage.LegacyMigrationResult
import com.lyrnox.qingliao.core.storage.LegacyPrefsMigrator
import com.lyrnox.qingliao.core.storage.StorageGate
import com.lyrnox.qingliao.core.ui.UserAvatar
import com.lyrnox.qingliao.data.AccountRepository
import com.lyrnox.qingliao.data.AuthRepository
import com.lyrnox.qingliao.data.ChatRepository
import com.lyrnox.qingliao.data.MediaRepository
import com.lyrnox.qingliao.data.SettingsRepository
import com.lyrnox.qingliao.feature.media.MediaViewerDependencies
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * 手工依赖注入容器（DATA-CONTRACT §6.6）。
 * 进程内共享网络客户端。双人私聊使用当前身份独立的内存数据库。
 */
class AppContainer(context: Context) {
    private val appContext = context.applicationContext
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val credentialCipher: CredentialCipher = AndroidKeystoreCipher(appContext)
    val database: AppDatabase = AppDatabase.getInstance(appContext)
    val preferences: AppPreferences = AppPreferences(appContext, credentialCipher)
    val reminders = MessageReminders(appContext, preferences)
    val networkMonitor: NetworkMonitor = AndroidNetworkMonitor(appContext)
    val api: QingliaoApi = ApiClient(
        context = appContext,
        cookieStore = SessionCookieStore(appContext, credentialCipher),
    )

    private val legacyPrefs = appContext.getSharedPreferences(
        LegacyPrefsMigrator.LEGACY_PREFS,
        Context.MODE_PRIVATE,
    )
    private val migrator = LegacyPrefsMigrator(database, preferences, legacyPrefs)
    private val storageGate = StorageGate(migrator, appScope)
    val storageReady: Deferred<LegacyMigrationResult> = storageGate.start()

    val mediaRepository: MediaRepository = MediaRepository(appContext, api)
    val authRepository: AuthRepository = AuthRepository(
        api = api,
        prefs = preferences,
        scope = appScope,
        storageGate = storageGate,
    )
    val settingsRepository: SettingsRepository = SettingsRepository(preferences)
    val accountRepository: AccountRepository = AccountRepository(preferences, authRepository)
    val chatRepository: ChatRepository = ChatRepository(
        api = api,
        db = database,
        prefs = preferences,
        networkMonitor = networkMonitor,
        scope = appScope,
        authState = authRepository.authState,
        storageGate = storageGate,
        onSessionExpired = { authRepository.expireSession() },
        onUnread = reminders::show,
        clearReminder = reminders::clear,
    )

    internal val directStore = DirectStore(appContext, this, appScope)

    init {
        preferences.migrateLegacyLocalAccountIfNeeded()
        appScope.launch {
            authRepository.authState.collect { state ->
                directStore.discardIfChanged()
                if (state is AuthState.SignedOut ||
                    (state is AuthState.SignedIn && !reminders.enabled(state.profile.id))
                ) reminders.disable()
            }
        }
        UserAvatar.update(preferences.avatarPath())
        MediaViewerDependencies.fileLoaderProvider = { mediaRepository.fileLoader }
    }

    fun start() {
        storageGate.start()
    }

    /** 启动迁移失败页的“重试迁移”公开入口（幂等；成功后 storageReady 也会完成）。 */
    suspend fun retryMigration(): LegacyMigrationResult = storageGate.retry()
}
