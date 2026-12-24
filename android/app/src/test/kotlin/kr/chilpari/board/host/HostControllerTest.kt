package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostControllerTest {
    // ---- 창 파라미터 ----

    @Test
    fun windowSpecs() {
        assertEquals(WindowSpec(1, 1, false), WindowSpec.of(WindowSize.SMALL))
        assertEquals(WindowSpec(-1, -1, true), WindowSpec.of(WindowSize.FULL))
    }

    // ---- 붙이기 / 키우기 / 줄이기 ----

    @Test
    fun startAttachesSmallWindow() {
        val r = HostRig()
        r.host.start()
        assertEquals(listOf("attach 1x1 touch=false"), r.window.journal)
        assertEquals(HostState.SMALL, r.host.state())
    }

    @Test
    fun growsOnCallVisibleAndShrinksOnClose() {
        val r = HostRig()
        r.host.start()
        r.host.setCallVisible(true)
        assertEquals(HostState.FULL, r.host.state())
        r.host.setCallVisible(true) // 되풀이는 창을 건드리지 않는다
        r.host.setCallVisible(false)
        assertEquals(HostState.SMALL, r.host.state())
        assertEquals(
            listOf("attach 1x1 touch=false", "resize -1x-1 touch=true", "resize 1x1 touch=false"),
            r.window.journal,
        )
    }

    @Test
    fun stateTable() {
        data class Case(val title: String, val permission: Boolean, val attachOk: Boolean, val expected: HostState)
        listOf(
            Case("권한 있음, 붙음", true, true, HostState.SMALL),
            Case("권한 없음", false, true, HostState.NO_PERMISSION),
            Case("권한 있다는데 붙이기 실패", true, false, HostState.ATTACH_FAILED),
        ).forEach { c ->
            val r = HostRig(permission = c.permission)
            r.window.attachOk = c.attachOk
            r.host.start()
            assertEquals(c.title, c.expected, r.host.state())
            if (!c.permission) assertFalse("권한 없으면 붙이기를 시도하지 않는다", r.window.journal.any { it.startsWith("attach") })
        }
    }

    @Test
    fun attachExceptionIsAttachFailed() {
        val r = HostRig()
        r.window.attachThrows = true
        r.host.start()
        assertEquals(HostState.ATTACH_FAILED, r.host.state())
    }

    @Test
    fun callVisibleWithoutWindowRetriesAttachAsFull() {
        val r = HostRig()
        r.window.attachOk = false
        r.host.start()
        r.window.attachOk = true
        r.host.setCallVisible(true)
        assertEquals(HostState.FULL, r.host.state())
        assertEquals("attach -1x-1 touch=true", r.window.journal.last())
    }

    @Test
    fun stopDetaches() {
        val r = HostRig().shown()
        r.host.stop()
        assertEquals("detach", r.window.journal.last())
        assertEquals(HostState.DETACHED, r.host.state())
    }

    // ---- DisplayGate ----

    @Test
    fun gateTrueOnlyAfterVisualStateCallback() {
        val r = HostRig().shown()
        val out = r.confirm()
        assertTrue("콜백 전에는 답이 없다", out.isEmpty())
        r.drawCallback()
        assertEquals(listOf(true), out)
    }

    @Test
    fun gateFalseTable() {
        data class Case(val title: String, val permission: Boolean, val screenOn: Boolean, val attachOk: Boolean, val grow: Boolean)
        listOf(
            Case("권한 없음", false, true, true, true),
            Case("붙이기 실패", true, true, false, true),
            Case("화면 꺼짐", true, false, true, true),
            Case("작은 창(호출이 안 뜸)", true, true, true, false),
        ).forEach { c ->
            val r = HostRig(permission = c.permission, screenOn = c.screenOn)
            r.window.attachOk = c.attachOk
            r.host.start()
            if (c.grow) r.host.setCallVisible(true)
            val out = r.confirm()
            assertEquals(c.title, listOf(false), out)
            assertTrue("${c.title}: 콜백을 요청하지 않는다", r.window.visualCallbacks.isEmpty())
        }
    }

    @Test
    fun gateFalseWhenScreenTurnsOffBeforeCallback() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.screenOn = false
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun gateFalseWhenPermissionRevokedBeforeCallback() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.permission = false
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun staleCallbackAfterShrinkIsFalse() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.host.setCallVisible(false)
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun staleCallbackAfterShrinkAndGrowAgainIsFalse() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.host.setCallVisible(false)
        r.host.setCallVisible(true) // 같은 크기로 돌아와도 낡은 확인이다
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun staleCallbackAfterRendererGoneIsFalse() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.host.onRendererGone()
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun timeoutGivesFalseAndLateCallbackIsIgnored() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.scheduler.advance(HostController.CONFIRM_TIMEOUT_MS - 1)
        assertTrue(out.isEmpty())
        r.scheduler.advance(1)
        assertEquals(listOf(false), out)
        r.drawCallback() // 늦은 콜백은 두 번째 답을 만들지 않는다
        assertEquals(listOf(false), out)
    }

    @Test
    fun callbackCancelsTimeoutSoNoSecondAnswer() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.drawCallback()
        r.scheduler.advance(10_000)
        assertEquals(listOf(true), out)
    }

    @Test
    fun duplicateCallbackAnswersOnce() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.drawCallback()
        r.drawCallback()
        assertEquals(listOf(true), out)
    }

    @Test
    fun callbackAfterStopIsFalse() {
        val r = HostRig().shown()
        val out = r.confirm()
        r.host.stop()
        r.drawCallback()
        assertEquals(listOf(false), out)
    }

    // ---- 소리·알림 폴백 ----

    @Test
    fun fallbackAlertTable() {
        data class Case(val title: String, val permission: Boolean, val attachOk: Boolean, val alerts: Int)
        listOf(
            Case("창 있음: 알림 없음", true, true, 0),
            Case("권한 없음: 알림 한 건", false, true, 1),
            Case("붙이기 실패: 알림 한 건", true, false, 1),
        ).forEach { c ->
            val r = HostRig(permission = c.permission)
            r.window.attachOk = c.attachOk
            r.host.start()
            r.host.onCallArrived()
            assertEquals(c.title, c.alerts, r.alerts)
        }
    }

    @Test
    fun noPermissionNeverReportsDrawn() {
        val r = HostRig(permission = false)
        r.host.start()
        r.host.setCallVisible(true)
        assertEquals(listOf(false), r.confirm())
    }

    // ---- 렌더러 종료 ----

    @Test
    fun rendererGoneRebuildsAndReturnsToSmall() {
        val r = HostRig().shown()
        r.host.onRendererGone()
        assertEquals(listOf("attach 1x1 touch=false", "resize -1x-1 touch=true", "rebuild", "resize 1x1 touch=false"), r.window.journal)
        assertEquals(HostState.SMALL, r.host.state())
    }

    @Test
    fun rendererGoneWithoutWindowTriesToAttach() {
        val r = HostRig(permission = false)
        r.host.start()
        r.permission = true
        r.host.onRendererGone()
        assertEquals(HostState.SMALL, r.host.state())
    }

    @Test
    fun logsHaveNoCallIdOrContent() {
        val r = HostRig(permission = false)
        r.host.start()
        r.host.onCallArrived()
        r.confirm("00000000000000000000000000000001")
        assertTrue(r.logs.none { it.contains("0000") })
    }

    @Test
    fun openSettingsGoesThroughThePlan() {
        val r = HostRig().shown() // 오버레이 창이 전체 크기로 보인다
        r.host.openSettings()
        assertEquals(listOf("direct", "notify"), r.opener.journal)
    }
}
