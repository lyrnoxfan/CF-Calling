package com.lyrnox.qingliao.feature.media

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lyrnox.qingliao.core.ui.LoadingState
import com.lyrnox.qingliao.feature.chat.ui.ChatIcons

/** 查看器 UI 展示模型（与控制器/数据层解耦，便于预览与测试）。 */
data class MediaViewerUiModel(
    val roomId: String,
    val messageId: String,
    val kind: String,
    val filename: String,
    val mime: String,
    val size: Long = 0L,
    val durationSeconds: Double = 0.0,
    val failureTitle: String = "媒体加载失败",
)

/** 顶栏独立于预览区，放大、横屏和加载失败时均可关闭。 */
@Composable
fun MediaViewerScreen(
    model: MediaViewerUiModel,
    state: MediaViewerState,
    image: ImageLoadResult?,
    audioController: VoicePlaybackController?,
    onClose: () -> Unit,
    onRetry: () -> Unit,
    onSave: () -> Unit,
    onShare: () -> Unit,
    onConsumeNotice: () -> Unit,
    onConsumeError: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current

    LaunchedEffect(state.notice) {
        val notice = state.notice ?: return@LaunchedEffect
        Toast.makeText(context, notice, Toast.LENGTH_SHORT).show()
        onConsumeNotice()
    }
    LaunchedEffect(state.actionError) {
        val error = state.actionError ?: return@LaunchedEffect
        Toast.makeText(context, error, Toast.LENGTH_SHORT).show()
        onConsumeError()
    }

    val colors = MaterialTheme.colorScheme
    val kind = when (model.kind) {
        MediaKinds.IMAGE -> "图片"
        MediaKinds.VIDEO -> "视频"
        MediaKinds.AUDIO -> "语音"
        else -> "文件"
    }
    val detail = if (model.size > 0) "$kind · ${formatByteSize(model.size)}" else kind
    Column(modifier.fillMaxSize().background(colors.surface).safeDrawingPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ViewerAction(ChatIcons.Close, "关闭媒体", onClose)
            Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
                Text(model.filename, style = MaterialTheme.typography.titleSmall, color = colors.onSurface,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(detail, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (state.load is MediaLoadState.Ready) {
                ViewerAction(ChatIcons.Save, if (state.saving) "正在保存" else "保存到本地", onSave, state.saving)
                ViewerAction(ChatIcons.Share, if (state.sharing) "正在分享" else "分享", onShare, state.sharing)
            }
        }
        Box(
            Modifier.weight(1f).fillMaxWidth().background(colors.background),
            contentAlignment = Alignment.Center,
        ) {
            when (val load = state.load) {
                MediaLoadState.Loading -> LoadingState("正在加载$kind")
                is MediaLoadState.Failed -> ViewerCard(ChatIcons.Error, load.message) {
                    Button(onClick = onRetry) { Text("重试") }
                }
                is MediaLoadState.Ready -> when (model.kind) {
                    MediaKinds.IMAGE -> when (image) {
                        null -> LoadingState("正在打开图片")
                        is ImageLoadResult.Success -> ImageViewerPane(
                            remember(image.bitmap) { image.bitmap.asImageBitmap() },
                        )
                        is ImageLoadResult.Failure -> ViewerCard(ChatIcons.Image, "无法预览图片") {
                            Text("可从右上角保存原图", style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant)
                            Button(onClick = onRetry) { Text("重试") }
                        }
                    }
                    MediaKinds.VIDEO -> VideoPlayer(file = load.file, modifier = Modifier.fillMaxSize())
                    MediaKinds.AUDIO -> ViewerCard(ChatIcons.Mic, model.filename) {
                        if (audioController != null) VoiceMessageButton(
                            controller = audioController,
                            roomId = model.roomId,
                            messageId = model.messageId,
                            durationSeconds = model.durationSeconds,
                            tint = colors.onSurface,
                        )
                    }
                    else -> ViewerCard(ChatIcons.File, model.filename) {
                        Button(onClick = onSave, enabled = !state.saving) {
                            Text(if (state.saving) "正在保存" else "保存到本地")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ViewerAction(icon: ImageVector, description: String, onClick: () -> Unit, busy: Boolean = false) {
    IconButton(
        onClick = onClick,
        enabled = !busy,
        modifier = Modifier.size(48.dp).semantics { contentDescription = description },
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        else Icon(icon, null, tint = MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun ViewerCard(icon: ImageVector, title: String, actions: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.widthIn(max = 400.dp).verticalScroll(rememberScrollState()).padding(16.dp)) {
        Surface(shape = RoundedCornerShape(24.dp), color = colors.surface) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(icon, null, tint = colors.onPrimaryContainer, modifier = Modifier.size(52.dp)
                    .background(colors.primaryContainer, RoundedCornerShape(17.dp)).padding(12.dp))
                Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
                    color = colors.onSurface, maxLines = 3, overflow = TextOverflow.Ellipsis)
                actions()
            }
        }
    }
}

fun formatByteSize(bytes: Long): String {
    if (bytes < 1024L) return "$bytes B"
    val kb = bytes / 1024.0
    if (kb < 1024.0) return "%.1f KB".format(kb)
    val mb = kb / 1024.0
    if (mb < 1024.0) return "%.1f MB".format(mb)
    return "%.2f GB".format(mb / 1024.0)
}
