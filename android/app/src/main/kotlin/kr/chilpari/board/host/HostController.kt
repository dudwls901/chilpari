package kr.chilpari.board.host

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.net.BoardLog

/** 호스트 상태(시험·로그용, 호출 내용 없음). */
enum class HostState { NO_PERMISSION, DETACHED, ATTACH_FAILED, SMALL, FULL }

/**
 * 호출 화면을 띄우는 호스트의 결정(Android 클래스 없음, spec-poc2 3-2, 3-4, 3-9). 모든 함수는 메인 스레드에서 부른다
 * (글루가 메인 핸들러로 넘긴다). 다리의 [HostPort]와 [DisplayGate]를 함께 구현한다.
 *
 * - 창은 서비스가 소유하고 평소 1x1로 붙여 둔다. 호출이 뜨면 전체 화면으로 키우고 닫히면 줄인다.
 * - [confirmDrawn]은 창이 붙어 있고 전체 크기이며 화면이 켜져 있을 때만 `postVisualStateCallback`을 요청한다.
 *   콜백이 오면 **그 순간에도** 같은 조건이 맞고 요청 뒤 창이 바뀌지 않았을 때만 참을 준다. 시간 안에 안 오면 거짓.
 *   오래된 콜백(줄였거나, 다시 만들었거나, 시간이 지난 것)은 무시한다(거짓 도달 금지, 절대 규칙 8).
 * - 오버레이 권한이 없으면 창을 시도하지 않는다. 앱 화면(Activity)이 앞에 있고 화면이 켜져 있으면 같은 WebView를
 *   그 화면의 틀에 붙여 거기에 띄운다([ActivityPort]). 앱이 앞에 있지 않으면 호출은 [onCallArrived]에서 소리·알림만 낸다
 *   (서버에는 `보드 수신`까지만 남는다. 절대 규칙 8).
 * - 두 방식은 겹치지 않는다: 권한이 있으면 오버레이만, 없으면 앱 화면만 쓴다. 권한이 바뀐 것은 [refresh]가 맞춘다.
 * - 앱 화면 방식의 [confirmDrawn]은 앱 화면이 지금 앞에서 보이고, 화면이 켜져 있고, 호출 화면이 떠 있을 때만 참이다.
 * - 화면이 죽으면([onRendererGone]) WebView를 다시 만들고 작은 창으로 돌아간다. 폴러는 영향이 없다.
 */
