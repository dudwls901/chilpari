package kr.chilpari.board.voicecheck

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceCheckReportTest {
    private fun row(case: String, status: RowStatus, phase: NetPhase, voice: String = "ko-kr-local", lat: Long? = 120, dur: Long? = 900) =
        CheckRow("pkg.test", voice, case, 1, status, lat, dur, phase)

    private val inv = VoiceInventory(
        "pkg.test",
        listOf(EngineSnapshot("pkg.test", true, listOf(vd("ko-kr-local", q = Grade.HIGH, l = Grade.VERY_LOW), vd("ko-net", net = true)))),
    )

    @Test
    fun inventoryTableHasRequiredColumnsAndValues() {
        val text = VoiceCheckReport.render(inv, emptyList())
        for (h in listOf("엔진 패키지", "네트워크 필요", "품질", "지연", "로캘")) assertTrue(h, text.contains(h))
        assertTrue(text.contains("| pkg.test | Y | Y | 2 | ko-kr-local | ko-KR | N | Y | high | very_low | Y |"))
        assertTrue(text.contains("| pkg.test | Y | Y | 2 | ko-net | ko-KR | Y | Y | normal | low | N |"))
    }

    @Test
    fun resultTableShowsLatencyDurationAndPhase() {
        val text = VoiceCheckReport.render(inv, listOf(row("heavy-1", RowStatus.OK, NetPhase.ONLINE)))
        assertTrue(text.contains("| pkg.test | ko-kr-local | heavy-1 | 1 | ok | 120 | 900 | online |"))
    }

    @Test
    fun missingValuesAreDashes() {
        val text = VoiceCheckReport.render(null, listOf(row("heavy-1", RowStatus.TIMEOUT, NetPhase.OFFLINE, lat = null, dur = null)))
        assertTrue(text.contains("| timeout | - | - | offline |"))
    }

    @Test
    fun noInventoryMeansNoInventorySection() {
        assertFalse(VoiceCheckReport.render(null, emptyList()).contains("엔진 패키지"))
    }

    @Test
    fun offlineComparisonVerdicts() {
        val rows = listOf(
            row("a", RowStatus.OK, NetPhase.ONLINE), row("a", RowStatus.OK, NetPhase.OFFLINE),
            row("b", RowStatus.OK, NetPhase.ONLINE), row("b", RowStatus.ERROR, NetPhase.OFFLINE),
            row("c", RowStatus.OK, NetPhase.ONLINE),
            row("d", RowStatus.OK, NetPhase.MIXED),
            row("e", RowStatus.OK, NetPhase.OFFLINE), row("e", RowStatus.TIMEOUT, NetPhase.OFFLINE),
        )
        val by = OfflineComparison.compare(rows).associateBy { it.caseId }
        assertEquals(OfflineVerdict.OFFLINE_OK, by.getValue("a").verdict)
        assertEquals(true, by.getValue("a").onlineOk)
        assertEquals(OfflineVerdict.OFFLINE_FAIL, by.getValue("b").verdict)
        assertEquals(OfflineVerdict.NOT_TESTED, by.getValue("c").verdict)
        assertEquals(OfflineVerdict.NOT_TESTED, by.getValue("d").verdict) // mixed는 끈 상태로 세지 않는다
        assertEquals(null, by.getValue("d").onlineOk)
        assertEquals(OfflineVerdict.OFFLINE_FAIL, by.getValue("e").verdict)
    }

    @Test
    fun offlineVerdictAppearsInReport() {
        val text = VoiceCheckReport.render(null, listOf(row("a", RowStatus.OK, NetPhase.ONLINE), row("a", RowStatus.ERROR, NetPhase.OFFLINE)))
        assertTrue(text.contains("| pkg.test | ko-kr-local | a | ok | offline_fail |"))
    }

    @Test
    fun guideTellsToTurnNetworkOffAndRepeat() {
        val g = OfflineGuide.lines.joinToString("\n")
        assertTrue(g.contains("끈다"))
        assertTrue(g.contains("다시 실행"))
        assertTrue(g.contains("offline"))
    }

    @Test
    fun oddValuesAreReplacedNotCopiedIntoTheReport() {
        val dirty = VoiceInventory(
            "숲현혁 학생",
            listOf(EngineSnapshot("숲현혁 학생, 과학실로", true, listOf(vd("숲현혁|꽃윤찬", lang = "한국", country = "서울")))),
        )
        val text = VoiceCheckReport.render(dirty, listOf(row("숲현혁 학생", RowStatus.OK, NetPhase.ONLINE, voice = "꽃윤찬 학생")))
        for (w in listOf("숲현혁", "꽃윤찬", "과학실")) assertFalse(w, text.contains(w))
        assertTrue(text.contains("invalid_package"))
    }

    @Test
    fun fullRunReportNeverHasASentenceOrName() {
        val rows = CheckSentences.all().map { row(it.id, RowStatus.OK, NetPhase.ONLINE) }
        val text = VoiceCheckReport.render(inv, rows)
        for (c in CheckSentences.all()) assertFalse(text.contains(c.text))
        val fx = kr.chilpari.board.logic.ContractFixtures.cases(kr.chilpari.board.logic.ContractFixtures.load("voice-check-sentences"), "cases")
        for (c in fx) {
            val n = c["name"] as String
            if (n.isNotEmpty()) assertFalse(n, text.contains(n))
        }
        // 문장 번호는 자리표시일 뿐이다
        assertTrue(text.contains("heavy-1"))
    }

    @Test
    fun reportAndRunnerSourcesHaveNoNetworkLogOrStorage() {
        val dir = File("src/main/kotlin/kr/chilpari/board/voicecheck")
        val files = dir.listFiles { f -> f.extension == "kt" }!!
        assertTrue(files.size >= 5)
        val banned = listOf(
            "java.net", "HttpURLConnection", "okhttp", "Socket", "android.util.Log", "Log.", "BoardLog", "println(", "printStackTrace",
            "SharedPreferences", "openFileOutput", "FileWriter", "FileOutputStream", "writeText", "getExternalFilesDir", "ClipboardManager",
        )
        for (f in files) for (b in banned) assertFalse("${f.name}에 $b", f.readText().contains(b))
    }
}
