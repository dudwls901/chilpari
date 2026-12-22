package kr.chilpari.board.pairing

/**
 * 학년·반 단추 목록(spec-board-pairing 3-1). 학교 서버 `pairClasses`가 준 번호 쌍이 있으면 그 학년·반만,
 * 비었거나 받지 못했으면 숫자 단추(학년 1~6, 반 1~20)를 쓴다.
 */
data class ClassChoices(
    /** 학년 → 그 학년의 반(오름차순). 학년도 오름차순. */
    val byGrade: Map<Int, List<Int>>,
    /** 서버 목록이 아닌 숫자 단추인가. */
    val fallback: Boolean,
) {
    val grades: List<Int> get() = byGrade.keys.sorted()

    fun classesOf(grade: Int): List<Int> = byGrade[grade] ?: emptyList()

    companion object {
        const val FALLBACK_GRADES = 6
        const val FALLBACK_CLASSES = 20
        const val MAX_GRADE = 6
        const val MAX_CLASS = 99

        val FALLBACK: ClassChoices = ClassChoices(
            (1..FALLBACK_GRADES).associateWith { (1..FALLBACK_CLASSES).toList() },
            fallback = true,
        )

        /** 서버가 준 쌍에서 목록을 만든다. 범위(학년 1~6, 반 1~99) 밖 값과 겹친 값은 버린다. 남는 것이 없으면 숫자 단추. */
        fun from(pairs: List<Pair<Int, Int>>?): ClassChoices {
            if (pairs.isNullOrEmpty()) return FALLBACK
            val map = sortedMapOf<Int, MutableSet<Int>>()
            for ((g, c) in pairs) {
                if (g !in 1..MAX_GRADE || c !in 1..MAX_CLASS) continue
                map.getOrPut(g) { sortedSetOf() }.add(c)
            }
            if (map.isEmpty()) return FALLBACK
            return ClassChoices(map.mapValues { it.value.toList() }, fallback = false)
        }
    }
}
