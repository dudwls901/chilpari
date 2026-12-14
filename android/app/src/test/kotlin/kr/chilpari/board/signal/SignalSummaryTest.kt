package kr.chilpari.board.signal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalSummaryTest {
    private val base = 1_700_000_000_000L
    private val p1 = CallIdPrefix.of("11111111" + "0".repeat(24))!!
    private val p2 = CallIdPrefix.of("22222222" + "0".repeat(24))!!

    private fun at(ms: Long, e: SignalEvent) = SignalRecord(base + ms, e)

    @Test
    fun emptyRecordsSayNoRecords() {
        assertTrue(SignalSummary.render(emptyList()).contains("기록이 없다"))
    }

    @Test
    fun summarisesPerCondition() {
        val recs = listOf(
            at(0, SignalEvent.ConditionSet.of(4)!!),
            at(100, SignalEvent.BootReceived),
            at(100, SignalEvent.ServiceStart),
            at(7_100, SignalEvent.PollOk(300)),
            at(10_100, SignalEvent.PollOk(500)),
            at(13_000, SignalEvent.PollFail(ErrorCode.NETWORK, 3000)),
            at(20_000, SignalEvent.ConditionSet.of(5)!!),
            at(20_100, SignalEvent.NetLost),
            at(30_100, SignalEvent.NetAvailable),
            at(31_000, SignalEvent.CallReceived(p1)),
            at(31_200, SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.OK)),
            at(31_500, SignalEvent.DisplayAttached),
            at(31_800, SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.OK)),
            at(31_900, SignalEvent.TtsStart(p1, 80)),
            at(33_000, SignalEvent.TtsDone(p1)),
            at(40_000, SignalEvent.CallReceived(p2)),
            at(40_300, SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.RETRY)),
            at(41_000, SignalEvent.TtsStart(p2, 90)),
            at(41_500, SignalEvent.TtsError(p2)),
            at(50_000, SignalEvent.ClockSkew(-1800)),
        )
        val out = SignalSummary.render(recs)
        assertTrue(out, out.contains("## 조건 4"))
        assertTrue(out.contains("## 조건 5"))
        assertTrue("부팅 ~ 첫 폴링", out.contains("| 부팅 ~ 첫 폴링 성공 | 7000ms |"))
        assertTrue(out.contains("| 폴링 성공/실패 | 2 / 1 |"))
        assertTrue(out.contains("| 폴링 걸린 시간(성공) 중앙/최대 | 500ms / 500ms |"))
        assertTrue(out.contains("network 1"))
        assertTrue(out.contains("| 네트워크 연결/끊김 | 1 / 1 |"))
        assertTrue(out.contains("-1800ms"))
        // 호출 표
        val row1 = out.lines().first { it.startsWith("| 11111111") }
        assertTrue(row1, row1.contains("+500ms") && row1.contains("ok +200ms") && row1.contains("ok +800ms") && row1.contains("+900ms (80ms)") && row1.contains("끝 +2000ms"))
        val row2 = out.lines().first { it.startsWith("| 22222222") }
        assertTrue(row2, row2.contains("retry +300ms") && row2.contains("오류 +1500ms"))
        assertTrue("일어나지 않은 단계는 -", row2.split('|')[3].trim() == "-" && row2.split('|')[5].trim() == "-")
    }

    @Test
    fun recordsBeforeAnyConditionAreUnassigned() {
        val out = SignalSummary.render(listOf(at(0, SignalEvent.ServiceStart)))
        assertTrue(out.contains("## 조건 미지정"))
        assertTrue(out.contains("앞 앱: 기록 없음"))
    }

    @Test
    fun foregroundAndInputSourceAppearAsTimelines() {
        val out = SignalSummary.render(
            listOf(
                at(0, SignalEvent.ForegroundPkgChanged(PackageName.of("com.example.other")!!)),
                at(1000, SignalEvent.InputSourceChanged(InputLevel.L2, InputKind.HDMI)),
            ),
        )
        assertTrue(out.contains("앞 앱: ") && out.contains("com.example.other"))
        assertTrue(out.contains("입력 소스: ") && out.contains("L2/hdmi"))
    }

    @Test
    fun outputIsBoundedEvenForHugeInput() {
        val recs = (0 until 3000).flatMap { i ->
            val c = CallIdPrefix.of("%08x".format(i) + "0".repeat(24))!!
            listOf(at(i * 1000L, SignalEvent.CallReceived(c)), at(i * 1000L + 5, SignalEvent.NetLost), at(i * 1000L + 9, SignalEvent.NetAvailable))
        }
        val out = SignalSummary.render(recs)
        assertTrue("${out.length}자", out.length <= SignalSummary.MAX_CHARS)
        assertTrue(out.contains("생략"))
        assertEquals(20, out.lines().count { it.startsWith("| 0000") })
    }

    @Test
    fun manyConditionSectionsStillStayUnderTheCharacterCap() {
        val recs = (0 until 400).flatMap { i ->
            listOf(at(i * 100L, SignalEvent.ConditionSet.of(1 + i % 5)!!), at(i * 100L + 1, SignalEvent.ServiceStart))
        }
        val out = SignalSummary.render(recs)
        assertTrue("${out.length}자", out.length <= SignalSummary.MAX_CHARS)
        assertTrue(out.trimEnd().endsWith("...(잘림)"))
    }

    @Test
    fun summaryIsDeterministicAndOrderIndependent() {
        val a = listOf(at(5, SignalEvent.ServiceStop), at(1, SignalEvent.ServiceStart))
        assertEquals(SignalSummary.render(a), SignalSummary.render(a.reversed()))
        assertFalse(SignalSummary.render(a).contains("Exception"))
    }
}
