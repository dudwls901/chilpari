package kr.chilpari.board.poller

import java.time.Instant
import kotlin.random.Random
import kr.chilpari.board.logic.IncomingCall
import kr.chilpari.board.logic.NoticeRev
import kr.chilpari.board.logic.PollSchedule
import kr.chilpari.board.logic.ReceiveTracker
import kr.chilpari.board.logic.ReportAction
import kr.chilpari.board.logic.ReportPolicy
import kr.chilpari.board.logic.ServerClock
import kr.chilpari.board.logic.ReportResult as PolicyResult
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.net.Transport
import org.json.JSONObject

/**
 * 앱의 유일한 폴러·보고기(spec-poc2 3-4, 3-9). Android 클래스를 쓰지 않는다. 시계·전송·저장·알림은 포트로 받는다.
 *
 * 구동: 서비스는 스레드 하나에서 `runDue()`를 부르고, 돌려준 시간만큼 기다린 뒤 다시 부른다(직렬).
 * 이전 폴링 응답이 오기 전에는 다음 폴링을 보내지 않는다. 시험은 가짜 시계를 그만큼 앞으로 돌린다.
 *
 * 보고 규칙(절대 규칙 8):
 * - `RECEIVED`: 서버 시계로 만료되지 않은 새 호출을 받았을 때 호출 ID마다 한 번. 만료된 호출은 보고도 화면 건네기도 없다.
 * - `DISPLAYED`(`UNKNOWN`): 화면이 그렸다고 말하고([onScreenClaimsShown]) 호스트가 그려졌음을 확인해 준([onDrawConfirmed])
 *   호출 ID에만, 호출 ID마다 한 번. 자동 닫힘·터치 닫힘을 받는 함수는 이 클래스에 없다(보고 경로 자체가 없다).
 * - 같은 호출 ID의 같은 단계는 성공하면 다시 보내지 않고, 포기해도 다시 만들지 않으며, 동시에 두 번 날아가지 않는다.
 *
 * 토큰은 이 클래스에 없다(전송이 쥔다). 로그에는 오류 코드와 호출 ID 앞 8자만 남긴다.
 */
