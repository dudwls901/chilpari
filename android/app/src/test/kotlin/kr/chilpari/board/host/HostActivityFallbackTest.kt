package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 오버레이 권한이 없을 때 앱 화면(Activity)에 호출을 띄우는 방식의 결정(#66). 절대 규칙 8: `DISPLAYED`가 나가려면
 * 호출 화면이 실제로 보이는 켜진 화면에 그려졌어야 한다. 앱이 앞에 없고 권한도 없으면 소리·알림뿐이다.
 */
class HostActivityFallbackTest {
    // ---- 표시 방식 ----

    @Test
    fun modeTable() {
        data class Case(
            val title: String,
            val permission: Boolean,
            val overlayOk: Boolean,
            val front: Boolean,
            val activityOk: Boolean,
            val expected: HostMode,
        )
        listOf(
            Case("권한 있음, 창 붙음", true, true, false, true, HostMode.OVERLAY),
            Case("권한 있음, 앱이 앞: 앱 화면에 띄운다(2026-12-30 빈 화면 수정)", true, true, true, true, HostMode.ACTIVITY),
            Case("권한 있음, 앱이 앞인데 틀에 못 붙임: 오버레이로", true, true, true, false, HostMode.OVERLAY),
            Case("권한 있음, 창 못 붙임, 앱이 뒤", true, false, false, true, HostMode.NONE),
            Case("권한 없음, 앱이 앞", false, true, true, true, HostMode.ACTIVITY),
            Case("권한 없음, 앱이 뒤", false, true, false, true, HostMode.NONE),
            Case("권한 없음, 앱이 앞인데 틀에 못 붙임", false, true, true, false, HostMode.NONE),
        ).forEach { c ->
            val r = HostRig(permission = c.permission)
            r.window.attachOk = c.overlayOk
            r.activity.front = c.front
            r.activity.attachOk = c.activityOk
            r.host.start()
            assertEquals(c.title, c.expected, r.host.mode())
            if (!c.permission) assertFalse("권한 없으면 오버레이 창을 시도하지 않는다: ${c.title}", r.window.journal.any { it.startsWith("attach") })
            if (!c.front) assertTrue("앱이 뒤면 앱 화면 틀에 붙이지 않는다: ${c.title}", r.activity.journal.isEmpty())
            if (c.front && c.activityOk) assertFalse("앱 화면에 붙으면 오버레이 창을 붙이지 않는다: ${c.title}", r.window.journal.any { it.startsWith("attach") })
        }
    }

    // ---- DisplayGate ----

    @Test
    fun gateTrueOnlyAfterActivityVisualStateCallback() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        assertTrue("콜백 전에는 답이 없다", out.isEmpty())
        assertTrue("오버레이 창에는 요청하지 않는다", r.window.visualCallbacks.isEmpty())
        r.activityDrawCallback()
        assertEquals(listOf(true), out)
    }

    @Test
    fun gateFalseTable() {
        data class Case(
            val title: String,
            val front: Boolean,
            val screenOn: Boolean,
            val activityOk: Boolean,
            val callVisible: Boolean,
        )
        listOf(
            Case("앱이 뒤", false, true, true, true),
            Case("화면 꺼짐", true, false, true, true),
            Case("틀에 못 붙임", true, true, false, true),
            Case("호출 화면이 안 뜸", true, true, true, false),
        ).forEach { c ->
            val r = HostRig(permission = false, screenOn = c.screenOn)
            r.activity.front = c.front
            r.activity.attachOk = c.activityOk
            r.host.start()
            if (c.callVisible) r.host.setCallVisible(true)
            assertEquals(c.title, listOf(false), r.confirm())
            assertTrue("${c.title}: 콜백을 요청하지 않는다", r.activity.visualCallbacks.isEmpty() && r.window.visualCallbacks.isEmpty())
        }
    }

    @Test
    fun gateFalseWhenActivityLeavesFrontBeforeCallback() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.activity.front = false
        r.host.refresh()
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun gateFalseWhenActivityHiddenWithoutRefresh() {
        // 알림 없이 가려졌어도(예: 분할 화면) 콜백이 왔을 때 지금 앞이 아니면 거짓이다.
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.activity.front = false
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun gateFalseWhenScreenTurnsOffBeforeCallback() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.screenOn = false
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun staleCallbackAfterReattachIsFalse() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.host.refresh() // 틀이 바뀌었을 수 있다(다시 붙임). 그 전에 요청한 확인은 낡았다
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun staleCallbackAfterCallClosedIsFalse() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.host.setCallVisible(false)
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun timeoutGivesFalse() {
        val r = HostRig().shownInActivity()
        val out = r.confirm()
        r.scheduler.advance(HostController.CONFIRM_TIMEOUT_MS)
        assertEquals(listOf(false), out)
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun grantedOverlayAppInBackgroundUsesTheWindowGate() {
        // 권한이 있고 앱이 뒤에 있으면 확인은 오버레이 창에 대해서만 한다. 앞에 왔는지는 refresh가 알린다.
        val r = HostRig(permission = true).shown()
        val out = r.confirm()
        assertTrue(r.activity.visualCallbacks.isEmpty())
        r.drawCallback()
        assertEquals(listOf(true), out)
    }

    @Test
    fun grantedAndInFrontUsesTheActivityGate() {
        val r = HostRig(permission = true)
        r.activity.front = true
        r.host.start()
        r.host.setCallVisible(true)
        val out = r.confirm()
        assertTrue("오버레이 창에는 요청하지 않는다", r.window.visualCallbacks.isEmpty())
        r.activityDrawCallback()
        assertEquals(listOf(true), out)
    }

    // ---- 소리·알림 폴백 ----

    @Test
    fun alertTable() {
        data class Case(val title: String, val permission: Boolean, val front: Boolean, val alerts: Int)
        listOf(
            Case("오버레이 있음", true, false, 0),
            Case("권한 있음, 앱이 앞: 화면이 띄운다", true, true, 0),
            Case("권한 없음, 앱이 앞: 화면이 띄운다", false, true, 0),
            Case("권한 없음, 앱이 뒤: 소리·알림 한 건", false, false, 1),
        ).forEach { c ->
            val r = HostRig(permission = c.permission)
            r.activity.front = c.front
            r.host.start()
            r.host.onCallArrived()
            assertEquals(c.title, c.alerts, r.alerts)
        }
    }

    @Test
    fun leavingFrontWithUnconfirmedCallAlertsOnce() {
        val r = HostRig().shownInActivity()
        r.host.onCallArrived()
        assertEquals("앱이 앞이면 도착 때는 알리지 않는다", 0, r.alerts)
        r.activity.front = false
        r.host.refresh()
        assertEquals("확인되기 전에 앞을 벗어나면 그때 알린다", 1, r.alerts)
        r.host.refresh()
        assertEquals("같은 호출로 두 번 알리지 않는다", 1, r.alerts)
    }

    @Test
    fun leavingFrontAfterConfirmedCallDoesNotAlert() {
        val r = HostRig().shownInActivity()
        r.host.onCallArrived()
        r.confirm()
        r.activityDrawCallback()
        r.activity.front = false
        r.host.refresh()
        assertEquals(0, r.alerts)
    }

    @Test
    fun callArrivingAfterSilentlyHiddenStillAlerts() {
        // 앞/뒤 알림이 늦거나 빠져도 도착 시점에 앱이 앞이 아니면 소리·알림을 낸다.
        val r = HostRig().shownInActivity()
        r.activity.front = false
        r.host.onCallArrived()
        assertEquals(1, r.alerts)
    }

    @Test
    fun leavingFrontWithoutCallDoesNotAlert() {
        val r = HostRig().shownInActivity()
        r.activity.front = false
        r.host.refresh()
        assertEquals(0, r.alerts)
    }

    // ---- 전환 ----

    @Test
    fun activityComingToFrontLaterAttaches() {
        val r = HostRig(permission = false)
        r.host.start()
        assertEquals(HostMode.NONE, r.host.mode())
        r.activity.front = true
        r.host.refresh()
        assertEquals(HostMode.ACTIVITY, r.host.mode())
        assertEquals(listOf("attach"), r.activity.journal)
    }

    @Test
    fun leavingFrontDetaches() {
        val r = HostRig().shownInActivity()
        r.activity.front = false
        r.host.refresh()
        assertEquals(HostMode.NONE, r.host.mode())
        assertEquals("detach", r.activity.journal.last())
    }

    @Test
    fun grantedWhileInActivityStaysInActivity() {
        val r = HostRig().shownInActivity()
        r.permission = true
        r.host.refresh() // 설정 화면에서 허용하고 돌아왔다. 앱 화면이 앞이므로 그대로 앱 화면에 띄운다
        assertEquals(HostMode.ACTIVITY, r.host.mode())
        assertTrue("오버레이 창은 붙이지 않는다", r.window.journal.isEmpty())
    }

    @Test
    fun grantedThenLeavingFrontMovesToOverlayFull() {
        val r = HostRig().shownInActivity()
        r.permission = true
        r.host.refresh()
        r.activity.front = false
        r.host.refresh()
        assertEquals(HostMode.OVERLAY, r.host.mode())
        assertEquals("앱 화면의 틀에서 먼저 뗀다", "detach", r.activity.journal.last())
        assertEquals("호출이 아직 떠 있으므로 전체 크기로 붙는다", HostState.FULL, r.host.state())
        assertEquals("attach -1x-1 touch=true", r.window.journal.last())
    }

    @Test
    fun revokedWhileOverlayMovesToActivityWhenInFront() {
        val r = HostRig().shown()
        r.permission = false
        r.activity.front = true
        r.host.refresh()
        assertEquals("창만 떼고 WebView는 살린다", "remove", r.window.journal.last())
        assertEquals(HostMode.ACTIVITY, r.host.mode())
    }

    @Test
    fun revokedWhileOverlayAndNotInFrontIsNone() {
        val r = HostRig().shown()
        r.permission = false
        r.host.refresh()
        assertEquals(HostMode.NONE, r.host.mode())
        assertEquals(listOf(false), r.confirm())
    }

    @Test
    fun setCallVisibleInActivityDoesNotTouchOverlayWindow() {
        val r = HostRig().shownInActivity()
        r.host.setCallVisible(false)
        r.host.setCallVisible(true)
        assertTrue(r.window.journal.isEmpty())
    }

    @Test
    fun rendererGoneInActivityRebuildsWithoutOverlayAttach() {
        val r = HostRig().shownInActivity()
        r.host.onRendererGone()
        assertEquals(listOf("rebuild"), r.window.journal)
        assertEquals(HostMode.ACTIVITY, r.host.mode())
    }

    @Test
    fun stopDetachesActivityThenWindow() {
        val r = HostRig().shownInActivity()
        r.host.stop()
        assertEquals("detach", r.activity.journal.last())
        assertEquals(listOf("detach"), r.window.journal) // WebView를 없앤다
        assertEquals(HostMode.NONE, r.host.mode())
    }

    // ---- 연결 설정 열기 ----

    @Test
    fun settingsOpenPlanTable() {
        data class Case(val title: String, val front: Boolean, val overlay: Boolean, val notif: Boolean, val expected: List<OpenStep>)
        listOf(
            Case("앱이 앞", true, false, true, listOf(OpenStep.START_DIRECT)),
            Case("앱이 앞(알림 거부여도)", true, false, false, listOf(OpenStep.START_DIRECT)),
            Case("오버레이가 보임", false, true, true, listOf(OpenStep.START_DIRECT, OpenStep.POST_NOTIFICATION)),
            Case("보이는 창 없음, 알림 가능", false, false, true, listOf(OpenStep.POST_NOTIFICATION)),
            Case("보이는 창 없음, 알림 거부", false, false, false, listOf(OpenStep.START_DIRECT)),
        ).forEach { c ->
            assertEquals(c.title, c.expected, SettingsOpenPlan.plan(c.front, c.overlay, c.notif))
        }
    }

    @Test
    fun openSettingsFromBackgroundPostsNotificationInsteadOfStartingActivity() {
        val r = HostRig(permission = false)
        r.host.start()
        r.host.openSettings()
        assertEquals(listOf("notify"), r.opener.journal)
    }

    @Test
    fun openSettingsInFrontStartsDirectly() {
        val r = HostRig().shownInActivity()
        r.host.openSettings()
        assertEquals(listOf("direct"), r.opener.journal)
    }

    @Test
    fun openSettingsWithSmallOverlayDoesNotCountAsVisible() {
        val r = HostRig() // 작은 창(1x1)은 보이는 창이 아니다
        r.host.start()
        r.host.openSettings()
        assertEquals(listOf("notify"), r.opener.journal)
    }

    @Test
    fun openSettingsWithoutNotificationsFallsBackToDirect() {
        val r = HostRig(permission = false)
        r.opener.allowed = false
        r.host.start()
        r.host.openSettings()
        assertEquals(listOf("direct"), r.opener.journal)
    }

    // ---- 겉모양 ----

    @Test
    fun mainThreadHostExposesModeAfterMainRuns() {
        val r = HostRig(permission = false)
        r.activity.front = true
        val poster = QueuePoster()
        val host = MainThreadHost(r.host, poster)
        host.start()
        assertEquals("메인에서 돌기 전에는 바뀌지 않는다", HostMode.NONE, host.mode)
        poster.runAll()
        assertEquals(HostMode.ACTIVITY, host.mode)
        r.activity.front = false
        host.refresh()
        poster.runAll()
        assertEquals(HostMode.NONE, host.mode)
    }

    @Test
    fun logsHaveNoCallIdOrContentInActivityMode() {
        val r = HostRig().shownInActivity()
        r.host.onCallArrived()
        r.confirm("00000000000000000000000000000001")
        r.activity.front = false
        r.host.refresh()
        assertTrue(r.logs.none { it.contains("0000") })
    }
}
