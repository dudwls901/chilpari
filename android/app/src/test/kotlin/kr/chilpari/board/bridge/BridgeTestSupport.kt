package kr.chilpari.board.bridge

import java.io.File
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.ConfirmResult
import kr.chilpari.board.poller.Rig
import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONArray
import org.json.JSONObject

const val ID_A = "00000000000000000000000000000001"
const val ID_B = "00000000000000000000000000000002"

/** 화면이 요청한 게이트 확인을 시험이 직접 답하게 하는 가짜. 즉시 답하는 방식도 쓸 수 있다. */
class ControlledGate(var immediate: Boolean? = null, var throws: Boolean = false) : DisplayGate {
    val requests = mutableListOf<Pair<String, (Boolean) -> Unit>>()

    override fun confirmDrawn(callId: String, result: (Boolean) -> Unit) {
        if (throws) throw IllegalStateException("gate")
        requests.add(callId to result)
        immediate?.let { result(it) }
    }

    fun answer(index: Int, drawn: Boolean) = requests[index].second(drawn)
}

class FakeSpeech : SpeechPort {
    val spoken = mutableListOf<Triple<String, String, Int>>()
    var stops = 0
    var throws = false

    override fun speak(callId: String, text: String, repeat: Int) {
        if (throws) throw IllegalStateException("speech")
        spoken.add(Triple(callId, text, repeat))
    }

    override fun stop() {
        stops += 1
    }
}

class FakeHost : HostPort {
    val visible = mutableListOf<Boolean>()
    var settingsOpened = 0

    override fun setCallVisible(visible: Boolean) {
        this.visible.add(visible)
    }

    override fun openSettings() {
        settingsOpened += 1
    }
}

/** 폴러 대신 부름을 기록하는 가짜 포트. */
class FakePollerPort : PollerPort {
    val calls = mutableListOf<String>()
    var events: List<JSONObject> = emptyList()
    var claimResult = ConfirmResult.ACCEPTED
    var confirmResult = ConfirmResult.ACCEPTED
    var throws = false

    private fun rec(s: String) {
        if (throws) throw IllegalStateException("poller")
        calls.add(s)
    }

    override fun onPageReady(shownSeq: Long) = rec("pageReady:$shownSeq")

    override fun takePollEvents(): List<JSONObject> {
        rec("take")
        return events.also { events = emptyList() }
    }

    override fun saveShownSeq(seq: Long) = rec("save:$seq")

    override fun resetCursor() = rec("reset")

    override fun claimShown(callId: String): ConfirmResult {
        rec("claim:$callId")
        return claimResult
    }

    override fun confirmDrawn(callId: String): ConfirmResult {
        rec("confirm:$callId")
        return confirmResult
    }
}

/** 다리와 가짜 포트 한 벌. */
class BridgeRig(
    val poller: PollerPort = FakePollerPort(),
    val gate: ControlledGate = ControlledGate(),
    var info: AppInfo = AppInfo(),
    var screen: ScreenSettings? = ScreenSettings(2, 5, 0),
    var infoToken: String? = null,
    var infoTokenThrows: Boolean = false,
) {
    val speech = FakeSpeech()
    val host = FakeHost()
    val logs = mutableListOf<String>()
    val snapshots = mutableListOf<String?>()
    val core = BridgeCore(poller, gate, speech, host, { info }, { screen }, BoardLog { logs.add(it) }, InfoTokenSource { if (infoTokenThrows) throw IllegalStateException("store") else infoToken }, ExamSnapshotPort { snapshots.add(it) })
    val bridge = BoardBridge(core)
    val fake: FakePollerPort get() = poller as FakePollerPort
}

/** 진짜 폴러(가짜 서버·시계)에 다리를 붙인 한 벌. 거짓 도달이 서버 기록으로 판정된다. */
class PollerBridgeRig(val gate: ControlledGate = ControlledGate()) {
    val rig = Rig()
    val speech = FakeSpeech()
    val host = FakeHost()
    val logs = mutableListOf<String>()
    val core = BridgeCore(BoardPollerPort(rig.poller), gate, speech, host, { AppInfo() }, { ScreenSettings(2, 5, 0) }, BoardLog { logs.add(it) })
    val bridge = BoardBridge(core)

    fun events(): JSONArray = JSONArray(bridge.takeEvents())

    fun callIds(events: JSONArray): List<String> = (0 until events.length()).map { events.getJSONObject(it) }
        .filter { it.optString("type") == "poll" }
        .flatMap { e -> (0 until (e.optJSONArray("calls")?.length() ?: 0)).map { e.getJSONArray("calls").getJSONObject(it).getString("id") } }

    fun displayed(id: String) = rig.server.reportAttempts.filter { it.stage == "DISPLAYED" && it.callId == id }
}

/** 저장소 루트의 `tools/fixtures/bridge-samples.json`(화면 시험과 같은 파일)을 찾아 읽는다. 작업 폴더에서 위로 올라가며 찾는다. */
fun bridgeSamples(): JSONObject {
    var dir: File? = File(".").absoluteFile
    while (dir != null) {
        val f = File(dir, "tools/fixtures/bridge-samples.json")
        if (f.isFile) return JSONObject(f.readText())
        dir = dir.parentFile
    }
    throw AssertionError("tools/fixtures/bridge-samples.json을 찾지 못함")
}

/** 시험용 org.json 구현에는 `similar`·`keySet`이 없어서 값 비교를 직접 한다(숫자는 값으로 비교). */
fun JSONObject.keySet(): Set<String> = keys().asSequence().toSet()

fun JSONObject.similar(other: Any?): Boolean {
    if (other !is JSONObject || keySet() != other.keySet()) return false
    return keySet().all { jsonSame(get(it), other.get(it)) }
}

private fun jsonSame(a: Any?, b: Any?): Boolean = when {
    a is JSONObject -> a.similar(b)
    a is JSONArray -> b is JSONArray && a.length() == b.length() && (0 until a.length()).all { jsonSame(a.get(it), b.get(it)) }
    a is Number && b is Number -> a.toDouble() == b.toDouble()
    a === JSONObject.NULL || a == null -> b === JSONObject.NULL || b == null
    else -> a == b
}
