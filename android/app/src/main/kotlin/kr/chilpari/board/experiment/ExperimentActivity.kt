package kr.chilpari.board.experiment

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kr.chilpari.board.R
import kr.chilpari.board.signal.SignalHub

/**
 * U4 측정 화면(5개 조건 실험 모드). 얇은 껍데기이고 규칙은 [ExperimentController]에 있다(JVM 시험).
 * 앱 안(연결 설정 화면의 버튼)에서만 열린다(exported=false, 외부에서 부르는 길 없음). 조건을 정하는 release 쪽의 유일한 길이다.
 * 기기에서 확인한다(needs-device-test).
 */
class ExperimentActivity : Activity() {
    private lateinit var controller: ExperimentController
    private lateinit var stateText: TextView
    private lateinit var stepsText: TextView
    private lateinit var noticeText: TextView
    private lateinit var toggleButton: Button
    private lateinit var finishButton: Button
    private val conditionButtons = LinkedHashMap<Condition, Button>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTitle(R.string.experiment_title)
        controller = ExperimentController(SignalHub.sink(applicationContext), SignalHub.gate(applicationContext))
        setContentView(buildContent())
        render()
    }

    private fun render() {
        val s = controller.state()
        stateText.text = when {
            s.condition != null -> getString(R.string.experiment_recording_state, s.condition.number, s.condition.title)
            s.modeOn -> getString(R.string.experiment_mode_on_state)
            else -> getString(R.string.experiment_mode_off_state)
        }
        toggleButton.setText(if (s.modeOn) R.string.experiment_turn_off else R.string.experiment_turn_on)
        for ((c, b) in conditionButtons) {
            b.isEnabled = s.modeOn
            b.alpha = if (s.condition == c) 0.6f else 1f
        }
        finishButton.isEnabled = s.recording
        stepsText.text = s.condition?.let { c ->
            getString(R.string.experiment_steps_title) + "\n" + c.steps.mapIndexed { i, t -> "${i + 1}. $t" }.joinToString("\n")
        } ?: ""
    }

    private fun buildContent(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(32), dp(24), dp(32), dp(24))
        }
        column.addView(label(getString(R.string.experiment_title), TEXT_TITLE))
        column.addView(label(getString(R.string.experiment_intro), TEXT_BODY))
        stateText = label("", TEXT_BODY)
        column.addView(stateText)
        toggleButton = button(getString(R.string.experiment_turn_on)) {
            val s = controller.state()
            if (s.modeOn) controller.turnOff() else controller.turnOn()
            render()
        }
        column.addView(toggleButton)
        for (c in Condition.entries) {
            val b = button(getString(R.string.experiment_condition_button, c.number, c.title)) {
                controller.select(c)
                render()
            }
            conditionButtons[c] = b
            column.addView(b)
        }
        stepsText = label("", TEXT_BODY)
        column.addView(stepsText)
        finishButton = button(getString(R.string.experiment_finish)) {
            controller.finishCondition()
            render()
        }
        column.addView(finishButton)
        column.addView(button(getString(R.string.experiment_copy_table)) { export(copy = true) })
        column.addView(button(getString(R.string.experiment_save_table)) { export(copy = false) })
        noticeText = label("", TEXT_BODY)
        column.addView(noticeText)
        return ScrollView(this).apply { addView(column) }
    }

    private fun export(copy: Boolean) {
        val app: Context = applicationContext
        Thread {
            val message = try {
                if (copy) getString(R.string.experiment_copied, ExperimentExport.copyToClipboard(app))
                else {
                    ExperimentExport.writeFile(app)
                    getString(R.string.experiment_saved)
                }
            } catch (e: Exception) {
                getString(R.string.experiment_export_failed)
            }
            runOnUiThread { noticeText.text = message }
        }.start()
    }

    private fun label(text: String, sp: Float): TextView = TextView(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(Color.BLACK)
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun button(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_BODY)
        minHeight = dp(BUTTON_HEIGHT_DP)
        setOnClickListener { onClick() }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TEXT_TITLE = 32f
        private const val TEXT_BODY = 22f
        private const val BUTTON_HEIGHT_DP = 64

        fun intent(context: Context): Intent = Intent(context, ExperimentActivity::class.java)
    }
}
