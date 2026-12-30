package kr.chilpari.board.host

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.net.BoardLog

/** 호스트 상태(시험·로그용, 호출 내용 없음). */
enum class HostState { ACTIVITY, NO_PERMISSION, DETACHED, ATTACH_FAILED, SMALL, FULL }

/**
 * 호출 화면을 띄우는 호스트의 결정(Android 클래스 없음, spec-poc2 3-2, 3-4, 3-9). 모든 함수는 메인 스레드에서 부른다
 * (글루가 메인 핸들러로 넘긴다). 다리의 [HostPort]와 [DisplayGate]를 함께 구현한다.
 *
 * - 창은 서비스가 소유하고 평소 1x1로 붙여 둔다. 호출이 뜨면 전체 화면으로 키우고 닫히면 줄인다.
 * - [confirmDrawn]은 창이 붙어 있고 전체 크기이며 화면이 켜져 있을 때만 `postVisualStateCallback`을 요청한다.
 *   콜백이 오면 **그 순간에도** 같은 조건이 맞고 요청 뒤 창이 바뀌지 않았을 때만 참을 준다. 시간 안에 안 오면 거짓.
 *   오래된 콜백(줄였거나, 다시 만들었거나, 시간이 지난 것)은 무시한다(거짓 도달 금지, 절대 규칙 8).
 * - 오버레이 방식은 그려짐 콜백만으로는 모자란다: 설정 앱처럼 다른 앱의 오버레이를 숨기는 화면이 앞에 있으면 창은 붙어 있고
 *   그려짐 콜백도 오지만 화면에는 없다(#245). 그래서 그려진 뒤 전체 크기 창이 **창 초점**을 받을 때까지 같은 시간 안에서 기다린다
 *   ([WindowPort.awaitFocus]). 시스템은 숨긴 창에 초점을 주지 않는다. 초점이 오지 않으면 거짓이고 `RECEIVED`까지만 남는다.
 * - 앱 화면(MainActivity)이 앞에 있으면 권한과 상관없이 같은 WebView를 그 화면의 틀에 붙여 대기 화면과 호출을 거기에
 *   띄운다([ActivityPort]). 오버레이 창이 붙어 있었으면 창만 떼고(WebView는 살린다) 옮긴다. 권한이 있을 때 오버레이만 쓰면
 *   평소 창이 1x1이라 앱 화면이 비어 보인다(2026-12-30 A13 칠판).
 * - 앱이 앞에 있지 않으면: 권한이 있으면 오버레이 창(평소 1x1, 호출 중이면 전체)으로 옮기고, 없으면 창을 시도하지 않고
 *   호출은 [onCallArrived]에서 소리·알림만 낸다(서버에는 `보드 수신`까지만 남는다. 절대 규칙 8).
 * - 두 곳은 겹치지 않는다(WebView는 하나). 앞/뒤와 권한이 바뀐 것은 [refresh]가 맞추고, 옮길 때마다 epoch를 올린다.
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
        activityShown -> HostState.ACTIVITY
        !permission.granted() -> HostState.NO_PERMISSION
        attachFailed -> HostState.ATTACH_FAILED
        !attached -> HostState.DETACHED
        size == WindowSize.FULL -> HostState.FULL
        else -> HostState.SMALL
    }

    /** 지금 호출을 띄울 수 있는 곳(B4 '표시 방식'). 앱 화면이 앞이면 앱 화면, 아니면 권한이 있을 때 오버레이. */
    fun mode(): HostMode = when {
        activityShown -> if (activity.inFront()) HostMode.ACTIVITY else HostMode.NONE
        permission.granted() && attached && !attachFailed -> HostMode.OVERLAY
        else -> HostMode.NONE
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
        window.detach() // 어디에도 붙지 않은 WebView가 남아 있을 수 있다(권한이 거둬진 뒤 등). 없으면 아무것도 하지 않는다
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
        var waitingFocus = false
        cancel = scheduler.postDelayed(confirmTimeoutMs) {
            // 그려졌는데 초점이 끝내 오지 않았다: 시스템이 오버레이를 숨긴 것으로 본다(#245)
            note(if (waitingFocus) "confirm_no_focus" else "confirm_timeout")
            finish(false)
        }
        fun fresh(): Boolean {
            if (done) return false
            if (epoch == mine) return true
            note("confirm_stale")
            finish(false)
            return false
        }
        if (activityShown) {
            activity.requestVisualState { if (fresh()) finish(canShowNow()) }
            return
        }
        window.requestVisualState {
            if (fresh()) {
                if (!canShowNow()) {
                    finish(false)
                } else {
                    // 그려졌어도 시스템이 창을 숨겼을 수 있다. 초점이 오면(창이 실제로 보이면) 참. 안 오면 위의 시간 초과가 거짓을 준다.
                    waitingFocus = true
                    window.awaitFocus { if (fresh()) finish(canShowNow()) }
                }
            }
        }
    }

    /**
     * 새 호출이 왔을 때(만료 안 된 것). 화면에 띄울 수 없으면 소리·알림만 한 건 낸다. 앱 화면 방식이면 화면이 띄우므로
     * 알리지 않지만, 확인되기 전에 앱이 앞을 벗어나 오버레이로도 띄울 수 없으면(권한 없음·창 실패) 그때 알린다.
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
        if (activityShown) return activity.inFront()
        return permission.granted() && attached && !attachFailed
    }

    /**
     * 앱 화면의 앞/뒤와 권한에 맞춰 WebView를 둘 곳을 맞춘다. 앱 화면이 앞이면 앱 화면(권한과 상관없이), 아니면 권한이
     * 있을 때 오버레이 창, 둘 다 아니면 어디에도 붙이지 않는다. 올릴 곳이 바뀌면 낡은 확인을 버린다(epoch).
     */
    private fun reconcile() {
        val granted = permission.granted()
        if (!granted && (attached || attachFailed)) { // 권한이 거둬졌다: 창만 뗀다(WebView는 앱 화면에서 다시 쓸 수 있다)
            if (attached) window.removeWindow()
            attached = false
            attachFailed = false
            epoch += 1
        }
        if (activity.inFront()) {
            if (attached) { // 오버레이에서 앱 화면으로 옮긴다
                window.removeWindow()
                attached = false
            }
            attachFailed = false
            epoch += 1
            val ok = try { activity.attach() } catch (e: Exception) { false }
            activityShown = ok
            if (ok) return
            note("activity_attach_failed")
            if (granted) tryAttach() // 앱 화면에 못 붙이면 오버레이로라도 띄운다
            return
        }
        if (activityShown) leaveActivity()
        if (granted) {
            if (!attached) tryAttach() // 호출 중이었으면 전체 크기로 붙는다(size를 그대로 쓴다)
        } else {
            note("no_overlay_permission")
        }
        alertIfUnshown()
    }

    private fun leaveActivity() {
        activity.detach()
        activityShown = false
        epoch += 1
    }

    /** 앱 화면에서 확인되기 전에 앞을 벗어난 호출이 있는데 오버레이로도 띄우지 못하면 소리·알림 한 건. */
    private fun alertIfUnshown() {
        if (!unconfirmedInActivity) return
        unconfirmedInActivity = false
        if (mode() == HostMode.OVERLAY) return // 오버레이가 이어받아 띄운다. 옮기기 전의 확인은 낡아 거짓이다(덜 보고)
        note("fallback_alert")
        fallback.alertSoundOnly()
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
