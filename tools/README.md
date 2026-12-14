# tools

- `check-repo-hygiene.mjs`: 추적 중인 파일에 명단·비밀 파일이 섞였는지 검사 (`npm run hygiene`, CI에서도 실행)
- `setup-github.sh`: GitHub 라벨과 마일스톤을 한 번에 만든다 (`gh` 로그인 필요)
- `fake-apps-script.mjs`: 시험용 가짜 Apps Script 환경(가짜 `SpreadsheetApp`, 시트, 안내창). `server/*.js`를 구글 없이 Node에서 돌린다
- `setup-menu.test.mjs`, `roster-menu.test.mjs`, `send-call.test.mjs`, `token-menu.test.mjs`, `board-poll.test.mjs`, `board-report.test.mjs`, `call-statuses.test.mjs`, `board-page.test.mjs`(보드 화면을 가짜 화면 요소로 돌려 봄), `teacher-page.test.mjs`(교사용 화면을 같은 방식으로 돌려 봄), `roster-dialog.test.mjs`(명단 등록 창의 서버 함수와 화면): 시트 초기화 메뉴, 가명 명단 메뉴, `sendCall`, 연결 코드 메뉴, `boardPoll`, `boardReport`, `getCallStatuses`, 명단 등록 창을 가짜 환경으로 시험한다 (잠금·캐시·UUID도 가짜)
- `make-samples.mjs`: `samples/`의 가명 샘플 7종을 만든다(외부 라이브러리 없이 xlsx·CP949를 직접 씀, 같은 입력이면 같은 바이트). `node tools/make-samples.mjs`로 쓰고 `--check`로 디스크의 파일과 같은지 검사한다. `make-samples.test.mjs`가 샘플을 입력으로 파일 읽기를 시험한다
- `sync-core.mjs`: `core/`의 순수 로직을 Apps Script용 한 파일(`server/core_generated.js`)로 만든다 (`npm run sync:core`). `--check`는 복사본이 최신인지만 검사한다 (`npm run check:core`, `npm test`에도 포함)
- `make-board-fixtures.mjs`: Kotlin 쪽 통신·보고 로직(연결 코드, 폴링 인자·간격, 서버 시계 보정, 만료 판단, 보고 정책)을 `core/`와 맞추는 계약 픽스처 6종을 `android/app/src/test/resources/contract/*.json`으로 만든다(시각·무작위 고정, 이름은 가명만). `npm run make:fixtures`로 쓰고 `--check`로 디스크의 파일과 같은지 검사한다. `make-board-fixtures.test.mjs`가 결정성, 디스크와 일치, 가명만, 대표 사례 포함을 시험한다. core 규칙을 바꾸면 이 시험이 실패하므로 `npm run make:fixtures`로 다시 만들어 커밋한다
