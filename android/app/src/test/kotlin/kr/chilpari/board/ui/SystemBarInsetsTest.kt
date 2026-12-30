package kr.chilpari.board.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemBarInsetsTest {
    private val bars = Sides(0, 80, 0, 48) // 상태 표시줄 80, 내비게이션 막대 48
    private val cutout = Sides(0, 96, 0, 0) // 카메라 구멍이 상태 표시줄보다 깊다
    private val keyboard = Sides(0, 0, 0, 900)

    @Test
    fun onlyEdgeToEdgeDevicesNeedIt() {
        assertFalse("보드 Android 11", SystemBarInsets.needed(30))
        assertFalse("보드 Android 13", SystemBarInsets.needed(33))
        assertFalse(SystemBarInsets.needed(34))
        assertTrue("Android 15", SystemBarInsets.needed(35))
        assertTrue("Android 16", SystemBarInsets.needed(36))
    }

    @Test
    fun marginsTable() {
        data class Case(val title: String, val sdk: Int, val bars: Sides, val cutout: Sides, val ime: Sides?, val want: Sides)
        listOf(
            Case("Android 11은 그대로", 30, bars, cutout, keyboard, Sides.ZERO),
            Case("Android 13은 그대로", 33, bars, cutout, keyboard, Sides.ZERO),
            Case("막대만", 35, bars, Sides.ZERO, null, Sides(0, 80, 0, 48)),
            Case("카메라 구멍이 더 깊으면 그만큼", 36, bars, cutout, null, Sides(0, 96, 0, 48)),
            Case("가로 화면: 옆 막대와 옆 구멍", 35, Sides(0, 60, 120, 0), Sides(90, 0, 0, 0), null, Sides(90, 60, 120, 0)),
            Case("키보드가 뜨면 아래는 키보드 높이(막대를 더하지 않는다)", 35, bars, cutout, keyboard, Sides(0, 96, 0, 900)),
            Case("키보드가 닫혀 있으면 아래는 막대", 35, bars, cutout, Sides.ZERO, Sides(0, 96, 0, 48)),
            Case("입력칸 없는 화면은 키보드를 보지 않는다", 35, bars, cutout, null, Sides(0, 96, 0, 48)),
        ).forEach { c ->
            assertEquals(c.title, c.want, SystemBarInsets.margins(c.sdk, c.bars, c.cutout, c.ime))
        }
    }
}
