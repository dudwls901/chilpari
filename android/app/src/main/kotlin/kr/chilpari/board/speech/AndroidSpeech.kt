package kr.chilpari.board.speech

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kr.chilpari.board.bridge.SpeechPort
import kr.chilpari.board.net.BoardLog

/**
 * 안드로이드 쪽 얇은 껍데기들. 규칙(순서·음성 선택·사건)은 모두 [NativeSpeech]와 [VoiceSelector]에 있고 JVM에서
 * 시험한다. 이 파일의 클래스는 시스템 호출을 옮기기만 하며 기기에서만 확인된다(`needs-device-test`).
 * 문장은 `TextToSpeech.speak`에만 넘기고 로그·저장에 쓰지 않는다.
 */

/**
 * 미디어 용도 오디오 속성. 알림음, 문장, 오디오 포커스가 같은 값을 쓴다.
 * 처음에는 알림 용도(`USAGE_NOTIFICATION`)였지만 실제 칠판(2026-12-24 현장 확인)에서 미디어 음량이 최대인데도
 * 호출·소리 테스트가 들리지 않았다. 칠판의 음량 단추·빠른 설정 막대는 미디어 음량만 움직이고 알림 음량은 0이거나
 * 따로 숨어 있는 일이 많아서, 칠판의 보통 음량 조절로 들리게 미디어 용도로 낸다(`docs/spec-poc2.md` 3-5).
 */
internal fun mediaAttributes(contentType: Int): AudioAttributes =
    AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(contentType)
        .build()

/**
 * 기기에 설치된 `TextToSpeech` 엔진을 표준 인터페이스로만 쓴다. [enginePackage]가 null이면 기기 기본 엔진,
 * 값이 있으면 그 엔진(오프라인 엔진 후보를 갈아 끼우는 자리). 생성(초기화)은 Looper가 있는 스레드에서 한다.
 */
class AndroidTtsEngine(
    private val context: Context,
    private val enginePackage: String? = null,
) : TtsEngine {
    @Volatile private var tts: TextToSpeech? = null

    override fun start(listener: TtsListener) {
        tts = TextToSpeech(
            context.applicationContext,
            { status ->
                val engine = tts
                if (status == TextToSpeech.SUCCESS && engine != null) {
                    engine.setAudioAttributes(mediaAttributes(AudioAttributes.CONTENT_TYPE_SPEECH))
                    engine.setOnUtteranceProgressListener(progress(listener))
                    listener.onReady(true)
                } else {
                    listener.onReady(false)
                }
            },
            enginePackage,
        )
    }

    override fun voices(): List<VoiceInfo> {
        val engine = tts ?: return emptyList()
        val set = engine.voices ?: return emptyList()
        return set.map { v ->
            VoiceInfo(
                name = v.name,
                language = v.locale.language,
                country = v.locale.country,
                networkRequired = v.isNetworkConnectionRequired,
                installed = !v.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
            )
        }
    }

    override fun speak(utteranceId: String, text: String, voiceName: String) {
        val engine = checkNotNull(tts) { "engine_not_started" }
        val voice = engine.voices?.firstOrNull { it.name == voiceName } ?: error("voice_missing")
        check(engine.setVoice(voice) != TextToSpeech.ERROR) { "set_voice_failed" }
        check(engine.speak(text, TextToSpeech.QUEUE_ADD, null, utteranceId) != TextToSpeech.ERROR) { "speak_failed" }
    }

    override fun stop() {
        tts?.stop()
    }

    /** 서비스가 끝날 때 엔진 연결을 놓는다. */
    fun shutdown() {
        tts?.shutdown()
        tts = null
    }

    private fun progress(listener: TtsListener) = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String) = listener.onStart(utteranceId)

        override fun onDone(utteranceId: String) = listener.onDone(utteranceId)

        @Deprecated("API 21 이전 콜백. 추상 메서드라 구현만 둔다.")
        override fun onError(utteranceId: String) = listener.onError(utteranceId)

        override fun onError(utteranceId: String, errorCode: Int) = listener.onError(utteranceId)
        // onStop(끊김)은 새 speak·stop이 낸 것이라 NativeSpeech가 이미 알고 있다. 사건으로 바꾸지 않는다.
    }
}

