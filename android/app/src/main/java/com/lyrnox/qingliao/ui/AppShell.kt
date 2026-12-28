package com.lyrnox.qingliao.ui

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.os.SystemClock
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.activity.ComponentDialog
import androidx.compose.runtime.rememberCompositionContext
import androidx.compose.ui.platform.ComposeView
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.lyrnox.qingliao.QingliaoApplication
import com.lyrnox.qingliao.core.AppContainer
import com.lyrnox.qingliao.core.ui.Avatar
import com.lyrnox.qingliao.core.ui.ConnectionBanner
import com.lyrnox.qingliao.core.ui.EmptyState
import com.lyrnox.qingliao.core.ui.ErrorState
import com.lyrnox.qingliao.core.ui.LoadingState
import com.lyrnox.qingliao.core.ui.QingliaoIcons
import com.lyrnox.qingliao.data.model.AuthState
import com.lyrnox.qingliao.data.model.MediaRef
import com.lyrnox.qingliao.feature.call.CallCenter
import com.lyrnox.qingliao.feature.call.ChooseCallDialog
import com.lyrnox.qingliao.feature.call.IncomingCallDialog
import com.lyrnox.qingliao.core.network.isDirectRoom
import com.lyrnox.qingliao.feature.call.DialRequest
import com.lyrnox.qingliao.feature.chat.ui.ChatDeliveryState
import com.lyrnox.qingliao.feature.chat.ui.ChatIcons
import com.lyrnox.qingliao.feature.call.CallOverlay
import com.lyrnox.qingliao.feature.call.CallSession
import com.lyrnox.qingliao.feature.call.CallUiState
import com.lyrnox.qingliao.feature.chat.ChatViewModel
import com.lyrnox.qingliao.feature.chat.RepositoryChatRuntime
import com.lyrnox.qingliao.feature.chat.ui.ChatRoute
import com.lyrnox.qingliao.feature.chat.ui.ForwardTextDialog
import com.lyrnox.qingliao.feature.chat.ui.ChatUiMessage
import com.lyrnox.qingliao.feature.chat.ui.toMediaRefOrNull
import com.lyrnox.qingliao.feature.chat.ui.formatFileSize
import com.lyrnox.qingliao.feature.contacts.ContactsPane
import com.lyrnox.qingliao.feature.home.JoinRoomDialogContent
import com.lyrnox.qingliao.feature.media.ExoPlayerAudioEngine
import com.lyrnox.qingliao.feature.media.ImageLoader
import com.lyrnox.qingliao.feature.media.MediaViewer
import com.lyrnox.qingliao.feature.media.VoiceMessageButton
import com.lyrnox.qingliao.feature.media.VoicePlaybackController
import com.lyrnox.qingliao.feature.media.VoiceRecorder
import com.lyrnox.qingliao.feature.media.formatPlaybackTime
import com.lyrnox.qingliao.feature.home.QIcon
import com.lyrnox.qingliao.feature.home.QIconType
import com.lyrnox.qingliao.feature.settings.SettingsPane
import com.lyrnox.qingliao.ui.auth.RepositoryAuthRoute
import com.lyrnox.qingliao.ui.home.RepositoryChatsPane
import com.lyrnox.qingliao.ui.navigation.AppShellState
import com.lyrnox.qingliao.ui.navigation.AppShellViewModel
import com.lyrnox.qingliao.ui.navigation.BootState
import com.lyrnox.qingliao.ui.navigation.HomeTab
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.core.content.ContextCompat
import java.io.File
import org.json.JSONObject
import org.webrtc.EglBase
import org.webrtc.VideoTrack

/**
 * 2.0 统一 App 壳（T6）：
 * - 启动迁移（StorageGate / AppContainer.storageReady）与迁移失败阻断页；
 * - AuthRepository.authState 驱动欢迎页 ↔ 首页；登录入口走 RepositoryAuthRoute（不创建旧 MainViewModel）；
 * - 手机单栏：底部三 Tab 首页 + 全屏聊天；宽屏（≥ 840dp）：导航栏 + 列表 + 右栏聊天双栏；
 * - 三 Tab 注入 RepositoryChatsPane / ContactsPane / SettingsPane；聊天注入 RepositoryChatRuntime + ChatViewModel；
 * - 媒体查看为 Activity 内全屏覆盖层；深链 pendingJoinRoom 走 JoinRoomDialogContent（ChatRepository.joinRoom）；
 * - 返回键顺序：媒体 → 聊天 → 首页；宽屏保留当前聊天，仅清空右栏。
 */
