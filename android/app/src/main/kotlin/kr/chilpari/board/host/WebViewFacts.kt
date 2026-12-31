package kr.chilpari.board.host

// 이 기기의 WebView를 읽는 얇은 글루(Android). 사람이 읽을 모양은 [WebViewText]가 만든다.

/** 이 기기가 쓰는 WebView 패키지 이름. 못 읽으면 null(API 26부터 있는 `WebView.getCurrentWebViewPackage`). */
fun currentWebViewPackage(): String? = try {
    android.webkit.WebView.getCurrentWebViewPackage()?.packageName
} catch (e: Throwable) {
    null
}

/** 이 기기가 쓰는 WebView 버전(예: `83.0.4103.106`). 못 읽으면 null. */
fun currentWebViewVersion(): String? = try {
    android.webkit.WebView.getCurrentWebViewPackage()?.versionName
} catch (e: Throwable) {
    null
}
