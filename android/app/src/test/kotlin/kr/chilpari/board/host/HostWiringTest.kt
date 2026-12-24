package kr.chilpari.board.host

import kr.chilpari.board.poller.ConfirmResult
import kr.chilpari.board.poller.PollerObserver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class QueuePoster : MainPoster {
    val queue = ArrayDeque<() -> Unit>()
    override fun post(task: () -> Unit) {
        queue.addLast(task)
    }

    fun runAll() {
        while (queue.isNotEmpty()) queue.removeFirst()()
    }
}

class HostWiringTest {
    @Test
    fun nothingRunsUntilMainThreadDrains() {
        val r = HostRig()
        val poster = QueuePoster()
        val host = MainThreadHost(r.host, poster)
        host.start()
        host.setCallVisible(true)
        assertTrue("메인에서 돌기 전에는 창을 건드리지 않는다", r.window.journal.isEmpty())
        poster.runAll()
        assertEquals(HostState.FULL, r.host.state())
    }

    @Test
    fun gateAnswerComesFromMainOnly() {
        val r = HostRig().shown()
        val poster = QueuePoster()
        val host = MainThreadHost(r.host, poster)
        val out = mutableListOf<Boolean>()
        host.confirmDrawn("c1") { out.add(it) }
        assertTrue(out.isEmpty())
        assertTrue(r.window.visualCallbacks.isEmpty())
        poster.runAll()
        r.drawCallback()
        assertEquals(listOf(true), out)
    }

    @Test
    fun newCallAlertsOnlyWhenNoWindow() {
        data class Case(val title: String, val permission: Boolean, val alerts: Int)
        listOf(Case("창 있음", true, 0), Case("권한 없음", false, 1)).forEach { c ->
            val r = HostRig(permission = c.permission)
            val poster = QueuePoster()
            val host = MainThreadHost(r.host, poster)
            host.start()
            val obs = HostObserver(host)
            obs.onCallReceived("00000000000000000000000000000001")
            poster.runAll()
            assertEquals(c.title, c.alerts, r.alerts)
        }
    }

    @Test
    fun observerForwardsToNext() {
        val r = HostRig()
        val poster = QueuePoster()
        var received = 0
        val next = object : PollerObserver {
            override fun onCallReceived(callId: String) {
                received += 1
            }
        }
        HostObserver(MainThreadHost(r.host, poster), next).onCallReceived("x")
        assertEquals(1, received)
    }

    @Test
    fun rendererGoneIsPostedToMain() {
        val r = HostRig().shown()
        val poster = QueuePoster()
        MainThreadHost(r.host, poster).onRendererGone()
        assertTrue(r.window.journal.none { it == "rebuild" })
        poster.runAll()
        assertTrue(r.window.journal.contains("rebuild"))
    }

    @Test
    fun livePortWithoutPollerIsSafeAndNeverConfirms() {
        val p = LivePollerPort { null }
        p.onPageReady(1)
        p.saveShownSeq(1)
        p.resetCursor()
        assertTrue(p.takePollEvents().isEmpty())
        assertEquals(ConfirmResult.STOPPED, p.claimShown("a"))
        assertEquals(ConfirmResult.STOPPED, p.confirmDrawn("a"))
    }

    @Test
    fun pageReadyResetsLoadRetryThroughMain() {
        val s = FakeScheduler()
        var reloads = 0
        val retry = LoadRetry(s) { reloads += 1 }
        val poster = QueuePoster()
        var inner = 0
        val next = object : kr.chilpari.board.bridge.PollerPort by LivePollerPort({ null }) {
            override fun onPageReady(shownSeq: Long) {
                inner += 1
            }
        }
        val tap = PageReadyTap(poster, { retry.onLoaded() }, next)
        retry.onLoadFailed()
        tap.onPageReady(0)
        assertEquals(1, inner)
        poster.runAll()
        s.advance(60_000)
        assertEquals("로드 성공이 대기 중 재시도를 취소한다", 0, reloads)
    }

    @Test
    fun serviceBuildsHostOnlyForAllowedAddress() {
        assertEquals(null, BoardHostParts.boardUrl("http://example.invalid/x", false))
        assertEquals("https://example.invalid/x?page=board", BoardHostParts.boardUrl("https://example.invalid/x", false))
    }
}
