package kr.chilpari.board.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File
import kr.chilpari.board.pairing.DirectoryUrl

/**
 * debug 빌드에서만 있는 입구(시험 자동화용, 칠판 QR 연결). 가짜 공개 학교 목록 주소를 adb로 넣는다:
 *
 *     adb shell am broadcast -n kr.chilpari.board/.debug.DebugDirectoryReceiver \
 *       -a kr.chilpari.board.debug.SET_DIRECTORY --es url 'http://10.0.2.2:<포트>/directory'
 *
 * 빈 값이면 지운다(빌드 값으로 돌아감). 주소는 로컬 가짜 서버만 받는다. release에는 이 입구가 없다.
 */
class DebugDirectoryReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val url = intent.getStringExtra(EXTRA_URL)?.trim() ?: ""
        val file = File(context.applicationContext.noBackupFilesDir, DirectoryUrl.DEBUG_FILE)
        val result = when {
            url.isEmpty() -> if (!file.exists() || file.delete()) "Cleared" else "Failed"
            !isLocal(url) -> "NotLocal"
            else -> try {
                file.writeText(url)
                "Saved"
            } catch (e: Exception) {
                "Failed"
            }
        }
        if (isOrderedBroadcast) setResultData(result)
    }

    companion object {
        const val ACTION = "kr.chilpari.board.debug.SET_DIRECTORY"
        const val EXTRA_URL = "url"

        fun isLocal(url: String): Boolean = Regex("^http://(10\\.0\\.2\\.2|127\\.0\\.0\\.1|localhost)(:\\d+)?/[^\\s#]*$").matches(url)
    }
}
