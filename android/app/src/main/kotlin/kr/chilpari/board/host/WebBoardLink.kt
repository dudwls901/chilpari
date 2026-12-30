package kr.chilpari.board.host

/**
 * 앱 대신 브라우저로 여는 웹 보드 주소(2026-12-31 결정, docs/decisions.md). 앱 화면이 안 뜨거나 앱을 쓸 수 없을 때
 * 연결 설정 화면·상시 알림의 `웹으로 열기`가 시스템 브라우저로 연다.
 *
 * 모양은 데이터 이전의 [새 주소로 열기]와 같다(core/handover-move.js `boardForwardUrl`, docs/design-handover.md 4-3·5-4):
 * `<학교 서버 주소>?page=board#t=<토큰>&g=<학년>&c=<반>`. 웹 보드(server/BoardPage.html `takeBoardHandoff`)가 조각을 읽어
 * 자기 저장소에 두고 주소창에서 지운다. 조각은 서버로 가지 않고, 주소는 이 칠판이 이미 쓰는 학교 서버뿐이다(절대 규칙 2).
 */
internal object WebBoardLink {
    private val TOKEN = Regex("^[0-9a-f]{64}$")

    /** 서버 주소가 허용되지 않거나(https 아님 등) 토큰·학년·반 모양이 틀리면 null. */
    fun build(serverUrl: String, token: String, grade: Long, klass: Long, allowLocalCleartext: Boolean = false): String? {
        if (!TOKEN.matches(token) || grade < 1 || klass < 1) return null
        val page = BoardPage.urlFor(serverUrl, allowLocalCleartext) ?: return null
        return "$page#t=$token&g=$grade&c=$klass"
    }
}
