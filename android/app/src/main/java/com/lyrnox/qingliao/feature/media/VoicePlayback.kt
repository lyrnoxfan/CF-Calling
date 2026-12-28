package com.lyrnox.qingliao.feature.media

import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference

enum class VoiceStatus { IDLE, LOADING, PLAYING, PAUSED, ERROR }

data class VoicePlaybackState(
    val messageId: String? = null,
    val status: VoiceStatus = VoiceStatus.IDLE,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val error: String? = null,
) {
    val isActive: Boolean get() = messageId != null
    val progress: Float?
        get() = if (durationMs > 0L) {
            (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
        } else {
            null
        }
}

/** 音频播放引擎抽象；默认实现使用平台 MediaPlayer（损坏文件/IO 异常由控制器捕获）。 */
interface AudioPlaybackEngine {
    /** 在 IO 线程准备数据源；失败抛异常。 */
    suspend fun prepare(file: File)
    fun start()
    fun pause()
    fun stop()
    fun release()
    fun positionMs(): Long
    fun durationMs(): Long
    var onCompletion: (() -> Unit)?
    var onError: ((String?) -> Unit)?
}

class MediaPlayerAudioEngine : AudioPlaybackEngine {
    private var player: MediaPlayer? = null
    private var prepared = false
    private var tempFile: File? = null

    override var onCompletion: (() -> Unit)? = null
    override var onError: ((String?) -> Unit)? = null

    /**
     * 在 IO 线程（调用方 withContext(Dispatchers.IO)）内构造并 prepare MediaPlayer，
     * 保证构造与 prepare 在同一线程；损坏文件/IO 异常在此清理并抛出。
     */
    override suspend fun prepare(file: File) {
        if (!file.isFile || file.length() <= 0L) throw IllegalStateException("语音文件不存在")
        release()
        val source = withCorrectExtension(file)
        val mp = MediaPlayer()
        try {
            mp.setDataSource(source.absolutePath)
            mp.setOnCompletionListener { onCompletion?.invoke() }
            mp.setOnErrorListener { _, _, _ ->
                onError?.invoke(null)
                true
            }
            mp.prepare()
            player = mp
            prepared = true
        } catch (t: Throwable) {
            clearListeners(mp)
            try {
                mp.release()
            } catch (_: Exception) {
            }
            player = null
            prepared = false
            throw t
        }
    }

    /** MediaPlayer 在部分机型上依赖扩展名选择解码器；缓存文件无扩展名时复制为带扩展名的临时文件。 */
    private fun withCorrectExtension(file: File): File {
        val lower = file.name.lowercase()
        if (lower.endsWith(".m4a") || lower.endsWith(".mp4") || lower.endsWith(".mp3") ||
            lower.endsWith(".ogg") || lower.endsWith(".wav") || lower.endsWith(".webm") ||
            lower.endsWith(".aac") || lower.endsWith(".opus")
        ) return file
        val header = ByteArray(16)
        val read = try {
            file.inputStream().use { it.read(header) }
        } catch (_: Exception) {
            0
        }
        val ext = when {
            read >= 8 && String(header, 4, 4, Charsets.ISO_8859_1) == "ftyp" -> ".m4a"
            read >= 4 && String(header, 0, 4, Charsets.ISO_8859_1) == "OggS" -> ".ogg"
            read >= 4 && String(header, 0, 4, Charsets.ISO_8859_1) == "RIFF" -> ".wav"
            read >= 4 && header[0] == 0x1A.toByte() && header[1] == 0x45.toByte() &&
                header[2] == 0xDF.toByte() && header[3] == 0xA3.toByte() -> ".webm"
            read >= 3 && String(header, 0, 3, Charsets.ISO_8859_1) == "ID3" -> ".mp3"
            read >= 2 && (header[0].toInt() and 0xFF) == 0xFF &&
                (header[1].toInt() and 0xE0) == 0xE0 -> ".mp3"
            else -> ".m4a"
        }
        val target = File(file.parentFile, "${file.name}.play$ext")
        try {
            if (target.isFile && target.length() == file.length()) return target
            file.inputStream().use { input ->
                FileOutputStream(target).use { output -> input.copyTo(output, 32 * 1024) }
            }
            tempFile = target
            return target
        } catch (_: Exception) {
            return file
        }
    }

    override fun start() {
        val mp = player ?: return
        if (prepared) mp.start()
    }

    override fun pause() {
        val mp = player ?: return
        try {
            if (prepared && mp.isPlaying) mp.pause()
        } catch (_: Exception) {
        }
    }

    override fun stop() {
        val mp = player
        val wasPrepared = prepared
        player = null
        prepared = false
        tempFile?.let { runCatching { it.delete() } }
        tempFile = null
        if (mp == null) return
        clearListeners(mp)
        try {
            if (wasPrepared) mp.stop()
        } catch (_: Exception) {
        }
        try {
            mp.reset()
        } catch (_: Exception) {
        }
        try {
            mp.release()
        } catch (_: Exception) {
        }
    }

    override fun release() {
        val mp = player
        val wasPrepared = prepared
        player = null
        prepared = false
        tempFile?.let { runCatching { it.delete() } }
        tempFile = null
        if (mp == null) return
        clearListeners(mp)
        try {
            if (wasPrepared) mp.stop()
        } catch (_: Exception) {
        }
        try {
            mp.reset()
        } catch (_: Exception) {
        }
        try {
            mp.release()
        } catch (_: Exception) {
        }
    }

    private fun clearListeners(mp: MediaPlayer) {
        try {
            mp.setOnCompletionListener(null)
        } catch (_: Exception) {
        }
        try {
            mp.setOnErrorListener(null)
        } catch (_: Exception) {
        }
    }

    override fun positionMs(): Long = try {
        if (prepared) player?.currentPosition?.toLong()?.coerceAtLeast(0L) ?: 0L else 0L
    } catch (_: Exception) {
        0L
    }

    override fun durationMs(): Long = try {
        if (prepared) player?.duration?.toLong()?.coerceAtLeast(0L) ?: 0L else 0L
    } catch (_: Exception) {
        0L
    }
}

/** 基于 Media3 ExoPlayer 的语音播放引擎：自动识别无扩展名缓存、支持 M4A/Opus/WebM，并处理音频焦点。 */
class ExoPlayerAudioEngine(context: Context) : AudioPlaybackEngine {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var player: ExoPlayer? = null

    override var onCompletion: (() -> Unit)? = null
    override var onError: ((String?) -> Unit)? = null

    private fun onMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }

    private fun releaseInternal() {
        val p = player ?: return
        player = null
        runCatching { p.clearMediaItems() }
        runCatching { p.release() }
    }

    override suspend fun prepare(file: File) {
        if (!file.isFile || file.length() <= 0L) throw IllegalStateException("语音文件不存在")
        withContext(Dispatchers.Main.immediate) {
            releaseInternal()
            val attrs = AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                .build()
            val p = ExoPlayer.Builder(appContext)
                .setAudioAttributes(attrs, true)
                .setHandleAudioBecomingNoisy(true)
                .build()
            p.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_ENDED) onCompletion?.invoke()
                }
                override fun onPlayerError(error: PlaybackException) {
                    onError?.invoke(error.errorCodeName)
                }
            })
            p.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
            p.playWhenReady = false
            p.prepare()
            player = p
        }
    }

    override fun start() { onMain { player?.playWhenReady = true } }
    override fun pause() { onMain { player?.playWhenReady = false } }
    override fun stop() { onMain { releaseInternal() } }
    override fun release() { onMain { releaseInternal() } }
    override fun positionMs(): Long = player?.currentPosition?.coerceAtLeast(0L) ?: 0L
    override fun durationMs(): Long = player?.duration?.takeIf { it != C.TIME_UNSET && it > 0L } ?: 0L
}

