package kr.chilpari.board.experiment

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kr.chilpari.board.signal.ReportStage
import kr.chilpari.board.signal.SignalEvent
import kr.chilpari.board.signal.SignalRecord

/**
 * 5개 조건 실험의 결과 표(마크다운)를 만든다(spec-poc2 4-2, #72).
 *
 * - 입력은 [SignalRecord](허용 목록을 통과한 기록)와 [BoardAlias]뿐이다. 이름·문장·토큰·주소가 들어올 길이 없고,
 *   호출은 앞 8자로만 나온다.
 * - 자동 칸(수신, 화면 부착, 음성 시작/끝, 보고, 조건별 사실)은 기록에서 계산한다. 기록에 없으면 '-'.
 * - 사람만 아는 칸(소리 들림, 화면에 보임, 교사 화면 칩 등)은 항상 **빈칸**으로 둔다. 앱은 그것을 모른다.
 * - 조건마다 3회분 줄을 둔다. 기록된 호출이 3건보다 적으면 빈 줄로 채우고, 많으면 전부 보여 준다.
 * - 시각은 기기 시계의 UTC. '+ms'는 같은 호출의 수신 시각부터의 경과다. 호출을 보낸 시각은 보드가 모르므로
 *   '수신까지 걸린 시간'은 이 표에 없다(서버 쪽 시각과 맞춰야 하는 값이라 사람이 호출 칩과 비교한다).
 * - 조건이 지정되지 않은 구간의 기록은 표에 넣지 않는다.
 *
 * 기록이 하나도 없으면 같은 형식의 빈 표(템플릿, `docs/poc2-results.md`)가 된다.
 */
object ResultTable {
    const val MIN_TRIALS = 3
    private const val MAX_ROWS = 12
    private val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss.SSS").withZone(ZoneOffset.UTC)

    /** 사람이 적는 칸의 제목(조건 공통). */
    private val HUMAN_COMMON = listOf("소리 들림", "화면에 보임", "교사 화면 칩")

    fun render(alias: BoardAlias?, records: List<SignalRecord>): String {
        val sorted = records.sortedBy { it.tMs }
        val segments = segments(sorted)
        val sb = StringBuilder()
        sb.append("# 칠팔이 U4 5개 조건 실험 결과\n\n")
        sb.append("- 기기: ").append(alias?.value ?: "(A11 보드, A13 보드처럼 별칭만 적는다)").append('\n')
        sb.append("- 호출은 모두 가명 학생에게 보낸 시험 호출이다. 조건마다 3회씩.\n")
        sb.append("- 시각은 기기 시계의 UTC이고, '+ms'는 같은 호출의 수신 시각부터의 경과다.\n")
        sb.append("- 칸의 '-'는 기록에 그 사건이 없다는 뜻이다(일어나지 않았거나 못 읽은 것이고 '실패'라는 단정이 아니다). 빈칸은 사람이 직접 적는다.\n")
        val unassigned = sorted.count { r -> segments.none { s -> r in s.records } && !isMarker(r.event) }
        if (unassigned > 0) sb.append("- 조건이 정해지지 않은 구간의 기록 ").append(unassigned).append("건은 표에 넣지 않았다.\n")
        for (c in Condition.entries) {
            sb.append("\n## 조건 ").append(c.number).append(". ").append(c.title).append("\n\n")
            sb.append("하는 일:\n")
            c.steps.forEachIndexed { i, s -> sb.append(i + 1).append(". ").append(s).append('\n') }
            sb.append('\n')
            condition(sb, c, segments.filter { it.number == c.number })
        }
        return sb.toString()
    }

    /** 기록 없이 만든 빈 표. `docs/poc2-results.md`는 이 출력과 같아야 한다(시험이 확인). */
    fun template(): String = render(null, emptyList())

    // ---- 구간 나누기 ----

    private class Segment(val number: Int, val records: List<SignalRecord>)

    private fun isMarker(e: SignalEvent) = e is SignalEvent.ConditionSet || e is SignalEvent.ConditionCleared

    private fun segments(sorted: List<SignalRecord>): List<Segment> {
        val out = ArrayList<Segment>()
        var number: Int? = null
        var cur = ArrayList<SignalRecord>()
        fun close() {
            number?.let { out.add(Segment(it, cur)) }
            number = null
            cur = ArrayList()
        }
        for (r in sorted) {
            when (val e = r.event) {
                is SignalEvent.ConditionSet -> {
                    close()
                    number = e.number
                }
                SignalEvent.ConditionCleared -> close()
                else -> if (number != null) cur.add(r)
            }
        }
        close()
        return out
    }

