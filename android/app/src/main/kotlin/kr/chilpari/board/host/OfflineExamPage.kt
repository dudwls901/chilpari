package kr.chilpari.board.host

/**
 * 앱의 오프라인 시험 화면(시험 화면 2판, docs/design-board-pages.md 7-5). 학교가 시험 중 인터넷을 끄면 학교 서버 화면이 뜨지 않는다
 * (PageWatch STUCK). 그때 앱 화면은 저장해 둔 스냅숏을 APK 안 페이지(`assets/offline-exam.html`, tools/build-offline-exam.mjs가 만든다)에
 * 끼워 띄운다. 페이지는 다리·파일·네트워크 없이 그리기만 한다(CSP default-src 'none').
 * Android 클래스 없음(JVM 시험 `OfflineExamPageTest`).
 */
object OfflineExamPage {
    const val ASSET = "offline-exam.html"

    /** 페이지 안 스냅숏 자리. tools/build-offline-exam.mjs의 SNAPSHOT_MARK와 같아야 한다. */
    const val MARK = "/*@SNAPSHOT@*/null"

    /** 페이지를 띄울 때 쓰는 기준 주소. 실제로 읽는 것은 없다(CSP가 모두 막는다). */
    const val BASE_URL = "about:blank"

    /** [template]의 자리에 [snapshot]을 JS 문자열 글자로 넣는다. 자리가 정확히 하나가 아니면 null(페이지가 바뀌었는데 앱이 옛것). */
    fun html(template: String, snapshot: String): String? {
        val at = template.indexOf(MARK)
        if (at < 0 || template.indexOf(MARK, at + MARK.length) >= 0) return null
        return template.substring(0, at) + jsString(snapshot) + template.substring(at + MARK.length)
    }

    /** HTML `<script>` 안에 안전한 JS 문자열 글자. `<`·`>`·`&`·줄 바꿈 문자들은 \u 꼴로 바꿔 `</script>`가 생기지 않게 한다. */
    fun jsString(s: String): String {
        val b = StringBuilder(s.length + 16)
        b.append('"')
        for (ch in s) {
            when (ch) {
                '"' -> b.append("\\\"")
                '\\' -> b.append("\\\\")
                '\n' -> b.append("\\n")
                '\r' -> b.append("\\r")
                '\t' -> b.append("\\t")
                '<', '>', '&', '\u2028', '\u2029' -> b.append(String.format("\\u%04x", ch.code))
                else -> if (ch.code < 0x20) b.append(String.format("\\u%04x", ch.code)) else b.append(ch)
            }
        }
        b.append('"')
        return b.toString()
    }

    /** 기기 날짜를 `YYYYMMDD`로(화면의 localYmd와 같은 뜻). */
    fun ymd(year: Int, month1: Int, day: Int): String = String.format("%04d%02d%02d", year, month1, day)
}
