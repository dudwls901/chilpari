package kr.chilpari.board.platform

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/** Android 13 이상에서 알림 권한을 런타임에 요청하는 접착 코드. 결정은 [PlatformPolicy]. 거부해도 서비스는 돈다. */
object NotificationPermissionPrompt {
    const val REQUEST_CODE = 7801

    /** 요청 창을 띄웠으면 true. */
    fun requestIfNeeded(activity: Activity): Boolean {
        val granted = activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return when (PlatformPolicy(Build.VERSION.SDK_INT).notificationPermissionAction(granted)) {
            NotificationPermissionAction.REQUEST -> {
                activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_CODE)
                true
            }
            NotificationPermissionAction.NOT_NEEDED, NotificationPermissionAction.ALREADY_GRANTED -> false
        }
    }
}

/**
 * 배터리 최적화 제외 요청 화면을 여는 도우미. 앱이 대신 허용하지 못하고 사람이 눌러야 한다.
 * 연결 설정 화면(#65)이 버튼에서 부른다.
 */
object BatteryOptimizationLauncher {
    /** 연 화면을 돌려준다. 이미 제외돼 있거나 열 화면이 없으면 null. */
    fun open(activity: Activity): BatteryTarget? {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        val exempt = pm.isIgnoringBatteryOptimizations(activity.packageName)
        return BatteryOptimizationGuide.open(exempt) { target ->
            try {
                activity.startActivity(intentFor(activity, target))
                true
            } catch (e: ActivityNotFoundException) {
                false
            } catch (e: SecurityException) {
                false
            }
        }
    }

    private fun intentFor(context: Context, target: BatteryTarget): Intent = when (target) {
        BatteryTarget.REQUEST_EXEMPTION ->
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.packageName))
        BatteryTarget.OPTIMIZATION_LIST -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        BatteryTarget.APP_DETAILS ->
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName))
    }
}
