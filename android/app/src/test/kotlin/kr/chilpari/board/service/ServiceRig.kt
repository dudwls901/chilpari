package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.FAKE_TOKEN_MARK
import kr.chilpari.board.poller.FakeClock
import kr.chilpari.board.poller.FakeServer
import kr.chilpari.board.poller.FakeStorage
import kr.chilpari.board.poller.PollerConfig
import kr.chilpari.board.poller.ZeroRandom
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult

/** 시험용 구동 스레드. 스레드를 만들지 않고, 시험이 [drive]로 루프를 직접 돌린다. */
class FakeWorker(val loop: PollLoop, private val onEnded: () -> Unit, private val journal: MutableList<String>) : Worker {
    var started = false
    var stopped = false
    var wakes = 0
    var ended = 0

    override fun start() {
        started = true
        journal.add("worker.start")
    }

    override fun stop() {
        stopped = true
        journal.add("worker.stop")
        loop.requestStop()
    }

    override fun wake() {
        wakes++
    }

    /** 루프가 끝날 때까지 돈 뒤 끝났다고 알린다(실제 스레드가 하는 일). 최대 [maxSteps]번. */
    fun drive(maxSteps: Int = 1000) {
        var n = 0
        while (n++ < maxSteps && loop.step()) { /* 계속 */ }
        end()
    }

    fun end() {
        ended++
        onEnded()
    }
}

/** 컨트롤러 시험 장치 한 벌. 서비스 밖 세계(알림, 서비스 끝내기, 락, 스레드)는 모두 가짜다. */
class ServiceRig(
    var settingsResult: PollerSettingsResult = PollerSettingsResult.Ok(DEFAULT_SETTINGS),
) {
    val journal = mutableListOf<String>()
    val logs = mutableListOf<String>()
    val clock = FakeClock()
    val server = FakeServer(clock)
    val storage = FakeStorage()
    val cpu = FakeLock("cpu", journal)
    val wifi = FakeLock("wifi", journal)
    val registry = HostRegistry()
    val workers = mutableListOf<FakeWorker>()
    var foregroundOk = true
    var foregroundEnters = 0
    var shellEnds = 0
    var factoryCalls = 0
    var factoryFails = false
    var settingsReads = 0
    var lastListener: kr.chilpari.board.poller.PollerListener? = null
    val stopReasons = mutableListOf<StopReason>()
    val log = BoardLog { logs.add(it) }
    val waiter = object : PollWaiter {
        override fun await(ms: Long) {
            clock.advance(maxOf(ms, 1L))
        }

        override fun wake() {}
    }

    val controller = ServiceController(
        settings = PollerSettingsSource {
            settingsReads++
            journal.add("settings.read")
            settingsResult
        },
        factory = PollerFactory { s, listener ->
            factoryCalls++
            journal.add("factory.create")
            if (factoryFails) throw IllegalArgumentException("detail")
            lastListener = listener
            BoardPoller(PollerConfig(s.grade.toInt(), s.klass.toInt()), server, clock, storage, log, ZeroRandom, listener)
        },
        locks = ServiceLocks(cpu, wifi, log),
        foreground = ForegroundEntry {
            foregroundEnters++
            journal.add("foreground.enter")
            foregroundOk
        },
        shell = ServiceShell {
            shellEnds++
            journal.add("shell.end")
        },
        registry = registry,
        newWorker = WorkerFactory { poller, onEnded ->
            FakeWorker(PollLoop(poller, waiter, log), onEnded, journal).also { workers.add(it) }
        },
        log = log,
        onStopped = { stopReasons.add(it) },
    )

    val worker: FakeWorker get() = workers.last()

    companion object {
        // 가짜 값(실제 연결 코드 아님). toString에는 토큰이 실리지 않는다.
        val DEFAULT_SETTINGS = PollerSettings("https://script.example.test/exec", FAKE_TOKEN_MARK, 2, 5, 0)
    }
}
