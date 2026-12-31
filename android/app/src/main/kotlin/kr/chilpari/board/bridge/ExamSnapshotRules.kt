package kr.chilpari.board.bridge

import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONObject

/**
 * 화면이 다리로 건넨 시험 화면 스냅숏(core/exam-screen.js `makeSnapshot`)을 받을지 정한다. Android 클래스 없음(JVM 시험).
 * - 빈 글자: 지운다(시험이 없어졌다).
 * - 16000자 이하, JSON 개체, `v`가 1, `grade`·`class`가 정수이고 이 칠판의 학년·반과 같아야 둔다. 아니면 버린다.
 * 내용(이름)은 여기서 보기만 하고 어디에도 남기지 않는다.
 */
object ExamSnapshotRules {
    const val MAX_CHARS = 16_000

    enum class Verdict { STORE, CLEAR, REJECT }

    fun judge(text: String?, screen: ScreenSettings?): Verdict {
        if (text == null) return Verdict.REJECT
        if (text.isEmpty()) return Verdict.CLEAR
        if (text.length > MAX_CHARS || screen == null) return Verdict.REJECT
        val o = parse(text) ?: return Verdict.REJECT
        if (o.optInt("v", -1) != 1) return Verdict.REJECT
        val g = intOrNull(o, "grade") ?: return Verdict.REJECT
        val c = intOrNull(o, "class") ?: return Verdict.REJECT
        if (g.toLong() != screen.grade || c.toLong() != screen.klass) return Verdict.REJECT
        if (o.optJSONObject("exam") == null) return Verdict.REJECT
        return Verdict.STORE
    }

    /**
     * 앱이 오프라인 시험 화면을 띄울 만한가: 이 칠판 학년·반의 스냅숏이고, 시험 날 중 [todayYmd](`YYYYMMDD`)와 같거나 뒤인 날이 있다.
     * 날짜 고르기·그리기는 페이지(core)가 다시 한다. 여기서는 '보일 것이 없는데 안내 대신 빈 시험 화면'이 되지 않게만 거른다.
     */
    fun usable(text: String?, grade: Long?, klass: Long?, todayYmd: String): Boolean {
        if (text.isNullOrEmpty() || text.length > MAX_CHARS || grade == null || klass == null) return false
        val o = parse(text) ?: return false
        if (o.optInt("v", -1) != 1) return false
        if (intOrNull(o, "grade")?.toLong() != grade || intOrNull(o, "class")?.toLong() != klass) return false
        val days = o.optJSONObject("exam")?.optJSONArray("days") ?: return false
        for (i in 0 until days.length()) {
            val ymd = days.optJSONObject(i)?.optString("ymd", "") ?: ""
            if (ymd.length == 8 && ymd >= todayYmd) return true
        }
        return false
    }

    private fun parse(text: String): JSONObject? {
        if (!text.startsWith("{")) return null
        return try { JSONObject(text) } catch (e: Exception) { null }
    }

    private fun intOrNull(o: JSONObject, key: String): Int? {
        val v = o.opt(key)
        return if (v is Int) v else null
    }
}
