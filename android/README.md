# android — U3 네이티브 보드 앱 (PoC-2)

WebView(시스템 것) + 포그라운드 서비스 구조의 보드 앱이다(`docs/spec-poc2.md` 3-1). 지금은 빈 Activity와 서비스를 올릴 자리만 있는 골격이다. 이후 이슈가 폴러, 다리, 소리·음성, 부팅 자동 실행을 올린다.

- 모듈 하나(`app`), Kotlin, `minSdk 30`(Android 11), `applicationId`는 `kr.chilpari.board`(일반 이름).
- 버전은 `gradle/libs.versions.toml` 한 곳에서 정한다. 외부 의존성은 꼭 필요한 것만 둔다(앱은 QR 만들기 `io.nayuki:qrcodegen`(MIT, 고지 `NOTICE.md`) 하나, 시험용 JUnit·org.json). OkHttp, Compose, DI 프레임워크, `androidx.webkit`은 쓰지 않는다(이유: spec-poc2.md 3-1, 3-3).
- 평문 HTTP는 네트워크 보안 설정(`app/src/main/res/xml/network_security_config.xml`)에서 막는다.
- 학교 이름, 주소, 토큰, keystore는 이 폴더 어디에도 두지 않는다. `*.apk`, `*.aab`, keystore, `local.properties`는 `.gitignore`와 `tools/check-repo-hygiene.mjs`가 막는다.

## 전송 계층 (`kr.chilpari.board.net`)

- `Transport`(한 번 시도) 뒤에 `HttpBoardTransport`(HttpURLConnection + `org.json`)가 있고, `BoardClient`가 보고 재시도(2초, 4초, 최대 3번)를 맡는다. 재시도 판단과 지연은 순수 로직 `logic.ReportPolicy`를 그대로 쓴다(같은 규칙을 두 곳에 두지 않는다. 지키는 시험: `SingleDefinitionTest`).
- 토큰은 JSON 본문으로만 간다. 구글 웹앱의 POST 302는 직접 따라가며(GET, 본문·토큰 없음) 처음 주소와 같은 호스트나 구글 계열(`google.com`, `googleusercontent.com`)로만 간다. 307·308과 5번 넘는 리다이렉트는 `server_error`.
- 로그에는 오류 코드와 호출 ID 앞 8자만. 예외 문구는 쓰지 않는다.
- release는 https만. 평문 `http`는 `allowLocalCleartext`(debug에서만 켬)와 debug의 `network_security_config.xml`이 함께 열 때만, `localhost`·`127.0.0.1`·`10.0.2.2`에 한해 된다.
- JVM 시험은 손으로 쓴 `ServerSocket` 가짜 서버를 쓴다(시험 클래스패스에 `com.sun.net.httpserver`가 보이지 않는다). JVM에서는 `android.jar`의 `org.json`이 빈 껍데기라 시험에만 `org.json:json`을 더했다.

## 빌드와 시험

JDK 17과 Android SDK가 필요하다(SDK 위치는 `ANDROID_HOME` 환경 변수나 `local.properties`의 `sdk.dir`. 후자는 커밋하지 않는다).

```bash
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug
```

디버그 APK는 `app/build/outputs/apk/debug/app-debug.apk`에 생긴다. Gradle 래퍼 JAR은 커밋돼 있어서 Gradle을 따로 설치하지 않아도 된다.

## 순수 로직(`kr.chilpari.board.logic`)

Android 클래스를 쓰지 않는 규칙들이다: 연결 코드(`ConnectionCode`), 폴링 인자(`PollArgs`), 폴링 간격·백오프·지터(`PollSchedule`), 서버 시계·만료(`ServerClock`), 수신 보고 대상(`ReceiveTracker`), 보고 정책(`ReportPolicy`). 원본은 `core/`의 같은 이름 규칙이고, `src/test/resources/contract/`의 계약 픽스처를 JVM 시험(`ContractTest`)이 전부 읽어 같은 결과를 확인한다. 픽스처 JSON은 시험 전용 최소 읽기(`MiniJson`)로 읽는다(외부 의존성을 늘리지 않음).

## 설정 저장소 (`kr.chilpari.board.settings`)

연결 코드·학년·반·띄운 순번을 저장한다(`docs/spec-poc2.md` 3-8).

- `SettingsStore`가 규칙을 맡고, 암호화(`SecretCipher`)와 파일(`BlobStore`)은 인터페이스 뒤에 있다. 실제 구현은 `AesGcmCipher`(AES-256-GCM, 키는 `KeystoreKeyProvider`가 주는 Android Keystore 키)와 `FileBlobStore`(앱 전용 `filesDir/settings/`)이고, 시험은 메모리 키·메모리 파일·고장 난 암호화로 바꿔 끼운다.
- 연결 코드(주소 + 토큰)는 암호화한 파일(`connection.bin`)에만 둔다. 학년·반·반별 순번은 비밀이 아니라 `board.json`에 둔다. Keystore를 쓸 수 없으면 `SaveResult.StorageUnavailable`로 알리고 아무것도 쓰지 않는다(평문으로 대신 두지 않는다).
- 읽기는 둘로 갈린다. `readForPoller()`(토큰 포함, 서비스만 쓴다)와 `readForScreen()`(`ScreenSettings`: 학년·반·순번뿐, 토큰 필드가 타입에 없다). 저장된 코드는 돌려주지 않고 `maskedCode()`의 가린 표시만 있다. 코드를 비우고 `save`하면 저장된 토큰을 두고 반만 바꾼다.
- `discardShownSeqIfServerBehind(학년, 반, 서버 lastSeq)`: 서버 `lastSeq`가 기억한 순번보다 작으면(호출 시트가 비워짐) 기억을 버리고 true. 폴러가 응답마다 부른다.
- 백업 제외: `allowBackup=false` + `res/xml/data_extraction_rules.xml`(31 이상) + `res/xml/backup_rules.xml`(30). `BackupExclusionTest`가 글자로 확인한다.
- JVM에서 확인한 것: 저장 형식, 변조·다른 키·잘린 데이터 거부, 평문이 파일 바이트 어디에도 없음, 실패 시 평문 대체 저장 없음. **기기에서만 확인되는 것**(진짜 Keystore 키 생성, `run-as`로 앱 파일과 WebView 저장소에서 토큰 문자열 찾기)은 계측 시험 이슈에서 한다. Robolectric은 Gradle 캐시에 없고 SDK jar를 새로 받아야 해서 이번에는 쓰지 않았고, Robolectric의 Keystore 흉내도 진짜 Keystore를 대신하지 못한다.

## 폴러·보고기 (`kr.chilpari.board.poller`)

`BoardPoller`가 앱의 유일한 폴러이자 보고기다(`docs/spec-poc2.md` 3-1, 3-4, 3-9). Android 클래스 없이 포트(`PollerClock`, `PollerStorage`, `PollerListener`, 기존 `Transport`·`BoardLog`)로만 말하므로 JVM에서 가짜 시계로 시험한다. 토큰은 이 클래스에 없고 전송이 쥔다.

