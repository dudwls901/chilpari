package kr.chilpari.board.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors
import kr.chilpari.board.BoardService
import kr.chilpari.board.R
import kr.chilpari.board.logic.CodeFileResult
import kr.chilpari.board.logic.ConnectionCodeFile
import kr.chilpari.board.host.AndroidSettingsOpener
import kr.chilpari.board.platform.AndroidPermissions
import kr.chilpari.board.platform.PermissionGuidePresenter
import kr.chilpari.board.platform.PermissionGuideView
import kr.chilpari.board.platform.PermissionKind
import kr.chilpari.board.platform.PermissionRowState
import kr.chilpari.board.net.HttpBoardTransport
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.ScreenSettings
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.SettingsStores

/** 저장소를 [SettingsGateway]로 보이게 하는 어댑터. */
class StoreSettingsGateway(private val store: SettingsStore) : SettingsGateway {
    override fun maskedCode(): String? = store.maskedCode()

    override fun currentClass(): ScreenSettings? = store.readForScreen()

    override fun save(code: String?, grade: Long, klass: Long): SaveResult = store.save(code, grade, klass)
}

/** 네트워크 일은 스레드 하나에서 하고 결과는 주 스레드로 돌려준다. */
class MainThreadBackground : Background {
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "chilpari-settings-test").apply { isDaemon = true } }
    private val main = Handler(Looper.getMainLooper())

    override fun <T> run(work: () -> T, done: (T) -> Unit) {
        worker.execute {
            val result = work()
            main.post { done(result) }
        }
    }
}

/** 서비스를 코드 변경 때 멈췄다 시작한다. */
class ServiceStarter(private val context: Context) : ServiceRestarter {
    override fun apply(restart: Boolean): Boolean {
        if (restart) BoardService.stop(context)
        return BoardService.start(context)
    }
}

/**
 * B1 연결 설정 화면. 일반 Android View만 쓰는 얇은 껍데기이고 규칙은 모두 [SettingsPresenter]에 있다(JVM 시험).
 * 터치 보드에서 쓰도록 글자와 버튼을 크게 하고, 붙여넣기 버튼과 화면 키보드 입력을 모두 받는다.
 * 연결 코드는 가려서 입력받고, 저장된 코드는 가린 표시로만 보인다. 방향이 바뀌어도 다시 만들지 않는다(입력 유지).
 */
class SettingsActivity : Activity(), SettingsView {
    private lateinit var presenter: SettingsPresenter
    private lateinit var storedLabel: TextView
    private lateinit var codeInput: EditText
    private lateinit var gradeInput: EditText
    private lateinit var classInput: EditText
    private lateinit var noticeText: TextView
    private lateinit var testButton: Button
    private lateinit var saveButton: Button
    private lateinit var importButton: Button
    private lateinit var importPanel: LinearLayout
    private lateinit var importServer: TextView
    private val fileReader = MainThreadBackground()
    private var rendering = false
    private lateinit var permissionPresenter: PermissionGuidePresenter
    private val permissionRows = mutableMapOf<PermissionKind, PermissionRowViews>()

    private class PermissionRowViews(val status: TextView, val guide: TextView, val button: Button)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTitle(R.string.settings_title)
        setContentView(buildContent())

