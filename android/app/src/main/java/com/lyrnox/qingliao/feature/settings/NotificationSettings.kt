package com.lyrnox.qingliao.feature.settings

import android.Manifest
import android.app.TimePickerDialog
import androidx.compose.runtime.DisposableEffect
import com.lyrnox.qingliao.core.notification.QuietHours
import java.util.Locale
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.lyrnox.qingliao.QingliaoApplication

@Composable
internal fun NotificationSettings() {
    val context = LocalContext.current
    val reminders = (context.applicationContext as QingliaoApplication).container.reminders
    var enabled by remember { mutableStateOf(reminders.enabled()) }
    var permitted by remember { mutableStateOf(reminders.permitted()) }
    LifecycleResumeEffect(reminders) {
        permitted = reminders.permitted()
        enabled = reminders.enabled()
        onPauseOrDispose {}
    }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) reminders.enable()
        enabled = reminders.enabled()
        permitted = reminders.permitted()
    }

    Column(Modifier.padding(horizontal = 6.dp, vertical = 8.dp)) {
        Row(
            Modifier.fillMaxWidth().toggleable(value = enabled, role = Role.Switch) { next ->
                when {
                    !next -> reminders.disable()
                    Build.VERSION.SDK_INT >= 33 &&
                        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED ->
                        request.launch(Manifest.permission.POST_NOTIFICATIONS)
                    else -> reminders.enable()
                }
                enabled = reminders.enabled()
                permitted = reminders.permitted()
            },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("后台消息提醒", Modifier.weight(1f))
            Switch(checked = enabled, onCheckedChange = null)
        }
        Text(
            "仅提醒未静音、未归档的好友和房间。隐藏昵称和正文。后台每轮最多检查 8 个会话，间隔至少 15 分钟，省电模式下可能延迟。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (enabled) {
            var hours by remember(reminders) { mutableStateOf(reminders.quietHours) }
            QuietHoursSettings(hours) {
                reminders.quietHours = it
                hours = it
            }
        }
        if (!permitted) {
            TextButton(onClick = {
                context.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                )
            }) { Text("前往系统通知设置") }
        }
    }
}

@Composable
internal fun QuietHoursSettings(hours: QuietHours, onChange: (QuietHours) -> Unit) {
    var editingStart by remember { mutableStateOf<Boolean?>(null) }
    val context = LocalContext.current
    Row(
        Modifier.fillMaxWidth().toggleable(hours.enabled, role = Role.Switch) {
            onChange(hours.copy(enabled = it))
        },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("定时免打扰", Modifier.weight(1f))
        Switch(checked = hours.enabled, onCheckedChange = null)
    }
    if (!hours.enabled) return
    fun time(value: Int) = String.format(Locale.ROOT, "%02d:%02d", value / 60, value % 60)
    Row(Modifier.fillMaxWidth()) {
        TextButton(onClick = { editingStart = true }, modifier = Modifier.weight(1f)) {
            Text("开始 " + time(hours.start))
        }
        TextButton(onClick = { editingStart = false }, modifier = Modifier.weight(1f)) {
            Text("结束 " + time(hours.end))
        }
    }
    val range = when {
        hours.start == hours.end -> "开始和结束相同，全天免打扰"
        hours.start > hours.end -> "按本地时间，次日结束"
        else -> "按本地时间，当天结束"
    }
    Text(
        "$range。期间照常记录未读，不弹出新消息通知。",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    val start = editingStart ?: return
    DisposableEffect(context, start, hours) {
        val initial = if (start) hours.start else hours.end
        val picker = TimePickerDialog(context, { _, h, m ->
            val minutes = h * 60 + m
            editingStart = null
            onChange(if (start) hours.copy(start = minutes) else hours.copy(end = minutes))
        }, initial / 60, initial % 60, true)
        picker.setOnDismissListener { editingStart = null }
        picker.show()
        onDispose {
            picker.setOnDismissListener(null)
            picker.dismiss()
        }
    }
}
