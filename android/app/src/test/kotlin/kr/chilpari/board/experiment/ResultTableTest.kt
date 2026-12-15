package kr.chilpari.board.experiment

import java.io.File
import kr.chilpari.board.signal.CallIdPrefix
import kr.chilpari.board.signal.InputKind
import kr.chilpari.board.signal.InputLevel
import kr.chilpari.board.signal.PackageName
import kr.chilpari.board.signal.ReportResult
import kr.chilpari.board.signal.ReportStage
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 결과 표 만들기: 자동 칸 계산, 빈칸 유지, 조건별 형식. 기준 시각 1_700_000_000_000ms = 22:13:20.000 UTC. */
class ResultTableTest {
    private val base = 1_700_000_000_000L
    private val p1 = CallIdPrefix.of("11111111" + "0".repeat(24))!!
    private val p2 = CallIdPrefix.of("22222222" + "0".repeat(24))!!
    private val p3 = CallIdPrefix.of("33333333" + "0".repeat(24))!!
    private val alias = BoardAlias.of("A13 보드")

    private fun at(ms: Long, e: SignalEvent) = SignalRecord(base + ms, e)

    private fun set(n: Int, ms: Long) = at(ms, SignalEvent.ConditionSet.of(n)!!)

    private fun end(ms: Long) = at(ms, SignalEvent.ConditionCleared)

    private fun section(out: String, n: Int): String {
        val start = out.indexOf("## 조건 $n.")
        assertTrue("조건 $n 구역 없음", start >= 0)
        val next = out.indexOf("\n## 조건 ", start + 1)
        return if (next < 0) out.substring(start) else out.substring(start, next)
    }

    private fun cells(line: String): List<String> = line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

    /** 호출 표의 데이터 줄들(첫 칸이 회차 숫자). */
    private fun callRows(sec: String): List<List<String>> =
        sec.lines().filter { Regex("""\| [0-9]+ \|.*""").matches(it) }.map { cells(it) }

    private fun header(sec: String): List<String> = cells(sec.lines().first { it.startsWith("| 회차") })

