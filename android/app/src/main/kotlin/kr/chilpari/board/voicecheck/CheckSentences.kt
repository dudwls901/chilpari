package kr.chilpari.board.voicecheck

/** 시험 문장의 종류(spec-poc2 4-3, 이슈 #73). */
enum class CaseKind(val wire: String) {
    HEAVY_FINAL("heavy"),
    NO_FINAL("nofinal"),
    UNUSUAL("unusual"),
    WHOLE_CLASS("class"),
    LONG_PLACE("longplace"),
    NUMBER_ONLY("number"),
}

/**
 * 시험 문장 하나. [id]만 리포트·기록에 나가고, [text]는 엔진에 넘기기 전까지만 쓴다.
 * `toString`에 문장을 싣지 않아 실수로 로그·문자열에 섞이지 않게 한다(이름은 가명이지만 습관으로 막는다).
 */
class CheckCase(val id: String, val kind: CaseKind, val text: String) {
    override fun toString() = "CheckCase($id)"
}

/**
 * 가명 시험 문장 모음. 이름은 `core/pseudonym.js`의 가명 성 글자로만 시작하는 가명이고(실제 학생 이름 없음),
 * 문장 규칙은 `core/tts-text.js`의 `buildSpeech`와 같다(픽스처 `voice-check-sentences.json`이 JS 쪽과 대조한다).
 */
object CheckSentences {
    private class Spec(val id: String, val kind: CaseKind, val name: String, val number: Int?, val place: String, val grade: Int, val klass: Int)

    private val specs = listOf(
        Spec("heavy-1", CaseKind.HEAVY_FINAL, "숲현혁", 3, "과학실", 1, 2),
        Spec("heavy-2", CaseKind.HEAVY_FINAL, "꽃윤찬", 14, "음악실", 1, 2),
        Spec("nofinal-1", CaseKind.NO_FINAL, "해서우", 5, "도서관", 1, 2),
        Spec("nofinal-2", CaseKind.NO_FINAL, "벼하우", 9, "교무실", 1, 2),
        Spec("unusual-1", CaseKind.UNUSUAL, "숲흙값", 21, "상담실", 1, 2),
        Spec("unusual-2", CaseKind.UNUSUAL, "들닭", 22, "보건실", 1, 2),
        Spec("unusual-3", CaseKind.UNUSUAL, "별봄하늘", 23, "행정실", 1, 2),
        Spec("class-1", CaseKind.WHOLE_CLASS, "", null, "강당", 2, 7),
        Spec("longplace-1", CaseKind.LONG_PLACE, "봄하준", 4, "본관 3층 복도 끝 첫째 작은 상담실 옆 회의실", 3, 1),
        Spec("number-1", CaseKind.NUMBER_ONLY, "", 7, "", 1, 2),
    )

    fun all(): List<CheckCase> = specs.map { CheckCase(it.id, it.kind, speech(it)) }

    /** `core/tts-text.js` `buildSpeech`와 같은 규칙(메시지 없음). */
    private fun speech(s: Spec): String {
        val who = when {
            s.kind == CaseKind.WHOLE_CLASS -> "${s.grade}학년 ${s.klass}반"
            s.name.isNotEmpty() -> "${s.name} 학생"
            s.number != null -> "${s.number}번 학생"
            else -> "학생"
        }
        return if (s.place.isNotEmpty()) "$who, ${toPlace(s.place)} 오세요." else "$who."
    }

    /** 장소 뒤 조사: 받침이 있으면 "으로", 없거나 ㄹ 받침이면 "로". */
    private fun toPlace(place: String): String {
        val last = place.last().code
        if (last in 0xAC00..0xD7A3) {
            val jong = (last - 0xAC00) % 28
            return if (jong == 0 || jong == 8) "${place}로" else "${place}으로"
        }
        return "${place}(으)로"
    }

    /** 이름에서 받침이 있는 글자 수. 시험이 '받침 많음/없음' 분류를 확인하는 데 쓴다. */
    fun finalConsonantCount(name: String): Int =
        name.count { it.code in 0xAC00..0xD7A3 && (it.code - 0xAC00) % 28 != 0 }
}
