package com.lyrnox.qingliao.feature.call

import android.content.Context
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.channels.Channel
import android.os.SystemClock
import com.lyrnox.qingliao.core.network.ApiException
import com.lyrnox.qingliao.core.network.QingliaoApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

enum class CallPhase { IDLE, CONNECTING, RINGING, CONNECTED, ENDED, FAILED }

data class CallUiState(
    val phase: CallPhase = CallPhase.IDLE,
    val kind: String = "audio",
    val callId: String = "",
    val peerId: String? = null,
    val status: String = "",
    val error: String? = null,
    val micEnabled: Boolean = true,
    val cameraEnabled: Boolean = true,
    val remoteVideoCount: Int = 0,
    val videos: List<RemoteCallVideo> = emptyList(),
    val participants: Int = 0,
    val remoteMemberIds: Set<String> = emptySet(),
    val connectedAtMs: Long? = null,
    val sharing: Boolean = false,
    val sharePending: Boolean = false,
    val limited: Boolean = false,
    val rttMs: Int? = null,
    val renewing: Boolean = false,
    val restoringSender: Boolean = false,
)

internal val CallUiState.waitingMessage: String
    get() = if (peerId.isNullOrBlank()) "等待其他成员加入" else "等待对方加入"

data class RemoteCallVideo(
    val memberId: String,
    val track: VideoTrack,
    val eglContext: EglBase.Context?,
    val nickname: String = "",
)

