package kr.chilpari.board.appinfo

import java.io.File
import kr.chilpari.board.bridge.AppInfo
import kr.chilpari.board.bridge.BoardBridge
import kr.chilpari.board.bridge.BridgeCore
import kr.chilpari.board.bridge.ControlledGate
import kr.chilpari.board.bridge.FakeHost
import kr.chilpari.board.bridge.FakePollerPort
import kr.chilpari.board.bridge.FakeSpeech
import kr.chilpari.board.host.HostMode
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 가짜 원천. 값은 모두 시험이 정한다(가짜 토큰·가명 호출을 흘려 새는지 본다). */
class FakeFacts(
    var version: String? = "0.1.0",
    var release: String? = "13",
    var api: Int? = 33,
    var overlay: Boolean? = true,
    var battery: Boolean? = false,
    var notifications: Boolean? = true,
    var voice: String? = "ok",
    var host: String? = "overlay",
    var media: VolumeLevel? = VolumeLevel(7, 15),
    var notif: VolumeLevel? = VolumeLevel(0, 7),
    var update: Boolean? = null,
    var throwOn: Set<String> = emptySet(),
) : AppFacts {
    private fun <T> r(name: String, v: T): T {
        if (name in throwOn) throw IllegalStateException(name)
        return v
    }

    override fun versionName() = r("version", version)

    override fun androidRelease() = r("release", release)

    override fun apiLevel() = r("api", api)

    override fun overlayGranted() = r("overlay", overlay)

    override fun batteryExempt() = r("battery", battery)

    override fun notificationsEnabled() = r("notifications", notifications)

    override fun voiceState() = r("voice", voice)

    override fun hostMode() = r("host", host)

    override fun mediaVolume() = r("media", media)

    override fun notificationVolume() = r("notif", notif)

    override fun appUpdate() = r("update", update)
}

class AppInfoAssemblerTest {
    private fun bridgeFor(facts: AppFacts, logs: MutableList<String> = mutableListOf()): BoardBridge {
        val core = BridgeCore(
            poller = FakePollerPort(),
            gate = ControlledGate(),
            speech = FakeSpeech(),
            host = FakeHost(),
            appInfo = AppInfoAssembler(facts),
            settings = { ScreenSettings(2, 5, 0) },
            log = BoardLog { logs.add(it) },
        )
        return BoardBridge(core)
    }

    @Test
    fun mapsEveryFactToItsField() {
        val j = JSONObject(bridgeFor(FakeFacts()).getAppInfo())
        assertEquals("0.1.0", j.getString("appVersion"))
        assertEquals("13", j.getString("androidVersion"))
        assertEquals("33", j.getString("apiLevel"))
        assertTrue(j.getBoolean("overlayPermission"))
        assertFalse(j.getBoolean("batteryOptimizationExempt"))
        assertTrue(j.getBoolean("notificationPermission"))
        assertEquals("ok", j.getString("voiceState"))
        assertEquals("overlay", j.getString("hostMode"))
    }

    @Test
    fun permissionValuesAreNotSwapped() {
        val a = JSONObject(bridgeFor(FakeFacts(overlay = false, battery = true, notifications = true)).getAppInfo())
        assertFalse(a.getBoolean("overlayPermission"))
        assertTrue(a.getBoolean("batteryOptimizationExempt"))
        assertTrue(a.getBoolean("notificationPermission"))
        val b = JSONObject(bridgeFor(FakeFacts(overlay = true, battery = false, notifications = false)).getAppInfo())
        assertTrue(b.getBoolean("overlayPermission"))
        assertFalse(b.getBoolean("batteryOptimizationExempt"))
        assertFalse(b.getBoolean("notificationPermission"))
    }

    @Test
    fun responseKeysAreExactlyTheAllowedSet() {
        val j = JSONObject(bridgeFor(FakeFacts()).getAppInfo())
        assertEquals(
            setOf("appVersion", "androidVersion", "apiLevel", "overlayPermission", "batteryOptimizationExempt", "notificationPermission", "voiceState", "hostMode", "mediaVolume", "notificationVolume"),
            j.keys().asSequence().toSet(),
        )
        // 소리 상태는 채우지 않는다(음량은 mediaVolume·notificationVolume).
        assertFalse(j.has("soundState"))
    }

    @Test
    fun unknownFactsAreOmitted() {
        val j = JSONObject(
            bridgeFor(FakeFacts(version = null, release = null, api = null, overlay = null, battery = null, notifications = null, voice = null, host = null, media = null, notif = null)).getAppInfo(),
        )
        assertEquals(0, j.length())
    }

    @Test
    fun aFailingReadOnlyDropsThatField() {
        val j = JSONObject(bridgeFor(FakeFacts(throwOn = setOf("battery", "voice"))).getAppInfo())
        assertFalse(j.has("batteryOptimizationExempt"))
        assertFalse(j.has("voiceState"))
        assertEquals("0.1.0", j.getString("appVersion"))
    }

    @Test
    fun volumesAreSentAsCurrentOverMax() {
        val j = JSONObject(bridgeFor(FakeFacts()).getAppInfo())
        assertEquals("7/15", j.getString("mediaVolume"))
        assertEquals("0/7", j.getString("notificationVolume"))
    }

