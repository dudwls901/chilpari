package kr.chilpari.board.logic

/**
 * 연결 코드 = 서버 주소 + '#' + 토큰(소문자 16진수 64자). 원본: core/token.js.
 * 평문 http는 받지 않는다. 시험용 완화가 필요하면 debug 소스 집합에 따로 둔다(이 파일에는 두지 않는다).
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

    // JS의 \s와 trim()에 맞춘다: 유니코드 공백과 BOM
    private fun isSpace(c: Char): Boolean = c.isWhitespace() || c == '﻿'

    private fun isHex(c: Char): Boolean = c in '0'..'9' || c in 'a'..'f'

    private fun isToken(s: String): Boolean = s.length == TOKEN_LENGTH && s.all(::isHex)

    private fun isHttpsUrl(s: String): Boolean =
        s.length > "https://".length && s.startsWith("https://") && s.none { it == '#' || isSpace(it) }

    fun parse(code: String?): ConnectionCodeResult {
        val text = (code ?: "").trim(::isSpace)
        val at = text.lastIndexOf('#')
        if (at < 0) return ConnectionCodeResult.Error(ERROR_BAD_CODE)
        val serverUrl = text.substring(0, at)
        val token = text.substring(at + 1)
        if (!isHttpsUrl(serverUrl) || !isToken(token)) return ConnectionCodeResult.Error(ERROR_BAD_CODE)
        return ConnectionCodeResult.Ok(serverUrl, token)
    }

    /** 화면·로그에 보여 줄 가린 표시: 토큰은 앞 4자만. */
    fun mask(code: String?): String = when (val r = parse(code)) {
        is ConnectionCodeResult.Ok ->
            "${r.serverUrl.take(MASK_URL_CHARS)}…#${r.token.take(MASK_TOKEN_CHARS)}${"•".repeat(MASK_DOTS)}"
        is ConnectionCodeResult.Error -> "(올바르지 않은 코드)"
    }
}
