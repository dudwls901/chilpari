package kr.chilpari.board

import android.app.Activity
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.util.Log
import kr.chilpari.board.boot.BoardServiceStarter
import kr.chilpari.board.boot.LaunchRevive
import kr.chilpari.board.host.ActivitySlot
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.PollerHostHolder
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.platform.NotificationPermissionPrompt
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.pairing.PairingActivity

/**
 * 앱 화면. 오버레이 권한이 없을 때, 이 화면이 앞에 있는 동안만 서비스가 쥔 보드 화면(WebView)을 이 틀에 붙여
 * 호출을 띄운다(spec-poc2 3-4). 권한이 있으면 틀은 비어 있다(호출은 오버레이 창에 뜬다).
 * 연결 설정이 없거나 읽을 수 없으면 칠판 QR 연결 화면(학교 고르기부터)을 연다. 연결 코드는 그 화면의 예비 길이다.
 */
class MainActivity : Activity() {
    private lateinit var frame: FrameLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        frame = FrameLayout(this)
        setContentView(frame)
        // 처음 띄운 직후의 onResume에서는 틀이 아직 창에 붙기 전이다. 붙은 뒤에 서비스에 한 번 더 알린다(#122).
        frame.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = ActivitySlot.onWindowReady(frame)

            override fun onViewDetachedFromWindow(v: View) {}
        })
        // Android 13 이상: 알림 권한 요청(거부해도 서비스는 돈다). 화면이 다시 만들어질 때(회전 등)는 다시 묻지 않는다.
        if (savedInstanceState == null) NotificationPermissionPrompt.requestIfNeeded(this)
        // 앱 프로세스가 죽은 뒤 시스템이 서비스 재시작을 취소하고 화면만 띄운 경우, 서비스를 다시 시작한다(#123).
        val store = SettingsStores.create(applicationContext)
        LaunchRevive(
            state = { PollerHostHolder.host.state() },
            settings = PollerSettingsSource { store.readForPoller() },
            starter = BoardServiceStarter { BoardService.start(applicationContext) },
            log = BoardLog { Log.i("ChilpariService", it) },
        ).onActivityCreated()
        if (savedInstanceState == null && SettingsStores.create(applicationContext).readForPoller() !is PollerSettingsResult.Ok) {
            startActivity(PairingActivity.intent(this))
        }
    }

    override fun onResume() {
        super.onResume()
        ActivitySlot.onResumed(frame)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) ActivitySlot.onWindowReady(frame)
    }

    override fun onPause() {
        ActivitySlot.onPaused(frame)
        super.onPause()
    }
}
