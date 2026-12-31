package kr.chilpari.board.appinfo

import kr.chilpari.board.bridge.AppInfo
import kr.chilpari.board.bridge.AppInfoPort

/**
 * B4 진단에 보일 앱 값의 원천(Android 클래스 없음). 이 인터페이스에는 토큰·주소·이름·메시지·장소를 줄 길이 없다.
 * 어떤 값을 못 읽으면 null(그 항목은 화면에서 숨는다).
 */
interface AppFacts {
    fun versionName(): String?

    /** `Build.VERSION.RELEASE`(예: 13). */
    fun androidRelease(): String?

    fun apiLevel(): Int?

    /** 다른 앱 위에 표시 권한. */
    fun overlayGranted(): Boolean?

    /** 배터리 최적화에서 제외돼 있는가. */
    fun batteryExempt(): Boolean?

    /** 알림이 보일 수 있는가(Android 13 이상은 권한, 아래는 설정). */
    fun notificationsEnabled(): Boolean?

    /** 기기 안 음성 상태 `ok`/`novoice`, 아직 모르면 null. */
    fun voiceState(): String?

    /** 호출 화면을 띄우는 방식. */
    fun hostMode(): String?

    /** 미디어 음량(호출 알림음·음성이 나는 곳). 못 읽으면 null. */
    fun mediaVolume(): VolumeLevel?

    /** 알림 음량(앱이 화면을 못 띄울 때의 알림 소리). 못 읽으면 null. */
    fun notificationVolume(): VolumeLevel?

    /** 조용한 확인이 지금보다 높은 앱 판을 봤는가([kr.chilpari.board.update.UpdateBadge]). 못 읽으면 null. */
    fun appUpdate(): Boolean? = null

    /** 이 기기의 WebView 버전·패키지 이름. 못 읽으면 null. */
    fun webViewVersion(): String? = null

    fun webViewPackage(): String? = null
}

/** 음량 한 단계 값. [current]는 0..[max]. */
data class VolumeLevel(val current: Int, val max: Int) {
    /** 다리로 나가는 모양 `n/max`. 값이 말이 안 되면 null(화면에서 숨는다). */
    fun wire(): String? = if (max in 1..999 && current in 0..max) "$current/$max" else null
}

/**
 * [AppFacts]를 다리의 [AppInfo]로 옮긴다. 값은 정해 둔 항목에 그대로 담기만 하고 다른 것은 더하지 않는다.
 * 값을 읽다 예외가 나면 그 항목만 빠진다(진단 화면이 비지 않게). 소리 상태(`soundState`)는 채우지 않고,
 * 음량은 `mediaVolume`·`notificationVolume`(`n/max`)으로 따로 싣는다(음량 0인 칠판을 B4에서 바로 알아보게).
 */
class AppInfoAssembler(private val facts: AppFacts) : AppInfoPort {
    override fun info(): AppInfo = AppInfo(
        appVersion = safe { facts.versionName() },
        androidVersion = safe { facts.androidRelease() },
        overlayPermission = safe { facts.overlayGranted() },
        notificationPermission = safe { facts.notificationsEnabled() },
        voiceState = safe { facts.voiceState() },
        apiLevel = safe { facts.apiLevel()?.toString() },
        batteryOptimizationExempt = safe { facts.batteryExempt() },
        hostMode = safe { facts.hostMode() },
        mediaVolume = safe { facts.mediaVolume()?.wire() },
        notificationVolume = safe { facts.notificationVolume()?.wire() },
        appUpdate = safe { facts.appUpdate() },
        webViewVersion = safe { facts.webViewVersion() },
        webViewPackage = safe { facts.webViewPackage() },
    )

    private fun <T> safe(read: () -> T?): T? = try {
        read()
    } catch (e: Exception) {
        null
    }
}
