package kr.chilpari.board.signal

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * 기록을 사람이 붙여 넣을 요약(조건별 표 재료)으로 만든다. 입력은 [SignalRecord]뿐이라 이름·장소·메시지·토큰이
 * 들어올 길이 없고, 호출은 앞 8자로만 나온다. 서버로 보내지 않는다(클립보드 복사 또는 파일).
 *
 * 조건 구분: `condition_set` 사건이 새 구간을 연다(그 앞은 '조건 미지정').
 * 시각은 기기 시계의 UTC이고, 표의 '+ms'는 같은 호출의 `call_received`로부터의 경과다.
 * 결과 칸이 '-'면 그 사건이 기록에 없다는 뜻이다(안 일어났거나 못 읽었다는 뜻이지 '실패'라는 단정이 아니다).
 */
object SignalSummary {
    const val MAX_CHARS = 8_000
    private const val MAX_CALL_ROWS = 20
    private const val MAX_LIST_ITEMS = 12
    private val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss.SSS").withZone(ZoneOffset.UTC)

    fun render(records: List<SignalRecord>): String {
        val sb = StringBuilder()
        sb.append("# 칠팔이 신호 기록 요약\n\n")
        if (records.isEmpty()) {
            sb.append("기록이 없다.\n")
            return sb.toString()
        }
        val sorted = records.sortedBy { it.tMs }
        sb.append("- 기록 ").append(sorted.size).append("건, ").append(date(sorted.first().tMs)).append(" ~ ").append(date(sorted.last().tMs)).append(" (기기 시계, UTC)\n")
        val skew = sorted.map { it.event }.filterIsInstance<SignalEvent.ClockSkew>().lastOrNull()
        sb.append("- 기기 시계 - 서버 시계: ").append(skew?.let { "${it.deviceMinusServerMs}ms (마지막 기록)" } ?: "기록 없음").append('\n')
        for ((cond, group) in sections(sorted)) {
            sb.append("\n## ").append(cond?.let { "조건 $it" } ?: "조건 미지정").append("\n\n")
            section(sb, group)
        }
        return if (sb.length <= MAX_CHARS) sb.toString() else sb.substring(0, MAX_CHARS - 20).trimEnd() + "\n...(잘림)\n"
    }

    private fun sections(sorted: List<SignalRecord>): List<Pair<Int?, List<SignalRecord>>> {
        val out = ArrayList<Pair<Int?, MutableList<SignalRecord>>>()
        var current: Pair<Int?, MutableList<SignalRecord>>? = null
        for (r in sorted) {
            val e = r.event
            if (e is SignalEvent.ConditionCleared) {
                current = null // 조건 구간의 끝. 그 뒤 기록은 '조건 미지정' 구간으로
                continue
            }
            if (e is SignalEvent.ConditionSet) {
                current = e.number to mutableListOf()
                out.add(current)
                continue
            }
            if (current == null) {
                current = null to mutableListOf()
                out.add(current)
            }
            current.second.add(r)
        }
        return out
    }

    private fun section(sb: StringBuilder, g: List<SignalRecord>) {
        val ev = g.map { it.event }
        val polls = ev.filterIsInstance<SignalEvent.PollOk>().map { it.durationMs }.sorted()
        val fails = ev.filterIsInstance<SignalEvent.PollFail>()
        sb.append("| 항목 | 값 |\n|---|---|\n")
        sb.append("| 서비스 시작/멈춤 | ").append(count(ev, SignalKind.SERVICE_START)).append(" / ").append(count(ev, SignalKind.SERVICE_STOP)).append(" |\n")
        val boot = g.firstOrNull { it.event is SignalEvent.BootReceived }
        val firstPoll = boot?.let { b -> g.firstOrNull { it.tMs >= b.tMs && it.event is SignalEvent.PollOk } }
        sb.append("| 부팅 수신 | ").append(boot?.let { time(it.tMs) } ?: "-").append(" |\n")
        sb.append("| 부팅 ~ 첫 폴링 성공 | ").append(if (boot != null && firstPoll != null) "${firstPoll.tMs - boot.tMs}ms" else "-").append(" |\n")
        sb.append("| 폴링 성공/실패 | ").append(polls.size).append(" / ").append(fails.size).append(" |\n")
        sb.append("| 폴링 걸린 시간(성공) 중앙/최대 | ").append(if (polls.isEmpty()) "-" else "${polls[polls.size / 2]}ms / ${polls.last()}ms").append(" |\n")
        val errs = fails.groupingBy { it.error.wire }.eachCount().entries.sortedBy { it.key }
        sb.append("| 실패 오류 코드 | ").append(if (errs.isEmpty()) "-" else errs.joinToString(", ") { "${it.key} ${it.value}" }).append(" |\n")
        sb.append("| 화면 켜짐/꺼짐 | ").append(count(ev, SignalKind.SCREEN_ON)).append(" / ").append(count(ev, SignalKind.SCREEN_OFF)).append(" |\n")
        sb.append("| 네트워크 연결/끊김 | ").append(count(ev, SignalKind.NET_AVAILABLE)).append(" / ").append(count(ev, SignalKind.NET_LOST)).append(" |\n")
        sb.append("| 호출 화면 부착/닫힘 | ").append(count(ev, SignalKind.DISPLAY_ATTACHED)).append(" / ").append(count(ev, SignalKind.DISPLAY_CLOSED)).append(" |\n")

        timeline(sb, "네트워크", g.filter { it.event is SignalEvent.NetAvailable || it.event is SignalEvent.NetLost }) {
            if (it is SignalEvent.NetAvailable) "연결" else "끊김"
        }
        timeline(sb, "화면", g.filter { it.event is SignalEvent.ScreenOn || it.event is SignalEvent.ScreenOff }) {
            if (it is SignalEvent.ScreenOn) "켜짐" else "꺼짐"
        }
        val fg = g.filter { it.event is SignalEvent.ForegroundPkgChanged }
        if (fg.isEmpty()) {
            sb.append("\n앞 앱: 기록 없음(사용 통계 접근 권한이 없으면 이 사건만 빠진다)\n")
        } else {
            timeline(sb, "앞 앱", fg) { (it as SignalEvent.ForegroundPkgChanged).pkg.value }
        }
        timeline(sb, "입력 소스", g.filter { it.event is SignalEvent.InputSourceChanged }) {
            val e = it as SignalEvent.InputSourceChanged
            "${e.level.wire}/${e.source.wire}"
        }
        calls(sb, g)
    }

