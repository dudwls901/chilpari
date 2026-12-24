package kr.chilpari.board.signal

import kr.chilpari.board.poller.PollerClock

/**
 * 기록 파일들이 놓이는 곳(실제 구현: 앱 전용 폴더의 파일, 시험: 메모리).
 * 이름은 [SignalLog]가 짓고 이 포트는 시키는 대로만 한다. 실패하면 예외를 던져도 된다(기록기가 삼킨다).
 */
interface SegmentStorage {
    /** 있는 조각 이름들(순서 무관). */
    fun list(): List<String>

    fun sizeBytes(name: String): Long

    fun lastModifiedMs(name: String): Long

    /** 줄 하나(끝의 줄바꿈 포함)를 덧붙인다. 없으면 만든다. */
    fun append(name: String, line: String)

    fun readLines(name: String): List<String>

    fun delete(name: String)
}

/** 크기·나이 상한. 모두 넘으면 가장 오래된 조각부터 지운다. */
data class SignalLimits(
    val maxSegmentBytes: Long = 64 * 1024,
    val maxTotalBytes: Long = 512 * 1024,
    val maxAgeMs: Long = 7L * 24 * 60 * 60 * 1000,
) {
    init {
        require(maxSegmentBytes >= 512)
        require(maxTotalBytes >= maxSegmentBytes * 2) // 현재 조각 하나와 직전 조각은 남도록
        require(maxAgeMs > 0)
    }
}

/**
 * 회전하는 기록 파일(JSON Lines 조각들). 규칙은 모두 여기 있고 저장소는 포트 뒤에 있다.
 *
 * - 쓰기는 [SignalCodec]을 통과한 줄만 받는다(허용 목록 밖의 줄은 이 클래스까지 와도 거절한다).
 * - 현재 조각이 [SignalLimits.maxSegmentBytes]를 넘으면 새 조각으로 넘어간다. 조각 수는 합계 상한으로 정해진다.
 * - 합계가 [SignalLimits.maxTotalBytes]를 넘으면 가장 오래된 조각부터 지운다(현재 조각은 지우지 않는다).
 * - 마지막 쓴 때가 [SignalLimits.maxAgeMs]보다 오래된 조각은 지운다. 읽을 때도 그보다 오래된 줄은 내보내지 않는다.
 * - 조각 이름이 `signal-<숫자>.jsonl` 모양이 아닌 파일은 건드리지도 읽지도 않는다.
 */
class SignalLog(
    private val storage: SegmentStorage,
    private val clock: PollerClock,
    private val limits: SignalLimits = SignalLimits(),
) {
    private val lock = Any()

    /** 허용 목록을 통과한 한 줄을 덧붙인다. 거절하면 false(저장소는 건드리지 않는다). */
    fun append(line: String): Boolean = synchronized(lock) {
        if (line.contains('\n') || line.contains('\r') || SignalCodec.decode(line) == null) return false
        val bytes = line.length + 1L // 허용 목록 문자는 모두 한 바이트
        val names = segmentNames()
        var current = names.lastOrNull()
        if (current == null || storage.sizeBytes(current) + bytes > limits.maxSegmentBytes) {
            current = nameOf((current?.let { numberOf(it) } ?: 0) + 1)
        }
        storage.append(current, line + "\n")
        prune(current)
        true
    }

    /** 오래된 것부터, 나이 상한 안의 허용 목록 줄만. 조각 이름이 아닌 파일과 깨진 줄은 건너뛴다. */
    fun records(): List<SignalRecord> = synchronized(lock) {
        val oldest = clock.nowMs() - limits.maxAgeMs
        val out = ArrayList<SignalRecord>()
        for (name in segmentNames()) {
            val lines = try {
                storage.readLines(name)
            } catch (e: Exception) {
                continue // 읽을 수 없는 조각은 건너뛴다
            }
            for (line in lines) {
                val rec = SignalCodec.decode(line) ?: continue
                if (rec.tMs >= oldest) out.add(rec)
            }
        }
        out
    }

    /** 파일에 남은 조각의 수(시험·진단용). */
    fun segmentCount(): Int = synchronized(lock) { segmentNames().size }

    private fun prune(current: String) {
        val now = clock.nowMs()
        for (name in segmentNames()) {
            if (name != current && now - storage.lastModifiedMs(name) > limits.maxAgeMs) storage.delete(name)
        }
        val names = segmentNames()
        var total = names.sumOf { storage.sizeBytes(it) }
        for (name in names) {
            if (total <= limits.maxTotalBytes) break
            if (name == current) break
            total -= storage.sizeBytes(name)
            storage.delete(name)
        }
    }

    private fun segmentNames(): List<String> =
        storage.list().filter { NAME.matches(it) }.sortedBy { numberOf(it) }

    private fun numberOf(name: String): Int = name.removePrefix("signal-").removeSuffix(".jsonl").toInt()

    private fun nameOf(n: Int) = "signal-" + n.toString().padStart(6, '0') + ".jsonl"

    private companion object {
        val NAME = Regex("signal-[0-9]{6}\\.jsonl")
    }
}
