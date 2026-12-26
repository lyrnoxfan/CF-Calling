package com.lyrnox.qingliao.feature.home

import com.lyrnox.qingliao.Conversation
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeConversationTest {
    private val friend = Conversation("f1", "阿青", "friend", preview = "HELLO", unread = 2)
    private val room = Conversation("Team-7", "小组", "room", unread = 1, muted = true)
    private val archived = room.copy(roomId = "Team-8", archived = true)
    private val snapshot = HomeSnapshot(
        conversations = listOf(friend, room, archived),
        archivedCount = 1,
    )

    private fun visible(filter: HomeFilter, query: String = "") =
        buildHomeUiState(snapshot, query, filter).visibleConversations

    @Test
    fun filtersSeparateActiveAndArchivedRoomsAndKeepMutedUnreadVisible() {
        assertEquals(listOf(friend, room), visible(HomeFilter.ALL))
        assertEquals(listOf(friend, room), visible(HomeFilter.UNREAD))
        assertEquals(listOf(friend), visible(HomeFilter.FRIENDS))
        assertEquals(listOf(room), visible(HomeFilter.ROOMS))
        assertEquals(listOf(archived), visible(HomeFilter.ARCHIVED))
    }

    @Test
    fun searchCombinesFilterWithRoomIdNameAndPreview() {
        assertEquals(listOf(room), visible(HomeFilter.ROOMS, "  team-7 "))
        assertEquals(listOf(friend), visible(HomeFilter.FRIENDS, "hello"))
        assertEquals(listOf(friend), visible(HomeFilter.ALL, "青"))
        assertTrue(visible(HomeFilter.ALL, "team-8").isEmpty())
        assertEquals(listOf(archived), visible(HomeFilter.ARCHIVED, "team-8"))
        assertTrue(visible(HomeFilter.ALL, "f1").isEmpty())
    }

    @Test
    fun timestampsUseLocalCalendarBoundariesInsteadOfFortyEightHourWindow() {
        val zone = ZoneId.of("Asia/Shanghai")
        val now = Instant.parse("2026-01-02T16:10:00Z").toEpochMilli() // 1/3 00:10
        fun format(timestamp: String) =
            homeConversationTime(Instant.parse(timestamp).toEpochMilli(), now, zone)
        assertEquals("00:05", format("2026-01-02T16:05:00Z"))
        assertEquals("昨天", format("2026-01-02T15:59:00Z"))
        // 24h 11m ago, two local dates earlier.
        assertEquals("周四", format("2026-01-01T15:59:00Z"))
        assertEquals("25/12/23", format("2025-12-23T03:00:00Z"))
        assertEquals("", homeConversationTime(0L, now, zone))
    }
}
