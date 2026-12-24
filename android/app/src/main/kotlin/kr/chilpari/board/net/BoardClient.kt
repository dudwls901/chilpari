package kr.chilpari.board.net

import kr.chilpari.board.logic.ReportAction
import kr.chilpari.board.logic.ReportPolicy
import kr.chilpari.board.logic.ReportResult as PolicyResult

/** 보고를 재시도까지 마친 결과. [tries]는 실제로 보낸 횟수. */
class ReportResult(val result: ApiResult, val tries: Int) {
    override fun toString(): String = "ReportResult(result=$result, tries=$tries)"
}

/**
 * 서비스의 폴러가 쓰는 입구. 폴링은 한 번만 시도하고(실패 간격은 폴러의 몫),
 * 보고는 [ReportPolicy](logic)의 판단에 따라 2초, 4초를 쉬며 최대 3번 보낸다(3번째 실패는 정책이 DROP).
 * 서버가 거부한 것(만료, 없는 호출, 잘못된 연결 코드 등)은 정책이 DROP으로 판단하므로 다시 보내지 않는다.
 */
class BoardClient(
    private val transport: Transport,
    private val sleeper: Sleeper,
    private val log: BoardLog,
) {
    fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult = transport.poll(grade, classNo, cursor)

    fun report(callId: String, stage: String, displayState: String): ReportResult {
        var tries = 0
        while (true) {
            tries += 1
            val result = transport.report(callId, stage, displayState)
            val outcome = if (result.isNetworkFailure) PolicyResult.NoResponse else PolicyResult.Response(result.ok, result.error)
            when (ReportPolicy.decide(outcome, tries)) {
                ReportAction.DONE -> return ReportResult(result, tries)
                ReportAction.DROP -> {
                    log.log("report id=" + callId.take(HttpBoardTransport.ID_LOG_CHARS) + " dropped tries=$tries")
                    return ReportResult(result, tries)
                }
                ReportAction.RETRY -> {
                    try {
                        sleeper.sleep(ReportPolicy.retryDelayMs(tries))
                    } catch (e: InterruptedException) {
                        Thread.currentThread().interrupt()
                        return ReportResult(result, tries)
                    }
                }
            }
        }
    }
}
