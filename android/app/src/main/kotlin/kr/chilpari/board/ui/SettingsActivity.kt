package kr.chilpari.board.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.widget.FrameLayout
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
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors
import kr.chilpari.board.BoardService
import kr.chilpari.board.R
import kr.chilpari.board.boot.ActivityRevive
import kr.chilpari.board.logic.CodeFileResult
import kr.chilpari.board.logic.ConnectionCodeFile
import kr.chilpari.board.host.AndroidSettingsOpener
import kr.chilpari.board.platform.AndroidPermissions
import kr.chilpari.board.platform.PermissionGuidePresenter
import kr.chilpari.board.platform.PermissionGuideView
import kr.chilpari.board.platform.PermissionKind
import kr.chilpari.board.platform.PermissionRowState
import kr.chilpari.board.platform.SetupEntry
import kr.chilpari.board.net.HttpBoardTransport
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.ScreenSettings
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.update.AndroidUpdater
import kr.chilpari.board.update.DownloadResult
import kr.chilpari.board.update.FetchResult
import kr.chilpari.board.update.InstallEvents
import kr.chilpari.board.update.InstallOutcome
import kr.chilpari.board.update.Problem
import kr.chilpari.board.update.Step
import kr.chilpari.board.update.UpdateEffect
import kr.chilpari.board.update.UpdateMachine
import kr.chilpari.board.update.UpdateMemo
import kr.chilpari.board.update.UpdateRules
import kr.chilpari.board.update.UpdateBadge
import kr.chilpari.board.update.UpdateState

/** 저장소를 [SettingsGateway]로 보이게 하는 어댑터. */
class StoreSettingsGateway(private val store: SettingsStore) : SettingsGateway {
    /** 이 화면에서 한 번이라도 저장했나(QR 연결 화면이 '연결 코드로 연결' 뒤 돌아왔을 때 보드로 넘어갈지 정한다). */
    var savedOnce = false
        private set

    override fun maskedCode(): String? = store.maskedCode()

    override fun currentClass(): ScreenSettings? = store.readForScreen()

    override fun save(code: String?, grade: Long, klass: Long): SaveResult =
        store.save(code, grade, klass).also { if (it == SaveResult.Saved) savedOnce = true }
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
    private lateinit var gateway: StoreSettingsGateway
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
    private lateinit var scroll: ScrollView
    private var shownNotice: Notice? = null
    private var panelWasVisible = false
    private val fileReader = MainThreadBackground()
    private var rendering = false
    private lateinit var permissionPresenter: PermissionGuidePresenter
    private val permissionRows = mutableMapOf<PermissionKind, PermissionRowViews>()
    private lateinit var permissionSetupButton: Button
    private lateinit var permissionAllGranted: TextView
    private lateinit var updates: UpdateMachine
    private lateinit var updateStatus: TextView
    private lateinit var updateNote: TextView
    private lateinit var updateCheckButton: Button
    private lateinit var updateInstallButton: Button
    private val updateWorker = MainThreadBackground()
    private val installListener = object : InstallEvents.Listener {
        override fun onConfirm(confirm: Intent) {
            runOnUiThread {
                try {
                    startActivity(confirm)
                } catch (e: Exception) {
                    updateStep(updates.onInstallResult(InstallOutcome.FAILED))
                }
            }
        }

        override fun onOutcome(outcome: InstallOutcome) {
            runOnUiThread { updateStep(updates.onInstallResult(outcome)) }
        }
    }

    private class PermissionRowViews(val status: TextView, val guide: TextView, val button: Button)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTitle(R.string.settings_title) // 제목 막대는 없지만 최근 앱 목록 이름으로 쓰인다
        setContentView(buildContent())
        SystemBarInsets.apply(scroll, ime = true) // Android 15+: 상태 표시줄·내비게이션 막대·키보드 밑으로 들어가지 않게
        // 이 화면만 새 프로세스로 다시 띄워졌을 때도 서비스를 되살린다(#123).
        ActivityRevive.run(this)

        val store = SettingsStores.create(applicationContext)
        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        gateway = StoreSettingsGateway(store)
        presenter = SettingsPresenter(
            gateway = gateway,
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
        startUpdates()
        if (debuggable) window.decorView.viewTreeObserver.addOnGlobalLayoutListener { LayoutAudit.run("settings", window.decorView) }
        AndroidSettingsOpener.cancelNotification(this) // '연결 설정 열기' 알림이 남아 있으면 지운다
    }

