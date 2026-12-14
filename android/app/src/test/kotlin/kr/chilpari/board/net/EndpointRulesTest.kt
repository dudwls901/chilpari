package kr.chilpari.board.net

import java.net.URL
import org.junit.Assert.assertEquals
import org.junit.Test

class EndpointRulesTest {
    private val origin = URL("https://script.google.com/macros/s/EXAMPLE/exec")

    // 이름, 목적지, 허용 여부
    private val redirectCases = listOf(
        Triple("구글 웹앱 계열(googleusercontent)", "https://script.googleusercontent.com/macros/echo?x=1", true),
        Triple("같은 호스트", "https://script.google.com/other", true),
        Triple("대소문자 다른 같은 호스트", "https://SCRIPT.google.com/other", true),
        Triple("모르는 호스트", "https://evil.example/echo", false),
        Triple("접미사만 닮은 호스트", "https://evilgoogle.com/echo", false),
        Triple("구글 이름을 앞에 붙인 호스트", "https://script.google.com.evil.example/echo", false),
        Triple("평문으로 내려감", "http://script.google.com/echo", false),
        Triple("로컬 평문으로 내려감", "http://127.0.0.1/echo", false),
        Triple("계정 정보가 든 주소", "https://user:pw@script.google.com/echo", false),
        Triple("다른 포트", "https://script.googleusercontent.com:8443/echo", false),
        Triple("https가 아닌 규약", "ftp://script.google.com/echo", false),
    )

    @Test
    fun redirectTable() {
        for ((title, target, expected) in redirectCases) {
            assertEquals(title, expected, EndpointRules.isAllowedRedirect(origin, URL(target), false))
        }
    }

    @Test
    fun releaseAllowsHttpsOnly() {
        assertEquals(true, EndpointRules.isAllowedEndpoint(URL("https://script.google.com/x"), false))
        assertEquals(false, EndpointRules.isAllowedEndpoint(URL("http://script.google.com/x"), false))
        assertEquals(false, EndpointRules.isAllowedEndpoint(URL("http://127.0.0.1:8080/x"), false))
        assertEquals(false, EndpointRules.isAllowedEndpoint(URL("http://10.0.2.2:8080/x"), false))
    }

    @Test
    fun debugAllowsCleartextOnlyForLocalHosts() {
        assertEquals(true, EndpointRules.isAllowedEndpoint(URL("http://127.0.0.1:8080/x"), true))
        assertEquals(true, EndpointRules.isAllowedEndpoint(URL("http://10.0.2.2:8080/x"), true))
        assertEquals(true, EndpointRules.isAllowedEndpoint(URL("http://localhost:8080/x"), true))
        assertEquals(false, EndpointRules.isAllowedEndpoint(URL("http://script.google.com/x"), true))
        assertEquals(false, EndpointRules.isAllowedEndpoint(URL("http://192.168.0.5/x"), true))
    }

    @Test
    fun httpsOriginNeverDowngradesEvenWhenCleartextAllowed() {
        val https = URL("https://127.0.0.1:8443/exec")
        assertEquals(false, EndpointRules.isAllowedRedirect(https, URL("http://127.0.0.1:8080/echo"), true))
        assertEquals(false, EndpointRules.isAllowedRedirect(origin, URL("http://localhost/echo"), true))
    }

    @Test
    fun localOriginDoesNotFollowToOtherHost() {
        val local = URL("http://127.0.0.1:8080/exec")
        assertEquals(true, EndpointRules.isAllowedRedirect(local, URL("http://127.0.0.1:9090/echo"), true))
        assertEquals(false, EndpointRules.isAllowedRedirect(local, URL("http://localhost:9090/echo"), true))
        assertEquals(false, EndpointRules.isAllowedRedirect(local, URL("https://script.google.com/echo"), true))
    }
}
