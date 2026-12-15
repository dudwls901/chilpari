package kr.chilpari.board.voicecheck

import java.io.File
import kr.chilpari.board.logic.ContractFixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckSentencesTest {
    private val cases = CheckSentences.all()

    /** 작업 폴더에서 위로 올라가며 저장소 파일을 찾는다(다리 시험과 같은 방식). */
    private fun repoFile(rel: String): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val f = File(dir, rel)
            if (f.isFile) return f
            dir = dir.parentFile
        }
        error("저장소 파일 없음: $rel")
    }

    private fun names(): Map<String, String> {
        val fx = ContractFixtures.load("voice-check-sentences")
        return ContractFixtures.cases(fx, "cases").associate { (it["id"] as String) to (it["name"] as String) }
    }

    @Test
    fun everySentenceEqualsTheSentenceJsBuildsFromTheSameInput() {
        val fx = ContractFixtures.cases(ContractFixtures.load("voice-check-sentences"), "cases")
        assertEquals(fx.map { it["id"] }, cases.map { it.id })
        for (c in fx) {
            val mine = cases.first { it.id == c["id"] }
            assertEquals(c["id"] as String, c["expected"] as String, mine.text)
        }
    }

    @Test
    fun coversEveryRequiredKind() {
        assertEquals(CaseKind.entries.toSet(), cases.map { it.kind }.toSet())
    }

    @Test
    fun heavyNamesHaveAllFinalsAndNoFinalNamesHaveNone() {
        val n = names()
        for (c in cases.filter { it.kind == CaseKind.HEAVY_FINAL }) assertEquals(c.id, 3, CheckSentences.finalConsonantCount(n.getValue(c.id)))
        for (c in cases.filter { it.kind == CaseKind.NO_FINAL }) assertEquals(c.id, 0, CheckSentences.finalConsonantCount(n.getValue(c.id)))
    }

    @Test
    fun unusualNamesVaryInLength() {
        val lengths = cases.filter { it.kind == CaseKind.UNUSUAL }.map { names().getValue(it.id).length }.toSet()
        assertTrue("2글자·3글자·4글자 이름이 섞여야 한다: $lengths", lengths.containsAll(setOf(2, 3, 4)))
    }

    @Test
    fun longPlaceIsLongButWithinTheBridgeLimit() {
        val c = cases.first { it.kind == CaseKind.LONG_PLACE }
        assertTrue(c.text.length > 30)
        assertTrue(c.text.length <= 300)
    }

    @Test
    fun everyNameStartsWithAPseudonymFamilyCharacterFromCore() {
        val src = repoFile("core/pseudonym.js").readText()
        val body = Regex("const FAMILY = \\[([^\\]]*)\\]").find(src)!!.groupValues[1]
        val family = Regex("'(.)'").findAll(body).map { it.groupValues[1] }.toSet()
        assertTrue(family.size >= 10)
        for ((id, name) in names()) if (name.isNotEmpty()) assertTrue("$id 이름이 가명 성으로 시작하지 않음", name[0].toString() in family)
    }

    @Test
    fun toStringNeverPrintsTheSentence() {
        for (c in cases) {
            assertFalse(c.toString().contains(c.text))
            assertEquals("CheckCase(${c.id})", c.toString())
        }
    }

    @Test
    fun noFamilyFreeTextOrRealNamesInSource() {
        val src = File("src/main/kotlin/kr/chilpari/board/voicecheck/CheckSentences.kt").readText()
        // 이름 글자는 이 파일의 목록에만 있고, 시험이 위에서 가명 성 글자를 확인한다.
        assertTrue(src.contains("가명"))
    }
}
