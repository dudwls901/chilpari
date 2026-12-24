package kr.chilpari.board.poller

/** 보고 한 번의 결과(폴러가 정책으로 정한 것). */
enum class ReportOutcome { OK, RETRY, DROPPED }

/**
 * 폴러 안에서 일어난 일을 바깥(신호 기록기)에 알리는 한 방향 통로. 기본 구현은 아무 일도 하지 않는다.
 *
 * 여기에는 호출 내용(이름·장소·메시지)이 지나가지 않는다: 호출 ID(받는 쪽이 앞 8자만 쓴다), 단계, 결과, 시간만이다.
 * 구현이 던지는 예외는 폴러가 삼킨다(관찰이 폴링을 막을 수 없다). 폴러의 잠금 안에서 불리므로 오래 걸리면 안 된다.
 */
interface PollerObserver {
    /**
     * 폴링 한 번이 끝났다. [error]는 실패일 때의 오류 코드. [serverMinusDeviceMs]는 응답이 서버 시각을 실었을 때
     * 서버 시계 - 기기 시계.
     */
    fun onPoll(ok: Boolean, durationMs: Long, error: String?, serverMinusDeviceMs: Long?) {}

    /** 만료되지 않은 새 호출을 처음 받았다(호출마다 한 번). */
    fun onCallReceived(callId: String) {}

    /** 보고 시도 한 번이 끝났다. [stage]는 `RECEIVED`/`DISPLAYED`. */
    fun onReport(callId: String, stage: String, outcome: ReportOutcome) {}

    companion object {
        val NONE: PollerObserver = object : PollerObserver {}
    }
}
