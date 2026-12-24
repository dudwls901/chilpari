package kr.chilpari.board.platform

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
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

    /** 알림이 보일 수 있는가. Android 13 이상은 런타임 권한(`POST_NOTIFICATIONS`)과 앱 알림 설정이 둘 다 맞아야 참이다. */
    fun notificationsEnabled(): Boolean {
        val runtime = context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!PlatformPolicy(Build.VERSION.SDK_INT).notificationCanBeShown(runtime)) return false
        return context.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() ?: false
    }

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
