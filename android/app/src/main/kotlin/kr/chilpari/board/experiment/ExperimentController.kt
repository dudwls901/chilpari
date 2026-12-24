package kr.chilpari.board.experiment

import kr.chilpari.board.signal.MeasurementGate
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalSink

/** 실험 화면이 그리는 상태. [condition]이 있으면 지금 기록 중이다. */
data class ExperimentState(val modeOn: Boolean, val condition: Condition?) {
    val recording: Boolean get() = condition != null
}

/**
 * 실험 모드의 규칙(#72). 화면은 이 객체의 결과를 그리기만 한다.
 *
 * - 실험 모드를 켜기 전에는 조건을 고를 수 없고, 켜기만 해서는 아무것도 기록하지 않는다. 기록은 조건을 고르는 순간 시작한다.
 * - 조건을 고르면 `condition_set`을, 끝내면 `condition_clear`를 [sink]로 보낸다. 문([MeasurementGate])을 여닫는 일은
 *   [sink]가 맡는다(GatedSink). 그래서 여기서 문을 직접 열지 않는다.
 * - 재부팅 실험(조건 4)처럼 프로세스가 죽어도 문의 조건은 남아 있으므로, 화면을 다시 열면 같은 상태로 이어진다.
 */
class ExperimentController(private val sink: SignalSink, private val gate: MeasurementGate) {
    private var modeOn: Boolean = gate.current() != null

    fun state(): ExperimentState {
        val cond = gate.current()?.let { Condition.of(it) }
        if (cond != null) modeOn = true // 이미 기록 중이면 모드가 켜진 것이다(화면을 다시 열었을 때)
        return ExperimentState(modeOn, cond)
    }

    /** 실험 모드를 켠다. 기록은 하지 않는다. */
    fun turnOn() {
        modeOn = true
    }

    /** 실험 모드를 끈다. 기록 중이면 먼저 조건을 끝낸다. */
    fun turnOff() {
        finishCondition()
        modeOn = false
    }

    /** 조건을 골라 기록을 시작한다. 모드가 꺼져 있으면 아무것도 하지 않고 false. 다른 조건이 진행 중이면 그것을 먼저 끝낸다. */
    fun select(condition: Condition): Boolean {
        if (!modeOn) return false
        val event = SignalEvent.ConditionSet.of(condition.number) ?: return false
        if (gate.current() != null) sink.record(SignalEvent.ConditionCleared)
        sink.record(event)
        return true
    }

    /** 진행 중인 조건을 끝낸다(모드는 켜 둔 채). 기록 중이 아니면 아무것도 하지 않는다. */
    fun finishCondition() {
        if (gate.current() != null) sink.record(SignalEvent.ConditionCleared)
    }
}
