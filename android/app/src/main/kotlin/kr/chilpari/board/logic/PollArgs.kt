package kr.chilpari.board.logic

/** 보드 폴링 인자 검사. 원본: core/poll.js의 validatePollArgs. */
sealed interface PollArgsResult {
    data class Ok(val grade: Long, val klass: Long, val cursor: Long) : PollArgsResult
    data class Error(val error: String) : PollArgsResult
}

object PollArgs {
    const val ERROR_BAD_REQUEST = "bad_request"

    // 정수인 숫자나 숫자만 있는 글자만 받는다. 아니면 null
    private fun toInt(v: Any?): Long? = when (v) {
        is Long -> v
        is Int -> v.toLong()
        is Double -> if (v.isFinite() && v == Math.floor(v) && Math.abs(v) < 9.0e15) v.toLong() else null
        is String -> v.trim().let { t -> if (t.isNotEmpty() && t.all { it in '0'..'9' }) t.toLongOrNull() else null }
        else -> null
    }

    /** 학년·반은 1 이상, 커서는 0 이상(없음·null·빈 글은 0). */
    fun validate(grade: Any?, klass: Any?, cursor: Any?): PollArgsResult {
        val g = toInt(grade)
        val c = toInt(klass)
        val cur = if (cursor == null || cursor == "") 0L else toInt(cursor)
        if (g == null || g < 1 || c == null || c < 1 || cur == null || cur < 0) {
            return PollArgsResult.Error(ERROR_BAD_REQUEST)
        }
        return PollArgsResult.Ok(g, c, cur)
    }
}
