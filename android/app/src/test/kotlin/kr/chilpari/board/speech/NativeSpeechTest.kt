package kr.chilpari.board.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 순서(알림음 -> 문장 x repeat), 사건 대응, 끊기, 음성 없음(소리만)을 가짜 엔진·가짜 시계로 시험한다. */
class NativeSpeechTest {
    private fun SpeechRig.speakAndWaitTone(repeat: Int = 2, text: String = SENTENCE, id: String = CALL_A) {
        speech.speak(id, text, repeat)
        clock.advance(toneWait)
    }

    // ---- 순서 ----

    @Test
    fun toneFirstThenSentenceRepeatTimes() {
        val t = SpeechRig.create()
        t.speech.speak(CALL_A, SENTENCE, 2)
        assertEquals("호출이 오면 곧바로 알림음", listOf("tone"), t.timeline.items)
        t.clock.advance(t.toneWait - 1)
        assertTrue("알림음과 쉼이 끝나기 전에는 문장을 넘기지 않는다", t.engine.spoken.isEmpty())
        t.clock.advance(1)
        assertEquals(listOf("tone", "speak:0", "speak:1"), t.timeline.items)
        assertEquals(listOf(SENTENCE, SENTENCE), t.engine.spoken.map { it.second })
        assertEquals(listOf("ko-kr-local", "ko-kr-local"), t.engine.spoken.map { it.third })
    }

    @Test
    fun repeatCountTable() {
        for (n in 1..5) {
            val t = SpeechRig.create()
            t.speakAndWaitTone(repeat = n)
            assertEquals("repeat=$n", n, t.engine.spoken.size)
            assertEquals(n, t.engine.spoken.map { it.first }.toSet().size) // 발화 ID는 모두 다르다
        }
    }

