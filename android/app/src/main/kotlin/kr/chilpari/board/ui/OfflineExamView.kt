package kr.chilpari.board.ui

import android.annotation.SuppressLint
import android.content.Context
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import kr.chilpari.board.R
import kr.chilpari.board.host.OfflineExamPage
import java.io.ByteArrayInputStream

/**
 * 오프라인 시험 화면(시험 화면 2판, docs/design-board-pages.md 7-5). 학교 서버 화면이 뜨지 않을 때(PageWatch STUCK)
 * 저장해 둔 시험 화면 스냅숏이 오늘 쓸 만하면 [PageStuckPanel] 대신 이것을 덮는다.
 * WebView는 APK 안 페이지만 그린다: 다리 없음, 파일·콘텐츠 접근 없음, 저장소 없음, 모든 이동·요청을 막는다.
 * 오른쪽 아래 작은 [다시 연결]·[연결 설정]만 둔다(시험 화면을 가리지 않게). 학교 서버 화면이 다시 뜨면 앱 화면이 걷는다.
 */
class OfflineExamView(
    context: Context,
    private val onRetry: () -> Unit,
    private val onSettings: () -> Unit,
) : FrameLayout(context) {
    private var web: WebView? = null

    init {
        visibility = View.GONE
        setBackgroundColor(context.getColor(R.color.cp_base))
        isClickable = true // 아래 WebView로 누름이 새지 않게
    }

    /** [html]은 [OfflineExamPage.html]로 스냅숏을 끼운 페이지. */
    fun show(html: String) {
        val wv = web ?: createWebView().also {
            web = it
            addView(it, 0, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(buttons(), LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
                rightMargin = dp(16)
                bottomMargin = dp(12)
            })
        }
        wv.loadDataWithBaseURL(OfflineExamPage.BASE_URL, html, "text/html", "utf-8", null)
        visibility = View.VISIBLE
    }

    /** 걷는다. 이름이 든 페이지를 메모리에 오래 두지 않게 WebView도 비운다. */
    fun hide() {
        if (visibility == View.GONE && web == null) return
        visibility = View.GONE
        web?.let {
            removeAllViews()
            it.destroy()
        }
        web = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val wv = WebView(context)
        val s = wv.settings
        s.javaScriptEnabled = true // 시계·시간표가 시각에 따라 바뀐다
        s.domStorageEnabled = false
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.blockNetworkLoads = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.setSupportMultipleWindows(false)
        s.javaScriptCanOpenWindowsAutomatically = false
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            // 페이지 자체(about:blank 기준의 data)만 그리고, 그 밖의 요청은 모두 막는다
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val scheme = request.url.scheme ?: ""
                if (scheme == "about" || scheme == "data") return null
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
        }
        return wv
    }

    private fun buttons(): View {
        val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL; alpha = 0.6f }
        row.addView(button(R.string.offline_exam_retry, onRetry))
        row.addView(button(R.string.offline_exam_settings, onSettings), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = dp(8) })
        return row
    }

    private fun button(res: Int, onClick: () -> Unit) = Button(context).apply {
        setText(res)
        isAllCaps = false
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        minHeight = 0
        minimumHeight = 0
        setPadding(dp(16), dp(6), dp(16), dp(6))
        setBackgroundResource(R.drawable.bg_btn_secondary)
        setTextColor(context.getColor(R.color.cp_ink))
        setOnClickListener { onClick() }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
