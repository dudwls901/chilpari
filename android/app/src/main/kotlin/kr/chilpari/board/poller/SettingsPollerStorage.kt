package kr.chilpari.board.poller

import kr.chilpari.board.settings.SettingsStore

/**
 * [SettingsStore]를 한 반(학년·반)에 묶어 [PollerStorage]로 감싼다. 토큰은 이 어댑터를 지나가지 않는다.
 * 서비스가 죽었다 되살아나도 저장한 순번부터 이어 받게 하는 연결 고리다.
 */
class SettingsPollerStorage(
    private val store: SettingsStore,
    private val grade: Long,
    private val klass: Long,
) : PollerStorage {
    override fun loadShownSeq(): Long {
        val s = store.readForScreen() ?: return 0L
        // 저장된 설정의 반이 이 폴러의 반과 다르면(설정이 바뀜) 다른 반의 순번을 쓰지 않는다.
        return if (s.grade == grade && s.klass == klass) s.shownSeq else 0L
    }

    override fun saveShownSeq(seq: Long) {
        store.saveShownSeq(grade, klass, seq)
    }

    override fun discardShownSeqIfServerBehind(serverLastSeq: Long): Boolean =
        store.discardShownSeqIfServerBehind(grade, klass, serverLastSeq)
}
