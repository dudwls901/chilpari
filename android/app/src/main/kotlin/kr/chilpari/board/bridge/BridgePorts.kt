package kr.chilpari.board.bridge

import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.ConfirmResult
import kr.chilpari.board.settings.ScreenSettings
import org.json.JSONObject

/**
 * 다리 객체(spec-poc2 3-3)가 기대는 포트들. 구현은 각 이슈가 채운다(호스트 #66, 음성 #67, 서비스 #63).
 * 토큰이 지나가는 포트는 [InfoTokenSource] 하나뿐이고(급식·학사일정용), 연결 주소가 지나가는 길은 없다.
 */

/**
 * 호스트가 알려 주는 '창이 보이고 그려졌다'(spec-poc2 3-9). 화면(JS)이 그렸다고 말해도 이 게이트가 참을 주지
 * 않으면 `DISPLAYED`는 나가지 않는다(절대 규칙 8).
 *
 * 확인은 비동기일 수 있다. 호스트는 확인이 끝나면 [result]를 **많아야 한 번** 부른다(참이면 보이고 그려짐,
 * 거짓이면 아님). 끝내 부르지 않아도 된다(그러면 아무것도 보고되지 않는다). 어느 스레드에서 불러도 된다.
 */
fun interface DisplayGate {
    fun confirmDrawn(callId: String, result: (Boolean) -> Unit)
}

/** 음성 이슈(#67)가 구현한다. 문장(이름이 든 글)은 기기 안 엔진에만 가고 로그·사건·저장에 남기지 않는다. */
interface SpeechPort {
    /** 알림음 한 번 뒤 [text]를 [repeat]번 읽는다. 읽던 것이 있으면 멈추고 새로 시작한다. */
    fun speak(callId: String, text: String, repeat: Int)

    /** 읽던 음성과 알림음을 멈춘다. */
    fun stop()
}

/** WebView 호스트 이슈(#66)가 구현한다. */
interface HostPort {
    /** 호출 화면이 떴다/닫혔다. 호스트는 창 크기를 바꾼다. */
    fun setCallVisible(visible: Boolean)

    /** 네이티브 연결 설정(B1)을 연다. */
    fun openSettings()
}

/**
 * B4에 보일 값. 없는 항목은 null(응답에서 생략). 토큰·이름·주소·메시지·장소는 담을 자리가 없다.
 * [apiLevel]은 숫자 글자, [voiceState]는 `ok`/`novoice`, [hostMode]는 `overlay`/`activity`/`none`,
 * [mediaVolume]·[notificationVolume]은 `n/max`(예: `7/15`).
 * [appUpdate]는 하루 한 번 조용한 확인이 지금보다 높은 앱 판을 봤는가(바닥 줄 `연결 설정` 단추의 `새 버전` 표시, 2026-12-30).
 */
data class AppInfo(
    val appVersion: String? = null,
    val androidVersion: String? = null,
    val overlayPermission: Boolean? = null,
    val notificationPermission: Boolean? = null,
    val soundState: String? = null,
    val voiceState: String? = null,
    val apiLevel: String? = null,
    val batteryOptimizationExempt: Boolean? = null,
    val hostMode: String? = null,
    val mediaVolume: String? = null,
    val notificationVolume: String? = null,
    val appUpdate: Boolean? = null,
    /** 이 기기의 WebView 버전(예 `83.0.4103.106`)과 패키지 이름. 오래된 WebView에서 화면이 안 뜰 때 알아보는 값(2026-12-31). */
    val webViewVersion: String? = null,
    val webViewPackage: String? = null,
)

fun interface AppInfoPort {
    fun info(): AppInfo
}

/** 화면용 설정(학년·반·순번)만 준다. 설정이 없으면 null. `SettingsStore.readForScreen()`을 감싸 쓴다. */
fun interface ScreenSettingsSource {
    fun read(): ScreenSettings?
}

/**
 * 급식·학사일정(`boardInfo`)을 부를 때 화면이 한 번 쓸 토큰의 출처. 화면이 부를 때마다 저장소에서 새로 읽어 와서,
 * 연결 코드가 바뀌거나 지워지면 바로 따라간다(없으면 null). 이 값은 [BridgeCore.getInfoToken] 한 곳으로만 나가고
 * 로그·사건·다른 응답에는 실리지 않는다.
 */
fun interface InfoTokenSource {
    fun read(): String?
}

/**
 * 폴러와의 접점. 사건은 이미 JSON 개체로 건네받는다(poll 사건에 토큰이 없음은 폴러가 보장).
 * [BoardPoller]를 감싼 [BoardPollerPort]가 실제 구현이다.
 */
interface PollerPort {
    fun onPageReady(shownSeq: Long)

    /** 쌓인 poll 사건을 가져가고 비운다. */
    fun takePollEvents(): List<JSONObject>

    fun saveShownSeq(seq: Long)

    fun resetCursor()

    /** 화면이 '그렸다'고 한 말을 기록한다(서버에는 아무것도 보내지 않는다). */
    fun claimShown(callId: String): ConfirmResult

    /** 호스트 확인이 끝났을 때 `DISPLAYED` 보고를 만든다. */
    fun confirmDrawn(callId: String): ConfirmResult
}

class BoardPollerPort(private val poller: BoardPoller) : PollerPort {
    override fun onPageReady(shownSeq: Long) = poller.onPageReady(shownSeq)

    override fun takePollEvents(): List<JSONObject> = poller.takeEvents().map { it.toJson() }

    override fun saveShownSeq(seq: Long) = poller.saveShownSeq(seq)

    override fun resetCursor() = poller.resetCursor()

    override fun claimShown(callId: String): ConfirmResult = poller.onScreenClaimsShown(callId)

    override fun confirmDrawn(callId: String): ConfirmResult = poller.onDrawConfirmed(callId)
}

/**
 * 시험 화면 스냅숏을 앱 전용 저장소에 두는 자리(시험 화면 2판, docs/design-board-pages.md 7-5). [text]가 null이면 지운다.
 * 결시생 이름이 들어 있으므로 구현은 암호화해 두고(백업 제외) 내용을 로그에 남기지 않는다. 검사는 [ExamSnapshotRules]가 먼저 한다.
 */
fun interface ExamSnapshotPort {
    fun save(text: String?)
}
