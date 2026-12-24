package kr.chilpari.board.signal

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.os.Process
import java.io.File
import java.util.concurrent.Executors
import kr.chilpari.board.poller.PollerClock

/**
 * 신호 기록기의 Android 쪽 껍데기(spec-poc2 4-1). 규칙(허용 목록, 회전, 요약)은 모두 같은 패키지의 순수 Kotlin에 있고
 * 여기에는 파일·방송·콜백 연결만 있다. Robolectric 없이는 JVM에서 시험하지 못해 기기에서 확인한다(needs-device-test).
 */

/** 앱 전용 폴더의 파일 조각들. */
class FileSegmentStorage(private val dir: File) : SegmentStorage {
    init {
        dir.mkdirs()
    }

    override fun list(): List<String> = dir.list()?.toList() ?: emptyList()

    override fun sizeBytes(name: String): Long = File(dir, name).length()

    override fun lastModifiedMs(name: String): Long = File(dir, name).lastModified()

    override fun append(name: String, line: String) {
        File(dir, name).appendText(line, Charsets.US_ASCII)
    }

    override fun readLines(name: String): List<String> = File(dir, name).readLines(Charsets.US_ASCII)

    override fun delete(name: String) {
        File(dir, name).delete()
    }
}

/** 측정 조건 번호를 폴더의 작은 파일에 둔다(프로세스·부팅을 넘어 유지. 재부팅 실험의 부팅 사건도 기록되게). */
class FileConditionStore(private val file: File) : ConditionStore {
    override fun load(): Int? = try {
        file.readText(Charsets.US_ASCII).trim().toIntOrNull()
    } catch (e: Exception) {
        null
    }

    override fun save(number: Int?) {
        try {
            if (number == null) file.delete() else file.writeText(number.toString(), Charsets.US_ASCII)
        } catch (e: Exception) {
            // 저장하지 못하면 이 프로세스 안에서만 유지된다
        }
    }
}

/** 프로세스에서 하나뿐인 기록기. 쓰기는 스레드 하나가 맡아 호출한 쪽(폴러 잠금 안 등)이 파일을 기다리지 않는다. */
object SignalHub {
    private val lock = Any()
    private var recorder: SignalRecorder? = null
    private var log: SignalLog? = null
    private var dir: File? = null
    private var gate: MeasurementGate? = null
    private var gated: SignalSink? = null

    /** 측정 조건이 정해져 있을 때만 기록하는 입구(release에서는 조건을 정할 길이 없어 아무것도 기록하지 않는다). */
    fun sink(context: Context): SignalSink {
        ensure(context)
        return synchronized(lock) { gated!! }
    }

    fun gate(context: Context): MeasurementGate {
        ensure(context)
        return synchronized(lock) { gate!! }
    }

    /** 원본 로그가 있는 폴더(`adb pull`용). 앱 전용 외부 저장소가 있으면 거기, 없으면 내부 저장소. */
    fun directory(context: Context): File {
        ensure(context)
        return synchronized(lock) { dir!! }
    }

    fun log(context: Context): SignalLog {
        ensure(context)
        return synchronized(lock) { log!! }
    }

    private fun ensure(context: Context): SignalRecorder = synchronized(lock) {
        recorder ?: run {
            val app = context.applicationContext
            val folder = File(app.getExternalFilesDir(null) ?: app.filesDir, "signals")
            val clock = PollerClock { System.currentTimeMillis() }
            val l = SignalLog(FileSegmentStorage(folder), clock)
            val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "chilpari-signal").also { it.isDaemon = true } }
            dir = folder
            log = l
            val g = MeasurementGate(FileConditionStore(File(folder, "condition.txt")))
            gate = g
            val rec = SignalRecorder(l, clock) { task ->
                try {
                    executor.execute(task)
                } catch (e: Exception) {
                    // 거절되면 이 사건만 버린다
                }
            }
            gated = GatedSink(rec, g)
            rec.also { recorder = it }
        }
    }
}

/** 요약 내보내기. 서버로 보내지 않는다. */
object SignalExport {
    /** 요약 글. 파일 읽기가 있으므로 UI 스레드에서 부르지 않는다. */
    fun summary(context: Context): String = SignalSummary.render(SignalHub.log(context).records())

