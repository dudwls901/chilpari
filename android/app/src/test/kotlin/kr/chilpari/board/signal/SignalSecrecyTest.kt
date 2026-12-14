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
import kr.chilpari.board.poller.ZeroRandom
import kr.chilpari.board.speech.SpeechEvents
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 학생 정보 0: 가명 호출(이름·장소·메시지)과 가짜 토큰·주소·연결 코드를 실제 폴러·다리 장식기·기록기에 흘려 넣고,
 * 파일에 남은 모든 글자와 요약·내보내기 글 전체를 문자열 검색해 하나도 없음을 확인한다.
 */
class SignalSecrecyTest {
    private val clock = FakeClock(1_700_000_000_000L)
    private val storage = MemStorage(clock)
    private val log = SignalLog(storage, clock)
    private val recorder = SignalRecorder(log, clock)

    private fun assertClean(label: String, text: String) {
        for (s in Pseudo.ALL) assertFalse("$label 에 가명/비밀이 있음: $s", text.contains(s))
    }

    @Test
    fun aFullPseudonymousSessionLeavesNoStudentInfoInFilesSummaryOrExport() {
        val server = FakeServer(clock, skewMs = 2_000)
        val poller = BoardPoller(
            PollerConfig(2, 5), server, clock, FakeStorage(), BoardLog { }, ZeroRandom,
            observer = SignalPollerObserver(recorder),
        )
        recorder.record(SignalEvent.ServiceStart)
        server.addCall()
        server.addCall()
        server.pollScript.add(ApiResult.network())
        server.pollScript.add(FakeServer.error("busy"))
        server.pollScript.add(FakeServer.error("김철수 ${Pseudo.TOKEN} ${Pseudo.URL}")) // 서버가 이상한 글을 준 경우
        var spins = 0
        val shownIds = LinkedHashSet<String>()
        while (spins++ < 60) {
            val wait = poller.runDue()
            clock.advance(maxOf(wait, 1L))
            for (e in poller.takeEvents()) for (c in e.calls) {
                val id = c.getString("id")
                if (shownIds.add(id)) {
                    poller.onScreenClaimsShown(id)
                    poller.onDrawConfirmed(id)
                }
            }
        }
        assertEquals(2, shownIds.size)

        // 다리 장식기에도 가명 문장을 흘린다
        val tap = SpeechSignalTap(recorder, clock)
        val spoken = mutableListOf<String>()
        val port = tap.wrap(object : SpeechPort {
            override fun speak(callId: String, text: String, repeat: Int) {
                spoken.add(text)
            }

            override fun stop() {}
        })
        val events = tap.wrap(SpeechEvents { _, _ -> })
        val id = Pseudo.FULL_ID
        port.speak(id, "${Pseudo.NAME} 학생, ${Pseudo.PLACE}로 오세요. ${Pseudo.MESSAGE}", 2)
        clock.advance(70)
        events.onSpeechEvent(id, "start")
        events.onSpeechEvent(id, "done")
        assertEquals(1, spoken.size) // 안쪽 포트에는 문장이 그대로 간다

        val gate = RecordingDisplayGate(DisplayGate { _, r -> r(true) }, recorder)
        gate.confirmDrawn(id) { }
        val host = RecordingHostPort(object : HostPort {
            override fun setCallVisible(visible: Boolean) {}

            override fun openSettings() {}
        }, recorder)
        host.setCallVisible(true)
        host.setCallVisible(false)

        val fileText = storage.everything()
        assertTrue("기록이 있어야 의미 있는 시험", fileText.lines().count { it.startsWith("{") } > 10)
        assertClean("파일", fileText)
        assertFalse("전체 호출 ID가 파일에 있음", fileText.contains(Pseudo.ID_TAIL))
        for (call in server.calls) assertFalse("전체 호출 ID가 파일에 있음", fileText.contains(call.id))
        val summary = SignalSummary.render(log.records())
        assertClean("요약", summary)
        assertFalse(summary.contains(Pseudo.ID_TAIL))
        for (call in server.calls) assertFalse(summary.contains(call.id))
        assertTrue("서버가 준 이상한 오류 글은 other로만 남는다", fileText.contains("\"err\":\"other\""))
        assertTrue(summary.contains("00000000"))
    }

    @Test
    fun hostileValuesCannotBeTurnedIntoEvents() {
        val sink = ListSink()
        val observer = SignalPollerObserver(sink)
        observer.onCallReceived(Pseudo.NAME) // 호출 ID가 아닌 글
        observer.onCallReceived(Pseudo.TOKEN)
        observer.onCallReceived(Pseudo.FULL_ID.uppercase())
        observer.onCallReceived("a1b2c3d4 ${Pseudo.NAME}") // 앞 8자만 16진수이고 뒤에 글이 붙은 것
        observer.onCallReceived("a1b2c3d4e5f60718") // 16자: 호출 ID가 아님
        observer.onReport(Pseudo.FULL_ID, Pseudo.NAME, kr.chilpari.board.poller.ReportOutcome.OK) // 단계가 아닌 글
        observer.onPoll(false, 5, "${Pseudo.NAME} ${Pseudo.PLACE}", null)
        assertEquals(listOf<SignalEvent>(SignalEvent.PollFail(ErrorCode.OTHER, 5)), sink.events)

        val tap = SpeechSignalTap(sink, clock)
        tap.wrap(SpeechEvents { _, _ -> }).onSpeechEvent(Pseudo.NAME, "start")
        tap.wrap(SpeechEvents { _, _ -> }).onSpeechEvent(Pseudo.FULL_ID, Pseudo.MESSAGE)
        assertEquals(1, sink.events.size)

        val tracker = ForegroundPackageTracker({ Pseudo.URL }, sink)
        tracker.tick()
        ForegroundPackageTracker({ "${Pseudo.NAME}.app" }, sink).tick()
        assertEquals(1, sink.events.size)
    }

    @Test
    fun theRecordedLinesOfEveryEventKindAreFreeOfTheForbiddenText() {
        // 사건을 만들 수 있는 모든 값 타입에 가명 글을 건네 보고, 만들어지는 것만 검사한다
        val maybe = listOf(Pseudo.NAME, Pseudo.TOKEN, Pseudo.URL, Pseudo.FULL_ID, Pseudo.CODE)
        for (s in maybe) {
            val prefix = CallIdPrefix.of(s)
            val pkg = PackageName.of(s)
            val err = ErrorCode.fromServer(s)
            val lines = listOfNotNull(
                prefix?.let { SignalCodec.encode(1, SignalEvent.CallReceived(it)) },
                pkg?.let { SignalCodec.encode(1, SignalEvent.ForegroundPkgChanged(it)) },
                SignalCodec.encode(1, SignalEvent.PollFail(err, 1)),
            )
            for (l in lines) {
                assertClean("줄", l)
                assertFalse(l.contains(Pseudo.ID_TAIL))
            }
        }
    }
}
