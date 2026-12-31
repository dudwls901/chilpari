package kr.chilpari.board.host

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import kr.chilpari.board.bridge.BoardBridge
import kr.chilpari.board.net.BoardLog

/**
 * [WindowPort]의 Android 구현(얇은 글루). 결정은 [HostController]에 있고 JVM 시험이 있다. 기기에서 확인할 것은
 * PR 본문 '직접 확인할 것'에 있다. 모든 함수는 메인 스레드에서 부른다.
 *
 * - WebView는 [boardUrl](연결 코드 서버 주소 + `?page=board`)만 연다. 다른 주소는 [NavigationPolicy]로 막는다.
 *   하위 자원으로는 화면 코드 공개 페이지([screenPageUrl], [ScreenResourcePolicy])도 받는다(페이지 이동은 막는다).
 * - 열린 JavaScript 다리는 [bridge] 하나(이름 [BoardBridge.NAME])뿐이다. 파일·콘텐츠 접근은 끈다.
 */
class OverlayWebViewHost(
    private val context: Context,
    private val bridge: BoardBridge,
    private val boardUrl: String,
    allowLocalCleartext: Boolean,
    private val scheduler: Scheduler,
    private val log: BoardLog,
    /** debug 빌드만 true: WebView 원격 점검을 켠다(기기 시나리오가 화면의 글자를 읽는 길, #69). release는 늘 false. */
    private val webDebugging: Boolean = false,
    /** 화면 코드 공개 페이지 주소(BuildConfig.SCREEN_PAGE_URL). 비어 있으면 학교 서버 계열만 허용한다. */
    screenPageUrl: String = "",
) : WindowPort {
    private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val gate = RequestGate(NavigationPolicy(boardUrl, allowLocalCleartext), ScreenResourcePolicy(screenPageUrl))
    private val retry = LoadRetry(scheduler) { webView?.loadUrl(boardUrl) }
    private var webView: WebView? = null

    /**
     * 오버레이 창의 뿌리(틀). WebView는 이 틀 안에 둔다. 창이 1x1이어도 WebView는 화면 크기로 둬서([webViewParams])
     * 페이지가 1px 폭으로 배치되지 않게 한다(2026-12-30 A13 칠판: 1x1에서 처음 그린 페이지가 전체 크기로 키운 뒤에도 크게 확대돼 보였다).
     * 앱 화면으로 옮길 때는 이 틀에서 WebView만 곧바로 뺀다(창을 떼는 일은 늦게 끝날 수 있어 WebView를 창의 뿌리로 쓰지 않는다).
     */
    private var box: FrameLayout? = null

    /** 창 초점이 바뀌면 알려 주는 틀. 창의 뿌리라 시스템이 초점 변화를 곧바로 건넨다(#245). */
    private class FocusBox(context: Context, private val onFocus: (Boolean) -> Unit) : FrameLayout(context) {
        override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
            super.onWindowFocusChanged(hasWindowFocus)
            onFocus(hasWindowFocus)
        }
    }

    private var attached = false

    /** 앱 화면이 앞에 있을 때 WebView를 붙여 둔 그 화면의 틀(없으면 null). 오버레이와 겹치지 않는다. */
    private var hosting: ViewGroup? = null
    private var vsId = 0L

    /** 화면이 정말 떴는지 지켜보는 것([PageWatch]). 서비스가 건다. 없으면 지켜보지 않는다. */
    var pageWatch: PageWatch? = null

    /** 보드 화면이 떴다(`pageReady`). 로드 재시도를 처음으로 되돌린다. 메인 스레드에서 부른다. */
    fun pageLoaded() {
        retry.onLoaded()
        pageWatch?.onReady()
    }

    /** 같은 보드 주소를 다시 읽는다(앱 화면 안내의 [다시 시도]). WebView가 없으면(아무 데도 붙지 않음) 할 일이 없다. */
    fun reloadBoard() {
        val wv = webView ?: return
        retry.onLoaded()
        pageWatch?.restart()
        wv.loadUrl(boardUrl)
    }

    /** 렌더러 종료를 알릴 곳. [HostController.onRendererGone]을 건다. */
    var onRendererGone: () -> Unit = {}

    override fun attach(spec: WindowSpec): Boolean {
        val wv = webView ?: createWebView()
        val b = box ?: FocusBox(context) { onBoxFocus(it) }.also { box = it }
        return try {
            if (wv.parent !== b) {
                unparent(wv) // 앱 화면의 틀에 남아 있으면 먼저 뗀다(부모가 있으면 addView가 실패한다)
                b.addView(wv, webViewParams(spec))
            } else {
                wv.layoutParams = webViewParams(spec)
            }
            if (attached) wm.updateViewLayout(b, params(spec)) else wm.addView(b, params(spec))
            attached = true
            true
        } catch (e: Exception) {
            // 오버레이 권한이 없으면 BadTokenException(스파이크 #84). 호출 내용은 로그에 없다.
            log.log("overlay attach failed kind=${e.javaClass.simpleName}")
            attached = false
            false
        }
    }

    override fun resize(spec: WindowSpec) {
        val wv = webView ?: return
        val b = box ?: return
        if (!attached) return
        try {
            if (wv.parent === b) wv.layoutParams = webViewParams(spec)
            wm.updateViewLayout(b, params(spec))
        } catch (e: Exception) {
            log.log("overlay resize failed kind=${e.javaClass.simpleName}")
        }
    }

    override fun detach() {
        removeWindow()
        val wv = webView ?: return
        unparent(wv)
        retry.onLoaded()
        pageWatch?.stop()
        wv.destroy()
        webView = null
    }

    override fun removeWindow() {
        if (!attached) return
        val b = box ?: return
        focusWaiters.clear()
        webView?.let { if (it.parent === b) b.removeView(it) }
        try { wm.removeViewImmediate(b) } catch (_: Exception) {}
        attached = false
    }

    override fun rebuildWebView() {
        val wasAttached = attached
        val container = hosting
        val old = webView
        if (old != null) {
            removeWindow()
            unparent(old)
            old.destroy()
        }
        webView = null
        // 창은 컨트롤러가 attach로 다시 붙인다(새 WebView를 만들어 같은 주소를 로드). 앱 화면에 있었다면 거기에 다시 붙인다.
        if (wasAttached) attach(WindowSpec.of(WindowSize.SMALL))
        else if (container != null) attachInto(container)
    }

    /** 앱 화면의 [container]에 WebView를 붙인다(이미 다른 틀에 있으면 옮긴다). 오버레이 창에 붙어 있으면 하지 않는다. */
    fun attachInto(container: ViewGroup): Boolean {
        if (attached) return false
        return try {
            val wv = webView ?: createWebView()
            if (wv.parent !== container) {
                unparent(wv)
                container.addView(wv, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            hosting = container
            true
        } catch (e: Exception) {
            log.log("activity attach failed kind=${e.javaClass.simpleName}")
            hosting = null
            false
        }
    }

    /** 앱 화면에서 WebView를 뗀다(WebView는 살려 둔다). */
    fun detachFromContainer() {
        val wv = webView
        val c = hosting
        if (wv != null && c != null && wv.parent === c) c.removeView(wv)
        hosting = null
    }

    /** 앱 화면에 붙은 WebView에 그려짐 확인을 요청한다. 붙어 있지 않으면 부르지 않는다. */
    fun requestVisualStateInContainer(onDrawn: () -> Unit) {
        val wv = webView ?: return
        if (hosting == null || wv.parent !== hosting) return
        val id = ++vsId
        wv.postVisualStateCallback(id, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) = onDrawn()
        })
    }

    /** 어디에 붙어 있든(오버레이 틀, 앱 화면의 틀) 곧바로 뗀다. */
    private fun unparent(wv: WebView) {
        (wv.parent as? ViewGroup)?.removeView(wv)
        hosting = null
    }

    override fun requestVisualState(onDrawn: () -> Unit) {
        val wv = webView ?: return
        if (!attached || wv.parent !== box) return
        val id = ++vsId
        wv.postVisualStateCallback(id, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) = onDrawn()
        })
    }

    /** 초점을 기다리는 확인들. 초점이 오면 모두 부르고 비운다. 창을 떼면 버린다(컨트롤러의 시간 초과가 거짓을 준다). */
    private val focusWaiters = mutableListOf<() -> Unit>()

    override fun awaitFocus(onFocused: () -> Unit) {
        val b = box ?: return
        if (!attached) return
        if (b.hasWindowFocus()) return onFocused()
        focusWaiters.add(onFocused)
    }

    /** 틀(창의 뿌리)이 창 초점을 받았다. 기다리던 확인을 모두 부른다. */
    private fun onBoxFocus(hasFocus: Boolean) {
        if (!hasFocus || focusWaiters.isEmpty()) return
        val waiting = focusWaiters.toList()
        focusWaiters.clear()
        waiting.forEach { it() }
    }

    /**
     * 오버레이 틀 안 WebView의 크기. 전체 창이면 창을 채우고, 1x1 창이면 화면 크기 그대로 둔다(창 밖은 잘려 보이지 않는다).
     * 그래서 대기 중에도 페이지는 화면 폭으로 배치되고, 호출로 창을 키울 때 1px 폭에서 다시 배치되는 일이 없다.
     */
    private fun webViewParams(spec: WindowSpec): FrameLayout.LayoutParams {
        if (spec.width == WindowSpec.MATCH_PARENT) {
            return FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val (w, h) = try {
            val bounds = wm.maximumWindowMetrics.bounds // API 30 이상(최소 API 30). 화면 전체 크기
            bounds.width() to bounds.height()
        } catch (e: Exception) {
            val dm = context.resources.displayMetrics
            dm.widthPixels to dm.heightPixels
        }
        return FrameLayout.LayoutParams(w.coerceAtLeast(1), h.coerceAtLeast(1))
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView(): WebView {
        if (webDebugging) WebView.setWebContentsDebuggingEnabled(true)
        val wv = WebView(ContextThemeWrapper(context, android.R.style.Theme_DeviceDefault))
        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true // 화면 모양(테마) 선택을 localStorage에 저장한다
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.setSupportMultipleWindows(false)
        s.javaScriptCanOpenWindowsAutomatically = false
        s.mediaPlaybackRequiresUserGesture = true
        wv.addJavascriptInterface(bridge, BoardBridge.NAME)
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !gate.allowsNavigation(request.url.toString())

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (gate.allowsRequest(request.url.toString(), request.method, request.isForMainFrame)) null else blocked()

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                // 바깥 프레임을 새로 읽기 시작했다: 화면이 pageReady를 부를 때까지 시간을 잰다(PageWatch)
                if (view === webView) pageWatch?.onLoadStarted()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                // 오류 페이지도 onPageFinished가 오므로 성공 판정은 onReceivedError가 없을 때만이다.
                // 학교 서버의 보드 화면이면 위쪽 구글 안내 줄의 닫기(X)를 대신 누른다(BannerDismiss, spec-poc2 3-2a).
                if (BannerDismiss.appliesTo(url, boardUrl)) dismissBanner(view) else bannerRun += 1
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    log.log("board load failed code=${error.errorCode}")
                    retry.onLoadFailed()
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                onRendererGone()
                return true
            }
        }
        webView = wv
        wv.loadUrl(boardUrl)
        return wv
    }

    /** 안내 줄 닫기 시도의 차례. 새 페이지를 읽거나 WebView가 바뀌면 올려 앞선 시도를 버린다. */
    private var bannerRun = 0L

    /** [BannerDismiss.ATTEMPTS_MS] 간격으로 닫기 단추를 찾아 누른다. 누르거나 이미 접혔으면 멈춘다. 결과 코드만 로그에 남긴다. */
    private fun dismissBanner(view: WebView) {
        val run = ++bannerRun
        val script = BannerDismiss.script()
        val start = System.currentTimeMillis()
        fun attempt(i: Int) {
            if (run != bannerRun || view !== webView) return
            try {
                view.evaluateJavascript(script) { raw ->
                    val code = BannerDismiss.outcome(raw)
                    val last = i == BannerDismiss.ATTEMPTS_MS.lastIndex
                    if (BannerDismiss.done(code) || last) {
                        if (run == bannerRun) log.log("banner dismiss result=$code try=${i + 1} ms=${System.currentTimeMillis() - start}")
                        return@evaluateJavascript
                    }
                    val wait = BannerDismiss.ATTEMPTS_MS[i + 1] - BannerDismiss.ATTEMPTS_MS[i]
                    scheduler.postDelayed(wait) { attempt(i + 1) }
                }
            } catch (e: Exception) {
                log.log("banner dismiss result=error kind=${e.javaClass.simpleName}")
            }
        }
        attempt(0)
    }

    private fun blocked() = WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), "".byteInputStream())

    private fun params(spec: WindowSpec): WindowManager.LayoutParams {
        // 전체 화면(호출 중)일 때만 초점을 받는다: 시스템이 숨긴 창에는 초점을 주지 않아 '정말 보이는가'의 신호가 된다(#245).
        // 평소 1x1 창은 다른 앱의 키 입력을 빼앗지 않게 초점을 받지 않는다.
        var flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
        if (!spec.focusable) flags = flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        if (!spec.touchable) flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        val lp = WindowManager.LayoutParams(
            spec.width, spec.height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, flags, PixelFormat.TRANSLUCENT,
        )
        lp.gravity = Gravity.TOP or Gravity.START
        return lp
    }
}

