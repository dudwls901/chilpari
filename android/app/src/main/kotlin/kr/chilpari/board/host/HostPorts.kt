package kr.chilpari.board.host

/** 창 크기. 평소는 1x1(터치·초점 없음), 호출이 뜨면 전체 화면(터치·초점 받음). */
enum class WindowSize { SMALL, FULL }

/**
 * 창 파라미터를 Android 상수 없이 표현한 값. 글루가 `WindowManager.LayoutParams`로 옮긴다.
 * [focusable]: 전체 화면일 때만 창 초점을 받는다. 초점은 시스템이 그 창을 실제로 화면에 보일 때만 주므로, 호출이 정말 보이는지
 * 확인하는 신호로 쓴다([WindowPort.awaitFocus], #245). 평소 1x1 창은 다른 앱의 키 입력을 빼앗지 않게 초점을 받지 않는다.
 */
data class WindowSpec(val width: Int, val height: Int, val touchable: Boolean, val focusable: Boolean) {
    companion object {
        const val MATCH_PARENT = -1

        fun of(size: WindowSize): WindowSpec = when (size) {
            WindowSize.SMALL -> WindowSpec(1, 1, touchable = false, focusable = false)
            WindowSize.FULL -> WindowSpec(MATCH_PARENT, MATCH_PARENT, touchable = true, focusable = true)
        }
    }
}

/** 오버레이 창을 실제로 다루는 쪽(WebView + WindowManager). 모든 함수는 메인 스레드에서 부른다. */
interface WindowPort {
    /** 창을 붙인다. 권한이 없어 시스템이 거절하면 false. 이미 붙어 있으면 크기만 바꾼다. */
    fun attach(spec: WindowSpec): Boolean

    fun resize(spec: WindowSpec)

    /** 창을 떼고 WebView를 없앤다(서비스가 끝날 때). */
    fun detach()

    /** 창만 떼고 WebView는 살려 둔다(앱 화면으로 옮길 때, 권한이 거둬졌을 때). 붙어 있지 않으면 아무것도 하지 않는다. */
    fun removeWindow()

    /** WebView를 새로 만들어 보드 화면을 다시 로드한다(렌더러 종료 뒤). */
    fun rebuildWebView()

    /**
     * 붙은 창의 WebView에 `postVisualStateCallback`을 요청한다. 콜백이 오면 [onDrawn]을 부른다.
     * 붙어 있지 않은 WebView는 콜백이 오지 않으므로(스파이크 #84) 부르지 않는다.
     */
    fun requestVisualState(onDrawn: () -> Unit)

    /**
     * 붙은 오버레이 창이 창 초점을 받으면(이미 받았으면 곧바로) [onFocused]를 한 번 부른다. 초점을 받지 못하면 부르지 않는다.
     * 시스템이 다른 앱의 오버레이를 숨기는 동안(설정 앱 등이 앞에 있을 때, `mForceHideNonSystemOverlayWindow`) 창의 보임·그려짐
     * 콜백은 그대로 오지만 초점은 오지 않는다(#245, 에뮬레이터 API 30·33에서 잼). 창을 떼면 기다리던 것은 버린다.
     */
    fun awaitFocus(onFocused: () -> Unit)
}

fun interface OverlayPermission {
    fun granted(): Boolean
}

fun interface ScreenState {
    /** 화면이 켜져 있는가(`PowerManager.isInteractive`). */
    fun isOn(): Boolean
}

/** 지연 실행. 시험에서는 가짜로 바꾼다. */
fun interface Scheduler {
    /** [millis] 뒤 [task]를 메인 스레드에서 실행한다. 돌려주는 함수를 부르면 취소한다. */
    fun postDelayed(millis: Long, task: () -> Unit): () -> Unit
}

/** 화면에 못 띄울 때의 소리·알림 한 건. 이름 없이 알림음만(절대 규칙 2). */
fun interface FallbackNotifier {
    fun alertSoundOnly()
}

/**
 * 앱 화면(Activity)이 앞에 있을 때 같은 WebView를 그 화면에 붙이는 쪽(spec-poc2 3-4, 오버레이 권한과 상관없이).
 * 모든 함수는 메인 스레드에서 부른다. 앱이 앞에 있을 때만 붙고, 앞을 벗어나면 떼어 낸다(WebView 자체는 서비스가 쥔 채로 산다).
 */
interface ActivityPort {
    /** 앱 화면이 지금 앞에서 보이는가(재개됐고 창이 보임). 거짓이면 [attach]는 하지 않는다. */
    fun inFront(): Boolean

    /** 앱 화면의 틀에 WebView를 붙인다. 붙일 틀이 없거나 실패하면 false. */
    fun attach(): Boolean

    fun detach()

    /** 붙은 WebView에 `postVisualStateCallback`을 요청한다. 콜백이 오면 [onDrawn]을 부른다. 붙어 있지 않으면 부르지 않는다. */
    fun requestVisualState(onDrawn: () -> Unit)
}

/**
 * 연결 설정 화면을 여는 방법들(서비스에서 부른다). 안드로이드는 백그라운드에서 서비스가 화면을 여는 것을
 * 막을 수 있으므로(조용히 무시된다) 결정은 [SettingsOpenPlan]이 하고 여기는 실행만 한다.
 */
interface SettingsOpener {
    /** 화면을 곧바로 시도한다. 막혀도 예외 없이 끝난다. */
    fun startDirect()

    /** '연결 설정 열기' 알림 한 건. 누르면 화면이 열린다(알림의 PendingIntent는 막히지 않는다). */
    fun postNotification()

    fun notificationsAllowed(): Boolean
}

/** 호출 화면을 어디에 띄우고 있는가(B4 진단의 '표시 방식'). */
enum class HostMode(val wire: String) { OVERLAY("overlay"), ACTIVITY("activity"), NONE("none") }
