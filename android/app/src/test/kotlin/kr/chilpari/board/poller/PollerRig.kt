package kr.chilpari.board.poller

import java.time.Instant
import kotlin.random.Random
import kr.chilpari.board.net.ApiResult
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.net.Transport
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** 가짜 시계. 시험은 이것만 앞으로 돌린다(실제로 기다리지 않는다). */
class FakeClock(var now: Long = 1_796_893_200_000L) : PollerClock {
    override fun nowMs(): Long = now

    fun advance(ms: Long) {
        now += ms
    }
}

class FakeStorage(var shown: Long = 0L) : PollerStorage {
    val saves = mutableListOf<Long>()

    override fun loadShownSeq(): Long = shown

    override fun saveShownSeq(seq: Long) {
        saves.add(seq)
        shown = seq
    }

    override fun discardShownSeqIfServerBehind(serverLastSeq: Long): Boolean {
        if (serverLastSeq >= shown) return false
        shown = 0
        return true
    }
}

class RecordingListener : PollerListener {
    var reconnects = 0
    var work = 0

    override fun onNeedsReconnect() {
        reconnects += 1
    }

    override fun onWorkAvailable() {
        work += 1
    }
}

val ZeroRandom: Random = object : Random() {
    override fun nextBits(bitCount: Int): Int = 0
}

/** 가짜 토큰 표지(시험 전용, 실제 값이 아님). 전송의 toString에만 일부러 넣어, 폴러가 전송을 글로 찍으면 잡히게 한다. */
val FAKE_TOKEN_MARK: String = "tok-" + "0123456789abcdef".repeat(4)

/** 보고 시도 한 번의 기록. */
data class Attempt(val at: Long, val callId: String, val stage: String, val displayState: String, val ok: Boolean)

/** 시트 하나와 보드 토큰 하나를 가진 가짜 서버(서버 시계는 기기 시계 + skewMs). 이름은 가명이다. */
class FakeServer(private val clock: FakeClock, var skewMs: Long = 0L) : Transport {
    class Call(val id: String, val seq: Long, val grade: Int, val klass: Int, val expiresAtMs: Long)

    val calls = ArrayList<Call>()
    private var seqCounter = 0L
    private var idCounter = 0L // 시트를 비워도 호출 ID는 겹치지 않는다
    var validToken = true
    var serveExpired = false
    var ignoreCursor = false
    var pollLatencyMs = 0L
    var reportLatencyMs = 0L
    val pollScript = ArrayDeque<ApiResult>()
    var reportScript: (String, String, Int) -> ApiResult? = { _, _, _ -> null }
    var onPoll: (() -> Unit)? = null
    /** 응답에 싣는 공지 번호(null이면 필드 없음). 값의 형은 아무거나 줄 수 있다(이상한 값 시험용). */
    var noticeRev: Any? = null
    /** 응답에 싣는 apiVersion(null이면 필드 없음). 값의 형은 아무거나. */
    var apiVersion: Any? = null

    val reportAttempts = mutableListOf<Attempt>()
    val pollStarts = mutableListOf<Long>()
    val pollEnds = mutableListOf<Long>()
    val pollCursors = mutableListOf<Long>()
    val servedUnexpired = HashMap<String, Boolean>()
    private val attemptCount = HashMap<String, Int>()
    private var inFlight = 0
    var maxInFlight = 0
        private set

    fun serverNow(): Long = clock.now + skewMs

    override fun toString(): String = "FakeServer(token=$FAKE_TOKEN_MARK)"

    fun addCall(expiresInMs: Long = 600_000L, grade: Int = 2, klass: Int = 5): Call {
        seqCounter += 1
        idCounter += 1
        return Call("%032x".format(idCounter + 0xA0000L), seqCounter, grade, klass, serverNow() + expiresInMs).also { calls.add(it) }
    }

    fun clearSheet() {
        calls.clear()
        seqCounter = 0
    }

    private fun enter() {
        inFlight += 1
        maxInFlight = maxOf(maxInFlight, inFlight)
    }

