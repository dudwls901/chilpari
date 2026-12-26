package kr.chilpari.board.update

/** 최신판 정보를 받은 결과. */
sealed class FetchResult {
    data class Ok(val info: ReleaseInfo) : FetchResult()

    /** 인터넷·GitHub에 닿지 않았다(시간 초과, 연결 실패, 5xx). */
    object Network : FetchResult()

    /** 받았지만 정보 모양이 틀렸다(아직 올린 판이 없음 404 포함). */
    object BadInfo : FetchResult()
}

/** APK를 받아 확인한 결과. */
enum class DownloadResult {
    /** 받았고 sha256·패키지·버전이 맞다. */
    OK,
    NETWORK,

    /** sha256이 정보와 다르다(받다 깨졌거나 그새 새 판이 올라왔다). 설치하지 않는다. */
    HASH_MISMATCH,

    /** sha256은 맞는데 APK가 이 앱의 그 판이 아니다. 설치하지 않는다. */
    WRONG_APK,

    /** 기기에 저장할 수 없다(자리 부족 등). */
    STORAGE,

    /** 너무 크다. */
    TOO_LARGE,
}

/** 시스템 설치 화면의 결과(PackageInstaller 상태를 [InstallStatus]가 옮긴다). */
enum class InstallOutcome {
    SUCCESS,

    /** 사람이 설치 화면에서 취소했다. */
    CANCELLED,

    /** 지금 앱과 서명이 달라 덮어 설치할 수 없다(시험판 → 정식판 등). */
    CONFLICT,

    /** 기기 저장 공간이 모자라다. */
    STORAGE,

    /** 기기 정책이 막았다. */
    BLOCKED,

    /** 그 밖의 실패(APK가 이 기기에 맞지 않음 등). */
    FAILED,
}

enum class Problem {
    CHECK_NETWORK,
    CHECK_BAD_INFO,
    NEED_PERMISSION,
    NO_PERMISSION_SCREEN,
    DOWNLOAD_NETWORK,
    HASH_MISMATCH,
    WRONG_APK,
    STORAGE,
    TOO_LARGE,
    INSTALL_CANCELLED,
    INSTALL_CONFLICT,
    INSTALL_BLOCKED,
    INSTALL_FAILED,
}

/** 화면에 보일 상태. */
sealed class UpdateState {
    /** 아직 확인하지 않았다. */
    object Idle : UpdateState()

    object Checking : UpdateState()

    data class UpToDate(val latestName: String) : UpdateState()

    /** 새 버전이 있다. [problem]은 앞서 해 본 일이 안 된 이유(다시 누를 수 있다). */
    data class Available(val info: ReleaseInfo, val debugBuild: Boolean, val problem: Problem? = null) : UpdateState()

    /** 확인하지 못했다(다시 확인 단추). */
    data class CheckFailed(val problem: Problem) : UpdateState()

    /** '출처를 알 수 없는 앱 설치' 설정 화면을 열었다. 돌아오면 이어서 받는다. */
    data class WaitingPermission(val info: ReleaseInfo) : UpdateState()

    data class Downloading(val info: ReleaseInfo) : UpdateState()

    /** 시스템 설치 화면을 띄웠다(사람이 [설치]를 누르면 앱이 새 버전으로 바뀌며 다시 켜진다). */
    data class Installing(val info: ReleaseInfo) : UpdateState()
}

/** 상태가 바뀌며 화면이 할 일. */
sealed class UpdateEffect {
    object None : UpdateEffect()

    object FetchInfo : UpdateEffect()

    object OpenPermissionScreen : UpdateEffect()

    data class Download(val info: ReleaseInfo) : UpdateEffect()

    data class Install(val info: ReleaseInfo) : UpdateEffect()
}

data class Step(val state: UpdateState, val effect: UpdateEffect = UpdateEffect.None)

/**
 * [새 버전 확인] → [새 버전 설치]의 상태 전이(Android 클래스 없음, 표 시험 `UpdateMachineTest`).
 * - 자동 설치는 없다. 받기·설치는 [onInstallClicked]로만 시작한다.
 * - 설치 권한이 없으면 설정 화면을 열고, 돌아와서([onResumed]) 허용됐으면 이어서 받는다.
 * - 시험판(디버그 빌드)은 서명이 달라 덮어 설치가 안 되므로 [onInstallClicked]를 받지 않는다.
 * - 바쁜 동안(확인 중·받는 중·설치 화면)에는 단추 입력을 무시한다.
 */
class UpdateMachine(private val currentCode: Int, private val debugBuild: Boolean, initial: UpdateState = UpdateState.Idle) {
    var state: UpdateState = initial
        private set

    private fun go(s: UpdateState, e: UpdateEffect = UpdateEffect.None): Step {
        state = s
        return Step(s, e)
    }

    private fun stay(): Step = Step(state)

    /**
     * 확인·받기가 도는 중인가([새 버전 확인]을 받지 않는다). 설치 화면·권한 설정을 기다리는 중에는 다시 확인할 수 있다
     * (기기에 따라 설치 화면을 뒤로 닫아도 결과가 오지 않아, 그때 멈춰 있지 않게).
     */
    val busy: Boolean
        get() = state is UpdateState.Checking || state is UpdateState.Downloading

