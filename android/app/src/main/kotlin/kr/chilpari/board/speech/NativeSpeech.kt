package kr.chilpari.board.speech

import kr.chilpari.board.bridge.SpeechPort
import kr.chilpari.board.net.BoardLog

/**
 * 알림음 -> 문장 x repeat 순서를 맡는 제어(spec-poc2 3-5). Android 클래스를 쓰지 않아 JVM에서 시험한다.
 *
 * - 순서: 호출이 오면 곧바로 알림음, 알림음이 끝나고 쉼이 지나면 문장을 `repeat`번 엔진에 넘긴다.
 * - 음성: 한국어이고 네트워크가 필요 없는 음성만([VoiceSelector]). 없거나 엔진을 못 쓰면 알림음만 내고 `novoice`.
 * - 사건: 첫 문장이 시작되면 `start`, 마지막 문장이 끝나면 `done`, 오류면 `error`(읽던 것은 멈춘다).
 *   알림음 구간에는 사건이 없다. 새 `speak`나 `stop`으로 끊긴 호출에는 사건을 더 보내지 않는다.
 * - 문장(이름이 든 글)은 엔진에 넘길 때까지만 이 객체가 쥐고, 넘기는 즉시 놓는다. 로그에는 호출 ID 앞 8자와 코드만
 *   쓴다(문장은 로그 인자로 넘기지 않는다. 시험이 소스를 훑어 확인한다).
 * - 엔진 초기화가 아직이면 알림음은 바로 내고 문장은 초기화가 끝날 때까지 기다린다.
 *
 * 어느 스레드에서 불러도 된다(엔진 콜백은 다른 스레드에서 온다). 상태는 한 자물쇠로 지킨다.
 */
