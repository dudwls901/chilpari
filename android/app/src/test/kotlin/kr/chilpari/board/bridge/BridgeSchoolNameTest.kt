package kr.chilpari.board.bridge

import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** getSettings의 schoolName(머리줄 표시용 학교 이름): 다듬은 글자만, 없으면 싣지 않는다. 토큰·주소는 늘 없다. */
class BridgeSchoolNameTest {
    /** 표: 저장된 학교 이름 → 화면에 가는 값(null이면 항목 없음). */
    @Test
    fun schoolNameTable() {
        val long = "가".repeat(25)
        for ((raw, expect) in listOf(
            "가명초등학교" to "가명초등학교",
            "  가명중학교  " to "가명중학교",
            "가명\n고등\t학교" to "가명 고등 학교",
            "가명\u0000\u0007초" to "가명초",
            "가명\u200B초" to "가명초",
            long to "가".repeat(20),
            "" to null,
            "   " to null,
            "\n\u0001" to null,
        )) {
            val t = BridgeRig(screen = ScreenSettings(1, 1, 0, raw))
            val o = JSONObject(t.bridge.getSettings()!!)
            if (expect == null) assertFalse(raw, o.has("schoolName")) else assertEquals(raw, expect, o.getString("schoolName"))
            assertEquals(raw, 1L, o.getLong("grade"))
        }
    }

    @Test
    fun cutNeverSplitsASurrogatePair() {
        val name = "가".repeat(19) + "\uD83C\uDFEB" // 20번째 글자에서 이모지가 반으로 잘리면 앞쪽 반을 버린다
        assertEquals("가".repeat(19), BridgeCore.plainSchoolName(name))
    }

    @Test
    fun schoolNameNeverCarriesMoreThanThePlainName() {
        val t = BridgeRig(screen = ScreenSettings(2, 5, 7, "가명초등학교"))
        val o = JSONObject(t.bridge.getSettings()!!)
        assertEquals(setOf("grade", "class", "shownSeq", "schoolName"), o.keys().asSequence().toSet())
    }
}
