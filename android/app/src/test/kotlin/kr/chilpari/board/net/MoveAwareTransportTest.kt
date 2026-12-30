package kr.chilpari.board.net

import kr.chilpari.board.logic.BoardKnow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 데이터 이전 ②(design-handover 5-1, 5-2): 옮김 알림은 boardKnow 확인이 맞을 때만 따라간다. */
class MoveAwareTransportTest {
    private val token = "ab".repeat(16) + "01".repeat(16)
    private val oldUrl = "https://script.google.com/macros/s/" + "O".repeat(40) + "/exec"
    private val newUrl = "https://script.google.com/macros/s/" + "N".repeat(40) + "/exec"
    private val nonce = "0123456789abcdef0123456789abcdef"

    private class Base(var body: JSONObject) : Transport {
        var polls = 0
        override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
            polls++
            return ApiResult.fromJson(JSONObject(body.toString()))
        }

        override fun report(callId: String, stage: String, displayState: String): ApiResult = ApiResult.fromJson(JSONObject().put("ok", true))
    }

    private inner class Rig(serverToken: String? = token, local: Boolean = false, moved: String = newUrl) {
        var now = 1_000_000L
        val base = Base(JSONObject().put("ok", true).put("calls", org.json.JSONArray()).put("moved", moved).put("cursor", 7))
        val asked = mutableListOf<Triple<String, String, String>>()
        val saved = mutableListOf<String>()
        var saveOk = true
        var movedCalls = 0
        val logs = mutableListOf<String>()
        val follower = MoveFollower()
        var answer: (String, String, String) -> ApiResult = { url, n, p ->
            // 가짜 새 서버: 같은 토큰이면 core/handover-move.js answerKnow처럼 답한다
            if (serverToken != null && BoardKnow.hmacHex(serverToken, BoardKnow.message("board", url, n)) == p) {
                ApiResult.fromJson(JSONObject().put("ok", true).put("q", BoardKnow.hmacHex(serverToken, BoardKnow.message("server", url, n))))
            } else {
                ApiResult.fromJson(JSONObject().put("ok", false).put("error", "bad_proof"))
            }
        }
        val transport = MoveAwareTransport(
            base = base,
            currentUrl = oldUrl,
            token = token,
            know = KnowClient { url, n, p -> asked.add(Triple(url, n, p)); answer(url, n, p) },
            follower = follower,
            saveMoved = { saved.add(it); saveOk },
            onMoved = { movedCalls++ },
            log = BoardLog { logs.add(it) },
            allowLocalCleartext = local,
            clock = { now },
            newNonce = { nonce },
        )
    }

    @Test
    fun followsOnlyAfterTheNewServerProvesTheSameToken() {
        val rig = Rig()
        val r = rig.transport.poll(2, 5, 7)
        assertTrue(r.ok)
        assertEquals(1, rig.asked.size)
        assertEquals(newUrl, rig.asked[0].first)
        assertEquals(BoardKnow.proof(token, newUrl, nonce), rig.asked[0].third)
        assertFalse("토큰은 보내지 않는다", rig.asked[0].toString().contains(token))
        assertEquals(listOf(newUrl), rig.saved)
        assertEquals(1, rig.movedCalls)
        // 한 번 따라간 뒤에는 다시 묻지 않는다
        rig.transport.poll(2, 5, 7)
        assertEquals(1, rig.asked.size)
        assertEquals(1, rig.movedCalls)
        assertTrue(rig.logs.none { it.contains(token) || it.contains(newUrl) || it.contains(nonce) })
    }

    @Test
    fun wrongTokenServerIsNotFollowedAndIsAskedAgainOnlyAfterAMinute() {
        val rig = Rig(serverToken = "f".repeat(64))
        rig.transport.poll(2, 5, 7)
        assertEquals(1, rig.asked.size)
        assertTrue(rig.saved.isEmpty())
        assertEquals(0, rig.movedCalls)
        rig.now += 3_000
        rig.transport.poll(2, 5, 7)
        assertEquals("1분 안에는 다시 묻지 않는다", 1, rig.asked.size)
        rig.now += MoveFollower.RETRY_AFTER_MS
        rig.transport.poll(2, 5, 7)
        assertEquals(2, rig.asked.size)
    }

    @Test
    fun aServerThatEchoesAnyAnswerIsNotTrusted() {
        val rig = Rig()
        rig.answer = { _, _, p -> ApiResult.fromJson(JSONObject().put("ok", true).put("q", p)) } // p를 그대로 돌려주는 가짜
        rig.transport.poll(2, 5, 7)
        assertTrue(rig.saved.isEmpty())
        rig.now += MoveFollower.RETRY_AFTER_MS
        rig.answer = { _, _, _ -> ApiResult.network() }
        rig.transport.poll(2, 5, 7)
        assertTrue(rig.saved.isEmpty())
        assertEquals(0, rig.movedCalls)
    }

    @Test
    fun badShapesAreIgnoredWithoutAsking() {
        for (bad in listOf("https://example.com/exec", "http://script.google.com/macros/s/" + "N".repeat(40) + "/exec", oldUrl, "http://10.0.2.2:8080/exec")) {
            val rig = Rig(moved = bad)
            rig.transport.poll(2, 5, 7)
            assertTrue(bad, rig.asked.isEmpty())
        }
        // debug(가짜 서버)에서만 로컬 http를 따라간다
        val local = Rig(local = true, moved = "http://10.0.2.2:8080/exec")
        local.transport.poll(2, 5, 7)
        assertEquals(1, local.movedCalls)
    }

    @Test
    fun saveFailureDoesNotSwitch() {
        val rig = Rig()
        rig.saveOk = false
        rig.transport.poll(2, 5, 7)
        assertEquals(0, rig.movedCalls)
    }

    @Test
    fun atMostThreeMovesADay() {
        val f = MoveFollower()
        repeat(3) { assertTrue(f.shouldTry(it * 1000L)); f.onFollowed(it * 1000L) }
        assertFalse(f.shouldTry(10_000L))
        assertTrue(f.shouldTry(MoveFollower.DAY_MS + 1))
    }

    @Test
    fun reportsPassThrough() {
        val rig = Rig()
        assertTrue(rig.transport.report("x".repeat(32), "RECEIVED", "").ok)
    }
}
