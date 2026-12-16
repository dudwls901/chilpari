package kr.chilpari.board.bridge

import kr.chilpari.board.settings.MemBlob
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.TEST_TOKEN
import kr.chilpari.board.settings.memoryCipher
import kr.chilpari.board.settings.PollerSettingsResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 급식·학사일정용 토큰(`getInfoToken`): 모양이 맞는 값만 주고, 어디에도 흘리지 않고, 연결 코드가 바뀌면 따라간다. */
class BridgeInfoTokenTest {
    private val valid = "ab12".repeat(16)

    @Test
    fun givesTheTokenOnlyWhenItHasTheTokenShape() {
        val rows = listOf(
            "정상" to (valid to valid),
            "없음" to (null to null),
            "빈 글자" to ("" to null),
            "짧음" to (valid.drop(1) to null),
            "김" to (valid + "0" to null),
            "대문자" to (valid.uppercase() to null),
            "16진수 아님" to ("g".repeat(64) to null),
            "앞뒤 공백" to (" $valid" to null),
            "주소 모양" to ("https://script.example.test/exec#$valid" to null),
        )
        for ((name, io) in rows) {
            val t = BridgeRig(infoToken = io.first)
            assertEquals(name, io.second, t.bridge.getInfoToken())
        }
    }

    @Test
    fun followsTheStoreEachTimeSoAChangedOrClearedCodeIsNotCached() {
        val t = BridgeRig(infoToken = valid)
        assertEquals(valid, t.bridge.getInfoToken())
        val other = "cd34".repeat(16)
        t.infoToken = other
        assertEquals(other, t.bridge.getInfoToken())
        t.infoToken = null
        assertNull(t.bridge.getInfoToken())
    }

    @Test
    fun storeFailureIsSilentAndLogsOnlyTheErrorCode() {
        val t = BridgeRig(infoToken = valid, infoTokenThrows = true)
        assertNull(t.bridge.getInfoToken())
        assertTrue(t.logs.any { it.contains("fn=getInfoToken") && it.contains("port_error") })
        assertTrue(t.logs.none { it.contains(valid) })
    }

    @Test
    fun theTokenIsNotInAnyOtherResponseNorInTheLog() {
        val t = BridgeRig(infoToken = valid, info = AppInfo("0.1.0", "13", true, true, "ok", "ok"))
        val token = t.bridge.getInfoToken()
        assertEquals(valid, token)
        t.bridge.pageReady(0)
        t.bridge.speak(ID_A, "문장", 1)
        t.core.onSpeechEvent(ID_A, "start")
        val others = listOfNotNull(t.bridge.getSettings(), t.bridge.getAppInfo(), t.bridge.takeEvents())
        for (text in others + t.logs) assertTrue("토큰이 새어 나감: $text", !text.contains(valid))
    }

    @Test
    fun realStoreTokenReachesTheScreenOnlyThroughGetInfoToken() {
        val store = SettingsStore(memoryCipher(), MemBlob(), MemBlob())
        assertEquals(kr.chilpari.board.settings.SaveResult.Saved, store.save(TEST_CODE, 2, 5))
        val source = InfoTokenSource { (store.readForPoller() as? PollerSettingsResult.Ok)?.settings?.token }
        val t = BridgeRig()
        val core = BridgeCore(t.fake, t.gate, t.speech, t.host, { AppInfo() }, { store.readForScreen() }, { t.logs.add(it) }, source)
        assertEquals(TEST_TOKEN, core.getInfoToken())
        assertTrue(!core.getSettings()!!.contains(TEST_TOKEN))
        assertTrue(!core.getAppInfo().contains(TEST_TOKEN))
        assertTrue(!core.takeEvents().contains(TEST_TOKEN))
        assertTrue(t.logs.none { it.contains(TEST_TOKEN) })
    }

    @Test
    fun theSurfaceListsGetInfoTokenWithNoArguments() {
        val m = BoardBridge::class.java.declaredMethods.single { it.name == "getInfoToken" }
        assertEquals(0, m.parameterCount)
        assertTrue(m.isAnnotationPresent(android.webkit.JavascriptInterface::class.java))
    }
}