    private fun json(s: String) = ApiResult.fromJson(JSONObject(s))

    private fun err(code: String) = json("""{"ok":false,"error":"$code"}""")

    private fun callJson(c: Call): JSONObject = JSONObject().put("id", c.id).put("seq", c.seq).put("type", "STUDENT")
        .put("number", 3).put("name", "별하율").put("message", "준비물").put("place", "과학실")
        .put("expiresAt", Instant.ofEpochMilli(c.expiresAtMs).toString())

    override fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult {
        enter()
        try {
            pollStarts.add(clock.now)
            pollCursors.add(cursor)
            onPoll?.invoke()
            clock.advance(pollLatencyMs)
            pollEnds.add(clock.now)
            pollScript.removeFirstOrNull()?.let { return it }
            if (!validToken) return err("bad_token")
            val lastSeq = calls.maxOfOrNull { it.seq } ?: 0L
            val now = serverNow()
            val rows = if (lastSeq <= cursor && !ignoreCursor) {
                emptyList()
            } else {
                calls.filter {
                    it.grade == grade && it.klass == classNo && (ignoreCursor || it.seq > cursor) && (serveExpired || it.expiresAtMs >= now)
                }
            }
            rows.forEach { servedUnexpired.putIfAbsent(it.id, it.expiresAtMs >= now) }
            val arr = JSONArray().also { a -> rows.forEach { a.put(callJson(it)) } }
            val outCursor = if (lastSeq <= cursor && !ignoreCursor) cursor else maxOf(cursor, lastSeq)
            return ApiResult.fromJson(
                JSONObject().put("ok", true).put("calls", arr).put("cursor", outCursor).put("lastSeq", lastSeq)
                    .put("serverTime", Instant.ofEpochMilli(now).toString())
                    .also { o -> noticeRev?.let { o.put("noticeRev", it) } }
                    .also { o -> apiVersion?.let { o.put("apiVersion", it) } },
            )
        } finally {
            inFlight -= 1
        }
    }

    override fun report(callId: String, stage: String, displayState: String): ApiResult {
        enter()
        try {
            val key = "$callId:$stage"
            val n = (attemptCount[key] ?: 0) + 1
            attemptCount[key] = n
            val at = clock.now
            clock.advance(reportLatencyMs)
            val result = reportScript(callId, stage, n)
                ?: if (!validToken) err("bad_token") else json("""{"ok":true,"status":"${if (stage == "RECEIVED") "BOARD_RECEIVED" else "DISPLAY_ATTEMPTED"}"}""")
            reportAttempts.add(Attempt(at, callId, stage, displayState, result.ok))
            return result
        } finally {
            inFlight -= 1
        }
    }

    companion object {
        fun ok(): ApiResult = ApiResult.fromJson(JSONObject("""{"ok":true,"status":"BOARD_RECEIVED"}"""))

        fun error(code: String): ApiResult = ApiResult.fromJson(JSONObject("""{"ok":false,"error":"$code"}"""))
    }
}

/** 시험 장치 한 벌: 가짜 시계·서버·저장소와 폴러, 그리고 화면·호스트 역할을 하는 도우미. */
class Rig(shownSeq: Long = 0L, skewMs: Long = 0L, intervalSec: Int = 3) {
    val clock = FakeClock()
    val server = FakeServer(clock, skewMs)
    val storage = FakeStorage(shownSeq)
    val listener = RecordingListener()
    val logs = mutableListOf<String>()
    val poller = BoardPoller(PollerConfig(2, 5, intervalSec), server, clock, storage, BoardLog { logs.add(it) }, ZeroRandom, listener)

    /** 화면이 가져간 호출 ID와 시각. */
    val handed = LinkedHashMap<String, Long>()
    val handedCalls = mutableListOf<JSONObject>()

    /** 호스트가 확인해 폴러가 받아들인 시각. */
    val confirmedAt = HashMap<String, Long>()
    val claimedAt = HashMap<String, Long>()

