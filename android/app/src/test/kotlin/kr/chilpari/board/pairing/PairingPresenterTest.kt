package kr.chilpari.board.pairing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 가상 시계와 늦게 할 일. [advance]로 시간을 흘린다. */
internal class VirtualTime : PairingScheduler {
    var now = 1_000_000L
    private class Task(val at: Long, val seq: Int, val run: () -> Unit, var cancelled: Boolean = false)
    private val tasks = mutableListOf<Task>()
    private var seq = 0

    override fun postDelayed(ms: Long, task: () -> Unit): () -> Unit {
        val t = Task(now + ms, seq++, task)
        tasks += t
        return { t.cancelled = true }
    }

    fun advance(ms: Long) {
        val end = now + ms
        while (true) {
            val next = tasks.filter { !it.cancelled && it.at <= end }.minWithOrNull(compareBy({ it.at }, { it.seq })) ?: break
            tasks.remove(next)
            now = next.at
            next.run()
        }
        now = end
    }

    fun pending(): Int = tasks.count { !it.cancelled }
}

/** 일을 곧바로 하고 결과도 곧바로 돌려준다. */
internal object ImmediateBackground : PairingBackground {
    override fun <T> run(work: () -> T, done: (T) -> Unit) = done(work())
}

internal class FakeNet : PairingNetwork {
    var searchResult: SearchResult = SearchResult.Ok(listOf(SAMPLE))
    var classesResult: List<Pair<Int, Int>>? = listOf(1 to 1, 1 to 2, 1 to 3, 2 to 1)
    val startResults = ArrayDeque<StartResult>()
    val claimResults = ArrayDeque<ClaimResult>()
    val searches = mutableListOf<String>()
    val starts = mutableListOf<List<Any>>()
    val claims = mutableListOf<Pair<String, String>>()
    private var n = 0

    override fun search(query: String): SearchResult {
        searches += query
        return searchResult
    }

    override fun classes(serverUrl: String): List<Pair<Int, Int>>? = classesResult

    override fun start(serverUrl: String, h: String, grade: Int, klass: Int): StartResult {
        starts += listOf(serverUrl, h, grade, klass)
        n++
        return startResults.removeFirstOrNull() ?: StartResult.Ok("R${n}abcdefghijklmno", "48${n}7".take(4).padEnd(4, '0'), "https://script.example.test/exec?page=approve&r=R$n", 600)
    }

    override fun claim(serverUrl: String, r: String, s: String): ClaimResult {
        claims += r to s
        return claimResults.removeFirstOrNull() ?: ClaimResult.Waiting
    }

    companion object {
        val SAMPLE = School("샘플중학교", "OO교육청", "중학교", "https://script.example.test/exec")
    }
}

internal class FakeEffects : PairingEffects {
    var saveOk = true
    val saved = mutableListOf<List<Any>>()
    var connected = 0
    var board = 0
    var codeSettings = 0

    override fun save(school: School, token: String, grade: Int, klass: Int): Boolean {
        saved += listOf(school.url, token, grade, klass)
        return saveOk
    }

    override fun connected() { connected++ }

    override fun showBoard() { board++ }

    override fun openCodeSettings() { codeSettings++ }
}

class PairingPresenterTest {
    private val time = VirtualTime()
    private val net = FakeNet()
    private val effects = FakeEffects()
    private val renders = mutableListOf<PairingUi>()
    private var secretN = 0
    private val p = PairingPresenter(net, ImmediateBackground, time, { time.now }, { "5ec" + "0".repeat(60) + (++secretN) }, effects) { renders += it }
    private val token = "ab".repeat(32)

    private fun toQr(grade: Int = 1, klass: Int = 3) {
        p.startFresh()
        p.onQueryChanged("샘플")
        time.advance(PairingPresenter.SEARCH_DEBOUNCE_MS)
        p.onSchoolPicked(0)
        p.onGradePicked(grade)
        p.onClassPicked(klass)
    }

    @Test
    fun happyPathSchoolClassQrApprovedConnected() {
        toQr()
        assertEquals(listOf("샘플"), net.searches)
        val s = p.state
        assertEquals(PairingStep.QR, s.step)
        assertEquals(QrStatus.WAITING, s.qr)
        assertEquals(600, s.remainingSec)
        val start = net.starts.single()
        assertEquals(FakeNet.SAMPLE.url, start[0])
        assertEquals(PairingSecret.hashOf("5ec" + "0".repeat(60) + "1"), start[1]) // h = SHA-256(S), S 자체는 보내지 않는다
        assertEquals(1, start[2]); assertEquals(3, start[3])
        // 3초마다 묻는다
        time.advance(2_999); assertEquals(0, net.claims.size)
        time.advance(1); assertEquals(listOf("R1abcdefghijklmno" to "5ec" + "0".repeat(60) + "1"), net.claims)
        net.claimResults += ClaimResult.Approved(token, 1, 3)
        time.advance(3_000)
        assertEquals(PairingStep.CONNECTED, p.state.step)
        assertEquals(listOf(FakeNet.SAMPLE.url, token, 1, 3), effects.saved.single())
        assertEquals(1, effects.connected)
        assertEquals(0, effects.board)
        time.advance(PairingPresenter.CONNECTED_SHOW_MS)
        assertEquals(1, effects.board)
        // 토큰·S는 화면 상태 어디에도 없다
        assertTrue(renders.none { it.toString().contains(token) || it.toString().contains("5ec000") })
        assertEquals(0, time.pending())
    }

