package com.lyrnox.qingliao.ui

import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.ui.test.onRoot
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performSemanticsAction
import com.lyrnox.qingliao.feature.chat.ui.BubblePosition
import com.lyrnox.qingliao.feature.chat.ui.ChatMemberRow
import com.lyrnox.qingliao.feature.chat.ui.ChatMessageBubble
import com.lyrnox.qingliao.feature.chat.ui.ChatUiMessage
import com.lyrnox.qingliao.feature.chat.ui.rememberChatPalette
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.test.core.app.ApplicationProvider
import com.lyrnox.qingliao.Conversation
import com.lyrnox.qingliao.core.notification.QuietHours
import com.lyrnox.qingliao.feature.settings.NicknameDialog
import com.lyrnox.qingliao.feature.settings.QuietHoursSettings
import com.lyrnox.qingliao.HomeTab
import com.lyrnox.qingliao.core.ui.QingliaoTheme
import com.lyrnox.qingliao.feature.auth.AuthEvent
import com.lyrnox.qingliao.feature.auth.AuthScreen
import com.lyrnox.qingliao.feature.auth.AuthUiState
import com.lyrnox.qingliao.feature.media.VoiceControls
import com.lyrnox.qingliao.feature.media.VoicePlaybackState
import com.lyrnox.qingliao.feature.media.VoiceStatus
import com.lyrnox.qingliao.feature.call.CallHistoryFeedback
import com.lyrnox.qingliao.feature.call.CallOverlay
import com.lyrnox.qingliao.feature.call.IncomingCallDialog
import com.lyrnox.qingliao.feature.call.ParticipantCaption
import com.lyrnox.qingliao.feature.call.CallUiState
import com.lyrnox.qingliao.feature.call.CallPhase
import com.lyrnox.qingliao.feature.chat.ui.ChatEmptyState
import com.lyrnox.qingliao.feature.chat.ui.ChatInputBar
import com.lyrnox.qingliao.feature.chat.ChatSearchHit
import com.lyrnox.qingliao.feature.chat.ChatSearchState
import com.lyrnox.qingliao.feature.chat.ChatUiState
import com.lyrnox.qingliao.feature.chat.ui.ChatSearchPanel
import com.lyrnox.qingliao.feature.chat.ui.toUiState
import com.lyrnox.qingliao.feature.chat.ui.ChatPalette
import com.lyrnox.qingliao.feature.chat.ui.chatPaletteFrom
import com.lyrnox.qingliao.feature.home.ChatsPaneContent
import com.lyrnox.qingliao.feature.home.HomeDialog
import com.lyrnox.qingliao.feature.home.HomeEvent
import com.lyrnox.qingliao.feature.home.HomeFilter
import com.lyrnox.qingliao.feature.home.HomeShell
import com.lyrnox.qingliao.feature.home.HomeUiState
import org.junit.Assert.assertEquals
import com.lyrnox.qingliao.core.network.ContactAction
import com.lyrnox.qingliao.core.network.DirectBook
import com.lyrnox.qingliao.core.network.DirectContact
import com.lyrnox.qingliao.feature.contacts.DirectContacts
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.ConscryptMode
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Compose UI 测试（Robolectric JVM，无需模拟器）：
 * 欢迎页、三 Tab 首页、聊天空态、深色模式。
 */
