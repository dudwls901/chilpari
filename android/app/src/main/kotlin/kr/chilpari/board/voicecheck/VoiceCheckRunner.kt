package kr.chilpari.board.voicecheck

import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.signal.CallIdPrefix
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalSink
import kr.chilpari.board.speech.Cancelable
import kr.chilpari.board.speech.Scheduler
import kr.chilpari.board.speech.TtsEngine
import kr.chilpari.board.speech.TtsListener
import kr.chilpari.board.speech.VoiceSelector

/** 지금 기기에 네트워크가 있는가. 실제 구현은 `ConnectivityManager`. */
fun interface ConnectivityProbe {
    fun isOnline(): Boolean
}

/** 읽는 동안의 네트워크 상태 기록. 끈 뒤 시험은 [OFFLINE]인 줄로만 센다(시작과 끝 모두 꺼져 있어야 한다). */
enum class NetPhase(val wire: String) {
    ONLINE("online"),
    OFFLINE("offline"),
    MIXED("mixed"),
}

enum class RowStatus(val wire: String) {
    OK("ok"),
    ERROR("error"),
    TIMEOUT("timeout"),
}

/** 결과표 한 줄. 문장은 없고 문장 번호([caseId])만 있다. */
data class CheckRow(
    val enginePackage: String,
    val voiceName: String,
    val caseId: String,
    val repeat: Int,
    val status: RowStatus,
    /** `speak()`부터 읽기 시작까지(ms). 시작하지 못했으면 null. */
    val latencyMs: Long?,
    /** 읽기 시작부터 끝까지(ms). 끝나지 않았으면 null. */
    val durationMs: Long?,
    val phase: NetPhase,
)

/** 한 번의 실행 결과. [rows]가 비고 [noVoice]가 참이면 기기 안 한국어 음성이 없어 읽지 않았다(알림음만 가는 경우와 같다). */
data class RunOutcome(val enginePackage: String, val noVoice: Boolean, val engineFailed: Boolean, val rows: List<CheckRow>)

/**
 * 한 엔진으로 시험 문장을 차례로 읽고(문장마다 [repeats]번) 합성 지연과 길이를 잰다.
 *
 * - 읽는 음성은 [VoiceSelector]가 고른 것(한국어·기기 안·설치됨)뿐이다. 네트워크 음성은 목록에는 보이지만 읽지 않는다
 *   (이름이 든 문장이 밖으로 나가지 않게, 절대 규칙 2).
 * - 문장은 엔진에 넘기는 호출에만 지나가고 어디에도 보관·기록하지 않는다. 신호 기록기에는 시험용 가짜 호출 ID 앞 8자와
 *   지연 값만 간다([SignalSink]는 측정 조건이 정해져 있을 때만 파일에 쓴다).
 * - 엔진 콜백은 아무 스레드에서 올 수 있어 상태는 잠금 안에서만 바꾼다. 시작이 [startTimeoutMs] 안에 없거나
 *   끝이 [doneTimeoutMs] 안에 없으면 TIMEOUT.
 */