class NativeSpeech(
    private val engine: TtsEngine,
    private val tone: ToneOutput,
    private val focus: SpeechFocus,
    private val scheduler: Scheduler,
    private val events: SpeechEvents,
    private val log: BoardLog,
    private val timing: SpeechTiming = SpeechTiming(),
) : SpeechPort {
    private enum class EngineState { INIT, READY, FAILED }

    private enum class Phase { IDLE, TONE, TONE_ONLY, SPEAKING }

    private class Pending(val text: String)

    private val lock = Any()
    private var engineState = EngineState.INIT
    private var phase = Phase.IDLE
    private var gen = 0L
    private var callId: String? = null
    private var repeat = 1
    private var pending: Pending? = null
    private var toneElapsed = false
    private var started = false
    private var toneTimer: Cancelable? = null
    private var startTimer: Cancelable? = null

    private val listener = object : TtsListener {
        override fun onReady(ok: Boolean) = engineReady(ok)

        override fun onStart(utteranceId: String) = utterance(utteranceId) { index -> if (index == 0) spokenStarted() }

        override fun onDone(utteranceId: String) = utterance(utteranceId) { index -> if (index == repeat - 1) spokenDone() }

        override fun onError(utteranceId: String) = utterance(utteranceId) { spokenError() }
    }

    init {
        engine.start(listener)
    }

    override fun speak(callId: String, text: String, repeat: Int) {
        synchronized(lock) {
            halt()
            val g = gen
            this.callId = callId
            this.repeat = repeat.coerceAtLeast(1)
            toneElapsed = false
            started = false
            attempt("focus_fail") { focus.request() }
            attempt("tone_fail") { tone.play() }
            note("speech begin id=${id8()}")
            toneTimer = scheduler.postDelayed(timing.toneMs + timing.gapMs) { toneEnded(g) }
            if (engineState == EngineState.FAILED || (engineState == EngineState.READY && pickVoice() == null)) {
                phase = Phase.TONE_ONLY
                noVoice()
            } else {
                phase = Phase.TONE
                pending = Pending(text)
            }
        }
    }

    override fun stop() {
        synchronized(lock) {
            halt()
            if (phase != Phase.IDLE) note("speech stop id=${id8()}")
            finish()
        }
    }

    // ---- 내부(모두 lock 안에서) ----

    private fun toneEnded(g: Long): Unit = synchronized(lock) {
        if (g != gen) return
        toneTimer = null
        toneElapsed = true
        when (phase) {
            Phase.TONE_ONLY -> finish()
            Phase.TONE -> if (engineState != EngineState.INIT) handOff()
            else -> Unit
        }
    }

    private fun engineReady(ok: Boolean): Unit = synchronized(lock) {
        engineState = if (ok) EngineState.READY else EngineState.FAILED
        if (phase != Phase.TONE) return
        if (!ok || pickVoice() == null) {
            pending = null
            phase = Phase.TONE_ONLY
            noVoice()
            if (toneElapsed) finish()
        } else if (toneElapsed) {
            handOff()
        }
    }

    /** 문장을 엔진에 넘기고 곧바로 놓는다. */
    private fun handOff() {
        val p = pending ?: return
        pending = null
        val voice = pickVoice()
        if (voice == null) {
            noVoice()
            finish()
            return
        }
        try {
            for (i in 0 until repeat) engine.speak("$gen:$i", p.text, voice.name)
        } catch (e: Exception) {
            note("speech engine_fail id=${id8()}")
            spokenError()
            return
        }
        phase = Phase.SPEAKING
        val g = gen
        startTimer = scheduler.postDelayed(timing.startTimeoutMs) { startTimedOut(g) }
    }

    private fun startTimedOut(g: Long): Unit = synchronized(lock) {
        if (g != gen || phase != Phase.SPEAKING || started) return
        note("speech start_timeout id=${id8()}")
        spokenError()
    }

    private fun utterance(id: String, action: (index: Int) -> Unit): Unit = synchronized(lock) {
        val parts = id.split(':')
        val g = parts.getOrNull(0)?.toLongOrNull() ?: return
        val index = parts.getOrNull(1)?.toIntOrNull() ?: return
        if (parts.size != 2 || g != gen || phase != Phase.SPEAKING) return
        action(index)
    }

    private fun spokenStarted() {
        if (started) return
        started = true
        startTimer?.cancel()
        startTimer = null
        emit("start")
    }

    private fun spokenDone() {
        emit("done")
        finish()
    }

    private fun spokenError() {
        emit("error")
        attempt("engine_stop_fail") { engine.stop() }
        finish()
    }

    /**
     * B4 진단용 음성 상태. 엔진이 준비됐고 쓸 수 있는 한국어 음성이 있으면 `ok`, 음성이 없거나 엔진을 못 쓰면 `novoice`,
     * 아직 엔진이 준비 중이면 null(알 수 없음). 문장·이름과 무관하다.
     */
    fun voiceState(): String? = synchronized(lock) {
        when (engineState) {
            EngineState.INIT -> null
            EngineState.FAILED -> "novoice"
            EngineState.READY -> if (pickVoice() == null) "novoice" else "ok"
        }
    }

    private fun noVoice() = emit("novoice")

    private fun pickVoice(): VoiceInfo? =
        try {
            VoiceSelector.pick(engine.voices())
        } catch (e: Exception) {
            note("speech voices_fail")
            null
        }

    private fun emit(state: String) {
        val id = callId ?: return
        note("speech $state id=${id8()}")
        attempt("event_fail") { events.onSpeechEvent(id, state) }
    }

    /** 읽던 것·알림음·예약을 모두 멈춘다. 이전 호출의 늦은 콜백은 gen이 달라 무시된다. */
    private fun halt() {
        gen++
        toneTimer?.cancel()
        toneTimer = null
        startTimer?.cancel()
        startTimer = null
        pending = null
        attempt("tone_stop_fail") { tone.stop() }
        if (engineState == EngineState.READY) attempt("engine_stop_fail") { engine.stop() }
    }

    private fun finish() {
        gen++
        toneTimer?.cancel()
        toneTimer = null
        startTimer?.cancel()
        startTimer = null
        pending = null
        phase = Phase.IDLE
        callId = null
        attempt("focus_fail") { focus.abandon() }
    }

    private fun id8() = callId?.take(8) ?: "-"

    private inline fun attempt(code: String, block: () -> Unit) {
        try {
            block()
        } catch (e: Exception) {
            note("speech $code id=${id8()}") // 예외 문구는 쓰지 않는다
        }
    }

    private fun note(message: String) = log.log(message)
}
