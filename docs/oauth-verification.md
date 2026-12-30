# 서버 업데이트 페이지 OAuth 앱 확인(verification) 신청 (개발자, 한 번)

서버 업데이트 페이지(`/update/`, `docs/design-server-update.md`)의 OAuth 클라이언트(`docs/update-oauth-setup.md`)를 **프로덕션으로 게시하고 구글 확인을 받는** 순서다. 확인을 받으면 학교 관리자가 로그인할 때 보는 "Google에서 확인하지 않은 앱" 경고와 사용자 100명 한도가 없어진다. 2026-12-30 사용자 승인.

- 이 문서에는 공개 페이지의 실제 호스트를 쓰지 않는다(위생 검사). 주소는 `SCREEN_PAGE_URL`(`server/ScreenUpdate.js`)과 허브 주소 `HUB_URL`(`tools/build-public-pages.mjs`)에서 읽는다. 아래 `<공개 페이지>`는 `SCREEN_PAGE_URL` 값(끝 `/` 포함), `<허브>`는 `HUB_URL` 값, `<계정>.github.io`는 그 호스트다.
- 지원 이메일·개발자 연락처 이메일은 콘솔에만 넣고 저장소·이슈·PR에는 쓰지 않는다.
- 클라이언트 보안 비밀은 여전히 쓰지 않는다.

## 1. 범위 등급 (공식 문서 근거)

| 범위 | 등급 | 근거 |
|---|---|---|
| `https://www.googleapis.com/auth/script.projects` | **민감(sensitive)**, 제한(restricted) 아님 | 아래 1~3 |
| `https://www.googleapis.com/auth/script.deployments` | **민감(sensitive)**, 제한(restricted) 아님 | 아래 1~3 |