- **구동**: 서비스는 스레드 하나에서 `runDue()`를 부르고 돌려준 ms만큼 기다린다(`STOPPED`면 멈춤). 이전 응답이 온 뒤에만 다음 폴링이 나가고(겹쳐 불러도 하나), 간격은 `PollSchedule`(3초에서 응답 시간만큼 빼기, 연속 실패에만 백오프, 보드마다 지터)이다.
- **보고**: `RECEIVED`는 서버 시계로 만료되지 않은 새 호출마다 한 번. `DISPLAYED`(`UNKNOWN`)는 화면이 `onScreenClaimsShown`으로 '그렸다'고 하고 호스트가 확인해 `onDrawConfirmed`를 부른 호출에만 한 번. 자동 닫힘·터치 닫힘을 받는 함수가 없다. 재시도는 `ReportPolicy`(2초, 4초, 3번)를 쓰되 기다리며 막지 않고 기한을 잡아 둔다. 같은 호출의 `DISPLAYED`는 `RECEIVED`가 끝난 뒤에 나간다.
- **화면 접점**: `onPageReady(shownSeq)`, `takeEvents()`/`takeEventsJson()`, `saveShownSeq`, `resetCursor`가 다리 객체(3-3)의 대응 함수다. 사건 목록은 호출 없는 `poll` 상태를 최신 하나로 합치고, 호출이 든 사건은 떨어뜨리지 않는다. 화면이 다시 뜨면 아직 띄우지 않은 호출을 다시 건넨다.
- **bad_token**: 폴링과 보고를 멈추고 `PollerListener.onNeedsReconnect()`로 알린다. 새 연결 코드로 전송을 바꾼 뒤 `resume()`.
- 시험: `BoardPollerScenarioTest`(시나리오 표, 모든 행에서 `Rig.checkInvariants()`가 'DISPLAYED 보고 ⇒ 직전에 화면 확인', 호출 ID·단계당 성공 한 번, 요청이 겹치지 않음, 만료 호출 보고·건네기 없음, 로그·상태에 토큰·호출 내용 없음을 검사), `BoardPollerUnitTest`.

## 포그라운드 서비스 (`kr.chilpari.board.service`, `platform`)

`BoardService`는 시스템 콜백을 `ServiceController`에 넘기기만 하는 얇은 껍데기다(`docs/spec-poc2.md` 3-4, 3-7). 결정은 모두 Android 클래스 없는 클래스에 있고 JVM에서 가짜로 시험한다(Robolectric은 쓰지 않는다).