    @Test
    fun repeatBelowOneIsOne() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 0)
        assertEquals(1, t.engine.spoken.size)
    }

    // ---- 사건 ----

    @Test
    fun startOnFirstDoneOnlyAfterLastRepeat() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 3)
        assertEquals("알림음 구간에는 사건이 없다", emptyList<String>(), t.states())
        t.engine.start(0)
        assertEquals(listOf("start"), t.states())
        t.engine.done(0)
        t.engine.start(1)
        t.engine.done(1)
        assertEquals("마지막 반복 전에는 done이 없다", listOf("start"), t.states())
        t.engine.start(2)
        t.engine.done(2)
        assertEquals(listOf("start", "done"), t.states())
        assertEquals(listOf(CALL_A, CALL_A), t.events.map { it.first })
    }

    @Test
    fun startIsReportedOnceEvenIfEngineRepeatsIt() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 2)
        t.engine.start(0)
        t.engine.start(0)
        t.engine.start(1)
        assertEquals(listOf("start"), t.states())
    }

    @Test
    fun errorIsReportedStopsEngineAndNothingFollows() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 2)
        t.engine.start(0)
        val stopsBefore = t.engine.stops
        t.engine.error(0)
        assertEquals(listOf("start", "error"), t.states())
        assertEquals("오류 뒤 남은 대기열을 비운다", stopsBefore + 1, t.engine.stops)
        t.engine.done(1)
        t.engine.done(0)
        assertEquals("끝난 호출에는 사건이 더 없다", listOf("start", "error"), t.states())
    }

    @Test
    fun engineThrowingWhileSpeakingIsAnError() {
        val t = SpeechRig.create()
        t.engine.speakThrows = true
        t.speakAndWaitTone()
        assertEquals(listOf("error"), t.states())
        assertFalse(t.focus.held)
    }

    @Test
    fun noStartWithinTimeoutIsAnError() {
        val t = SpeechRig.create()
        t.speakAndWaitTone()
        t.clock.advance(t.timing.startTimeoutMs - 1)
        assertEquals(emptyList<String>(), t.states())
        t.clock.advance(1)
        assertEquals(listOf("error"), t.states())
    }

    @Test
    fun startCancelsTheStartTimeout() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 1)
        t.engine.start(0)
        t.clock.advance(t.timing.startTimeoutMs * 3)
        assertEquals(listOf("start"), t.states())
    }

    // ---- 음성 없음 ----

    private fun assertToneOnlyNoVoice(t: SpeechRig) {
        assertEquals(listOf("tone"), t.timeline.items.filter { it == "tone" })
        assertTrue("문장은 엔진에 넘기지 않는다", t.engine.spoken.isEmpty())
        assertEquals(listOf("novoice"), t.states())
        assertEquals(CALL_A, t.events.single().first)
    }

    @Test
    fun noVoiceTable() {
        val cases = mapOf(
            "음성 없음" to emptyList<VoiceInfo>(),
            "영어만" to listOf(EN_LOCAL),
            "한국어 네트워크만" to listOf(KO_NET),
            "영어 + 한국어 네트워크" to listOf(EN_LOCAL, KO_NET),
        )
        for ((name, voices) in cases) {
            val t = SpeechRig.create(voices = voices)
            t.speakAndWaitTone()
            assertToneOnlyNoVoice(t)
            t.clock.advance(60_000)
            assertEquals("$name: 사건은 novoice 하나뿐", listOf("novoice"), t.states())
            assertFalse("$name: 끝나면 포커스를 놓는다", t.focus.held)
        }
    }

    @Test
    fun networkVoiceIsNeverGivenToTheEngineEvenWithLocalOneListedAfter() {
        val t = SpeechRig.create(voices = listOf(KO_NET, KO_LOCAL))
        t.speakAndWaitTone()
        assertEquals(setOf("ko-kr-local"), t.engine.spoken.map { it.third }.toSet())
    }

    @Test
    fun engineFailureIsToneOnlyAndNoVoice() {
        val t = SpeechRig.create(ready = false)
        t.speakAndWaitTone()
        assertToneOnlyNoVoice(t)
    }

    @Test
    fun voiceListFailureIsNoVoice() {
        val t = SpeechRig.create()
        t.engine.voicesThrows = true
        t.speakAndWaitTone()
        assertToneOnlyNoVoice(t)
    }

    @Test
    fun toneStillPlaysWhenNoVoice() {
        val t = SpeechRig.create(voices = emptyList())
        t.speech.speak(CALL_A, SENTENCE, 2)
        assertEquals(1, t.tone.plays)
    }

    // ---- 엔진 초기화가 늦을 때 ----

    @Test
    fun sentenceWaitsForEngineButToneDoesNot() {
        val t = SpeechRig.create(ready = null)
        t.speech.speak(CALL_A, SENTENCE, 2)
        assertEquals(1, t.tone.plays)
        t.clock.advance(t.toneWait * 3)
        assertTrue(t.engine.spoken.isEmpty())
        t.engine.ready(true)
        assertEquals(2, t.engine.spoken.size)
        assertEquals(listOf("tone", "speak:0", "speak:1"), t.timeline.items)
    }

    @Test
    fun engineReadyDuringToneWaitsForToneEnd() {
        val t = SpeechRig.create(ready = null)
        t.speech.speak(CALL_A, SENTENCE, 1)
        t.engine.ready(true)
        assertTrue("알림음이 끝나기 전에는 넘기지 않는다", t.engine.spoken.isEmpty())
        t.clock.advance(t.toneWait)
        assertEquals(1, t.engine.spoken.size)
    }

    @Test
    fun lateEngineFailureWithoutVoiceGivesNoVoice() {
        val t = SpeechRig.create(ready = null)
        t.speech.speak(CALL_A, SENTENCE, 2)
        t.engine.ready(false)
        assertEquals(listOf("novoice"), t.states())
        t.clock.advance(t.toneWait)
        assertTrue(t.engine.spoken.isEmpty())
        assertFalse(t.focus.held)
    }

    @Test
    fun lateReadyWithOnlyNetworkVoiceGivesNoVoice() {
        val t = SpeechRig.create(ready = null, voices = listOf(KO_NET))
        t.speech.speak(CALL_A, SENTENCE, 2)
        t.engine.ready(true)
        assertEquals(listOf("novoice"), t.states())
        t.clock.advance(t.toneWait)
        assertTrue(t.engine.spoken.isEmpty())
    }

    // ---- 끊기 ----

    @Test
    fun newSpeakStopsTheOldOneAndOldCallbacksAreIgnored() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 2, id = CALL_A)
        t.engine.start(0)
        val oldIds = t.engine.spoken.map { it.first }
        val stops = t.engine.stops
        val toneStops = t.tone.stops
        t.speech.speak(CALL_B, "다른 가명 문장", 1)
        assertEquals("읽던 것을 멈춘다", stops + 1, t.engine.stops)
        assertEquals("알림음도 멈춘다", toneStops + 1, t.tone.stops)
        for (id in oldIds) { // 이전 호출의 늦은 콜백
            t.engine.listener!!.onDone(id)
            t.engine.listener!!.onError(id)
            t.engine.listener!!.onStart(id)
        }
        assertEquals("이전 호출에는 사건이 더 없다", listOf("start"), t.states())
        t.clock.advance(t.toneWait)
        assertEquals(3, t.engine.spoken.size)
        assertEquals("다른 가명 문장", t.engine.spoken.last().second)
        t.engine.start(2)
        t.engine.done(2)
        assertEquals(listOf(CALL_A to "start", CALL_B to "start", CALL_B to "done"), t.events)
    }

    @Test
    fun lateCallbacksOfTheOldCallAreIgnoredWhileTheNewOneIsSpeaking() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 2, id = CALL_A)
        val oldIds = t.engine.spoken.map { it.first }
        t.speech.speak(CALL_B, SENTENCE, 2)
        t.clock.advance(t.toneWait)
        assertEquals(4, t.engine.spoken.size)
        for (id in oldIds) {
            t.engine.listener!!.onStart(id)
            t.engine.listener!!.onDone(id)
            t.engine.listener!!.onError(id)
        }
        assertEquals("새 호출은 아직 아무 사건도 받지 않았다", emptyList<Pair<String, String>>(), t.events)
        t.engine.start(2)
        t.engine.done(2)
        t.engine.done(3)
        assertEquals(listOf(CALL_B to "start", CALL_B to "done"), t.events)
    }

    @Test
    fun newSpeakDuringToneNeverSpeaksTheOldSentence() {
        val t = SpeechRig.create()
        t.speech.speak(CALL_A, "이전 가명 문장", 2)
        t.clock.advance(100)
        t.speech.speak(CALL_B, "새 가명 문장", 1)
        t.clock.advance(t.toneWait)
        assertEquals(listOf("새 가명 문장"), t.engine.spoken.map { it.second })
        assertEquals(2, t.tone.plays)
    }

    @Test
    fun stopCancelsEverything() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 2)
        t.engine.start(0)
        val stops = t.engine.stops
        val toneStops = t.tone.stops
        t.speech.stop()
        assertEquals(stops + 1, t.engine.stops)
        assertEquals(toneStops + 1, t.tone.stops)
        assertFalse(t.focus.held)
        t.engine.done(0)
        t.engine.done(1)
        t.clock.advance(100_000)
        assertEquals("stop 뒤에는 사건이 없다", listOf("start"), t.states())
    }

    @Test
    fun stopDuringToneNeverSpeaks() {
        val t = SpeechRig.create()
        t.speech.speak(CALL_A, SENTENCE, 2)
        val toneStops = t.tone.stops
        t.speech.stop()
        t.clock.advance(100_000)
        assertTrue(t.engine.spoken.isEmpty())
        assertEquals(emptyList<String>(), t.states())
        assertEquals(toneStops + 1, t.tone.stops)
    }

    @Test
    fun stopDuringEngineWaitNeverSpeaksLater() {
        val t = SpeechRig.create(ready = null)
        t.speech.speak(CALL_A, SENTENCE, 2)
        t.speech.stop()
        t.engine.ready(true)
        t.clock.advance(100_000)
        assertTrue(t.engine.spoken.isEmpty())
        assertEquals(emptyList<String>(), t.states())
    }

    @Test
    fun stopWhenIdleIsHarmless() {
        val t = SpeechRig.create()
        t.speech.stop()
        t.speech.stop()
        assertEquals(emptyList<String>(), t.states())
    }

    // ---- 오디오 포커스 ----

    @Test
    fun focusIsHeldFromSpeakUntilTheEnd() {
        val t = SpeechRig.create()
        t.speakAndWaitTone(repeat = 1)
        assertTrue(t.focus.held)
        t.engine.start(0)
        t.engine.done(0)
        assertFalse(t.focus.held)
    }

    @Test
    fun focusIsReleasedOnErrorStopAndToneOnly() {
        val e = SpeechRig.create()
        e.speakAndWaitTone(repeat = 1)
        e.engine.error(0)
        assertFalse(e.focus.held)

        val s = SpeechRig.create()
        s.speakAndWaitTone()
        s.speech.stop()
        assertFalse(s.focus.held)

        val n = SpeechRig.create(voices = emptyList())
        n.speech.speak(CALL_A, SENTENCE, 1)
        assertTrue(n.focus.held)
        n.clock.advance(n.toneWait)
        assertFalse(n.focus.held)
    }

    @Test
    fun replacingThenFinishingLeavesNoFocus() {
        val t = SpeechRig.create()
        t.speakAndWaitTone()
        t.speech.speak(CALL_B, SENTENCE, 1)
        assertTrue(t.focus.held)
        t.clock.advance(t.toneWait)
        t.engine.start(2)
        t.engine.done(2)
        assertFalse(t.focus.held)
    }

    // ---- 포트 고장 ----

    @Test
    fun brokenToneOrFocusDoesNotBlockSpeech() {
        val t = SpeechRig.create()
        val speech = NativeSpeech(
            t.engine,
            object : ToneOutput {
                override fun play() = throw IllegalStateException("tone")

                override fun stop() = throw IllegalStateException("tone")
            },
            object : SpeechFocus {
                override fun request() = throw IllegalStateException("focus")

                override fun abandon() = throw IllegalStateException("focus")
            },
            t.clock,
            { _, _ -> },
            { },
        )
        speech.speak(CALL_A, SENTENCE, 1)
        t.clock.advance(t.toneWait)
        assertEquals(1, t.engine.spoken.size)
    }

    // ---- B4 음성 상태 ----

    @Test
    fun voiceStateTable() {
        data class Case(val title: String, val ready: Boolean?, val voices: List<VoiceInfo>, val expected: String?)
        listOf(
            Case("엔진 준비 중", null, listOf(KO_LOCAL), null),
            Case("엔진 실패", false, listOf(KO_LOCAL), "novoice"),
            Case("한국어 기기 음성 있음", true, listOf(KO_LOCAL), "ok"),
            Case("네트워크 음성뿐", true, listOf(KO_NET), "novoice"),
            Case("영어뿐", true, listOf(EN_LOCAL), "novoice"),
            Case("음성 없음", true, emptyList(), "novoice"),
        ).forEach { c ->
            val t = SpeechRig.create(ready = c.ready, voices = c.voices)
            assertEquals(c.title, c.expected, t.speech.voiceState())
        }
    }

    @Test
    fun voiceStateFollowsEngineReadyAndSendsNoEvent() {
        val t = SpeechRig.create(ready = null, voices = listOf(KO_LOCAL))
        assertEquals(null, t.speech.voiceState())
        t.engine.ready(true)
        assertEquals("ok", t.speech.voiceState())
        assertTrue("상태를 묻는다고 사건이 생기지 않는다", t.events.isEmpty())
    }
}
