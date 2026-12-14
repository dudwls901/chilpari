package kr.chilpari.board.boot

import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.service.PollerSettingsSource
import kr.chilpari.board.settings.PollerSettingsResult

/** 앱 전용 저장소(자격 증명 보호 저장소)를 지금 읽을 수 있는지. 실제 구현: `UserManager.isUserUnlocked`. */
fun interface StorageUnlock {
    fun isUnlocked(): Boolean
}

/** 서비스를 시작한다. 시스템이 지금 시작을 허락하지 않으면 false(실제 구현: `BoardService.start`). */
fun interface BoardServiceStarter {
    fun start(): Boolean
}

/** 수신기가 낸 결정. 로그에는 이름만 남는다. */
enum class BootOutcome {
    /** 서비스를 시작했다. */
    STARTED,

    /** 연결 코드가 없다. 아무것도 하지 않는다(서비스도 알림도 없다). */
    NOT_CONFIGURED,

    /** 저장소가 아직 잠겨 있다. 읽지 않고 아무것도 하지 않는다. 잠금이 풀린 뒤 오는 `BOOT_COMPLETED`가 다시 판단한다. */
    DEFERRED_LOCKED,

    /** 저장돼 있으나 풀지 못했다(키 저장소 이상 등). 서비스를 띄워 알림만 남기지 않는다. */
    UNREADABLE,

    /** 시작을 시스템이 거부했다. */
    START_REFUSED,

    /** 우리가 다루는 방송이 아니다. */
    IGNORED,
}

/**
 * 부팅·앱 업데이트 뒤 서비스를 다시 시작할지 정한다(spec-poc2 3-4, 3-7). Android 클래스가 없어 JVM에서 시험한다.
 * `BootReceiver`는 방송 이름을 넘기기만 한다.
 *
 * 규칙(위에서부터):
 * 1. `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`가 아니면 무시. `LOCKED_BOOT_COMPLETED`도 무시한다
 *    (수신기는 직접 부팅을 인식하지 않아 시스템이 보내지도 않지만, 잘못 와도 저장소를 건드리지 않는다).
 * 2. 저장소가 잠겨 있으면 읽지 않고 미룬다. 앱 저장소(`filesDir`)와 키는 사용자 잠금 해제 뒤에야 열린다.
 * 3. 저장된 연결 설정을 읽는다. 없으면 시작하지 않는다. 풀지 못해도 시작하지 않는다.
 *    서비스를 먼저 띄우고 서비스가 스스로 멈추게 하지 않는 까닭: 서비스는 `startForeground`가 먼저라(5초 규칙) 연결 코드가 없는데도
 *    알림이 한 번 떠 버린다. 알림 없이 끝내려면 시작 전에 판단해야 한다.
 * 4. 있으면 서비스를 시작한다(이미 돌고 있으면 서비스가 새로 만들지 않는다).
 */
class BootStart(
    private val unlock: StorageUnlock,
    private val settings: PollerSettingsSource,
    private val starter: BoardServiceStarter,
    private val log: BoardLog,
) {
    fun onBroadcast(action: String?): BootOutcome {
        if (action != ACTION_BOOT_COMPLETED && action != ACTION_MY_PACKAGE_REPLACED) {
            log.log("boot ignored action=${if (action == ACTION_LOCKED_BOOT_COMPLETED) "locked_boot" else "other"}")
            return BootOutcome.IGNORED
        }
        val outcome = decide()
        log.log("boot outcome=$outcome")
        return outcome
    }

    private fun decide(): BootOutcome {
        if (!unlock.isUnlocked()) return BootOutcome.DEFERRED_LOCKED
        return when (settings.read()) {
            PollerSettingsResult.NotConfigured -> BootOutcome.NOT_CONFIGURED
            PollerSettingsResult.Unreadable -> BootOutcome.UNREADABLE
            is PollerSettingsResult.Ok -> if (starter.start()) BootOutcome.STARTED else BootOutcome.START_REFUSED
        }
    }

    companion object {
        const val ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED"
        const val ACTION_MY_PACKAGE_REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"
        const val ACTION_LOCKED_BOOT_COMPLETED = "android.intent.action.LOCKED_BOOT_COMPLETED"
    }
}