class BoardPoller(
    private val config: PollerConfig,
    private val transport: Transport,
    private val clock: PollerClock,
    private val storage: PollerStorage,
    private val log: BoardLog,
    private val random: Random = Random.Default,
    private val listener: PollerListener = object : PollerListener {},
    private val observer: PollerObserver = PollerObserver.NONE,
) {
    private enum class EntryState { QUEUED, DONE, DROPPED }

    private class ReportEntry(val callId: String, val stage: String, val displayState: String) {
        var state = EntryState.QUEUED
        var tries = 0
        var dueAt = 0L
        val key get() = "$callId:$stage"
    }

    private val lock = Any()
    private var running = false
    private var state = PollerState.RUNNING

    private var cursor: Long
    private var shownSeq: Long
    private var lastSeq: Long? = null
    private var noticeRev: String? = null // 마지막으로 받은 공지 번호(검사 통과한 것만). 화면이 새로 뜰 때 한 번 더 건넨다
    private var apiVersion: Int? = null // 마지막으로 받은 서버 apiVersion(0 이상 정수만). 화면 B4의 학교 서버 버전
    private var offsetMs = 0L
    private var failures = 0
    private var pollDueAt: Long
    private var tracker: ReceiveTracker

    private val known = BoundedSet<String>(KNOWN_CAP)
    private val retained = LinkedHashMap<String, Pair<Long, JSONObject>>()
    private val delivered = BoundedSet<String>(KNOWN_CAP)
    private val claimed = HashSet<String>()
    private val reports = LinkedHashMap<String, ReportEntry>()
    private val events = ArrayList<PollEvent>()

    init {
        shownSeq = storage.loadShownSeq().coerceAtLeast(0L)
        cursor = shownSeq
        tracker = ReceiveTracker(shownSeq)
        pollDueAt = clock.nowMs() + PollSchedule.withJitter(0L, random)
    }

    // ---- 구동 ----

    /**
     * 지금 할 일(기한이 된 보고, 폴링)을 하고, 다음 일까지 기다릴 ms를 돌려준다. 멈췄으면 [STOPPED].
     * 다른 스레드에서 겹쳐 부르면 아무것도 하지 않고 짧은 대기값을 돌려준다(폴링은 언제나 한 번에 하나).
     */
    fun runDue(): Long {
        synchronized(lock) {
            if (state != PollerState.RUNNING) return STOPPED
            if (running) return BUSY_WAIT_MS
            running = true
        }
        try {
            val attempted = HashSet<String>()
            while (true) {
                val entry = synchronized(lock) { nextDueReport(attempted) } ?: break
                attempted.add(entry.key)
                val result = transport.report(entry.callId, entry.stage, entry.displayState)
                synchronized(lock) { applyReportResult(entry, result) }
                if (synchronized(lock) { state } != PollerState.RUNNING) return STOPPED
            }
            val duePoll = synchronized(lock) { clock.nowMs() >= pollDueAt }
            if (duePoll) pollOnce()
        } finally {
            synchronized(lock) { running = false }
        }
        return synchronized(lock) { if (state != PollerState.RUNNING) STOPPED else waitMs() }
    }

    private fun pollOnce() {
        val (grade, classNo, atCursor) = synchronized(lock) { Triple(config.grade, config.classNo, cursor) }
        val startedAt = clock.nowMs()
        val result = transport.poll(grade, classNo, atCursor)
        val finishedAt = clock.nowMs()
        synchronized(lock) { applyPollResult(result, startedAt, finishedAt) }
    }

    private fun waitMs(): Long {
        val now = clock.nowMs()
        var due = pollDueAt
        for (e in reports.values) if (e.state == EntryState.QUEUED && isReportReady(e)) due = minOf(due, e.dueAt)
        return maxOf(0L, due - now)
    }

    // ---- 폴링 응답 ----

    private fun applyPollResult(result: ApiResult, startedAt: Long, finishedAt: Long) {
        if (!result.ok) {
            val error = result.error ?: "server_error"
            failures += 1
            observe { observer.onPoll(false, finishedAt - startedAt, error, null) }
            pushEvent(PollEvent(false, startedAt, finishedAt, emptyList(), null, null, null, error))
            log.log("poll failed error=$error failures=$failures")
            if (error == ERROR_BAD_TOKEN) {
                stopForReconnect()
                return
            }
            pollDueAt = nextPollAt(startedAt, finishedAt)
            return
        }
        failures = 0
        val body = result.body ?: JSONObject()
        val serverTime = body.opt("serverTime") as? String
        offsetMs = ServerClock.offsetMs(serverTime, finishedAt)
        val serverLastSeq = longOrNull(body.opt("lastSeq"))
        // 공지 번호는 호출 처리와 무관하다: 모양이 틀리면 없는 것으로 친다(검사는 NoticeRev). 글자 내용은 받지도 건네지도 않는다.
        val rev = NoticeRev.parse(body.opt("noticeRev"))
        if (rev != null) noticeRev = rev
        val api = apiVersionOf(body.opt("apiVersion"))
        if (api != null) apiVersion = api
        observe { observer.onPoll(true, finishedAt - startedAt, null, if (serverTime != null) offsetMs else null) }

        var reset = false
        if (serverLastSeq != null) {
            val behindStored = storage.discardShownSeqIfServerBehind(serverLastSeq)
            if (behindStored || serverLastSeq < maxOf(cursor, shownSeq)) {
                resetCursorLocked()
                reset = true
            }
            lastSeq = serverLastSeq
        }
        val serverCursor = longOrNull(body.opt("cursor"))
        if (!reset && serverCursor != null) cursor = serverCursor

        val incoming = ArrayList<IncomingCall?>()
        val rawById = HashMap<String, JSONObject>()
        val array = body.optJSONArray("calls")
        if (array != null) {
            for (i in 0 until array.length()) {
                val o = array.optJSONObject(i)
                val id = o?.opt("id") as? String
                if (o == null || id == null || id in known) continue
                incoming.add(IncomingCall(id, longOrNull(o.opt("seq")), o.opt("expiresAt") as? String))
                rawById[id] = o
            }
        }
        val now = finishedAt + offsetMs
        val receivedIds = tracker.receive(incoming, now)
        for (c in incoming) c?.id?.let { known.add(it) }
        val handOver = ArrayList<JSONObject>()
        for (id in receivedIds) {
            val raw = rawById[id] ?: continue
            handOver.add(raw)
            retained[id] = (longOrNull(raw.opt("seq")) ?: 0L) to raw
            while (retained.size > RETAIN_CAP) retained.remove(retained.keys.first())
            enqueueReport(id, STAGE_RECEIVED, "")
            observe { observer.onCallReceived(id) }
        }
        pushEvent(PollEvent(true, startedAt, finishedAt, handOver, serverCursor, serverLastSeq, serverTime, null, rev, api))
        pollDueAt = nextPollAt(startedAt, finishedAt)
    }

    private fun nextPollAt(startedAt: Long, finishedAt: Long): Long {
        val delay = PollSchedule.nextDelayMs(startedAt, finishedAt, config.intervalSec, failures)
        return finishedAt + PollSchedule.withJitter(delay, random)
    }

    private fun stopForReconnect() {
        state = PollerState.NEEDS_RECONNECT
        log.log("needs reconnect")
        listener.onNeedsReconnect()
    }

    /** 코드를 다시 넣은 뒤 서비스가 새 전송으로 바꿔 끼우고 부른다. 폴링이 곧바로 다시 시작한다. */
    fun resume() = synchronized(lock) {
        if (state == PollerState.NEEDS_RECONNECT) {
            state = PollerState.RUNNING
            failures = 0
            pollDueAt = clock.nowMs()
        }
    }

    // ---- 보고 ----

    private fun enqueueReport(callId: String, stage: String, displayState: String) {
        val key = "$callId:$stage"
        if (key in reports) return // 호출 ID마다 단계마다 한 번만 만든다(성공·포기한 것도 다시 만들지 않는다)
        reports[key] = ReportEntry(callId, stage, displayState).also { it.dueAt = clock.nowMs() }
        if (reports.size > REPORT_CAP) {
            val finished = reports.values.firstOrNull { it.state != EntryState.QUEUED }
            if (finished != null) reports.remove(finished.key)
        }
    }

    /** DISPLAYED는 같은 호출의 RECEIVED가 끝날 때까지(성공이든 포기든) 기다린다. */
    private fun isReportReady(e: ReportEntry): Boolean {
        if (e.stage != STAGE_DISPLAYED) return true
        val received = reports["${e.callId}:$STAGE_RECEIVED"] ?: return true
        return received.state != EntryState.QUEUED
    }

    private fun nextDueReport(attempted: Set<String>): ReportEntry? {
        val now = clock.nowMs()
        return reports.values.firstOrNull {
            it.state == EntryState.QUEUED && it.key !in attempted && it.dueAt <= now && isReportReady(it)
        }
    }

    private fun applyReportResult(entry: ReportEntry, result: ApiResult) {
        entry.tries += 1
        val outcome = if (result.isNetworkFailure) PolicyResult.NoResponse else PolicyResult.Response(result.ok, result.error)
        when (ReportPolicy.decide(outcome, entry.tries)) {
            ReportAction.DONE -> {
                entry.state = EntryState.DONE
                observe { observer.onReport(entry.callId, entry.stage, ReportOutcome.OK) }
            }
            ReportAction.RETRY -> {
                entry.dueAt = clock.nowMs() + ReportPolicy.retryDelayMs(entry.tries)
                observe { observer.onReport(entry.callId, entry.stage, ReportOutcome.RETRY) }
            }
            ReportAction.DROP -> {
                entry.state = EntryState.DROPPED
                observe { observer.onReport(entry.callId, entry.stage, ReportOutcome.DROPPED) }
                log.log("report id=" + entry.callId.take(ID_LOG_CHARS) + " stage=${entry.stage} dropped tries=${entry.tries}")
                if (result.error == ERROR_BAD_TOKEN) stopForReconnect()
            }
        }
    }

    // ---- 화면과의 접점(다리 객체가 부른다) ----

    /**
     * 화면이 떴고 이 순번 이후부터 받겠다는 알림(`pageReady`). 커서를 맞추고, 쌓여 있던 사건과 화면의 '그렸다' 주장을 버리고,
     * 아직 띄우지 않았고 만료되지 않은 호출(순번이 [shownSeq] 초과)을 한 번 더 건넨다. 서버에는 아무것도 보내지 않는다.
     */
    fun onPageReady(pageShownSeq: Long) = synchronized(lock) {
        shownSeq = pageShownSeq.coerceAtLeast(0L)
        cursor = shownSeq
        tracker = ReceiveTracker(shownSeq)
        events.clear()
        claimed.clear()
        delivered.clear() // 새 화면은 아직 아무것도 받지 못했다
        val now = clock.nowMs()
        val again = retained.values.filter { (seq, raw) ->
            seq > shownSeq && !ServerClock.isExpired(raw.opt("expiresAt") as? String, now + offsetMs)
        }.sortedBy { it.first }.map { it.second }
        retained.entries.removeAll { it.value.first <= shownSeq }
        if (again.isNotEmpty()) {
            val serverNow = Instant.ofEpochMilli(now + offsetMs).toString()
            events.add(PollEvent(true, now, now, again, cursor, lastSeq, serverNow, null, noticeRev, apiVersion))
        }
    }

    /** 화면이 가져가는 사건(`takeEvents`). 가져가면 비운다. 가져간 호출만 '그렸다'를 주장할 수 있다. */
    fun takeEvents(): List<PollEvent> = synchronized(lock) {
        val out = ArrayList(events)
        events.clear()
        for (e in out) for (c in e.calls) (c.opt("id") as? String)?.let { delivered.add(it) }
        out
    }

    /** `takeEvents`의 JSON 문자열 모양(배열). */
    fun takeEventsJson(): String {
        val a = org.json.JSONArray()
        takeEvents().forEach { a.put(it.toJson()) }
        return a.toString()
    }

    /** 화면이 띄운 마지막 순번을 알린다(`saveShownSeq`). 저장하고 이어 받기 기준으로 쓴다. */
    fun saveShownSeq(seq: Long) = synchronized(lock) {
        if (seq < 0) return@synchronized
        shownSeq = seq
        storage.saveShownSeq(seq)
        retained.entries.removeAll { it.value.first <= seq }
    }

    /** 화면이 서버 순번이 되돌아간 것을 알아챘다(`resetCursor`). 커서와 기억한 순번을 0으로. */
    fun resetCursor() = synchronized(lock) { resetCursorLocked() }

    private fun resetCursorLocked() {
        cursor = 0
        shownSeq = 0
        storage.saveShownSeq(0)
        tracker = ReceiveTracker(0)
        retained.clear()
        claimed.clear()
    }

    /**
     * 화면(JS)이 호출을 그렸다고 한 말(`reportShown`). **이것만으로는 서버에 아무것도 보내지 않는다.**
     * 이 폴러가 화면에 건넨 호출일 때만 기록한다.
     */
    fun onScreenClaimsShown(callId: String): ConfirmResult = synchronized(lock) {
        if (state != PollerState.RUNNING) return ConfirmResult.STOPPED
        if (callId !in delivered) return ConfirmResult.NOT_DELIVERED
        claimed.add(callId)
        ConfirmResult.ACCEPTED
    }

    /**
     * 호스트가 '창이 보이고 그려졌다'를 확인한 뒤에만 부른다(`DisplayGate`). 화면이 그렸다고 말한 호출이고 아직
     * `DISPLAYED`를 만들지 않았을 때만 호출 ID마다 한 번 `DISPLAYED`(`UNKNOWN`) 보고를 만든다.
     */
    fun onDrawConfirmed(callId: String): ConfirmResult {
        val result = synchronized(lock) {
            if (state != PollerState.RUNNING) return@synchronized ConfirmResult.STOPPED
            if (callId !in delivered) return@synchronized ConfirmResult.NOT_DELIVERED
            if (!claimed.contains(callId)) return@synchronized ConfirmResult.NOT_CLAIMED
            if ("$callId:$STAGE_DISPLAYED" in reports) return@synchronized ConfirmResult.ALREADY_REPORTED
            enqueueReport(callId, STAGE_DISPLAYED, DISPLAY_STATE_UNKNOWN)
            ConfirmResult.ACCEPTED
        }
        if (result == ConfirmResult.ACCEPTED) listener.onWorkAvailable()
        return result
    }

    fun status(): PollerStatus = synchronized(lock) {
        PollerStatus(state, cursor, shownSeq, failures, reports.values.count { it.state == EntryState.QUEUED }, events.size)
    }

    // ---- 사건 목록(상한 있음) ----

    /** 호출이 없는 poll 상태는 최신 하나만 남기고, 호출이 든 사건은 떨어뜨리지 않는다. */
    private fun pushEvent(e: PollEvent) {
        events.removeAll { it.calls.isEmpty() }
        events.add(e)
    }

    /** 관찰자의 오류는 폴링에 번지지 않는다(예외 문구도 남기지 않는다). */
    private inline fun observe(block: () -> Unit) {
        try {
            block()
        } catch (e: Exception) {
            // 삼킨다
        }
    }

    /** `apiVersion` 칸: 0..9999 정수만(글자·소수·음수는 없는 것으로). 원본 규칙: core/version.js serverApiOf. */
    internal fun apiVersionOf(v: Any?): Int? = longOrNull(v)?.takeIf { it in 0L..9999L }?.toInt()

    private fun longOrNull(v: Any?): Long? = (v as? Number)?.takeIf { it.toDouble() == Math.floor(it.toDouble()) }?.toLong()

    /** 넣은 순서대로 오래된 것부터 잊는 집합. */
    private class BoundedSet<T>(private val cap: Int) {
        private val items = LinkedHashSet<T>()
        operator fun contains(v: T) = v in items
        fun add(v: T) {
            items.add(v)
            while (items.size > cap) items.remove(items.first())
        }
        fun clear() = items.clear()
    }

    companion object {
        const val STOPPED = -1L
        private const val BUSY_WAIT_MS = 100L
        const val STAGE_RECEIVED = "RECEIVED"
        const val STAGE_DISPLAYED = "DISPLAYED"
        const val DISPLAY_STATE_UNKNOWN = "UNKNOWN"
        const val ERROR_BAD_TOKEN = "bad_token"
        private const val ID_LOG_CHARS = 8
        private const val KNOWN_CAP = 2000
        private const val RETAIN_CAP = 200
        private const val REPORT_CAP = 1000
    }
}
