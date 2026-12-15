package kr.chilpari.board.voicecheck

import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.signal.CallIdPrefix
import kr.chilpari.board.signal.SignalCodec
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalSink
import kr.chilpari.board.speech.FakeEngine
import kr.chilpari.board.speech.FakeScheduler
import kr.chilpari.board.speech.KO_LOCAL
import kr.chilpari.board.speech.KO_NET
import kr.chilpari.board.speech.EN_LOCAL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceCheckRunnerTest {
    private class Rig(voices: List<kr.chilpari.board.speech.VoiceInfo> = listOf(KO_LOCAL), ready: Boolean? = true) {
        val engine = FakeEngine().also { it.voicesList = voices; it.autoReady = ready }
        val sched = FakeScheduler()
        var online = true
        val events = mutableListOf<SignalEvent>()
        val runner = VoiceCheckRunner(
            engine, "pkg.test", sched, PollerClock { sched.now }, { online }, SignalSink { events.add(it) },
            startTimeoutMs = 1000, doneTimeoutMs = 5000,
        )
        var outcome: RunOutcome? = null
        val cases = CheckSentences.all().take(2)

        fun run(repeats: Int = 1) = runner.run(cases, repeats) { outcome = it }
    }

    @Test
    fun readsEverySentenceInOrderRepeatTimesOneAtATime() {
        val r = Rig()
        r.run(repeats = 2)
        assertEquals(1, r.engine.spoken.size) // 하나가 끝나야 다음
        assertEquals(r.cases[0].text, r.engine.spoken[0].second)
        assertEquals("ko-kr-local", r.engine.spoken[0].third)
        for (i in 0 until 4) {
            r.engine.start(i)
            r.engine.done(i)
        }
        assertEquals(listOf(r.cases[0].text, r.cases[0].text, r.cases[1].text, r.cases[1].text), r.engine.spoken.map { it.second })
        val o = r.outcome!!
        assertEquals(listOf("heavy-1", "heavy-1", "heavy-2", "heavy-2"), o.rows.map { it.caseId })
        assertEquals(listOf(1, 2, 1, 2), o.rows.map { it.repeat })
        assertTrue(o.rows.all { it.status == RowStatus.OK })
    }

    @Test
    fun measuresLatencyFromSpeakToStartAndDurationFromStartToDone() {
        val r = Rig()
        r.run()
        r.sched.advance(300)
        r.engine.start(0)
        r.sched.advance(900)
        r.engine.done(0)
        assertNull(r.outcome) // 두 번째 문장이 남아 있다
        r.engine.start(1)
        r.engine.done(1)
        val o = r.outcome!!
        assertEquals(300L, o.rows[0].latencyMs)
        assertEquals(900L, o.rows[0].durationMs)
        assertEquals(0L, o.rows[1].latencyMs)
    }

    @Test
    fun networkVoiceIsNeverSpoken() {
        val r = Rig(voices = listOf(KO_NET, EN_LOCAL))
        r.run()
        assertTrue(r.engine.spoken.isEmpty())
        val o = r.outcome!!
        assertTrue(o.noVoice)
        assertFalse(o.engineFailed)
        assertTrue(o.rows.isEmpty())
    }

    @Test
    fun picksTheLocalKoreanVoiceEvenWhenANetworkOneIsListedFirst() {
        val r = Rig(voices = listOf(KO_NET, KO_LOCAL))
        r.run()
        assertEquals("ko-kr-local", r.engine.spoken.single().third)
    }

    @Test
    fun engineThatFailsToInitIsReported() {
        val r = Rig(ready = false)
        r.run()
        assertTrue(r.outcome!!.engineFailed)
        assertTrue(r.engine.spoken.isEmpty())
    }

    @Test
    fun engineThatThrowsOnStartIsReported() {
        val r = Rig(ready = null)
        val bad = object : kr.chilpari.board.speech.TtsEngine by r.engine {
            override fun start(listener: kr.chilpari.board.speech.TtsListener) = throw IllegalStateException("x")
        }
        var out: RunOutcome? = null
        VoiceCheckRunner(bad, "pkg.test", r.sched, PollerClock { 0 }, { true }).run(r.cases, 1) { out = it }
        assertTrue(out!!.engineFailed)
    }

    @Test
    fun noStartWithinTimeoutIsTimeoutAndNextSentenceStarts() {
        val r = Rig()
        r.run()
        r.sched.advance(1000)
        assertEquals(2, r.engine.spoken.size)
        assertTrue(r.engine.stops >= 1) // 멈추고 다음으로
        r.sched.advance(1000)
        val o = r.outcome!!
        assertEquals(listOf(RowStatus.TIMEOUT, RowStatus.TIMEOUT), o.rows.map { it.status })
        assertNull(o.rows[0].latencyMs)
        assertNull(o.rows[0].durationMs)
    }

    @Test
    fun startedButNeverDoneTimesOutAfterDoneLimit() {
        val r = Rig()
        r.run()
        r.engine.start(0)
        r.sched.advance(4999)
        assertEquals(1, r.engine.spoken.size)
        r.sched.advance(1)
        assertEquals(2, r.engine.spoken.size)
    }

    @Test
    fun errorCallbackIsAnErrorRowAndRunContinues() {
        val r = Rig()
        r.run()
        r.engine.error(0)
        assertEquals(2, r.engine.spoken.size)
        r.engine.start(1)
        r.engine.done(1)
        assertEquals(listOf(RowStatus.ERROR, RowStatus.OK), r.outcome!!.rows.map { it.status })
    }

    @Test
    fun speakThatThrowsIsAnErrorRowAndRunContinues() {
        val r = Rig()
        r.engine.speakThrows = true
        r.run()
        assertEquals(listOf(RowStatus.ERROR, RowStatus.ERROR), r.outcome!!.rows.map { it.status })
    }

    @Test
    fun lateCallbacksOfAFinishedUtteranceAreIgnored() {
        val r = Rig()
        r.run()
        r.engine.start(0)
        r.engine.done(0)
        r.engine.done(0) // 두 번 와도
        r.engine.error(0) // 늦은 오류도
        assertEquals(2, r.engine.spoken.size)
        assertNull("둘째 문장이 아직 읽히는 중이다", r.outcome)
        r.engine.start(1)
        r.engine.done(1)
        assertEquals(2, r.outcome!!.rows.size)
    }

    @Test
    fun networkPhaseIsOfflineOnlyWhenOffAtSpeakAndAtEnd() {
        val r = Rig()
        r.online = false
        r.run()
        r.engine.start(0)
        r.online = true // 첫 문장이 끝나기 전에 네트워크가 돌아옴
        r.engine.done(0)
        r.engine.start(1)
        r.engine.done(1)
        assertEquals(listOf(NetPhase.MIXED, NetPhase.ONLINE), r.outcome!!.rows.map { it.phase })
    }

    @Test
    fun staysOfflineWhenNetworkStaysOff() {
        val r = Rig()
        r.online = false
        r.run()
        r.engine.start(0)
        r.engine.done(0)
        r.engine.start(1)
        r.engine.done(1)
        assertEquals(listOf(NetPhase.OFFLINE, NetPhase.OFFLINE), r.outcome!!.rows.map { it.phase })
    }

    @Test
    fun signalEventsCarryOnlyFakeCallPrefixAndLatency() {
        val r = Rig()
        r.run()
        r.sched.advance(40)
        r.engine.start(0)
        r.engine.done(0)
        r.engine.start(1)
        r.engine.error(1)
        val kinds = r.events.map { it.kind.wire }
        assertEquals(listOf("tts_start", "tts_done", "tts_start", "tts_error"), kinds)
        val first = r.events[0] as SignalEvent.TtsStart
        assertEquals(40L, first.latencyMs)
        assertTrue(first.call.value.startsWith("c0"))
        assertNotNull(CallIdPrefix.fromPrefix(first.call.value))
        // 파일로 쓰이는 줄에도 문장 글자가 없다
        val lines = r.events.joinToString("\n") { SignalCodec.encode(1L, it) }
        for (c in CheckSentences.all()) for (w in c.text.split(' ', ',', '.')) if (w.length >= 2) assertFalse(lines.contains(w))
    }

    @Test
    fun cannotRunTwiceOnOneObject() {
        val r = Rig()
        r.run()
        val failed = try { r.run(); false } catch (e: IllegalStateException) { true }
        assertTrue(failed)
    }

    @Test
    fun nothingCarriesTheSentenceExceptTheEngineCall() {
        val r = Rig()
        r.run()
        r.engine.start(0)
        r.engine.done(0)
        r.engine.start(1)
        r.engine.done(1)
        val o = r.outcome!!
        val dump = o.toString() + o.rows.joinToString { it.toString() } + r.events.joinToString { it.toString() }
        for (c in CheckSentences.all()) assertFalse(dump.contains(c.text))
        for (w in listOf("숲현혁", "꽃윤찬")) assertFalse(dump.contains(w))
    }
}
