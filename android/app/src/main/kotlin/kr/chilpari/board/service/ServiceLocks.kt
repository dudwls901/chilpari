package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog

/** 락 하나. 실제 구현은 PowerManager·WifiManager 락을 `setReferenceCounted(false)`로 감싼다. */
interface LockHandle {
    val isHeld: Boolean

    fun acquire()

    fun release()
}

/** 락 획득 결과. 실패한 락이 있어도 서비스는 돈다(진단용으로만 쓴다). */
data class LockResult(val cpuHeld: Boolean, val wifiHeld: Boolean)

/**
 * 부분 웨이크락과 와이파이락을 함께 쥐고 놓는다. 이미 쥔 락을 다시 쥐지 않고, 놓을 때는 한쪽이 실패해도 다른 쪽을 놓는다.
 * 여러 번 불러도 안전하다(멱등). 로그에는 락 이름과 오류 종류만 남긴다.
 */
class ServiceLocks(
    private val cpu: LockHandle,
    private val wifi: LockHandle,
    private val log: BoardLog,
) {
    @Synchronized
    fun acquireAll(): LockResult = LockResult(acquireOne("cpu", cpu), acquireOne("wifi", wifi))

    @Synchronized
    fun releaseAll() {
        releaseOne("wifi", wifi)
        releaseOne("cpu", cpu)
    }

    @Synchronized
    fun result(): LockResult = LockResult(cpu.isHeld, wifi.isHeld)

    private fun acquireOne(name: String, lock: LockHandle): Boolean {
        if (lock.isHeld) return true
        return try {
            lock.acquire()
            lock.isHeld
        } catch (e: RuntimeException) {
            log.log("lock acquire failed name=$name kind=${e.javaClass.simpleName}")
            false
        }
    }

    private fun releaseOne(name: String, lock: LockHandle) {
        try {
            if (lock.isHeld) lock.release()
        } catch (e: RuntimeException) {
            log.log("lock release failed name=$name kind=${e.javaClass.simpleName}")
        }
    }
}