/** 原生 WebRTC 通话会话：对接现有 Cloudflare Realtime SFU 通话信令，不依赖旧 JNI 核心。 */
class CallSession(
    context: Context,
    private val api: QingliaoApi,
    private val roomId: String,
    private val selfId: String,
    private val kind: String,
    private val callIdOrNull: String? = null,
    private val targetId: String? = null,
) {
    interface Listener {
        fun onLocalVideo(track: VideoTrack?, eglContext: EglBase.Context?)
        fun onRemoteVideo(video: RemoteCallVideo?) {}
    }

    private val appContext = context.applicationContext
    private val lifetime = SupervisorJob()
    private val scope = CoroutineScope(lifetime + Dispatchers.Default)
    private val cleanupScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    private val _state = MutableStateFlow(CallUiState(
        phase = CallPhase.CONNECTING, kind = kind, peerId = targetId,
        status = if (callIdOrNull.isNullOrBlank()) "正在发起通话…" else "正在确认通话…",
    ))
    val state: StateFlow<CallUiState> = _state.asStateFlow()
    @Volatile var listener: Listener? = null

    private val stopRequested = AtomicBoolean(false)
    @Volatile private var callId: String = ""
    @Volatile private var cap: String = ""
    @Volatile private var owner = false
    @Volatile private var joined = false
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var publisher: PeerConnection? = null
    private var subscriber: PeerConnection? = null
    private var audioSource: AudioSource? = null
    private var audioTrack: AudioTrack? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var textureHelper: SurfaceTextureHelper? = null
    private var capturer: CameraVideoCapturer? = null
    private val microphone = TrackControl()
    private val camera = TrackControl()
    private val subscriptions = CallSubscriptions()
    private var iceServers: List<PeerConnection.IceServer> = emptyList()
    private val trackOwner = ConcurrentHashMap<String, String>()
    private val midToOwner = ConcurrentHashMap<String, String>()
    private val remoteVideos = ConcurrentHashMap<String, VideoTrack>()
    private val nicknames = ConcurrentHashMap<String, String>()
    private var revisions = emptyMap<String, String>()
    private var senderLostAt: Long? = null
    private var receiverLostAt: Long? = null
    private var senderRetries = 0
    private val started = AtomicBoolean(false)
    private val previousMode = audioManager?.mode
    private val previousSpeaker = audioManager?.isSpeakerphoneOn
    @Volatile private var receiverGeneration = 0

    private val network = appContext.getSystemService(ConnectivityManager::class.java)
    private val refreshState = Channel<Unit>(Channel.CONFLATED)
    private val refreshLease = Channel<Unit>(Channel.CONFLATED)
    private val networkChanges = object : ConnectivityManager.NetworkCallback() {
        private var previous: Network? = null
        override fun onAvailable(network: Network) {
            if (previous != null && previous != network && joined) {
                refreshState.trySend(Unit)
                refreshLease.trySend(Unit)
            }
            previous = network
        }
        override fun onLost(network: Network) {
            if (previous == network && joined) _state.update { it.copy(status = "等待网络恢复…") }
        }
    }

    private val mediaLock = Any()
    private var screen: ScreenSource? = null
    private var videoSender: org.webrtc.RtpSender? = null
    private var budget = VideoBudget()
    private var appliedBudget: Pair<Boolean, Boolean>? = null

    fun requestSharing(consent: android.content.Intent) {
        val current = state.value
        if (stopRequested.get() || kind != "video" || current.phase != CallPhase.CONNECTED || current.sharing || current.sharePending) return
        _state.update { it.copy(sharePending = true) }
        try {
            ProjectionService.request(appContext, this, consent)
        } catch (_: Exception) {
            sharingFailed()
        }
    }

    internal fun sharingFailed() {
        ProjectionService.release(appContext, this)
        _state.update { it.copy(sharePending = false) }
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            android.widget.Toast.makeText(appContext, "无法共享屏幕，请返回通话重试", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    internal fun beginProjection(consent: android.content.Intent) {
        scope.launch {
            synchronized(mediaLock) {
                if (stopRequested.get() || !state.value.sharePending) return@synchronized
                lateinit var source: ScreenSource
                source = ScreenSource(consent, { stopSharing(source) }) { w, h ->
                    scope.launch {
                        synchronized(mediaLock) {
                            if (screen === source) runCatching { source.resize(w, h) }.onFailure { stopSharing(source) }
                        }
                    }
                }
                try {
                    val track = source.start(appContext, factory!!, egl!!.eglBaseContext)
                    check(!stopRequested.get() && videoSender?.setTrack(track, false) == true)
                } catch (_: Exception) {
                    source.close()
                    sharingFailed()
                    return@synchronized
                }
                screen = source
                runCatching { capturer?.stopCapture() }
                _state.update { it.copy(sharing = true, sharePending = false) }
                applyBudget()
            }
        }
    }

    fun stopSharing() = stopSharing(null)

    private fun stopSharing(expected: ScreenSource?) {
        scope.launch {
            synchronized(mediaLock) {
                if (expected != null && screen !== expected) return@synchronized
                val old = screen
                screen = null
                if (old != null) {
                    val restored = runCatching { videoSender?.setTrack(videoTrack, false) != false }.getOrDefault(false)
                    old.close()
                    if (!restored) failAndStop("无法恢复视频，通话已结束")
                    if (!stopRequested.get()) runCatching { capturer?.startCapture(640, 360, 20) }
                }
                ProjectionService.release(appContext, this@CallSession)
                _state.update { it.copy(sharing = false, sharePending = false) }
                applyBudget()
            }
        }
    }

    private fun applyBudget() {
        val sender = videoSender ?: return
        val profile = budget.limited to (screen != null)
        if (appliedBudget == profile) return
        runCatching {
            val parameters = sender.parameters
            if (parameters.encodings.isEmpty()) return
            for (encoding in parameters.encodings) {
                encoding.maxBitrateBps = if (budget.limited) 300_000 else if (screen != null) 1_600_000 else 900_000
                encoding.maxFramerate = if (budget.limited) 10 else if (screen != null) 15 else 20
                encoding.scaleResolutionDownBy = if (budget.limited && screen == null) 1.5 else 1.0
            }
            if (sender.setParameters(parameters)) appliedBudget = profile
        }
    }

    private fun sampleQuality(peer: PeerConnection) {
        peer.getStats { report ->
            scope.launch {
                val stats = report.statsMap
                val id = stats.values.firstOrNull { it.type == "transport" }?.members?.get("selectedCandidatePairId") as? String
                val pair = stats[id] ?: stats.values.firstOrNull {
                    it.type == "candidate-pair" && it.members["nominated"] == true && it.members["state"] == "succeeded"
                }
                val ms = (pair?.members?.get("currentRoundTripTime") as? Number)?.let { (it.toDouble() * 1000).toInt() }
                val loss = stats.values.filter { it.type == "remote-inbound-rtp" }
                    .mapNotNull { (it.members["fractionLost"] as? Number)?.toDouble() }.maxOrNull()
                synchronized(mediaLock) {
                    if (publisher !== peer || stopRequested.get()) return@synchronized
                    budget.sample(ms, loss)
                    applyBudget()
                    _state.update { it.copy(rttMs = ms, limited = budget.limited) }
                }
            }
        }
    }

    fun start() {
        if (stopRequested.get() || !started.compareAndSet(false, true)) return
        runCatching {
            audioManager?.mode = AudioManager.MODE_IN_COMMUNICATION
            audioManager?.isSpeakerphoneOn = kind == "video"
        }
        scope.launch {
            try {
                runSession()
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                if (!stopRequested.get()) {
                    failAndStop(t.message ?: "通话失败")
                }
            }
        }
    }

    private suspend fun runSession() {
        val snapshot = withTimeoutOrNull(15_000L) { api.callApi(roomId, "call-state", null, null) }
            ?: throw IllegalStateException("读取通话状态超时，请重试")
        val current = snapshot.optJSONObject("call")
        if (stopRequested.get()) return
        if (callIdOrNull.isNullOrBlank()) {
            if (current != null && !current.isNull("id")) throw IllegalStateException("房间已有通话，请先接听或等待结束")
            val body = JSONObject().put("kind", kind)
            if (!targetId.isNullOrBlank()) body.put("target", targetId)
            awaitCallReservation(onTimeout = { failAndStop("发起通话超时，请重试") }) {
                val call = api.callApi(roomId, "call-start", body, null).optJSONObject("call")
                    ?: throw IllegalStateException("无法发起通话")
                callId = call.getString("id")
                owner = selfId.isNotBlank() && selfId == call.optString("owner")
                check(!call.optBoolean("joined")) { "此账号已在其他页面加入通话" }
            }
        } else {
            if (current == null || current.optString("id") != callIdOrNull) throw IllegalStateException("通话已结束")
            check(!current.optBoolean("joined")) { "此账号已在其他页面加入通话" }
            callId = callIdOrNull
            if (current.optString("target") == selfId) {
                _state.update { it.copy(peerId = current.optString("owner").takeIf(String::isNotBlank)) }
            }
        }
        if (stopRequested.get()) return
        _state.update { if (stopRequested.get()) it else it.copy(callId = callId, phase = CallPhase.RINGING, status = "正在加入通话…") }
        val join = awaitCallReservation(onTimeout = { failAndStop("加入通话超时，请重试") }) {
            val response = api.callApi(roomId, "call-join", JSONObject().put("callId", callId), null)
            val call = response.optJSONObject("call") ?: throw IllegalStateException("加入通话失败")
            check(call.optString("id") == callId && call.optString("cap").isNotBlank()) { "加入通话失败" }
            cap = call.getString("cap")
            joined = true
            response
        }
        if (stopRequested.get()) return
        iceServers = parseIceServers(join.optJSONArray("iceServers"))
        // Camera startup, ICE gathering and negotiation also consume the lease.
        runCatching { network.registerDefaultNetworkCallback(networkChanges) }
        scope.launch { heartbeatLoop() }
        _state.update { if (stopRequested.get()) it else it.copy(status = "正在准备设备…") }
        prepareMedia()
        _state.update { if (stopRequested.get()) it else it.copy(status = "正在连接媒体…") }
        publish()
        _state.update {
            if (stopRequested.get()) it else it.copy(phase = CallPhase.CONNECTED, status = it.waitingMessage)
        }
        scope.launch { pollLoop() }
    }

    private fun prepareMedia() {
        val e = EglBase.create()
        egl = e
        factory = createFactory(e)
        val source = factory!!.createAudioSource(MediaConstraints())
        audioSource = source
        val aTrack = factory!!.createAudioTrack("local-audio", source)
        audioTrack = aTrack
        microphone.attach(aTrack::enabled) { aTrack.setEnabled(it) }
        if (kind == "video") {
            val vTrack = createCameraTrack(e)
            videoTrack = vTrack
            camera.attach(vTrack::enabled) { vTrack.setEnabled(it) }
            listener?.onLocalVideo(vTrack, e.eglBaseContext)
        }
    }

    private suspend fun publish() {
        val peer = factory!!.createPeerConnection(rtcConfig(iceServers), PublisherObserver())
            ?: throw IllegalStateException("无法建立媒体连接")
        publisher = peer
        val sendOnly = RtpTransceiver.RtpTransceiverDirection.SEND_ONLY
        val tracksToSend = listOfNotNull<MediaStreamTrack>(audioTrack, videoTrack)
        for (track in tracksToSend) {
            checkNotNull(peer.addTransceiver(track, RtpTransceiver.RtpTransceiverInit(sendOnly))) {
                "无法添加本地媒体轨道"
            }
        }
        val offer = awaitSdp { observer, constraints -> peer.createOffer(observer, constraints) }
        awaitSdp { observer, _ -> peer.setLocalDescription(observer, offer) }
        awaitIce(peer)
        val local = peer.localDescription ?: throw IllegalStateException("本机 SDP 为空")
        val tracks = JSONArray()
        for (transceiver in peer.transceivers) {
            val mediaKind = if (transceiver.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO) "audio" else "video"
            if (kind == "video" || mediaKind == "audio") {
                val mid = transceiver.mid ?: throw IllegalStateException("媒体轨道缺少 MID")
                tracks.put(JSONObject().put("kind", mediaKind).put("mid", mid))
            }
        }
        val body = JSONObject().put("callId", callId)
            .put("sessionDescription", JSONObject().put("type", "offer").put("sdp", local.description))
            .put("tracks", tracks)
        val response = api.callApi(roomId, "call-publish", body, cap)
        val answer = response.optJSONObject("sessionDescription")?.optString("sdp").orEmpty()
        if (answer.isBlank()) throw IllegalStateException("媒体服务未返回应答")
        awaitSdp { observer, _ -> peer.setRemoteDescription(observer, SessionDescription(SessionDescription.Type.ANSWER, answer)) }
        synchronized(mediaLock) {
            videoSender = peer.transceivers.firstOrNull {
                it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO
            }?.sender
            screen?.track?.let { check(videoSender?.setTrack(it, false) == true) }
            appliedBudget = null
            applyBudget()
        }
        waitConnected(peer, 20_000)
        api.callApi(roomId, "call-ready", JSONObject().put("callId", callId), cap)
    }

    private fun createCameraTrack(eglBase: EglBase): VideoTrack {
        if (!Camera2Enumerator.isSupported(appContext)) throw IllegalStateException("当前设备不支持视频采集")
        val cameras = Camera2Enumerator(appContext)
        var selected: String? = null
        for (name in cameras.deviceNames) {
            if (cameras.isFrontFacing(name)) { selected = name; break }
            if (selected == null) selected = name
        }
        val camera = selected ?: throw IllegalStateException("未发现可用摄像头")
        val helper = SurfaceTextureHelper.create("QingliaoCall", eglBase.eglBaseContext)
        textureHelper = helper
        val source = factory!!.createVideoSource(false)
        videoSource = source
        val c = cameras.createCapturer(camera, null) ?: throw IllegalStateException("无法打开摄像头")
        capturer = c
        c.initialize(helper, appContext, source.capturerObserver)
        c.startCapture(640, 360, 20)
        return factory!!.createVideoTrack("local-video", source)
    }

    private suspend fun heartbeatLoop() {
        var waitMs = 12_000L
        var deadline = SystemClock.elapsedRealtime() + 43_000L
        while (!stopRequested.get() && joined) {
            val remainingWait = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
            withTimeoutOrNull(minOf(waitMs, remainingWait)) { refreshLease.receive() }
            if (stopRequested.get() || !joined) break
            val remaining = deadline - SystemClock.elapsedRealtime()
            if (remaining <= 0) {
                failAndStop("通话连接已过期，请重新加入")
                break
            }
            try {
                val response = withTimeoutOrNull(minOf(8_000L, remaining)) {
                    api.callApi(roomId, "call-heartbeat", JSONObject().put("callId", callId), cap)
                } ?: throw java.net.SocketTimeoutException()
                val fresh = response.optJSONObject("call")
                if (fresh == null || fresh.optString("id") != callId || !fresh.optBoolean("joined")) {
                    failAndStop("通话授权已过期")
                    break
                }
                fresh.optString("cap").takeIf { it.isNotBlank() }?.let { cap = it }
                deadline = SystemClock.elapsedRealtime() + 43_000L
                waitMs = 12_000L
                _state.update { it.copy(renewing = false) }
            } catch (ce: CancellationException) {
                throw ce
            } catch (e: Exception) {
                if (stopRequested.get()) break
                if (e is ApiException && !e.retryable && e.status != 408) {
                    failAndStop("通话已结束或授权已失效")
                    break
                }
                val retryAfter = (e as? ApiException)?.retryAfterMs ?: 0L
                waitMs = maxOf(retryAfter, if (waitMs == 12_000L) 2_000L else 4_000L)
                _state.update { it.copy(renewing = true) }
            }
        }
    }

    // Only the polling coroutine replaces peers. Ordinary Wi-Fi handovers get
    // a grace period so a transient DISCONNECTED does not restart the camera.
    private suspend fun ensurePublisher(): Boolean {
        val now = SystemClock.elapsedRealtime()
        when (publisher?.connectionState()) {
            PeerConnection.PeerConnectionState.CONNECTED -> {
                publisher?.let(::sampleQuality)
                senderLostAt = null
                _state.update { it.copy(restoringSender = false) }
                return true
            }
            PeerConnection.PeerConnectionState.DISCONNECTED -> {
                val since = senderLostAt ?: now.also { senderLostAt = it }
                _state.update { it.copy(restoringSender = true) }
                if (now - since < 6_000) return true
            }
            else -> Unit
        }
        _state.update { it.copy(restoringSender = true) }
        val old = publisher
        synchronized(mediaLock) {
            publisher = null
            videoSender = null
        }
        old?.close()
        old?.dispose()
        try {
            api.callApi(roomId, "call-reset-publisher", JSONObject().put("callId", callId), cap)
            publish()
            senderLostAt = null
            senderRetries = 0
            _state.update { it.copy(restoringSender = false) }
            return true
        } catch (ce: CancellationException) {
            throw ce
        } catch (e: Exception) {
            // Even a connected peer may still be unpublished if call-ready failed.
            val failed = publisher
            synchronized(mediaLock) {
                publisher = null
                videoSender = null
            }
            failed?.close()
            failed?.dispose()
            if (++senderRetries >= 2 || (e is ApiException && !e.retryable)) {
                failAndStop("无法恢复发送连接，请重新加入通话")
            }
            return false
        }
    }

    private fun checkReceiver() {
        when (subscriber?.connectionState()) {
            PeerConnection.PeerConnectionState.DISCONNECTED -> {
                val now = SystemClock.elapsedRealtime()
                val since = receiverLostAt ?: now.also { receiverLostAt = it }
                if (now - since >= 6_000) subscriptions.invalidate()
            }
            PeerConnection.PeerConnectionState.FAILED,
            PeerConnection.PeerConnectionState.CLOSED -> subscriptions.invalidate()
            else -> receiverLostAt = null
        }
    }

    private suspend fun pollLoop() {
        var interval = 0L
        while (!stopRequested.get() && joined) {
            if (interval > 0) withTimeoutOrNull(interval) { refreshState.receive() }
            if (stopRequested.get() || !joined) break
            var readingState = true
            try {
                val snapshot = api.callApi(roomId, "call-state", null, null).optJSONObject("call")
                if (snapshot == null || snapshot.optString("id") != callId) { finishRemote("通话已结束"); break }
                if (!snapshot.optBoolean("joined")) { failAndStop("通话授权已过期"); break }
                snapshot.optString("cap").takeIf { it.isNotBlank() }?.let { cap = it }
                readingState = false
                interval = 2_500L
                if (!ensurePublisher()) continue
                val members = snapshot.optJSONArray("members") ?: JSONArray()
                val ready = linkedMapOf<String, String>()
                trackOwner.clear()
                val present = mutableSetOf<String>()
                for (i in 0 until members.length()) {
                    val m = members.optJSONObject(i) ?: continue
                    val id = m.optString("id")
                    if (id.isEmpty() || id == selfId) continue
                    present.add(id)
                    nicknames[id] = m.optString("nickname").ifBlank { "在线成员" }
                    val tracks = m.optJSONArray("tracks") ?: continue
                    if (tracks.length() > 0) ready[id] = m.optString("revision")
                    for (j in 0 until tracks.length()) {
                        val tn = tracks.optJSONObject(j)?.optString("trackName").orEmpty()
                        if (tn.isNotEmpty()) trackOwner[tn] = id
                    }
                }
                nicknames.keys.retainAll(present)
                // Keep membership separate from the temporary gaps between video subscriptions.
                _state.update { if (stopRequested.get()) it else it.copy(remoteMemberIds = present) }
                if (revisions.any { (id, version) -> ready[id] != version }) subscriptions.invalidate()
                checkReceiver()
                subscriptions.sync(ready.keys, ::resetSubscriber, ::subscribe)
                revisions = ready
                val status = when {
                    receiverLostAt != null -> "正在恢复接收连接…"
                    ready.isNotEmpty() -> "已连接"
                    present.isNotEmpty() -> "等待对方的媒体就绪"
                    else -> state.value.waitingMessage
                }
                _state.update {
                    if (stopRequested.get()) it else it.copy(
                        participants = members.length(),
                        connectedAtMs = it.connectedAtMs ?: if (ready.isNotEmpty()) SystemClock.elapsedRealtime() else null,
                        status = status,
                    )
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (e: Exception) {
                if (stopRequested.get()) break
                // A 403 from call-subscribe can mean a participant just left.
                if (e is ApiException && (e.isSessionExpired || e.status == 404 || (readingState && e.status == 403))) {
                    failAndStop("通话已结束或授权已失效")
                    break
                }
                interval = (interval * 2).coerceIn(2_500L, 10_000L)
                _state.update { if (stopRequested.get()) it else it.copy(status = "连接不稳定，正在重试…") }
            }
        }
    }

    private suspend fun resetSubscriber() {
        receiverGeneration++
        receiverLostAt = null
        val old = subscriber
        subscriber = null
        remoteVideos.clear()
        midToOwner.clear()
        listener?.onRemoteVideo(null)
        _state.update { it.copy(remoteVideoCount = 0, videos = emptyList()) }
        old?.close()
        old?.dispose()
        api.callApi(roomId, "call-reset-subscriber", JSONObject().put("callId", callId), cap)
    }

    private suspend fun subscribe(memberIds: List<String>) {
        val body = JSONObject().put("callId", callId).put("members", JSONArray(memberIds))
        val response = api.callApi(roomId, "call-subscribe", body, cap)
        val offer = response.optJSONObject("sessionDescription")?.optString("sdp").orEmpty()
        check(offer.isNotBlank()) { "媒体服务未返回订阅邀请" }
        val tracks = response.optJSONArray("tracks") ?: JSONArray()
        val expected = trackOwner.filterValues { it in memberIds }.toMutableMap()
        for (i in 0 until tracks.length()) {
            val t = tracks.optJSONObject(i) ?: error("媒体轨道信息缺失")
            val mid = t.optString("mid")
            val tn = t.optString("trackName")
            check(mid.isNotBlank() && !midToOwner.containsKey(mid)) { "媒体轨道标识无效" }
            midToOwner[mid] = expected.remove(tn) ?: error("收到了未请求的媒体轨道")
        }
        check(expected.isEmpty()) { "对方的媒体轨道尚未全部就绪" }
        val peer = subscriber ?: factory!!.createPeerConnection(rtcConfig(iceServers), RemoteObserver(receiverGeneration))?.also { subscriber = it }
        checkNotNull(peer) { "无法建立接收连接" }
        awaitSdp { observer, _ -> peer.setRemoteDescription(observer, SessionDescription(SessionDescription.Type.OFFER, offer)) }
        val answer = awaitSdp { observer, constraints -> peer.createAnswer(observer, constraints) }
        awaitSdp { observer, _ -> peer.setLocalDescription(observer, answer) }
        awaitIce(peer)
        val local = peer.localDescription ?: error("本机 SDP 为空")
        api.callApi(
            roomId, "call-answer",
            JSONObject().put("callId", callId)
                .put("sessionDescription", JSONObject().put("type", "answer").put("sdp", local.description)),
            cap,
        )
        waitConnected(peer, 20_000)
    }

    fun toggleMic(): Boolean = microphone.toggle().also { enabled ->
        _state.update { it.copy(micEnabled = enabled) }
    }

    fun toggleCamera(): Boolean = camera.toggle().also { enabled ->
        _state.update { it.copy(cameraEnabled = enabled) }
    }

    fun stop() = terminate("通话已结束")
    private fun finishRemote(message: String) = terminate(message)
    private fun failAndStop(message: String) = terminate(message, failed = true)

    private fun terminate(message: String, failed: Boolean = false) {
        if (!stopRequested.compareAndSet(false, true)) return
        microphone.close()
        camera.close()
        receiverGeneration++
        _state.update {
            it.copy(phase = if (failed) CallPhase.FAILED else CallPhase.ENDED,
                status = message, error = message.takeIf { failed },
                sharing = false, sharePending = false, renewing = false, restoringSender = false, videos = emptyList(), remoteVideoCount = 0)
        }
        listener?.onLocalVideo(null, null)
        listener?.onRemoteVideo(null)
        listener = null
        runCatching {
            previousSpeaker?.let { audioManager?.isSpeakerphoneOn = it }
            previousMode?.let { audioManager?.mode = it }
        }
        // Cancel the coroutine tree before disposing peers used by SDP callbacks.
        lifetime.cancel()
        cleanupScope.launch {
            try {
                lifetime.join()
                val id = callId
                val capSnapshot = cap
                val wasJoined = joined
                val wasOwner = owner
                joined = false
                cleanup()
                if (id.isNotEmpty()) {
                    val request = JSONObject().put("callId", id)
                    runCatching {
                        if (wasJoined) api.callApi(roomId, "call-leave", request, capSnapshot)
                        else if (wasOwner) api.callApi(roomId, "call-cancel", request, null)
                    }
                }
            } finally {
                cleanupScope.cancel()
            }
        }
    }

    private fun cleanup() {
        runCatching { network.unregisterNetworkCallback(networkChanges) }
        screen?.close()
        screen = null
        ProjectionService.release(appContext, this)
        runCatching { capturer?.stopCapture() }
        runCatching { capturer?.dispose() }
        capturer = null
        runCatching { textureHelper?.dispose() }
        textureHelper = null
        runCatching { publisher?.close() }; runCatching { publisher?.dispose() }; publisher = null
        runCatching { subscriber?.close() }; runCatching { subscriber?.dispose() }; subscriber = null
        runCatching { videoTrack?.dispose() }; videoTrack = null
        runCatching { videoSource?.dispose() }; videoSource = null
        runCatching { audioTrack?.dispose() }; audioTrack = null
        runCatching { audioSource?.dispose() }; audioSource = null
        runCatching { factory?.dispose() }; factory = null
        runCatching { egl?.release() }; egl = null
        remoteVideos.clear()
    }

    private fun rtcConfig(iceServers: List<PeerConnection.IceServer>): PeerConnection.RTCConfiguration =
        PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
        }

    private fun parseIceServers(array: JSONArray?): List<PeerConnection.IceServer> {
        val out = ArrayList<PeerConnection.IceServer>()
        if (array == null) return out
        for (i in 0 until array.length()) {
            val o = array.optJSONObject(i) ?: continue
            val urls = ArrayList<String>()
            when (val u = o.opt("urls")) {
                is String -> urls.add(u)
                is JSONArray -> for (j in 0 until u.length()) u.optString(j).takeIf { it.isNotBlank() }?.let { urls.add(it) }
            }
            if (urls.isEmpty()) continue
            val b = PeerConnection.IceServer.builder(urls)
            o.optString("username").takeIf { it.isNotBlank() }?.let { b.setUsername(it) }
            o.optString("credential").takeIf { it.isNotBlank() }?.let { b.setPassword(it) }
            out.add(b.createIceServer())
        }
        return out
    }

    private fun createFactory(eglBase: EglBase): PeerConnectionFactory {
        synchronized(INIT_LOCK) {
            if (!webrtcInitialized) {
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(appContext).createInitializationOptions()
                )
                webrtcInitialized = true
            }
        }
        return PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .createPeerConnectionFactory()
    }

    private suspend fun awaitSdp(action: (SdpObserver, MediaConstraints) -> Unit): SessionDescription? {
        val future = CompletableDeferred<SessionDescription?>()
        val observer = object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription?) { future.complete(sdp) }
            override fun onSetSuccess() { future.complete(null) }
            override fun onCreateFailure(error: String?) { future.completeExceptionally(IllegalStateException(error ?: "SDP 失败")) }
            override fun onSetFailure(error: String?) { future.completeExceptionally(IllegalStateException(error ?: "SDP 失败")) }
        }
        action(observer, MediaConstraints())
        // setLocalDescription and setRemoteDescription succeed with a null SDP.
        val result = withTimeoutOrNull(15_000) { Result.success(future.await()) }
            ?: error("SDP 操作超时")
        return result.getOrThrow()
    }

    private suspend fun awaitIce(peer: PeerConnection) {
        val end = SystemClock.elapsedRealtime() + 12_000
        while (peer.iceGatheringState() != PeerConnection.IceGatheringState.COMPLETE && SystemClock.elapsedRealtime() < end) {
            if (stopRequested.get()) throw IllegalStateException("通话已取消")
            delay(50)
        }
    }

    private suspend fun waitConnected(peer: PeerConnection, timeoutMs: Long) {
        val end = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < end) {
            if (stopRequested.get()) throw IllegalStateException("通话已取消")
            when (peer.connectionState()) {
                PeerConnection.PeerConnectionState.CONNECTED -> return
                PeerConnection.PeerConnectionState.FAILED, PeerConnection.PeerConnectionState.CLOSED ->
                    throw IllegalStateException("媒体连接失败，请检查网络或 TURN 配置")
                else -> delay(100)
            }
        }
        throw IllegalStateException("媒体连接超时，请检查网络或 TURN 配置")
    }

    private inner class PublisherObserver : PeerConnection.Observer {
        override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
        override fun onIceCandidate(candidate: IceCandidate?) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
        override fun onAddStream(stream: MediaStream?) {}
        override fun onRemoveStream(stream: MediaStream?) {}
        override fun onDataChannel(channel: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
        override fun onConnectionChange(newState: PeerConnection.PeerConnectionState?) {}
    }

    private inner class RemoteObserver(private val generation: Int) : PeerConnection.Observer {
        private fun updateVideos() {
            if (stopRequested.get() || generation != receiverGeneration) return
            val videos = remoteVideos.entries.sortedBy { it.key }.map { (id, track) ->
                RemoteCallVideo(id, track, egl?.eglBaseContext, nicknames[id].orEmpty())
            }
            _state.update {
                if (stopRequested.get() || generation != receiverGeneration) it
                else it.copy(videos = videos, remoteVideoCount = videos.size)
            }
        }

        override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
        override fun onIceCandidate(candidate: IceCandidate?) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
        override fun onAddStream(stream: MediaStream?) {}
        override fun onRemoveStream(stream: MediaStream?) {}
        override fun onDataChannel(channel: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
        override fun onConnectionChange(newState: PeerConnection.PeerConnectionState?) {}
        override fun onTrack(transceiver: RtpTransceiver?) {
            if (stopRequested.get() || generation != receiverGeneration) return
            val track = transceiver?.receiver?.track() ?: return
            if (track is VideoTrack) {
                track.setEnabled(true)
                val mid = transceiver.mid.orEmpty()
                val owner = midToOwner[mid] ?: return
                remoteVideos[owner] = track
                listener?.onRemoteVideo(RemoteCallVideo(owner, track, egl?.eglBaseContext))
                updateVideos()
            } else {
                track.setEnabled(true)
            }
        }
        override fun onRemoveTrack(receiver: RtpReceiver?) {
            if (stopRequested.get() || generation != receiverGeneration) return
            // A remote audio or video track can disappear without a new publisher revision.
            // Let the next poll rebuild the subscriber after any in-flight answer settles.
            subscriptions.invalidate()
            val track = receiver?.track() as? VideoTrack ?: return
            if (!remoteVideos.entries.removeAll { it.value === track }) return
            listener?.onRemoteVideo(remoteVideos.entries.firstOrNull()?.let {
                RemoteCallVideo(it.key, it.value, egl?.eglBaseContext)
            })
            updateVideos()
        }
    }

    companion object {
        private val INIT_LOCK = Any()
        private var webrtcInitialized = false
    }
}
