package kr.chilpari.board.signal

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.poller.FakeServer
import kr.chilpari.board.poller.FakeStorage
import kr.chilpari.board.poller.PollerConfig
import kr.chilpari.board.poller.ZeroRandom
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeasurementGateTest {
    private class MemCondition(var value: Int? = null) : ConditionStore {
        override fun load() = value

        override fun save(number: Int?) {
            value = number
        }
    }

    private val clock = FakeClock(1_700_000_000_000L)
    private val storage = MemStorage(clock)
    private val log = SignalLog(storage, clock)
    private val cond = MemCondition()
    private val gate = MeasurementGate(cond)
    private val sink = GatedSink(SignalRecorder(log, clock), gate)

    private fun events() = log.records().map { it.event }

    @Test
    fun aNormallyRunningBoardStoresNothing() {
        // 조건이 정해지지 않은 채 서비스·폴러·호출이 한참 돈다
        sink.record(SignalEvent.ServiceStart)
        sink.record(SignalEvent.BootReceived)
        val server = FakeServer(clock)
        server.addCall()
        val p = BoardPoller(PollerConfig(2, 5), server, clock, FakeStorage(), BoardLog { }, ZeroRandom, observer = SignalPollerObserver(sink))
        repeat(20) { clock.advance(maxOf(p.runDue(), 1L)) }
        sink.record(SignalEvent.ConditionCleared) // 끝내기만 해서는 아무것도 남지 않는다
        sink.record(SignalEvent.ScreenOff)
        assertTrue(server.pollStarts.size > 2)
        assertEquals(0, storage.list().size)
        assertFalse(gate.active())
    }

    @Test
    fun theConditionOpensTheGateAndIsTheFirstRecordedLine() {
        sink.record(SignalEvent.ServiceStart) // 닫힘: 버려짐
        sink.record(SignalEvent.ConditionSet.of(2)!!)
        sink.record(SignalEvent.ScreenOff)
        assertEquals(listOf(SignalEvent.ConditionSet.of(2)!!, SignalEvent.ScreenOff), events())
        assertEquals(2, gate.current())
    }

    @Test
    fun clearingRecordsTheEndAndThenStopsRecording() {
        sink.record(SignalEvent.ConditionSet.of(5)!!)
        sink.record(SignalEvent.NetLost)
        sink.record(SignalEvent.ConditionCleared)
        sink.record(SignalEvent.NetAvailable)
        assertEquals(listOf(SignalEvent.ConditionSet.of(5)!!, SignalEvent.NetLost, SignalEvent.ConditionCleared), events())
        assertFalse(gate.active())
        assertNull(cond.value)
    }

    @Test
    fun theConditionSurvivesARestartButNotAnInvalidStoredValue() {
        gate.set(4)
        assertTrue(MeasurementGate(cond).active())
        assertEquals(4, MeasurementGate(cond).current())
        assertFalse(MeasurementGate(MemCondition(9)).active())
        assertFalse(MeasurementGate(MemCondition(0)).active())
        gate.set(7) // 범위 밖은 무시
        assertEquals(4, gate.current())
    }

    @Test
    fun foregroundIsNeverReadWhenTheGateIsClosedOrTheBuildIsNotAllowed() {
        var reads = 0
        val inner = ForegroundPackageTracker({ reads++; "com.example.other" }, sink)
        val closed = GatedForegroundTracker(inner, gate, allowedInThisBuild = true)
        repeat(3) { closed.tick() }
        assertEquals("문이 닫혀 있으면 읽지 않음", 0, reads)

        gate.set(2)
        val release = GatedForegroundTracker(inner, gate, allowedInThisBuild = false)
        repeat(3) { release.tick() }
        assertEquals("release 빌드는 문이 열려도 읽지 않음", 0, reads)
    }

    @Test
    fun foregroundRunsOnlyWhileTheConditionIsSetAndRecordsAgainAfterReopening() {
        var pkg = "com.example.other"
        val tracker = GatedForegroundTracker(ForegroundPackageTracker({ pkg }, sink), gate, allowedInThisBuild = true)
        tracker.tick()
        assertEquals(0, storage.list().size)
        sink.record(SignalEvent.ConditionSet.of(2)!!)
        tracker.tick()
        tracker.tick()
        pkg = "com.example.next"
        tracker.tick()
        sink.record(SignalEvent.ConditionCleared)
        tracker.tick() // 닫힘: 기록 없음
        sink.record(SignalEvent.ConditionSet.of(3)!!)
        tracker.tick() // 같은 앱이어도 새 구간의 처음에 다시 기록
        val fg = events().filterIsInstance<SignalEvent.ForegroundPkgChanged>().map { it.pkg.value }
        assertEquals(listOf("com.example.other", "com.example.next", "com.example.next"), fg)
    }

    @Test
    fun summaryTreatsTheClearAsTheEndOfASection() {
        val recs = listOf(
            SignalRecord(1, SignalEvent.ConditionSet.of(1)!!),
            SignalRecord(2, SignalEvent.ScreenOff),
            SignalRecord(3, SignalEvent.ConditionCleared),
            SignalRecord(4, SignalEvent.ScreenOn),
        )
        val out = SignalSummary.render(recs)
        assertTrue(out.contains("## 조건 1") && out.contains("## 조건 미지정"))
    }
}
