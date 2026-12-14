package kr.chilpari.board.signal

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.bridge.SpeechPort
import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.poller.PollerObserver
import kr.chilpari.board.poller.ReportOutcome
import kr.chilpari.board.speech.SpeechEvents

/**
 * 기존 구성 요소에 끼우는 얇은 관찰자들. 모두 Android 클래스 없이 JVM에서 시험한다.
 * 기록하는 값은 호출 ID 앞 8자·단계·결과·시간뿐이고, 호출 내용(이름·문장)은 받아도 쓰지 않고 안쪽으로 그대로 넘긴다.
 */

/** 폴러가 알려 주는 일을 사건으로 바꾼다. 호출 ID는 [CallIdPrefix.of]를 통과할 때만 남는다. */
class SignalPollerObserver(private val sink: SignalSink) : PollerObserver {
    private val skew = ClockSkewTracker()

    override fun onPoll(ok: Boolean, durationMs: Long, error: String?, serverMinusDeviceMs: Long?) {
        if (ok) {
            sink.record(SignalEvent.PollOk(durationMs))
            skew.next(serverMinusDeviceMs)?.let { sink.record(SignalEvent.ClockSkew(it)) }
        } else {
            sink.record(SignalEvent.PollFail(ErrorCode.fromServer(error), durationMs))
        }
    }

    override fun onCallReceived(callId: String) {
        CallIdPrefix.of(callId)?.let { sink.record(SignalEvent.CallReceived(it)) }
    }

    override fun onReport(callId: String, stage: String, outcome: ReportOutcome) {
        val s = ReportStage.fromWire(stage) ?: return
        val r = when (outcome) {
            ReportOutcome.OK -> ReportResult.OK
            ReportOutcome.RETRY -> ReportResult.RETRY
            ReportOutcome.DROPPED -> ReportResult.DROPPED
        }
        sink.record(SignalEvent.ReportSent(s, r))
    }
}

/**
 * 기기 시계 - 서버 시계를 기록할 때를 정한다: 처음 한 번, 그 뒤에는 마지막으로 남긴 값에서 [thresholdMs] 넘게 달라졌을 때만
 * (폴링마다 쓰면 파일이 시계 값으로 찬다).
 */
class ClockSkewTracker(private val thresholdMs: Long = 1_000) {
    private var last: Long? = null

    /** 서버 - 기기(ms)를 받아, 기록할 값(기기 - 서버)을 돌려준다. 기록할 필요가 없으면 null. */
    fun next(serverMinusDeviceMs: Long?): Long? {
        if (serverMinusDeviceMs == null) return null
        val deviceMinusServer = -serverMinusDeviceMs
        val prev = last
        if (prev != null && kotlin.math.abs(deviceMinusServer - prev) < thresholdMs) return null
        last = deviceMinusServer
        return deviceMinusServer
    }
}

/** 앞에 있는 앱을 알려 주는 쪽. 사용 통계 접근 권한이 없거나 알 수 없으면 null(그 사건만 빠진다). */
fun interface ForegroundPackageSource {
    fun current(): String?
}

/** 앞 앱이 바뀐 때만 기록한다. 주기적으로 [tick]을 부른다. 권한이 없어 null이면 아무것도 하지 않고 나머지 기록은 그대로다. */
class ForegroundPackageTracker(private val source: ForegroundPackageSource, private val sink: SignalSink) {
    private var last: PackageName? = null

    fun reset() {
        last = null
    }

    fun tick() {
        val pkg = try {
            source.current()?.let { PackageName.of(it) }
        } catch (e: Exception) {
            null
        } ?: return
        if (pkg == last) return
        last = pkg
        sink.record(SignalEvent.ForegroundPkgChanged(pkg))
    }
}

/**
 * 앞 앱 확인의 문. 다른 앱이 앞에 있다는 것은 민감한 정보라서 **측정 조건이 정해져 있는 동안에만**, 그리고 허용된 빌드(debug)에서만 확인한다.
 * 문이 닫히면 확인하지 않고(사용 통계를 읽지 않는다) 마지막 값을 잊어, 다시 열릴 때 지금 앞 앱을 새로 기록한다.
 */
class GatedForegroundTracker(
    private val tracker: ForegroundPackageTracker,
    private val gate: MeasurementGate,
    private val allowedInThisBuild: Boolean,
) {
    fun tick() {
        if (allowedInThisBuild && gate.active()) tracker.tick() else tracker.reset()
    }
}

/** 화면 켜짐/꺼짐·네트워크 연결/끊김이 같은 값으로 거듭 와도 바뀔 때만 기록한다. */
class EdgeRecorder(private val sink: SignalSink, private val onEvent: SignalEvent, private val offEvent: SignalEvent) {
    private var last: Boolean? = null

    fun set(on: Boolean) {
        if (last == on) return
        last = on
        sink.record(if (on) onEvent else offEvent)
    }
}

/** 화면 확인(`DisplayGate`)이 참일 때만 `display_attached`를 남기고 결과는 그대로 건넨다. */
class RecordingDisplayGate(private val inner: DisplayGate, private val sink: SignalSink) : DisplayGate {
    override fun confirmDrawn(callId: String, result: (Boolean) -> Unit) {
        inner.confirmDrawn(callId) { drawn ->
            if (drawn) sink.record(SignalEvent.DisplayAttached)
            result(drawn)
        }
    }
}

/** 호출 화면이 닫힐 때 `display_closed`를 남긴다. */
class RecordingHostPort(private val inner: HostPort, private val sink: SignalSink) : HostPort {
    private var visible = false

    override fun setCallVisible(visible: Boolean) {
        val wasVisible = this.visible
        this.visible = visible
        if (!visible && wasVisible) sink.record(SignalEvent.DisplayClosed)
        inner.setCallVisible(visible)
    }

    override fun openSettings() = inner.openSettings()
}

/**
 * 음성 사건. `speak()`를 부른 때부터 엔진이 읽기 시작할 때까지를 재서 `tts_start`에 싣는다.
 * 문장은 안쪽 포트에 그대로 넘길 뿐 여기서 쥐지 않는다.
 */
class SpeechSignalTap(private val sink: SignalSink, private val clock: PollerClock) {
    private val requestedAt = LinkedHashMap<String, Long>()

    fun wrap(inner: SpeechPort): SpeechPort = object : SpeechPort {
        override fun speak(callId: String, text: String, repeat: Int) {
            synchronized(requestedAt) {
                requestedAt[callId] = clock.nowMs()
                while (requestedAt.size > CAP) requestedAt.remove(requestedAt.keys.first())
            }
            inner.speak(callId, text, repeat)
        }

        override fun stop() = inner.stop()
    }

    fun wrap(inner: SpeechEvents): SpeechEvents = SpeechEvents { callId, state ->
        val prefix = CallIdPrefix.of(callId)
        if (prefix != null) {
            when (state) {
                "start" -> {
                    val at = synchronized(requestedAt) { requestedAt[callId] }
                    sink.record(SignalEvent.TtsStart(prefix, if (at == null) 0L else (clock.nowMs() - at).coerceAtLeast(0L)))
                }
                "done" -> sink.record(SignalEvent.TtsDone(prefix))
                "error" -> sink.record(SignalEvent.TtsError(prefix))
            }
        }
        inner.onSpeechEvent(callId, state)
    }

    private companion object {
        const val CAP = 32
    }
}
