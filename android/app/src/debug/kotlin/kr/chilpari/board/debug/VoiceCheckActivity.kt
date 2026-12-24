package kr.chilpari.board.debug

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import android.os.SystemClock
import android.util.TypedValue
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.signal.SignalHub
import kr.chilpari.board.speech.AndroidTtsEngine
import kr.chilpari.board.speech.HandlerScheduler
import kr.chilpari.board.voicecheck.AndroidConnectivityProbe
import kr.chilpari.board.voicecheck.AndroidEnginesProbe
import kr.chilpari.board.voicecheck.CheckSentences
import kr.chilpari.board.voicecheck.CheckRow
import kr.chilpari.board.voicecheck.InventoryLoader
import kr.chilpari.board.voicecheck.OfflineGuide
import kr.chilpari.board.voicecheck.VoiceCheckReport
import kr.chilpari.board.voicecheck.VoiceCheckRunner
import kr.chilpari.board.voicecheck.VoiceInventory

/**
 * U4 음성 점검 화면(debug 빌드에만 있다, release 매니페스트·소스에 없다). 규칙은 `voicecheck` 패키지에 있고 여기는 버튼과 글자뿐이다.
 * 화면에는 문장을 보이지 않고 문장 번호와 값만 보인다. 결과는 클립보드로만 나간다(서버·파일 없음).
 * 신호 기록기로는 측정 조건이 정해져 있을 때만 지연 값이 남는다(`SignalHub.sink`가 문을 지킨다).
 *
 * 열기: `adb shell am start -n kr.chilpari.board/.debug.VoiceCheckActivity`
 */
class VoiceCheckActivity : Activity() {
    private lateinit var output: TextView
    private var inventory: VoiceInventory? = null
    private val rows = ArrayList<CheckRow>()
    private var engineIndex = 0
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 24, 24, 24) }
        output = TextView(this).apply { setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f); setTextIsSelectable(true) }
        fun button(label: String, action: () -> Unit) = Button(this).apply {
            text = label
            setOnClickListener { action() }
            root.addView(this)
        }
        button("1 엔진·음성 목록") { loadInventory() }
        button("2 엔진 바꾸기") { cycleEngine() }
        button("3 읽기(시험 문장 2회씩)") { runCheck() }
        button("4 네트워크 끈 뒤 안내") { show(OfflineGuide.lines.joinToString("\n")) }
        button("5 결과 복사") { copy() }
        root.addView(ScrollView(this).apply { addView(output) })
        setContentView(root)
        show("목록을 먼저 불러 오세요.")
    }

    private fun show(text: String) { output.text = text }

    private fun loadInventory() {
        if (busy) return
        busy = true
        show("엔진 조회 중...")
        InventoryLoader(AndroidEnginesProbe(this), HandlerScheduler()).load { inv ->
            runOnUiThread {
                inventory = inv
                busy = false
                engineIndex = inv.engines.indexOfFirst { it.pkg == inv.defaultEngine }.coerceAtLeast(0)
                show(VoiceCheckReport.render(inv, rows))
            }
        }
    }

    private fun currentEngine(): String? = inventory?.engines?.getOrNull(engineIndex)?.pkg

    private fun cycleEngine() {
        val inv = inventory ?: return show("목록을 먼저 불러 오세요.")
        if (inv.engines.isEmpty()) return
        engineIndex = (engineIndex + 1) % inv.engines.size
        show("선택한 엔진: " + (currentEngine() ?: "-"))
    }

    private fun runCheck() {
        val pkg = currentEngine() ?: return show("목록을 먼저 불러 오세요.")
        if (busy) return
        busy = true
        show("읽는 중... ($pkg)")
        val engine = AndroidTtsEngine(this, pkg)
        val clock = PollerClock { SystemClock.elapsedRealtime() }
        VoiceCheckRunner(engine, pkg, HandlerScheduler(), clock, AndroidConnectivityProbe(this), SignalHub.sink(applicationContext))
            .run(CheckSentences.all(), repeats = 2) { outcome ->
                engine.shutdown()
                runOnUiThread {
                    rows.addAll(outcome.rows)
                    busy = false
                    val note = when {
                        outcome.engineFailed -> "엔진을 켜지 못했습니다.\n\n"
                        outcome.noVoice -> "기기 안 한국어 음성이 없어 읽지 않았습니다(네트워크 음성은 쓰지 않습니다).\n\n"
                        else -> ""
                    }
                    show(note + VoiceCheckReport.render(inventory, rows))
                }
            }
    }

    private fun copy() {
        val text = VoiceCheckReport.render(inventory, rows)
        getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("chilpari-voice-check", text))
        show("복사했습니다(${text.length}자).\n\n$text")
    }
}
