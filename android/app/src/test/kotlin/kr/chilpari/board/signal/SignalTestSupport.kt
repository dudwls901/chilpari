package kr.chilpari.board.signal

import kr.chilpari.board.poller.PollerClock

/** 메모리 안의 조각 저장소. 쓴 때(가짜 시계)를 기억하고, 실패를 일으킬 수 있다. */
class MemStorage(private val clock: PollerClock) : SegmentStorage {
    val files = LinkedHashMap<String, StringBuilder>()
    private val modified = HashMap<String, Long>()
    var failAppend = false
    var failRead = false
    var deleted = mutableListOf<String>()

    override fun list(): List<String> = files.keys.toList()

    override fun sizeBytes(name: String): Long = files[name]?.length?.toLong() ?: 0L

    override fun lastModifiedMs(name: String): Long = modified[name] ?: 0L

    override fun append(name: String, line: String) {
        if (failAppend) throw java.io.IOException("디스크 오류")
        files.getOrPut(name) { StringBuilder() }.append(line)
        modified[name] = clock.nowMs()
    }

    override fun readLines(name: String): List<String> {
        if (failRead) throw java.io.IOException("읽기 오류")
        return files[name]?.toString()?.split('\n')?.filter { it.isNotEmpty() } ?: emptyList()
    }

    override fun delete(name: String) {
        files.remove(name)
        modified.remove(name)
        deleted.add(name)
    }

    /** 외부에서 파일 안에 아무 글이나 끼워 넣는다(변조·남의 파일 흉내). */
    fun inject(name: String, rawLine: String) {
        files.getOrPut(name) { StringBuilder() }.append(rawLine).append('\n')
        modified[name] = clock.nowMs()
    }

    /** 저장소에 있는 모든 글자(파일 이름 포함). 비밀 검색용. */
    fun everything(): String = files.entries.joinToString("\n") { it.key + "\n" + it.value }
}

/** 시험 전용 가명 값. 실제 학생 정보가 아니다. */
object Pseudo {
    const val NAME = "별하율"
    const val NAME2 = "가명하나"
    const val PLACE = "과학실"
    const val MESSAGE = "준비물 가져오세요"
    // 키 모양 문자열이 한 덩어리로 소스에 남지 않게 조각으로 만든다(비밀 검사 오탐 방지)
    val TOKEN: String = "tok-" + "0123456789abcdef" + "0123456789abcdef"
    const val URL = "https://script.google.com/macros/s/AKfycFAKEFAKEFAKE/exec"
    const val CODE = "chilpari-FAKE-CONNECTION-CODE"
    const val FULL_ID = "a1b2c3d4e5f60718293a4b5c6d7e8f90"

    val ALL = listOf(NAME, NAME2, PLACE, MESSAGE, TOKEN, URL, CODE, "script.google.com", "AKfycFAKE")

    /** 호출 ID 앞 8자를 뗀 나머지(파일에 있으면 전체 ID가 샌 것이다). */
    val ID_TAIL = FULL_ID.substring(8)

    fun idWithPrefix(prefix: String): String = prefix + FULL_ID.substring(8)
}

fun records(vararg events: Pair<Long, SignalEvent>): List<SignalRecord> = events.map { SignalRecord(it.first, it.second) }

class ListSink : SignalSink {
    val events = mutableListOf<SignalEvent>()

    override fun record(event: SignalEvent) {
        events.add(event)
    }
}
