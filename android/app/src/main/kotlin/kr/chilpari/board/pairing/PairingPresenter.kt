package kr.chilpari.board.pairing

/** 화면 단계(spec-board-pairing 3-1). */
enum class PairingStep { SCHOOL, CLASS, QR, CONNECTED, FAILED }

/** 학교 고르기 목록의 상태. */
enum class SearchStatus { IDLE, LOADING, RESULTS, EMPTY, ERROR, UNAVAILABLE }

/** QR 화면의 상태. */
enum class QrStatus {
    /** 학교 서버에 요청을 만드는 중(QR 없음). */
    STARTING,

    /** QR을 띄우고 승인을 기다린다. */
    WAITING,

    /** 거절됨: `연결이 거절됐습니다.` [다시 요청] */
    REJECTED,

    /** 새 요청으로 3번 바꾼 뒤에도 끝남: `시간이 지났습니다` [다시 시작] */
    TIMED_OUT,

    /** 요청 상한(busy): `잠시 뒤 다시 시도하세요.` 10초 뒤 저절로 다시. */
    BUSY,

    /** 승인됨, 저장 중. */
    SAVING,
}

/** 실패 화면의 까닭(3-1 `실패`). */
enum class PairingFailure { UNREACHABLE, UNSUPPORTED, NOT_READY, SAVE_FAILED }

/** QR 화면에 보일 요청. S는 여기에 없다(프레젠터 안에만). */
data class PairingRequest(val r: String, val check: String, val link: String, val expiresAtMs: Long)

/** View가 그릴 모든 것. 토큰·S는 담지 않는다. */
data class PairingUi(
    val step: PairingStep = PairingStep.SCHOOL,
    val query: String = "",
    val search: SearchStatus = SearchStatus.IDLE,
    val schools: List<School> = emptyList(),
    /** 검색 결과가 20개를 넘어 잘렸다. */
    val moreSchools: Boolean = false,
    val school: School? = null,
    val classesLoading: Boolean = false,
    val choices: ClassChoices? = null,
    val grade: Int? = null,
    val klass: Int? = null,
    val request: PairingRequest? = null,
    val qr: QrStatus = QrStatus.STARTING,
    val remainingSec: Int = 0,
    val failure: PairingFailure? = null,
    /** bad_token으로 다시 연결하는 중(학교 고르기를 건너뛰었다). */
    val repair: Boolean = false,
)

/** 네트워크 접점. 모두 주 스레드 밖에서 부른다. */
interface PairingNetwork {
    fun search(query: String): SearchResult

    /** 학급 번호 쌍. 실패·이전 서버는 null. */
    fun classes(serverUrl: String): List<Pair<Int, Int>>?

    fun start(serverUrl: String, h: String, grade: Int, klass: Int): StartResult

    fun claim(serverUrl: String, r: String, s: String): ClaimResult
}

/** 늦게 할 일. 돌려준 함수를 부르면 취소된다. */
fun interface PairingScheduler {
    fun postDelayed(ms: Long, task: () -> Unit): () -> Unit
}

/** 일을 배경에서 하고 결과를 주 스레드로 돌려준다. */
interface PairingBackground {
    fun <T> run(work: () -> T, done: (T) -> Unit)
}

/** 연결이 끝난 뒤의 일과 화면 밖으로 나가는 일. */
interface PairingEffects {
    /** 토큰·주소·학년·반·학교 이름을 암호화 저장소에 저장. 배경 스레드에서 부른다. 실패면 false. */
    fun save(school: School, token: String, grade: Int, klass: Int): Boolean

    /** 저장 성공 뒤: 알림음을 울리고 서비스를 (다시) 시작한다. */
    fun connected()

    /** 대기 화면(보드)으로 간다. 연결됨 화면 3초 뒤. */
    fun showBoard()

    /** 예비 길: 지금의 연결 코드 설정 화면. */
    fun openCodeSettings()
}

