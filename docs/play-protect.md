# 칠판 앱 설치 때 Play 프로텍트 경고 (조사 2026-12-30)

칠판 앱(APK)을 공개 GitHub Release에서 받아 직접 설치하면, Android 13 칠판에서 Google Play 프로텍트가 "유해한 앱일 수 있습니다" 창을 띄운다. 여기서 `확인`을 누르면 설치가 막히고, 그 뒤 설치가 멈춰 칠판을 다시 켜야 풀렸다(현장 확인). 이 문서는 왜 뜨는지, 앱에서 바꿀 것, 개발자가 할 일, 학교 관리자에게 알릴 말을 적는다.

> 이 문서는 조사와 제안이다. 앱 코드는 바꾸지 않았다. 아래 "개발자가 할 일"은 사용자(개발자)가 직접 해야 한다. Claude는 계정을 만들거나 양식을 내지 않았다.

## 1. 왜 뜨나

Play 프로텍트는 스토어 밖에서 설치하는 앱을 설치 순간에 검사한다. 처음 보는 앱이면 코드 검사를 권하고, 위험 신호가 있으면 경고나 차단 창을 띄운다([Google: 실시간 코드 검사 도입](https://blog.google/intl/ko-kr/company-news/technology/enhanced-google-play-protect-real-time-scanning/), [개발자용 경고 안내](https://developers.google.com/android/play-protect/warning-dev-guidance)).

우리 앱에 해당하는 것:

| 원인 | 우리 앱 | 근거 |
|---|---|---|
| 처음 보는 앱, 설치 수가 적음 | 그렇다(학교 몇 곳, 칠판 수십 대) | "Play Protect hasn't seen this app before" 경고는 처음 보는 앱에 뜬다([경고 안내](https://developers.google.com/android/play-protect/warning-dev-guidance)) |
| 알려지지 않은 개발자 | 그렇다(개발자 인증·패키지 등록을 하지 않았다) | 개발자 인증은 아직 우리 칠판에 강제되지 않지만, 등록하지 않은 앱은 신뢰 근거가 없다(3절) |
| 민감한 권한 조합 | 아래 표 | Google은 권한을 최소로 하라고만 하고, 어느 권한이 얼마나 점수를 올리는지는 공개하지 않는다 |
| 오래된 targetSdk | 아니다(targetSdk 35) | Android 13에서는 targetSdk 31 미만일 때 "오래된 버전용 앱" 경고가 뜬다([경고 안내](https://developers.google.com/android/play-protect/warning-dev-guidance)) |
| SMS·알림 접근·접근성 서비스 | 쓰지 않는다 | 브라우저·파일 관리자로 설치하는 앱이 이 권한을 쓰면 일부 나라에서 아예 막는다(같은 문서). 우리는 해당 없음 |

### 권한별 추정 (Google 공식 목록이 아니라 일반적인 악성 앱 모습과 비교한 추정)

| 권한 (`android/app/src/main/AndroidManifest.xml`) | 위험 신호로 보일 가능성 | 쓰는 곳 |
|---|---|---|
| `REQUEST_INSTALL_PACKAGES` | **높음.** 다른 APK를 받아 설치하는 "드로퍼"의 대표 권한 | 설정 화면 `[새 버전 설치]` |
| `SYSTEM_ALERT_WINDOW` | **높음.** 다른 앱 위에 화면을 덮는 사기 앱이 쓰는 권한 | 호출 화면 오버레이(#66), 없으면 Activity로 대체 |
| `USE_EXACT_ALARM` | 중간. Play에서는 알람·달력 앱에만 허용하는 권한 | 서비스 감시 알람(#123) |
| `RECEIVE_BOOT_COMPLETED`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `FOREGROUND_SERVICE_SPECIAL_USE`, `WAKE_LOCK` | 하나씩은 낮음. 위 두 권한과 함께 "부팅 때 켜져 계속 살아 있고, 덮어쓰고, 설치하는 앱"이라는 모양이 된다 | 상시 서비스, 부팅 재시작 |
| `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, TTS `queries` | 낮음 | |

결론: 경고의 주된 이유는 "처음 보는 앱 + 등록되지 않은 개발자"이고, 권한 조합이 그 위에 점수를 더하는 것으로 본다. 권한을 줄여도 경고가 반드시 없어진다는 보장은 없다.

## 2. 앱에서 바꿀 것 (제안, 이번 PR에서는 바꾸지 않음)

| 제안 | 잃는 것 | 판단 |
|---|---|---|
| A. `REQUEST_INSTALL_PACKAGES`를 빼고, `[새 버전 설치]`가 브라우저로 고정 주소(`is.gd/chilpari`)를 열게 한다. 설치는 브라우저가 받은 APK로 시스템이 한다 | 앱 안 설치 세션(진행 표시, 결과 수신 `InstallResultReceiver`), 받은 APK의 sha256 확인(브라우저가 받으므로). 관리자는 "받기 → 열기 → 설치"를 한 번 더 누른다 | **가장 효과가 클 것으로 본다.** 단, 2026-12-26 결정(앱 안 설치)을 바꾸는 일이라 사용자 결정이 필요하다. 관리자 흐름 단계가 늘어난다 |
| B. `USE_EXACT_ALARM`을 빼고 `SCHEDULE_EXACT_ALARM`의 `maxSdkVersion`을 없앤다 | Android 13까지는 설치 때 자동 허용이라 우리 칠판(Android 11·13)은 그대로다. Android 14 이상 칠판에서는 사람이 허용해야 하고, 없으면 감시 알람이 부정확 알람으로 떨어진다 | 작은 변경. 해 볼 만하다 |
| C. `SYSTEM_ALERT_WINDOW`를 뺀다 | 다른 앱을 쓰는 중에 호출 화면이 위에 뜨지 않는다(서비스가 Activity를 띄우는 것은 Android 10 이상에서 막힌다). 호출 앱의 핵심 기능 | **하지 않는다** |
| D. 부팅·배터리·포그라운드 서비스 권한을 뺀다 | 칠판을 켰을 때 자동으로 서지 않고, 몇 시간 뒤 꺼진다 | **하지 않는다** |

A와 B는 효과를 숫자로 확인할 방법이 없다(Google이 기준을 공개하지 않음). 하게 되면 칠판에서 "바꾸기 전/후 경고 문구"를 비교해 기록한다.

## 3. 개발자 인증(2026~2027)은 우리 설치에 영향이 있나

**있다. 2027년 1월부터 차례로, 늦어도 2027년 3월 1일 전에 준비해야 한다.**

- Google은 인증된 Android 기기(Play 프로텍트 인증, Android 8 이상)에서 **인증된 개발자가 등록한 앱만 설치·업데이트**되게 바꾸고 있다([개발자 인증](https://developer.android.com/developer-verification), [FAQ](https://developer.android.com/developer-verification/guides/faq)).
- 2026-09-30: 브라질·인도네시아·싱가포르·태국에서, 정해진 스토어 7곳에서 받는 설치에만 적용. 웹에서 받아 직접 설치하는 것은 아직 검사하지 않는다(FAQ).
- 2026-11-19 발표: **2027년 1월 세계 출시 시작**, "몇 달에 걸쳐 모든 나라, 모든 설치 경로"로 넓힌다([Google 블로그 2026-11-19](https://developer.android.com/blog/posts/android-developer-verification-2027)). 스토어 운영자용 안내는 **2027-03-01을 준비 목표일**로 두고 개발자에게 그때까지 등록하라고 권한다([배포자 안내](https://developer.android.com/developer-verification/guides/distributor-resources)).
- 한국만 따로 적힌 날짜는 없다. "모든 나라"에 한국이 들어가므로 **2027년 1월 이후 언제든 적용될 수 있다**고 보고 2027-02 말까지 끝낸다.
- 적용되면 등록하지 않은 칠판 앱은 브라우저로 받아도, 앱 안 `[새 버전 설치]`로도 **설치·업데이트가 실패**한다. 피하는 길은 기기마다 "고급 흐름"(개발자 모드 → 재부팅 → 하루 기다림 → 지문/PIN)이나 adb뿐이라 학교에 시킬 수 없다(FAQ).
- 이미 깔린 앱이 지워진다는 말은 없다. 막히는 것은 새 설치와 업데이트다.
- 칠판이 "인증된 기기"인지는 칠판마다 다르다. Play 프로텍트 창이 뜬다는 것은 Google Play 서비스가 있다는 뜻이다. 확인: 칠판의 Play 스토어 → 프로필 → 설정 → **정보** → `Play 프로텍트 인증`([Google 도움말](https://support.google.com/googleplay/answer/2812853?hl=ko)). 인증되지 않은 기기면 개발자 인증 검사가 돌지 않는다. 그래도 학교마다 칠판이 달라 등록은 해 둔다.
- 첫 단계(2026-09) 설명에는 "스토어 밖 배포는 휴대폰·태블릿 형태에만 적용"이라는 문장이 있다(FAQ). 전자칠판이 어디에 드는지는 Google이 밝히지 않았다. 기대지 않는다.

### 계정 종류 비교

| 길 | 비용 | 개발자가 낼 것 | 효과 | 우리에게 |
|---|---|---|---|---|
| **Android Developer Console, 전체 배포 계정** | **1회 25달러** | 정부 발급 사진 신분증, 주소 증빙, 이메일·전화 인증(개인). 약 10분 | 설치 수 제한 없음. 패키지 `kr.chilpari.board` 등록 | **추천** |
| Android Developer Console, 제한 배포 계정(학생·취미) | 무료, 신분증 없음 | 2단계 인증 구글 계정, 결제 프로필(이름·주소), 연락 이메일 | **기기 50대까지**, 기기마다 QR·링크로 승인받는 절차 | 학교 한 곳 칠판만 해도 수십 대라 맞지 않는다. 시험용으로만 |
| Play Console 가입(출시는 안 함) | 1회 25달러 | 신분증 등(전체 배포와 비슷) | Play Console 안에서도 스토어 밖 앱을 등록할 수 있다 | 칠판은 Play 로그인을 쓰지 않으므로 Play 출시 이점이 없다. ADC 하나면 된다 |
| 고급 흐름·adb | 무료 | 칠판마다 설정 | 등록 없이 설치 | 학교에 시킬 수 없다 |

출처: [전체 배포](https://developer.android.com/developer-verification/guides/full-distribution), [제한 배포](https://developer.android.com/developer-verification/guides/limited-distribution), [ADC 안내](https://developer.android.com/developer-verification/guides/android-developer-console), [FAQ(25달러, 50대)](https://developer.android.com/developer-verification/guides/faq).

개발자 인증을 하면 Play 프로텍트의 "처음 보는 앱" 경고가 사라진다는 공식 문장은 찾지 못했다. 둘은 다른 장치다. 인증은 2027년에 설치가 막히지 않게 하는 것이고, 경고는 아래 4절의 이의 제기로 따로 다룬다.

## 4. 개발자가 할 일 (순서대로)

### 4-1. 지금: Play 프로텍트 이의 제기 (무료)

1. 최신 `chilpari-board.apk`를 [VirusTotal](https://www.virustotal.com/)에 올리고 결과 화면의 SHA-256을 복사한다(APK에는 학교 정보·학생 정보가 없다. 이미 공개 Release에 있는 파일이다).
2. [Play 프로텍트 이의 제기 양식](https://support.google.com/googleplay/android-developer/contact/protectappeals)을 연다(구글 로그인 권장).
3. 이메일, 패키지 이름 `kr.chilpari.board`, 1의 SHA-256, 개발자 이름(선택)을 넣는다.
4. "추가 정보"에 쓸 말(예): 학교 전자칠판에 학생 호출을 띄우는 무료 앱. 공개 저장소 주소. 각 권한을 쓰는 이유(오버레이=호출 화면, 설치 권한=사람이 누를 때만 새 버전 설치, 부팅·포그라운드 서비스=칠판을 켜면 서버 조회). SMS·접근성·알림 접근을 쓰지 않음.
5. 제출 → 확인 메일의 링크를 누른다(누르지 않으면 늦어진다고 양식에 적혀 있다). 결과 답장은 오지 않을 수 있다. 새 버전마다 해시가 바뀌므로 경고가 다시 뜨면 그 버전으로 다시 낸다.

### 4-2. 2027-02 말까지: 개발자 인증 + 패키지 등록 (25달러)

1. 쓸 구글 계정에 2단계 인증을 켠다.
2. [Android Developer Console](https://android.google.com/developerconsole) → 계정 만들기 → **전체 배포(Full distribution)**, **개인** 선택.
3. 이름·주소, 신분증 사진(여권·주민등록증·운전면허증 중 화면이 받는 것), 주소 증빙(공과금 고지서 등), 이메일·전화 인증번호를 넣고 25달러를 결제한다.
4. 인증이 끝나면 **Packages(패키지)** → 패키지 이름 `kr.chilpari.board` 입력.
5. 키: 릴리스 서명 인증서의 SHA-256 지문을 넣는다(`docs/android-release.md` 1절에서 메모한 값, GitHub 변수 `CHILPARI_CERT_SHA256`과 같은 값). 상태가 `In review`가 된다.
6. 소유 증명: 콘솔이 주는 조각 파일을 APK의 `assets/`에 넣고 **릴리스 키로 서명**해 올린다. 키는 GitHub Secret과 개발자 백업에만 있으므로, 개발자 Mac에서 백업 keystore로 서명하거나 릴리스 워크플로우에 증명용 빌드를 한 번 추가한다(필요하면 Claude가 별도 PR로 만든다. 조각 파일은 공개 저장소에 넣지 않는다).
7. 메일이 오고 상태가 `Registered`가 되면 끝. 키를 잃으면 등록할 수 없다(FAQ).

### 4-3. 선택: 2절 제안 A·B 결정

사용자가 정하면 별도 PR로 바꾸고, 칠판에서 경고 전후를 비교한다(`needs-device-test`).

## 5. 학교 관리자에게 알릴 말 (설치 안내에 넣음)

`docs/install-guide.md` 4단계와 `docs/android-release.md` 5절에 넣었다.

- 설치할 때 Play 프로텍트 창("유해한 앱일 수 있습니다" 등)이 뜨면 **`세부정보 더보기` → `무시하고 설치`** 를 누른다. **`확인`은 누르지 않는다**(설치가 막힌다).
- `앱 검사`를 권하는 창이 뜨면 검사해도 된다(앱 파일에는 학교·학생 정보가 없다). 그 뒤 설치를 이어 간다.
- 실수로 `확인`을 눌러 다음 설치가 멈춰 있으면 **칠판을 껐다 켠 뒤** 다시 설치한다.
