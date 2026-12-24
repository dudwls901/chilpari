package kr.chilpari.board.boot

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 되살림(#123)이 앱의 사용자 화면 모두에 붙어 있고, 결정 부품을 잇는 곳이 한 곳뿐인지 소스로 본다.
 * 앱 프로세스가 죽은 뒤 시스템은 맨 위에 있던 화면 하나만 다시 띄울 수 있다. 새 화면을 매니페스트에 더하면 여기서 걸린다.
 */
class ActivityReviveWiringTest {
    /** 일부러 되살리지 않는 화면. 측정 화면은 서비스와 따로 잰다. */
    private val exempt = setOf(".experiment.ExperimentActivity")

    private val root = File("src").takeIf { it.isDirectory } ?: File("app/src")

    private fun activitiesInManifest(): List<String> {
        val manifest = File(root, "main/AndroidManifest.xml").readText()
        return Regex("""<activity\s[^>]*?android:name="([^"]+)"""", RegexOption.DOT_MATCHES_ALL)
            .findAll(manifest).map { it.groupValues[1] }.toList()
    }

    private fun sourceOf(name: String): File {
        val rel = name.removePrefix(".").replace('.', '/') + ".kt"
        return File(root, "main/kotlin/kr/chilpari/board/$rel")
    }

    private fun onCreateBody(src: String): String {
        val start = src.indexOf("override fun onCreate(")
        assertTrue("onCreate가 없다", start >= 0)
        // 클래스 바로 아래(들여쓰기 4칸)의 다음 함수까지. 안쪽 익명 객체의 override는 건너뛴다.
        val next = src.indexOf("\n    override fun ", start + 1).let { if (it < 0) src.length else it }
        return src.substring(start, next)
    }

    @Test
    fun everyUserActivityRevivesInOnCreate() {
        val activities = activitiesInManifest()
        assertTrue(activities.toString(), activities.containsAll(listOf(".MainActivity", ".pairing.PairingActivity", ".ui.SettingsActivity")))
        for (name in activities - exempt) {
            val file = sourceOf(name)
            assertTrue("$name 소스가 없다: ${file.path}", file.isFile)
            assertTrue("$name 의 onCreate가 ActivityRevive.run을 부르지 않는다", onCreateBody(file.readText()).contains("ActivityRevive.run(this)"))
        }
    }

    @Test
    fun launchReviveIsWiredInOnePlace() {
        val main = File(root, "main/kotlin")
        val construct = Regex("""(?<!class )\bLaunchRevive\(""")
        val wiring = main.walkTopDown()
            .filter { it.isFile && it.extension == "kt" && construct.containsMatchIn(it.readText()) }
            .map { it.name }.toList()
        assertEquals(listOf("ActivityRevive.kt"), wiring)
    }
}
