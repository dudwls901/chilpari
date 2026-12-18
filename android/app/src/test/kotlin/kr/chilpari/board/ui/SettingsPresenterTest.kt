package kr.chilpari.board.ui

import kr.chilpari.board.logic.CodeFileResult
import kr.chilpari.board.settings.SaveResult
import kr.chilpari.board.settings.ScreenSettings
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.OTHER_CODE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class FakeGateway(var mask: String? = null, var cls: ScreenSettings? = null) : SettingsGateway {
    var saveResult: SaveResult = SaveResult.Saved
    val saves = mutableListOf<Triple<String?, Long, Long>>()

    override fun maskedCode(): String? = mask

    override fun currentClass(): ScreenSettings? = cls

    override fun save(code: String?, grade: Long, klass: Long): SaveResult {
        saves += Triple(code, grade, klass)
        if (saveResult == SaveResult.Saved) {
            if (!code.isNullOrBlank()) mask = "https://script.example.test/ma…#abcd••••••••"
            cls = ScreenSettings(grade, klass, 0)
        }
        return saveResult
    }
}

internal class FakeTester(var outcome: TestOutcome = TestOutcome.PASSED) : ConnectionTester {
    val calls = mutableListOf<Triple<String?, Int, Int>>()
    var throwing = false

    override fun test(code: String?, grade: Int, klass: Int): TestOutcome {
        calls += Triple(code, grade, klass)
        if (throwing) throw IllegalStateException("secret-looking text")
        return outcome
    }
}

internal class FakeRestarter(var starts: Boolean = true) : ServiceRestarter {
    val applied = mutableListOf<Boolean>()

    override fun apply(restart: Boolean): Boolean {
        applied += restart
        return starts
    }
}

/** 손으로 풀어 줄 때까지 결과를 쥐고 있는 배경 실행기(테스트 중 입력이 바뀌는 경쟁을 만든다). */
internal class ManualBackground : Background {
    private val pending = mutableListOf<() -> Unit>()

    override fun <T> run(work: () -> T, done: (T) -> Unit) {
        val r = work()
        pending += { done(r) }
    }

    fun flush() {
        val copy = pending.toList()
        pending.clear()
        copy.forEach { it() }
    }
}

internal class RecordingView : SettingsView {
    val states = mutableListOf<SettingsUiState>()
    var closed = 0

    val last: SettingsUiState get() = states.last()

    override fun render(state: SettingsUiState) {
        states += state
    }

    override fun close() {
        closed++
    }
}

class SettingsPresenterTest {
    private val gateway = FakeGateway()
    private val tester = FakeTester()
    private val restarter = FakeRestarter()
    private val background = ManualBackground()
    private val view = RecordingView()
    private val presenter = SettingsPresenter(gateway, tester, restarter, background, view)

    private fun fill(code: String? = TEST_CODE, grade: String = "1", klass: String = "3") {
        if (code != null) presenter.onCodeChanged(code)
        presenter.onGradeChanged(grade)
        presenter.onClassChanged(klass)
    }

    private fun testAndPass() {
        presenter.onTestClicked()
        background.flush()
    }

    @Test
    fun startFillsStoredClassAndMask() {
        gateway.mask = "마스크"
        gateway.cls = ScreenSettings(2, 5, 7)
        presenter.start()
        assertEquals("2", view.last.grade)
        assertEquals("5", view.last.klass)
        assertEquals("마스크", view.last.storedMask)
        assertEquals("", view.last.code)
        assertEquals(TestStatus.NOT_RUN, view.last.test)
    }

    @Test
    fun cannotSaveBeforeTest() {
        presenter.start()
        fill()
        assertFalse(view.last.canSave)
        presenter.onSaveClicked()
        assertTrue(gateway.saves.isEmpty())
        assertEquals(Notice.TEST_FIRST, view.last.notice)
        assertEquals(0, view.closed)
    }

    @Test
    fun passedTestThenSaveStoresRestartsAndCloses() {
        presenter.start()
        fill()
        testAndPass()
        assertEquals(TestStatus.PASSED, view.last.test)
        assertTrue(view.last.canSave)
        presenter.onSaveClicked()
        assertEquals(listOf(Triple<String?, Long, Long>(TEST_CODE, 1L, 3L)), gateway.saves)
        assertEquals(listOf(true), restarter.applied) // 코드가 바뀌었으니 멈췄다 시작
        assertEquals(1, view.closed)
    }

