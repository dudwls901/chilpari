# 화면 코드 서명과 공개 페이지 배포

`docs/design-auto-update.md` 7장 2단계의 사람 몫 절차다. 공개키가 자리표시자(`''`)이면 **학교는 학교 서버에 든 내장본 화면을 쓴다**(공개 페이지에 묻지도 않는다).

> 2026-12-23: 1(키 만들기)·3(공개키 넣기)을 했다. 비밀 키는 개발자 Mac의 저장소 밖 폴더에 있고, 백업 2곳(2)은 개발자가 한다. 공개키가 든 서버 코드를 설치한 학교는 공개 페이지에 서명된 묶음이 올라오면(6, `main` 병합) 그것을 쓰고, 그 전에는 받지 못해 내장본을 쓴다.

## 무엇이 어디에 있나

| 것 | 어디 | 공개? |
|---|---|---|
| 공개 페이지 주소 | `server/ScreenUpdate.js`의 `SCREEN_PAGE_URL` 한 줄(저장소에서 이 한 줄뿐, 위생 검사가 확인) | 공개 |
| 서명 공개키 | `server/ScreenUpdate.js`의 `SCREEN_PUBLIC_KEY`(P-256 점 65바이트의 base64, 88자) | 공개 |
| 서명 비밀 키 | 개발자 컴퓨터 밖 백업 2곳 + GitHub Secret `SCREEN_SIGNING_KEY` | **비밀**. 저장소·채팅·이슈에 붙이지 않는다 |
| 묶음 만들기 | `tools/build-screen-site.mjs` | |
| 배포 | `.github/workflows/screen-pages.yml`(`main`에서만, Secret이 없으면 건너뜀) | |

