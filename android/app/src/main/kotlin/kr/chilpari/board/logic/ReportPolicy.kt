package kr.chilpari.board.logic

/** boardReport 호출의 결과. 통신 실패(응답 없음)는 [NoResponse]. */
sealed interface ReportResult {
    object NoResponse : ReportResult
    data class Response(val ok: Boolean, val error: String? = null) : ReportResult
}

enum class ReportAction { DONE, RETRY, DROP }

/** 보고 결과에 따른 다음 행동. 원본: core/board-queue.js의 reportPolicy. */
object ReportPolicy {
    const val MAX_TRIES = 3
    private val RETRY_DELAYS_MS = longArrayOf(2_000L, 4_000L)

    /**
     * 서버가 거부한 것(expired, not_found, bad_*, 모르는 응답)은 다시 보내도 같으므로 포기한다.
     * 통신 실패, busy, server_error만 다시 시도하고 tries(지금까지 보낸 횟수)가 maxTries에 닿으면 포기한다.
     */
    fun decide(result: ReportResult, tries: Int, maxTries: Int = MAX_TRIES): ReportAction {
        if (result is ReportResult.Response && result.ok) return ReportAction.DONE
        val retryable = result is ReportResult.NoResponse ||
            (result is ReportResult.Response && (result.error == "busy" || result.error == "server_error"))
        return if (retryable && tries < maxTries) ReportAction.RETRY else ReportAction.DROP
    }

    /** 다시 시도하기 전 기다릴 시간: 첫 시도 뒤 2초, 두 번째 뒤 4초(이후도 4초). */
    fun retryDelayMs(tries: Int): Long = RETRY_DELAYS_MS[(tries - 1).coerceIn(0, RETRY_DELAYS_MS.size - 1)]
}
