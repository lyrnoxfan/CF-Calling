package com.lyrnox.qingliao.feature.chat.ui

import android.widget.Toast
import com.lyrnox.qingliao.core.network.isDirectRoom
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.lyrnox.qingliao.data.ChatRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.UUID

@Composable
internal fun ForwardTextDialog(repository: ChatRepository, source: ChatUiMessage, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val conversations by remember(repository) { repository.observeConversations() }
        .collectAsStateWithLifecycle(initialValue = emptyList())
    val clientIds = remember(source.roomId, source.id) { mutableMapOf<String, String>() }
    val targets = conversations.filter { it.roomId != source.roomId }
    var query by remember { mutableStateOf("") }
    var selectedId by remember { mutableStateOf<String?>(null) }
    var sending by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val selected = targets.firstOrNull { it.roomId == selectedId }
    val matches = targets.filter {
        it.name.contains(query.trim(), ignoreCase = true) || it.roomId.contains(query.trim(), ignoreCase = true)
    }

    AlertDialog(
        onDismissRequest = { if (!sending) onDismiss() },
        title = { Text(if (selected == null) "转发到" else "确认转发文字") },
        text = {
            Column {
                if (selected != null) {
                    Text(selected.name.ifBlank { selected.roomId }, style = MaterialTheme.typography.titleMedium)
                    if (selected.roomId == "lobby") {
                        Text("公共大厅的所有成员均可查看", color = MaterialTheme.colorScheme.error)
                    } else {
                        Text(if (selected.roomId.isDirectRoom()) "双人私聊" else "房号 ${selected.roomId}", style = MaterialTheme.typography.labelMedium)
                    }
                    Text(
                        source.text, modifier = Modifier.padding(top = 14.dp),
                        maxLines = 6, overflow = TextOverflow.Ellipsis,
                    )
                    if (failed) Text("未确认送达，请检查网络和房间权限后重试", color = MaterialTheme.colorScheme.error)
                } else {
                    OutlinedTextField(
                        value = query, onValueChange = { query = it },
                        label = { Text("搜索会话或房号") }, singleLine = true,
                    )
                    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 260.dp)) {
                        if (matches.isEmpty()) {
                            item { Text("没有匹配的其他会话", Modifier.padding(vertical = 20.dp)) }
                        }
                        items(matches, key = { it.roomId }) { target ->
                            Column(
                                Modifier.fillMaxWidth().clickable { selectedId = target.roomId }
                                    .padding(vertical = 10.dp),
                            ) {
                                Text(
                                    target.name.ifBlank { target.roomId }, maxLines = 1,
                                    overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall,
                                )
                                Text(
                                    if (target.roomId == "lobby") "公共大厅 · 所有人可见" else if (target.roomId.isDirectRoom()) "双人私聊" else target.roomId,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            if (selected != null) {
                TextButton(
                    enabled = !sending,
                    onClick = {
                        if (!sending) {
                            sending = true
                            failed = false
                            scope.launch {
                                val confirmed = try {
                                    val clientId = clientIds.getOrPut(selected.roomId) { UUID.randomUUID().toString() }
                                    repository.forwardText(source.roomId, source.id, selected.roomId, clientId).isSuccess
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (_: Exception) {
                                    false
                                }
                                sending = false
                                if (confirmed) {
                                    Toast.makeText(context, "已转发", Toast.LENGTH_SHORT).show()
                                    onDismiss()
                                } else failed = true
                            }
                        }
                    },
                ) { Text(if (sending) "转发中…" else "转发") }
            }
        },
        dismissButton = {
            TextButton(
                enabled = !sending,
                onClick = {
                    if (selected == null) onDismiss()
                    else {
                        failed = false
                        selectedId = null
                    }
                },
            ) { Text(if (selected == null) "取消" else "重新选择") }
        },
    )
}