@Composable
fun AppShell(
    viewModel: AppShellViewModel,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val container = remember(context) {
        (context.applicationContext as QingliaoApplication).container
    }

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        val wide = maxWidth >= WIDE_BREAKPOINT_DP.dp
        LaunchedEffect(wide) { viewModel.onWideChanged(wide) }

        when {
            !state.storageReady -> {
                if (state.bootState == BootState.FAILED) {
                    MigrationFailedScreen(
                        canRetry = state.canRetryMigration,
                        onRetry = viewModel::retryMigration,
                    )
                } else {
                    BootScreen("正在准备本地数据…")
                }
            }

            state.authRestoring -> BootScreen("正在恢复会话…")

            !state.signedIn -> {
                AuthScreenWithNotice(
                    notice = state.authNotice,
                    container = container,
                    authEpoch = state.authEpoch,
                    onAuthenticated = viewModel::onAuthenticated,
                )
            }

            else -> {
                val activeRoom = state.activeRoomId
                when {
                    wide -> WideHome(
                        state = state,
                        viewModel = viewModel,
                        container = container,
                    )
                    activeRoom != null -> {
                        BackHandler { viewModel.closeConversation() }
                        Surface(
                            modifier = Modifier.fillMaxSize(),
                            color = MaterialTheme.colorScheme.background,
                        ) {
                            key(activeRoom, state.chatEpoch) {
                                RepositoryChatPane(
                                    container = container,
                                    chatScope = viewModel.chatScope,
                                    roomId = activeRoom,
                                    chatEpoch = state.chatEpoch,
                                    showBack = true,
                                    onBack = viewModel::closeConversation,
                                    onOpenMedia = viewModel::openMedia,
                                )
                            }
                        }
                    }
                    else -> NarrowHome(
                        state = state,
                        viewModel = viewModel,
                    )
                }
            }
        }

        // 媒体查看覆盖层：不销毁聊天状态；返回键先关媒体。
        val media = state.mediaViewer
        if (media != null && state.storageReady && state.signedIn) {
            val mediaFocus = remember { FocusRequester() }
            val focusManager = LocalFocusManager.current
            val keyboard = LocalSoftwareKeyboardController.current
            LaunchedEffect(media) {
                focusManager.clearFocus(force = true)
                keyboard?.hide()
                mediaFocus.requestFocus()
            }
            Box(
                Modifier.fillMaxSize().background(Color.Black)
                    .focusRequester(mediaFocus).focusable(),
            ) {
                // 遮挡层与播放器是兄弟节点，不在 Slider 的事件传播链中消费手势。
                Box(Modifier.fillMaxSize().pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) awaitPointerEvent().changes.forEach { it.consume() }
                    }
                })
                MediaViewer(
                    ref = media,
                    onClose = viewModel::closeMedia,
                    fileLoader = container.mediaRepository.fileLoader,
                )
            }
        }

        // 深链加入房间：已登录后消费 pendingJoinRoom；取消即清除，不重复弹出。
        val pendingJoin = state.pendingJoinRoom
        if (state.storageReady && state.signedIn && pendingJoin != null) {
            JoinRoomDialogContent(
                initialRoomId = pendingJoin,
                onDismiss = viewModel::consumePendingJoin,
                onJoined = { joinedRoomId ->
                    viewModel.consumePendingJoin()
                    viewModel.openConversation(joinedRoomId)
                },
                submit = { roomId, password, onDone ->
                    viewModel.joinRoom(roomId, password, onDone)
                },
            )
        }
    }
}

private const val WIDE_BREAKPOINT_DP = 840

private val HomeTab.label: String
    get() = when (this) {
        HomeTab.CHATS -> "消息"
        HomeTab.CALLS -> "通话"
        HomeTab.CONTACTS -> "联系人"
        HomeTab.SETTINGS -> "我的"
    }

private val HomeTab.subtitle: String
    get() = when (this) {
        HomeTab.CHATS -> "会话与消息"
        HomeTab.CALLS -> "语音与视频"
        HomeTab.CONTACTS -> "双人私聊与共享会话"
        HomeTab.SETTINGS -> "资料与设置"
    }

private fun HomeTab.icon() = when (this) {
    HomeTab.CALLS -> null
    HomeTab.CHATS -> QIconType.CHATS
    HomeTab.CONTACTS -> QIconType.CONTACTS
    HomeTab.SETTINGS -> QIconType.PROFILE
}

// ---------------------------------------------------------------------- 启动 / 登录

@Composable
private fun BootScreen(text: String) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    0f to colors.primaryContainer.copy(alpha = 0.85f),
                    0.5f to colors.background,
                    1f to colors.background,
                )
            )
            .systemBarsPadding(),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                modifier = Modifier
                    .size(84.dp)
                    .clip(RoundedCornerShape(28.dp))
                    .background(Brush.linearGradient(listOf(colors.primary, colors.tertiary))),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = QingliaoIcons.Send,
                    contentDescription = null,
                    tint = colors.onPrimary,
                    modifier = Modifier.size(38.dp),
                )
            }
            Spacer(Modifier.height(18.dp))
            Text(
                text = "轻聊",
                fontSize = 30.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 3.sp,
                color = colors.onBackground,
            )
            Spacer(Modifier.height(18.dp))
            LoadingState(text = text)
        }
    }
}

@Composable
private fun MigrationFailedScreen(canRetry: Boolean, onRetry: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding()
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            ErrorState(
                message = "本地数据升级失败",
                onRetry = if (canRetry) onRetry else null,
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                text = "旧数据已保留，请重试或重启应用。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
    }
}