    private fun calls(sb: StringBuilder, g: List<SignalRecord>) {
        val received = g.filter { it.event is SignalEvent.CallReceived }
        if (received.isEmpty()) return
        sb.append("\n| 호출(앞 8자) | 수신 | 부착 | RECEIVED 보고 | DISPLAYED 보고 | 음성 시작(지연) | 음성 끝/오류 |\n|---|---|---|---|---|---|---|\n")
        val shown = received.takeLast(MAX_CALL_ROWS)
        if (received.size > shown.size) sb.append("| (앞의 ").append(received.size - shown.size).append("건 생략) | | | | | | |\n")
        for (r in shown) {
            val call = (r.event as SignalEvent.CallReceived).call
            val nextAt = received.getOrNull(received.indexOf(r) + 1)?.tMs ?: Long.MAX_VALUE
            val window = g.filter { it.tMs >= r.tMs && it.tMs < nextAt }
            // 부착·보고는 호출 ID가 없는 사건이라 '이 호출의 다음 호출 전까지' 구간에서 찾는다(호출이 겹치면 어긋날 수 있다).
            val attached = window.firstOrNull { it.event is SignalEvent.DisplayAttached }
            val report = { stage: ReportStage ->
                window.firstOrNull { (it.event as? SignalEvent.ReportSent)?.stage == stage }?.let { x ->
                    "${(x.event as SignalEvent.ReportSent).result.wire} +${x.tMs - r.tMs}ms"
                } ?: "-"
            }
            val ttsStart = g.firstOrNull { (it.event as? SignalEvent.TtsStart)?.call == call }
            val ttsEnd = g.firstOrNull { (it.event as? SignalEvent.TtsDone)?.call == call || (it.event as? SignalEvent.TtsError)?.call == call }
            sb.append("| ").append(call.value).append(" | ").append(time(r.tMs)).append(" | ")
                .append(attached?.let { "+${it.tMs - r.tMs}ms" } ?: "-").append(" | ")
                .append(report(ReportStage.RECEIVED)).append(" | ").append(report(ReportStage.DISPLAYED)).append(" | ")
                .append(ttsStart?.let { "+${it.tMs - r.tMs}ms (${(it.event as SignalEvent.TtsStart).latencyMs}ms)" } ?: "-").append(" | ")
                .append(ttsEnd?.let { (if (it.event is SignalEvent.TtsError) "오류 " else "끝 ") + "+${it.tMs - r.tMs}ms" } ?: "-").append(" |\n")
        }
    }

    private fun timeline(sb: StringBuilder, title: String, rows: List<SignalRecord>, label: (SignalEvent) -> String) {
        if (rows.isEmpty()) return
        val shown = rows.takeLast(MAX_LIST_ITEMS)
        sb.append("\n").append(title).append(": ").append(shown.joinToString(", ") { "${time(it.tMs)} ${label(it.event)}" })
        if (rows.size > shown.size) sb.append(" (앞의 ").append(rows.size - shown.size).append("건 생략)")
        sb.append('\n')
    }

    private fun count(ev: List<SignalEvent>, kind: SignalKind) = ev.count { it.kind == kind }

    private fun time(ms: Long): String = TIME.format(Instant.ofEpochMilli(ms))

    private fun date(ms: Long): String = Instant.ofEpochMilli(ms).toString()
}
