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
