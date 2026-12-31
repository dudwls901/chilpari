# server — U1 학교 서버 (Apps Script)

학교 관리자의 구글 계정에서 도는 Apps Script 웹앱과 구글 시트(학생, 호출 두 탭). 학생 정보는 여기에만 있다.

- 화면에서 부를 수 있는 함수 13개: `listClasses`, `listStudents`, `sendCall`, `getCallStatuses`, `boardPoll`, `boardReport`, 보드용 `boardInfo`(이슈 #92·#93), 교사용 공지 `listNotices`·`saveNotices`(이슈 #139, 수업 링크도 같은 두 함수가 맡는다: `docs/design-class-link.md`), 칠판 QR 연결 `pairStart`·`pairClaim`·`pairInfo`·`pairDecide`(`docs/spec-board-pairing.md`) (docs/decisions.md). 교사용 6개(`listClasses`·`listStudents`·`sendCall`·`getCallStatuses`·`listNotices`·`saveNotices`)는 첫 인자로 **교사용 링크 열쇠**를 받는다(2026-12-21 결정, `docs/spec-board-pairing.md` 9장)
- 메뉴(관리자 흐름 순서, 2026-12-23 이슈 #187): **처음 설정**, 도움말 (설치 안내) / 명단 등록 창(붙여넣기, xlsx/csv 올리기), 가명 명단 만들기, 학교 등록, 교사용 링크 복사, 교시 시간 설정, NEIS 인증키 넣기 (선택, 보통 필요 없음) / 칠판 연결 기록 보기, NEIS 상태 확인, 화면 자동 업데이트 켜기·끄기, 서버 업데이트 / 예비·되돌리기 어려운 메뉴: 초기화, 연결 코드 보기 (예비), NEIS 설정 지우기, 학교 등록 해제, 교사용 열쇠 새로 만들기, 칠판 토큰 새로 만들기
- 처음 설치는 메뉴 `칠팔이 > 처음 설정` 하나로 한다(`docs/design-admin-setup.md`). 창이 체크리스트와 다음 할 일 단추를 보이고, 시트·정리 작업은 알아서 준비한다. NEIS 인증키는 선택이고 보통 필요 없다(없어도 급식·학사일정은 키 없이, 주간 시간표는 공개 학교 목록 서비스가 개발자 공용 키로 중계해 나온다, 2026-12-31)
- 막히면 메뉴 `칠팔이 > 도움말 (설치 안내)`(`처음 설정` 바로 아래)에서 그림으로 된 설치 안내·교사 안내를 연다. 교사는 교사용 웹 머리줄의 `사용법`으로 연다
- 배포: `clasp push` (사용자 Mac에서, 테스트 계정으로). `.clasp.json`은 커밋하지 않고 `.clasp.json.example`만 둔다
- 실제 학교의 값(NEIS 키, 보드 토큰 해시 `BOARD_TOKEN_HASH`와 평문 `BOARD_TOKEN`, 교사용 열쇠 `TEACHER_KEY`, 웹앱 주소 `WEB_APP_URL`, 연결 기록 `PAIR_LOG`)은 Script Properties에만 둔다. 수업 링크는 학급마다 `CLASS_LINK_<학년>_<반>`(교사가 넣은 공개 주소, 끝나면 정리 작업이 지운다)

## 학교 설치 (템플릿 시트 사본 만들기, 2026-12-24 결정)

학교 관리자는 코드를 붙여 넣지 않는다. 개발자가 공개한 템플릿 시트(칠팔이 서버 코드가 들어 있음)의 사본을 자기 구글 계정에 만든다.

- 템플릿 사본 만들기: https://docs.google.com/spreadsheets/d/145Ip1cDvYcvw8LzYgY3hdcPCMTNXWE5-RvJiv4eJuMU/copy <!-- gitleaks:allow (개발자의 공개 템플릿, 저장소에서 이 한 줄뿐) -->

1. 학교 관리자 구글 계정으로 위 링크를 열고 [사본 만들기]를 누른다. 사본(시트 + 연결된 Apps Script)이 관리자의 드라이브에 생긴다. 학생 정보는 이 사본에만 쌓이고 템플릿·개발자에게는 가지 않는다.
2. 사본에서 `확장 프로그램 > Apps Script` → `배포 > 새 배포 > 웹 앱`(실행: 나, 액세스: 모든 사용자). 처음 한 번 구글 권한 승인 화면이 뜬다.
3. 시트로 돌아와 새로고침 → 메뉴 `칠팔이 > 처음 설정`. 배포를 잊었으면 창이 절차를 번호로 보여 준다.

그림이 든 단계별 안내(구글 경고 화면 넘기기, 칠판 설치·연결 포함)는 [`docs/install-guide.md`](../docs/install-guide.md).

이 링크는 저장소에서 이 한 줄에만 둔다(학교 시트 주소는 저장소에 쓰지 않는다. `npm run hygiene`이 다른 곳의 시트 주소를 막는다). 템플릿의 서버 코드는 개발자가 서버 릴리스마다 새로 넣는다. 화면 코드는 자동 업데이트로 바뀌므로 템플릿을 고칠 필요가 없다. 이미 설치한 학교의 서버 코드 업데이트는 시트 메뉴 `서버 업데이트`가 여는 공개 업데이트 페이지로 한다(2026-12-27, `docs/design-server-update.md`. 그 메뉴가 든 버전으로는 한 번 사본으로 옮긴다).

## 설치 뒤 교사용 링크 보내기

1. 웹앱을 배포한 뒤(배포 > 새 배포 > 웹 앱, 실행: 나, 액세스: 모든 사용자. 웹앱 배포는 하나만 두고, 코드를 바꾸면 새 배포를 만들지 말고 그 배포를 새 버전으로 갱신한다) 시트 메뉴 `칠팔이 > 교사용 링크 복사`를 누른다.
2. 처음이면 "교사용 링크를 만들까요?"에 [예]. 이때부터 교사 화면은 교사용 링크(`<웹앱 주소>?page=teacher&k=<열쇠>`)로만 열린다. 열쇠를 만들기 전(이행 중)에는 지금처럼 `?page=teacher`만으로 열린다.
3. 웹앱 주소를 묻는 창이 뜨면 배포 관리에서 지금 웹 앱의 `/exec`로 끝나는 주소를 붙여 넣는다. 메뉴는 저장해 둔 주소(`WEB_APP_URL`) → 스크립트가 아는 주소(`getUrl()`) 순으로 그 주소의 `?page=listcheck`를 불러 이 코드가 답하는 주소만 쓴다. 답하는 주소가 없을 때(처음, 또는 알던 배포가 없어졌거나 옛 코드일 때)만 묻고, 붙여 넣은 주소도 같은 점검을 통과해야 저장한다.
4. 창의 [복사]로 링크를 복사해 선생님들께 보낸다(교사 단톡방 등). 학생에게는 보내지 않는다. 선생님들은 즐겨찾기(또는 홈 화면에 추가)해 둔다. 같은 기기는 열쇠를 기억해 `?page=teacher`만으로도 열리지만(편의), 아이폰은 기억이 지워질 수 있어 링크를 쓰는 것이 기준이다.
5. 링크가 새어 나갔으면 `교사용 열쇠 새로 만들기`(두 번 확인). 옛 링크와 기기에 기억된 옛 열쇠는 바로 막히고, 새 링크를 다시 보낸다. 칠판(보드) 연결에는 영향이 없다.

## 칠판 QR 연결 준비 (설계 `docs/spec-board-pairing.md`)

칠판 앱이 QR로 연결하려면 서버에 교사용 열쇠, 토큰 평문, 웹앱 주소가 있어야 한다. 없으면 칠판의 연결 요청(`pairStart`)이 `not_ready`로 거절된다.

1. 아래 `학교 등록`을 하면 빠진 교사용 열쇠와 칠판 토큰(해시와 평문)을 알아서 만든다(2026-12-22). 이 버전 전에 연결 코드를 만들었던 서버(해시만 있음)는 한 번 묻고 새로 만든다. 그러면 연결 코드로 붙은 칠판은 QR로 다시 연결해야 한다.
2. 학교 등록을 하지 않고 시험할 때는 `교사용 링크 복사`(열쇠·웹앱 주소)와 `연결 코드 보기 (예비)`(토큰이 없으면 만들지 묻는다)로도 준비된다.
3. `칠판 연결 기록 보기`의 맨 위가 `QR 연결 준비: 됨`이면 된다. 아니면 빠진 것을 알려 준다.
4. 승인은 교사용 웹 안에서 한다(2026-12-24). 칠판이 연결을 기다리면 열려 있는 교사용 웹 맨 위에 `1학년 4반 칠판이 연결을 기다립니다` 카드(확인 숫자, 승인·거절)가 몇 초 안에 뜬다. 교사용 웹의 `칠판 QR 찍기`로 칠판 QR을 찍어도 같은 카드가 뜬다(브라우저가 카메라·QR 읽기를 지원할 때). 폰 기본 카메라로 QR을 찍으면 승인 화면(`?page=approve`)이 열리고, 그 브라우저에 교사용 링크가 열린 적이 있으면 바로 승인되고 아니면 `교사용 웹에서 승인하세요` 안내만 보인다.
5. 승인·거절은 `칠판 연결 기록 보기`에 남는다(학생 정보 없음). 낯선 승인이 있으면 `칠판 토큰 새로 만들기`(두 번 확인)로 토큰을 바꾸고 모든 칠판을 QR로 다시 연결한다.
6. `연결 코드 보기 (예비)`는 QR 연결이 안 될 때만 쓴다. 저장된 토큰으로 연결 코드를 보여 줄 뿐 새로 만들지 않으므로 열어도 칠판이 끊기지 않는다.

## 파일

| 파일 | 내용 |
|---|---|
| `appsscript.json` | Apps Script 설정 (시간대 Asia/Seoul, V8, 웹앱: 나로 실행·모든 사용자). 권한 목록(`oauthScopes`)을 명시한다: 지금 쓰는 권한 다섯(`docs/design-server-update.md` 6장). Apps Script API 권한은 두지 않는다(업데이트 페이지가 그때마다 받는다). 권한을 더하면 이 목록에 적고, 그 버전은 업데이트 페이지가 "권한이 하나 더 필요"로 다룬다 |
| `ServerUpdate.js` | 메뉴 `서버 업데이트`(`menuServerUpdate`, 편집자만). 지금 버전·최신 버전(`release/latest.json`, `fetchLatestRelease_`)과 업데이트 페이지 링크(`SCREEN_PAGE_URL + 'update/'` + 조각 `#s=스크립트 ID&d=웹앱 배포 ID&v=버전`, 배포 ID는 `?page=listcheck`로 점검한 주소에서)를 창에 넘긴다. Apps Script API는 부르지 않는다(`docs/design-server-update.md`) |
| `ServerUpdatePage.html` | 서버 업데이트 창. 지금·최신 버전과 [업데이트 페이지 열기](새 탭, referrer·opener 없음). 서버를 부르지 않고 글자는 textContent로만 |
| `Code.js` | 웹앱 진입점. `doGet`(화면·상태 글자, `?page=approve` 승인 화면), `doPost`(화면 없는 보드용 JSON 진입점: `boardPoll`·`boardReport`와 칠판 연결 `pairClasses`·`pairStart`·`pairClaim`만 열고 같은 함수를 부른다, 명세 5-3b) |
| `Pairing.js` | 칠판 QR 연결: `pairStart`(요청, 캐시 10분, 10분 30건), `pairClaim`(S 확인, 승인되면 토큰), `pairInfo`·`pairDecide`(교사용 웹·승인 화면, 교사 열쇠 필수. `pairInfo(열쇠)`는 요청번호 없이 부르면 기다리는 요청 목록, 캐시 `PAIR_INDEX`), `doPost` 전용 `pairClassesPost_`(학년·반 번호 쌍), 연결 기록 `PAIR_LOG`와 메뉴 `칠판 연결 기록 보기`. 시트를 건드리지 않는다 |
| `ApprovePage.html` | 칠판 연결 승인 화면(폰 기본 카메라로 QR을 찍었을 때의 지름길). 열쇠는 이 기기 저장소에서만 꺼내고, 없으면 `교사용 웹에서 승인하세요` 안내만(서버를 부르지 않고 아무것도 기억하지 않는다). 부르는 서버 함수는 `pairInfo`, `pairDecide` 둘뿐 |
| `Setup.js` | 메뉴 만들기(`onOpen`)와 관리 메뉴 `칠팔이 > 초기화`(예비): 학생·호출 시트와 머리글을 만든다. 편집자만 실행 |
| `SetupWizard.js` | 메뉴 `도움말 (설치 안내)`(`menuHelp`, 편집자만, `HelpPage.html` 창)와 `처음 설정`(이슈 #187): 메뉴 `menuSetup`과 창이 부르는 `setupRun({ action })` 하나(편집자만, 공개 함수 13개 그대로). 자동 초기화 `ensureSetup_`(시트·정리 작업 트리거를 멱등하게 준비, 시트가 필요한 메뉴가 먼저 부른다), 체크리스트 상태(규칙은 `core/admin-setup.js`), 창 안의 학교 찾기·등록·교사용 링크, `onOpen` 알림 `setupNoticeOnOpen_`(시트 머리글과 Script Properties만 읽는다). 상태 응답에는 주소·열쇠·토큰이 없다 |
| `SetupPage.html` | 처음 설정 창(720x640). 맨 위에 `그림으로 된 설치 안내 보기` 링크(주소는 서버가 끼움). `google.script.run.setupRun`만 부르고 글자는 textContent로만 넣는다. 확인이 필요한 단계(이전 서버의 칠판 토큰, 교사용 열쇠 처음 만들기)는 창 안에서 묻는다 |
| `HelpPage.html` | 도움말 창. 그림으로 된 설치 안내·교사 안내 링크 두 개뿐(스크립트 없음, 서버 함수를 부르지 않음). 주소는 `guideUrls_`(ScreenUpdate.js)가 `SCREEN_PAGE_URL`에서 만들어 끼우고, 새 탭·referrer 없이 연다 |
| `Calls.js` | 화면에서 부르는 서버 함수 `sendCall`(호출 보내기). 잠금 안에서 순번을 정하고 한 줄을 쓴다 |
| `Classes.js` | 화면에서 부르는 서버 함수 `listClasses`(학급 목록), `listStudents`(한 학급의 학생 목록). 읽기만 한다 |
| `Info.js` | 보드용 `boardInfo`(오늘 급식·학사일정, NEIS. 인증키는 선택: 없으면 키 없이 급식·학사일정을 가져오고 주간 시간표는 목록 서비스 중계(`neisRelayWeek_`, 학교 코드·학년·반·주만 보냄, 목록에 공개 등록되지 않았으면 `no_key`), 키가 있으면 그 키로 직접. 등록 기록만 있는 서버는 학교 코드로 교육청 코드를 한 번 채운다)와 학교 찾기(`neisFindSchools_`, 학교 서버가 NEIS를 직접 부른다), 메뉴 `NEIS 인증키 넣기 (선택, 보통 필요 없음)`(함수 `menuNeisSetup`. 학교가 없을 때만 학교 이름 → 후보 번호)·`NEIS 상태 확인`(설정 저장 여부와 NEIS 응답 종류, 주간 시간표를 학교 키·공용 키 중 무엇으로 가져오는지를 고정 문구로 보여 줌, 키·코드 값은 보이지 않음)·`NEIS 설정 지우기`. 키를 넣거나 지우면 공지 번호를 올려 칠판이 곧 다시 받는다. 키·학교 코드는 Script Properties에만 둔다 |
| `Directory.js` | 관리 메뉴 `학교 등록`·`학교 등록 해제`(공개 학교 목록, `docs/spec-board-pairing.md` 8장)와 `doGet ?page=listcheck`(목록 서비스의 등록 확인에 캐시의 1회용 확인값으로만 답함). 목록 서비스 주소 `DIRECTORY_URL`은 **저장소에서 웹앱 주소를 쓸 수 있는 유일한 한 줄**(8-2a, 위생 검사)이고 비어 있으면 메뉴가 `목록 서비스 준비 중`을 보인다. 등록 비밀은 Script Properties `DIRECTORY_SECRET`·`DIRECTORY_CODE`에만. 등록에 싣는 웹앱 주소는 `webAppUrlForMenu_`(TeacherKey.js)가 `?page=listcheck` 점검을 통과시킨 것만 쓴다(옛 코드·없어진 배포면 붙여 넣게 하고, 그것도 안 되면 배포 관리 안내로 멈춘다). QR 연결 준비(`pairReadiness_`: 교사 열쇠·토큰 평문·웹앱 주소) 중 빠진 열쇠·토큰은 마지막 확인 뒤에 만든다(해시만 있는 이전 서버는 먼저 묻는다). 웹앱 주소를 모르면 안내하고 멈춘다 |
| `TeacherKey.js` | 교사용 링크 열쇠: 교사 함수 6개가 맨 먼저 부르는 `checkTeacherKey_`(상수 시간 비교, 틀리면 `bad_key`, 열쇠가 없는 서버는 이행 규칙으로 통과), `doGet`이 교사 화면에 끼우는 값, 메뉴 `교사용 링크 복사`·`교사용 열쇠 새로 만들기`(편집자만). 열쇠는 Script Properties `TEACHER_KEY`에만. 메뉴가 쓰는 웹앱 주소(`webAppUrlForMenu_`)는 저장한 주소 → `getUrl()` 순으로 `webAppSelfCheck_`(`?page=listcheck`를 불러 `ok`/`old`/`unreachable`, 주소는 로그에 남기지 않음)를 통과한 것만 쓰고 `WEB_APP_URL`에 저장한다(`getUrl()`이 없어진 배포 주소를 줄 수 있다, 2026-12-22 실제 시트). QR 승인 주소(`webAppUrl_`, Pairing.js)도 저장한 주소가 먼저 |
| `TeacherLinkPage.html` | 교사용 링크 창. [복사]는 창 안에서만 클립보드에 넣는다. 링크 QR(관리자 폰으로 찍어 열기)을 화면용 core의 `qr_`로 창 안 캔버스에 그린다. 교사 안내 링크(`guideUrls_`가 끼움, 새 탭·referrer 없이, 열쇠 없음)를 함께 보인다. 서버 함수를 부르지 않는다 |
| `Token.js` | 관리 메뉴 `연결 코드 보기 (예비)`(`menuConnectionCode`: 저장된 토큰으로 코드를 보여 줄 뿐 새로 만들지 않음, 없으면 만들지 묻는다)·`칠판 토큰 새로 만들기`(`menuBoardTokenRenew`, 두 번 확인)와 보드 요청의 토큰 검사 `checkBoardToken_`. 토큰은 `makeBoardToken_`이 해시(검사용)와 평문(QR 연결용 `BOARD_TOKEN`)으로 Script Properties에 함께 저장. 코드는 `ConnectionCodePage.html` 창에만 끼워 보여 준다 |
| `ConnectionCodePage.html` | 연결 코드 창. `파일로 받기`는 창 안(브라우저)에서 Blob으로 `chilpari-code.txt`(코드 한 줄)를 만들어 내려받게 한다. 서버 함수를 부르지 않는다(공개 함수 9개 그대로). 키보드로 치기 어려운 칠판용(앱의 `파일에서 가져오기`, 이슈 #81). 실제 구글 창에서 내려받아지는지는 사람이 확인한다 |
| `BoardPage.html` | 웹 보드 화면(B1 연결 설정, B2 대기, B3 호출). `Code.js`의 `doGet`이 `?page=board`로 내려 준다. 처음 열면 칠판 QR 연결(학년·반 숫자 단추 → QR·확인 숫자 → 교사 폰 승인, `pairStart`·`pairClaim`)을 보이고 연결 코드 입력은 예비 단추로 둔다(`docs/spec-board-pairing.md` 11장). 승인되면 연결 코드와 같은 `localStorage`(`chilpari.board`)에 같은 모양으로 저장한다. 수업 링크: 그 학급에 링크가 있으면 대기 화면 아래 `공유 링크 보기` 단추, 누르면 큰 QR 카드를 켜고 끈다(`docs/design-class-link.md`) |
| `TeacherPage.html` | 교사용 웹 화면(T1 호출 화면: 이름 기억, 학급·학생 선택, 호출 보내기, 최근 호출 / T2: 상태 상세, 다시 호출, 오류 배너). `doGet`이 `?page=teacher`로 내려 준다. 부르는 서버 함수는 `listClasses`, `listStudents`, `sendCall`, `getCallStatuses`, `listNotices`, `saveNotices`와 칠판 연결 승인용 `pairInfo`, `pairDecide` 여덟 개뿐이고 모두 첫 인자로 교사용 링크 열쇠를 보낸다. 열쇠는 주소의 `&k=`에서 오고 기기에 기억하며, 없거나 거부되면 안내만 보인다. 칠판 연결 요청 카드: 화면이 보일 때 5초마다 `pairInfo(열쇠)`로 기다리는 요청을 묻고 맨 위에 카드(확인 숫자, 승인·거절)를 보인다. `칠판 QR 찍기`는 화면 안 카메라와 브라우저 내장 BarcodeDetector로 QR에서 요청번호만 읽는다(2026-12-24). 수업 링크 카드: 고른 학급에 링크를 저장·지운다(`saveNotices`의 `link`·`unlink`, `docs/design-class-link.md`) |
| `Bell.js` | 관리 메뉴 `칠팔이 > 교시 시간 설정`과 창이 부르는 `bellSave`·`bellClear`(편집자만, 서버가 표를 다시 검사, Script Properties `BELL_SCHEDULE`). `boardInfo`가 `bellsField_`로 `bells`를 싣는다 (공개 함수 9개 그대로) |
| `BellPage.html` | 종 시간 설정 창(700x600): 입력 칸 → 계산된 표(직접 수정 가능) → 오류 표시 → 저장·초기화 |
| `ClassLink.js` | 수업 링크(2026-12-24 결정, `docs/design-class-link.md`). 새 공개 함수 없이 `saveNotices`의 `link`·`unlink`(`saveClassLink_`), `listNotices`·`saveNotices` 응답의 `links`(`classLinksField_`), `boardInfo`의 `classLink`(`classLinkField_`, 그 학급 것만, 남은 초)를 맡는다. 끝 시각은 저장할 때 종 시간으로 정하고(그 교시 뒤 쉬는 시간 끝, 없으면 50분), 저장·지울 때 공지 번호를 올린다. Script Properties `CLASS_LINK_<학년>_<반>`, 정리 작업이 끝난 키를 지운다(`purgeClassLinks_`). 링크를 바깥으로 보내거나 열어 보지 않는다 |
| `core_client.html` | 자동 생성. 화면에서 쓰는 core 로직(`npm run sync:core`) |
| `screen_loader.html` | 자동 생성. 보드·교사용 화면의 껍데기(원본 `core/screen-update.js`, `npm run sync:core`). 개발자 공개 페이지의 서명된 화면을 받아 확인하고, 아니면 내장본을 실행한다 |
| `ScreenUpdate.js` | 화면 코드 업데이트 2단계(`docs/design-auto-update.md` 7장, `docs/screen-signing.md`). 공개 페이지 주소 `SCREEN_PAGE_URL`(저장소에서 이 한 줄뿐, 그림 안내 주소 `guideUrls_`도 여기서 만든다)·서명 공개키 `SCREEN_PUBLIC_KEY`(자리표시자 `''`면 내장본만), doGet이 껍데기에 끼우는 값(`screenShellFields_`), 시트 메뉴 `화면 자동 업데이트 켜기·끄기`(Script Properties `SCREEN_UPDATE`='off') |
| `Board.js` | 보드용 서버 함수 `boardPoll`(토큰 검사 → 마지막 신호 갱신 → 새 호출 돌려주기), `boardReport`(수신·표시 시도 보고를 전이표대로 반영) |
| `Status.js` | 교사용 서버 함수 `getCallStatuses`(호출 상태와 보드 마지막 신호를 읽기만 한다. 보드 토큰은 받지 않고 교사용 열쇠를 받는다) |
| `Roster.js` | 관리 메뉴 `칠팔이 > 가명 명단 만들기`: 시험용 가명 학생 명단을 학생 시트에 채운다. 편집자만 실행 |
| `RosterDialog.js` | 관리 메뉴 `칠팔이 > 명단 등록`과 창이 부르는 `rosterPreview`(미리보기), `rosterRegister`(등록). 편집자만. 창(`RosterDialogPage.html`)은 화면용 core 묶음을 끼워 넣어 파일(xlsx/csv)을 브라우저 안에서만 읽는다(서버 함수는 그대로 둘). 잠금 안에서 위치를 정해 `setValues`로 쓰고 flush한 뒤 푼다 (명세 5-5) |
| `RosterDialogPage.html` | 명단 등록 창 화면(붙여넣기 탭). `google.script.run`으로 위 두 함수만 부른다 |
| `Handover.js` | 메뉴 `데이터 이전`(`menuHandover`)과 창이 부르는 `handoverRun({ action })` 하나(편집자만, 공개 함수 13개 그대로, `docs/design-handover.md`). 지금은 백업 파일만: `backup`(묶음을 창에만 돌려줌), `backupDone`(`LAST_BACKUP_AT`), `restore`(다시 검사·덮어쓰기 확인·잠금 안 쓰기·실패하면 되돌림, `SEQ_FLOOR`), `reregister`(같은 등록 비밀로 목록 주소를 새 서버로), `link`. 순번 바닥 `seqFloor_`, `onOpen` 백업 알림 `backupNoticeOnOpen_`(180일, 한 달에 한 번) |
| `HandoverPage.html` | 데이터 이전 창(720x660). 세 가지(①② `준비 중`), 백업 받기(비밀번호 두 번 → 창 안 WebCrypto로 잠가 Blob으로 내려받기), 되살리기(파일·비밀번호 → 창 안에서 풀기 → 미리보기 → 가져오기 → 학교 목록 주소 바꾸기 → 새 교사용 링크), 백업으로 안 되는 것 안내. 비밀번호는 서버로 보내지 않는다 |
| `Cleanup.js` | 정리 작업 `cleanupCalls`(시간 트리거가 1시간마다 부른다): 만료된 호출을 `EXPIRED`로 저장하고 30일 지난 본문을 비운다. 잠금 안에서 읽고 필요한 칸만 쓰고 flush한 뒤 푼다. `초기화` 메뉴가 트리거를 켠다(중복 없이). 끝에 `refreshLatestRelease_`(Version.js)도 부른다 |
| `Version.js` | 버전 확인 0단계(`docs/design-auto-update.md` 6장·7장). 상수 `SERVER_VERSION`(릴리스 번호)·`API_VERSION`(정수)과 비교 규칙은 `core/version.js`. ① `apiVersionField_`: 공개 함수 8개(`boardPoll`·`boardInfo`·교사 함수 6개)의 성공 응답에 `apiVersion`을 붙인다. ② `refreshLatestRelease_`: 정리 작업 트리거가 12시간에 한 번 개발자의 공개 파일 `release/latest.json`(기본 브랜치 `main`, 주소 `RELEASE_LATEST_URL`은 저장소에서 이 한 줄뿐)을 주소만 있는 GET으로 읽어 번호만 Script Properties `RELEASE_LATEST`에 둔다(물은 시각 `RELEASE_CHECKED_AT`). 학교를 알아볼 값은 보내지 않는다. ③ `releaseNoticeOnOpen_`: `onOpen`(단순 트리거라 외부 요청을 못 한다)이 저장된 번호만 보고 더 새 버전이면 시트 오른쪽 아래 알림(toast)을 띄운다. 관리자 메뉴·할 일은 늘지 않는다 |
| `core_generated.js` | **자동 생성. 직접 고치지 않는다.** `core/`의 순수 로직을 한 파일로 묶은 것 |

## 시트에 연결된 프로젝트

메뉴(`onOpen`)는 구글 시트에 연결된 스크립트에서만 만들 수 있다. 개발·시험은 테스트 계정에서 `clasp create --type sheets --rootDir server`로 만든 시트 + 연결 스크립트를 쓴다(가명 데이터만). 학교 설치는 개발자의 공개 템플릿 시트를 복사하는 방식이다(위 `학교 설치`). 템플릿은 개발자가 서버 릴리스마다 코드를 새로 넣고, Script Properties(키·토큰·열쇠)와 학생 정보는 두지 않는다.

- 메뉴에서 부르는 함수(`menuInit` 등)는 이름으로 불려서 전역 함수가 된다. 전역 함수는 교사용 웹 화면에서도 부를 수 있으므로 **편집자가 아니면 거부**한다(`assertEditor_`). 그 밖의 도우미는 이름을 밑줄(`_`)로 끝낸다.
- 시트 스키마(열 이름·순서)와 점검 규칙은 `core/schema.js`, 편집자 판정은 `core/permission.js`에 있고 Node에서 시험한다. `Setup.js` 자체는 `tools/setup-menu.test.mjs`가 가짜 `SpreadsheetApp`으로 시험한다. 진짜 Apps Script에서 도는지는 사람이 확인한다.

## 공개 학교 목록에 올리기 (설치 뒤 한 번)

칠판 앱의 QR 연결(`docs/spec-board-pairing.md`)에서 칠판이 학교 이름으로 이 서버를 찾으려면 학교를 공개 학교 목록에 올린다. 목록에는 학교 이름·NEIS 학교 코드·교육청·학교급·이 서버 주소만 올라간다.

1. 웹앱을 배포한다(배포 > 새 배포 > 웹 앱, 실행: 나, 액세스: 모든 사용자). **웹앱 배포는 하나만 둔다.** 코드를 바꿨으면 새 배포를 더 만들지 말고 배포 관리 > 연필(수정) > 버전: 새 버전 > 배포로 갱신한다. 배포가 둘 이상이면 스크립트가 아는 주소가 옛 코드가 도는 배포일 수 있다. 배포를 지웠는데 스크립트가 그 주소를 계속 알려 주는 일도 있다(2026-12-22 실제 시트, 404). 그러면 `학교 등록`·`교사용 링크 복사`가 웹앱 주소를 붙여 넣게 하고, 붙여 넣은 주소도 열리지 않으면 `이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다` 또는 `이 시트의 웹앱 주소에 닿지 못했습니다`를 보이고 멈추니, 모든 배포를 새 버전으로 바꾸거나 옛 배포를 보관(삭제)한다.
2. 시트 메뉴 `칠팔이 > 학교 등록` → (NEIS 설정이 있으면 그 학교, 없으면) 학교 이름 → 후보 번호 → 확인 → `등록했습니다`. 이미 다른 주소로 등록된 학교면 `운영자 확인 뒤 공개됩니다`. 교사용 열쇠·칠판 토큰이 없으면 이때 알아서 만든다(주소가 공개되기 전에 교사 화면을 잠근다). 열쇠를 새로 만들었으면 결과 안내에 `교사용 링크 복사`가 적힌다.
3. 시트 메뉴 `칠팔이 > 교사용 링크 복사`로 링크를 선생님들께 보낸다. 관리자 폰에서도 한 번 연다(칠판 연결 승인에 필요).
4. 목록에서 내리려면 `칠팔이 > 학교 등록 해제`. 이미 연결된 칠판은 영향이 없다.

목록 서비스가 아직 준비되지 않았으면(`DIRECTORY_URL`이 빈 값) `목록 서비스 준비 중`이 뜨고, 칠판은 `연결 코드 보기 (예비)`의 연결 코드로 연결한다. 실제 학교 등록은 교사용 링크 열쇠(1단계)와 칠판 연결 승인(2단계)이 배포된 뒤에 한다.

## 버전과 릴리스

- `core/version.js`의 `SERVER_VERSION`(사람에게 보이는 릴리스 번호 `주.부.수`)과 `API_VERSION`(정수, 호환되지 않게 바뀔 때만 올림)이 한 곳이다. 릴리스할 때 `SERVER_VERSION`과 `release/latest.json`의 `version`을 함께 올린다(다르면 `npm test`가 실패한다). 학교 서버는 `main`의 `release/latest.json`을 읽으므로 develop → main 병합 때 학교에 "새 버전 있음"이 뜬다.
- 학교 시트는 `초기화`로 켠 정리 작업 트리거가 돌아야(1시간마다, 확인은 12시간에 한 번) 새 버전을 안다. 시트를 열 때 오른쪽 아래에 `칠팔이 새 버전 …이 나왔습니다`가 뜬다. 실제 시트에서 뜨는지는 사람이 확인한다(needs-device-test).

## core 복사본

Apps Script에는 `import`/`export`가 없어서 `core/`를 그대로 쓸 수 없다. `npm run sync:core`가 `core/*.js`(테스트 제외)를 `server/core_generated.js` 한 파일로 만든다.

- `core/`를 고치면 `npm run sync:core`를 실행하고 **복사본도 같은 커밋에 올린다.** 다르면 `npm test`(CI)가 실패한다. 직접 확인은 `npm run check:core`.
- 복사본을 저장소에 두는 이유: 학교 관리자가 `server/`만 보고 Apps Script에 붙여 넣어 설치할 수 있어야 하고(템플릿 복사 설치), 리뷰에서 실제로 올라가는 코드를 볼 수 있어야 한다.
- 파일마다 `이름_` 상수 하나만 전역에 둔다. 예: `core/state.js` → `state_.applyReport(...)`. Apps Script는 전역 **함수**를 화면에서 부를 수 있게 하므로, 함수로 두면 내부 함수까지 공개된다. 상수는 부를 수 없다. 전역에 함수가 새지 않는지는 테스트가 확인한다.
- `core/` 파일이 서로 불러오는 형식은 `import { a, b } from './이름.js';`만 지원하고, `export`는 `export const/function/class`만 지원한다. 그 밖의 문법은 스크립트가 오류로 막는다.