    /** 설정 화면에서 허용하고 돌아온 결과가 바로 보이게 다시 읽는다. */
    override fun onResume() {
        super.onResume()
        if (::permissionPresenter.isInitialized) permissionPresenter.refresh()
        // 설치 허용 설정에서 돌아왔으면 이어서 받는다(허용하지 않았으면 안내만)
        if (::updates.isInitialized) updateStep(updates.onResumed(AndroidUpdater.canInstall(this)))
    }

    // ---- 앱 업데이트(2026-12-26 결정: 누를 때만 설치) ----

    private fun startUpdates() {
        updates = UpdateMachine(AndroidUpdater.currentCode, AndroidUpdater.debugBuild)
        InstallEvents.listener = installListener
        val memo = AndroidUpdater.readMemo(this)
        updateStep(updates.restore(memo))
        // 하루 넘게 확인하지 않았으면 이 화면을 열 때 조용히 확인한다(창을 띄우지 않고 이 카드에만 보인다)
        if (UpdateRules.isDue(System.currentTimeMillis(), memo?.checkedAtMs)) updateStep(updates.onCheckClicked())
    }

    private fun updateStep(step: Step) {
        renderUpdate(step.state)
        val app = applicationContext
        when (val e = step.effect) {
            UpdateEffect.None -> Unit
            UpdateEffect.FetchInfo -> updateWorker.run({
                AndroidUpdater.http().fetchInfo().also { r ->
                    if (r is FetchResult.Ok) AndroidUpdater.writeMemo(app, UpdateMemo(System.currentTimeMillis(), r.info))
                }
            }) { r -> if (!isDestroyed) updateStep(updates.onFetched(r)) }
            UpdateEffect.OpenPermissionScreen -> if (!AndroidUpdater.openPermissionScreen(this)) updateStep(updates.onPermissionScreenMissing())
            is UpdateEffect.Download -> updateWorker.run({
                try {
                    AndroidUpdater.downloadAndVerify(app, e.info)
                } catch (x: Exception) {
                    DownloadResult.STORAGE
                }
            }) { r -> if (!isDestroyed) updateStep(updates.onDownloaded(r)) }
            is UpdateEffect.Install -> updateWorker.run({ AndroidUpdater.commitInstall(app, AndroidUpdater.apkFile(app)) }) { ok ->
                if (!ok && !isDestroyed) updateStep(updates.onSessionFailed())
            }
        }
    }

    private fun renderUpdate(s: UpdateState) {
        updateCheckButton.isEnabled = !updates.busy
        updateInstallButton.visibility = if (s is UpdateState.Available && !s.debugBuild) View.VISIBLE else View.GONE
        updateStatus.setTextColor(color(if (s is UpdateState.Available) R.color.cp_ok else R.color.cp_ink))
        updateStatus.text = when (s) {
            UpdateState.Idle -> getString(R.string.update_idle)
            UpdateState.Checking -> getString(R.string.update_checking)
            is UpdateState.UpToDate -> getString(R.string.update_up_to_date, s.latestName)
            is UpdateState.CheckFailed -> getString(problemRes(s.problem))
            is UpdateState.Available -> getString(R.string.update_available, s.info.versionName)
            is UpdateState.WaitingPermission -> getString(R.string.update_available, s.info.versionName)
            is UpdateState.Downloading -> getString(R.string.update_downloading, s.info.versionName)
            is UpdateState.Installing -> getString(R.string.update_available, s.info.versionName)
        }
        val note: String? = when (s) {
            is UpdateState.Available -> when {
                s.debugBuild -> getString(R.string.update_debug_note)
                s.problem != null -> getString(problemRes(s.problem))
                else -> getString(R.string.update_available_note)
            }
            is UpdateState.WaitingPermission -> getString(R.string.update_waiting_permission)
            is UpdateState.Installing -> getString(R.string.update_installing)
            else -> null
        }
        updateNote.text = note ?: ""
        updateNote.visibility = if (note == null) View.GONE else View.VISIBLE
        val problem = (s as? UpdateState.Available)?.problem
        updateNote.setTextColor(color(if (problem != null) R.color.cp_bad else R.color.cp_ink2))
        if (s is UpdateState.CheckFailed) updateStatus.setTextColor(color(R.color.cp_bad))
    }