    @Test
    fun volumeWireTable() {
        data class Case(val level: VolumeLevel, val expected: String?)
        for (c in listOf(
            Case(VolumeLevel(0, 15), "0/15"),
            Case(VolumeLevel(15, 15), "15/15"),
            Case(VolumeLevel(16, 15), null), // 최대보다 크다
            Case(VolumeLevel(-1, 15), null),
            Case(VolumeLevel(0, 0), null), // 최대가 0이면 뜻이 없다
            Case(VolumeLevel(1, 1000), null),
        )) {
            assertEquals(c.level.toString(), c.expected, c.level.wire())
        }
    }

    @Test
    fun bridgeRefusesVolumeOfOtherShapes() {
        for (bad in listOf("7", "7/15/1", "a/b", "1234/15", "7 / 15", "가명/15")) {
            val core = BridgeCore(
                poller = FakePollerPort(),
                gate = ControlledGate(),
                speech = FakeSpeech(),
                host = FakeHost(),
                appInfo = { AppInfo(mediaVolume = bad, notificationVolume = bad) },
                settings = { null },
                log = BoardLog { },
            )
            assertEquals(bad, "{}", core.getAppInfo())
        }
    }

    @Test
    fun voiceStatesPassThrough() {
        for (v in listOf("ok", "novoice")) {
            assertEquals(v, JSONObject(bridgeFor(FakeFacts(voice = v)).getAppInfo()).getString("voiceState"))
        }
    }

    @Test
    fun hostModeWireNamesAreStable() {
        assertEquals(listOf("overlay", "activity", "none"), HostMode.entries.map { it.wire })
    }

    @Test
    fun tokenShapedOrPseudonymValuesAreRefusedByTheBridge() {
        // 원천이 실수로 비밀·이름·메시지를 담아도 다리가 모양으로 걸러 낸다.
        val token = "ab".repeat(32)
        val j = JSONObject(
            bridgeFor(FakeFacts(version = token, release = "가명하나 학생", voice = "https://script.example.test/exec", host = "과학실로 오세요")).getAppInfo(),
        )
        assertFalse(j.has("appVersion"))
        assertFalse(j.has("androidVersion"))
        assertFalse(j.has("voiceState"))
        assertFalse(j.has("hostMode"))
        val text = j.toString()
        for (secret in listOf(token, "가명하나", "script.example", "과학실")) assertFalse(secret, text.contains(secret))
    }

    @Test
    fun noLogOfValues() {
        val logs = mutableListOf<String>()
        bridgeFor(FakeFacts(), logs).getAppInfo()
        assertTrue(logs.none { it.contains("0.1.0") })
    }

    @Test
    fun assemblerOmitsHostModeWhenUnknown() {
        assertNull(AppInfoAssembler(FakeFacts(host = null)).info().hostMode)
    }

    // ---- 원천이 비밀·호출 내용이 있는 곳을 읽지 않음 ----

    private fun source(name: String): String {
        val f = File("src/main/kotlin/kr/chilpari/board/appinfo/$name")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        return f.readText()
    }

    @Test
    fun sourcesNeverTouchSettingsStoreTokenOrCallContent() {
        for (name in listOf("AppInfoAssembler.kt", "AndroidAppFacts.kt")) {
            val text = source(name)
            for (word in listOf("SettingsStore", "readForPoller", "serverUrl", "oken", "takeEvents", "ConnectionCode", "BoardPoller", "claimShown")) {
                assertFalse("$name 이 $word 를 참조한다", text.contains(word))
            }
        }
    }

    @Test
    fun factSourceListIsTheWholeSetOfValuesThatCanReachB4() {
        // AppFacts의 함수가 곧 B4에 나갈 수 있는 값의 전부다. 항목을 더하려면 이 목록과 화면 허용 목록을 함께 고친다.
        val names = AppFacts::class.java.declaredMethods.map { it.name }.toSet()
        assertEquals(setOf("versionName", "androidRelease", "apiLevel", "overlayGranted", "batteryExempt", "notificationsEnabled", "voiceState", "hostMode", "mediaVolume", "notificationVolume", "appUpdate", "webViewVersion", "webViewPackage"), names)
        assertEquals(
            setOf("appVersion", "androidVersion", "overlayPermission", "notificationPermission", "soundState", "voiceState", "apiLevel", "batteryOptimizationExempt", "hostMode", "mediaVolume", "notificationVolume", "appUpdate", "webViewVersion", "webViewPackage"),
            AppInfo::class.java.declaredFields.map { it.name }.toSet(),
        )
    }

    /** 새 앱 판 유무는 참·거짓 그대로 나가고, 못 읽으면(예외) 그 항목만 빠진다. */
    @Test
    fun appUpdatePassesThroughAsBoolean() {
        assertEquals(true, JSONObject(bridgeFor(FakeFacts(update = true)).getAppInfo()).get("appUpdate"))
        assertEquals(false, JSONObject(bridgeFor(FakeFacts(update = false)).getAppInfo()).get("appUpdate"))
        assertFalse(JSONObject(bridgeFor(FakeFacts(update = null)).getAppInfo()).has("appUpdate"))
        assertFalse(JSONObject(bridgeFor(FakeFacts(update = true, throwOn = setOf("update"))).getAppInfo()).has("appUpdate"))
    }
}
