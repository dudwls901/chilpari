package kr.chilpari.board.bridge

import kr.chilpari.board.poller.ConfirmResult
import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 표면(열세 개만)과 인자 검사 표. */
class BridgeArgsTest {
    private val validText = "별하율 학생, 과학실로 오세요."

    @Test
    fun exposesExactlyThirteenAnnotatedFunctions() {
        val methods = BoardBridge::class.java.declaredMethods.filter { java.lang.reflect.Modifier.isPublic(it.modifiers) }
        val annotated = methods.filter { it.isAnnotationPresent(android.webkit.JavascriptInterface::class.java) }.map { it.name }.toSet()
        val expected = setOf(
            "getSettings", "pageReady", "takeEvents", "reportShown", "saveShownSeq", "resetCursor",
            "speak", "stopSpeech", "setCallVisible", "getAppInfo", "getInfoToken", "openSettings", "saveExamSnapshot",
        )
        assertEquals(expected, annotated)
        assertEquals("공개 함수는 모두 주석이 붙은 열세 개뿐", 13, methods.size)
    }

    @Test
    fun speakArgumentTable() {
        data class Row(val name: String, val id: String, val text: String, val repeat: Int, val accepted: Boolean)
        val rows = listOf(
            Row("정상", ID_A, validText, 2, true),
            Row("반복 최소", ID_A, validText, 1, true),
            Row("반복 최대", ID_A, validText, 5, true),
            Row("반복 0", ID_A, validText, 0, false),
            Row("반복 6", ID_A, validText, 6, false),
            Row("반복 음수", ID_A, validText, -1, false),
            Row("ID 짧음", ID_A.drop(1), validText, 2, false),
            Row("ID 김", ID_A + "0", validText, 2, false),
            Row("ID 대문자", "A".repeat(32), validText, 2, false),
            Row("ID 16진수 아님", "g".repeat(32), validText, 2, false),
            Row("ID 빈 값", "", validText, 2, false),
            Row("ID 줄바꿈 끼움", ID_A.dropLast(1) + "\n", validText, 2, false),
            Row("문장 빈 값", ID_A, "", 2, false),
            Row("문장 공백뿐", ID_A, "   ", 2, false),
            Row("문장 상한", ID_A, "가".repeat(BridgeCore.TEXT_MAX), 2, true),
            Row("문장 상한 초과", ID_A, "가".repeat(BridgeCore.TEXT_MAX + 1), 2, false),
        )
        for (r in rows) {
            val t = BridgeRig()
            t.bridge.speak(r.id, r.text, r.repeat)
            assertEquals(r.name, if (r.accepted) 1 else 0, t.speech.spoken.size)
            if (r.accepted) assertEquals(r.name, Triple(r.id, r.text, r.repeat), t.speech.spoken[0])
            if (!r.accepted) assertTrue(r.name, t.logs.any { it.contains("bad_arg") })
        }
    }

    @Test
    fun reportShownRejectsBadIdsWithoutTouchingPoller() {
        for (bad in listOf("", "x", "A".repeat(32), ID_A + "0", "z".repeat(32), ID_A.dropLast(1))) {
            val t = BridgeRig()
            t.bridge.reportShown(bad)
            assertTrue("[$bad]", t.fake.calls.isEmpty())
            assertTrue(t.gate.requests.isEmpty())
        }
    }

    @Test
    fun seqArgumentTable() {
        val rows = listOf(0L to true, 7L to true, 9_007_199_254_740_991L to true, -1L to false, Long.MIN_VALUE to false, Long.MAX_VALUE to false)
        for ((seq, ok) in rows) {
            val t = BridgeRig()
            t.bridge.saveShownSeq(seq)
            t.bridge.pageReady(seq)
            assertEquals("seq=$seq", if (ok) listOf("save:$seq", "pageReady:$seq") else emptyList<String>(), t.fake.calls)
        }
    }

    @Test
    fun passThroughFunctionsReachTheirPorts() {
        val t = BridgeRig()
        t.bridge.resetCursor()
        t.bridge.stopSpeech()
        t.bridge.setCallVisible(true)
        t.bridge.setCallVisible(false)
        t.bridge.openSettings()
        assertEquals(listOf("reset"), t.fake.calls)
        assertEquals(1, t.speech.stops)
        assertEquals(listOf(true, false), t.host.visible)
        assertEquals(1, t.host.settingsOpened)
    }

    @Test
    fun getSettingsGivesOnlyGradeClassAndSeq() {
        val t = BridgeRig(screen = ScreenSettings(2, 5, 0))
        assertTrue(JSONObject(t.bridge.getSettings()!!).similar(JSONObject("""{"grade":2,"class":5}""")))
        t.screen = ScreenSettings(2, 5, 7)
        assertTrue(JSONObject(t.bridge.getSettings()!!).similar(JSONObject("""{"grade":2,"class":5,"shownSeq":7}""")))
        t.screen = null
        assertNull(t.bridge.getSettings())
    }

    @Test
    fun appInfoKeepsOnlyKnownWellFormedFields() {
        val t = BridgeRig(info = AppInfo("0.1.0", "13", true, false, "ok", "ok"))
        assertEquals(6, JSONObject(t.bridge.getAppInfo()).length())
        t.info = AppInfo(appVersion = "0.1.0")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject("""{"appVersion":"0.1.0"}""")))
        t.info = AppInfo()
        assertEquals("{}", t.bridge.getAppInfo())
        // 모양이 다른 값(한글, 줄바꿈, 41자 이상, 빈 값)은 싣지 않는다
        t.info = AppInfo("별하율", "13\n", true, null, "x".repeat(41), "")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject("""{"overlayPermission":true}""")))
    }

    @Test
    fun appInfoCarriesWebViewVersionAndPackage() {
        val t = BridgeRig(info = AppInfo(webViewVersion = "83.0.4103.106", webViewPackage = "com.google.android.webview"))
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject("""{"webViewVersion":"83.0.4103.106","webViewPackage":"com.google.android.webview"}""")))
        // 모양이 다른 값(괄호·줄바꿈)은 싣지 않는다
        t.info = AppInfo(webViewVersion = "83 (beta)", webViewPackage = "a\nb")
        assertEquals("{}", t.bridge.getAppInfo())
    }

    @Test
    fun portFailuresNeverReachTheScreen() {
        val t = BridgeRig()
        t.fake.throws = true
        t.speech.throws = true
        t.bridge.pageReady(0)
        t.bridge.saveShownSeq(1)
        t.bridge.resetCursor()
        t.bridge.speak(ID_A, "문장", 1)
        t.bridge.reportShown(ID_A)
        assertEquals("[]", t.bridge.takeEvents())
        assertTrue(t.logs.all { !it.contains("문장") })
        assertTrue(t.logs.any { it.contains("port_error") })
        val broken = BridgeCore(FakePollerPort(), ControlledGate(), FakeSpeech(), FakeHost(), { throw IllegalStateException() }, { throw IllegalStateException() }, { })
        assertNull(broken.getSettings())
        assertEquals("{}", broken.getAppInfo())
    }

    @Test
    fun claimNotAcceptedNeverAsksTheGate() {
        for (r in listOf(ConfirmResult.NOT_DELIVERED, ConfirmResult.STOPPED, ConfirmResult.NOT_CLAIMED, ConfirmResult.ALREADY_REPORTED)) {
            val t = BridgeRig()
            t.fake.claimResult = r
            t.bridge.reportShown(ID_A)
            assertTrue(r.name, t.gate.requests.isEmpty())
        }
    }
}