/**
 * 칠판 QR 연결 화면의 규칙(Android 클래스 없음, JVM 표 시험). spec-board-pairing 3-1·4·12장.
 *
 * 학교 고르기 → 학년·반 → QR(승인 기다림) → 연결됨. S는 요청마다 새로 만들고 이 객체 안에만 둔다.
 * 비동기 결과는 요청 세대([gen])가 바뀌었으면 버린다(뒤로 가거나 새 요청을 만든 뒤 늦게 온 응답).
 */
class PairingPresenter(
    private val net: PairingNetwork,
    private val background: PairingBackground,
    private val scheduler: PairingScheduler,
    private val clock: () -> Long,
    private val newSecret: () -> String,
    private val effects: PairingEffects,
    private val render: (PairingUi) -> Unit,
) {
    private var ui = PairingUi()
    private var gen = 0
    private var secret: String? = null
    private var renewals = 0
    private var disposed = false
    private val timers = mutableListOf<() -> Unit>()
    private var searchTimer: (() -> Unit)? = null
    private var searchGen = 0

    val state: PairingUi get() = ui

    /** 처음 연결: 학교 고르기부터. */
    fun startFresh() {
        set(PairingUi())
    }

    /** bad_token 뒤 다시 연결(2-4): 저장된 학교·학년·반으로 바로 QR. */
    fun startRepair(school: School, grade: Int, klass: Int) {
        set(PairingUi(step = PairingStep.QR, school = school, grade = grade, klass = klass, repair = true))
        newRequest(resetRenewals = true)
    }

    // ---------- 학교 고르기 ----------

    fun onQueryChanged(text: String) {
        if (ui.step != PairingStep.SCHOOL || text == ui.query) return
        searchTimer?.invoke()
        searchGen++
        val q = PairingWire.normalizeQuery(text)
        set(ui.copy(query = text, search = if (q == null) SearchStatus.IDLE else ui.search, schools = if (q == null) emptyList() else ui.schools))
        if (q == null) return
        searchTimer = scheduler.postDelayed(SEARCH_DEBOUNCE_MS) { search() }
    }

    /** [찾기]·키보드 검색·[다시 시도]. */
    fun onSearch() {
        searchTimer?.invoke()
        searchTimer = null
        search()
    }

    private fun search() {
        val q = PairingWire.normalizeQuery(ui.query) ?: return
        val mine = ++searchGen
        set(ui.copy(search = SearchStatus.LOADING))
        background.run({ net.search(q) }) { result ->
            if (disposed || mine != searchGen || ui.step != PairingStep.SCHOOL) return@run
            set(
                when (result) {
                    is SearchResult.Ok -> ui.copy(search = if (result.schools.isEmpty()) SearchStatus.EMPTY else SearchStatus.RESULTS, schools = result.schools, moreSchools = result.more)
                    SearchResult.Unavailable -> ui.copy(search = SearchStatus.UNAVAILABLE, schools = emptyList(), moreSchools = false)
                    SearchResult.Failed -> ui.copy(search = SearchStatus.ERROR, schools = emptyList(), moreSchools = false)
                },
            )
        }
    }

    fun onSchoolPicked(index: Int) {
        if (ui.step != PairingStep.SCHOOL) return
        val school = ui.schools.getOrNull(index) ?: return
        searchTimer?.invoke()
        openClassStep(school)
    }

    private fun openClassStep(school: School) {
        cancelRequest()
        val mine = gen
        set(ui.copy(step = PairingStep.CLASS, school = school, classesLoading = true, choices = null, grade = null, klass = null, request = null, failure = null, repair = false))
        background.run({ net.classes(school.url) }) { pairs ->
            if (disposed || mine != gen || ui.step != PairingStep.CLASS) return@run
            set(ui.copy(classesLoading = false, choices = ClassChoices.from(pairs)))
        }
    }

    // ---------- 학년·반 ----------

    fun onGradePicked(grade: Int) {
        if (ui.step != PairingStep.CLASS) return
        val choices = ui.choices ?: return
        if (grade !in choices.grades) return
        set(ui.copy(grade = grade, klass = null))
    }

    /** 반을 누르면 바로 QR로 간다(3-1 `바로 넘어가도 됨`). */
    fun onClassPicked(klass: Int) {
        if (ui.step != PairingStep.CLASS) return
        val grade = ui.grade ?: return
        if (klass !in (ui.choices?.classesOf(grade) ?: emptyList())) return
        set(ui.copy(step = PairingStep.QR, klass = klass))
        newRequest(resetRenewals = true)
    }

    /** [학년·반 바꾸기]. 학교 서버 목록을 다시 받는다. */
    fun onChangeClass() {
        val school = ui.school ?: return
        if (ui.step != PairingStep.QR && ui.step != PairingStep.FAILED) return
        openClassStep(school)
    }

    /** [다른 학교 고르기]. 검색어·결과는 남겨 둔다. */
    fun onOtherSchool() {
        if (ui.step == PairingStep.CONNECTED || ui.step == PairingStep.SCHOOL) return
        cancelRequest()
        set(ui.copy(step = PairingStep.SCHOOL, school = null, choices = null, grade = null, klass = null, request = null, failure = null, repair = false, classesLoading = false))
    }

    /** 학년을 다시 고른다(반 단추 화면의 [학년 다시]). */
    fun onBackToGrades() {
        if (ui.step != PairingStep.CLASS) return
        set(ui.copy(grade = null))
    }

    // ---------- QR ----------

    /** 거절·시간 지남 뒤 [다시 요청]·[다시 시작], 실패 화면의 [다시 시도]. */
    fun onRetry() {
        when {
            ui.step == PairingStep.QR && ui.qr in RETRYABLE -> {
                set(ui.copy(failure = null))
                newRequest(resetRenewals = true)
            }
            ui.step == PairingStep.FAILED && ui.failure == PairingFailure.SAVE_FAILED -> {
                set(ui.copy(step = PairingStep.QR, failure = null))
                newRequest(resetRenewals = true)
            }
            ui.step == PairingStep.FAILED && ui.grade != null && ui.klass != null -> {
                set(ui.copy(step = PairingStep.QR, failure = null))
                newRequest(resetRenewals = true)
            }
        }
    }

    fun onUseCode() {
        effects.openCodeSettings()
    }

    private fun newRequest(resetRenewals: Boolean) {
        val school = ui.school ?: return
        val grade = ui.grade ?: return
        val klass = ui.klass ?: return
        cancelRequest()
        if (resetRenewals) renewals = 0
        val mine = gen
        val s = newSecret()
        secret = s
        val h = PairingSecret.hashOf(s)
        set(ui.copy(step = PairingStep.QR, qr = QrStatus.STARTING, request = null, remainingSec = 0, failure = null))
        background.run({ net.start(school.url, h, grade, klass) }) { result ->
            if (disposed || mine != gen) return@run
            when (result) {
                is StartResult.Ok -> {
                    val req = PairingRequest(result.r, result.check, result.approveLink, clock() + result.expiresInSec * 1000L)
                    set(ui.copy(qr = QrStatus.WAITING, request = req, remainingSec = remaining(req)))
                    schedule(mine, TICK_MS) { tick(mine) }
                    schedule(mine, CLAIM_INTERVAL_MS) { claim(mine) }
                }
                is StartResult.Error -> when (result.kind) {
                    StartError.BUSY -> {
                        set(ui.copy(qr = QrStatus.BUSY))
                        schedule(mine, BUSY_RETRY_MS) { newRequest(resetRenewals = false) }
                    }
                    StartError.UNREACHABLE -> fail(PairingFailure.UNREACHABLE)
                    StartError.UNSUPPORTED -> fail(PairingFailure.UNSUPPORTED)
                    StartError.NOT_READY -> fail(PairingFailure.NOT_READY)
                }
            }
        }
    }

    private fun tick(mine: Int) {
        if (mine != gen || ui.qr != QrStatus.WAITING) return
        val req = ui.request ?: return
        val left = remaining(req)
        if (left <= 0) return expired()
        if (left != ui.remainingSec) set(ui.copy(remainingSec = left))
        schedule(mine, TICK_MS) { tick(mine) }
    }

    private fun claim(mine: Int) {
        if (mine != gen || ui.qr != QrStatus.WAITING) return
        val school = ui.school ?: return
        val req = ui.request ?: return
        val s = secret ?: return
        background.run({ net.claim(school.url, req.r, s) }) { result ->
            if (disposed || mine != gen || ui.qr != QrStatus.WAITING) return@run
            when (result) {
                ClaimResult.Waiting, ClaimResult.Transient -> schedule(mine, CLAIM_INTERVAL_MS) { claim(mine) }
                ClaimResult.Rejected -> {
                    cancelRequest()
                    set(ui.copy(qr = QrStatus.REJECTED))
                }
                ClaimResult.NotFound, ClaimResult.BadSecret -> expired()
                ClaimResult.NotReady -> fail(PairingFailure.NOT_READY)
                is ClaimResult.Approved -> approved(result)
            }
        }
    }

    /** 요청이 끝났다(시간 지남·캐시에서 사라짐): 새 요청으로 바꾼다. 3번 바꾼 뒤에는 멈춘다. */
    private fun expired() {
        if (renewals >= MAX_RENEWALS) {
            cancelRequest()
            set(ui.copy(qr = QrStatus.TIMED_OUT, request = null, remainingSec = 0))
            return
        }
        renewals++
        newRequest(resetRenewals = false)
    }

    private fun approved(result: ClaimResult.Approved) {
        val school = ui.school ?: return
        // 학년·반은 서버가 돌려준 값(요청에 실은 값 그대로, 4장). 없거나 범위 밖이면 요청한 값.
        val grade = result.grade?.takeIf { it in 1..ClassChoices.MAX_GRADE } ?: ui.grade ?: return
        val klass = result.klass?.takeIf { it in 1..ClassChoices.MAX_CLASS } ?: ui.klass ?: return
        cancelRequest()
        val mine = gen
        set(ui.copy(qr = QrStatus.SAVING, grade = grade, klass = klass))
        background.run({ effects.save(school, result.token, grade, klass) }) { saved ->
            if (disposed || mine != gen) return@run
            if (!saved) return@run fail(PairingFailure.SAVE_FAILED)
            set(ui.copy(step = PairingStep.CONNECTED, request = null))
            effects.connected()
            schedule(mine, CONNECTED_SHOW_MS) { effects.showBoard() }
        }
    }

    private fun fail(kind: PairingFailure) {
        cancelRequest()
        set(ui.copy(step = PairingStep.FAILED, failure = kind, request = null))
    }

    private fun remaining(req: PairingRequest): Int {
        val ms = req.expiresAtMs - clock()
        return if (ms <= 0) 0 else ((ms + 999) / 1000).toInt()
    }

    private fun schedule(mine: Int, ms: Long, task: () -> Unit) {
        if (disposed) return
        lateinit var cancel: () -> Unit
        cancel = scheduler.postDelayed(ms) {
            timers.remove(cancel)
            if (!disposed && mine == gen) task()
        }
        timers += cancel
    }

    /** 진행 중인 요청·타이머를 모두 끝낸다. S도 버린다. */
    private fun cancelRequest() {
        gen++
        secret = null
        for (c in timers.toList()) c()
        timers.clear()
    }

    fun dispose() {
        disposed = true
        cancelRequest()
        searchTimer?.invoke()
    }

    private fun set(next: PairingUi) {
        ui = next
        if (!disposed) render(next)
    }

    companion object {
        const val SEARCH_DEBOUNCE_MS = 400L
        const val CLAIM_INTERVAL_MS = 3_000L
        const val TICK_MS = 1_000L
        const val BUSY_RETRY_MS = 10_000L
        const val CONNECTED_SHOW_MS = 3_000L
        const val MAX_RENEWALS = 3
        private val RETRYABLE = setOf(QrStatus.REJECTED, QrStatus.TIMED_OUT)

        /** `남은 시간 9:42`의 `9:42`. */
        fun formatRemaining(sec: Int): String {
            val s = sec.coerceAtLeast(0)
            return "${s / 60}:${(s % 60).toString().padStart(2, '0')}"
        }

        /** `4 8 2 7`처럼 한 칸씩 띄운 확인 숫자. */
        fun spacedCheck(check: String): String = check.toCharArray().joinToString(" ")
    }
}
