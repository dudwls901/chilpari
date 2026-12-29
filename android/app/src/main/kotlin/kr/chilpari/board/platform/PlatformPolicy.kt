package kr.chilpari.board.platform

/** 알림 권한에 대해 화면이 해야 할 일. */
enum class NotificationPermissionAction {
    /** Android 12 이하: 런타임 권한이 없다. 요청하지 않는다. */
    NOT_NEEDED,

    /** 이미 허용돼 있다. */
    ALREADY_GRANTED,

    /** Android 13 이상이고 허용되지 않았다. 런타임에 요청한다(거부해도 서비스는 돈다). */
    REQUEST,
}

/** 포그라운드 서비스 유형 선택. */
enum class ForegroundType {
    /** 유형을 코드에서 넘기지 않는다(Android 13 이하). 매니페스트 선언만 있다. */
    NONE,

    /** `specialUse`. Android 14(API 34) 이상에서는 `startForeground`에 유형을 넘겨야 한다. */
    SPECIAL_USE,
}

/** 와이파이락 방식. 실제 상수로 바꾸는 일은 Android 쪽 접착 코드가 한다. */
enum class WifiLockKind {
    /** Android 11~12: 높은 성능 모드. */
    HIGH_PERF,

    /** Android 13 이상: 저지연 모드(높은 성능 모드가 통합됨). */
    LOW_LATENCY,
}

/**
 * Android 버전에 따라 갈리는 결정을 한 곳에 모은다(spec-poc2 3-7). Android 클래스를 쓰지 않는다. [sdkInt]는 `Build.VERSION.SDK_INT`.
 * 서비스·화면의 다른 곳에는 `Build.VERSION` 분기를 두지 않는다.
 */
class PlatformPolicy(private val sdkInt: Int) {
    /** Android 13(API 33) 이상에서만 알림 권한을 런타임에 요청한다. */
    fun notificationPermissionAction(granted: Boolean): NotificationPermissionAction = when {
        sdkInt < API_TIRAMISU -> NotificationPermissionAction.NOT_NEEDED
        granted -> NotificationPermissionAction.ALREADY_GRANTED
        else -> NotificationPermissionAction.REQUEST
    }

    /** 서비스는 알림 권한과 상관없이 돈다. 이 값은 알림이 알림창에 보일지 알려 줄 뿐이다(진단용). */
    fun notificationCanBeShown(granted: Boolean): Boolean = sdkInt < API_TIRAMISU || granted

    fun foregroundType(): ForegroundType = if (sdkInt >= API_UPSIDE_DOWN_CAKE) ForegroundType.SPECIAL_USE else ForegroundType.NONE

    /**
     * 정확한 알람 권한을 확인해야 하는지(서비스 감시 알람, #123). Android 12(API 31)부터 사람이 정확한 알람을 끌 수 있고
     * `canScheduleExactAlarms`가 생겼다. Android 11에서는 늘 걸 수 있다.
     */
    fun exactAlarmNeedsCheck(): Boolean = sdkInt >= API_S

    fun wifiLockKind(): WifiLockKind = if (sdkInt >= API_TIRAMISU) WifiLockKind.LOW_LATENCY else WifiLockKind.HIGH_PERF

    companion object {
        const val API_S = 31
        const val API_TIRAMISU = 33
        const val API_UPSIDE_DOWN_CAKE = 34
    }
}
