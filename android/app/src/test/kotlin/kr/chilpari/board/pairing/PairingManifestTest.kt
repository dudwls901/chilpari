package kr.chilpari.board.pairing

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** QR 연결 화면은 앱 안에서만 열리고, 가짜 목록 주소를 넣는 입구는 debug에만 있다. */
class PairingManifestTest {
    private val main = File("src/main/AndroidManifest.xml").readText()
    private val debug = File("src/debug/AndroidManifest.xml").readText()

    private fun block(manifest: String, tag: String, name: String): String {
        val at = manifest.indexOf("android:name=\"$name\"")
        assertTrue("$name 선언이 있다", at >= 0)
        val open = manifest.lastIndexOf("<$tag", at)
        return manifest.substring(open, manifest.indexOf("/>", at) + 2)
    }

    @Test
    fun pairingActivityIsPrivateAndKeepsStateOnRotation() {
        val a = block(main, "activity", ".pairing.PairingActivity")
        assertTrue(a.contains("""android:exported="false""""))
        assertFalse(a.contains("intent-filter"))
        assertTrue(a.contains("orientation|screenSize"))
    }

    @Test
    fun directoryEntryIsDebugOnly() {
        assertTrue(block(debug, "receiver", "kr.chilpari.board.debug.DebugDirectoryReceiver").contains("""android:exported="true""""))
        assertFalse(main.contains("DebugDirectory"))
        for (f in File("src/main").walkTopDown().filter { it.isFile }) {
            assertFalse("${f.path}에 debug 입구 이름이 있다", f.readText().let { it.contains("SET_DIRECTORY") || it.contains("DebugDirectoryReceiver") })
        }
    }

    @Test
    fun launcherIsStillTheOnlyExportedComponent() {
        assertEquals(1, Regex("""android:exported="true"""").findAll(main).count())
    }

    @Test
    fun noticeListsQrLibrary() {
        val notice = File("../NOTICE.md").readText()
        assertTrue(notice.contains("io.nayuki:qrcodegen") && notice.contains("MIT"))
        assertTrue(File("src/main/res/values/open_source_notice.xml").readText().contains("Project Nayuki"))
        assertTrue(File("../gradle/libs.versions.toml").readText().contains("qrcodegen = \"1.8.0\""))
    }
}
