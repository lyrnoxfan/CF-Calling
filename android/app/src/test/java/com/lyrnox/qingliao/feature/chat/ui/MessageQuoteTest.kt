package com.lyrnox.qingliao.feature.chat.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MessageQuoteTest {
    private val original = ChatUiMessage("m1", nickname = "小明", text = "今晚\n  七点见！")

    @Test
    fun replyPreservesDraftAndReplacesPreviousQuote() {
        val quote = requireNotNull(MessageQuote.from(original))
        assertEquals("> 小明：今晚 七点见！\n\n", quote.prefix)
        val body = "好\n我带相机"
        val draft = requireNotNull(quote.replaceIn(body))
        assertEquals(quote, MessageQuote.parse(draft))
        val next = MessageQuote("小雪", "下雨了")
        assertEquals(next.prefix + body, next.replaceIn(draft))
        assertEquals(next.prefix + body + "👍", next.replaceIn(draft, "👍"))
        assertEquals("好 我带相机", MessageQuote.from(original.copy(text = draft))?.excerpt)
    }

    @Test
    fun roomOrMediaSecretsAreNeverTakenFromAttachmentMetadata() {
        val image = original.copy(kind = "image", text = "private-ticket", filename = "secret.jpg")
        assertEquals("> 小明：[图片]\n\n", MessageQuote.from(image)?.prefix)
        assertFalse(image.canForward)
        assertTrue(original.canForward)
        for (unavailable in listOf(original.copy(deleted = true), original.copy(kind = "system"),
                original.copy(id = ""), original.copy(delivery = ChatDeliveryState.PENDING))) {
            assertNull(MessageQuote.from(unavailable))
            assertFalse(unavailable.canForward)
        }
    }

    @Test
    fun unicodeTruncationAndMessageLimit() {
        val quote = requireNotNull(MessageQuote.from(original.copy(text = "😀".repeat(80))))
        assertEquals("😀".repeat(49) + "…", quote.excerpt)
        assertEquals("abc", "abc😀".clipUtf16(4))
        assertNull(quote.replaceIn("a".repeat(CHAT_MAX_TEXT_LENGTH)))
        assertEquals(quote, MessageQuote.parse(quote.prefix))
    }

    @Test
    fun plainTextAndMalformedPrefixesRemainText() {
        for (raw in listOf("> comment", "> 李：\n\n正文", "> ：正文\n\n回复", "> 张：正文\n回复")) {
            assertNull(MessageQuote.parse(raw))
        }
        val quote = MessageQuote.from(original.copy(nickname = "小\n明：早\u202e"))
        assertEquals("小 明:早", quote?.author)
    }
}