@Composable
private fun AuthScreenWithNotice(
    notice: String?,
    container: AppContainer,
    authEpoch: Int,
    onAuthenticated: () -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        RepositoryAuthRoute(
            container = container,
            authEpoch = authEpoch,
            onAuthenticated = onAuthenticated,
        )
        if (!notice.isNullOrBlank()) {
            Surface(
                color = MaterialTheme.colorScheme.errorContainer,
                contentColor = MaterialTheme.colorScheme.onErrorContainer,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 8.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                Text(
                    text = notice,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
        }
    }
}

// ---------------------------------------------------------------------- 首页

@Composable
private fun NarrowHome(
    state: AppShellState,
    viewModel: AppShellViewModel,
) {
    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            AppTopBar(tab = state.tab, nickname = state.nickname, openProfile = { viewModel.selectTab(HomeTab.SETTINGS) })
        },
        bottomBar = {
            AppBottomBar(
                activeTab = state.tab,
                unreadTotal = state.unreadTotal,
                onTabSelected = viewModel::selectTab,
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            MigrationBanner(state = state, viewModel = viewModel)
            Box(Modifier.fillMaxSize()) {
                HomeTabContent(tab = state.tab, onOpenConversation = viewModel::openConversation)
            }
        }
    }
}

@Composable
private fun WideHome(
    state: AppShellState,
    viewModel: AppShellViewModel,
    container: AppContainer,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxSize().background(
            Brush.linearGradient(listOf(colors.surfaceContainerHigh, colors.background, colors.secondaryContainer.copy(alpha = 0.38f)))
        ).padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        AppNavigationRail(
            activeTab = state.tab,
            unreadTotal = state.unreadTotal,
            onTabSelected = viewModel::selectTab,
        )
        Surface(
            color = colors.surface,
            modifier = Modifier.width(340.dp).fillMaxHeight(),
            shape = MaterialTheme.shapes.extraLarge,
            shadowElevation = 2.dp,
        ) {
            Column(Modifier.fillMaxSize()) {
                AppTopBar(tab = state.tab, nickname = state.nickname, openProfile = { viewModel.selectTab(HomeTab.SETTINGS) })
                MigrationBanner(state = state, viewModel = viewModel)
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    HomeTabContent(
                        tab = state.tab,
                        onOpenConversation = viewModel::openConversation,
                        selectedRoomId = state.activeRoomId,
                    )
                }
            }
        }
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight()
                .clip(MaterialTheme.shapes.extraLarge)
                .background(colors.surfaceContainerLowest),
        ) {
            val roomId = state.activeRoomId
            if (roomId != null) {
                BackHandler { viewModel.closeConversation() }
                key(roomId, state.chatEpoch) {
                    RepositoryChatPane(
                        container = container,
                        chatScope = viewModel.chatScope,
                        roomId = roomId,
                        chatEpoch = state.chatEpoch,
                        showBack = false,
                        onBack = viewModel::closeConversation,
                        onOpenMedia = viewModel::openMedia,
                    )
                }
            } else {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    EmptyState(
                        title = "选择一个会话开始聊天",
                        subtitle = "从左侧列表选择会话，消息会显示在这里。",
                        icon = QingliaoIcons.List,
                    )
                }
            }
        }
    }
}

@Composable
private fun MigrationBanner(state: AppShellState, viewModel: AppShellViewModel) {
    val notice = state.migrationNotice ?: return
    ConnectionBanner(
        text = notice,
        actionLabel = if (state.canRetryMigration) "重试" else "知道了",
        onAction = {
            if (state.canRetryMigration) viewModel.retryMigration() else viewModel.dismissMigrationNotice()
        },
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
    )
}

@Composable
private fun HomeTabContent(
    tab: HomeTab,
    onOpenConversation: (String) -> Unit,
    selectedRoomId: String? = null,
) {
    val holder = rememberSaveableStateHolder()
    var previous by remember { mutableStateOf(tab) }
    val direction = remember(tab) { tab.ordinal.compareTo(previous.ordinal) }
    val reveal = remember(tab) { Animatable(if (direction == 0) 1f else 0f) }
    LaunchedEffect(tab) {
        previous = tab
        reveal.animateTo(1f, tween(230, easing = FastOutSlowInEasing))
    }
    // Animate the new pane only, so the old pane releases its listeners immediately.
    Box(Modifier.fillMaxSize().graphicsLayer {
        alpha = 0.35f + 0.65f * reveal.value
        translationX = direction * 14.dp.toPx() * (1f - reveal.value)
    }) {
        holder.SaveableStateProvider(tab.name) {
            when (tab) {
                HomeTab.CALLS -> CallCenter(onOpenConversation)
                HomeTab.CHATS -> RepositoryChatsPane(onOpenConversation = onOpenConversation, selectedRoomId = selectedRoomId)
                HomeTab.CONTACTS -> ContactsPane(onOpenConversation = onOpenConversation)
                HomeTab.SETTINGS -> SettingsPane(onOpenConversation = onOpenConversation)
            }
        }
    }
}

