package com.lyrnox.qingliao.feature.call

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VideoFocusTest {
    @Test fun keepSelectionWhileOtherMembersOrLocalCameraChange() {
        var selected: String? = "peer"
        selected = retainedVideoFocus(selected, setOf("peer", "third"), localVisible = true)
        selected = retainedVideoFocus(selected, setOf("peer"), localVisible = false)
        assertEquals("peer", selected)
        selected = retainedVideoFocus(selected, setOf("third"), localVisible = true)
        assertNull(selected)
        assertNull(retainedVideoFocus(selected, setOf("third", "peer"), localVisible = true))
    }

    @Test fun hidingOurOwnCameraRestoresTheGrid() {
        assertEquals("", retainedVideoFocus("", setOf("peer"), localVisible = true))
        assertNull(retainedVideoFocus("", setOf("peer"), localVisible = false))
    }
}
