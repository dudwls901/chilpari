package kr.chilpari.board.poller

import org.json.JSONArray
import org.json.JSONObject

/**
 * 화면이 `takeEvents()`로 가져가는 `poll` 사건(spec-poc2 3-3). 호출 한 건의 내용(이름·장소)이 들어 있으므로
 * 로그에 쓰지 않는다. toString에는 호출 내용을 싣지 않는다.
 */
class PollEvent(
    val ok: Boolean,
    val startedAt: Long,
    val finishedAt: Long,
    /** 성공일 때 화면에 건넬 호출(만료·이미 본 호출은 빠져 있다). 서버가 준 JSON 그대로. */
    val calls: List<JSONObject>,
    val cursor: Long?,
    val lastSeq: Long?,
    val serverTime: String?,
    /** 실패일 때의 오류 코드(`network`, 서버가 거부한 코드). */
    val error: String?,
    /** 서버가 알려 준 공지 번호(검사를 통과한 것만, 없으면 null). 공지 글자가 아니다. 달라지면 화면이 공지를 새로 받는다. */
    val noticeRev: String? = null,
    /** 서버 응답의 `apiVersion`(0 이상의 정수일 때만, 없으면 null). 화면 B4가 학교 서버 버전을 보이는 데 쓴다. */
    val apiVersion: Int? = null,
) {
    fun toJson(): JSONObject {
        val o = JSONObject().put("type", "poll").put("ok", ok).put("startedAt", startedAt).put("finishedAt", finishedAt)
        if (ok) {
            o.put("calls", JSONArray().also { a -> calls.forEach { a.put(it) } })
            cursor?.let { o.put("cursor", it) }
            lastSeq?.let { o.put("lastSeq", it) }
            serverTime?.let { o.put("serverTime", it) }
            noticeRev?.let { o.put("noticeRev", it) }
            apiVersion?.let { o.put("apiVersion", it) }
        } else {
            o.put("error", error ?: "server_error")
        }
        return o
    }

    override fun toString(): String = "PollEvent(ok=$ok, calls=${calls.size}, error=$error)"
}
