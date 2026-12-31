package kr.chilpari.board.ui

import android.content.Context
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kr.chilpari.board.R
import kr.chilpari.board.host.WebViewText

/**
 * 보드 화면이 뜨지 않았을 때(PageWatch가 STUCK) 앱 화면 전체를 덮는 네이티브 안내(2026-12-31 현장: 남색 빈 화면).
 * 빈 화면 대신 무엇이 일어났는지, 이 기기의 WebView 버전, 이 칠판의 학년·반과 [다시 시도]·[연결 설정]을 보인다.
 * 토큰·주소·학생 정보는 보이지 않는다.
 */
class PageStuckPanel(
    context: Context,
    private val onRetry: () -> Unit,
    private val onSettings: () -> Unit,
) : FrameLayout(context) {
    private val classLine: TextView
    private val webViewLine: TextView

    init {
        visibility = View.GONE
        setBackgroundColor(context.getColor(R.color.cp_base))
        isClickable = true // 아래 WebView로 누름이 새지 않게
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(32), dp(40), dp(32), dp(40))
        }
        column.addView(text(R.string.page_stuck_title, 34f, bold = true).apply { setTextColor(context.getColor(R.color.cp_bad)) })
        column.addView(text(R.string.page_stuck_body, 22f).apply { setPadding(0, dp(16), 0, 0) })
        classLine = text(0, 24f, bold = true).apply { setPadding(0, dp(24), 0, 0) }
        column.addView(classLine)
        webViewLine = text(0, 20f).apply { setPadding(0, dp(8), 0, 0); setTextColor(context.getColor(R.color.cp_ink2)) }
        column.addView(webViewLine)
        val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        row.addView(button(R.string.page_stuck_retry, primary = true, onRetry))
        row.addView(button(R.string.page_stuck_settings, primary = false, onSettings), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = dp(20) })
        column.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(32) })
        val scroll = ScrollView(context).apply { isFillViewport = true }
        scroll.addView(column, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        addView(scroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    /** 보인다. grade·klass는 저장된 연결 설정(없으면 null), webViewPackage·webViewVersion은 이 기기의 WebView. */
    fun show(grade: Long?, klass: Long?, webViewPackage: String?, webViewVersion: String?) {
        classLine.text = if (grade != null && klass != null) context.getString(R.string.page_stuck_class, grade.toInt(), klass.toInt()) else ""
        classLine.visibility = if (classLine.text.isEmpty()) View.GONE else View.VISIBLE
        val wv = WebViewText.format(webViewPackage, webViewVersion)
        webViewLine.text = if (wv != null) context.getString(R.string.page_stuck_webview, wv) else context.getString(R.string.page_stuck_webview_unknown)
        visibility = View.VISIBLE
    }

    fun hide() {
        visibility = View.GONE
    }

    private fun text(res: Int, sp: Float, bold: Boolean = false) = TextView(context).apply {
        if (res != 0) setText(res)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(context.getColor(R.color.cp_ink))
        gravity = Gravity.CENTER
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun button(res: Int, primary: Boolean, onClick: () -> Unit) = Button(context).apply {
        setText(res)
        isAllCaps = false
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
        setTypeface(typeface, Typeface.BOLD)
        setPadding(dp(36), dp(16), dp(36), dp(16))
        if (primary) {
            setBackgroundResource(R.drawable.bg_btn_primary)
            setTextColor(context.getColor(R.color.cp_acc_ink))
        } else {
            setBackgroundResource(R.drawable.bg_btn_secondary)
            setTextColor(context.getColor(R.color.cp_ink))
        }
        setOnClickListener { onClick() }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

}
