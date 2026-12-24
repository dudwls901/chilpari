package kr.chilpari.board.ui

import kr.chilpari.board.logic.CodeFileResult
import kr.chilpari.board.logic.ConnectionCode
import kr.chilpari.board.logic.ConnectionCodeResult
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.ScreenSettings

/** 연결 테스트 한 번의 결과. 서버가 준 문구는 담지 않는다(고정 안내만 쓴다). */
enum class TestOutcome { PASSED, BAD_CODE, NEED_CODE, BAD_TOKEN, BAD_CLASS, NOT_READY, NETWORK, SERVER_ERROR, OTHER }

/** 화면 아래에 보여 줄 안내. 글은 View가 정한다(서버 글·입력값은 담지 않는다). */
enum class Notice {
    NEED_CODE,
    BAD_CODE,
    BAD_GRADE,
    BAD_CLASS,
    TEST_PASSED,
    TEST_BAD_TOKEN,
    TEST_BAD_CLASS,
    TEST_NOT_READY,
    TEST_NETWORK,
    TEST_SERVER_ERROR,
    TEST_OTHER,
    TEST_FIRST,
    SAVE_STORAGE_UNAVAILABLE,
    SAVED_SERVICE_NOT_STARTED,
    IMPORT_NOT_FOUND,
    IMPORT_MULTIPLE,
    IMPORT_TOO_LARGE,
    IMPORT_UNREADABLE,
    IMPORT_UNAVAILABLE,
    IMPORT_FILLED,
}

enum class TestStatus { NOT_RUN, RUNNING, PASSED, FAILED }

/** View가 그릴 모든 것. 연결 코드 입력은 화면 안에서만 쓰고 저장하지 않는다. */
data class SettingsUiState(
    val code: String = "",
    val grade: String = "",
    val klass: String = "",
    /** 저장된 코드의 가린 표시(없으면 null). 코드를 비워 두면 이 코드를 쓴다. */
    val storedMask: String? = null,
    val test: TestStatus = TestStatus.NOT_RUN,
    val notice: Notice? = null,
    val saving: Boolean = false,
    /** 파일에서 찾은 코드를 입력칸에 넣기 전의 확인 단계. 서버 주소 앞부분만 있고 토큰은 없다(없으면 null). */
    val importPreview: String? = null,
) {
    val canTest: Boolean get() = test != TestStatus.RUNNING && !saving && importPreview == null

    /** 지금 입력 그대로 테스트를 통과했을 때만 저장할 수 있다. */
    val canSave: Boolean get() = test == TestStatus.PASSED && !saving && importPreview == null
}

interface SettingsView {
    fun render(state: SettingsUiState)

    /** 화면을 닫는다(저장 성공·취소). */
    fun close()
}

/** 저장소 접점(실제: `SettingsStore`). */
interface SettingsGateway {
    fun maskedCode(): String?

    fun currentClass(): ScreenSettings?

    fun save(code: String?, grade: Long, klass: Long): SaveResult
}

/** [code]가 null이면 저장된 연결 코드로 테스트한다. 네트워크를 쓰므로 주 스레드에서 부르지 않는다. */
fun interface ConnectionTester {
    fun test(code: String?, grade: Int, klass: Int): TestOutcome
}

/** 서비스를 새 설정으로 띄운다. [restart]가 참이면 멈춘 뒤 시작한다. 시스템이 시작을 거부하면 false. */
fun interface ServiceRestarter {
    fun apply(restart: Boolean): Boolean
}

/** 일을 다른 스레드에서 하고 결과를 주 스레드로 돌려준다. 시험에서는 즉시 또는 손으로 풀어 주는 가짜로 바꾼다. */
interface Background {
    fun <T> run(work: () -> T, done: (T) -> Unit)
}

/**
 * 연결 설정(B1) 화면의 규칙(Android 클래스 없음). 웹 보드 B1(`core/board-ui.js`)과 같은 규칙이다.
 *
 * - 테스트를 통과해야만 저장할 수 있다. 코드·학년·반 입력이 하나라도 바뀌면 통과가 취소되고(진행 중인 테스트 결과도 버린다) 다시 테스트해야 한다.
 * - 코드를 비워 두면 저장된 코드를 쓴다(반만 바꿀 때). 저장된 코드가 없으면 비울 수 없다.
 * - 저장된 코드는 가린 표시로만 보인다. 새 코드는 저장하면 화면 상태에서 지운다.
 * - 학년 1~[MAX_GRADE], 반 1~[MAX_CLASS](웹 보드와 같다).
 * - 저장하면 서비스를 띄운다. 코드나 학년·반이 달라졌으면 멈춘 뒤 시작해야 새 설정이 적용된다.
 * - 이 클래스는 로그를 남기지 않고, 입력한 코드를 상태 밖으로 내보내지 않는다.
 */
