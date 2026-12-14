package kr.chilpari.board.net

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.MalformedURLException
import java.net.URL
import org.json.JSONException
import org.json.JSONObject

/**
 * 플랫폼 HttpURLConnection으로 웹앱의 doPost에 JSON을 보낸다(외부 HTTP 라이브러리 없음).
 * - 토큰은 JSON 본문으로만 보낸다. 주소·헤더에는 넣지 않는다.
 * - 구글 웹앱은 POST에 302로 답하고 새 주소에서 GET으로 본문을 준다. 리다이렉트는 직접 따라가며
 *   (자동 따라가기는 끔) 매번 [EndpointRules]로 목적지를 검사한다. GET에는 본문도 토큰도 없다.
 * - 예외 문구에는 주소·토큰이 들어갈 수 있어서 어디에도 쓰지 않고 오류 코드로만 바꾼다.
 */
class HttpBoardTransport(
    serverUrl: String,
    private val token: String,
    private val log: BoardLog,
    private val allowLocalCleartext: Boolean = false,
    private val connectTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
    private val readTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
) : Transport {
    private val endpoint: URL? = try {
        URL(serverUrl).takeIf { EndpointRules.isAllowedEndpoint(it, allowLocalCleartext) }
    } catch (e: MalformedURLException) {
        null
    }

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

    private fun post(json: JSONObject): ApiResult {
        val first = endpoint ?: return ApiResult.serverError()
        return try {
            exchange(first, json.toString().toByteArray(Charsets.UTF_8))
        } catch (e: IOException) {
            ApiResult.network()
        } catch (e: RuntimeException) {
            ApiResult.serverError()
        }
    }

    private fun exchange(first: URL, payload: ByteArray): ApiResult {
        var url = first
        var sendBody = true
        for (hop in 0..MAX_REDIRECTS) {
            val conn = url.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.useCaches = false
                conn.connectTimeout = connectTimeoutMs
                conn.readTimeout = readTimeoutMs
                conn.setRequestProperty("Accept", "application/json")
                if (sendBody) {
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    conn.setFixedLengthStreamingMode(payload.size)
                    conn.outputStream.use { it.write(payload) }
                } else {
                    conn.requestMethod = "GET"
                }
                val code = conn.responseCode
                if (code in REDIRECT_CODES) {
                    val location = conn.getHeaderField("Location") ?: return ApiResult.serverError()
                    val next = try {
                        URL(url, location)
                    } catch (e: MalformedURLException) {
                        return ApiResult.serverError()
                    }
                    if (!EndpointRules.isAllowedRedirect(first, next, allowLocalCleartext)) return ApiResult.serverError()
                    url = next
                    sendBody = false // 리다이렉트 뒤는 GET: 토큰이 든 본문을 다시 보내지 않는다.
                    continue
                }
                if (code != HttpURLConnection.HTTP_OK) return ApiResult.serverError()
                val text = readLimited(conn.inputStream) ?: return ApiResult.serverError()
                return try {
                    ApiResult.fromJson(JSONObject(text))
                } catch (e: JSONException) {
                    ApiResult.serverError()
                }
            } finally {
                conn.disconnect()
            }
        }
        return ApiResult.serverError() // 리다이렉트가 너무 많다.
    }

    /** 한도를 넘으면 null. */
    private fun readLimited(input: InputStream): String? {
        input.use {
            val out = ByteArrayOutputStream()
            val buf = ByteArray(4096)
            while (true) {
                val n = it.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                if (out.size() > MAX_RESPONSE_BYTES) return null
            }
            return out.toString(Charsets.UTF_8.name())
        }
    }

    companion object {
        const val DEFAULT_TIMEOUT_MS = 10_000
        const val MAX_REDIRECTS = 5
        const val MAX_RESPONSE_BYTES = 1024 * 1024
        const val ID_LOG_CHARS = 8

        // 301/302/303은 GET으로 바꿔 따라간다. 본문을 보존하는 307/308은 지원하지 않는다(server_error).
        private val REDIRECT_CODES = setOf(301, 302, 303)
    }
}
