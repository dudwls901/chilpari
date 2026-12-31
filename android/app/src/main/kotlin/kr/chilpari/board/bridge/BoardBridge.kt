package kr.chilpari.board.bridge

import android.webkit.JavascriptInterface

/**
 * WebView에 [NAME]이라는 이름으로 심는 다리 객체(spec-poc2 3-3). 화면에 열리는 함수는 아래 열세 개뿐이다.
 * 규칙은 모두 [BridgeCore]에 있고 여기는 넘기기만 한다. 이 클래스에 공개 함수를 더하면 `BoardBridgeSurfaceTest`가 실패한다.
 */
class BoardBridge(private val core: BridgeCore) {
    @JavascriptInterface
    fun getSettings(): String? = core.getSettings()

    @JavascriptInterface
    fun pageReady(shownSeq: Long) = core.pageReady(shownSeq)

    @JavascriptInterface
    fun takeEvents(): String = core.takeEvents()

    @JavascriptInterface
    fun reportShown(callId: String) = core.reportShown(callId)

    @JavascriptInterface
    fun saveShownSeq(seq: Long) = core.saveShownSeq(seq)

    @JavascriptInterface
    fun resetCursor() = core.resetCursor()

    @JavascriptInterface
    fun speak(callId: String, text: String, repeat: Int) = core.speak(callId, text, repeat)

    @JavascriptInterface
    fun stopSpeech() = core.stopSpeech()

    @JavascriptInterface
    fun setCallVisible(visible: Boolean) = core.setCallVisible(visible)

    @JavascriptInterface
    fun getAppInfo(): String = core.getAppInfo()

    @JavascriptInterface
    fun getInfoToken(): String? = core.getInfoToken()

    @JavascriptInterface
    fun openSettings() = core.openSettings()

    @JavascriptInterface
    fun saveExamSnapshot(text: String?) = core.saveExamSnapshot(text)

    companion object {
        /** WebView에 심을 때 쓰는 이름(화면의 앱 모드 표지). */
        const val NAME = "ChilpariBoardBridge"
    }
}
