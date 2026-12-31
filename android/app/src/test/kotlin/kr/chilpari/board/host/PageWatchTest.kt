package kr.chilpari.board.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PageWatchTest {
    /** 시각을 손으로 넘기는 가짜 스케줄러. */
    private class Clock : Scheduler {
        var now = 0L
        private val tasks = mutableListOf<Pair<Long, () -> Unit>>()
        override fun postDelayed(millis: Long, task: () -> Unit): () -> Unit {
            val entry = (now + millis) to task
            tasks.add(entry)
            return { tasks.remove(entry) }
        }
        fun advance(ms: Long) {
            now += ms
            val due = tasks.filter { it.first <= now }
            tasks.removeAll(due)
            due.forEach { it.second() }
        }
    }

    private fun rig(): Triple<Clock, PageWatch, MutableList<PageHealth>> {
        val clock = Clock()
        val seen = mutableListOf<PageHealth>()
        return Triple(clock, PageWatch(clock) { seen.add(it) }, seen)
    }

    @Test
    fun `15초 안에 pageReady가 오면 안내 없이 READY`() {
        val (clock, watch, seen) = rig()
        watch.onLoadStarted()
        clock.advance(14_000)
        watch.onReady()
        clock.advance(10_000)
        assertEquals(listOf(PageHealth.LOADING, PageHealth.READY), seen)
    }

    @Test
    fun `15초가 지나도 pageReady가 없으면 STUCK, 늦게라도 오면 READY로 걷는다`() {
        val (clock, watch, seen) = rig()
        watch.onLoadStarted()
        clock.advance(PageWatch.READY_TIMEOUT_MS - 1)
        assertEquals(PageHealth.LOADING, watch.state)
        clock.advance(1)
        assertEquals(PageHealth.STUCK, watch.state)
        watch.onReady()
        assertEquals(listOf(PageHealth.LOADING, PageHealth.STUCK, PageHealth.READY), seen)
    }

    @Test
    fun `자동 재시도로 다시 읽기 시작해도 시간 초과를 미루지 않는다`() {
        val (clock, watch, _) = rig()
        watch.onLoadStarted()
        clock.advance(3_000)
        watch.onLoadStarted() // LoadRetry 3초
        clock.advance(6_000)
        watch.onLoadStarted() // 6초
        clock.advance(6_000)
        assertEquals(PageHealth.STUCK, watch.state)
        watch.onLoadStarted() // 안내가 떠 있으면 자동 재시도로는 걷지 않는다
        assertEquals(PageHealth.STUCK, watch.state)
    }

    @Test
    fun `다시 시도(restart)는 안내를 걷고 처음부터 다시 잰다`() {
        val (clock, watch, _) = rig()
        watch.onLoadStarted()
        clock.advance(PageWatch.READY_TIMEOUT_MS)
        watch.restart()
        assertEquals(PageHealth.LOADING, watch.state)
        clock.advance(PageWatch.READY_TIMEOUT_MS - 1)
        assertEquals(PageHealth.LOADING, watch.state)
        clock.advance(1)
        assertEquals(PageHealth.STUCK, watch.state)
    }

    @Test
    fun `떴던 화면이 다시 읽히면(재로드) 다시 기다린다`() {
        val (clock, watch, _) = rig()
        watch.onLoadStarted()
        watch.onReady()
        watch.onLoadStarted()
        clock.advance(PageWatch.READY_TIMEOUT_MS)
        assertEquals(PageHealth.STUCK, watch.state)
    }

    @Test
    fun `WebView를 없애면 기다리던 시간 초과를 버린다`() {
        val (clock, watch, seen) = rig()
        watch.onLoadStarted()
        watch.stop()
        clock.advance(60_000)
        assertEquals(listOf(PageHealth.LOADING, PageHealth.IDLE), seen)
    }

    @Test
    fun `앱 화면 자리는 걸 때 지금 상태를 한 번 알리고 reset은 IDLE`() {
        PageHealthSlot.reset()
        PageHealthSlot.update(PageHealth.STUCK)
        val got = mutableListOf<PageHealth>()
        PageHealthSlot.setListener { got.add(it) }
        PageHealthSlot.retry = {}
        PageHealthSlot.reset()
        PageHealthSlot.setListener(null)
        assertEquals(listOf(PageHealth.STUCK, PageHealth.IDLE), got)
        assertNull(PageHealthSlot.retry)
    }

    @Test
    fun `WebView 한 줄과 주 버전`() {
        assertEquals("com.google.android.webview 83.0.4103.106", WebViewText.format("com.google.android.webview", "83.0.4103.106"))
        assertEquals("74.0.3729.186", WebViewText.format(null, " 74.0.3729.186 "))
        assertEquals("com.android.webview", WebViewText.format("com.android.webview", ""))
        assertNull(WebViewText.format(null, null))
        assertEquals(83, WebViewText.major("83.0.4103.106"))
        assertNull(WebViewText.major("abc"))
        assertNull(WebViewText.major(null))
    }
}
