# directory — 공개 학교 목록 서비스 (운영자)

칠판 앱의 `학교 고르기`가 학교 이름 두세 글자로 학교 서버 주소를 찾게 해 주는 서비스. **운영자(개발자) 구글 계정**의 구글 시트 하나 + 그 시트에 붙은 Apps Script 웹앱(무료)이다. 설계는 `docs/spec-board-pairing.md` 8장.

- 두는 것: 학교 이름, NEIS 학교 코드, 교육청, 학교급, 학교 서버 주소, 상태(`공개`/`보류`/`해제`), 등록·확인 시각, 등록 비밀 **해시**.
- 두지 않는 것: 학생 정보, 호출, 보드 토큰, 교사 열쇠, 연결 코드(절대 규칙 2의 예외 범위). 이 서비스가 멈춰도 이미 연결된 칠판은 영향이 없다(목록은 연결할 때만 쓴다).
- 주간 시간표 중계(2026-12-31 결정): 학교가 NEIS 인증키를 넣지 않아도 주간 시간표가 나오도록, 학교 서버가 보낸 학교 코드·학년·반·주로 운영자 NEIS 키를 써 시간표를 가져와 준다. 결과(공개 정보)는 캐시에만 둔다. 이 서비스가 멈추면 키 없는 학교의 칠판에서 새 주 시간표만 안 나온다(학교 서버가 마지막 성공값을 쓴다).
- 학교 서버(`server/`)와 섞지 않는다. 학교 서버는 `server/Directory.js`의 `DIRECTORY_URL` 한 줄로만 이 서비스를 안다.

## 파일

| 파일 | 내용 |
|---|---|
| `appsscript.json` | 시간대 `Asia/Seoul`, V8, 웹앱 `executeAs: USER_DEPLOYING`(나로 실행), `access: ANYONE_ANONYMOUS`(모든 사용자, 로그인 없이) |
| `Code.js` | `doGet`(검색), `doPost`(`neisSearch`·`register`·`unregister`·`timetable`), 주소 확인 콜백, 하루 빈도 제한 |
| `Store.js` | 목록 시트(탭 `학교`) 읽기·쓰기, 검색 캐시(조각, 6시간) |
| `Neis.js` | 운영자 NEIS 인증키로 학교 공식 정보(후보 찾기, 코드로 찾기)와 주간 시간표 중계(`handleTimetable_`) |
| `Menu.js` | 운영자 시트 메뉴 `칠팔이 목록`: 초기화, NEIS 인증키 넣기, 보류 목록 보기, 보류 승인, 검색 캐시 다시 만들기(시트 주인만) |
| `core/directory.js` | 순수 로직(검색, 등록 규칙, 해제, 보류 승인, 빈도 제한, 캐시 조각). `node:test`로 시험(`core/directory.test.js`) |
| `core_generated.js` | **자동 생성, 직접 고치지 않는다.** `npm run sync:core`가 `directory/core/*.js`와 그 파일이 부르는 `core/` 파일(`directory-link`, `token`, `neis`, `neis-relay`)을 묶는다 |
| `.claspignore` | `clasp push`에 `appsscript.json`과 이 폴더 바로 아래 `.js`만 올린다(`core/`·README 제외) |

## API (앱·학교 서버가 따르는 계약)

모든 응답은 JSON(`ContentService`, 구글 사용자 콘텐츠 주소로 한 번 리다이렉트된다). 예외 문구는 내보내지 않는다.

### `GET ?q=<학교 이름 2~20자>` — 칠판 앱

