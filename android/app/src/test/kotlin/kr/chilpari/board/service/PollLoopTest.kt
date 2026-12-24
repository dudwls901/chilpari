package kr.chilpari.board.service

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.net.Transport
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.poller.FakeServer
import kr.chilpari.board.poller.FakeStorage
import kr.chilpari.board.poller.PollerConfig
import kr.chilpari.board.poller.ZeroRandom
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PollLoopTest {
    private class Waits : PollWaiter {
        val waits = mutableListOf<Long>()
        var wakes = 0
        var onAwait: (Long) -> Unit = {}

        override fun await(ms: Long) {
            waits.add(ms)
            onAwait(ms)
        }

        override fun wake() {
            wakes++
        }
    }

    private val clock = FakeClock()
    private val server = FakeServer(clock)
    private val logs = mutableListOf<String>()
    private val log = BoardLog { logs.add(it) }

    private fun poller(transport: Transport = server) =
        BoardPoller(PollerConfig(2, 5), transport, clock, FakeStorage(), log, ZeroRandom)

    @Test
    fun stepWaitsForExactlyWhatThePollerAsks() {
        val waiter = Waits()
        val loop = PollLoop(poller(), waiter, log)
        assertTrue(loop.step())
        assertEquals(1, waiter.waits.size)
        assertEquals("폴링 한 번 뒤 다음 폴링까지의 간격", 3_000L, waiter.waits.single())
        assertEquals(1, server.pollStarts.size)
    }

    @Test
    fun stepsPollOneAtATimeAndInOrder() {
        val waiter = Waits().also { it.onAwait = { ms -> clock.advance(ms) } }
        val loop = PollLoop(poller(), waiter, log)
        repeat(5) { assertTrue(loop.step()) }
        assertEquals(5, server.pollStarts.size)
        assertTrue(server.maxInFlight <= 1)
    }

    @Test
    fun endsWhenThePollerStops() {
        server.validToken = false
        val waiter = Waits()
        val loop = PollLoop(poller(), waiter, log)
        assertFalse(loop.step())
        assertTrue("멈춘 폴러를 기다리지 않는다", waiter.waits.isEmpty())
    }

    @Test
    fun requestStopWakesTheWaiterAndEndsTheLoop() {
        val waiter = Waits()
        val loop = PollLoop(poller(), waiter, log)
        loop.requestStop()
        assertEquals(1, waiter.wakes)
        assertFalse(loop.step())
        assertEquals("멈춘 뒤에는 폴링하지 않는다", 0, server.pollStarts.size)
    }

    @Test
    fun stopRequestedDuringAPollEndsWithoutWaiting() {
        val waiter = Waits()
        lateinit var loop: PollLoop
        server.onPoll = { loop.requestStop() }
        loop = PollLoop(poller(), waiter, log)
        assertFalse(loop.step())
        assertTrue(waiter.waits.isEmpty())
    }

    @Test
    fun unexpectedExceptionDoesNotKillTheLoop() {
        val boom = object : Transport {
            var calls = 0
            override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
                calls++
                if (calls == 1) throw IllegalStateException("https://script.example.test/exec?secret")
                return server.poll(grade, classNo, cursor)
            }

            override fun report(callId: String, stage: String, displayState: String) = server.report(callId, stage, displayState)
        }
        val waiter = Waits().also { it.onAwait = { ms -> clock.advance(ms) } }
        val loop = PollLoop(poller(boom), waiter, log)
        assertTrue(loop.step())
        assertEquals(PollLoop.CRASH_PAUSE_MS, waiter.waits.first())
        assertTrue(loop.step())
        assertEquals("두 번째 걸음에는 폴링이 성공", 1, server.pollStarts.size)
        assertTrue(logs.any { it.contains("IllegalStateException") })
        assertTrue("예외 문구가 로그에 있음", logs.none { it.contains("secret") || it.contains("script.example") })
    }

    @Test
    fun monitorWaiterReturnsAtOnceWhenWokenBeforeAwait() {
        val w = MonitorWaiter()
        w.wake()
        val t0 = System.nanoTime()
        w.await(5_000)
        assertTrue((System.nanoTime() - t0) / 1_000_000 < 1_000)
    }

    @Test
    fun monitorWaiterConsumesTheWakeOnce() {
        val w = MonitorWaiter()
        w.wake()
        w.await(5_000)
        val t0 = System.nanoTime()
        w.await(150)
        assertTrue("두 번째 기다림은 정말 기다린다", (System.nanoTime() - t0) / 1_000_000 >= 100)
    }

    @Test
    fun monitorWaiterWakesAWaitingThread() {
        val w = MonitorWaiter()
        val done = CountDownLatch(1)
        val t = Thread { w.await(10_000); done.countDown() }
        t.start()
        Thread.sleep(100)
        w.wake()
        assertTrue(done.await(2, TimeUnit.SECONDS))
    }

    @Test
    fun workerRunsOnItsOwnThreadAndEndsOnStopWithOneCallback() {
        val waiter = MonitorWaiter()
        val ended = AtomicInteger()
        val endedOn = arrayOfNulls<String>(1)
        val latch = CountDownLatch(1)
        val loop = PollLoop(poller(), waiter, log)
        val worker = PollWorker(loop, waiter) {
            ended.incrementAndGet()
            endedOn[0] = Thread.currentThread().name
            latch.countDown()
        }
        worker.start()
        Thread.sleep(100) // 첫 폴링 뒤 3초 기다리는 중
        worker.stop()
        assertTrue("정지 요청 뒤 곧 끝나야 한다", latch.await(2, TimeUnit.SECONDS))
        assertEquals(1, ended.get())
        assertEquals("chilpari-poller", endedOn[0])
    }
}