    // ---- 조건별 표 ----

    private class Call(val rec: SignalRecord, val id: String, val window: List<SignalRecord>, val all: List<SignalRecord>)

    private fun condition(sb: StringBuilder, c: Condition, segs: List<Segment>) {
        val all = segs.flatMap { it.records }.sortedBy { it.tMs }
        // 이 조건을 한 번도 시작하지 않았으면 조건 전용 표도 빈칸(안 한 것과 못 읽은 것('-')을 구분한다)
        if (c == Condition.AFTER_REBOOT) rebootBlock(sb, all, ran = segs.isNotEmpty())
        if (c == Condition.NETWORK_RECOVERY) outageBlock(sb, all, ran = segs.isNotEmpty())

        val calls = ArrayList<Call>()
        for (s in segs) {
            val received = s.records.filter { it.event is SignalEvent.CallReceived }
            received.forEachIndexed { i, r ->
                val nextAt = received.getOrNull(i + 1)?.tMs ?: Long.MAX_VALUE
                val window = s.records.filter { it.tMs >= r.tMs && it.tMs < nextAt }
                calls.add(Call(r, (r.event as SignalEvent.CallReceived).call.value, window, s.records))
            }
        }
        val extra = extraColumns(c)
        val head = listOf("회차", "호출(앞 8자)", "수신", "수신→화면 부착", "수신→음성 시작(합성 지연)", "음성 끝/오류", "보고 RECEIVED", "보고 DISPLAYED") +
            extra.map { it.first } + humanColumns(c)
        sb.append("| ").append(head.joinToString(" | ")).append(" |\n")
        sb.append("|").append("---|".repeat(head.size)).append('\n')
        val shown = calls.take(MAX_ROWS)
        val rows = maxOf(MIN_TRIALS, shown.size)
        for (i in 0 until rows) {
            val call = shown.getOrNull(i)
            val cells = ArrayList<String>()
            cells.add((i + 1).toString())
            if (call == null) {
                repeat(head.size - 1 - humanColumns(c).size) { cells.add("") }
            } else {
                cells.addAll(autoCells(call))
                cells.addAll(extra.map { it.second(call) })
            }
            repeat(humanColumns(c).size) { cells.add("") }
            sb.append("| ").append(cells.joinToString(" | ")).append(" |\n")
        }
        if (calls.size > shown.size) sb.append("\n(호출 ").append(calls.size - shown.size).append("건은 줄 수 제한으로 생략)\n")
    }

    private fun humanColumns(c: Condition): List<String> = when (c) {
        Condition.OTHER_APP -> listOf("오버레이 권한(있음/없음)") + HUMAN_COMMON
        else -> HUMAN_COMMON
    }

    private fun autoCells(call: Call): List<String> {
        val at = call.rec.tMs
        val w = call.window
        val attached = w.firstOrNull { it.event is SignalEvent.DisplayAttached }
        val report = { stage: ReportStage ->
            w.firstOrNull { (it.event as? SignalEvent.ReportSent)?.stage == stage }?.let { x ->
                "${(x.event as SignalEvent.ReportSent).result.wire} +${x.tMs - at}ms"
            } ?: "-"
        }
        val ttsStart = call.all.firstOrNull { (it.event as? SignalEvent.TtsStart)?.call?.value == call.id }
        val ttsEnd = call.all.firstOrNull {
            (it.event as? SignalEvent.TtsDone)?.call?.value == call.id || (it.event as? SignalEvent.TtsError)?.call?.value == call.id
        }
        return listOf(
            call.id,
            time(at),
            attached?.let { "+${it.tMs - at}ms" } ?: "-",
            ttsStart?.let { "+${it.tMs - at}ms (${(it.event as SignalEvent.TtsStart).latencyMs}ms)" } ?: "-",
            ttsEnd?.let { (if (it.event is SignalEvent.TtsError) "오류 " else "끝 ") + "+${it.tMs - at}ms" } ?: "-",
            report(ReportStage.RECEIVED),
            report(ReportStage.DISPLAYED),
        )
    }