    /** 앞서 조용히 확인한 기록으로 화면을 시작한다(아직 아무것도 하지 않았을 때만). */
    fun restore(memo: UpdateMemo?): Step {
        if (state != UpdateState.Idle || memo?.latest == null) return stay()
        return go(fromVerdict(UpdateRules.verdict(currentCode, memo.latest, debugBuild)))
    }

    fun onCheckClicked(): Step = if (busy) stay() else go(UpdateState.Checking, UpdateEffect.FetchInfo)

    fun onFetched(r: FetchResult): Step {
        if (state !is UpdateState.Checking) return stay()
        return when (r) {
            is FetchResult.Ok -> go(fromVerdict(UpdateRules.verdict(currentCode, r.info, debugBuild)))
            FetchResult.Network -> go(UpdateState.CheckFailed(Problem.CHECK_NETWORK))
            FetchResult.BadInfo -> go(UpdateState.CheckFailed(Problem.CHECK_BAD_INFO))
        }
    }

    fun onInstallClicked(canInstall: Boolean): Step {
        val s = state as? UpdateState.Available ?: return stay()
        if (s.debugBuild) return stay()
        return if (canInstall) go(UpdateState.Downloading(s.info), UpdateEffect.Download(s.info))
        else go(UpdateState.WaitingPermission(s.info), UpdateEffect.OpenPermissionScreen)
    }

    /** 설정 화면이 이 기기에 없었다. */
    fun onPermissionScreenMissing(): Step {
        val s = state as? UpdateState.WaitingPermission ?: return stay()
        return go(UpdateState.Available(s.info, debugBuild, Problem.NO_PERMISSION_SCREEN))
    }

    /** 화면으로 돌아왔다. 설치 권한 설정에서 돌아온 것이면 허용 여부로 이어 가거나 멈춘다. */
    fun onResumed(canInstall: Boolean): Step {
        val s = state as? UpdateState.WaitingPermission ?: return stay()
        return if (canInstall) go(UpdateState.Downloading(s.info), UpdateEffect.Download(s.info))
        else go(UpdateState.Available(s.info, debugBuild, Problem.NEED_PERMISSION))
    }

    fun onDownloaded(r: DownloadResult): Step {
        val s = state as? UpdateState.Downloading ?: return stay()
        val problem = when (r) {
            DownloadResult.OK -> return go(UpdateState.Installing(s.info), UpdateEffect.Install(s.info))
            DownloadResult.NETWORK -> Problem.DOWNLOAD_NETWORK
            DownloadResult.HASH_MISMATCH -> Problem.HASH_MISMATCH
            DownloadResult.WRONG_APK -> Problem.WRONG_APK
            DownloadResult.STORAGE -> Problem.STORAGE
            DownloadResult.TOO_LARGE -> Problem.TOO_LARGE
        }
        return go(UpdateState.Available(s.info, debugBuild, problem))
    }

    /** 설치 세션을 열지 못했다. */
    fun onSessionFailed(): Step {
        val s = state as? UpdateState.Installing ?: return stay()
        return go(UpdateState.Available(s.info, debugBuild, Problem.INSTALL_FAILED))
    }

    fun onInstallResult(o: InstallOutcome): Step {
        val s = state as? UpdateState.Installing ?: return stay()
        val problem = when (o) {
            // 성공하면 시스템이 이 앱을 새 버전으로 바꾸며 끝낸다. 결과가 먼저 오면 최신으로 보인다.
            InstallOutcome.SUCCESS -> return go(UpdateState.UpToDate(s.info.versionName))
            InstallOutcome.CANCELLED -> Problem.INSTALL_CANCELLED
            InstallOutcome.CONFLICT -> Problem.INSTALL_CONFLICT
            InstallOutcome.STORAGE -> Problem.STORAGE
            InstallOutcome.BLOCKED -> Problem.INSTALL_BLOCKED
            InstallOutcome.FAILED -> Problem.INSTALL_FAILED
        }
        return go(UpdateState.Available(s.info, debugBuild, problem))
    }

    private fun fromVerdict(v: CheckVerdict): UpdateState = when (v) {
        is CheckVerdict.UpToDate -> UpdateState.UpToDate(v.latestName)
        is CheckVerdict.Newer -> UpdateState.Available(v.info, v.debugBuild)
    }
}

/**
 * PackageInstaller의 `EXTRA_STATUS` 값을 [InstallOutcome]으로. 숫자는 Android API 값 그대로이고
 * `InstallStatusTest`가 플랫폼 상수와 같은지 본다. 사람 확인이 필요하다는 값(-1)은 결과가 아니라 null.
 */
object InstallStatus {
    const val PENDING_USER_ACTION = -1
    const val SUCCESS = 0
    const val FAILURE = 1
    const val FAILURE_BLOCKED = 2
    const val FAILURE_ABORTED = 3
    const val FAILURE_INVALID = 4
    const val FAILURE_CONFLICT = 5
    const val FAILURE_STORAGE = 6
    const val FAILURE_INCOMPATIBLE = 7

    fun outcome(status: Int): InstallOutcome? = when (status) {
        PENDING_USER_ACTION -> null
        SUCCESS -> InstallOutcome.SUCCESS
        FAILURE_ABORTED -> InstallOutcome.CANCELLED
        FAILURE_CONFLICT -> InstallOutcome.CONFLICT
        FAILURE_STORAGE -> InstallOutcome.STORAGE
        FAILURE_BLOCKED -> InstallOutcome.BLOCKED
        else -> InstallOutcome.FAILED
    }
}
