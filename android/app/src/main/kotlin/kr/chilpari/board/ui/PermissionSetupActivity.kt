package kr.chilpari.board.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.File
import kr.chilpari.board.MainActivity
import kr.chilpari.board.R
import kr.chilpari.board.platform.AndroidPermissions
import kr.chilpari.board.platform.NotificationPermissionAction
import kr.chilpari.board.platform.PlatformPolicy
import kr.chilpari.board.boot.ActivityRevive
import kr.chilpari.board.platform.OpenOutcome
import kr.chilpari.board.platform.PermissionKind
import kr.chilpari.board.platform.PermissionSetupFlow
import kr.chilpari.board.platform.PermissionSetupRun
import kr.chilpari.board.platform.PermissionSnapshot
import kr.chilpari.board.platform.SetupStep

/**
 * 권한 세 가지(알림, 다른 앱 위에 표시, 배터리 최적화 제외)를 한 화면에서 차례로 받는다. 판단은 [PermissionSetupRun](JVM 시험),
 * 이 클래스는 시스템 창·설정 화면을 열고 돌아오면 다시 읽기만 한다.
 *
 * 여는 곳: 칠판 연결이 끝난 직후(QR·연결 코드 둘 다), 앱을 켤 때 빠진 것이 있으면, 보드의 ⚙️·진단 [권한 허용하기]가 연결 설정을 열 때
 * 빠진 것이 있으면(이때는 [연결 설정 열기] 단추도 보인다). [나중에]로 넘어갈 수 있다(필수 단계가 아니다).
 */
class PermissionSetupActivity : Activity() {
    private lateinit var permissions: AndroidPermissions
    private lateinit var run: PermissionSetupRun
    private val main = Handler(Looper.getMainLooper())
    private val rows = mutableMapOf<PermissionKind, Row>()
    private val noScreen = mutableSetOf<PermissionKind>()
    private lateinit var progress: TextView
    private lateinit var startButton: Button
    private lateinit var doneText: TextView
    private var waitingReturn = false
    // 설정 화면을 연 뒤 이 화면이 실제로 가려졌는가. 알림 허용 창의 결과를 받은 직후에 연 화면은 그 창이 닫히며 오는 onResume이
    // 먼저 와서, 가려진 적 없이 온 onResume을 '돌아옴'으로 보면 아직 허용하지 않았다고 멈춰 버린다(에뮬레이터 API 33에서 확인).
    private var pausedSinceOpen = false
    private var finishing = false
    private var debuggable = false

    private class Row(val status: TextView, val note: TextView, val button: Button, val hint: TextView? = null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTitle(R.string.setup_perm_title)
        permissions = AndroidPermissions(this)
        run = PermissionSetupRun(Build.VERSION.SDK_INT)
        debuggable = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        val content = build()
        setContentView(content)
        SystemBarInsets.apply(content, ime = false) // Android 15+: 상태 표시줄·내비게이션 막대 밑으로 들어가지 않게
        // 이 화면만 새 프로세스로 다시 띄워졌을 때도 서비스를 되살린다(#123). 연결 설정이 없으면 아무것도 하지 않는다.
        ActivityRevive.run(this)
        render(permissions.snapshot())
    }

    override fun onResume() {
        super.onResume()
        // 설정 화면에서 돌아왔다(또는 처음 보인다). 알림 허용 창의 결과는 onRequestPermissionsResult가 따로 알린다.
        if (waitingReturn && pausedSinceOpen) {
            waitingReturn = false
            act(run.onReturn(permissions.snapshot(), canAskNotificationAgain()))
        } else {
            render(permissions.snapshot())
        }
    }

    override fun onPause() {
        super.onPause()
        pausedSinceOpen = true
    }

