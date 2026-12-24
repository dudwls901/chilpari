package kr.chilpari.board.net

import org.json.JSONObject

/** 전송 계층이 만들어 내는 오류 코드. 서버가 주는 코드(bad_token, busy 등)는 그대로 통과시킨다. */
object ErrorCodes {
    /** 연결이 안 됨, 시간 초과, 끊김. */
    const val NETWORK = "network"

    /** 응답이 JSON이 아니거나(구글 오류 HTML 등) 200이 아니거나 허용되지 않은 리다이렉트. */
    const val SERVER_ERROR = "server_error"
}

/**
 * 서버 한 번 호출의 결과. 서버 응답 본문(body)에는 호출 내용이 들어 있을 수 있어서
 * toString에는 싣지 않는다(실수로 로그에 찍혀도 새지 않게).
 */
class ApiResult private constructor(
    val ok: Boolean,
    /** 실패일 때의 오류 코드. 서버가 코드를 주지 않았으면 null. */
    val error: String?,
    /** 서버가 준 JSON 객체 그대로. 전송 계층이 만든 실패에는 null. */
    val body: JSONObject?,
) {
    val isNetworkFailure: Boolean get() = error == ErrorCodes.NETWORK

    override fun toString(): String = "ApiResult(ok=$ok, error=$error)"

    companion object {
        fun network(): ApiResult = ApiResult(false, ErrorCodes.NETWORK, null)

        fun serverError(): ApiResult = ApiResult(false, ErrorCodes.SERVER_ERROR, null)

        /** 서버가 준 JSON 객체를 계약대로 푼다. `ok`가 불리언이 아니면 계약 밖이라 server_error. */
        fun fromJson(json: JSONObject): ApiResult {
            val ok = json.opt("ok") as? Boolean ?: return serverError()
            if (ok) return ApiResult(true, null, json)
            val error = (json.opt("error") as? String)?.takeIf { it.isNotEmpty() }
            return ApiResult(false, error, json)
        }
    }
}
