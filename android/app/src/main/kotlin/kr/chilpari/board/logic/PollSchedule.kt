package kr.chilpari.board.logic

import kotlin.random.Random

/** 다음 폴링까지 기다릴 시간. 원본: core/board-ui.js의 nextPollDelayMs(웹 보드와 같은 규칙). */
object PollSchedule {
    const val DEFAULT_INTERVAL_SEC = 3
    const val MAX_DELAY_MS = 30_000L
    const val MAX_JITTER_MS = 500L
    private const val MAX_BACKOFF_STEP = 4

    /**
     * 성공 중에는 간격에서 응답이 걸린 만큼을 뺀다(0 미만은 0).
     * 연속 실패 n번이면 간격 x 2^(n-1), n은 4에서 멈추고 전체는 30초를 넘지 않는다.
     * 실패가 1번이면 간격 그대로다(단발 실패로는 늘리지 않는다).
     */
    fun nextDelayMs(startedAt: Long, finishedAt: Long, intervalSec: Int, failures: Int): Long {
        val intervalMs = intervalSec * 1000L
        if (failures > 0) {
            return minOf(intervalMs * (1L shl (minOf(failures, MAX_BACKOFF_STEP) - 1)), MAX_DELAY_MS)
        }
        return maxOf(0L, intervalMs - (finishedAt - startedAt))
    }

    /** 보드마다 어긋나게 0 이상 maxJitterMs 미만을 더한다. 시험에서는 시드를 고정한 Random을 넘긴다. */
    fun withJitter(delayMs: Long, random: Random, maxJitterMs: Long = MAX_JITTER_MS): Long =
        if (maxJitterMs <= 0) delayMs else delayMs + random.nextLong(maxJitterMs)
}