@Composable
private fun AppTopBar(tab: HomeTab, nickname: String, openProfile: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        color = colors.surface,
        contentColor = colors.onSurface,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .heightIn(min = 64.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier.size(48.dp).clip(CircleShape).then(
                    if (tab == HomeTab.SETTINGS) Modifier
                    else Modifier.clickable(onClick = openProfile)
                        .semantics { contentDescription = "打开个人资料" }
                ),
                contentAlignment = Alignment.Center,
            ) {
                Avatar(name = nickname.ifBlank { "轻聊" }, size = 44.dp, useUserAvatar = true)
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    text = if (tab == HomeTab.CHATS) "轻聊" else tab.label,
                    style = MaterialTheme.typography.headlineMedium,
                    color = colors.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = if (tab == HomeTab.CHATS) {
                        nickname.ifBlank { "未设置昵称" }
                    } else {
                        tab.subtitle
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun AppTabIcon(tab: HomeTab, unreadTotal: Int) {
    val colors = MaterialTheme.colorScheme
    BadgedBox(
        badge = {
            if (tab == HomeTab.CHATS && unreadTotal > 0) {
                Badge(
                    containerColor = colors.error,
                    contentColor = colors.onError,
                    modifier = Modifier.clearAndSetSemantics {
                        contentDescription = "未读消息 $unreadTotal 条"
                    },
                ) {
                    Text(if (unreadTotal > 99) "99+" else unreadTotal.toString())
                }
            }
        },
    ) {
        val icon = tab.icon()
        if (icon != null) QIcon(icon, size = 24.dp) else Icon(ChatIcons.Phone, null, Modifier.size(24.dp))
    }
}

@Composable
private fun AppBottomBar(
    activeTab: HomeTab,
    unreadTotal: Int,
    onTabSelected: (HomeTab) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val tabs = HomeTab.entries
    val position = animateFloatAsState(
        activeTab.ordinal.toFloat(),
        animationSpec = spring(dampingRatio = 0.88f, stiffness = 520f),
        label = "导航选中位置",
    )
    Box(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 14.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            color = colors.surface,
            shape = RoundedCornerShape(31.dp),
            shadowElevation = 5.dp,
            modifier = Modifier.widthIn(max = 500.dp).fillMaxWidth(),
        ) {
            Row(
                Modifier.padding(6.dp).selectableGroup().drawBehind {
                    val cellWidth = size.width / tabs.size
                    val index = if (layoutDirection == LayoutDirection.Rtl) tabs.lastIndex - position.value else position.value
                    val inset = 2.dp.toPx()
                    drawRoundRect(
                        color = colors.primaryContainer,
                        topLeft = Offset(index * cellWidth + inset, 0f),
                        size = Size(cellWidth - 2 * inset, size.height),
                        cornerRadius = CornerRadius(24.dp.toPx()),
                    )
                },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                tabs.forEach { tab ->
                    val selected = tab == activeTab
                    val interactions = remember(tab) { MutableInteractionSource() }
                    val pressed by interactions.collectIsPressedAsState()
                    val scale = animateFloatAsState(
                        when { pressed -> 0.91f; selected -> 1.04f; else -> 1f },
                        spring(dampingRatio = 0.82f, stiffness = 650f),
                        label = "导航图标反馈",
                    )
                    val tint = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant
                    Column(
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(24.dp))
                            .selectable(
                                selected = selected,
                                interactionSource = interactions,
                                indication = null,
                                role = Role.Tab,
                                onClick = { onTabSelected(tab) },
                            )
                            .heightIn(min = 58.dp).padding(vertical = 5.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                    ) {
                        Box(Modifier.graphicsLayer { scaleX = scale.value; scaleY = scale.value }) {
                            CompositionLocalProvider(LocalContentColor provides tint) {
                                AppTabIcon(tab, unreadTotal)
                            }
                        }
                        Text(
                            tab.label, color = tint,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AppNavigationRail(
    activeTab: HomeTab,
    unreadTotal: Int,
    onTabSelected: (HomeTab) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    NavigationRail(
        containerColor = colors.surface,
        modifier = Modifier.fillMaxHeight().width(80.dp).clip(MaterialTheme.shapes.extraLarge),
    ) {
        Spacer(Modifier.height(8.dp))
        HomeTab.entries.forEach { tab ->
            val selected = tab == activeTab
            NavigationRailItem(
                selected = selected,
                onClick = { onTabSelected(tab) },
                modifier = Modifier.padding(vertical = 4.dp),
                icon = { AppTabIcon(tab, unreadTotal) },
                label = { Text(tab.label, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium) },
                colors = NavigationRailItemDefaults.colors(
                    selectedIconColor = colors.onPrimary,
                    indicatorColor = colors.primary,
                    selectedTextColor = colors.primary,
                    unselectedIconColor = colors.onSurfaceVariant,
                    unselectedTextColor = colors.onSurfaceVariant,
                ),
            )
        }
    }
}

// ---------------------------------------------------------------------- 聊天 / 媒体

@Composable
private fun RepositoryChatPane(
    container: AppContainer,
    chatScope: kotlinx.coroutines.CoroutineScope,
    roomId: String,
    chatEpoch: Int,
    showBack: Boolean,
    onBack: () -> Unit,
    onOpenMedia: (MediaRef) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // 每次进入聊天使用独立 epoch：新 Controller/ViewModel，避免复用已 release 的房间状态。
    val authState by container.authRepository.authState.collectAsStateWithLifecycle()
    val selfId = (authState as? AuthState.SignedIn)?.profile?.id.orEmpty()
    val direct = roomId.isDirectRoom()
    val repository = if (direct) container.directStore.forIdentity(selfId) ?: return else container.chatRepository
    val factory = remember(repository, roomId, chatEpoch) {
        RepositoryChatRuntime.factory(repository, roomId, chatScope)
    }
    val chatViewModel: ChatViewModel = viewModel(
        key = "repo_chat:$selfId:$roomId:$chatEpoch",
        factory = factory,
    )
    val activity = context as? Activity
    DisposableEffect(chatViewModel, activity) {
        onDispose {
            if (activity?.isChangingConfigurations != true) {
                chatViewModel.release()
            }
        }
    }

    // 语音气泡内播放：全局单播放，不跳转全屏。
    val voiceController = remember(container, roomId) {
        VoicePlaybackController(
            scope = scope,
            resolveFile = { room, messageId ->
                loadVoiceFile(container, room, messageId)
            },
            engineFactory = { ExoPlayerAudioEngine(context) },
        )
    }
    DisposableEffect(voiceController) {
        onDispose { voiceController.release() }
    }

    // 录音：最长 60 秒，停止后自动上传为语音消息。
    val recorder = remember { VoiceRecorder(context) }
    var recording by remember { mutableStateOf(false) }
    var requestingMic by remember { mutableStateOf(false) }
    var callSession by remember { mutableStateOf<CallSession?>(null) }
    var pendingDial by remember { mutableStateOf<DialRequest?>(null) }
    var recordSeconds by remember { mutableIntStateOf(0) }
    var recordStartedAt by remember { mutableLongStateOf(0L) }
    val finishRecording: (Boolean) -> Unit = { cancelled ->
        if (recording) {
            val result = if (cancelled) {
                recorder.cancel()
                null
            } else {
                recorder.stop()
            }
            recording = false
            recordSeconds = 0
            if (cancelled) {
                // 取消不发送。
            } else if (result == null) {
                Toast.makeText(context, "录音时间太短", Toast.LENGTH_SHORT).show()
            } else {
                val (file, seconds) = result
                scope.launch {
                    val prepared = container.mediaRepository.prepareRecording(file, seconds).getOrNull()
                    if (prepared == null) {
                        Toast.makeText(context, "语音处理失败", Toast.LENGTH_SHORT).show()
                    } else {
                        val sent = repository.sendAttachment(roomId, prepared)
                        if (sent.isFailure) {
                            Toast.makeText(context, sent.exceptionOrNull()?.message ?: "语音发送失败", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        }
    }
    val startRecording: () -> Unit = start@{
        if (pendingDial != null || callSession != null || recording) return@start
        voiceController.stop()
        val started = recorder.start()
        started.fold(
            onSuccess = {
                recording = true
                recordSeconds = 0
                recordStartedAt = SystemClock.elapsedRealtime()
            },
            onFailure = { Toast.makeText(context, it.message ?: "无法开始录音", Toast.LENGTH_SHORT).show() },
        )
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        requestingMic = false
        if (granted) startRecording() else Toast.makeText(context, "需要麦克风权限才能录音", Toast.LENGTH_SHORT).show()
    }
    var showAttachMenu by remember { mutableStateOf(false) }
    val attachPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            scope.launch {
                val prepared = container.mediaRepository.prepareFromUri(uri).getOrNull()
                if (prepared == null) {
                    Toast.makeText(context, "无法读取文件", Toast.LENGTH_SHORT).show()
                } else {
                    val sent = repository.sendAttachment(roomId, prepared)
                    if (sent.isFailure) {
                        Toast.makeText(context, sent.exceptionOrNull()?.message ?: "发送失败", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }
    LaunchedEffect(recording) {
        if (!recording) return@LaunchedEffect
        while (recording) {
            delay(200)
            recordSeconds = ((SystemClock.elapsedRealtime() - recordStartedAt) / 1000L).toInt().coerceAtLeast(0)
            if (recordSeconds >= 60) {
                finishRecording(false)
                break
            }
        }
    }
    DisposableEffect(Unit) {
        onDispose { recorder.cancel() }
    }

    var localCallTrack by remember { mutableStateOf<VideoTrack?>(null) }
    var localCallEgl by remember { mutableStateOf<EglBase.Context?>(null) }
    var decliningCall by remember(roomId) { mutableStateOf(false) }
    var pendingCall by remember { mutableStateOf<JSONObject?>(null) }
    var choosing by remember { mutableStateOf<String?>(null) }
    var existing by remember { mutableStateOf<JSONObject?>(null) }
    var activeTitle by remember { mutableStateOf("") }
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    val beginCall: (DialRequest) -> Unit = begin@{ dial ->
        if (recording || requestingMic || callSession != null) return@begin
        voiceController.stop()
        activeTitle = dial.title
        val session = CallSession(context, container.api, roomId, selfId, dial.kind,
            callIdOrNull = dial.callId, targetId = dial.target)
        session.listener = object : CallSession.Listener {
            override fun onLocalVideo(track: VideoTrack?, eglContext: EglBase.Context?) {
                if (callSession !== session) return
                localCallTrack = track
                localCallEgl = eglContext
            }
        }
        callSession = session
        pendingCall = null
        session.start()
    }
    val callPermissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        val dial = pendingDial
        pendingDial = null
        if (dial != null && grants.isNotEmpty() && grants.values.all { it }) beginCall(dial)
        else Toast.makeText(context, "请允许本次通话所需的设备权限", Toast.LENGTH_SHORT).show()
    }
    val chooseCall: (String) -> Unit = { kind ->
        if (recording || requestingMic) {
            Toast.makeText(context, "请先发送或取消当前录音", Toast.LENGTH_SHORT).show()
        } else choosing = kind
    }
    val requestCall: (DialRequest) -> Unit = { dial ->
        choosing = null
        if (!recording && !requestingMic && pendingDial == null && callSession == null) {
            val needed = if (dial.kind == "video") {
                arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
            } else arrayOf(Manifest.permission.RECORD_AUDIO)
            val missing = needed.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
            if (missing.isEmpty()) beginCall(dial) else {
                pendingDial = dial
                callPermissions.launch(missing.toTypedArray())
            }
        }
    }
    val currentCall by rememberUpdatedState(callSession)
    DisposableEffect(Unit) { onDispose { currentCall?.stop() } }

    // Cancel any outstanding snapshot while declining so it cannot restore the invitation.
    LaunchedEffect(roomId, chatEpoch, lifecycle, callSession, pendingDial, decliningCall) {
        if (callSession != null || pendingDial != null || decliningCall) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            var interval = 3000L
            while (isActive) {
                try {
                    val call = container.api.callApi(roomId, "call-state", null, null).optJSONObject("call")
                    if (!isActive) break
                    existing = call
                    pendingCall = call?.takeIf { it.optBoolean("invited") && !it.optBoolean("joined") }
                    interval = 3000L
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    interval = (interval * 2).coerceAtMost(30000L)
                }
                delay(interval)
            }
        }
    }

    Box(Modifier.fillMaxSize()) {
    val openAttachment: (ChatUiMessage) -> Unit = { message ->
        message.toMediaRefOrNull(roomId)?.let(onOpenMedia)
    }
    ChatRoute(
        viewModel = chatViewModel,
        currentUserId = selfId,
        forwardDialog = { source, dismiss ->
            ForwardTextDialog(repository, source, dismiss)
        },
        showBack = showBack,
        onBack = onBack,
        onOpenMedia = openAttachment,
        mediaContent = { message ->
            ChatMediaContent(
                container = container,
                message = message,
                fallbackRoomId = roomId,
                voiceController = voiceController,
                recording = recording,
            )
        },
        onAttachClick = { showAttachMenu = true },
        onMicClick = mic@{
            if (requestingMic || pendingDial != null || callSession != null) return@mic
            if (recording) {
                finishRecording(false)
            } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                startRecording()
            } else {
                requestingMic = true
                micPermission.launch(Manifest.permission.RECORD_AUDIO)
            }
        },
        onStopRecording = { finishRecording(false) },
        onCancelRecording = { finishRecording(true) },
        onShareRoom = {
            val link = if (roomId == "lobby") "https://chat.lyrnox.com/" else "https://chat.lyrnox.com/?room=$roomId"
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("轻聊房间", link))
            Toast.makeText(context, "房间链接已复制", Toast.LENGTH_SHORT).show()
        },
        onVoiceCall = { chooseCall("audio") },
        onVideoCall = { chooseCall("video") },
        recording = recording,
        recordSeconds = recordSeconds,
    )
    }

    if (showAttachMenu) {
        AlertDialog(
            onDismissRequest = { showAttachMenu = false },
            title = { Text("发送内容") },
            text = {
                Column(Modifier.fillMaxWidth()) {
                    listOf(
                        "图片" to "image/*",
                        "视频" to "video/*",
                        "文件" to "*/*",
                    ).forEach { (label, mime) ->
                        TextButton(
                            onClick = {
                                showAttachMenu = false
                                attachPicker.launch(mime)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text(label) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showAttachMenu = false }) { Text("取消") }
            },
        )
    }

    val invite = pendingCall
    val choice = choosing
    if (choice != null && invite == null && callSession == null && pendingDial == null) {
        val chat by chatViewModel.state.collectAsStateWithLifecycle()
        val title = chat.roomName.ifBlank { if (roomId == "lobby") "公共大厅" else "会话通话" }
        ChooseCallDialog(choice, title, chat.members, selfId, existing, { choosing = null }, direct = direct, dial = requestCall)
    }
    if (invite != null && callSession == null && pendingDial == null) {
        val chat by chatViewModel.state.collectAsStateWithLifecycle()
        val inviteKind = invite.optString("kind", "audio")
        val owner = invite.optString("owner")
        val caller = chat.members.firstOrNull { it.id == owner }?.nickname ?: "在线成员"
        val id = invite.optString("id")
        IncomingCallDialog(
            recording = recording || requestingMic,
            caller = caller, owner = owner, video = inviteKind == "video", declining = decliningCall,
            onAccept = {
                if (!decliningCall && pendingCall?.optString("id") == id) {
                    pendingCall = null
                    requestCall(DialRequest(inviteKind, caller, callId = id))
                }
            },
            onDecline = {
                if (!decliningCall && pendingCall?.optString("id") == id) {
                    decliningCall = true
                    scope.launch {
                        try {
                            container.api.callApi(roomId, "call-decline", JSONObject().put("callId", id), null)
                            if (pendingCall?.optString("id") == id) pendingCall = null
                            if (existing?.optString("id") == id) existing = null
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            Toast.makeText(context, "未能确认拒绝，请稍后重试", Toast.LENGTH_SHORT).show()
                        } finally {
                            decliningCall = false
                        }
                    }
                }
            },
        )
    }
    val activeCall = callSession
    if (activeCall != null) {
        ActiveCallOverlay(
            session = activeCall,
            peerName = activeTitle,
            localTrack = localCallTrack,
            localEgl = localCallEgl,
            onEnd = {
                existing = null
                activeCall.stop()
                callSession = null
                localCallTrack = null
                localCallEgl = null
            },
        )
    }
}

// Compose 1.7's width-unconstrained Dialog fixes its window to screenHeightDp,
// which can exclude system bars. Let Android measure the actual window instead.
@Composable
internal fun FullScreenCallWindow(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val parent = rememberCompositionContext()
    val currentContent by rememberUpdatedState(content)
    DisposableEffect(context, parent) {
        val dialog = ComponentDialog(context, com.lyrnox.qingliao.R.style.Theme_Qingliao_Call)
        dialog.setCancelable(false)
        val window = checkNotNull(dialog.window)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        val view = ComposeView(dialog.context).apply {
            setParentCompositionContext(parent)
            setContent { currentContent() }
        }
        dialog.setContentView(view)
        dialog.show()
        val match = android.view.ViewGroup.LayoutParams.MATCH_PARENT
        window.setLayout(match, match)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        onDispose {
            dialog.dismiss()
            view.disposeComposition()
        }
    }
}

@Composable
private fun ActiveCallOverlay(
    session: CallSession,
    peerName: String,
    localTrack: VideoTrack?,
    localEgl: EglBase.Context?,
    onEnd: () -> Unit,
) {
    val state by session.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val projection = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == android.app.Activity.RESULT_OK) result.data?.let(session::requestSharing)
    }
    LaunchedEffect(state.phase) {
        if (state.phase == com.lyrnox.qingliao.feature.call.CallPhase.ENDED) {
            delay(900)
            onEnd()
        }
    }
    FullScreenCallWindow {
        CallOverlay(
            state = state,
            peerName = peerName,
            localTrack = localTrack,
            localEgl = localEgl,
            onToggleMic = { session.toggleMic() },
            onToggleCamera = { session.toggleCamera() },
            onShare = {
                if (state.sharing) session.stopSharing()
                else if (!state.sharePending) {
                    try {
                        val manager = context.getSystemService(android.media.projection.MediaProjectionManager::class.java)
                        projection.launch(manager.createScreenCaptureIntent())
                    } catch (_: Exception) {
                        Toast.makeText(context, "当前设备无法启动屏幕共享", Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onEnd = onEnd,
        )
    }
}

/** 语音文件加载统一走媒体缓存；缓存层自身在 IO 线程执行下载与写盘。 */
private suspend fun loadVoiceFile(
    container: AppContainer,
    roomId: String,
    messageId: String,
): Result<File> = container.mediaRepository.ensureCached(roomId, messageId, "audio")

@Composable
private fun ChatMediaContent(
    container: AppContainer,
    message: ChatUiMessage,
    fallbackRoomId: String,
    voiceController: VoicePlaybackController,
    recording: Boolean,
) {
    val colors = MaterialTheme.colorScheme
    val tint = when {
        message.mine && message.delivery == ChatDeliveryState.FAILED -> colors.onErrorContainer
        message.mine -> colors.onPrimaryContainer
        else -> colors.onSurface
    }
    val room = message.roomId.ifBlank { fallbackRoomId }
    if (message.isOutbox || message.id.isBlank()) {
        ChatMediaSlotCard(
            title = when (message.kind) {
                "audio" -> "语音消息"
                "image" -> "图片"
                "video" -> "视频"
                "file" -> message.filename.ifBlank { "文件" }
                else -> "媒体"
            },
            subtitle = message.localError ?: "正在发送…",
            tint = tint,
        )
        return
    }
    if (message.kind == "audio" && message.mime.isBlank() && message.size <= 0L) {
        ChatMediaSlotCard(title = "语音消息", subtitle = "语音文件不可用", tint = tint)
        return
    }
    when (message.kind) {
        "audio" -> VoiceMessageButton(
            controller = voiceController,
            recording = recording,
            roomId = room,
            messageId = message.id,
            durationSeconds = message.duration,
            tint = tint,
        )
        "image" -> ChatImageThumbnail(container, message, room)
        "video" -> ChatVideoThumbnail(container, message, room)
        "file" -> ChatMediaSlotCard(
            title = message.filename.ifBlank { "文件" },
            subtitle = listOf(formatFileSize(message.size), "点击查看").filter { it.isNotBlank() }.joinToString(" · "),
            tint = tint,
        )
        else -> ChatMediaSlotCard("媒体", "点击查看", tint)
    }
}

// ChatBubble owns both tap and long press. Nested click targets swallow message actions.
@Composable
private fun ChatMediaSlotCard(title: String, subtitle: String, tint: Color) {
    Row(
        Modifier.width(220.dp).padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(tint.copy(alpha = 0.09f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(ChatIcons.File, null, Modifier.size(22.dp), tint = tint)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = tint, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                lineHeight = 19.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (subtitle.isNotBlank()) Text(subtitle, color = tint.copy(alpha = 0.78f),
                style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ChatImageThumbnail(
    container: AppContainer,
    message: ChatUiMessage,
    roomId: String,
) {
    var bitmap by remember(roomId, message.id) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(roomId, message.id) { mutableStateOf(false) }
    LaunchedEffect(message.id, roomId) {
        val result = withContext(Dispatchers.IO) {
            val file = container.mediaRepository.ensureCached(roomId, message.id, "image").getOrNull()
            if (file != null) ImageLoader.decodeSampled(file, 720) else null
        }
        if (result != null) bitmap = result else failed = true
    }
    ChatThumbnail(bitmap, failed, video = false)
}

@Composable
private fun ChatVideoThumbnail(
    container: AppContainer,
    message: ChatUiMessage,
    roomId: String,
) {
    var bitmap by remember(roomId, message.id) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(roomId, message.id) { mutableStateOf(false) }
    var durationMs by remember(roomId, message.id) {
        mutableLongStateOf((message.duration * 1000.0).toLong().coerceAtLeast(0L))
    }
    LaunchedEffect(message.id, roomId) {
        val result = withContext(Dispatchers.IO) {
            val file = container.mediaRepository.ensureCached(roomId, message.id, "video").getOrNull()
                ?: return@withContext null
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(file.absolutePath)
                val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    ?.toLongOrNull() ?: 0L
                val original = retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    ?: retriever.getFrameAtTime(1_000_000L, MediaMetadataRetriever.OPTION_CLOSEST)
                val scaled = original?.let { frame ->
                    val maxSide = maxOf(frame.width, frame.height)
                    if (maxSide <= 720) frame else {
                        val scale = 720f / maxSide.toFloat()
                        Bitmap.createScaledBitmap(
                            frame,
                            (frame.width * scale).toInt().coerceAtLeast(1),
                            (frame.height * scale).toInt().coerceAtLeast(1),
                            true,
                        ).also { if (it !== frame) frame.recycle() }
                    }
                }
                scaled to duration
            } catch (_: Throwable) {
                null
            } finally {
                runCatching { retriever.release() }
            }
        }
        if (result != null) {
            bitmap = result.first
            if (result.second > 0L) durationMs = result.second
            failed = result.first == null
        } else {
            failed = true
        }
    }
    ChatThumbnail(bitmap, failed, video = true, durationMs = durationMs)
}

@Composable
internal fun ChatThumbnail(bitmap: Bitmap?, failed: Boolean, video: Boolean, durationMs: Long = 0L) {
    val colors = MaterialTheme.colorScheme
    val label = if (video) "视频" else "图片"
    val scrim = Color(0xFF112622).copy(alpha = 0.72f)
    Box(
        Modifier.width(220.dp).height(170.dp).clip(RoundedCornerShape(14.dp))
            .background(Brush.linearGradient(listOf(colors.surfaceContainerHigh, colors.secondaryContainer))),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap == null) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                if (failed) {
                    Icon(if (video) ChatIcons.Video else ChatIcons.Image, null,
                        modifier = Modifier.size(28.dp), tint = colors.onSurfaceVariant)
                } else {
                    CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                }
                Text(
                    when {
                        !failed -> "正在加载$label"
                        video -> "暂无预览，点按播放"
                        else -> "图片加载失败，点按查看"
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.onSurface,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 12.dp),
                )
            }
        } else {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = if (video) "视频预览，点击播放" else "图片消息，点击查看大图",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            if (video) {
                Box(Modifier.size(48.dp).clip(CircleShape).background(scrim), contentAlignment = Alignment.Center) {
                    Icon(ChatIcons.Play, null, Modifier.size(24.dp), tint = Color.White)
                }
                if (durationMs > 0L) Text(
                    text = formatPlaybackTime(durationMs),
                    color = Color.White,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp)
                        .clip(RoundedCornerShape(8.dp)).background(scrim)
                        .padding(horizontal = 7.dp, vertical = 3.dp),
                )
            }
        }
    }
}
