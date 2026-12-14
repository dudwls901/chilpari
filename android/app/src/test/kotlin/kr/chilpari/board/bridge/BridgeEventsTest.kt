package kr.chilpari.board.bridge

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 사건 큐: 최신 poll만, 호출 보존, 음성 상한, 다시 로드하면 다시 건넴. */
class BridgeEventsTest {
    private fun types(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it).getString("type") }

    @Test
    fun emptyQueueGivesEmptyArrayAndTakeClears() {
        val t = PollerBridgeRig()
        assertEquals("[]", t.bridge.takeEvents())
        t.rig.server.addCall()
        t.rig.run(4_000)
        assertEquals(1, t.callIds(t.events()).size)
        assertEquals("[]", t.bridge.takeEvents())
    }

    @Test
    fun onlyLatestCallFreePollSurvivesButCallsAreKept() {
        val t = PollerBridgeRig()
        t.rig.run(20_000) // 호출 없는 폴링이 여러 번
        t.rig.server.addCall()
        t.rig.run(4_000)
        t.rig.run(20_000) // 호출 뒤에 다시 호출 없는 폴링이 여러 번
        val ev = t.events()
        assertEquals("호출이 든 사건은 남고 호출 없는 상태는 최신 하나만", 1, types(ev).count { it == "poll" } - t.callIds(ev).size + 0)
        assertEquals(1, t.callIds(ev).size)
        val callFree = (0 until ev.length()).map { ev.getJSONObject(it) }.count { it.getJSONArray("calls").length() == 0 }
        assertEquals(1, callFree)
    }

    @Test
    fun manyCallsAreAllKept() {
        val t = PollerBridgeRig()
        repeat(6) { t.rig.server.addCall() }
        t.rig.run(4_000)
        assertEquals(6, t.callIds(t.events()).size)
    }

    @Test
    fun speechEventsAreBoundedAndOldestDropped() {
        val t = BridgeRig()
        repeat(BridgeCore.SPEECH_CAP + 10) { t.core.onSpeechEvent(ID_A, if (it % 2 == 0) "start" else "done") }
        val a = JSONArray(t.bridge.takeEvents())
        assertEquals(BridgeCore.SPEECH_CAP, a.length())
        assertEquals("[]", t.bridge.takeEvents())
    }

    @Test
    fun speechEventsRejectBadStateAndId() {
        val t = BridgeRig()
        t.core.onSpeechEvent(ID_A, "playing")
        t.core.onSpeechEvent("nope", "start")
        t.core.onSpeechEvent(ID_A, "novoice")
        val a = JSONArray(t.bridge.takeEvents())
        assertEquals(1, a.length())
        assertEquals("novoice", a.getJSONObject(0).getString("state"))
    }

    @Test
    fun pollThenSpeechOrderAndPageReadyDropsStaleSpeech() {
        val t = BridgeRig()
        t.fake.events = listOf(JSONObject("""{"type":"poll","ok":true,"startedAt":1,"finishedAt":2,"calls":[],"cursor":0,"lastSeq":0}"""))
        t.core.onSpeechEvent(ID_A, "start")
        assertEquals(listOf("poll", "speech"), types(JSONArray(t.bridge.takeEvents())))
        t.core.onSpeechEvent(ID_A, "done")
        t.bridge.pageReady(0)
        assertEquals("[]", t.bridge.takeEvents())
    }

    @Test
    fun reloadHandsUndisplayedCallsAgain() {
        val t = PollerBridgeRig()
        t.rig.server.addCall()
        t.rig.run(4_000)
        val id = t.callIds(t.events())[0]
        t.bridge.pageReady(0) // 화면이 다시 로드됨(아직 띄운 순번 없음)
        assertEquals(listOf(id), t.callIds(t.events()))
        t.bridge.saveShownSeq(1)
        t.bridge.pageReady(1) // 띄운 뒤 다시 로드되면 다시 건네지 않는다
        assertEquals(emptyList<String>(), t.callIds(t.events()))
    }
}