- **시작과 멈춤**: `BoardService.start(context)`는 `startForegroundService`, `stop(context)`는 `stopService`다. 시작 명령이 오면 **무엇보다 먼저** `startForeground`를 부른다(5초 규칙. 곧 멈출 때도 마찬가지). 저장된 설정이 없으면(`NOT_CONFIGURED`), 못 읽으면(`UNREADABLE`), 폴러를 못 만들면(`START_FAILED`) 멈추고 `START_STICKY` 재시작이 반복되지 않는다. `bad_token`이면 폴러가 멈추고(`runDue`가 `STOPPED`) 루프가 끝나며 서비스가 락을 놓고 끝난다(`BAD_TOKEN`). 어떤 길이든 `onDestroy`에서 락과 스레드를 남기지 않는다.
- **되살아남**: `START_STICKY`. intent가 null로 되살아나면 저장소(`SettingsPollerStorage`: `SettingsStore`를 반에 묶은 `PollerStorage`)에서 마지막 순번을 읽어 거기서 이어 받는다.
- **구동**: 스레드 하나(`chilpari-poller`, `PollWorker`)가 `PollLoop.step()`으로 `runDue()`를 부르고 돌려준 ms만큼 기다린다(`MonitorWaiter`, 확인된 `DISPLAYED`가 생기면 깨운다). 예상 못 한 예외는 종류만 로그에 남기고 3초 쉰 뒤 계속한다.
- **락**: `ServiceLocks`가 부분 웨이크락과 와이파이락을 함께 쥐고 놓는다(멱등, 한쪽 실패가 다른 쪽을 막지 않음). 락이 실패해도 폴링은 돈다. 와이파이락은 Android 11~12에서 높은 성능 모드, 13 이상에서 저지연 모드(`AndroidLocks`가 `PlatformPolicy`의 선택을 상수로 바꾼다).
- **버전 분기는 `platform.PlatformPolicy` 한 곳**: 알림 권한(API 33 이상에서만 요청, 거부해도 서비스는 돈다), 서비스 유형(API 34 이상에서 `startForeground`에 `specialUse`를 넘김), 와이파이락 방식. 다른 코드에 `SDK_INT` 비교를 두지 않는다(`PlatformPolicyTest`가 소스를 훑는다).
- **매니페스트**: `foregroundServiceType="specialUse"`(+ 이유 속성), `exported=false`. 권한은 `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. debug 매니페스트만 `exported=true`로 덮어 adb로 시작할 수 있게 한다(release에는 없음). `ManifestTest`가 글자로 지킨다.
- **상시 알림**: 채널 `board_poller`(낮은 중요도, 소리 없음), 고정 문구만(호출·학생 정보 없음).
- **다리 객체(#86)가 읽는 자리**: `PollerHostHolder.host`(`PollerHost`). 서비스가 도는 동안 `poller()`가 `BoardPoller`를 주고(다리는 `onPageReady`·`takeEvents`·`onScreenClaimsShown`·`saveShownSeq`·`resetCursor`·`status`를 부른다), 멈췄거나 시작 전이면 null이다. `state()`와 `lastStopReason()`으로 왜 멈췄는지(`BAD_TOKEN`이면 새 코드 필요 등)도 읽는다. 같은 프로세스라 바인더는 쓰지 않는다.
- **배터리 최적화 제외**: `BatteryOptimizationLauncher.open(activity)`가 제외 요청 창, 제외 목록, 앱 정보 화면 순으로 열 수 있는 첫 화면을 연다(`BatteryOptimizationGuide`가 판단). 이미 제외돼 있으면 아무것도 열지 않는다. 허용은 사람이 누른다. 연결 설정 화면(#65)이 버튼에서 부른다.
- **알림 권한 요청**: `MainActivity`가 처음 만들어질 때 `NotificationPermissionPrompt.requestIfNeeded`(API 33 이상에서만).
- **기기 시나리오**: `tools/android-service-scenario.sh`(폰 먼저, 이어서 에뮬레이터 Android 11·13). `needs-device-test`. 서비스 유형, 락, 알림 채널, 죽은 뒤 되살아남, 권한 거부 중 유지를 `dumpsys`로 본다.
- JVM에서 확인한 것: 시작 순서(포그라운드가 먼저), 중지 경로마다 락 해제, 낡은 스레드가 다음 실행을 멈추지 못함, 저장한 순번으로 재시작, 로그에 토큰·주소·호출 내용 없음. **기기에서만 확인되는 것**: 시스템이 정말 포그라운드·유형으로 올렸는지, 실제 락, 알림 채널, 프로세스 죽음 뒤 시스템의 되살림, 권한 거부 화면.

## 부팅·업데이트 뒤 재시작 (`kr.chilpari.board.boot`)

- **구조**: `BootReceiver`는 방송 이름을 `BootStart`에 넘기기만 하는 껍데기이고, 결정은 `BootStart`(JVM 시험)에 있다. 포트: `StorageUnlock`(`UserManager.isUserUnlocked`), `PollerSettingsSource`(서비스와 같은 읽기), `BoardServiceStarter`(`BoardService.start`).
- **결정 순서**: `BOOT_COMPLETED`·`MY_PACKAGE_REPLACED`만 다룬다 → 저장소가 잠겨 있으면 읽지 않고 미룸 → 연결 설정이 없으면 아무것도 안 함(서비스도 알림도 없음) → 못 풀어도 시작 안 함 → 있으면 `startForegroundService`. 서비스를 먼저 띄우고 서비스가 스스로 멈추게 하지 않는 까닭은 서비스가 `startForeground`를 먼저 불러(5초 규칙) 코드가 없어도 알림이 한 번 뜨기 때문이다.
- **직접 부팅(잠금 저장소)**: `LOCKED_BOOT_COMPLETED`는 받지 않는다. 연결 코드는 `filesDir`(자격 증명 보호 저장소)와 Keystore 키로 풀어서 사용자 잠금 해제 전에는 읽을 수 없고, 직접 부팅용 저장소로 옮기면 잠긴 기기에서 토큰이 약한 보호로 놓인다. 수신기를 `directBootAware`로 두지 않으므로 시스템은 잠금 해제 뒤에 `BOOT_COMPLETED`를 보내고 그때 시작한다. 잠금 없는 보드는 부팅 직후 곧바로 풀린다. 방송이 잠금 해제 전에 와도(`isUserUnlocked`가 false) 읽지 않고 미룬다(`DEFERRED_LOCKED`). 잠금 해제 방송(`USER_UNLOCKED`)은 매니페스트로 받을 수 없어 따로 기다리지 않는다.
- **수신기는 `exported=false`**: 방송은 시스템이 보내므로 외부에 열 필요가 없다. 권한은 `RECEIVE_BOOT_COMPLETED` 하나 늘었다.
- **Android 11·13·15**: `BOOT_COMPLETED`는 백그라운드 포그라운드 서비스 시작 제한의 예외라 `startForegroundService`가 허락된다. 서비스 유형은 `specialUse`라 Android 15의 부팅 시작 제한 대상(`dataSync` 등)이 아니다. `MY_PACKAGE_REPLACED`에서도 시스템이 거부하면(`IllegalStateException`) `START_REFUSED`로 로그만 남기고 끝난다(사람이 앱을 열어야 한다).
- **앱 화면이 새 프로세스로 뜰 때(#123)**: 앱이 화면(TOP)에 있을 때 프로세스가 죽으면 시스템이 `BoardService` 재시작을 예약했다가 '앱이 idle'이라며 취소하고(`Stopping service due to app idle`) 화면(`MainActivity`)만 새 프로세스로 띄우는 경우가 있다(API 33 에뮬레이터에서 약 15%). 그래서 `MainActivity.onCreate`가 `LaunchRevive`(JVM 시험)로, 이 프로세스에서 서비스가 한 번도 안 돌았고(`HostState.IDLE`) 연결 설정이 있으면 서비스를 시작한다. 서비스가 돌다 멈춘 경우(코드 삭제, `bad_token`)는 그 까닭을 존중해 건드리지 않는다. 화면이 앞에 있으므로 백그라운드 시작 제한에 걸리지 않는다. 화면이 없는 채 서비스만 죽는 경우(메모리 부족 종료)는 이 길이 닿지 않아 아래 감시 알람이 맡는다.
- **서비스 감시 알람(#123)**: 서비스가 도는 동안(`onStartCommand` 뒤 `RUNNING`) `AndroidWatchdogAlarm`이 1분 뒤 정확한 알람(`setExactAndAllowWhileIdle`, `ELAPSED_REALTIME_WAKEUP`)을 하나 걸어 둔다(다시 걸면 바뀐다). 알람은 프로세스가 죽어도 남고, 울리면 `WatchdogReceiver`(exported=false)가 `ServiceWatchdog`(JVM 표 시험)에 넘긴다: 서비스가 돌면 다음 알람만, 일부러 멈췄으면(`BAD_TOKEN`·`NOT_CONFIGURED`·`UNREADABLE`·`START_FAILED`) 알람을 풀고, 설정이 없으면 풀고, 그 밖(새 프로세스, 밖에서 내려짐, 루프 끝남, 포그라운드 거부)이면 서비스를 시작하고 다음 알람을 건다. 정확한 알람이 울린 직후는 API 31+의 백그라운드 포그라운드 서비스 시작 제한의 예외다. 권한: `SCHEDULE_EXACT_ALARM`(`maxSdkVersion` 32, API 31~32에서 설치 때 허용), `USE_EXACT_ALARM`(API 33+, 설치 때 허용). 사람이 정확한 알람을 꺼 두면(`canScheduleExactAlarms` false) 부정확한 알람으로 걸고 로그(`watchdog alarm inexact`)를 남긴다. 버전 분기는 `PlatformPolicy.exactAlarmNeedsCheck`. 에뮬레이터 시나리오 15가 확인한다. 2026-12-29 Android 11 에뮬레이터의 시나리오 3(앱 화면이 뒤에 있는 채 프로세스 종료)에서 실제 취소(`Scheduling restart ... 1000ms` → `Start proc ... for service` → `Stopping service due to app idle`)가 14번 중 3번 나왔다: 감시 알람 전 1번은 서비스가 끝내 안 돌아왔고, 감시 알람 뒤 2번은 52·54초 만에 돌아왔다. 즉 탐투스 칠판과 같은 Android 11에서도 생긴다(실기기 빈도는 모름).
- **기기 시나리오**: `tools/android-boot-scenario.sh`(에뮬레이터 Android 11·13 전용, 개인 폰 제외, `needs-device-test`). `adb reboot` 뒤 서비스·알림 유무와 첫 폴링까지 걸린 시간을 기록한다. 이 저장소의 작업에서는 돌리지 않았다.

## 다리 객체 (`kr.chilpari.board.bridge`)

보드 화면(WebView)이 `window.ChilpariBoardBridge`로 부르는 열두 함수(`docs/spec-poc2.md` 3-3)다. 규칙은 순수 Kotlin `BridgeCore`에 있고(JVM에서 시험), `BoardBridge`는 `@JavascriptInterface`를 단 얇은 껍데기다. WebView에 심는 일(`addJavascriptInterface(BoardBridge(core), BoardBridge.NAME)`)은 호스트 이슈(#66)가 한다.

- **포트**(`BridgePorts.kt`): `DisplayGate`(호스트의 '창이 보이고 그려졌다', 비동기·한 번 답), `SpeechPort`(`speak`/`stop`, 음성 이슈), `HostPort`(`setCallVisible`/`openSettings`), `AppInfoPort`, `ScreenSettingsSource`(`SettingsStore.readForScreen()`을 감쌈), `InfoTokenSource`(급식·학사일정용 토큰, `getInfoToken` 한 곳으로만 나감), `PollerPort`(`BoardPollerPort`가 `BoardPoller`를 감쌈). 음성 엔진은 상태가 바뀔 때 `BridgeCore.onSpeechEvent(callId, state)`를 부른다.
- **인자 검사**: 호출 ID는 32자 소문자 16진수, `repeat` 1~5, 문장은 비어 있지 않고 300자 이하(넘으면 자르지 않고 무시), 순번은 0 이상 정수. 잘못된 것은 조용히 무시하고 `bad_arg`만 로그에 남긴다. 포트가 예외를 던져도 화면에는 전하지 않는다(`port_error`).
- **토큰·주소 없음**: 설정은 `ScreenSettings`(학년·반·순번)만 받는다. 급식·학사일정용 토큰만 `getInfoToken()`이 모양(64자 소문자 16진수)이 맞을 때 주고(부를 때마다 저장소에서 새로 읽음), 로그에는 값이 남지 않는다(`BridgeInfoTokenTest`). `getAppInfo`는 정해 둔 여섯 항목만, 화면이 읽는 것과 같은 모양(`[A-Za-z0-9 ._+-]{1,40}`)일 때만 싣는다. 로그에는 호출 ID 앞 8자와 코드만 있다.
- **`DISPLAYED` 게이트**: `reportShown` → 폴러가 건넨 호출인지 확인(`onScreenClaimsShown`) → `DisplayGate`에 물음 → 참일 때만 `onDrawConfirmed`. 거짓이거나 답이 없으면 서버에는 `RECEIVED`까지만 남는다. 같은 호출은 한 번만 넘기고, 화면이 다시 뜨면(`pageReady`) 이전 화면을 위해 기다리던 확인은 버린다.
- **사건 큐**: poll 사건(최신 상태 하나만, `calls`는 보존, 재로드 때 다시 건넴)은 폴러가 쌓고, 다리는 `speech` 사건만 최대 32개 쌓는다. `takeEvents()`는 둘을 합쳐 준다.
- **시험**: `BridgeArgsTest`(표면 열두 개·인자 표), `BridgeGateTest`(게이트 참/거짓/지연/두 번/재로드, 진짜 폴러와 가짜 서버에서 서버가 받은 보고로 판정), `BridgeEventsTest`, `BridgeSecrecyAndFixtureTest`(가짜 토큰을 흘려 응답·로그 검색, 예시 파일 일치). 예시 파일은 복사하지 않고 `tools/fixtures/bridge-samples.json`을 작업 폴더에서 위로 올라가며 찾아 읽는다(화면 시험과 같은 파일, CI도 같은 저장소 배치). Robolectric은 쓰지 않았다(오프라인 캐시에 없음). `@JavascriptInterface` 주석은 반사로 확인한다.

## 칠판 QR 연결 화면 (`kr.chilpari.board.pairing`)

`docs/spec-board-pairing.md` 13장 3단계. 규칙은 Android 클래스 없는 `PairingPresenter`(상태 기계)·`PairingWire`(요청·응답 모양, 5-2a)·`PairingSecret`(S·h)·`ClassChoices`(학년·반 단추)·`QrRaster`(QR 픽셀)에 있고 JVM 표 시험이 있다. `PairingActivity`는 일반 View 껍데기, `HttpPairingNetwork`는 `net/JsonHttp`(보드 폴링과 같은 리다이렉트 규칙)로 학교 서버 `doPost`와 공개 학교 목록 `GET ?q=`를 부른다. 목록 주소는 `BuildConfig.DIRECTORY_URL`(빌드 때 `server/Directory.js`의 `DIRECTORY_URL`, Gradle 속성 `chilpariDirectoryUrl`이 우선, 8-2a). debug 빌드만 `DebugDirectoryReceiver`(adb)로 가짜 목록 주소를 넣을 수 있다. 에뮬레이터 시나리오 14가 가짜 목록·가짜 학교 서버(`tools/fake-pairing.mjs`)로 전체 흐름을 돈다.

## 연결 설정 화면 (`kr.chilpari.board.ui`)

B1 연결 설정(`docs/spec-poc2.md` 3-8, 웹 보드 B1과 같은 규칙)은 일반 Android View 한 화면(`SettingsActivity`)이고, 규칙은 모두 Android 클래스 없는 `SettingsPresenter`에 있어 JVM에서 가짜로 시험한다(Robolectric은 쓰지 않는다).

- **규칙**: [연결 테스트](`PollConnectionTester`: `BoardClient`로 `boardPoll` 한 번, 커서 0, 재시도 없음, 로그 없음)를 통과해야만 [저장]이 켜진다. 코드·학년·반 중 하나라도 바뀌면 통과가 취소되고(테스트가 도는 중에 바뀌면 그 결과도 버린다) 다시 테스트해야 한다. 코드를 비워 두면 저장된 코드로 테스트·저장한다(반만 바꿀 때. 저장된 코드가 없으면 비울 수 없다). 학년 1~9, 반 1~99. 저장된 코드는 `maskedCode()`의 가린 표시로만 보이고, 새로 친 코드는 저장하면 화면 상태에서 지운다.
- **저장 뒤**: 코드나 학년·반이 달라졌으면 서비스를 멈췄다 시작하고(그래야 폴러가 새 설정으로 다시 만들어진다), 같으면 시작만 한 뒤 화면을 닫는다. 시스템이 시작을 거부하면 화면을 닫지 않고 안내한다.
- **입력**: 글자 24~32sp, 버튼 높이 72dp, 붙여넣기 버튼 + 화면 키보드 + `파일에서 가져오기`(아래). 코드 칸은 가려서 받는다. 방향이 바뀌어도 화면을 다시 만들지 않는다(`configChanges`).
- **파일에서 가져오기**(#81, 사용자 결정 2026-12-18): 칠판에서 긴 코드를 손으로 칠 수 없을 때 쓴다. `ACTION_OPEN_DOCUMENT`(저장소 권한 없음, `*/*`)로 고른 파일 하나를 8KB까지 읽어 `ConnectionCodeFile`(`logic/`, 순수 함수)이 연결 코드를 한 개만 찾는다(BOM·CRLF·앞뒤 글 허용, 없음·둘 이상·너무 큼·읽기 실패는 안내만, 로그 없음). 찾으면 곧바로 저장하지 않고 확인 창('이 서버에 연결할까요?')에 `ConnectionCode.preview`(도메인·경로 앞쪽, 토큰 없음)만 보여 주며, `예, 가져오기`를 눌러야 입력칸에 들어간다(그 뒤는 붙여넣기와 같은 연결 테스트→저장). 확인을 기다리는 코드는 `SettingsPresenter`가 화면 상태 밖에 두고 확인·취소·종료 때 버린다. 시험: `ConnectionCodeFileTest`(표 기반), `SettingsPresenterTest`, 에뮬레이터 시나리오 13(`tools/android/scenarios/definitions.mjs`: 가짜 코드 파일을 Download 폴더에 넣고 시스템 선택창을 키보드로 골라 확인 창·취소·입력칸 채우기·실패 안내·방향 전환을 본다. 폰은 건너뜀). **미확인**: 실제 칠판의 선택창 모양과 USB 저장장치는 `needs-device-test`. 이 화면의 코드 입력칸은 가려서 받지만 접근성 서비스에는 글자가 보일 수 있다(붙여넣기 경로와 같다).
- **여는 길**: `SettingsActivity.intent(context)`. 연결이 없을 때의 첫 화면은 칠판 QR 연결(`pairing/PairingActivity`, `docs/spec-board-pairing.md`)이고 이 화면은 그 화면의 `연결 코드로 연결`(예비)로 열린다. 보드 화면 호스트(#66)의 `openSettings()`는 `PairingActivity.setupIntent`로 bad_token이면 QR 다시 연결, 연결이 없으면 QR 처음 연결, 연결돼 있으면 이 화면을 연다. 매니페스트에서 `exported=false`다.
- **debug 입구**(시험 자동화용, `src/debug`에만 있다): 가짜 서버용 가짜 코드를 `adb`로 저장하고 서비스를 다시 띄운다. main 매니페스트·소스에 이 입구가 없다는 것은 `SettingsManifestTest`가, 입구의 동작은 `src/testDebug`의 시험이 확인한다.

  ```bash
  adb shell am broadcast -n kr.chilpari.board/.debug.DebugConnectionReceiver \
    -a kr.chilpari.board.debug.SET_CONNECTION --es code '<가짜 코드>' --ei grade 1 --ei class 1
  ```

## 소리·음성 (`kr.chilpari.board.speech`)

`SpeechPort`(다리의 `speak`/`stop`) 구현이다(`docs/spec-poc2.md` 3-5). 규칙은 순수 Kotlin이고 JVM에서 가짜 엔진·가짜 시계로 시험한다(Robolectric은 오프라인 캐시에 없어 쓰지 않았다). 시스템 호출은 `AndroidSpeech.kt`의 얇은 껍데기에만 있다.

- **규칙(`NativeSpeech`, `VoiceSelector`)**: 호출이 오면 곧바로 알림음, 알림음 길이와 쉼(150ms)이 지나면 문장을 `repeat`번 엔진 대기열에 넣는다(`repeat`는 1 이상). 음성은 한국어이고 `isNetworkConnectionRequired`가 거짓이고 설치된 것만(네트워크 음성은 한국어여도 제외, 절대 규칙 2). 없거나 엔진을 못 쓰면 알림음만 내고 `novoice`. 사건은 첫 문장 시작 `start`, 마지막 반복 끝 `done`, 오류 `error`(남은 대기열을 비움)이며 알림음 구간에는 없다. 새 `speak`나 `stop`은 읽던 것·알림음·예약을 끊고, 끊긴 호출의 늦은 콜백은 무시한다(사건 없음). 엔진이 10초 안에 읽기를 시작하지 않으면 `error`. 엔진 초기화가 늦으면 알림음은 바로 내고 문장은 초기화 뒤에 넘긴다.
- **문장 보관 없음**: 문장은 엔진에 넘기기 전까지만 쥐고(음성이 없으면 처음부터 쥐지 않는다) 넘기는 즉시 놓는다. 로그에는 호출 ID 앞 8자와 코드만(예외 문구도 쓰지 않음). 시험이 반사로 필드를 훑고 소스에서 로그 인자·네트워크·저장 호출을 찾는다.
- **알림음(`ToneSynth`, `AudioTrackTone`)**: 880Hz, 1175Hz 두 음(0.5초)을 기기 안에서 PCM으로 합성해 알림 용도 `AudioTrack`으로 낸다. 번들된 음원·네트워크 없음.
- **Android 쪽**: `AndroidTtsEngine`(표준 `TextToSpeech`, 엔진 패키지를 생성자 인자로 지정 가능, 알림 용도 `AudioAttributes`), `AudioManagerFocus`(알림 용도, 잠깐 점유·낮춤), `HandlerScheduler`. 묶음은 `AndroidSpeech.create(context, events, log, enginePackage)`이고 Looper가 있는 스레드에서 만든다. `events`는 `BridgeCore.onSpeechEvent`에 이어 준다(다리가 음성 객체를 먼저 받아야 하므로 호스트(#66)가 `lateinit`이나 중계로 잇는다). 서비스가 끝날 때 `shutdown()`.
- **매니페스트**: Android 11 이상에서 설치된 TTS 엔진을 보려면 `<queries>`에 `android.intent.action.TTS_SERVICE`가 있어야 한다.
- **기기에서만 확인되는 것**: 실제 음성이 나는지·발음, 보드의 한국어 음성 유무, HDMI 입력일 때 소리 경로, 알림 용도 소리가 방해 금지·음소거에서 어떻게 되는지. 계측 시험 계획은 `docs/speech-instrumented-plan.md`.

## 신호 기록기 (`kr.chilpari.board.signal`)

U4 측정 도구의 기록기다(`docs/spec-poc2.md` 4-1). 실험 중 보드에서 일어난 일을 시각과 함께 한 줄씩(JSON Lines) 앱 전용 폴더에 남기고, 요약(조건별 표 재료)을 만든다. 학생 이름·메시지·장소·연결 코드·토큰·주소는 구조적으로 기록될 수 없다. 규칙은 모두 Android 클래스 없는 Kotlin이고 JVM에서 가짜 저장소·가짜 시계로 시험한다(Robolectric은 쓰지 않는다).

- **허용 목록은 타입이다**: 기록 입구는 `SignalSink.record(SignalEvent)` 하나이고, 사건 클래스에는 자유 문자열 인자가 없다(시험이 반사로 확인). 문자열이 필요한 자리는 검증을 통과해야 만들어지는 값(`CallIdPrefix`: 32자 호출 ID에서 앞 8자만, `PackageName`)이거나 닫힌 열거형(`ErrorCode`: 서버가 준 말이 목록에 없으면 `other`)이다.
- **쓰기와 읽기 양쪽의 허용 목록 = `SignalCodec`**: 사건 종류마다 정해진 키만 쓰고, 읽을 때도 종류·키·값이 하나라도 맞지 않으면 줄을 버린다. `SignalLog`는 이 검사를 통과한 줄만 받고, 요약·내보내기는 이 검사를 통과한 줄만 읽는다. 그래서 파일에 누가 다른 글을 끼워도 내보내기에는 오르지 못한다.
- **측정 중에만 기록(`MeasurementGate`)**: 조건 번호(1~5)가 정해져 있는 동안에만 기록하고, 정해져 있지 않으면 어떤 사건도 파일에 남지 않는다(정상으로 도는 보드는 아무것도 저장하지 않는다). 조건을 정하는 길은 debug 빌드의 adb 입구(`SET_CONDITION`, 끝내기 `CLEAR_CONDITION`)뿐이라 release 빌드는 기록하지 않는다. 조건은 폴더의 `condition.txt`에 남아 재부팅 뒤에도 이어진다. `condition_set`은 문을 연 뒤, `condition_clear`는 문을 닫기 전에 기록된다. 앞 앱 확인은 release 빌드에서는 객체조차 만들지 않고, `PACKAGE_USAGE_STATS` 권한은 debug 매니페스트에만 있다(release 병합 매니페스트에 없음을 `processReleaseMainManifest`로 확인).
- **크기·나이 상한**(`SignalLimits`, 기본값은 제안): 조각 64KB, 합계 512KB, 7일. 조각 이름은 `signal-000001.jsonl` 꼴이고, 합계를 넘으면 가장 오래된 조각부터 지우며 현재 조각은 지우지 않는다. 폴더의 다른 파일은 읽지도 지우지도 않는다. 쓰기 오류는 삼키고 세기만 한다(`SignalRecorder.failedCount`). 디스크 쓰기는 스레드 하나가 맡는다(폴러 잠금 안에서 불러도 파일을 기다리지 않는다).
- **무엇이 기록되나**: `service_start/stop`(서비스 onCreate/onDestroy), `boot_received`(`BOOT_COMPLETED`만), `poll_ok/fail`·`call_received`·`report_sent`(폴러의 `PollerObserver`), `clock_skew`(기기 시계 - 서버 시계, 처음 한 번과 1초 넘게 바뀔 때), `screen_on/off`·`net_available/lost`(서비스가 도는 동안 `SystemSignalWatchers`), `foreground_pkg_changed`(2초마다 사용 통계로 확인. **debug 빌드에서, 측정 조건이 정해져 있는 동안에만**. 사용 통계 접근 권한이 없어도 이 사건만 빠진다), `condition_set`(실험 조건 번호 1~5).
- **다리 장식기(호스트 #66이 끼운다)**: 호스트가 아직 없어 연결하지 않았다. `RecordingDisplayGate`(게이트가 참일 때만 `display_attached`), `RecordingHostPort`(보이던 호출 화면이 닫힐 때 `display_closed`), `SpeechSignalTap`(`speak()`부터 시작까지의 지연을 재서 `tts_start/done/error`). 모두 문장을 쥐지 않고 안쪽으로 그대로 넘긴다. `input_source_changed`는 사건 형식만 있고 만드는 쪽이 없다(기종별 감지는 U4 실측 이슈).
- **내보내기**: 요약 `SignalSummary.render(log.records())`(조건 구간별 표: 부팅~첫 폴링 성공, 폴링 성공/실패·시간, 네트워크·화면·앞 앱 시각표, 호출별 수신/부착/보고/음성 시각). 클립보드 복사(`SignalExport.copySummaryToClipboard`)와 로그 폴더의 `summary.txt`. 원본은 `adb pull`(폴더: 앱 전용 외부 저장소 `files/signals/`, 없으면 내부 저장소). 어느 쪽도 서버로 보내지 않는다(소스 훑기 시험이 네트워크·로그 사용이 없음을 지킨다). 조건 번호와 내보내기를 adb로 부르는 입구는 debug 빌드에만 있다.

  ```bash
  adb shell am broadcast -n kr.chilpari.board/.debug.DebugSignalReceiver -a kr.chilpari.board.debug.SET_CONDITION --ei no 2
  adb shell am broadcast -n kr.chilpari.board/.debug.DebugSignalReceiver -a kr.chilpari.board.debug.EXPORT_SIGNALS
  adb shell am broadcast -n kr.chilpari.board/.debug.DebugSignalReceiver -a kr.chilpari.board.debug.CLEAR_CONDITION
  adb pull /sdcard/Android/data/kr.chilpari.board/files/signals/ ./signals/
  ```

- **권한**: `ACCESS_NETWORK_STATE`(main, 승인 화면 없음)와 `PACKAGE_USAGE_STATS`(debug 매니페스트에만. 사용 통계 접근. 사람이 설정에서 허용해야 하고, 에뮬레이터는 `adb shell appops set kr.chilpari.board GET_USAGE_STATS allow`로 준다).
- **기기에서만 확인되는 것**(`needs-device-test`, 이 작업에서는 하지 않았다): 화면 켜짐/꺼짐·와이파이 끄기·다른 앱 전환이 실제로 해당 사건으로 기록되는지(에뮬레이터), 사용 통계 권한 부여 전후의 앞 앱 사건, 앱 전용 폴더 경로와 `adb pull`, 클립보드 복사, 입력 소스 사건이 실제 보드에서 올라오는지.

## 5개 조건 실험 모드 (`kr.chilpari.board.experiment`, #72)

U4 측정 도구의 실험 화면과 결과 표다(`docs/spec-poc2.md` 4-2). 규칙은 Android 클래스 없는 Kotlin이고 JVM에서 시험한다.

- **release에서 조건을 정하는 길**: 연결 설정 화면 맨 아래의 [측정 도구 (실험용)] 버튼 → `ExperimentActivity`(main 매니페스트, `exported=false`, intent-filter 없음). 외부에서 부를 수 있는 입구는 새로 만들지 않았다(debug 빌드의 adb 입구는 그대로). 화면에서 [실험 모드 켜기] → 조건 버튼(1~5) → 조건마다 할 일이 한 줄씩 나온다 → [이 조건 끝내기].
- **켜기 전에는 기록하지 않는다**: 모드를 켜기만 해서는 기록하지 않고(문이 닫혀 있다), 조건을 고르는 순간 `condition_set`과 함께 기록이 시작된다. 모드를 끄거나 조건을 끝내면 `condition_clear` 뒤로는 다시 아무것도 남지 않는다. 조건은 `condition.txt`에 남으므로 조건 4(재부팅)에서 프로세스가 죽어도 이어지고 화면을 다시 열면 같은 상태로 보인다(`ExperimentController`).
- **결과 표**: `ResultTable.render(별칭, log.records())`가 조건 1~5 구역을 가진 마크다운을 만든다. 자동 칸(수신, 화면 부착, 음성 시작/끝·합성 지연, 보고 순서, 조건별 사실: ② 앞 앱, ③ 입력 신호, ④ 부팅→서비스 시작·첫 폴링·수신, ⑤ 끊김·복구·복구 뒤 수신)은 계산하고, 사람만 아는 칸(소리 들림, 화면에 보임, 교사 화면 칩, ②의 오버레이 권한)은 항상 빈칸이다. 기록에 없는 자동 칸은 '-', 한 번도 시작하지 않은 조건의 칸은 빈칸이다. 호출을 보낸 시각은 보드가 모르므로 '수신까지 걸린 시간'은 표에 없다. 입력은 `SignalRecord`와 `BoardAlias`뿐이라 이름·문장·토큰·주소가 들어올 길이 없다.
- **기기 별칭**: `BoardAlias.forSdk(Build.VERSION.SDK_INT)`로 'A11 보드'·'A13 보드'를 만든다(모델명·일련번호를 읽지 않는다). 모르는 버전이면 별칭 없이 자리표시 문구가 나온다.
- **내보내기**: [결과 표 복사](클립보드), [결과 표를 파일로 저장](로그 폴더의 `result-table.md`, `adb pull`용). 서버로 보내지 않는다. 빈 템플릿은 `docs/poc2-results.md`이고 `ResultTable.template()`과 같아야 한다(시험이 비교한다. 형식을 바꾸면 이 파일을 다시 만든다).
- **한계**: 앞 앱(②)과 입력 신호(③)는 release에서 사건이 만들어지지 않아 '-'이다(앞 앱 확인은 debug 한정, 입력 감지는 만드는 쪽이 아직 없다). 실제 보드·에뮬레이터에서 조건을 일으키는 시나리오 스크립트와 화면 동작은 `needs-device-test`다.

## 음성 점검 도구 (`kr.chilpari.board.voicecheck`)

U4의 음성 점검(`docs/spec-poc2.md` 4-3, 이슈 #73)이다. 규칙은 Android 클래스 없는 Kotlin이고 JVM에서 가짜 엔진·가짜 시계로 시험한다(Robolectric은 쓰지 않는다). 화면은 **debug 빌드에만** 있다(`VoiceCheckActivity`, `src/debug`. main 매니페스트·소스에 없고 `VoiceCheckReachabilityTest`가 글자로 지킨다).

- **목록**: `InventoryLoader`가 엔진을 하나씩 조회하고(엔진이 8초 안에 답하지 않으면 초기화 실패로 적고 다음으로), `VoiceInventory`가 엔진 패키지, 기본 엔진 여부, 한국어 음성의 로캘·`isNetworkConnectionRequired`·설치 여부·품질·지연 등급, '읽기에 씀' 표시를 표로 만든다.
- **시험 문장**(`CheckSentences`): 받침 많은 이름, 받침 없는 이름, 낯선 이름(2·4글자, 겹받침), 반 전체, 긴 장소, 번호만. 이름은 `core/pseudonym.js`의 가명 성 글자로 시작하는 가명뿐이다. 문장 규칙은 `core/tts-text.js`와 같고, JS가 만든 픽스처 `voicecheck/voice-check-sentences.json`을 `tools/voice-check-sentences.test.mjs`(JS)와 Kotlin 시험이 각각 대조한다.
- **읽기 측정**(`VoiceCheckRunner`): 읽는 음성은 `VoiceSelector`가 고른 것(한국어·기기 안·설치됨)뿐이라 네트워크 음성은 목록에는 보여도 읽지 않는다. 문장마다 N번 읽어 `speak()`~시작 지연과 시작~끝 길이를 재고, 문장을 넘길 때와 끝날 때의 연결 상태로 `online`/`offline`/`mixed`를 줄에 적는다. 끈 뒤 비교(`OfflineComparison`)는 `offline` 줄만 센다. 네트워크가 정말 꺼져 있었는지와 소리·발음은 사람이 확인한다(안내 문구 `OfflineGuide`).
- **기록과 내보내기**: 지연은 신호 기록기의 허용 형식(`tts_start/done/error`, 시험용 가짜 호출 ID `c0`+번호의 앞 8자)으로만 `SignalHub.sink`에 보내므로 측정 조건이 정해져 있을 때만 파일에 남는다. 결과 표(`VoiceCheckReport`)는 문장 번호(`heavy-1` 등)·엔진 패키지·허용된 모양의 음성 이름·숫자·상태 코드만 담고, 문장 글자와 이름은 들어올 길이 없다. 복사는 클립보드뿐이다(서버·파일 없음).
- **열기**: `adb shell am start -n kr.chilpari.board/.debug.VoiceCheckActivity` → 목록 → (엔진 바꾸기) → 읽기 → 결과 복사.
- **기기에서만 확인되는 것**(`needs-device-test`): 실제 엔진 목록·`Voice` 등급 값, 실제 발음·음량, 네트워크를 끊은 실제 재생, 보드의 한국어 음성 유무.

## 시험 기기 순서

1. 연결된 실제 폰(`adb`). 첫 번째 자동 시험 기기다.
2. 에뮬레이터: Android 11 = `Pixel_4_API_30`, Android 13 = `Pixel_6_Pro_API_33`.

이 Mac에는 `cmdline-tools`가 없어 `avdmanager`·`sdkmanager`를 쓸 수 없다. AVD를 새로 만들거나 시스템 이미지를 받는 일은 사람이 Android Studio의 SDK Manager에서 한다. 이미 있는 AVD는 `emulator -avd <이름>`으로 켤 수 있다.

## 기기·에뮬레이터 스모크 (#57)

`tools/android/emu-smoke.sh`가 디버그 APK를 설치하고 앱이 뜨는지만 본다(시나리오는 이 위에 쌓인다: `tools/android/lib.sh`). 에뮬레이터를 헤드리스로 켜고(`-no-window -no-audio -no-snapshot`) `adb wait-for-device`와 `sys.boot_completed`를 기다린 뒤 설치, 실행, `uiautomator dump`로 첫 화면 글자(기본 `칠판을 학교에 연결합니다`) 확인, `logcat`에 `FATAL EXCEPTION`·ANR이 없음을 확인한다. 아무것도 내려받거나 설치하지 않는다. `adb`·에뮬레이터·AVD가 없으면 무엇을 설치해야 하는지 알리고 종료 코드 2로 끝난다.

```bash
cd android && ./gradlew assembleDebug && cd ..          # 먼저 APK
tools/android/emu-smoke.sh                               # 기본: Pixel_4_API_30(Android 11), Pixel_6_Pro_API_33(Android 13) 차례로
tools/android/emu-smoke.sh --device Pixel_6_Pro_API_33:33 --boot-timeout 420
tools/android/emu-smoke.sh --dry-run                     # 기기에 아무것도 하지 않고 계획만
```

- **대상**: `--device`는 여러 번 쓸 수 있다. AVD 이름(뒤에 `:API`를 붙이면 실제 API가 같은지도 확인), `running`(이미 켜진 에뮬레이터 하나, CI), `phone`.
- **안전 규칙**: 모든 adb 호출은 `adbx`(`lib.sh`)를 거쳐 `-s <일련번호>`가 붙고, 에뮬레이터 대상은 `emulator-숫자`만 허용한다(다른 기기가 연결돼 있어도 거기에는 아무 명령도 가지 않는다). 이미 켜져 있는 같은 AVD는 그대로 쓰고 끄지 않는다. 우리가 켠 에뮬레이터만 PID로 끈다(먼저 `emu kill`, 그다음 `kill`).
- **결과**: `build/emu-smoke/summary.md`(대상, API, 통과 여부)와 대상별 폴더(`smoke.txt`, `ui.xml`, `first-screen.png`, `logcat.txt`, `emulator.log`). 종료 코드: 0 통과, 1 확인 실패, 2 사용법·환경 오류, 3 부팅 실패. 앱 데이터는 끝에 지운다(`--uninstall`이면 앱도).
- **폰(`--device phone`)은 사용자의 개인 기기다.** 사용자의 허락을 받은 뒤 `ANDROID_SERIAL=<값> tools/android/emu-smoke.sh --device phone --confirm-phone`으로만 돈다(`--confirm-phone`이 없으면 폰에 아무 명령도 보내지 않는다). 캡처와 `uiautomator dump`는 우리 앱이 앞에 있을 때만 하고(아니면 실패로 알린다), 전체 `logcat`은 저장하지 않으며(우리 앱 프로세스와 우리 앱의 충돌 기록만), 시험이 준 알림 권한은 끝에 되돌리고, 기기의 임시 파일을 지운다. 잠금·알림 같은 폰의 사용자 설정은 바꾸지 않는다. 일련번호·모델명은 출력과 파일에 남지 않는다(결과표에는 `Android 15 폰`처럼만 적는다). **이 저장소의 작업에서는 폰 모드를 돌리지 않았다**(사용자의 허락이 필요하다).
- **시험**: `tools/android/emu-smoke.test.mjs`(`npm test`)가 인자·안내 문구·기기 방패·켜고 끄는 규칙을 가짜 adb·에뮬레이터(`fake-adb-kit.mjs`)로 확인한다. 실제 부팅은 이 Mac과 CI의 실행 결과다.
- **CI**: `.github/workflows/android-emulator.yml`(수동 실행과 `android/**`·`tools/android/**` 변경 시). x86_64 이미지와 KVM으로 API 30·33에서 `--device running`을 돌리고 `build/emu-smoke`를 아티팩트로 올린다. 외부 액션은 커밋 SHA로 고정했고 비밀을 쓰지 않으며 필수 검사가 아니다(느리고 흔들릴 수 있어서). 시스템 이미지는 CI 러너가 내려받는다(이 저장소의 스크립트가 받는 것이 아니다).

## 기기·에뮬레이터 시나리오 스위트 (#69)

`tools/android/scenarios/run.sh`가 가짜 보드 서버(이 Mac의 루프백, 포트는 실행 때 정해짐)와 연결된 기기로 사람이 하던 확인을 13개 시나리오로 돌린다. 합격은 가짜 서버의 보고 기록(`/admin/reports`)과 호출 화면의 글자(WebView 원격 점검)로 `scenarios/judge.mjs`가 정한다: `DISPLAYED`가 화면 확인 없이 기록됨, 같은 호출·단계의 보고가 성공 뒤에 또 있음, 만료 호출의 보고·표시, 자동 닫힘·터치 뒤의 보고, 화면이 꺼진 동안의 `DISPLAYED`는 실패다.

```bash
cd android && ./gradlew assembleDebug && cd ..                 # debug APK(가짜 TTS 엔진·원격 점검이 debug에만 있다)
tools/android/scenarios/run.sh                                  # Android 11 -> 13 에뮬레이터 차례로, 시나리오 전부
tools/android/scenarios/run.sh --device Pixel_4_API_30 --only 1,2,9
tools/android/scenarios/run.sh --dry-run                        # 계획만
```

- **CI**: `.github/workflows/android-scenarios.yml`(수동 실행과 매일 밤). 에뮬레이터 API 30·33에서 `run.sh --device running`을 돌리고 `build/scenarios`를 올린다. 필수 검사가 아니고 비밀이 없으며 GitHub에서는 아직 한 번도 돌려 보지 못했다.
- **시나리오**: 1 호출 전 과정(자동 닫힘·터치 뒤 보고 없음) / 2 다른 앱이 앞에 있을 때(오버레이 권한 있음·없음, 앱 화면이 앞) / 3 서비스 죽음과 되살아남(`am kill`은 포그라운드 서비스를 못 죽임을 확인, 앱 프로세스 종료는 debug 전용 입구 `DebugKillReceiver`로: `am crash`는 렌더러만 죽이고 `run-as kill`은 권한 거부), 같은 호출이 다시 뜨지 않음 / 4 네트워크 복구(끊긴 동안 만료된 호출은 안 뜸, 만료 전 호출은 뜸) / 5 알림 권한 거부(Android 13 이상) / 6 `bad_token` / 7 화면 꺼짐·켜짐과 Doze 강제 / 8 렌더러 종료 복구(`Page.crash`) / 9 소리 이중 발생 없음(가짜 TTS 엔진이 받은 문장 횟수 = `ALERT_REPEAT`) / 10 `adb reboot`(에뮬레이터만, 폰 제외) / 11 앱 모드 대기 화면의 급식·일정(가짜 NEIS 응답이 대기 중에 보이고, 호출이 오면 호출 화면이 우선하며 보고가 정상, 서버에 NEIS 설정이 없으면 급식만 숨고 호출은 정상, 토큰이 로그·화면·보고 기록·서버 로그에 없음. 시스템 설정을 바꾸지 않아 폰에서도 돈다). / 12 앱 모드 한 화면(2026-12-20 새 보드 화면 기준: 주간 시간표 표의 요일·교시 머리글·가짜 과목·오늘 열 강조를 DOM 클래스로 확인, 지금 카드와 오늘 하루 카드(종 시간이 없으면 `오늘 N교시`, 주말은 오늘 학사일정, 가짜 종 시간을 주면 `지금 · N교시`·종료까지 분·지난/지금/다음 칸·표의 지금 칸), 급식·일정 칸이 같은 화면에, 공지는 올린 날짜 chip과 함께, 번호가 바뀔 때만 `boardInfo`를 다시 불러 10초 안에 나타나고 지우면 사라짐, 다른 학급 공지는 안 보임, 호출이 오면 호출 화면이 우선하고 닫힌 뒤 대기 화면이 복귀, 가짜 서버가 말하는 오늘을 평일·토요일로 옮겨 본 주말의 다음 주 기본, 토큰·가짜 NEIS 키가 로그·화면·보고 기록·서버 로그에 없음. 가짜 서버의 시계만 옮기고 기기 설정은 바꾸지 않아 폰에서도 돈다). / 13 연결 코드 파일 가져오기(#81: 시스템 파일 선택창, 확인 창, 취소, 실패 안내. 폰은 건너뜀) / 14 칠판 QR 연결 / 15 서비스 감시 알람(#123: 다른 앱이 앞인 채 debug에서만 열린 서비스를 `am stopservice`로 내리고 프로세스를 죽여 '재시작 예약 없음, 화면도 안 뜸'을 만든 뒤, 오버레이 권한 없이 감시 알람이 2분 반 안에 서비스를 되살리고 새 호출을 받는지)
- **순서**: (허락받은) 폰 -> 이미 켜진 에뮬레이터(`running`) -> Android 11 -> Android 13. 결과표에는 `Android 15 폰`, `A11 에뮬레이터`, `A13 에뮬레이터`로만 적는다(일련번호·모델명 없음). 폰은 `ANDROID_SERIAL=<값> tools/android/scenarios/run.sh --device phone --confirm-phone`으로만 돌고(사용자의 허락이 있을 때), 폰 화면 캡처는 우리 앱이 앞에 있을 때만, 다른 앱 시나리오는 설정 앱 대신 홈 화면을 쓴다. 폰에서 바꾼 TTS 기본 엔진·권한은 끝에 되돌리고 앱을 지운다.
- **결과**: `build/scenario-report/report.md`(시나리오 x 대상 표와 확인별 상세), 대상별 `result.json`, 실패한 시나리오의 `logcat.txt`·`reports.json`·`screen.png`(가명 데이터만 나온다).
- **debug 입구**(release에는 없다): 가짜 TTS 엔진(`FakeTtsService`, 문장은 길이만 세고 버림), WebView 원격 점검(`FLAG_DEBUGGABLE`일 때만), 가짜 서버의 로컬 `http` 연결 코드 저장(같은 플래그, 로컬 호스트 3개만). 시험: `ConnectionCodeLocalCleartextTest`, `FakeTtsTest`.
- **시험**: `tools/android/scenarios/scenarios.test.mjs`(`npm test`)가 adb 방패, 판정 표, 실행 계획·기기 선택, 결과표를 확인한다. 실제 실행 결과는 PR 본문의 표를 본다.
- **한계**: 에뮬레이터는 `-no-audio`라 소리는 문장 횟수로만 본다. 호출 화면 캡처는 에뮬레이터(swiftshader)에서 WebView 내용이 비어 보일 수 있어서 글자는 DOM으로 확인한다. 실제 소리·HDMI·보드 펌웨어의 프로세스 정리·부팅 자동 시작은 보드에서 사람이 본다(`needs-device-test`).

## 기기 선택

`adb devices`로 한 대만 연결돼 있으면 `adb` 명령이 그 기기를 그대로 쓴다. 여러 대면 환경 변수로 고른다.

```bash
ANDROID_SERIAL=<adb devices에 나온 값> adb install -r app/build/outputs/apk/debug/app-debug.apk
```

일련번호와 모델명은 저장소에 쓰지 않는다(이슈, PR, 문서 포함).

## 릴리스 서명 (#70)

- 버전은 `gradle/libs.versions.toml`의 `versionCode`·`versionName` 한 곳에서만 정한다.
- `app/build.gradle.kts`는 Gradle 속성 `chilpariKeystoreFile`, `chilpariKeystorePassword`, `chilpariKeyAlias`, `chilpariKeyPassword`(환경변수 `ORG_GRADLE_PROJECT_*`)가 **모두 있을 때만** release에 서명하고, 모두 없으면 서명하지 않은 APK를 만든다. 일부만 있으면 빌드가 실패한다. 로컬·CI 디버그 빌드는 비밀이 필요 없다.
- 서명 빌드와 점검은 `tools/android-release.sh`, 비밀 없는 일회용 키 시험은 `tools/android-release-selftest.sh`(CI가 실행). 절차는 `docs/android-release.md`.
- 인터넷이 안 되는 곳에서 서명 없는 release를 확인하려면 lint 검사를 건너뛴다: `./gradlew --offline assembleRelease -x lintVitalAnalyzeRelease -x lintVitalReportRelease -x lintVitalRelease` (CI에서는 그대로 돈다).

## 앱 화면 폴백과 B4 앱 값 (#66, #68)

- **오버레이 권한이 없을 때**: `HostController`가 오버레이 대신 앱 화면(`MainActivity`)의 틀에 같은 WebView를 붙인다. 틀은 `host/ActivitySlot`(글루, 메인 스레드)이 `onResume`/`onPause`에 건네고, 글루 `ActivityWebViewPort`가 `ActivityPort`를 구현한다. 앞/뒤가 바뀔 때 서비스가 `MainThreadHost.refresh()`를 부른다. 판단은 모두 `HostController`(JVM 표 시험: `HostActivityFallbackTest`)에 있고 거짓 도달 금지 규칙은 3-4(`docs/spec-poc2.md`)에 적었다. 매니페스트에는 새 구성요소가 없다(`MainActivity`에 `configChanges`만 더해 회전에도 다시 만들지 않는다).
- **연결 설정 열기**: 서비스가 백그라운드에서 화면을 여는 것이 막힐 수 있어 `host/SettingsOpenPlan`이 곧바로 열기·알림 중에서 고른다(`AndroidSettingsOpener`).
- **B4 앱 값**: `appinfo/AppInfoAssembler`가 `AppFacts`(앱 버전·Android 버전·API 레벨·권한 세 가지·음성 상태·표시 방식)만 `AppInfo`로 옮긴다. 토큰·주소를 읽는 곳을 참조하지 않음을 소스 훑기 시험이 지킨다. 음성 상태는 `NativeSpeech.voiceState()`(엔진 준비와 한국어 기기 음성 유무).
- **권한 안내**: `platform/PermissionGuide`(판단)·`PermissionGuidePresenter`(화면 규칙)·`AndroidPermissions`(글루). 연결 설정 화면 아래 '권한 안내'가 권한이 없는 항목에 한 줄 안내와 [설정 열기]를 보이고, 설정 화면이 없는 기종이면 그 사실을 보인다. 설정에서 돌아오면(`onResume`) 다시 읽는다.

