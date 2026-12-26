package com.lyrnox.qingliao.core.network

import org.json.JSONObject

data class CallRecord(
    val id: String, val roomId: String, val title: String, val video: Boolean,
    val outgoing: Boolean, val joined: Long, val leftAt: Long?,
) {
    val duration: String get() {
        val seconds = ((leftAt ?: return "尚未结束") - joined).coerceAtLeast(0L) / 1000
        return if (seconds < 60) "${seconds}秒" else "${seconds / 60}分${seconds % 60}秒"
    }
}

internal fun parseCallRecords(response: JSONObject): List<CallRecord> {
    val rows = response.getJSONArray("calls")
    return buildList {
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            val id = row.getString("roomId")
            add(CallRecord(
                row.getString("id"), id,
                if (row.isNull("name")) "私人会话 · ${id.takeLast(6)}" else row.getString("name"),
                row.getString("kind") == "video", row.optInt("outgoing") == 1,
                row.getLong("joined"), if (row.isNull("leftAt")) null else row.getLong("leftAt"),
            ))
        }
    }
}
