package kr.chilpari.board.signal

/**
 * 신호 기록기가 남길 수 있는 사건의 전부(spec-poc2 4-1). 허용 목록이 곧 이 파일이다.
 *
 * 구조적으로 막는 것: 사건의 생성자 인자에는 자유 문자열이 없다(`String`을 받는 사건 클래스가 없다. 시험이 반사로 확인한다).
 * 문자열이 필요한 자리는 모두 검증을 통과해야만 만들어지는 값 타입이다([CallIdPrefix], [PackageName])이거나
 * 닫힌 열거형이다([ErrorCode] 등). 그래서 이름·메시지·장소·연결 코드·토큰·주소는 기록 함수에 건넬 방법이 없다.
 */
sealed interface SignalEvent {
    val kind: SignalKind

    // ---- 시각만 있는 사건 ----
    data object ServiceStart : SignalEvent {
        override val kind get() = SignalKind.SERVICE_START
    }

    data object ServiceStop : SignalEvent {
        override val kind get() = SignalKind.SERVICE_STOP
    }

    data object BootReceived : SignalEvent {
        override val kind get() = SignalKind.BOOT_RECEIVED
    }

    /** 다리의 화면 확인(`DisplayGate`)이 참이 된 시점. */
    data object DisplayAttached : SignalEvent {
        override val kind get() = SignalKind.DISPLAY_ATTACHED
    }

    data object DisplayClosed : SignalEvent {
        override val kind get() = SignalKind.DISPLAY_CLOSED
    }

    data object ScreenOn : SignalEvent {
        override val kind get() = SignalKind.SCREEN_ON
    }

    data object ScreenOff : SignalEvent {
        override val kind get() = SignalKind.SCREEN_OFF
    }

    data object NetAvailable : SignalEvent {
        override val kind get() = SignalKind.NET_AVAILABLE
    }

    data object NetLost : SignalEvent {
        override val kind get() = SignalKind.NET_LOST
    }

    // ---- 값이 있는 사건 ----
    data class PollOk(val durationMs: Long) : SignalEvent {
        override val kind get() = SignalKind.POLL_OK
    }

    data class PollFail(val error: ErrorCode, val durationMs: Long) : SignalEvent {
        override val kind get() = SignalKind.POLL_FAIL
    }

    data class CallReceived(val call: CallIdPrefix) : SignalEvent {
        override val kind get() = SignalKind.CALL_RECEIVED
    }

    data class ReportSent(val stage: ReportStage, val result: ReportResult) : SignalEvent {
        override val kind get() = SignalKind.REPORT_SENT
    }

    /** `speak()`부터 엔진이 읽기를 시작할 때까지(합성 지연). */
    data class TtsStart(val call: CallIdPrefix, val latencyMs: Long) : SignalEvent {
        override val kind get() = SignalKind.TTS_START
    }

    data class TtsDone(val call: CallIdPrefix) : SignalEvent {
        override val kind get() = SignalKind.TTS_DONE
    }

    data class TtsError(val call: CallIdPrefix) : SignalEvent {
        override val kind get() = SignalKind.TTS_ERROR
    }

    /** 사용 통계 접근 권한이 있을 때만 생긴다. */
    data class ForegroundPkgChanged(val pkg: PackageName) : SignalEvent {
        override val kind get() = SignalKind.FOREGROUND_PKG_CHANGED
    }

    /** 가능한 기종에서만. [level]이 L0이면 감지 불가라는 뜻이다. */
    data class InputSourceChanged(val level: InputLevel, val source: InputKind) : SignalEvent {
        override val kind get() = SignalKind.INPUT_SOURCE_CHANGED
    }

    /** 기기 시계 - 서버 시계(ms). */
    data class ClockSkew(val deviceMinusServerMs: Long) : SignalEvent {
        override val kind get() = SignalKind.CLOCK_SKEW
    }

    /** 측정 조건을 끝냈다. 이 사건 뒤로는 다시 조건이 정해질 때까지 아무것도 기록하지 않는다. */
    data object ConditionCleared : SignalEvent {
        override val kind get() = SignalKind.CONDITION_CLEAR
    }

    /** 실험 모드가 표시하는 조건 번호(1~5, spec-poc2 4-2). [of]만 만들 수 있다. */
    class ConditionSet private constructor(val number: Int) : SignalEvent {
        override val kind get() = SignalKind.CONDITION_SET

        override fun equals(other: Any?) = other is ConditionSet && other.number == number

        override fun hashCode() = number

        override fun toString() = "ConditionSet($number)"

        companion object {
            fun of(number: Int): ConditionSet? = if (number in 1..5) ConditionSet(number) else null
        }
    }
}

