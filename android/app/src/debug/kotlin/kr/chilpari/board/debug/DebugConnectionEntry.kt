package kr.chilpari.board.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.ui.ServiceRestarter
import kr.chilpari.board.ui.ServiceStarter
import kr.chilpari.board.ui.SettingsGateway
import kr.chilpari.board.ui.StoreSettingsGateway

/**
 * debug 빌드에서만 있는 입구(시험 자동화용). release 소스 집합에는 이 파일도 선언도 없고 ManifestTest가 지킨다.
 * 가짜 서버용 가짜 연결 코드를 `adb`로 저장하고 서비스를 다시 띄운다:
 *
 *     adb shell am broadcast -n kr.chilpari.board/.debug.DebugConnectionReceiver \
 *       -a kr.chilpari.board.debug.SET_CONNECTION --es code '<가짜 코드>' --ei grade 1 --ei class 1
 *
 * 결과(Saved, BadCode …)만 돌려주고 코드·토큰은 어디에도 쓰지 않는다.
 */
class DebugConnectionEntry(private val gateway: SettingsGateway, private val restarter: ServiceRestarter) {
    /** 저장하고, 저장됐으면 서비스를 멈췄다 시작한다. 결과 이름만 돌려준다. */
    fun apply(code: String?, grade: Int, klass: Int): String {
        if (code.isNullOrBlank()) return NO_CODE
        val result = gateway.save(code, grade.toLong(), klass.toLong())
        if (result == SaveResult.Saved) restarter.apply(restart = true)
        return result::class.java.simpleName
    }

    companion object {
        const val ACTION = "kr.chilpari.board.debug.SET_CONNECTION"
        const val EXTRA_CODE = "code"
        const val EXTRA_GRADE = "grade"
        const val EXTRA_CLASS = "class"
        const val NO_CODE = "NoCode"
    }
}

class DebugConnectionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != DebugConnectionEntry.ACTION) return
        val app = context.applicationContext
        val entry = DebugConnectionEntry(StoreSettingsGateway(SettingsStores.create(app)), ServiceStarter(app))
        val name = entry.apply(
            intent.getStringExtra(DebugConnectionEntry.EXTRA_CODE),
            intent.getIntExtra(DebugConnectionEntry.EXTRA_GRADE, 0),
            intent.getIntExtra(DebugConnectionEntry.EXTRA_CLASS, 0),
        )
        if (isOrderedBroadcast) setResultData(name)
    }
}
