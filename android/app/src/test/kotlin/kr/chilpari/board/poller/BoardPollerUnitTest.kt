package kr.chilpari.board.poller

import kotlin.random.Random
import kr.chilpari.board.net.BoardLog
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardPollerUnitTest {
    @Test
    fun pollEventJsonHasTheBridgeShape() {
        val rig = Rig()
        rig.server.addCall()
        rig.run(1)
        val arr = JSONArray(rig.poller.takeEventsJson())
        assertEquals(1, arr.length())
        val ev = arr.getJSONObject(0)
        assertEquals(setOf("type", "ok", "startedAt", "finishedAt", "calls", "cursor", "lastSeq", "serverTime"), ev.keys().asSequence().toSet())
        assertEquals("poll", ev.getString("type"))
        assertTrue(ev.getBoolean("ok"))
        assertEquals(1, ev.getJSONArray("calls").length())
        assertEquals("[]", rig.poller.takeEventsJson()) // 가져가면 비운다
    }

    @Test
    fun noticeRevIsPassedToTheScreenOnlyWhenValid() {
        // 번호가 없으면 필드도 없다(기존 모양 그대로)
        val none = Rig()
        none.run(1)
        assertFalse(JSONArray(none.poller.takeEventsJson()).getJSONObject(0).has("noticeRev"))
        // 올바른 번호는 사건에 그대로 실린다. 다른 필드는 그대로다
        val ok = Rig()
        ok.server.addCall()
        ok.server.noticeRev = "mj8k3z1q"
        ok.run(1)
        val ev = JSONArray(ok.poller.takeEventsJson()).getJSONObject(0)
        assertEquals("mj8k3z1q", ev.getString("noticeRev"))
        assertEquals(setOf("type", "ok", "startedAt", "finishedAt", "calls", "cursor", "lastSeq", "serverTime", "noticeRev"), ev.keys().asSequence().toSet())
        assertEquals(1, ev.getJSONArray("calls").length())
        // 이상한 값(모양·길이·형)은 사건에 싣지 않고, 호출 처리에는 영향이 없다
        for (bad in listOf<Any>("a b", "x".repeat(33), "", "가나", 5, true, JSONArray(), org.json.JSONObject())) {
            val r = Rig()
            r.server.addCall()
            r.server.noticeRev = bad
            r.run(1)
            val e = JSONArray(r.poller.takeEventsJson()).getJSONObject(0)
            assertFalse("값 $bad", e.has("noticeRev"))
            assertEquals("값 $bad", 1, e.getJSONArray("calls").length())
            assertEquals("값 $bad", setOf("type", "ok", "startedAt", "finishedAt", "calls", "cursor", "lastSeq", "serverTime"), e.keys().asSequence().toSet())
        }
    }

    @Test
    fun apiVersionIsPassedToTheScreenOnlyWhenAnIntegerTable() {
        // 화면 B4가 "학교 서버 버전"을 앱 모드에서도 바르게 보이게 서버의 apiVersion을 사건에 옮긴다(2026-12-24 거짓 "API 0").
        data class Case(val value: Any?, val expected: Int?)
        for (c in listOf(
            Case(null, null),
            Case(1, 1),
            Case(0, 0),
            Case(2.0, 2),
            Case(1.5, null),
            Case(-1, null),
            Case(10_000, null),
            Case("1", null),
            Case(true, null),
            Case(JSONArray(), null),
        )) {
            val r = Rig()
            r.server.apiVersion = c.value
            r.run(1)
            val e = JSONArray(r.poller.takeEventsJson()).getJSONObject(0)
            if (c.expected == null) assertFalse("값 ${c.value}", e.has("apiVersion")) else assertEquals("값 ${c.value}", c.expected, e.getInt("apiVersion"))
        }
    }

    @Test
    fun pageReadyReplaysTheLastApiVersion() {
        val rig = Rig()
        rig.server.apiVersion = 1
        rig.run(1)
        rig.poller.takeEventsJson()
        rig.server.apiVersion = null
        rig.server.addCall()
        rig.run(4_000)
        rig.poller.takeEventsJson()
        rig.poller.onPageReady(0)
        assertEquals(1, JSONArray(rig.poller.takeEventsJson()).getJSONObject(0).getInt("apiVersion"))
    }

    @Test
    fun noticeRevChangeIsPassedAndPageReadyReplaysTheLastOne() {
        val rig = Rig()
        rig.server.noticeRev = "aa11"
        rig.run(1)
        assertEquals("aa11", JSONArray(rig.poller.takeEventsJson()).getJSONObject(0).getString("noticeRev"))
        rig.server.noticeRev = "bb22"
        rig.run(4_000)
        val evs = JSONArray(rig.poller.takeEventsJson())
        assertEquals("bb22", evs.getJSONObject(evs.length() - 1).getString("noticeRev"))
        // 번호가 한 번 빠져도(서버 일시 실패) 마지막으로 받은 값은 기억한다. 호출이 있으면 화면이 새로 떴을 때 다시 건넨다
        rig.server.noticeRev = null
        rig.server.addCall()
        rig.run(4_000)
        val last = JSONArray(rig.poller.takeEventsJson()).getJSONObject(0)
        assertFalse(last.has("noticeRev"))
        rig.poller.onPageReady(0)
        val replay = JSONArray(rig.poller.takeEventsJson()).getJSONObject(0)
        assertEquals("bb22", replay.getString("noticeRev"))
        assertEquals(1, replay.getJSONArray("calls").length())
    }

    @Test
    fun noticeRevNeverReachesAFailedPollEvent() {
        val rig = Rig()
        rig.server.noticeRev = "aa11"
        rig.server.pollScript.add(kr.chilpari.board.net.ApiResult.fromJson(org.json.JSONObject("""{"ok":false,"error":"server_error","noticeRev":"zz99"}""")))
        rig.run(1)
        val ev = JSONArray(rig.poller.takeEventsJson()).getJSONObject(0)
        assertEquals(setOf("type", "ok", "startedAt", "finishedAt", "error"), ev.keys().asSequence().toSet())
    }

    @Test
    fun failedPollEventJsonHasErrorOnly() {
        val rig = Rig()
        rig.server.pollScript.add(kr.chilpari.board.net.ApiResult.network())
        rig.run(1)
        val ev = JSONArray(rig.poller.takeEventsJson()).getJSONObject(0)
        assertEquals(setOf("type", "ok", "startedAt", "finishedAt", "error"), ev.keys().asSequence().toSet())
        assertEquals("network", ev.getString("error"))
    }

    @Test
    fun firstPollIsJitteredPerBoard() {
        val delays = (1..8).map { seed ->
            val clock = FakeClock()
            val server = FakeServer(clock)
            val p = BoardPoller(PollerConfig(2, 5), server, clock, FakeStorage(), BoardLog { }, Random(seed))
            p.runDue() // 아직 이르면 기다릴 시간을 돌려준다
        }
        assertTrue(delays.all { it in 0L until 500L })
        assertTrue("보드마다 달라야 한다", delays.toSet().size > 1)
    }

    @Test
    fun nextPollIsIntervalMinusResponseTimePlusJitter() {
        val waits = (1..8).map { seed ->
            val clock = FakeClock()
            val server = FakeServer(clock).also { it.pollLatencyMs = 1_000 }
            val p = BoardPoller(PollerConfig(2, 5), server, clock, FakeStorage(), BoardLog { }, Random(seed))
            var wait = p.runDue()
            while (server.pollStarts.isEmpty()) {
                clock.advance(wait.coerceAtLeast(1))
                wait = p.runDue()
            }
            wait
        }
        assertTrue("2초 + 지터(0~500ms) 안: $waits", waits.all { it in 2_000L until 2_500L })
        assertTrue("보드마다 달라야 한다: $waits", waits.toSet().size > 1)
    }

    @Test
    fun logsAndStatusHoldNoTokenNorCallContent() {
        val rig = Rig()
        val c = rig.server.addCall()
        rig.server.reportScript = { _, _, _ -> kr.chilpari.board.net.ApiResult.network() }
        rig.run(30_000)
        assertTrue(rig.logs.isNotEmpty())
        val all = rig.logs.joinToString("\n") + rig.poller.status() + rig.poller.takeEvents().joinToString()
        assertFalse(all.contains(FAKE_TOKEN_MARK))
        assertFalse(all.contains("별하율"))
        assertFalse(all.contains(c.id)) // 호출 ID는 앞 8자만
        assertTrue(rig.logs.any { it.contains(c.id.take(8)) })
    }

    @Test
    fun stoppedPollerRejectsScreenConfirmations() {
        val rig = Rig()
        val c = rig.server.addCall()
        rig.run(1)
        rig.take()
        rig.claim(c.id)
        rig.server.validToken = false
        rig.server.pollScript.clear()
        rig.run(10_000)
        assertEquals(ConfirmResult.STOPPED, rig.poller.onDrawConfirmed(c.id))
    }

    @Test
    fun configRejectsNonsense() {
        val ex = runCatching { PollerConfig(0, 1) }.exceptionOrNull()
        assertTrue(ex is IllegalArgumentException)
    }
}
