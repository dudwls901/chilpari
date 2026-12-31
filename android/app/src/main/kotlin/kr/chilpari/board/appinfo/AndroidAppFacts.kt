package kr.chilpari.board.appinfo

import android.content.Context
import android.media.AudioManager
import android.os.Build
import kr.chilpari.board.platform.AndroidPermissions
import kr.chilpari.board.update.AndroidUpdater
import kr.chilpari.board.update.UpdateBadge

/** [AppFacts]의 Android 구현(얇은 글루). 읽는 것은 앱 버전·OS 버전·권한 상태·음성 상태·표시 방식·음량·새 앱 판 유무뿐이다. */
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

    override fun mediaVolume(): VolumeLevel? = volume(AudioManager.STREAM_MUSIC)

    override fun notificationVolume(): VolumeLevel? = volume(AudioManager.STREAM_NOTIFICATION)

    override fun appUpdate(): Boolean? = UpdateBadge.show(AndroidUpdater.currentCode, AndroidUpdater.readMemo(context))

    override fun webViewVersion(): String? = kr.chilpari.board.host.currentWebViewVersion()

    override fun webViewPackage(): String? = kr.chilpari.board.host.currentWebViewPackage()

    private fun volume(stream: Int): VolumeLevel? {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return null
        return VolumeLevel(audio.getStreamVolume(stream), audio.getStreamMaxVolume(stream))
    }
}