    private fun problemRes(p: Problem): Int = when (p) {
        Problem.CHECK_NETWORK -> R.string.update_problem_check_network
        Problem.CHECK_BAD_INFO -> R.string.update_problem_check_bad_info
        Problem.NEED_PERMISSION -> R.string.update_problem_need_permission
        Problem.NO_PERMISSION_SCREEN -> R.string.update_problem_no_permission_screen
        Problem.DOWNLOAD_NETWORK -> R.string.update_problem_download_network
        Problem.HASH_MISMATCH -> R.string.update_problem_hash
        Problem.WRONG_APK -> R.string.update_problem_wrong_apk
        Problem.STORAGE -> R.string.update_problem_storage
        Problem.TOO_LARGE -> R.string.update_problem_too_large
        Problem.INSTALL_CANCELLED -> R.string.update_problem_cancelled
        Problem.INSTALL_CONFLICT -> R.string.update_problem_conflict
        Problem.INSTALL_BLOCKED -> R.string.update_problem_blocked
        Problem.INSTALL_FAILED -> R.string.update_problem_failed
    }

    private fun renderPermissions(rows: List<PermissionRowState>) {
        for (row in rows) {
            val v = permissionRows[row.kind] ?: continue
            val (labelRes, guideRes) = permissionTexts(row.kind)
            v.status.text = getString(
                if (row.granted) R.string.permission_status_ok else R.string.permission_status_missing,
                getString(labelRes),
            )
            v.status.setTextColor(color(if (row.granted) R.color.cp_ok else R.color.cp_bad))
            v.guide.text = when {
                row.granted -> ""
                row.noScreen -> getString(R.string.permission_no_screen)
                else -> getString(guideRes)
            }
            v.guide.visibility = if (row.granted) View.GONE else View.VISIBLE
            v.button.visibility = if (row.showButton) View.VISIBLE else View.GONE
        }
        // 세 가지가 모두 허용됐으면 [차례로 허용하기] 대신 '모두 허용됨'
        val allGranted = SetupEntry.of(rows) == SetupEntry.ALL_GRANTED
        permissionSetupButton.visibility = if (allGranted) View.GONE else View.VISIBLE
        permissionAllGranted.visibility = if (allGranted) View.VISIBLE else View.GONE
    }

    private fun permissionTexts(kind: PermissionKind): Pair<Int, Int> = when (kind) {
        PermissionKind.OVERLAY -> R.string.permission_overlay to R.string.permission_overlay_guide
        PermissionKind.BATTERY -> R.string.permission_battery to R.string.permission_battery_guide
        PermissionKind.NOTIFICATION -> R.string.permission_notification to R.string.permission_notification_guide
    }

    override fun onDestroy() {
        if (InstallEvents.listener === installListener) InstallEvents.listener = null
        presenter.dispose()
        super.onDestroy()
    }

