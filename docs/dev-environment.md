# 개발 환경 (Mac 기준)

## 1. Claude Code를 쓰는 방법 두 가지

**A. Claude 데스크톱 앱의 Code 탭 (CLI 설치 불필요)**
앱에 Claude Code가 들어 있어서 Node.js나 CLI를 따로 설치하지 않아도 됩니다. Code 탭에서 환경을 Local로 고르고 `Select folder`로 이 저장소 폴더를 엽니다. 변경은 diff 뷰에서 파일별로 보고 줄마다 코멘트를 달 수 있습니다.

**B. 터미널의 `claude` (CLI)**
Android Studio 플러그인, 터미널 작업, `--teleport`를 쓰려면 CLI가 필요합니다. 설치(공식 설치 스크립트):

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

설치가 끝나면 **새 터미널 창**을 열어 `claude --version`을 실행합니다. `command not found: claude`가 나오면 `~/.local/bin`이 PATH에 없는 것입니다.

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
claude --version
```

npm으로 설치했다면 Node 18 이상이어야 합니다(`node -v`로 확인, 낮으면 `nvm install --lts`). 설치 스크립트 방식은 Node가 필요 없습니다.

두 방식은 같은 엔진이라 `CLAUDE.md`, 설정, MCP 서버를 공유하고 같은 프로젝트에서 동시에 써도 됩니다.

## 2. Android Studio에서 쓰기

JetBrains 마켓플레이스에서 **Claude Code [Beta]** 플러그인을 설치하고 IDE를 재시작합니다(CLI 설치가 먼저 필요). IDE의 터미널에서 `claude`를 실행하면 변경이 IDE diff 뷰어에 열립니다. 외부 터미널에서는 `/ide`로 연결합니다. 플러그인을 못 찾으면 플러그인 설정의 Claude 명령 경로에 `claude` 전체 경로를 적습니다.

## 3. GitHub CLI

```bash
brew install gh        # 없다면
gh auth login          # 브라우저 로그인 (한 번)
gh auth status         # 확인
```

저장소 만들기, 라벨·마일스톤 설정(`bash tools/setup-github.sh`)에 씁니다.

## 4. Apps Script와 clasp (PoC-1부터)

```bash
node -v                          # 18 이상 (낮으면 nvm install --lts)
npm i -g @google/clasp
```

1. **테스트용 구글 계정**을 하나 정합니다. clasp 로그인 권한이 넓고, 학교 Workspace 정책이 웹앱 "누구나 접근" 배포를 막을 수 있어서 학교 계정으로 바로 시작하지 않습니다.
2. 그 계정으로 https://script.google.com/home/usersettings 에서 **Google Apps Script API**를 켭니다.
3. `clasp login` (브라우저에서 승인, 한 번). 로그인 정보는 `~/.clasprc.json`에 저장되며 절대 커밋하지 않습니다.
4. 프로젝트 연결: `server/` 안에서 `clasp create` 또는 `.clasp.json`을 만듭니다. `.clasp.json`은 gitignore 대상이고, 예시는 `.clasp.json.example`로만 올립니다.
5. 배포 확인은 배포한 웹앱 주소로 `doGet`/`doPost`를 호출하는 방식으로 합니다. `clasp run-function`은 GCP 프로젝트 연결과 추가 권한이 필요해서 PoC-1에서는 쓰지 않습니다.

## 4-1. Android 빌드 (PoC-2)

`android/`에 Gradle 래퍼가 들어 있어 Gradle 설치가 필요 없다. 필요한 것은 JDK 17과 Android SDK(`ANDROID_HOME`, 보통 `~/Library/Android/sdk`)다.

```bash
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug   # 디버그 APK + JVM 시험 + lint (CI와 같다)
```

- 버전은 `android/gradle/libs.versions.toml` 한 곳에서 정한다. 처음 빌드할 때 Gradle과 의존성을 내려받으므로 네트워크가 필요하다.
- 이 Mac에는 `cmdline-tools`가 없어 AVD를 새로 만들 수 없다(사람이 Android Studio에서 한다). 시험 기기 순서와 기기 선택(`ANDROID_SERIAL`)은 `android/README.md`에 있다.
- `*.apk`, keystore, `local.properties`는 커밋하지 않는다(`.gitignore`와 위생 검사가 막는다). 서명 키는 GitHub Secrets에만 둔다(5절).

## 5. 비밀 정보 규칙

- 토큰·비밀번호를 채팅이나 이슈에 붙여넣지 않습니다.
- GitHub Secrets는 PoC-2의 서명된 APK 빌드(keystore, 비밀번호)에만 씁니다.
- clasp 배포용 구글 토큰(`.clasprc.json`)은 GitHub Secrets에 넣지 않습니다. 구글 계정 전체에 닿는 권한이기 때문입니다.
- 학교별 값(NEIS 키, 보드 토큰, 시트·스크립트 주소)은 그 학교의 Script Properties에만 둡니다.
