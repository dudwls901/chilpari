package kr.chilpari.board.ui

import android.content.Context
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

/**
 * 칠판(가로 큰 화면)에서 앱 입력칸이 키보드의 전체 화면 편집 모드(extract UI)로 바뀌지 않게 한다.
 *
 * 2026-12-31 현장(2학년 칠판, Android 11 가로 4K): 학교 이름 칸을 누르면 화면 전체가 흰 편집 칸으로 바뀌고 오른쪽에 작은 `검색` 단추만
 * 보였다. 그 단추·키보드 검색 키를 눌러도 결과가 편집 칸에 가려 보이지 않아 뒤로 가기를 눌러야 했다. 그래서 앱의 모든 입력칸에
 * `flagNoExtractUi|flagNoFullscreen`을 붙이고, 검색·완료 키는 앱 단추와 같은 일을 한 뒤 키보드를 닫는다.
 *
 * 규칙 부분([options], [isSubmit])은 Android 클래스 없이 Node·JVM에서 시험한다(상수는 컴파일 때 숫자로 들어간다).
 */
object ImeInput {
    /** 키보드를 전체 화면 편집 모드로 바꾸지 않는 플래그. */
    const val NO_FULLSCREEN: Int = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN

    /** 입력칸의 imeOptions: 행동(검색·완료 등) + [NO_FULLSCREEN]. */
    fun options(action: Int): Int = action or NO_FULLSCREEN

    /**
     * 키보드 행동이 `제출`인가. [action]이 기대한 행동(검색·완료)이거나, 하드웨어·일부 키보드가 보내는 Enter(누를 때 한 번)면 true.
     * Enter를 뗄 때(keyAction=ACTION_UP)는 false라 한 번 눌러 두 번 찾지 않는다.
     */
    fun isSubmit(action: Int, expected: Int, keyCode: Int?, keyAction: Int?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) return keyAction == null || keyAction == KeyEvent.ACTION_DOWN
        return action == expected
    }

    /**
     * [action] 키를 누르면 [onSubmit]을 부른 뒤 키보드를 닫는다. 한 줄 설정(setSingleLine)은 부르는 쪽이 inputType과 함께 한다
     * (여기서 다시 부르면 비밀번호 칸의 가림 변환이 풀릴 수 있다).
     */
    fun setUp(edit: EditText, action: Int, onSubmit: () -> Unit) {
        edit.imeOptions = options(action)
        edit.setOnEditorActionListener { v, id, event ->
            val enter = event?.keyCode == KeyEvent.KEYCODE_ENTER || event?.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            if (isSubmit(id, action, event?.keyCode, event?.action)) {
                onSubmit()
                hide(v as EditText)
                true
            } else {
                // Enter를 뗄 때는 먹어서 다음 칸으로 넘어가거나 두 번 찾지 않게 한다.
                enter
            }
        }
    }

    fun hide(edit: EditText) {
        val imm = edit.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager ?: return
        imm.hideSoftInputFromWindow(edit.windowToken, 0)
        edit.clearFocus()
    }
}