    override fun close() {
        if (gateway.savedOnce) setResult(RESULT_OK)
        finish()
    }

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
            // 화면이 길어 단추 아래 안내나 확인 창이 화면 밖에 있을 수 있어, 새로 나타나면 보이는 곳으로 끌어온다
            val panelVisible = state.importPreview != null
            if (panelVisible && !panelWasVisible) importPanel.post { importPanel.requestRectangleOnScreen(android.graphics.Rect(0, 0, importPanel.width, importPanel.height + dp(16)), false) }
            panelWasVisible = panelVisible
            if (state.notice != null && state.notice != shownNotice) noticeText.post { noticeText.requestRectangleOnScreen(android.graphics.Rect(0, 0, noticeText.width, noticeText.height + dp(16)), false) }
            shownNotice = state.notice
            noticeText.setTextColor(color(if (state.test == TestStatus.PASSED) R.color.cp_ok else R.color.cp_bad))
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
        val column = MaxWidthColumn(this, dp(CONTENT_MAX_WIDTH_DP)).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(28), dp(24), dp(32))
        }
        // 제목: 포인트 색 점 하나와 큰 글씨
        val titleRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        titleRow.addView(View(this).apply { setBackgroundResource(R.drawable.dot_accent) }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { setMargins(dp(8), 0, dp(8), 0) })
        titleRow.addView(label(R.string.settings_title, TEXT_TITLE, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        column.addView(titleRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 0, 0, dp(16)) })

        // 앱 업데이트 카드(2026-12-30 현장: 맨 아래라 있는 줄 몰랐다). 새 버전이 있으면 맨 위에 두고, 없으면 제자리에 두되
        // 위쪽의 짧은 [앱 업데이트 ↓] 단추로 곧바로 내려간다. 자리는 이 화면을 열 때 한 번 정한다(보는 중에 카드가 옮겨 다니지 않게).
        val updateOnTop = UpdateBadge.show(AndroidUpdater.currentCode, AndroidUpdater.readMemo(this))
        val update = buildUpdateCard()
        if (updateOnTop) {
            column.addView(update, cardParams())
        } else {
            column.addView(
                button(R.string.update_jump, primary = false) { scroll.smoothScrollTo(0, (update.top - dp(12)).coerceAtLeast(0)) },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 0, 0, dp(16)) },
            )
        }

        // 연결 카드
        val connect = card()
        storedLabel = label(0, TEXT_BODY, secondary = true)
        connect.addView(storedLabel)

        connect.addView(label(R.string.settings_code_label, TEXT_BODY, bold = true))
        codeInput = editText(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
        codeInput.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        codeInput.addTextChangedListener(watcher { presenter.onCodeChanged(it) })
        val pasteButton = button(R.string.settings_paste, primary = false) { presenter.onPaste(clipboardText()) }
        // 폭이 좁은 화면(폰)에서도 글자가 잘리지 않도록 입력칸과 단추를 위아래로 쌓는다.
        connect.addView(codeInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        connect.addView(pasteButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })

        // 파일에서 가져오기(#81): 화면 키보드로 긴 코드를 치기 어려운 보드용. 시스템 파일 선택창으로 글 파일 하나만 읽는다(저장소 권한 없음).
        importButton = button(R.string.settings_import_file, primary = false) { openFilePicker() }
        connect.addView(importButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })
        importPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(20), dp(12), dp(20), dp(16))
            setBackgroundResource(R.drawable.bg_panel)
        }
        importPanel.addView(label(R.string.settings_import_confirm_title, TEXT_BODY, bold = true))
        importServer = label(0, TEXT_BODY)
        importPanel.addView(importServer)
        // 좁은 화면에서도 글자가 잘리지 않도록 단추를 위아래로 쌓는다.
        importPanel.addView(button(R.string.settings_import_yes, primary = true) { presenter.onImportConfirm() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(8), 0, 0) })
        importPanel.addView(button(R.string.settings_import_no, primary = false) { presenter.onImportCancel() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(8), 0, 0) })
        connect.addView(importPanel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })

        val classRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        gradeInput = editText(InputType.TYPE_CLASS_NUMBER).apply { minEms = 3 }
        gradeInput.addTextChangedListener(watcher { presenter.onGradeChanged(it) })
        classInput = editText(InputType.TYPE_CLASS_NUMBER).apply { minEms = 3 }
        classInput.addTextChangedListener(watcher { presenter.onClassChanged(it) })
        classRow.addView(label(R.string.settings_grade, TEXT_BODY, bold = true))
        classRow.addView(gradeInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(12), 0, 0, 0) })
        classRow.addView(label(R.string.settings_class, TEXT_BODY, bold = true).apply { setPadding(dp(28), 0, 0, 0) })
        classRow.addView(classInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(12), 0, 0, 0) })
        connect.addView(classRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })

        testButton = button(R.string.settings_test, primary = false) { presenter.onTestClicked() }
        saveButton = button(R.string.settings_save, primary = true) { presenter.onSaveClicked() }
        val cancelButton = button(R.string.settings_cancel, primary = false) { presenter.onCancelClicked() }
        // 두 단추를 옆으로 놓되 자리가 모자라면(폰·큰 글자) 다음 줄로 넘긴다. 단추 안 글자는 줄을 바꿀 수 있다.
        val buttonRow = WrapRow(this, dp(12), dp(12))
        for (b in listOf(testButton, saveButton)) buttonRow.addView(b, ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        connect.addView(buttonRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(20), 0, 0) })
        connect.addView(cancelButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })

        noticeText = label(0, TEXT_BODY, bold = true).apply { setPadding(0, dp(16), 0, 0) }
        connect.addView(noticeText)
        column.addView(connect, cardParams())

        // 앱 대신 웹으로(2026-12-31 결정): 앱 화면이 안 뜰 때 이 칠판의 연결 그대로 브라우저로 칠판 화면을 연다(WebBoardOpener)
        val web = card()
        web.addView(label(R.string.web_open_title, TEXT_TITLE_SMALL, bold = true))
        web.addView(label(R.string.web_open_note, TEXT_SMALL, secondary = true))
        web.addView(
            button(R.string.web_open_button, primary = false) { WebBoardOpener.openWithToast(this) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) },
        )
        column.addView(web, cardParams())

        // 권한 안내 카드
        val perms = card()
        perms.addView(label(R.string.permission_title, TEXT_TITLE_SMALL, bold = true))
        for (kind in PermissionKind.entries) {
            val status = label(0, TEXT_BODY, bold = true)
            val guide = label(0, TEXT_SMALL, secondary = true)
            val open = button(R.string.permission_open, primary = false) { permissionPresenter.onOpenClicked(kind) }
            perms.addView(status)
            perms.addView(guide)
            perms.addView(open, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            permissionRows[kind] = PermissionRowViews(status, guide, open)
        }
        permissionSetupButton = button(R.string.settings_open_permission_setup, primary = true) { startActivity(PermissionSetupActivity.intent(this)) }
        perms.addView(
            permissionSetupButton,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(16), 0, 0) },
        )
        permissionAllGranted = label(R.string.settings_permissions_all_granted, TEXT_BODY, bold = true).apply {
            setTextColor(color(R.color.cp_ok))
            visibility = View.GONE
        }
        perms.addView(permissionAllGranted, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })
        column.addView(perms, cardParams())

        if (!updateOnTop) column.addView(update, cardParams())

        // 칠판 QR 연결(학교 고르기부터). 다른 학교로 옮기거나 토큰이 바뀌었을 때.
        column.addView(
            button(R.string.settings_open_pairing, primary = false) {
                startActivity(kr.chilpari.board.pairing.PairingActivity.intent(this))
                finish()
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(4), 0, dp(12)) },
        )
        // U4 측정 화면(#72). 일부러 눌러야 열리는 작은 버튼이다.
        column.addView(
            button(R.string.settings_open_experiment, primary = false) { startActivity(kr.chilpari.board.experiment.ExperimentActivity.intent(this)) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(4), 0, 0) },
        )
        // 앱에 들어간 외부 코드의 라이선스 고지(qrcodegen, MIT). 글은 res/values/open_source_notice.xml
        column.addView(
            button(R.string.settings_open_source, primary = false) { showOpenSourceNotice() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) },
        )
        scroll = ScrollView(this).apply { isFillViewport = true }
        scroll.addView(column, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL))
        return scroll
    }

    /** 앱 업데이트 카드: 공개 GitHub Release의 최신판과 견주고, 누를 때만 받아 설치 화면을 띄운다. */
    private fun buildUpdateCard(): LinearLayout {
        val update = card()
        update.addView(label(R.string.update_title, TEXT_TITLE_SMALL, bold = true))
        update.addView(label(0, TEXT_SMALL, secondary = true).apply { text = getString(R.string.update_current, kr.chilpari.board.BuildConfig.VERSION_NAME) })
        // 이 기기의 WebView(2026-12-31 현장: 관리자가 칠판 설정에서 WebView 버전을 찾지 못했다). 칠판 화면이 안 뜰 때 알려 줄 값
        kr.chilpari.board.host.WebViewText.format(kr.chilpari.board.host.currentWebViewPackage(), kr.chilpari.board.host.currentWebViewVersion())?.let { wv ->
            update.addView(label(0, TEXT_SMALL, secondary = true).apply { text = getString(R.string.settings_webview, wv) })
        }
        updateStatus = label(0, TEXT_BODY, bold = true)
        update.addView(updateStatus)
        updateNote = label(0, TEXT_SMALL, secondary = true)
        update.addView(updateNote)
        updateInstallButton = button(R.string.update_install, primary = true) { updateStep(updates.onInstallClicked(AndroidUpdater.canInstall(this))) }
        updateCheckButton = button(R.string.update_check, primary = false) { updateStep(updates.onCheckClicked()) }
        // 자리가 모자라면(폰·큰 글자) 다음 줄로 넘긴다. 단추 안 글자는 줄을 바꿀 수 있어 잘리지 않는다.
        val updateRow = WrapRow(this, dp(12), dp(12))
        for (b in listOf(updateInstallButton, updateCheckButton)) updateRow.addView(b, ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        update.addView(updateRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(16), 0, 0) })
        return update
    }

    private fun color(res: Int): Int = getColor(res)

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(28), dp(20), dp(28), dp(28))
        setBackgroundResource(R.drawable.bg_card)
    }

    private fun cardParams() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 0, 0, dp(20)) }

    private fun label(res: Int, sp: Float, bold: Boolean = false, secondary: Boolean = false): TextView = TextView(this).apply {
        if (res != 0) setText(res)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(color(if (secondary) R.color.cp_ink2 else R.color.cp_ink))
        if (bold) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun editText(type: Int): EditText = EditText(this).apply {
        inputType = type
        setSingleLine(true)
        // 칠판(가로 큰 화면)에서 키보드가 전체 화면 편집 모드로 바뀌지 않게 하고, 완료 키는 키보드만 닫는다(ImeInput).
        ImeInput.setUp(this, EditorInfo.IME_ACTION_DONE) {}
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_INPUT)
        setTextColor(color(R.color.cp_ink))
        setHintTextColor(color(R.color.cp_ink3))
        setBackgroundResource(R.drawable.bg_field)
        setPadding(dp(18), dp(8), dp(18), dp(8))
        minimumHeight = dp(BUTTON_HEIGHT_DP)
    }

    /** 큰 알약 모양 단추. primary는 포인트 색(주요 행동), 아니면 무채색 유리. */
    private fun button(res: Int, primary: Boolean, onClick: () -> Unit): Button = Button(this).apply {
        setText(res)
        isAllCaps = false
        stateListAnimator = null
        setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_BODY)
        setTypeface(typeface, Typeface.BOLD)
        minHeight = dp(BUTTON_HEIGHT_DP)
        minimumHeight = minHeight
        minWidth = dp(BUTTON_MIN_WIDTH_DP)
        minimumWidth = minWidth
        setPadding(dp(20), dp(10), dp(20), dp(10))
        maxLines = 3 // 높이를 고정하지 않는다: 글자가 길거나 글자 크기 설정이 크면 단추 안에서 줄을 바꾼다
        if (primary) {
            setBackgroundResource(R.drawable.bg_btn_primary)
            setTextColor(color(R.color.cp_acc_ink))
        } else {
            setBackgroundResource(R.drawable.bg_btn_secondary)
            setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()), intArrayOf(color(R.color.cp_ink3), color(R.color.cp_ink))))
        }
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

    private fun showOpenSourceNotice() {
        val text = getString(R.string.open_source_notice_text)
        val body = TextView(this).apply {
            this.text = text
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(dp(24), dp(16), dp(24), dp(16))
            setTextIsSelectable(true)
        }
        android.app.AlertDialog.Builder(this)
            .setTitle(R.string.settings_open_source)
            .setView(ScrollView(this).apply { addView(body) })
            .setPositiveButton(android.R.string.ok, null)
            .show()
    }

    private fun clipboardText(): String? {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount == 0) return null
        return clip.getItemAt(0).coerceToText(this)?.toString()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TEXT_TITLE = 36f
        private const val TEXT_TITLE_SMALL = 30f
        private const val TEXT_BODY = 24f
        private const val TEXT_SMALL = 20f
        private const val TEXT_INPUT = 28f
        private const val BUTTON_HEIGHT_DP = 72
        private const val BUTTON_MIN_WIDTH_DP = 160
        private const val REQUEST_PICK_CODE_FILE = 81
        private const val CONTENT_MAX_WIDTH_DP = 880

        /** 이 화면을 여는 intent. 보드 화면의 ⚙️(`openSettings`)와 첫 실행이 쓴다. */
        fun intent(context: Context): Intent = Intent(context, SettingsActivity::class.java)
    }
}

/** 넓은 화면(보드)에서 내용이 끝없이 늘어나지 않게 폭을 제한하는 세로 칸. */
private class MaxWidthColumn(context: Context, private val maxWidthPx: Int) : LinearLayout(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = View.MeasureSpec.getSize(widthMeasureSpec)
        val spec = if (w > maxWidthPx) View.MeasureSpec.makeMeasureSpec(maxWidthPx, View.MeasureSpec.EXACTLY) else widthMeasureSpec
        super.onMeasure(spec, heightMeasureSpec)
    }
}