    @Test
    fun failedTestKeepsSaveDisabledForEachOutcome() {
        val failing = TestOutcome.values().filter { it != TestOutcome.PASSED }
        for (o in failing) {
            val v = RecordingView()
            val t = FakeTester(o)
            val bg = ManualBackground()
            val p = SettingsPresenter(FakeGateway(), t, FakeRestarter(), bg, v)
            p.start()
            p.onCodeChanged(TEST_CODE)
            p.onGradeChanged("1")
            p.onClassChanged("1")
            p.onTestClicked()
            bg.flush()
            assertEquals("$o", TestStatus.FAILED, v.last.test)
            assertFalse("$o", v.last.canSave)
            assertTrue("$o", v.last.notice != null && v.last.notice != Notice.TEST_PASSED)
            p.onSaveClicked()
            assertEquals(Notice.TEST_FIRST, v.last.notice)
        }
    }

    @Test
    fun anyInputChangeInvalidatesPassedTest() {
        val edits = listOf<(SettingsPresenter) -> Unit>(
            { it.onCodeChanged(OTHER_CODE) },
            { it.onGradeChanged("2") },
            { it.onClassChanged("4") },
            { it.onPaste(OTHER_CODE) },
        )
        for ((i, edit) in edits.withIndex()) {
            val v = RecordingView()
            val p = SettingsPresenter(FakeGateway(), FakeTester(), FakeRestarter(), ManualBackground().also { bgOf = it }, v)
            p.start()
            p.onCodeChanged(TEST_CODE)
            p.onGradeChanged("1")
            p.onClassChanged("3")
            p.onTestClicked()
            bgOf!!.flush()
            assertTrue("$i", v.last.canSave)
            edit(p)
            assertEquals("$i", TestStatus.NOT_RUN, v.last.test)
            assertFalse("$i", v.last.canSave)
        }
    }

    private var bgOf: ManualBackground? = null

    @Test
    fun editingBackToTheSameValueStillRequiresRetest() {
        presenter.start()
        fill()
        testAndPass()
        presenter.onGradeChanged("2")
        presenter.onGradeChanged("1")
        assertEquals(TestStatus.NOT_RUN, view.last.test)
        assertFalse(view.last.canSave)
    }

    @Test
    fun resultArrivingAfterInputChangeIsDiscarded() {
        presenter.start()
        fill()
        presenter.onTestClicked()
        assertEquals(TestStatus.RUNNING, view.last.test)
        presenter.onClassChanged("4") // 테스트가 도는 중에 입력이 바뀜
        background.flush()
        assertEquals(TestStatus.NOT_RUN, view.last.test)
        assertFalse(view.last.canSave)
        presenter.onSaveClicked()
        assertTrue(gateway.saves.isEmpty())
    }

    @Test
    fun resultAfterDisposeIsIgnored() {
        presenter.start()
        fill()
        presenter.onTestClicked()
        val renders = view.states.size
        presenter.dispose()
        background.flush()
        assertEquals(renders, view.states.size)
    }

    @Test
    fun secondTestClickWhileRunningDoesNotStartAnotherPoll() {
        presenter.start()
        fill()
        presenter.onTestClicked()
        presenter.onTestClicked()
        assertEquals(1, tester.calls.size)
    }

    @Test
    fun blankCodeUsesStoredTokenForTestAndSave() {
        gateway.mask = "마스크"
        gateway.cls = ScreenSettings(1, 1, 0)
        presenter.start()
        presenter.onClassChanged("2") // 반만 바꿈
        testAndPass()
        assertEquals(listOf(Triple<String?, Int, Int>(null, 1, 2)), tester.calls)
        presenter.onSaveClicked()
        assertEquals(listOf(Triple<String?, Long, Long>(null, 1L, 2L)), gateway.saves)
        assertEquals(listOf(true), restarter.applied) // 반이 바뀌어도 새 설정이 적용돼야 해서 재시작
    }

    @Test
    fun newCodeWithSameClassStillRestartsService() {
        gateway.mask = "마스크"
        gateway.cls = ScreenSettings(1, 3, 0)
        presenter.start()
        presenter.onCodeChanged(OTHER_CODE)
        testAndPass()
        presenter.onSaveClicked()
        assertEquals(listOf(true), restarter.applied)
    }

    @Test
    fun blankCodeWithoutStoredCodeIsRejectedWithoutPolling() {
        presenter.start()
        presenter.onGradeChanged("1")
        presenter.onClassChanged("1")
        presenter.onTestClicked()
        assertEquals(Notice.NEED_CODE, view.last.notice)
        assertTrue(tester.calls.isEmpty())
        assertEquals(TestStatus.NOT_RUN, view.last.test)
    }

    @Test
    fun unchangedSettingsSaveJustStartsService() {
        gateway.mask = "마스크"
        gateway.cls = ScreenSettings(1, 1, 0)
        presenter.start()
        presenter.onClassChanged("2")
        presenter.onClassChanged("1") // 같은 값으로 되돌림
        testAndPass()
        presenter.onSaveClicked()
        assertEquals(listOf(false), restarter.applied)
    }

