package kr.chilpari.board.settings

/**
 * 폴러(서비스)용 설정. 토큰이 들어 있으므로 화면(WebView)에 건네면 안 된다.
 * toString은 토큰과 주소를 싣지 않는다.
 */
class PollerSettings(
    val serverUrl: String,
    val token: String,
    val grade: Long,
    val klass: Long,
    val shownSeq: Long,
) {
    override fun toString(): String = "PollerSettings(grade=$grade, class=$klass, shownSeq=$shownSeq)"
}

/** QR로 다시 연결할 곳(spec-board-pairing 2-4). 토큰 필드가 없다. [schoolName]은 표시용이고 연결 코드로 연결했으면 비어 있다. */
data class PairingTarget(val serverUrl: String, val schoolName: String, val grade: Long, val klass: Long)

/** 화면(WebView)용 설정. 토큰·주소 필드가 타입에 없다. [schoolName]은 QR 연결 때 고른 학교 이름(표시용, 연결 코드로 연결했으면 빈 글자). */
data class ScreenSettings(val grade: Long, val klass: Long, val shownSeq: Long, val schoolName: String = "")

/** 설정을 읽은 결과. 비밀을 풀지 못한 것(키 사라짐·변조·Keystore 불가)과 아직 없는 것을 가른다. */
sealed interface PollerSettingsResult {
    data class Ok(val settings: PollerSettings) : PollerSettingsResult

    /** 아직 저장된 연결 설정이 없다. */
    data object NotConfigured : PollerSettingsResult

    /** 저장돼 있으나 읽을 수 없다. 다시 입력하게 안내한다. */
    data object Unreadable : PollerSettingsResult
}

sealed interface SaveResult {
    data object Saved : SaveResult

    /** 연결 코드 모양이 틀렸다. 코드 내용은 결과에 담지 않는다. */
    data object BadCode : SaveResult

    /** 학년·반이 1 이상 정수가 아니다. */
    data object BadClass : SaveResult

    /** 저장된 코드도 새 코드도 없다. */
    data object NoCode : SaveResult

    /** Keystore나 저장 공간을 쓸 수 없다. 평문으로 대신 두지 않았다. */
    data object StorageUnavailable : SaveResult
}
