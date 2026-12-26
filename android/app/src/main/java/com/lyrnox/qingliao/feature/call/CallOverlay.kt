package com.lyrnox.qingliao.feature.call

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import org.webrtc.EglBase
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/** 全屏通话覆盖层：远端视频/头像 + 本地小窗 + 静音/摄像头/挂断。 */
@Composable
fun CallOverlay(
    state: CallUiState,
    peerName: String,
    localTrack: VideoTrack?,
    localEgl: EglBase.Context?,
    remoteVideo: RemoteCallVideo?,
    onToggleMic: () -> Unit,
    onToggleCamera: () -> Unit,
    onEnd: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.fillMaxSize().background(
            Brush.verticalGradient(listOf(Color(0xFF193C3B), Color(0xFF0B191D), Color(0xFF071115)))
        ),
        contentAlignment = Alignment.Center,
    ) {
        val remote = remoteVideo
        if (remote != null && remote.eglContext != null) {
            CallVideoView(
                track = remote.track,
                eglContext = remote.eglContext,
                mirror = false,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier.size(104.dp).clip(CircleShape)
                        .background(Brush.linearGradient(listOf(colors.primary, colors.tertiary))),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        peerName.trim().take(1).uppercase().ifEmpty { "?" },
                        color = Color.White,
                        fontSize = 40.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Spacer(Modifier.height(18.dp))
                Text(peerName, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text(
                    if (state.kind == "video") "视频通话" else "语音通话",
                    color = Color.White.copy(alpha = 0.7f),
                    fontSize = 13.sp,
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    state.error ?: state.status.ifBlank { "正在连接…" },
                    color = if (state.error != null) Color(0xFFFFB4AB) else Color.White.copy(alpha = 0.82f),
                    fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                )
            }
        }

        // 本地视频小窗
        if (state.cameraEnabled && localTrack != null && localEgl != null) {
            Box(
                Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 54.dp, end = 14.dp)
                    .size(width = 108.dp, height = 148.dp)
                    .clip(RoundedCornerShape(14.dp)),
            ) {
                CallVideoView(
                    track = localTrack,
                    eglContext = localEgl,
                    mirror = true,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        // 顶部状态
        if (remoteVideo != null) {
            Text(
                text = "$peerName · " + (state.error ?: state.status.ifBlank { "通话中" }),
                color = Color.White,
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.TopStart).statusBarsPadding().padding(14.dp)
                    .clip(RoundedCornerShape(16.dp)).background(Color(0x990B191D))
                    .padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }

        val finished = state.phase == CallPhase.FAILED || state.phase == CallPhase.ENDED
        // 底部控制
        Row(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000))))
                .navigationBarsPadding()
                .padding(top = 24.dp, bottom = 22.dp, start = 12.dp, end = 12.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!finished) CallControlButton(
                control = Control.Microphone,
                label = if (state.micEnabled) "静音" else "取消静音",
                active = state.micEnabled,
                onClick = onToggleMic,
            )
            if (!finished && state.kind == "video") {
                CallControlButton(
                    control = Control.Camera,
                    label = if (state.cameraEnabled) "暂停视频" else "恢复视频",
                    active = state.cameraEnabled,
                    onClick = onToggleCamera,
                )
            }
            CallControlButton(
                control = Control.Hangup,
                label = if (finished) "关闭" else "挂断",
                active = false,
                danger = true,
                onClick = onEnd,
            )
        }
    }
}

private enum class Control { Microphone, Camera, Hangup }

@Composable
private fun CallControlButton(
    control: Control,
    label: String,
    active: Boolean,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.size(58.dp).clip(CircleShape)
                .background(
                    when {
                        danger -> Color(0xFFCE3550)
                        active -> Color.White.copy(alpha = 0.18f)
                        else -> Color(0xFFE5F6F0)
                    }
                )
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            val tint = if (active || danger) Color.White else Color(0xFF163735)
            Canvas(Modifier.size(26.dp)) {
                val line = Stroke(width = 1.8f, cap = StrokeCap.Round)
                scale(size.width / 24f, pivot = Offset.Zero) {
                    when (control) {
                        Control.Microphone -> {
                            drawRoundRect(tint, Offset(9f, 2f), Size(6f, 12f), CornerRadius(3f), line)
                            drawArc(tint, 0f, 180f, false, Offset(5f, 4f), Size(14f, 14f), style = line)
                            drawLine(tint, Offset(12f, 18f), Offset(12f, 22f), 1.8f)
                        }
                        Control.Camera -> {
                            drawRoundRect(tint, Offset(2f, 5f), Size(13f, 14f), CornerRadius(3f), line)
                            drawPath(Path().apply {
                                moveTo(15f, 10f); lineTo(22f, 6f); lineTo(22f, 18f); lineTo(15f, 14f)
                            }, tint, style = line)
                        }
                        Control.Hangup -> drawPath(Path().apply {
                            moveTo(1f, 13f)
                            cubicTo(5f, 6f, 19f, 6f, 23f, 13f)
                            lineTo(21f, 17f); lineTo(15f, 15f); lineTo(15f, 12f)
                            lineTo(9f, 12f); lineTo(9f, 15f); lineTo(3f, 17f); close()
                        }, tint)
                    }
                    if (!active && !danger) {
                        drawLine(tint, Offset(3f, 3f), Offset(21f, 21f), 2f, StrokeCap.Round)
                    }
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(label, color = Color.White.copy(alpha = 0.86f), fontSize = 12.sp)
    }
}

@Composable
private fun CallVideoView(
    track: VideoTrack?,
    eglContext: EglBase.Context,
    mirror: Boolean,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val renderer = remember(eglContext) {
        SurfaceViewRenderer(context).apply {
            init(eglContext, null)
            setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
            setEnableHardwareScaler(true)
            setMirror(mirror)
            if (mirror) setZOrderMediaOverlay(true)
        }
    }
    DisposableEffect(renderer) {
        onDispose {
            runCatching { renderer.release() }
        }
    }
    DisposableEffect(track, renderer) {
        if (track != null) {
            runCatching { track.addSink(renderer) }
        }
        onDispose {
            if (track != null) runCatching { track.removeSink(renderer) }
        }
    }
    AndroidView(factory = { renderer }, modifier = modifier)
}
