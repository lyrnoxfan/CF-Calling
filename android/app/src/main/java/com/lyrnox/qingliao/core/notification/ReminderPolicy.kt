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

/** 用稳定的房号顺序轮转，避免冷门房间永久排在本轮请求上限之后。 */
internal fun reminderBatch(rooms: List<ConversationEntity>, after: String): List<String> {
    val ids = rooms.filter { it.canNotify() }.map { it.roomId }.sorted()
    return (ids.filter { it > after } + ids.filter { it <= after }).take(8)
}