/**
 * 全局单播放仲裁：任何 [VoicePlaybackController] 开始新播放前停止其它控制器，
 * 保证“同一时刻只播放一条语音”。
 */
private object VoicePlaybackArbiter {
    private val refs = mutableListOf<WeakReference<VoicePlaybackController>>()

    @Synchronized
    private fun prune(): List<VoicePlaybackController> {
        val alive = mutableListOf<VoicePlaybackController>()
        val iterator = refs.iterator()
        while (iterator.hasNext()) {
            val c = iterator.next().get()
            if (c == null) iterator.remove() else alive.add(c)
        }
        return alive
    }

    @Synchronized
    fun register(controller: VoicePlaybackController) {
        val alive = prune()
        if (alive.none { it === controller }) refs.add(WeakReference(controller))
    }

    @Synchronized
    fun unregister(controller: VoicePlaybackController) {
        val iterator = refs.iterator()
        while (iterator.hasNext()) {
            val c = iterator.next().get()
            if (c == null || c === controller) iterator.remove()
        }
    }

    fun acquire(controller: VoicePlaybackController) {
        val others = synchronized(this) { prune().filter { it !== controller } }
        for (other in others) {
            try {
                other.stop()
            } catch (_: Exception) {
            }
        }
    }
}

/**
 * 语音播放控制器：单条播放、暂停/继续、进度轮询、停止、错误恢复。
 * 离开页面/切换会话时调用 [release] 释放 MediaPlayer。
 */
