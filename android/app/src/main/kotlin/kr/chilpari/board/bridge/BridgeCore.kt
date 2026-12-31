package kr.chilpari.board.bridge

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.poller.ConfirmResult
import org.json.JSONArray
import org.json.JSONObject

/**
 * 다리의 규칙과 안전을 한 곳에 둔 순수 Kotlin 로직(spec-poc2 3-3, 3-9). Android 클래스를 쓰지 않아 JVM에서 시험한다.
 * 화면이 부르는 13개 함수의 본체이고, [BoardBridge]가 `@JavascriptInterface`로 얇게 감싸 연다.
 *
 * - 인자는 모두 검사하고 잘못된 것은 조용히 무시한다(호출 ID는 32자 소문자 16진수, `repeat` 1..5, 문장 길이 상한).
 * - 토큰·주소는 어떤 응답에도 없다. 설정은 학년·반·순번 타입만 받는다. 단 하나, [getInfoToken]만 급식·학사일정용 토큰을 주고
 *   그 값은 로그에도 남기지 않는다(주소는 어디에도 없다).
 * - `DISPLAYED`는 화면이 '그렸다'고 하고([reportShown]) [DisplayGate]가 참을 준 호출에만, 호출 ID마다 한 번 넘긴다.
 * - 포트가 예외를 던져도 화면(JS)에는 전하지 않고 오류 코드만 로그에 남긴다.
 * - 로그에는 호출 ID 앞 8자와 오류 코드만 남긴다. 문장·이름은 남기지 않는다.
 * - poll 사건 목록(최신 상태 하나만, 호출은 보존)과 재로드 때 다시 건네기는 폴러가 맡고, 여기서는 음성 사건만 쌓는다.
 */
