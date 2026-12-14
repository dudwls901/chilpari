package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.poller.FakeServer
import kr.chilpari.board.settings.MemBlob
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.memoryCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 실제 SettingsStore(가짜 키·메모리 파일) + 실제 기본 팩터리 + 컨트롤러로, 서비스가 죽었다 되살아나도
 * 저장한 순번부터 이어 받는지 확인한다. 프로세스 죽음은 "새 컨트롤러·새 호스트·같은 저장소"로 흉내 낸다.
 */
class ResumeAfterKillTest {
    private val store = SettingsStore(memoryCipher(), MemBlob(), MemBlob()).also { it.save(TEST_CODE, 2, 5) }
    private val clock = FakeClock()
    private val server = FakeServer(clock)

    /** 첫 폴링은 보드마다 지터가 있어 곧바로 나가지 않을 수 있다. 폴링이 나갈 때까지 몇 걸음 돈다. */
    private fun stepUntilPolled(life: Life) {
        val before = server.pollStarts.size
        repeat(3) { if (server.pollStarts.size == before) life.workers.last().loop.step() }
        assertTrue("폴링이 나가지 않음", server.pollStarts.size > before)
    }

    /** 한 번의 프로세스 수명. */
    private inner class Life {
        val registry = HostRegistry()
        val journal = mutableListOf<String>()
        val workers = mutableListOf<FakeWorker>()
        val log = BoardLog { }
        val cpu = FakeLock("cpu", journal)
        val wifi = FakeLock("wifi", journal)
        var ends = 0
        val waiter = object : PollWaiter {
            override fun await(ms: Long) = clock.advance(maxOf(ms, 1L))

            override fun wake() {}
        }
        val controller = ServiceController(
            settings = PollerSettingsSource { store.readForPoller() },
            factory = DefaultPollerFactory(store, { clock.nowMs() }, log, allowLocalCleartext = false, transportFor = { server }),
            locks = ServiceLocks(cpu, wifi, log),
            foreground = ForegroundEntry { true },
            shell = ServiceShell { ends++ },
            registry = registry,
            newWorker = WorkerFactory { poller, onEnded -> FakeWorker(PollLoop(poller, waiter, log), onEnded, journal).also { workers.add(it) } },
            log = log,
        )
    }

    @Test
    fun resumesFromTheSavedSeqAfterKill() {
        val first = Life()
        first.controller.onStartCommand(false)
        val poller = first.registry.poller()!!
        assertEquals(0L, poller.status().shownSeq)
        repeat(3) { server.addCall() }
        poller.onPageReady(0)
        stepUntilPolled(first)
        poller.takeEvents()
        poller.saveShownSeq(2) // 화면이 2번까지 띄움

        first.controller.onDestroy() // am kill: 프로세스가 사라진다
        assertFalse(first.cpu.held)

        val second = Life()
        second.controller.onStartCommand(restart = true) // START_STICKY 재시작(null intent)
        val resumed = second.registry.poller()!!.status()
        assertEquals(2L, resumed.shownSeq)
        assertEquals(2L, resumed.cursor)
        stepUntilPolled(second)
        assertEquals("재시작 첫 폴링은 저장한 순번부터", 2L, server.pollCursors.last())
        assertTrue(second.cpu.held && second.wifi.held)
    }

    @Test
    fun serverSheetClearedWhileDeadDropsTheStoredSeq() {
        store.saveShownSeq(2, 5, 40)
        val life = Life()
        life.controller.onStartCommand(true)
        server.addCall() // 시트가 비워지고 새 호출이 1번으로 시작
        stepUntilPolled(life)
        assertEquals(0L, store.readForScreen()!!.shownSeq)
        assertEquals(0L, life.registry.poller()!!.status().shownSeq)
    }

    @Test
    fun clearingTheCodeStopsTheRestart() {
        store.clear()
        val life = Life()
        life.controller.onStartCommand(restart = true)
        assertEquals(StopReason.NOT_CONFIGURED, life.registry.lastStopReason())
        assertEquals(1, life.ends)
        assertTrue(life.workers.isEmpty())
    }

    @Test
    fun invalidClassNumbersStopInsteadOfCrashing() {
        store.save(null, 3_000_000_000L, 5) // Int 범위 밖
        val life = Life()
        life.controller.onStartCommand(false)
        assertEquals(StopReason.START_FAILED, life.registry.lastStopReason())
        assertEquals(1, life.ends)
    }
}
