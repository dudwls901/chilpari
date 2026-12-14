package kr.chilpari.board.bridge

import kr.chilpari.board.poller.ConfirmResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** `DISPLAYED` 게이트(절대 규칙 8). 가짜 포트 표와, 진짜 폴러·가짜 서버에서 서버 기록으로 판정하는 시험. */
class BridgeGateTest {
    @Test
    fun gateTrueForwardsExactlyOnce() {
        val t = BridgeRig(gate = ControlledGate(immediate = true))
        t.bridge.reportShown(ID_A)
        t.bridge.reportShown(ID_A)
        t.bridge.reportShown(ID_A)
        assertEquals(listOf("claim:$ID_A", "confirm:$ID_A"), t.fake.calls)
    }

    @Test
    fun gateFalseForwardsNothingAndAllowsRetry() {
        val t = BridgeRig(gate = ControlledGate(immediate = false))
        t.bridge.reportShown(ID_A)
        assertEquals(listOf("claim:$ID_A"), t.fake.calls) // 확인 보고는 없다
        t.gate.immediate = true
        t.bridge.reportShown(ID_A) // 화면이 다시 알리면 다시 물어본다
        assertEquals(listOf("claim:$ID_A", "claim:$ID_A", "confirm:$ID_A"), t.fake.calls)
    }

    @Test
    fun delayedGateWaitsAndDuplicateClaimsDoNotStack() {
        val t = BridgeRig()
        t.bridge.reportShown(ID_A)
        t.bridge.reportShown(ID_A)
        assertEquals(1, t.gate.requests.size)
        assertTrue("답이 오기 전에는 보고 없음", t.fake.calls.none { it.startsWith("confirm") })
        t.gate.answer(0, true)
        assertEquals(1, t.fake.calls.count { it == "confirm:$ID_A" })
    }

    @Test
    fun gateAnsweringTwiceForwardsOnce() {
        val t = BridgeRig()
        t.bridge.reportShown(ID_A)
        t.gate.answer(0, true)
        t.gate.answer(0, true)
        assertEquals(1, t.fake.calls.count { it == "confirm:$ID_A" })
    }

    @Test
    fun gateNeverAnsweringReportsNothing() {
        val t = BridgeRig()
        t.bridge.reportShown(ID_A)
        assertTrue(t.fake.calls.none { it.startsWith("confirm") })
    }

    @Test
    fun gateThrowingReportsNothing() {
        val t = BridgeRig(gate = ControlledGate(throws = true))
        t.bridge.reportShown(ID_A)
        assertTrue(t.fake.calls.none { it.startsWith("confirm") })
        assertTrue(t.logs.any { it.contains("gate_error") })
    }

    @Test
    fun lateAnswerFromBeforeReloadIsIgnored() {
        val t = BridgeRig()
        t.bridge.reportShown(ID_A)
        t.bridge.pageReady(0) // 화면이 다시 떴다
        t.gate.answer(0, true)
        assertTrue("이전 화면의 확인은 버린다", t.fake.calls.none { it.startsWith("confirm") })
    }

    @Test
    fun oldAnswerCannotCompleteTheNewPagesRequest() {
        val t = BridgeRig()
        t.bridge.reportShown(ID_A)
        t.bridge.pageReady(0)
        t.bridge.reportShown(ID_A) // 새 화면이 같은 호출을 다시 그렸다고 알린다
        assertEquals(2, t.gate.requests.size)
        t.gate.answer(0, true) // 이전 화면의 늦은 확인
        assertTrue(t.fake.calls.none { it.startsWith("confirm") })
        t.gate.answer(1, true)
        assertEquals(1, t.fake.calls.count { it == "confirm:$ID_A" })
    }

    @Test
    fun confirmNotAcceptedIsNotRememberedAsForwarded() {
        val t = BridgeRig(gate = ControlledGate(immediate = true))
        t.fake.confirmResult = ConfirmResult.NOT_CLAIMED
        t.bridge.reportShown(ID_A)
        t.fake.confirmResult = ConfirmResult.ACCEPTED
        t.bridge.reportShown(ID_A)
        assertEquals(2, t.fake.calls.count { it == "confirm:$ID_A" })
    }

    @Test
    fun logsHoldOnlyIdPrefixAndCodes() {
        val t = BridgeRig(gate = ControlledGate(immediate = false))
        t.bridge.reportShown(ID_A)
        t.bridge.speak(ID_A, "별하율 학생, 과학실로 오세요.", 9)
        val text = t.logs.joinToString("\n")
        assertTrue(text.contains(ID_A.take(8)))
        assertTrue("호출 ID 전체가 로그에 있음", !text.contains(ID_A))
        assertTrue(!text.contains("별하율") && !text.contains("과학실"))
    }

    // ---- 진짜 폴러와 가짜 서버: 서버가 받은 보고로 판정 ----

    private fun delivered(t: PollerBridgeRig): String {
        t.rig.server.addCall()
        t.rig.run(4_000)
        val ids = t.callIds(t.events())
        assertEquals(1, ids.size)
        return ids[0]
    }

    @Test
    fun serverSeesDisplayedOnlyAfterGateTrue() {
        val t = PollerBridgeRig()
        val id = delivered(t)
        t.bridge.reportShown(id)
        t.rig.run(10_000)
        assertTrue("게이트 답 전에는 DISPLAYED 없음", t.displayed(id).isEmpty())
        t.gate.answer(0, true)
        t.rig.run(10_000)
        assertEquals(1, t.displayed(id).size)
        assertEquals("UNKNOWN", t.displayed(id)[0].displayState)
        assertTrue(t.rig.server.reportAttempts.any { it.stage == "RECEIVED" && it.callId == id })
    }

    @Test
    fun serverSeesReceivedOnlyWhenGateFalse() {
        val t = PollerBridgeRig(ControlledGate(immediate = false))
        val id = delivered(t)
        t.bridge.reportShown(id)
        t.rig.run(20_000)
        assertTrue(t.displayed(id).isEmpty())
        assertEquals(1, t.rig.server.reportAttempts.count { it.stage == "RECEIVED" && it.callId == id && it.ok })
    }

    @Test
    fun screenClaimWithoutDeliveryNeverReaches() {
        val t = PollerBridgeRig(ControlledGate(immediate = true))
        t.bridge.reportShown(ID_B) // 화면에 건넨 적 없는 호출
        t.rig.run(10_000)
        assertTrue(t.gate.requests.isEmpty())
        assertTrue(t.rig.server.reportAttempts.none { it.stage == "DISPLAYED" })
    }

    @Test
    fun sameCallReportedTwiceReachesServerOnce() {
        val t = PollerBridgeRig(ControlledGate(immediate = true))
        val id = delivered(t)
        repeat(3) { t.bridge.reportShown(id) }
        t.rig.run(10_000)
        assertEquals(1, t.displayed(id).size)
    }

    @Test
    fun answerFromBeforeReloadDoesNotReportAfterReload() {
        val t = PollerBridgeRig()
        val id = delivered(t)
        t.bridge.reportShown(id)
        t.bridge.pageReady(0)
        t.gate.answer(0, true)
        t.rig.run(10_000)
        assertTrue(t.displayed(id).isEmpty())
    }
}
