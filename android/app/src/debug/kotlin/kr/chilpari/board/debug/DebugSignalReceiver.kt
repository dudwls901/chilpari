package kr.chilpari.board.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalExport
import kr.chilpari.board.signal.SignalHub

/**
 * 신호 기록기를 adb로 다루는 입구(debug 빌드에만 있다). 학생 정보가 지나가는 길이 없다.
 *
 * - `-a kr.chilpari.board.debug.SET_CONDITION --ei no 1..5`: 실험 조건 번호를 기록에 표시한다.
 * - `-a kr.chilpari.board.debug.CLEAR_CONDITION`: 조건을 끝낸다. 그 뒤로는 다시 조건을 정할 때까지 아무것도 기록하지 않는다.
 * - `-a kr.chilpari.board.debug.EXPORT_SIGNALS`: 요약을 클립보드로 복사하고 로그 폴더의 `summary.txt`에도 쓴다.
 */
class DebugSignalReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val app = context.applicationContext
        when (intent?.action) {
            ACTION_SET_CONDITION -> {
                val cond = SignalEvent.ConditionSet.of(intent.getIntExtra("no", 0))
                if (cond == null) Log.i(TAG, "condition rejected") else SignalHub.sink(app).record(cond)
            }
            ACTION_CLEAR_CONDITION -> SignalHub.sink(app).record(SignalEvent.ConditionCleared)
            ACTION_EXPORT -> {
                val pending = goAsync()
                Thread {
                    try {
                        SignalExport.writeSummaryFile(app)
                        val n = SignalExport.copySummaryToClipboard(app)
                        Log.i(TAG, "summary chars=$n")
                    } catch (e: Exception) {
                        Log.i(TAG, "export failed kind=${e.javaClass.simpleName}")
                    } finally {
                        pending.finish()
                    }
                }.start()
            }
        }
    }

    private companion object {
        const val TAG = "ChilpariSignal"
        const val ACTION_SET_CONDITION = "kr.chilpari.board.debug.SET_CONDITION"
        const val ACTION_CLEAR_CONDITION = "kr.chilpari.board.debug.CLEAR_CONDITION"
        const val ACTION_EXPORT = "kr.chilpari.board.debug.EXPORT_SIGNALS"
    }
}
