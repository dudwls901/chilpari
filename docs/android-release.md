# 서명된 릴리스 APK: 만들기, 설치, 업데이트 (이슈 #70)

이 문서는 사용자(관리자)가 직접 해야 하는 일회성 설정과, 서명된 APK를 보드에 설치·업데이트하는 절차를 적는다. 이 문서에는 실제 비밀번호·keystore·지문이 없고, 있어서도 안 된다. 꺾쇠(`<...>`)로 쓴 곳은 자리표시자이므로 본인 값으로 바꾼다.

## 0. 한눈에 보기

| 단계 | 누가 | 몇 번 |
|---|---|---|
| keystore 만들기와 백업 (1절) | 사용자 Mac | 한 번 |
| GitHub `release` 환경, Secrets, 변수 등록 (2절) | 사용자 GitHub 설정 | 한 번 |
| 릴리스 실행·승인·APK 내려받기 (3절) | 사용자 | 릴리스마다 |
| 보드에 설치·업데이트 (4~5절) | 사용자 | 릴리스마다 |

- 디버그 빌드(`assembleDebug`)는 비밀 없이 CI에서 돈다. 서명은 `release` 워크플로우(`.github/workflows/release.yml`)만 한다.
- `release` 워크플로우는 수동 실행(`workflow_dispatch`)과 `v*` 태그 푸시에서만 돌고, `pull_request`에는 반응하지 않는다. `release` 환경에 승인자를 지정하면 사람이 승인하기 전에는 비밀이 주어지지 않는다.
- 비밀이 없는 환경(로컬, PR, 포크)에서 `assembleRelease`를 하면 서명하지 않은 APK(`app-release-unsigned.apk`)가 나온다. 이 APK는 설치할 수 없다.

## 1. keystore 만들기 (사용자 Mac, 한 번)

JDK 17의 `keytool`을 쓴다. 비밀번호는 명령줄에 쓰지 않고 물어볼 때 입력한다(셸 기록에 남지 않게).

```bash
mkdir -p ~/chilpari-keys && chmod 700 ~/chilpari-keys
keytool -genkeypair -v \
  -keystore ~/chilpari-keys/chilpari-release.p12 -storetype PKCS12 \
  -alias <키 별칭> -keyalg RSA -keysize 4096 -validity 10950
```

- 비밀번호 두 가지를 정한다: keystore 비밀번호, 키 비밀번호(PKCS12는 보통 같은 값을 쓴다). 비밀번호 관리자에 넣어 둔다.
- 질문(이름 등)은 학교·실명을 쓰지 않아도 된다. 서비스 이름(예: `chilpari`)만 써도 된다.
- 폴더는 저장소(`/Users/Project/782` 등) 밖에 둔다. 저장소 안에 만들면 `.gitignore`와 위생 검사가 막지만, 처음부터 밖에 둔다.

### 백업 (가장 중요)

- keystore 파일과 비밀번호를 **오프라인으로 두 곳에** 보관한다. 예: 암호화한 USB 두 개를 서로 다른 장소에, 비밀번호는 비밀번호 관리자와 종이 사본.
- 저장소, 채팅, 이슈, 메일, 클라우드 동기화 폴더에 올리지 않는다.
- 백업이 읽히는지 한 번 확인한다: `keytool -list -keystore <백업 파일>` (비밀번호를 물어보면 입력).
- **잃어버리면**: 같은 서명으로 업데이트할 수 없다. 보드의 앱을 지우고(연결 코드와 설정도 함께 사라진다), 새 keystore로 서명한 APK를 다시 설치하고, 연결 코드를 다시 넣어야 한다. 새 keystore를 만들면 아래 지문 변수(2절)도 바꾼다.

### 서명 지문 확인 (공개 값)

```bash
keytool -list -v -keystore ~/chilpari-keys/chilpari-release.p12 | grep SHA256
```

SHA256 줄의 값을 메모해 둔다. 인증서 지문은 공개 값이라 비밀이 아니다. 2절의 변수에 넣는다.

## 2. GitHub 설정 (사용자, 한 번)

저장소 Settings에서 한다. 이 설정은 Claude가 대신 하지 않는다.

1. **Environments → New environment → `release`**
   - Required reviewers: 본인을 지정한다. 혼자 쓰는 저장소라면 "Prevent self-review"는 끈다(켜 두면 승인할 사람이 없어 멈춘다).
   - Deployment branches and tags: "Selected branches and tags"로 `main`과 태그 `v*`만 허용한다.
2. **같은 환경(`release`)의 Environment secrets**에 아래 네 가지를 등록한다(저장소 전체 Secrets가 아니라 환경 Secrets로 둔다. 그래야 승인 없이는 읽히지 않는다).

| 이름 | 내용 |
|---|---|
| `CHILPARI_KEYSTORE_BASE64` | keystore 파일을 base64로 바꾼 글자 |
| `CHILPARI_KEYSTORE_PASSWORD` | keystore 비밀번호 |
| `CHILPARI_KEY_ALIAS` | 1절의 키 별칭 |
| `CHILPARI_KEY_PASSWORD` | 키 비밀번호 |

   base64 값은 화면에 찍지 않고 바로 클립보드로 보낸다.

```bash
base64 -i ~/chilpari-keys/chilpari-release.p12 | tr -d '\n' | pbcopy
```

   붙여넣은 뒤 클립보드를 다른 내용으로 덮어쓴다.

