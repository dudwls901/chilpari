package kr.chilpari.board.logic

import kr.chilpari.board.settings.MemBlob
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.memoryCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 가짜 보드 서버(`http://10.0.2.2:포트/exec#가짜토큰`)를 debug 빌드에만 받아들이는 규칙(#69).
 * 기본(release)은 https만이고, 켠 경우에도 로컬 호스트의 http만 받는다.
 */
class ConnectionCodeLocalCleartextTest {
    private val token = "ab".repeat(32)

    private fun parse(url: String, local: Boolean) = ConnectionCode.parse("$url#$token", local)

    private val table = listOf(
        // 주소, 로컬 허용 켬일 때 받는가, 꺼짐(기본)일 때 받는가
        Triple("https://script.example.invalid/macros/s/AAA/exec", true, true),
        Triple("http://10.0.2.2:8787/exec", true, false),
        Triple("http://127.0.0.1:8787/exec", true, false),
        Triple("http://localhost:8787/exec", true, false),
        Triple("http://192.168.0.5:8787/exec", false, false),
        Triple("http://example.invalid/exec", false, false),
        Triple("http://user@10.0.2.2:8787/exec", false, false),
        Triple("http://10.0.2.2:8787/ex ec", false, false),
        Triple("http://", false, false),
        Triple("ftp://10.0.2.2/exec", false, false),
    )

    @Test fun tableOfAddresses() {
        for ((url, whenOn, whenOff) in table) {
            assertEquals("$url (켬)", whenOn, parse(url, true) is ConnectionCodeResult.Ok)
            assertEquals("$url (꺼짐)", whenOff, parse(url, false) is ConnectionCodeResult.Ok)
            assertEquals("$url (기본값)", whenOff, ConnectionCode.parse("$url#$token") is ConnectionCodeResult.Ok)
        }
    }

    @Test fun tokenRulesStillApplyWhenOn() {
        assertTrue(ConnectionCode.parse("http://10.0.2.2:8787/exec#" + "a".repeat(63), true) is ConnectionCodeResult.Error)
        assertTrue(ConnectionCode.parse("http://10.0.2.2:8787/exec", true) is ConnectionCodeResult.Error)
    }

    @Test fun storeAcceptsLocalHttpOnlyWhenAllowed() {
        val code = "http://10.0.2.2:8787/exec#$token"
        assertEquals(SaveResult.BadCode, SettingsStore(memoryCipher(), MemBlob(), MemBlob()).save(code, 1, 1))
        val on = SettingsStore(memoryCipher(), MemBlob(), MemBlob(), allowLocalCleartext = true)
        assertEquals(SaveResult.Saved, on.save(code, 1, 1))
        val read = on.readForPoller() as PollerSettingsResult.Ok
        assertEquals("http://10.0.2.2:8787/exec", read.settings.serverUrl)
    }

    @Test fun storedLocalHttpIsUnreadableWhenReopenedWithoutTheFlag() {
        val secret = MemBlob()
        val plain = MemBlob()
        val cipher = memoryCipher()
        val on = SettingsStore(cipher, secret, plain, allowLocalCleartext = true)
        assertEquals(SaveResult.Saved, on.save("http://10.0.2.2:8787/exec#$token", 1, 1))
        // release 빌드(플래그 꺼짐)가 같은 파일을 읽으면 받아들이지 않는다
        val off = SettingsStore(cipher, secret, plain)
        assertTrue(off.readForPoller() !is PollerSettingsResult.Ok)
    }

    @Test fun otherLocalLookingHostsAreStillRefusedEvenWhenAllowed() {
        for (host in listOf("0.0.0.0", "10.0.2.3", "127.0.0.2", "[::1]", "localhost.evil.example", "10.0.2.2.evil.example", "LOCALHOST.evil.example")) {
            assertTrue(host, parse("http://$host:8787/exec", true) is ConnectionCodeResult.Error)
        }
    }

    @Test fun endpointRulesLocalHostListIsUnchanged() {
        fun ok(url: String, local: Boolean) = kr.chilpari.board.net.EndpointRules.isAllowedEndpoint(java.net.URL(url), local)
        for (h in listOf("localhost", "127.0.0.1", "10.0.2.2")) {
            assertTrue(h, ok("http://$h/x", true))
            assertTrue("$h (꺼짐)", !ok("http://$h/x", false))
        }
        assertTrue(!ok("http://192.168.0.1/x", true))
        assertTrue(ok("https://script.example.invalid/x", false))
    }

    /** debug 판정은 FLAG_DEBUGGABLE 하나에서만 오고, WebView 원격 점검도 같은 값에만 묶인다(release는 둘 다 꺼짐). */
    @Test fun debugOnlySwitchesAreTiedToTheDebuggableFlagOnly() {
        val base = java.io.File("src/main/kotlin/kr/chilpari/board")
        val keystore = java.io.File(base, "settings/KeystoreKeyProvider.kt").readText()
        assertTrue(keystore.contains("allowLocalCleartext = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0"))
        val store = java.io.File(base, "settings/SettingsStore.kt").readText()
        assertTrue(store.contains("private val allowLocalCleartext: Boolean = false"))
        val host = java.io.File(base, "host/OverlayWebViewHost.kt").readText()
        assertTrue(host.contains("private val webDebugging: Boolean = false"))
        assertEquals(1, Regex("setWebContentsDebuggingEnabled").findAll(host).count())
        val service = java.io.File(base, "BoardService.kt").readText()
        assertTrue(service.contains("webDebugging = debuggable"))
        // 다른 곳에서 true를 직접 켜지 않는다
        val hits = java.io.File("src/main").walkTopDown().filter { it.isFile && it.extension == "kt" }
            .filter { Regex("""allowLocalCleartext\s*=\s*true|webDebugging\s*=\s*true|setWebContentsDebuggingEnabled\(true\)""").containsMatchIn(it.readText()) }
            .map { it.name }.toList()
        // ConnectionCode: 로컬 호스트 검사를 부를 때만 true를 넘긴다. OverlayWebViewHost: webDebugging일 때만 setWebContentsDebuggingEnabled(true)를 부른다.
        assertEquals(setOf("ConnectionCode.kt", "OverlayWebViewHost.kt"), hits.toSet())
    }
}
