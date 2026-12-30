package kr.chilpari.board.service

import kr.chilpari.board.poller.BoardPoller

/** 서비스가 멈춘 까닭. 다음에 무엇을 해야 하는지 화면이 알 수 있게 가른다. 연결 코드·호출 내용은 담지 않는다. */
enum class StopReason {
    /** 연결 코드가 서버에서 거부됨(`bad_token`). 새 코드를 넣어야 한다. */
    BAD_TOKEN,

    /** 저장된 연결 설정이 없다(코드를 지웠거나 처음 실행). */
    NOT_CONFIGURED,

    /** 저장돼 있으나 읽을 수 없다(키 사라짐 등). 코드를 다시 넣어야 한다. */
    UNREADABLE,

    /** 폴러를 만들지 못했다(설정 값이 맞지 않음). */
    START_FAILED,

    /** 시스템이 상시 알림 시작을 허락하지 않았다. */
    FOREGROUND_DENIED,

    /** 구동 루프가 스스로 끝났다. */
    LOOP_ENDED,

    /** 밖에서 서비스를 끝냈다(`stopService`: 연결 코드 삭제 등, 또는 시스템이 내렸다). */
    STOPPED_EXTERNALLY,

    /** 데이터 이전 ②: 새 주소를 확인해 저장했다. 서비스는 끝내지 않고 새 주소로 호스트·폴러를 다시 짠다. */
    MOVED,
}

enum class HostState {
    /** 아직 한 번도 시작하지 않았다. */
    IDLE,

    RUNNING,

    STOPPED,
}

/**
 * 다리 객체(#86)가 서비스 쪽 폴러를 읽는 자리. 서비스와 WebView는 같은 프로세스에 있으므로 바인더 없이 읽는다.
 * 다리는 [poller]의 `onPageReady`·`takeEvents`·`onScreenClaimsShown`·`saveShownSeq`·`resetCursor`·`status`를 부른다.
 * 토큰은 폴러에도 이 인터페이스에도 없다.
 */
interface PollerHost {
    fun state(): HostState

    /** 서비스가 도는 동안의 폴러. 멈췄거나 시작 전이면 null(다리는 빈 값으로 답한다). */
    fun poller(): BoardPoller?

    /** 마지막으로 멈춘 까닭. 아직 멈춘 적 없으면 null. */
    fun lastStopReason(): StopReason?
}

/** [PollerHost]의 구현. 서비스(컨트롤러)만 쓴다. */
class HostRegistry : PollerHost {
    private val lock = Any()
    private var state = HostState.IDLE
    private var poller: BoardPoller? = null
    private var reason: StopReason? = null

    override fun state(): HostState = synchronized(lock) { state }

    override fun poller(): BoardPoller? = synchronized(lock) { poller }

    override fun lastStopReason(): StopReason? = synchronized(lock) { reason }

    fun publishRunning(p: BoardPoller) = synchronized(lock) {
        state = HostState.RUNNING
        poller = p
        reason = null
    }

    fun publishStopped(r: StopReason) = synchronized(lock) {
        state = HostState.STOPPED
        poller = null
        reason = r
    }
}

/** 프로세스 안에서 하나뿐인 호스트. 서비스가 [registry]에 올리고 다리는 [host]로 읽는다. */
object PollerHostHolder {
    val registry = HostRegistry()

    val host: PollerHost get() = registry
}
