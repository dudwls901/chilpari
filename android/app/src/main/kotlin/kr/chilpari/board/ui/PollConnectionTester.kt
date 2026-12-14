package kr.chilpari.board.ui

import kr.chilpari.board.logic.ConnectionCode
import kr.chilpari.board.logic.ConnectionCodeResult
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.BoardClient
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.net.Sleeper
import kr.chilpari.board.net.Transport
import kr.chilpari.board.settings.PollerSettingsResult

/**
 * 연결 테스트: `boardPoll`을 [BoardClient]로 한 번만 보낸다(커서 0, 재시도 없음).
 * 새 코드가 없으면 저장된 코드를 쓴다. 토큰·주소는 전송에만 넘기고 어디에도 남기지 않는다(로그 없음).
 */
class PollConnectionTester(
    private val stored: () -> PollerSettingsResult,
    private val transportFor: (serverUrl: String, token: String) -> Transport,
) : ConnectionTester {
    override fun test(code: String?, grade: Int, klass: Int): TestOutcome {
        val url: String
        val token: String
        if (code.isNullOrBlank()) {
            val s = stored()
            if (s !is PollerSettingsResult.Ok) return TestOutcome.NEED_CODE
            url = s.settings.serverUrl
            token = s.settings.token
        } else {
            val parsed = ConnectionCode.parse(code) as? ConnectionCodeResult.Ok ?: return TestOutcome.BAD_CODE
            url = parsed.serverUrl
            token = parsed.token
        }
        val client = BoardClient(transportFor(url, token), Sleeper { }, BoardLog { })
        return outcomeOf(client.poll(grade, klass, 0L))
    }

    internal fun outcomeOf(r: ApiResult): TestOutcome {
        if (r.ok) return TestOutcome.PASSED
        return when (r.error) {
            "bad_token" -> TestOutcome.BAD_TOKEN
            "bad_request" -> TestOutcome.BAD_CLASS
            "not_ready" -> TestOutcome.NOT_READY
            "network" -> TestOutcome.NETWORK
            "server_error", "busy" -> TestOutcome.SERVER_ERROR
            else -> TestOutcome.OTHER
        }
    }
}
