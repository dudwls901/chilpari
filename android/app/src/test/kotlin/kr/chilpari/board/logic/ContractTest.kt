package kr.chilpari.board.logic

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** JS(core/)가 만든 계약 픽스처의 모든 사례를 Kotlin 규칙으로 확인한다. */
class ContractTest {
    private fun cases(fx: Map<String, Any?>, key: String) = ContractFixtures.cases(fx, key)
    private fun list(v: Any?) = ContractFixtures.list(v)
    private fun map(v: Any?) = ContractFixtures.map(v)
    private fun title(c: Map<String, Any?>) = c["title"] as String

    @Test
    fun connectionCodeParse() {
        val fx = ContractFixtures.load("connection-code")
        for (c in cases(fx, "parse")) {
            val expected = map(c["expected"])
            val actual = ConnectionCode.parse(c["input"] as String)
            val want = if (expected["ok"] == true) {
                ConnectionCodeResult.Ok(expected["serverUrl"] as String, expected["token"] as String)
            } else {
                ConnectionCodeResult.Error(expected["error"] as String)
            }
            assertEquals(title(c), want, actual)
        }
    }

    @Test
    fun connectionCodeMask() {
        for (c in cases(ContractFixtures.load("connection-code"), "mask")) {
            assertEquals(title(c), c["expected"], ConnectionCode.mask(c["input"] as String))
        }
    }

    @Test
    fun pollArgs() {
        for (c in cases(ContractFixtures.load("poll-args"), "cases")) {
            val input = map(c["input"])
            val expected = map(c["expected"])
            val actual = PollArgs.validate(input["grade"], input["class"], input["cursor"])
            val want = if (expected["ok"] == true) {
                PollArgsResult.Ok(expected["grade"] as Long, expected["class"] as Long, expected["cursor"] as Long)
            } else {
                PollArgsResult.Error(expected["error"] as String)
            }
            assertEquals(title(c), want, actual)
        }
    }

    @Test
    fun backoff() {
        for (c in cases(ContractFixtures.load("backoff"), "cases")) {
            val i = map(c["input"])
            val actual = PollSchedule.nextDelayMs(
                i["startedAt"] as Long, i["finishedAt"] as Long, (i["intervalSec"] as Long).toInt(), (i["failures"] as Long).toInt(),
            )
            assertEquals(title(c), c["expectedMs"] as Long, actual)
        }
    }

    @Test
    fun timeOffsetOffsets() {
        for (c in cases(ContractFixtures.load("time-offset"), "offsets")) {
            val i = map(c["input"])
            assertEquals(title(c), c["expectedOffsetMs"] as Long, ServerClock.offsetMs(i["serverTime"] as String?, i["deviceNowMs"] as Long))
        }
    }

    @Test
    fun timeOffsetJudgement() {
        for (c in cases(ContractFixtures.load("time-offset"), "judgement")) {
            val i = map(c["input"])
            val deviceNow = i["deviceNowMs"] as Long
            val offset = ServerClock.offsetMs(i["serverTime"] as String?, deviceNow)
            assertEquals(title(c), c["expectedOffsetMs"] as Long, offset)
            val receive = !ServerClock.isExpired(i["expiresAt"] as String?, deviceNow + offset)
            assertEquals(title(c), c["expectedReceive"] as Boolean, receive)
        }
    }

    @Test
    fun expiryBatches() {
        for (c in cases(ContractFixtures.load("expiry"), "cases")) {
            val input = map(c["input"])
            val tracker = ReceiveTracker(input["lastShownSeq"] as Long)
            val expected = list(c["expectedReceived"])
            val batches = list(input["batches"])
            assertEquals(title(c), expected.size, batches.size)
            batches.forEachIndexed { n, b ->
                val batch = map(b)
                val calls = list(batch["calls"]).map { raw -> raw?.let(::incoming) }
                assertEquals("${title(c)} #$n", expected[n], tracker.receive(calls, batch["nowMs"] as Long))
            }
        }
    }

