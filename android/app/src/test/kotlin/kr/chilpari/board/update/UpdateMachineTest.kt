package kr.chilpari.board.update

import android.content.pm.PackageInstaller
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateMachineTest {
    private val sha = "ab".repeat(32)
    private val newer = ReleaseInfo(5, "0.5.0", sha, "chilpari-board.apk")
    private val same = ReleaseInfo(4, "0.4.0", sha, "chilpari-board.apk")

    private fun machine(debug: Boolean = false, initial: UpdateState = UpdateState.Idle) = UpdateMachine(currentCode = 4, debugBuild = debug, initial = initial)

    private fun available(problem: Problem? = null) = UpdateState.Available(newer, false, problem)

    @Test
    fun checkThenInstallHappyPath() {
        val m = machine()
        assertEquals(Step(UpdateState.Checking, UpdateEffect.FetchInfo), m.onCheckClicked())
        assertEquals(Step(available()), m.onFetched(FetchResult.Ok(newer)))
        assertEquals(Step(UpdateState.Downloading(newer), UpdateEffect.Download(newer)), m.onInstallClicked(canInstall = true))
        assertEquals(Step(UpdateState.Installing(newer), UpdateEffect.Install(newer)), m.onDownloaded(DownloadResult.OK))
        assertEquals(Step(UpdateState.UpToDate("0.5.0")), m.onInstallResult(InstallOutcome.SUCCESS))
    }

    /** 표: 확인 결과 → 상태. */
    @Test
    fun fetchResultTable() {
        data class Case(val debug: Boolean, val r: FetchResult, val expect: UpdateState)
        for (c in listOf(
            Case(false, FetchResult.Ok(newer), available()),
            Case(false, FetchResult.Ok(same), UpdateState.UpToDate("0.4.0")),
            Case(true, FetchResult.Ok(newer), UpdateState.Available(newer, true)),
            Case(false, FetchResult.Network, UpdateState.CheckFailed(Problem.CHECK_NETWORK)),
            Case(false, FetchResult.BadInfo, UpdateState.CheckFailed(Problem.CHECK_BAD_INFO)),
        )) {
            val m = machine(c.debug)
            m.onCheckClicked()
            assertEquals(c.toString(), Step(c.expect), m.onFetched(c.r))
        }
    }

    /** 표: 받기 결과 → 상태(OK만 설치로, 나머지는 새 버전 있음 + 이유, 다시 누를 수 있다). */
    @Test
    fun downloadResultTable() {
        val table = mapOf(
            DownloadResult.NETWORK to Problem.DOWNLOAD_NETWORK,
            DownloadResult.HASH_MISMATCH to Problem.HASH_MISMATCH,
            DownloadResult.WRONG_APK to Problem.WRONG_APK,
            DownloadResult.STORAGE to Problem.STORAGE,
            DownloadResult.TOO_LARGE to Problem.TOO_LARGE,
        )
        assertEquals(DownloadResult.entries.size - 1, table.size)
        for ((r, p) in table) {
            val m = machine(initial = UpdateState.Downloading(newer))
            assertEquals(r.toString(), Step(available(p)), m.onDownloaded(r))
            // 다시 누르면 다시 받는다
            assertEquals(Step(UpdateState.Downloading(newer), UpdateEffect.Download(newer)), m.onInstallClicked(true))
        }
    }

    /** 표: 설치 결과 → 상태. */
    @Test
    fun installOutcomeTable() {
        val table = mapOf(
            InstallOutcome.CANCELLED to Problem.INSTALL_CANCELLED,
            InstallOutcome.CONFLICT to Problem.INSTALL_CONFLICT,
            InstallOutcome.STORAGE to Problem.STORAGE,
            InstallOutcome.BLOCKED to Problem.INSTALL_BLOCKED,
            InstallOutcome.FAILED to Problem.INSTALL_FAILED,
        )
        assertEquals(InstallOutcome.entries.size - 1, table.size)
        for ((o, p) in table) {
            val m = machine(initial = UpdateState.Installing(newer))
            assertEquals(o.toString(), Step(available(p)), m.onInstallResult(o))
        }
        val m = machine(initial = UpdateState.Installing(newer))
        assertEquals(Step(available(Problem.INSTALL_FAILED)), m.onSessionFailed())
    }

    @Test
    fun withoutInstallPermissionOpensTheSettingsScreenAndContinuesOnReturn() {
        val m = machine(initial = available())
        assertEquals(Step(UpdateState.WaitingPermission(newer), UpdateEffect.OpenPermissionScreen), m.onInstallClicked(canInstall = false))
        // 허용하고 돌아옴 → 이어서 받는다
        assertEquals(Step(UpdateState.Downloading(newer), UpdateEffect.Download(newer)), m.onResumed(canInstall = true))
    }

    @Test
    fun returningWithoutPermissionStopsWithAHint() {
        val m = machine(initial = available())
        m.onInstallClicked(false)
        assertEquals(Step(available(Problem.NEED_PERMISSION)), m.onResumed(false))
        // 다시 누르면 다시 설정 화면
        assertEquals(UpdateEffect.OpenPermissionScreen, m.onInstallClicked(false).effect)
    }

    @Test
    fun missingPermissionScreen() {
        val m = machine(initial = UpdateState.WaitingPermission(newer))
        assertEquals(Step(available(Problem.NO_PERMISSION_SCREEN)), m.onPermissionScreenMissing())
    }

    @Test
    fun debugBuildNeverDownloads() {
        val m = machine(debug = true, initial = UpdateState.Available(newer, true))
        assertEquals(Step(UpdateState.Available(newer, true)), m.onInstallClicked(true))
        assertEquals(Step(UpdateState.Available(newer, true)), m.onInstallClicked(false))
    }

    @Test
    fun installOnlyFromAvailable() {
        for (s in listOf(UpdateState.Idle, UpdateState.Checking, UpdateState.UpToDate("0.4.0"), UpdateState.CheckFailed(Problem.CHECK_NETWORK), UpdateState.Downloading(newer), UpdateState.Installing(newer))) {
            val m = machine(initial = s)
            assertEquals(s.toString(), Step(s), m.onInstallClicked(true))
        }
    }

    @Test
    fun busyStatesIgnoreCheckAndStrayResults() {
        for (s in listOf(UpdateState.Checking, UpdateState.Downloading(newer))) {
            val m = machine(initial = s)
            assertTrue(m.busy)
            assertEquals(Step(s), m.onCheckClicked())
        }
        // 설치 화면을 기다리다 결과가 오지 않아도 다시 확인할 수 있다
        val waiting = machine(initial = UpdateState.Installing(newer))
        assertFalse(waiting.busy)
        assertEquals(UpdateEffect.FetchInfo, waiting.onCheckClicked().effect)
        // 엉뚱한 때 온 결과는 무시
        val idle = machine()
        assertEquals(Step(UpdateState.Idle), idle.onFetched(FetchResult.Ok(newer)))
        assertEquals(Step(UpdateState.Idle), idle.onDownloaded(DownloadResult.OK))
        assertEquals(Step(UpdateState.Idle), idle.onInstallResult(InstallOutcome.SUCCESS))
        assertEquals(Step(UpdateState.Idle), idle.onResumed(true))
        assertEquals(Step(UpdateState.Idle), idle.onSessionFailed())
    }

    @Test
    fun restoreFromQuietCheck() {
        assertEquals(Step(available()), machine().restore(UpdateMemo(1L, newer)))
        assertEquals(Step(UpdateState.UpToDate("0.4.0")), machine().restore(UpdateMemo(1L, same)))
        assertEquals(Step(UpdateState.Idle), machine().restore(UpdateMemo(1L, null)))
        assertEquals(Step(UpdateState.Idle), machine().restore(null))
        // 이미 무언가 하는 중이면 덮지 않는다
        assertEquals(Step(UpdateState.Checking), machine(initial = UpdateState.Checking).restore(UpdateMemo(1L, newer)))
    }

    @Test
    fun installStatusMatchesThePlatformAndMapsToOutcomes() {
        assertEquals(PackageInstaller.STATUS_PENDING_USER_ACTION, InstallStatus.PENDING_USER_ACTION)
        assertEquals(PackageInstaller.STATUS_SUCCESS, InstallStatus.SUCCESS)
        assertEquals(PackageInstaller.STATUS_FAILURE, InstallStatus.FAILURE)
        assertEquals(PackageInstaller.STATUS_FAILURE_BLOCKED, InstallStatus.FAILURE_BLOCKED)
        assertEquals(PackageInstaller.STATUS_FAILURE_ABORTED, InstallStatus.FAILURE_ABORTED)
        assertEquals(PackageInstaller.STATUS_FAILURE_INVALID, InstallStatus.FAILURE_INVALID)
        assertEquals(PackageInstaller.STATUS_FAILURE_CONFLICT, InstallStatus.FAILURE_CONFLICT)
        assertEquals(PackageInstaller.STATUS_FAILURE_STORAGE, InstallStatus.FAILURE_STORAGE)
        assertEquals(PackageInstaller.STATUS_FAILURE_INCOMPATIBLE, InstallStatus.FAILURE_INCOMPATIBLE)
        data class Case(val status: Int, val outcome: InstallOutcome?)
        for (c in listOf(
            Case(-1, null),
            Case(0, InstallOutcome.SUCCESS),
            Case(1, InstallOutcome.FAILED),
            Case(2, InstallOutcome.BLOCKED),
            Case(3, InstallOutcome.CANCELLED),
            Case(4, InstallOutcome.FAILED),
            Case(5, InstallOutcome.CONFLICT),
            Case(6, InstallOutcome.STORAGE),
            Case(7, InstallOutcome.FAILED),
            Case(8, InstallOutcome.FAILED), // 시간 초과(API 34)
            Case(99, InstallOutcome.FAILED),
        )) {
            assertEquals(c.toString(), c.outcome, InstallStatus.outcome(c.status))
        }
    }
}