- 검색어는 제어문자·꺾쇠를 빼고 공백을 하나로 줄인 뒤 2~20자(코드 포인트)여야 한다. 아니면 `{ "ok": false, "error": "bad_request" }`.
- `공개` 항목 중 학교 이름에 검색어가 들어 있는 것(띄어쓰기·영문 대소문자 무시). 이름이 검색어로 시작하는 학교 먼저, 그다음 짧은 이름, 이름·교육청 순. 최대 20개.
- 응답: `{ "ok": true, "schools": [{ "code": "1234567", "name": "샘플중학교", "region": "OO교육청", "kind": "중학교", "url": "<학교 서버 주소>" }], "more": false }`. `more`는 20개를 넘어 잘렸을 때 `true`(앱은 "더 구체적으로 입력" 안내).
- 캐시만 읽으므로 빈도 제한이 없다. 서버 오류는 `{ "ok": false, "error": "server_error" }`.
- `q` 없이 부르면 `{ "ok": true, "service": "chilpari-directory" }`(배포 확인용).

### `POST {action:'neisSearch', q}` — 학교 시트 메뉴 `학교 등록`

- `{ ok: true, status: 'ok', schools: [{ code, name, region, kind, address }] }`(최대 10곳), `{ ok: true, status: 'empty'|'too_many', schools: [] }`.
- 오류: `bad_request`(q가 2~20자 아님), `busy`(전체 하루 500번), `neis_error`(운영자 NEIS 키 없음·NEIS 실패).

### `POST {action:'register', code, url, nonce, secret?}` — 학교 시트 메뉴 `학교 등록`

1. 모양 검사: `code` 숫자 7자리, `url` 구글 웹앱 배포 주소(`https://script.google.com/…/exec`), `nonce` 16진수 32자, `secret`(있으면) 16진수 64자. 주소가 틀리면 `bad_url`, 나머지는 `bad_request`.
2. 빈도 제한: 같은 코드 하루 5번, 전체 하루 200번(등록·해제 합산, 실패한 시도도 센다) → `busy`.
3. 주소 확인: `url?page=listcheck&n=<nonce>`를 GET 해서 `chilpari-listcheck:<nonce>`가 와야 한다. 아니면 `check_failed`.
4. 학교 이름·교육청·학교급은 학교가 보낸 값이 아니라 NEIS 공식 정보(`neisSearch` 캐시, 없으면 코드로 조회). 없으면 `not_found`, NEIS 실패는 `neis_error`.
5. 등록 규칙(`core/directory.js` `planRegister`, 표 시험 있음):

| 지금 목록 | 학교가 보낸 것 | 결과 |
|---|---|---|
| 같은 코드 `공개` 없음 | — | `공개`(해제 줄이나 같은 주소 보류 줄이 있으면 그 줄을 다시 씀), 새 비밀 |
| 같은 코드 `공개`, 비밀 맞음 | 새 주소 | 주소 바꿈 `updated`, 비밀 그대로 |
| 같은 코드 `공개`, 비밀 맞음 | 같은 주소 | `public`(확인 시각만), 비밀 그대로 |
| 같은 코드 `공개`, 비밀 없음·틀림 | 같은 주소 | `public`, 새 비밀(그 배포가 확인값에 답했으므로 주인) |
| 같은 코드 `공개`, 비밀 없음·틀림 | 다른 주소 | `보류`(검색에 안 나옴), 새 비밀. 같은 코드 보류는 3줄까지(넘으면 `busy`) |
| 다른 코드가 같은 주소로 `공개` | — | `url_taken` |

- 응답: `{ ok: true, state: 'public'|'updated'|'pending', school: { code, name, region, kind }, secret? }`. `secret`은 새로 발급했을 때만 온다. 학교는 Script Properties `DIRECTORY_SECRET`에 두고, 목록은 SHA-256 해시만 둔다.

### `POST {action:'unregister', code, secret}` — 학교 시트 메뉴 `학교 등록 해제`

- 같은 코드의 `공개`·`보류` 줄 중 비밀이 맞는 줄을 `해제`로. 응답 `{ ok: true, state: 'removed' }`, 오류 `not_found`, `bad_secret`, `busy`, `bad_request`.

### `POST {action:'timetable', code, grade, klass, week}` — 학교 서버 `boardInfo` (2026-12-31)

