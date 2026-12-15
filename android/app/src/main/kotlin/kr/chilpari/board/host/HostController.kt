package kr.chilpari.board.host

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.net.BoardLog

/** 호스트 상태(시험·로그용, 호출 내용 없음). */
enum class HostState { NO_PERMISSION, DETACHED, ATTACH_FAILED, SMALL, FULL }

/**
 * 오버레이 창 호스트의 결정(Android 클래스 없음, spec-poc2 3-2, 3-4, 3-9). 모든 함수는 메인 스레드에서 부른다
 * (글루가 메인 핸들러로 넘긴다). 다리의 [HostPort]와 [DisplayGate]를 함께 구현한다.
 *
 * - 창은 서비스가 소유하고 평소 1x1로 붙여 둔다. 호출이 뜨면 전체 화면으로 키우고 닫히면 줄인다.
 * - [confirmDrawn]은 창이 붙어 있고 전체 크기이며 화면이 켜져 있을 때만 `postVisualStateCallback`을 요청한다.
 *   콜백이 오면 **그 순간에도** 같은 조건이 맞고 요청 뒤 창이 바뀌지 않았을 때만 참을 준다. 시간 안에 안 오면 거짓.
 *   오래된 콜백(줄였거나, 다시 만들었거나, 시간이 지난 것)은 무시한다(거짓 도달 금지, 절대 규칙 8).
 * - 오버레이 권한이 없으면 창을 시도하지 않는다. 호출은 [onCallArrived]에서 소리·알림만 낸다.
 * - 화면이 죽으면([onRendererGone]) WebView를 다시 만들고 작은 창으로 돌아간다. 폴러는 영향이 없다.
 */
class HostController(
    private val window: WindowPort,
    private val permission: OverlayPermission,
    private val screen: ScreenState,
    private val scheduler: Scheduler,
    private val fallback: FallbackNotifier,
    private val log: BoardLog,
    private val confirmTimeoutMs: Long = CONFIRM_TIMEOUT_MS,
) : HostPort, DisplayGate {
    private var attached = false
    private var attachFailed = false
    private var size = WindowSize.SMALL

    /** 창이 바뀔 때마다 올린다. 이 값이 다르면 그 전에 요청한 확인은 낡은 것이다. */
    private var epoch = 0L
    private var openSettingsAction: () -> Unit = {}

    fun onOpenSettings(action: () -> Unit) {
        openSettingsAction = action
    }

    fun state(): HostState = when {
        !permission.granted() -> HostState.NO_PERMISSION
        attachFailed -> HostState.ATTACH_FAILED
        !attached -> HostState.DETACHED
        size == WindowSize.FULL -> HostState.FULL
        else -> HostState.SMALL
    }

    /** 서비스가 시작될 때와 권한을 받은 뒤에 부른다. 작은 창을 붙인다. */
    fun start() {
        size = WindowSize.SMALL
        epoch += 1
        tryAttach()
    }

    fun stop() {
        epoch += 1
        if (attached) window.detach()
        attached = false
    }

    override fun setCallVisible(visible: Boolean) {
        val target = if (visible) WindowSize.FULL else WindowSize.SMALL
        if (target == size && attached) return
        size = target
        epoch += 1
        if (!attached) return tryAttach()
        window.resize(WindowSpec.of(size))
    }

    override fun openSettings() = openSettingsAction()

    override fun confirmDrawn(callId: String, result: (Boolean) -> Unit) {
        if (!canShowNow()) return result(false)
        val mine = epoch
        var done = false
        var cancel: () -> Unit = {}
        fun finish(value: Boolean) {
            if (done) return
            done = true
            cancel()
            result(value)
        }
        cancel = scheduler.postDelayed(confirmTimeoutMs) {
            note("confirm_timeout")
            finish(false)
        }
        window.requestVisualState {
            if (done) return@requestVisualState
            if (epoch != mine) {
                note("confirm_stale")
                return@requestVisualState finish(false)
            }
            finish(canShowNow())
        }
    }

    /** 새 호출이 왔을 때(만료 안 된 것). 화면에 띄울 수 없으면 소리·알림만 한 건 낸다. */
    fun onCallArrived() {
        if (!permission.granted() || !attached || attachFailed) {
            note("fallback_alert")
            fallback.alertSoundOnly()
        }
    }

    /** WebView 렌더러가 죽었다(`onRenderProcessGone`). 새로 만들어 로드하고 작은 창으로 돌아간다. */
    fun onRendererGone() {
        note("renderer_gone")
        epoch += 1
        size = WindowSize.SMALL
        window.rebuildWebView()
        if (attached) window.resize(WindowSpec.of(WindowSize.SMALL)) else tryAttach()
    }

    private fun canShowNow(): Boolean = permission.granted() && attached && !attachFailed &&
        size == WindowSize.FULL && screen.isOn()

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

    companion object {
        /** 스파이크 #84: 그려짐 콜백은 보통 150ms 안에 온다. 여유를 두어 2초. */
        const val CONFIRM_TIMEOUT_MS = 2_000L
    }
}
