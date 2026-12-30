package kr.chilpari.board.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 연결 설정 화면과 debug 입구의 노출 범위를 글자로 확인한다.
 * release에 들어가는 것은 main 소스·매니페스트뿐이므로 거기에 debug 입구가 없으면 release에도 없다.
 */
class SettingsManifestTest {
    private fun file(path: String): File {
        val f = File("src/$path")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        return f
    }

    private val main get() = file("main/AndroidManifest.xml").readText()
    private val debug get() = file("debug/AndroidManifest.xml").readText()

    private fun componentBlock(manifest: String, tag: String, name: String): String {
        val at = manifest.indexOf("""android:name="$name"""")
        assertTrue("$name 선언 없음", at >= 0)
        val open = manifest.lastIndexOf("<$tag", at)
        val end = manifest.indexOf("/>", at).let { if (it < 0) manifest.length else it }
        return manifest.substring(open, end)
    }

    @Test
    fun settingsActivityIsInMainAndNotExported() {
        val a = componentBlock(main, "activity", ".ui.SettingsActivity")
        assertTrue(a.contains("""android:exported="false""""))
        assertFalse(a.contains("intent-filter"))
    }

    @Test
    fun webBoardOpenActivityIsNotExportedAndHasNoIntentFilter() {
        // 웹으로 열기(2026-12-31): 토큰을 실은 주소를 만드는 화면이라 다른 앱이 열 수 없어야 한다
        val a = componentBlock(main, "activity", ".ui.WebBoardOpenActivity")
        assertTrue(a.contains("""android:exported="false""""))
        assertFalse(a.contains("intent-filter"))
    }

    @Test
    fun mainManifestHasOnlyTheBootReceiverAndNoDebugEntry() {
        // 부팅 수신기(#64), 감시 알람 수신기(#123), 설치 결과 수신기(새 버전 설치)만 허용한다. 디버그 입구 수신기가 main에 들어오면 실패한다
        assertEquals(3, Regex("<receiver").findAll(main).count())
        assertTrue(main.contains("WatchdogReceiver"))
        assertTrue(main.contains("InstallResultReceiver"))
        assertTrue(main.contains("BootReceiver"))
        assertFalse(main.contains("SET_CONNECTION"))
        assertFalse(main.contains("DebugConnection"))
        assertFalse(main.contains(".debug."))
        assertEquals(1, Regex("""android:exported="true"""").findAll(main).count())
    }

    @Test
    fun debugManifestHoldsTheEntry() {
        val r = componentBlock(debug, "receiver", "kr.chilpari.board.debug.DebugConnectionReceiver")
        assertTrue(r.contains("""android:exported="true""""))
    }

    @Test
    fun mainSourcesNeverMentionTheDebugEntry() {
        val files = File("src/main").walkTopDown().filter { it.isFile }.toList()
        assertTrue(files.size > 10)
        for (f in files) {
            val text = f.readText()
            assertFalse("${f.path}에 debug 입구 이름이 있다", text.contains("SET_CONNECTION") || text.contains("DebugConnection"))
            assertFalse("${f.path}: debug 소스 집합 패키지를 쓴다", text.contains("kr.chilpari.board.debug"))
        }
        assertTrue(File("src/debug/kotlin/kr/chilpari/board/debug/DebugConnectionEntry.kt").isFile)
    }
}
