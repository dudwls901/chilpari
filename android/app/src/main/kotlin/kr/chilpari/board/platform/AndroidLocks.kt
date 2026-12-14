package kr.chilpari.board.platform

import android.content.Context
import android.net.wifi.WifiManager
import android.os.PowerManager
import kr.chilpari.board.service.LockHandle

/** Android 락 접착 코드(결정은 [PlatformPolicy]와 `ServiceLocks`가 한다). 락 방식 선택은 이 파일 한 곳에 모은다. */
object AndroidLocks {
    private const val CPU_TAG = "chilpari:poller"
    private const val WIFI_TAG = "chilpari:poller"

    /** 부분 웨이크락. 서비스가 도는 내내 쥔다(시간 제한 없음, 놓는 길은 `ServiceLocks.releaseAll` 하나). */
    fun cpuLock(context: Context): LockHandle {
        val pm = context.applicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, CPU_TAG).apply { setReferenceCounted(false) }
        return object : LockHandle {
            override val isHeld: Boolean get() = wl.isHeld

            @Suppress("WakelockTimeout")
            override fun acquire() = wl.acquire()

            override fun release() = wl.release()
        }
    }

    @Suppress("DEPRECATION")
    fun wifiLock(context: Context, kind: WifiLockKind): LockHandle {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val mode = when (kind) {
            WifiLockKind.HIGH_PERF -> WifiManager.WIFI_MODE_FULL_HIGH_PERF
            WifiLockKind.LOW_LATENCY -> WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        }
        val wl = wm.createWifiLock(mode, WIFI_TAG).apply { setReferenceCounted(false) }
        return object : LockHandle {
            override val isHeld: Boolean get() = wl.isHeld

            override fun acquire() = wl.acquire()

            override fun release() = wl.release()
        }
    }
}
