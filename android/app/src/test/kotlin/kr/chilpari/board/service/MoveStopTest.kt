package kr.chilpari.board.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 데이터 이전 ②(design-handover 5-1): 새 주소를 확인해 저장하면 서비스는 끝내지 않고 MOVED로 멈춘 뒤 다시 시작한다. */
class MoveStopTest {
    @Test
    fun movedStopsTheLoopWithoutEndingTheServiceAndCanStartAgain() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        val first = rig.worker
        rig.lastListener!!.onMoved()
        assertTrue(first.stopped)
        first.drive()
        assertEquals(StopReason.MOVED, rig.registry.lastStopReason())
        assertEquals(listOf(StopReason.MOVED), rig.stopReasons)
        assertEquals("포그라운드 서비스는 그대로", 0, rig.shellEnds)
        assertFalse(rig.cpu.held || rig.wifi.held)
        // 서비스가 새 주소로 다시 짜고 시작한다
        rig.controller.onStartCommand(false)
        assertEquals(HostState.RUNNING, rig.registry.state())
        assertEquals(2, rig.workers.size)
        assertTrue(rig.cpu.held && rig.wifi.held)
        // 다시 시작한 뒤의 보통 끝남은 MOVED가 아니다
        rig.worker.stop()
        rig.worker.drive()
        assertEquals(StopReason.LOOP_ENDED, rig.registry.lastStopReason())
    }

    @Test
    fun badTokenWinsOverMoved() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.lastListener!!.onMoved()
        rig.lastListener!!.onNeedsReconnect()
        rig.worker.drive()
        assertEquals(StopReason.BAD_TOKEN, rig.registry.lastStopReason())
        assertEquals(1, rig.shellEnds)
    }
}
