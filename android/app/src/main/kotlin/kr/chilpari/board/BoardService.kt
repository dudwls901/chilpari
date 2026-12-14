package kr.chilpari.board

import android.app.Service
import android.content.Intent
import android.os.IBinder

/** 폴링 서비스가 올라올 자리. 지금은 아무 일도 하지 않는다. */
class BoardService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
