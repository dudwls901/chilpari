package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 오프라인 시험 화면 페이지에 스냅숏 끼우기(시험 화면 2판). */
class OfflineExamPageTest {
    @Test
    fun jsStringEscapesEverythingThatCouldBreakTheScript() {
        assertEquals("\"a\\\"b\\\\c\\n\"", OfflineExamPage.jsString("a\"b\\c\n"))
        val s = OfflineExamPage.jsString("</script><b>&\u2028\u2029\u0001")
        assertFalse(s.contains("<") || s.contains(">") || s.contains("&"))
        assertEquals("\"\\u003c/script\\u003e\\u003cb\\u003e\\u0026\\u2028\\u2029\\u0001\"", s)
        assertEquals("\"별하늘\"", OfflineExamPage.jsString("별하늘"))
    }

    @Test
    fun htmlReplacesTheSingleMarkOnly() {
        val page = "<script>var SNAPSHOT = ${OfflineExamPage.MARK};</script>"
        assertEquals("<script>var SNAPSHOT = \"{\\\"v\\\":1}\";</script>", OfflineExamPage.html(page, "{\"v\":1}"))
        assertNull("자리가 없으면", OfflineExamPage.html("<script></script>", "{}"))
        assertNull("자리가 둘이면", OfflineExamPage.html(OfflineExamPage.MARK + OfflineExamPage.MARK, "{}"))
    }

    @Test
    fun shippedAssetHasExactlyOneMarkAndNoNetwork() {
        val f = File("src/main/assets/" + OfflineExamPage.ASSET).takeIf { it.isFile }
            ?: File("app/src/main/assets/" + OfflineExamPage.ASSET)
        assertTrue("assets/offline-exam.html이 있다(node tools/build-offline-exam.mjs)", f.isFile)
        val page = f.readText()
        assertNotNull(OfflineExamPage.html(page, "{}"))
        assertTrue(page.contains("default-src 'none'"))
        assertFalse(page.contains("ChilpariBoardBridge"))
    }

    @Test
    fun ymdPads() {
        assertEquals("20270104", OfflineExamPage.ymd(2027, 1, 4))
    }
}