class VoicePlaybackController(
    private val scope: CoroutineScope,
    private val resolveFile: suspend (roomId: String, messageId: String) -> Result<File>,
    private val engineFactory: () -> AudioPlaybackEngine = { MediaPlayerAudioEngine() },
    private val tickerMs: Long = 80L,
) {
    private val _state = MutableStateFlow(VoicePlaybackState())
    val state: StateFlow<VoicePlaybackState> = _state.asStateFlow()

    private var engine: AudioPlaybackEngine? = null
    private var loadJob: Job? = null
    private var tickerJob: Job? = null
    private var generation = 0L
    private var currentRoomId: String? = null
    private var currentMessageId: String? = null

    init {
        VoicePlaybackArbiter.register(this)
    }

    /** 点击语音气泡：同一条切换播放/暂停；其它条先停再加载新语音。 */
    fun toggle(roomId: String, messageId: String, durationMsHint: Long = 0L) {
        val same = currentRoomId == roomId && currentMessageId == messageId
        val current = _state.value
        if (same && engine != null) {
            when (current.status) {
                VoiceStatus.PLAYING -> {
                    pauseInternal()
                    return
                }
                VoiceStatus.PAUSED -> {
                    resumeInternal()
                    return
                }
                VoiceStatus.LOADING -> return
                VoiceStatus.IDLE, VoiceStatus.ERROR -> Unit
            }
        }
        startLoad(roomId, messageId, durationMsHint)
    }

    /** 停止并释放当前播放，状态回到 Idle。 */
    fun stop() {
        generation++
        loadJob?.cancel()
        loadJob = null
        stopEngineOnly()
        currentRoomId = null
        currentMessageId = null
        _state.value = VoicePlaybackState()
    }

    fun release() {
        stop()
        VoicePlaybackArbiter.unregister(this)
    }

    private fun pauseInternal() {
        val mp = engine ?: return
        try {
            mp.pause()
        } catch (_: Exception) {
        }
        tickerJob?.cancel()
        tickerJob = null
        val position = mp.positionMs()
        val duration = mp.durationMs().takeIf { it > 0L } ?: _state.value.durationMs
        _state.value = _state.value.copy(
            status = VoiceStatus.PAUSED,
            positionMs = position.coerceIn(0L, maxOf(duration, 0L)),
            durationMs = duration,
        )
    }

    private fun resumeInternal() {
        val mp = engine ?: return
        try {
            mp.start()
        } catch (_: Exception) {
            failPlayback("语音播放失败")
            return
        }
        _state.value = _state.value.copy(status = VoiceStatus.PLAYING, error = null)
        startTicker(generation)
    }

    private fun startLoad(roomId: String, messageId: String, durationHintMs: Long) {
        // 停止后仍保持注册；每次开始加载时再登记一次，避免被 prune 后失去全局单播放约束。
        VoicePlaybackArbiter.register(this)
        generation++
        val gen = generation
        loadJob?.cancel()
        tickerJob?.cancel()
        tickerJob = null
        stopEngineOnly()
        currentRoomId = roomId
        currentMessageId = messageId
        val hint = durationHintMs.coerceAtLeast(0L)
        _state.value = VoicePlaybackState(
            messageId = messageId,
            status = VoiceStatus.LOADING,
            positionMs = 0L,
            durationMs = hint,
            error = null,
        )
        loadJob = scope.launch {
            val resolved = try {
                withContext(Dispatchers.IO) { resolveFile(roomId, messageId) }
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                Result.failure(t)
            }
            if (gen != generation) return@launch
            val file = resolved.getOrNull()
            if (file == null || !file.isFile) {
                val reason = resolved.exceptionOrNull()?.message?.takeIf { it.isNotBlank() }
                _state.value = VoicePlaybackState(
                    messageId = messageId,
                    status = VoiceStatus.ERROR,
                    positionMs = 0L,
                    durationMs = hint,
                    error = if (reason != null) "语音加载失败：$reason" else "语音加载失败",
                )
                return@launch
            }
            val newEngine = engineFactory()
            try {
                withContext(Dispatchers.IO) { newEngine.prepare(file) }
            } catch (ce: CancellationException) {
                newEngine.release()
                throw ce
            } catch (_: Throwable) {
                newEngine.release()
                if (gen == generation) {
                    _state.value = VoicePlaybackState(
                        messageId = messageId,
                        status = VoiceStatus.ERROR,
                        positionMs = 0L,
                        durationMs = hint,
                        error = "语音播放失败",
                    )
                }
                return@launch
            }
            if (gen != generation) {
                newEngine.release()
                return@launch
            }
            VoicePlaybackArbiter.acquire(this@VoicePlaybackController)
            engine = newEngine
            newEngine.onCompletion = {
                scope.launch { onCompleted(gen) }
            }
            newEngine.onError = {
                scope.launch { onEngineError(gen) }
            }
            try {
                newEngine.start()
            } catch (_: Throwable) {
                newEngine.release()
                engine = null
                if (gen == generation) failPlayback("语音播放失败")
                return@launch
            }
            val duration = newEngine.durationMs().takeIf { it > 0L } ?: hint
            _state.value = VoicePlaybackState(
                messageId = messageId,
                status = VoiceStatus.PLAYING,
                positionMs = 0L,
                durationMs = duration,
                error = null,
            )
            startTicker(gen)
        }
    }

    private fun startTicker(gen: Long) {
        tickerJob?.cancel()
        tickerJob = scope.launch {
            while (isActive && gen == generation) {
                val current = _state.value
                if (current.status != VoiceStatus.PLAYING) break
                val mp = engine
                if (mp == null) break
                val position = mp.positionMs()
                val duration = mp.durationMs().takeIf { it > 0L } ?: current.durationMs
                _state.value = current.copy(
                    positionMs = if (duration > 0L) position.coerceIn(0L, duration) else position.coerceAtLeast(0L),
                    durationMs = duration,
                )
                delay(tickerMs)
            }
        }
    }

    private fun onCompleted(gen: Long) {
        if (gen != generation) return
        generation++
        loadJob?.cancel()
        loadJob = null
        stopEngineOnly()
        currentRoomId = null
        currentMessageId = null
        _state.value = VoicePlaybackState()
    }

    private fun onEngineError(gen: Long) {
        if (gen != generation) return
        failPlayback("语音播放失败")
    }

    private fun failPlayback(message: String) {
        val messageId = currentMessageId
        val duration = _state.value.durationMs
        generation++
        loadJob?.cancel()
        loadJob = null
        stopEngineOnly()
        _state.value = VoicePlaybackState(
            messageId = messageId,
            status = VoiceStatus.ERROR,
            positionMs = 0L,
            durationMs = duration,
            error = message,
        )
    }

    private fun stopEngineOnly() {
        tickerJob?.cancel()
        tickerJob = null
        val mp = engine
        engine = null
        if (mp != null) {
            try {
                mp.stop()
            } catch (_: Exception) {
            }
            try {
                mp.release()
            } catch (_: Exception) {
            }
        }
    }
}

