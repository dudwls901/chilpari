package kr.chilpari.board.net

import java.net.URL
import org.json.JSONObject

/**
 * 플랫폼 HttpURLConnection으로 웹앱의 doPost에 JSON을 보낸다(외부 HTTP 라이브러리 없음).
 * - 토큰은 JSON 본문으로만 보낸다. 주소·헤더에는 넣지 않는다.
 * - 요청·리다이렉트·응답 읽기는 [JsonHttp]가 한다(리다이렉트 뒤 GET에는 본문도 토큰도 없다, 예외 문구는 오류 코드로만).
 */
class HttpBoardTransport(
    serverUrl: String,
    private val token: String,
    private val log: BoardLog,
    private val allowLocalCleartext: Boolean = false,
    private val connectTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
    private val readTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
) : Transport {
    private val http = JsonHttp(allowLocalCleartext, connectTimeoutMs, readTimeoutMs)
    private val endpoint: URL? = http.endpoint(serverUrl)

    override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
        val body = JSONObject()
            .put("action", "boardPoll")
            .put("token", token)
            .put("grade", grade)
            .put("class", classNo)
            .put("cursor", cursor)
        val result = post(body)
        log.log("poll " + describe(result))
        return result
    }

    override fun report(callId: String, stage: String, displayState: String): ApiResult {
        val body = JSONObject()
            .put("action", "boardReport")
            .put("token", token)
            .put("callId", callId)
            .put("stage", stage)
            .put("displayState", displayState)
        val result = post(body)
        log.log("report id=" + callId.take(ID_LOG_CHARS) + " " + describe(result))
        return result
    }

    private fun describe(result: ApiResult): String =
        if (result.ok) "ok" else "error=" + (result.error ?: "none")

    private fun post(json: JSONObject): ApiResult = http.post(endpoint, json)

    companion object {
        const val DEFAULT_TIMEOUT_MS = JsonHttp.DEFAULT_TIMEOUT_MS
        const val MAX_REDIRECTS = JsonHttp.MAX_REDIRECTS
        const val MAX_RESPONSE_BYTES = JsonHttp.MAX_RESPONSE_BYTES
        const val ID_LOG_CHARS = 8
    }
}
