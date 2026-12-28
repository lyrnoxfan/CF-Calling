package com.lyrnox.qingliao.feature.call

import android.os.SystemClock
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.runtime.key
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.ui.platform.LocalView
import kotlinx.coroutines.delay
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.text.font.FontFamily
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
    onToggleMic: () -> Unit,
    onToggleCamera: () -> Unit,
    onEnd: () -> Unit,
    onShare: () -> Unit = {},
    safeInsets: WindowInsets = WindowInsets.safeDrawing,
) {
    val finished = state.phase == CallPhase.FAILED || state.phase == CallPhase.ENDED
    val videos = state.videos.filter { it.eglContext != null }
    val hasVideo = videos.isNotEmpty()
    val group = videos.size > 1
    val showMetrics = !finished && (hasVideo || state.sharing || state.connectedAtMs != null)
    var selected by remember(state.callId) { mutableStateOf<String?>(null) }
    val localVisible = !finished && !state.sharing && state.cameraEnabled && localTrack != null && localEgl != null
    val retained = retainedVideoFocus(selected, state.remoteMemberIds, localVisible)
    LaunchedEffect(selected, retained) {
        if (selected != retained) selected = retained
    }
    val message = when {
        finished -> state.error ?: state.status
        state.renewing -> "网络波动，正在恢复通话连接"
        state.restoringSender -> "正在恢复发送连接…"
        else -> state.status.ifBlank { "正在连接…" }
    }
    val view = LocalView.current
    val keepAwake = !finished && state.kind == "video"
    DisposableEffect(view, keepAwake) {
        val previous = view.keepScreenOn
        if (keepAwake) view.keepScreenOn = true
        onDispose { if (keepAwake) view.keepScreenOn = previous }
    }
    BoxWithConstraints(
        Modifier.fillMaxSize().background(
            Brush.verticalGradient(listOf(Color(0xFF193C3B), Color(0xFF0B191D), Color(0xFF071115)))
        ).windowInsetsPadding(safeInsets),
        contentAlignment = Alignment.Center,
    ) {
        val compact = maxHeight < 480.dp
        if (group) {
            val tiles = if (!state.sharing && state.cameraEnabled && localTrack != null && localEgl != null) {
                videos + RemoteCallVideo("", localTrack, localEgl, "我")
            } else videos
            ParticipantGrid(
                tiles,
                pinned = retained,
                onFocus = { selected = it },
                modifier = Modifier.fillMaxSize()
                    .padding(top = if (compact) 42.dp else 62.dp, bottom = if (compact) 108.dp else 144.dp),
            )
        } else if (hasVideo) {
            val remote = videos.first()
            CallVideoView(
                track = remote.track,
                eglContext = checkNotNull(remote.eglContext),
                mirror = false,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Box(
                Modifier.fillMaxSize()
                    .padding(
                        top = if (!showMetrics) 12.dp else if (compact) 48.dp else 64.dp,
                        bottom = if (compact) 108.dp else 144.dp,
                        start = 20.dp,
                        end = if (compact && localVisible) 108.dp else 20.dp,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                val description: @Composable () -> Unit = {
                    Text(
                        peerName, color = Color.White, fontSize = if (compact) 20.sp else 24.sp,
                        fontWeight = FontWeight.SemiBold, maxLines = if (compact) 1 else 2,
                        overflow = TextOverflow.Ellipsis, textAlign = if (compact) TextAlign.Start else TextAlign.Center,
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(9.dp),
                    ) {
                        Text(
                            if (state.kind == "video") "视频通话" else "语音通话",
                            color = Color(0xFF92DCCD), fontSize = 13.sp,
                        )
                        state.peerId?.takeIf { it.isNotBlank() }?.let { id ->
                            Text(
                                "#${id.take(8)}", color = Color(0xFFDAF4F0),
                                fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 16.sp,
                                modifier = Modifier.background(Color(0xFF254749), RoundedCornerShape(10.dp))
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (state.phase == CallPhase.CONNECTING || state.phase == CallPhase.RINGING) {
                            CircularProgressIndicator(Modifier.size(14.dp), color = Color(0xFF84E8CF), strokeWidth = 2.dp)
                        }
                        Text(
                            message,
                            color = if (state.error != null) Color(0xFFFFB4AB) else Color(0xFFCDDDE0),
                            fontSize = 14.sp, textAlign = if (compact) TextAlign.Start else TextAlign.Center,
                        )
                    }
                }
                if (compact) {
                    Row(
                        Modifier.widthIn(max = 400.dp).verticalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(18.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CallAvatar(peerName, compact = true)
                        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) { description() }
                    }
                } else {
                    Column(
                        Modifier.widthIn(max = 420.dp).verticalScroll(rememberScrollState()),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(9.dp),
                    ) {
                        CallAvatar(peerName, compact = false)
                        description()
                    }
                }
            }
        }

        // 本地视频小窗
        if (!finished && !group && !state.sharing && state.cameraEnabled && localTrack != null && localEgl != null) {
            Box(
                Modifier.align(Alignment.TopEnd).padding(top = if (compact) 44.dp else 62.dp, end = 14.dp)
                    .size(width = if (compact) 80.dp else 108.dp, height = if (compact) 96.dp else 148.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.28f), RoundedCornerShape(22.dp)),
            ) {
                CallVideoView(
                    track = localTrack,
                    eglContext = localEgl,
                    mirror = true,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        if (showMetrics) {
            Row(
                Modifier.align(Alignment.TopCenter)
                    .padding(horizontal = 12.dp, vertical = if (compact) 4.dp else 12.dp)
                    .clip(RoundedCornerShape(18.dp)).background(Color(0xD90B191D))
                    .padding(horizontal = 13.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val warning = state.limited || state.renewing || state.restoringSender || message.contains("恢复")
                Box(Modifier.size(7.dp).clip(CircleShape).background(
                    if (warning) Color(0xFFFFC580) else Color(0xFF71E6C8)
                ))
                if (hasVideo) {
                    Text(
                        if (message == "已连接") peerName else message,
                        color = Color.White, fontSize = 13.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
                if (state.sharing) {
                    Text("共享中", color = Color(0xFF71E6C8), fontSize = 12.sp)
                } else if (state.limited) {
                    Text(if (state.kind == "video") "流畅模式" else "弱网", color = Color(0xFFFFC580), fontSize = 12.sp)
                } else state.rttMs?.let { Text("$it ms", color = Color(0xFFA8C9C7), fontSize = 12.sp) }
                if (state.participants > 2) {
                    Text("${state.participants} 人", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
                }
                state.connectedAtMs?.let { CallDuration(it) }
            }
        }

        // 底部控制
        Row(
            Modifier.align(Alignment.BottomCenter)
                .padding(horizontal = 14.dp)
                .padding(bottom = if (compact) 8.dp else 16.dp)
                .widthIn(max = if (finished) 142.dp else if (state.kind == "video") 380.dp else 276.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(32.dp))
                .background(Color(0xE311252B))
                .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(32.dp))
                .padding(vertical = if (compact) 5.dp else 12.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!finished) CallControlButton(
                compact = compact,
                control = Control.Microphone,
                label = if (state.micEnabled) "静音" else "取消静音",
                active = state.micEnabled,
                onClick = onToggleMic,
            )
            if (!finished && state.kind == "video") {
                if (state.phase == CallPhase.CONNECTED) {
                    CallControlButton(
                        compact = compact,
                        control = if (state.sharing) Control.Stop else Control.Screen,
                        label = if (state.sharing) "停止共享" else if (state.sharePending) "准备中" else "共享屏幕",
                        active = true,
                        enabled = !state.sharePending,
                        onClick = onShare,
                    )
                }
                if (!state.sharing && !state.sharePending) CallControlButton(
                    compact = compact,
                    control = Control.Camera,
                    label = if (state.cameraEnabled) "暂停视频" else "恢复视频",
                    active = state.cameraEnabled,
                    onClick = onToggleCamera,
                )
            }
            CallControlButton(
                compact = compact,
                control = Control.Hangup,
                label = if (finished) "关闭" else "挂断",
                active = false,
                danger = true,
                onClick = onEnd,
            )
        }
    }
}

@Composable
private fun CallAvatar(name: String, compact: Boolean) {
    val initial = name.trim().let {
        if (it.isBlank()) "?" else String(Character.toChars(it.codePointAt(0))).uppercase()
    }
    Box(
        Modifier.size(if (compact) 68.dp else 108.dp).clip(CircleShape)
            .background(Brush.linearGradient(listOf(Color(0xFF28766E), Color(0xFF18484C))))
            .border(1.dp, Color(0x4084E8CF), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(initial, color = Color(0xFFE1FFF6), fontSize = if (compact) 27.sp else 40.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun CallDuration(started: Long) {
    var seconds by remember(started) {
        mutableLongStateOf((SystemClock.elapsedRealtime() - started).coerceAtLeast(0L) / 1_000L)
    }
    LaunchedEffect(started) {
        while (true) {
            val elapsed = (SystemClock.elapsedRealtime() - started).coerceAtLeast(0L)
            seconds = elapsed / 1_000L
            delay(1_000L - elapsed % 1_000L)
        }
    }
    val minutes = (seconds / 60).toString().padStart(2, '0')
    val remainder = (seconds % 60).toString().padStart(2, '0')
    Text("$minutes:$remainder", color = Color(0xFF98EFDA), fontSize = 13.sp, fontWeight = FontWeight.Medium)
}

@Composable
private fun ParticipantGrid(
    videos: List<RemoteCallVideo>,
    pinned: String?,
    onFocus: (String?) -> Unit,
    modifier: Modifier,
) {
    val focused = videos.firstOrNull { it.memberId == pinned }
    val visible = if (focused != null) listOf(focused) else videos
    BoxWithConstraints(modifier.padding(horizontal = 8.dp)) {
        val columns = when {
            maxWidth > maxHeight && videos.size > 6 -> 4
            maxWidth > maxHeight && videos.size > 2 -> 3
            maxWidth <= maxHeight && videos.size == 2 -> 1
            else -> 2
        }
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            visible.chunked(columns).forEach { row ->
                Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    row.forEach { participant ->
                        key(participant.memberId) {
                            Column(
                                Modifier.weight(1f).fillMaxHeight()
                                    .clip(RoundedCornerShape(16.dp)).background(Color(0xFF233C41))
                                    .clickable(onClickLabel = if (focused == null) "放大画面" else "还原网格") {
                                        onFocus(if (focused == null) participant.memberId else null)
                                    },
                            ) {
                                CallVideoView(
                                    participant.track, checkNotNull(participant.eglContext), mirror = participant.memberId.isEmpty(),
                                    modifier = Modifier.weight(1f).fillMaxWidth(),
                                )
                                ParticipantCaption(participant.nickname, participant.memberId, focused != null)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Keep the same short ID as the call picker, even when the nickname has to ellipsize. */
@Composable
internal fun ParticipantCaption(name: String, memberId: String, focused: Boolean, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = 7.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Text(
            name.ifBlank { "在线成员" }, modifier = Modifier.weight(1f),
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            color = Color(0xFFE5F3F1), fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium,
        )
        if (memberId.isNotEmpty()) {
            Text(
                "#${memberId.take(8)}", color = Color(0xFFB1CBC9), fontFamily = FontFamily.Monospace,
                fontSize = 11.sp, lineHeight = 16.sp, maxLines = 1,
            )
        }
        Text(
            if (focused) "还原" else "放大",
            color = Color(0xFF84E8CF), fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

private enum class Control { Microphone, Camera, Screen, Stop, Hangup }

@Composable
private fun RowScope.CallControlButton(
    compact: Boolean,
    control: Control,
    label: String,
    active: Boolean,
    danger: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scaleFeedback = animateFloatAsState(
        if (pressed) 0.91f else 1f, spring(dampingRatio = 0.78f, stiffness = 690f), label = "通话按钮反馈",
    )
    val fill by animateColorAsState(
        when {
            danger -> Color(0xFFD83452)
            control == Control.Stop -> Color(0xFF84E8CF)
            active -> Color(0xFF354B50)
            else -> Color(0xFFE5F6F0)
        },
        tween(170), label = "通话按钮背景",
    )
    val tint by animateColorAsState(
        if (control == Control.Stop || (!active && !danger)) Color(0xFF163735) else Color.White,
        tween(170), label = "通话图标颜色",
    )
    Column(
        modifier = Modifier.weight(1f).clip(RoundedCornerShape(22.dp))
            .graphicsLayer { alpha = if (enabled) 1f else 0.62f }
            .semantics { contentDescription = label }
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(if (compact) 48.dp else 56.dp)
                .graphicsLayer { scaleX = scaleFeedback.value; scaleY = scaleFeedback.value }
                .clip(CircleShape)
                .background(fill),
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(26.dp)) {
                val line = Stroke(width = 1.8f, cap = StrokeCap.Round)
                scale(size.width / 24f, pivot = Offset.Zero) {
                    when (control) {
                        Control.Microphone -> {
                            drawRoundRect(tint, Offset(9f, 2f), Size(6f, 12f), CornerRadius(3f), line)
                            drawArc(tint, 0f, 180f, false, Offset(5f, 4f), Size(14f, 14f), style = line)
                            drawLine(tint, Offset(12f, 18f), Offset(12f, 22f), 1.8f)
                        }
                        Control.Screen -> {
                            drawRoundRect(tint, Offset(2f, 3f), Size(20f, 15f), CornerRadius(3f), line)
                            drawLine(tint, Offset(7f, 21f), Offset(17f, 21f), 1.8f)
                            drawPath(Path().apply {
                                moveTo(8f, 11f); lineTo(12f, 7f); lineTo(16f, 11f)
                                moveTo(12f, 7f); lineTo(12f, 14f)
                            }, tint, style = line)
                        }
                        Control.Stop -> drawRoundRect(tint, Offset(5f, 5f), Size(14f, 14f), CornerRadius(3f))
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
        Text(label, color = Color.White.copy(alpha = 0.9f), fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
            setScalingType(if (mirror) RendererCommon.ScalingType.SCALE_ASPECT_FILL else RendererCommon.ScalingType.SCALE_ASPECT_FIT)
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
    key(renderer) { AndroidView(factory = { renderer }, modifier = modifier) }
}