    /** 요약을 클립보드로 복사한다. 복사한 글자 수를 돌려준다. */
    fun copySummaryToClipboard(context: Context): Int {
        val text = summary(context)
        val cm = context.getSystemService(ClipboardManager::class.java)
        cm?.setPrimaryClip(ClipData.newPlainText("chilpari-signal-summary", text))
        return text.length
    }

    /** 요약을 로그 폴더의 `summary.txt`로도 쓴다(`adb pull`로 가져갈 수 있게). */
    fun writeSummaryFile(context: Context): File {
        val f = File(SignalHub.directory(context), "summary.txt")
        f.writeText(summary(context), Charsets.UTF_8)
        return f
    }
}

/** 사용 통계로 앞 앱을 읽는다. 권한이 없으면 항상 null. */
class UsageStatsForegroundSource(private val context: Context, private val nowMs: () -> Long = System::currentTimeMillis) : ForegroundPackageSource {
    private var lastPkg: String? = null
    private var lastQuery = 0L

    override fun current(): String? {
        if (!hasAccess()) return null
        val usm = context.getSystemService(UsageStatsManager::class.java) ?: return null
        val now = nowMs()
        val from = if (lastQuery == 0L) now - 60_000L else lastQuery
        val events = usm.queryEvents(from, now)
        lastQuery = now
        val e = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) lastPkg = e.packageName
        }
        return lastPkg
    }

    private fun hasAccess(): Boolean {
        val ops = context.getSystemService(AppOpsManager::class.java) ?: return false
        return ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
    }
}

/**
 * 서비스가 도는 동안 화면 켜짐/꺼짐, 네트워크, 앞 앱을 지켜본다. [start]/[stop]은 서비스의 onCreate/onDestroy에서 부른다.
 * 각 관찰은 서로 독립이라 하나가 실패해도(권한 없음 등) 나머지는 계속된다.
 */
class SystemSignalWatchers(
    private val context: Context,
    private val sink: SignalSink,
    private val gate: MeasurementGate,
    /** debug 빌드에서만 true. false면 사용 통계 확인 객체를 만들지도 않는다. */
    private val foregroundAllowed: Boolean,
) {
    private val main = Handler(Looper.getMainLooper())
    private val screen = EdgeRecorder(sink, SignalEvent.ScreenOn, SignalEvent.ScreenOff)
    private val net = EdgeRecorder(sink, SignalEvent.NetAvailable, SignalEvent.NetLost)
    private val foreground = if (foregroundAllowed) {
        GatedForegroundTracker(ForegroundPackageTracker(UsageStatsForegroundSource(context), sink), gate, true)
    } else {
        null
    }
    private var screenReceiver: BroadcastReceiver? = null
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    private var ticking = false

    private val tick = object : Runnable {
        override fun run() {
            if (!ticking) return
            foreground?.tick()
            main.postDelayed(this, FOREGROUND_TICK_MS)
        }
    }

    fun start() {
        try {
            val r = object : BroadcastReceiver() {
                override fun onReceive(c: Context?, intent: Intent?) {
                    when (intent?.action) {
                        Intent.ACTION_SCREEN_ON -> screen.set(true)
                        Intent.ACTION_SCREEN_OFF -> screen.set(false)
                    }
                }
            }
            context.registerReceiver(r, IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF) })
            screenReceiver = r
        } catch (e: RuntimeException) {
            // 이 관찰만 빠진다
        }
        try {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = net.set(true)

                override fun onLost(network: Network) = net.set(false)
            }
            cm?.registerDefaultNetworkCallback(cb)
            netCallback = cb
        } catch (e: RuntimeException) {
            // 권한이 없거나 등록이 막혀도 나머지는 계속한다
        }
        ticking = true
        main.post(tick)
    }

    fun stop() {
        ticking = false
        main.removeCallbacks(tick)
        screenReceiver?.let { try { context.unregisterReceiver(it) } catch (e: RuntimeException) { } }
        screenReceiver = null
        netCallback?.let {
            try {
                context.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it)
            } catch (e: RuntimeException) {
            }
        }
        netCallback = null
    }

    private companion object {
        const val FOREGROUND_TICK_MS = 2_000L
    }
}