class BridgeCore(
    private val poller: PollerPort,
    private val gate: DisplayGate,
    private val speech: SpeechPort,
    private val host: HostPort,
    private val appInfo: AppInfoPort,
    private val settings: ScreenSettingsSource,
    private val log: BoardLog,
    private val infoToken: InfoTokenSource = InfoTokenSource { null },
    private val examSnapshot: ExamSnapshotPort = ExamSnapshotPort { },
) {
    private val lock = Any()
    private var generation = 0L
    private val pending = HashSet<String>()
    private val forwarded = BoundedIds(FORWARDED_CAP)
    private val speechEvents = ArrayDeque<JSONObject>()

    // ---- 화면이 부르는 함수 ----

    /**
     * `{"grade":..,"class":..}`(순번이 0보다 크면 `shownSeq`도, QR로 고른 학교 이름이 있으면 `schoolName`도) 또는 설정이 없으면 null.
     * 토큰·주소는 없다. 학교 이름은 머리줄 표시용이고 [plainSchoolName]으로 다듬은 글자만 싣는다.
     */
    fun getSettings(): String? {
        val s = guarded("getSettings") { settings.read() } ?: return null
        val o = JSONObject().put("grade", s.grade).put("class", s.klass)
        if (s.shownSeq > 0) o.put("shownSeq", s.shownSeq)
        plainSchoolName(s.schoolName)?.let { o.put("schoolName", it) }
        return o.toString()
    }

    fun pageReady(shownSeq: Long) {
        if (!validSeq(shownSeq)) return bad("pageReady")
        synchronized(lock) {
            generation += 1 // 이전 화면을 위해 기다리던 게이트 응답은 버린다
            pending.clear()
            speechEvents.clear() // 이전 화면이 보던 음성 상태는 새 화면에 의미가 없다
        }
        guarded("pageReady") { poller.onPageReady(shownSeq) }
    }

    /** 사건 배열의 JSON 문자열. 가져가면 비운다. */
    fun takeEvents(): String {
        val out = JSONArray()
        val polls = guarded("takeEvents") { poller.takePollEvents() } ?: emptyList()
        polls.forEach { out.put(it) }
        synchronized(lock) {
            speechEvents.forEach { out.put(it) }
            speechEvents.clear()
        }
        return out.toString()
    }

    fun reportShown(callId: String) {
        if (!validId(callId)) return bad("reportShown")
        val gen: Long
        synchronized(lock) {
            if (callId in forwarded || callId in pending) return
            gen = generation
        }
        val claim = guarded("reportShown") { poller.claimShown(callId) } ?: return
        if (claim != ConfirmResult.ACCEPTED) return note("reportShown", callId, "claim_" + claim.name.lowercase())
        val first = synchronized(lock) { generation == gen && pending.add(callId) }
        if (!first) return
        try {
            gate.confirmDrawn(callId) { drawn -> onGate(callId, gen, drawn) }
        } catch (e: Exception) {
            synchronized(lock) { pending.remove(callId) }
            note("reportShown", callId, "gate_error")
        }
    }

    fun saveShownSeq(seq: Long) {
        if (!validSeq(seq)) return bad("saveShownSeq")
        guarded("saveShownSeq") { poller.saveShownSeq(seq) }
    }

    fun resetCursor() {
        guarded("resetCursor") { poller.resetCursor() }
    }

    fun speak(callId: String, text: String, repeat: Int) {
        if (!validId(callId) || text.isBlank() || text.length > TEXT_MAX || repeat !in REPEAT_MIN..REPEAT_MAX) return bad("speak")
        guarded("speak") { speech.speak(callId, text, repeat) }
    }

    fun stopSpeech() {
        guarded("stopSpeech") { speech.stop() }
    }

    fun setCallVisible(visible: Boolean) {
        guarded("setCallVisible") { host.setCallVisible(visible) }
    }

    /** B4와 바닥 줄에 보일 값(JSON 문자열). 정해 둔 14개 항목만(2026-12-31 WebView 버전·패키지 더함), 모양이 맞는 값만 싣는다. 없으면 `{}`. */
    fun getAppInfo(): String {
        val info = guarded("getAppInfo") { appInfo.info() } ?: return "{}"
        val o = JSONObject()
        info.appVersion?.takeIf(::validInfoText)?.let { o.put("appVersion", it) }
        info.androidVersion?.takeIf(::validInfoText)?.let { o.put("androidVersion", it) }
        info.apiLevel?.takeIf(::validInfoText)?.let { o.put("apiLevel", it) }
        info.overlayPermission?.let { o.put("overlayPermission", it) }
        info.batteryOptimizationExempt?.let { o.put("batteryOptimizationExempt", it) }
        info.notificationPermission?.let { o.put("notificationPermission", it) }
        info.soundState?.takeIf(::validInfoText)?.let { o.put("soundState", it) }
        info.voiceState?.takeIf(::validInfoText)?.let { o.put("voiceState", it) }
        info.hostMode?.takeIf(::validInfoText)?.let { o.put("hostMode", it) }
        info.mediaVolume?.takeIf { VOLUME_RE.matches(it) }?.let { o.put("mediaVolume", it) }
        info.notificationVolume?.takeIf { VOLUME_RE.matches(it) }?.let { o.put("notificationVolume", it) }
        info.appUpdate?.let { o.put("appUpdate", it) }
        info.webViewVersion?.takeIf(::validInfoText)?.let { o.put("webViewVersion", it) }
        info.webViewPackage?.takeIf(::validInfoText)?.let { o.put("webViewPackage", it) }
        return o.toString()
    }

    /**
     * 급식·학사일정(`boardInfo`)을 부를 때 쓸 토큰. 화면은 이 값을 메모리에만 두고 한 번 쓴 뒤 버린다.
     * 저장된 연결 코드가 없거나 읽지 못하거나 토큰 모양(64자 소문자 16진수)이 아니면 null(화면은 급식을 숨긴다).
     * 이 함수가 아닌 곳으로는 토큰이 나가지 않는다. 로그에는 오류 코드만 남고 값은 남지 않는다.
     */
    fun getInfoToken(): String? {
        val t = guarded("getInfoToken") { infoToken.read() } ?: return null
        return t.takeIf { TOKEN_RE.matches(it) }
    }

    fun openSettings() {
        guarded("openSettings") { host.openSettings() }
    }

    /**
     * 시험 화면 스냅숏(시험 화면 2판)을 앱 전용 저장소에 둔다. 빈 글자면 지운다. 이 칠판 학년·반의 것만 받는다([ExamSnapshotRules]).
     * 결시생 이름이 들어 있으므로 내용은 로그에 남기지 않는다(버렸다는 것만).
     */
    fun saveExamSnapshot(text: String?) {
        val screen = guarded("saveExamSnapshot") { settings.read() }
        when (ExamSnapshotRules.judge(text, screen)) {
            ExamSnapshotRules.Verdict.STORE -> guarded("saveExamSnapshot") { examSnapshot.save(text) }
            ExamSnapshotRules.Verdict.CLEAR -> guarded("saveExamSnapshot") { examSnapshot.save(null) }
            ExamSnapshotRules.Verdict.REJECT -> bad("saveExamSnapshot")
        }
    }

    // ---- 음성 이슈(#67)가 부르는 접점 ----

    /** 음성 상태를 사건으로 쌓는다(`start`/`done`/`error`/`novoice`). 모르는 상태·잘못된 ID는 버린다. */
    fun onSpeechEvent(callId: String, state: String) {
        if (!validId(callId) || state !in SPEECH_STATES) return bad("onSpeechEvent")
        synchronized(lock) {
            speechEvents.addLast(JSONObject().put("type", "speech").put("callId", callId).put("state", state))
            while (speechEvents.size > SPEECH_CAP) speechEvents.removeFirst()
        }
    }

    // ---- 내부 ----

    private fun onGate(callId: String, gen: Long, drawn: Boolean) {
        val current = synchronized(lock) {
            if (generation != gen || callId !in pending) return@synchronized false
            pending.remove(callId)
            true
        }
        if (!current) return // 화면이 다시 떴거나 같은 확인이 두 번 왔다
        if (!drawn) return note("gate", callId, "not_drawn") // 서버에는 RECEIVED까지만 남는다
        val result = guarded("gate") { poller.confirmDrawn(callId) } ?: return
        if (result == ConfirmResult.ACCEPTED || result == ConfirmResult.ALREADY_REPORTED) {
            synchronized(lock) { forwarded.add(callId) }
        }
        note("gate", callId, result.name.lowercase())
    }

    private fun <T> guarded(fn: String, block: () -> T): T? = try {
        block()
    } catch (e: Exception) {
        log.log("bridge fn=$fn error=port_error")
        null
    }

    private fun bad(fn: String) = log.log("bridge fn=$fn error=bad_arg")

    private fun note(fn: String, callId: String, code: String) =
        log.log("bridge fn=$fn id=${callId.take(ID_LOG_CHARS)} code=$code")

    private class BoundedIds(private val cap: Int) {
        private val items = LinkedHashSet<String>()
        operator fun contains(v: String) = v in items
        fun add(v: String) {
            items.add(v)
            while (items.size > cap) items.remove(items.first())
        }
    }

    companion object {
        const val TEXT_MAX = 300
        const val REPEAT_MIN = 1
        const val REPEAT_MAX = 5
        const val SPEECH_CAP = 32
        private const val FORWARDED_CAP = 2000
        private const val ID_LOG_CHARS = 8
        private const val MAX_SEQ = 9_007_199_254_740_991L // JS가 정수로 다룰 수 있는 한계
        private val SPEECH_STATES = setOf("start", "done", "error", "novoice")
        private val TOKEN_RE = Regex("^[0-9a-f]{64}$")
        private val ID_RE = Regex("^[0-9a-f]{32}$")
        private val INFO_RE = Regex("^[A-Za-z0-9 ._+\\-]{1,40}$") // 화면이 읽는 모양과 같다
        private val VOLUME_RE = Regex("^[0-9]{1,3}/[0-9]{1,3}$") // 음량 n/max

        fun validId(id: String): Boolean = ID_RE.matches(id)

        /** 학교 이름의 최대 글자 수(화면도 같은 길이로 자른다). */
        const val SCHOOL_NAME_MAX = 20

        /** 제어 문자·줄바꿈을 빼고 앞뒤 공백을 걷어 [SCHOOL_NAME_MAX]자로 자른다. 남는 글자가 없으면 null(싣지 않는다). */
        fun plainSchoolName(raw: String?): String? {
            if (raw == null) return null
            val clean = raw.replace(Regex("\\s+"), " ") // 줄바꿈·탭은 빈칸 하나로
                .filterNot { Character.isISOControl(it) || Character.getType(it) == Character.FORMAT.toInt() }
                .replace(Regex(" {2,}"), " ").trim()
            val cut = clean.take(SCHOOL_NAME_MAX).let { if (it.isNotEmpty() && it.last().isHighSurrogate()) it.dropLast(1) else it }
            return cut.trim().takeIf { it.isNotEmpty() }
        }

        private fun validSeq(seq: Long) = seq in 0..MAX_SEQ

        private fun validInfoText(s: String) = INFO_RE.matches(s)
    }
}
