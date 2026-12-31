package kr.chilpari.board.ui

import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 칠판에서 키보드가 전체 화면 편집 모드로 바뀌지 않고, 검색 키가 [찾기]와 같은 일을 한다(2026-12-31 현장). */
class ImeInputTest {
    @Test
    fun optionsKeepActionAndBlockFullscreen() {
        val o = ImeInput.options(EditorInfo.IME_ACTION_SEARCH)
        assertEquals(EditorInfo.IME_ACTION_SEARCH, o and EditorInfo.IME_MASK_ACTION)
        assertTrue(o and EditorInfo.IME_FLAG_NO_EXTRACT_UI != 0)
        assertTrue(o and EditorInfo.IME_FLAG_NO_FULLSCREEN != 0)
    }

    private data class Case(val name: String, val action: Int, val keyCode: Int?, val keyAction: Int?, val submit: Boolean)

    @Test
    fun submitTable() {
        val search = EditorInfo.IME_ACTION_SEARCH
        val cases = listOf(
            Case("키보드 검색 키", search, null, null, true),
            Case("다른 행동(다음)", EditorInfo.IME_ACTION_NEXT, null, null, false),
            Case("행동 없음", EditorInfo.IME_NULL, null, null, false),
            Case("Enter 누름", EditorInfo.IME_NULL, KeyEvent.KEYCODE_ENTER, KeyEvent.ACTION_DOWN, true),
            Case("Enter 뗌(두 번 찾지 않음)", EditorInfo.IME_NULL, KeyEvent.KEYCODE_ENTER, KeyEvent.ACTION_UP, false),
            Case("숫자판 Enter 누름", EditorInfo.IME_NULL, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.ACTION_DOWN, true),
        )
        for (c in cases) assertEquals(c.name, c.submit, ImeInput.isSubmit(c.action, search, c.keyCode, c.keyAction))
    }

    /** 앱이 만드는 모든 입력칸이 ImeInput을 거친다(새 입력칸을 만들 때 빠뜨리지 않게). */
    @Test
    fun everyAppEditTextUsesImeInput() {
        val files = File("src/main/kotlin").walkTopDown().filter { it.isFile && it.extension == "kt" }
        var seen = 0
        for (f in files) {
            val text = f.readText()
            val made = Regex("""\bEditText\(""").findAll(text).count()
            if (made == 0) continue
            seen += made
            assertTrue("${f.name}: EditText를 만들면 ImeInput.setUp을 부른다", text.contains("ImeInput.setUp("))
            assertFalse("${f.name}: imeOptions를 직접 쓰지 않는다", Regex("""imeOptions\s*=""").containsMatchIn(text))
        }
        assertTrue("입력칸을 찾았다", seen >= 2)
    }
}
