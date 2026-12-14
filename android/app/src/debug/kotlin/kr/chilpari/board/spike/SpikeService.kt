package kr.chilpari.board.spike

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView

/**
 * 스파이크 #84(버릴 실험, 디버그 빌드 한정): 서비스가 쥔 WebView의 JS 타이머가 앱이 뒤에 있어도 도는가.
 * adb로 명령을 받는다: `am start-foreground-service -n <pkg>/.spike.SpikeService --es cmd <명령> [--es mode <방식>]`
 * 명령: start(mode=1x1|alpha0|full|detached), grow, shrink, mark(name), eval, vsc, dump, stop
 * 로그 태그: SpikeHB(박동), SpikeMark(구간 표지), SpikeVS(그려짐 콜백), SpikeLog(그 밖)
 */
class SpikeService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var wm: WindowManager
    private var webView: WebView? = null
    private var attached = false
    private var mode = "1x1"
    private var vsId = 0L
    private var ticking = false

    /** 화면의 `Native` 객체. 박동마다 네이티브 시각(elapsedRealtime)을 남긴다. */
    inner class Bridge {
        @JavascriptInterface
        fun beat(frame: String, seq: Int, jsMs: Double, raf: Int) {
            Log.i("SpikeHB", "t=${SystemClock.elapsedRealtime()} frame=$frame seq=$seq js=${jsMs.toLong()} raf=$raf")
        }

        @JavascriptInterface
        fun log(msg: String) {
            Log.i("SpikeLog", msg)
        }

        @JavascriptInterface
        fun echo(s: String): String = s
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        Log.i("SpikeLog", "service onCreate t=${SystemClock.elapsedRealtime()}")
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        if (intent == null) {
            // START_STICKY로 되살아났다.
            Log.i("SpikeLog", "restarted with null intent t=${SystemClock.elapsedRealtime()}")
            runCommand("start", "1x1", null)
        } else {
            runCommand(intent.getStringExtra("cmd") ?: "start", intent.getStringExtra("mode"), intent.getStringExtra("name"))
        }
        return START_STICKY
    }

    private fun goForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("spike", "spike", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "spike").setContentTitle("spike #84").setSmallIcon(android.R.drawable.ic_dialog_info).build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, n)
        }
    }

    private fun runCommand(cmd: String, modeArg: String?, name: String?) {
        Log.i("SpikeLog", "cmd=$cmd mode=$modeArg t=${SystemClock.elapsedRealtime()}")
        when (cmd) {
            "start" -> {
                if (modeArg != null) mode = modeArg
                ensureWebView()
                applyMode()
                scheduleVisualTick()
            }
            "grow" -> { mode = "full"; applyMode(); requestVisualState("grow") }
            "shrink" -> { mode = "1x1"; applyMode(); requestVisualState("shrink") }
            "mark" -> Log.i("SpikeMark", "t=${SystemClock.elapsedRealtime()} name=$name")
            "eval" -> evalProbe()
            "vsc" -> requestVisualState("manual")
            "dump" -> Log.i("SpikeLog", "dump mode=$mode attached=$attached webView=${webView != null}")
            "stop" -> {
                detach()
                webView?.destroy()
                webView = null
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView() {
        if (webView != null) return
        val ctx = ContextThemeWrapper(this, android.R.style.Theme_DeviceDefault)
        val wv = WebView(ctx)
        wv.settings.javaScriptEnabled = true
        wv.addJavascriptInterface(Bridge(), "Native")
        val html = assets.open("spike/heartbeat.html").bufferedReader().use { it.readText() }
        wv.loadDataWithBaseURL("https://spike.invalid/", html, "text/html", "utf-8", null)
        webView = wv
    }

    private fun params(): WindowManager.LayoutParams {
        val big = mode == "full" || mode == "alpha0"
        val size = if (big) WindowManager.LayoutParams.MATCH_PARENT else 1
        val lp = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        )
        lp.gravity = Gravity.TOP or Gravity.START
        lp.alpha = if (mode == "alpha0") 0f else 1f
        return lp
    }

    private fun applyMode() {
        val wv = webView ?: return
        if (mode == "detached") {
            detach()
            return
        }
        try {
            if (attached) wm.updateViewLayout(wv, params()) else { wm.addView(wv, params()); attached = true }
            Log.i("SpikeLog", "attached mode=$mode")
        } catch (e: Exception) {
            // 오버레이 권한이 없으면 여기서 실패한다(창이 안 붙음).
            Log.i("SpikeLog", "attach FAILED mode=$mode ${e.javaClass.simpleName}: ${e.message}")
        }
    }

    private fun detach() {
        val wv = webView ?: return
        if (attached) {
            try { wm.removeView(wv) } catch (_: Exception) {}
            attached = false
        }
    }

    /** postVisualStateCallback 요청부터 응답까지 걸린 시간을 남긴다. 응답이 없으면 완료 로그가 없다. */
    private fun requestVisualState(tag: String) {
        val wv = webView ?: return
        val id = ++vsId
        val t0 = SystemClock.elapsedRealtime()
        wv.postVisualStateCallback(id, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) {
                val now = SystemClock.elapsedRealtime()
                Log.i("SpikeVS", "tag=$tag id=$requestId latency=${now - t0} t=$now")
            }
        })
        Log.i("SpikeVS", "tag=$tag id=$id requested t=$t0")
    }

    private fun scheduleVisualTick() {
        if (ticking) return
        ticking = true
        main.post(object : Runnable {
            override fun run() {
                requestVisualState("tick")
                main.postDelayed(this, 10_000)
            }
        })
    }

    /** evaluateJavascript가 어디까지 닿는지: 맨 바깥 함수는 보이고 iframe 안 함수는 안 보여야 한다. */
    private fun evalProbe() {
        val wv = webView ?: return
        val probes = mapOf(
            "topFn" to "typeof topOnly",
            "iframeFnInTop" to "typeof iframeOnly",
            "frames" to "String(window.frames.length)",
            "sameDoc" to "(function(){try{return document.getElementById('same').contentWindow.iframeOnly()}catch(e){return 'ERR '+e.name}})()",
            "sandboxDoc" to "(function(){try{return document.getElementById('sb').contentWindow.iframeOnly()}catch(e){return 'ERR '+e.name}})()",
        )
        for ((k, js) in probes) wv.evaluateJavascript(js) { r -> Log.i("SpikeLog", "eval $k => $r") }
    }

    override fun onDestroy() {
        Log.i("SpikeLog", "service onDestroy t=${SystemClock.elapsedRealtime()}")
        super.onDestroy()
    }
}
