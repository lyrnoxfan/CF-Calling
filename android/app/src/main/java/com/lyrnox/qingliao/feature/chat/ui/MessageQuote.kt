package com.lyrnox.qingliao.feature.chat.ui

/** Plain text only. A quote is an editable excerpt, never proof of authorship or a media reference. */
internal data class MessageQuote(val author: String, val excerpt: String) {
    val prefix: String get() = "> $author：$excerpt\n\n"

    fun replaceIn(draft: String, emoji: String = ""): String? {
        val body = parse(draft)?.let { draft.removePrefix(it.prefix) } ?: draft
        return (prefix + body + emoji).takeIf { it.length <= CHAT_MAX_TEXT_LENGTH }
    }

    companion object {
        private const val MAX_AUTHOR = 40
        private const val MAX_EXCERPT = 100
        private val whitespace = Regex("[\\s\\p{Z}]+")
        private val bidiControls = Regex("[\u202a-\u202e\u2066-\u2069]")

        fun parse(text: String): MessageQuote? {
            if (!text.startsWith("> ")) return null
            val end = text.indexOf('\n')
            if (end < 0 || text.getOrNull(end + 1) != '\n') return null
            val divider = text.indexOf('：')
            if (divider !in 3..(MAX_AUTHOR + 2) || end - divider !in 2..(MAX_EXCERPT + 1)) return null
            val author = text.substring(2, divider)
            val excerpt = text.substring(divider + 1, end)
            if (author.isBlank() || excerpt.isBlank()) return null
            return MessageQuote(author, excerpt)
        }

        fun from(message: ChatUiMessage): MessageQuote? {
            if (message.deleted || message.isOutbox || message.id.isBlank()) return null
            val content = when (message.kind) {
                "text" -> parse(message.text)?.let { message.text.removePrefix(it.prefix) } ?: message.text
                "image" -> "[图片]"
                "video" -> "[视频]"
                "audio" -> "[语音]"
                "file" -> "[文件]"
                else -> return null
            }
            val excerpt = content.singleLine(MAX_EXCERPT)
            if (excerpt.isEmpty()) return null
            val author = message.nickname.replace('：', ':').singleLine(MAX_AUTHOR).ifEmpty { "匿名" }
            return MessageQuote(author, excerpt)
        }

        private fun String.singleLine(limit: Int): String {
            val text = replace(bidiControls, "").replace(whitespace, " ").trim()
            return if (text.length <= limit) text else text.clipUtf16(limit - 1) + "…"
        }
    }
}

internal fun String.clipUtf16(limit: Int): String {
    if (length <= limit) return this
    val count = limit.coerceAtLeast(0)
    return take(if (count > 0 && this[count - 1].isHighSurrogate()) count - 1 else count)
}

internal val ChatUiMessage.canForward: Boolean
    get() = !deleted && !isOutbox && id.isNotBlank() && kind == "text" && text.isNotBlank()
