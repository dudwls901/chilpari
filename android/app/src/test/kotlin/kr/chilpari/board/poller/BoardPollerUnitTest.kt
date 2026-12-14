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
