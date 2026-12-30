package kr.chilpari.board.platform

/** 앱이 안내하는 권한·설정 세 가지. 허용은 앱이 대신 하지 못하고 사람이 설정 화면에서 누른다. */
enum class PermissionKind { OVERLAY, BATTERY, NOTIFICATION }

/** 사람이 눌러야 하는 설정 화면 후보. */
enum class SettingsTarget {
    /** 다른 앱 위에 표시(이 앱 항목). */
    OVERLAY_PAGE,

    /** 이 앱만 배터리 최적화에서 제외하는 확인 창. */
    BATTERY_REQUEST,

    /** 배터리 최적화 제외 목록. */
    BATTERY_LIST,

    /** 이 앱의 알림 설정. */
    NOTIFICATION_PAGE,

    /** 앱 정보 화면(마지막 수단. 사람이 항목을 찾아 간다). */
    APP_DETAILS,
}

enum class OpenOutcome { OPENED, ALREADY_OK, NO_SCREEN }

/** 현재 권한 상태. 값은 글루가 읽는다. */
data class PermissionSnapshot(val overlay: Boolean, val batteryExempt: Boolean, val notifications: Boolean) {
    fun granted(kind: PermissionKind): Boolean = when (kind) {
        PermissionKind.OVERLAY -> overlay
        PermissionKind.BATTERY -> batteryExempt
        PermissionKind.NOTIFICATION -> notifications
    }
}

/**
 * 권한이 없을 때 설정 화면으로 보내는 판단(Android 클래스 없음, spec-poc2 3-7).
 * 이미 허용돼 있으면 아무것도 열지 않는다. 열 수 있는 화면이 앞에서부터 차례로 시도되고, 하나도 열리지 않으면 [OpenOutcome.NO_SCREEN]
 * (설정 화면이 없는 기종이다. 화면이 그 사실을 보여 준다). 배터리는 [BatteryOptimizationGuide]의 순서를 그대로 쓴다.
 */
object PermissionGuide {
    private val OVERLAY_ORDER = listOf(SettingsTarget.OVERLAY_PAGE, SettingsTarget.APP_DETAILS)
    private val NOTIFICATION_ORDER = listOf(SettingsTarget.NOTIFICATION_PAGE, SettingsTarget.APP_DETAILS)

    fun open(kind: PermissionKind, snapshot: PermissionSnapshot, tryOpen: (SettingsTarget) -> Boolean): OpenOutcome {
        if (snapshot.granted(kind)) return OpenOutcome.ALREADY_OK
        val opened = when (kind) {
            PermissionKind.OVERLAY -> OVERLAY_ORDER.firstOrNull { tryOpen(it) }
            PermissionKind.NOTIFICATION -> NOTIFICATION_ORDER.firstOrNull { tryOpen(it) }
            PermissionKind.BATTERY -> BatteryOptimizationGuide.open(snapshot.batteryExempt) { tryOpen(batteryTarget(it)) }
        }
        return if (opened != null) OpenOutcome.OPENED else OpenOutcome.NO_SCREEN
    }

    private fun batteryTarget(t: BatteryTarget): SettingsTarget = when (t) {
        BatteryTarget.REQUEST_EXEMPTION -> SettingsTarget.BATTERY_REQUEST
        BatteryTarget.OPTIMIZATION_LIST -> SettingsTarget.BATTERY_LIST
        BatteryTarget.APP_DETAILS -> SettingsTarget.APP_DETAILS
    }
}

/** 화면의 한 줄. 허용돼 있으면 버튼이 없다. [noScreen]이면 설정 화면이 없는 기종이라고 알려 준다. */
data class PermissionRowState(val kind: PermissionKind, val granted: Boolean, val noScreen: Boolean) {
    val showButton: Boolean get() = !granted && !noScreen
}

/** 연결 설정 화면의 [차례로 허용하기] 자리에 보일 것. */
enum class SetupEntry {
    /** 빠진 권한이 있다: [차례로 허용하기] 단추. */
    BUTTON,

    /** 세 가지가 모두 허용됐다: 단추 대신 '모두 허용됨'. */
    ALL_GRANTED,
    ;

    companion object {
        /** 하나라도 허용되지 않았으면 단추를 둔다(설정 화면이 없는 기종이어도 차례 화면이 그 사실을 알려 준다). */
        fun of(rows: List<PermissionRowState>): SetupEntry = if (rows.all { it.granted }) ALL_GRANTED else BUTTON
    }
}

interface PermissionGuideView {
    fun render(rows: List<PermissionRowState>)
}

/**
 * 연결 설정 화면 안의 권한 안내(B4의 '설정 화면 열기'가 여는 곳). 화면이 다시 보일 때마다 [refresh]로 상태를 다시 읽어
 * 설정 화면에서 허용하고 돌아온 결과가 바로 보이게 한다.
 */
class PermissionGuidePresenter(
    private val snapshot: () -> PermissionSnapshot,
    private val open: (PermissionKind, PermissionSnapshot) -> OpenOutcome,
    private val view: PermissionGuideView,
) {
    private val noScreen = mutableSetOf<PermissionKind>()

    fun refresh() {
        val s = snapshot()
        noScreen.removeAll { s.granted(it) }
        view.render(PermissionKind.entries.map { PermissionRowState(it, s.granted(it), it in noScreen) })
    }

    fun onOpenClicked(kind: PermissionKind) {
        val s = snapshot()
        if (open(kind, s) == OpenOutcome.NO_SCREEN) noScreen.add(kind)
        refresh()
    }
}
