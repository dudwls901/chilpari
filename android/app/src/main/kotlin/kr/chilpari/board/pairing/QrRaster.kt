package kr.chilpari.board.pairing

import io.nayuki.qrcodegen.QrCode

/**
 * QR 그림의 픽셀(Android 클래스 없음, JVM 시험). spec-board-pairing 10-3:
 * - 오류 정정 M(칠판 유리 반사로 일부가 날아가는 것을 견딘다), 여백 4칸.
 * - 칸 하나를 정수 픽셀로 키운다(보간 없음). 그래서 그림 크기는 [targetPx] 이하에서 (칸 수 + 8)의 배수다.
 */
class QrRaster private constructor(
    /** 여백을 뺀 QR 칸 수(버전 8이면 49). */
    val modules: Int,
    /** 칸 하나의 픽셀 수(1 이상). */
    val modulePx: Int,
    /** 한 변의 픽셀 수 = (modules + 2 x 여백) x modulePx. */
    val sizePx: Int,
    /** 위에서 아래로, 왼쪽에서 오른쪽으로 [sizePx] x [sizePx]개. 검정이면 true. */
    private val dark: BooleanArray,
) {
    fun isDark(x: Int, y: Int): Boolean = dark[y * sizePx + x]

    /** ARGB 픽셀(검정·흰색). Android에서는 이것으로 `Bitmap`을 만든다. */
    fun argb(darkColor: Int = BLACK, lightColor: Int = WHITE): IntArray =
        IntArray(dark.size) { if (dark[it]) darkColor else lightColor }

    companion object {
        const val QUIET_ZONE = 4
        const val BLACK = 0xFF000000.toInt()
        const val WHITE = 0xFFFFFFFF.toInt()

        /** 여백을 포함한 칸 수로 [targetPx]에 들어가는 가장 큰 정수 칸 크기(1 이상). */
        fun modulePxFor(targetPx: Int, totalModules: Int): Int = maxOf(1, targetPx / totalModules)

        /** [text]를 오류 정정 M으로 만들고 [targetPx] 안에 들어가게 그린다. 글이 너무 길면 null. */
        fun render(text: String, targetPx: Int): QrRaster? {
            val qr = try {
                QrCode.encodeText(text, QrCode.Ecc.MEDIUM)
            } catch (e: Exception) {
                return null
            }
            val modules = qr.size
            val total = modules + 2 * QUIET_ZONE
            val unit = modulePxFor(targetPx, total)
            val size = total * unit
            val dark = BooleanArray(size * size)
            for (my in 0 until modules) {
                for (mx in 0 until modules) {
                    if (!qr.getModule(mx, my)) continue
                    val x0 = (mx + QUIET_ZONE) * unit
                    val y0 = (my + QUIET_ZONE) * unit
                    for (y in y0 until y0 + unit) {
                        val row = y * size
                        for (x in x0 until x0 + unit) dark[row + x] = true
                    }
                }
            }
            return QrRaster(modules, unit, size, dark)
        }
    }
}