학교에 NEIS 인증키가 없을 때 학교 서버가 부른다(`server/Info.js` `neisRelayWeek_`). 규칙은 `core/neis-relay.js`(표 시험 있음).

1. 모양 검사: `code` 숫자 7자리, `grade` 1~6 정수, `klass` 1~99 정수, `week` 월요일 `YYYYMMDD`이고 오늘 주에서 앞뒤 27주 안. 아니면 `bad_request`. 다른 칸은 버린다.
2. 목록에 **공개**로 있는 학교 코드만. 아니면 `not_registered`(학교 서버는 시간표를 숨기고 10분 뒤 다시 묻는다).
3. 학교급은 목록 항목 값. 시간표를 지원하지 않는 학교급이면 `{ ok: true, status: 'unsupported' }`.
4. 학급·주 캐시(6시간, 빈 시간표 10분)가 있으면 그것. 그 학급·주가 실패 뒤 쉬는 중(5분)이면 `{ ok: true, status: 'error' }`.
5. 빈도 제한(캐시 계수, 한 시간): 같은 코드 150번, 전체 1500번 → `busy`. 캐시 적중은 세지 않는다.
6. 운영자 키(`NEIS_API_KEY`)가 없으면 `neis_error`. 교육청 코드는 NEIS 학교기본정보에서(6시간 캐시). NEIS 시간표(학교급별 주소, 월~금, 쪽 넘김 최대 3쪽)를 받는다.

- 응답: `{ ok: true, status: 'ok', weekStartYmd, days: [{ ymd, periods: [{ period, subject }] }] }`, `{ ok: true, status: 'empty', weekStartYmd }`, `{ ok: true, status: 'unsupported' }`, `{ ok: true, status: 'error', code? }`(`code`는 `ERROR-336` 같은 NEIS 결과 코드 모양일 때만).
- 키·요청 주소·예외 문구는 응답·로그에 없다. 시트에는 아무것도 쓰지 않는다.

## 운영자 배포 절차

운영자 계정은 학교 계정과 분리하고 2단계 인증을 켠다. 목록 서비스 주소는 **공개 값**이지만, 학교 시트·스크립트 주소와 섞이지 않게 채팅에 붙이지 않는다.

### Claude(메인 세션)가 사용자 Mac에서 할 수 있는 것 (clasp, 로그인은 사용자)

테스트 계정으로 `clasp login`이 된 상태를 전제로 한다. 저장소 루트의 `.clasp.json`(학교 서버용, rootDir `server`)을 덮어쓰지 않도록 **`directory/` 안에서** 실행한다.

```sh
cd directory
clasp create --type sheets --title "칠팔이 학교 목록" --rootDir .   # directory/.clasp.json 생성(gitignore). 새 시트 + 붙은 스크립트
git checkout -- appsscript.json                                     # clasp create가 덮어쓴 설정(시간대·webapp)을 되돌린다
clasp show-file-status                                              # 올라갈 파일이 appsscript.json, Code.js, Menu.js, Neis.js, Store.js, core_generated.js뿐인지 확인
clasp push
clasp create-deployment --description "목록 v1"                     # 첫 배포. 출력의 배포 ID를 기억한다(채팅·저장소에 쓰지 않는다)
```

- 코드를 고친 뒤: `npm run sync:core` → `clasp push` → **같은 배포를 새 버전으로** `clasp update-deployment <배포ID> --description "목록 vN"`. 새 배포를 만들면 주소가 바뀌어 `DIRECTORY_URL`·모든 앱·모든 학교 서버를 다시 내야 한다(8-2a).
- clasp 명령 이름은 clasp 3.x 기준이다(2.x는 `clasp status`·`clasp deploy`·`clasp deploy -i <배포ID>`). 버전이 다르면 `clasp --help`로 맞춘다.
- `.clasp.json`은 커밋하지 않는다(위생 검사가 막는다).

