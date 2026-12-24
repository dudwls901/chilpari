package kr.chilpari.board.debug

import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.ScreenSettings
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.ui.ServiceRestarter
import kr.chilpari.board.ui.SettingsGateway
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DebugConnectionEntryTest {
    private class Gw(var result: SaveResult = SaveResult.Saved) : SettingsGateway {
        val saves = mutableListOf<Triple<String?, Long, Long>>()

        override fun maskedCode(): String? = null

        override fun currentClass(): ScreenSettings? = null

        override fun save(code: String?, grade: Long, klass: Long): SaveResult {
            saves += Triple(code, grade, klass)
            return result
        }
    }

    private class Rs : ServiceRestarter {
        val calls = mutableListOf<Boolean>()

        override fun apply(restart: Boolean): Boolean {
            calls += restart
            return true
        }
    }

    @Test
    fun savesFakeCodeAndRestartsService() {
        val g = Gw()
        val r = Rs()
        assertEquals("Saved", DebugConnectionEntry(g, r).apply(TEST_CODE, 1, 2))
        assertEquals(listOf(Triple<String?, Long, Long>(TEST_CODE, 1L, 2L)), g.saves)
        assertEquals(listOf(true), r.calls)
    }

    @Test
    fun rejectedCodeDoesNotRestartAndReportsNameOnly() {
        val g = Gw(SaveResult.BadCode)
        val r = Rs()
        val out = DebugConnectionEntry(g, r).apply("not a code", 1, 1)
        assertEquals("BadCode", out)
        assertTrue(r.calls.isEmpty())
        assertFalse(out.contains("not a code"))
    }

    @Test
    fun missingCodeIsRefusedWithoutSaving() {
        val g = Gw()
        assertEquals(DebugConnectionEntry.NO_CODE, DebugConnectionEntry(g, Rs()).apply(null, 1, 1))
        assertEquals(DebugConnectionEntry.NO_CODE, DebugConnectionEntry(g, Rs()).apply("  ", 1, 1))
        assertTrue(g.saves.isEmpty())
    }
}
