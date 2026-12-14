package kr.chilpari.board.logic

import java.time.Instant
import java.time.format.DateTimeParseException

/** 서버 시계와 만료 판단. 원본: core/board-queue.js의 clockOffsetMs와 isExpired. */
object ServerClock {
    private fun parseMs(iso: String?): Long? = try {
        if (iso == null) null else Instant.parse(iso).toEpochMilli()
    } catch (e: DateTimeParseException) {
        null
    }

    /** 서버 시각 - 기기 시각(ms). 읽을 수 없으면 0. */
    fun offsetMs(serverTimeIso: String?, deviceNowMs: Long): Long =
        parseMs(serverTimeIso)?.let { it - deviceNowMs } ?: 0L

    /** 만료 시각이 이상하면 만료로 본다. 정각은 아직 만료가 아니다. nowMs는 서버 시계에 맞춘 현재 시각. */
    fun isExpired(expiresAtIso: String?, nowMs: Long): Boolean {
        val expiry = parseMs(expiresAtIso) ?: return true
        return nowMs > expiry
    }
}
