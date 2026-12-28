package com.lyrnox.qingliao.feature.call

import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Brush
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.lyrnox.qingliao.QingliaoApplication
import com.lyrnox.qingliao.core.ui.Avatar
import com.lyrnox.qingliao.core.ui.SegmentedTabs
import com.lyrnox.qingliao.core.network.ApiException
import com.lyrnox.qingliao.feature.chat.ui.ChatIcons
import com.lyrnox.qingliao.feature.chat.ChatMember
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import com.lyrnox.qingliao.core.network.CallRecord
import java.time.LocalDate
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable
internal fun CallCenter(onOpenConversation: (String) -> Unit) {
    val app = (LocalContext.current.applicationContext as QingliaoApplication).container
    val identity by app.authRepository.authState.collectAsStateWithLifecycle()
    val rooms by remember(app) { app.chatRepository.observeConversations() }
        .collectAsStateWithLifecycle(initialValue = emptyList())
    var records by remember(identity) { mutableStateOf<List<CallRecord>?>(null) }
    var error by remember(identity) { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var filter by remember(identity) { mutableIntStateOf(0) }
    var choose by remember(identity) { mutableStateOf(false) }
    LaunchedEffect(identity, reload) {
        records = null
        error = null
        try {
            records = withTimeoutOrNull(15_000L) { app.api.recentCalls() }
            if (records == null) error = "读取通话记录超时"
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = if ((e as? ApiException)?.status == 404) "服务器尚未开启通话记录" else "暂时无法读取通话记录"
        }
    }
    val colors = MaterialTheme.colorScheme
    val stamp = remember { DateTimeFormatter.ofPattern("HH:mm") }
    val dateLabel = remember { DateTimeFormatter.ofPattern("M月d日") }
    val zone = ZoneId.systemDefault()
    val today = LocalDate.now(zone)
    val visible = records.orEmpty().filter { filter == 0 || it.video == (filter == 2) }
    LazyColumn(
        Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item(key = "start") {
            Surface(
                onClick = { choose = true },
                color = colors.primaryContainer, contentColor = colors.onPrimaryContainer,
                shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    Modifier.background(Brush.horizontalGradient(listOf(colors.primaryContainer, colors.secondaryContainer)))
                        .padding(horizontal = 17.dp, vertical = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.size(48.dp).background(colors.primary, RoundedCornerShape(17.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(ChatIcons.Phone, null, Modifier.size(23.dp), tint = colors.onPrimary)
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 13.dp)) {
                        Text("发起通话", style = MaterialTheme.typography.titleLarge)
                        Spacer(Modifier.height(3.dp))
                        Text("选择会话，再拨打语音或视频", style = MaterialTheme.typography.bodySmall)
                    }
                    Icon(ChatIcons.Video, null, tint = colors.onSecondaryContainer)
                }
            }
        }
        item(key = "period") {
            Text("近 7 天的通话", Modifier.padding(start = 4.dp, top = 10.dp),
                style = MaterialTheme.typography.titleMedium, color = colors.onSurface)
        }
        item(key = "filter") {
            Row(
                Modifier.fillMaxWidth().padding(top = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SegmentedTabs(listOf("全部", "语音", "视频"), filter, Modifier.weight(1f)) { filter = it }
                FilledTonalIconButton(onClick = { reload++ }, enabled = records != null || error != null) {
                    Icon(ChatIcons.Retry, "刷新通话记录")
                }
            }
        }
        if (visible.isEmpty()) item(key = "feedback") {
            CallHistoryFeedback(
                filter = filter, loading = records == null && error == null,
                hasOtherCalls = !records.isNullOrEmpty(), error = error,
                onRetry = { reload++ }, onShowAll = { filter = 0 },
            )
        }
        if (error == null) {
            val days = visible.groupBy { Instant.ofEpochMilli(it.joined).atZone(zone).toLocalDate() }
            for ((day, calls) in days) {
                item(key = "day-$day") {
                    val title = when (day) {
                        today -> "今天"
                        today.minusDays(1) -> "昨天"
                        else -> dateLabel.format(day)
                    }
                    Text(title, Modifier.padding(start = 5.dp, top = 8.dp), style = MaterialTheme.typography.labelMedium,
                        color = colors.onSurfaceVariant)
                }
                items(calls, key = { it.id }) { record ->
                    CallRow(
                        title = record.title,
                        detail = (if (record.outgoing) "发起" else "加入") + (if (record.video) "视频" else "语音") + " · " + record.duration,
                        trailing = stamp.format(Instant.ofEpochMilli(record.joined).atZone(zone)),
                        video = record.video,
                        modifier = Modifier.animateItem(fadeInSpec = tween(160), placementSpec = tween(220)),
                    ) { onOpenConversation(record.roomId) }
                }
            }
        }
    }
    if (choose) AlertDialog(
        onDismissRequest = { choose = false }, title = { Text("选择会话") },
        text = {
            LazyColumn(Modifier.heightIn(max = 380.dp)) {
                if (rooms.isEmpty()) item { Text("请先添加联系人或加入群聊") }
                items(rooms, key = { it.roomId }) { room ->
                    CallRow(room.name, if (room.roomId == "lobby") "公开会话" else room.roomId) {
                        choose = false
                        onOpenConversation(room.roomId)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { choose = false }) { Text("取消") } },
    )
}

@Composable
internal fun CallHistoryFeedback(
    filter: Int,
    loading: Boolean,
    hasOtherCalls: Boolean,
    error: String?,
    onRetry: () -> Unit,
    onShowAll: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val title = when {
        loading -> "正在读取通话记录…"
        error != null -> error
        !hasOtherCalls -> "近 7 天没有通话"
        filter == 2 -> "没有视频通话记录"
        else -> "没有语音通话记录"
    }
    Surface(shape = RoundedCornerShape(22.dp), color = colors.surface, modifier = Modifier.fillMaxWidth()) {
        Column(
            Modifier.padding(horizontal = 16.dp, vertical = 22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (loading) {
                CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
            } else {
                Box(
                    Modifier.size(48.dp).background(
                        if (error != null) colors.errorContainer else colors.primaryContainer,
                        RoundedCornerShape(16.dp),
                    ),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        when {
                            error != null -> ChatIcons.Retry
                            filter == 2 -> ChatIcons.Video
                            else -> ChatIcons.Phone
                        },
                        contentDescription = null,
                        tint = if (error != null) colors.onErrorContainer else colors.onPrimaryContainer,
                    )
                }
            }
            Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            if (!loading) {
                when {
                    error != null -> FilledTonalButton(onClick = onRetry, modifier = Modifier.heightIn(min = 48.dp)) {
                        Text("重新加载")
                    }
                    hasOtherCalls -> FilledTonalButton(onClick = onShowAll, modifier = Modifier.heightIn(min = 48.dp)) {
                        Text("查看全部通话")
                    }
                    else -> Text("发起或加入通话后，记录会显示在这里", style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant, textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun CallRow(
    title: String,
    detail: String,
    trailing: String = "",
    video: Boolean = false,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(colors.surface)
            .clickable(onClick = onClick).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(44.dp).background(if (video) colors.tertiaryContainer else colors.primaryContainer, RoundedCornerShape(16.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (video) ChatIcons.Video else ChatIcons.Phone, null,
                tint = if (video) colors.onTertiaryContainer else colors.onPrimaryContainer)
        }
        Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (trailing.isNotEmpty()) Text(trailing, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
    }
}

internal data class DialRequest(val kind: String, val title: String, val target: String? = null, val callId: String? = null)

@Composable
internal fun IncomingCallDialog(
    caller: String,
    owner: String,
    video: Boolean,
    declining: Boolean,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    recording: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    // Keep the recorder's send and cancel buttons reachable. Never answer or
    // discard a recording implicitly when the user releases the microphone.
    if (recording) {
        Box(Modifier.fillMaxSize().safeDrawingPadding().padding(8.dp), contentAlignment = Alignment.TopCenter) {
            Surface(
                modifier = Modifier.widthIn(max = 424.dp).fillMaxWidth(),
                color = colors.surfaceContainerHigh, shape = RoundedCornerShape(22.dp), shadowElevation = 4.dp,
            ) {
                Row(
                    Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (video) ChatIcons.Video else ChatIcons.Phone, null, tint = colors.primary)
                    Column(Modifier.weight(1f)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(caller, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleSmall,
                                maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("#" + owner.take(8), style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                        }
                        Text(
                            if (video) "结束录音后可接听视频" else "结束录音后可接听语音",
                            style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant,
                        )
                    }
                    TextButton(onClick = onDecline, enabled = !declining) {
                        Text(if (declining) "拒绝中…" else "拒绝", color = colors.error)
                    }
                }
            }
        }
        return
    }
    AlertDialog(
        onDismissRequest = {},
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(if (video) ChatIcons.Video else ChatIcons.Phone, null, tint = colors.primary)
                Text(if (video) "视频通话邀请" else "语音通话邀请", style = MaterialTheme.typography.titleLarge)
            }
        },
        text = {
            Row(
                Modifier.fillMaxWidth().background(colors.surface, RoundedCornerShape(18.dp)).padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Avatar(name = caller, size = 46.dp)
                Column(Modifier.weight(1f)) {
                    Text(caller, style = MaterialTheme.typography.titleMedium, color = colors.onSurface,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("#" + owner.take(8), style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                }
            }
        },
        confirmButton = {
            Button(onClick = onAccept, enabled = !declining, modifier = Modifier.heightIn(min = 48.dp)) {
                Text("接听")
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDecline, enabled = !declining, modifier = Modifier.heightIn(min = 48.dp),
                colors = ButtonDefaults.textButtonColors(contentColor = colors.error),
            ) { Text(if (declining) "拒绝中…" else "拒绝") }
        },
    )
}

@Composable
internal fun ChooseCallDialog(
    kind: String, title: String, members: List<ChatMember>, selfId: String,
    existing: JSONObject?, dismiss: () -> Unit, direct: Boolean = false, dial: (DialRequest) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val currentKind = existing?.optString("kind") ?: kind
    val video = currentKind == "video"
    val icon = if (video) ChatIcons.Video else ChatIcons.Phone
    val peers = members.filter { it.id.isNotBlank() && it.id != selfId }.distinctBy { it.id }
    AlertDialog(
        onDismissRequest = dismiss,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    Modifier.size(44.dp).background(colors.primaryContainer, RoundedCornerShape(16.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(icon, null, tint = colors.onPrimaryContainer) }
                Column(Modifier.weight(1f)) {
                    Text(
                        if (existing != null) "已有通话" else if (video) "发起视频通话" else "发起语音通话",
                        style = MaterialTheme.typography.titleLarge,
                    )
                    Text(title, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        },
        text = {
            if (existing != null) {
                val mine = existing.isNull("target") || existing.optString("target") == selfId || existing.optString("owner") == selfId
                if (!mine || existing.optBoolean("joined")) Text("当前会话已有通话，请稍后再试")
                else CallRow(if (video) "加入视频通话" else "加入语音通话",
                    if (video) "将使用摄像头和麦克风" else "将使用麦克风", video = video) {
                    dial(DialRequest(currentKind, title, callId = existing.getString("id")))
                }
            } else {
                LazyColumn(
                    Modifier.fillMaxWidth().heightIn(max = 380.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (!direct) item {
                        Surface(
                            onClick = { dial(DialRequest(kind, title)) },
                            shape = RoundedCornerShape(18.dp), color = colors.primaryContainer,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Icon(ChatIcons.Members, null, Modifier.size(32.dp))
                                Column(Modifier.weight(1f)) {
                                    Text("多人通话", style = MaterialTheme.typography.titleMedium)
                                    Text("此会话中的其他成员均可加入", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                    item {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(if (direct) "双人私聊" else "只呼叫一人", Modifier.weight(1f),
                                style = MaterialTheme.typography.labelLarge)
                            if (peers.isNotEmpty()) Text("${peers.size} 人可呼叫",
                                style = MaterialTheme.typography.labelMedium, color = colors.primary)
                        }
                    }
                    if (peers.isEmpty()) item {
                        Text(
                            if (direct) "对方目前不在线" else "暂无其他在线成员",
                            Modifier.fillMaxWidth().background(colors.surface, RoundedCornerShape(16.dp)).padding(16.dp),
                            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                        )
                    }
                    items(peers, key = { it.id }) { person ->
                        val name = person.nickname.ifBlank { "在线成员" }
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.surface)
                                .clickable { dial(DialRequest(kind, name, target = person.id)) }.padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Avatar(name, 38.dp)
                            Column(Modifier.weight(1f)) {
                                Text(name, style = MaterialTheme.typography.titleMedium, color = colors.onSurface,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("#" + person.id.take(8), style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant)
                            }
                            Icon(icon, null, Modifier.size(20.dp), tint = colors.primary)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("取消") } },
    )
}
