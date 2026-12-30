package kr.chilpari.board.ui

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import kr.chilpari.board.boot.ActivityRevive

/**
 * 상시 알림의 `웹으로 열기`가 여는 보이지 않는 화면. 대기 화면(WebView)이 그려지지 않아 화면의 ⚙️로 연결 설정에 갈 수 없을 때의 길이다.
 * 브라우저를 열고 곧바로 닫힌다. 앱 안에서만 연다(exported=false).
 */
class WebBoardOpenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 앱 프로세스가 죽은 뒤 이 화면으로 깨어났으면 서비스도 다시 띄운다(#123, 다른 화면과 같다)
        ActivityRevive.run(this)
        WebBoardOpener.openWithToast(this)
        finish()
    }

    companion object {
        fun intent(context: Context): Intent = Intent(context, WebBoardOpenActivity::class.java)
    }
}
