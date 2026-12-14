package kr.chilpari.board.net

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpBoardTransportTest {
    // 시험용 가짜 값(비밀 아님). 키처럼 보이는 글자를 소스에 통째로 두지 않으려고 조립한다.
    private val token = "ab".repeat(16) + "01".repeat(16)
    private val logs = mutableListOf<String>()
    private val log = BoardLog { logs.add(it) }

    private fun transport(
        url: String,
        allowLocal: Boolean = true,
        connectMs: Int = 2000,
        readMs: Int = 2000,
    ) = HttpBoardTransport(url, token, log, allowLocal, connectMs, readMs)

    private fun pollOk(cursor: Int = 7) = FakeResponse.json("""{"ok":true,"calls":[],"cursor":$cursor}""")

    @Test
    fun pollSendsContractBodyAndParsesJson() {
        FakeHttpServer { pollOk() }.use { s ->
            val r = transport(s.baseUrl + "/exec").poll(1, 3, 5)
            assertTrue(r.ok)
            assertEquals(7, r.body!!.getInt("cursor"))
            val req = s.requests.single()
            assertEquals("POST", req.method)
            val body = JSONObject(req.body)
            assertEquals("boardPoll", body.getString("action"))
            assertEquals(token, body.getString("token"))
            assertEquals(1, body.getInt("grade"))
            assertEquals(3, body.getInt("class"))
            assertEquals(5, body.getInt("cursor"))
            assertTrue(req.headers.entries.any { it.key.equals("Content-Type", true) && it.value.first().startsWith("application/json") })
        }
    }

    @Test
    fun reportSendsContractBody() {
        FakeHttpServer { FakeResponse.json("""{"ok":true,"status":"BOARD_RECEIVED"}""") }.use { s ->
            val r = transport(s.baseUrl + "/exec").report("c-12345678-9999", "RECEIVED", "")
            assertTrue(r.ok)
            val body = JSONObject(s.requests.single().body)
            assertEquals("boardReport", body.getString("action"))
            assertEquals("c-12345678-9999", body.getString("callId"))
            assertEquals("RECEIVED", body.getString("stage"))
            assertEquals("", body.getString("displayState"))
            assertEquals(token, body.getString("token"))
        }
    }

    @Test
    fun tokenNeverInUrlOrHeaders() {
        FakeHttpServer { pollOk() }.use { s ->
            transport(s.baseUrl + "/exec").poll(1, 1, 0)
            val req = s.requests.single()
            assertFalse(req.path.contains(token))
            assertFalse((req.query ?: "").contains(token))
            assertFalse(req.headers.toString().contains(token))
        }
    }

    @Test
    fun followsRedirectAsGetWithoutBodyOrToken() {
        lateinit var s: FakeHttpServer
        s = FakeHttpServer { req ->
            if (req.method == "POST") FakeResponse.redirect(s.baseUrl + "/echo?key=abc")
            else pollOk(9)
        }
        s.use {
            val r = transport(s.baseUrl + "/exec").poll(2, 4, 0)
            assertTrue(r.ok)
            assertEquals(9, r.body!!.getInt("cursor"))
            assertEquals(2, s.requests.size)
            assertEquals("POST", s.requests[0].method)
            val second = s.requests[1]
            assertEquals("GET", second.method)
            assertEquals("/echo", second.path)
            assertEquals("", second.body)
            assertFalse(second.headers.toString().contains(token))
            assertFalse((second.query ?: "").contains(token))
        }
    }

    @Test
    fun followsRelativeRedirect() {
        FakeHttpServer { req ->
            if (req.method == "POST") FakeResponse.redirect("/echo") else pollOk()
        }.use { s ->
            assertTrue(transport(s.baseUrl + "/exec").poll(1, 1, 0).ok)
            assertEquals("/echo", s.requests[1].path)
        }
    }

    @Test
    fun redirectToOtherHostIsRefusedAndNothingIsSentThere() {
        FakeHttpServer { pollOk() }.use { other ->
            FakeHttpServer { FakeResponse.redirect("http://localhost:${other.port}/steal") }.use { s ->
                val r = transport(s.baseUrl + "/exec").poll(1, 1, 0)
                assertFalse(r.ok)
                assertEquals(ErrorCodes.SERVER_ERROR, r.error)
                assertEquals(0, other.requests.size)
            }
        }
    }

    @Test
    fun redirectLoopStops() {
        lateinit var s: FakeHttpServer
        s = FakeHttpServer { FakeResponse.redirect(s.baseUrl + "/again") }
        s.use {
            val r = transport(s.baseUrl + "/exec").poll(1, 1, 0)
            assertEquals(ErrorCodes.SERVER_ERROR, r.error)
            assertEquals(HttpBoardTransport.MAX_REDIRECTS + 1, s.requests.size)
        }
    }

    @Test
    fun redirectWithoutLocationIsServerError() {
        FakeHttpServer { FakeResponse(302) }.use { s ->
            assertEquals(ErrorCodes.SERVER_ERROR, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
        }
    }

    @Test
    fun preservingRedirectsAreNotFollowed() {
        FakeHttpServer { FakeResponse.redirect("/echo", 307) }.use { s ->
            assertEquals(ErrorCodes.SERVER_ERROR, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
            assertEquals(1, s.requests.size)
        }
    }

    @Test
    fun htmlResponseIsServerError() {
        FakeHttpServer { FakeResponse(200, "<!DOCTYPE html><html>오류</html>", mapOf("Content-Type" to "text/html")) }.use { s ->
            val r = transport(s.baseUrl + "/exec").poll(1, 1, 0)
            assertEquals(ErrorCodes.SERVER_ERROR, r.error)
            assertNull(r.body)
        }
    }

    @Test
    fun jsonThatIsNotAnObjectOrHasNoOkIsServerError() {
        for (text in listOf("[]", "\"ok\"", "{}", "{\"ok\":\"yes\"}", "")) {
            FakeHttpServer { FakeResponse(200, text) }.use { s ->
                assertEquals(text, ErrorCodes.SERVER_ERROR, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
            }
        }
    }

    @Test
    fun nonOkHttpStatusIsServerError() {
        for (status in listOf(204, 400, 403, 404, 500, 503)) {
            FakeHttpServer { FakeResponse(status, """{"ok":true}""") }.use { s ->
                assertEquals("$status", ErrorCodes.SERVER_ERROR, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
            }
        }
    }

    @Test
    fun serverErrorCodesPassThrough() {
        for (code in listOf("bad_token", "busy", "expired", "not_found", "bad_request", "server_error")) {
            FakeHttpServer { FakeResponse.json("""{"ok":false,"error":"$code"}""") }.use { s ->
                val r = transport(s.baseUrl + "/exec").report("abc", "RECEIVED", "")
                assertFalse(r.ok)
                assertEquals(code, r.error)
            }
        }
    }

    @Test
    fun okFalseWithoutErrorKeepsNullError() {
        FakeHttpServer { FakeResponse.json("""{"ok":false}""") }.use { s ->
            val r = transport(s.baseUrl + "/exec").report("abc", "RECEIVED", "")
            assertFalse(r.ok)
            assertNull(r.error)
        }
    }

    @Test
    fun slowServerBecomesNetwork() {
        FakeHttpServer { FakeResponse(200, """{"ok":true}""", delayMs = 1500) }.use { s ->
            val started = System.nanoTime()
            val r = transport(s.baseUrl + "/exec", readMs = 300).poll(1, 1, 0)
            assertEquals(ErrorCodes.NETWORK, r.error)
            assertTrue((System.nanoTime() - started) / 1_000_000 < 1400)
        }
    }

    @Test
    fun droppedConnectionBecomesNetwork() {
        FakeHttpServer { FakeResponse(drop = true) }.use { s ->
            assertEquals(ErrorCodes.NETWORK, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
        }
    }

    @Test
    fun connectionRefusedBecomesNetwork() {
        val port = FakeHttpServer { pollOk() }.use { it.port } // 닫힌 포트
        assertEquals(ErrorCodes.NETWORK, transport("http://127.0.0.1:$port/exec").poll(1, 1, 0).error)
    }

    @Test
    fun oversizedResponseIsServerError() {
        val big = """{"ok":true,"pad":"${"x".repeat(HttpBoardTransport.MAX_RESPONSE_BYTES)}"}"""
        FakeHttpServer { FakeResponse(200, big) }.use { s ->
            assertEquals(ErrorCodes.SERVER_ERROR, transport(s.baseUrl + "/exec").poll(1, 1, 0).error)
        }
    }

    @Test
    fun releaseModeRefusesCleartextWithoutConnecting() {
        FakeHttpServer { pollOk() }.use { s ->
            val r = transport(s.baseUrl + "/exec", allowLocal = false).poll(1, 1, 0)
            assertEquals(ErrorCodes.SERVER_ERROR, r.error)
            assertEquals(0, s.requests.size)
        }
    }

    @Test
    fun badUrlsAreServerErrorWithoutLeakingText() {
        for (u in listOf("", "not a url", "ftp://script.google.com/x", "https://user:pw@script.google.com/exec", "file:///etc/passwd")) {
            val r = transport(u).poll(1, 1, 0)
            assertEquals(u, ErrorCodes.SERVER_ERROR, r.error)
        }
    }

    @Test
    fun logsHaveNoTokenUrlOrBodyAndShortIds() {
        val callId = "c-" + "0123456789abcdef".repeat(2)
        lateinit var s: FakeHttpServer
        s = FakeHttpServer { req ->
            when {
                req.method == "POST" -> FakeResponse.redirect(s.baseUrl + "/echo?key=secret-key")
                else -> FakeResponse.json("""{"ok":true,"calls":[{"id":"$callId","text":"가명 학생 호출"}],"cursor":1}""")
            }
        }
        s.use {
            val t = transport(s.baseUrl + "/exec")
            assertNotNull(t.poll(1, 1, 0).body)
            t.report(callId, "RECEIVED", "")
            FakeHttpServer { FakeResponse(drop = true) }.use { d ->
                transport(d.baseUrl + "/exec").report(callId, "DISPLAYED", "SHOWN")
            }
            val all = logs.joinToString("\n")
            assertTrue(logs.isNotEmpty())
            assertFalse(all.contains(token))
            assertFalse(all.contains("127.0.0.1"))
            assertFalse(all.contains("secret-key"))
            assertFalse(all.contains("가명"))
            assertFalse(all.contains(callId))
            assertTrue(all.contains(callId.take(8)))
            assertTrue(all.contains("error=network"))
        }
    }

    @Test
    fun resultToStringDoesNotShowBody() {
        FakeHttpServer { FakeResponse.json("""{"ok":true,"secret":"가명 학생 호출"}""") }.use { s ->
            val r = transport(s.baseUrl + "/exec").poll(1, 1, 0)
            assertFalse(r.toString().contains("가명"))
        }
    }
}
