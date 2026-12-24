package kr.chilpari.board.debug

import android.speech.tts.SynthesisCallback
import android.speech.tts.SynthesisRequest
import android.speech.tts.TextToSpeech
import android.speech.tts.TextToSpeechService
import android.speech.tts.Voice
import android.util.Log
import java.util.Locale

/**
 * 시험용 가짜 TTS 엔진(이슈 #69, debug 빌드에만 있다). 기기 시나리오 ⑨(소리 이중 발생 없음)가 "엔진이 문장을 몇 번 받았나"를
 * 세려고 쓴다. 에뮬레이터에는 설치된 한국어 오프라인 음성이 없어서, 이 엔진을 기본 엔진으로 정하면(adb) 앱이 한국어
 * 기기 음성이 있는 것으로 보고 평소 경로로 문장을 넘긴다.
 *
 *     adb shell settings put secure tts_default_synth kr.chilpari.board
 *
 * 문장은 받는 즉시 길이만 세고 버린다(로그·저장에 문장을 쓰지 않는다. 절대 규칙 2). 소리는 조용한 PCM이다.
 * 이 클래스는 release 소스 집합에 없고 main 매니페스트에도 선언이 없다([FakeTtsReachabilityTest]).
 */
class FakeTtsService : TextToSpeechService() {
    override fun onIsLanguageAvailable(lang: String?, country: String?, variant: String?): Int =
        if (FakeTts.supports(lang)) TextToSpeech.LANG_COUNTRY_AVAILABLE else TextToSpeech.LANG_NOT_SUPPORTED

    override fun onGetLanguage(): Array<String> = arrayOf("kor", "KOR", "")

    override fun onLoadLanguage(lang: String?, country: String?, variant: String?): Int = onIsLanguageAvailable(lang, country, variant)

    override fun onStop() = Unit

    override fun onGetVoices(): List<Voice> =
        listOf(Voice(FakeTts.VOICE_NAME, Locale("ko", "KR"), Voice.QUALITY_NORMAL, Voice.LATENCY_NORMAL, false, emptySet()))

    override fun onIsValidVoiceName(name: String?): Int = if (name == FakeTts.VOICE_NAME) TextToSpeech.SUCCESS else TextToSpeech.ERROR

    override fun onLoadVoice(name: String?): Int = onIsValidVoiceName(name)

    override fun onGetDefaultVoiceNameFor(lang: String?, country: String?, variant: String?): String = FakeTts.VOICE_NAME

    override fun onSynthesizeText(request: SynthesisRequest, callback: SynthesisCallback) {
        Log.i(FakeTts.TAG, FakeTts.counter.record(request.charSequenceText?.length ?: 0))
        callback.start(FakeTts.SAMPLE_RATE, android.media.AudioFormat.ENCODING_PCM_16BIT, 1)
        val silence = ByteArray(FakeTts.SAMPLE_RATE / 5 * 2) // 0.2초 무음
        callback.audioAvailable(silence, 0, silence.size)
        callback.done()
    }
}

/** 가짜 엔진의 값과 세는 규칙(Android 클래스 없음, JVM 시험). */
object FakeTts {
    const val TAG = "ChilpariFakeTts"
    const val VOICE_NAME = "chilpari-fake-ko-offline"
    const val SAMPLE_RATE = 16000
    val counter = FakeTtsCounter()

    fun supports(lang: String?): Boolean = lang == "kor" || lang == "ko"
}

/** 받은 문장 횟수. 문장 내용은 받지 않고 길이만 받는다. */
class FakeTtsCounter {
    private var n = 0

    /** 한 번 받았다고 세고, logcat에 한 줄로 남길 글자(번호와 길이뿐)를 돌려준다. */
    @Synchronized
    fun record(length: Int): String {
        n += 1
        return "speak n=$n len=$length"
    }

    @Synchronized
    fun count(): Int = n
}
