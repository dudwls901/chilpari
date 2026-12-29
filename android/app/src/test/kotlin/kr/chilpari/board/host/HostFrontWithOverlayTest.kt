package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 오버레이 권한이 있어도 앱 화면(MainActivity)이 앞이면 보드 화면을 앱 화면에 띄운다(2026-12-30 A13 칠판, release v0.2.0:
 * 권한이 있으면 WebView가 1x1 오버레이 창에만 있어 앱 화면이 제목 막대만 있는 빈 화면이었다).
 * 뒤로 가면 오버레이 창이 이어받고, 호출 중이었으면 전체 크기로 붙는다. 절대 규칙 8: 옮길 때마다 낡은 확인은 거짓이다.
 */
class HostFrontWithOverlayTest {
    // ---- 둘 곳 표 ----

    @Test
    fun placementTable() {
        data class Case(
            val title: String,
            val permission: Boolean,
            val front: Boolean,
            val callVisible: Boolean,
            val mode: HostMode,
            val state: HostState,
        )
        listOf(
            Case("권한 있음, 앱이 앞, 대기", true, true, false, HostMode.ACTIVITY, HostState.ACTIVITY),
            Case("권한 있음, 앱이 앞, 호출 중", true, true, true, HostMode.ACTIVITY, HostState.ACTIVITY),
            Case("권한 있음, 앱이 뒤, 대기: 1x1 오버레이", true, false, false, HostMode.OVERLAY, HostState.SMALL),
            Case("권한 있음, 앱이 뒤, 호출 중: 전체 오버레이", true, false, true, HostMode.OVERLAY, HostState.FULL),
            Case("권한 없음, 앱이 앞(그대로)", false, true, false, HostMode.ACTIVITY, HostState.ACTIVITY),
            Case("권한 없음, 앱이 뒤(그대로)", false, false, false, HostMode.NONE, HostState.NO_PERMISSION),
        ).forEach { c ->
            val r = HostRig(permission = c.permission)
            r.activity.front = c.front
            r.host.start()
            if (c.callVisible) r.host.setCallVisible(true)
            assertEquals(c.title, c.mode, r.host.mode())
            assertEquals(c.title, c.state, r.host.state())
            if (c.front) {
                assertTrue("${c.title}: 앱 화면에 붙인다", r.activity.attached)
                assertFalse("${c.title}: 오버레이 창은 붙이지 않는다", r.window.journal.any { it.startsWith("attach") })
            } else {
                assertTrue("${c.title}: 앱 화면에는 붙이지 않는다", r.activity.journal.isEmpty())
            }
        }
    }

    // ---- 앞 → 뒤 ----

    /** 권한 있음, 앱 화면이 앞에서 호출이 떠 있는 상태. */
    private fun shownInFrontWithPermission(): HostRig {
        val r = HostRig(permission = true)
        r.activity.front = true
        r.host.start()
        r.host.setCallVisible(true)
        return r
    }

    @Test
    fun midCallGoingToBackgroundMovesToFullOverlay() {
        val r = shownInFrontWithPermission()
        r.host.onCallArrived()
        val stale = r.confirm()
        r.activity.front = false
        r.host.refresh() // onPause
        assertEquals(HostMode.OVERLAY, r.host.mode())
        assertEquals(HostState.FULL, r.host.state())
        assertEquals("앱 화면에서 먼저 떼고", "detach", r.activity.journal.last())
        assertEquals("전체 크기 오버레이로 붙인다", listOf("attach -1x-1 touch=true"), r.window.journal)
        assertEquals("권한이 있어 오버레이가 이어받으므로 소리·알림만 내지 않는다", 0, r.alerts)
        r.activityDrawCallback()
        assertEquals("옮기기 전에 요청한 확인은 거짓", listOf(false), stale)
        val fresh = r.confirm()
        r.drawCallback()
        assertEquals("오버레이 창에서 다시 확인하면 참", listOf(true), fresh)
    }

