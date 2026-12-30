package kr.chilpari.board.pairing

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors
import kr.chilpari.board.MainActivity
import kr.chilpari.board.R
import kr.chilpari.board.boot.ActivityRevive
import kr.chilpari.board.service.PollerHostHolder
import kr.chilpari.board.service.StopReason
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.speech.AudioTrackTone
import kr.chilpari.board.ui.FitButton
import kr.chilpari.board.ui.FitMath
import kr.chilpari.board.ui.FitTextView
import kr.chilpari.board.ui.LayoutAudit
import kr.chilpari.board.ui.PermissionSetupActivity
import kr.chilpari.board.ui.WrapRow
import kr.chilpari.board.ui.ServiceStarter
import kr.chilpari.board.ui.SettingsActivity
import kr.chilpari.board.ui.SystemBarInsets

/**
 * 칠판 QR 연결 화면(spec-board-pairing 3-1). 일반 Android View만 쓰는 얇은 껍데기이고 규칙은 모두 [PairingPresenter]에 있다(JVM 시험).
 *
 * 학교 고르기 → 학년·반 큰 단추 → QR + 확인 숫자 → (교사 폰 승인) → 연결됨 → 대기 화면.
 * 1920x1080 칠판(가로)과 폰(세로) 둘 다: 가로면 QR을 왼쪽에 화면 높이의 약 65%로, 세로면 위에 폭의 약 85%로 그린다.
 * S·토큰은 이 화면의 어떤 View에도 들어가지 않는다(QR에는 승인 주소와 요청번호만).
 */
class PairingActivity : Activity() {
    private lateinit var presenter: PairingPresenter
    private lateinit var root: FrameLayout
    private val main = Handler(Looper.getMainLooper())
    private var renderedStep: PairingStep? = null
    private var renderedGrade: Int? = -1
    private var renderedChoices: ClassChoices? = null
    private var renderedSchools: List<School>? = null
    private var renderedQrKey: String? = null
    private val tone by lazy { AudioTrackTone() }
    private var debuggable = false

