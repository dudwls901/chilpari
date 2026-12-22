package kr.chilpari.board.pairing

import io.nayuki.qrcodegen.QrCode
import java.security.SecureRandom
import kr.chilpari.board.net.ApiResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingSecretTest {
    @Test
    fun secretIs64LowerHexAndFresh() {
        val a = PairingSecret.newSecret()
        val b = PairingSecret.newSecret()
        assertTrue(PairingSecret.isHex64(a))
        assertNotEquals(a, b)
    }

    @Test
    fun hashIsSha256OfSecretText() {
        // 원본 바이트를 해시한다(5-2a): 바이트 "abc"(616263)의 SHA-256으로 알려진 값. 16진수 글자 "616263"의 해시가 아니다.
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", PairingSecret.hashOf("616263"))
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", PairingSecret.hashOf(""))
        val s = PairingSecret.newSecret(SecureRandom())
        assertTrue(PairingSecret.isHex64(PairingSecret.hashOf(s)))
        assertNotEquals(s, PairingSecret.hashOf(s))
    }

    @Test
    fun isHex64Table() {
        for ((v, want) in listOf("a".repeat(64) to true, "A".repeat(64) to false, "a".repeat(63) to false, "g".repeat(64) to false, null to false)) {
            assertEquals(v.toString(), want, PairingSecret.isHex64(v))
        }
    }
}

class ClassChoicesTest {
    @Test
    fun fromServerPairsSortedAndDeduped() {
        val c = ClassChoices.from(listOf(2 to 3, 1 to 2, 1 to 1, 1 to 2, 7 to 1, 1 to 100, 0 to 1))
        assertFalse(c.fallback)
        assertEquals(listOf(1, 2), c.grades)
        assertEquals(listOf(1, 2), c.classesOf(1))
        assertEquals(listOf(3), c.classesOf(2))
    }

    @Test
    fun fallbackTable() {
        for (pairs in listOf(null, emptyList(), listOf(9 to 9))) {
            val c = ClassChoices.from(pairs)
            assertTrue(c.fallback)
            assertEquals((1..6).toList(), c.grades)
            assertEquals((1..20).toList(), c.classesOf(1))
        }
    }
}

class QrRasterTest {
    private val link = "https://script.google.com/macros/s/" + "x".repeat(72) + "/exec?page=approve&r=" + "R".repeat(16)

    @Test
    fun approveLinkLengthGivesVersion8AtM() {
        assertTrue(link.length in 120..150)
        val r = QrRaster.render(link, 700)!!
        assertEquals(49, r.modules) // 버전 8(10-3 시험 결과와 같음)
    }

    @Test
    fun sizeIsIntegerMultipleWithinTarget() {
        for (target in listOf(57, 100, 456, 700, 713, 1000)) {
            val r = QrRaster.render(link, target)!!
            val total = r.modules + 2 * QrRaster.QUIET_ZONE
            assertEquals(total * r.modulePx, r.sizePx)
            assertTrue("target=$target size=${r.sizePx}", r.sizePx <= target)
            assertTrue(r.sizePx + total > target) // 한 칸 더 키우면 넘친다(가장 큰 정수 배)
        }
        // 너무 작으면 1픽셀 칸
        assertEquals(1, QrRaster.render(link, 10)!!.modulePx)
    }

    @Test
    fun quietZoneIsWhiteAndModulesMatchQrCode() {
        val r = QrRaster.render(link, 570)!!
        val u = r.modulePx
        val edge = QrRaster.QUIET_ZONE * u
        for (i in 0 until r.sizePx) {
            for (j in 0 until edge) {
                assertFalse(r.isDark(i, j))
                assertFalse(r.isDark(j, i))
                assertFalse(r.isDark(i, r.sizePx - 1 - j))
                assertFalse(r.isDark(r.sizePx - 1 - j, i))
            }
        }
        val qr = QrCode.encodeText(link, QrCode.Ecc.MEDIUM)
        for (y in 0 until qr.size) for (x in 0 until qr.size) {
            assertEquals(qr.getModule(x, y), r.isDark(edge + x * u + u / 2, edge + y * u + u / 2))
        }
        assertTrue(r.isDark(edge, edge)) // 위치 찾기 무늬의 왼쪽 위
        val px = r.argb()
        assertEquals(r.sizePx * r.sizePx, px.size)
        assertEquals(QrRaster.WHITE, px[0])
    }

    @Test
    fun tooLongIsNull() {
        assertNull(QrRaster.render("x".repeat(5000), 700))
    }
}

class PairingWireTest {
    private fun ok(json: String) = ApiResult.fromJson(JSONObject(json))
    private fun err(code: String) = ApiResult.fromJson(JSONObject("""{"ok":false,"error":"$code"}"""))
    private val https = { u: String -> u.startsWith("https://") }
    private val server = "https://script.example.test/macros/s/abc/exec"

    @Test
    fun bodies() {
        assertEquals("pairClasses", PairingWire.classesBody().getString("action"))
        val s = PairingWire.startBody("h".repeat(64), 1, 3)
        assertEquals("pairStart", s.getString("action")); assertEquals(1, s.getInt("grade")); assertEquals(3, s.getInt("class")); assertEquals(64, s.getString("h").length)
        val c = PairingWire.claimBody("R1", "S1")
        assertEquals("pairClaim", c.getString("action")); assertEquals("R1", c.getString("r")); assertEquals("S1", c.getString("s"))
    }