class AndroidOverlayPermission(private val context: Context) : OverlayPermission {
    override fun granted(): Boolean = Settings.canDrawOverlays(context)
}

class AndroidScreenState(context: Context) : ScreenState {
    private val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    override fun isOn(): Boolean = pm.isInteractive
}

class MainScheduler : Scheduler {
    private val main = Handler(Looper.getMainLooper())
    override fun postDelayed(millis: Long, task: () -> Unit): () -> Unit {
        val r = Runnable { task() }
        main.postDelayed(r, millis)
        return { main.removeCallbacks(r) }
    }
}

/** 화면에 못 띄울 때의 알림 한 건과 알림음. 호출 내용·이름은 담지 않는다. */
class SoundOnlyNotifier(private val context: Context) : FallbackNotifier {
    override fun alertSoundOnly() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(kr.chilpari.board.R.string.host_fallback_channel), NotificationManager.IMPORTANCE_HIGH))
        val n = android.app.Notification.Builder(context, CHANNEL)
            .setSmallIcon(kr.chilpari.board.R.drawable.ic_notification)
            .setContentTitle(context.getString(kr.chilpari.board.R.string.host_fallback_title))
            .setAutoCancel(true)
            .build()
        nm.notify(NOTIFICATION_ID, n)
    }

    private companion object {
        const val CHANNEL = "call_fallback"
        const val NOTIFICATION_ID = 7802
    }
}

/** 오버레이 권한 설정 화면으로 가는 주소(앱 이름 기준). 사람이 허용 버튼을 누른다. */
fun overlaySettingsUri(packageName: String): Uri = Uri.parse("package:$packageName")
