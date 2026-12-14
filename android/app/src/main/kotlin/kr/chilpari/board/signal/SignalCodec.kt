package kr.chilpari.board.signal

/** 파일 한 줄에 해당하는 기록: 기기 시각(UTC ms)과 사건. */
data class SignalRecord(val tMs: Long, val event: SignalEvent)

/**
 * 사건 <-> JSON Lines 한 줄. 이 코덱이 **쓰기와 읽기 양쪽의 허용 목록**이다.
 *
 * - 쓰기: 사건 종류마다 정해진 키만 쓴다. 값은 숫자(범위 제한), 검증된 값 타입, 닫힌 열거형뿐이다.
 * - 읽기([decode]): 알려진 종류가 아니거나, 키가 하나라도 더 있거나 모자라거나, 값이 검증을 통과하지 못하면 줄 전체를 버린다.
 *   그래서 파일에 누군가 다른 글을 끼워 넣어도 요약·내보내기에는 오르지 못한다.
 * - 한 줄은 [MAX_LINE_CHARS]를 넘지 않는다.
 */
object SignalCodec {
    const val MAX_LINE_CHARS = 200
    private const val MAX_MS = 24L * 60 * 60 * 1000 // 지연·시간차 값의 상한(하루)

    fun encode(tMs: Long, e: SignalEvent): String {
        val sb = StringBuilder(96)
        sb.append("{\"t\":").append(tMs.coerceAtLeast(0L)).append(",\"e\":\"").append(e.kind.wire).append('"')
        fun num(key: String, v: Long) = sb.append(",\"").append(key).append("\":").append(v.coerceIn(0L, MAX_MS))
        fun str(key: String, v: String) = sb.append(",\"").append(key).append("\":\"").append(v).append('"')
        when (e) {
            SignalEvent.ServiceStart, SignalEvent.ServiceStop, SignalEvent.BootReceived, SignalEvent.DisplayAttached,
            SignalEvent.DisplayClosed, SignalEvent.ScreenOn, SignalEvent.ScreenOff, SignalEvent.NetAvailable,
            SignalEvent.NetLost, SignalEvent.ConditionCleared,
            -> Unit
            is SignalEvent.PollOk -> num("ms", e.durationMs)
            is SignalEvent.PollFail -> {
                str("err", e.error.wire)
                num("ms", e.durationMs)
            }
            is SignalEvent.CallReceived -> str("call", e.call.value)
            is SignalEvent.ReportSent -> {
                str("stage", e.stage.wire)
                str("res", e.result.wire)
            }
            is SignalEvent.TtsStart -> {
                str("call", e.call.value)
                num("ms", e.latencyMs)
            }
            is SignalEvent.TtsDone -> str("call", e.call.value)
            is SignalEvent.TtsError -> str("call", e.call.value)
            is SignalEvent.ForegroundPkgChanged -> str("pkg", e.pkg.value)
            is SignalEvent.InputSourceChanged -> {
                str("lvl", e.level.wire)
                str("src", e.source.wire)
            }
            is SignalEvent.ClockSkew -> sb.append(",\"skew\":").append(e.deviceMinusServerMs.coerceIn(-MAX_MS, MAX_MS))
            is SignalEvent.ConditionSet -> sb.append(",\"cond\":").append(e.number)
        }
        return sb.append('}').toString()
    }

    private val NUMBER = Regex("-?[0-9]{1,15}")
    private val TEXT = Regex("\"[A-Za-z0-9_.]{0,80}\"")
    private val KEY = Regex("\"[a-z]{1,8}\"")

    /** 엄격하게 읽는다. 허용 목록에 맞지 않으면 null. */
    fun decode(line: String): SignalRecord? {
        if (line.length > MAX_LINE_CHARS || line.length < 2 || line[0] != '{' || line[line.length - 1] != '}') return null
        val fields = LinkedHashMap<String, String>()
        for (part in line.substring(1, line.length - 1).split(',')) {
            val colon = part.indexOf(':')
            if (colon <= 0) return null
            val key = part.substring(0, colon)
            val value = part.substring(colon + 1)
            if (!KEY.matches(key) || !(NUMBER.matches(value) || TEXT.matches(value))) return null
            if (fields.put(key.substring(1, key.length - 1), value) != null) return null // 중복 키
        }
        val t = number(fields.remove("t") ?: return null) ?: return null
        if (t < 0) return null
        val kind = SignalKind.fromWire(text(fields.remove("e") ?: return null) ?: return null) ?: return null
        val event = build(kind, fields) ?: return null
        if (fields.isNotEmpty()) return null // 쓰지 않은 키가 남았다 = 허용 목록 밖의 키
        return SignalRecord(t, event)
    }