    @Deprecated("Activity 기반 화면이라 이 방식을 쓴다")
    override fun onRequestPermissionsResult(requestCode: Int, perms: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, perms, results)
        if (requestCode != REQUEST_NOTIFICATIONS) return
        waitingReturn = false
        act(run.onReturn(permissions.snapshot(), canAskNotificationAgain()))
    }

    // ---- 동작 ----

    private fun act(step: SetupStep) {
        val snap = permissions.snapshot()
        when (step) {
            SetupStep.AskNotificationRuntime -> {
                markNotificationAsked()
                waitingReturn = false // 결과는 onRequestPermissionsResult로 온다
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
            }
            is SetupStep.OpenScreen -> {
                if (permissions.open(this, step.kind, snap) == OpenOutcome.NO_SCREEN) {
                    noScreen.add(step.kind)
                    act(run.onNoScreen(snap, canAskNotificationAgain()))
                    return
                }
                waitingReturn = true
                pausedSinceOpen = false
            }
            SetupStep.Idle -> Unit
            SetupStep.AllDone -> finishAllDone()
        }
        render(snap)
    }

    private fun finishAllDone() {
        if (finishing) return
        finishing = true
        doneText.visibility = View.VISIBLE
        main.postDelayed({ leave() }, 1200)
    }

    /** 다음 화면으로. 연결 직후에서 왔으면 보드 화면, 아니면 닫기만. */
    private fun leave() {
        if (isFinishing) return
        if (intent.getBooleanExtra(EXTRA_THEN_BOARD, false)) {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        finish()
    }

    /** 알림 허용 창을 띄울 수 있는가: 한 번도 묻지 않았거나, 한 번 거부해 시스템이 다시 물어도 된다고 할 때. */
    private fun canAskNotificationAgain(): Boolean {
        if (PlatformPolicy(Build.VERSION.SDK_INT).notificationPermissionAction(false) == NotificationPermissionAction.NOT_NEEDED) return false
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return true
        return !askedFile().exists() || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun askedFile() = File(noBackupFilesDir, ASKED_FILE)

    private fun markNotificationAsked() {
        try {
            askedFile().writeText("1")
        } catch (e: Exception) {
            // 못 적으면 다음에 한 번 더 묻는다
        }
    }

    // ---- 그리기 ----

    private fun render(s: PermissionSnapshot) {
        val total = PermissionSetupFlow.ORDER.size
        progress.text = getString(R.string.setup_perm_progress, PermissionSetupFlow.grantedCount(s), total)
        for (kind in PermissionSetupFlow.ORDER) {
            val r = rows[kind] ?: continue
            val ok = s.granted(kind)
            if (ok) noScreen.remove(kind)
            r.status.text = getString(if (ok) R.string.setup_perm_granted else R.string.setup_perm_missing)
            r.status.setTextColor(getColor(if (ok) R.color.cp_ok else R.color.cp_bad))
            r.note.visibility = if (!ok && kind in noScreen) View.VISIBLE else View.GONE
            r.hint?.visibility = if (!ok && kind !in noScreen) View.VISIBLE else View.GONE
            r.button.visibility = if (ok || kind in noScreen) View.GONE else View.VISIBLE
        }
        startButton.visibility = if (PermissionSetupFlow.shouldShow(s)) View.VISIBLE else View.GONE
        if (!PermissionSetupFlow.shouldShow(s) && !run.running && !waitingReturn) finishAllDone()
        if (debuggable) window.decorView.post { LayoutAudit.run("permission-setup", window.decorView) }
    }

    private fun build(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(28), dp(24), dp(32))
        }
        val titleRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        titleRow.addView(View(this).apply { setBackgroundResource(R.drawable.dot_accent) }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { setMargins(dp(4), 0, dp(12), 0) })
        titleRow.addView(label(getString(R.string.setup_perm_title), TEXT_TITLE, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(titleRow, matchWrap())
        col.addView(label(getString(R.string.setup_perm_intro), TEXT_BODY, secondary = true), matchWrap(top = 8))
        progress = label("", TEXT_BODY, bold = true)
        col.addView(progress, matchWrap(top = 12))

        doneText = label(getString(R.string.setup_perm_all_done), TEXT_BODY, bold = true).apply {
            setTextColor(getColor(R.color.cp_ok))
            visibility = View.GONE
        }
        col.addView(doneText, matchWrap(top = 16))

        val actions = WrapRow(this, dp(12), dp(12))
        startButton = button(getString(R.string.setup_perm_start), primary = true) { act(run.start(permissions.snapshot(), canAskNotificationAgain())) }
        actions.addView(startButton)
        actions.addView(button(getString(R.string.setup_perm_later), primary = false) {
            run.stop()
            leave()
        })
        if (intent.getBooleanExtra(EXTRA_SETTINGS_LINK, false)) {
            actions.addView(button(getString(R.string.setup_perm_open_settings), primary = false) {
                run.stop()
                startActivity(SettingsActivity.intent(this))
                finish()
            })
        }
        col.addView(actions, matchWrap(top = 16)) // 가로 칠판에서도 스크롤 없이 보이게 목록보다 위에
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(12), dp(24), dp(20))
            setBackgroundResource(R.drawable.bg_card)
        }
        for ((i, kind) in PermissionSetupFlow.ORDER.withIndex()) {
            val (name, why) = texts(kind)
            val head = WrapRow(this, dp(16), dp(4))
            head.addView(label("${i + 1}. " + getString(name), TEXT_BODY, bold = true))
            val status = label("", TEXT_BODY, bold = true)
            head.addView(status)
            card.addView(head, matchWrap(top = if (i == 0) 4 else 20))
            card.addView(label(getString(why), TEXT_SMALL, secondary = true), matchWrap(top = 2))
            val note = label(getString(R.string.permission_no_screen), TEXT_SMALL, secondary = true).apply { visibility = View.GONE }
            card.addView(note, matchWrap(top = 2))
            // 어떤 칠판(A13)은 '다른 앱 위에 표시' 설정 화면이 비어 보인다. 열기 전에 돌아오는 길을 알려 둔다.
            val hint = if (kind == PermissionKind.OVERLAY) {
                label(getString(R.string.setup_perm_overlay_blank_hint), TEXT_SMALL, secondary = true).also { card.addView(it, matchWrap(top = 2)) }
            } else {
                null
            }
            val b = button(getString(R.string.setup_perm_item_button), primary = false) {
                act(run.start(permissions.snapshot(), canAskNotificationAgain(), only = kind))
            }
            card.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(8), 0, 0) })
            rows[kind] = Row(status, note, b, hint)
        }
        col.addView(card, matchWrap(top = 16))

        col.addView(label(getString(R.string.setup_perm_later_note), TEXT_SMALL, secondary = true), matchWrap(top = 12))

        val box = MaxWidth(this, dp(CONTENT_MAX_WIDTH_DP))
        box.addView(col, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL))
        return ScrollView(this).apply {
            isFillViewport = true
            addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    private fun texts(kind: PermissionKind): Pair<Int, Int> = when (kind) {
        PermissionKind.NOTIFICATION -> R.string.permission_notification to R.string.setup_perm_why_notification
        PermissionKind.OVERLAY -> R.string.permission_overlay to R.string.setup_perm_why_overlay
        PermissionKind.BATTERY -> R.string.permission_battery to R.string.setup_perm_why_battery
    }

    private fun label(text: String, sp: Float, bold: Boolean = false, secondary: Boolean = false): TextView = TextView(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(getColor(if (secondary) R.color.cp_ink2 else R.color.cp_ink))
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun button(text: String, primary: Boolean, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        stateListAnimator = null
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_BODY)
        setTypeface(typeface, Typeface.BOLD)
        minHeight = dp(BUTTON_HEIGHT_DP)
        minimumHeight = minHeight
        minWidth = dp(120)
        minimumWidth = minWidth
        setPadding(dp(20), dp(10), dp(20), dp(10))
        maxLines = 3
        if (primary) {
            setBackgroundResource(R.drawable.bg_btn_primary)
            setTextColor(getColor(R.color.cp_acc_ink))
        } else {
            setBackgroundResource(R.drawable.bg_btn_secondary)
            setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()), intArrayOf(getColor(R.color.cp_ink3), getColor(R.color.cp_ink))))
        }
        setOnClickListener { onClick() }
    }

    private fun matchWrap(top: Int = 0) = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(top), 0, 0) }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** 넓은 칠판에서 내용이 끝없이 늘어나지 않게 폭을 묶는 틀. */
    private class MaxWidth(context: Context, private val maxPx: Int) : FrameLayout(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val w = MeasureSpec.getSize(widthMeasureSpec)
            super.onMeasure(if (w > maxPx) MeasureSpec.makeMeasureSpec(maxPx, MeasureSpec.EXACTLY) else widthMeasureSpec, heightMeasureSpec)
        }
    }

    companion object {
        private const val REQUEST_NOTIFICATIONS = 7811
        private const val ASKED_FILE = "notification_permission_asked"
        private const val EXTRA_THEN_BOARD = "then_board"
        private const val EXTRA_SETTINGS_LINK = "settings_link"
        private const val TEXT_TITLE = 34f
        private const val TEXT_BODY = 24f
        private const val TEXT_SMALL = 20f
        private const val BUTTON_HEIGHT_DP = 64
        private const val CONTENT_MAX_WIDTH_DP = 960

        /** 빠진 권한이 있는가(앱 시작·연결 직후·설정 열기가 이 화면을 끼울지 정한다). */
        fun needed(context: Context): Boolean = PermissionSetupFlow.shouldShow(AndroidPermissions(context).snapshot())

        /** 칠판 연결 직후·앱 시작: 끝나거나 [나중에]를 누르면 보드 화면으로. */
        fun thenBoardIntent(context: Context): Intent = Intent(context, PermissionSetupActivity::class.java).putExtra(EXTRA_THEN_BOARD, true)

        /** 보드의 ⚙️·진단에서 연결 설정을 열 때 빠진 권한이 있으면: [연결 설정 열기] 단추를 함께 보인다. */
        fun fromSettingsIntent(context: Context): Intent = Intent(context, PermissionSetupActivity::class.java).putExtra(EXTRA_SETTINGS_LINK, true)

        /** 연결 설정 화면의 [차례로 허용하기]. */
        fun intent(context: Context): Intent = Intent(context, PermissionSetupActivity::class.java)
    }
}