class VoiceCheckRunner(
    private val engine: TtsEngine,
    private val enginePackage: String,
    private val scheduler: Scheduler,
    private val clock: PollerClock,
    private val connectivity: ConnectivityProbe,
    private val sink: SignalSink = SignalSink.NONE,
    private val startTimeoutMs: Long = 10_000,
    private val doneTimeoutMs: Long = 30_000,
) : TtsListener {
    private class Job(val case: CheckCase, val repeat: Int)

    private val lock = Any()
    private val rows = ArrayList<CheckRow>()
    private val queue = ArrayDeque<Job>()
    private var onComplete: ((RunOutcome) -> Unit)? = null
    private var voiceName = ""
    private var current: Job? = null
    private var currentId: String? = null
    private var speakAt = 0L
    private var startedAt: Long? = null
    private var latency: Long? = null
    private var onlineAtSpeak = true
    private var timer: Cancelable? = null
    private var counter = 0

    /** 실행을 시작한다. 끝나면 [complete]가 한 번 불린다. 한 객체로 한 번만 실행한다. */
    fun run(cases: List<CheckCase>, repeats: Int, complete: (RunOutcome) -> Unit) {
        synchronized(lock) {
            check(onComplete == null) { "already_running" }
            onComplete = complete
            for (c in cases) for (r in 1..repeats.coerceAtLeast(1)) queue.addLast(Job(c, r))
        }
        try {
            engine.start(this)
        } catch (e: Exception) {
            finish(engineFailed = true, noVoice = false)
        }
    }

    override fun onReady(ok: Boolean) {
        val voice = synchronized(lock) {
            if (onComplete == null) return
            if (!ok) null else try {
                VoiceSelector.pick(engine.voices())
            } catch (e: Exception) {
                null
            }
        }
        if (!ok) return finish(engineFailed = true, noVoice = false)
        if (voice == null) return finish(engineFailed = false, noVoice = true)
        synchronized(lock) { voiceName = voice.name }
        nextJob()
    }

    override fun onStart(utteranceId: String) {
        synchronized(lock) {
            if (utteranceId != currentId || startedAt != null) return
            val now = clock.nowMs()
            startedAt = now
            latency = (now - speakAt).coerceAtLeast(0)
            timer?.cancel()
            timer = scheduler.postDelayed(doneTimeoutMs) { settle(utteranceId, RowStatus.TIMEOUT) }
            callPrefix()?.let { sink.record(SignalEvent.TtsStart(it, latency!!)) }
        }
    }

    override fun onDone(utteranceId: String) = settle(utteranceId, RowStatus.OK)

    override fun onError(utteranceId: String) = settle(utteranceId, RowStatus.ERROR)

    private fun nextJob() {
        val advance = synchronized(lock) {
            if (onComplete == null) return
            val job = queue.removeFirstOrNull() ?: return@synchronized false
            counter++
            current = job
            val id = "vc$counter"
            currentId = id
            startedAt = null
            latency = null
            onlineAtSpeak = connectivity.isOnline()
            speakAt = clock.nowMs()
            timer = scheduler.postDelayed(startTimeoutMs) { settle(id, RowStatus.TIMEOUT) }
            try {
                engine.speak(id, job.case.text, voiceName)
            } catch (e: Exception) {
                timer?.cancel()
                recordRow(job, RowStatus.ERROR)
                callPrefix()?.let { sink.record(SignalEvent.TtsError(it)) }
                current = null
                currentId = null
            }
            true
        }
        if (!advance) finish(engineFailed = false, noVoice = false)
        else if (synchronized(lock) { current == null }) nextJob()
    }

    private fun settle(utteranceId: String, status: RowStatus) {
        val job: Job
        synchronized(lock) {
            if (utteranceId != currentId) return // 끊기거나 이미 끝난 낡은 콜백
            job = current ?: return
            timer?.cancel()
            // 시작 없이 끝났다는 신호(드문 엔진)는 시작 지연을 알 수 없는 OK로 두지 않고 그대로 기록한다.
            recordRow(job, status)
            val prefix = callPrefix()
            if (prefix != null) {
                if (status == RowStatus.OK) sink.record(SignalEvent.TtsDone(prefix)) else sink.record(SignalEvent.TtsError(prefix))
            }
            current = null
            currentId = null
            if (status != RowStatus.OK) try { engine.stop() } catch (_: Exception) { }
        }
        nextJob()
    }

    private fun recordRow(job: Job, status: RowStatus) {
        val now = clock.nowMs()
        val s = startedAt
        val phase = phaseOf(onlineAtSpeak, connectivity.isOnline())
        rows.add(
            CheckRow(
                enginePackage, voiceName, job.case.id, job.repeat, status,
                latencyMs = latency,
                durationMs = if (status == RowStatus.OK && s != null) (now - s).coerceAtLeast(0) else null,
                phase = phase,
            ),
        )
    }

    private fun phaseOf(before: Boolean, after: Boolean) = when {
        !before && !after -> NetPhase.OFFLINE
        before && after -> NetPhase.ONLINE
        else -> NetPhase.MIXED
    }

    /** 시험용 가짜 호출 ID(`c0` + 6자리 16진수 번호)의 앞 8자. 실제 호출과 섞이지 않는 값이다. */
    private fun callPrefix(): CallIdPrefix? =
        CallIdPrefix.of("c0" + "%06x".format(counter and 0xFFFFFF) + "0".repeat(24))

    private fun finish(engineFailed: Boolean, noVoice: Boolean) {
        val (cb, outcome) = synchronized(lock) {
            val cb = onComplete ?: return
            onComplete = null
            timer?.cancel()
            queue.clear()
            cb to RunOutcome(enginePackage, noVoice, engineFailed, rows.toList())
        }
        try { engine.stop() } catch (_: Exception) { }
        cb(outcome)
    }
}
