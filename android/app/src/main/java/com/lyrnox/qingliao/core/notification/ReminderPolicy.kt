package com.lyrnox.qingliao.core.notification

import com.lyrnox.qingliao.core.network.ApiMessage
import com.lyrnox.qingliao.core.storage.entity.ConversationEntity

internal fun ConversationEntity.canNotify() = roomId != "lobby" && !muted && !archived

/** 只更新会话摘要。消息表中的最后一条仍是重连补拉历史的锚点。 */
internal fun ConversationEntity.withIncoming(
    page: List<ApiMessage>,
    owner: String,
    enabledAt: Long,
    now: Long,
): ConversationEntity? {
    if (!canNotify() || owner.isBlank()) return null
    val incoming = page.filter {
        !it.deleted && it.id.isNotBlank() && !it.mine && it.authorId != owner &&
            it.created >= enabledAt &&
            (it.created > lastMessageAt || (it.created == lastMessageAt && it.id > lastMessageId))
    }.distinctBy { it.id }
    val newest = incoming.maxWithOrNull(compareBy<ApiMessage> { it.created }.thenBy { it.id }) ?: return null
    return copy(
        lastMessageAt = newest.created,
        lastMessageId = newest.id,
        preview = "有新消息",
        unreadCount = (unreadCount + incoming.size).coerceAtMost(9999),
        updatedAt = now,
    )
}

internal data class QuietHours(
    val enabled: Boolean = false,
    val start: Int = 22 * 60,
    val end: Int = 8 * 60,
) {
    fun contains(minute: Int): Boolean = enabled && when {
        start == end -> true
        start < end -> minute in start until end
        else -> minute >= start || minute < end
    }
}