    /** 지정한 시간만큼 가짜 시계를 돌리며 구동 루프를 돈다(처음에 한 번은 반드시 돈다). */
    fun run(ms: Long) {
        val end = clock.now + ms
        do {
            val wait = poller.runDue()
            if (wait == BoardPoller.STOPPED) {
                clock.now = maxOf(clock.now, end)
                return
            }
            clock.advance(minOf(maxOf(wait, 1L), maxOf(end - clock.now, 1L)))
        } while (clock.now < end)
    }

    fun take(): List<PollEvent> {
        val ev = poller.takeEvents()
        for (e in ev) for (c in e.calls) {
            val id = c.getString("id")
            handed.putIfAbsent(id, clock.now)
            handedCalls.add(c)
        }
        return ev
    }

    fun takeCalls(): List<String> = take().flatMap { e -> e.calls.map { it.getString("id") } }

    fun claim(id: String): ConfirmResult = poller.onScreenClaimsShown(id).also { if (it == ConfirmResult.ACCEPTED) claimedAt.putIfAbsent(id, clock.now) }

    fun confirm(id: String): ConfirmResult = poller.onDrawConfirmed(id).also { if (it == ConfirmResult.ACCEPTED) confirmedAt.putIfAbsent(id, clock.now) }

    /** 정상 경로: 화면이 그렸다고 말하고 호스트가 확인한다. */
    fun show(id: String) {
        assertEquals(ConfirmResult.ACCEPTED, claim(id))
        assertEquals(ConfirmResult.ACCEPTED, confirm(id))
    }

    fun attempts(stage: String? = null, id: String? = null) =
        server.reportAttempts.filter { (stage == null || it.stage == stage) && (id == null || it.callId == id) }

    fun successes(stage: String, id: String) = attempts(stage, id).count { it.ok }

    /** 모든 시험 행이 지켜야 하는 불변식. */
    fun checkInvariants() {
        val byKey = server.reportAttempts.groupBy { it.callId to it.stage }
        for ((key, list) in byKey) {
            assertTrue("한 번 성공한 보고를 다시 보냄 $key", list.indexOfFirst { it.ok }.let { it < 0 || it == list.size - 1 })
            assertTrue("재시도는 3번까지 $key", list.size <= 3)
            if (key.second == "DISPLAYED") {
                // 불변식: DISPLAYED 보고 => 화면이 그렸다고 하고 호스트가 확인해 폴러가 받아들인 호출이어야 하고, 그 확인은 보고보다 앞선다
                val claim = claimedAt[key.first]
                val confirm = confirmedAt[key.first]
                assertTrue("확인 없는 DISPLAYED ${key.first.take(8)}", claim != null && confirm != null && claim <= confirm)
                assertTrue("확인보다 앞선 DISPLAYED", list.all { it.at >= confirm!! })
                assertTrue("화면에 건네지 않은 호출의 DISPLAYED", key.first in handed)
                assertTrue("표시상태가 UNKNOWN이 아님", list.all { it.displayState == "UNKNOWN" })
            }
            if (key.second == "RECEIVED") {
                assertTrue("만료된 호출의 RECEIVED ${key.first.take(8)}", server.servedUnexpired[key.first] == true)
            }
        }
        for (id in handed.keys) assertTrue("만료된 호출을 화면에 건넴", server.servedUnexpired[id] == true)
        for ((id, n) in server.reportAttempts.groupingBy { it.callId }.eachCount()) {
            assertTrue("단계 밖 보고 $id $n", server.reportAttempts.filter { it.callId == id }.all { it.stage == "RECEIVED" || it.stage == "DISPLAYED" })
        }
        assertTrue("요청이 겹침", server.maxInFlight <= 1)
        assertTrue("폴링이 겹침", server.pollStarts.indices.all { i -> i == 0 || server.pollStarts[i] >= server.pollEnds[i - 1] })
        val text = logs.joinToString("\n") + poller.status().toString()
        for (secret in listOf(FAKE_TOKEN_MARK, "별하율", "과학실", "준비물")) {
            assertTrue("로그·상태에 비밀·호출 내용이 있음: $secret", !text.contains(secret))
        }
    }
}
