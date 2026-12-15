package kr.chilpari.board.platform

import android.app.Activity
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings

/**
 * 권한 상태 읽기와 설정 화면 열기의 Android 구현(얇은 글루). 판단은 [PermissionGuide]에 있고 JVM 시험이 있다.
 * 허용은 사람이 설정 화면에서 누른다(앱이 대신 허용하지 못한다).
 */
class AndroidPermissions(private val context: Context) {
    fun snapshot(): PermissionSnapshot = PermissionSnapshot(
        overlay = Settings.canDrawOverlays(context),
        batteryExempt = batteryExempt(),
        notifications = notificationsEnabled(),
    )

    fun batteryExempt(): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    fun notificationsEnabled(): Boolean =
        context.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() ?: false

    /** 설정 화면을 연다. 그 기종에 화면이 없어 어느 것도 열리지 않으면 [OpenOutcome.NO_SCREEN]. */
    fun open(activity: Activity, kind: PermissionKind, snapshot: PermissionSnapshot): OpenOutcome =
        PermissionGuide.open(kind, snapshot) { target ->
            try {
                activity.startActivity(intentFor(target))
                true
            } catch (e: ActivityNotFoundException) {
                false
            } catch (e: SecurityException) {
                false
            }
        }

    private fun intentFor(target: SettingsTarget): Intent {
        val pkg = Uri.parse("package:" + context.packageName)
        return when (target) {
            SettingsTarget.OVERLAY_PAGE -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg)
            SettingsTarget.BATTERY_REQUEST -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)
            SettingsTarget.BATTERY_LIST -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            SettingsTarget.NOTIFICATION_PAGE ->
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            SettingsTarget.APP_DETAILS -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
        }
    }
}
