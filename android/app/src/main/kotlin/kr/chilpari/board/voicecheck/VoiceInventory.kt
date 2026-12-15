package kr.chilpari.board.voicecheck

import kr.chilpari.board.speech.Cancelable
import kr.chilpari.board.speech.Scheduler
import kr.chilpari.board.speech.VoiceInfo
import kr.chilpari.board.speech.VoiceSelector
import kr.chilpari.board.signal.PackageName

/** `Voice.getQuality()`·`getLatency()`의 등급(100~500). 그 밖의 값은 [UNKNOWN]. */
enum class Grade(val wire: String) {
    VERY_LOW("very_low"),
    LOW("low"),
    NORMAL("normal"),
    HIGH("high"),
    VERY_HIGH("very_high"),
    UNKNOWN("unknown"),
    ;

    companion object {
        fun fromAndroid(v: Int): Grade = when (v) {
            100 -> VERY_LOW
            200 -> LOW
            300 -> NORMAL
            400 -> HIGH
            500 -> VERY_HIGH
            else -> UNKNOWN
        }
    }
}

/** 엔진이 알려 준 음성 한 개(점검용 자세한 값). */
data class VoiceDetail(
    val name: String,
    val language: String,
    val country: String,
    val networkRequired: Boolean,
    val installed: Boolean,
    val quality: Grade,
    val latency: Grade,
) {
    fun toInfo() = VoiceInfo(name, language, country, networkRequired, installed)
}

/** 엔진 하나의 조회 결과. [initOk]가 거짓이면 엔진이 켜지지 않았거나 시간 안에 답하지 않은 것이다. */
data class EngineSnapshot(val pkg: String, val initOk: Boolean, val voices: List<VoiceDetail>)

/** 엔진 조회 포트. 실제 구현은 `AndroidVoiceCheck.kt`. */
interface EnginesProbe {
    fun defaultEngine(): String?

    fun enginePackages(): List<String>

    /** [pkg] 엔진을 켜서 음성 목록을 읽고 [done]을 부른다(한 번만 불러도 되고, 여러 번 불러도 처음 것만 쓴다). */
    fun probe(pkg: String, done: (EngineSnapshot) -> Unit)
}

/** 표의 한 줄. 모든 글은 허용된 모양만 가진다([Sanitize]). */
data class InventoryRow(
    val enginePackage: String,
    val isDefault: Boolean,
    val initOk: Boolean,
    val totalVoices: Int,
    /** 한국어 음성이 없는 엔진은 null. */
    val voice: VoiceDetail?,
    val usable: Boolean,
)

/** 엔진·음성 목록을 가공한 것. 표 형식은 [VoiceCheckReport]. */
class VoiceInventory(val defaultEngine: String?, val engines: List<EngineSnapshot>) {
    /** 엔진마다 한국어 음성 한 줄씩, 한국어 음성이 없으면 빈 줄 하나. */
    fun rows(): List<InventoryRow> = engines.flatMap { e ->
        val isDefault = e.pkg == defaultEngine
        val ko = e.voices.filter { it.language.equals("ko", ignoreCase = true) }
        val picked = VoiceSelector.pick(e.voices.map { it.toInfo() })
        if (ko.isEmpty()) {
            listOf(InventoryRow(e.pkg, isDefault, e.initOk, e.voices.size, null, false))
        } else {
            ko.map { v -> InventoryRow(e.pkg, isDefault, e.initOk, e.voices.size, v, picked != null && picked.name == v.name) }
        }
    }

    /** 이 엔진에서 읽을 음성(한국어·기기 안·설치됨). 없으면 null. */
    fun usableVoice(pkg: String): VoiceDetail? {
        val e = engines.firstOrNull { it.pkg == pkg } ?: return null
        val picked = VoiceSelector.pick(e.voices.map { it.toInfo() }) ?: return null
        return e.voices.firstOrNull { it.name == picked.name }
    }
}

/**
 * 엔진을 하나씩 차례로 조회한다. 엔진이 [timeoutMs] 안에 답하지 않으면 초기화 실패로 기록하고 다음으로 넘어간다
 * (엔진 하나가 멎어도 점검이 멈추지 않는다).
 */
class InventoryLoader(
    private val probe: EnginesProbe,
    private val scheduler: Scheduler,
    private val timeoutMs: Long = 8_000,
) {
    fun load(done: (VoiceInventory) -> Unit) {
        val default = probe.defaultEngine()
        val queue = ArrayDeque(probe.enginePackages().distinct())
        val results = ArrayList<EngineSnapshot>()
        fun next() {
            val pkg = queue.removeFirstOrNull()
            if (pkg == null) {
                done(VoiceInventory(default, results))
                return
            }
            var answered = false
            var timer: Cancelable? = null
            fun finish(s: EngineSnapshot) {
                if (answered) return
                answered = true
                timer?.cancel()
                results.add(s)
                next()
            }
            timer = scheduler.postDelayed(timeoutMs) { finish(EngineSnapshot(pkg, false, emptyList())) }
            try {
                probe.probe(pkg) { finish(it) }
            } catch (e: Exception) {
                finish(EngineSnapshot(pkg, false, emptyList()))
            }
        }
        next()
    }
}

/** 리포트에 올라가는 글의 모양을 지킨다. 어긋나면 자리 표시로 바꾼다(자유 글이 표로 가지 않는다). */
object Sanitize {
    private val TOKEN = Regex("[A-Za-z0-9_.-]{1,64}")

    fun pkg(s: String): String = if (PackageName.of(s) != null) s else "invalid_package"

    fun token(s: String): String = if (TOKEN.matches(s)) s else "invalid"
}