    @Test
    fun malformedCodeIsRejectedBeforeAnyNetwork() {
        val bad = listOf("", "그냥 글", "http://script.example.test/exec#" + "a".repeat(64), "https://x.example.test/exec#abc")
        for (c in bad) {
            val g = FakeGateway(mask = "마스크")
            val t = FakeTester()
            val v = RecordingView()
            val p = SettingsPresenter(g, t, FakeRestarter(), ManualBackground(), v)
            p.start()
            p.onCodeChanged(c.ifEmpty { "   x" }) // 공백이 아닌 잘못된 글
            p.onGradeChanged("1")
            p.onClassChanged("1")
            p.onTestClicked()
            assertEquals(c, Notice.BAD_CODE, v.last.notice)
            assertTrue(t.calls.isEmpty())
        }
    }

    @Test
    fun classRangeTable() {
        // (학년, 반) -> 기대 안내. null이면 통과해 테스트가 시작된다.
        val rows = listOf(
            Triple("1", "1", null),
            Triple("9", "99", null),
            Triple(" 2 ", " 7 ", null),
            Triple("0", "1", Notice.BAD_GRADE),
            Triple("10", "1", Notice.BAD_GRADE),
            Triple("", "1", Notice.BAD_GRADE),
            Triple("a", "1", Notice.BAD_GRADE),
            Triple("-1", "1", Notice.BAD_GRADE),
            Triple("1.5", "1", Notice.BAD_GRADE),
            Triple("1", "0", Notice.BAD_CLASS),
            Triple("1", "100", Notice.BAD_CLASS),
            Triple("1", "", Notice.BAD_CLASS),
            Triple("1", "9999999999", Notice.BAD_CLASS),
            Triple("1", "１", Notice.BAD_CLASS), // 전각 숫자는 받지 않는다
        )
        for ((g, c, expected) in rows) {
            val v = RecordingView()
            val t = FakeTester()
            val p = SettingsPresenter(FakeGateway(), t, FakeRestarter(), ManualBackground(), v)
            p.start()
            p.onCodeChanged(TEST_CODE)
            p.onGradeChanged(g)
            p.onClassChanged(c)
            p.onTestClicked()
            if (expected == null) {
                assertEquals("$g/$c", 1, t.calls.size)
            } else {
                assertEquals("$g/$c", expected, v.last.notice)
                assertTrue("$g/$c", t.calls.isEmpty())
            }
        }
    }

    @Test
    fun saveFailureStaysOpenAndRequiresRetest() {
        presenter.start()
        fill()
        testAndPass()
        gateway.saveResult = SaveResult.StorageUnavailable
        presenter.onSaveClicked()
        assertEquals(Notice.SAVE_STORAGE_UNAVAILABLE, view.last.notice)
        assertEquals(0, view.closed)
        assertTrue(restarter.applied.isEmpty())
        assertFalse(view.last.canSave)
    }

    @Test
    fun serviceStartRefusedAfterSaveKeepsScreenOpenWithNotice() {
        restarter.starts = false
        presenter.start()
        fill()
        testAndPass()
        presenter.onSaveClicked()
        assertEquals(Notice.SAVED_SERVICE_NOT_STARTED, view.last.notice)
        assertEquals(0, view.closed)
    }

    @Test
    fun afterSaveTheTypedCodeIsGoneFromStateAndOnlyMaskShows() {
        presenter.start()
        fill()
        testAndPass()
        presenter.onSaveClicked()
        assertEquals("", view.last.code)
        assertTrue(view.last.storedMask!!.contains("•"))
        for (s in view.states.takeLast(1)) assertFalse(s.toString().contains(TEST_CODE))
    }

    @Test
    fun doubleSaveClickSavesOnce() {
        presenter.start()
        fill()
        testAndPass()
        presenter.onSaveClicked()
        presenter.onSaveClicked() // 두 번째는 통과 상태가 아니므로(저장 직후 입력 비움) 아무것도 못 한다
        assertEquals(1, gateway.saves.size)
    }

    @Test
    fun cancelClosesWithoutSavingAndIgnoresLateResult() {
        presenter.start()
        fill()
        presenter.onTestClicked()
        presenter.onCancelClicked()
        background.flush()
        assertEquals(1, view.closed)
        assertTrue(gateway.saves.isEmpty())
        assertTrue(restarter.applied.isEmpty())
    }