@ConscryptMode(ConscryptMode.Mode.OFF)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposeUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun compactVoicePlayerKeepsTimeAndStopInOneRowAndOffersRetry() {
        var status by mutableStateOf(VoiceStatus.IDLE)
        var retries = 0
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                VoiceControls(
                    VoicePlaybackState(status = status, positionMs = 5_000), 60_000,
                    androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
                    onToggle = { retries++ }, onStop = { status = VoiceStatus.IDLE },
                )
            }
        }
        val bounds = composeRule.onNodeWithContentDescription("播放语音").fetchSemanticsNode().boundsInRoot
        with(composeRule.density) {
            assertTrue(bounds.width <= 174.dp.toPx() && bounds.height <= 46.dp.toPx())
        }
        composeRule.onNodeWithText("1:00").assertIsDisplayed()
        composeRule.runOnIdle { status = VoiceStatus.LOADING }
        composeRule.onNodeWithContentDescription("语音加载中").assertIsNotEnabled()
        composeRule.runOnIdle { status = VoiceStatus.PLAYING }
        composeRule.onNodeWithText("0:05").assertIsDisplayed()
        val pause = composeRule.onNodeWithContentDescription("暂停语音").fetchSemanticsNode().boundsInRoot
        val stop = composeRule.onNodeWithContentDescription("停止语音").assertIsDisplayed()
        assertTrue(pause.right <= stop.fetchSemanticsNode().boundsInRoot.left)
        stop.performClick()
        composeRule.onNodeWithText("1:00").assertIsDisplayed()
        composeRule.runOnIdle { status = VoiceStatus.ERROR }
        composeRule.onNodeWithContentDescription("重试播放语音").assertIsDisplayed().performClick()
        assertEquals(1, retries)
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun recordingBlocksVoicePlaybackUntilTheMicrophoneIsReleased() {
        var recording by mutableStateOf(true)
        var starts = 0
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                VoiceControls(
                    VoicePlaybackState(), 12_000,
                    androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
                    onToggle = { starts++ }, onStop = {}, recording = recording,
                )
            }
        }
        composeRule.onNodeWithText("0:12").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("录音期间无法播放语音")
            .assertIsNotEnabled().performTouchInput { click() }
        composeRule.runOnIdle {
            assertEquals(0, starts)
            recording = false
        }
        composeRule.onNodeWithContentDescription("播放语音").performTouchInput { click() }
        composeRule.runOnIdle { assertEquals(1, starts) }
    }

    @Test
    fun narrowSearchResultsDistinguishNamesakesAndOpenTheRightMessage() {
        val hits = listOf("12345678-extra", "abcdef01-extra", "my-session").mapIndexed { index, author ->
            ChatSearchHit(
                id = "result-$index", authorId = author, nickname = "同名的朋友".repeat(5),
                snippet = "见面时间", createdAt = 1606500000000L, mine = index == 2,
            )
        }
        val state = ChatUiState(search = ChatSearchState(results = hits)).toUiState()
        var opened = ""
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                ChatSearchPanel(
                    query = "见面", results = state.searchResults, searching = false, error = null,
                    hasMore = false, loadingMore = false, palette = rememberChatPalette(),
                    onRetry = {}, onLoadMore = {}, onOpen = { opened = it.id }, modifier = Modifier.width(280.dp),
                )
            }
        }
        composeRule.onNodeWithText("#12345678").assertIsDisplayed()
        composeRule.onNodeWithText("我").assertIsDisplayed()
        composeRule.onNodeWithText("#my-sessi").assertDoesNotExist()
        composeRule.onNodeWithText("#abcdef01").assertIsDisplayed().performClick()
        composeRule.runOnIdle { assertEquals("result-1", opened) }
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun narrowBubbleTruncatesOnlyTheNameAndReservesTheShortSenderId() {
        val name = "同名的朋友".repeat(6)
        var id by mutableStateOf("12345678-extra")
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                ChatMessageBubble(
                    message = ChatUiMessage(id = "msg", nickname = name, authorId = id, text = "早安"),
                    position = BubblePosition.SINGLE, showAuthor = true, showAvatar = true,
                    palette = rememberChatPalette(), maxBubbleWidth = 176.dp,
                    onLongPress = {}, onOpenMedia = {}, onRetrySend = {}, onOpenLink = {},
                )
            }
        }
        val nick = composeRule.onNodeWithText(name).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val code = composeRule.onNodeWithText("#12345678").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(nick.right <= code.left)
        composeRule.runOnIdle { id = "" }
        composeRule.onNodeWithText("#12345678").assertDoesNotExist()
        composeRule.onNodeWithText(name).assertIsDisplayed()
    }

    @Test
    fun videoPlaceholderChangesStateAndKeepsBubbleActions() {
        var opened = 0
        var actions = 0
        var failed by mutableStateOf(false)
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                ChatMessageBubble(
                    message = ChatUiMessage(id = "v", kind = "video"),
                    position = BubblePosition.SINGLE,
                    showAuthor = false, showAvatar = false,
                    palette = rememberChatPalette(), maxBubbleWidth = 230.dp,
                    onLongPress = { actions++ }, onOpenMedia = { opened++ },
                    onRetrySend = {}, onOpenLink = {},
                    mediaContent = { ChatThumbnail(null, failed, video = true) },
                )
            }
        }
        composeRule.onNodeWithText("正在加载视频").assertIsDisplayed()
        composeRule.runOnIdle { failed = true }
        composeRule.onNodeWithText("正在加载视频").assertDoesNotExist()
        val fallback = composeRule.onNodeWithText("暂无预览，点按播放").assertIsDisplayed()
        fallback.performSemanticsAction(SemanticsActions.OnLongClick)
        composeRule.runOnIdle {
            assertEquals(1, actions)
            assertEquals(0, opened)
        }
        // Exercise both actions on the same merged bubble, independent of touch coordinates.
        fallback.performSemanticsAction(SemanticsActions.OnClick)
        composeRule.runOnIdle {
            assertEquals(1, opened)
            assertEquals(1, actions)
        }
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun narrowVideoCaptionKeepsTheCallerCodeBetweenNameAndAction() {
        val name = "周末读书会".repeat(8)
        var local by mutableStateOf(false)
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                ParticipantCaption(
                    name = if (local) "我" else name,
                    memberId = if (local) "" else "ab123456-rest",
                    focused = local, modifier = Modifier.width(148.dp),
                )
            }
        }
        val title = composeRule.onNodeWithText(name).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val code = composeRule.onNodeWithText("#ab123456").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val action = composeRule.onNodeWithText("放大").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(title.right <= code.left && code.right <= action.left)
        composeRule.runOnIdle { local = true }
        composeRule.onNodeWithText("#ab123456").assertDoesNotExist()
        composeRule.onNodeWithText("我").assertIsDisplayed()
        composeRule.onNodeWithText("还原").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w320dp-h600dp")
    fun videoCallControlsRemainReachableAndReflectMutedDevices() {
        var closed = false
        composeRule.setContent {
            var state by remember { mutableStateOf(CallUiState(kind = "video", phase = CallPhase.CONNECTED)) }
            QingliaoTheme(darkTheme = true) {
                CallOverlay(
                    state, "很长的群聊名称".repeat(10), null, null,
                    onToggleMic = { state = state.copy(micEnabled = !state.micEnabled) },
                    onToggleCamera = { state = state.copy(cameraEnabled = !state.cameraEnabled) },
                    onEnd = { closed = true },
                    onShare = { state = state.copy(sharing = !state.sharing) },
                )
            }
        }
        composeRule.onNodeWithContentDescription("静音").assertIsDisplayed().performClick()
        composeRule.onNodeWithContentDescription("暂停视频").assertIsDisplayed().performClick()
        composeRule.onNodeWithContentDescription("取消静音").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("恢复视频").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("共享屏幕").assertIsDisplayed().performClick()
        composeRule.onNodeWithContentDescription("恢复视频").assertDoesNotExist()
        composeRule.onNodeWithContentDescription("停止共享").assertIsDisplayed().performClick()
        composeRule.onNodeWithContentDescription("恢复视频").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("挂断").assertIsDisplayed().performClick()
        assertTrue(closed)
    }

    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun compactVoiceCallKeepsNetworkStatusBetweenMetricsAndControls() {
        var closed = false
        val name = "周末读书会".repeat(8)
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                CallOverlay(
                    CallUiState(
                        phase = CallPhase.CONNECTED, connectedAtMs = android.os.SystemClock.elapsedRealtime(),
                        renewing = true, participants = 8, micEnabled = false,
                    ),
                    name, null, null, {}, {}, { closed = true },
                )
            }
        }
        val count = composeRule.onNodeWithText("8 人").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val title = composeRule.onNodeWithText(name).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val status = composeRule.onNodeWithText("网络波动，正在恢复通话连接")
            .assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val mic = composeRule.onNodeWithContentDescription("取消静音").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(count.bottom <= title.top)
        assertTrue(title.bottom <= status.top)
        assertTrue(status.bottom <= mic.top)
        composeRule.onNodeWithContentDescription("挂断").assertIsDisplayed().performClick()
        assertTrue(closed)
    }

    @Test
    @Config(qualifiers = "w320dp-h600dp")
    fun pendingCallShowsTheSelectedIdAndCanBeStoppedBeforeJoining() {
        var stopped = false
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                CallOverlay(
                    CallUiState(phase = CallPhase.CONNECTING, peerId = "abcd1234-extra", status = "正在发起通话…"),
                    "同名成员".repeat(8), null, null, {}, {}, { stopped = true },
                )
            }
        }
        composeRule.onNodeWithText("#abcd1234").assertIsDisplayed()
        composeRule.onNodeWithText("正在发起通话…").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("挂断").assertIsDisplayed().performClick()
        assertTrue(stopped)
    }

    @Test
    fun preparingScreenShareDisablesOnlyThePendingAction() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                CallOverlay(
                    CallUiState(kind = "video", phase = CallPhase.CONNECTED, sharePending = true),
                    "同学", null, null, {}, {}, {},
                )
            }
        }
        composeRule.onNodeWithContentDescription("准备中").assertIsDisplayed().assertIsNotEnabled()
        composeRule.onNodeWithContentDescription("暂停视频").assertDoesNotExist()
        composeRule.onNodeWithContentDescription("静音").assertIsDisplayed().performClick()
        composeRule.onNodeWithContentDescription("挂断").assertIsDisplayed().performClick()
    }

    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun callControlsStayAboveNavigationAndClearTheSideCutoutAfterFailure() {
        var failed by mutableStateOf(false)
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                CallOverlay(
                    CallUiState(phase = if (failed) CallPhase.FAILED else CallPhase.CONNECTED),
                    "公共大厅", null, null, {}, {}, { failed = true },
                    safeInsets = WindowInsets(left = 60.dp, top = 24.dp, bottom = 48.dp),
                )
            }
        }
        val root = composeRule.onRoot().fetchSemanticsNode().boundsInRoot
        for (label in listOf("挂断", "关闭")) {
            val button = composeRule.onNodeWithContentDescription(label).assertIsDisplayed()
            val bounds = button.fetchSemanticsNode().boundsInRoot
            with(composeRule.density) {
                assertTrue(bounds.bottom <= root.bottom - 56.dp.toPx())
                assertTrue(bounds.height >= 64.dp.toPx())
                if (label == "关闭") assertEquals(root.center.x + 30.dp.toPx(), bounds.center.x, 1f)
            }
            button.performClick()
        }
    }

    @Test
    fun failedAudioCallOnlyOffersDismissal() {
        var closed = false
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                CallOverlay(
                    CallUiState(phase = CallPhase.FAILED, error = "连接超时"),
                    "同学", null, null, {}, {}, { closed = true },
                )
            }
        }
        composeRule.onNodeWithText("连接超时").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("静音").assertDoesNotExist()
        composeRule.onNodeWithContentDescription("暂停视频").assertDoesNotExist()
        composeRule.onNodeWithContentDescription("关闭").performClick()
        assertTrue(closed)
    }

    @Test
    fun quietHoursAreOptInAndShowBothEndpoints() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                var hours by remember { mutableStateOf(QuietHours()) }
                androidx.compose.foundation.layout.Column {
                    QuietHoursSettings(hours) { hours = it }
                }
            }
        }
        composeRule.onNodeWithText("开始 22:00").assertDoesNotExist()
        composeRule.onNodeWithText("定时免打扰").performClick()
        composeRule.onNodeWithText("开始 22:00").assertIsDisplayed()
        composeRule.onNodeWithText("结束 08:00").assertIsDisplayed()
        composeRule.onNodeWithText("定时免打扰").performClick()
        composeRule.onNodeWithText("开始 22:00").assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w320dp-h600dp")
    fun incomingVideoShowsTheShortIdAndLocksBothActionsDuringDecline() {
        var accepted = false
        composeRule.setContent {
            var declining by remember { mutableStateOf(false) }
            QingliaoTheme(darkTheme = true) {
                IncomingCallDialog(
                    caller = "很长的昵称".repeat(8), owner = "abcd1234-other",
                    video = true, declining = declining,
                    onAccept = { accepted = true }, onDecline = { declining = true },
                )
            }
        }
        composeRule.onNodeWithText("视频通话邀请").assertIsDisplayed()
        composeRule.onNodeWithText("#abcd1234").assertIsDisplayed()
        composeRule.onNodeWithText("拒绝").assertIsDisplayed().performClick()
        composeRule.onNodeWithText("拒绝中…").assertIsNotEnabled()
        composeRule.onNodeWithText("接听").assertIsNotEnabled()
        assertFalse(accepted)
    }

    @Test
    @Config(qualifiers = "w320dp-h600dp")
    fun recordingKeepsCancelAccessibleAndDoesNotAutomaticallyAnswerAfterwards() {
        var recording by mutableStateOf(true)
        var accepted = false
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxSize()) {
                    if (recording) {
                        androidx.compose.material3.TextButton(
                            onClick = { recording = false },
                            modifier = Modifier.align(androidx.compose.ui.Alignment.BottomCenter),
                        ) { androidx.compose.material3.Text("取消录音") }
                    }
                    IncomingCallDialog(
                        caller = "很长的昵称".repeat(5), owner = "abcd1234-extra", video = true,
                        declining = false, recording = recording, onAccept = { accepted = true }, onDecline = {},
                    )
                }
            }
        }
        composeRule.onNodeWithText("结束录音后可接听视频").assertIsDisplayed()
        composeRule.onNodeWithText("#abcd1234").assertIsDisplayed()
        composeRule.onNodeWithText("接听").assertDoesNotExist()
        composeRule.onNodeWithText("拒绝").assertIsDisplayed()
        composeRule.onNodeWithText("取消录音").performClick()
        composeRule.onNodeWithText("接听").assertIsDisplayed()
        assertFalse(accepted)
    }

    @Test
    fun incomingVoiceCallRequiresExplicitAcceptance() {
        var accepted = false
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                IncomingCallDialog(
                    caller = "同学", owner = "abcd1234", video = false, declining = false,
                    onAccept = { accepted = true }, onDecline = {},
                )
            }
        }
        composeRule.onNodeWithText("语音通话邀请").assertIsDisplayed()
        assertFalse(accepted)
        composeRule.onNodeWithText("接听").assertIsDisplayed().performClick()
        assertTrue(accepted)
    }

    @Test
    @Config(qualifiers = "w320dp-h600dp")
    fun nicknameEditorKeepsIdentityAndDraftWhileRetrying() {
        var input by mutableStateOf("😀".repeat(16) + "字")
        var error by mutableStateOf<String?>(null)
        var saving by mutableStateOf(false)
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                NicknameDialog(
                    current = "当前昵称".repeat(8), shortId = "1234abcd",
                    input = input, error = error, saving = saving,
                    onInput = { input = it }, onSave = { saving = true }, onDismiss = {},
                )
            }
        }
        composeRule.onNodeWithText("ID #1234abcd").assertIsDisplayed()
        composeRule.onNodeWithText("33/32").assertIsDisplayed()
        composeRule.onNodeWithText("保存").assertIsNotEnabled()
        composeRule.runOnIdle {
            input = "  Ａlice  "
            error = "网络异常"
        }
        composeRule.onNodeWithText("5/32").assertIsDisplayed()
        composeRule.onNodeWithText("网络异常").assertIsDisplayed()
        composeRule.onNodeWithText("重试").performClick()
        composeRule.onNodeWithText("保存中…").assertIsNotEnabled()
        composeRule.onNodeWithText("取消").assertIsNotEnabled()
        assertEquals("  Ａlice  ", input)
    }

    @Test
    fun callHistoryDistinguishesRetryFromAnEmptyVideoFilter() {
        var loading by mutableStateOf(false)
        var error by mutableStateOf<String?>("读取通话记录超时")
        var showAll = false
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                CallHistoryFeedback(
                    filter = 2, loading = loading, error = error, hasOtherCalls = true,
                    onRetry = { error = null; loading = true }, onShowAll = { showAll = true },
                )
            }
        }
        composeRule.onNodeWithText("重新加载").performClick()
        composeRule.onNodeWithText("正在读取通话记录…").assertIsDisplayed()
        composeRule.onNodeWithText("查看全部通话").assertDoesNotExist()
        composeRule.runOnIdle { loading = false }
        composeRule.onNodeWithText("没有视频通话记录").assertIsDisplayed()
        composeRule.onNodeWithText("查看全部通话").performClick()
        composeRule.runOnIdle { assertTrue(showAll) }
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun memberRowsKeepNamesakeIdsAndMarkOnlyTheCurrentSession() {
        val people = listOf("12345678-a", "abcdef01-b").map {
            com.lyrnox.qingliao.feature.chat.ChatMember(it, "同名".repeat(15))
        }
        val runtime = ChatUiState(members = people)
        var current by mutableStateOf(people.last().id)
        composeRule.setContent {
            val state = runtime.toUiState(currentUserId = current)
            QingliaoTheme(darkTheme = true) {
                androidx.compose.foundation.layout.Column(Modifier.width(210.dp)) {
                    for (person in state.members) {
                        ChatMemberRow(person, state.currentUserId, rememberChatPalette())
                    }
                }
            }
        }
        val first = composeRule.onNodeWithText("#12345678").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val second = composeRule.onNodeWithText("#abcdef01").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val me = composeRule.onNodeWithText("我").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(me.top > first.bottom && me.left >= second.right)
        composeRule.runOnIdle { current = "abcdef01-other" }
        composeRule.onNodeWithText("我").assertDoesNotExist()
    }

    @Test
    fun dialingSameNameMemberUsesOnlyTheirSession() {
        var chosen: com.lyrnox.qingliao.feature.call.DialRequest? = null
        val people = listOf("self", "s001", "s002-extra", "s001", "").map {
            com.lyrnox.qingliao.feature.chat.ChatMember(it, "同名".repeat(15))
        }
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                com.lyrnox.qingliao.feature.call.ChooseCallDialog(
                    "audio", "项目组", people, "self", null, {},
                ) { chosen = it }
            }
        }
        composeRule.onNodeWithText("#self").assertDoesNotExist()
        composeRule.onNodeWithText("项目组").assertIsDisplayed()
        composeRule.onNodeWithText("2 人可呼叫").assertIsDisplayed()
        composeRule.onNodeWithText("#s002-ext").assertIsDisplayed().performClick()
        assertEquals("s002-extra", chosen?.target)
        assertEquals("audio", chosen?.kind)
    }

    @Test
    fun existingVideoNeedsExplicitConsentEvenWhenAudioWasSelected() {
        var chosen: com.lyrnox.qingliao.feature.call.DialRequest? = null
        val existing = org.json.JSONObject().put("id", "call42").put("kind", "video")
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                com.lyrnox.qingliao.feature.call.ChooseCallDialog(
                    "audio", "项目组", emptyList(), "self", existing, {},
                ) { chosen = it }
            }
        }
        composeRule.onNodeWithText("多人通话").assertDoesNotExist()
        composeRule.onNodeWithText("将使用摄像头和麦克风").assertIsDisplayed()
        assertEquals(null, chosen)
        composeRule.onNodeWithText("加入视频通话").performClick()
        assertEquals("call42", chosen?.callId)
        assertEquals("video", chosen?.kind)
    }

    @Test
    fun privateContactNeedsExplicitConfirmationToOpen() {
        val code = "QLD1.10361887-f911-4304-8c5c-cf24b45ece56"
        val room = "dm-10361887-f911-4304-8c5c-cf24b45ece56"
        val received = DirectContact("r1", "云朵", "abcd1234", "received", null)
        var opened: String? = null
        val actions = mutableListOf<Pair<ContactAction, String>>()
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                DirectContacts({ action, value ->
                    actions.add(action to value)
                    if (action == ContactAction.ACCEPT) DirectBook(code, listOf(received.copy(status = "friend", roomId = room)), room)
                    else DirectBook(code, listOf(received))
                }) { opened = it }
            }
        }
        composeRule.waitForIdle()
        assertEquals(null, opened)
        composeRule.onNodeWithText("同意").performClick()
        composeRule.waitForIdle()
        assertEquals(ContactAction.ACCEPT to "r1", actions.last())
        assertEquals(room, opened)
        composeRule.onNodeWithText("拒绝").assertDoesNotExist()
    }

    @Test
    fun privateDialDoesNotOfferGroupCalls() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                com.lyrnox.qingliao.feature.call.ChooseCallDialog(
                    "audio", "林", emptyList(), "self", null, {}, direct = true,
                ) {}
            }
        }
        composeRule.onNodeWithText("多人通话").assertDoesNotExist()
        composeRule.onNodeWithText("对方目前不在线").assertIsDisplayed()
    }

    private fun sampleState(): HomeUiState {
        val lobby = Conversation(
            roomId = "lobby", name = "公共大厅", kind = "lobby",
            preview = "公开大厅 · 所有在线的人", time = 0L, unread = 0,
        )
        val friend = Conversation(
            roomId = "f1", name = "小红", kind = "friend",
            preview = "你好", time = 100L, unread = 2,
        )
        return HomeUiState(
            nickname = "测试用户",
            identity = "sid-12345678",
            conversations = listOf(lobby, friend),
            visibleConversations = listOf(lobby, friend),
            friends = listOf(friend),
            unreadTotal = 2,
            archivedCount = 0,
            signedIn = true,
        )
    }

    // ------------------------------------------------------------ 欢迎页

    @Test
    fun authScreen_rendersWelcomeAndEmitsSubmit() {
        val events = mutableListOf<AuthEvent>()
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                AuthScreen(state = AuthUiState(nickname = ""), onEvent = { events.add(it) })
            }
        }
        composeRule.onNodeWithText("轻聊").assertIsDisplayed()
        composeRule.onNodeWithText("先起个昵称").assertIsDisplayed()
        composeRule.onNodeWithText("进入轻聊").assertIsDisplayed()
        composeRule.onNodeWithText("进入轻聊").performClick()
        assertTrue(events.any { it == AuthEvent.Submit })
    }

    @Test
    fun authScreen_typingEmitsNicknameChanged() {
        val events = mutableListOf<AuthEvent>()
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                AuthScreen(state = AuthUiState(nickname = ""), onEvent = { events.add(it) })
            }
        }
        composeRule.onNode(hasSetTextAction()).performTextInput("小明")
        assertTrue(events.any { it is AuthEvent.NicknameChanged && it.value == "小明" })
    }

    @Test
    fun authScreen_errorBusyAndRestoringStates() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                AuthScreen(
                    state = AuthUiState(nickname = "", error = "请填写昵称"),
                    onEvent = {},
                )
            }
        }
        composeRule.onNodeWithText("请填写昵称").assertIsDisplayed()
    }

    @Test
    fun authScreen_busyShowsProgressText() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                AuthScreen(state = AuthUiState(nickname = "小明", busy = true), onEvent = {})
            }
        }
        composeRule.onNodeWithText("正在进入…").assertIsDisplayed()
    }

    @Test
    fun authScreen_restoringShowsStartupText() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                AuthScreen(state = AuthUiState(restoring = true), onEvent = {})
            }
        }
        composeRule.onNodeWithText("正在恢复会话…").assertIsDisplayed()
    }

    // ------------------------------------------------------------ 三 Tab

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun chatList_quickJoinAndUnreadFilterRemainAvailableWithExistingConversations() {
        var action: HomeDialog? = null
        var event: HomeEvent? = null
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                ChatsPaneContent(
                    state = sampleState(),
                    onEvent = { event = it },
                    onOpenConversation = {},
                    onQuickAction = { action = it },
                )
            }
        }
        composeRule.onNodeWithText("未读 1").performClick()
        assertEquals(HomeEvent.FilterChanged(HomeFilter.UNREAD), event)
        composeRule.onNodeWithContentDescription("发起聊天").performClick()
        composeRule.onNodeWithText("加入房间").performClick()
        assertEquals(HomeDialog.JoinRoom, action)
    }

    @Test
    fun homeShell_threeTabsSwitchAndShowConversations() {
        composeRule.setContent {
            var tab by remember { mutableStateOf(HomeTab.CHATS) }
            QingliaoTheme(darkTheme = false) {
                HomeShell(
                    state = sampleState(),
                    activeTab = tab,
                    onTabSelected = { tab = it },
                    onEvent = {},
                    onOpenConversation = {},
                    wide = false,
                )
            }
        }
        // 默认聊天 Tab：大厅与好友会话可见
        composeRule.onNodeWithText("公共大厅").assertIsDisplayed()
        composeRule.onNodeWithText("小红").assertIsDisplayed()
        // 三个 Tab 入口均存在且可点击
        // 三个 Tab 入口均存在且可点击（切换后顶栏标题随之变化，故每次当前 Tab 名唯一）
        composeRule.onNode(hasText("聊天") and hasClickAction()).assertExists()
        composeRule.onNodeWithText("联系人").performClick()
        composeRule.onNodeWithText("小红").assertIsDisplayed()
        composeRule.onNodeWithText("我的").performClick()
        composeRule.onNodeWithText("测试用户").assertIsDisplayed()
        composeRule.onNodeWithText("全部标为已读").assertIsDisplayed()
        composeRule.onNode(hasText("聊天") and hasClickAction()).performClick()
        composeRule.onNodeWithText("公共大厅").assertIsDisplayed()
    }

    @Test
    fun homeShell_contactsEmptyState() {
        val state = sampleState().copy(friends = emptyList())
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                HomeShell(
                    state = state,
                    activeTab = HomeTab.CONTACTS,
                    onTabSelected = {},
                    onEvent = {},
                    onOpenConversation = {},
                    wide = false,
                )
            }
        }
        composeRule.onNodeWithText("还没有好友").assertIsDisplayed()
        composeRule.onNodeWithText("把好友码发给对方，或粘贴对方的好友码添加。").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [34], qualifiers = "w1000dp-h800dp")
    fun homeShell_wideShowsPlaceholder() {
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                HomeShell(
                    state = sampleState(),
                    activeTab = HomeTab.CHATS,
                    onTabSelected = {},
                    onEvent = {},
                    onOpenConversation = {},
                    wide = true,
                )
            }
        }
        composeRule.onNodeWithText("选择一个会话开始聊天").assertIsDisplayed()
    }

    // ------------------------------------------------------------ 聊天空态 + 深色模式

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun quotedComposer_cancellingQuoteRetainsBody() {
        val draft = mutableStateOf("> 小明：晚上见\n\n我带相机")
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                ChatInputBar(
                    draft = draft.value, sending = false, uploadProgress = null,
                    recording = false, recordSeconds = 0,
                    palette = chatPaletteFrom(androidx.compose.material3.MaterialTheme.colorScheme),
                    onDraftChange = { draft.value = it }, onSend = {}, onAttachClick = {},
                    onMicClick = {}, onStopRecording = {}, onCancelRecording = {},
                )
            }
        }
        composeRule.onNodeWithText("引用 · 小明").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("取消引用").performClick()
        composeRule.runOnIdle { assertEquals("我带相机", draft.value) }
    }

    @Test
    fun chatEmptyState_darkThemeRendersEmptyCopyAndDarkPalette() {
        var palette: ChatPalette? = null
        composeRule.setContent {
            QingliaoTheme(darkTheme = true) {
                val p = chatPaletteFrom(androidx.compose.material3.MaterialTheme.colorScheme)
                palette = p
                ChatEmptyState(palette = p)
            }
        }
        composeRule.onNodeWithText("还没有消息，打个招呼吧").assertIsDisplayed()
        composeRule.onNodeWithText("发送第一条消息，开始聊天").assertIsDisplayed()
        assertTrue(palette!!.isDark)
        assertTrue(palette!!.background.luminance() < 0.5f)
    }

    @Test
    fun chatEmptyState_lightThemeUsesLightPalette() {
        var palette: ChatPalette? = null
        composeRule.setContent {
            QingliaoTheme(darkTheme = false) {
                val p = chatPaletteFrom(androidx.compose.material3.MaterialTheme.colorScheme)
                palette = p
                ChatEmptyState(palette = p)
            }
        }
        composeRule.onNodeWithText("还没有消息，打个招呼吧").assertIsDisplayed()
        assertFalse(palette!!.isDark)
        assertTrue(palette!!.background.luminance() > 0.5f)
    }
}