/** 파일에 쓰는 사건 이름. */
enum class SignalKind(val wire: String) {
    SERVICE_START("service_start"),
    SERVICE_STOP("service_stop"),
    BOOT_RECEIVED("boot_received"),
    POLL_OK("poll_ok"),
    POLL_FAIL("poll_fail"),
    CALL_RECEIVED("call_received"),
    REPORT_SENT("report_sent"),
    DISPLAY_ATTACHED("display_attached"),
    DISPLAY_CLOSED("display_closed"),
    TTS_START("tts_start"),
    TTS_DONE("tts_done"),
    TTS_ERROR("tts_error"),
    SCREEN_ON("screen_on"),
    SCREEN_OFF("screen_off"),
    NET_AVAILABLE("net_available"),
    NET_LOST("net_lost"),
    FOREGROUND_PKG_CHANGED("foreground_pkg_changed"),
    INPUT_SOURCE_CHANGED("input_source_changed"),
    CLOCK_SKEW("clock_skew"),
    CONDITION_SET("condition_set"),
    CONDITION_CLEAR("condition_clear"),
    ;

    companion object {
        private val byWire = entries.associateBy { it.wire }

        fun fromWire(s: String): SignalKind? = byWire[s]
    }
}

/** 호출 ID 앞 8자(소문자 16진수). 전체 호출 ID(32자)나 임의 문장으로는 만들 수 없다. */
class CallIdPrefix private constructor(val value: String) {
    override fun equals(other: Any?) = other is CallIdPrefix && other.value == value

    override fun hashCode() = value.hashCode()

    override fun toString() = "CallIdPrefix($value)"

    companion object {
        const val LENGTH = 8
        private val FULL = Regex("[0-9a-f]{32}")
        private val PREFIX = Regex("[0-9a-f]{8}")

        /** 32자 소문자 16진수 호출 ID에서 앞 8자를 뗀다. 그 모양이 아니면 null(기록하지 않는다). */
        fun of(fullCallId: String): CallIdPrefix? =
            if (FULL.matches(fullCallId)) CallIdPrefix(fullCallId.substring(0, LENGTH)) else null

        /** 파일에서 읽을 때. 정확히 8자 소문자 16진수만. */
        fun fromPrefix(prefix: String): CallIdPrefix? = if (PREFIX.matches(prefix)) CallIdPrefix(prefix) else null
    }
}

/** 앞에 있는 앱의 패키지 이름(점으로 이은 식별자). 그 밖의 모양(주소, 공백, 한글, 경로)은 만들 수 없다. */
class PackageName private constructor(val value: String) {
    override fun equals(other: Any?) = other is PackageName && other.value == value

    override fun hashCode() = value.hashCode()

    override fun toString() = "PackageName($value)"

    companion object {
        const val MAX_LENGTH = 80
        private val SHAPE = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+")

        fun of(s: String): PackageName? = if (s.length <= MAX_LENGTH && SHAPE.matches(s)) PackageName(s) else null
    }
}

/** 서버·전송 오류 코드. 목록에 없는 말은 [OTHER]로만 남는다(서버가 준 글이 그대로 파일로 가지 않는다). */
enum class ErrorCode(val wire: String) {
    NETWORK("network"),
    SERVER_ERROR("server_error"),
    BAD_TOKEN("bad_token"),
    BUSY("busy"),
    RATE_LIMITED("rate_limited"),
    BAD_REQUEST("bad_request"),
    NOT_READY("not_ready"),
    OTHER("other"),
    ;

    companion object {
        private val byWire = entries.associateBy { it.wire }

        fun fromWire(s: String): ErrorCode? = byWire[s]

        fun fromServer(code: String?): ErrorCode = code?.let { byWire[it] } ?: OTHER
    }
}

enum class ReportStage(val wire: String) {
    RECEIVED("RECEIVED"),
    DISPLAYED("DISPLAYED"),
    ;

    companion object {
        fun fromWire(s: String): ReportStage? = entries.firstOrNull { it.wire == s }
    }
}

/** 보고 한 번의 결과: 성공 / 다시 시도 예정 / 포기. */
enum class ReportResult(val wire: String) {
    OK("ok"),
    RETRY("retry"),
    DROPPED("dropped"),
    ;

    companion object {
        fun fromWire(s: String): ReportResult? = entries.firstOrNull { it.wire == s }
    }
}

/** 입력 감지 수준(spec-poc2): L2·L1은 감지, L0은 감지 불가. */
enum class InputLevel(val wire: String) {
    L0("L0"),
    L1("L1"),
    L2("L2"),
    ;

    companion object {
        fun fromWire(s: String): InputLevel? = entries.firstOrNull { it.wire == s }
    }
}

enum class InputKind(val wire: String) {
    HDMI("hdmi"),
    OTHER("other"),
    NONE("none"),
    ;

    companion object {
        fun fromWire(s: String): InputKind? = entries.firstOrNull { it.wire == s }
    }
}

/** 기록 함수의 입구. 받는 것은 [SignalEvent]뿐이다. 구현은 어느 스레드에서 불러도 되고 예외를 던지지 않는다. */
fun interface SignalSink {
    fun record(event: SignalEvent)

    companion object {
        val NONE = SignalSink { }
    }
}