1. 제한 범위 목록(<https://support.google.com/cloud/answer/13464325>)은 Gmail·Drive·Fit·Chat·Data Portability·Photos Ambient·Google Health API 범위만 들고, Apps Script API 범위(`script.*`)는 없다. 그래서 두 범위 모두 **제한 범위가 아니다** → 연 1회 보안 평가(CASA)는 **필요 없다**.
2. 범위 목록(<https://developers.google.com/identity/protocols/oauth2/scopes>)은 범위마다 등급을 적지 않고 "Sensitive scopes ... have a *sensitive* indicator on the Google Cloud Console's OAuth consent screen configuration page"라고만 한다. 최종 확인은 콘솔의 **데이터 액세스** 화면에서 한다(3-3).
3. 정황: 확인하지 않은 앱 화면은 "Your app uses sensitive or restricted scopes"일 때 나온다(<https://support.google.com/cloud/answer/7454865>). 업데이트 페이지는 이 경고를 넘기는 안내를 두고 있다(`public-site/update/index.html`의 안내 2번). 둘 다 Apps Script 코드·배포를 바꾸는 쓰기 범위라 **둘 다 민감으로 보고 준비한다**. 다만 범위별 등급을 적은 공식 공개 문서는 찾지 못했으므로, 5-2의 2번에서 콘솔 화면으로 확정해 이 표를 고친다.

민감 범위 확인에 필요한 것(<https://support.google.com/cloud/answer/13464321>): 브랜드 확인 항목 전부 + 소유한 도메인의 홈페이지(로그인 화면만이면 안 되고 앱 설명과 방침 링크가 있어야 함), 같은 도메인의 개인정보처리방침(홈페이지와 동의 화면이 같은 주소를 가리킴), 모든 승인된 도메인의 Search Console 소유 확인(클라우드 프로젝트의 소유자·편집자 계정으로), 범위별 자세한 사유(좁은 범위로 안 되는 이유 포함), OAuth 승인 과정을 포함한 처음부터 끝까지의 시연 영상. 앱 확인 안내(<https://developers.google.com/apps-script/guides/client-verification>)는 대개 24~72시간에 답이 온다고 한다.

## 2. 내는 값

| 칸 (Google 인증 플랫폼) | 값 |
|---|---|
| 앱 이름 | `칠팔이 업데이트` (지금 이름 그대로. 바꾸면 업데이트 페이지 안내·방침의 "칠팔이 업데이트"도 함께 고친다) |
| 사용자 지원 이메일 | 개발자 계정 이메일(콘솔에서 고름) |
| 앱 로고 | `public-site/icon/chilpari-120.png` (120x120 PNG, 1MB 이하. `node tools/make-app-icons.mjs`가 만든다) |
| 앱 홈페이지 | `<공개 페이지>` (칠팔이 소개, 바닥 줄에 개인정보처리방침·이용 약관 링크) |
| 개인정보처리방침 | `<공개 페이지>privacy/` (`public-site/privacy/index.html`) |
| 서비스 약관 | `<공개 페이지>terms/` (`public-site/terms/index.html`) |
| 승인된 도메인 | `<계정>.github.io` (`github.io`는 공개 접미사라 계정 하위 도메인이 곧 등록 가능 도메인이다) |
| 개발자 연락처 이메일 | 개발자 계정 이메일 |
| 범위 | `.../auth/script.projects`, `.../auth/script.deployments` 두 개만 (`core/update-page.js`의 `UPDATE_SCOPES`) |
| 승인된 JavaScript 원본 | `https://<계정>.github.io` (와 로컬 시험 `http://localhost:8787`). 확인 신청 전에 localhost 원본은 지워도 된다(남겨 두면 검토자가 물을 수 있다) |

## 3. 범위 사유 (영어, 그대로 붙여 넣기)

### 3-1. `https://www.googleapis.com/auth/script.projects`

```text
Chilpari is a free, open-source tool that shows student call notices on classroom smart boards. Each school runs its own server: a Google Sheet with an Apps Script web app that lives in the school administrator's own Google account. The developer runs no server and never receives school or student data.

Our "server update" page lets that administrator update the Apps Script code of their own school server to a new release with one click, instead of copying files by hand. The page is opened from a menu in the school's own spreadsheet, which passes only the script ID of that one project.

We use script.projects to:
1. Read the current content of that single project (projects.getContent), only to confirm that it is a Chilpari server (required file names are present) and to detect whether the new release would need additional OAuth scopes, so the administrator can approve them first.
2. Replace the project content with the developer-signed release (projects.updateContent). The page verifies the release's signature before using it.
3. Create a new immutable version of the project (projects.versions.create) so the web app deployment can be pointed at it.

No narrower scope works: script.projects.readonly cannot update content or create versions, and Drive scopes are broader and do not cover version creation. The token is requested only when the administrator presses the Update button, kept only in page memory, sent only to script.googleapis.com, never stored or sent to the developer, and revoked as soon as the update finishes or the tab closes.
```

### 3-2. `https://www.googleapis.com/auth/script.deployments`

```text
After creating the new version, the update page must switch the school's existing web app deployment to that version, so the web app URL that classroom boards and teachers already use stays exactly the same.

We use script.deployments to:
1. Read the existing web app deployment of that single project (projects.deployments.get, or projects.deployments.list when the deployment ID was not provided), to keep its current configuration.
2. Update that same deployment to the new version number (projects.deployments.update), changing nothing else.

No narrower scope works: script.deployments.readonly cannot update a deployment, and creating a new deployment instead would change the web app URL and disconnect every classroom board. The token is kept only in page memory, never stored or sent to the developer, and revoked after use. We do not create or delete deployments.
```

### 3-3. 범위 화면에서 묻는 "How will the scopes be used?" 한 줄 요약

```text
An administrator updates the Apps Script code of their own school server (Chilpari) to a signed new release and points its existing web app deployment at the new version; nothing is stored or sent to the developer.
```

## 4. 시연 영상 대본

YouTube에 **일부 공개(unlisted)**로 올리고 링크를 신청서에 넣는다. 3~5분. 화면 글자가 한국어이므로 **영어 자막이나 영어 내레이션**을 붙인다. 구글 계정의 언어를 영어로 바꿔 두면 동의 화면이 영어로 나와 검토자가 읽기 쉽다.

준비:
- 테스트 학교 시트(가명 명단만. 실제 학생 이름이 화면에 나오면 안 된다, 절대 규칙 3). 브라우저 확장·북마크 막대에 개인 정보가 보이지 않게 새 크롬 프로필.
- 업데이트할 거리가 있어야 한다: 테스트 시트의 서버 버전이 공개된 `/server1/` 버전보다 낮아야 한다. 낮은 버전 템플릿 사본을 쓰거나, 시트 메뉴가 연 주소의 `v=`를 낮춘다(`docs/update-oauth-setup.md` 4장과 같은 방법).
- 이 OAuth 클라이언트의 테스트 사용자에 녹화용 계정을 넣거나(테스트 상태일 때), 이미 이전에 허용했다면 <https://myaccount.google.com/permissions>에서 `칠팔이 업데이트` 권한을 지워 동의 화면이 처음부터 나오게 한다.

녹화 순서:
1. (자막) "Chilpari is a free, open-source classroom call tool. Each school's server is an Apps Script web app in the administrator's own Google account."
2. 공개 페이지 `<공개 페이지>`를 연다. 위에서 아래로 훑고 바닥 줄의 **개인정보처리방침**을 눌러 방침(영어 요약 포함)을 보여 준다. (자막) "Homepage and privacy policy on the verified domain."
3. 테스트 학교 시트를 연다. 메뉴 **칠팔이 > 서버 업데이트** → 창의 **[업데이트 페이지 열기]**. (자막) "The administrator opens the update page from their own spreadsheet."
4. 업데이트 페이지에서 지금 버전 → 새 버전, 바뀐 것 목록을 보여 준다. (자막) "The page verifies the developer's signature on the new release before anything else."
5. **[업데이트]**를 누른다 → 구글 계정 고르기 → **동의 화면**. 여기서 멈추고:
   - 주소창을 크게 보여 **`client_id=`** 값이 신청한 클라이언트 ID와 같음을 보인다(검토자가 확인하는 부분).
   - 앱 이름 `칠팔이 업데이트`와 두 권한(Apps Script 프로젝트 만들기·업데이트, 배포 만들기·업데이트) 문구를 보인다. 두 칸을 모두 체크하고 **허용(Continue)**.
   - (자막) "Exactly two scopes: script.projects and script.deployments."
6. 단계가 차례로 체크되는 것을 보여 준다: 서버 코드 확인 → 서버 코드 바꾸기 → 새 버전 만들기 → 웹앱을 새 버전으로 옮기기. (자막) "script.projects: read content to confirm it is a Chilpari server, replace content, create a version. script.deployments: point the existing web app deployment to the new version."
7. "업데이트를 마쳤습니다 ... 구글에 받은 권한은 돌려줬습니다" 화면. (자막) "The token was kept in memory only and has been revoked."
8. Apps Script 편집기(시트 > 확장 프로그램 > Apps Script) → **배포 > 배포 관리**: 같은 배포 ID가 새 버전 번호를 가리키고 웹앱 주소가 그대로임을 보여 준다. (자막) "Same deployment, same web app URL, new version."
9. <https://myaccount.google.com/permissions>를 열어 `칠팔이 업데이트`가 남아 있지 않거나(돌려줌) 직접 지울 수 있음을 보인다. (자막) "Users can also revoke access here at any time."
10. (선택) 브라우저 개발자 도구 네트워크 탭으로 요청이 이 사이트·accounts.google.com·script.googleapis.com·oauth2.googleapis.com에만 가는 것을 짧게 보인다.

학교 서버 주소·교사용 링크 열쇠·스크립트 ID가 화면에 오래 보이지 않게 한다(테스트 시트라도). 업데이트 페이지는 조각을 읽자마자 주소창에서 지운다.

## 5. 남은 클릭 (사용자)

### 5-1. Search Console: 도메인 소유 확인

1. <https://search.google.com/search-console> → 속성 추가 → **URL 접두어** → `<허브>` 입력(맨 위 주소, `/chilpari/`가 아니다). 이 계정은 OAuth 클라이언트가 있는 클라우드 프로젝트의 **소유자나 편집자**여야 한다.
2. 확인 방법 **HTML 파일** → `google<…>.html` 파일을 받는다.
3. 그 파일을 허브 저장소(`<계정>/<계정>.github.io`) 맨 위에 그대로 커밋·push한다(Claude가 할 수 있다: 파일을 건네주면 된다). 1~2분 뒤 `<허브>google<…>.html`이 열리는지 본다.
4. Search Console에서 **확인**. 파일은 지우지 않는다(지우면 확인이 풀린다).

### 5-2. Google Cloud Console: 브랜딩·범위·게시·신청

1. <https://console.cloud.google.com/> → 프로젝트 `chilpari-update` → **Google 인증 플랫폼 → 브랜딩**:
   앱 이름, 지원 이메일, 로고 업로드(`chilpari-120.png`), 앱 홈페이지 `<공개 페이지>`, 개인정보처리방침 `<공개 페이지>privacy/`, 서비스 약관 `<공개 페이지>terms/`, 승인된 도메인 `<계정>.github.io`, 개발자 연락처 이메일 → 저장.
2. **데이터 액세스**: 범위가 두 개뿐인지 보고, 각 범위가 어느 칸(비민감 / **민감한 범위** / 제한된 범위)에 있는지 확인해 이 문서 1장 표를 고친다. 민감 칸의 범위마다 3장의 사유를 붙여 넣는다.
3. **대상(Audience)** → 게시 상태 **앱 게시(Publish app)** → 프로덕션. (이때부터 아무 계정이나 로그인되지만, 확인 전까지는 경고와 100명 한도가 있다.)
4. **확인 센터(Verification Center)** → **확인 준비(Prepare for verification)**: 위 값들을 확인하고, 시연 영상 YouTube 링크와 추가 설명(3-3 요약)을 넣고 **확인 요청 제출**.
5. 구글이 메일로 묻는 것(대개 영상 보완·방침 문구)에 답한다. 답이 오면 이 문서와 `docs/update-oauth-setup.md` 2장에 결과를 적는다.

### 5-3. 확인을 받은 뒤 (후속 PR)

- `public-site/update/index.html`의 안내 2번("Google에서 확인하지 않은 앱 ... 고급")을 지우고, `docs/install-guide.md`·FAQ의 같은 안내도 정리한다.
- `docs/update-oauth-setup.md` 2장 4번의 테스트 사용자 이야기를 "게시됨, 확인 완료"로 바꾼다.
- 범위를 하나라도 더하거나 바꾸면 다시 확인을 받아야 한다. 방침(`public-site/privacy/`)과 `UPDATE_SCOPES`는 `npm test`가 같게 지킨다.
