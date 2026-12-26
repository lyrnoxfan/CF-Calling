package com.lyrnox.qingliao.core.notification

import com.lyrnox.qingliao.core.network.ApiMessage
import com.lyrnox.qingliao.core.storage.entity.ConversationEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ReminderPolicyTest {
    private val room = ConversationEntity("a", "私聊", "friend", "", 42, "a", 1, "", true, false, false, 42)
    private val newMessage = ApiMessage("b", text = "私密正文", authorId = "other", created = 42)

    @Test
    fun deduplicatesAndFiltersByOwnerAndHighWaterMark() {
        val page = listOf(
            newMessage.copy(id = "a"),
            newMessage.copy(id = "z", deleted = true),
            newMessage.copy(id = "y", authorId = "me"),
            newMessage.copy(id = "x", mine = true),
            newMessage, newMessage,
        )
        val next = requireNotNull(room.withIncoming(page, "me", 40, 45))
        assertEquals("b", next.lastMessageId)
        assertEquals(2, next.unreadCount)
        assertFalse(next.preview.contains(newMessage.text))
        assertNull(next.withIncoming(page, "me", 40, 50))
        assertNull(room.withIncoming(page, "me", 43, 50))
    }

    @Test
    fun skipsLobbyMutedArchivedAndNoIdentity() {
        val page = listOf(newMessage)
        val excluded = listOf(room.copy(roomId = "lobby"), room.copy(archived = true), room.copy(muted = true))
        for (item in excluded) assertNull(item.withIncoming(page, "me", 40, 45))
        assertNull(room.withIncoming(page, "", 40, 45))
    }

    @Test
    fun quietHoursRespectBoundariesAndMidnight() {
        val overnight = QuietHours(enabled = true)
        assertFalse(QuietHours().contains(0))
        assertEquals(true, overnight.contains(22 * 60))
        assertEquals(true, overnight.contains(0))
        assertFalse(overnight.contains(8 * 60))
        assertFalse(overnight.contains(21 * 60 + 59))
        val daytime = QuietHours(true, 720, 780)
        assertEquals(true, daytime.contains(779))
        assertFalse(daytime.contains(780))
        assertFalse(daytime.contains(0))
        assertEquals(true, QuietHours(true, 600, 600).contains(0))
    }
}
