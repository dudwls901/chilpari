package kr.chilpari.board.voicecheck

/** 끈 뒤 시험의 판정. 네트워크가 정말 꺼져 있었는지는 사람이 확인한다(기록은 시작·끝의 연결 상태뿐). */
enum class OfflineVerdict(val wire: String) {
    /** 끈 상태([NetPhase.OFFLINE])로 읽은 줄이 없다. */
    NOT_TESTED("not_tested"),

    /** 끈 상태로 읽은 줄이 모두 OK. */
    OFFLINE_OK("offline_ok"),

    /** 끈 상태로 읽은 줄 중 OK가 아닌 것이 있다(이 음성은 네트워크가 필요하다는 뜻일 수 있다). */
    OFFLINE_FAIL("offline_fail"),
}

data class OfflineLine(
    val enginePackage: String,
    val voiceName: String,
    val caseId: String,
    val onlineOk: Boolean?,
    val verdict: OfflineVerdict,
)

object OfflineComparison {
    /** (엔진, 음성, 문장 번호)마다 켠 상태의 결과와 끈 상태의 판정. [NetPhase.MIXED] 줄은 어느 쪽에도 세지 않는다. */
    fun compare(rows: List<CheckRow>): List<OfflineLine> =
        rows.groupBy { Triple(it.enginePackage, it.voiceName, it.caseId) }.map { (k, group) ->
            val off = group.filter { it.phase == NetPhase.OFFLINE }
            val on = group.filter { it.phase == NetPhase.ONLINE }
            val verdict = when {
                off.isEmpty() -> OfflineVerdict.NOT_TESTED
                off.all { it.status == RowStatus.OK } -> OfflineVerdict.OFFLINE_OK
                else -> OfflineVerdict.OFFLINE_FAIL
            }
            OfflineLine(k.first, k.second, k.third, if (on.isEmpty()) null else on.all { it.status == RowStatus.OK }, verdict)
        }
}

/** 네트워크를 끈 뒤 같은 시험을 되풀이하라는 안내(spec-poc2 4-3). 읽는 문장이 없는 고정 글이다. */
object OfflineGuide {
    val lines: List<String> = listOf(
        "1. 네트워크가 켜진 채로 [읽기]를 한 번 실행한다(켠 상태 기준).",
        "2. 와이파이와 유선 네트워크를 끈다(보드 설정). 연결이 없음을 상태 표시줄로 직접 확인한다.",
        "3. 같은 엔진으로 [읽기]를 다시 실행한다. 표의 네트워크 칸이 offline인 줄만 끈 상태로 센다.",
        "4. 소리가 실제로 나는지, 발음이 또렷한지는 사람이 듣고 적는다(도구는 시작·끝만 잰다).",
        "5. 끈 상태에서 읽기가 실패(offline_fail)하는 음성은 네트워크가 필요한 것이니 쓰지 않는다.",
    )
}

/**
 * 결과를 복사용 마크다운으로 만든다. 허용 목록 필드만 있다: 엔진 패키지 이름, 음성 이름(영문 숫자 `._-`), 로캘, 참/거짓, 등급,
 * 문장 번호(`heavy-1` 같은 자리표시), 숫자, 상태 코드. 문장 글자와 이름은 이 함수에 들어올 길이 없다([CheckRow]에 문장이 없다).
 */
object VoiceCheckReport {
    fun render(inventory: VoiceInventory?, rows: List<CheckRow>): String {
        val sb = StringBuilder()
        sb.append("## 음성 점검 (U4)\n\n")
        if (inventory != null) {
            sb.append("### 엔진·음성\n\n")
            sb.append("| 엔진 패키지 | 기본 | 초기화 | 음성 수 | 한국어 음성 | 로캘 | 네트워크 필요 | 설치 | 품질 | 지연 | 읽기에 씀 |\n")
            sb.append("|---|---|---|---|---|---|---|---|---|---|---|\n")
            for (r in inventory.rows()) {
                val v = r.voice
                sb.append("| ").append(Sanitize.pkg(r.enginePackage))
                    .append(" | ").append(yn(r.isDefault))
                    .append(" | ").append(yn(r.initOk))
                    .append(" | ").append(r.totalVoices)
                    .append(" | ").append(if (v == null) "-" else Sanitize.token(v.name))
                    .append(" | ").append(if (v == null) "-" else locale(v))
                    .append(" | ").append(if (v == null) "-" else yn(v.networkRequired))
                    .append(" | ").append(if (v == null) "-" else yn(v.installed))
                    .append(" | ").append(v?.quality?.wire ?: "-")
                    .append(" | ").append(v?.latency?.wire ?: "-")
                    .append(" | ").append(yn(r.usable))
                    .append(" |\n")
            }
            sb.append('\n')
        }
        if (rows.isNotEmpty()) {
            sb.append("### 읽기 결과\n\n")
            sb.append("| 엔진 | 음성 | 문장 | 회차 | 상태 | 시작 지연(ms) | 길이(ms) | 네트워크 |\n")
            sb.append("|---|---|---|---|---|---|---|---|\n")
            for (r in rows) {
                sb.append("| ").append(Sanitize.pkg(r.enginePackage))
                    .append(" | ").append(Sanitize.token(r.voiceName))
                    .append(" | ").append(Sanitize.token(r.caseId))
                    .append(" | ").append(r.repeat)
                    .append(" | ").append(r.status.wire)
                    .append(" | ").append(r.latencyMs?.toString() ?: "-")
                    .append(" | ").append(r.durationMs?.toString() ?: "-")
                    .append(" | ").append(r.phase.wire)
                    .append(" |\n")
            }
            sb.append("\n### 네트워크를 끈 뒤 비교\n\n")
            sb.append("| 엔진 | 음성 | 문장 | 켠 상태 | 끈 상태 판정 |\n|---|---|---|---|---|\n")
            for (l in OfflineComparison.compare(rows)) {
                sb.append("| ").append(Sanitize.pkg(l.enginePackage))
                    .append(" | ").append(Sanitize.token(l.voiceName))
                    .append(" | ").append(Sanitize.token(l.caseId))
                    .append(" | ").append(l.onlineOk?.let { if (it) "ok" else "fail" } ?: "-")
                    .append(" | ").append(l.verdict.wire)
                    .append(" |\n")
            }
            sb.append("\n끈 상태는 시작·끝의 연결 상태로만 표시한다. 네트워크가 꺼져 있었는지와 소리·발음은 사람이 확인해 적는다.\n")
        }
        return sb.toString()
    }

    private fun yn(b: Boolean) = if (b) "Y" else "N"

    private fun locale(v: VoiceDetail): String {
        val lang = v.language.lowercase().takeIf { it.matches(Regex("[a-z]{2,3}")) } ?: "?"
        val c = v.country.uppercase().takeIf { it.matches(Regex("[A-Z]{2}")) }
        return if (c == null) lang else "$lang-$c"
    }
}