/** 语音气泡内的播放按钮 + 进度 + 停止。 */
@Composable
fun VoiceMessageButton(
    controller: VoicePlaybackController,
    roomId: String,
    messageId: String,
    durationSeconds: Double,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
    recording: Boolean = false,
) {
    val state by controller.state.collectAsState()
    val hintMs = (durationSeconds * 1000.0).toLong().coerceAtLeast(0L)
    VoiceControls(
        playback = if (state.messageId == messageId) state else VoicePlaybackState(),
        hintMs = hintMs, tint = tint, modifier = modifier,
        onToggle = { controller.toggle(roomId, messageId, hintMs) },
        onStop = controller::stop,
        recording = recording,
    )
}

// Decorative bars show playback progress, not measured amplitude.
private val voiceLevels = intArrayOf(5, 10, 7, 15, 20, 12, 6, 10, 16, 9, 13, 19, 11, 6, 10, 14, 8, 5)

@Composable
internal fun VoiceControls(
    playback: VoicePlaybackState,
    hintMs: Long,
    tint: Color,
    onToggle: () -> Unit,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
    recording: Boolean = false,
) {
    val playing = playback.status == VoiceStatus.PLAYING
    val started = playing || playback.status == VoiceStatus.PAUSED
    val failed = playback.status == VoiceStatus.ERROR
    val loading = playback.status == VoiceStatus.LOADING
    val duration = playback.durationMs.takeIf { it > 0 } ?: hintMs
    val progress = if (duration > 0) playback.positionMs.toFloat() / duration else 0f
    val label = when (playback.status) {
        VoiceStatus.LOADING -> "语音加载中"
        VoiceStatus.PLAYING -> "暂停语音"
        VoiceStatus.PAUSED -> "继续播放语音"
        VoiceStatus.ERROR -> "重试播放语音"
        VoiceStatus.IDLE -> "播放语音"
    }
    val time = when {
        failed -> "重试"
        started -> formatPlaybackTime(playback.positionMs)
        duration > 0 -> formatPlaybackTime(duration)
        else -> "–:––"
    }
    Row(modifier.width(172.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 44.dp)
                .clip(RoundedCornerShape(18.dp))
                .alpha(if (recording) 0.55f else 1f)
                .clickable(enabled = !loading && !recording, role = Role.Button, onClick = onToggle)
                .semantics {
                    contentDescription = if (recording) "录音期间无法播放语音" else label
                    if (failed) stateDescription = playback.error ?: "语音播放失败"
                    else if (started) stateDescription = "总时长 " + formatPlaybackTime(duration)
                }
                .padding(horizontal = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(30.dp).clip(CircleShape).background(tint.copy(alpha = 0.13f)),
                contentAlignment = Alignment.Center,
            ) {
                if (loading) {
                    CircularProgressIndicator(Modifier.size(15.dp), color = tint, strokeWidth = 2.dp)
                } else {
                    Canvas(Modifier.size(15.dp)) {
                        if (playing) {
                            val w = size.width * 0.22f
                            for (x in listOf(0.16f, 0.62f)) {
                                drawRoundRect(tint, Offset(size.width * x, 0f), Size(w, size.height), CornerRadius(w / 2))
                            }
                        } else {
                            drawPath(androidx.compose.ui.graphics.Path().apply {
                                moveTo(size.width * 0.22f, size.height * 0.06f)
                                lineTo(size.width * 0.94f, size.height * 0.5f)
                                lineTo(size.width * 0.22f, size.height * 0.94f)
                                close()
                            }, tint)
                        }
                    }
                }
            }
            Spacer(Modifier.width(8.dp))
            Canvas(Modifier.weight(1f).height(20.dp)) {
                val step = size.width / voiceLevels.size
                val w = step * 0.58f
                voiceLevels.forEachIndexed { index, level ->
                    val h = size.height * level / 20f
                    drawRoundRect(
                        if (index + 0.5f <= progress * voiceLevels.size) tint else tint.copy(alpha = 0.42f),
                        Offset((index + 0.5f) * step - w / 2, (size.height - h) / 2),
                        Size(w, h), CornerRadius(w / 2),
                    )
                }
            }
            Spacer(Modifier.width(8.dp))
            Text(
                time, color = if (failed) MaterialTheme.colorScheme.error else tint,
                fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 1,
            )
        }
        if (started) {
            Box(
                Modifier.size(44.dp).clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onStop)
                    .semantics { contentDescription = "停止语音" },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(12.dp).background(tint, RoundedCornerShape(3.dp)))
            }
        }
    }
}

fun formatPlaybackTime(ms: Long): String {
    val totalSeconds = (ms.coerceAtLeast(0L) / 1000L)
    val minutes = totalSeconds / 60L
    val seconds = totalSeconds % 60L
    return "%d:%02d".format(minutes, seconds)
}
