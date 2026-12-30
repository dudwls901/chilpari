package kr.chilpari.board.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionGuideTest {
    private val none = PermissionSnapshot(overlay = false, batteryExempt = false, notifications = false)
    private val all = PermissionSnapshot(overlay = true, batteryExempt = true, notifications = true)

    private fun open(kind: PermissionKind, snap: PermissionSnapshot, available: Set<SettingsTarget>): Pair<OpenOutcome, List<SettingsTarget>> {
        val tried = mutableListOf<SettingsTarget>()
        val out = PermissionGuide.open(kind, snap) { t ->
            tried.add(t)
            t in available
        }
        return out to tried
    }

    @Test
    fun alreadyGrantedOpensNothing() {
        PermissionKind.entries.forEach { k ->
            val (out, tried) = open(k, all, SettingsTarget.entries.toSet())
            assertEquals(k.name, OpenOutcome.ALREADY_OK, out)
            assertTrue(k.name, tried.isEmpty())
        }
    }

    @Test
    fun openOrderTable() {
        data class Case(val title: String, val kind: PermissionKind, val available: Set<SettingsTarget>, val outcome: OpenOutcome, val tried: List<SettingsTarget>)
        listOf(
            Case("오버레이: 전용 화면", PermissionKind.OVERLAY, setOf(SettingsTarget.OVERLAY_PAGE, SettingsTarget.APP_DETAILS), OpenOutcome.OPENED, listOf(SettingsTarget.OVERLAY_PAGE)),
            Case("오버레이: 전용 화면이 없으면 앱 정보", PermissionKind.OVERLAY, setOf(SettingsTarget.APP_DETAILS), OpenOutcome.OPENED, listOf(SettingsTarget.OVERLAY_PAGE, SettingsTarget.APP_DETAILS)),
            Case("오버레이: 화면이 하나도 없음", PermissionKind.OVERLAY, emptySet(), OpenOutcome.NO_SCREEN, listOf(SettingsTarget.OVERLAY_PAGE, SettingsTarget.APP_DETAILS)),
            Case("알림: 전용 화면", PermissionKind.NOTIFICATION, setOf(SettingsTarget.NOTIFICATION_PAGE), OpenOutcome.OPENED, listOf(SettingsTarget.NOTIFICATION_PAGE)),
            Case("알림: 앱 정보로", PermissionKind.NOTIFICATION, setOf(SettingsTarget.APP_DETAILS), OpenOutcome.OPENED, listOf(SettingsTarget.NOTIFICATION_PAGE, SettingsTarget.APP_DETAILS)),
            Case("알림: 화면이 하나도 없음", PermissionKind.NOTIFICATION, emptySet(), OpenOutcome.NO_SCREEN, listOf(SettingsTarget.NOTIFICATION_PAGE, SettingsTarget.APP_DETAILS)),
            Case("배터리: 확인 창", PermissionKind.BATTERY, setOf(SettingsTarget.BATTERY_REQUEST), OpenOutcome.OPENED, listOf(SettingsTarget.BATTERY_REQUEST)),
            Case("배터리: 목록으로", PermissionKind.BATTERY, setOf(SettingsTarget.BATTERY_LIST), OpenOutcome.OPENED, listOf(SettingsTarget.BATTERY_REQUEST, SettingsTarget.BATTERY_LIST)),
            Case("배터리: 앱 정보로", PermissionKind.BATTERY, setOf(SettingsTarget.APP_DETAILS), OpenOutcome.OPENED, listOf(SettingsTarget.BATTERY_REQUEST, SettingsTarget.BATTERY_LIST, SettingsTarget.APP_DETAILS)),
            Case("배터리: 화면이 하나도 없음", PermissionKind.BATTERY, emptySet(), OpenOutcome.NO_SCREEN, listOf(SettingsTarget.BATTERY_REQUEST, SettingsTarget.BATTERY_LIST, SettingsTarget.APP_DETAILS)),
        ).forEach { c ->
            val (out, tried) = open(c.kind, none, c.available)
            assertEquals(c.title, c.outcome, out)
            assertEquals(c.title, c.tried, tried)
        }
    }

    @Test
    fun onlyTheRequestedKindIsConsulted() {
        // 오버레이만 없는 상태에서 배터리 안내를 부르면 이미 허용이라 아무것도 열지 않는다.
        val snap = PermissionSnapshot(overlay = false, batteryExempt = true, notifications = true)
        assertEquals(OpenOutcome.ALREADY_OK, open(PermissionKind.BATTERY, snap, SettingsTarget.entries.toSet()).first)
        assertEquals(OpenOutcome.OPENED, open(PermissionKind.OVERLAY, snap, SettingsTarget.entries.toSet()).first)
    }

    // ---- 화면 규칙 ----

    private class Rig(var snap: PermissionSnapshot, var outcome: OpenOutcome = OpenOutcome.OPENED) : PermissionGuideView {
        val rendered = mutableListOf<List<PermissionRowState>>()
        val opened = mutableListOf<PermissionKind>()
        val presenter = PermissionGuidePresenter({ snap }, { k, _ -> opened.add(k); outcome }, this)

        override fun render(rows: List<PermissionRowState>) {
            rendered.add(rows)
        }

        fun row(kind: PermissionKind) = rendered.last().single { it.kind == kind }
    }

    @Test
    fun rowsShowButtonOnlyForMissingPermissions() {
        val r = Rig(PermissionSnapshot(overlay = false, batteryExempt = true, notifications = false))
        r.presenter.refresh()
        assertEquals(listOf(PermissionKind.OVERLAY, PermissionKind.BATTERY, PermissionKind.NOTIFICATION), r.rendered.last().map { it.kind })
        assertTrue(r.row(PermissionKind.OVERLAY).showButton)
        assertFalse(r.row(PermissionKind.BATTERY).showButton)
        assertTrue(r.row(PermissionKind.NOTIFICATION).showButton)
    }

    @Test
    fun noScreenIsShownAndButtonHidden() {
        val r = Rig(none, OpenOutcome.NO_SCREEN)
        r.presenter.refresh()
        r.presenter.onOpenClicked(PermissionKind.OVERLAY)
        assertTrue(r.row(PermissionKind.OVERLAY).noScreen)
        assertFalse(r.row(PermissionKind.OVERLAY).showButton)
        assertFalse("다른 항목은 영향이 없다", r.row(PermissionKind.BATTERY).noScreen)
        r.presenter.refresh()
        assertTrue("다시 읽어도 그 사실은 남는다", r.row(PermissionKind.OVERLAY).noScreen)
    }

    @Test
    fun grantingAfterReturnClearsRowAndNoScreenFlag() {
        val r = Rig(none, OpenOutcome.NO_SCREEN)
        r.presenter.onOpenClicked(PermissionKind.OVERLAY)
        r.snap = r.snap.copy(overlay = true) // 설정 화면에서 허용하고 돌아왔다
        r.presenter.refresh()
        assertTrue(r.row(PermissionKind.OVERLAY).granted)
        assertFalse(r.row(PermissionKind.OVERLAY).noScreen)
    }

    @Test
    fun openedOutcomeDoesNotMarkNoScreen() {
        val r = Rig(none, OpenOutcome.OPENED)
        r.presenter.onOpenClicked(PermissionKind.NOTIFICATION)
        assertEquals(listOf(PermissionKind.NOTIFICATION), r.opened)
        assertFalse(r.row(PermissionKind.NOTIFICATION).noScreen)
        assertTrue(r.row(PermissionKind.NOTIFICATION).showButton)
    }

    @Test
    fun setupEntryTable() {
        // 연결 설정 화면: 세 가지가 모두 허용됐으면 [차례로 허용하기] 대신 '모두 허용됨'(2026-12-30 폰 확인)
        data class Case(val title: String, val snap: PermissionSnapshot, val noScreen: PermissionKind?, val entry: SetupEntry)
        listOf(
            Case("모두 허용", all, null, SetupEntry.ALL_GRANTED),
            Case("모두 없음", none, null, SetupEntry.BUTTON),
            Case("오버레이만 없음", all.copy(overlay = false), null, SetupEntry.BUTTON),
            Case("배터리만 없음", all.copy(batteryExempt = false), null, SetupEntry.BUTTON),
            Case("알림만 없음", all.copy(notifications = false), null, SetupEntry.BUTTON),
            Case("빠진 것이 설정 화면 없는 기종이어도 단추", all.copy(overlay = false), PermissionKind.OVERLAY, SetupEntry.BUTTON),
        ).forEach { c ->
            val r = Rig(c.snap, OpenOutcome.NO_SCREEN)
            r.presenter.refresh()
            if (c.noScreen != null) r.presenter.onOpenClicked(c.noScreen)
            assertEquals(c.title, c.entry, SetupEntry.of(r.rendered.last()))
        }
    }

    @Test
    fun setupEntryFollowsRefreshAfterGranting() {
        val r = Rig(all.copy(batteryExempt = false))
        r.presenter.refresh()
        assertEquals(SetupEntry.BUTTON, SetupEntry.of(r.rendered.last()))
        r.snap = all // 설정 화면에서 허용하고 돌아왔다
        r.presenter.refresh()
        assertEquals(SetupEntry.ALL_GRANTED, SetupEntry.of(r.rendered.last()))
    }
}
