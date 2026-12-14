package kr.chilpari.board.net

import java.net.URL

/**
 * 어디로 보내도 되는지 정하는 규칙(순수 함수).
 * - 토큰은 처음 주소와 같은 호스트, 또는 구글 웹앱이 쓰는 같은 계열(google.com / googleusercontent.com) 안으로만 간다.
 * - https만 허용한다. 시험용 평문 http는 debug에서 allowLocalCleartext를 켰을 때 로컬 호스트에만 허용한다.
 */
internal object EndpointRules {
    private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")
    private val GOOGLE_FAMILY = listOf("google.com", "googleusercontent.com")

    fun isAllowedEndpoint(url: URL, allowLocalCleartext: Boolean): Boolean {
        if (url.userInfo != null) return false
        val host = url.host.lowercase()
        if (host.isEmpty()) return false
        return when (url.protocol.lowercase()) {
            "https" -> true
            "http" -> allowLocalCleartext && host in LOCAL_HOSTS
            else -> false
        }
    }

    fun isAllowedRedirect(origin: URL, target: URL, allowLocalCleartext: Boolean): Boolean {
        if (!isAllowedEndpoint(target, allowLocalCleartext)) return false
        // https에서 평문으로 내려가는 리다이렉트는 로컬 호스트여도 따라가지 않는다.
        if (origin.protocol.equals("https", true) && !target.protocol.equals("https", true)) return false
        val originHost = origin.host.lowercase()
        val targetHost = target.host.lowercase()
        if (originHost == targetHost) return true
        if (!(isGoogleHost(originHost) && isGoogleHost(targetHost))) return false
        return target.port == -1 || target.port == 443
    }

    private fun isGoogleHost(host: String): Boolean =
        GOOGLE_FAMILY.any { host == it || host.endsWith(".$it") }
}
