package kr.chilpari.board.platform

/**
 * 칠판 연결 직후(와 앱을 켤 때 빠진 것이 있으면) 권한 세 가지를 차례로 받는 한 화면의 판단(Android 클래스 없음, JVM 표 시험).
 *
 * 2026-12-24 실제 칠판에서 관리자가 권한이 필요한 줄 모르고 지나갔다(진단에 세 가지 모두 '없음'). 그래서 연결이 끝나면 바로
 * 이 화면으로 와서 [차례로 허용하기] 한 번으로 알림 → 다른 앱 위에 표시 → 배터리 최적화 제외를 차례로 연다.
 * - 알림: Android 13 이상은 시스템 허용 창(`POST_NOTIFICATIONS`). 다시 물을 수 없게 거부됐거나 Android 12 이하에서 꺼져 있으면 이 앱의 알림 설정 화면.
 * - 다른 앱 위에 표시: 이 앱의 설정 화면(사람이 켜고 돌아온다). 돌아오면 다시 읽는다.
 * - 배터리 최적화 제외: 이 앱만 제외하는 확인 창, 안 되면 목록·앱 정보 화면([PermissionGuide]).
 * 하나를 허용하고 돌아오면 다음 것을 바로 연다. 허용하지 않고 돌아오면 멈추고 목록을 보인다(같은 화면을 되풀이해 열지 않는다).
 * [나중에]를 누를 수 있고, 빠진 것이 있으면 다음에 앱을 켤 때 다시 보인다. 필수 단계가 아니다(서비스는 권한 없이도 돈다).
 */
object PermissionSetupFlow {
    /** 묻는 순서. 알림 창은 앱 안에서 바로 뜨므로 먼저, 화면을 옮기는 두 가지는 뒤에. */
    val ORDER = listOf(PermissionKind.NOTIFICATION, PermissionKind.OVERLAY, PermissionKind.BATTERY)

    fun missing(s: PermissionSnapshot): List<PermissionKind> = ORDER.filter { !s.granted(it) }

    /** 이 화면을 보여야 하는가(하나라도 빠졌다). */
    fun shouldShow(s: PermissionSnapshot): Boolean = missing(s).isNotEmpty()

    /** 허용된 수(진행 표시 `n/3`). */
    fun grantedCount(s: PermissionSnapshot): Int = ORDER.count { s.granted(it) }
}

/** 화면이 할 일 하나. */
sealed class SetupStep {
    /** Android 13 이상 알림 허용 창. */
    object AskNotificationRuntime : SetupStep()

    /** 설정 화면을 연다([PermissionGuide.open]). */
    data class OpenScreen(val kind: PermissionKind) : SetupStep()

    /** 할 일 없음(다 허용됐거나 멈췄다). 화면은 목록을 보인다. */
    object Idle : SetupStep()

    /** 다 허용됐다. 화면을 닫고 보드로 간다. */
    object AllDone : SetupStep()
}

/**
 * [차례로 허용하기]의 상태. [sdkInt]는 기기 API 레벨. `canAskNotificationAgain`은 알림 허용 창을 띄울 수 있는지
 * (아직 한 번도 묻지 않았거나 `shouldShowRequestPermissionRationale`가 참). 거짓이면 알림 설정 화면으로 보낸다.
 */
class PermissionSetupRun(private val sdkInt: Int) {
    /** 차례로 하는 중인가(하나만 연 것이면 거짓). */
    var running = false
        private set
    private var asked: PermissionKind? = null
    private var askedByRuntime = false
    private var notificationFallbackUsed = false
    private val skipped = mutableSetOf<PermissionKind>() // 이 기기에 설정 화면이 없는 항목(이번 차례에서 건너뜀)

    /** [차례로 허용하기]([only] 없음)나 한 항목의 [허용하기]([only]: 그 항목만, 다음으로 넘어가지 않는다). */
    fun start(s: PermissionSnapshot, canAskNotificationAgain: Boolean, only: PermissionKind? = null): SetupStep {
        running = only == null
        notificationFallbackUsed = false
        skipped.clear()
        return next(s, canAskNotificationAgain, only)
    }

    /**
     * 시스템 창·설정 화면에서 돌아왔다(알림 허용 창의 결과도 여기로). 방금 연 것이 허용됐고 차례로 하는 중이면 다음 것을 연다.
     * 허용되지 않았으면 멈추고 목록을 보인다. 단 알림 허용 창이 다시 물을 수 없는 상태로 끝났으면(전에 거부함, 창이 바로 닫힘)
     * 알림 설정 화면을 한 번 연다.
     */
    fun onReturn(s: PermissionSnapshot, canAskNotificationAgain: Boolean): SetupStep {
        val last = asked ?: return idleOrDone(s)
        if (!s.granted(last)) {
            if (last == PermissionKind.NOTIFICATION && askedByRuntime && !canAskNotificationAgain && !notificationFallbackUsed) {
                notificationFallbackUsed = true
                askedByRuntime = false
                return SetupStep.OpenScreen(PermissionKind.NOTIFICATION)
            }
            stop()
            return idleOrDone(s)
        }
        if (!running) {
            stop()
            return idleOrDone(s)
        }
        return next(s, canAskNotificationAgain, null)
    }

    /** 연 항목의 설정 화면이 이 기기에 없었다. 차례로 하는 중이면 건너뛰고 다음 것을 연다. */
    fun onNoScreen(s: PermissionSnapshot, canAskNotificationAgain: Boolean): SetupStep {
        val last = asked ?: return idleOrDone(s)
        skipped.add(last)
        if (!running) {
            stop()
            return idleOrDone(s)
        }
        return next(s, canAskNotificationAgain, null)
    }

    /** [나중에]를 눌렀거나 멈춘다. */
    fun stop() {
        running = false
        asked = null
        askedByRuntime = false
    }

    private fun next(s: PermissionSnapshot, canAskNotificationAgain: Boolean, only: PermissionKind?): SetupStep {
        val kind = if (only != null) only.takeIf { !s.granted(it) } else PermissionSetupFlow.missing(s).firstOrNull { it !in skipped }
        if (kind == null) {
            stop()
            return idleOrDone(s)
        }
        asked = kind
        askedByRuntime = kind == PermissionKind.NOTIFICATION && sdkInt >= API_TIRAMISU && canAskNotificationAgain
        return if (askedByRuntime) SetupStep.AskNotificationRuntime else SetupStep.OpenScreen(kind)
    }

    private fun idleOrDone(s: PermissionSnapshot): SetupStep = if (PermissionSetupFlow.shouldShow(s)) SetupStep.Idle else SetupStep.AllDone

    private companion object {
        const val API_TIRAMISU = 33
    }
}
