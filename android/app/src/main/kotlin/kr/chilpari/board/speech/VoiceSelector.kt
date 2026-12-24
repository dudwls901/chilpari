package kr.chilpari.board.speech

/**
 * 엔진이 알려 준 음성 한 개의 요약. Android `Voice`에서 값만 옮겨 담는다(JVM에서 시험하려고 분리).
 * [language]는 `Locale.getLanguage()`(예: "ko"), [country]는 `Locale.getCountry()`(예: "KR", 없으면 빈 문자열).
 */
data class VoiceInfo(
    val name: String,
    val language: String,
    val country: String,
    val networkRequired: Boolean,
    /** `Voice.getFeatures()`에 "notInstalled"가 있으면 false. 설치되지 않은 음성은 받아야 하므로 쓰지 않는다. */
    val installed: Boolean = true,
)

/**
 * 읽을 음성을 고르는 규칙(웹 보드 `core/tts-text.js`의 `pickKoreanVoice`와 같은 규칙, 절대 규칙 2).
 * 한국어이고 네트워크가 필요 없고 설치된 음성만 쓴다. 네트워크 음성은 한국어여도 고르지 않는다(문장이 밖으로 나가므로).
 * 조건에 맞는 것이 여럿이면 `ko-KR`을 먼저, 그다음 목록 순서의 첫 번째. 없으면 null.
 */
object VoiceSelector {
    fun pick(voices: List<VoiceInfo>): VoiceInfo? {
        val usable = voices.filter { it.language.equals("ko", ignoreCase = true) && !it.networkRequired && it.installed }
        return usable.firstOrNull { it.country.equals("KR", ignoreCase = true) } ?: usable.firstOrNull()
    }
}
