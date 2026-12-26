package com.lyrnox.qingliao.feature.contacts

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.lyrnox.qingliao.QingliaoApplication
import com.lyrnox.qingliao.core.network.*
import com.lyrnox.qingliao.data.model.AuthState
import com.lyrnox.qingliao.feature.chat.ui.ChatIcons
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun ContactsPane(onOpenConversation: (String) -> Unit) {
    val app = (LocalContext.current.applicationContext as QingliaoApplication).container
    val identity by app.authRepository.authState.collectAsStateWithLifecycle()
    val owner = (identity as? AuthState.SignedIn)?.profile?.id ?: return
    var shared by rememberSaveable(owner) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)
            .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(18.dp)).padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf("双人私聊", "共享会话").forEachIndexed { i, title ->
                val active = shared == (i == 1)
                Surface(
                    selected = active, onClick = { shared = i == 1 },
                    shape = RoundedCornerShape(14.dp), modifier = Modifier.weight(1f),
                    color = if (active) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.surfaceVariant,
                    contentColor = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                ) {
                    Box(Modifier.heightIn(min = 44.dp), contentAlignment = Alignment.Center) {
                        Text(title, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        if (shared) {
            Text("旧版 QLF1 好友码可由多人使用，请仅分享给信任的人。", Modifier.padding(horizontal = 16.dp),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            SharedContactsPane(onOpenConversation)
        } else key(owner) {
            DirectContacts(app.api::contacts, onOpenConversation)
        }
    }
}

@Composable
internal fun DirectContacts(
    load: suspend (ContactAction, String) -> DirectBook,
    open: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val colors = MaterialTheme.colorScheme
    var book by remember { mutableStateOf<DirectBook?>(null) }
    var loading by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf("") }

    fun submit(action: ContactAction, value: String = "") {
        if (loading) return
        loading = true
        notice = ""
        scope.launch {
            try {
                val result = load(action, value)
                book = result
                if (action != ContactAction.OPEN) query = ""
                if (action == ContactAction.REQUEST) {
                    adding = false
                    code = ""
                    notice = "已发送申请，等待对方同意"
                }
                result.opened?.let(open)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notice = when {
                    e is ApiException && e.status == 404 && action == ContactAction.OPEN -> "服务器尚未开启双人私聊，可从共享会话使用旧版好友码"
                    e is ApiException && e.status in 400..499 -> e.message
                    else -> "同步失败，请稍后刷新重试"
                }
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(Unit) { submit(ContactAction.OPEN) }
    val entries = book?.links.orEmpty().filter { (it.nickname + " #" + it.tag).contains(query.trim(), true) }
    LazyColumn(
        Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            Surface(color = colors.primaryContainer, shape = RoundedCornerShape(22.dp)) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("我的私聊码", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        IconButton(enabled = !loading, onClick = { submit(ContactAction.OPEN) }) {
                            Icon(ChatIcons.Retry, "刷新私聊")
                        }
                    }
                    val myCode = book?.code
                    if (myCode != null) Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(myCode, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.bodyMedium)
                        TextButton(onClick = {
                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            clipboard.setPrimaryClip(ClipData.newPlainText("轻聊私聊码", myCode))
                            notice = "已复制私聊码"
                        }) { Text("复制") }
                    }
                    Text("对方同意后才能私聊。匿名身份过期后无法找回。", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        if (loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if (notice.isNotBlank()) item { Text(notice, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
        if (book != null) {
            item {
                Button(
                    onClick = { adding = !adding; notice = "" },
                    modifier = Modifier.fillMaxWidth(), enabled = !loading, shape = RoundedCornerShape(14.dp),
                ) { Text(if (adding) "取消添加" else "添加好友") }
                if (adding) {
                    OutlinedTextField(
                        value = code, onValueChange = { code = it.take(80) }, modifier = Modifier.fillMaxWidth(),
                        singleLine = true, label = { Text("粘贴对方的 QLD1 私聊码") },
                        supportingText = { if (code.trim().startsWith("QLF1.")) Text("请在共享会话中使用旧版好友码") },
                    )
                    Button(
                        onClick = { submit(ContactAction.REQUEST, code.trim()) },
                        enabled = !loading && directCodePattern.matches(code.trim()), modifier = Modifier.fillMaxWidth(),
                    ) { Text("发送申请") }
                } else {
                    OutlinedTextField(
                        query, { query = it.take(80) }, modifier = Modifier.fillMaxWidth(), singleLine = true,
                        placeholder = { Text("搜索昵称或编号") }, shape = RoundedCornerShape(16.dp),
                        leadingIcon = { Icon(ChatIcons.Search, null) },
                    )
                }
            }
            if (entries.isEmpty()) item {
                Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) {
                    Text(if (query.isEmpty()) "交换私聊码，添加第一位好友" else "没有找到联系人", color = colors.onSurfaceVariant)
                }
            }
        }
        for ((type, heading) in listOf("received" to "收到的申请", "friend" to "我的好友", "sent" to "已发送")) {
            val group = entries.filter { it.status == type }
            if (group.isEmpty()) continue
            item { Text("$heading · ${group.size}", Modifier.padding(top = 8.dp), color = colors.primary, style = MaterialTheme.typography.labelLarge) }
            items(group, key = { it.id }) { person ->
                val roomId = person.roomId
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
                        .then(if (roomId != null) Modifier.clickable { open(roomId) } else Modifier)
                        .padding(horizontal = 10.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(42.dp).background(colors.secondaryContainer, CircleShape), contentAlignment = Alignment.Center) {
                        Text(person.nickname.take(1), color = colors.onSecondaryContainer, fontWeight = FontWeight.Bold)
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                        Text(person.nickname, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                        Text("#${person.tag}", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                    if (type == "received") {
                        TextButton(enabled = !loading, onClick = { submit(ContactAction.DECLINE, person.id) }) { Text("拒绝") }
                        FilledTonalButton(enabled = !loading, onClick = { submit(ContactAction.ACCEPT, person.id) }) { Text("同意") }
                    } else if (type == "sent") {
                        TextButton(enabled = !loading, onClick = { submit(ContactAction.CANCEL, person.id) }) { Text("撤回") }
                    }
                }
            }
        }
    }
}
