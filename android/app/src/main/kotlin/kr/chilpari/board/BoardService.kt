package kr.chilpari.board

import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import kr.chilpari.board.appinfo.AndroidAppFacts
import kr.chilpari.board.appinfo.AppInfoAssembler
import kr.chilpari.board.boot.AndroidWatchdogAlarm
import kr.chilpari.board.boot.ServiceWatchdog
import kr.chilpari.board.bridge.BoardBridge
import kr.chilpari.board.bridge.BridgeCore
import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.ExamSnapshotPort
import kr.chilpari.board.bridge.InfoTokenSource
import kr.chilpari.board.bridge.ScreenSettingsSource
import kr.chilpari.board.host.ActivitySlot
import kr.chilpari.board.host.ActivityWebViewPort
import kr.chilpari.board.host.AndroidOverlayPermission
import kr.chilpari.board.host.AndroidSettingsOpener
import kr.chilpari.board.host.OpenStep
import kr.chilpari.board.host.SettingsOpenPlan
import kr.chilpari.board.service.StopReason
import kr.chilpari.board.host.AndroidScreenState
import kr.chilpari.board.host.BoardHostParts
import kr.chilpari.board.host.HostController
import kr.chilpari.board.host.HostObserver
import kr.chilpari.board.host.LivePollerPort
import kr.chilpari.board.host.MainPoster
import kr.chilpari.board.host.MainScheduler
import kr.chilpari.board.host.MainThreadHost
import kr.chilpari.board.host.OverlayWebViewHost
import kr.chilpari.board.host.PageReadyTap
import kr.chilpari.board.host.PageHealth
import kr.chilpari.board.host.PageHealthSlot
import kr.chilpari.board.host.PageWatch
import kr.chilpari.board.host.WebViewText
import kr.chilpari.board.host.currentWebViewVersion
import kr.chilpari.board.host.SoundOnlyNotifier
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.settings.ExamSnapshotStores
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.speech.AndroidSpeech
import kr.chilpari.board.speech.SpeechEvents
import kr.chilpari.board.platform.AndroidLocks
import kr.chilpari.board.platform.ForegroundNotification
import kr.chilpari.board.platform.PlatformPolicy
import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.service.DefaultPollerFactory
import kr.chilpari.board.service.MonitorWaiter
import kr.chilpari.board.service.PollLoop
import kr.chilpari.board.service.PollWorker
import kr.chilpari.board.service.HostState
import kr.chilpari.board.service.PollerHostHolder
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.service.ServiceController
import kr.chilpari.board.service.ServiceLocks
import kr.chilpari.board.service.ServiceShell
import kr.chilpari.board.service.WorkerFactory
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalHub
import kr.chilpari.board.signal.SignalPollerObserver
import kr.chilpari.board.signal.SystemSignalWatchers
import kr.chilpari.board.update.AndroidPostUpdate
import kr.chilpari.board.update.AndroidUpdater

/**
 * 폴링 포그라운드 서비스(spec-poc2 3-4). 시스템 콜백을 [ServiceController]에 넘기기만 하는 얇은 껍데기다.
 * 결정(시작·멈춤·락·재시작)은 모두 컨트롤러와 순수 클래스에 있고 JVM 시험이 있다.
 *
 * 시작: `startForegroundService`로만 시작한다([start]). 불린 뒤 5초 안에 `startForeground`를 부른다(컨트롤러가 가장 먼저 한다).
 * 멈춤: `stopService`([stop]) 또는 서비스 스스로(연결 코드 없음, bad_token). 어느 길이든 `onDestroy`에서 락을 놓는다.
 */
class BoardService : Service() {
    private var controller: ServiceController? = null
    private var watchers: SystemSignalWatchers? = null
    private var host: MainThreadHost? = null
    private var speech: AndroidSpeech? = null
    private var watchdog: AndroidWatchdogAlarm? = null
    private val updateMain = Handler(Looper.getMainLooper())
    private var store: kr.chilpari.board.settings.SettingsStore? = null
    private var debuggable = false
    private val serviceLog = BoardLog { Log.i(TAG, it) }
    private val factoryFollower = kr.chilpari.board.net.MoveFollower()

