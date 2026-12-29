package kr.chilpari.board.host

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 구글 안내 줄 닫기(BannerDismiss.kt). 스크립트 글은 tools/fixtures/banner-dismiss.js와 같아야 하고,
 * 그 글을 Node 시험(tools/banner-dismiss.test.mjs)이 가짜 DOM 여러 모양에서 돌려 예외가 밖으로 나오지 않는지 본다.
 */
class BannerDismissTest {
    private val board = "https://script.google.com/macros/s/AKfyTEST_pseudo/exec?page=board"

    @Test
    fun selectorsOnlyTargetTheBannerCloseControl() {
        assertEquals(
            listOf(
                "#warning .warning-banner-close-icon",
                ".warning-banner-bar .warning-banner-close-icon",
                "#warning [role=\"button\"][aria-label]",
                ".warning-banner-bar [role=\"button\"]",
            ),
            BannerDismiss.SELECTORS,
        )
        // 모두 안내 줄 안으로 범위를 좁힌다(다른 구글 화면을 고르지 않는다)
        for (s in BannerDismiss.SELECTORS) assertTrue(s, s.startsWith("#warning ") || s.startsWith(".warning-banner-bar "))
    }

    @Test
    fun scriptIsWrappedAndNeverThrows() {
        val js = BannerDismiss.script()
        assertTrue(js.startsWith("(function(){try{"))
        assertTrue(js.endsWith("}catch(e){return 'error';}})()"))
        for (s in BannerDismiss.SELECTORS) assertTrue(s, js.contains("'" + s + "'"))
        assertTrue(js.contains("warning-banner-bar-hidden"))
        // 누르기만 한다: 스타일·요소를 바꾸거나 지우지 않는다
        for (bad in listOf(".style", "remove(", "innerHTML", "display", "visibility", "setAttribute", "classList.add")) {
            assertFalse(bad, js.contains(bad))
        }
    }

    @Test
    fun scriptMatchesSharedFixture() {
        val f = listOf(File("../../tools/fixtures/banner-dismiss.js"), File("../tools/fixtures/banner-dismiss.js"), File("tools/fixtures/banner-dismiss.js")).first { it.isFile }
        assertEquals(f.readText().trim(), BannerDismiss.script())
    }

    /** 표: evaluateJavascript 결과 → 로그 코드, 멈출지. */
    @Test
    fun outcomeTable() {
        data class Case(val raw: String?, val code: String, val done: Boolean)
        for (c in listOf(
            Case("\"clicked:0\"", "clicked:0", true),
            Case("\"clicked:3\"", "clicked:3", true),
            Case("\"hidden\"", "hidden", true),
            Case("\"missing\"", "missing", false),
            Case("\"error\"", "error", false),
            Case("null", "other", false),
            Case(null, "none", false),
            Case("\"clicked:x\"", "other", false),
            Case("\"<script>\"", "other", false),
        )) {
            assertEquals("${c.raw}", c.code, BannerDismiss.outcome(c.raw))
            assertEquals("${c.raw}", c.done, BannerDismiss.done(BannerDismiss.outcome(c.raw)))
        }
    }

    /** 표: 다 읽은 주 화면 주소 → 닫기를 시도하는가. 연결된 학교 서버의 보드 화면만. */
    @Test
    fun appliesOnlyToTheConfiguredBoardPage() {
        for ((url, expect) in listOf(
            board to true,
            "https://script.google.com/macros/s/AKfyTEST_pseudo/exec?page=board&x=1" to true,
            "https://script.google.com/macros/s/AKfyTEST_pseudo/exec?x=1&page=board" to true,
            "https://script.google.com/macros/s/AKfyTEST_pseudo/exec?page=teacher" to false,
            "https://script.google.com/macros/s/AKfyTEST_pseudo/exec" to false,
            "https://script.google.com/macros/s/AKfyOTHER/exec?page=board" to false,
            "https://script.googleusercontent.com/macros/s/AKfyTEST_pseudo/exec?page=board" to false,
            "https://accounts.google.com/ServiceLogin?page=board" to false,
            "http://script.google.com/macros/s/AKfyTEST_pseudo/exec?page=board" to false,
            "https://u@script.google.com/macros/s/AKfyTEST_pseudo/exec?page=board" to false,
            "about:blank" to false,
            "" to false,
            null to false,
        )) {
            assertEquals("$url", expect, BannerDismiss.appliesTo(url, board))
        }
        // 로컬 가짜 서버(시험)는 대상이 아니다
        assertFalse(BannerDismiss.appliesTo("http://127.0.0.1:8080/exec?page=board", "http://127.0.0.1:8080/exec?page=board"))
    }

    @Test
    fun attemptsAreIncreasingAndBounded() {
        val a = BannerDismiss.ATTEMPTS_MS
        assertEquals(0L, a.first())
        assertTrue(a.zipWithNext().all { (x, y) -> y > x })
        assertTrue(a.last() <= 15_000L)
    }
}