    // 단계마다 다시 만드는 View 참조
    private var queryInput: EditText? = null
    private var searchStatus: TextView? = null
    private var retrySearch: Button? = null
    private var schoolList: LinearLayout? = null
    private var classArea: LinearLayout? = null
    private var classHint: TextView? = null
    private var qrBox: FrameLayout? = null
    private var checkDigits: TextView? = null
    private var remaining: TextView? = null
    private var qrSide: LinearLayout? = null
    private var stateText: TextView? = null
    private var stateButton: Button? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTitle(R.string.pairing_title)
        root = FrameLayout(this)
        setContentView(root)
        SystemBarInsets.apply(root, ime = true) // Android 15+: 막대·카메라 구멍·키보드(학교 검색칸) 밑으로 들어가지 않게
        // 이 화면만 새 프로세스로 다시 띄워졌을 때도 서비스를 되살린다(#123). 연결 설정이 없으면 아무것도 하지 않는다.
        ActivityRevive.run(this)
        val app = applicationContext
        val store = SettingsStores.create(app)
        debuggable = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        presenter = PairingPresenter(
            net = HttpPairingNetwork(DirectoryUrl.resolve(app), allowLocalCleartext = debuggable),
            background = Worker(main),
            scheduler = PairingScheduler { ms, task ->
                val r = Runnable { task() }
                main.postDelayed(r, ms)
                return@PairingScheduler { main.removeCallbacks(r) }
            },
            clock = { System.currentTimeMillis() },
            newSecret = { PairingSecret.newSecret() },
            effects = object : PairingEffects {
                override fun save(school: School, token: String, grade: Int, klass: Int): Boolean =
                    store.savePaired(school.url, token, grade.toLong(), klass.toLong(), school.name, school.code) == SaveResult.Saved

                override fun connected() {
                    try {
                        tone.play()
                    } catch (e: Exception) {
                        // 소리를 못 내도 연결은 끝났다
                    }
                    ServiceStarter(app).apply(restart = true)
                }

                override fun showBoard() = goToBoard()

                override fun openCodeSettings() {
                    startActivityForResult(SettingsActivity.intent(this@PairingActivity), REQUEST_CODE_SETTINGS)
                }
            },
            render = { render(it) },
        )
        kr.chilpari.board.host.AndroidSettingsOpener.cancelNotification(this) // '연결 설정 열기' 알림이 남아 있으면 지운다
        val target = if (intent.getBooleanExtra(EXTRA_REPAIR, false)) store.readPairingTarget() else null
        if (target != null) {
            val name = target.schoolName.ifEmpty { getString(R.string.pairing_school_unknown) }
            presenter.startRepair(School(name, "", "", target.serverUrl), target.grade.toInt(), target.klass.toInt())
        } else {
            presenter.startFresh()
        }
    }

    override fun onDestroy() {
        presenter.dispose()
        try {
            tone.stop()
        } catch (e: Exception) {
            // 무시
        }
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        renderedStep = null // 방향·크기가 바뀌면 지금 단계를 다시 그린다(QR 크기 포함)
        render(presenter.state)
    }

    @Deprecated("Activity 기반 화면이라 이 방식을 쓴다")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        // 연결 코드로 저장하고 돌아왔으면 이 화면은 할 일이 없다
        if (requestCode == REQUEST_CODE_SETTINGS && resultCode == RESULT_OK) goToBoard()
    }

    /** 연결이 끝났다(QR 승인이나 연결 코드 저장). 빠진 권한이 있으면 권한 화면을 거쳐, 없으면 바로 보드 화면으로. */
    private fun goToBoard() {
        if (isFinishing) return
        if (PermissionSetupActivity.needed(this)) {
            startActivity(PermissionSetupActivity.thenBoardIntent(this))
        } else {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        finish()
    }

    // ---------------- 그리기 ----------------

    private fun render(s: PairingUi) {
        if (s.step != renderedStep) {
            renderedStep = s.step
            renderedSchools = null
            renderedChoices = null
            renderedGrade = -1
            renderedQrKey = null
            root.removeAllViews()
            root.addView(
                when (s.step) {
                    PairingStep.SCHOOL -> buildSchool(s)
                    PairingStep.CLASS -> buildClass(s)
                    PairingStep.QR -> buildQr(s)
                    PairingStep.CONNECTED -> buildConnected(s)
                    PairingStep.FAILED -> buildFailed(s)
                },
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
        }
        when (s.step) {
            PairingStep.SCHOOL -> updateSchool(s)
            PairingStep.CLASS -> updateClass(s)
            PairingStep.QR -> updateQr(s)
            else -> Unit
        }
        if (debuggable) root.post { LayoutAudit.run("pairing:" + s.step.name.lowercase(), root) }
    }

    // ---- 학교 고르기 ----

    private fun buildSchool(s: PairingUi): View {
        val col = column()
        col.addView(title(getString(R.string.pairing_school_title)))
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setSingleLine(true)
            hint = getString(R.string.pairing_school_hint)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(28f))
            setTextColor(color(R.color.cp_ink))
            setHintTextColor(color(R.color.cp_ink3))
            setBackgroundResource(R.drawable.bg_field)
            setPadding(dp(20), dp(8), dp(20), dp(8))
            minimumHeight = dp(BUTTON_DP)
            setText(s.query)
            setSelection(s.query.length)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) = Unit

                override fun onTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) = Unit

                override fun afterTextChanged(e: Editable?) = presenter.onQueryChanged(e?.toString() ?: "")
            })
            setOnEditorActionListener { _, action, event ->
                if (action == EditorInfo.IME_ACTION_SEARCH || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
                    presenter.onSearch()
                    true
                } else {
                    false
                }
            }
        }
        queryInput = input
        row.addView(input, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(button(getString(R.string.pairing_school_find), primary = true) { presenter.onSearch() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(12), 0, 0, 0) })
        col.addView(row, matchWrap(top = 16))
        searchStatus = body("", secondary = true)
        col.addView(searchStatus, matchWrap(top = 8))
        retrySearch = button(getString(R.string.pairing_retry), primary = false) { presenter.onSearch() }
        col.addView(retrySearch, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(8), 0, 0) })
        schoolList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(schoolList, matchWrap(top = 8))
        col.addView(button(getString(R.string.pairing_use_code), primary = false, small = true) { presenter.onUseCode() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(28), 0, 0) })
        return scroll(col)
    }

    private fun updateSchool(s: PairingUi) {
        searchStatus?.text = when (s.search) {
            SearchStatus.IDLE -> ""
            SearchStatus.RESULTS -> if (s.moreSchools) getString(R.string.pairing_school_more) else ""
            SearchStatus.LOADING -> getString(R.string.pairing_school_loading)
            SearchStatus.EMPTY -> getString(R.string.pairing_school_empty)
            SearchStatus.ERROR -> getString(R.string.pairing_school_error)
            SearchStatus.UNAVAILABLE -> getString(R.string.pairing_school_unavailable)
        }
        searchStatus?.visibility = if (searchStatus?.text.isNullOrEmpty()) View.GONE else View.VISIBLE
        retrySearch?.visibility = if (s.search == SearchStatus.ERROR) View.VISIBLE else View.GONE
        if (renderedSchools !== s.schools) {
            renderedSchools = s.schools
            val list = schoolList ?: return
            list.removeAllViews()
            s.schools.forEachIndexed { i, school ->
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setBackgroundResource(R.drawable.bg_btn_secondary)
                    setPadding(dp(28), dp(14), dp(28), dp(14))
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { presenter.onSchoolPicked(i) }
                }
                row.addView(TextView(this).apply {
                    text = school.name
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(30f))
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(color(R.color.cp_ink))
                })
                val sub = listOf(school.region, school.kind).filter { it.isNotEmpty() }
                if (sub.isNotEmpty()) {
                    row.addView(TextView(this).apply {
                        text = if (sub.size == 2) getString(R.string.pairing_school_row_sub, sub[0], sub[1]) else sub[0]
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(20f))
                        setTextColor(color(R.color.cp_ink2))
                    })
                }
                list.addView(row, matchWrap(top = 10))
            }
        }
    }

    // ---- 학년·반 ----

    private fun buildClass(s: PairingUi): View {
        val col = column()
        col.addView(title(getString(R.string.pairing_class_title, s.school?.name ?: "")))
        classHint = body("", secondary = true)
        col.addView(classHint, matchWrap(top = 8))
        classArea = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(classArea, matchWrap(top = 12))
        return scroll(col)
    }

    private fun updateClass(s: PairingUi) {
        val area = classArea ?: return
        val choices = s.choices
        classHint?.text = when {
            s.classesLoading || choices == null -> getString(R.string.pairing_class_loading)
            s.grade == null -> getString(R.string.pairing_class_pick_grade) + if (choices.fallback) "\n" + getString(R.string.pairing_class_fallback) else ""
            else -> getString(R.string.pairing_class_pick_class, s.grade)
        }
        if (choices === renderedChoices && s.grade == renderedGrade) return
        renderedChoices = choices
        renderedGrade = s.grade
        area.removeAllViews()
        if (choices != null) {
            val grade = s.grade
            val numbers = if (grade == null) choices.grades else choices.classesOf(grade)
            val labels = numbers.map { n -> if (grade == null) getString(R.string.pairing_grade_button, n) else getString(R.string.pairing_class_button, n) }
            val buttons = numbers.mapIndexed { i, n ->
                button(labels[i], primary = grade != null, big = true) { if (grade == null) presenter.onGradePicked(n) else presenter.onClassPicked(n) }
            }
            val (cols, cellW) = gridCells(buttons, labels)
            val grid = GridLayout(this).apply { columnCount = cols }
            for ((i, b) in buttons.withIndex()) {
                grid.addView(b, GridLayout.LayoutParams().apply {
                    width = cellW
                    height = ViewGroup.LayoutParams.WRAP_CONTENT // 높이는 최소 110dp, 글자가 크면 그만큼 커진다
                    setMargins(0, 0, if (i % cols == cols - 1) 0 else dp(GAP_DP), dp(GAP_DP)) // 마지막 열은 오른쪽 틈 없음
                })
            }
            area.addView(grid, matchWrap())
        }
        val row = buttonRow()
        if (s.grade != null) addRowButton(row, button(getString(R.string.pairing_back_grades), primary = false) { presenter.onBackToGrades() })
        addRowButton(row, button(getString(R.string.pairing_other_school), primary = false) { presenter.onOtherSchool() })
        area.addView(row, matchWrap(top = 12))
    }

    /**
     * 학년·반 단추의 열 수와 한 칸 폭(px). 칸은 가장 긴 글자(지금 글자 크기·글자 크기 설정 그대로 잰 값)와 안쪽 여백이 들어가는 폭 이상이고
     * 160dp 이상(설계 3-1, 폰은 140dp), 자리가 남으면 넓은 칠판에서 글자 폭의 1.6배(최소 220dp)까지 넓힌다. 그래도 칸이 좁으면 단추가 글자를 줄인다.
     */
    private fun gridCells(buttons: List<Button>, labels: List<String>): Pair<Int, Int> {
        val avail = root.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val availPx = avail - 2 * dp(padDp())
        val text = buttons.firstOrNull()?.let { b -> labels.maxOfOrNull { b.paint.measureText(it) } } ?: 0f
        val needed = text.toInt() + (buttons.firstOrNull()?.let { it.paddingLeft + it.paddingRight } ?: 0) + dp(8)
        val minCell = dp(if (isNarrow()) 140 else CLASS_BUTTON_MIN_W_DP)
        val maxCell = maxOf(dp(CLASS_BUTTON_MAX_W_DP), (needed * 1.6f).toInt())
        return FitMath.grid(availPx, dp(GAP_DP), minCell, maxCell, needed, buttons.size)
    }

    /**
     * 단추 줄. 가로가 넓으면 옆으로 놓다가 자리가 모자라면 다음 줄로 넘기고([WrapRow]), 폰처럼 좁으면 위아래로 쌓는다.
     * 어느 쪽이든 단추는 남은 폭 안에서 재고, 글자가 길면 단추 안에서 줄을 바꾼다(잘리지 않는다).
     */
    private fun buttonRow(): ViewGroup =
        if (isNarrow()) LinearLayout(this).apply { orientation = LinearLayout.VERTICAL } else WrapRow(this, dp(12), dp(10))

    private fun addRowButton(row: ViewGroup, b: Button) {
        if (row is LinearLayout) {
            row.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, if (row.childCount > 0) dp(10) else 0, 0, 0) })
        } else {
            row.addView(b, ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    private fun isNarrow(): Boolean = resources.displayMetrics.widthPixels / resources.displayMetrics.density < NARROW_DP

    // ---- QR ----

    private fun isLandscape(): Boolean = resources.displayMetrics.widthPixels > resources.displayMetrics.heightPixels

    /** QR 한 변의 목표 픽셀: 가로 화면은 높이의 약 65%(폭의 절반 이하), 세로 화면은 폭의 약 85%(높이의 절반 이하). */
    private fun qrTargetPx(): Int {
        val w = resources.displayMetrics.widthPixels
        val h = resources.displayMetrics.heightPixels
        return if (w > h) minOf((h * 0.66).toInt(), w / 2) else minOf((w * 0.84).toInt(), (h * 0.4).toInt())
    }

    private fun buildQr(s: PairingUi): View {
        val landscape = isLandscape()
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(PAD_DP), dp(16), dp(PAD_DP), dp(12))
        }
        val school = s.school?.name ?: ""
        col.addView(title(getString(R.string.pairing_qr_title, school, s.grade ?: 0, s.klass ?: 0), size = if (landscape) 30f else 26f))
        if (s.repair) col.addView(body(getString(R.string.pairing_repair_note), secondary = true), matchWrap(top = 4))

        val target = qrTargetPx()
        val box = FrameLayout(this)
        qrBox = box
        val side = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = if (landscape) Gravity.CENTER_VERTICAL else Gravity.CENTER_HORIZONTAL }
        qrSide = side
        side.addView(label(getString(R.string.pairing_check_label), 28f, bold = true, secondary = true).apply { gravity = Gravity.CENTER })
        checkDigits = FitTextView(this, minSp = 32f).apply {
            setBaseTextSize(sp(if (landscape) 110f else 64f))
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(color(R.color.cp_acc_text))
            gravity = Gravity.CENTER
            includeFontPadding = false
        }
        side.addView(checkDigits, matchWrap(top = 4))
        remaining = QuietTextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(24f))
            setTextColor(color(R.color.cp_ink2))
            gravity = if (landscape) Gravity.START else Gravity.CENTER
        }
        side.addView(remaining, matchWrap(top = 4))
        side.addView(body(getString(R.string.pairing_qr_guide)).apply { gravity = if (landscape) Gravity.START else Gravity.CENTER }, matchWrap(top = 12))
        val buttons = buttonRow()
        addRowButton(buttons, button(getString(R.string.pairing_change_class), primary = false) { presenter.onChangeClass() })
        addRowButton(buttons, button(getString(R.string.pairing_other_school), primary = false) { presenter.onOtherSchool() })
        side.addView(buttons, matchWrap(top = 16))

        val content = LinearLayout(this).apply {
            orientation = if (landscape) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        content.addView(box, LinearLayout.LayoutParams(target, target))
        content.addView(side, if (landscape) {
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(40), 0, 0, 0) }
        } else {
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(16), 0, 0) }
        })
        col.addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply { setMargins(0, dp(12), 0, 0) })
        return if (landscape) col else scroll(col)
    }

    private fun updateQr(s: PairingUi) {
        val box = qrBox ?: return
        val req = s.request
        val waiting = s.qr == QrStatus.WAITING && req != null
        setIfDifferent(checkDigits, if (waiting) PairingPresenter.spacedCheck(req!!.check) else "-  -  -  -")
        setIfDifferent(remaining, if (waiting) getString(R.string.pairing_remaining, PairingPresenter.formatRemaining(s.remainingSec)) else "")
        val key = if (waiting) "qr:" + req!!.link else "state:" + s.qr
        if (key == renderedQrKey) return
        renderedQrKey = key
        box.removeAllViews()
        if (waiting) {
            val raster = QrRaster.render(req!!.link, qrTargetPx()) ?: return
            val bmp = Bitmap.createBitmap(raster.argb(), raster.sizePx, raster.sizePx, Bitmap.Config.ARGB_8888)
            val img = ImageView(this).apply {
                // 칸을 정수 배로 키운 그림을 그대로(보간 없이) 가운데에 놓는다. 다크 모드에서도 QR은 흰 바탕 검정이다.
                setImageDrawable(BitmapDrawable(resources, bmp).apply { isFilterBitmap = false; setAntiAlias(false) })
                scaleType = ImageView.ScaleType.CENTER
                contentDescription = getString(R.string.pairing_qr_title, s.school?.name ?: "", s.grade ?: 0, s.klass ?: 0)
            }
            box.addView(img, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            return
        }
        val inner = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_card)
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }
        val (msg, action) = when (s.qr) {
            QrStatus.STARTING -> getString(R.string.pairing_qr_starting) to null
            QrStatus.BUSY -> getString(R.string.pairing_qr_busy) to null
            QrStatus.SAVING -> getString(R.string.pairing_qr_saving) to null
            QrStatus.REJECTED -> getString(R.string.pairing_qr_rejected) to getString(R.string.pairing_qr_rejected_again)
            QrStatus.TIMED_OUT -> getString(R.string.pairing_qr_timed_out) to getString(R.string.pairing_qr_restart)
            QrStatus.WAITING -> getString(R.string.pairing_qr_starting) to null
        }
        stateText = label(msg, 30f, bold = true).apply { gravity = Gravity.CENTER }
        inner.addView(stateText, matchWrap())
        if (action != null) {
            stateButton = button(action, primary = true) { presenter.onRetry() }
            inner.addView(stateButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(20), 0, 0) })
        }
        box.addView(inner, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    // ---- 연결됨 / 실패 ----

    private fun buildConnected(s: PairingUi): View {
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(dp(PAD_DP), dp(PAD_DP), dp(PAD_DP), dp(PAD_DP)) }
        col.addView(View(this).apply { setBackgroundResource(R.drawable.dot_accent) }, LinearLayout.LayoutParams(dp(22), dp(22)))
        col.addView(label(getString(R.string.pairing_connected), 36f, bold = true).apply { gravity = Gravity.CENTER }, matchWrap(top = 16))
        col.addView(FitTextView(this, minSp = 32f).apply {
            text = getString(R.string.pairing_connected_class, s.grade ?: 0, s.klass ?: 0)
            setBaseTextSize(sp(if (isNarrow()) 64f else 96f))
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(color(R.color.cp_acc_text))
            gravity = Gravity.CENTER
        }, matchWrap(top = 8))
        col.addView(label(s.school?.name ?: "", 30f, secondary = true).apply { gravity = Gravity.CENTER }, matchWrap(top = 8))
        return col
    }

    private fun buildFailed(s: PairingUi): View {
        val col = column()
        val school = s.school?.name ?: ""
        if (school.isNotEmpty()) col.addView(title(school))
        val msg = when (s.failure) {
            PairingFailure.UNREACHABLE -> R.string.pairing_fail_unreachable
            PairingFailure.UNSUPPORTED -> R.string.pairing_fail_unsupported
            PairingFailure.NOT_READY -> R.string.pairing_fail_not_ready
            PairingFailure.SAVE_FAILED, null -> R.string.pairing_fail_save
        }
        col.addView(label(getString(msg), 28f, bold = true).apply { setTextColor(color(R.color.cp_bad)) }, matchWrap(top = 12))
        val row = buttonRow()
        addRowButton(row, button(getString(R.string.pairing_retry), primary = true) { presenter.onRetry() })
        addRowButton(row, button(getString(R.string.pairing_use_code), primary = false) { presenter.onUseCode() })
        col.addView(row, matchWrap(top = 24))
        col.addView(button(getString(R.string.pairing_other_school), primary = false) { presenter.onOtherSchool() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(12), 0, 0) })
        return scroll(col)
    }

    // ---------------- 작은 도우미(설정 화면과 같은 톤) ----------------

    /** 좁은 화면(폰)은 여백을 줄여 학년·반 단추가 160dp 이상 들어가게 한다. */
    private fun padDp(): Int = if (isNarrow()) 20 else PAD_DP

    private fun setIfDifferent(v: TextView?, text: String) {
        if (v != null && v.text.toString() != text) v.text = text
    }

    /**
     * 1초마다 바뀌는 `남은 시간`. 글이 바뀔 때마다 접근성 '내용 바뀜' 사건을 보내면 화면 읽기 도구와 UI 자동화가
     * 화면이 멈추기를 끝없이 기다린다(Android 11 에뮬레이터에서 uiautomator `could not get idle state`). 이 사건만 보내지 않는다.
     * 글 자체는 노드 정보로 그대로 읽힌다.
     */
    private class QuietTextView(context: Context) : TextView(context) {
        override fun sendAccessibilityEventUnchecked(event: android.view.accessibility.AccessibilityEvent) {
            if (event.eventType == android.view.accessibility.AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) return
            super.sendAccessibilityEventUnchecked(event)
        }
    }

    private fun column(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(padDp()), dp(28), dp(padDp()), dp(32))
    }

    private fun scroll(content: View): View = ScrollView(this).apply {
        isFillViewport = true
        addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    private fun title(text: String, size: Float = 34f): View {
        // 제목은 여러 줄로 감싼다(잘리지 않게). 점은 첫 줄 높이에 맞춘다.
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.TOP }
        val text = label(text, size, bold = true)
        val firstLine = text.paint.fontMetricsInt.let { it.descent - it.ascent }
        row.addView(View(this).apply { setBackgroundResource(R.drawable.dot_accent) }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { setMargins(dp(4), (firstLine - dp(14)) / 2, dp(12), 0) })
        row.addView(text, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        return row
    }

    private fun body(text: String, secondary: Boolean = false): TextView = label(text, 24f, secondary = secondary)

    private fun label(text: String, size: Float, bold: Boolean = false, secondary: Boolean = false): TextView = TextView(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(size))
        setTextColor(color(if (secondary) R.color.cp_ink2 else R.color.cp_ink))
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    /**
     * 알약 모양 단추. primary는 포인트 색, 아니면 무채색 유리. big은 학년·반 단추(글자 40sp 이상, 한 줄, 칸이 좁으면 글자를 줄인다).
     * 보통 단추는 높이를 고정하지 않고(최소 높이만) 글자가 길면 단추 안에서 줄을 바꾼다. 글자 크기 설정이 커도 잘리지 않는다.
     */
    private fun button(text: String, primary: Boolean, big: Boolean = false, small: Boolean = false, onClick: () -> Unit): Button = (if (big) FitButton(this, minSp = 20f) else Button(this)).apply {
        this.text = text
        isAllCaps = false
        stateListAnimator = null
        if (this is FitButton) setBaseTextSize(sp(40f)) else setTextSize(TypedValue.COMPLEX_UNIT_SP, sp(if (small) 20f else 24f))
        setTypeface(typeface, Typeface.BOLD)
        setPadding(dp(24), dp(10), dp(24), dp(10))
        minHeight = dp(if (big) CLASS_BUTTON_H_DP else if (small) SMALL_BUTTON_DP else BUTTON_DP)
        minimumHeight = minHeight
        minWidth = dp(if (big) 0 else 96)
        minimumWidth = minWidth
        if (!big) maxLines = 3
        gravity = Gravity.CENTER
        if (primary) {
            setBackgroundResource(R.drawable.bg_btn_primary)
            setTextColor(color(R.color.cp_acc_ink))
        } else {
            setBackgroundResource(R.drawable.bg_btn_secondary)
            setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()), intArrayOf(color(R.color.cp_ink3), color(R.color.cp_ink))))
        }
        setOnClickListener { onClick() }
    }

    private fun matchWrap(top: Int = 0) = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, dp(top), 0, 0) }

    private fun color(res: Int): Int = getColor(res)

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** 큰 칠판(짧은 변이 600dp 이상)에서는 글자를 조금 키운다. 폰은 그대로. */
    private fun sp(v: Float): Float {
        val m = resources.displayMetrics
        val shortDp = minOf(m.widthPixels, m.heightPixels) / m.density
        return v * (shortDp / 600f).coerceIn(1f, 1.4f)
    }

    /** 네트워크 일은 스레드 하나에서 하고 결과는 주 스레드로 돌려준다. */
    private class Worker(private val main: Handler) : PairingBackground {
        private val pool = Executors.newSingleThreadExecutor { r -> Thread(r, "chilpari-pairing").apply { isDaemon = true } }

        override fun <T> run(work: () -> T, done: (T) -> Unit) {
            pool.execute {
                val r = work()
                main.post { done(r) }
            }
        }
    }

    companion object {
        private const val REQUEST_CODE_SETTINGS = 31
        private const val EXTRA_REPAIR = "repair"
        private const val PAD_DP = 32
        private const val BUTTON_DP = 72
        private const val SMALL_BUTTON_DP = 56
        private const val CLASS_BUTTON_MIN_W_DP = 160
        private const val CLASS_BUTTON_MAX_W_DP = 220
        private const val GAP_DP = 14
        private const val NARROW_DP = 600
        private const val CLASS_BUTTON_H_DP = 110

        /** 처음 연결(학교 고르기부터). */
        fun intent(context: Context): Intent = Intent(context, PairingActivity::class.java)

        /** bad_token 뒤 다시 연결: 저장된 학교·학년·반으로 바로 QR(2-4). 저장된 것이 없으면 학교 고르기부터. */
        fun repairIntent(context: Context): Intent = intent(context).putExtra(EXTRA_REPAIR, true)

        /**
         * 연결 설정이 필요한 때 열 화면: 서비스가 bad_token으로 멈췄으면 QR 다시 연결, 저장된 연결이 없으면 QR 처음 연결,
         * 연결돼 있고 빠진 권한이 있으면 권한 화면([연결 설정 열기] 단추 포함, 진단의 [권한 허용하기]가 이 길로 온다),
         * 다 있으면 지금의 연결 설정 화면(반 바꾸기 등).
         */
        fun setupIntent(context: Context): Intent {
            if (PollerHostHolder.host.lastStopReason() == StopReason.BAD_TOKEN) return repairIntent(context)
            val configured = SettingsStores.create(context.applicationContext).readForPoller() is PollerSettingsResult.Ok
            if (!configured) return intent(context)
            return if (PermissionSetupActivity.needed(context)) PermissionSetupActivity.fromSettingsIntent(context) else SettingsActivity.intent(context)
        }
    }
}
