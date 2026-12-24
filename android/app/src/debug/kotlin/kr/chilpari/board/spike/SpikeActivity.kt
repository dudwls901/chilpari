package kr.chilpari.board.spike

import android.app.Activity
import android.os.Bundle
import android.view.WindowManager
import android.widget.TextView

/** 스파이크 #84: 시험 앱이 "앞에 있음" 조건용 빈 화면. 화면이 꺼지지 않게만 한다. */
class SpikeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(TextView(this).apply { text = "spike #84 (foreground)"; textSize = 24f })
    }
}
