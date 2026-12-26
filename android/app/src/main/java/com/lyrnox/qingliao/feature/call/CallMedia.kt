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
