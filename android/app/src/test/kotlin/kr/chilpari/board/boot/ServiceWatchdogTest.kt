package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.FAKE_TOKEN_MARK
import kr.chilpari.board.service.HostState
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.service.StopReason
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.PollerSettingsResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 서비스 감시 알람이 울렸을 때의 결정 표(#123). */
class ServiceWatchdogTest {
    private val ok = PollerSettingsResult.Ok(PollerSettings("https://script.example.test/exec", FAKE_TOKEN_MARK, 2, 5, 0))

    private data class Case(
        val name: String,
        val state: HostState,
        val reason: StopReason?,
        val result: PollerSettingsResult,
        val allowed: Boolean,
        val outcome: WatchdogOutcome,
        val journal: List<String>,
    )

    @Test
    fun decisionTable() {
        val cases = listOf(
            Case("서비스가 돌고 있음: 다음 알람만", HostState.RUNNING, null, ok, true, WatchdogOutcome.RUNNING, listOf("arm")),
            Case("새 프로세스(재시작 예약이 취소됨), 설정 있음", HostState.IDLE, null, ok, true, WatchdogOutcome.STARTED, listOf("read", "arm", "start")),
            Case("새 프로세스, 시작 거부: 다음 알람에 다시", HostState.IDLE, null, ok, false, WatchdogOutcome.START_REFUSED, listOf("read", "arm", "start")),
            Case("새 프로세스, 설정 없음(코드 삭제 뒤)", HostState.IDLE, null, PollerSettingsResult.NotConfigured, true, WatchdogOutcome.NOT_CONFIGURED, listOf("read", "disarm")),
            Case("새 프로세스, 못 읽음", HostState.IDLE, null, PollerSettingsResult.Unreadable, true, WatchdogOutcome.NOT_CONFIGURED, listOf("read", "disarm")),
            Case("bad_token으로 멈춤: 되풀이하지 않음", HostState.STOPPED, StopReason.BAD_TOKEN, ok, true, WatchdogOutcome.STOPPED_ON_PURPOSE, listOf("disarm")),
            Case("설정 없음으로 멈춤", HostState.STOPPED, StopReason.NOT_CONFIGURED, ok, true, WatchdogOutcome.STOPPED_ON_PURPOSE, listOf("disarm")),
            Case("폴러를 못 만들어 멈춤", HostState.STOPPED, StopReason.START_FAILED, ok, true, WatchdogOutcome.STOPPED_ON_PURPOSE, listOf("disarm")),
            Case("밖에서 내려짐(시스템), 설정 있음: 다시 시작", HostState.STOPPED, StopReason.STOPPED_EXTERNALLY, ok, true, WatchdogOutcome.STARTED, listOf("read", "arm", "start")),
            Case("밖에서 내려짐(코드 삭제): 알람 풂", HostState.STOPPED, StopReason.STOPPED_EXTERNALLY, PollerSettingsResult.NotConfigured, true, WatchdogOutcome.NOT_CONFIGURED, listOf("read", "disarm")),
            Case("루프가 스스로 끝남: 다시 시작", HostState.STOPPED, StopReason.LOOP_ENDED, ok, true, WatchdogOutcome.STARTED, listOf("read", "arm", "start")),
            Case("포그라운드 거부: 다시 해 봄", HostState.STOPPED, StopReason.FOREGROUND_DENIED, ok, false, WatchdogOutcome.START_REFUSED, listOf("read", "arm", "start")),
        )
        for (c in cases) {
            val journal = mutableListOf<String>()
            val logs = mutableListOf<String>()
            val dog = ServiceWatchdog(
                state = { c.state },
                lastStopReason = { c.reason },
                settings = PollerSettingsSource { journal += "read"; c.result },
                starter = BoardServiceStarter { journal += "start"; c.allowed },
                alarm = object : WatchdogAlarm {
                    override fun arm() { journal += "arm" }
                    override fun disarm() { journal += "disarm" }
                },
                log = BoardLog { logs += it },
            )
            assertEquals(c.name, c.outcome, dog.onAlarm())
            assertEquals(c.name, c.journal, journal)
            assertEquals(c.name, c.outcome == WatchdogOutcome.STARTED, logs.contains("watchdog started service"))
            assertFalse("로그에 토큰이 없다", logs.any { it.contains(FAKE_TOKEN_MARK) })
        }
    }

    @Test
    fun everyStopReasonHasAnArmingDecision() {
        val keep = StopReason.values().filter { ServiceWatchdog.keepsArmedAfter(it) }.toSet()
        // MOVED(데이터 이전 ②)는 서비스가 곧바로 새 주소로 다시 짠다. 그 사이 무슨 일이 있어도 알람이 다시 시작한다
        assertEquals(setOf(StopReason.FOREGROUND_DENIED, StopReason.LOOP_ENDED, StopReason.STOPPED_EXTERNALLY, StopReason.MOVED), keep)
    }

    @Test
    fun intervalIsOneMinute() {
        assertTrue(ServiceWatchdog.INTERVAL_MS == 60_000L)
    }
}
