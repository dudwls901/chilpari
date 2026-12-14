package kr.chilpari.board.signal

import java.util.concurrent.atomic.AtomicLong
import kr.chilpari.board.poller.PollerClock

/**
 * 사건을 받아 시각을 붙여 [SignalLog]에 쓴다. 기록하다 생긴 어떤 오류도 서비스로 번지지 않는다(삼키고 센다).
 *
 * 시각은 [record]를 부른 순간에 찍는다. 디스크에 쓰는 일은 [execute]로 넘긴다(실제로는 별도 스레드 하나라서 폴러가
 * 쥔 잠금 안에서 불러도 파일을 기다리지 않는다. 시험은 바로 실행하는 기본값을 쓴다).
 */
class SignalRecorder(
    private val log: SignalLog,
    private val clock: PollerClock,
    private val execute: (Runnable) -> Unit = { it.run() },
) : SignalSink {
    private val failures = AtomicLong(0)

    /** 쓰지 못해 버린 사건 수. 원인은 남기지 않는다(예외 문구에 무엇이 들었을지 모른다). */
    fun failedCount(): Long = failures.get()

    override fun record(event: SignalEvent) {
        try {
            val line = SignalCodec.encode(clock.nowMs(), event)
            execute(
                Runnable {
                    try {
                        if (!log.append(line)) failures.incrementAndGet()
                    } catch (e: Exception) {
                        failures.incrementAndGet()
                    }
                },
            )
        } catch (e: Exception) {
            failures.incrementAndGet()
        }
    }
}