    @Test
    fun searchUrlAndQuery() {
        assertEquals("https://d.example.test/exec?q=%EC%83%98%ED%94%8C", PairingWire.searchUrl("https://d.example.test/exec", "샘플"))
        assertEquals("http://h/x?a=1&q=ab", PairingWire.searchUrl("http://h/x?a=1", "ab"))
        assertNull(PairingWire.normalizeQuery(" 샘 "))
        assertEquals("샘플", PairingWire.normalizeQuery(" 샘플 "))
        assertEquals(20, PairingWire.normalizeQuery("가".repeat(30))!!.length)
    }

    @Test
    fun parseSearchFiltersBadRows() {
        val r = PairingWire.parseSearch(ok("""{"ok":true,"schools":[
            {"code":"1","name":"샘플중학교","region":"OO교육청","kind":"중학교","url":"https://script.example.test/a/exec"},
            {"code":"2","name":"평문중학교","region":"OO교육청","kind":"중학교","url":"http://evil.example.test/exec"},
            {"code":"3","region":"OO교육청","url":"https://script.example.test/b/exec"},
            {"code":"4","name":"샘플고등학교","url":"https://script.example.test/c/exec"}]}"""), https)
        val schools = (r as SearchResult.Ok).schools
        assertEquals(listOf("샘플중학교", "샘플고등학교"), schools.map { it.name })
        assertEquals("", schools[1].region)
        assertFalse((r as SearchResult.Ok).more)
        val more = PairingWire.parseSearch(ok("""{"ok":true,"schools":[],"more":true}"""), https) as SearchResult.Ok
        assertTrue(more.more)
        assertEquals(SearchResult.Failed, PairingWire.parseSearch(err("server_error"), https))
        assertEquals(SearchResult.Failed, PairingWire.parseSearch(ok("""{"ok":true}"""), https))
    }

    @Test
    fun parseClasses() {
        assertEquals(listOf(1 to 1, 2 to 3), PairingWire.parseClasses(ok("""{"ok":true,"classes":[{"grade":1,"class":1},{"grade":2,"class":3},{"grade":"x","class":1}]}""")))
        assertEquals(emptyList<Pair<Int, Int>>(), PairingWire.parseClasses(ok("""{"ok":true,"classes":[]}""")))
        assertNull(PairingWire.parseClasses(err("bad_request")))
    }

    @Test
    fun parseStartOk() {
        val r = PairingWire.parseStart(ok("""{"ok":true,"r":"Abcdefgh12345678","check":"0482","approveUrl":"$server","expiresInSec":600}"""), server, https) as StartResult.Ok
        assertEquals("Abcdefgh12345678", r.r)
        assertEquals("0482", r.check)
        assertEquals("$server?page=approve&r=Abcdefgh12345678", r.approveLink)
        assertEquals(600, r.expiresInSec)
        // approveUrl에 이미 r이 있으면 그대로, 숫자 확인값은 4자리로
        val r2 = PairingWire.parseStart(ok("""{"ok":true,"r":"Abcdefgh12345678","check":482,"approveUrl":"$server?page=approve&r=Abcdefgh12345678"}"""), server, https) as StartResult.Ok
        assertEquals("$server?page=approve&r=Abcdefgh12345678", r2.approveLink)
        assertEquals("0482", r2.check)
        assertEquals(PairingWire.DEFAULT_EXPIRES_SEC, r2.expiresInSec)
        // 허용되지 않는 approveUrl은 학교 서버 주소로 만든다
        val r3 = PairingWire.parseStart(ok("""{"ok":true,"r":"Abcdefgh12345678","check":"1234","approveUrl":"http://evil.example.test/x"}"""), server, https) as StartResult.Ok
        assertEquals("$server?page=approve&r=Abcdefgh12345678", r3.approveLink)
    }

    @Test
    fun parseStartErrorsTable() {
        val cases = listOf(
            err("busy") to StartError.BUSY,
            err("not_ready") to StartError.NOT_READY,
            err("network") to StartError.UNREACHABLE,
            err("server_error") to StartError.UNREACHABLE,
            err("bad_request") to StartError.UNSUPPORTED,
            err("bad_class") to StartError.UNSUPPORTED,
            ok("""{"ok":true}""") to StartError.UNSUPPORTED,
            ok("""{"ok":true,"r":"short","check":"1234"}""") to StartError.UNSUPPORTED,
            ok("""{"ok":true,"r":"Abcdefgh12345678","check":"12a4"}""") to StartError.UNSUPPORTED,
        )
        for ((res, want) in cases) assertEquals(res.toString(), StartResult.Error(want), PairingWire.parseStart(res, server, https))
    }

    @Test
    fun parseClaimTable() {
        val token = "cd".repeat(32)
        val cases = listOf(
            ok("""{"ok":true,"state":"waiting"}""") to ClaimResult.Waiting,
            ok("""{"ok":true,"state":"rejected"}""") to ClaimResult.Rejected,
            ok("""{"ok":true,"state":"approved","token":"$token","grade":1,"class":3}""") to ClaimResult.Approved(token, 1, 3),
            ok("""{"ok":true,"state":"approved","token":"short"}""") to ClaimResult.Transient,
            ok("""{"ok":true,"state":"other"}""") to ClaimResult.Transient,
            err("not_found") to ClaimResult.NotFound,
            err("bad_secret") to ClaimResult.BadSecret,
            err("network") to ClaimResult.Transient,
            err("busy") to ClaimResult.Transient, // 5-2a: 잠금 실패는 waiting처럼
            err("not_ready") to ClaimResult.NotReady, // 5-2a: 승인됐지만 서버에 토큰 평문 없음
        )
        for ((res, want) in cases) assertEquals(res.toString(), want, PairingWire.parseClaim(res))
    }
}
