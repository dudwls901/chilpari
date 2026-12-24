package kr.chilpari.board.signal

import kr.chilpari.board.poller.FakeClock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalLogTest {
    private val clock = FakeClock(1_700_000_000_000L)
    private val storage = MemStorage(clock)
    private val limits = SignalLimits(maxSegmentBytes = 512, maxTotalBytes = 1536, maxAgeMs = 60_000)
    private val log = SignalLog(storage, clock, limits)
    private val recorder = SignalRecorder(log, clock)

    private fun fill(n: Int) {
        repeat(n) {
            recorder.record(SignalEvent.PollOk(it.toLong() % 1000))
            clock.advance(10)
        }
    }

    @Test
    fun appendsOneLinePerEventInOrder() {
        recorder.record(SignalEvent.ServiceStart)
        clock.advance(5)
        recorder.record(SignalEvent.PollOk(40))
        val recs = log.records()
        assertEquals(listOf(SignalEvent.ServiceStart, SignalEvent.PollOk(40)), recs.map { it.event })
        assertEquals(clock.now, recs[1].tMs)
        assertEquals(1, log.segmentCount())
        assertEquals(2, storage.everything().lines().count { it.startsWith("{") })
    }

    @Test
    fun rotatesToANewSegmentWhenTheCurrentOneIsFull() {
        fill(40) // 한 줄 약 30바이트 x 40 = 1.2KB, 조각 상한 512
        assertTrue("조각이 둘 이상", log.segmentCount() >= 2)
        for (name in storage.list()) assertTrue("조각이 상한을 넘음 $name", storage.sizeBytes(name) <= limits.maxSegmentBytes)
    }

    @Test
    fun totalSizeStaysUnderTheCapAndTheOldestIsDroppedFirst() {
        fill(400)
        val total = storage.list().sumOf { storage.sizeBytes(it) }
        assertTrue("합계 $total", total <= limits.maxTotalBytes)
        val names = storage.list().sorted()
        assertTrue("가장 새 조각은 남음", names.last() > names.first() || names.size == 1)
        assertTrue("오래된 조각이 지워짐", storage.deleted.isNotEmpty())
        assertEquals("지운 것은 오래된 쪽부터", storage.deleted.sorted(), storage.deleted)
        // 남은 기록은 가장 최근 쪽이다
        val last = log.records().last()
        assertEquals(clock.now - 10, last.tMs)
    }

    @Test
    fun theCurrentSegmentIsNeverDeleted() {
        val tiny = SignalLog(storage, clock, SignalLimits(maxSegmentBytes = 512, maxTotalBytes = 1024, maxAgeMs = 60_000))
        val rec = SignalRecorder(tiny, clock)
        repeat(100) {
            rec.record(SignalEvent.ServiceStart)
            clock.advance(1)
        }
        assertTrue(tiny.records().isNotEmpty())
        assertEquals(clock.now - 1, tiny.records().last().tMs)
    }

    @Test
    fun oldSegmentsExpireByAge() {
        fill(40)
        val before = log.segmentCount()
        assertTrue(before >= 2)
        clock.advance(limits.maxAgeMs + 1)
        recorder.record(SignalEvent.ServiceStart) // 쓰는 김에 낡은 조각을 정리한다
        assertEquals("새 조각만 남음", 1, log.segmentCount())
        assertEquals(listOf(SignalEvent.ServiceStart), log.records().map { it.event })
    }

    @Test
    fun readingHidesLinesOlderThanTheAgeCapEvenInTheCurrentSegment() {
        recorder.record(SignalEvent.ServiceStart)
        clock.advance(limits.maxAgeMs + 1)
        assertTrue(log.records().isEmpty())
        recorder.record(SignalEvent.ServiceStop)
        assertEquals(listOf(SignalEvent.ServiceStop), log.records().map { it.event })
    }

    @Test
    fun theLogRefusesLinesThatAreNotOnTheAllowList() {
        assertFalse(log.append("""{"t":1,"e":"service_start","name":"${Pseudo.NAME}"}"""))
        assertFalse(log.append("${Pseudo.NAME} 호출"))
        assertFalse(log.append("{\"t\":1,\"e\":\"service_start\"}\n{\"t\":2,\"e\":\"service_start\"}"))
        assertFalse(log.append("""{"t":1,"e":"call_received","call":"${Pseudo.FULL_ID}"}"""))
        assertEquals(0, storage.list().size)
        assertTrue(log.append("""{"t":1,"e":"service_start"}"""))
    }

    @Test
    fun linesInjectedIntoTheFilesNeverReachTheRecords() {
        recorder.record(SignalEvent.ServiceStart)
        val seg = storage.list().single()
        storage.inject(seg, """{"t":${clock.now},"e":"call_received","call":"${Pseudo.FULL_ID}"}""")
        storage.inject(seg, """{"t":${clock.now},"e":"service_start","name":"${Pseudo.NAME}"}""")
        storage.inject(seg, "${Pseudo.NAME} ${Pseudo.PLACE} ${Pseudo.TOKEN}")
        storage.inject("other-file.txt", """{"t":${clock.now},"e":"service_start"}""")
        storage.inject("signal-abc.jsonl", """{"t":${clock.now},"e":"service_start"}""")
        val recs = log.records()
        assertEquals(listOf<SignalEvent>(SignalEvent.ServiceStart), recs.map { it.event })
        val out = SignalSummary.render(recs)
        for (s in Pseudo.ALL + Pseudo.ID_TAIL) assertFalse("요약에 $s", out.contains(s))
    }

    @Test
    fun otherFilesInTheFolderAreNeitherReadNorDeleted() {
        storage.inject("notes.txt", "남의 파일")
        fill(400)
        assertTrue("notes.txt" in storage.list())
        assertFalse("notes.txt" in storage.deleted)
    }

    @Test
    fun diskFailuresAreSwallowedAndCounted() {
        storage.failAppend = true
        recorder.record(SignalEvent.ServiceStart)
        recorder.record(SignalEvent.ServiceStop)
        assertEquals(2, recorder.failedCount())
        storage.failAppend = false
        recorder.record(SignalEvent.ServiceStart)
        assertEquals(1, log.records().size)
    }

    @Test
    fun anUnreadableSegmentDoesNotBreakExport() {
        fill(5)
        storage.failRead = true
        assertTrue(log.records().isEmpty())
        assertTrue(SignalSummary.render(log.records()).contains("기록이 없다"))
    }

    @Test
    fun recordingNeverThrowsEvenWhenTheExecutorRejects() {
        val rec = SignalRecorder(log, clock) { throw IllegalStateException("거절") }
        rec.record(SignalEvent.ServiceStart)
        assertEquals(1, rec.failedCount())
    }

    @Test
    fun theTimestampIsTakenWhenRecordIsCalledNotWhenTheWriteRuns() {
        val queue = ArrayDeque<Runnable>()
        val rec = SignalRecorder(log, clock) { queue.add(it) }
        rec.record(SignalEvent.ServiceStart)
        val at = clock.now
        clock.advance(9_000)
        queue.removeFirst().run()
        assertEquals(at, log.records().single().tMs)
    }

    @Test
    fun limitsMustMakeSense() {
        for (bad in listOf({ SignalLimits(maxSegmentBytes = 100) }, { SignalLimits(maxSegmentBytes = 1024, maxTotalBytes = 1024) }, { SignalLimits(maxAgeMs = 0) })) {
            try {
                bad()
                throw AssertionError("받아들이면 안 되는 상한")
            } catch (e: IllegalArgumentException) {
                // 기대한 오류
            }
        }
    }
}
