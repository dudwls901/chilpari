package kr.chilpari.board.experiment

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import java.io.File
import kr.chilpari.board.signal.SignalHub

/**
 * 결과 표 내보내기의 Android 쪽 껍데기. 표 만들기는 [ResultTable]이 하고(JVM 시험), 여기는 파일·클립보드만 다룬다.
 * 서버로 보내지 않는다. 기기 별칭은 안드로이드 버전 번호에서만 만든다(모델명을 읽지 않는다).
 * 파일 읽기가 있으므로 UI 스레드에서 부르지 않는다. 기기에서 확인한다(needs-device-test).
 */
object ExperimentExport {
    fun table(context: Context): String =
        ResultTable.render(BoardAlias.forSdk(Build.VERSION.SDK_INT), SignalHub.log(context).records())

    /** 복사한 글자 수. */
    fun copyToClipboard(context: Context): Int {
        val text = table(context)
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("chilpari-result-table", text))
        return text.length
    }

    /** 로그 폴더의 `result-table.md`로 쓴다(`adb pull`용). */
    fun writeFile(context: Context): File {
        val f = File(SignalHub.directory(context), "result-table.md")
        f.writeText(table(context), Charsets.UTF_8)
        return f
    }
}
