package kr.chilpari.board.experiment

import java.io.File
import kr.chilpari.board.signal.CallIdPrefix
import kr.chilpari.board.signal.ErrorCode
import kr.chilpari.board.signal.InputKind
import kr.chilpari.board.signal.InputLevel
import kr.chilpari.board.signal.PackageName
import kr.chilpari.board.signal.Pseudo
import kr.chilpari.board.signal.ReportResult
import kr.chilpari.board.signal.ReportStage
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 결과 표에 학생 정보가 들어올 길이 없는지, 실험 화면이 release에서 어떻게 노출되는지 글자로 지킨다. */
class ExperimentGuardTest {
    private fun file(path: String): File {
        val f = File("src/$path")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        return f
    }

    private val experimentSources: List<File>
        get() = File("src/main/kotlin/kr/chilpari/board/experiment").listFiles { f -> f.extension == "kt" }!!.toList()

    @Test
    fun theTableOnlyTakesTheStrictAllowListInputs() {
        val src = file("main/kotlin/kr/chilpari/board/experiment/ResultTable.kt").readText()
        assertTrue(src.contains("fun render(alias: BoardAlias?, records: List<SignalRecord>): String"))
        assertTrue(src.contains("fun template(): String"))
        // 공개 함수에 문자열 인자를 받는 길이 없다
        val publicFuns = Regex("""^\s*fun (\w+)\(([^)]*)\)""", RegexOption.MULTILINE).findAll(src).toList()
        for (m in publicFuns) assertFalse("공개 함수 ${m.groupValues[1]}가 String을 받음", Regex(""":\s*String\b""").containsMatchIn(m.groupValues[2]))
    }

    @Test
    fun aTableMadeFromEveryKindOfEventHasNoPseudonymousOrSecretText() {
        val full = CallIdPrefix.of(Pseudo.FULL_ID)!!
        val recs = mutableListOf<SignalRecord>()
        var t = 1_700_000_000_000L
        fun add(e: SignalEvent) = recs.add(SignalRecord(t, e)).also { t += 100 }
        for (n in 1..5) {
            add(SignalEvent.ConditionSet.of(n)!!)
            add(SignalEvent.BootReceived)
            add(SignalEvent.ServiceStart)
            add(SignalEvent.NetLost)
            add(SignalEvent.NetAvailable)
            add(SignalEvent.PollOk(100))
            add(SignalEvent.PollFail(ErrorCode.fromServer("김철수 ${Pseudo.TOKEN} ${Pseudo.URL}"), 50))
            add(SignalEvent.ForegroundPkgChanged(PackageName.of("com.example.app")!!))
            add(SignalEvent.InputSourceChanged(InputLevel.L2, InputKind.HDMI))
            add(SignalEvent.CallReceived(full))
            add(SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.OK))
            add(SignalEvent.DisplayAttached)
            add(SignalEvent.TtsStart(full, 70))
            add(SignalEvent.TtsDone(full))
            add(SignalEvent.ClockSkew(1800))
            add(SignalEvent.ConditionCleared)
        }
        val out = ResultTable.render(BoardAlias.forSdk(33), recs)
        for (s in Pseudo.ALL) assertFalse("가명/비밀이 표에 있음: $s", out.contains(s))
        assertFalse("전체 호출 ID가 표에 있음", out.contains(Pseudo.ID_TAIL))
        assertFalse(out.contains("http"))
        assertFalse(out.contains("://"))
        assertTrue(out.contains("a1b2c3d4"))
    }

    @Test
    fun theExperimentPackageHasNoNetworkOrFreeFormLogging() {
        assertTrue(experimentSources.size >= 5)
        val banned = listOf("java.net", "HttpURLConnection", "okhttp", "Socket", "android.util.Log", "Log.i(", "Log.d(", "println(", "printStackTrace")
        for (f in experimentSources) {
            val text = f.readText()
            for (b in banned) assertFalse("${f.name}에 $b", text.contains(b))
        }
    }

    @Test
    fun theDeviceAliasNeverComesFromTheModelName() {
        val src = file("main/kotlin/kr/chilpari/board/experiment/ExperimentExport.kt").readText()
        assertFalse(src.contains("Build.MODEL"))
        assertFalse(src.contains("Build.DEVICE"))
        assertFalse(src.contains("Build.SERIAL"))
        assertFalse(src.contains("Build.PRODUCT"))
        assertFalse(src.contains("Build.MANUFACTURER"))
        assertTrue(src.contains("BoardAlias.forSdk(Build.VERSION.SDK_INT)"))
    }

    @Test
    fun theTableIsExportedOnlyThroughTheStrictLog() {
        val src = file("main/kotlin/kr/chilpari/board/experiment/ExperimentExport.kt").readText()
        assertTrue(src.contains("SignalHub.log(context).records()"))
    }

    // ---- 노출 범위 ----

    @Test
    fun experimentActivityIsInMainNotExportedAndHasNoIntentFilter() {
        val main = file("main/AndroidManifest.xml").readText()
        val at = main.indexOf("""android:name=".experiment.ExperimentActivity"""")
        assertTrue(at >= 0)
        val block = main.substring(main.lastIndexOf("<activity", at), main.indexOf("/>", at))
        assertTrue(block.contains("""android:exported="false""""))
        assertFalse(block.contains("intent-filter"))
        // main에서 노출된 구성요소는 여전히 시작 화면 하나뿐이다
        assertEquals(1, Regex("""android:exported="true"""").findAll(main).count())
        assertFalse("측정 화면을 부르는 방송 입구가 main에 있음", main.contains("SET_CONDITION"))
    }

    @Test
    fun onlyTheSettingsScreenOpensTheExperimentScreen() {
        val users = File("src/main").walkTopDown().filter { it.isFile && it.extension == "kt" }
            .filter { it.readText().contains("ExperimentActivity.intent") || it.readText().contains("ExperimentActivity::class") }
            .map { it.name }.toSet()
        assertEquals(setOf("SettingsActivity.kt", "ExperimentActivity.kt"), users)
    }

    @Test
    fun theDebugEntryStillExistsOnlyInDebugAndMainHasNoDebugPackage() {
        assertTrue(file("debug/AndroidManifest.xml").readText().contains("DebugSignalReceiver"))
        for (f in experimentSources) assertFalse(f.name, f.readText().contains("kr.chilpari.board.debug"))
    }
}
