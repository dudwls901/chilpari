package kr.chilpari.board.host

import kr.chilpari.board.net.BoardLog

class FakeWindow : WindowPort {
    val journal = mutableListOf<String>()
    var attachOk = true
    var attachThrows = false
    var attached = false
    val visualCallbacks = mutableListOf<() -> Unit>()

    /** 창이 초점을 받았는가. 기본은 받음(홈 화면 등이 앞). 거짓이면 시스템이 오버레이를 숨긴 상황(설정 앱이 앞, #245). */
    var focused = true
    val focusWaiters = mutableListOf<() -> Unit>()

    override fun attach(spec: WindowSpec): Boolean {
        journal.add("attach ${spec.width}x${spec.height} touch=${spec.touchable}")
        if (attachThrows) throw IllegalStateException("bad token")
        attached = attachOk
        return attachOk
    }

    override fun resize(spec: WindowSpec) {
        journal.add("resize ${spec.width}x${spec.height} touch=${spec.touchable}")
    }

    override fun detach() {
        journal.add("detach")
        attached = false
    }

    override fun rebuildWebView() {
        journal.add("rebuild")
    }

    override fun removeWindow() {
        journal.add("remove")
        attached = false
    }

    override fun requestVisualState(onDrawn: () -> Unit) {
        journal.add("vsc")
        visualCallbacks.add(onDrawn)
    }

    override fun awaitFocus(onFocused: () -> Unit) {
        journal.add("focus?")
        if (focused) onFocused() else focusWaiters.add(onFocused)
    }

    /** 초점이 늦게 왔다. */
    fun gainFocus() {
        focused = true
        val w = focusWaiters.toList()
        focusWaiters.clear()
        w.forEach { it() }
    }
}

class FakeActivity : ActivityPort {
    val journal = mutableListOf<String>()
    var front = false
    var attachOk = true
    var attached = false
    val visualCallbacks = mutableListOf<() -> Unit>()

    override fun inFront(): Boolean = front

    override fun attach(): Boolean {
        journal.add("attach")
        attached = attachOk
        return attachOk
    }

    override fun detach() {
        journal.add("detach")
        attached = false
    }

    override fun requestVisualState(onDrawn: () -> Unit) {
        journal.add("vsc")
        visualCallbacks.add(onDrawn)
    }
}

class FakeOpener : SettingsOpener {
    val journal = mutableListOf<String>()
    var allowed = true

    override fun startDirect() {
        journal.add("direct")
    }

    override fun postNotification() {
        journal.add("notify")
    }

    override fun notificationsAllowed(): Boolean = allowed
}

class FakeScheduler : Scheduler {
    class Job(val at: Long, val task: () -> Unit, var cancelled: Boolean = false)

    var now = 0L
    val jobs = mutableListOf<Job>()

    override fun postDelayed(millis: Long, task: () -> Unit): () -> Unit {
        val j = Job(now + millis, task)
        jobs.add(j)
        return { j.cancelled = true }
    }

    fun advance(ms: Long) {
        now += ms
        jobs.filter { !it.cancelled && it.at <= now }.sortedBy { it.at }.forEach {
            it.cancelled = true
            it.task()
        }
    }
}

class HostRig(permission: Boolean = true, screenOn: Boolean = true) {
    val window = FakeWindow()
    val activity = FakeActivity()
    val opener = FakeOpener()
    var permission = permission
    var screenOn = screenOn
    val scheduler = FakeScheduler()
    var alerts = 0
    val logs = mutableListOf<String>()
    val host = HostController(
        window,
        { this.permission },
        { this.screenOn },
        scheduler,
        { alerts += 1 },
        BoardLog { logs.add(it) },
        activity,
        opener,
    )

    /** 호출이 뜬 상태로 만든다(창 붙임 + 전체). */
    fun shown(): HostRig {
        host.start()
        host.setCallVisible(true)
        return this
    }

    /** 확인을 요청하고 결과를 모은다. */
    fun confirm(id: String = "c1"): MutableList<Boolean> {
        val out = mutableListOf<Boolean>()
        host.confirmDrawn(id) { out.add(it) }
        return out
    }

    fun drawCallback(index: Int = 0) = window.visualCallbacks[index]()

    fun activityDrawCallback(index: Int = 0) = activity.visualCallbacks[index]()

    /** 오버레이 권한이 없고 앱 화면이 앞에 있어 앱 화면에 호출이 뜬 상태. */
    fun shownInActivity(): HostRig {
        permission = false
        activity.front = true
        host.start()
        host.setCallVisible(true)
        return this
    }
}
