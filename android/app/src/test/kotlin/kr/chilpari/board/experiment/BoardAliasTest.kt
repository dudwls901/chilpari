package kr.chilpari.board.experiment

import kr.chilpari.board.signal.Pseudo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BoardAliasTest {
    @Test
    fun sdkNumbersMapToVersionAliases() {
        val table = mapOf(30 to "A11 보드", 31 to "A12 보드", 32 to "A12 보드", 33 to "A13 보드", 34 to "A14 보드")
        for ((sdk, alias) in table) assertEquals(alias, BoardAlias.forSdk(sdk)?.value)
        for (sdk in listOf(0, 29, 37, 999, -1)) assertNull("sdk $sdk", BoardAlias.forSdk(sdk))
    }

    @Test
    fun onlyTheAliasShapeIsAccepted() {
        assertEquals("A11 보드", BoardAlias.of("A11 보드")?.value)
        assertEquals("A13 보드", BoardAlias.of("A13 보드")?.value)
        val rejected = listOf(
            "", "A 보드", "A111 보드", "a11 보드", "A11 보드\n", "A11 보드 | x", "MODEL-123", "XY-9000", Pseudo.NAME, Pseudo.URL,
            Pseudo.CODE, "A11  보드", " A11 보드", "A11 보드 과학실",
        )
        for (s in rejected) assertNull("거절해야 함: $s", BoardAlias.of(s))
    }
}