    @Test
    fun midCallGoingToBackgroundWithFailedOverlayAlertsOnce() {
        val r = shownInFrontWithPermission()
        r.host.onCallArrived()
        r.window.attachOk = false
        r.activity.front = false
        r.host.refresh()
        assertEquals(HostMode.NONE, r.host.mode())
        assertEquals("오버레이로도 못 띄우면 소리·알림 한 건", 1, r.alerts)
        r.host.refresh()
        assertEquals(1, r.alerts)
    }

    @Test
    fun idleGoingToBackgroundAttachesSmallOverlay() {
        val r = HostRig(permission = true)
        r.activity.front = true
        r.host.start()
        r.activity.front = false
        r.host.refresh()
        assertEquals(listOf("attach 1x1 touch=false"), r.window.journal)
        assertEquals(HostState.SMALL, r.host.state())
        assertEquals(0, r.alerts)
    }

    @Test
    fun callInBackgroundThenGrowsOverlay() {
        val r = HostRig(permission = true)
        r.activity.front = true
        r.host.start()
        r.activity.front = false
        r.host.refresh()
        r.host.onCallArrived()
        r.host.setCallVisible(true)
        assertEquals(0, r.alerts)
        assertEquals("resize -1x-1 touch=true", r.window.journal.last())
        val out = r.confirm()
        r.drawCallback()
        assertEquals(listOf(true), out)
    }

    // ---- 뒤 → 앞 ----

    @Test
    fun comingToFrontMovesFromOverlayToActivity() {
        val r = HostRig(permission = true).shown() // 앱이 뒤, 전체 오버레이에 호출
        val stale = r.confirm()
        r.activity.front = true
        r.host.refresh() // onResume
        assertEquals(HostMode.ACTIVITY, r.host.mode())
        assertEquals("창만 떼고 WebView는 살린다", "remove", r.window.journal.last())
        assertFalse(r.window.journal.contains("detach"))
        assertEquals(listOf("attach"), r.activity.journal)
        r.drawCallback()
        assertEquals("옮기기 전에 오버레이에 요청한 확인은 거짓", listOf(false), stale)
        val fresh = r.confirm()
        assertTrue("오버레이 창에는 새로 요청하지 않는다", r.window.visualCallbacks.size == 1)
        r.activityDrawCallback()
        assertEquals(listOf(true), fresh)
    }

    @Test
    fun setCallVisibleWhileInFrontDoesNotTouchOverlay() {
        val r = shownInFrontWithPermission()
        r.host.setCallVisible(false)
        r.host.setCallVisible(true)
        assertTrue(r.window.journal.isEmpty())
    }

    @Test
    fun roundTripKeepsOneHostAtATime() {
        val r = HostRig(permission = true)
        r.host.start() // 뒤: 1x1
        r.activity.front = true
        r.host.refresh() // 앞
        r.activity.front = false
        r.host.refresh() // 다시 뒤
        assertEquals(listOf("attach 1x1 touch=false", "remove", "attach 1x1 touch=false"), r.window.journal)
        assertEquals(listOf("attach", "detach"), r.activity.journal)
        assertEquals(HostMode.OVERLAY, r.host.mode())
    }

    @Test
    fun activityHiddenWithoutRefreshIsNotDrawn() {
        // 앞/뒤 알림이 늦어도 콜백이 온 순간 앱 화면이 앞이 아니면 거짓이다.
        val r = shownInFrontWithPermission()
        val out = r.confirm()
        r.activity.front = false
        r.activityDrawCallback()
        assertEquals(listOf(false), out)
    }

    @Test
    fun rendererGoneInFrontRebuildsInActivity() {
        val r = shownInFrontWithPermission()
        r.host.onRendererGone()
        assertEquals(listOf("rebuild"), r.window.journal)
        assertEquals(HostMode.ACTIVITY, r.host.mode())
    }

    @Test
    fun stopInFrontDetachesBoth() {
        val r = shownInFrontWithPermission()
        r.host.stop()
        assertEquals("detach", r.activity.journal.last())
        assertEquals(listOf("detach"), r.window.journal)
        assertEquals(HostMode.NONE, r.host.mode())
    }

    @Test
    fun openSettingsInFrontStartsDirectly() {
        val r = shownInFrontWithPermission()
        r.host.openSettings()
        assertEquals(listOf("direct"), r.opener.journal)
    }
}
