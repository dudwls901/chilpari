package kr.chilpari.board.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FitMathTest {
    @Test
    fun flowWrapsToTheNextLineTable() {
        data class Case(val title: String, val sizes: List<Pair<Int, Int>>, val avail: Int, val places: List<Pair<Int, Int>>, val w: Int, val h: Int)
        for (c in listOf(
            Case("비었다", emptyList(), 500, emptyList(), 0, 0),
            Case("한 줄에 다 들어간다", listOf(100 to 50, 100 to 50), 500, listOf(0 to 0, 110 to 0), 210, 50),
            Case("꼭 맞는다(틈 포함)", listOf(200 to 50, 200 to 50), 410, listOf(0 to 0, 210 to 0), 410, 50),
            Case("1px 모자라면 다음 줄", listOf(200 to 50, 200 to 50), 409, listOf(0 to 0, 0 to 58), 200, 108),
            Case("줄 높이는 그 줄에서 가장 높은 것", listOf(100 to 40, 100 to 70, 300 to 30), 250, listOf(0 to 0, 110 to 0, 0 to 78), 300, 108),
            Case("혼자 넓은 단추는 혼자 한 줄", listOf(600 to 50, 100 to 50), 500, listOf(0 to 0, 0 to 58), 600, 108),
        )) {
            val f = FitMath.flow(c.sizes, c.avail, 10, 8)
            assertEquals(c.title, c.places, f.places.map { it.x to it.y })
            assertEquals(c.title, c.w, f.width)
            assertEquals(c.title, c.h, f.height)
        }
    }

    @Test
    fun flowNeverPlacesASecondChildPastTheEdge() {
        for (avail in listOf(120, 300, 719, 1080, 3840)) {
            val sizes = (1..9).map { (60 + it * 37) to 50 }
            val f = FitMath.flow(sizes, avail, 12, 10)
            for ((i, p) in f.places.withIndex()) {
                if (p.x > 0) assertTrue("avail=$avail #$i", p.x + sizes[i].first <= avail)
            }
        }
    }

    @Test
    fun gridKeepsTheLabelInsideTheCellTable() {
        // (화면 폭, 필요한 폭, 단추 수) → (열, 칸 폭). 틈 14, 최소 160, 최대 220.
        data class Case(val title: String, val avail: Int, val needed: Int, val count: Int, val cols: Int, val cell: Int)
        for (c in listOf(
            Case("넓은 칠판, 짧은 글자: 최대 폭까지 넓힌다", 1800, 120, 3, 3, 220),
            Case("넓은 칠판, 반 10개", 1800, 120, 10, 10, 167),
            Case("글자가 최대보다 넓으면 글자 폭(1학년이 220에 안 들어가던 경우)", 1800, 268, 3, 3, 268),
            Case("글자가 넓어 열이 준다", 1000, 268, 10, 3, 268),
            Case("폰: 160 둘이 안 들어가면 한 열", 320, 150, 6, 1, 220),
            Case("화면보다 넓은 글자는 화면 폭(글자는 단추가 줄인다)", 300, 400, 3, 1, 300),
            Case("폭이 없으면 한 열", 0, 100, 3, 1, 0),
        )) {
            val (cols, cell) = FitMath.grid(c.avail, 14, 160, 220, c.needed, c.count)
            assertEquals(c.title + " 열", c.cols, cols)
            assertEquals(c.title + " 칸", c.cell, cell)
            if (c.avail > 0) {
                assertTrue(c.title + " 화면 안", cols * cell + (cols - 1) * 14 <= c.avail)
                assertTrue(c.title + " 글자 안", cell >= minOf(c.needed, c.avail))
            }
        }
    }

    @Test
    fun largestFittingShrinksOnlyWhenNeeded() {
        val measure = { size: Float -> size * 3f } // 글자 3개, 글자 폭 = 크기
        assertEquals(56f, FitMath.largestFitting(56f, 20f, 200f, measure), 0.01f)
        val fitted = FitMath.largestFitting(56f, 20f, 150f, measure)
        assertTrue(fitted <= 50f && fitted > 49.5f)
        assertEquals(20f, FitMath.largestFitting(56f, 20f, 30f, measure), 0.01f)
        assertEquals("폭을 모르면 그대로", 56f, FitMath.largestFitting(56f, 20f, 0f, measure), 0.01f)
    }

    @Test
    fun clippedTable() {
        assertTrue(!FitMath.clipped(listOf(100f, 80f), 100, 60, 60, false))
        assertTrue("반올림 1px", !FitMath.clipped(listOf(101f), 100, 61, 60, false))
        assertTrue("폭 넘침(1학ㄴ)", FitMath.clipped(listOf(130f), 100, 40, 60, false))
        assertTrue("높이 넘침", FitMath.clipped(listOf(90f), 100, 80, 60, false))
        assertTrue("말줄임", FitMath.clipped(listOf(90f), 100, 40, 60, true))
    }
}
