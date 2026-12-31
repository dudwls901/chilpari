package kr.chilpari.board.bridge

import kr.chilpari.board.settings.ScreenSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 시험 화면 스냅숏 다리(saveExamSnapshot, 시험 화면 2판). 가명 데이터만 쓴다. */
class ExamSnapshotBridgeTest {
    private val name = "별하늘"
    private fun snap(grade: Any = 2, klass: Any = 5, v: Any = 1, days: String = """[{"ymd":"20261231","items":[]}]""") =
        """{"v":$v,"grade":$grade,"class":$klass,"ymd":"20261231","exam":{"grade":2,"title":"기말","rules":[],"footer":"","days":$days},"att":{"grade":2,"class":5,"ymd":"20261231","enrolled":28,"missing":[],"absent":[{"number":3,"name":"$name","reason":"질병"}]},"theme":{"lay":"a","mode":"dark"},"savedAt":1}"""

    @Test
    fun judgeTable() {
        val screen = ScreenSettings(2, 5, 0)
        data class Row(val label: String, val text: String?, val screen: ScreenSettings?, val want: ExamSnapshotRules.Verdict)
        val rows = listOf(
            Row("이 칠판 것", snap(), screen, ExamSnapshotRules.Verdict.STORE),
            Row("빈 글자는 지우기", "", screen, ExamSnapshotRules.Verdict.CLEAR),
            Row("빈 글자는 설정이 없어도 지우기", "", null, ExamSnapshotRules.Verdict.CLEAR),
            Row("null", null, screen, ExamSnapshotRules.Verdict.REJECT),
            Row("설정 없음", snap(), null, ExamSnapshotRules.Verdict.REJECT),
            Row("다른 반", snap(klass = 6), screen, ExamSnapshotRules.Verdict.REJECT),
            Row("다른 학년", snap(grade = 1), screen, ExamSnapshotRules.Verdict.REJECT),
            Row("판 다름", snap(v = 2), screen, ExamSnapshotRules.Verdict.REJECT),
            Row("학년이 글자", snap(grade = "\"2\""), screen, ExamSnapshotRules.Verdict.REJECT),
            Row("JSON 아님", "별하늘", screen, ExamSnapshotRules.Verdict.REJECT),
            Row("배열", "[1]", screen, ExamSnapshotRules.Verdict.REJECT),
            Row("깨짐", "{\"v\":1,", screen, ExamSnapshotRules.Verdict.REJECT),
            Row("exam 없음", """{"v":1,"grade":2,"class":5}""", screen, ExamSnapshotRules.Verdict.REJECT),
            Row("너무 김", snap().dropLast(1) + ",\"pad\":\"" + "x".repeat(ExamSnapshotRules.MAX_CHARS) + "\"}", screen, ExamSnapshotRules.Verdict.REJECT),
        )
        for (r in rows) assertEquals(r.label, r.want, ExamSnapshotRules.judge(r.text, r.screen))
    }

    @Test
    fun bridgeStoresClearsAndNeverLogsContent() {
        val t = BridgeRig()
        t.bridge.saveExamSnapshot(snap())
        t.bridge.saveExamSnapshot("")
        t.bridge.saveExamSnapshot(snap(klass = 6))
        t.bridge.saveExamSnapshot(null)
        assertEquals(listOf(snap(), null), t.snapshots)
        assertEquals(2, t.logs.count { it == "bridge fn=saveExamSnapshot error=bad_arg" })
        assertFalse(t.logs.any { it.contains(name) || it.contains("질병") })
    }

    @Test
    fun portFailureStaysInsideTheApp() {
        val t = BridgeRig()
        val core = BridgeCore(FakePollerPort(), ControlledGate(), FakeSpeech(), FakeHost(), { AppInfo() }, { ScreenSettings(2, 5, 0) }, { t.logs.add(it) }, { null }, { throw IllegalStateException(name) })
        core.saveExamSnapshot(snap()) // 예외가 화면으로 가지 않는다
        assertFalse(t.logs.any { it.contains(name) })
    }

    @Test
    fun usableTable() {
        data class Row(val label: String, val text: String?, val grade: Long?, val klass: Long?, val today: String, val want: Boolean)
        val two = """[{"ymd":"20261231","items":[]},{"ymd":"20270104","items":[]}]"""
        val rows = listOf(
            Row("오늘 시험 날", snap(), 2, 5, "20261231", true),
            Row("다음 시험 날이 남음", snap(days = two), 2, 5, "20270102", true),
            Row("시험이 끝남", snap(days = two), 2, 5, "20270105", false),
            Row("다른 반", snap(), 2, 6, "20261231", false),
            Row("설정 없음", snap(), null, null, "20261231", false),
            Row("없음", null, 2, 5, "20261231", false),
            Row("빈 글자", "", 2, 5, "20261231", false),
            Row("깨짐", "{", 2, 5, "20261231", false),
            Row("날짜 모양이 이상함", snap(days = """[{"ymd":"2027","items":[]}]"""), 2, 5, "20261231", false),
        )
        for (r in rows) assertEquals(r.label, r.want, ExamSnapshotRules.usable(r.text, r.grade, r.klass, r.today))
        assertTrue(ExamSnapshotRules.MAX_CHARS == 16_000)
    }
}
