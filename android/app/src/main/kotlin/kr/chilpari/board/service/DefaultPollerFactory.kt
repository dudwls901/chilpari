package kr.chilpari.board.service

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.net.HttpBoardTransport
import kr.chilpari.board.net.Transport
import kr.chilpari.board.poller.BoardPoller
import kr.chilpari.board.poller.PollerClock
import kr.chilpari.board.poller.PollerConfig
import kr.chilpari.board.poller.PollerListener
import kr.chilpari.board.poller.PollerObserver
import kr.chilpari.board.poller.SettingsPollerStorage
import kr.chilpari.board.settings.PollerSettings
import kr.chilpari.board.settings.SettingsStore

/**
 * 저장된 설정으로 실제 폴러를 만든다. 토큰은 전송([HttpBoardTransport])만 쥐고 폴러·저장소 어댑터에는 건네지 않는다.
 * [transportFor]는 시험에서 가짜 전송으로 바꿔 끼우는 자리다.
 */
class DefaultPollerFactory(
    private val store: SettingsStore,
    private val clock: PollerClock,
    private val log: BoardLog,
    private val allowLocalCleartext: Boolean,
    private val observer: PollerObserver = PollerObserver.NONE,
    private val transportFor: (PollerSettings) -> Transport = { s ->
        HttpBoardTransport(s.serverUrl, s.token, log, allowLocalCleartext)
    },
) : PollerFactory {
    override fun create(settings: PollerSettings, listener: PollerListener): BoardPoller {
        val grade = settings.grade.toIntInRange()
        val klass = settings.klass.toIntInRange()
        return BoardPoller(
            config = PollerConfig(grade, klass),
            transport = transportFor(settings),
            clock = clock,
            storage = SettingsPollerStorage(store, settings.grade, settings.klass),
            log = log,
            listener = listener,
            observer = observer,
        )
    }

    private fun Long.toIntInRange(): Int {
        require(this in 1..Int.MAX_VALUE.toLong())
        return toInt()
    }
}
