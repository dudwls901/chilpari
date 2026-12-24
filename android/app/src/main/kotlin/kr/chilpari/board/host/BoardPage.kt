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

/**
 * 화면 코드 공개 페이지(docs/design-auto-update.md 7장 2·3단계): 보드 화면 안의 껍데기가 서명된 화면 코드를 받아 오는 곳.
 * **하위 자원으로만** 허용한다: GET, 주 화면(main frame)이 아닌 요청, https, 같은 호스트·기본 포트, `<공개 페이지 경로>api…` 아래.
 * 페이지 이동(`shouldOverrideUrlLoading`)은 계속 [NavigationPolicy]만 따른다. 주소는 빌드 때 server/ScreenUpdate.js의
 * `SCREEN_PAGE_URL`에서 읽어 `BuildConfig.SCREEN_PAGE_URL`에 둔다(저장소에 한 번만 쓴다). 비어 있거나 모양이 틀리면 아무것도 허용하지 않는다.
 */
internal class ScreenResourcePolicy(screenPageUrl: String) {
    private val base: URL? = try {
        URL(screenPageUrl).takeIf {
            it.protocol.equals("https", true) && it.userInfo == null && it.query == null && it.ref == null &&
                it.host.isNotEmpty() && (it.port == -1 || it.port == 443) && it.path.startsWith("/") && it.path.endsWith("/")
        }
    } catch (e: Exception) {
        null
    }

    fun allows(target: String, method: String?, isForMainFrame: Boolean): Boolean {
        val b = base ?: return false
        if (isForMainFrame || !"GET".equals(method, true)) return false
        val t = try { URL(target) } catch (e: Exception) { return false }
        if (!t.protocol.equals("https", true) || t.userInfo != null) return false
        if (!t.host.equals(b.host, true) || !(t.port == -1 || t.port == 443)) return false
        val path = t.path ?: return false
        return path.startsWith(b.path + "api") && !path.contains("..")
    }
}

/** WebView 요청 판단(글루가 부른다): 페이지 이동은 학교 서버 계열만, 하위 자원은 그것에 더해 화면 코드 공개 페이지. */
internal class RequestGate(private val navigation: NavigationPolicy, private val screen: ScreenResourcePolicy) {
    fun allowsNavigation(target: String): Boolean = navigation.allows(target)

    fun allowsRequest(target: String, method: String?, isForMainFrame: Boolean): Boolean =
        navigation.allows(target) || screen.allows(target, method, isForMainFrame)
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
