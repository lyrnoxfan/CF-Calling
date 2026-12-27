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
import androidx.compose.ui.text.font.FontWeight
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
    var filter by remember { mutableIntStateOf(0) }
    var choose by remember(identity) { mutableStateOf(false) }
    LaunchedEffect(identity, reload) {
        records = null
        error = null
        try {
            records = app.api.recentCalls()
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
        if (error != null) item { Text(error.orEmpty(), color = colors.error) }
        else if (records == null) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        else if (visible.isEmpty()) item {
            Column(Modifier.fillMaxWidth().padding(vertical = 44.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(ChatIcons.Phone, null, Modifier.size(42.dp), tint = colors.primary)
                Spacer(Modifier.height(16.dp))
                Text("暂无通话记录", style = MaterialTheme.typography.titleMedium)
            }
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
) {
    val colors = MaterialTheme.colorScheme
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
    val video = kind == "video"
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(if (existing != null) "已有通话" else if (video) "发起视频通话" else "发起语音通话") },
        text = {
            if (existing != null) {
                val currentKind = existing.optString("kind")
                val isVideo = currentKind == "video"
                val mine = existing.isNull("target") || existing.optString("target") == selfId || existing.optString("owner") == selfId
                if (!mine || existing.optBoolean("joined")) Text("当前会话已有通话，请稍后再试")
                else CallRow(if (isVideo) "加入视频通话" else "加入语音通话",
                    if (isVideo) "将使用摄像头和麦克风" else "将使用麦克风", video = isVideo) {
                    dial(DialRequest(currentKind, title, callId = existing.getString("id")))
                }
            } else {
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    if (!direct) item { CallRow("多人通话", "此会话中的其他成员均可加入", video = video) { dial(DialRequest(kind, title)) } }
                    item { Text(if (direct) "双人私聊" else "只呼叫一人", Modifier.padding(vertical = 12.dp), style = MaterialTheme.typography.labelLarge) }
                    val peers = members.filter { it.id.isNotBlank() && it.id != selfId }.distinctBy { it.id }
                    if (peers.isEmpty()) item { Text(if (direct) "对方目前不在线" else "暂无其他在线成员", style = MaterialTheme.typography.bodyMedium) }
                    items(peers, key = { it.id }) { person ->
                        CallRow(person.nickname, "#" + person.id.take(8), video = video) {
                            dial(DialRequest(kind, person.nickname, target = person.id))
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("取消") } },
    )
}
