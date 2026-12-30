package kr.chilpari.board.host

import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.HostPort
import kr.chilpari.board.bridge.PollerPort
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.ConfirmResult
import kr.chilpari.board.poller.PollerObserver
import kr.chilpari.board.poller.ReportOutcome
import org.json.JSONObject

/** 메인 스레드로 일을 넘긴다. 시험에서는 줄에 쌓는 가짜로 바꾼다. */
fun interface MainPoster {
    fun post(task: () -> Unit)
}

/**
 * [HostController]는 메인 스레드 전용이다. 다리(JS 스레드)와 폴러(구동 스레드)는 이 껍데기로만 부른다:
 * 모든 호출을 메인 스레드로 넘기고, 게이트 답([DisplayGate.confirmDrawn]의 `result`)은 컨트롤러가 메인에서 준다.
 */
class MainThreadHost(private val controller: HostController, private val poster: MainPoster) : HostPort, DisplayGate {
    /** B4 '표시 방식'용 값. 컨트롤러는 메인 스레드 전용이라 메인에서 바뀔 때마다 이 값에 옮겨 두고 다른 스레드는 이것만 읽는다. */
    @Volatile
    var mode: HostMode = HostMode.NONE
        private set

    private fun onMain(task: () -> Unit) = poster.post {
        task()
        mode = controller.mode()
    }

    override fun setCallVisible(visible: Boolean) {
        kr.chilpari.board.update.CallScreen.visible = visible // 업데이트 확인 문구·알림음이 호출 중에 나오지 않게
        onMain { controller.setCallVisible(visible) }
    }

    override fun openSettings() = onMain { controller.openSettings() }

    override fun confirmDrawn(callId: String, result: (Boolean) -> Unit) =
        poster.post { controller.confirmDrawn(callId, result) }

    fun start() = onMain { controller.start() }

    fun stop() {
        kr.chilpari.board.update.CallScreen.visible = false
        onMain { controller.stop() }
    }

    /** 앱 화면이 앞으로 오거나 벗어났다, 또는 권한이 바뀌었을 수 있다. */
    fun refresh() = onMain { controller.refresh() }

    fun onCallArrived() = onMain { controller.onCallArrived() }

    fun onRendererGone() {
        kr.chilpari.board.update.CallScreen.visible = false // 화면을 다시 만들면 작은 창(호출 화면 없음)에서 시작한다
        onMain { controller.onRendererGone() }
    }
}

/** 폴러가 새 호출을 받았다고 알리면 호스트에 알린다(화면에 못 띄울 때의 소리·알림용). 호출 내용은 지나가지 않는다. */
class HostObserver(private val host: MainThreadHost, private val next: PollerObserver = PollerObserver.NONE) : PollerObserver {
    override fun onPoll(ok: Boolean, durationMs: Long, error: String?, serverMinusDeviceMs: Long?) =
        next.onPoll(ok, durationMs, error, serverMinusDeviceMs)

    override fun onCallReceived(callId: String) {
        next.onCallReceived(callId)
        host.onCallArrived()
    }

    override fun onReport(callId: String, stage: String, outcome: ReportOutcome) = next.onReport(callId, stage, outcome)
}

/**
 * 서비스가 도는 동안의 폴러에 다리를 잇는다. 폴러가 없으면(시작 전·멈춤) 빈 값/거절로 답한다.
 * 화면이 이미 떠 있는 동안 서비스가 멈추면 `STOPPED`를 돌려 `DISPLAYED`가 나가지 않는다.
 */
class LivePollerPort(private val current: () -> BoardPoller?) : PollerPort {
    override fun onPageReady(shownSeq: Long) { current()?.let { BoardPollerPortFor(it).onPageReady(shownSeq) } }

    override fun takePollEvents(): List<JSONObject> = current()?.let { BoardPollerPortFor(it).takePollEvents() } ?: emptyList()

    override fun saveShownSeq(seq: Long) { current()?.let { BoardPollerPortFor(it).saveShownSeq(seq) } }

    override fun resetCursor() { current()?.let { BoardPollerPortFor(it).resetCursor() } }

    override fun claimShown(callId: String): ConfirmResult = current()?.let { BoardPollerPortFor(it).claimShown(callId) } ?: ConfirmResult.STOPPED

    override fun confirmDrawn(callId: String): ConfirmResult =
        current()?.let { BoardPollerPortFor(it).confirmDrawn(callId) } ?: ConfirmResult.STOPPED
}

@Suppress("FunctionName")
private fun BoardPollerPortFor(p: BoardPoller): PollerPort = kr.chilpari.board.bridge.BoardPollerPort(p)

/** 화면 로드 성공 판정: 화면이 `pageReady`를 불렀다는 것은 보드 화면이 떴다는 뜻이다. */
class PageReadyTap(private val poster: MainPoster, private val onLoaded: () -> Unit, private val next: PollerPort) : PollerPort by next {
    override fun onPageReady(shownSeq: Long) {
        poster.post(onLoaded)
        next.onPageReady(shownSeq)
    }
}

/** 서비스가 만든 호스트 묶음. */
class BoardHostParts(val host: MainThreadHost, val speech: kr.chilpari.board.speech.AndroidSpeech) {
    /** 서로 물린 객체(다리 ↔ 호스트)를 잇는 참조. 다리가 만들어진 뒤에 채운다. 호스트가 없으면 안전하게 거절한다. */
    class Ref : HostPort {
        @Volatile var host: MainThreadHost? = null
        @Volatile var core: kr.chilpari.board.bridge.BridgeCore? = null

        override fun setCallVisible(visible: Boolean) { host?.setCallVisible(visible) }

        override fun openSettings() { host?.openSettings() }
    }

    companion object {
        /** 연결 코드의 서버 주소로 보드 화면 주소를 만든다. 허용되지 않은 주소면 null. */
        fun boardUrl(serverUrl: String, allowLocalCleartext: Boolean): String? = BoardPage.urlFor(serverUrl, allowLocalCleartext)
    }
}