    @Test
    fun noSearchUnderTwoCharsAndDebounce() {
        p.startFresh()
        p.onQueryChanged("샘")
        time.advance(1_000)
        assertTrue(net.searches.isEmpty())
        p.onQueryChanged("샘플")
        time.advance(100)
        p.onQueryChanged("샘플중")
        time.advance(PairingPresenter.SEARCH_DEBOUNCE_MS)
        assertEquals(listOf("샘플중"), net.searches)
        assertEquals(SearchStatus.RESULTS, p.state.search)
    }

    @Test
    fun searchStatusesTable() {
        val cases = listOf(
            SearchResult.Ok(emptyList()) to SearchStatus.EMPTY,
            SearchResult.Failed to SearchStatus.ERROR,
            SearchResult.Unavailable to SearchStatus.UNAVAILABLE,
            SearchResult.Ok(listOf(FakeNet.SAMPLE)) to SearchStatus.RESULTS,
        )
        net.searchResult = SearchResult.Ok(listOf(FakeNet.SAMPLE), more = true)
        p.startFresh(); p.onQueryChanged("샘플"); p.onSearch()
        assertTrue(p.state.moreSchools)
        for ((result, want) in cases) {
            net.searchResult = result
            p.startFresh()
            p.onQueryChanged("샘플")
            p.onSearch()
            assertEquals(result.toString(), want, p.state.search)
        }
    }

    @Test
    fun classButtonsFromServerOrFallback() {
        toQr()
        p.onChangeClass()
        assertEquals(PairingStep.CLASS, p.state.step)
        assertEquals(listOf(1, 2), p.state.choices!!.grades)
        assertFalse(p.state.choices!!.fallback)
        p.onGradePicked(3) // 목록에 없는 학년은 무시
        assertNull(p.state.grade)
        net.classesResult = null
        p.onOtherSchool()
        p.onSchoolPicked(0)
        assertTrue(p.state.choices!!.fallback)
        assertEquals((1..6).toList(), p.state.choices!!.grades)
        p.onGradePicked(6)
        p.onClassPicked(20)
        assertEquals(PairingStep.QR, p.state.step)
    }

    @Test
    fun rejectedThenRetryMakesNewSecret() {
        toQr()
        net.claimResults += ClaimResult.Rejected
        time.advance(3_000)
        assertEquals(QrStatus.REJECTED, p.state.qr)
        assertEquals(0, time.pending()) // 거절 뒤에는 묻지 않는다
        p.onRetry()
        assertEquals(QrStatus.WAITING, p.state.qr)
        assertEquals(2, net.starts.size)
        assertNotEquals(net.starts[0][1], net.starts[1][1]) // 새 S → 새 h
    }

    @Test
    fun expiryRenewsThreeTimesThenTimesOut() {
        toQr()
        for (i in 1..3) {
            time.advance(600_000)
            assertEquals(QrStatus.WAITING, p.state.qr)
            assertEquals(i + 1, net.starts.size)
            assertEquals("R${i + 1}abcdefghijklmno", p.state.request!!.r)
        }
        time.advance(600_000)
        assertEquals(QrStatus.TIMED_OUT, p.state.qr)
        assertNull(p.state.request)
        assertEquals(0, time.pending())
        p.onRetry()
        assertEquals(QrStatus.WAITING, p.state.qr)
        time.advance(600_000) // 다시 시작하면 세는 수도 처음부터
        assertEquals(QrStatus.WAITING, p.state.qr)
    }

    @Test
    fun notFoundOrBadSecretRenews() {
        toQr()
        net.claimResults += ClaimResult.NotFound
        time.advance(3_000)
        assertEquals(2, net.starts.size)
        net.claimResults += ClaimResult.BadSecret
        time.advance(3_000)
        assertEquals(3, net.starts.size)
        assertEquals(QrStatus.WAITING, p.state.qr)
    }

    @Test
    fun claimNotReadyShowsNotReadyFailure() {
        toQr()
        net.claimResults += ClaimResult.NotReady
        time.advance(3_000)
        assertEquals(PairingStep.FAILED, p.state.step)
        assertEquals(PairingFailure.NOT_READY, p.state.failure)
        assertEquals(0, time.pending())
    }

