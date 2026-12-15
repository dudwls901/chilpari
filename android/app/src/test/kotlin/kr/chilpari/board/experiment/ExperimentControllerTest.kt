package kr.chilpari.board.experiment

import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.signal.ConditionStore
import kr.chilpari.board.signal.GatedSink
import kr.chilpari.board.signal.MeasurementGate
import kr.chilpari.board.signal.MemStorage
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalLog
import kr.chilpari.board.signal.SignalRecorder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 실험 모드 규칙. 진짜 문(MeasurementGate)·진짜 기록기를 쓰고 저장소만 메모리다. */
class ExperimentControllerTest {
    private class MemCondition(var value: Int? = null) : ConditionStore {
        override fun load() = value

        override fun save(number: Int?) {
            value = number
        }
    }

    private val clock = FakeClock(1_700_000_000_000L)
    private val storage = MemStorage(clock)
    private val log = SignalLog(storage, clock)
    private val store = MemCondition()
    private var gate = MeasurementGate(store)
    private var sink = GatedSink(SignalRecorder(log, clock), gate)
    private var controller = ExperimentController(sink, gate)

    private fun events() = log.records().map { it.event }

    /** 프로세스 재시작을 흉내 낸다: 같은 저장소에서 문과 컨트롤러를 새로 만든다. */
    private fun restart() {
        gate = MeasurementGate(store)
        sink = GatedSink(SignalRecorder(log, clock), gate)
        controller = ExperimentController(sink, gate)
    }

    @Test
    fun startsOffAndRecordsNothingEvenWhenBoardEventsFlow() {
        assertEquals(ExperimentState(false, null), controller.state())
        sink.record(SignalEvent.ServiceStart)
        sink.record(SignalEvent.NetLost)
        assertTrue(events().isEmpty())
        assertTrue(storage.files.isEmpty())
    }

    @Test
    fun selectingWhileModeIsOffDoesNothing() {
        for (c in Condition.entries) assertFalse(controller.select(c))
        assertNull(store.value)
        assertTrue(events().isEmpty())
        assertNull(gate.current())
    }

    @Test
    fun turningOnAloneRecordsNothingAndKeepsTheGateClosed() {
        controller.turnOn()
        sink.record(SignalEvent.ServiceStart)
        assertEquals(ExperimentState(true, null), controller.state())
        assertTrue(events().isEmpty())
        assertFalse(gate.active())
    }

    @Test
    fun selectingStartsRecordingFromThatMoment() {
        controller.turnOn()
        sink.record(SignalEvent.NetLost) // 선택 전: 기록 안 함
        assertTrue(controller.select(Condition.NETWORK_RECOVERY))
        sink.record(SignalEvent.NetAvailable)
        assertEquals(listOf(SignalEvent.ConditionSet.of(5)!!, SignalEvent.NetAvailable), events())
        assertEquals(ExperimentState(true, Condition.NETWORK_RECOVERY), controller.state())
        assertTrue(controller.state().recording)
    }

    @Test
    fun everyConditionNumberReachesTheLog() {
        controller.turnOn()
        for (c in Condition.entries) {
            assertTrue(controller.select(c))
            assertEquals(c.number, gate.current())
        }
        val sets = events().filterIsInstance<SignalEvent.ConditionSet>().map { it.number }
        assertEquals(listOf(1, 2, 3, 4, 5), sets)
    }

    @Test
    fun switchingConditionEndsThePreviousOneFirst() {
        controller.turnOn()
        controller.select(Condition.APP_SCREEN)
        controller.select(Condition.HDMI_INPUT)
        assertEquals(
            listOf(SignalEvent.ConditionSet.of(1)!!, SignalEvent.ConditionCleared, SignalEvent.ConditionSet.of(3)!!),
            events(),
        )
    }

    @Test
    fun finishingEndsRecordingButKeepsTheModeOn() {
        controller.turnOn()
        controller.select(Condition.OTHER_APP)
        controller.finishCondition()
        sink.record(SignalEvent.ScreenOn)
        assertEquals(ExperimentState(true, null), controller.state())
        assertEquals(listOf(SignalEvent.ConditionSet.of(2)!!, SignalEvent.ConditionCleared), events())
        assertNull(store.value)
    }

    @Test
    fun finishingWhenNotRecordingWritesNothing() {
        controller.turnOn()
        controller.finishCondition()
        controller.turnOff()
        assertTrue(events().isEmpty())
    }

    @Test
    fun turningOffWhileRecordingEndsTheConditionAndBlocksFurtherSelecting() {
        controller.turnOn()
        controller.select(Condition.APP_SCREEN)
        controller.turnOff()
        assertEquals(ExperimentState(false, null), controller.state())
        assertEquals(listOf(SignalEvent.ConditionSet.of(1)!!, SignalEvent.ConditionCleared), events())
        assertFalse(controller.select(Condition.APP_SCREEN))
        assertEquals(2, events().size)
    }

    @Test
    fun anOpenConditionSurvivesAProcessRestartAndTheScreenResumesIt() {
        // 조건 4(재부팅): 시작한 뒤 프로세스가 죽었다 돌아와도 같은 조건으로 기록이 이어진다
        controller.turnOn()
        controller.select(Condition.AFTER_REBOOT)
        restart()
        sink.record(SignalEvent.BootReceived)
        assertEquals(ExperimentState(true, Condition.AFTER_REBOOT), controller.state())
        assertEquals(listOf(SignalEvent.ConditionSet.of(4)!!, SignalEvent.BootReceived), events())
    }

    @Test
    fun aRestartWithoutAConditionComesBackOff() {
        controller.turnOn()
        restart()
        assertEquals(ExperimentState(false, null), controller.state())
    }

    @Test
    fun conditionTablesAreConsistent() {
        assertEquals(listOf(1, 2, 3, 4, 5), Condition.entries.map { it.number })
        for (c in Condition.entries) {
            assertEquals(c, Condition.of(c.number))
            assertTrue(c.steps.size in 2..4)
            assertTrue(c.steps.all { it.isNotBlank() && !it.contains('\n') })
        }
        assertNull(Condition.of(0))
        assertNull(Condition.of(6))
    }
}
