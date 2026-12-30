package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.HostState
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.service.StopReason
import kr.chilpari.board.settings.PollerSettingsResult

/** 감시 알람을 걸고 푼다(실제 구현: [AndroidWatchdogAlarm], AlarmManager). 다시 걸면 앞의 것을 바꾼다(알람은 하나뿐). */
interface WatchdogAlarm {
    fun arm()

    fun disarm()
}

/** 감시 알람이 울렸을 때 낸 결정. 로그에는 이름만 남는다. */
enum class WatchdogOutcome {
    /** 이 프로세스에서 서비스가 돌고 있다. 다음 알람만 건다. */
    RUNNING,

    /** 서비스가 안 돌고 있어 시작했다. */
    STARTED,

    /** 서비스가 일부러 멈췄다(bad_token 등). 알람을 푼다. */
    STOPPED_ON_PURPOSE,

    /** 연결 설정이 없거나 읽지 못한다. 알람을 푼다. */
    NOT_CONFIGURED,

    /** 시작을 시스템이 거부했다. 다음 알람에 다시 해 본다. */
    START_REFUSED,
}

/**
 * 서비스 감시 알람(#123). 연결된 칠판에서 서비스가 돌고 있지 않으면 다시 시작한다.
 *
 * 왜 필요한가: 앱 프로세스가 죽으면 시스템이 `START_STICKY`로 서비스 재시작을 예약하는데, API 31+에서는 그 순간 앱이 idle로 처리되면
 * 예약이 취소될 수 있다(`Stopping service due to app idle`). 앱 화면이 다시 뜨면 [LaunchRevive]가 메우지만,
 * 화면 없이 서비스만 돌던 경우에는 다시 시작해 줄 것이 부팅밖에 없다. 그래서 서비스가 도는 동안 [INTERVAL_MS]마다
 * 정확한 알람(`setExactAndAllowWhileIdle`)을 하나 걸어 둔다. 알람은 프로세스가 죽어도 남고, 울리면 프로세스를 띄워
 * 이것을 부른다. 정확한 알람이 울린 직후에는 백그라운드에서도 포그라운드 서비스를 시작할 수 있다(API 31+ 예외).
 *
 * 규칙(위에서부터):
 * 1. 서비스가 이 프로세스에서 돌고 있으면 다음 알람만 건다.
 * 2. 서비스가 일부러 멈췄으면([keepsArmedAfter]가 false: bad_token·설정 없음·못 읽음·폴러 못 만듦) 알람을 풀고 끝낸다.
 *    bad_token에서 다시 시작하면 같은 거부와 다시 연결 알림을 1분마다 되풀이하기 때문이다.
 * 3. 연결 설정이 없거나 못 읽으면 알람을 푼다(코드 삭제 뒤).
 * 4. 그 밖(새 프로세스, 밖에서 내려짐, 루프가 끝남, 포그라운드 거부)에는 시작하고 다음 알람을 건다. 거부돼도 다음 알람에 다시 한다.
 *
 * Android 클래스가 없어 JVM에서 시험한다.
 */
class ServiceWatchdog(
    private val state: () -> HostState,
    private val lastStopReason: () -> StopReason?,
    private val settings: PollerSettingsSource,
    private val starter: BoardServiceStarter,
    private val alarm: WatchdogAlarm,
    private val log: BoardLog,
) {
    fun onAlarm(): WatchdogOutcome {
        val outcome = decide()
        if (outcome != WatchdogOutcome.RUNNING) log.log("watchdog outcome=$outcome")
        if (outcome == WatchdogOutcome.STARTED) log.log("watchdog started service")
        return outcome
    }

    private fun decide(): WatchdogOutcome {
        when (state()) {
            HostState.RUNNING -> {
                alarm.arm()
                return WatchdogOutcome.RUNNING
            }
            HostState.STOPPED -> {
                val reason = lastStopReason()
                if (reason != null && !keepsArmedAfter(reason)) {
                    alarm.disarm()
                    return WatchdogOutcome.STOPPED_ON_PURPOSE
                }
            }
            HostState.IDLE -> Unit
        }
        if (settings.read() !is PollerSettingsResult.Ok) {
            alarm.disarm()
            return WatchdogOutcome.NOT_CONFIGURED
        }
        alarm.arm()
        return if (starter.start()) WatchdogOutcome.STARTED else WatchdogOutcome.START_REFUSED
    }

    companion object {
        /** 감시 주기. 서비스가 안 돌 때 호출이 늦어지는 최대 시간이 이만큼이다(그동안 온 호출은 서버에 남아 있다가 받는다). */
        const val INTERVAL_MS = 60_000L

        /**
         * 서비스가 이 까닭으로 멈춘 뒤에도 감시를 이어 가는지. 사람이 고쳐야 하는 까닭(연결 코드)이면 false.
         * `BoardService`가 멈출 때 이것으로 알람을 풀지 정하고, 알람이 울렸을 때도 같은 표를 쓴다.
         */
        fun keepsArmedAfter(reason: StopReason): Boolean = when (reason) {
            StopReason.BAD_TOKEN, StopReason.NOT_CONFIGURED, StopReason.UNREADABLE, StopReason.START_FAILED -> false
            StopReason.FOREGROUND_DENIED, StopReason.LOOP_ENDED, StopReason.STOPPED_EXTERNALLY, StopReason.MOVED -> true
        }
    }
}
