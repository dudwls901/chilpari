package kr.chilpari.board.service

import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.FAKE_TOKEN_MARK
import kr.chilpari.board.settings.PollerSettingsResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceControllerTest {
    @Test
    fun startEntersForegroundBeforeAnythingElse() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(restart = false)
        assertEquals(
            listOf("foreground.enter", "settings.read", "factory.create", "acquire:cpu", "acquire:wifi", "worker.start"),
            rig.journal,
        )
        assertEquals(HostState.RUNNING, rig.registry.state())
        assertNotNull(rig.registry.poller())
        assertNull(rig.registry.lastStopReason())
        assertEquals(0, rig.shellEnds)
    }

    @Test
    fun foregroundIsEnteredEvenWhenNotConfigured() {
        // startForegroundService 뒤 5초 안에 startForeground를 부르지 않으면 시스템이 앱을 죽인다. 곧 멈출 때도 먼저 부른다.
        val rig = ServiceRig(PollerSettingsResult.NotConfigured)
        rig.controller.onStartCommand(false)
        assertEquals(listOf("foreground.enter", "settings.read", "shell.end"), rig.journal.filterNot { it.startsWith("release") })
        assertEquals(StopReason.NOT_CONFIGURED, rig.registry.lastStopReason())
        assertEquals(HostState.STOPPED, rig.registry.state())
        assertTrue(rig.workers.isEmpty())
        assertEquals(0, rig.factoryCalls)
        assertEquals(0, rig.cpu.acquires + rig.wifi.acquires)
    }

    @Test
    fun unreadableSettingsStopWithTheirOwnReason() {
        val rig = ServiceRig(PollerSettingsResult.Unreadable)
        rig.controller.onStartCommand(false)
        assertEquals(StopReason.UNREADABLE, rig.registry.lastStopReason())
        assertEquals(1, rig.shellEnds)
        assertEquals(0, rig.cpu.acquires)
    }

    @Test
    fun foregroundDeniedStopsWithoutReadingSettingsOrTakingLocks() {
        val rig = ServiceRig()
        rig.foregroundOk = false
        rig.controller.onStartCommand(false)
        assertEquals(StopReason.FOREGROUND_DENIED, rig.registry.lastStopReason())
        assertEquals(0, rig.settingsReads)
        assertEquals(0, rig.cpu.acquires + rig.wifi.acquires)
        assertEquals(1, rig.shellEnds)
        assertTrue(rig.workers.isEmpty())
    }

    @Test
    fun pollerCreationFailureStopsBeforeTakingLocks() {
        val rig = ServiceRig()
        rig.factoryFails = true
        rig.controller.onStartCommand(false)
        assertEquals(StopReason.START_FAILED, rig.registry.lastStopReason())
        assertEquals(0, rig.cpu.acquires + rig.wifi.acquires)
        assertEquals(1, rig.shellEnds)
        assertTrue("예외 문구가 로그에 있음", rig.logs.none { it.contains("detail") })
    }

    @Test
    fun secondStartWhileRunningCreatesNothingNew() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        val first = rig.registry.poller()
        rig.controller.onStartCommand(false)
        rig.controller.onStartCommand(true)
        assertEquals(1, rig.factoryCalls)
        assertEquals(1, rig.workers.size)
        assertSame(first, rig.registry.poller())
        assertEquals("시작 명령마다 포그라운드에 들어가야 한다", 3, rig.foregroundEnters)
        assertEquals(1, rig.cpu.acquires)
    }

    @Test
    fun systemRestartWithNullIntentResumesFromTheStoredSeq() {
        val rig = ServiceRig()
        rig.storage.shown = 12
        rig.controller.onStartCommand(restart = true)
        val status = rig.registry.poller()!!.status()
        assertEquals(12L, status.shownSeq)
        assertEquals(12L, status.cursor)
        assertTrue(rig.logs.any { it.contains("restarted") })
    }

    @Test
    fun destroyReleasesLocksStopsWorkerAndDoesNotEndServiceAgain() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.controller.onDestroy()
        assertTrue(rig.worker.stopped)
        assertFalse(rig.cpu.held)
        assertFalse(rig.wifi.held)
        assertEquals(StopReason.STOPPED_EXTERNALLY, rig.registry.lastStopReason())
        assertNull(rig.registry.poller())
        assertEquals(0, rig.shellEnds)
    }

    @Test
    fun destroyAfterSelfStopKeepsTheOriginalReason() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.server.validToken = false
        rig.worker.drive()
        assertEquals(StopReason.BAD_TOKEN, rig.registry.lastStopReason())
        rig.controller.onDestroy()
        assertEquals(StopReason.BAD_TOKEN, rig.registry.lastStopReason())
        assertEquals(1, rig.shellEnds)
    }

    @Test
    fun destroyBeforeEverStartedChangesNothing() {
        val rig = ServiceRig()
        rig.controller.onDestroy()
        assertEquals(HostState.IDLE, rig.registry.state())
        assertEquals(0, rig.shellEnds)
    }

    @Test
    fun badTokenStopsPollingReleasesLocksAndEndsTheService() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        assertTrue(rig.cpu.held && rig.wifi.held)
        rig.server.validToken = false
        rig.worker.drive()
        assertEquals(StopReason.BAD_TOKEN, rig.registry.lastStopReason())
        assertEquals(HostState.STOPPED, rig.registry.state())
        assertNull(rig.registry.poller())
        assertFalse(rig.cpu.held)
        assertFalse(rig.wifi.held)
        assertEquals(1, rig.shellEnds)
        val pollsAtStop = rig.server.pollStarts.size
        rig.worker.drive()
        assertEquals("멈춘 뒤에는 폴링하지 않는다", pollsAtStop, rig.server.pollStarts.size)
    }

    @Test
    fun loopEndingByItselfIsLoopEnded() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.worker.end() // 이유 없이 끝난 루프(폴러는 RUNNING)
        assertEquals(StopReason.LOOP_ENDED, rig.registry.lastStopReason())
        assertFalse(rig.cpu.held)
        assertEquals(1, rig.shellEnds)
    }

    @Test
    fun staleWorkerEndAfterStopIsIgnored() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.controller.onDestroy()
        val ends = rig.shellEnds
        rig.worker.end()
        assertEquals(ends, rig.shellEnds)
        assertEquals(StopReason.STOPPED_EXTERNALLY, rig.registry.lastStopReason())
    }

    @Test
    fun staleWorkerCannotStopTheNextRun() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        val old = rig.worker
        rig.controller.onDestroy()
        rig.controller.onStartCommand(false)
        assertEquals(2, rig.workers.size)
        old.end()
        assertEquals(HostState.RUNNING, rig.registry.state())
        assertTrue(rig.cpu.held)
    }

    @Test
    fun clearedConnectionCodeStopsTheNextStart() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.controller.onDestroy()
        rig.settingsResult = PollerSettingsResult.NotConfigured // 연결 코드 삭제
        rig.controller.onStartCommand(restart = true) // START_STICKY 재시작
        assertEquals(StopReason.NOT_CONFIGURED, rig.registry.lastStopReason())
        assertFalse(rig.cpu.held)
        assertEquals(1, rig.shellEnds)
    }

    @Test
    fun pollerNotificationsWakeTheWorker() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        val poller = rig.registry.poller()!!
        poller.onPageReady(0)
        rig.server.addCall()
        rig.worker.loop.step()
        val id = poller.takeEvents().flatMap { e -> e.calls.map { it.getString("id") } }.single()
        val before = rig.worker.wakes
        poller.onScreenClaimsShown(id)
        poller.onDrawConfirmed(id)
        assertEquals(before + 1, rig.worker.wakes)
    }

    @Test
    fun locksAreHeldOnlyWhileRunningAcrossEveryStopPath() {
        val paths = mapOf<String, (ServiceRig) -> Unit>(
            "destroy" to { r -> r.controller.onDestroy() },
            "bad_token" to { r -> r.server.validToken = false; r.worker.drive() },
            "loop_ended" to { r -> r.worker.end() },
        )
        for ((name, stop) in paths) {
            val rig = ServiceRig()
            rig.controller.onStartCommand(false)
            assertTrue("$name 시작 뒤 락", rig.cpu.held && rig.wifi.held)
            stop(rig)
            assertFalse("$name 뒤 CPU 락", rig.cpu.held)
            assertFalse("$name 뒤 와이파이락", rig.wifi.held)
            assertEquals("$name 획득·해제 횟수", rig.cpu.acquires, rig.cpu.releases)
            assertEquals("$name 획득·해제 횟수", rig.wifi.acquires, rig.wifi.releases)
        }
    }

    @Test
    fun hostExposesPollerOnlyWhileRunning() {
        val rig = ServiceRig()
        assertEquals(HostState.IDLE, rig.registry.state())
        assertNull(rig.registry.poller())
        rig.controller.onStartCommand(false)
        assertTrue(rig.registry.poller() is BoardPoller)
        rig.controller.onDestroy()
        assertEquals(HostState.STOPPED, rig.registry.state())
        assertNull(rig.registry.poller())
    }

    @Test
    fun lockFailureDoesNotPreventPolling() {
        val rig = ServiceRig()
        rig.cpu.failAcquire = true
        rig.controller.onStartCommand(false)
        assertEquals(HostState.RUNNING, rig.registry.state())
        assertTrue(rig.worker.started)
        assertTrue(rig.logs.any { it.contains("locks partial") })
    }

    @Test
    fun logsHoldNoTokenOrCallContent() {
        val rig = ServiceRig()
        rig.controller.onStartCommand(false)
        rig.server.addCall()
        rig.worker.loop.step()
        rig.server.validToken = false
        rig.worker.drive()
        val text = rig.logs.joinToString("\n") + rig.registry.toString()
        for (secret in listOf(FAKE_TOKEN_MARK, "별하율", "과학실", "준비물", "script.example.test")) {
            assertFalse("로그에 $secret", text.contains(secret))
        }
    }
}