    @Test
    fun testerExceptionBecomesGenericFailureWithoutItsMessage() {
        tester.throwing = true
        presenter.start()
        fill()
        presenter.onTestClicked()
        background.flush()
        assertEquals(TestStatus.FAILED, view.last.test)
        assertEquals(Notice.TEST_OTHER, view.last.notice)
        assertFalse(view.last.toString().contains("secret-looking"))
    }

    @Test
    fun pasteTrimsAndIgnoresEmptyClipboard() {
        presenter.start()
        presenter.onPaste("  $TEST_CODE\n")
        assertEquals(TEST_CODE, view.last.code)
        presenter.onPaste(null)
        presenter.onPaste("   ")
        assertEquals(TEST_CODE, view.last.code)
        assertNull(view.last.notice)
    }

    // ---- 파일에서 가져오기(#81) ----
    private val fileCode = CodeFileResult.Found(TEST_CODE)

    @Test
    fun foundFileCodeWaitsForConfirmationAndShowsOnlyThePreview() {
        presenter.start()
        presenter.onFileResult(fileCode)
        assertEquals("script.example.test/macros/s/FAKE/ex…", view.last.importPreview)
        assertEquals("", view.last.code) // 확인 전에는 입력칸에 넣지 않는다
        assertTrue(gateway.saves.isEmpty())
        assertFalse(view.last.toString().contains(TEST_CODE.substringAfter('#')))
        assertFalse(view.last.canTest)
        assertFalse(view.last.canSave)
    }

    @Test
    fun confirmFillsTheCodeButStillNeedsTestAndSave() {
        presenter.start()
        presenter.onGradeChanged("1")
        presenter.onClassChanged("3")
        presenter.onFileResult(fileCode)
        presenter.onImportConfirm()
        assertEquals(TEST_CODE, view.last.code)
        assertNull(view.last.importPreview)
        assertEquals(Notice.IMPORT_FILLED, view.last.notice)
        assertTrue(gateway.saves.isEmpty()) // 아직 저장하지 않았다
        assertFalse(view.last.canSave)
        testAndPass()
        assertEquals(listOf(Triple<String?, Int, Int>(TEST_CODE, 1, 3)), tester.calls)
        presenter.onSaveClicked()
        assertEquals(listOf(Triple<String?, Long, Long>(TEST_CODE, 1L, 3L)), gateway.saves) // 기존 저장 경로
    }

    @Test
    fun cancelStoresAndFillsNothing() {
        presenter.start()
        presenter.onFileResult(fileCode)
        presenter.onImportCancel()
        assertNull(view.last.importPreview)
        assertEquals("", view.last.code)
        assertTrue(gateway.saves.isEmpty())
        presenter.onImportConfirm() // 취소한 뒤 확인은 아무 일도 하지 않는다
        assertEquals("", view.last.code)
    }

    @Test
    fun failedResultsOnlyShowANoticeAndFillNothing() {
        val table = listOf(
            CodeFileResult.NotFound to Notice.IMPORT_NOT_FOUND,
            CodeFileResult.Multiple to Notice.IMPORT_MULTIPLE,
            CodeFileResult.TooLarge to Notice.IMPORT_TOO_LARGE,
            CodeFileResult.Unreadable to Notice.IMPORT_UNREADABLE,
        )
        presenter.start()
        for ((result, notice) in table) {
            presenter.onFileResult(result)
            assertEquals(notice, view.last.notice)
            assertEquals("", view.last.code)
            assertNull(view.last.importPreview)
        }
        presenter.onImportUnavailable()
        assertEquals(Notice.IMPORT_UNAVAILABLE, view.last.notice)
        presenter.onImportConfirm()
        assertEquals("", view.last.code)
        assertTrue(gateway.saves.isEmpty())
    }

    @Test
    fun aFailedPickDiscardsAnEarlierPendingCode() {
        presenter.start()
        presenter.onFileResult(fileCode)
        presenter.onFileResult(CodeFileResult.NotFound)
        presenter.onImportConfirm()
        assertEquals("", view.last.code)
    }

    @Test
    fun disposeDropsThePendingCode() {
        presenter.start()
        presenter.onFileResult(fileCode)
        presenter.dispose()
        val before = view.states.size
        presenter.onImportConfirm()
        assertEquals(before, view.states.size)
    }

    @Test
    fun importCodeReplacesAnEarlierPassedTest() {
        presenter.start()
        fill()
        testAndPass()
        assertEquals(TestStatus.PASSED, view.last.test)
        presenter.onFileResult(CodeFileResult.Found(OTHER_CODE))
        presenter.onImportConfirm()
        assertEquals(OTHER_CODE, view.last.code)
        assertEquals(TestStatus.NOT_RUN, view.last.test) // 코드가 바뀌었으니 다시 테스트해야 한다
    }
}