    // 폴링 JSON을 읽는 쪽이 할 일과 같다: 자리에 맞는 형식만 받고 나머지는 null
    private fun incoming(raw: Any?): IncomingCall {
        val m = map(raw)
        return IncomingCall(m["id"] as? String, m["seq"] as? Long, m["expiresAt"] as? String)
    }

    @Test
    fun reportPolicy() {
        val fx = ContractFixtures.load("report-policy")
        assertEquals(ReportPolicy.MAX_TRIES.toLong(), fx["maxTries"] as Long)
        for (c in cases(fx, "cases")) {
            val i = map(c["input"])
            val result = i["result"]?.let {
                val r = map(it)
                ReportResult.Response(r["ok"] == true, r["error"] as String?)
            } ?: ReportResult.NoResponse
            val want = ReportAction.valueOf((c["expected"] as String).uppercase())
            assertEquals(title(c), want, ReportPolicy.decide(result, (i["tries"] as Long).toInt()))
        }
    }

    @Test
    fun noticeRevValidation() {
        for (c in cases(ContractFixtures.load("notice-rev"), "cases")) {
            val input = c["input"]
            assertEquals(title(c), c["expectedValid"] == true, NoticeRev.parse(input) != null)
            if (c["expectedValid"] == true) assertEquals(title(c), input, NoticeRev.parse(input)) // 받으면 값 그대로다
        }
    }

    @Test
    fun fixturesAreNotEmpty() {
        for (name in listOf("connection-code", "poll-args", "backoff", "time-offset", "expiry", "report-policy", "notice-rev")) {
            assertTrue(name, ContractFixtures.load(name).isNotEmpty())
        }
    }

    // 픽스처에 없는 Kotlin 쪽 규칙(지터, 재시도 간격)
    @Test
    fun jitterStaysInRangeAndIsSeeded() {
        val a = List(20) { PollSchedule.withJitter(3000, Random(42 + it)) }
        val b = List(20) { PollSchedule.withJitter(3000, Random(42 + it)) }
        assertEquals(a, b)
        assertTrue(a.all { it in 3000 until 3000 + PollSchedule.MAX_JITTER_MS })
        assertTrue("보드마다 달라야 한다", a.toSet().size > 1)
        assertEquals(3000L, PollSchedule.withJitter(3000, Random(1), 0))
    }

    @Test
    fun retryDelays() {
        assertEquals(2000L, ReportPolicy.retryDelayMs(1))
        assertEquals(4000L, ReportPolicy.retryDelayMs(2))
        assertEquals(4000L, ReportPolicy.retryDelayMs(3))
    }

    @Test
    fun noRetryWhenSucceededOrRejected() {
        assertEquals(ReportAction.DONE, ReportPolicy.decide(ReportResult.Response(true), 1))
        assertEquals(ReportAction.DROP, ReportPolicy.decide(ReportResult.Response(false, "expired"), 1))
    }

    @Test
    fun tokenLengthAndCaseAreStrict() {
        val url = "https://example.invalid/x"
        assertTrue(ConnectionCode.parse("$url#" + "a".repeat(64)) is ConnectionCodeResult.Ok)
        assertTrue(ConnectionCode.parse("$url#" + "a".repeat(63)) is ConnectionCodeResult.Error)
        assertTrue(ConnectionCode.parse("$url#" + "a".repeat(65)) is ConnectionCodeResult.Error)
        assertTrue(ConnectionCode.parse("$url#" + "A".repeat(64)) is ConnectionCodeResult.Error)
        assertTrue(ConnectionCode.parse(null) is ConnectionCodeResult.Error)
    }

    @Test
    fun cleartextHttpIsRejected() {
        val token = "a".repeat(64)
        assertTrue(ConnectionCode.parse("http://example.invalid/x#$token") is ConnectionCodeResult.Error)
    }
}
