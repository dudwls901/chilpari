package kr.chilpari.board.platform

/** 배터리 최적화 제외를 사람이 누르게 하는 화면 후보. 앞쪽일수록 바로 허용할 수 있다. */
enum class BatteryTarget {
    /** 이 앱만 제외하는 확인 창(`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`). */
    REQUEST_EXEMPTION,

    /** 최적화 제외 목록 화면. 사람이 앱을 찾아 고른다. */
    OPTIMIZATION_LIST,

    /** 앱 정보 화면. 사람이 배터리 항목을 찾아 간다. */
    APP_DETAILS,
}

/**
 * 배터리 최적화 제외 화면으로 보내는 도우미의 판단 부분. 실제 허용은 사람이 누른다(앱이 대신 허용하지 못한다).
 * 화면을 여는 일은 `tryOpen`이 하고, 열리지 않으면(그 기기에 화면이 없음) 다음 후보로 간다.
 */
object BatteryOptimizationGuide {
    private val ORDER = listOf(BatteryTarget.REQUEST_EXEMPTION, BatteryTarget.OPTIMIZATION_LIST, BatteryTarget.APP_DETAILS)

    /** 이미 제외돼 있으면 아무것도 열지 않고 null. 열 수 있는 화면이 하나도 없어도 null. 열린 화면을 돌려준다. */
    fun open(isExempt: Boolean, tryOpen: (BatteryTarget) -> Boolean): BatteryTarget? {
        if (isExempt) return null
        return ORDER.firstOrNull { tryOpen(it) }
    }
}
