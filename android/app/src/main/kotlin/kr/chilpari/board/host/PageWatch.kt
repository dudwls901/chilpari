package kr.chilpari.board.host

/**
 * 보드 화면이 정말 떴는지 지켜본다(2026-12-31 현장: 2학년 칠판에서 구글 안내 줄만 잠깐 보이고 남색 빈 화면으로 멈췄다).
 * WebView가 학교 서버 페이지를 읽기 시작하면([onLoadStarted]) [timeoutMs] 안에 화면이 `pageReady`를 불러야 한다([onReady]).
 * 부르지 않으면 [PageHealth.STUCK]으로 바꾸고, 앱 화면은 빈 화면 대신 네이티브 안내([PageStuckPanel])를 보인다.
 * 화면 JS가 오래된 WebView에서 문법 오류로 멈추거나, 페이지가 끝내 오지 않는 경우를 사람이 알아보게 하는 것이 목적이다.
 * Android 클래스 없음(JVM 시험 `PageWatchTest`). 메인 스레드에서만 부른다.
 */
enum class PageHealth { IDLE, LOADING, READY, STUCK }

class PageWatch(
    private val scheduler: Scheduler,
    private val timeoutMs: Long = READY_TIMEOUT_MS,
    private val onChange: (PageHealth) -> Unit,
) {
    var state: PageHealth = PageHealth.IDLE
        private set
    private var cancel: (() -> Unit)? = null

    /**
     * 보드 페이지(바깥 프레임)를 새로 읽기 시작했다. 떠 있던 화면이 다시 읽히면 처음부터 기다린다.
     * 이미 기다리는 중이면(LOADING) 시간을 늘리지 않는다: 자동 재시도(LoadRetry, 3·6·12초)가 시간 초과를 계속 미루지 않게.
     * 이미 안내가 떠 있으면(STUCK) 자동 재시도로는 걷지 않는다(떠야 걷는다). 사람이 누른 [다시 시도]는 [restart].
     */
    fun onLoadStarted() {
        if (state == PageHealth.LOADING || state == PageHealth.STUCK) return
        restart()
    }

    /** 처음부터 다시 기다린다([다시 시도]). */
    fun restart() {
        cancel?.invoke()
        set(PageHealth.LOADING)
        cancel = scheduler.postDelayed(timeoutMs) {
            cancel = null
            if (state == PageHealth.LOADING) set(PageHealth.STUCK)
        }
    }

    /** 화면이 `pageReady`를 불렀다. 늦게 와도(STUCK 뒤에도) 떴으면 안내를 걷는다. */
    fun onReady() {
        cancel?.invoke()
        cancel = null
        set(PageHealth.READY)
    }

    /** WebView를 없앴다(창을 뗌·서비스 멈춤). 기다리던 것을 버린다. */
    fun stop() {
        cancel?.invoke()
        cancel = null
        set(PageHealth.IDLE)
    }

    private fun set(s: PageHealth) {
        if (state == s) return
        state = s
        onChange(s)
    }

    companion object {
        /** 학교 서버(Apps Script)가 느린 날도 보통 5초 안에 뜬다. 넉넉히 15초. */
        const val READY_TIMEOUT_MS = 15_000L
    }
}

/**
 * 서비스가 쥔 [PageWatch]의 상태를 앱 화면(MainActivity)에 건네는 자리(같은 프로세스, 메인 스레드 전용, [ActivitySlot]과 같은 방식).
 * [retry]는 서비스가 건다(같은 보드 주소를 다시 읽는다). 서비스가 멈추면 [reset].
 */
object PageHealthSlot {
    var state: PageHealth = PageHealth.IDLE
        private set
    private var listener: ((PageHealth) -> Unit)? = null
    var retry: (() -> Unit)? = null

    fun update(s: PageHealth) {
        state = s
        listener?.invoke(s)
    }

    /** 앱 화면이 앞에 올 때 건다(곧바로 지금 상태를 한 번 알린다). 뒤로 가면 null. */
    fun setListener(l: ((PageHealth) -> Unit)?) {
        listener = l
        l?.invoke(state)
    }

    fun reset() {
        retry = null
        update(PageHealth.IDLE)
    }
}

/** 이 기기의 WebView를 사람이 읽을 한 줄로(진단·안내 화면용). 패키지 이름이나 버전을 모르면 아는 것만, 둘 다 모르면 null. */
object WebViewText {
    fun format(packageName: String?, versionName: String?): String? {
        val p = packageName?.trim()?.takeIf { it.isNotEmpty() }
        val v = versionName?.trim()?.takeIf { it.isNotEmpty() }
        return when {
            p != null && v != null -> "$p $v"
            v != null -> v
            p != null -> p
            else -> null
        }
    }

    /** 버전의 맨 앞 숫자(Chromium 주 버전). 모르면 null. 예: `83.0.4103.106` → 83 */
    fun major(versionName: String?): Int? = versionName?.trim()?.substringBefore('.')?.toIntOrNull()
}
