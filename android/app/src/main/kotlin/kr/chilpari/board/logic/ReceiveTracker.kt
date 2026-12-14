package kr.chilpari.board.logic

/** 폴링 응답의 호출 한 건에서 수신 판단에 쓰는 값만. 읽을 수 없는 값은 null로 건넨다. */
data class IncomingCall(val id: String?, val seq: Long?, val expiresAt: String?)

/**
 * 수신 보고 대상 고르기. 원본: core/board-queue.js의 receive.
 * 만료된 호출·이미 본 호출·깨진 호출은 보고 대상이 아니다. 만료된 호출도 본 것으로는 친다.
 * 호출 ID마다 한 번만 보고하려고 본 ID를 기억한다(앱을 다시 켜면 비워진다. 서버의 상태 전이가 중복을 막는다).
 */
class ReceiveTracker(private val lastShownSeq: Long = 0L) {
    private val seen = HashSet<String>()

    /** @param nowMs 서버 시계에 맞춘 현재 시각(기기 시각 + [ServerClock.offsetMs]) */
    fun receive(calls: List<IncomingCall?>, nowMs: Long): List<String> {
        val received = ArrayList<String>()
        for (call in calls) {
            val id = call?.id ?: continue
            val seq = call.seq ?: continue
            if (id in seen || seq <= lastShownSeq) continue
            seen.add(id)
            if (ServerClock.isExpired(call.expiresAt, nowMs)) continue
            received.add(id)
        }
        return received
    }
}
