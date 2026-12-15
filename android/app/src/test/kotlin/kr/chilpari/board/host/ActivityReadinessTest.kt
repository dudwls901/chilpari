package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Test

/** 앱을 처음 띄운 직후, 틀이 창에 붙은 뒤에 서비스에 다시 알리는 규칙(#122). */
class ActivityReadinessTest {
    @Test
    fun notifyTable() {
        data class Case(val title: String, val steps: List<String>, val expected: Boolean)
        listOf(
            Case("resume 뒤 창이 준비되면 알린다", listOf("resume"), true),
            Case("resume 전에 창이 준비돼도 알리지 않는다", emptyList(), false),
            Case("pause 뒤에는 알리지 않는다", listOf("resume", "pause"), false),
            Case("pause 뒤 다시 resume하면 알린다", listOf("resume", "pause", "resume"), true),
        ).forEach { c ->
            val r = ActivityReadiness()
            c.steps.forEach { if (it == "resume") r.onResume() else r.onPause() }
            assertEquals(c.title, c.expected, r.onWindowReady())
        }
    }
}
