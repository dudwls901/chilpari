package kr.chilpari.board.host

import java.net.URL

/**
 * 앱 안 보드 화면 위쪽의 구글 안내 줄(`이 애플리케이션은 Google Apps Script 사용자가 만들었습니다`)을 닫는다(2026-12-30 사용자 요청,
 * docs/spec-poc2.md 3-2a). 우리 화면은 구글 샌드박스 iframe 안에서 돌아 그 줄에 닿지 못하지만, WebView는 앱이 쥐고 있으므로
 * 바깥 페이지(script.google.com)를 다 읽은 뒤 **사람이 X를 누르는 것과 같은 일**, 곧 안내 줄의 닫기 단추를 누르는 일만 한다.
 * CSS로 숨기지 않고 다른 구글 화면은 건드리지 않는다. Android 클래스 없음(JVM 시험 `BannerDismissTest`).
 *
 * 2026-12-30에 본 구조: 바깥 페이지의 `#warning`(class `warning-bar`)을 구글 스크립트가 나중에 채우며 `warning-banner-bar`를 붙이고,
 * 그 안에 `div.warning-banner-close-icon`(role=button, aria-label `닫기`)을 둔다. 누르면 `warning-banner-bar-hidden`이 붙어 접힌다.
 * 구조가 바뀌어도 오류 없이 `missing`만 돌려주도록 여러 선택자를 차례로 본다. 안내 줄 밖의 요소는 고르지 않는다.
 */
object BannerDismiss {
    /** 차례로 본다. 모두 안내 줄(`#warning` 또는 `.warning-banner-bar`) 안의 닫기 단추만 가리킨다. */
    val SELECTORS: List<String> = listOf(
        "#warning .warning-banner-close-icon",
        ".warning-banner-bar .warning-banner-close-icon",
        "#warning [role=\"button\"][aria-label]",
        ".warning-banner-bar [role=\"button\"]",
    )

    /** 이미 접혔으면 다시 누르지 않는다. */
    const val HIDDEN_CLASS = "warning-banner-bar-hidden"

    /** 스크립트가 돌려주는 값. */
    const val CLICKED = "clicked"
    const val HIDDEN = "hidden"
    const val MISSING = "missing"
    const val ERROR = "error"

    /**
     * 구글 스크립트가 안내 줄을 늦게 채우므로 페이지를 다 읽은 뒤 이 간격(ms, 첫 시도부터 센 시각)으로 다시 본다.
     * 누르거나 이미 접힌 것을 보면 멈춘다.
     */
    val ATTEMPTS_MS: List<Long> = listOf(0L, 700L, 1_500L, 3_000L, 6_000L, 10_000L)

    /**
     * 바깥 페이지에서 한 번 돌릴 스크립트. 예외를 밖으로 내지 않고 `clicked:<번호>`·`hidden`·`missing`·`error` 중 하나를 돌려준다.
     * 고른 요소에 `click()`만 부른다(사람이 누른 것과 같은 길). 다른 요소·스타일은 건드리지 않는다.
     */
    fun script(): String {
        val list = SELECTORS.joinToString(",") { "'" + it.replace("\\", "\\\\").replace("'", "\\'") + "'" }
        return "(function(){try{" +
            "var bar=document.getElementById('warning')||document.querySelector('.warning-banner-bar');" +
            "if(bar&&bar.classList&&bar.classList.contains('$HIDDEN_CLASS'))return '$HIDDEN';" +
            "var s=[$list];" +
            "for(var i=0;i<s.length;i++){var el=document.querySelector(s[i]);" +
            "if(el){if(typeof el.click==='function'){el.click();}" +
            "else{el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));}" +
            "return '$CLICKED:'+i;}}" +
            "return '$MISSING';" +
            "}catch(e){return '$ERROR';}})()"
    }

    /** `evaluateJavascript`의 결과(JSON 문자열 `"clicked:0"` 등)를 로그용 짧은 코드로. 모르는 값은 `other`. */
    fun outcome(raw: String?): String {
        val v = raw?.trim()?.removeSurrounding("\"") ?: return "none"
        return when {
            v == HIDDEN || v == MISSING || v == ERROR -> v
            Regex("^$CLICKED:[0-9]$").matches(v) -> v
            else -> "other"
        }
    }

    /** 더 시도하지 않아도 되는 결과(눌렀거나 이미 접힘). */
    fun done(outcome: String): Boolean = outcome == HIDDEN || outcome.startsWith("$CLICKED:")

    /**
     * 다 읽은 주 화면 주소가 연결된 학교 서버의 보드 화면인가. 보드 화면 주소([boardUrl], 연결 코드의 서버 주소 + `page=board`)와
     * 프로토콜·호스트·포트·경로가 같고 `page=board`가 있으며 호스트가 script.google.com일 때만 참이다. 로컬 가짜 서버(시험)는 대상이 아니다.
     */
    fun appliesTo(loadedUrl: String?, boardUrl: String): Boolean {
        if (loadedUrl.isNullOrEmpty()) return false
        val a = try { URL(loadedUrl) } catch (e: Exception) { return false }
        val b = try { URL(boardUrl) } catch (e: Exception) { return false }
        if (!a.protocol.equals("https", true) || !b.protocol.equals("https", true)) return false
        if (!a.host.equals(GOOGLE_HOST, true) || !a.host.equals(b.host, true)) return false
        if (a.port != b.port || a.path != b.path || a.userInfo != null) return false
        val params = a.query?.split('&').orEmpty()
        return "page=board" in params
    }

    private const val GOOGLE_HOST = "script.google.com"
}
