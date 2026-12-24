package kr.chilpari.board.boot

import android.content.Context
import android.util.Log
import kr.chilpari.board.BoardService
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.PollerHostHolder
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.SettingsStores

/**
 * 앱의 화면(Activity)이 만들어질 때 부르는 되살림 한 곳(#123). 결정은 [LaunchRevive]가 하고, 여기서는 실제 부품만 잇는다.
 * 앱 프로세스가 죽은 뒤 시스템이 화면 하나만(보드 화면, 연결 설정, 칠판 QR 연결 중 무엇이든) 새 프로세스로 다시 띄울 수 있으므로,
 * 사용자 화면은 모두 `onCreate`에서 이것을 부른다. 측정 화면(ExperimentActivity)은 일부러 부르지 않는다.
 * 어느 화면이 부르는지는 `ActivityReviveWiringTest`가 본다.
 */
object ActivityRevive {
    fun run(context: Context): ReviveOutcome {
        val app = context.applicationContext
        val store = SettingsStores.create(app)
        return LaunchRevive(
            state = { PollerHostHolder.host.state() },
            settings = PollerSettingsSource { store.readForPoller() },
            starter = BoardServiceStarter { BoardService.start(app) },
            log = BoardLog { Log.i("ChilpariService", it) },
        ).onActivityCreated()
    }
}
