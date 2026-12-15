package kr.chilpari.board.experiment

/**
 * 결과 표에 쓰는 기기 별칭('A11 보드', 'A13 보드'). 기기 모델명·일련번호·네트워크 이름은 표에 쓰지 않는 원칙이라
 * 별칭은 안드로이드 버전 번호에서만 만들거나 이 모양을 통과한 글자만 받는다.
 */
class BoardAlias private constructor(val value: String) {
    override fun equals(other: Any?) = other is BoardAlias && other.value == value

    override fun hashCode() = value.hashCode()

    override fun toString() = "BoardAlias($value)"

    companion object {
        private val SHAPE = Regex("A[0-9]{1,2} 보드")
        private val BY_SDK = mapOf(30 to 11, 31 to 12, 32 to 12, 33 to 13, 34 to 14, 35 to 15, 36 to 16)

        /** 'A<숫자> 보드' 모양만. 그 밖의 글(모델명, 이름, 주소)은 null. */
        fun of(s: String): BoardAlias? = if (SHAPE.matches(s)) BoardAlias(s) else null

        /** SDK 번호(30=Android 11, 33=Android 13)로 만든다. 모르는 번호는 null. */
        fun forSdk(sdkInt: Int): BoardAlias? = BY_SDK[sdkInt]?.let { BoardAlias("A$it 보드") }
    }
}
