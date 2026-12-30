package kr.chilpari.board.ui

import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets

/** 네 변의 크기(px). */
data class Sides(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    companion object {
        val ZERO = Sides(0, 0, 0, 0)
    }
}

/**
 * 설정류 화면(연결 설정·칠판 QR 연결·권한 차례 화면)이 상태 표시줄·내비게이션 막대·카메라 구멍·키보드 밑으로 들어가지 않게
 * 비켜 둘 크기를 정한다(Android 클래스 없음).
 *
 * - targetSdk 35 앱은 Android 15(API 35)부터 화면 끝까지 그려진다(edge-to-edge 강제). 그래서 그 기기에서만 막대만큼 비킨다.
 * - 그 전 기기(보드 Android 11·13)는 시스템이 막대를 피해 창을 잡아 주고 키보드는 `adjustResize`가 맡으므로 0이다(지금 모습 그대로).
 * - 변마다 시스템 막대·카메라 구멍·(입력칸이 있는 화면이면) 키보드 중 큰 값을 쓴다. 키보드 높이는 아래 막대를 포함해 재므로 더하지 않는다.
 * - 보드 화면(MainActivity, `Theme.Chilpari.Board`)은 일부러 전체 화면이라 쓰지 않는다.
 */
object SystemBarInsets {
    /** 화면 끝까지 그리기가 강제되는 첫 API(Android 15). */
    const val EDGE_TO_EDGE_SDK = 35

    fun needed(sdk: Int): Boolean = sdk >= EDGE_TO_EDGE_SDK

    fun margins(sdk: Int, bars: Sides, cutout: Sides, ime: Sides?): Sides {
        if (!needed(sdk)) return Sides.ZERO
        return Sides(
            left = maxOf(bars.left, cutout.left),
            top = maxOf(bars.top, cutout.top),
            right = maxOf(bars.right, cutout.right),
            bottom = maxOf(bars.bottom, cutout.bottom, ime?.bottom ?: 0),
        )
    }

    /**
     * [root](setContentView에 넣은 맨 바깥 View)를 막대만큼 안쪽으로 줄인다. 여백(margin)으로 줄이므로 막대 자리에는 창 바탕색이 보이고,
     * 키보드가 뜨면 화면 높이가 줄어 스크롤 칸이 포커스된 입력칸을 예전 `adjustResize`처럼 보이는 곳으로 올린다.
     * [ime]는 입력칸이 있는 화면에서만 참으로 둔다.
     */
    fun apply(root: View, ime: Boolean) {
        val sdk = Build.VERSION.SDK_INT
        if (!needed(sdk)) return
        root.setOnApplyWindowInsetsListener { v, insets ->
            val m = margins(
                sdk,
                sides(insets.getInsets(WindowInsets.Type.systemBars())),
                sides(insets.getInsets(WindowInsets.Type.displayCutout())),
                if (ime) sides(insets.getInsets(WindowInsets.Type.ime())) else null,
            )
            val lp = v.layoutParams as? ViewGroup.MarginLayoutParams
            if (lp != null && (lp.leftMargin != m.left || lp.topMargin != m.top || lp.rightMargin != m.right || lp.bottomMargin != m.bottom)) {
                lp.setMargins(m.left, m.top, m.right, m.bottom)
                v.layoutParams = lp
            }
            WindowInsets.CONSUMED
        }
        if (root.isAttachedToWindow) root.requestApplyInsets()
    }

    private fun sides(i: android.graphics.Insets): Sides = Sides(i.left, i.top, i.right, i.bottom)
}
