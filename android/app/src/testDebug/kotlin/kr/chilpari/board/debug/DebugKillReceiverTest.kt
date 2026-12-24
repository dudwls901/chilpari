package kr.chilpari.board.debug

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 프로세스를 죽이는 입구가 debug 소스·매니페스트에만 있고 main(release)에는 없음을 글자로 확인한다. */
class DebugKillReceiverTest {
    private fun text(path: String) = File("src/$path").also { assertTrue("${it.absolutePath} 없음", it.isFile) }.readText()

    @Test
    fun killEntryIsOnlyInDebug() {
        assertTrue(text("debug/AndroidManifest.xml").contains("DebugKillReceiver"))
        assertFalse(text("main/AndroidManifest.xml").contains("DebugKillReceiver"))
        assertFalse(text("main/AndroidManifest.xml").contains("KILL_PROCESS"))
        assertTrue(File("src/debug/kotlin/kr/chilpari/board/debug/DebugKillReceiver.kt").isFile)
        assertFalse(File("src/main/kotlin/kr/chilpari/board/debug/DebugKillReceiver.kt").exists())
    }

    @Test
    fun onlyTheKillActionIsHandled() {
        val src = text("debug/kotlin/kr/chilpari/board/debug/DebugKillReceiver.kt")
        assertTrue(src.contains("""if (intent?.action != ACTION_KILL) return"""))
        assertTrue(src.contains("KILL_PROCESS"))
    }
}
