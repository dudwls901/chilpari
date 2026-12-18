package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.FAKE_TOKEN_MARK
import kr.chilpari.board.service.HostState
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult
import org.junit.Assert.assertEquals
import org.junit.Test

/** 앱 화면이 새 프로세스에서 만들어질 때 서비스를 되살리는 결정 표(#123). */
class LaunchReviveTest {
    private val ok = PollerSettingsResult.Ok(PollerSettings("https://script.example.test/exec", FAKE_TOKEN_MARK, 2, 5, 0))

    @Test
    fun decisionTable() {
        data class Case(val name: String, val state: HostState, val result: PollerSettingsResult, val allowed: Boolean, val outcome: ReviveOutcome, val journal: List<String>)
        val cases = listOf(
            Case("새 프로세스, 설정 있음", HostState.IDLE, ok, true, ReviveOutcome.STARTED, listOf("read", "start")),
            Case("새 프로세스, 설정 없음", HostState.IDLE, PollerSettingsResult.NotConfigured, true, ReviveOutcome.SKIPPED_NOT_CONFIGURED, listOf("read")),
            Case("새 프로세스, 못 읽음", HostState.IDLE, PollerSettingsResult.Unreadable, true, ReviveOutcome.SKIPPED_NOT_CONFIGURED, listOf("read")),
            Case("새 프로세스, 시작 거부", HostState.IDLE, ok, false, ReviveOutcome.START_REFUSED, listOf("read", "start")),
            Case("서비스가 돌고 있음", HostState.RUNNING, ok, true, ReviveOutcome.SKIPPED_SERVICE_KNOWN, emptyList()),
            Case("서비스가 멈춤(bad_token 등): 존중", HostState.STOPPED, ok, true, ReviveOutcome.SKIPPED_SERVICE_KNOWN, emptyList()),
        )
        for (c in cases) {
            val journal = mutableListOf<String>()
            val revive = LaunchRevive(
                state = { c.state },
                settings = PollerSettingsSource { journal += "read"; c.result },
                starter = BoardServiceStarter { journal += "start"; c.allowed },
                log = BoardLog { },
            )
            assertEquals(c.name, c.outcome, revive.onActivityCreated())
            assertEquals(c.name, c.journal, journal)
        }
    }
}
