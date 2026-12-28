package com.lyrnox.qingliao.feature.call

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class CallMediaTest {
    @Test fun targetedCallsWaitForTheSelectedPeer() {
        assertEquals("等待对方加入", CallUiState(peerId = "person").waitingMessage)
        assertEquals("等待其他成员加入", CallUiState().waitingMessage)
    }

    @Test fun projectionPreservesAspectRatioAndAvoidsUpscaling() {
        assertEquals(720 to 1280, screenSize(1080, 1920))
        assertEquals(1280 to 720, screenSize(1920, 1080))
        assertEquals(400 to 600, screenSize(401, 601))
    }

    @Test fun qualityRequiresSustainedPressureAndSlowRecovery() {
        val budget = VideoBudget()
        assertFalse(budget.sample(500, null))
        assertFalse(budget.sample(null, null))
        assertFalse(budget.sample(500, null))
        assertTrue(budget.sample(90, .10))
        repeat(3) { assertTrue(budget.sample(82, .01)) }
        assertTrue(budget.sample(null, null))
        repeat(3) { assertTrue(budget.sample(82, .01)) }
        assertFalse(budget.sample(90, .01))
    }

    @Test fun alreadyEnabledTracksCanStartVoiceAndVideoCalls() {
        // WebRTC returns whether the value changed. A new track starts enabled.
        val device = TrackControl()
        var enabled = true
        var writes = 0
        device.attach({ enabled }) {
            writes++
            enabled = it
        }
        assertEquals(0, writes)
        assertFalse(device.toggle())
        assertFalse(enabled)
        assertTrue(device.toggle())
        assertTrue(enabled)
        device.close()
        assertFalse(enabled)
    }

    @Test fun alreadyMutedTrackAcceptsEarlyMuteWithoutWriting() {
        val mic = TrackControl()
        mic.toggle()
        mic.attach({ false }) { error("already muted") }
        mic.close()
    }

    @Test fun muteBeforeTrackCreationPersistsAndHangupDisablesMedia() {
        val mic = TrackControl()
        val applied = mutableListOf<Boolean>()
        assertFalse(mic.toggle())
        mic.attach({ applied.lastOrNull() ?: true }) { applied.add(it) }
        assertEquals(listOf(false), applied)
        assertTrue(mic.toggle())
        mic.close()
        mic.close()
        mic.toggle()
        assertEquals(listOf(false, true, false), applied)
    }

    @Test fun closedCallRejectsLateCameraTrack() {
        val camera = TrackControl()
        camera.close()
        assertThrows(IllegalStateException::class.java) { camera.attach({ error("late read") }) { error("late write") } }
    }

    @Test fun failedMuteIsNotReportedAsMuted() {
        val mic = TrackControl()
        mic.attach({ true }) { /* write ignored */ }
        assertTrue(mic.toggle())
    }

    @Test fun cannotPublishIfInitialMuteFails() {
        val mic = TrackControl()
        mic.toggle()
        assertThrows(IllegalStateException::class.java) { mic.attach({ true }) { /* write ignored */ } }
    }

    @Test fun memberRejoiningSameCallGetsNewSubscription() = runTest {
        val actions = mutableListOf<String>()
        val s = CallSubscriptions()
        suspend fun poll(vararg ids: String) = s.sync(
            ids.toSet(), { actions.add("reset") }, { actions.add(it.joinToString()) },
        )
        poll("Alice")
        poll("Alice", "Bob")
        poll("Alice", "Bob")
        poll("Bob")
        poll("Alice", "Bob")
        assertEquals(listOf("Alice", "Bob", "reset", "Bob", "Alice"), actions)
    }

    @Test fun trackLossDuringAnswerRebuildsAllTracksEvenIfMembersStay() = runTest {
        val s = CallSubscriptions()
        val actions = mutableListOf<String>()
        s.sync(setOf("Alice"), { error("initial reset") }, { actions.addAll(it) })
        val both = linkedSetOf("Alice", "Bob")
        s.sync(both, { error("early reset") }) {
            actions.addAll(it)
            // Alice loses a track while Bob's answer is pending.
            s.invalidate()
            s.invalidate()
        }
        s.sync(both, { actions.add("reset") }, { actions.addAll(it) })
        s.sync(both, { error("already restored") }, { error("duplicate subscription") })
        assertEquals(listOf("Alice", "Bob", "reset", "Alice", "Bob"), actions)
    }

    @Test fun failedAnswerAndFailedResetRetryBeforeAnyNewOffer() = runTest {
        val s = CallSubscriptions()
        val actions = mutableListOf<String>()
        val ready = setOf("a", "b")
        val first = runCatching { s.sync(ready, { error("not yet") }, { error("answer failed") }) }
        assertEquals("answer failed", first.exceptionOrNull()?.message)
        val second = runCatching { s.sync(ready, { error("offline") }, { error("must reset first") }) }
        assertEquals("offline", second.exceptionOrNull()?.message)
        s.sync(ready, { actions.add("reset") }, { actions.addAll(it) })
        s.sync(ready, { error("already reset") }, { error("duplicate tracks") })
        assertEquals(listOf("reset", "a", "b"), actions)
    }
}
