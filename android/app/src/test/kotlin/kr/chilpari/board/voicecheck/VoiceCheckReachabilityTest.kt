package kr.chilpari.board.voicecheck

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 음성 점검 도구가 debug 빌드에서만 닿고(main 매니페스트·소스에 입구 없음) 학생 정보 경로가 없는지 글자로 지킨다. */
class VoiceCheckReachabilityTest {
    private fun src(p: String) = File("src/$p")

    @Test
    fun activityIsDeclaredOnlyInTheDebugManifest() {
        assertFalse(src("main/AndroidManifest.xml").readText().contains("VoiceCheck"))
        val debug = src("debug/AndroidManifest.xml").readText()
        assertTrue(debug.contains("kr.chilpari.board.debug.VoiceCheckActivity"))
        assertTrue(src("debug/kotlin/kr/chilpari/board/debug/VoiceCheckActivity.kt").isFile)
        assertFalse(File("src/main/kotlin/kr/chilpari/board/debug").exists())
    }

    @Test
    fun mainManifestStillHasOnlyTheLauncherExported() {
        val main = src("main/AndroidManifest.xml").readText()
        assertEquals(1, Regex("""android:exported="true"""").findAll(main).count())
    }

    @Test
    fun mainSourcesDoNotReferenceTheDebugActivity() {
        val hits = File("src/main").walkTopDown().filter { it.isFile && it.extension in setOf("kt", "xml") }
            .filter { it.readText().contains("VoiceCheckActivity") }.toList()
        assertTrue(hits.map { it.name }.toString(), hits.isEmpty())
    }

    @Test
    fun speechIsOnlyTheDeviceEngineThroughTheSelector() {
        val runner = src("main/kotlin/kr/chilpari/board/voicecheck/VoiceCheckRunner.kt").readText()
        assertTrue(runner.contains("VoiceSelector.pick"))
        // 음성 이름을 직접 정해 엔진에 넘기는 길(목록에서 아무거나)이 없다
        assertFalse(Regex("""engine\.speak\([^)]*voices""").containsMatchIn(runner))
    }

    @Test
    fun theActivityNeverShowsOrStoresSentences() {
        val act = src("debug/kotlin/kr/chilpari/board/debug/VoiceCheckActivity.kt").readText()
        for (b in listOf("it.text", "case.text", "c.text", "CheckCase")) assertFalse(b, act.contains(b))
        assertFalse(act.contains("Log."))
        assertTrue(act.contains("SignalHub.sink"))
    }
}
