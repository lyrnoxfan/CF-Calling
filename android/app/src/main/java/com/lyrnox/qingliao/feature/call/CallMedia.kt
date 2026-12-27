package com.lyrnox.qingliao.feature.call

/** Device commands can arrive on the UI thread before the WebRTC track exists. */
internal class TrackControl {
    private var enabled = true
    private var closed = false
    private var apply: ((Boolean) -> Boolean)? = null

    @Synchronized
    fun attach(setEnabled: (Boolean) -> Boolean) {
        check(!closed) { "通话已结束" }
        check(setEnabled(enabled)) { "无法设置媒体轨道状态" }
        apply = setEnabled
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
    private var resetPending = false

    fun invalidate() {
        resetPending = true
    }

    suspend fun sync(
        ready: Set<String>,
        reset: suspend () -> Unit,
        subscribe: suspend (List<String>) -> Unit,
    ) {
        if (resetPending || !ready.containsAll(subscribed)) {
            resetPending = true
            reset()
            subscribed.clear()
            resetPending = false
        }
        val fresh = ready - subscribed
        if (fresh.isEmpty()) return
        // Failure between offer and answer leaves the server waiting for an answer.
        resetPending = true
        subscribe(fresh.toList())
        subscribed.addAll(fresh)
        resetPending = false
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
