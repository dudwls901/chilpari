# android — U3 네이티브 보드 앱 (PoC-2)

WebView(시스템 것) + 포그라운드 서비스 구조의 보드 앱이다(`docs/spec-poc2.md` 3-1). 지금은 빈 Activity와 서비스를 올릴 자리만 있는 골격이다. 이후 이슈가 폴러, 다리, 소리·음성, 부팅 자동 실행을 올린다.

- 모듈 하나(`app`), Kotlin, `minSdk 30`(Android 11), `applicationId`는 `kr.chilpari.board`(일반 이름).
- 버전은 `gradle/libs.versions.toml` 한 곳에서 정한다. 외부 의존성은 꼭 필요한 것만 둔다(시험용 JUnit, 이후 Robolectric·androidx.test). OkHttp, Compose, DI 프레임워크, `androidx.webkit`은 쓰지 않는다(이유: spec-poc2.md 3-1, 3-3).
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
./gradlew assembleDebug testDebugUnitTest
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

## 다리 객체 (`kr.chilpari.board.bridge`)

보드 화면(WebView)이 `window.ChilpariBoardBridge`로 부르는 열한 함수(`docs/spec-poc2.md` 3-3)다. 규칙은 순수 Kotlin `BridgeCore`에 있고(JVM에서 시험), `BoardBridge`는 `@JavascriptInterface`를 단 얇은 껍데기다. WebView에 심는 일(`addJavascriptInterface(BoardBridge(core), BoardBridge.NAME)`)은 호스트 이슈(#66)가 한다.

- **포트**(`BridgePorts.kt`): `DisplayGate`(호스트의 '창이 보이고 그려졌다', 비동기·한 번 답), `SpeechPort`(`speak`/`stop`, 음성 이슈), `HostPort`(`setCallVisible`/`openSettings`), `AppInfoPort`, `ScreenSettingsSource`(`SettingsStore.readForScreen()`을 감쌈), `PollerPort`(`BoardPollerPort`가 `BoardPoller`를 감쌈). 음성 엔진은 상태가 바뀔 때 `BridgeCore.onSpeechEvent(callId, state)`를 부른다.
- **인자 검사**: 호출 ID는 32자 소문자 16진수, `repeat` 1~5, 문장은 비어 있지 않고 300자 이하(넘으면 자르지 않고 무시), 순번은 0 이상 정수. 잘못된 것은 조용히 무시하고 `bad_arg`만 로그에 남긴다. 포트가 예외를 던져도 화면에는 전하지 않는다(`port_error`).
- **토큰·주소 없음**: 설정은 `ScreenSettings`(학년·반·순번)만 받는다. `getAppInfo`는 정해 둔 여섯 항목만, 화면이 읽는 것과 같은 모양(`[A-Za-z0-9 ._+-]{1,40}`)일 때만 싣는다. 로그에는 호출 ID 앞 8자와 코드만 있다.
- **`DISPLAYED` 게이트**: `reportShown` → 폴러가 건넨 호출인지 확인(`onScreenClaimsShown`) → `DisplayGate`에 물음 → 참일 때만 `onDrawConfirmed`. 거짓이거나 답이 없으면 서버에는 `RECEIVED`까지만 남는다. 같은 호출은 한 번만 넘기고, 화면이 다시 뜨면(`pageReady`) 이전 화면을 위해 기다리던 확인은 버린다.
- **사건 큐**: poll 사건(최신 상태 하나만, `calls`는 보존, 재로드 때 다시 건넴)은 폴러가 쌓고, 다리는 `speech` 사건만 최대 32개 쌓는다. `takeEvents()`는 둘을 합쳐 준다.
- **시험**: `BridgeArgsTest`(표면 열한 개·인자 표), `BridgeGateTest`(게이트 참/거짓/지연/두 번/재로드, 진짜 폴러와 가짜 서버에서 서버가 받은 보고로 판정), `BridgeEventsTest`, `BridgeSecrecyAndFixtureTest`(가짜 토큰을 흘려 응답·로그 검색, 예시 파일 일치). 예시 파일은 복사하지 않고 `tools/fixtures/bridge-samples.json`을 작업 폴더에서 위로 올라가며 찾아 읽는다(화면 시험과 같은 파일, CI도 같은 저장소 배치). Robolectric은 쓰지 않았다(오프라인 캐시에 없음). `@JavascriptInterface` 주석은 반사로 확인한다.

## 시험 기기 순서

1. 연결된 실제 폰(`adb`). 첫 번째 자동 시험 기기다.
2. 에뮬레이터: Android 11 = `Pixel_4_API_30`, Android 13 = `Pixel_6_Pro_API_33`.

이 Mac에는 `cmdline-tools`가 없어 `avdmanager`·`sdkmanager`를 쓸 수 없다. AVD를 새로 만들거나 시스템 이미지를 받는 일은 사람이 Android Studio의 SDK Manager에서 한다. 이미 있는 AVD는 `emulator -avd <이름>`으로 켤 수 있다.

## 기기 선택

`adb devices`로 한 대만 연결돼 있으면 `adb` 명령이 그 기기를 그대로 쓴다. 여러 대면 환경 변수로 고른다.

```bash
ANDROID_SERIAL=<adb devices에 나온 값> adb install -r app/build/outputs/apk/debug/app-debug.apk
```

일련번호와 모델명은 저장소에 쓰지 않는다(이슈, PR, 문서 포함).