    private val cond1 = listOf(
        set(1, 0),
        at(1_000, SignalEvent.CallReceived(p1)),
        at(1_200, SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.OK)),
        at(1_500, SignalEvent.DisplayAttached),
        at(1_800, SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.OK)),
        at(1_900, SignalEvent.TtsStart(p1, 80)),
        at(3_000, SignalEvent.TtsDone(p1)),
        at(5_000, SignalEvent.CallReceived(p2)),
        at(5_300, SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.RETRY)),
        at(6_000, SignalEvent.TtsStart(p2, 90)),
        at(6_500, SignalEvent.TtsError(p2)),
        end(20_000),
    )

    @Test
    fun condition1FillsAutomaticCellsAndLeavesHumanCellsBlank() {
        val out = ResultTable.render(alias, cond1)
        val sec = section(out, 1)
        assertEquals(
            listOf("회차", "호출(앞 8자)", "수신", "수신→화면 부착", "수신→음성 시작(합성 지연)", "음성 끝/오류", "보고 RECEIVED", "보고 DISPLAYED", "소리 들림", "화면에 보임", "교사 화면 칩"),
            header(sec),
        )
        val rows = callRows(sec)
        assertEquals(3, rows.size)
        assertEquals(listOf("1", "11111111", "22:13:21.000", "+500ms", "+900ms (80ms)", "끝 +2000ms", "ok +200ms", "ok +800ms", "", "", ""), rows[0])
        // 일어나지 않은 단계는 '-', 사람 칸은 그대로 빈칸
        assertEquals(listOf("2", "22222222", "22:13:25.000", "-", "+1000ms (90ms)", "오류 +1500ms", "retry +300ms", "-", "", "", ""), rows[1])
        // 호출이 3건보다 적으면 빈 줄로 채운다
        assertEquals(listOf("3") + List(10) { "" }, rows[2])
    }

    @Test
    fun humanOnlyCellsAreNeverFilledNoMatterWhatWasRecorded() {
        val out = ResultTable.render(alias, cond1)
        for (n in 1..5) {
            val sec = section(out, n)
            val head = header(sec)
            val humanAt = head.indices.filter { head[it] in setOf("소리 들림", "화면에 보임", "교사 화면 칩", "오버레이 권한(있음/없음)") }
            assertTrue(humanAt.size >= 3)
            for (row in callRows(sec)) for (i in humanAt) assertEquals("조건 $n ${head[i]}", "", row[i])
        }
    }

    @Test
    fun condition2AddsTheForegroundAppAndOverlayColumn() {
        val pkg = PackageName.of("com.example.other")!!
        val recs = listOf(
            set(2, 0),
            at(100, SignalEvent.ForegroundPkgChanged(PackageName.of("com.example.first")!!)),
            at(500, SignalEvent.ForegroundPkgChanged(pkg)),
            at(1_000, SignalEvent.CallReceived(p1)),
            at(1_400, SignalEvent.DisplayAttached),
            at(2_000, SignalEvent.TtsStart(p1, 60)),
            at(3_000, SignalEvent.TtsDone(p1)),
            at(3_100, SignalEvent.ForegroundPkgChanged(PackageName.of("com.example.later")!!)),
        )
        val sec = section(ResultTable.render(alias, recs), 2)
        assertTrue(header(sec).containsAll(listOf("앞 앱(수신 직전)", "오버레이 권한(있음/없음)")))
        val row = callRows(sec)[0]
        assertEquals("com.example.other", row[header(sec).indexOf("앞 앱(수신 직전)")])
        assertEquals("+400ms", row[3])
        assertEquals("", row[header(sec).indexOf("오버레이 권한(있음/없음)")])
    }

    @Test
    fun condition2ForegroundIsDashWithoutUsageAccess() {
        val recs = listOf(set(2, 0), at(1_000, SignalEvent.CallReceived(p1)))
        val sec = section(ResultTable.render(alias, recs), 2)
        assertEquals("-", callRows(sec)[0][header(sec).indexOf("앞 앱(수신 직전)")])
    }

    @Test
    fun condition3ShowsTheLastInputSignalOrDash() {
        val recs = listOf(
            set(3, 0),
            at(100, SignalEvent.InputSourceChanged(InputLevel.L1, InputKind.OTHER)),
            at(200, SignalEvent.InputSourceChanged(InputLevel.L1, InputKind.HDMI)),
            at(1_000, SignalEvent.CallReceived(p1)),
            at(2_000, SignalEvent.TtsStart(p1, 70)),
            at(2_900, SignalEvent.TtsDone(p1)),
            end(3_000),
            set(3, 4_000),
            at(5_000, SignalEvent.CallReceived(p2)),
        )
        val sec = section(ResultTable.render(alias, recs), 3)
        val col = header(sec).indexOf("입력 신호(수신 직전)")
        assertTrue(col > 0)
        val rows = callRows(sec)
        assertEquals("L1/hdmi", rows[0][col])
        assertEquals("+1000ms (70ms)", rows[0][4])
        assertEquals("-", rows[1][col]) // 두 번째 구간에는 입력 기록이 없다
    }

    @Test
    fun condition4ShowsBootStartAndFirstPollAndBootToReceive() {
        val recs = listOf(
            set(4, 0),
            at(100, SignalEvent.BootReceived),
            at(300, SignalEvent.ServiceStart),
            at(2_100, SignalEvent.PollFail(kr.chilpari.board.signal.ErrorCode.NETWORK, 3_000)),
            at(7_100, SignalEvent.PollOk(300)),
            at(9_000, SignalEvent.CallReceived(p1)),
            at(9_500, SignalEvent.DisplayAttached),
        )
        val sec = section(ResultTable.render(alias, recs), 4)
        assertTrue(sec, sec.contains("| 22:13:20.100 | 예 +200ms | +7000ms |"))
        val row = callRows(sec)[0]
        assertEquals("+8900ms", row[header(sec).indexOf("부팅→수신")])
        assertEquals("+500ms", row[3])
    }

    @Test
    fun condition4WithoutBootRecordShowsDashesAndNotAClaim() {
        val sec = section(ResultTable.render(alias, listOf(set(4, 0), at(5_000, SignalEvent.PollOk(100)))), 4)
        assertTrue(sec, sec.contains("| - | - | - |"))
        val withBootNoService = section(ResultTable.render(alias, listOf(set(4, 0), at(100, SignalEvent.BootReceived))), 4)
        assertTrue(withBootNoService, withBootNoService.contains("| 22:13:20.100 | 기록 없음 | - |"))
    }

    @Test
    fun condition5ShowsOutageRecoveryAndCallsAfterRecovery() {
        val recs = listOf(
            set(5, 0),
            at(500, SignalEvent.CallReceived(p3)), // 끊기기 전에 받은 호출
            at(1_000, SignalEvent.NetLost),
            at(31_000, SignalEvent.NetAvailable),
            at(33_000, SignalEvent.PollOk(200)),
            at(36_000, SignalEvent.CallReceived(p1)),
            at(36_400, SignalEvent.DisplayAttached),
        )
        val sec = section(ResultTable.render(alias, recs), 5)
        assertTrue(sec, sec.contains("| 22:13:21.000 | 22:13:51.000 | 30000ms | +2000ms | +5000ms |"))
        val col = header(sec).indexOf("복구→수신")
        val rows = callRows(sec)
        assertEquals("-", rows[0][col]) // 복구 전에 받은 호출
        assertEquals("+5000ms", rows[1][col])
        assertEquals("+400ms", rows[1][3])
    }

    @Test
    fun condition5OutageWithoutRecoveryShowsDashes() {
        val sec = section(ResultTable.render(alias, listOf(set(5, 0), at(1_000, SignalEvent.NetLost))), 5)
        assertTrue(sec, sec.contains("| 22:13:21.000 | - | - | - | - |"))
        val none = section(ResultTable.render(alias, listOf(set(5, 0), at(1_000, SignalEvent.PollOk(10)))), 5)
        assertTrue(none, none.contains("| - | - | - | - | - |"))
    }

    @Test
    fun aConditionNeverStartedHasBlankSpecificTablesNotDashes() {
        val out = ResultTable.render(alias, cond1)
        assertTrue(section(out, 4).contains("|  |  |  |"))
        assertTrue(section(out, 5).contains("|  |  |  |  |  |"))
        assertFalse(section(out, 4).contains("| - | - | - |"))
    }

    @Test
    fun segmentsOfTheSameConditionAreMergedInTimeOrder() {
        val recs = listOf(
            set(1, 0), at(1_000, SignalEvent.CallReceived(p1)), end(2_000),
            set(2, 3_000), at(4_000, SignalEvent.CallReceived(p3)), end(5_000),
            set(1, 6_000), at(7_000, SignalEvent.CallReceived(p2)), end(8_000),
        )
        val out = ResultTable.render(alias, recs)
        assertEquals(listOf("11111111", "22222222", "").map { it }, callRows(section(out, 1)).map { it[1] })
        assertEquals("33333333", callRows(section(out, 2))[0][1])
    }

    @Test
    fun moreThanThreeCallsAreAllShownAndRecordsOutsideConditionsAreCountedNotTabled() {
        val ids = (4..8).map { CallIdPrefix.of(it.toString().repeat(8) + "0".repeat(24))!! }
        val recs = listOf(at(-500, SignalEvent.ServiceStart), set(1, 0)) +
            ids.mapIndexed { i, p -> at(1_000L * (i + 1), SignalEvent.CallReceived(p)) } +
            listOf(end(10_000), at(11_000, SignalEvent.CallReceived(p3)))
        val out = ResultTable.render(alias, recs)
        assertEquals(5, callRows(section(out, 1)).size)
        assertTrue(out, out.contains("조건이 정해지지 않은 구간의 기록 2건은 표에 넣지 않았다"))
        assertFalse("조건 밖의 호출은 표에 없다", out.contains("33333333"))
    }

    @Test
    fun noRecordsGivesTheBlankTemplateWithThreeEmptyTrialRowsPerCondition() {
        val out = ResultTable.template()
        assertEquals(out, ResultTable.render(null, emptyList()))
        for (c in Condition.entries) {
            val sec = section(out, c.number)
            assertTrue(sec.contains(c.title))
            val rows = callRows(sec)
            assertEquals(3, rows.size)
            for (r in rows.indices) assertTrue(rows[r].drop(1).all { it.isEmpty() })
            for (step in c.steps) assertTrue(sec.contains(step))
        }
        assertFalse("템플릿에 조건 밖 기록 문구가 없다", out.contains("조건이 정해지지 않은"))
    }

    @Test
    fun aliasIsPrintedAsGivenAndAPlaceholderWhenAbsent() {
        assertTrue(ResultTable.render(BoardAlias.of("A11 보드"), emptyList()).contains("- 기기: A11 보드\n"))
        assertTrue(ResultTable.render(null, emptyList()).contains("- 기기: (A11 보드, A13 보드처럼 별칭만 적는다)"))
    }

    @Test
    fun unorderedRecordsAreSortedByTime() {
        val shuffled = cond1.reversed()
        assertEquals(ResultTable.render(alias, cond1), ResultTable.render(alias, shuffled))
    }

    @Test
    fun theCheckedInTemplateMatchesTheGeneratedOne() {
        val f = File("../../docs/poc2-results.md")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        assertEquals("docs/poc2-results.md가 ResultTable.template()과 다르다(템플릿을 다시 만든다)", ResultTable.template(), f.readText())
    }
}
