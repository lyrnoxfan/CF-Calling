package com.lyrnox.qingliao.feature.media

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.IntSize
import org.junit.Assert.assertEquals
import org.junit.Test

class ZoomableImageTest {
    @Test fun panoramicPhotoCannotBeDraggedOutThroughLetterboxMargins() {
        val viewport = IntSize(400, 800)
        val offset = imageOffset(viewport, IntSize(1600, 400), 1f, 2.5f,
            Offset.Zero, Offset(100f, 200f), Offset(600f, 900f))
        assertEquals(300f, offset.x, 0.001f)
        assertEquals(0f, offset.y, 0.001f)
    }

    @Test fun zoomKeepsTappedDetailInPlaceAndAccountsForPreviousPan() {
        val size = IntSize(400, 400)
        val focus = Offset(300f, 150f)
        val first = imageOffset(size, size, 1f, 2f, Offset.Zero, focus)
        assertEquals(Offset(-100f, 50f), first)
        val next = imageOffset(size, size, 2f, 3f, first, focus, Offset(10f, -20f))
        assertEquals(Offset(-190f, 80f), next)
        assertEquals(Offset.Zero, imageOffset(size, size, 3f, 1f, next, focus))
    }

    @Test fun rotationCentersTheAxisThatNowFits() {
        val offset = imageOffset(IntSize(800, 400), IntSize(400, 800), 2f, 2f,
            Offset(170f, -300f), Offset.Zero)
        assertEquals(0f, offset.x, 0.001f)
        assertEquals(-200f, offset.y, 0.001f)
    }
}
