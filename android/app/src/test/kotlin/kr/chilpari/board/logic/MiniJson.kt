package kr.chilpari.board.logic

/**
 * 시험 전용 최소 JSON 읽기. JVM 시험에서는 Android의 org.json을 쓸 수 없고 외부 의존성을 늘리지 않기 위해 둔다.
 * 결과: Map<String, Any?>, List<Any?>, String, Long(정수), Double(소수·지수), Boolean, null.
 */
class MiniJson private constructor(private val s: String) {
    private var i = 0

    companion object {
        fun parse(text: String): Any? {
            val p = MiniJson(text)
            val v = p.value()
            p.ws()
            check(p.i == text.length) { "JSON 끝에 남은 글자가 있습니다 (${p.i})" }
            return v
        }
    }

    private fun ws() {
        while (i < s.length && s[i] in " \t\r\n") i++
    }

    private fun expect(c: Char) {
        check(i < s.length && s[i] == c) { "'$c'가 와야 합니다 ($i)" }
        i++
    }

    private fun value(): Any? {
        ws()
        check(i < s.length) { "JSON이 일찍 끝났습니다" }
        return when (s[i]) {
            '{' -> obj()
            '[' -> arr()
            '"' -> str()
            't' -> lit("true", true)
            'f' -> lit("false", false)
            'n' -> lit("null", null)
            else -> num()
        }
    }

    private fun lit(word: String, v: Any?): Any? {
        check(s.startsWith(word, i)) { "알 수 없는 값 ($i)" }
        i += word.length
        return v
    }

    private fun obj(): Map<String, Any?> {
        expect('{')
        val m = LinkedHashMap<String, Any?>()
        ws()
        if (s[i] == '}') { i++; return m }
        while (true) {
            ws()
            val k = str()
            ws()
            expect(':')
            m[k] = value()
            ws()
            if (s[i] == ',') { i++; continue }
            expect('}')
            return m
        }
    }

    private fun arr(): List<Any?> {
        expect('[')
        val l = ArrayList<Any?>()
        ws()
        if (s[i] == ']') { i++; return l }
        while (true) {
            l.add(value())
            ws()
            if (s[i] == ',') { i++; continue }
            expect(']')
            return l
        }
    }

    private fun str(): String {
        expect('"')
        val sb = StringBuilder()
        while (true) {
            check(i < s.length) { "문자열이 닫히지 않았습니다" }
            val c = s[i++]
            when (c) {
                '"' -> return sb.toString()
                '\\' -> {
                    when (val e = s[i++]) {
                        '"', '\\', '/' -> sb.append(e)
                        'b' -> sb.append('\b')
                        'f' -> sb.append('\u000C')
                        'n' -> sb.append('\n')
                        'r' -> sb.append('\r')
                        't' -> sb.append('\t')
                        'u' -> { sb.append(s.substring(i, i + 4).toInt(16).toChar()); i += 4 }
                        else -> error("알 수 없는 이스케이프 \\$e")
                    }
                }
                else -> sb.append(c)
            }
        }
    }

    private fun num(): Any {
        val start = i
        while (i < s.length && s[i] in "+-0123456789.eE") i++
        val t = s.substring(start, i)
        check(t.isNotEmpty()) { "알 수 없는 값 ($start)" }
        return t.toLongOrNull() ?: t.toDouble()
    }
}
