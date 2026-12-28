# 서버 코드 업데이트 (공개 업데이트 페이지)

이슈 #180. 결정 순서:

- 2026-12-27 (1차, PR #220·#223): 학교 시트에 붙은 스크립트가 직접 Apps Script API를 불러 자기 코드를 바꾼다. → **실제 계정에서 막혔다**(1장).
- 2026-12-27 (2차, 사용자 결정 "업데이트 페이지"): 개발자 공개 페이지(GitHub Pages)에 **업데이트 페이지 `/update/`**를 두고, 개발자 자신의 구글 Cloud 프로젝트(Apps Script API 켬)의 OAuth 웹 클라이언트로 관리자에게 그때마다 권한을 받아 그 페이지가 업데이트한다. 이 문서는 2차 설계다.

상태: 구현(이 문서와 같은 PR). OAuth 클라이언트는 아직 없다(`docs/update-oauth-setup.md`, 개발자가 만든다). **실제 구글 계정 확인 전**이다(9장).

## 0. 한눈에

| 누가 | 언제 | 무엇을 |
|---|---|---|
| 개발자 | 처음 한 번 | 구글 Cloud 프로젝트·OAuth 웹 클라이언트 만들기, 클라이언트 ID를 `public-site/update/config.js` 한 줄에 넣기 (`docs/update-oauth-setup.md`) |
| 개발자 | `develop` → `main` 병합 | 공개 페이지 빌드가 화면 묶음(`/api1/`) 옆에 **서버 묶음 `/server1/`**(목록·서명·파일)과 **업데이트 페이지 `/update/`**를 함께 올린다. 변경 요약은 `release/server-changes.md` |
| 학교 관리자 | 처음 한 번 | 업데이트 페이지가 안내하면 구글 Apps Script 사용자 설정에서 "Google Apps Script API"를 켠다 |
| 학교 관리자 | 새 버전 알림이 뜰 때 | 시트 메뉴 `칠팔이 > 서버 업데이트` → [업데이트 페이지 열기] → 새 버전·바뀐 것 확인 → [업데이트] → 구글 로그인·허용(확인하지 않은 앱 화면이면 고급 → 이동) → 끝 |
| 업데이트 페이지 | [업데이트]를 누르면 | 서명·해시 확인한 묶음으로 → 프로젝트 내용 바꾸기 → 새 버전 → 지금 웹앱 배포를 새 버전으로 → 토큰 돌려주기 |

업데이트를 하지 않는 학교도 칠팔이는 그대로 동작한다. 서버 코드는 지금처럼 사본으로 옮겨도 된다(설치 안내의 업데이트).

## 1. 시트 안에서 하는 방식이 막힌 이유 (1차, 기록)

1차 설계: 시트 메뉴가 `ScriptApp.getOAuthToken()`(권한 `script.projects`·`script.deployments`를 `appsscript.json`에 명시)으로 `script.googleapis.com`을 불러 `PUT content` → `POST versions` → `PUT deployments/{id}`.

2026-12-27 테스트 계정에서 확인한 결과:

1. 권한 승인 창은 `ScriptApp.requireScopes`로 띄울 수 있었다(#223). 승인도 됐다.
2. 그래도 API 호출은 `403 Apps Script API has not been used in project <번호> before or it is disabled`로 실패했다. 이 계정은 사용자 설정 스위치(Apps Script API)를 이미 켜 둔 상태였다(clasp 사용).
3. 오류가 알려 준 콘솔 링크(스크립트의 **기본 Cloud 프로젝트**)를 열면 "추가 액세스 권한 필요 … `resourcemanager.projects.get`(누락됨)"이 나온다. 기본 프로젝트는 숨겨진 구글 관리 프로젝트라 관리자가 열거나 API를 켤 수 없다.

API가 켜져 있어야 하는 프로젝트는 **토큰을 만든 OAuth 클라이언트가 속한 프로젝트**다. 시트 스크립트의 토큰은 기본 프로젝트의 것이라 막히고, 표준 Cloud 프로젝트로 바꾸는 것은 학교 관리자에게 맞지 않는다. 그래서 OAuth 클라이언트를 개발자의 프로젝트(API 켬)에 두고, 그 클라이언트를 쓰는 웹 페이지가 업데이트한다.

## 2. 묶음 (개발자 공개 페이지)

`tools/build-screen-site.mjs`가 `main`에서만 만든다(`.github/workflows/screen-pages.yml`, 화면 묶음과 같은 실행·같은 키). 1차와 같다.

```
server1/manifest.json   { format: 1, kind: 'server', version, api, changes: ['…'], files: { 'files.json': { sha256, size } } }
server1/manifest.sig    manifest.json 바이트의 ECDSA P-256 / SHA-256 서명(r||s 64바이트의 base64)
server1/files.json      { format: 1, kind: 'server', version, files: [{ name, type: 'SERVER_JS'|'HTML'|'JSON', source }] }
```

- `files.json`은 `clasp push`가 올리는 `server/`의 `.js`·`.html`·`appsscript.json` 그대로다(README.md 제외).
- 키는 화면 코드와 같은 `SCREEN_SIGNING_KEY`. 목록의 `kind: 'server'`로 화면 목록과 구별한다. `server1/`의 1은 묶음 형식 번호.
- 빌드는 묶음을 업데이트 페이지와 같은 검사(`parseServerFiles`)로 다시 읽어 본다. 필수 파일(`appsscript`·`Code`·`core_generated`·`ServerUpdate`·`ServerUpdatePage`)이나 필수 권한(`spreadsheets`·`script.external_request`)이 빠졌거나 웹앱 설정(나로 실행·모든 사용자)이 다르면 만들지 않는다.
- 변경 요약: `release/server-changes.md`의 `## <SERVER_VERSION>` 절(1~20줄, 줄마다 200자). 절이 없으면 `npm test`가 실패한다.

## 3. 학교 서버: 메뉴 창 (`server/ServerUpdate.js`, `ServerUpdatePage.html`)

메뉴 `칠팔이 > 서버 업데이트`(편집자만)가 작은 창을 연다. 창은 서버를 부르지 않는다(공개 함수·창 진입점 늘지 않음).

- 지금 버전(`SERVER_VERSION`), 공개된 최신 버전(창을 열 때 `release/latest.json`을 한 번 읽음, 못 읽으면 저장된 값), [업데이트 페이지 열기].
- 링크: `SCREEN_PAGE_URL + 'update/' + #s=<스크립트 ID>&d=<배포 ID>&v=<지금 버전>`. 배포 ID는 `webAppUrlAuto_`(`?page=listcheck` 점검, #172)를 통과한 웹앱 주소에서만 꺼낸다. 모르면 `d` 없이 열고 "교사용 링크 복사를 먼저" 안내를 보인다.
- 새 탭(`target=_blank`, `rel=noopener noreferrer`, `referrerpolicy=no-referrer`).
- 학교 스크립트에서 Apps Script API 코드와 `script.projects`·`script.deployments` 권한, `처음 설정` 창의 `서버 업데이트 준비` 항목, `SERVER_UPDATE_PENDING`·`SERVER_UPDATE_API` 기록, 서버 쪽 서명 확인(`core/ecdsa-p256.js`)은 모두 뺐다.

## 4. 업데이트 페이지 (`public-site/update/`, 순서는 `core/update-page.js`)

빌드(`tools/build-public-pages.mjs`)가 `public-site/update/`의 `index.html`·`update.css`·`app.js`·`config.js`를 그대로, `key.js`(서명 확인 공개키: `server/ScreenUpdate.js`의 `SCREEN_PUBLIC_KEY` 한 줄에서 읽음)와 `core/`(`core/update-page.js`와 그 import를 그대로 복사)를 더해 `/update/`에 둔다.

1. 클라이언트 ID(`config.js`)가 비어 있으면 "준비 중"만 보이고 아무것도 하지 않는다.
2. 조각(`#…`)을 읽고 곧바로 주소창에서 지운다(`history.replaceState`). 모르는 이름·겹친 이름·모양이 틀린 값이 하나라도 있으면 통째로 거절. 조각은 브라우저가 서버(GitHub Pages)로 보내지 않는다.
3. 같은 사이트의 `../server1/`에서 목록·서명을 받아 WebCrypto로 서명을 확인하고, `files.json`의 크기·SHA-256·모양을 맞춘다. 지금 버전(조각의 `v`)보다 새것일 때만 [업데이트]를 보인다.
4. [업데이트]: 그 순간 구글 로그인 창(Google Identity Services 토큰 클라이언트, 권한 `script.projects`·`script.deployments`). 두 권한을 모두 주지 않으면 토큰을 돌려주고 멈춘다.
5. `GET projects/{s}/content`: 이 계정으로 그 스크립트를 볼 수 있는지, **칠팔이 서버인지**(필수 파일 `appsscript`·`Code`·`core_generated`·`ServerUpdate`), 새 버전이 권한을 더 쓰는지 본다.
6. `PUT content`(묶음 파일 전체) → `POST versions`(`칠팔이 <버전>`) → 배포마다 `GET deployments/{d}`로 설정을 읽어 `versionNumber`만 바꿔 `PUT deployments/{d}`. 웹앱이고 버전이 정해진 배포만(HEAD 시험 배포 아님). `d`가 없으면 배포 목록에서 웹앱 배포가 하나뿐일 때만 그것.
7. 새 권한이 생기는 버전: 5에서 알리고 [새 권한을 알고 계속하기]를 받은 뒤, 6을 버전까지만 하고 멈춘다. 관리자가 시트를 열어 칠팔이 메뉴(예: 처음 설정)로 구글 승인을 마치고 돌아와 [승인했습니다 · 웹앱 옮기기]. 그동안 웹앱은 이전 버전으로 돈다(나로 실행 웹앱이 승인 없이 새 권한을 쓰다 끊기지 않게).
8. 실패: 내용을 바꾸기 전이면 "아무것도 바뀌지 않았습니다". 바꾼 뒤(버전·배포에서 실패)면 [남은 단계 다시 하기](끝난 단계는 건너뜀, 내용은 다시 올리지 않음)와 손으로 마무리하는 법(배포 관리 → 연필 → 버전: 가장 큰 번호 → 배포)을 보인다.
9. 끝나면 토큰을 돌려준다(`google.accounts.oauth2.revoke`). 탭을 닫을 때(`pagehide`)도 돌려주기를 시도한다.

오류는 종류로만 바꿔 고정 문구로 보인다(`classifyApiError`): 사용자 설정 꺼짐(`user_disabled`, 설정 링크), 업데이트 페이지 쪽 Cloud 설정 문제(`service_disabled`, 개발자에게 알림), 로그인 만료·권한 모자람(`auth`), 이 계정으로 고칠 수 없음(`permission`), 보이지 않음(`not_found`), 칠팔이가 아님, 할당량, 구글 서버, 네트워크.

로컬 시험: `node tools/serve-public-site.mjs --test-key` → `http://localhost:8787/update/#s=…&d=…&v=0.0.1` (`docs/update-oauth-setup.md` 4장).

## 5. 위협 모델

업데이트 페이지는 관리자에게 **그 관리자가 고칠 수 있는 모든 Apps Script 프로젝트를 바꿀 수 있는 토큰**(`script.projects`)을 받는다. 그래서 페이지 코드를 누가 바꿀 수 있는지가 핵심이다.

| 위협 | 막는 것 | 남는 위험 |
|---|---|---|
| 공개 페이지·중간 경로가 서버 묶음을 바꿈 | 서명(비밀 키는 GitHub Secret과 개발자 백업에만)과 목록 해시 | 없음(서명이 틀리면 쓰지 않음) |
| **업데이트 페이지 코드 자체가 바뀜** (GitHub 계정·저장소·Actions 탈취) | 페이지 코드는 **서명되지 않은** 채 GitHub Pages에서 온다. 막는 것은: GitHub 계정 2단계 인증, `main` 보호(병합은 사용자만), Pages 배포는 `main`의 워크플로우에서만, CSP로 연결할 곳을 구글로 좁힘(토큰을 다른 서버로 보내려면 CSP도 바꿔야 함), 관리자가 업데이트할 때만 토큰을 줌(자동 없음), 끝나면 토큰을 돌려줌 | **남는다.** 탈취된 계정은 CSP까지 바꾼 악성 페이지를 올릴 수 있고, 그 사이에 업데이트하는 관리자의 토큰(최대 1시간)으로 그 관리자의 다른 스크립트까지 고칠 수 있다. 서명 키 유출과 같은 급의 사고로 보고 `docs/screen-signing.md`의 대응(페이지 내리기·키 바꾸기·학교 공지)을 따른다 |
| 남이 만든 링크로 관리자의 다른 스크립트를 덮어씀 (조각을 손으로 바꿈) | 조각 모양 검사, 덮어쓰기 전에 그 프로젝트에 칠팔이 서버 파일이 모두 있는지 확인, 바꾸기 전에 관리자가 버전·바뀐 것을 보고 누름 | 이미 칠팔이인 다른 시트(관리자가 고칠 수 있는)는 같은 칠팔이 새 버전으로 바뀔 수 있다(해는 작다) |
| 옛 묶음 되돌리기 | 조각의 지금 버전보다 새 버전만 [업데이트]. 묶음 자체는 서명된 것뿐 | 조각의 `v`를 손으로 낮추면 같은 서명된 최신 묶음이 다시 들어갈 뿐 |
| 토큰 새기 | 토큰은 페이지 메모리에만(브라우저 저장소·쿠키에 두지 않음), `script.googleapis.com`에만 Authorization 머리말로. 분석 도구 없음, Referer 없음 | 같은 브라우저의 악성 확장 프로그램은 막지 못한다 |
| 학생 정보·학교 비밀 | 페이지로 넘어오는 값은 스크립트 ID·배포 ID·버전뿐(조각, 서버로 가지 않음). 페이지는 시트 데이터를 읽지 않는다(권한에 시트 없음). 토큰·응답은 어디에도 보내지 않는다 | 스크립트 ID는 학교를 알아볼 수 있는 값이지만 관리자 브라우저 밖으로 나가지 않는다 |
| 개발자 OAuth 클라이언트 남용 | 승인된 JavaScript 원본은 공개 페이지 호스트와 `http://localhost:8787`뿐. 클라이언트 보안 비밀은 만들지도 쓰지도 않는다 | 확인되지 않은 앱이라 100명 한도, 구글 경고 화면(9장, `docs/update-oauth-setup.md`) |

관리자가 동의하는 것: 업데이트 때마다 구글 동의 화면에서 "칠팔이 업데이트"가 Apps Script 프로젝트·배포를 관리하도록 허용한다. 동의는 그때뿐이고, 페이지가 끝나면 돌려준다(구글 계정의 "타사 앱 연결"에 남아 있으면 지워도 된다).

## 6. 권한 (`server/appsscript.json`)

`oauthScopes`는 명시한 채 둔다(2026-12-27 테스트 시트에서 이 목록으로 기존 메뉴가 동작함을 확인). 업데이트 권한 두 개만 뺐다.

| 권한 | 쓰는 곳 |
|---|---|
| `spreadsheets` | 시트(학생·호출), 편집자 확인 |
| `script.container.ui` | 시트 메뉴·창·알림 |
| `script.external_request` | NEIS, 학교 목록, 웹앱 점검, 새 버전 확인 |
| `script.scriptapp` | 정리 작업 트리거 |
| `userinfo.email` | 편집자 확인 |

이미 승인한 학교(0.2.0 시험본)는 권한이 줄어드는 것이라 다시 승인할 것이 없다.

## 7. 화면·앱과의 관계

- 칠판·교사용 웹의 "학교 서버 업데이트가 필요합니다"는 응답의 `apiVersion`으로 정한다. 배포가 새 버전이 되면 다음 응답부터 사라진다.
- 화면 코드 자동 업데이트(`/api<N>/`)는 그대로다.

## 8. 하지 않은 것

- 자동(시간 트리거) 서버 업데이트, 되돌리기 메뉴, 버전 개수 정리: 1차와 같다.
- 업데이트 페이지 코드 서명(서명된 로더): 페이지를 여는 쪽(관리자 브라우저)에 미리 믿을 코드가 없어 의미가 없다. 대신 5장의 계정 보호에 기댄다.
- 다른 웹앱 배포 자동 찾기: 조각의 배포 ID만 옮긴다(모르면 하나뿐일 때만).

## 9. 확인할 것 (needs-device-test)

1. **OAuth 준비**: `docs/update-oauth-setup.md`대로 클라이언트를 만들고 ID를 `config.js`에 넣는다(별도 PR 또는 이 PR).
2. **로컬**: `node tools/serve-public-site.mjs --test-key` → 테스트 시트(이 버전을 clasp push) 메뉴 `서버 업데이트` → 링크의 `#…`를 복사해 `http://localhost:8787/update/#…`로, `v=`를 `0.0.1`로 바꿔 연다 → [업데이트] → 로그인·허용 화면(확인하지 않은 앱 경고, 권한 두 칸) → 끝까지. 스크린숏.
3. **사용자 설정 꺼짐**: 스위치를 끈 계정에서 [업데이트] → `Apps Script API 설정이 꺼져` 안내, 아무것도 바뀌지 않음.
4. **다른 계정**: 시트 편집 권한이 없는 계정으로 로그인 → `permission`/`not_found` 안내.
5. **주소 그대로**: 업데이트 뒤 교사용 링크·칠판이 그대로, 배포 관리에서 같은 배포가 새 버전 번호, 설명은 그대로.
6. **창 링크**: 시트 창의 [업데이트 페이지 열기]가 새 탭으로 열리는지(대화상자 안에서 막히지 않는지).
7. **공개 배포**: `main` 병합 뒤 공개 페이지 `/update/`에서 2를 다시.
8. **토큰 돌려주기**: 끝난 뒤 구글 계정 > 보안 > 타사 연결에 "칠팔이 업데이트"의 권한이 남는지(돌려줬으면 없어야 함).
