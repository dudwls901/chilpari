package kr.chilpari.board

import android.app.Activity
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import kr.chilpari.board.boot.ActivityRevive
import kr.chilpari.board.host.ActivitySlot
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.pairing.PairingActivity
import kr.chilpari.board.ui.PermissionSetupActivity
import kr.chilpari.board.update.AndroidUpdater

/**
 * 앱 화면. 이 화면이 앞에 있는 동안은 오버레이 권한과 상관없이 서비스가 쥔 보드 화면(WebView)을 이 틀에 붙여
 * 대기 화면과 호출을 띄운다(spec-poc2 3-4). 뒤로 가면 권한이 있을 때 오버레이 창이 이어받는다.
 * 테마는 제목 막대 없는 전체 화면(`Theme.Chilpari.Board`).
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
        // 앱 프로세스가 죽은 뒤 시스템이 서비스 재시작을 취소하고 화면만 띄운 경우, 서비스를 다시 시작한다(#123).
        ActivityRevive.run(this)
        // 연결이 없으면 칠판 QR 연결부터(연결이 끝나면 그 화면이 권한 화면을 거쳐 온다). 연결돼 있는데 빠진 권한이 있으면
        // 권한 화면을 한 번 보인다(알림·다른 앱 위에 표시·배터리, [나중에] 가능). 화면이 다시 만들어질 때(회전 등)는 다시 띄우지 않는다.
        if (savedInstanceState == null) {
            if (SettingsStores.create(applicationContext).readForPoller() !is PollerSettingsResult.Ok) {
                startActivity(PairingActivity.intent(this))
            } else {
                if (PermissionSetupActivity.needed(this)) startActivity(PermissionSetupActivity.intent(this))
                // 하루 한 번 새 앱 버전이 있는지 조용히 확인해 기록만 남긴다(창·알림 없음, 설치 안 함). 연결 설정 화면이 보인다.
                AndroidUpdater.checkQuietlyIfDue(this)
            }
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
