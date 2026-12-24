package kr.chilpari.board.ui

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView

/**
 * 글자가 잘리지 않는 네이티브 화면용 작은 View 모음(계산은 [FitMath]).
 *
 * - [WrapRow]: 단추를 옆으로 놓다가 자리가 모자라면 다음 줄로 넘긴다. 자식은 남은 폭 안에서 재므로 긴 글자는 단추 안에서 줄을 바꾼다.
 * - [FitButton]·[FitTextView]: 한 줄로 크게 보여야 하는 글자(학년·반 단추, 확인 숫자, `1학년 1반`). 칸에 안 들어가면 글자를 줄인다.
 * - [LayoutAudit]: 디버그 빌드에서 화면을 그린 뒤 잘린 글자가 있는지 로그(`chilpari-layout`)로 남긴다. 에뮬레이터 해상도별 점검이 읽는다.
 */
class WrapRow(context: Context, private val hGap: Int, private val vGap: Int) : ViewGroup(context) {
    private var flow: FitMath.Flow? = null

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val mode = MeasureSpec.getMode(widthMeasureSpec)
        val size = MeasureSpec.getSize(widthMeasureSpec)
        val avail = (if (mode == MeasureSpec.UNSPECIFIED) Int.MAX_VALUE / 2 else size) - paddingLeft - paddingRight
        val shown = (0 until childCount).map { getChildAt(it) }.filter { it.visibility != View.GONE }
        val sizes = shown.map { c ->
            val lp = c.layoutParams
            val ws = if (lp.width >= 0) MeasureSpec.makeMeasureSpec(minOf(lp.width, avail), MeasureSpec.EXACTLY) else MeasureSpec.makeMeasureSpec(avail.coerceAtLeast(0), MeasureSpec.AT_MOST)
            val hs = if (lp.height >= 0) MeasureSpec.makeMeasureSpec(lp.height, MeasureSpec.EXACTLY) else MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            c.measure(ws, hs)
            c.measuredWidth to c.measuredHeight
        }
        val f = FitMath.flow(sizes, avail, hGap, vGap)
        flow = f
        val w = if (mode == MeasureSpec.EXACTLY) size else minOf(f.width + paddingLeft + paddingRight, if (mode == MeasureSpec.AT_MOST) size else Int.MAX_VALUE)
        setMeasuredDimension(w, resolveSize(f.height + paddingTop + paddingBottom, heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val f = flow ?: return
        var i = 0
        for (k in 0 until childCount) {
            val c = getChildAt(k)
            if (c.visibility == View.GONE) continue
            val p = f.places.getOrNull(i++) ?: break
            val x = paddingLeft + p.x
            val y = paddingTop + p.y
            c.layout(x, y, x + c.measuredWidth, y + c.measuredHeight)
        }
    }

    override fun generateDefaultLayoutParams(): LayoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
}

/** 한 줄 글자를 칸 폭에 맞춰 줄이는 공통 부분. [baseSizePx]가 원래 크기이고, 칸이 넓어지면 다시 그 크기로 돌아간다. */
private class SingleLineFit(private val view: TextView, private val minSp: Float) {
    var baseSizePx = view.textSize

    fun beforeMeasure(widthMeasureSpec: Int) {
        if (View.MeasureSpec.getMode(widthMeasureSpec) == View.MeasureSpec.UNSPECIFIED) return
        val avail = (View.MeasureSpec.getSize(widthMeasureSpec) - view.compoundPaddingLeft - view.compoundPaddingRight).toFloat()
        val text = view.text?.toString() ?: return
        val minPx = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, minSp, view.resources.displayMetrics).coerceAtMost(baseSizePx)
        val paint = android.text.TextPaint(view.paint)
        val target = FitMath.largestFitting(baseSizePx, minPx, avail) { s ->
            paint.textSize = s
            paint.measureText(text)
        }
        if (kotlin.math.abs(view.textSize - target) > 0.5f) view.setTextSize(TypedValue.COMPLEX_UNIT_PX, target)
    }
}

@SuppressLint("AppCompatCustomView")
class FitButton(context: Context, minSp: Float = 16f) : Button(context) {
    private val fit = SingleLineFit(this, minSp)

    init {
        isSingleLine = true
        ellipsize = null
    }

    /** 원래 글자 크기(sp). 칸이 좁으면 이보다 작게 그린다. */
    fun setBaseTextSize(sp: Float) {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        fit.baseSizePx = textSize
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        fit.beforeMeasure(widthMeasureSpec)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}

@SuppressLint("AppCompatCustomView")
open class FitTextView(context: Context, minSp: Float = 16f) : TextView(context) {
    private val fit = SingleLineFit(this, minSp)

    init {
        isSingleLine = true
        ellipsize = null
    }

    fun setBaseTextSize(sp: Float) {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        fit.baseSizePx = textSize
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        fit.beforeMeasure(widthMeasureSpec)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}

/** 화면을 그린 뒤 잘린 글자가 있는지 센다(디버그 빌드에서만 부른다). 글자 내용은 로그에 남기지 않는다. */
object LayoutAudit {
    const val TAG = "chilpari-layout"
    private val last = HashMap<String, String>()

    fun run(screen: String, root: View) {
        val bad = ArrayList<String>()
        walk(root) { tv ->
            if (tv is EditText || !tv.isShown || tv.width <= 0) return@walk
            val layout = tv.layout ?: return@walk
            val availW = tv.width - tv.compoundPaddingLeft - tv.compoundPaddingRight
            val availH = tv.height - tv.compoundPaddingTop - tv.compoundPaddingBottom
            val widths = (0 until layout.lineCount).map { layout.getLineMax(it) } // 줄 끝 공백은 빼고 잰다
            val ellipsized = (0 until layout.lineCount).any { layout.getEllipsisCount(it) > 0 } || tv.ellipsize == TextUtils.TruncateAt.END && tv.lineCount > tv.maxLines
            if (FitMath.clipped(widths, availW, layout.height, availH, ellipsized)) {
                val loc = IntArray(2).also { tv.getLocationOnScreen(it) }
                bad.add("${tv.javaClass.simpleName}@${loc[0]},${loc[1]} w=$availW need=${widths.maxOrNull()?.toInt()} h=$availH needH=${layout.height}")
            }
        }
        val line = "screen=$screen clipped=${bad.size}" + if (bad.isEmpty()) "" else " " + bad.joinToString("; ")
        synchronized(last) {
            if (last[screen] == line) return // 같은 결과는 한 번만
            last[screen] = line
        }
        Log.i(TAG, line)
    }

    private fun walk(v: View, each: (TextView) -> Unit) {
        if (v is TextView) each(v)
        if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i), each)
    }
}
