package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.HostState
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.PollerSettingsResult

/** 앱 화면이 막 만들어졌을 때 서비스를 다시 시작할지 정한 결과. 로그에는 이름만 남는다. */
enum class ReviveOutcome {
    /** 서비스를 시작했다(이 프로세스에서 서비스가 한 번도 안 돌았고 연결 설정이 있다). */
    STARTED,

    /** 이 프로세스에서 서비스가 이미 돌았거나 멈췄다. 멈춘 까닭(bad_token 등)을 존중해 건드리지 않는다. */
    SKIPPED_SERVICE_KNOWN,

    /** 연결 설정이 없거나 읽지 못했다. 설정 화면이 맡는다. */
    SKIPPED_NOT_CONFIGURED,

    /** 시작을 시스템이 거부했다. */
    START_REFUSED,
}

/**
 * 앱 프로세스가 죽은 뒤 시스템이 서비스의 재시작 예약을 취소하고(`Stopping service due to app idle`, 이슈 #123)
 * 화면만 새 프로세스로 띄우는 경우를 메운다. 그 화면은 보드 화면(MainActivity)일 수도, 연결 설정·칠판 QR 연결 화면일 수도 있어
 * 사용자 화면 모두가 [ActivityRevive]로 이것을 부른다. 새 프로세스에서 서비스 상태가 아직 시작 전([HostState.IDLE])이면
 * 서비스가 안 돌고 있는 것이므로, 화면이 앞에 있는 이 시점(백그라운드 시작 제한이 없다)에 시작한다.
 * 서비스가 이미 돌았다가([HostState.RUNNING]) 멈춘([HostState.STOPPED]) 경우는 그 까닭(코드 삭제, bad_token)을 존중해 시작하지 않는다.
 * Android 클래스가 없어 JVM에서 시험한다.
 */
class LaunchRevive(
    private val state: () -> HostState,
    private val settings: PollerSettingsSource,
    private val starter: BoardServiceStarter,
    private val log: BoardLog,
) {
    fun onActivityCreated(): ReviveOutcome {
        if (state() != HostState.IDLE) return ReviveOutcome.SKIPPED_SERVICE_KNOWN
        if (settings.read() !is PollerSettingsResult.Ok) return ReviveOutcome.SKIPPED_NOT_CONFIGURED
        if (!starter.start()) {
            log.log("launch revive refused")
            return ReviveOutcome.START_REFUSED
        }
        log.log("launch revive started service")
        return ReviveOutcome.STARTED
    }
}
