package kr.chilpari.board.net

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 계약 픽스처(report-policy.json)와 같은 규칙의 시험용 정책.
 * 이슈 #58의 reportPolicy가 합쳐지면 그쪽 구현으로 바꾸고 이 표 시험을 그대로 돌린다.
 */
private class TablePolicy : ReportPolicy {
    override fun decide(outcome: ReportOutcome?, tries: Int): ReportAction {
        if (outcome != null && outcome.ok) return ReportAction.DONE
        val retriable = outcome == null || outcome.error == "busy" || outcome.error == "server_error"
        return if (retriable && tries < 3) ReportAction.RETRY else ReportAction.DROP
    }
}

private class ScriptedTransport(private val reports: List<ApiResult>) : Transport {
    var reportCalls = 0
    var pollCalls = 0

    override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
        pollCalls += 1
        return ApiResult.network()
    }

    override fun report(callId: String, stage: String, displayState: String): ApiResult =
        reports[minOf(reportCalls++, reports.size - 1)]
}

class BoardClientTest {
    private val sleeps = mutableListOf<Long>()
    private val logs = mutableListOf<String>()

    private fun client(t: Transport, sleeper: Sleeper = Sleeper { sleeps.add(it) }) =
        BoardClient(t, TablePolicy(), sleeper, BoardLog { logs.add(it) })

    private fun ok() = ApiResult.fromJson(JSONObject("""{"ok":true,"status":"BOARD_RECEIVED"}"""))

    private fun err(code: String) = ApiResult.fromJson(JSONObject("""{"ok":false,"error":"$code"}"""))

    @Test
    fun tablePolicyMatchesContractFixture() {
        val text = javaClass.getResourceAsStream("/contract/report-policy.json")!!.readBytes().toString(Charsets.UTF_8)
        val cases = JSONObject(text).getJSONArray("cases")
        assertTrue(cases.length() > 0)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val input = c.getJSONObject("input")
            val outcome = if (input.isNull("result")) null else {
                val r = input.getJSONObject("result")
                ReportOutcome(r.getBoolean("ok"), if (r.has("error")) r.getString("error") else null)
            }
            val expected = ReportAction.valueOf(c.getString("expected").uppercase())
            assertEquals(c.getString("title"), expected, TablePolicy().decide(outcome, input.getInt("tries")))
        }
    }

    @Test
    fun successIsSentOnce() {
        val t = ScriptedTransport(listOf(ok()))
        val r = client(t).report("c1", "RECEIVED", "")
        assertTrue(r.result.ok)
        assertEquals(1, r.tries)
        assertEquals(1, t.reportCalls)
        assertTrue(sleeps.isEmpty())
    }

    @Test
    fun networkFailuresRetryAfter2And4SecondsThenGiveUp() {
        val t = ScriptedTransport(listOf(ApiResult.network()))
        val r = client(t).report("c1", "RECEIVED", "")
        assertEquals(3, t.reportCalls)
        assertEquals(3, r.tries)
        assertEquals(listOf(2000L, 4000L), sleeps)
        assertTrue(r.result.isNetworkFailure)
    }

    @Test
    fun succeedsOnThirdTry() {
        val t = ScriptedTransport(listOf(err("busy"), ApiResult.serverError(), ok()))
        val r = client(t).report("c1", "DISPLAYED", "SHOWN")
        assertTrue(r.result.ok)
        assertEquals(3, r.tries)
        assertEquals(listOf(2000L, 4000L), sleeps)
    }

    @Test
    fun serverRefusalsAreNeverResent() {
        for (code in listOf("expired", "not_found", "bad_token", "bad_request", "bad_stage", "bad_display_state")) {
            sleeps.clear()
            val t = ScriptedTransport(listOf(err(code), ok()))
            val r = client(t).report("c1", "RECEIVED", "")
            assertEquals(code, 1, t.reportCalls)
            assertEquals(code, code, r.result.error)
            assertTrue(sleeps.isEmpty())
        }
    }

    @Test
    fun pollIsNeverRetried() {
        val t = ScriptedTransport(listOf(ok()))
        val r = client(t).poll(1, 1, 0)
        assertEquals(1, t.pollCalls)
        assertTrue(r.isNetworkFailure)
        assertTrue(sleeps.isEmpty())
    }

    @Test
    fun interruptedSleepStopsRetryAndKeepsInterruptFlag() {
        val t = ScriptedTransport(listOf(ApiResult.network()))
        val r = client(t, Sleeper { throw InterruptedException() }).report("c1", "RECEIVED", "")
        assertEquals(1, t.reportCalls)
        assertEquals(1, r.tries)
        assertTrue(Thread.interrupted())
    }

    @Test
    fun dropLogHasShortIdOnly() {
        val id = "c-0123456789abcdef"
        client(ScriptedTransport(listOf(err("expired")))).report(id, "RECEIVED", "")
        val all = logs.joinToString("\n")
        assertTrue(all.contains(id.take(8)))
        assertFalse(all.contains(id))
    }

    @Test
    fun realTransportRetriesAgainstFakeServer() {
        val replies = ArrayDeque(
            listOf(
                FakeResponse.json("""{"ok":false,"error":"busy"}"""),
                FakeResponse(drop = true),
                FakeResponse.json("""{"ok":true,"status":"BOARD_RECEIVED"}"""),
            ),
        )
        FakeHttpServer { synchronized(replies) { replies.removeFirst() } }.use { s ->
            val transport = HttpBoardTransport(s.baseUrl + "/exec", "ab".repeat(32), BoardLog { }, true, 2000, 2000)
            val r = client(transport).report("c1", "RECEIVED", "")
            assertTrue(r.result.ok)
            assertEquals(3, s.requests.size)
            assertEquals(listOf(2000L, 4000L), sleeps)
        }
    }

    @Test
    fun realTransportDoesNotResendExpired() {
        FakeHttpServer { FakeResponse.json("""{"ok":false,"error":"expired"}""") }.use { s ->
            val transport = HttpBoardTransport(s.baseUrl + "/exec", "ab".repeat(32), BoardLog { }, true, 2000, 2000)
            val r = client(transport).report("c1", "RECEIVED", "")
            assertEquals("expired", r.result.error)
            assertEquals(1, s.requests.size)
        }
    }
}
