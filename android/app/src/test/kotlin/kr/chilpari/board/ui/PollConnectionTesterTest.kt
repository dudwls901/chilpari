package kr.chilpari.board.ui

import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.Transport
import kr.chilpari.board.settings.OTHER_CODE
import kr.chilpari.board.settings.OTHER_TOKEN
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.TEST_TOKEN
import kr.chilpari.board.settings.TEST_URL
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private class RecordingTransport(private val result: ApiResult) : Transport {
    val polls = mutableListOf<Triple<Int, Int, Long>>()
    var reports = 0

    override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
        polls += Triple(grade, classNo, cursor)
        return result
    }

    override fun report(callId: String, stage: String, displayState: String): ApiResult {
        reports++
        return result
    }
}

class PollConnectionTesterTest {
    private fun ok() = ApiResult.fromJson(JSONObject("""{"ok":true,"calls":[],"serverTime":1,"lastSeq":0}"""))

    private fun err(code: String) = ApiResult.fromJson(JSONObject("""{"ok":false,"error":"$code"}"""))

    private val stored = PollerSettingsResult.Ok(PollerSettings(TEST_URL, OTHER_TOKEN, 1, 1, 0))

    private fun tester(
        transport: RecordingTransport,
        storedResult: PollerSettingsResult = stored,
        used: MutableList<Pair<String, String>> = mutableListOf(),
    ) = PollConnectionTester({ storedResult }, { u, t -> used += u to t; transport })

    @Test
    fun pollsExactlyOnceWithCursorZero() {
        val t = RecordingTransport(ok())
        assertEquals(TestOutcome.PASSED, tester(t).test(TEST_CODE, 2, 7))
        assertEquals(listOf(Triple(2, 7, 0L)), t.polls)
        assertEquals(0, t.reports)
    }

    @Test
    fun failureIsNotRetried() {
        val t = RecordingTransport(ApiResult.network())
        assertEquals(TestOutcome.NETWORK, tester(t).test(TEST_CODE, 1, 1))
        assertEquals(1, t.polls.size)
    }

    @Test
    fun newCodeIsUsedWhenGivenAndStoredOneWhenBlank() {
        val used = mutableListOf<Pair<String, String>>()
        val t = RecordingTransport(ok())
        tester(t, used = used).test(TEST_CODE, 1, 1)
        tester(t, used = used).test(null, 1, 1)
        tester(t, used = used).test("  ", 1, 1)
        assertEquals(
            listOf(TEST_URL to TEST_TOKEN, TEST_URL to OTHER_TOKEN, TEST_URL to OTHER_TOKEN),
            used,
        )
    }

    @Test
    fun noStoredCodeAndNoNewCodeNeedsCodeWithoutNetwork() {
        for (s in listOf(PollerSettingsResult.NotConfigured, PollerSettingsResult.Unreadable)) {
            val t = RecordingTransport(ok())
            assertEquals(TestOutcome.NEED_CODE, tester(t, s).test(null, 1, 1))
            assertTrue(t.polls.isEmpty())
        }
    }

    @Test
    fun malformedCodeNeverReachesTransport() {
        val t = RecordingTransport(ok())
        assertEquals(TestOutcome.BAD_CODE, tester(t).test("https://x.example.test/exec#zz", 1, 1))
        assertTrue(t.polls.isEmpty())
        assertEquals(TestOutcome.PASSED, tester(t).test(OTHER_CODE, 1, 1))
    }

    @Test
    fun serverAnswersMapToFixedOutcomes() {
        val rows = listOf(
            ApiResult.network() to TestOutcome.NETWORK,
            ApiResult.serverError() to TestOutcome.SERVER_ERROR,
            err("bad_token") to TestOutcome.BAD_TOKEN,
            err("bad_request") to TestOutcome.BAD_CLASS,
            err("not_ready") to TestOutcome.NOT_READY,
            err("busy") to TestOutcome.SERVER_ERROR,
            err("something_new") to TestOutcome.OTHER,
            ApiResult.fromJson(JSONObject("""{"ok":false}""")) to TestOutcome.OTHER,
        )
        for ((r, expected) in rows) {
            assertEquals(r.toString(), expected, tester(RecordingTransport(r)).test(TEST_CODE, 1, 1))
        }
    }
}