    /** 조건별로 더 붙는 자동 칸(제목, 값 계산). */
    private fun extraColumns(c: Condition): List<Pair<String, (Call) -> String>> = when (c) {
        Condition.OTHER_APP -> listOf(
            "앞 앱(수신 직전)" to { call ->
                call.all.lastOrNull { it.tMs <= call.rec.tMs && it.event is SignalEvent.ForegroundPkgChanged }
                    ?.let { (it.event as SignalEvent.ForegroundPkgChanged).pkg.value } ?: "-"
            },
        )
        Condition.HDMI_INPUT -> listOf(
            "입력 신호(수신 직전)" to { call ->
                call.all.lastOrNull { it.tMs <= call.rec.tMs && it.event is SignalEvent.InputSourceChanged }
                    ?.let { val e = it.event as SignalEvent.InputSourceChanged; "${e.level.wire}/${e.source.wire}" } ?: "-"
            },
        )
        Condition.AFTER_REBOOT -> listOf(
            "부팅→수신" to { call ->
                call.all.lastOrNull { it.tMs <= call.rec.tMs && it.event is SignalEvent.BootReceived }
                    ?.let { "+${call.rec.tMs - it.tMs}ms" } ?: "-"
            },
        )
        Condition.NETWORK_RECOVERY -> listOf(
            "복구→수신" to { call ->
                val outage = outages(call.all).lastOrNull { it.availableAt != null && it.availableAt <= call.rec.tMs }
                outage?.let { "+${call.rec.tMs - it.availableAt!!}ms" } ?: "-"
            },
        )
        else -> emptyList()
    }

    // ---- 조건 4: 부팅 ----

    private fun rebootBlock(sb: StringBuilder, g: List<SignalRecord>, ran: Boolean) {
        if (!ran) {
            sb.append("| 부팅 수신 | 서비스 자동 시작 | 부팅→첫 폴링 성공 |\n|---|---|---|\n|  |  |  |\n\n")
            return
        }
        val boot = g.firstOrNull { it.event is SignalEvent.BootReceived }
        val service = boot?.let { b -> g.firstOrNull { it.tMs >= b.tMs && it.event is SignalEvent.ServiceStart } }
        val poll = boot?.let { b -> g.firstOrNull { it.tMs >= b.tMs && it.event is SignalEvent.PollOk } }
        sb.append("| 부팅 수신 | 서비스 자동 시작 | 부팅→첫 폴링 성공 |\n|---|---|---|\n")
        sb.append("| ").append(boot?.let { time(it.tMs) } ?: "-").append(" | ")
            .append(if (boot == null) "-" else service?.let { "예 +${it.tMs - boot.tMs}ms" } ?: "기록 없음").append(" | ")
            .append(if (boot == null) "-" else poll?.let { "+${it.tMs - boot.tMs}ms" } ?: "-").append(" |\n\n")
    }

    // ---- 조건 5: 끊김과 복구 ----

    private class Outage(val lostAt: Long, val availableAt: Long?)

    private fun outages(g: List<SignalRecord>): List<Outage> {
        val out = ArrayList<Outage>()
        var lost: Long? = null
        for (r in g) {
            when (r.event) {
                SignalEvent.NetLost -> if (lost == null) lost = r.tMs
                SignalEvent.NetAvailable -> lost?.let {
                    out.add(Outage(it, r.tMs))
                    lost = null
                }
                else -> {}
            }
        }
        lost?.let { out.add(Outage(it, null)) }
        return out
    }

    private fun outageBlock(sb: StringBuilder, g: List<SignalRecord>, ran: Boolean) {
        sb.append("| 끊김 | 복구 | 끊긴 시간 | 복구→첫 폴링 성공 | 복구→첫 호출 수신 |\n|---|---|---|---|---|\n")
        if (!ran) {
            sb.append("|  |  |  |  |  |\n\n")
            return
        }
        val list = outages(g)
        if (list.isEmpty()) sb.append("| - | - | - | - | - |\n")
        for (o in list) {
            val back = o.availableAt
            val poll = back?.let { b -> g.firstOrNull { it.tMs >= b && it.event is SignalEvent.PollOk } }
            val call = back?.let { b -> g.firstOrNull { it.tMs >= b && it.event is SignalEvent.CallReceived } }
            sb.append("| ").append(time(o.lostAt)).append(" | ").append(back?.let { time(it) } ?: "-").append(" | ")
                .append(back?.let { "${it - o.lostAt}ms" } ?: "-").append(" | ")
                .append(poll?.let { "+${it.tMs - back!!}ms" } ?: "-").append(" | ")
                .append(call?.let { "+${it.tMs - back!!}ms" } ?: "-").append(" |\n")
        }
        sb.append('\n')
    }

    private fun time(ms: Long): String = TIME.format(Instant.ofEpochMilli(ms))
}
