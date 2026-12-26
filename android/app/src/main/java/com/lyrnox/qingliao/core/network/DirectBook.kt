package com.lyrnox.qingliao.core.network

import org.json.JSONObject

internal val directCodePattern = Regex("QLD1\\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
private val directRoomPattern = Regex("dm-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
internal fun String.isDirectRoom() = directRoomPattern.matches(this)

enum class ContactAction { OPEN, REQUEST, ACCEPT, DECLINE, CANCEL }

data class DirectContact(val id: String, val nickname: String, val tag: String, val status: String, val roomId: String?)
data class DirectBook(val code: String, val links: List<DirectContact>, val opened: String? = null)

internal fun parseDirectBook(response: JSONObject): DirectBook {
    val code = response.getString("code")
    require(directCodePattern.matches(code))
    val links = response.getJSONArray("links")
    val items = buildList {
        for (index in 0 until links.length()) {
            val row = links.getJSONObject(index)
            val status = row.getString("status")
            require(status in setOf("friend", "received", "sent"))
            val room = if (status == "friend") row.getString("roomId").also { require(it.isDirectRoom()) } else null
            add(DirectContact(row.getString("id"), row.getString("nickname"), row.getString("tag"), status, room))
        }
    }
    val opened = response.optString("opened").takeIf { id ->
        id.isDirectRoom() && items.any { it.roomId == id }
    }
    return DirectBook(code, items, opened)
}
