package kr.chilpari.board.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** core/handover-move.js가 만든 boardKnow 시험 벡터(contract/board-know.json)를 Kotlin [BoardKnow]로 확인한다. */
class BoardKnowContractTest {
    private val fx = ContractFixtures.load("board-know")

    @Test
    fun vectorsMatchCore() {
        for (v in ContractFixtures.cases(fx, "vectors")) {
            val title = v["title"] as String
            val token = v["token"] as String
            val url = v["url"] as String
            val n = v["n"] as String
            assertEquals(title, v["boardMessage"], BoardKnow.message(BoardKnow.ROLE_BOARD, url, n))
            assertEquals(title, v["serverMessage"], BoardKnow.message(BoardKnow.ROLE_SERVER, url, n))
            assertEquals(title, v["p"], BoardKnow.proof(token, url, n))
            assertEquals(title, v["q"], BoardKnow.hmacHex(token, v["serverMessage"] as String))
            val answer = ContractFixtures.map(v["answer"])
            assertEquals(title, true, answer["ok"])
            assertTrue(title, BoardKnow.verifyAnswer(token, url, n, answer["q"] as String))
            assertFalse(title, BoardKnow.verifyAnswer(token, url, n, v["p"] as String))
        }
        assertEquals("bad_proof", ContractFixtures.map(fx["wrongToken"])["error"])
    }

    @Test
    fun movedUrlShapeMatchesCore() {
        for (c in ContractFixtures.cases(fx, "urls")) {
            assertEquals(c["title"] as String, c["expectedValid"], BoardKnow.isMovedUrl(c["url"] as String, allowLocalCleartext = false))
        }
        val poll = ContractFixtures.map(fx["movedPoll"])
        assertEquals(true, poll["ok"])
        assertTrue(BoardKnow.isMovedUrl(poll["moved"] as String, false))
    }

    @Test
    fun nonceShape() {
        repeat(20) { assertTrue(BoardKnow.isNonce(BoardKnow.newNonce())) }
    }
}
