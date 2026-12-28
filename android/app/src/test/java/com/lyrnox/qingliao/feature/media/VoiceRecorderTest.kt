package com.lyrnox.qingliao.feature.media

import android.content.Context
import android.media.MediaRecorder
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.ConscryptMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowMediaRecorder

@ConscryptMode(ConscryptMode.Mode.OFF)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], shadows = [VoiceRecorderTest.BusyMicrophone::class])
class VoiceRecorderTest {
    @Implements(MediaRecorder::class)
    class BusyMicrophone : ShadowMediaRecorder() {
        companion object {
            var releases = 0
        }

        @Implementation
        override fun start() {
            if (releases == 0) error("microphone busy")
            super.start()
        }

        @Implementation
        override fun release() {
            releases++
            super.release()
        }
    }

    @Test
    fun failedStartReleasesDeviceAndAllowsAnotherRecording() {
        BusyMicrophone.releases = 0
        val recorder = VoiceRecorder(ApplicationProvider.getApplicationContext<Context>())
        assertTrue(recorder.start().isFailure)
        assertFalse(recorder.isRecording)
        assertEquals(1, BusyMicrophone.releases)
        assertTrue(recorder.start().isSuccess)
        assertTrue(recorder.isRecording)
        recorder.cancel()
        recorder.cancel()
        assertEquals(2, BusyMicrophone.releases)
    }
}
