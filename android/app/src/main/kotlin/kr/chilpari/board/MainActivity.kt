package kr.chilpari.board

import android.app.Activity
import android.os.Bundle
import kr.chilpari.board.platform.NotificationPermissionPrompt
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.ui.SettingsActivity

/** 빈 화면. 보드 화면 호스트는 이후 이슈(#66)에서 채운다. 연결 설정이 없거나 읽을 수 없으면 연결 설정(B1)을 연다. */
class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Android 13 이상: 알림 권한 요청(거부해도 서비스는 돈다). 화면이 다시 만들어질 때(회전 등)는 다시 묻지 않는다.
        if (savedInstanceState == null) NotificationPermissionPrompt.requestIfNeeded(this)
        if (savedInstanceState == null && SettingsStores.create(applicationContext).readForPoller() !is PollerSettingsResult.Ok) {
            startActivity(SettingsActivity.intent(this))
        }
    }
}