    /**
     * 칠판은 며칠씩 켜 두므로 앱 화면이 새로 열릴 때만 확인하면 새 판을 늦게 안다. 몇 시간마다 '하루 한 번' 조용한 확인을 불러
     * (하루가 안 지났으면 아무것도 하지 않는다) 바닥 줄의 `새 버전` 표시가 따라가게 한다. 창·알림·설치는 없다.
     */
    private val quietCheck = object : Runnable {
        override fun run() {
            AndroidUpdater.checkQuietlyIfDue(this@BoardService)
            updateMain.postDelayed(this, QUIET_CHECK_EVERY_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val log = serviceLog
        val store = SettingsStores.create(applicationContext).also { this.store = it }
        debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        watchdog = AndroidWatchdogAlarm(this, log)
        val signals = SignalHub.sink(this)
        signals.record(SignalEvent.ServiceStart)
        AndroidPostUpdate.sync(this) // 업데이트 뒤 첫 실행이면 확인 문구를 남긴다(칠판 화면이 열릴 때 보인다)
        updateMain.postDelayed(quietCheck, QUIET_CHECK_FIRST_MS)
        watchers = SystemSignalWatchers(this, signals, SignalHub.gate(this), foregroundAllowed = debuggable).also { it.start() }
        assemble(store)
    }

    /**
     * 화면 호스트와 컨트롤러를 짠다. 처음([onCreate])과 데이터 이전 ②로 주소가 바뀐 뒤([relaunchAfterMove]) 부른다.
     * 호스트는 저장된 서버 주소의 칠판 화면을 여므로, 주소가 바뀌면 호스트부터 다시 만든다.
     */
    private fun assemble(store: kr.chilpari.board.settings.SettingsStore) {
        val log = serviceLog
        val policy = PlatformPolicy(Build.VERSION.SDK_INT)
        val main = Handler(Looper.getMainLooper())
        val alarm = watchdog ?: AndroidWatchdogAlarm(this, log).also { watchdog = it }
        val signals = SignalHub.sink(this)
        val hostParts = buildHost(store, log, main, debuggable)
        host = hostParts?.host
        speech = hostParts?.speech
        val observer = SignalPollerObserver(signals).let { base -> host?.let { HostObserver(it, base) } ?: base }
        controller = ServiceController(
            settings = PollerSettingsSource { store.readForPoller() },
            factory = DefaultPollerFactory(store, PollerClock { System.currentTimeMillis() }, log, allowLocalCleartext = debuggable, observer = observer, follower = factoryFollower),
            locks = ServiceLocks(AndroidLocks.cpuLock(this), AndroidLocks.wifiLock(this, policy.wifiLockKind()), log),
            foreground = ForegroundNotification(this, policy, log),
            shell = ServiceShell {
                main.post {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            },
            registry = PollerHostHolder.registry,
            newWorker = WorkerFactory { poller, onEnded ->
                val waiter = MonitorWaiter()
                PollWorker(PollLoop(poller, waiter, log), waiter, onEnded)
            },
            log = log,
            onStopped = { reason ->
                // 사람이 고쳐야 하는 까닭이면 감시 알람(#123)도 푼다. 그 밖(밖에서 내려짐 등)은 알람이 다시 시작해 본다.
                if (!ServiceWatchdog.keepsArmedAfter(reason)) alarm.disarm()
                if (reason == StopReason.BAD_TOKEN) main.post { openReconnect(log) }
                if (reason == StopReason.MOVED) main.post { relaunchAfterMove() }
            },
        )
    }

    /**
     * 데이터 이전 ②(design-handover 5-1): 새 주소를 확인해 저장했다. 포그라운드는 그대로 둔 채 옛 호스트를 걷고
     * 새 주소로 호스트·컨트롤러를 다시 짜 곧바로 폴링을 시작한다(서비스를 끝냈다 다시 켜면 백그라운드 시작 제한에 걸릴 수 있다).
     */
    private fun relaunchAfterMove() {
        val s = store ?: return
        if (controller == null) return // 이미 끝나는 중
        ActivitySlot.setListener(null)
        PageHealthSlot.reset()
        host?.stop()
        host = null
        speech?.shutdown()
        speech = null
        assemble(s)
        controller?.onStartCommand(restart = false)
        if (PollerHostHolder.host.state() == HostState.RUNNING) watchdog?.arm()
    }

    /**
     * 연결 코드(토큰)가 서버에서 거부됐다: 저장된 학교·학년·반으로 QR 다시 연결 화면을 연다(spec-board-pairing 2-4).
     * 앱 화면이 앞이면 곧바로, 아니면 알림으로(백그라운드에서 화면을 여는 것이 막힐 수 있다, [SettingsOpenPlan]).
     */
    private fun openReconnect(log: BoardLog) {
        val opener = AndroidSettingsOpener(applicationContext, log)
        val steps = SettingsOpenPlan.plan(
            activityInFront = ActivitySlot.container() != null,
            overlayVisible = false,
            notificationsAllowed = opener.notificationsAllowed(),
        )
        for (step in steps) {
            when (step) {
                OpenStep.START_DIRECT -> opener.startDirect()
                OpenStep.POST_NOTIFICATION -> opener.postNotification()
            }
        }
    }

    /**
     * 오버레이 호스트와 다리를 만든다(spec-poc2 3-2, 3-3). 연결 코드가 없거나 주소가 허용되지 않으면 만들지 않는다
     * (서비스는 곧 멈춘다). 서로 물려 있는 객체는 [BoardHostParts]의 참조로 잇는다. 모든 호스트 호출은 메인 스레드로 넘어간다.
     */
    /** 시험 화면 스냅숏을 앱 전용 파일에 암호화해 둔다(시험 화면 2판). 다리 스레드에서 불리고, 쓰는 일은 작다(16000자 이하). */
    private fun examSnapshotPort(): ExamSnapshotPort {
        val examStore = ExamSnapshotStores.create(applicationContext)
        return ExamSnapshotPort { text -> if (text == null) examStore.clear() else examStore.save(text) }
    }

    private fun buildHost(store: kr.chilpari.board.settings.SettingsStore, log: BoardLog, main: Handler, debuggable: Boolean): BoardHostParts? {
        val serverUrl = (store.readForPoller() as? PollerSettingsResult.Ok)?.settings?.serverUrl ?: return null
        val boardUrl = BoardHostParts.boardUrl(serverUrl, debuggable) ?: return null
        val poster = MainPoster { task -> main.post(task) }
        val scheduler = MainScheduler()
        val ref = BoardHostParts.Ref()
        val sp = AndroidSpeech.create(this, SpeechEvents { id, st -> ref.core?.onSpeechEvent(id, st) }, log)
        val window = arrayOfNulls<OverlayWebViewHost>(1)
        val gate = DisplayGate { id, r -> ref.host?.confirmDrawn(id, r) ?: r(false) }
        val core = BridgeCore(
            poller = PageReadyTap(poster, { window[0]?.pageLoaded() }, LivePollerPort { PollerHostHolder.host.poller() }),
            gate = gate,
            speech = sp,
            host = ref,
            appInfo = AppInfoAssembler(AndroidAppFacts(this, { sp.voiceState() }, { ref.host?.mode?.wire })),
            settings = ScreenSettingsSource { store.readForScreen() },
            log = log,
            infoToken = InfoTokenSource { (store.readForPoller() as? PollerSettingsResult.Ok)?.settings?.token },
            examSnapshot = examSnapshotPort(),
        )
        ref.core = core
        val overlay = OverlayWebViewHost(this, BoardBridge(core), boardUrl, debuggable, scheduler, log, webDebugging = debuggable, screenPageUrl = BuildConfig.SCREEN_PAGE_URL)
        window[0] = overlay
        // 화면이 15초 안에 pageReady를 부르지 않으면 앱 화면이 빈 화면 대신 안내를 보인다(2026-12-31 현장, PageWatch)
        overlay.pageWatch = PageWatch(scheduler) { state ->
            if (state == PageHealth.STUCK) log.log("page stuck webview=${WebViewText.major(currentWebViewVersion()) ?: "unknown"}")
            PageHealthSlot.update(state)
        }
        PageHealthSlot.retry = { overlay.reloadBoard() }
        val controller = HostController(
            window = overlay,
            permission = AndroidOverlayPermission(this),
            screen = AndroidScreenState(this),
            scheduler = scheduler,
            fallback = SoundOnlyNotifier(this),
            log = log,
            activity = ActivityWebViewPort(overlay),
            opener = AndroidSettingsOpener(this, log),
        )
        val host = MainThreadHost(controller, poster)
        ref.host = host
        overlay.onRendererGone = { host.onRendererGone() }
        host.start()
        // 오버레이 권한이 없을 때 앱 화면이 앞에 오면 호출 화면을 거기에 붙인다(앞/뒤가 바뀔 때마다 알림을 받는다).
        ActivitySlot.setListener { host.refresh() }
        return BoardHostParts(host, sp)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // intent가 null이면 시스템이 죽은 서비스를 되살린 것이다(START_STICKY).
        controller?.onStartCommand(restart = intent == null)
        // 도는 동안 감시 알람(#123)을 걸어 둔다. 프로세스가 죽고 시스템의 재시작 예약이 취소돼도 알람이 다시 시작한다.
        if (PollerHostHolder.host.state() == HostState.RUNNING) watchdog?.arm()
        return START_STICKY
    }

    override fun onDestroy() {
        updateMain.removeCallbacks(quietCheck)
        watchers?.stop()
        watchers = null
        SignalHub.sink(this).record(SignalEvent.ServiceStop)
        controller?.onDestroy()
        controller = null
        ActivitySlot.setListener(null)
        PageHealthSlot.reset()
        host?.stop()
        host = null
        speech?.shutdown()
        speech = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "ChilpariService"
        private const val QUIET_CHECK_FIRST_MS = 60_000L
        private const val QUIET_CHECK_EVERY_MS = 6L * 60 * 60 * 1000

        /** `startForegroundService`로 시작한다. 시스템이 지금 시작을 허락하지 않으면(백그라운드 제한) false. */
        fun start(context: Context): Boolean = try {
            context.startForegroundService(Intent(context, BoardService::class.java))
            true
        } catch (e: IllegalStateException) {
            Log.i(TAG, "start refused kind=${e.javaClass.simpleName}")
            false
        }

        /** 서비스를 끝낸다(연결 코드 삭제 때). `stopService`는 백그라운드에서도 허락된다. */
        fun stop(context: Context): Boolean = context.stopService(Intent().setComponent(ComponentName(context, BoardService::class.java)))
    }
}
