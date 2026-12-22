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
 * 구글 웹앱과 JSON을 주고받는 한 번의 요청(외부 HTTP 라이브러리 없음). 보드 폴링([HttpBoardTransport])과
 * 칠판 QR 연결(학교 서버 `pairClasses`/`pairStart`/`pairClaim`, 공개 학교 목록 검색)이 같이 쓴다.
 * - 구글 웹앱은 302로 답하고 새 주소에서 GET으로 본문을 준다. 리다이렉트는 직접 따라가며(자동 따라가기는 끔)
 *   매번 [EndpointRules]로 목적지를 검사한다. 리다이렉트 뒤 GET에는 본문을 다시 보내지 않는다(본문의 토큰·비밀이 새지 않게).
 * - 예외 문구에는 주소·토큰이 들어갈 수 있어서 어디에도 쓰지 않고 오류 코드로만 바꾼다.
 */
class JsonHttp(
    private val allowLocalCleartext: Boolean = false,
    private val connectTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
    private val readTimeoutMs: Int = DEFAULT_TIMEOUT_MS,
) {
    /** 처음 주소가 규칙에 맞으면 URL, 아니면 null. */
    fun endpoint(url: String): URL? = try {
        URL(url).takeIf { EndpointRules.isAllowedEndpoint(it, allowLocalCleartext) }
    } catch (e: MalformedURLException) {
        null
    }

    /** [url]에 JSON 본문을 POST한다. 주소가 규칙에 맞지 않으면 server_error. */
    fun post(url: URL?, json: JSONObject): ApiResult = send(url, json.toString().toByteArray(Charsets.UTF_8))

    /** [url]을 GET한다(본문 없음). */
    fun get(url: URL?): ApiResult = send(url, null)

    private fun send(first: URL?, payload: ByteArray?): ApiResult {
        if (first == null) return ApiResult.serverError()
        return try {
            exchange(first, payload)
        } catch (e: IOException) {
            ApiResult.network()
        } catch (e: RuntimeException) {
            ApiResult.serverError()
        }
    }

    private fun exchange(first: URL, payload: ByteArray?): ApiResult {
        var url = first
        var body = payload
        for (hop in 0..MAX_REDIRECTS) {
            val conn = url.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.useCaches = false
                conn.connectTimeout = connectTimeoutMs
                conn.readTimeout = readTimeoutMs
                conn.setRequestProperty("Accept", "application/json")
                if (body != null) {
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    conn.setFixedLengthStreamingMode(body.size)
                    conn.outputStream.use { it.write(body) }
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
                    body = null // 리다이렉트 뒤는 GET: 본문을 다시 보내지 않는다.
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

        // 301/302/303은 GET으로 바꿔 따라간다. 본문을 보존하는 307/308은 지원하지 않는다(server_error).
        private val REDIRECT_CODES = setOf(301, 302, 303)
    }
}
