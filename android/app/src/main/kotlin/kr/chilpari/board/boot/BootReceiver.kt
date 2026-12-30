package kr.chilpari.board.boot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.UserManager
import android.util.Log
import kr.chilpari.board.BoardService
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalHub
import kr.chilpari.board.update.AndroidPostUpdate

/**
 * 부팅 완료와 앱 업데이트 뒤 서비스를 다시 시작하는 얇은 수신기. 결정은 모두 [BootStart]에 있다.
 * 직접 부팅(`LOCKED_BOOT_COMPLETED`)은 받지 않는다: 이 수신기는 `directBootAware`가 아니라 시스템이 사용자 잠금 해제 전에는 깨우지 않는다.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val app = context.applicationContext
        // 실험 ④(재부팅 직후)의 기준 시각. 앱 업데이트 방송은 부팅이 아니므로 기록하지 않는다.
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) SignalHub.sink(app).record(SignalEvent.BootReceived)
        val users = app.getSystemService(UserManager::class.java)
        val store = SettingsStores.create(app)
        BootStart(
            unlock = StorageUnlock { users?.isUserUnlocked == true },
            settings = PollerSettingsSource { store.readForPoller() },
            starter = BoardServiceStarter { BoardService.start(app) },
            log = BoardLog { Log.i(TAG, it) },
        ).onBroadcast(intent?.action)
        // 앱 업데이트 뒤: 버전이 올라갔으면 확인 문구를 남기고, 이 앱이 스스로 설치한 것이면 칠판 화면을 다시 띄운다(2026-12-30 현장).
        if (intent?.action == BootStart.ACTION_MY_PACKAGE_REPLACED && users?.isUserUnlocked == true) AndroidPostUpdate.onPackageReplaced(app)
    }

    private companion object {
        const val TAG = "ChilpariBoot"
    }
}
