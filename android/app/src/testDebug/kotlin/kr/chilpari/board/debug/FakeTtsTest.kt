package kr.chilpari.board.debug

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 가짜 TTS 엔진(#69): 세는 규칙과, debug 빌드에서만 닿고 문장을 남기지 않는다는 것을 글자로 지킨다. */
class FakeTtsTest {
    @Test
    fun counterCountsEachCallAndReportsOnlyNumberAndLength() {
        val c = FakeTtsCounter()
        assertEquals(0, c.count())
        assertEquals("speak n=1 len=12", c.record(12))
        assertEquals("speak n=2 len=0", c.record(0))
        assertEquals(2, c.count())
    }

    @Test
    fun supportsKoreanOnly() {
        assertTrue(FakeTts.supports("kor"))
        assertTrue(FakeTts.supports("ko"))
        assertFalse(FakeTts.supports("eng"))
        assertFalse(FakeTts.supports(null))
    }

    @Test
    fun serviceIsDeclaredOnlyInTheDebugManifest() {
        assertFalse(File("src/main/AndroidManifest.xml").readText().contains("FakeTts"))
        assertTrue(File("src/debug/AndroidManifest.xml").readText().contains("kr.chilpari.board.debug.FakeTtsService"))
        assertFalse(File("src/main/kotlin/kr/chilpari/board/debug").exists())
        val hits = File("src/main").walkTopDown().filter { it.isFile && it.extension in setOf("kt", "xml") }
            .filter { it.readText().contains("FakeTts") }.toList()
        assertTrue(hits.map { it.name }.toString(), hits.isEmpty())
    }

    @Test
    fun serviceNeverLogsOrKeepsTheSentence() {
        val src = File("src/debug/kotlin/kr/chilpari/board/debug/FakeTtsService.kt").readText()
        // 로그에 넘기는 값은 counter.record(길이)의 결과뿐이다. 요청의 글자(charSequenceText)는 길이만 읽는다.
        assertEquals(1, Regex("""Log\.\w\(""").findAll(src).count())
        assertTrue(src.contains("Log.i(FakeTts.TAG, FakeTts.counter.record(request.charSequenceText?.length ?: 0))"))
        assertEquals(1, Regex("""charSequenceText""").findAll(src).count() - 0)
        assertFalse(src.contains("File("))
        assertFalse(src.contains("SharedPreferences"))
    }
}
