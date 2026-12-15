package kr.chilpari.board

import android.app.Activity
import android.os.Bundle
import android.widget.FrameLayout
import kr.chilpari.board.host.ActivitySlot
import kr.chilpari.board.platform.NotificationPermissionPrompt
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.ui.SettingsActivity

/**
 * 앱 화면. 오버레이 권한이 없을 때, 이 화면이 앞에 있는 동안만 서비스가 쥔 보드 화면(WebView)을 이 틀에 붙여
 * 호출을 띄운다(spec-poc2 3-4). 권한이 있으면 틀은 비어 있다(호출은 오버레이 창에 뜬다).
 * 연결 설정이 없거나 읽을 수 없으면 연결 설정(B1)을 연다.
 */
class MainActivity : Activity() {
    private lateinit var frame: FrameLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        frame = FrameLayout(this)
        setContentView(frame)
        // Android 13 이상: 알림 권한 요청(거부해도 서비스는 돈다). 화면이 다시 만들어질 때(회전 등)는 다시 묻지 않는다.
        if (savedInstanceState == null) NotificationPermissionPrompt.requestIfNeeded(this)
        if (savedInstanceState == null && SettingsStores.create(applicationContext).readForPoller() !is PollerSettingsResult.Ok) {
            startActivity(SettingsActivity.intent(this))
        }
    }

    override fun onResume() {
        super.onResume()
        ActivitySlot.onResumed(frame)
    }

    override fun onPause() {
        ActivitySlot.onPaused(frame)
        super.onPause()
    }
}
