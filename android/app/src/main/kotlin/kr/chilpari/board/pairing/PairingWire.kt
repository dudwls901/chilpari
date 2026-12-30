package kr.chilpari.board.pairing

import java.net.URLEncoder
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.ErrorCodes
import org.json.JSONArray
import org.json.JSONObject

/** 공개 학교 목록의 한 줄(spec-board-pairing 8-2). 학생 정보 없음. */
data class School(
    val name: String,
    /** 교육청 이름(예: OO교육청). */
    val region: String,
    /** 학교급(예: 중학교). */
    val kind: String,
    /** 학교 서버(웹앱) 주소. */
    val url: String,
    /**
     * NEIS 학교 코드(7자리, 공개 값). 칠판이 저장해 두었다가, 데이터 이전 뒤 옛 서버가 사라졌을 때 공개 학교 목록에서
     * 새 주소를 다시 찾는 데 쓴다(docs/design-handover.md 5-3, 6단계). 목록이 주지 않았으면 "".
     */
    val code: String = "",
)

sealed interface SearchResult {
    /** [more]: 20개가 넘어 잘렸다(목록 서비스 `more`, 8-2). 이름을 더 입력하라고 안내한다. */
    data class Ok(val schools: List<School>, val more: Boolean = false) : SearchResult

    /** 이 빌드에 목록 서비스 주소가 없다(8-2a: 운영자 배포 전). */
    data object Unavailable : SearchResult

    data object Failed : SearchResult
}

sealed interface StartResult {
    data class Ok(val r: String, val check: String, val approveLink: String, val expiresInSec: Int) : StartResult

    data class Error(val kind: StartError) : StartResult
}

enum class StartError {
    /** 네트워크·서버 오류(`server_error` 포함). 3-1 `학교 서버에 닿지 못했습니다`. */
    UNREACHABLE,

    /** QR 연결을 모르는 이전 서버(`bad_request`·모르는 응답). */
    UNSUPPORTED,

    /** 토큰 평문·교사 열쇠가 아직 없음(`not_ready`). */
    NOT_READY,

    /** 요청 상한(`busy`). 10초 뒤 다시. */
    BUSY,
}

sealed interface ClaimResult {
    data object Waiting : ClaimResult

    data object Rejected : ClaimResult

    data class Approved(val token: String, val grade: Int?, val klass: Int?) : ClaimResult

    /** 만료·없음(`not_found`). 새 요청으로 바꾼다. */
    data object NotFound : ClaimResult

    /** S가 틀림(`bad_secret`). 정상 칠판에서는 없을 일이라 새 요청으로 바꾼다. */
    data object BadSecret : ClaimResult

    /** 승인됐지만 서버에 토큰 평문이 없다(`not_ready`, 5-2a: 관리자가 토큰을 지움). 관리자 준비가 필요하다. */
    data object NotReady : ClaimResult

    /** 네트워크·서버 오류, 잠금 실패(`busy`, 5-2a: waiting처럼). 다음 3초에 다시 묻는다. */
    data object Transient : ClaimResult
}

/**
 * 학교 서버 `doPost`(action `pairClasses`·`pairStart`·`pairClaim`)와 공개 학교 목록 `GET ?q=`의 요청·응답 모양(5-2, 8-2).
 * 서버가 준 글은 화면에 그대로 쓰지 않는다(학교 이름·교육청·학교급만 목록에 보인다). Android 클래스 없음.
 */
object PairingWire {
    const val QUERY_MIN = 2
    const val QUERY_MAX = 20
    const val MAX_SCHOOLS = 20
    private val SCHOOL_CODE = Regex("^[0-9]{7}$")
    const val DEFAULT_EXPIRES_SEC = 600
    private const val NAME_MAX = 40

    fun classesBody(): JSONObject = JSONObject().put("action", "pairClasses")

    fun startBody(h: String, grade: Int, klass: Int): JSONObject =
        JSONObject().put("action", "pairStart").put("h", h).put("grade", grade).put("class", klass)

    fun claimBody(r: String, s: String): JSONObject = JSONObject().put("action", "pairClaim").put("r", r).put("s", s)

    /** 목록 검색 주소: `<목록주소>?q=<검색어>`. 주소에 이미 `?`가 있으면 `&`로 잇는다. */
    fun searchUrl(directoryUrl: String, query: String): String {
        val sep = if (directoryUrl.contains('?')) "&" else "?"
        return directoryUrl + sep + "q=" + URLEncoder.encode(query, "UTF-8")
    }

    /** 검색어 다듬기: 앞뒤 공백을 떼고 20자까지. 2자 미만이면 null(검색하지 않는다). */
    fun normalizeQuery(raw: String): String? {
        val q = raw.trim()
        if (q.length < QUERY_MIN) return null
        return q.take(QUERY_MAX)
    }

