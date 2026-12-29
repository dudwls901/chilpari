package kr.chilpari.board.boot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import kr.chilpari.board.BoardService
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.PollerHostHolder
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.SettingsStores

/** 감시 알람(#123)을 받는 얇은 수신기. 결정은 [ServiceWatchdog]에 있다. 이 앱이 건 알람으로만 온다(exported=false, intent-filter 없음). */
class WatchdogReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION) return
        val app = context.applicationContext
        val log = BoardLog { Log.i(TAG, it) }
        val store = SettingsStores.create(app)
        ServiceWatchdog(
            state = { PollerHostHolder.host.state() },
            lastStopReason = { PollerHostHolder.host.lastStopReason() },
            settings = PollerSettingsSource { store.readForPoller() },
            starter = BoardServiceStarter { BoardService.start(app) },
            alarm = AndroidWatchdogAlarm(app, log),
            log = log,
        ).onAlarm()
    }

    companion object {
        const val ACTION = "kr.chilpari.board.WATCHDOG"
        private const val TAG = "ChilpariService"
    }
}
