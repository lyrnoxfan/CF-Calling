package com.lyrnox.qingliao.feature.call

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CallReservationTest {
    @Test fun hangupStillRecordsTheInvitationButNeverJoins() = runTest {
        val events = mutableListOf<String>()
        val sent = CompletableDeferred<Unit>()
        val reply = CompletableDeferred<String>()
        val session = launch {
            awaitCallReservation({ error("unnecessary timeout") }) {
                sent.complete(Unit)
                events.add(reply.await())
            }
            events.add("join")
        }
        sent.await()
        session.cancel()
        reply.complete("invitation-id")
        session.join()
        assertEquals(listOf("invitation-id"), events)
    }

    @Test fun timedOutJoinKeepsItsLateCapabilityWithoutStartingDevices() = runTest {
        val events = mutableListOf<String>()
        val session = launch {
            val lifetime = this
            awaitCallReservation({
                events.add("timeout")
                lifetime.cancel()
            }) {
                delay(25_000)
                events.add("cap")
            }
            events.add("open camera")
        }
        session.join()
        assertTrue(session.isCancelled)
        assertEquals(listOf("timeout", "cap"), events)
    }

    @Test fun promptSuccessCancelsTimerAndReturnsIceConfiguration() = runTest {
        val value = awaitCallReservation({ error("unexpected timeout") }) {
            delay(100)
            "ice"
        }
        assertEquals("ice", value)
    }
}
