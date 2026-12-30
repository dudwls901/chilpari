package kr.chilpari.board.poller

/** 기기 시계(UTC 밀리초). 서비스는 System.currentTimeMillis, 시험은 가짜 시계를 쓴다. */
fun interface PollerClock {
    fun nowMs(): Long
}

/**
 * 폴러가 기억해야 하는 것(띄운 마지막 순번). 실제 구현은 SettingsStore를 반(학년·반)에 묶어 감싼다.
 * 이 포트에는 토큰이 지나가지 않는다.
 */
interface PollerStorage {
    fun loadShownSeq(): Long

    fun saveShownSeq(seq: Long)

    /** 서버 lastSeq가 기억한 순번보다 작으면 기억을 버리고 true. */
    fun discardShownSeqIfServerBehind(serverLastSeq: Long): Boolean
}

/** 서비스가 알아야 할 때만 부르는 알림. 기본 구현은 아무 일도 하지 않는다. */
interface PollerListener {
    /** 연결 코드가 더는 맞지 않는다(bad_token). 폴링은 멈췄고 코드를 다시 넣어야 한다. */
    fun onNeedsReconnect() {}

    /** 지금 바로 해야 할 일이 생겼다(확인된 DISPLAYED 보고). 구동 루프가 기다리고 있으면 깨운다. */
    fun onWorkAvailable() {}

    /** 데이터 이전 ②: 옛 서버가 알려 준 새 주소를 boardKnow로 확인하고 저장했다. 서비스가 새 주소로 다시 짠다. */
    fun onMoved() {}
}

/** 폴러 상태. */
enum class PollerState { RUNNING, NEEDS_RECONNECT }

/** 폴러 설정. 토큰은 여기 없다(전송 쪽이 쥔다). */
data class PollerConfig(val grade: Int, val classNo: Int, val intervalSec: Int = 3) {
    init {
        require(grade >= 1 && classNo >= 1 && intervalSec >= 1)
    }
}

/** 폴러 상태 스냅샷(진단·시험용). 토큰·호출 내용은 담지 않는다. */
data class PollerStatus(
    val state: PollerState,
    val cursor: Long,
    val shownSeq: Long,
    val consecutiveFailures: Int,
    val pendingReports: Int,
    val pendingEvents: Int,
)

/** 화면 확인이 `DISPLAYED` 보고로 이어졌는지. ACCEPTED 말고는 아무것도 보내지 않는다. */
enum class ConfirmResult { ACCEPTED, NOT_CLAIMED, NOT_DELIVERED, ALREADY_REPORTED, STOPPED }