### 사용자가 직접 해야 하는 것 (약 15분)

1. **권한 승인**: 만든 시트를 연다(`clasp open-container` 또는 드라이브에서 `칠팔이 학교 목록`). 메뉴 `칠팔이 목록 > 초기화`를 처음 누르면 구글 권한 창이 뜬다 → 계정 선택 → "확인되지 않은 앱" 화면이면 `고급` → `칠팔이 학교 목록(으)로 이동` → `허용`. 권한은 시트, 외부 요청(UrlFetch), 메뉴다. 초기화가 끝나면 탭 `학교`가 생긴다.
2. **NEIS 인증키**: NEIS 교육정보 개방 포털에서 운영자 계정으로 인증키를 발급받아 메뉴 `칠팔이 목록 > NEIS 인증키 넣기`에 붙여 넣는다(채팅에 붙이지 않는다).
3. **웹앱 배포 확인**: Apps Script 편집기 > 배포 > 배포 관리에서 방금 배포가 **웹 앱, 실행: 나, 액세스: 모든 사용자**인지 본다(`appsscript.json`대로면 그렇다). 아니면 연필 > 같은 값으로 고치고 `배포`. 처음 배포에서 승인 창이 또 뜨면 1과 같이 허용한다.
4. **동작 확인**: 웹 앱 주소를 브라우저 주소창에 열면 `{"ok":true,"service":"chilpari-directory"}`, 뒤에 `?q=샘플`을 붙이면 `{"ok":true,"schools":[],"more":false}`가 나와야 한다(아직 등록 없음).
5. **주소 넣기**: 웹 앱 주소를 복사해 `server/Directory.js`의 `const DIRECTORY_URL = '';` 따옴표 안에 직접 넣고(줄 끝 `// gitleaks:allow` 주석은 그대로) 커밋하는 PR을 연다. 또는 메인 세션에 "주소를 넣을 준비가 됐다"고 말하면 Claude가 파일을 열어 둔 상태로 안내한다. 이 줄 밖에 웹앱 주소를 쓰면 위생 검사가 실패한다.
6. **테스트 학교로 등록 시험**: 테스트 학교 시트(학교 서버)에 새 코드를 넣고 새 버전으로 배포 → `교사용 링크 복사`(열쇠 만들기) → `학교 등록` → 학교 이름 → 번호 → 확인 → `등록했습니다`. 목록 시트 `학교` 탭에 `공개` 줄이 생기고, 4의 `?q=` 검색에 나오는지 본다. 보류 시험은 다른 테스트 학교 서버에서 같은 학교를 골라 등록 → `운영자 확인 뒤 공개됩니다` → 메뉴 `보류 목록 보기`·`보류 승인`.

### 운영 메모

- 보류는 같은 학교를 다른 주소로 올리려는 경우다. 학교에 확인한 뒤 `보류 승인`(행 번호)으로 공개하면 같은 학교의 예전 공개 줄은 `해제`된다. 시트를 손으로 고쳤으면 `검색 캐시 다시 만들기`를 누른다(아니면 최대 6시간 뒤 반영).
- 빈도 제한 계수는 Script Properties `RATE_W_<날짜>…`, `RATE_N_<날짜>`에 하루 단위로 두고 지난 날의 것은 다음 요청 때 지운다. 시간표 중계의 계수는 캐시 `TTR_<한국 날짜·시>…`(1시간).
- 할당량(개인 gmail): UrlFetch 하루 20,000번(등록 1번에 확인 1번 + NEIS 0~1번, 시간표 중계는 학급·주 하나에 6시간마다 1번), 동시 실행 30. 검색은 캐시 읽기만 한다. 자세한 것은 spec 8-4.
- 실제 배포의 응답 시간·리다이렉트 동작, 학교 서버 → 목록 POST가 리다이렉트를 따라 JSON을 받는지는 아직 확인하지 않았다(`needs-device-test`).
