package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.BoardPoller

/** 다음 폴링까지 기다린다. [wake]로 깨울 수 있다(확인된 DISPLAYED 보고가 생겼을 때, 멈출 때). */
interface PollWaiter {
    fun await(ms: Long)

    fun wake()
}

/** 모니터로 기다리는 구현. [wake]가 기다리기 전에 와도 놓치지 않는다. */
class MonitorWaiter : PollWaiter {
    private val monitor = Object()
    private var wakeRequested = false

    override fun await(ms: Long) {
        val deadline = System.nanoTime() + ms * 1_000_000L
        synchronized(monitor) {
            while (!wakeRequested) {
                val left = (deadline - System.nanoTime()) / 1_000_000L
                if (left <= 0) break
                try {
                    monitor.wait(left)
                } catch (e: InterruptedException) {
                    Thread.currentThread().interrupt()
                    return
                }
            }
            wakeRequested = false
        }
    }

    override fun wake() {
        synchronized(monitor) {
            wakeRequested = true
            monitor.notifyAll()
        }
    }
}

/**
 * 폴러를 `runDue()`로 구동하는 한 걸음씩의 루프. 스레드는 [PollWorker]가 만들고 이 클래스는 스레드를 모른다
 * (시험은 `step()`을 직접 부른다). 예상 못 한 예외가 나도 루프는 죽지 않고 잠시 쉰 뒤 계속한다.
 */
class PollLoop(
    private val poller: BoardPoller,
    private val waiter: PollWaiter,
    private val log: BoardLog,
) {
    @Volatile
    private var stopped = false

    fun requestStop() {
        stopped = true
        waiter.wake()
    }

    /** 한 번 일하고 기다린다. 계속 돌아야 하면 true. 폴러가 멈췄(`STOPPED`)거나 멈추라는 요청이 있으면 false. */
    fun step(): Boolean {
        if (stopped) return false
        val waitMs = try {
            poller.runDue()
        } catch (e: RuntimeException) {
            // 예외 문구에는 주소·호출 내용이 들어갈 수 있어 종류만 남긴다.
            log.log("poll loop error kind=${e.javaClass.simpleName}")
            CRASH_PAUSE_MS
        }
        if (waitMs == BoardPoller.STOPPED || stopped) return false
        waiter.await(waitMs)
        return !stopped
    }

    companion object {
        const val CRASH_PAUSE_MS = 3_000L
    }
}

/** 구동 스레드를 쥔 것. [stop]은 기다리지 않고 돌아온다(주 스레드를 막지 않는다). */
interface Worker {
    fun start()

    fun stop()

    fun wake()
}

/** 스레드 하나로 [PollLoop]를 돈다. 루프가 끝나면 `onEnded`를 한 번 부른다(그 스레드에서). */
class PollWorker(
    private val loop: PollLoop,
    private val waiter: PollWaiter,
    onEnded: () -> Unit,
) : Worker {
    private val thread = Thread({
        try {
            while (loop.step()) { /* 계속 */ }
        } finally {
            onEnded()
        }
    }, "chilpari-poller").apply { isDaemon = true }

    override fun start() = thread.start()

    override fun stop() = loop.requestStop()

    override fun wake() = waiter.wake()
}