    private fun number(v: String): Long? = if (NUMBER.matches(v)) v.toLongOrNull() else null

    private fun text(v: String): String? = if (TEXT.matches(v)) v.substring(1, v.length - 1) else null

    private fun ms(f: MutableMap<String, String>, key: String): Long? {
        val raw = f.remove(key) ?: return null
        return number(raw)?.takeIf { it in 0..MAX_MS }
    }

    private fun str(f: MutableMap<String, String>, key: String): String? {
        val raw = f.remove(key) ?: return null
        return text(raw)
    }

    private fun build(kind: SignalKind, f: MutableMap<String, String>): SignalEvent? = when (kind) {
        SignalKind.SERVICE_START -> SignalEvent.ServiceStart
        SignalKind.SERVICE_STOP -> SignalEvent.ServiceStop
        SignalKind.BOOT_RECEIVED -> SignalEvent.BootReceived
        SignalKind.DISPLAY_ATTACHED -> SignalEvent.DisplayAttached
        SignalKind.DISPLAY_CLOSED -> SignalEvent.DisplayClosed
        SignalKind.SCREEN_ON -> SignalEvent.ScreenOn
        SignalKind.SCREEN_OFF -> SignalEvent.ScreenOff
        SignalKind.NET_AVAILABLE -> SignalEvent.NetAvailable
        SignalKind.NET_LOST -> SignalEvent.NetLost
        SignalKind.CONDITION_CLEAR -> SignalEvent.ConditionCleared
        SignalKind.POLL_OK -> ms(f, "ms")?.let { SignalEvent.PollOk(it) }
        SignalKind.POLL_FAIL -> {
            val err = str(f, "err")?.let { ErrorCode.fromWire(it) }
            val d = ms(f, "ms")
            if (err != null && d != null) SignalEvent.PollFail(err, d) else null
        }
        SignalKind.CALL_RECEIVED -> str(f, "call")?.let { CallIdPrefix.fromPrefix(it) }?.let { SignalEvent.CallReceived(it) }
        SignalKind.REPORT_SENT -> {
            val stage = str(f, "stage")?.let { ReportStage.fromWire(it) }
            val res = str(f, "res")?.let { ReportResult.fromWire(it) }
            if (stage != null && res != null) SignalEvent.ReportSent(stage, res) else null
        }
        SignalKind.TTS_START -> {
            val c = str(f, "call")?.let { CallIdPrefix.fromPrefix(it) }
            val d = ms(f, "ms")
            if (c != null && d != null) SignalEvent.TtsStart(c, d) else null
        }
        SignalKind.TTS_DONE -> str(f, "call")?.let { CallIdPrefix.fromPrefix(it) }?.let { SignalEvent.TtsDone(it) }
        SignalKind.TTS_ERROR -> str(f, "call")?.let { CallIdPrefix.fromPrefix(it) }?.let { SignalEvent.TtsError(it) }
        SignalKind.FOREGROUND_PKG_CHANGED -> str(f, "pkg")?.let { PackageName.of(it) }?.let { SignalEvent.ForegroundPkgChanged(it) }
        SignalKind.INPUT_SOURCE_CHANGED -> {
            val l = str(f, "lvl")?.let { InputLevel.fromWire(it) }
            val s = str(f, "src")?.let { InputKind.fromWire(it) }
            if (l != null && s != null) SignalEvent.InputSourceChanged(l, s) else null
        }
        SignalKind.CLOCK_SKEW -> number(f.remove("skew") ?: "")?.takeIf { it in -MAX_MS..MAX_MS }?.let { SignalEvent.ClockSkew(it) }
        SignalKind.CONDITION_SET -> number(f.remove("cond") ?: "")?.takeIf { it in 1L..5L }?.let { SignalEvent.ConditionSet.of(it.toInt()) }
    }
}
