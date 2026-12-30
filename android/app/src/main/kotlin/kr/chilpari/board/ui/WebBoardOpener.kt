package kr.chilpari.board.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.widget.Toast
import kr.chilpari.board.R
import kr.chilpari.board.host.WebBoardLink
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores

/**
 * `웹으로 열기`(2026-12-31 결정): 이 칠판의 연결(학교 서버·토큰·학년·반)을 그대로 실어 시스템 브라우저로 웹 보드를 연다.
 * 주소 모양은 [WebBoardLink]. 토큰은 이 칠판이 이미 쓰는 학교 서버 주소의 조각(#)으로만 간다(브라우저 밖·운영자 쪽으로 가지 않는다).
 * 연결이 없거나 읽을 수 없으면 열지 않고 짧은 안내만 보인다(공개 페이지의 `앱 없이 웹으로 쓰기`에서 학교를 찾으면 된다).
 */
object WebBoardOpener {
    enum class Outcome { OPENED, NOT_CONNECTED, NO_BROWSER }

    fun open(context: Context): Outcome {
        val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        val s = (SettingsStores.create(context.applicationContext).readForPoller() as? PollerSettingsResult.Ok)?.settings
            ?: return Outcome.NOT_CONNECTED
        val url = WebBoardLink.build(s.serverUrl, s.token, s.grade, s.klass, allowLocalCleartext = debuggable) ?: return Outcome.NOT_CONNECTED
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .addCategory(Intent.CATEGORY_BROWSABLE)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            Outcome.OPENED
        } catch (e: ActivityNotFoundException) {
            Outcome.NO_BROWSER
        } catch (e: SecurityException) {
            Outcome.NO_BROWSER
        }
    }

    /** 열고, 열지 못했으면 이유를 짧게 띄운다. */
    fun openWithToast(context: Context): Outcome = open(context).also { o ->
        val res = when (o) {
            Outcome.OPENED -> null
            Outcome.NOT_CONNECTED -> R.string.web_open_not_connected
            Outcome.NO_BROWSER -> R.string.web_open_no_browser
        }
        if (res != null) Toast.makeText(context.applicationContext, res, Toast.LENGTH_LONG).show()
    }
}
