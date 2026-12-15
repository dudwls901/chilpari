package kr.chilpari.board.voicecheck

import kr.chilpari.board.logic.ContractFixtures
import kr.chilpari.board.logic.MiniJson

/** JS(`core/tts-text.js`)가 만든 시험 문장 픽스처(`resources/voicecheck/`). 이름은 모두 가명이다. */
object SentenceFixture {
    @Suppress("UNCHECKED_CAST")
    fun cases(): List<Map<String, Any?>> {
        val stream = checkNotNull(SentenceFixture::class.java.classLoader!!.getResourceAsStream("voicecheck/voice-check-sentences.json")) {
            "픽스처 파일이 없습니다"
        }
        val fx = MiniJson.parse(stream.use { it.readBytes().toString(Charsets.UTF_8) }) as Map<String, Any?>
        return ContractFixtures.cases(fx, "cases")
    }
}