    /** [urlAllowed]는 학교 서버 주소로 받아도 되는지(https, debug는 로컬 http). 맞지 않는 줄은 버린다. */
    fun parseSearch(result: ApiResult, urlAllowed: (String) -> Boolean): SearchResult {
        if (!result.ok) return SearchResult.Failed
        val arr = result.body?.optJSONArray("schools") ?: return SearchResult.Failed
        val out = mutableListOf<School>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val name = text(o, "name") ?: continue
            val url = o.opt("url") as? String ?: continue
            if (!urlAllowed(url)) continue
            val code = (o.opt("code") as? String)?.takeIf { SCHOOL_CODE.matches(it) } ?: ""
            out += School(name, text(o, "region") ?: "", text(o, "kind") ?: "", url, code)
            if (out.size >= MAX_SCHOOLS) break
        }
        return SearchResult.Ok(out, more = result.body?.opt("more") == true)
    }

    /** 학급 목록. 실패·모양 틀림은 null(숫자 단추로 간다). */
    fun parseClasses(result: ApiResult): List<Pair<Int, Int>>? {
        if (!result.ok) return null
        val arr: JSONArray = result.body?.optJSONArray("classes") ?: return null
        val out = mutableListOf<Pair<Int, Int>>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val g = int(o, "grade") ?: continue
            val c = int(o, "class") ?: continue
            out += g to c
        }
        return out
    }

    /**
     * pairStart 응답. `approveUrl`은 QR에 그대로 넣는 전체 주소 `<서버주소>?page=approve&r=<R>`이다(5-2a).
     * 안전망: 거기에 `r=`이 없으면 붙이고, 없거나 허용되지 않는 주소(https 아님)면 학교 서버 주소([serverUrl])로 만든다.
     */
    fun parseStart(result: ApiResult, serverUrl: String, urlAllowed: (String) -> Boolean): StartResult {
        if (!result.ok) {
            return StartResult.Error(
                when (result.error) {
                    "busy" -> StartError.BUSY
                    "not_ready" -> StartError.NOT_READY
                    ErrorCodes.NETWORK, ErrorCodes.SERVER_ERROR -> StartError.UNREACHABLE
                    else -> StartError.UNSUPPORTED // bad_request(이전 서버), bad_class, 모르는 코드
                },
            )
        }
        val body = result.body ?: return StartResult.Error(StartError.UNSUPPORTED)
        val r = body.opt("r") as? String
        val check = body.opt("check")?.let { if (it is Number) it.toInt().toString().padStart(4, '0') else it as? String }
        if (r == null || !R_PATTERN.matches(r) || check == null || !CHECK_PATTERN.matches(check)) return StartResult.Error(StartError.UNSUPPORTED)
        val given = (body.opt("approveUrl") as? String)?.takeIf(urlAllowed)
        val link = approveLink(given ?: serverUrl, r)
        val expires = int(body, "expiresInSec")?.takeIf { it in 30..3600 } ?: DEFAULT_EXPIRES_SEC
        return StartResult.Ok(r, check, link, expires)
    }

    fun approveLink(base: String, r: String): String {
        if (Regex("[?&]r=").containsMatchIn(base)) return base
        val sep = if (base.contains('?')) "&" else "?"
        return base + sep + "page=approve&r=" + r
    }

    fun parseClaim(result: ApiResult): ClaimResult {
        if (!result.ok) {
            return when (result.error) {
                "not_found" -> ClaimResult.NotFound
                "bad_secret" -> ClaimResult.BadSecret
                "not_ready" -> ClaimResult.NotReady
                else -> ClaimResult.Transient
            }
        }
        val body = result.body ?: return ClaimResult.Transient
        return when (body.opt("state")) {
            "waiting" -> ClaimResult.Waiting
            "rejected" -> ClaimResult.Rejected
            "approved" -> {
                val token = body.opt("token") as? String
                if (!PairingSecret.isHex64(token)) ClaimResult.Transient else ClaimResult.Approved(token!!, int(body, "grade"), int(body, "class"))
            }
            else -> ClaimResult.Transient
        }
    }

    private fun text(o: JSONObject, key: String): String? =
        (o.opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }?.take(NAME_MAX)

    private fun int(o: JSONObject, key: String): Int? {
        val v = o.opt(key) as? Number ?: return null
        val d = v.toDouble()
        return if (d == Math.floor(d) && d >= 0 && d <= Int.MAX_VALUE) d.toInt() else null
    }

    // R: 무작위 16자 영숫자(5-4). 조금 넓게 받는다(8~64자, 영숫자·-·_).
    private val R_PATTERN = Regex("^[A-Za-z0-9_-]{8,64}$")
    private val CHECK_PATTERN = Regex("^[0-9]{4}$")
}
