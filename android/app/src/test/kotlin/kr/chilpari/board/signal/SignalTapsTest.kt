package kr.chilpari.board.signal

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.bridge.SpeechPort
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.poller.FakeServer
import kr.chilpari.board.poller.FakeStorage
import kr.chilpari.board.poller.PollerConfig
import kr.chilpari.board.poller.PollerObserver
import kr.chilpari.board.poller.ReportOutcome
import kr.chilpari.board.poller.ZeroRandom
import kr.chilpari.board.speech.SpeechEvents
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalTapsTest {
    private val clock = FakeClock(1_700_000_000_000L)
    private val sink = ListSink()
    private val id = Pseudo.FULL_ID
    private val prefix = CallIdPrefix.of(id)!!

    // ---- 폴러 관찰자 ----

    private fun poller(server: FakeServer, observer: PollerObserver) =
        BoardPoller(PollerConfig(2, 5), server, clock, FakeStorage(), BoardLog { }, ZeroRandom, observer = observer)

    private fun spin(p: BoardPoller, times: Int = 40) {
        repeat(times) {
            val wait = p.runDue()
            if (wait == BoardPoller.STOPPED) return
            clock.advance(maxOf(wait, 1L))
        }
    }

    @Test
    fun pollerReportsPollsCallsAndReportsToTheObserver() {
        val server = FakeServer(clock, skewMs = 1_500).also { it.pollLatencyMs = 120 }
        server.pollScript.add(ApiResult.network())
        server.addCall()
        val p = poller(server, SignalPollerObserver(sink))
        spin(p, 6)
        val ev = sink.events
        assertEquals(SignalEvent.PollFail(ErrorCode.NETWORK, 120), ev.first())
        assertTrue(ev.any { it == SignalEvent.PollOk(120) })
        assertEquals(1, ev.count { it is SignalEvent.CallReceived })
        assertEquals("호출 ID는 앞 8자만", CallIdPrefix.of(server.calls[0].id), (ev.first { it is SignalEvent.CallReceived } as SignalEvent.CallReceived).call)
        assertTrue(ev.contains(SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.OK)))
        val skew = ev.filterIsInstance<SignalEvent.ClockSkew>()
        assertEquals("시계 차이는 처음 한 번만", 1, skew.size)
        assertEquals(-1_500L, skew[0].deviceMinusServerMs)
    }

    @Test
    fun reportRetriesAndDropsAreVisible() {
        val server = FakeServer(clock)
        server.reportScript = { _, _, _ -> ApiResult.network() }
        server.addCall()
        spin(poller(server, SignalPollerObserver(sink)), 30)
        val reports = sink.events.filterIsInstance<SignalEvent.ReportSent>()
        assertEquals(listOf(ReportResult.RETRY, ReportResult.RETRY, ReportResult.DROPPED), reports.map { it.result })
    }

    @Test
    fun displayedReportIsRecordedOnlyAfterTheScreenConfirmed() {
        val server = FakeServer(clock)
        server.addCall()
        val p = poller(server, SignalPollerObserver(sink))
        spin(p, 5)
        val callId = p.takeEvents().flatMap { it.calls }.first().getString("id")
        assertTrue(sink.events.none { it == SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.OK) })
        p.onScreenClaimsShown(callId)
        p.onDrawConfirmed(callId)
        spin(p, 5)
        assertTrue(sink.events.contains(SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.OK)))
    }

    @Test
    fun anObserverThatThrowsCannotStopPollingOrReporting() {
        val server = FakeServer(clock)
        server.addCall()
        val boom = object : PollerObserver {
            override fun onPoll(ok: Boolean, durationMs: Long, error: String?, serverMinusDeviceMs: Long?) = throw IllegalStateException("관찰자 오류")

            override fun onCallReceived(callId: String) = throw IllegalStateException("관찰자 오류")

            override fun onReport(callId: String, stage: String, outcome: ReportOutcome) = throw IllegalStateException("관찰자 오류")
        }
        val p = poller(server, boom)
        spin(p, 8)
        assertTrue("폴링이 계속됨", server.pollStarts.size >= 2)
        assertEquals("보고가 나감", 1, server.reportAttempts.count { it.stage == "RECEIVED" && it.ok })
        assertEquals(1, p.takeEvents().flatMap { it.calls }.size)
    }

    @Test
    fun clockSkewIsRecordedAgainOnlyWhenItMovesByASecondOrMore() {
        val t = ClockSkewTracker()
        assertEquals(-100L, t.next(100))
        assertEquals(null, t.next(150))
        assertEquals(null, t.next(null))
        assertEquals(-1_200L, t.next(1_200))
        assertEquals(null, t.next(1_300))
    }

    // ---- 앞 앱, 화면·네트워크 ----

    @Test
    fun foregroundPackageIsRecordedOnlyWhenItChanges() {
        val seq = ArrayDeque(listOf("com.a.app", "com.a.app", "com.b.app", null, "com.b.app", "com.a.app"))
        val t = ForegroundPackageTracker({ seq.removeFirst() }, sink)
        repeat(6) { t.tick() }
        assertEquals(listOf("com.a.app", "com.b.app", "com.a.app"), sink.events.map { (it as SignalEvent.ForegroundPkgChanged).pkg.value })
    }

    @Test
    fun withoutUsageAccessOnlyThatEventIsMissing() {
        val fg = ForegroundPackageTracker({ null }, sink) // 권한 없음 = 항상 null
        val screen = EdgeRecorder(sink, SignalEvent.ScreenOn, SignalEvent.ScreenOff)
        fg.tick()
        screen.set(false)
        fg.tick()
        screen.set(true)
        assertEquals(listOf(SignalEvent.ScreenOff, SignalEvent.ScreenOn), sink.events)
        // 읽다가 예외가 나도 기록기는 계속 된다
        ForegroundPackageTracker({ throw SecurityException("권한") }, sink).tick()
        assertEquals(2, sink.events.size)
    }

    @Test
    fun edgesAreRecordedOnlyOnChange() {
        val net = EdgeRecorder(sink, SignalEvent.NetAvailable, SignalEvent.NetLost)
        net.set(true)
        net.set(true)
        net.set(false)
        net.set(false)
        net.set(true)
        assertEquals(listOf(SignalEvent.NetAvailable, SignalEvent.NetLost, SignalEvent.NetAvailable), sink.events)
    }

    // ---- 다리 장식기 ----

    @Test
    fun displayAttachedOnlyWhenTheGateSaysTrue() {
        val answers = ArrayDeque(listOf(false, true))
        val results = mutableListOf<Boolean>()
        val gate = RecordingDisplayGate(DisplayGate { _, r -> r(answers.removeFirst()) }, sink)
        gate.confirmDrawn(id) { results.add(it) }
        assertTrue(sink.events.isEmpty())
        gate.confirmDrawn(id) { results.add(it) }
        assertEquals(listOf<SignalEvent>(SignalEvent.DisplayAttached), sink.events)
        assertEquals(listOf(false, true), results) // 결과는 그대로 건넨다
    }

    @Test
    fun displayClosedOnlyWhenAVisibleCallClosed() {
        val calls = mutableListOf<Boolean>()
        val host = RecordingHostPort(object : HostPort {
            override fun setCallVisible(visible: Boolean) {
                calls.add(visible)
            }

            override fun openSettings() {}
        }, sink)
        host.setCallVisible(false) // 이미 닫혀 있음
        assertTrue(sink.events.isEmpty())
        host.setCallVisible(true)
        host.setCallVisible(false)
        host.setCallVisible(false)
        assertEquals(listOf<SignalEvent>(SignalEvent.DisplayClosed), sink.events)
        assertEquals(listOf(false, true, false, false), calls)
    }

    @Test
    fun ttsLatencyIsMeasuredFromSpeakToStart() {
        val tap = SpeechSignalTap(sink, clock)
        val forwarded = mutableListOf<String>()
        val port = tap.wrap(object : SpeechPort {
            override fun speak(callId: String, text: String, repeat: Int) {
                forwarded.add(text)
            }

            override fun stop() {}
        })
        val events = tap.wrap(SpeechEvents { cid, state -> forwarded.add("$cid:$state") })
        port.speak(id, "문장", 1)
        clock.advance(85)
        events.onSpeechEvent(id, "start")
        clock.advance(900)
        events.onSpeechEvent(id, "done")
        events.onSpeechEvent(id, "novoice") // 목록에 없는 상태는 기록하지 않는다
        events.onSpeechEvent(id, "error")
        assertEquals(
            listOf(SignalEvent.TtsStart(prefix, 85), SignalEvent.TtsDone(prefix), SignalEvent.TtsError(prefix)),
            sink.events,
        )
        assertEquals("안쪽으로 그대로 전달", listOf("문장", "$id:start", "$id:done", "$id:novoice", "$id:error"), forwarded)
    }
}
