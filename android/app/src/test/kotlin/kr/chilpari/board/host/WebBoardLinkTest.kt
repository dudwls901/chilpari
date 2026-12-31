package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** `웹으로 열기` 주소 만들기(2026-12-31). 모양은 core/handover-move.js의 boardForwardUrl·parseBoardFragment와 같아야 한다. */
class WebBoardLinkTest {
    private val token = "0a".repeat(32) // 가짜 토큰(소문자 16진수 64자)
    private val exec = "https://script.google.com/macros/s/EXAMPLE_ID/exec"

    @Test
    fun buildsTheSameShapeTheWebBoardReads() {
        assertEquals("$exec?page=board#t=$token&g=3&c=7", WebBoardLink.build(exec, token, 3, 7))
    }

    @Test
    fun tableOfRejectedInputs() {
        data class Row(val name: String, val url: String, val token: String, val grade: Long, val klass: Long)
        val rows = listOf(
            Row("http 서버", "http://script.google.com/macros/s/EXAMPLE_ID/exec", token, 1, 1),
            Row("대문자 토큰", exec, token.uppercase(), 1, 1),
            Row("짧은 토큰", exec, token.dropLast(1), 1, 1),
            Row("빈 토큰", exec, "", 1, 1),
            Row("학년 0", exec, token, 0, 1),
            Row("반 0", exec, token, 1, 0),
            Row("음수 반", exec, token, 1, -2),
            Row("주소 아님", "not a url", token, 1, 1),
        )
        for (r in rows) assertNull(r.name, WebBoardLink.build(r.url, r.token, r.grade, r.klass))
    }

    @Test
    fun dropsAnOldFragmentAndKeepsAnExistingQuery() {
        assertEquals("$exec?page=board#t=$token&g=1&c=2", WebBoardLink.build("$exec#old", token, 1, 2))
        assertEquals("$exec?x=1&page=board#t=$token&g=1&c=2", WebBoardLink.build("$exec?x=1", token, 1, 2))
    }

    @Test
    fun localCleartextOnlyWhenAllowed() {
        val local = "http://10.0.2.2:8080/exec"
        assertNull(WebBoardLink.build(local, token, 1, 1))
        assertEquals("$local?page=board#t=$token&g=1&c=1", WebBoardLink.build(local, token, 1, 1, allowLocalCleartext = true))
    }
}
