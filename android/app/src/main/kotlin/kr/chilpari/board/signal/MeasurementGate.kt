package kr.chilpari.board.signal

/** 측정 조건 번호를 기억하는 곳(실제 구현: 폴더의 작은 파일, 시험: 메모리). */
interface ConditionStore {
    fun load(): Int?

    fun save(number: Int?)
}

/**
 * 측정 중인지의 문. 조건 번호(1~5)가 정해져 있는 동안만 열린다. 정상으로 도는 보드는 조건을 정할 일이 없으므로
 * 아무것도 저장하지 않는다. 조건을 정하는 길은 둘뿐이다: debug 빌드의 adb 입구, 그리고 모든 빌드에서 앱 안의 측정 화면(실험 모드, #72).
 */
class MeasurementGate(private val store: ConditionStore) {
    @Volatile private var current: Int? = store.load()?.takeIf { it in 1..5 }

    fun active(): Boolean = current != null

    fun current(): Int? = current

    fun set(number: Int) {
        if (number !in 1..5) return
        current = number
        store.save(number)
    }

    fun clear() {
        current = null
        store.save(null)
    }
}

/**
 * 문이 열려 있을 때만 안쪽 기록기로 보낸다. 조건을 정하는 사건은 문을 연 **뒤에** 기록되고, 조건을 끝내는 사건은 문을 닫기 **전에**
 * 기록된다(그래서 구간의 처음과 끝이 파일에 남는다).
 */
class GatedSink(private val inner: SignalSink, private val gate: MeasurementGate) : SignalSink {
    override fun record(event: SignalEvent) {
        when (event) {
            is SignalEvent.ConditionSet -> {
                gate.set(event.number)
                inner.record(event)
            }
            SignalEvent.ConditionCleared -> {
                if (gate.active()) inner.record(event)
                gate.clear()
            }
            else -> if (gate.active()) inner.record(event)
        }
    }
}