class HostController(
    private val window: WindowPort,
    private val permission: OverlayPermission,
    private val screen: ScreenState,
    private val scheduler: Scheduler,
    private val fallback: FallbackNotifier,
    private val log: BoardLog,
    private val activity: ActivityPort = NoActivity,
    private val opener: SettingsOpener = NoOpener,
    private val confirmTimeoutMs: Long = CONFIRM_TIMEOUT_MS,
) : HostPort, DisplayGate {
    private var attached = false
    private var attachFailed = false
    private var activityShown = false

    /** 앱 화면 방식으로 호출 화면이 뜰 수 있는 상태에서 호출이 왔는데 아직 화면에 확인되지 않았다(앞을 벗어나면 소리·알림을 낸다). */
    private var unconfirmedInActivity = false
    private var size = WindowSize.SMALL

    /** 창이 바뀔 때마다 올린다. 이 값이 다르면 그 전에 요청한 확인은 낡은 것이다. */
    private var epoch = 0L

    fun state(): HostState = when {
        !permission.granted() -> HostState.NO_PERMISSION
        attachFailed -> HostState.ATTACH_FAILED
        !attached -> HostState.DETACHED
        size == WindowSize.FULL -> HostState.FULL
        else -> HostState.SMALL
    }

    /** 지금 호출을 띄울 수 있는 곳(B4 '표시 방식'). 오버레이 권한이 있으면 오버레이만, 없으면 앱 화면만 본다. */
    fun mode(): HostMode = when {
        permission.granted() -> if (attached && !attachFailed) HostMode.OVERLAY else HostMode.NONE
        else -> if (activityShown && activity.inFront()) HostMode.ACTIVITY else HostMode.NONE
    }

    /** 서비스가 시작될 때와 권한을 받은 뒤에 부른다. 작은 창을 붙인다(권한이 없으면 앱 화면 방식을 살핀다). */
    fun start() {
        size = WindowSize.SMALL
        epoch += 1
        reconcile()
    }

    /** 앱 화면이 앞으로 오거나 벗어났을 때, 설정 화면에서 돌아와 권한이 바뀌었을 수 있을 때 부른다. */
    fun refresh() = reconcile()

    fun stop() {
        epoch += 1
        if (activityShown) activity.detach()
        if (attached || attachFailed || activityShown) window.detach()
        attached = false
        attachFailed = false
        activityShown = false
        unconfirmedInActivity = false
    }

    override fun setCallVisible(visible: Boolean) {
        val target = if (visible) WindowSize.FULL else WindowSize.SMALL
        if (target == size && (attached || activityShown)) return
        size = target
        epoch += 1
        if (activityShown) return // 앱 화면의 틀은 늘 가득 찬다
        if (!attached) return tryAttach()
        window.resize(WindowSpec.of(size))
    }

    /** 연결 설정 화면. 백그라운드에서 곧바로 여는 것이 막힐 수 있어 방법은 [SettingsOpenPlan]이 고른다. */
    override fun openSettings() {
        val steps = SettingsOpenPlan.plan(
            activityInFront = activity.inFront(),
            overlayVisible = mode() == HostMode.OVERLAY && size == WindowSize.FULL,
            notificationsAllowed = opener.notificationsAllowed(),
        )
        steps.forEach {
            when (it) {
                OpenStep.START_DIRECT -> opener.startDirect()
                OpenStep.POST_NOTIFICATION -> opener.postNotification()
            }
        }
    }

    override fun confirmDrawn(callId: String, result: (Boolean) -> Unit) {
        if (!canShowNow()) return result(false)
        val mine = epoch
        var done = false
        var cancel: () -> Unit = {}
        fun finish(value: Boolean) {
            if (done) return
            done = true
            cancel()
            if (value) unconfirmedInActivity = false
            result(value)
        }
        cancel = scheduler.postDelayed(confirmTimeoutMs) {
            note("confirm_timeout")
            finish(false)
        }
        val drawn = {
            if (!done) {
                if (epoch != mine) {
                    note("confirm_stale")
                    finish(false)
                } else {
                    finish(canShowNow())
                }
            }
        }
        if (permission.granted()) window.requestVisualState(drawn) else activity.requestVisualState(drawn)
    }

    /**
     * 새 호출이 왔을 때(만료 안 된 것). 화면에 띄울 수 없으면 소리·알림만 한 건 낸다. 앱 화면 방식이면 화면이 띄우므로
     * 알리지 않지만, 확인되기 전에 앱이 앞을 벗어나면 그때 알린다.
     */
    fun onCallArrived() {
        when (mode()) {
            HostMode.OVERLAY -> Unit
            HostMode.ACTIVITY -> unconfirmedInActivity = true
            HostMode.NONE -> {
                note("fallback_alert")
                fallback.alertSoundOnly()
            }
        }
    }

    /** WebView 렌더러가 죽었다(`onRenderProcessGone`). 새로 만들어 로드하고 작은 창으로 돌아간다. */
    fun onRendererGone() {
        note("renderer_gone")
        epoch += 1
        size = WindowSize.SMALL
        window.rebuildWebView()
        if (attached) window.resize(WindowSpec.of(WindowSize.SMALL)) else if (!activityShown) tryAttach()
    }

    private fun canShowNow(): Boolean {
        if (!screen.isOn() || size != WindowSize.FULL) return false
        return if (permission.granted()) attached && !attachFailed else activityShown && activity.inFront()
    }

    /** 권한과 앱 화면의 상태에 맞춰 호출 화면을 올릴 곳을 맞춘다. 올릴 곳이 바뀌면 낡은 확인을 버린다(epoch). */
    private fun reconcile() {
        if (permission.granted()) {
            if (activityShown) leaveActivity()
            if (!attached) tryAttach()
            return
        }
        if (attached || attachFailed) { // 권한이 거둬졌다
            window.detach()
            attached = false
            attachFailed = false
            epoch += 1
        }
        if (activity.inFront()) {
            epoch += 1
            val ok = try { activity.attach() } catch (e: Exception) { false }
            activityShown = ok
            if (!ok) note("activity_attach_failed")
        } else {
            if (activityShown) leaveActivity()
            note("no_overlay_permission")
        }
    }

    private fun leaveActivity() {
        activity.detach()
        activityShown = false
        epoch += 1
        if (unconfirmedInActivity) {
            unconfirmedInActivity = false
            note("fallback_alert")
            fallback.alertSoundOnly()
        }
    }

    private fun tryAttach() {
        if (!permission.granted()) {
            attached = false
            attachFailed = false
            return note("no_overlay_permission")
        }
        val ok = try {
            window.attach(WindowSpec.of(size))
        } catch (e: Exception) {
            false
        }
        attached = ok
        attachFailed = !ok
        if (!ok) note("attach_failed")
    }

    private fun note(code: String) = log.log("host $code")

    private object NoActivity : ActivityPort {
        override fun inFront() = false

        override fun attach() = false

        override fun detach() = Unit

        override fun requestVisualState(onDrawn: () -> Unit) = Unit
    }

    private object NoOpener : SettingsOpener {
        override fun startDirect() = Unit

        override fun postNotification() = Unit

        override fun notificationsAllowed() = false
    }

    companion object {
        /** 스파이크 #84: 그려짐 콜백은 보통 150ms 안에 온다. 여유를 두어 2초. */
        const val CONFIRM_TIMEOUT_MS = 2_000L
    }
}
