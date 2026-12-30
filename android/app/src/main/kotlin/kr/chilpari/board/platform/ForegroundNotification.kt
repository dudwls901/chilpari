package kr.chilpari.board.platform

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import kr.chilpari.board.MainActivity
import kr.chilpari.board.R
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.ForegroundEntry
import kr.chilpari.board.ui.WebBoardOpenActivity

/**
 * 상시 알림 한 개와 알림 채널, `startForeground` 호출(접착 코드). 알림에는 고정 문구만 넣고 호출 내용·학생 정보는 넣지 않는다.
 * 알림 권한이 없어도(Android 13 이상에서 거부) `startForeground`는 성공하고 서비스는 돈다. 알림만 알림창에 보이지 않는다.
 */
class ForegroundNotification(
    private val service: Service,
    private val policy: PlatformPolicy,
    private val log: BoardLog,
) : ForegroundEntry {
    override fun enter(): Boolean = try {
        val nm = service.getSystemService(NotificationManager::class.java)
        // 소리 없는 낮은 중요도 채널. 호출 알림음은 따로(#67) 낸다.
        val channel = NotificationChannel(CHANNEL_ID, service.getString(R.string.service_channel_name), NotificationManager.IMPORTANCE_LOW)
            .apply { setShowBadge(false) }
        nm.createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            service, 0, Intent(service, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        // 웹으로 열기(2026-12-31): 대기 화면이 그려지지 않아 화면의 ⚙️를 누를 수 없을 때도 알림창에서 브라우저 칠판 화면으로 간다
        val web = PendingIntent.getActivity(
            service, 1, WebBoardOpenActivity.intent(service), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val webAction = Notification.Action.Builder(
            Icon.createWithResource(service, android.R.drawable.ic_menu_view), service.getString(R.string.web_open_button), web,
        ).build()
        val notification = Notification.Builder(service, CHANNEL_ID)
            .setContentTitle(service.getString(R.string.service_notification_title))
            .setContentText(service.getString(R.string.service_notification_text))
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(open)
            .addAction(webAction)
            .setOngoing(true)
            .build()
        when (policy.foregroundType()) {
            ForegroundType.SPECIAL_USE -> service.startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            ForegroundType.NONE -> service.startForeground(NOTIFICATION_ID, notification)
        }
        true
    } catch (e: RuntimeException) {
        // 백그라운드에서 시작이 허락되지 않음(Android 12 이상의 IllegalStateException 계열), 권한 누락(SecurityException) 등.
        log.log("startForeground failed kind=${e.javaClass.simpleName}")
        false
    }

    companion object {
        const val CHANNEL_ID = "board_poller"
        const val NOTIFICATION_ID = 7801
    }
}
