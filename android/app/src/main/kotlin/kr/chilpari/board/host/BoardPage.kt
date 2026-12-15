package kr.chilpari.board.host

import kr.chilpari.board.net.EndpointRules
import java.net.URL

/** 연결 코드에서 나온 서버 주소로 보드 화면 주소를 만든다. 주소는 서비스만 알고 저장소·APK에 없다. */
internal object BoardPage {
    /** 허용되지 않은 주소(https가 아님 등)면 null. 쪽지(#...)는 버리고 `page=board`를 붙인다. */
    fun urlFor(serverUrl: String, allowLocalCleartext: Boolean): String? {
        val url = try { URL(serverUrl) } catch (e: Exception) { return null }
        if (!EndpointRules.isAllowedEndpoint(url, allowLocalCleartext)) return null
        val clean = serverUrl.substringBefore('#')
        val sep = if (clean.contains('?')) "&" else "?"
        return "$clean${sep}page=board"
    }
}

/**
 * WebView가 열어도 되는 주소(`shouldOverrideUrlLoading`·`shouldInterceptRequest`가 쓴다).
 * 규칙은 폴러의 [EndpointRules]와 같다: 서버 주소와 같은 호스트, 또는 구글 웹앱 계열 안(https)만.
 */
internal class NavigationPolicy(boardUrl: String, private val allowLocalCleartext: Boolean) {
    private val origin: URL? = try { URL(boardUrl) } catch (e: Exception) { null }

    fun allows(target: String): Boolean {
        val o = origin ?: return false
        if (target == "about:blank") return true
        val t = try { URL(target) } catch (e: Exception) { return false }
        return EndpointRules.isAllowedRedirect(o, t, allowLocalCleartext)
    }
}

/** 화면 로드가 실패했을 때 다시 시도하기까지의 대기(3·6·12·24·30초, 성공하면 처음부터). */
class LoadRetry(private val scheduler: Scheduler, private val reload: () -> Unit) {
    private var failures = 0
    private var cancel: (() -> Unit)? = null

    fun onLoadFailed() {
        cancel?.invoke()
        val wait = delayFor(failures)
        failures += 1
        cancel = scheduler.postDelayed(wait) {
            cancel = null
            reload()
        }
    }

    fun onLoaded() {
        failures = 0
        cancel?.invoke()
        cancel = null
    }

    companion object {
        fun delayFor(failures: Int): Long = when (failures) {
            0 -> 3_000L
            1 -> 6_000L
            2 -> 12_000L
            3 -> 24_000L
            else -> 30_000L
        }
    }
}