class SettingsPresenter(
    private val gateway: SettingsGateway,
    private val tester: ConnectionTester,
    private val restarter: ServiceRestarter,
    private val background: Background,
    private val view: SettingsView,
) {
    private var state = SettingsUiState()
    private var ticket = 0
    private var disposed = false
    private var previousClass: ScreenSettings? = null

    /** 파일에서 찾아 확인을 기다리는 코드. 화면 상태에는 넣지 않고, 확인·취소·종료 때 버린다. */
    private var pendingImport: String? = null

    /** 화면이 뜰 때 한 번. 저장된 값을 채운다. */
    fun start() {
        previousClass = gateway.currentClass()
        state = SettingsUiState(
            grade = previousClass?.grade?.toString() ?: "",
            klass = previousClass?.klass?.toString() ?: "",
            storedMask = gateway.maskedCode(),
        )
        render()
    }

    /** 화면이 사라졌다. 진행 중인 테스트 결과는 버린다. */
    fun dispose() {
        disposed = true
        ticket++
        pendingImport = null
    }

    fun onCodeChanged(text: String) = changeInput { it.copy(code = text) }

    fun onGradeChanged(text: String) = changeInput { it.copy(grade = text) }

    fun onClassChanged(text: String) = changeInput { it.copy(klass = text) }

    /** 붙여넣기 버튼. 클립보드가 비었으면 아무것도 하지 않는다. */
    fun onPaste(clip: String?) {
        if (clip.isNullOrBlank()) return
        onCodeChanged(clip.trim())
    }

    /**
     * 파일 가져오기(#81): 선택한 파일을 읽은 결과. 코드가 한 개 있으면 바로 입력칸에 넣지 않고 확인 단계로 간다.
     * 코드가 없거나 둘 이상이면 아무것도 입력하지 않고 안내만 한다.
     */
    fun onFileResult(result: CodeFileResult) {
        if (state.saving || state.test == TestStatus.RUNNING) return
        when (result) {
            is CodeFileResult.Found -> {
                val preview = ConnectionCode.preview(result.code)
                if (preview == null) {
                    importFailed(Notice.IMPORT_NOT_FOUND)
                } else {
                    pendingImport = result.code
                    state = state.copy(importPreview = preview, notice = null)
                    render()
                }
            }
            CodeFileResult.NotFound -> importFailed(Notice.IMPORT_NOT_FOUND)
            CodeFileResult.Multiple -> importFailed(Notice.IMPORT_MULTIPLE)
            CodeFileResult.TooLarge -> importFailed(Notice.IMPORT_TOO_LARGE)
            CodeFileResult.Unreadable -> importFailed(Notice.IMPORT_UNREADABLE)
        }
    }

    /** 이 기기에 파일 선택창이 없다. */
    fun onImportUnavailable() = importFailed(Notice.IMPORT_UNAVAILABLE)

    /** '이 서버에 연결할까요?'에서 확인: 코드를 입력칸에 넣는다. 저장은 평소처럼 연결 테스트를 통과해야 한다. */
    fun onImportConfirm() {
        val code = pendingImport ?: return
        pendingImport = null
        state = state.copy(importPreview = null)
        changeInput { it.copy(code = code) }
        state = state.copy(notice = Notice.IMPORT_FILLED)
        render()
    }

    /** 취소: 아무것도 입력하거나 저장하지 않는다. */
    fun onImportCancel() {
        pendingImport = null
        if (state.importPreview == null) return
        state = state.copy(importPreview = null)
        render()
    }

    private fun importFailed(notice: Notice) {
        pendingImport = null
        state = state.copy(importPreview = null, notice = notice)
        render()
    }

    fun onTestClicked() {
        if (state.test == TestStatus.RUNNING || state.saving) return
        val checked = validate() ?: return
        val mine = ++ticket
        state = state.copy(test = TestStatus.RUNNING, notice = null)
        render()
        background.run({ runTest(checked) }) { outcome ->
            if (disposed || mine != ticket) return@run // 그 사이 입력이 바뀌었거나 화면이 닫혔다.
            val passed = outcome == TestOutcome.PASSED
            state = state.copy(test = if (passed) TestStatus.PASSED else TestStatus.FAILED, notice = noticeFor(outcome))
            render()
        }
    }

    fun onSaveClicked() {
        if (state.saving) return
        if (state.test != TestStatus.PASSED) {
            state = state.copy(notice = Notice.TEST_FIRST)
            render()
            return
        }
        val checked = validate() ?: return
        state = state.copy(saving = true)
        val result = gateway.save(checked.code, checked.grade.toLong(), checked.klass.toLong())
        if (result != SaveResult.Saved) {
            state = state.copy(saving = false, test = TestStatus.NOT_RUN, notice = noticeFor(result))
            render()
            return
        }
        val before = previousClass
        val classChanged = before == null || before.grade != checked.grade.toLong() || before.klass != checked.klass.toLong()
        val started = restarter.apply(restart = checked.code != null || classChanged)
        // 저장된 코드는 가린 표시로만 보여 주고, 새로 친 코드는 화면 상태에서 지운다.
        state = state.copy(code = "", saving = false, test = TestStatus.NOT_RUN, storedMask = gateway.maskedCode())
        previousClass = gateway.currentClass()
        if (!started) state = state.copy(notice = Notice.SAVED_SERVICE_NOT_STARTED)
        render()
        if (started) view.close()
    }

    fun onCancelClicked() {
        dispose()
        view.close()
    }

    /** 예외 문구에는 주소·토큰이 들어갈 수 있어 쓰지 않고 일반 실패로만 본다. */
    private fun runTest(c: Checked): TestOutcome = try {
        tester.test(c.code, c.grade, c.klass)
    } catch (e: RuntimeException) {
        TestOutcome.OTHER
    }

    private class Checked(val code: String?, val grade: Int, val klass: Int)

    /** 입력을 검사한다. 틀리면 안내를 띄우고 null. */
    private fun validate(): Checked? {
        val pasted = state.code.trim()
        val code: String? = if (pasted.isEmpty()) {
            if (state.storedMask == null) return fail(Notice.NEED_CODE)
            null
        } else {
            if (ConnectionCode.parse(pasted) !is ConnectionCodeResult.Ok) return fail(Notice.BAD_CODE)
            pasted
        }
        val grade = parseRange(state.grade, MAX_GRADE) ?: return fail(Notice.BAD_GRADE)
        val klass = parseRange(state.klass, MAX_CLASS) ?: return fail(Notice.BAD_CLASS)
        return Checked(code, grade, klass)
    }

    private fun fail(notice: Notice): Checked? {
        state = state.copy(notice = notice)
        render()
        return null
    }

    private fun parseRange(text: String, max: Int): Int? {
        val t = text.trim()
        if (t.isEmpty() || t.length > MAX_DIGITS || !t.all { it in '0'..'9' }) return null
        return t.toInt().takeIf { it in 1..max }
    }

    private fun changeInput(edit: (SettingsUiState) -> SettingsUiState) {
        if (state.saving) return
        val next = edit(state)
        if (next == state) return
        ticket++ // 진행 중인 테스트 결과를 버린다.
        state = next.copy(test = TestStatus.NOT_RUN, notice = null)
        render()
    }

    private fun noticeFor(outcome: TestOutcome): Notice = when (outcome) {
        TestOutcome.PASSED -> Notice.TEST_PASSED
        TestOutcome.BAD_CODE -> Notice.BAD_CODE
        TestOutcome.NEED_CODE -> Notice.NEED_CODE
        TestOutcome.BAD_TOKEN -> Notice.TEST_BAD_TOKEN
        TestOutcome.BAD_CLASS -> Notice.TEST_BAD_CLASS
        TestOutcome.NOT_READY -> Notice.TEST_NOT_READY
        TestOutcome.NETWORK -> Notice.TEST_NETWORK
        TestOutcome.SERVER_ERROR -> Notice.TEST_SERVER_ERROR
        TestOutcome.OTHER -> Notice.TEST_OTHER
    }

    private fun noticeFor(result: SaveResult): Notice = when (result) {
        SaveResult.Saved -> Notice.TEST_PASSED
        SaveResult.BadCode -> Notice.BAD_CODE
        SaveResult.BadClass -> Notice.BAD_CLASS
        SaveResult.NoCode -> Notice.NEED_CODE
        SaveResult.StorageUnavailable -> Notice.SAVE_STORAGE_UNAVAILABLE
    }

    private fun render() {
        if (!disposed) view.render(state)
    }

    companion object {
        /** 웹 보드(`BOARD_LIMITS`)와 같다. */
        const val MAX_GRADE = 9
        const val MAX_CLASS = 99
        private const val MAX_DIGITS = 3
    }
}
