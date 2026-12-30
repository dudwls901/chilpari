package kr.chilpari.board.net

import kr.chilpari.board.logic.BoardKnow
import org.json.JSONObject

/** 새 서버에 boardKnow를 묻는 길(토큰은 보내지 않는다, n과 p만). 시험에서는 가짜로 바꾼다. */
fun interface KnowClient {
    fun know(url: String, n: String, p: String): ApiResult
}

/** [JsonHttp]로 새 주소의 doPost에 `{action:'boardKnow', n, p}`를 보낸다. */
class HttpKnowClient(allowLocalCleartext: Boolean) : KnowClient {
    private val http = JsonHttp(allowLocalCleartext)

    override fun know(url: String, n: String, p: String): ApiResult =
        http.post(http.endpoint(url), JSONObject().put("action", "boardKnow").put("n", n).put("p", p))
}

/**
 * 옛 서버의 옮김 알림을 언제 따라갈지(순수). 한 앱 프로세스 안에서 하루 [MAX_PER_DAY]번까지 옮기고,
 * 확인(boardKnow)이 실패하면 [RETRY_AFTER_MS] 동안 다시 묻지 않는다(옛 서버는 3초마다 같은 알림을 준다).
 */
class MoveFollower {
    private val followedAt = ArrayDeque<Long>()
    private var quietUntil = 0L

    @Synchronized
    fun shouldTry(now: Long): Boolean {
        while (followedAt.isNotEmpty() && now - followedAt.first() >= DAY_MS) followedAt.removeFirst()
        return now >= quietUntil && followedAt.size < MAX_PER_DAY
    }

    @Synchronized
    fun onFailed(now: Long) {
        quietUntil = now + RETRY_AFTER_MS
    }

    @Synchronized
    fun onFollowed(now: Long) {
        followedAt.addLast(now)
        quietUntil = 0L
    }

    companion object {
        const val MAX_PER_DAY = 3
        const val RETRY_AFTER_MS = 60_000L
        const val DAY_MS = 24L * 60 * 60 * 1000
    }
}

/**
 * 데이터 이전 ②(docs/design-handover.md 5-1, 5-2): 폴링 응답에 `moved`(새 주소)가 오면, 새 서버가 같은 토큰을 가졌는지
 * [BoardKnow]로 확인한 뒤에만 주소를 저장하고([saveMoved]) 서비스에 알린다([onMoved], 서비스가 새 주소로 다시 짠다).
 * 확인이 실패하면 옛 서버를 계속 묻는다(옛 서버는 호출을 주지 않으니 화면은 대기 그대로).
 *
 * 로그에는 결과 코드만 남긴다(주소·토큰·n·p 없음). 폴링 결과는 그대로 폴러에 돌려준다(`moved`는 폴러가 모르는 필드).
 */
class MoveAwareTransport(
    private val base: Transport,
    private val currentUrl: String,
    private val token: String,
    private val know: KnowClient,
    private val follower: MoveFollower,
    private val saveMoved: (String) -> Boolean,
    private val onMoved: () -> Unit,
    private val log: BoardLog,
    private val allowLocalCleartext: Boolean,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val newNonce: () -> String = { BoardKnow.newNonce() },
) : Transport {
    @Volatile private var followed = false

    override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
        val result = base.poll(grade, classNo, cursor)
        if (result.ok && !followed) {
            val moved = result.body?.opt("moved") as? String
            if (moved != null) consider(moved)
        }
        return result
    }

    override fun report(callId: String, stage: String, displayState: String): ApiResult = base.report(callId, stage, displayState)

    private fun consider(moved: String) {
        if (moved == currentUrl || !BoardKnow.isMovedUrl(moved, allowLocalCleartext)) {
            log.log("moved ignored shape")
            return
        }
        val now = clock()
        if (!follower.shouldTry(now)) return
        val n = newNonce()
        val answer = try {
            know.know(moved, n, BoardKnow.proof(token, moved, n))
        } catch (e: RuntimeException) {
            ApiResult.network()
        }
        val q = if (answer.ok) answer.body?.opt("q") as? String else null
        if (!BoardKnow.verifyAnswer(token, moved, n, q)) {
            follower.onFailed(now)
            log.log("moved know failed error=" + (if (answer.ok) "bad_answer" else answer.error ?: "none"))
            return
        }
        if (!saveMoved(moved)) {
            follower.onFailed(now)
            log.log("moved save failed")
            return
        }
        followed = true
        follower.onFollowed(now)
        log.log("moved followed")
        onMoved()
    }
}
