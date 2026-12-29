package kr.chilpari.board.bridge

import kr.chilpari.board.poller.PollEvent
import kr.chilpari.board.settings.MemBlob
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.TEST_TOKEN
import kr.chilpari.board.settings.TEST_URL
import kr.chilpari.board.settings.memoryCipher
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 토큰이 어떤 응답·로그에도 없음(가짜 토큰을 흘려 글 검색)과, 화면 시험과 같은 예시 파일로 모양 확인. */
class BridgeSecrecyAndFixtureTest {
    @Test
    fun tokenAndUrlAreInNoResponseOrLog() {
        // 실제 설정 저장소에 가짜 토큰·주소를 넣고, 그 저장소의 화면용 읽기를 다리에 연결한다.
        val store = SettingsStore(memoryCipher(), MemBlob(), MemBlob())
        store.save(TEST_CODE, 2, 5)
        val t = PollerBridgeRig(ControlledGate(immediate = true))
        val core = BridgeCore(BoardPollerPort(t.rig.poller), t.gate, t.speech, t.host, { AppInfo("0.1.0", "13", true, true, "ok", "ok") }, { store.readForScreen() }, { t.logs.add(it) })
        val bridge = BoardBridge(core)
        t.rig.server.addCall()
        t.rig.run(4_000)
        val responses = mutableListOf<String?>()
        responses.add(bridge.getSettings())
        responses.add(bridge.getAppInfo())
        val ev = bridge.takeEvents()
        responses.add(ev)
        val id = JSONArray(ev).getJSONObject(0).getJSONArray("calls").getJSONObject(0).getString("id")
        bridge.reportShown(id)
        bridge.speak(id, "문장", 1)
        core.onSpeechEvent(id, "start")
        responses.add(bridge.takeEvents())
        t.rig.run(10_000)
        val all = (responses.filterNotNull() + t.logs + t.rig.logs).joinToString("\n")
        assertNotNull(responses[0])
        for (secret in listOf(TEST_TOKEN, TEST_URL, "script.example.test", "token", "url")) {
            assertTrue("비밀이 새어 나감: $secret", !all.contains(secret, ignoreCase = true))
        }
    }

    @Test
    fun tokenShapedAppInfoValueIsRefused() {
        val t = BridgeRig(info = AppInfo(appVersion = TEST_TOKEN, soundState = TEST_TOKEN.take(40) + "0"))
        assertEquals("{}", t.bridge.getAppInfo())
    }

    // ---- tools/fixtures/bridge-samples.json: 화면 시험과 같은 파일 ----

    private val samples = bridgeSamples()

    @Test
    fun functionListMatchesFixture() {
        val fixtureFns = samples.getJSONObject("functions").getJSONObject("화면이_부른다")
        val names = fixtureFns.keys().asSequence().toSet()
        val methods = BoardBridge::class.java.declaredMethods.filter { it.isAnnotationPresent(android.webkit.JavascriptInterface::class.java) }
        assertEquals(names, methods.map { it.name }.toSet())
        for (m in methods) {
            assertEquals("${m.name} 인자 수", fixtureFns.getJSONObject(m.name).getJSONArray("인자").length(), m.parameterCount)
        }
    }

