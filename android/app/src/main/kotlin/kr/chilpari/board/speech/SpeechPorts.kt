package kr.chilpari.board.speech

/**
 * 소리·음성 제어(NativeSpeech)가 기대는 얇은 인터페이스들. 실제 구현은 AndroidSpeech.kt에 있고,
 * JVM 시험은 가짜 엔진·가짜 시계로 바꿔 끼운다.
 */

/** 엔진이 제어에 돌려주는 신호. 어느 스레드에서 와도 된다. */
interface TtsListener {
    /** 엔진 초기화가 끝났다(성공이면 true). 한 번만 온다. */
    fun onReady(ok: Boolean)

    fun onStart(utteranceId: String)

    fun onDone(utteranceId: String)

    fun onError(utteranceId: String)
}

/** `android.speech.tts.TextToSpeech` 위의 얇은 막. 문장은 [speak]로만 지나가고 이쪽에서 보관하지 않는다. */
interface TtsEngine {
    /** 초기화를 시작한다. 끝나면 [TtsListener.onReady]. 한 번만 부른다. */
    fun start(listener: TtsListener)

    /** 지금 설치된 음성 목록(없거나 못 읽으면 빈 목록). 호출마다 다시 읽어 새로 설치한 음성도 본다. */
    fun voices(): List<VoiceInfo>

    /** [voiceName] 음성으로 [text]를 대기열 끝에 더한다(앞의 것을 끊지 않는다). */
    fun speak(utteranceId: String, text: String, voiceName: String)

    /** 읽던 것과 대기열을 비운다. */
    fun stop()
}

/** 알림음. 기기 안에서 합성한 소리만(네트워크·외부 음원 없음). */
interface ToneOutput {
    fun play()

    fun stop()
}

/** 오디오 포커스(알림 용도, 잠깐 점유). */
interface SpeechFocus {
    fun request()

    fun abandon()
}

/** 시계를 가짜로 바꾸려는 예약기. 시험은 시간을 손으로 흘린다. */
interface Scheduler {
    fun postDelayed(delayMs: Long, task: Runnable): Cancelable
}

fun interface Cancelable {
    fun cancel()
}

/** 음성 상태를 다리(`BridgeCore.onSpeechEvent`)에 알린다. state는 start / done / error / novoice. */
fun interface SpeechEvents {
    fun onSpeechEvent(callId: String, state: String)
}

/** 시간 값. 알림음 길이는 [ToneSynth]의 합성 길이와 맞춘다. */
data class SpeechTiming(
    val toneMs: Long = ToneSynth.DURATION_MS.toLong(),
    /** 알림음이 끝난 뒤 문장을 시작하기까지의 쉼. */
    val gapMs: Long = 150,
    /** 엔진에 넘긴 뒤 이 시간 안에 읽기를 시작하지 않으면 오류로 본다. */
    val startTimeoutMs: Long = 10_000,
)
