# tools

- `check-repo-hygiene.mjs`: 추적 중인 파일에 명단·비밀 파일이 섞였는지 검사 (`npm run hygiene`, CI에서도 실행)
- `setup-github.sh`: GitHub 라벨과 마일스톤을 한 번에 만든다 (`gh` 로그인 필요)
- `fake-apps-script.mjs`: 시험용 가짜 Apps Script 환경(가짜 `SpreadsheetApp`, 시트, 안내창). `server/*.js`를 구글 없이 Node에서 돌린다
- `setup-menu.test.mjs`, `roster-menu.test.mjs`, `send-call.test.mjs`, `token-menu.test.mjs`, `board-poll.test.mjs`, `board-report.test.mjs`, `call-statuses.test.mjs`, `board-page.test.mjs`(보드 화면을 가짜 화면 요소로 돌려 봄), `teacher-page.test.mjs`(교사용 화면을 같은 방식으로 돌려 봄), `roster-dialog.test.mjs`(명단 등록 창의 서버 함수와 화면): 시트 초기화 메뉴, 가명 명단 메뉴, `sendCall`, 연결 코드 메뉴, `boardPoll`, `boardReport`, `getCallStatuses`, 명단 등록 창을 가짜 환경으로 시험한다 (잠금·캐시·UUID도 가짜)
- `make-samples.mjs`: `samples/`의 가명 샘플 7종을 만든다(외부 라이브러리 없이 xlsx·CP949를 직접 씀, 같은 입력이면 같은 바이트). `node tools/make-samples.mjs`로 쓰고 `--check`로 디스크의 파일과 같은지 검사한다. `make-samples.test.mjs`가 샘플을 입력으로 파일 읽기를 시험한다
- `sync-core.mjs`: `core/`의 순수 로직을 Apps Script용 한 파일(`server/core_generated.js`)로 만든다 (`npm run sync:core`). `--check`는 복사본이 최신인지만 검사한다 (`npm run check:core`, `npm test`에도 포함)
- `make-board-fixtures.mjs`: Kotlin 쪽 통신·보고 로직(연결 코드, 폴링 인자·간격, 서버 시계 보정, 만료 판단, 보고 정책)을 `core/`와 맞추는 계약 픽스처 6종을 `android/app/src/test/resources/contract/*.json`으로 만든다(시각·무작위 고정, 이름은 가명만). `npm run make:fixtures`로 쓰고 `--check`로 디스크의 파일과 같은지 검사한다. `make-board-fixtures.test.mjs`가 결정성, 디스크와 일치, 가명만, 대표 사례 포함을 시험한다. core 규칙을 바꾸면 이 시험이 실패하므로 `npm run make:fixtures`로 다시 만들어 커밋한다
- `fake-board-server.mjs`: 가짜 보드 서버. 실제 `server/*.js`를 가짜 Apps Script 환경으로 돌리는 작은 HTTP 서버(외부 패키지 없음)로, 안드로이드 앱과 부하 시뮬레이터가 계약과 실패 상황을 시험하는 데 쓴다. 개발 컴퓨터에서만 돈다. 실제 구글·학교 정보는 쓰지 않고 명단은 가명, 토큰은 가짜 값이다. `fake-board-server.test.mjs`가 시험한다.
  - 켜기: `node tools/fake-board-server.mjs --port 8787` (`--redirect`를 붙이면 POST를 Apps Script처럼 302로 응답한 뒤 다른 주소에서 JSON을 준다. 기본은 루프백(`127.0.0.1`)에만 연다)
  - 붙는 주소: 에뮬레이터는 `http://10.0.2.2:8787`, USB로 연결한 폰은 `adb reverse tcp:8787 tcp:8787`을 한 번 실행한 뒤 `http://127.0.0.1:8787`. 앱에 넣을 연결 코드는 `GET /admin/connection-code`가 준다(가짜 토큰, 콘솔에는 찍지 않는다. 주소가 `http://`라서 디버그 빌드에서만 받아들여야 한다)
  - `POST /exec`: `doPost`와 같은 JSON 계약. `GET /exec`: `doGet`과 같은 결과. `GET /exec?page=board`는 실제 보드 화면, `&wrap=iframe`을 더하면 `HtmlService`처럼 한 번 감싼 화면(안쪽에 `srcdoc` iframe)으로 다리 객체가 안쪽에서도 보이는지 시험할 수 있다. 이 서버의 화면에는 `google.script.run`이 없으므로 웹 모드 화면이 서버를 부르는 것까지는 시험하지 못한다(앱 모드 다리 시험용)
  - 관리 경로(`/admin/*`, 루프백에서 온 요청만): `GET state`(시계·모드·주입 목록·학급 목록), `GET reports`(받은 `boardReport`의 순서 기록: 번호, 서버 시각, 호출 ID 앞 8자, 단계, 결과), `GET connection-code`, `POST seed`(`{grade, class, type, number, message, place}`로 가명 호출 심기), `POST delay`(`{ms, echoMs}`), `POST inject`(`{kind: busy|server_error|html|drop|hang, times, at: exec|echo, action}`; `times: null`은 계속, `{clear: true}`는 비움), `POST clock`(`{advanceMs}`, `{setIso, freeze}`, `{reset: true}`), `POST mode`(`{redirect}`), `POST reset`
  - 콘솔에는 호출 ID 앞 8자와 단계만 찍는다(토큰·본문 없음)
- `android-service-scenario.sh`: 포그라운드 서비스(#63) 기기 시나리오(adb). 서비스 유형·락·알림 채널·죽은 뒤 되살아남·알림 권한 거부 중 유지를 `dumpsys`로 확인한다. `ANDROID_SERIAL`로 기기를 고르고(일련번호는 저장소에 쓰지 않음), 사람이 기기에서 직접 돌린다(CI 아님, `needs-device-test`). 기본은 연결 설정 없는 시나리오만 보고 `HAS_CONNECTION=1`이면 전체를 본다
- `android-boot-scenario.sh`: 부팅·앱 업데이트 뒤 서비스 재시작(#64) 기기 시나리오(adb). 에뮬레이터 전용(`ANDROID_SERIAL=emulator-*`, 개인 폰 제외). `adb reboot` 뒤 연결 코드 없음(서비스·알림 없음)과 있음(사람 손 없이 서비스가 살아 있음, 첫 폴링까지 시간)을 본다. 사람이 직접 돌린다(CI 아님, `needs-device-test`)
