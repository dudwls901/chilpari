package kr.chilpari.board.ui

/**
 * 네이티브 화면(칠판 연결·설정·권한 안내)이 화면 크기·밀도·글자 크기 설정과 상관없이 글자를 자르지 않게 하는 순수 계산.
 * Android 클래스가 없어 JVM에서 표로 시험한다(`FitMathTest`). View 쪽 글루는 `FitViews.kt`.
 *
 * 2026-12-24 실제 칠판(4K 가로, Android 13)에서 학년 단추가 `1학ㄴ`처럼 잘렸다. 단추 폭을 220dp로 묶고 글자를 한 줄로 고정한 채
 * 글자 크기만 화면에 맞춰 키웠기 때문이다(글자 크기 설정이 크면 더 심하다). 이제 폭은 글자에 맞춰 정하고, 그래도 넘치면 글자를 줄인다.
 */
object FitMath {
    data class Place(val x: Int, val y: Int)

    data class Flow(val places: List<Place>, val width: Int, val height: Int)

    /**
     * 흐름 배치: 왼쪽부터 놓다가 [avail]을 넘으면 다음 줄로. 자식 크기는 (폭, 높이). 한 줄에 높이가 다른 자식이 있으면 그 줄의 가장 높은 것만큼 내려간다.
     * 자식 폭이 [avail]보다 크면 그 자식 혼자 한 줄을 쓴다(자식은 이미 AT_MOST avail로 재 두므로 보통은 없다).
     */
    fun flow(sizes: List<Pair<Int, Int>>, avail: Int, hGap: Int, vGap: Int): Flow {
        val places = ArrayList<Place>(sizes.size)
        var x = 0
        var y = 0
        var lineH = 0
        var maxW = 0
        for ((w, h) in sizes) {
            if (x > 0 && x + w > avail) {
                y += lineH + vGap
                x = 0
                lineH = 0
            }
            places.add(Place(x, y))
            maxW = maxOf(maxW, x + w)
            x += w + hGap
            lineH = maxOf(lineH, h)
        }
        return Flow(places, maxW, if (sizes.isEmpty()) 0 else y + lineH)
    }

    /**
     * 같은 폭 칸으로 된 격자(학년·반 단추)의 열 수와 칸 폭(px).
     * 칸은 [needed](가장 긴 글자 + 안쪽 여백)와 [minCell] 중 큰 값 이상이다(글자가 칸에 들어가는 것이 먼저). 그 폭으로 열 수를 정하고,
     * 자리가 남으면 [maxCell]까지 넓힌다. [avail]보다 넓은 칸은 없다(한 열, 글자는 줄인다). 열은 [count]보다 많지 않다.
     */
    fun grid(avail: Int, gap: Int, minCell: Int, maxCell: Int, needed: Int, count: Int): Pair<Int, Int> {
        if (avail <= 0) return 1 to 0
        val base = maxOf(minCell, needed).coerceAtMost(avail)
        val cols = ((avail + gap) / (base + gap)).coerceIn(1, maxOf(1, count))
        val wide = (avail - gap * (cols - 1)) / cols
        return cols to maxOf(base, minOf(maxCell, wide))
    }

    /**
     * 한 줄 글자가 [availPx]에 들어가는 가장 큰 글자 크기(px). [startPx]에서 [minPx]까지 줄여 본다. [measure]는 글자 크기 → 글자 폭.
     * 이미 들어가면 [startPx] 그대로, 최소로도 안 들어가면 [minPx].
     */
    fun largestFitting(startPx: Float, minPx: Float, availPx: Float, measure: (Float) -> Float): Float {
        if (availPx <= 0f || measure(startPx) <= availPx) return startPx
        var lo = minPx
        var hi = startPx
        if (measure(lo) > availPx) return minPx
        repeat(12) {
            val mid = (lo + hi) / 2f
            if (measure(mid) <= availPx) lo = mid else hi = mid
        }
        return lo
    }

    /**
     * 글자가 잘렸는가(디버그 빌드의 배치 점검이 쓴다). [lineWidths]는 줄마다 그린 폭, [availW]·[availH]는 안쪽 여백을 뺀 칸,
     * [textH]는 글자 전체 높이, [ellipsized]는 말줄임이 생겼는지. 1px까지는 반올림으로 본다.
     */
    fun clipped(lineWidths: List<Float>, availW: Int, textH: Int, availH: Int, ellipsized: Boolean): Boolean =
        ellipsized || lineWidths.any { it > availW + 1 } || textH > availH + 1
}
