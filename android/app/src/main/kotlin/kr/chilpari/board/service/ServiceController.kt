package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.PollerListener
import kr.chilpari.board.poller.PollerState
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult

/** 저장된 연결 설정을 읽는다(실제 구현: `SettingsStore.readForPoller`). */
fun interface PollerSettingsSource {
    fun read(): PollerSettingsResult
}

/** 설정으로 폴러를 만든다. 만들지 못하면 RuntimeException을 던져도 된다(컨트롤러가 `START_FAILED`로 멈춘다). */
fun interface PollerFactory {
    fun create(settings: PollerSettings, listener: PollerListener): BoardPoller
}

/** 상시 알림을 올려 포그라운드로 들어간다. 시스템이 허락하지 않으면 false. */
fun interface ForegroundEntry {
    fun enter(): Boolean
}

/** 서비스를 끝낸다(포그라운드 해제 + `stopSelf`). 어느 스레드에서 불러도 안전해야 한다. */
fun interface ServiceShell {
    fun endService()
}

fun interface WorkerFactory {
    /** [onEnded]는 루프가 끝난 스레드에서 한 번 불린다. */
    fun create(poller: BoardPoller, onEnded: () -> Unit): Worker
}

/**
 * 서비스의 모든 결정(Android 클래스 없음). `BoardService`는 시스템 콜백을 이쪽으로 넘기기만 한다.
 *
 * - 시작 명령이 오면 **무엇보다 먼저** 포그라운드로 들어간다(`startForegroundService` 뒤 5초 안에 `startForeground`를 부르지 않으면
 *   시스템이 앱을 죽인다. 곧 멈출 때도 마찬가지다).
 * - 이어서 저장된 설정을 읽는다. 없거나 못 읽으면 멈추고(재시작 반복 없음) 까닭을 호스트에 남긴다.
 * - 설정이 있으면 락을 쥐고 폴러를 만들어 구동 스레드를 띄운다. 폴러는 저장소에서 마지막 순번을 읽어 거기서부터 받는다.
 * - 멈추는 길은 하나다([stop]): 구동 스레드 멈춤 요청, 락 해제, 호스트에 멈춤 게시, 서비스 끝내기. 여러 번 불려도 한 번만 한다.
 * - 이미 도는 중에 시작 명령이 또 오면 아무것도 새로 만들지 않는다.
 *
 * 로그에는 멈춘 까닭 이름만 남긴다(토큰·주소·호출 내용 없음).
 */
class ServiceController(
    private val settings: PollerSettingsSource,
    private val factory: PollerFactory,
    private val locks: ServiceLocks,
    private val foreground: ForegroundEntry,
    private val shell: ServiceShell,
    private val registry: HostRegistry,
    private val newWorker: WorkerFactory,
    private val log: BoardLog,
    /** 멈춘 뒤 한 번(잠금 안, 구동 스레드일 수 있다). bad_token이면 서비스가 QR 다시 연결 화면을 연다(spec-board-pairing 2-4). MOVED면 새 주소로 다시 짠다. */
    private val onStopped: (StopReason) -> Unit = {},
) {
    private val lock = Any()
    @Volatile private var worker: Worker? = null
    private var poller: BoardPoller? = null
    @Volatile private var needsReconnect = false
    @Volatile private var moved = false

    /** `onStartCommand`. [restart]는 시스템이 다시 살려 intent가 null인 경우(`START_STICKY`)다. */
    fun onStartCommand(restart: Boolean) {
        synchronized(lock) {
            if (!foreground.enter()) {
                log.log("foreground denied")
                stopLocked(StopReason.FOREGROUND_DENIED, endService = true)
                return
            }
            if (worker != null) return
            if (restart) log.log("service restarted by system")
            val loaded = when (val r = settings.read()) {
                is PollerSettingsResult.Ok -> r.settings
                PollerSettingsResult.NotConfigured -> return stopLocked(StopReason.NOT_CONFIGURED, endService = true)
                PollerSettingsResult.Unreadable -> return stopLocked(StopReason.UNREADABLE, endService = true)
            }
            needsReconnect = false
            moved = false
            val created = try {
                factory.create(loaded, listener)
            } catch (e: RuntimeException) {
                log.log("poller create failed kind=${e.javaClass.simpleName}")
                return stopLocked(StopReason.START_FAILED, endService = true)
            }
            val result = locks.acquireAll()
            if (!result.cpuHeld || !result.wifiHeld) log.log("locks partial cpu=${result.cpuHeld} wifi=${result.wifiHeld}")
            poller = created
            val w = newWorker.create(created) { onLoopEnded(created) }
            worker = w
            registry.publishRunning(created)
            w.start()
        }
    }

    /** `onDestroy`. 어떤 까닭으로든 서비스가 사라질 때 락과 스레드를 남기지 않는다. */
    fun onDestroy() {
        synchronized(lock) {
            if (worker != null || poller != null) {
                stopLocked(StopReason.STOPPED_EXTERNALLY, endService = false)
            } else {
                locks.releaseAll()
            }
        }
    }

    private val listener = object : PollerListener {
        override fun onNeedsReconnect() {
            // 폴러가 자기 잠금을 쥐고 부르므로 여기서는 표시와 깨우기만 한다. 멈추는 일은 루프가 끝난 뒤에 한다.
            needsReconnect = true
            worker?.wake()
        }

        override fun onWorkAvailable() {
            worker?.wake()
        }

        override fun onMoved() {
            // 폴링 스레드에서 불린다. 루프에 멈추라고만 하고, 멈춘 뒤(onLoopEnded) MOVED로 알린다.
            moved = true
            worker?.stop()
        }
    }

    private fun onLoopEnded(ended: BoardPoller) {
        synchronized(lock) {
            if (poller !== ended) return // 이미 멈춘 서비스의 낡은 스레드
            val reason = when {
                needsReconnect || ended.status().state == PollerState.NEEDS_RECONNECT -> StopReason.BAD_TOKEN
                moved -> StopReason.MOVED
                else -> StopReason.LOOP_ENDED
            }
            // 옮김이면 서비스(포그라운드)는 그대로 두고 서비스가 새 주소로 다시 짠다(onStopped → onStartCommand)
            stopLocked(reason, endService = reason != StopReason.MOVED)
        }
    }

    private fun stopLocked(reason: StopReason, endService: Boolean) {
        val w = worker
        worker = null
        poller = null
        w?.stop()
        locks.releaseAll()
        registry.publishStopped(reason)
        log.log("service stop reason=$reason")
        onStopped(reason)
        if (endService) shell.endService()
    }
}
