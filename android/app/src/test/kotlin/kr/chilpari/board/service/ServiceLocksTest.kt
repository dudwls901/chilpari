package kr.chilpari.board.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FakeLock(val name: String, private val journal: MutableList<String>) : LockHandle {
    var held = false
    var acquires = 0
    var releases = 0
    var failAcquire = false
    var failRelease = false
    override val isHeld: Boolean get() = held

    override fun acquire() {
        if (failAcquire) throw SecurityException("secret-detail-must-not-be-logged")
        acquires++
        held = true
        journal.add("acquire:$name")
    }

    override fun release() {
        if (failRelease) throw IllegalStateException("secret-detail-must-not-be-logged")
        releases++
        held = false
        journal.add("release:$name")
    }
}

class ServiceLocksTest {
    private val journal = mutableListOf<String>()
    private val logs = mutableListOf<String>()
    private val cpu = FakeLock("cpu", journal)
    private val wifi = FakeLock("wifi", journal)
    private val locks = ServiceLocks(cpu, wifi) { logs.add(it) }

    @Test
    fun acquireTakesBothAndIsIdempotent() {
        assertEquals(LockResult(true, true), locks.acquireAll())
        assertEquals(LockResult(true, true), locks.acquireAll())
        assertEquals(1, cpu.acquires)
        assertEquals(1, wifi.acquires)
    }

    @Test
    fun releaseFreesBothAndIsIdempotent() {
        locks.acquireAll()
        locks.releaseAll()
        locks.releaseAll()
        assertFalse(cpu.held)
        assertFalse(wifi.held)
        assertEquals(1, cpu.releases)
        assertEquals(1, wifi.releases)
        assertEquals(LockResult(false, false), locks.result())
    }

    @Test
    fun releaseWithoutAcquireDoesNothing() {
        locks.releaseAll()
        assertEquals(0, cpu.releases)
        assertEquals(0, wifi.releases)
    }

    @Test
    fun oneFailingAcquireDoesNotBlockTheOther() {
        cpu.failAcquire = true
        assertEquals(LockResult(false, true), locks.acquireAll())
        assertTrue(wifi.held)
        assertTrue(logs.single().contains("name=cpu"))
    }

    @Test
    fun oneFailingReleaseStillReleasesTheOther() {
        locks.acquireAll()
        wifi.failRelease = true
        locks.releaseAll()
        assertFalse(cpu.held)
        assertTrue(logs.single().contains("name=wifi"))
    }

    @Test
    fun logsNeverCarryExceptionText() {
        cpu.failAcquire = true
        locks.acquireAll()
        cpu.failAcquire = false
        wifi.failRelease = true
        locks.acquireAll()
        locks.releaseAll()
        assertTrue(logs.isNotEmpty())
        assertTrue(logs.none { it.contains("secret-detail") })
    }

    @Test
    fun reacquireAfterReleaseWorks() {
        locks.acquireAll()
        locks.releaseAll()
        assertEquals(LockResult(true, true), locks.acquireAll())
        assertEquals(2, cpu.acquires)
    }
}