같은 키로 서버 코드 묶음도 서명한다(`/server1/manifest.json`·`manifest.sig`·`files.json`, `docs/design-server-update.md`, 이슈 #180). 같은 공개 페이지의 업데이트 페이지(`/update/`)가 WebCrypto로 확인한다. 페이지의 공개키(`update/key.js`)는 빌드가 `SCREEN_PUBLIC_KEY` 한 줄에서 만든다(손으로 옮기지 않는다). 업데이트 페이지 코드 자체는 서명되지 않으므로, GitHub 계정이 탈취되면 서명 키 유출과 같은 급으로 본다(아래 `키를 잃었거나 샜을 때`에 업데이트 페이지 OAuth 클라이언트 사용 중지를 더함, `docs/update-oauth-setup.md` 5장). 변경 요약은 `release/server-changes.md`의 `## <SERVER_VERSION>` 절(서버 버전을 올리는 PR에서 함께 쓴다. 없으면 `npm test`가 실패한다).

공개 페이지 `/api<N>/`에는 `manifest.json`(API 버전·릴리스 번호·묶음마다 SHA-256과 크기), `manifest.sig`(목록의 서명), `board.json`·`teacher.json`(스타일·화면 틀·화면용 core·화면 JS)이 있다. 학교 화면의 껍데기는 서명과 해시가 맞을 때만 묶음을 실행한다.

## 처음 한 번 (개발자)

1. **키 만들기** (개발자 Mac, 저장소 폴더 밖에):
   ```sh
   mkdir -p ~/chilpari-keys && chmod 700 ~/chilpari-keys
   node tools/screen-key.mjs new ~/chilpari-keys/screen-signing.pem
   ```
   비밀 키 파일을 쓰고 공개키(88자)만 화면에 보인다. 도구는 저장소 안 경로와 이미 있는 파일을 거부한다.
2. **백업**: 비밀 키 파일을 두 곳 이상(예: 암호 관리자, 오프라인 USB)에 둔다. APK 서명 키(`docs/android-release.md`)와 같은 수준으로 다룬다.
3. **공개키 넣기 PR**: `server/ScreenUpdate.js`의 `const SCREEN_PUBLIC_KEY = '';`에 공개키를 넣고, `tools/screen-site.test.mjs`의 "공개키는 지금 자리표시자" 시험을 "공개키 모양이 맞다"로 고친다. 공개키는 공개 값이라 커밋해도 된다.
4. **Secret 등록**: 저장소 Secret `SCREEN_SIGNING_KEY`에 비밀 키 파일 내용(PEM)을 넣는다.
   ```sh
   gh secret set SCREEN_SIGNING_KEY < ~/chilpari-keys/screen-signing.pem
   ```
   더 막고 싶으면 `github-pages` 환경의 Secret으로 두고 환경에 `main`만 배포하도록 규칙을 건다(그때 워크플로우의 build 작업에도 `environment: github-pages`를 더한다).
5. **GitHub Pages 켜기**: 저장소 Settings → Pages → Build and deployment → Source를 **GitHub Actions**로. (`gh api -X POST repos/<계정>/chilpari/pages -f build_type=workflow`도 같다.)
6. **릴리스**: 3이 든 `develop`을 `main`에 병합하면 워크플로우가 묶음을 만들고 서명해 배포한다. 비밀 키의 공개키가 `SCREEN_PUBLIC_KEY`와 다르면 만들지 않고 실패한다.
7. **확인**: 공개 페이지의 `api1/manifest.json`과 `server1/manifest.json`이 열리는지 본다(주소는 `SCREEN_PAGE_URL` + 그 경로).

학교 쪽: 3의 공개키가 든 서버 코드를 설치(재배포)한 학교부터 자동 업데이트가 돈다. 그 뒤 화면만 바뀐 릴리스는 학교 관리자 할 일이 없다. 끄려면 시트 메뉴 `화면 자동 업데이트 켜기·끄기`.

## 확인할 것 (needs-device-test)

보드 진단 화면(B4)의 `화면 코드:` 줄이 무엇을 썼는지 보여 준다: `공개 페이지 0.1.0` 또는 `학교 서버 내장본 0.1.0 (이유)`.

| 시험 | 기대 |
|---|---|
| 테스트 학교 서버(공개키가 든 버전)에서 `?page=board`·`?page=teacher` | `화면 코드: 공개 페이지 …`, 호출·폴링·공지·`google.script.run`이 지금처럼 동작 |
| 앱 WebView(아하 Android 13, 탐투스 Android 11) | 같음. 앱이 공개 페이지 호스트를 하위 자원으로 허용하는 APK가 필요(별도 PR) |
| 학교 Wi-Fi | github.io가 막히면 5초 뒤 `학교 서버 내장본 (공개 페이지에 닿지 못함)` 또는 `(시간 초과)`로 정상 동작 |
| 시트 메뉴로 끔 | 다음에 열 때 `학교 서버 내장본 (관리자가 자동 업데이트를 끔)` |

## 키를 잃었거나 샜을 때

- 공개키가 학교 서버 코드에 들어 있으므로 키를 바꾸면 **모든 학교가 서버 코드를 다시 설치**해야 새 키로 받은 화면을 쓴다. 그 전까지 그 학교들은 내장본을 쓴다(깨지지는 않는다).
- 샜을 때(또는 GitHub 계정 탈취가 의심될 때): 먼저 업데이트 페이지의 OAuth 클라이언트를 사용 중지한다(`docs/update-oauth-setup.md` 5장). Secret을 지우고(배포가 멈춘다), 새 키를 만들어 3~6을 다시 한다. 샌 키로 서명된 묶음은 옛 공개키를 가진 서버에서 계속 받아들여지므로, 각 학교에 서버 업데이트 또는 `화면 자동 업데이트 켜기·끄기`로 끄기를 알린다.

## API 버전을 올릴 때

Pages 배포는 사이트 전체를 바꾼다. 지금 워크플로우는 현재 `API_VERSION`의 `/api<N>/`만 만든다. API 버전을 올리는 PR에서 옛 버전 묶음도 계속 내려 주도록(옛 버전의 마지막 커밋에서 함께 만들기) 워크플로우를 고친다. 고치지 않으면 옛 서버의 학교는 내장본을 쓴다(깨지지는 않는다).
