package kr.chilpari.board.boot

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.platform.PlatformPolicy

/**
 * [WatchdogAlarm]의 AlarmManager 구현(#123). 알람은 [WatchdogReceiver]로 가는 명시적 방송 하나이고, 다시 걸면 바뀐다.
 *
 * 정확한 알람(`setExactAndAllowWhileIdle`)을 쓴다. 정확한 알람이 울린 직후에만 시스템이 백그라운드의 포그라운드 서비스 시작을
 * 허락하기 때문이다(API 31+). 권한은 API 31~32 `SCHEDULE_EXACT_ALARM`(설치 때 허용), API 33+ `USE_EXACT_ALARM`(설치 때 허용).
 * 사람이 정확한 알람을 꺼 두었으면(`canScheduleExactAlarms` false) 부정확한 알람으로 건다: 깨우기는 되지만 그때 서비스 시작은
 * 시스템이 막을 수 있다(그 경우 감시는 로그만 남기고 다음 알람에 다시 해 본다).
 */
class AndroidWatchdogAlarm(context: Context, private val log: BoardLog) : WatchdogAlarm {
    private val app = context.applicationContext
    private val alarms = app.getSystemService(AlarmManager::class.java)

    private fun pending(): PendingIntent = PendingIntent.getBroadcast(
        app,
        0,
        Intent(app, WatchdogReceiver::class.java).setAction(WatchdogReceiver.ACTION),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    // canScheduleExactAlarms는 API 31+. 버전 분기는 PlatformPolicy 한 곳에 두므로 lint가 그 분기를 보지 못한다.
    @SuppressLint("NewApi")
    override fun arm() {
        val am = alarms ?: return
        val at = SystemClock.elapsedRealtime() + ServiceWatchdog.INTERVAL_MS
        val exact = !PlatformPolicy(Build.VERSION.SDK_INT).exactAlarmNeedsCheck() || am.canScheduleExactAlarms()
        try {
            if (exact) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending())
                return
            }
        } catch (e: SecurityException) {
            // 확인과 거는 사이에 권한이 꺼진 경우. 아래 부정확한 알람으로 간다.
        }
        log.log("watchdog alarm inexact")
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending())
    }

    override fun disarm() {
        alarms?.cancel(pending())
    }
}
