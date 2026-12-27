package com.lyrnox.qingliao.feature.media

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.lyrnox.qingliao.core.ui.QingliaoTheme
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.ConscryptMode

@ConscryptMode(ConscryptMode.Mode.OFF)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w580dp-h320dp-land")
class MediaViewerScreenTest {
    @get:Rule val compose = createComposeRule()

    @Test fun landscapeRetryAndSaveKeepCloseReachable() {
        var state by mutableStateOf(MediaViewerState())
        var closed = false
        compose.setContent {
            QingliaoTheme(darkTheme = true) {
                MediaViewerScreen(
                    model = MediaViewerUiModel("room", "id", "file", "会议纪要".repeat(30) + ".pdf",
                        "application/pdf", 831L),
                    state = state, image = null, audioController = null,
                    onClose = { closed = true },
                    onRetry = { state = MediaViewerState(load = MediaLoadState.Ready(File("cached"))) },
                    onSave = { state = state.copy(saving = true) },
                    onShare = {}, onConsumeNotice = {}, onConsumeError = {},
                )
            }
        }
        compose.onNodeWithText("正在加载文件").assertIsDisplayed()
        compose.onNodeWithContentDescription("分享").assertDoesNotExist()
        compose.runOnIdle { state = MediaViewerState(load = MediaLoadState.Failed("文件加载失败")) }
        compose.onNodeWithText("重试").performScrollTo().assertIsDisplayed().performClick()
        compose.onNodeWithText("文件 · 831 B").assertIsDisplayed()
        compose.onNodeWithText("保存到本地").performScrollTo().assertIsDisplayed().performClick()
        compose.onNodeWithText("正在保存").assertIsNotEnabled()
        compose.onNodeWithContentDescription("正在保存").assertIsNotEnabled()
        compose.onNodeWithContentDescription("关闭媒体").assertIsDisplayed().performClick()
        compose.runOnIdle { assertTrue(closed) }
    }
}
