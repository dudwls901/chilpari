package kr.chilpari.board.host

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardPageTest {
    @Test
    fun urlTable() {
        data class Case(val title: String, val server: String, val cleartext: Boolean, val expected: String?)
        listOf(
            Case("https에 page 붙임", "https://example.invalid/exec", false, "https://example.invalid/exec?page=board"),
            Case("이미 질의가 있으면 &", "https://example.invalid/exec?a=1", false, "https://example.invalid/exec?a=1&page=board"),
            Case("쪽지는 버림", "https://example.invalid/exec#x", false, "https://example.invalid/exec?page=board"),
            Case("평문 http 거절", "http://example.invalid/exec", false, null),
            Case("로컬 평문은 debug 허용 때만", "http://10.0.2.2:8080/exec", true, "http://10.0.2.2:8080/exec?page=board"),
            Case("로컬 평문 거절", "http://10.0.2.2:8080/exec", false, null),
            Case("file 거절", "file:///sdcard/x", true, null),
            Case("사용자정보 거절", "https://u:p@example.invalid/exec", false, null),
            Case("깨진 주소", "not a url", false, null),
        ).forEach { c -> assertEquals(c.title, c.expected, BoardPage.urlFor(c.server, c.cleartext)) }
    }

    @Test
    fun navigationTable() {
        val policy = NavigationPolicy("https://script.google.com/macros/s/x/exec?page=board", false)
        data class Case(val title: String, val target: String, val allowed: Boolean)
        listOf(
            Case("같은 주소", "https://script.google.com/macros/s/x/exec?page=board", true),
            Case("구글 웹앱 계열 리다이렉트", "https://n-abc-0lu-script.googleusercontent.com/userCodeAppPanel", true),
            Case("다른 사이트", "https://other.example/", false),
            Case("평문 http", "http://script.google.com/x", false),
            Case("file", "file:///data/x", false),
            Case("javascript 스킴", "javascript:alert(1)", false),
            Case("intent 스킴", "intent://x#Intent;end", false),
            Case("about:blank", "about:blank", true),
            Case("비표준 포트의 구글 계열", "https://x.googleusercontent.com:8443/", false),
        ).forEach { c -> assertEquals(c.title, c.allowed, policy.allows(c.target)) }
    }

    @Test
    fun brokenOriginAllowsNothing() {
        assertFalse(NavigationPolicy("::", false).allows("https://script.google.com/"))
    }

    @Test
    fun retryBacksOffAndResets() {
        val s = FakeScheduler()
        var reloads = 0
        val retry = LoadRetry(s) { reloads += 1 }
        listOf(3_000L, 6_000L, 12_000L, 24_000L, 30_000L, 30_000L).forEachIndexed { i, wait ->
            retry.onLoadFailed()
            s.advance(wait - 1)
            assertEquals("$i 번째는 아직", i, reloads)
            s.advance(1)
            assertEquals("$i 번째 재시도", i + 1, reloads)
        }
        retry.onLoaded()
        retry.onLoadFailed()
        s.advance(3_000)
        assertEquals(7, reloads)
    }

    @Test
    fun loadedCancelsPendingRetry() {
        val s = FakeScheduler()
        var reloads = 0
        val retry = LoadRetry(s) { reloads += 1 }
        retry.onLoadFailed()
        retry.onLoaded()
        s.advance(60_000)
        assertEquals(0, reloads)
    }

    // ---- 글루 소스의 보안 설정(Robolectric 없이 소스 글자로 확인) ----

    private val glue = listOf("src/main/kotlin/kr/chilpari/board/host/OverlayWebViewHost.kt", "app/src/main/kotlin/kr/chilpari/board/host/OverlayWebViewHost.kt")
        .map { File(it) }.first { it.isFile }.readText()

    @Test
    fun glueLocksWebViewDown() {
        assertTrue(glue.contains("allowFileAccess = false"))
        assertTrue(glue.contains("allowContentAccess = false"))
        assertTrue(glue.contains("MIXED_CONTENT_NEVER_ALLOW"))
        assertTrue(glue.contains("shouldOverrideUrlLoading"))
        assertTrue(glue.contains("shouldInterceptRequest"))
        assertTrue(glue.contains("onRenderProcessGone"))
        assertEquals("다리는 한 곳에서 한 이름으로만", 1, Regex("addJavascriptInterface").findAll(glue).count())
        assertTrue(glue.contains("BoardBridge.NAME"))
        assertNull(Regex("setAllowUniversalAccess|allowFileAccess = true").find(glue))
    }
}
