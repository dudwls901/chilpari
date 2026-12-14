package kr.chilpari.board.signal

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 소스와 매니페스트를 글자로 훑어, 기록기가 서버로 나가거나 아무 글이나 로그에 쓰는 길이 생기지 않게 지킨다. */
class SignalSourceGuardTest {
    private fun src(path: String): File = File("src/$path")

    private val signalSources: List<File>
        get() = File("src/main/kotlin/kr/chilpari/board/signal").listFiles { f -> f.extension == "kt" }!!.toList()

    @Test
    fun theRecorderPackageHasNoNetworkAndNoFreeFormLogging() {
        assertTrue(signalSources.size >= 5)
        val banned = listOf("java.net", "HttpURLConnection", "okhttp", "Socket", "android.util.Log", "Log.i(", "Log.d(", "BoardLog", "println(", "printStackTrace")
        for (f in signalSources) {
            val text = f.readText()
            for (b in banned) assertFalse("${f.name}에 $b", text.contains(b))
        }
    }

    @Test
    fun noRecorderCodeStoresOrForwardsCallText() {
        // 호출 내용을 받는 포트(문장)를 쓰는 곳은 장식기 하나뿐이고, 거기서도 문장을 필드에 담지 않는다.
        val taps = File("src/main/kotlin/kr/chilpari/board/signal/SignalTaps.kt").readText()
        assertFalse("문장을 변수에 저장함", Regex("""(val|var)\s+\w*(text|name|place|message)\w*\s*[:=]""", RegexOption.IGNORE_CASE).containsMatchIn(taps))
    }

    @Test
    fun debugEntryExistsOnlyInTheDebugSourceSet() {
        val main = src("main/AndroidManifest.xml").readText()
        val debug = src("debug/AndroidManifest.xml").readText()
        assertFalse(main.contains("DebugSignalReceiver"))
        assertTrue(debug.contains("DebugSignalReceiver"))
        assertTrue(src("debug/kotlin/kr/chilpari/board/debug/DebugSignalReceiver.kt").isFile)
        assertFalse(File("src/main/kotlin/kr/chilpari/board/debug").exists())
    }

    @Test
    fun usageAccessIsDeclaredAndNothingIsExportedForTheRecorder() {
        val main = src("main/AndroidManifest.xml").readText()
        assertFalse("release에 사용 통계 권한이 있음", main.contains("PACKAGE_USAGE_STATS"))
        assertTrue(src("debug/AndroidManifest.xml").readText().contains("android.permission.PACKAGE_USAGE_STATS"))
        assertTrue(main.contains("android.permission.ACCESS_NETWORK_STATE"))
        assertFalse("기록기용 노출 구성요소가 main에 있음", Regex("""signal[^>]*exported="true"""", RegexOption.IGNORE_CASE).containsMatchIn(main))
    }

    @Test
    fun exportsAreDoneThroughTheStrictLogOnly() {
        val export = File("src/main/kotlin/kr/chilpari/board/signal/AndroidSignals.kt").readText()
        assertTrue("요약은 SignalLog.records()로만 만든다", export.contains("SignalSummary.render(SignalHub.log(context).records())"))
    }
}
