package com.lyrnox.qingliao.feature.call

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Start/join may reserve server state before the reply arrives. Store its ID or
 * capability inside reserve so termination can release it after lifetime.join().
 * Only these two requests survive hangup, never media setup or polling.
 */
internal suspend fun <T : Any> awaitCallReservation(
    onTimeout: () -> Unit,
    reserve: suspend () -> T,
): T = coroutineScope {
    val deadline = launch {
        delay(20_000)
        onTimeout()
    }
    try {
        ensureActive()
        val result = withContext(NonCancellable) {
            withTimeoutOrNull(36_000L) { reserve() } ?: throw java.net.SocketTimeoutException("通话请求超时")
        }
        ensureActive()
        result
    } finally {
        deadline.cancel()
    }
}

/** Device commands can arrive on the UI thread before the WebRTC track exists. */
internal class TrackControl {
    private var enabled = true
    private var closed = false
    private var apply: ((Boolean) -> Boolean)? = null

    @Synchronized
    fun attach(isEnabled: () -> Boolean, setEnabled: (Boolean) -> Unit) {
        check(!closed) { "通话已结束" }
        // WebRTC returns false for a no-op, including enabling a fresh track.
        // Verify the actual state before publishing or updating the mute icon.
        val sync: (Boolean) -> Boolean = { target ->
            if (isEnabled() != target) setEnabled(target)
            isEnabled() == target
        }
        check(sync(enabled)) { "无法设置媒体轨道状态" }
        apply = sync
    }

    @Synchronized
    fun toggle(): Boolean {
        if (!closed && apply?.invoke(!enabled) != false) enabled = !enabled
        return enabled
    }

    @Synchronized
    fun close() {
        if (closed) return
        closed = true
        runCatching { apply?.invoke(false) }
        apply = null
    }
}

/** The SFU resets the whole subscriber connection when a publisher disappears. */
internal class CallSubscriptions {
    private val subscribed = mutableSetOf<String>()
    private val resetPending = AtomicBoolean()

    fun invalidate() {
        resetPending.set(true)
    }

    suspend fun sync(
        ready: Set<String>,
        reset: suspend () -> Unit,
        subscribe: suspend (List<String>) -> Unit,
    ) {
        // The poller owns subscribed. WebRTC can invalidate it on another thread
        // while reset or subscribe is suspended, even with ICE still connected.
        try {
            if (resetPending.getAndSet(false) || !ready.containsAll(subscribed)) {
                reset()
                subscribed.clear()
            }
            val fresh = ready - subscribed
            if (fresh.isEmpty()) return
            subscribe(fresh.toList())
            subscribed.addAll(fresh)
        } catch (error: Throwable) {
            // A failed answer leaves the SFU waiting for the old negotiation.
            invalidate()
            throw error
        }
    }
}

/** Two bad samples to reduce load, four healthy samples to restore detail. */
internal class VideoBudget {
    private var streak = 0
    var limited = false
        private set

    fun sample(rtt: Int?, loss: Double?): Boolean {
        val bad = (rtt ?: 0) >= 420 || (loss ?: 0.0) >= .08
        val healthy = (rtt != null || loss != null) && (rtt ?: 0) < 240 && (loss ?: 0.0) < .03
        streak = if (if (limited) healthy else bad) streak + 1 else 0
        if (streak >= (if (limited) 4 else 2)) {
            limited = !limited
            streak = 0
        }
        return limited
    }
}

/** The empty member ID represents our own camera in the group grid. */
internal fun retainedVideoFocus(
    selected: String?,
    remoteMemberIds: Set<String>,
    localVisible: Boolean,
): String? = selected?.takeIf { id ->
    if (id.isEmpty()) localVisible else id in remoteMemberIds
}
