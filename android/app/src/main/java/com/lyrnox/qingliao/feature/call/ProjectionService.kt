package com.lyrnox.qingliao.feature.call

import android.app.*
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import android.os.IBinder
import java.util.concurrent.atomic.AtomicReference
import org.webrtc.*

/** Only the call which requested consent can claim the one-shot projection token. */
class ProjectionService : Service() {
    companion object {
        private const val CHANNEL = "screen-share"
        private val owner = AtomicReference<CallSession?>()

        internal fun request(context: Context, session: CallSession, consent: Intent) {
            check(owner.compareAndSet(null, session))
            try {
                context.startForegroundService(Intent(context, ProjectionService::class.java)
                    .putExtra("call", session.state.value.callId).putExtra("consent", consent))
            } catch (e: Exception) {
                owner.compareAndSet(session, null)
                throw e
            }
        }

        internal fun release(context: Context, session: CallSession) {
            if (owner.compareAndSet(session, null)) context.stopService(Intent(context, ProjectionService::class.java))
        }
    }

    private var active: CallSession? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = owner.get()
        if (session == null || intent == null || intent.getStringExtra("call") != session.state.value.callId) {
            if (session == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        if (intent.action == "stop") {
            session.stopSharing()
            return START_NOT_STICKY
        }
        active = session
        try {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "屏幕共享", NotificationManager.IMPORTANCE_LOW))
            val stop = PendingIntent.getService(this, 0, Intent(this, ProjectionService::class.java)
                .setAction("stop").putExtra("call", session.state.value.callId),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notification = Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setContentTitle("轻聊 · 正在共享屏幕")
                .setContentText("通话成员可以看到你选择的内容")
                .setContentIntent(packageManager.getLaunchIntentForPackage(packageName)?.let {
                    PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
                })
                .addAction(Notification.Action.Builder(null, "停止共享", stop).build())
                .setOngoing(true).build()
            startForeground(4001, notification)
            @Suppress("DEPRECATION")
            session.beginProjection(checkNotNull(intent.getParcelableExtra<Intent>("consent")))
        } catch (_: Exception) {
            session.sharingFailed()
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        active?.let { if (owner.compareAndSet(it, null)) it.stopSharing() }
        super.onDestroy()
    }
}

internal class ScreenSource(consent: Intent, stopped: () -> Unit, resized: (Int, Int) -> Unit) {
    private val capture = ScreenCapturerAndroid(consent, object : MediaProjection.Callback() {
        override fun onStop() = stopped()
        override fun onCapturedContentResize(width: Int, height: Int) = resized(width, height)
    })
    private var texture: SurfaceTextureHelper? = null
    private var source: VideoSource? = null
    var track: VideoTrack? = null
        private set
    private var size = 0 to 0

    fun start(context: Context, factory: PeerConnectionFactory, egl: EglBase.Context): VideoTrack {
        val helper = checkNotNull(SurfaceTextureHelper.create("Screen", egl))
        texture = helper
        val video = factory.createVideoSource(true)
        source = video
        capture.initialize(helper, context, video.capturerObserver)
        val metrics = context.resources.displayMetrics
        size = screenSize(metrics.widthPixels, metrics.heightPixels)
        capture.startCapture(size.first, size.second, 15)
        video.adaptOutputFormat(size.first, size.second, 15)
        return factory.createVideoTrack("local-screen", video).also { track = it }
    }

    fun resize(width: Int, height: Int) {
        if (width <= 0 || height <= 0) return
        val next = screenSize(width, height)
        if (next == size) return
        capture.changeCaptureFormat(next.first, next.second, 15)
        source?.adaptOutputFormat(next.first, next.second, 15)
        size = next
    }

    fun close() {
        runCatching { track?.setEnabled(false) }
        runCatching { capture.stopCapture() }
        runCatching { capture.dispose() }
        runCatching { track?.dispose() }
        runCatching { source?.dispose() }
        runCatching { texture?.dispose() }
    }
}

internal fun screenSize(width: Int, height: Int): Pair<Int, Int> {
    val scale = minOf(1.0, 1280.0 / maxOf(width, height).coerceAtLeast(1))
    fun even(n: Int) = ((n * scale).toInt() / 2 * 2).coerceAtLeast(2)
    return even(width) to even(height)
}
