package kr.chilpari.board.appinfo

import android.content.Context
import android.os.Build
import kr.chilpari.board.platform.AndroidPermissions

/** [AppFacts]의 Android 구현(얇은 글루). 읽는 것은 앱 버전·OS 버전·권한 상태·음성 상태·표시 방식뿐이다. */
class AndroidAppFacts(
    private val context: Context,
    private val voice: () -> String?,
    private val host: () -> String?,
) : AppFacts {
    private val permissions = AndroidPermissions(context)

    override fun versionName(): String? = context.packageManager.getPackageInfo(context.packageName, 0).versionName

    override fun androidRelease(): String? = Build.VERSION.RELEASE

    override fun apiLevel(): Int? = Build.VERSION.SDK_INT

    override fun overlayGranted(): Boolean? = android.provider.Settings.canDrawOverlays(context)

    override fun batteryExempt(): Boolean? = permissions.batteryExempt()

    override fun notificationsEnabled(): Boolean? = permissions.notificationsEnabled()

    override fun voiceState(): String? = voice()

    override fun hostMode(): String? = host()
}
