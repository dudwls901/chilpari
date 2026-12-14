package kr.chilpari.board.speech

import kr.chilpari.board.net.BoardLog

const val CALL_A = "aaaaaaaabbbbbbbbccccccccdddddddd"
const val CALL_B = "11111111222222223333333344444444"

/** 가명 문장(실제 이름이 아니다). 비밀 검사에서 이 글자가 어디에도 새지 않는지 본다. */
const val SENTENCE = "가명하나 학생, 과학실로 오세요."

val KO_LOCAL = VoiceInfo("ko-kr-local", "ko", "KR", networkRequired = false)
val KO_NET = VoiceInfo("ko-kr-network", "ko", "KR", networkRequired = true)
val EN_LOCAL = VoiceInfo("en-us-local", "en", "US", networkRequired = false)

/** 손으로 흘리는 시계와 예약기. */
class FakeScheduler : Scheduler {
    var now = 0L
        private set
    private class Task(val at: Long, val seq: Int, val run: Runnable, var cancelled: Boolean = false)

    private val tasks = mutableListOf<Task>()
    private var seq = 0

    override fun postDelayed(delayMs: Long, task: Runnable): Cancelable {
        val t = Task(now + delayMs, seq++, task)
        tasks.add(t)
        return Cancelable { t.cancelled = true }
    }

    fun advance(ms: Long) {
        val end = now + ms
        while (true) {
            val next = tasks.filter { !it.cancelled && it.at <= end }.minWithOrNull(compareBy({ it.at }, { it.seq })) ?: break
            tasks.remove(next)
            now = next.at
            next.run.run()
        }
        now = end
    }

    val pendingCount get() = tasks.count { !it.cancelled }
}

/** 한 줄 타임라인에 소리 종류를 순서대로 기록한다("tone", "speak:0" 등). */
class Timeline {
    val items = mutableListOf<String>()
}

class FakeEngine(private val timeline: Timeline = Timeline()) : TtsEngine {
    var listener: TtsListener? = null
    var voicesList: List<VoiceInfo> = listOf(KO_LOCAL)
    var autoReady: Boolean? = true // null이면 초기화를 시험이 직접 끝낸다
    var speakThrows = false
    var voicesThrows = false

    /** 엔진에 넘어온 문장(id, text, voice). */
    val spoken = mutableListOf<Triple<String, String, String>>()
    var stops = 0
    var started = 0

    override fun start(listener: TtsListener) {
        started++
        this.listener = listener
        autoReady?.let { listener.onReady(it) }
    }

    override fun voices(): List<VoiceInfo> {
        if (voicesThrows) throw IllegalStateException("voices")
        return voicesList
    }

    override fun speak(utteranceId: String, text: String, voiceName: String) {
        if (speakThrows) throw IllegalStateException("speak")
        spoken.add(Triple(utteranceId, text, voiceName))
        timeline.items.add("speak:${spoken.size - 1}")
    }

    override fun stop() {
        stops++
    }

    fun ready(ok: Boolean) = listener!!.onReady(ok)

    fun id(index: Int) = spoken[index].first

    fun start(index: Int) = listener!!.onStart(spoken[index].first)

    fun done(index: Int) = listener!!.onDone(spoken[index].first)

    fun error(index: Int) = listener!!.onError(spoken[index].first)
}

class FakeTone(private val timeline: Timeline = Timeline()) : ToneOutput {
    var plays = 0
    var stops = 0

    override fun play() {
        plays++
        timeline.items.add("tone")
    }

    override fun stop() {
        stops++
    }
}

class FakeFocus : SpeechFocus {
    var requests = 0
    var abandons = 0
    var held = false
        private set

    override fun request() {
        requests++
        held = true
    }

    override fun abandon() {
        abandons++
        held = false
    }
}

class SpeechRig(
    val engine: FakeEngine,
    val timeline: Timeline,
    val timing: SpeechTiming = SpeechTiming(),
    val tone: FakeTone = FakeTone(timeline),
) {
    val clock = FakeScheduler()
    val focus = FakeFocus()
    val events = mutableListOf<Pair<String, String>>()
    val logs = mutableListOf<String>()
    val speech = NativeSpeech(
        engine, tone, focus, clock,
        { id, state ->
            events.add(id to state)
            timeline.items.add("event:$state")
        },
        BoardLog { logs.add(it) }, timing,
    )

    /** 알림음과 쉼이 지나는 시간. */
    val toneWait get() = timing.toneMs + timing.gapMs

    fun states() = events.map { it.second }

    companion object {
        fun create(
            voices: List<VoiceInfo> = listOf(KO_LOCAL),
            ready: Boolean? = true,
            timing: SpeechTiming = SpeechTiming(),
        ): SpeechRig {
            val timeline = Timeline()
            val engine = FakeEngine(timeline).also {
                it.voicesList = voices
                it.autoReady = ready
            }
            return SpeechRig(engine, timeline, timing)
        }
    }
}
