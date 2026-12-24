package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.FAKE_TOKEN_MARK
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 부팅·업데이트 방송 결정 표(#64). 저장소를 읽거나 서비스를 시작한 순서를 기록해 확인한다. */
class BootStartTest {
    private class Rig(
        unlocked: Boolean = true,
        result: PollerSettingsResult = PollerSettingsResult.Ok(PollerSettings("https://script.example.test/exec", FAKE_TOKEN_MARK, 2, 5, 0)),
        startAllowed: Boolean = true,
    ) {
        val journal = mutableListOf<String>()
        val logs = mutableListOf<String>()
        val start = BootStart(
            unlock = StorageUnlock { journal += "unlock?"; unlocked },
            settings = PollerSettingsSource { journal += "read"; result },
            starter = BoardServiceStarter { journal += "start"; startAllowed },
            log = BoardLog { logs += it },
        )
    }

    private val ok = PollerSettingsResult.Ok(PollerSettings("https://script.example.test/exec", FAKE_TOKEN_MARK, 2, 5, 0))
    private val actions = listOf(BootStart.ACTION_BOOT_COMPLETED, BootStart.ACTION_MY_PACKAGE_REPLACED)

    @Test
    fun decisionTable() {
        data class Case(val name: String, val unlocked: Boolean, val result: PollerSettingsResult, val allowed: Boolean, val outcome: BootOutcome, val journal: List<String>)
        val cases = listOf(
            Case("연결 코드 있음", true, ok, true, BootOutcome.STARTED, listOf("unlock?", "read", "start")),
            Case("연결 코드 없음", true, PollerSettingsResult.NotConfigured, true, BootOutcome.NOT_CONFIGURED, listOf("unlock?", "read")),
            Case("저장돼 있으나 못 읽음", true, PollerSettingsResult.Unreadable, true, BootOutcome.UNREADABLE, listOf("unlock?", "read")),
            Case("저장소 잠김: 읽지 않고 미룸", false, ok, true, BootOutcome.DEFERRED_LOCKED, listOf("unlock?")),
            Case("저장소 잠김, 코드 없음", false, PollerSettingsResult.NotConfigured, true, BootOutcome.DEFERRED_LOCKED, listOf("unlock?")),
            Case("시스템이 시작 거부", true, ok, false, BootOutcome.START_REFUSED, listOf("unlock?", "read", "start")),
        )
        for (action in actions) for (c in cases) {
            val rig = Rig(c.unlocked, c.result, c.allowed)
            assertEquals("${c.name} / $action", c.outcome, rig.start.onBroadcast(action))
            assertEquals("${c.name} / $action 호출 순서", c.journal, rig.journal)
        }
    }

    @Test
    fun otherActionsDoNothingAtAll() {
        for (a in listOf(null, "", "android.intent.action.USER_PRESENT", "android.intent.action.PACKAGE_REPLACED", BootStart.ACTION_LOCKED_BOOT_COMPLETED)) {
            val rig = Rig()
            assertEquals("$a", BootOutcome.IGNORED, rig.start.onBroadcast(a))
            assertTrue("$a 는 저장소도 잠금도 건드리지 않는다", rig.journal.isEmpty())
        }
    }

    @Test
    fun lockedStorageIsNeverReadEvenForLockedBootBroadcast() {
        val rig = Rig(unlocked = false)
        rig.start.onBroadcast(BootStart.ACTION_LOCKED_BOOT_COMPLETED)
        assertFalse(rig.journal.contains("read"))
        assertFalse(rig.journal.contains("start"))
    }

    @Test
    fun logsOutcomeNamesOnly() {
        val rig = Rig()
        rig.start.onBroadcast(BootStart.ACTION_BOOT_COMPLETED)
        assertEquals(listOf("boot outcome=STARTED"), rig.logs)
        assertFalse(rig.logs.joinToString().contains(FAKE_TOKEN_MARK))
        assertFalse(rig.logs.joinToString().contains("script.example"))
    }

    @Test
    fun handledActionConstantsMatchTheSystemStrings() {
        assertEquals("android.intent.action.BOOT_COMPLETED", BootStart.ACTION_BOOT_COMPLETED)
        assertEquals("android.intent.action.MY_PACKAGE_REPLACED", BootStart.ACTION_MY_PACKAGE_REPLACED)
        assertEquals("android.intent.action.LOCKED_BOOT_COMPLETED", BootStart.ACTION_LOCKED_BOOT_COMPLETED)
    }
}
