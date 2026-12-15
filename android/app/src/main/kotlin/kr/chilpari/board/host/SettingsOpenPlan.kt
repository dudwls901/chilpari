package kr.chilpari.board.host

/** 연결 설정 화면을 여는 한 걸음. */
enum class OpenStep { START_DIRECT, POST_NOTIFICATION }

/**
 * 서비스가 연결 설정 화면(`openSettings`)을 어떻게 열지 정한다(Android 클래스 없음).
 *
 * Android 10 이상은 백그라운드 앱이 화면을 곧바로 여는 것을 막는다(예외 없이 무시된다). 보이는 창이 있는 앱은 허용되므로:
 * - 앱 화면이 앞에 있으면 곧바로 연다.
 * - 오버레이 창이 전체 크기로 보이면(교사가 그 창을 눌렀다) 곧바로 시도하되 막힐 때를 위해 알림도 올린다.
 *   (화면이 열리면 설정 화면이 알림을 지운다.)
 * - 둘 다 아니면 알림만 올린다. 알림이 막혀 있으면 마지막 수단으로 곧바로 시도한다.
 */
object SettingsOpenPlan {
    fun plan(activityInFront: Boolean, overlayVisible: Boolean, notificationsAllowed: Boolean): List<OpenStep> = when {
        activityInFront -> listOf(OpenStep.START_DIRECT)
        overlayVisible -> listOf(OpenStep.START_DIRECT, OpenStep.POST_NOTIFICATION)
        notificationsAllowed -> listOf(OpenStep.POST_NOTIFICATION)
        else -> listOf(OpenStep.START_DIRECT)
    }
}