/** 알림음. 합성한 PCM을 미디어 용도 `AudioTrack`으로 한 번 재생한다(외부 음원·네트워크 없음). */
class AudioTrackTone(private val pcm: ShortArray = ToneSynth.pcm()) : ToneOutput {
    private var track: AudioTrack? = null

    @Synchronized
    override fun play() {
        release()
        val t = AudioTrack.Builder()
            .setAudioAttributes(mediaAttributes(AudioAttributes.CONTENT_TYPE_SONIFICATION))
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(ToneSynth.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(pcm.size * 2)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        track = t
        t.write(pcm, 0, pcm.size)
        t.play()
    }

    @Synchronized
    override fun stop() = release()

    // 재생이 끝난 트랙은 다음 play나 stop에서 놓는다(작은 정적 버퍼 하나).
    private fun release() {
        track?.let {
            try {
                it.stop()
            } catch (_: IllegalStateException) {
                // 이미 멈춤
            }
            it.release()
        }
        track = null
    }
}

/**
 * 미디어 용도로 잠깐 오디오 포커스를 쥐고(`GAIN_TRANSIENT_MAY_DUCK`: 틀어 둔 영상 소리는 잠깐 낮춘다), 끝나면 놓는다.
 * 다른 앱의 소리를 멈추게 하지 않고, 포커스를 못 받아도 호출 소리는 그대로 낸다.
 */
class AudioManagerFocus(context: Context) : SpeechFocus {
    private val audio = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var request: AudioFocusRequest? = null

    @Synchronized
    override fun request() {
        if (request != null) return
        val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(mediaAttributes(AudioAttributes.CONTENT_TYPE_SPEECH))
            .setOnAudioFocusChangeListener { /* 잃어도 읽던 것은 계속한다(교실 호출은 끊기지 않아야 한다) */ }
            .build()
        audio.requestAudioFocus(r)
        request = r
    }

    @Synchronized
    override fun abandon() {
        request?.let { audio.abandonAudioFocusRequest(it) }
        request = null
    }
}

/** 메인 루퍼에 예약한다. */
class HandlerScheduler(private val handler: Handler = Handler(Looper.getMainLooper())) : Scheduler {
    override fun postDelayed(delayMs: Long, task: Runnable): Cancelable {
        handler.postDelayed(task, delayMs)
        return Cancelable { handler.removeCallbacks(task) }
    }
}

/**
 * 서비스·호스트가 쓰는 묶음. [events]는 `BridgeCore.onSpeechEvent`로 이어 준다(다리가 이 객체를 먼저 받아야 해서
 * 호스트가 `lateinit`이나 중계로 잇는다). 생성은 Looper가 있는 스레드에서 한다.
 */
class AndroidSpeech private constructor(
    private val engine: AndroidTtsEngine,
    private val core: NativeSpeech,
) : SpeechPort by core {
    /** B4용 음성 상태(`ok`/`novoice`, 준비 중이면 null). */
    fun voiceState(): String? = core.voiceState()

    /** 서비스가 끝날 때 한 번. */
    fun shutdown() {
        core.stop()
        engine.shutdown()
    }

    companion object {
        fun create(context: Context, events: SpeechEvents, log: BoardLog, enginePackage: String? = null): AndroidSpeech {
            val engine = AndroidTtsEngine(context, enginePackage)
            val core = NativeSpeech(engine, AudioTrackTone(), AudioManagerFocus(context), HandlerScheduler(), events, log)
            return AndroidSpeech(engine, core)
        }
    }
}
