package kr.chilpari.board.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Process
import android.util.Log

/**
 * 기기 시나리오 ③이 "앱 프로세스가 갑자기 죽는 경우"를 만들려고 쓰는 입구(debug 빌드에만 있다).
 * adb의 run-as나 am crash로는 앱 본체를 죽일 수 없어서(렌더러만 죽거나 권한 거부) 앱이 스스로 종료한다.
 * `-a kr.chilpari.board.debug.KILL_PROCESS`. 학생 정보가 지나가는 길이 없다.
 */
class DebugKillReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_KILL) return
        Log.i("ChilpariService", "debug kill process")
        Process.killProcess(Process.myPid())
    }

    private companion object {
        const val ACTION_KILL = "kr.chilpari.board.debug.KILL_PROCESS"
    }
}