    @Test
    fun settingsAndAppInfoShapesMatchFixture() {
        val s = samples.getJSONObject("settings")
        val t = BridgeRig()
        assertTrue(JSONObject(t.bridge.getSettings()!!).similar(JSONObject(s.getString("configured"))))
        t.screen = kr.chilpari.board.settings.ScreenSettings(2, 5, 7)
        assertTrue(JSONObject(t.bridge.getSettings()!!).similar(JSONObject(s.getString("configuredWithShownSeq"))))
        t.screen = kr.chilpari.board.settings.ScreenSettings(2, 5, 7, "가명초등학교")
        assertTrue(JSONObject(t.bridge.getSettings()!!).similar(JSONObject(s.getString("configuredWithSchool"))))
        t.screen = null
        assertTrue(s.isNull("notConfigured"))
        assertEquals(null, t.bridge.getSettings())

        val a = samples.getJSONObject("appInfo")
        t.info = AppInfo("0.1.0", "13", true, false, "ok", "ok")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("full"))))
        t.info = AppInfo("0.1.0", "13", false, true, null, "novoice", "33", false, "activity")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("native"))))
        t.info = AppInfo("0.1.0", "13", true, true, null, "ok", "33", true, "overlay")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("nativeAllGranted"))))
        t.info = AppInfo(appVersion = "0.1.0", voiceState = "ok", mediaVolume = "7/15", notificationVolume = "0/7")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("volume"))))
        t.info = AppInfo(appVersion = "0.1.0", voiceState = "ok", mediaVolume = "0/15", notificationVolume = "5/7")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("volumeMuted"))))
        t.info = AppInfo(appVersion = "0.1.0")
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("partial"))))
        t.info = AppInfo(appVersion = "0.1.0", appUpdate = true)
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("updateAvailable"))))
        t.info = AppInfo(appVersion = "0.1.0", appUpdate = false)
        assertTrue(JSONObject(t.bridge.getAppInfo()).similar(JSONObject(a.getString("updateNone"))))
        t.info = AppInfo()
        assertEquals(a.getString("empty"), t.bridge.getAppInfo())
    }

    @Test
    fun speechEventsMatchFixtureExactly() {
        val ev = samples.getJSONObject("events")
        val t = BridgeRig()
        for ((key, state) in listOf("speechStart" to "start", "speechDone" to "done", "speechError" to "error", "speechNoVoice" to "novoice")) {
            val sample = ev.getJSONObject(key)
            t.core.onSpeechEvent(sample.getString("callId"), state)
            val out = JSONArray(t.bridge.takeEvents()).getJSONObject(0)
            assertTrue(key, out.similar(sample))
        }
    }

    private fun sameKeys(a: JSONObject, b: JSONObject) = a.keySet() == b.keySet()

    @Test
    fun pollEventShapesMatchFixture() {
        val ev = samples.getJSONObject("events")
        val call = ev.getJSONObject("pollOk").getJSONArray("calls").getJSONObject(0)
        val ok = PollEvent(true, 1796893199200, 1796893200000, listOf(call), 1, 1, "2026-12-10T09:00:00.000Z", null).toJson()
        assertTrue(ok.similar(ev.getJSONObject("pollOk")))
        val none = PollEvent(true, 1796893199200, 1796893200000, emptyList(), 0, 0, "2026-12-10T09:00:00.000Z", null).toJson()
        assertTrue(none.similar(ev.getJSONObject("pollNoCalls")))
        val rev = PollEvent(true, 1796893199200, 1796893200000, emptyList(), 0, 0, "2026-12-10T09:00:00.000Z", null, "mj8k3z1q").toJson()
        assertTrue(rev.similar(ev.getJSONObject("pollNoticeRev")))
        assertTrue("번호가 없으면 필드도 없다", !none.has("noticeRev"))
        val api = PollEvent(true, 1796893199200, 1796893200000, emptyList(), 0, 0, "2026-12-10T09:00:00.000Z", null, null, 1).toJson()
        assertTrue(api.similar(ev.getJSONObject("pollApiVersion")))
        assertTrue("apiVersion이 없으면 필드도 없다", !none.has("apiVersion"))
        val rejected = PollEvent(false, 1796893199200, 1796893200000, emptyList(), null, null, null, "bad_token").toJson()
        assertTrue(rejected.similar(ev.getJSONObject("pollRejected")))
        val net = PollEvent(false, 1796893199200, 1796893200000, emptyList(), null, null, null, "network").toJson()
        assertTrue(net.similar(ev.getJSONObject("pollNetworkFail")))
        assertTrue(sameKeys(ok, ev.getJSONObject("pollOk")))
    }

    @Test
    fun fixtureEventsPassThroughTheBridgeUnchanged() {
        val ev = samples.getJSONObject("events")
        val t = BridgeRig()
        t.fake.events = listOf(ev.getJSONObject("pollOk"), ev.getJSONObject("pollRejected"))
        val out = JSONArray(t.bridge.takeEvents())
        assertTrue(out.getJSONObject(0).similar(ev.getJSONObject("pollOk")))
        assertTrue(out.getJSONObject(1).similar(ev.getJSONObject("pollRejected")))
        // 예시 속 호출 ID는 다리가 받는 형식과 같다
        assertTrue(BridgeCore.validId(ev.getJSONObject("speechStart").getString("callId")))
    }
}
