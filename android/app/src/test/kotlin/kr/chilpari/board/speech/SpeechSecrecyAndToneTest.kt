package kr.chilpari.board.speech

import java.io.File
import kr.chilpari.board.bridge.AppInfo
import kr.chilpari.board.bridge.BoardBridge
import kr.chilpari.board.bridge.BridgeCore
import kr.chilpari.board.bridge.DisplayGate
import kr.chilpari.board.bridge.FakeHost
import kr.chilpari.board.bridge.FakePollerPort
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechSecrecyAndToneTest {
    private val sentinel = "가명하나"

    private fun runFullCall(t: SpeechRig, repeat: Int = 2) {
        t.speech.speak(CALL_A, SENTENCE, repeat)
        t.clock.advance(t.toneWait)
        t.engine.start(0)
        for (i in 0 until repeat) t.engine.done(i)
    }

    @Test
    fun sentenceIsNeverInLogsOrEvents() {
        val ok = SpeechRig.create()
        runFullCall(ok)
        val err = SpeechRig.create().also {
            it.speech.speak(CALL_A, SENTENCE, 1)
            it.clock.advance(it.toneWait)
            it.engine.error(0)
        }
        val none = SpeechRig.create(voices = emptyList()).also {
            it.speech.speak(CALL_A, SENTENCE, 1)
            it.clock.advance(it.toneWait)
        }
        val broken = SpeechRig.create().also {
            it.engine.speakThrows = true
            it.speech.speak(CALL_A, SENTENCE, 1)
            it.clock.advance(it.toneWait)
        }
        for (t in listOf(ok, err, none, broken)) {
            val seen = t.logs + t.events.map { "${it.first} ${it.second}" }
            assertTrue(seen.isNotEmpty())
            assertFalse(seen.toString(), seen.any { it.contains(sentinel) || it.contains("과학실") })
        }
    }

    @Test
    fun logsHaveOnlyTheEightCharPrefixOfTheCallId() {
        val t = SpeechRig.create()
        runFullCall(t)
        assertTrue(t.logs.all { !it.contains(CALL_A) })
        assertTrue(t.logs.any { it.contains(CALL_A.take(8)) })
    }

    /** 엔진에 넘긴 뒤에는 어느 필드에도 문장이 남지 않는다(얕은 반사 검사 두 단계). */
    @Test
    fun sentenceIsNotKeptAfterHandOff() {
        val t = SpeechRig.create()
        t.speech.speak(CALL_A, SENTENCE, 2)
        t.clock.advance(t.toneWait)
        assertTrue(t.engine.spoken.isNotEmpty())
        assertFalse("엔진에 넘긴 뒤 보관", holds(t.speech, SENTENCE))
        t.engine.start(0)
        t.engine.done(0)
        t.engine.done(1)
        assertFalse(holds(t.speech, SENTENCE))
    }

    @Test
    fun noVoiceCaseNeverHoldsTheSentence() {
        val t = SpeechRig.create(voices = emptyList())
        t.speech.speak(CALL_A, SENTENCE, 2)
        assertFalse("음성이 없으면 처음부터 쥐지 않는다", holds(t.speech, SENTENCE))
    }

    @Test
    fun holdCheckerActuallyFindsASentenceHeldBeforeHandOff() {
        val t = SpeechRig.create(ready = null)
        t.speech.speak(CALL_A, SENTENCE, 2) // 엔진을 기다리는 동안은 쥐고 있다
        assertTrue(holds(t.speech, SENTENCE))
    }

    private fun holds(root: Any, text: String, depth: Int = 3): Boolean {
        if (depth < 0) return false
        var c: Class<*>? = root.javaClass
        while (c != null && !c.name.startsWith("java.")) {
            for (f in c.declaredFields) {
                if (java.lang.reflect.Modifier.isStatic(f.modifiers)) continue
                f.isAccessible = true
                val v = f.get(root) ?: continue
                if (v is String && v.contains(text)) return true
                if (v.javaClass.name.startsWith("kr.chilpari.board.speech.NativeSpeech") && holds(v, text, depth - 1)) return true
            }
            c = c.superclass
        }
        return false
    }

    /** 소스 훑기: 로그 호출에 문장 변수가 들어가지 않고, 안드로이드 `Log`·파일·네트워크를 쓰지 않는다. */
    @Test
    fun sourceNeverLogsTheSentenceNorUsesNetworkOrStorage() {
        val dir = File("src/main/kotlin/kr/chilpari/board/speech")
        assertTrue(dir.isDirectory)
        val files = dir.listFiles { f -> f.extension == "kt" }!!
        assertTrue(files.size >= 4)
        for (f in files) {
            val code = f.readLines().filter { !it.trimStart().startsWith("*") && !it.trimStart().startsWith("//") && !it.trimStart().startsWith("/*") }
            for (line in code) {
                if (Regex("""\bnote\(|\blog\.log\(|\bLog\.""").containsMatchIn(line)) {
                    assertFalse("${f.name}: $line", Regex("""\btext\b|\bp\.text\b|\bpending\b""").containsMatchIn(line))
                }
                assertFalse("${f.name}: $line", Regex("""java\.net|HttpURLConnection|openConnection|SharedPreferences|FileOutputStream|writeText|openFileOutput|android\.util\.Log""").containsMatchIn(line))
            }
        }
        // 엔진에 문장을 넘기는 곳은 한 군데(AndroidTtsEngine.speak)와 제어의 handOff뿐이다.
        val speakCalls = files.flatMap { f -> f.readLines().filter { Regex("""\.speak\(""").containsMatchIn(it) } }
        assertEquals(speakCalls.toString(), 2, speakCalls.size)
    }

    // ---- 알림음 합성 ----

    @Test
    fun toneIsSynthesizedOnDeviceAndWellFormed() {
        val pcm = ToneSynth.pcm()
        assertEquals(ToneSynth.SAMPLE_RATE * ToneSynth.DURATION_MS / 1000, pcm.size)
        assertEquals("합성 길이와 제어가 기다리는 길이가 같다", ToneSynth.DURATION_MS.toLong(), SpeechTiming().toneMs)
        val peak = pcm.maxOf { kotlin.math.abs(it.toInt()) }
        assertTrue("소리가 있다", peak > 5_000)
        assertTrue("잘림(클리핑) 없음", peak < 20_000)
        assertTrue("처음은 0에서 시작", kotlin.math.abs(pcm.first().toInt()) < 500)
        assertTrue("끝도 0으로", kotlin.math.abs(pcm.last().toInt()) < 500)
        assertTrue("두 음 사이도 이어진다", kotlin.math.abs(pcm[pcm.size / 2].toInt()) < 3_000)
        assertEquals("같은 입력이면 같은 소리", pcm.toList(), ToneSynth.pcm().toList())
    }

    /** 업데이트 확인 문구의 알림음: 호출 알림음보다 짧고 작고 낮아 헷갈리지 않는다(2026-12-30). */
    @Test
    fun updateChimeIsShorterSofterAndLowerThanCallTone() {
        val call = ToneSynth.pcm()
        val upd = ToneSynth.updatePcm()
        assertEquals(ToneSynth.SAMPLE_RATE * ToneSynth.UPDATE_DURATION_MS / 1000, upd.size)
        assertTrue(upd.size < call.size)
        val peak = upd.maxOf { kotlin.math.abs(it.toInt()) }
        assertTrue("소리가 있다", peak > 3_000)
        assertTrue("호출 알림음보다 작다", peak < call.maxOf { kotlin.math.abs(it.toInt()) })
        assertTrue("처음·끝은 0 가까이", kotlin.math.abs(upd.first().toInt()) < 500 && kotlin.math.abs(upd.last().toInt()) < 500)
        fun crossingsPerSample(p: ShortArray) = (1 until p.size).count { (p[it - 1] < 0) != (p[it] < 0) }.toDouble() / p.size
        assertTrue("더 낮은 음", crossingsPerSample(upd) < crossingsPerSample(call))
    }

    @Test
    fun toneHasTwoDifferentPitches() {
        val pcm = ToneSynth.pcm()
        fun crossings(a: Int, b: Int) = (a + 1 until b).count { (pcm[it - 1] < 0) != (pcm[it] < 0) }
        val half = pcm.size / 2
        val low = crossings(0, half)
        val high = crossings(half, pcm.size)
        assertTrue("뒤 음이 더 높다: $low < $high", high > low)
    }

    @Test
    fun noBundledAudioAssetsOrRawResources() {
        assertFalse(File("src/main/res/raw").exists())
        // assets에는 오프라인 시험 화면 페이지 하나만 있다(시험 화면 2판). 소리 파일은 없다
        assertEquals(listOf("offline-exam.html"), File("src/main/assets").list()?.sorted() ?: emptyList<String>())
    }

    @Test
    fun manifestDeclaresTtsQueryForAndroid11() {
        val m = File("src/main/AndroidManifest.xml").readText()
        assertTrue(m.contains("<queries>") && m.contains("android.intent.action.TTS_SERVICE"))
    }

    // ---- 다리와 이어 붙이기 ----

    @Test
    fun bridgeSpeakRunsThroughNativeSpeechAndEventsReachTakeEvents() {
        val t = SpeechRig.create()
        lateinit var core: BridgeCore
        val rigSpeech = NativeSpeech(
            t.engine, t.tone, t.focus, t.clock,
            { id, state -> core.onSpeechEvent(id, state) },
            BoardLog { t.logs.add(it) },
        )
        core = BridgeCore(
            FakePollerPort(), DisplayGate { _, _ -> }, rigSpeech, FakeHost(),
            { AppInfo() }, { ScreenSettings(2, 5, 0) }, BoardLog { t.logs.add(it) },
        )
        val bridge = BoardBridge(core)
        bridge.speak(CALL_HEX, SENTENCE, 2)
        t.clock.advance(t.toneWait)
        assertEquals(2, t.engine.spoken.size)
        t.engine.start(0)
        t.engine.done(0)
        t.engine.done(1)
        val states = JSONArray(bridge.takeEvents()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
            .filter { it.getString("type") == "speech" }
        assertEquals(listOf("start", "done"), states.map { it.getString("state") })
        assertTrue(states.all { it.getString("callId") == CALL_HEX })
        bridge.speak(CALL_HEX, SENTENCE, 1)
        bridge.stopSpeech()
        assertTrue(t.engine.stops >= 1)
    }

    @Test
    fun toneSpeechAndFocusUseTheMediaStream() {
        // 칠판의 음량 단추·빠른 설정 막대는 미디어 음량을 움직인다. 알림 용도로 내면 알림 음량이 0인 칠판에서 들리지 않는다(2026-12-24 현장).
        val text = File("src/main/kotlin/kr/chilpari/board/speech/AndroidSpeech.kt").readText()
        assertTrue(text.contains("AudioAttributes.USAGE_MEDIA"))
        assertFalse(text.contains("AudioAttributes.USAGE_NOTIFICATION"))
        assertFalse(text.contains("AudioAttributes.USAGE_ALARM"))
        assertEquals("알림음·문장·포커스 세 곳이 같은 속성 함수를 쓴다", 3, Regex("""mediaAttributes\(AudioAttributes\.CONTENT_TYPE_""").findAll(text).count())
        assertTrue(text.contains("AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK"))
    }

    private companion object {
        const val CALL_HEX = "0000000000000000000000000000abcd"
    }
}
