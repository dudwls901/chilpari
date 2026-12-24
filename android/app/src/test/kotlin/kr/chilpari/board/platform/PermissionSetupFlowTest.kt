package kr.chilpari.board.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionSetupFlowTest {
    private fun snap(n: Boolean, o: Boolean, b: Boolean) = PermissionSnapshot(overlay = o, batteryExempt = b, notifications = n)
    private val none = snap(false, false, false)
    private val all = snap(true, true, true)
    private val ask = SetupStep.AskNotificationRuntime
    private fun open(k: PermissionKind) = SetupStep.OpenScreen(k)

    @Test
    fun orderIsNotificationOverlayBattery() {
        assertEquals(listOf(PermissionKind.NOTIFICATION, PermissionKind.OVERLAY, PermissionKind.BATTERY), PermissionSetupFlow.ORDER)
        assertEquals(PermissionSetupFlow.ORDER, PermissionSetupFlow.missing(none))
        assertEquals(listOf(PermissionKind.BATTERY), PermissionSetupFlow.missing(snap(true, true, false)))
    }

    @Test
    fun shouldShowAndProgressTable() {
        data class Case(val s: PermissionSnapshot, val show: Boolean, val count: Int)
        for (c in listOf(
            Case(none, true, 0),
            Case(snap(true, false, false), true, 1),
            Case(snap(false, true, true), true, 2),
            Case(all, false, 3),
        )) {
            assertEquals(c.s.toString(), c.show, PermissionSetupFlow.shouldShow(c.s))
            assertEquals(c.s.toString(), c.count, PermissionSetupFlow.grantedCount(c.s))
        }
    }

    @Test
    fun guidedRunOpensEachMissingInTurnOnAndroid13() {
        val r = PermissionSetupRun(33)
        assertEquals(ask, r.start(none, canAskNotificationAgain = true))
        assertTrue(r.running)
        // 알림 허용 → 바로 다른 앱 위에 표시 화면
        assertEquals(open(PermissionKind.OVERLAY), r.onReturn(snap(true, false, false), canAskNotificationAgain = false))
        // 켜고 돌아옴 → 배터리
        assertEquals(open(PermissionKind.BATTERY), r.onReturn(snap(true, true, false), false))
        // 다 됨
        assertEquals(SetupStep.AllDone, r.onReturn(all, false))
        assertFalse(r.running)
    }

    @Test
    fun android11HasNoRuntimeDialogAndOpensTheNotificationScreen() {
        val r = PermissionSetupRun(30)
        assertEquals(open(PermissionKind.NOTIFICATION), r.start(none, canAskNotificationAgain = true))
        assertEquals(open(PermissionKind.OVERLAY), r.onReturn(snap(true, false, false), true))
    }

    @Test
    fun alreadyGrantedItemsAreSkipped() {
        val r = PermissionSetupRun(33)
        assertEquals(open(PermissionKind.BATTERY), r.start(snap(true, true, false), true))
        assertEquals(SetupStep.AllDone, PermissionSetupRun(33).start(all, true))
    }

    @Test
    fun comingBackWithoutGrantingStopsAndShowsTheList() {
        val r = PermissionSetupRun(33)
        r.start(snap(true, false, false), true)
        assertEquals(SetupStep.Idle, r.onReturn(snap(true, false, false), true))
        assertFalse(r.running)
        // 멈춘 뒤 다시 돌아와도(onResume) 아무것도 열지 않는다
        assertEquals(SetupStep.Idle, r.onReturn(snap(true, false, false), true))
    }

    @Test
    fun deniedRuntimeDialogThatCannotAskAgainFallsBackToTheSettingsScreenOnce() {
        val r = PermissionSetupRun(33)
        assertEquals(ask, r.start(none, true))
        // 창이 바로 닫혔다(전에 '다시 묻지 않음'): 알림 설정 화면을 한 번 연다
        assertEquals(open(PermissionKind.NOTIFICATION), r.onReturn(none, canAskNotificationAgain = false))
        // 그래도 허용하지 않고 돌아오면 멈춘다(되풀이하지 않는다)
        assertEquals(SetupStep.Idle, r.onReturn(none, false))
        assertFalse(r.running)
    }

    @Test
    fun deniedRuntimeDialogThatCanAskAgainJustStops() {
        // 사람이 [허용 안함]을 눌렀다(다시 물을 수 있음): 설정 화면으로 밀어붙이지 않는다
        val r = PermissionSetupRun(33)
        r.start(none, true)
        assertEquals(SetupStep.Idle, r.onReturn(none, canAskNotificationAgain = true))
    }

    @Test
    fun singleItemButtonOpensOnlyThatItem() {
        val r = PermissionSetupRun(33)
        assertEquals(open(PermissionKind.OVERLAY), r.start(none, true, only = PermissionKind.OVERLAY))
        assertFalse(r.running)
        assertEquals("허용하고 돌아와도 다음으로 넘어가지 않는다", SetupStep.Idle, r.onReturn(snap(false, true, false), true))
        assertEquals("이미 허용된 항목", SetupStep.Idle, PermissionSetupRun(33).start(snap(false, true, false), true, only = PermissionKind.OVERLAY))
    }

    @Test
    fun noScreenSkipsToTheNextWhileRunning() {
        val r = PermissionSetupRun(33)
        r.start(snap(true, false, false), true)
        assertEquals(open(PermissionKind.BATTERY), r.onNoScreen(snap(true, false, false), true))
        assertEquals("배터리 허용 뒤 화면이 없던 오버레이는 다시 열지 않는다", SetupStep.Idle, r.onReturn(snap(true, false, true), true))
    }

    @Test
    fun stopIsLater() {
        val r = PermissionSetupRun(33)
        r.start(none, true)
        r.stop()
        assertFalse(r.running)
        assertEquals(SetupStep.Idle, r.onReturn(snap(true, false, false), true))
    }
}
