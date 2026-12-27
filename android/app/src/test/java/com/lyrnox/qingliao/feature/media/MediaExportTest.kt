package com.lyrnox.qingliao.feature.media

import com.lyrnox.qingliao.feature.chat.ui.ChatDeliveryState
import com.lyrnox.qingliao.feature.chat.ui.ChatUiMessage
import com.lyrnox.qingliao.feature.chat.ui.toMediaRefOrNull
import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class MediaExportTest {
    @get:Rule val files = TemporaryFolder()

    private val message = ChatUiMessage(
        id = "msg", kind = "file", filename = "../会议纪要.pdf",
        mime = "application/pdf", size = 1234L,
    )

    @Test fun chatMetadataReachesBothExportActions() = runTest {
        val request = requireNotNull(message.toMediaRefOrNull("room")).toViewerRequest()
        assertEquals("room", request.roomId)
        assertEquals(1234L, request.size)
        val exports = mutableListOf<Pair<String, String>>()
        val controller = MediaViewerController(
            scope = this,
            request = request,
            loader = MediaFileLoader { _, _, _ -> Result.success(File("cached")) },
            saver = MediaSaveAction { _, name, mime ->
                exports += name to mime
                Result.success(name)
            },
            sharer = MediaShareAction { _, name, mime ->
                exports += name to mime
                Result.success(Unit)
            },
        )
        controller.load()
        testScheduler.runCurrent()
        controller.save()
        controller.share()
        testScheduler.runCurrent()
        assertEquals(List(2) { "会议纪要.pdf" to "application/pdf" }, exports)
    }

    @Test fun rejectedMessagesCannotOpenCachedMedia() {
        assertNull(message.copy(deleted = true).toMediaRefOrNull("room"))
        assertNull(message.copy(delivery = ChatDeliveryState.FAILED).toMediaRefOrNull("room"))
        assertNull(message.copy(id = "").toMediaRefOrNull("room"))
    }

    @Test fun duplicateNamesKeepPreviousBytesAndExtension() {
        val original = files.newFile("记录.pdf").apply { writeText("first") }
        val next = reserveExportFile(files.root, original.name)
        next.writeText("second")
        assertEquals("记录 (1).pdf", next.name)
        assertEquals("first", original.readText())
        assertEquals("记录 (2).pdf", reserveExportFile(files.root, original.name).name)
    }
}