    @Test
    fun transientClaimKeepsPolling() {
        toQr()
        net.claimResults += ClaimResult.Transient
        net.claimResults += ClaimResult.Transient
        time.advance(9_000)
        assertEquals(3, net.claims.size)
        assertEquals(QrStatus.WAITING, p.state.qr)
    }

    @Test
    fun remainingSecondsCountDown() {
        toQr()
        time.advance(18_000)
        assertEquals(582, p.state.remainingSec)
        assertEquals("9:42", PairingPresenter.formatRemaining(582))
        assertEquals("0:05", PairingPresenter.formatRemaining(5))
        assertEquals("4 8 2 7", PairingPresenter.spacedCheck("4827"))
    }

    @Test
    fun startErrorsTable() {
        val cases = listOf(
            StartError.UNREACHABLE to PairingFailure.UNREACHABLE,
            StartError.UNSUPPORTED to PairingFailure.UNSUPPORTED,
            StartError.NOT_READY to PairingFailure.NOT_READY,
        )
        for ((err, want) in cases) {
            net.startResults += StartResult.Error(err)
            toQr()
            assertEquals(PairingStep.FAILED, p.state.step)
            assertEquals(want, p.state.failure)
            assertEquals(0, time.pending())
            p.onRetry() // 같은 학년·반으로 다시
            assertEquals(PairingStep.QR, p.state.step)
            assertEquals(QrStatus.WAITING, p.state.qr)
            p.onOtherSchool()
        }
    }

    @Test
    fun busyRetriesAfterTenSeconds() {
        net.startResults += StartResult.Error(StartError.BUSY)
        toQr()
        assertEquals(QrStatus.BUSY, p.state.qr)
        time.advance(9_999)
        assertEquals(1, net.starts.size)
        time.advance(1)
        assertEquals(2, net.starts.size)
        assertEquals(QrStatus.WAITING, p.state.qr)
    }

    @Test
    fun saveFailureShowsFailureAndRetryMakesNewRequest() {
        toQr()
        effects.saveOk = false
        net.claimResults += ClaimResult.Approved(token, 1, 3)
        time.advance(3_000)
        assertEquals(PairingFailure.SAVE_FAILED, p.state.failure)
        assertEquals(0, effects.connected)
        p.onRetry()
        assertEquals(QrStatus.WAITING, p.state.qr)
    }

    @Test
    fun approvedClassComesFromServerWhenValid() {
        toQr(1, 3)
        net.claimResults += ClaimResult.Approved(token, null, 99)
        time.advance(3_000)
        assertEquals(listOf(FakeNet.SAMPLE.url, token, 1, 99), effects.saved.single())
    }

    @Test
    fun repairSkipsSchoolAndClass() {
        p.startRepair(FakeNet.SAMPLE, 2, 4)
        assertTrue(p.state.repair)
        assertEquals(PairingStep.QR, p.state.step)
        assertEquals(listOf(FakeNet.SAMPLE.url, PairingSecret.hashOf("5ec" + "0".repeat(60) + "1"), 2, 4), net.starts.single())
        p.onChangeClass()
        assertEquals(PairingStep.CLASS, p.state.step)
        assertFalse(p.state.repair)
    }

    @Test
    fun goingBackCancelsPendingClaimsAndIgnoresLateResults() {
        toQr()
        p.onOtherSchool()
        assertEquals(PairingStep.SCHOOL, p.state.step)
        assertEquals(0, time.pending())
        time.advance(60_000)
        assertTrue(net.claims.isEmpty())
    }

    @Test
    fun lateResultFromOldRequestIsIgnored() {
        val held = mutableListOf<() -> Unit>()
        val manual = object : PairingBackground {
            override fun <T> run(work: () -> T, done: (T) -> Unit) {
                val r = work()
                held += { done(r) }
            }
        }
        val q = PairingPresenter(net, manual, time, { time.now }, { "ab" }, effects) {}
        q.startRepair(FakeNet.SAMPLE, 1, 1)
        q.onChangeClass() // 응답이 오기 전에 뒤로
        held.removeAt(0)() // 늦게 온 pairStart 응답
        assertEquals(PairingStep.CLASS, q.state.step)
        assertNull(q.state.request)
    }

    @Test
    fun disposeStopsEverything() {
        toQr()
        p.dispose()
        val before = renders.size
        time.advance(60_000)
        assertTrue(net.claims.isEmpty())
        assertEquals(before, renders.size)
    }

    @Test
    fun useCodeOpensSettings() {
        p.startFresh()
        p.onUseCode()
        assertEquals(1, effects.codeSettings)
    }

    @Test
    fun secretNeverInState() {
        toQr()
        val st = p.state.toString()
        assertFalse(st.contains("5ec000"))
        assertNotNull(p.state.request)
    }
}