3. **(선택) Variables**: `CHILPARI_CERT_SHA256`에 1절에서 메모한 지문을 넣는다. 넣으면 릴리스 작업이 서명 지문이 이것과 같은지 확인하고 다르면 실패한다. 비워 두면 지문만 요약에 보고한다.

비밀번호나 keystore 내용을 채팅에 붙여넣지 않는다.

## 3. 릴리스 만들기

1. `android/gradle/libs.versions.toml`의 `versionCode`를 이전 릴리스보다 크게 올리고 `versionName`을 정한다(버전은 이 파일 한 곳에서만 정한다). PR로 `develop`에 병합한다.
2. 실행 방법 중 하나를 고른다.
   - Actions 탭 → **Release** → Run workflow
   - 또는 `v<versionName>` 태그를 푸시한다(예: `v0.2.0`). 태그 이름이 `versionName`과 다르면 실패한다.
3. 승인 요청이 오면 Review deployments에서 **실행한 사람, 대상 커밋이 맞는지 확인한 뒤** 승인한다. 의심스러우면 거절한다.
4. 작업이 끝나면 실행 요약에 서명 지문과 APK 체크섬이 나온다. 결과물 `chilpari-board-release`(APK와 `.sha256` 파일, 30일 보관)를 내려받는다.

릴리스 작업은 빌드 뒤에 다음을 점검하고, 어긋나면 실패한다.

- `allowBackup=false`, 평문 HTTP 허용 없음, debug 입구(adb로 연결 코드를 넣는 수신기 등) 없음, debug 전용 권한 없음
- `versionCode`가 이전 `v*` 태그의 값보다 큼, 태그와 `versionName` 일치
- APK 서명이 유효하고, 지문이 `CHILPARI_CERT_SHA256`과 같음(변수를 둔 경우)

keystore는 작업 안에서 임시 파일로만 풀고 작업이 끝나면(실패해도) 지운다. 비밀 값은 로그에 찍지 않는다. APK에는 학교 주소·토큰·학생 정보가 들어가지 않는다(연결 코드는 보드의 앱 설정에서만 입력한다).

## 4. APK 확인 (내려받은 뒤, 설치 전)

체크섬과 서명을 확인한다. `apksigner`는 Android SDK의 `build-tools/<버전>/` 안에 있다.

```bash
cd <내려받은 폴더>
shasum -a 256 -c chilpari-board-v<버전>.apk.sha256        # "OK" 가 나와야 한다
~/Library/Android/sdk/build-tools/<버전>/apksigner verify --print-certs chilpari-board-v<버전>.apk
```

`Signer #1 certificate SHA-256 digest`가 1절에서 메모한 지문과 같은지 본다. 다르면 설치하지 않는다.

## 5. 보드에 설치

**adb로 (권장)**: 보드를 USB로 연결하고 개발자 옵션의 USB 디버깅을 켠 상태에서 한다. 여러 기기가 연결돼 있으면 `-s <기기 번호>`로 지정한다.

```bash
adb devices
adb -s <기기 번호> install -r chilpari-board-v<버전>.apk
```

**USB 저장장치로**: APK를 USB 메모리에 넣어 보드에 꽂고, 보드의 파일 관리자에서 APK를 열어 설치한다. 처음에는 "출처를 알 수 없는 앱 설치"를 그 파일 관리자 앱에 허용해야 할 수 있다(보드마다 화면이 다르다). 설치 뒤 허용을 되돌린다.

첫 설치 뒤 연결 코드를 입력하고 권한(알림, 배터리 최적화 제외 등)을 허용한다. 실제 보드에서의 확인은 별도 이슈(실제 보드 설치)에서 한다.

## 6. 업데이트

- 새 APK는 **같은 keystore로 서명**되고 **`versionCode`가 더 커야** 기존 앱 위에 설치된다. `adb install -r` 또는 APK를 열어 설치하면 된다.
- 앱 전용 저장소가 유지되므로 연결 코드와 설정은 그대로다. 앱은 업데이트 직후 서비스를 다시 시작한다.
- 서명이 다르면 설치가 거절된다(`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). 이때만 앱을 지우고 다시 설치해야 하며 설정은 사라진다. keystore를 잃었을 때가 이 경우다(1절).
- 자동 업데이트는 없다. 보드마다 직접 설치한다.

## 7. 되돌리기

- 이전 버전으로 되돌리려면 이전 소스에서 **더 큰 `versionCode`로** 다시 릴리스한다(낮은 `versionCode`는 덮어 설치되지 않는다).
- 보드의 앱을 지우고 다시 설치하는 방법도 있지만 연결 코드와 설정이 사라진다.
- 잘못된 릴리스는 Actions의 결과물을 지우고 해당 태그를 삭제한 뒤, 새 `versionCode`로 다시 만든다.

## 8. 비밀을 다루는 규칙

- keystore, 비밀번호, base64 값, 학교 주소·토큰은 저장소·이슈·PR·채팅에 쓰지 않는다. 저장소의 `.gitignore`, 위생 검사(`npm run hygiene`), gitleaks가 막지만 사람이 먼저 조심한다.
- 서명 비밀은 `release` 환경에만 둔다. PR·포크에서 도는 작업에는 주어지지 않는다.
- 비밀이 새었다고 의심되면: 환경 Secrets를 지우고, 새 keystore를 만들어 교체한다(보드 앱은 지우고 다시 설치해야 한다).