        val store = SettingsStores.create(applicationContext)
        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        presenter = SettingsPresenter(
            gateway = StoreSettingsGateway(store),
            tester = PollConnectionTester(
                stored = { store.readForPoller() },
                transportFor = { url, token -> HttpBoardTransport(url, token, { }, allowLocalCleartext = debuggable) },
            ),
            restarter = ServiceStarter(applicationContext),
            background = MainThreadBackground(),
            view = this,
        )
        presenter.start()
        val permissions = AndroidPermissions(this)
        permissionPresenter = PermissionGuidePresenter(
            snapshot = { permissions.snapshot() },
            open = { kind, snap -> permissions.open(this, kind, snap) },
            view = object : PermissionGuideView {
                override fun render(rows: List<PermissionRowState>) = renderPermissions(rows)
            },
        )
        permissionPresenter.refresh()
        AndroidSettingsOpener.cancelNotification(this) // '연결 설정 열기' 알림이 남아 있으면 지운다
    }

    /** 설정 화면에서 허용하고 돌아온 결과가 바로 보이게 다시 읽는다. */
    override fun onResume() {
        super.onResume()
        if (::permissionPresenter.isInitialized) permissionPresenter.refresh()
    }

    private fun renderPermissions(rows: List<PermissionRowState>) {
        for (row in rows) {
            val v = permissionRows[row.kind] ?: continue
            val (labelRes, guideRes) = permissionTexts(row.kind)
            v.status.text = getString(
                if (row.granted) R.string.permission_status_ok else R.string.permission_status_missing,
                getString(labelRes),
            )
            v.status.setTextColor(if (row.granted) COLOR_OK else COLOR_ERROR)
            v.guide.text = when {
                row.granted -> ""
                row.noScreen -> getString(R.string.permission_no_screen)
                else -> getString(guideRes)
            }
            v.guide.visibility = if (row.granted) View.GONE else View.VISIBLE
            v.button.visibility = if (row.showButton) View.VISIBLE else View.GONE
        }
    }

    private fun permissionTexts(kind: PermissionKind): Pair<Int, Int> = when (kind) {
        PermissionKind.OVERLAY -> R.string.permission_overlay to R.string.permission_overlay_guide
        PermissionKind.BATTERY -> R.string.permission_battery to R.string.permission_battery_guide
        PermissionKind.NOTIFICATION -> R.string.permission_notification to R.string.permission_notification_guide
    }

    override fun onDestroy() {
        presenter.dispose()
        super.onDestroy()
    }

    override fun close() = finish()

    override fun render(state: SettingsUiState) {
        rendering = true
        try {
            setIfDifferent(codeInput, state.code)
            setIfDifferent(gradeInput, state.grade)
            setIfDifferent(classInput, state.klass)
            storedLabel.text = state.storedMask?.let { getString(R.string.settings_stored_code, it) }
                ?: getString(R.string.settings_no_stored_code)
            codeInput.hint = getString(if (state.storedMask != null) R.string.settings_code_hint_keep else R.string.settings_code_hint)
            val running = state.test == TestStatus.RUNNING
            testButton.isEnabled = state.canTest
            importButton.isEnabled = state.canTest
            importPanel.visibility = if (state.importPreview != null) View.VISIBLE else View.GONE
            importServer.text = state.importPreview ?: ""
            saveButton.isEnabled = state.canSave
            testButton.setText(if (running) R.string.settings_testing else R.string.settings_test)
            noticeText.text = state.notice?.let { getString(noticeRes(it)) } ?: ""
            noticeText.setTextColor(if (state.test == TestStatus.PASSED) COLOR_OK else COLOR_ERROR)
        } finally {
            rendering = false
        }
    }

    private fun setIfDifferent(edit: EditText, text: String) {
        if (edit.text.toString() != text) edit.setText(text)
    }

    private fun noticeRes(n: Notice): Int = when (n) {
        Notice.NEED_CODE -> R.string.notice_need_code
        Notice.BAD_CODE -> R.string.notice_bad_code
        Notice.BAD_GRADE -> R.string.notice_bad_grade
        Notice.BAD_CLASS -> R.string.notice_bad_class
        Notice.TEST_PASSED -> R.string.notice_test_passed
        Notice.TEST_BAD_TOKEN -> R.string.notice_test_bad_token
        Notice.TEST_BAD_CLASS -> R.string.notice_test_bad_class
        Notice.TEST_NOT_READY -> R.string.notice_test_not_ready
        Notice.TEST_NETWORK -> R.string.notice_test_network
        Notice.TEST_SERVER_ERROR -> R.string.notice_test_server_error
        Notice.TEST_OTHER -> R.string.notice_test_other
        Notice.TEST_FIRST -> R.string.notice_test_first
        Notice.SAVE_STORAGE_UNAVAILABLE -> R.string.notice_save_storage
        Notice.SAVED_SERVICE_NOT_STARTED -> R.string.notice_service_not_started
        Notice.IMPORT_NOT_FOUND -> R.string.notice_import_not_found
        Notice.IMPORT_MULTIPLE -> R.string.notice_import_multiple
        Notice.IMPORT_TOO_LARGE -> R.string.notice_import_too_large
        Notice.IMPORT_UNREADABLE -> R.string.notice_import_unreadable
        Notice.IMPORT_UNAVAILABLE -> R.string.notice_import_unavailable
        Notice.IMPORT_FILLED -> R.string.notice_import_filled
    }

    private fun buildContent(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(32), dp(24), dp(32), dp(24))
        }
        column.addView(label(R.string.settings_title, TEXT_TITLE))
        storedLabel = label(0, TEXT_BODY)
        column.addView(storedLabel)

        column.addView(label(R.string.settings_code_label, TEXT_BODY))
        codeInput = editText(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
        codeInput.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        codeInput.addTextChangedListener(watcher { presenter.onCodeChanged(it) })
        val pasteButton = button(R.string.settings_paste) { presenter.onPaste(clipboardText()) }
        val codeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        codeRow.addView(codeInput, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        codeRow.addView(pasteButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(BUTTON_HEIGHT_DP)))
        column.addView(codeRow)

        // 파일에서 가져오기(#81): 화면 키보드로 긴 코드를 치기 어려운 보드용. 시스템 파일 선택창으로 글 파일 하나만 읽는다(저장소 권한 없음).
        importButton = button(R.string.settings_import_file) { openFilePicker() }
        column.addView(importButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(BUTTON_HEIGHT_DP)).apply { setMargins(0, dp(8), 0, 0) })
        importPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(16), dp(8), dp(16), dp(8))
            setBackgroundColor(0xFFEFF4FF.toInt())
        }
        importPanel.addView(label(R.string.settings_import_confirm_title, TEXT_BODY))
        importServer = label(0, TEXT_BODY)
        importPanel.addView(importServer)
        // 좁은 화면에서도 글자가 잘리지 않도록 단추를 위아래로 쌓는다.
        importPanel.addView(button(R.string.settings_import_yes) { presenter.onImportConfirm() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(BUTTON_HEIGHT_DP)).apply { setMargins(0, dp(8), 0, 0) })
        importPanel.addView(button(R.string.settings_import_no) { presenter.onImportCancel() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(BUTTON_HEIGHT_DP)).apply { setMargins(0, dp(8), 0, 0) })
        column.addView(importPanel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(8), 0, 0) })

        val classRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        gradeInput = editText(InputType.TYPE_CLASS_NUMBER).apply { minEms = 3 }
        gradeInput.addTextChangedListener(watcher { presenter.onGradeChanged(it) })
        classInput = editText(InputType.TYPE_CLASS_NUMBER).apply { minEms = 3 }
        classInput.addTextChangedListener(watcher { presenter.onClassChanged(it) })
        classRow.addView(label(R.string.settings_grade, TEXT_BODY))
        classRow.addView(gradeInput)
        classRow.addView(label(R.string.settings_class, TEXT_BODY).apply { setPadding(dp(24), 0, 0, 0) })
        classRow.addView(classInput)
        column.addView(classRow)

        testButton = button(R.string.settings_test) { presenter.onTestClicked() }
        saveButton = button(R.string.settings_save) { presenter.onSaveClicked() }
        val cancelButton = button(R.string.settings_cancel) { presenter.onCancelClicked() }
        val buttonRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (b in listOf(testButton, saveButton, cancelButton)) {
            buttonRow.addView(b, LinearLayout.LayoutParams(0, dp(BUTTON_HEIGHT_DP), 1f).apply { setMargins(0, dp(16), dp(12), 0) })
        }
        column.addView(buttonRow)

        noticeText = label(0, TEXT_BODY).apply { setPadding(0, dp(16), 0, 0) }
        column.addView(noticeText)

        column.addView(label(R.string.permission_title, TEXT_TITLE).apply { setPadding(0, dp(32), 0, dp(4)) })
        for (kind in PermissionKind.entries) {
            val status = label(0, TEXT_BODY)
            val guide = label(0, TEXT_SMALL)
            val open = button(R.string.permission_open) { permissionPresenter.onOpenClicked(kind) }
            column.addView(status)
            column.addView(guide)
            column.addView(open, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(BUTTON_HEIGHT_DP)))
            permissionRows[kind] = PermissionRowViews(status, guide, open)
        }

        // U4 측정 화면(#72). 일부러 눌러야 열리는 작은 버튼이다.
        column.addView(button(R.string.settings_open_experiment) { startActivity(kr.chilpari.board.experiment.ExperimentActivity.intent(this)) })
        return ScrollView(this).apply {
            isFillViewport = true
            addView(column)
        }
    }

    private fun label(res: Int, sp: Float): TextView = TextView(this).apply {
        if (res != 0) setText(res)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(Color.BLACK)
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun editText(type: Int): EditText = EditText(this).apply {
        inputType = type
        setSingleLine(true)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_INPUT)
        minimumHeight = dp(BUTTON_HEIGHT_DP)
    }

    private fun button(res: Int, onClick: () -> Unit): Button = Button(this).apply {
        setText(res)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_BODY)
        minHeight = dp(BUTTON_HEIGHT_DP)
        setOnClickListener { onClick() }
    }

    private fun watcher(onChange: (String) -> Unit) = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit

        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit

        override fun afterTextChanged(s: Editable?) {
            if (!rendering) onChange(s?.toString() ?: "")
        }
    }

    private fun openFilePicker() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*" // 보드의 파일 앱이 .txt를 다른 종류로 표시해도 고를 수 있게 한다. 내용은 코드 모양으로만 거른다.
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
        }
        try {
            startActivityForResult(intent, REQUEST_PICK_CODE_FILE)
        } catch (e: ActivityNotFoundException) {
            presenter.onImportUnavailable()
        } catch (e: SecurityException) {
            presenter.onImportUnavailable()
        }
    }

    @Deprecated("Activity 기반 화면이라 이 방식을 쓴다(저장소 권한 없이 선택창 결과만 받는다)")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_PICK_CODE_FILE || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        val resolver = contentResolver
        // 파일은 8KB까지만 읽고 바로 닫는다. 내용은 결과(코드 한 개)만 남기고 버리며, 파일은 바꾸거나 지우지 않는다.
        fileReader.run({
            try {
                resolver.openInputStream(uri)?.use { ConnectionCodeFile.read(it) } ?: CodeFileResult.Unreadable
            } catch (e: Exception) {
                CodeFileResult.Unreadable
            }
        }) { result -> if (!isFinishing && !isDestroyed) presenter.onFileResult(result) }
    }

    private fun clipboardText(): String? {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount == 0) return null
        return clip.getItemAt(0).coerceToText(this)?.toString()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TEXT_TITLE = 32f
        private const val TEXT_BODY = 24f
        private const val TEXT_SMALL = 20f
        private const val TEXT_INPUT = 28f
        private const val BUTTON_HEIGHT_DP = 72
        private const val REQUEST_PICK_CODE_FILE = 81
        private const val COLOR_OK = 0xFF1B6E2D.toInt()
        private const val COLOR_ERROR = 0xFFB3261E.toInt()

        /** 이 화면을 여는 intent. 보드 화면의 ⚙️(`openSettings`)와 첫 실행이 쓴다. */
        fun intent(context: Context): Intent = Intent(context, SettingsActivity::class.java)
    }
}
