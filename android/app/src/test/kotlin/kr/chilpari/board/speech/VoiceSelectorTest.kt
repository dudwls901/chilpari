package kr.chilpari.board.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 음성 선택 표(절대 규칙 2): 한국어이고 네트워크가 필요 없고 설치된 음성만. */
class VoiceSelectorTest {
    private class Row(val name: String, val voices: List<VoiceInfo>, val expected: String?)

    private val rows = listOf(
        Row("한국어 로컬", listOf(KO_LOCAL), "ko-kr-local"),
        Row("한국어 네트워크만", listOf(KO_NET), null),
        Row("영어만", listOf(EN_LOCAL), null),
        Row("음성 없음", emptyList(), null),
        Row("영어 + 한국어 네트워크", listOf(EN_LOCAL, KO_NET), null),
        Row("한국어 네트워크 + 한국어 로컬은 로컬", listOf(KO_NET, KO_LOCAL), "ko-kr-local"),
        Row("한국어 로컬이 영어 뒤에 있어도 고른다", listOf(EN_LOCAL, KO_LOCAL), "ko-kr-local"),
        Row("설치 안 된 한국어 음성은 제외", listOf(VoiceInfo("ko-missing", "ko", "KR", false, installed = false)), null),
        Row("설치 안 된 것 + 설치된 것", listOf(VoiceInfo("ko-missing", "ko", "KR", false, installed = false), KO_LOCAL), "ko-kr-local"),
        Row("나라 없는 ko도 한국어", listOf(VoiceInfo("ko-plain", "ko", "", false)), "ko-plain"),
        Row("ko-KR이 먼저", listOf(VoiceInfo("ko-plain", "ko", "", false), KO_LOCAL), "ko-kr-local"),
        Row("언어 대소문자", listOf(VoiceInfo("ko-upper", "KO", "kr", false)), "ko-upper"),
        Row("언어가 k로 시작해도 ko가 아니면 제외", listOf(VoiceInfo("kok", "kok", "IN", false)), null),
        Row("일본어 로컬은 제외", listOf(VoiceInfo("ja", "ja", "JP", false)), null),
    )

    @Test
    fun selectionTable() {
        for (r in rows) assertEquals(r.name, r.expected, VoiceSelector.pick(r.voices)?.name)
    }

    @Test
    fun networkVoiceIsNeverPickedEvenIfItIsTheOnlyKorean() {
        assertNull(VoiceSelector.pick(listOf(KO_NET, EN_LOCAL)))
    }
}
