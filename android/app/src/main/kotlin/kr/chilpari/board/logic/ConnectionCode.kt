package kr.chilpari.board.logic

import kr.chilpari.board.net.EndpointRules

/**
 * 연결 코드 = 서버 주소 + '#' + 토큰(소문자 16진수 64자). 원본: core/token.js.
 * 평문 http는 받지 않는다. 단 debug 빌드가 `allowLocalCleartext`를 켠 경우에만(기본 꺼짐) 로컬 호스트(`EndpointRules`의
 * 목록: localhost, 127.0.0.1, 10.0.2.2)의 `http://`를 받는다. 가짜 보드 서버 시험용이다(release는 켜지 않는다).
 */
sealed interface ConnectionCodeResult {
    data class Ok(val serverUrl: String, val token: String) : ConnectionCodeResult
    data class Error(val error: String) : ConnectionCodeResult
}

object ConnectionCode {
    const val ERROR_BAD_CODE = "bad_code"
    const val TOKEN_LENGTH = 64
    private const val MASK_URL_CHARS = 24
    private const val MASK_TOKEN_CHARS = 4
    private const val MASK_DOTS = 8
    private const val PREVIEW_CHARS = 36

    // JS의 \s와 trim()에 맞춘다: 유니코드 공백과 BOM
    private fun isSpace(c: Char): Boolean = c.isWhitespace() || c == '\uFEFF'

    private fun isHex(c: Char): Boolean = c in '0'..'9' || c in 'a'..'f'

    private fun isToken(s: String): Boolean = s.length == TOKEN_LENGTH && s.all(::isHex)

    private fun isHttpsUrl(s: String): Boolean =
        s.length > "https://".length && s.startsWith("https://") && s.none { it == '#' || isSpace(it) }

    private fun isLocalHttpUrl(s: String): Boolean {
        if (!s.startsWith("http://") || s.any { it == '#' || isSpace(it) }) return false
        val url = try { java.net.URL(s) } catch (e: java.net.MalformedURLException) { return false }
        return EndpointRules.isAllowedEndpoint(url, allowLocalCleartext = true)
    }

    fun parse(code: String?, allowLocalCleartext: Boolean = false): ConnectionCodeResult {
        val text = (code ?: "").trim(::isSpace)
        val at = text.lastIndexOf('#')
        if (at < 0) return ConnectionCodeResult.Error(ERROR_BAD_CODE)
        val serverUrl = text.substring(0, at)
        val token = text.substring(at + 1)
        if (!(isHttpsUrl(serverUrl) || (allowLocalCleartext && isLocalHttpUrl(serverUrl))) || !isToken(token)) return ConnectionCodeResult.Error(ERROR_BAD_CODE)
        return ConnectionCodeResult.Ok(serverUrl, token)
    }

    /** 화면·로그에 보여 줄 가린 표시: 토큰은 앞 4자만. */
    fun mask(code: String?): String = when (val r = parse(code)) {
        is ConnectionCodeResult.Ok ->
            "${r.serverUrl.take(MASK_URL_CHARS)}…#${r.token.take(MASK_TOKEN_CHARS)}${"•".repeat(MASK_DOTS)}"
        is ConnectionCodeResult.Error -> "(올바르지 않은 코드)"
    }

    /**
     * 연결 확인 창에 보여 줄 서버 주소의 앞부분(도메인과 경로 앞쪽). `https://`는 떼고 토큰은 어떤 모양으로도 넣지 않는다.
     * 올바른 코드가 아니면 null.
     */
    fun preview(code: String?): String? = when (val r = parse(code)) {
        is ConnectionCodeResult.Ok -> {
            val bare = r.serverUrl.removePrefix("https://")
            if (bare.length > PREVIEW_CHARS) bare.take(PREVIEW_CHARS) + "…" else bare
        }
        is ConnectionCodeResult.Error -> null
    }
}
