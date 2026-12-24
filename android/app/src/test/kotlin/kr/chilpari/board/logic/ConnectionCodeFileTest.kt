package kr.chilpari.board.logic

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import kr.chilpari.board.settings.OTHER_CODE
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.TEST_TOKEN
import kr.chilpari.board.settings.TEST_URL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 파일 글자에서 연결 코드 한 개를 찾는 규칙(이슈 #81). 코드는 모두 가짜다. */
class ConnectionCodeFileTest {
    private val found = CodeFileResult.Found(TEST_CODE)
    private val nl = "\n"

    private class Case(val name: String, val text: String, val want: CodeFileResult)

    private fun cases(): List<Case> = listOf(
        Case("코드만 한 줄", TEST_CODE, found),
        Case("끝 줄바꿈 LF", TEST_CODE + nl, found),
        Case("끝 줄바꿈 CRLF", TEST_CODE + "\r\n", found),
        Case("앞뒤 공백과 빈 줄", "  $nl$nl\t$TEST_CODE  $nl$nl", found),
        Case("BOM 글자가 앞에 붙음", "\uFEFF$TEST_CODE$nl", found),
        Case("앞 글", "연결 코드: $TEST_CODE", found),
        Case("앞에 공백 없이 붙은 글", "코드:$TEST_CODE", found),
        Case("뒤 글(다음 줄)", "$TEST_CODE${nl}이 파일은 칠판용입니다.", found),
        Case("앞뒤 여러 줄 글", "안내${nl}설명 줄${nl}$TEST_CODE${nl}끝", found),
        Case("따옴표로 감쌈", "\"$TEST_CODE\"", found),
        Case("꺾쇠로 감쌈", "<$TEST_CODE>", found),
        Case("문장 끝 마침표", "코드는 $TEST_CODE.", found),
        Case("같은 코드가 두 번", "$TEST_CODE$nl$TEST_CODE", found),
        Case("빈 글", "", CodeFileResult.NotFound),
        Case("공백만", "  $nl\t ", CodeFileResult.NotFound),
        Case("코드 없는 글", "안녕하세요 https://example.test/page 입니다", CodeFileResult.NotFound),
        Case("# 없음", TEST_URL, CodeFileResult.NotFound),
        Case("토큰만 있고 주소 없음", "#$TEST_TOKEN", CodeFileResult.NotFound),
        Case("토큰이 63자", "$TEST_URL#${TEST_TOKEN.dropLast(1)}", CodeFileResult.NotFound),
        Case("토큰이 65자", "$TEST_URL#${TEST_TOKEN}a", CodeFileResult.NotFound),
        Case("토큰 뒤에 글자가 붙음", "$TEST_URL#${TEST_TOKEN}끝", CodeFileResult.NotFound),
        Case("토큰에 대문자", "$TEST_URL#${TEST_TOKEN.uppercase()}", CodeFileResult.NotFound),
        Case("토큰에 16진수가 아닌 글자", "$TEST_URL#${TEST_TOKEN.dropLast(1)}g", CodeFileResult.NotFound),
        Case("http 주소", "http://script.example.test/exec#$TEST_TOKEN", CodeFileResult.NotFound),
        Case("로컬 http 주소도 release 규칙으로는 안 됨", "http://10.0.2.2:8080/exec#$TEST_TOKEN", CodeFileResult.NotFound),
        Case("주소 안에 공백", "https://script.example.test/a b/exec#$TEST_TOKEN", CodeFileResult.NotFound),
        Case("# 뒤에 공백 후 토큰", "$TEST_URL# $TEST_TOKEN", CodeFileResult.NotFound),
        Case("주소와 토큰이 다른 줄", "$TEST_URL$nl#$TEST_TOKEN", CodeFileResult.NotFound),
        Case("서로 다른 코드 둘", "$TEST_CODE$nl$OTHER_CODE", CodeFileResult.Multiple),
        Case("서로 다른 코드 둘과 사이 글", "첫째 $TEST_CODE 둘째 $OTHER_CODE", CodeFileResult.Multiple),
        Case("올바른 코드 하나와 틀린 코드 하나", "$TEST_CODE$nl$TEST_URL#abc", found),
    )

    @Test
    fun findTable() {
        for (c in cases()) assertEquals(c.name, c.want, ConnectionCodeFile.find(c.text))
    }

    @Test
    fun readHandlesPlainUtf8AndBom() {
        val bom = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte())
        assertEquals(found, ConnectionCodeFile.read(ByteArrayInputStream(TEST_CODE.toByteArray())))
        assertEquals(found, ConnectionCodeFile.read(ByteArrayInputStream(bom + (TEST_CODE + "\r\n").toByteArray())))
    }

    @Test
    fun readHandlesUtf16WithBom() {
        val le = byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + TEST_CODE.toByteArray(Charsets.UTF_16LE)
        val be = byteArrayOf(0xFE.toByte(), 0xFF.toByte()) + TEST_CODE.toByteArray(Charsets.UTF_16BE)
        assertEquals(found, ConnectionCodeFile.read(ByteArrayInputStream(le)))
        assertEquals(found, ConnectionCodeFile.read(ByteArrayInputStream(be)))
    }

    @Test
    fun readSizeLimitIsExactlyMaxBytes() {
        val limit = ConnectionCodeFile.MAX_BYTES
        val pad = limit - TEST_CODE.length - 1
        val atLimit = (TEST_CODE + "\n" + "x".repeat(pad)).toByteArray()
        assertEquals(limit, atLimit.size)
        assertEquals(found, ConnectionCodeFile.read(ByteArrayInputStream(atLimit)))
        assertEquals(CodeFileResult.TooLarge, ConnectionCodeFile.read(ByteArrayInputStream(atLimit + "x".toByteArray())))
    }

    @Test
    fun hugeStreamIsNotReadToTheEnd() {
        var served = 0L
        val endless = object : InputStream() {
            override fun read(): Int { served++; return 'x'.code }
            override fun read(b: ByteArray, off: Int, len: Int): Int { java.util.Arrays.fill(b, off, off + len, 'x'.code.toByte()); served += len; return len }
        }
        assertEquals(CodeFileResult.TooLarge, ConnectionCodeFile.read(endless))
        assertTrue("상한 근처에서 멈춘다: $served", served <= ConnectionCodeFile.MAX_BYTES + 1)
    }

    @Test
    fun emptyAndGarbageBytesAreNotFound() {
        assertEquals(CodeFileResult.NotFound, ConnectionCodeFile.read(ByteArrayInputStream(ByteArray(0))))
        assertEquals(CodeFileResult.NotFound, ConnectionCodeFile.read(ByteArrayInputStream(ByteArray(300) { (it * 31).toByte() })))
    }

    @Test
    fun ioFailureIsUnreadableWithoutMessage() {
        val broken = object : InputStream() {
            override fun read(): Int = throw IOException("secret-looking path $TEST_CODE")
        }
        assertEquals(CodeFileResult.Unreadable, ConnectionCodeFile.read(broken))
        val denied = object : InputStream() {
            override fun read(): Int = throw SecurityException("denied")
        }
        assertEquals(CodeFileResult.Unreadable, ConnectionCodeFile.read(denied))
    }

    @Test
    fun resultsNeverCarryTheTextAroundTheCode() {
        val r = ConnectionCodeFile.find("비밀 메모 하나 $TEST_CODE 비밀 메모 둘") as CodeFileResult.Found
        assertEquals(TEST_CODE, r.code)
        assertFalse(r.toString().contains("메모"))
    }

    @Test
    fun foundCodeAlwaysPassesTheNormalRule() {
        for (c in cases()) {
            val r = ConnectionCodeFile.find(c.text)
            if (r is CodeFileResult.Found) assertTrue(c.name, ConnectionCode.parse(r.code) is ConnectionCodeResult.Ok)
        }
    }

    @Test
    fun previewShowsHostAndPathStartWithoutAnyToken() {
        val p = ConnectionCode.preview(TEST_CODE)!!
        assertTrue(p, p.startsWith("script.example.test/macros/s/FAKE"))
        assertFalse(p.startsWith("https://"))
        assertFalse(p.contains("#"))
        assertFalse(p.contains(TEST_TOKEN.take(4)))
        val long = ConnectionCode.preview("https://script.google.example/macros/s/${"A".repeat(80)}/exec#$TEST_TOKEN")!!
        assertEquals(36 + 1, long.length)
        assertTrue(long.endsWith("…"))
        assertEquals("a.example/x", ConnectionCode.preview("https://a.example/x#$TEST_TOKEN")) // 짧은 주소는 그대로, 토큰 없음
        assertNull(ConnectionCode.preview(null))
        assertNull(ConnectionCode.preview("https://x.example/exec#abc"))
        assertNull(ConnectionCode.preview("http://script.example.test/exec#$TEST_TOKEN"))
    }
}
