package kr.chilpari.board

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 보고 정책 타입이 소스 전체에 한 번만 선언됐는지 본다(임시 복제가 다시 생기지 않게). */
class SingleDefinitionTest {
    private fun kotlinSources(): List<File> {
        val root = File("src").takeIf { it.isDirectory } ?: File("app/src")
        return root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
    }

    private fun declarations(name: String): List<String> {
        val re = Regex("""^\s*(?:(?:public|internal|private|sealed|data|enum|fun|abstract|open)\s+)*(?:class|interface|object)\s+$name\b""")
        return kotlinSources().filter { f -> f.readLines().any { re.containsMatchIn(it) } }.map { it.path }
    }

    @Test
    fun reportActionIsDeclaredOnce() {
        assertTrue(kotlinSources().size > 5)
        assertEquals(declarations("ReportAction").toString(), 1, declarations("ReportAction").size)
    }

    @Test
    fun reportPolicyIsDeclaredOnce() {
        assertEquals(declarations("ReportPolicy").toString(), 1, declarations("ReportPolicy").size)
    }
}
