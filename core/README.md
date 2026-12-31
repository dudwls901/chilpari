# core — 환경에 상관없는 순수 로직

호출 상태 전이, 요청 검증, 설정 상수, 명단 파서 같은 순수 함수. 시트·캐시·시계·브라우저에 의존하지 않고, 필요한 것은 인자로 받는다. Node의 `node:test`로 테스트한다.

| 파일 | 내용 | 명세 |
|---|---|---|
| `config.js` | 설정 상수와 검증 | spec-poc1.md 3장 |
| `state.js` | 호출 상태 전이(`applyReport`), 시간을 반영한 상태(`resolveStatus`) | 4장 |
| `call.js` | 호출 요청 검증(`validateCallRequest`) | 5-1 |
| `schema.js` | 시트 스키마(학생 5열, 호출 16열)와 초기화 계획(`planInit`) | 2장, 5-4 |
| `cell.js` | 시트에 쓸 사용자 글 준비(`toCellText`: 맨 앞 작은따옴표 접두) | 2장 쓰기 규칙 |
| `pseudonym.js` | 가명 명단 만들기(`planRoster`, `generateRoster`) | 5-4 |
| `roster-index.js` | 학생 시트의 행으로 학급·학생 찾기(`buildRosterIndex`) | 5-1 |
| `class-list.js` | 학급 목록(`buildClassList`), 한 학급의 학생 목록(`buildStudentList`), 인자 검사(`validateClassArgs`) | 5 |
| `call-record.js` | 호출 기록 만들기·시트 한 줄로 바꾸기·읽기, 호출ID, 분당 호출 수 | 2-2, 5-1 |
| `token.js` | 보드 토큰 만들기·해시·검사, 연결 코드 만들기·읽기(해시 함수는 인자로 받는다) | 5-2, 5-4 |
| `poll.js` | 보드 폴링: 인자 검사, 반·커서·만료 필터와 필드 제한, 읽기 생략 판단 | 5-2 |
| `call-status.js` | 호출 상태 조회: ID 배열 검사(최대 50), 상태 계산(만료 반영)과 필드 제한, 보드 마지막 신호 모음 | 5-3a |
| `report.js` | 보드 보고의 입력 검사, 보고로 바뀌는 열 | 5-3 |
| `roster-parse.js` | 명단 붙여넣기 파서(`parseRosterText`: 머리글·제목·합계 건너뜀, 문제 행, 알림, 읽은 행 수·등록할 행 수), 학년·반 검사, 학급 교체 계획(`planReplace`) | 5-5 |
| `roster-file.js` | 명단 파일 올리기: 파일(xlsx, csv, 글자)의 바이트를 읽어 학급 묶음으로 나누고 학년·반을 찾는다(열, 제목 행, 5자리 학번, 탭·파일 이름). 압축 풀기는 인자. 화면용 묶음에 들어간다 | 5-5 |
| `zip-read.js`, `xml-lite.js`, `xlsx-read.js`, `csv-read.js` | `roster-file.js`가 쓰는 읽기 부품: zip 중앙 디렉터리, 작은 XML 읽기, xlsx(공유 문자열·병합·숨긴 시트), 글자 인코딩 판별(UTF-8/16, CP949)과 칸 나누기 | 5-5 |
| `board-ui.js` | 웹 보드 화면의 논리: 시계·반 이름, 설정 검사·저장 형식, 연결 상태, 폴링 간격. 화면용 묶음(`server/core_client.html`)에도 들어간다 | 7 |
| `teacher-ui.js` | 교사용 웹 화면의 논리: 보낸사람 이름 검사(`SENDER_MAX_LEN`), 이름·마지막 학급·마지막 장소 저장 형식, 학급 칩·학생 격자 정리, 이름·번호 검색, 목록 오류 안내. 화면용 묶음에도 들어간다 | 9 |
| `teacher-view.js` | 교사 화면 호출 패널·최근 호출의 논리: 상태 칩 결정표(`deriveTeacherStatus`, 4-3), 호출 요청 만들기·오류 안내, 카드 모으기·상태 반영(수신·표시 시각 포함), 세션 저장 형식. 화면용 묶음에도 들어간다 | 4-3, 9-1 |
| `teacher-detail.js` | 교사 화면 T2의 논리: 칩별 안내 문구, 단계별 시각 줄(낮은 상태에는 높은 단계의 값을 보이지 않음), 보드 마지막 신호 문구, 다시 호출 요청(`buildRecallRequest`, 응답 없음·만료만), 오류 배너(보내지지 않음 / 보냈는지 모름 / 상태를 알 수 없음). 화면용 묶음에도 들어간다 | 9-2 |
| `tts-text.js` | 읽는 문장(개별·반 전체, 장소 있음·없음, 메시지 옵션)과 음성 고르기. 기기에 설치된 한국어 음성(localService)만 고른다 | 6 |
| `diag.js` | 웹 보드 진단(B4)의 기록(폴링 성공·실패, 응답 시간, 마지막 수신 호출)과 리포트 만들기. 허용 목록 항목만 읽어 연결 코드·이름이 리포트에 안 들어간다 | 7 |
| `board-queue.js` | 웹 보드의 호출 큐: 받기, 하나씩 띄우기, 자동 닫힘, 터치, 남은 시간, 서버 시계 차이, 보고 재시도 판단 | 7 |
| `cleanup.js` | 정리 작업의 대상 선정(`planCleanup`: 만료 처리할 줄, 30일 지나 본문을 비울 줄), 본문 열 묶음 | 2-2, 4-2 |
| `teacher-key.js` | 교사용 링크 열쇠: 만들기(UUID 2개 → URL 안전 43자), 모양, 서버 검사(`verifyTeacherKey`, 상수 시간, 열쇠가 없는 서버는 이행 규칙으로 통과), 링크·웹앱 주소 모양, 화면의 열쇠 고르기(주소 > 기억), 안내 문구. 화면용 묶음에도 들어간다 | spec-board-pairing.md 9 |
| `pairing.js` | 칠판 QR 연결: 요청번호 R·확인 숫자 C 만들기, h·S 모양과 확인(원본 바이트 해시 + 16진수 글자 해시 안전망), 상태 전이(대기 → 승인됨/거절됨, S 틀림 5번 삭제, 결정 한 번), 만료(대기 10분·처리 뒤 2분), `pairStart` 상한(10분 30건), 연결 기록 줄(`PAIR_LOG`, 50건·8000바이트), 승인 화면·교사 화면 글과 기다리는 요청 기억. 화면용 묶음에도 들어간다 | spec-board-pairing.md 4~6 |
| `qr.js` | QR 코드 만들기(글자 → 칸, 오류 정정 L/M/Q/H, 마스크 자동), 그릴 크기(`fitScale`)와 캔버스 그리기(`paintQr`, 문맥은 인자). Project Nayuki의 QR Code generator library(MIT)를 옮긴 것이고 Java판 1.8.0과 같은 칸인지 시험한다(`NOTICE.md`). 화면용 묶음에 들어간다 | spec-board-pairing.md 10-3·11 |
| `board-pairing.js` | 웹 보드의 칠판 QR 연결 흐름: 학년·반 숫자 단추 → `pairStart`·`pairClaim`(서버 호출·타이머·시계·S/h 만들기는 인자) → 승인되면 `{ token, grade, class }` 저장, 거절·만료(새 QR 3번)·busy·실패 처리, 응답 읽기 표. 화면용 묶음에 들어간다 | spec-board-pairing.md 11, 13장 5단계 |
| `class-link.js` | 수업 링크: 주소 검사·정리(`normalizeLink`, http(s)만·500자·사용자 정보 거부·한글 경로 인코딩), 칠판에 보일 주소(`displayAddress`), 끝 시각(`linkWindow`: 그 교시 뒤 쉬는 시간 끝, 마지막 교시 +10분, 종 시간 없으면 50분, 23:59까지), 저장 글자·키, 보드·교사 응답 모양, 칠판 상태(단추로 켜고 끄기·만료). 화면용 묶음에도 들어간다 | design-class-link.md |
| `shortcut.js` | 교사용 웹 바로가기 만들기: User-Agent로 기기·브라우저·앱 안 브라우저 판별(`detectDevice`), 바로가기 창인지(`isInstalledMode`), 기기별 안내(`shortcutPlan`), 윈도우 `.url`·맥 `.webloc` 파일 글, 앱 안 브라우저에서 바깥 브라우저로 넘기는 주소(`kakaotalk://`, `intent://`). 화면용 묶음에 들어간다 | design-teacher-shortcut.md |
| `handover-bundle.js` | 데이터 이전 묶음: 넣는 값(허용 목록)·빼는 값, 모양·버전·크기 검사(`validateBundle`), 미리보기 숫자, 새 서버 쓰기 계획(`planRestore`: 덮어쓰기 확인, 지울 키, 공지 번호, `SEQ_FLOOR`), 백업 알림 판단. 화면용 묶음에 들어간다 | design-handover.md 2-1, 10장 2단계 |
| `handover.js` | 데이터 이전 ① 담당자 바꾸기: 상황 판단(`judgeSituation`: 주인 바뀜·옮김 상태·보통·모름), 시트를 열 때 알림 판단(시트 주인에게만), 마무리하기 화면 줄, 실행 계정 확인값 `RUN_AS_PROBE`의 모양(메뉴가 적고 웹앱이 같은 확인값에만 한 번 답함), 이메일 대신 쓰는 해시의 입력(스크립트 ID 섞음) | design-handover.md 3장, 10장 1단계 |
| `backup-crypto.js` | 백업 파일 잠그기·풀기(PBKDF2-SHA256 600,000번 + AES-256-GCM, 머리는 AAD, WebCrypto는 인자), 비밀번호 규칙, 파일 이름. 화면용 묶음에 들어간다(데이터 이전 창) | design-handover.md 6장, 10장 3단계 |
| `multi-login.js` | 크롬에 구글 계정이 여러 개 로그인돼 있을 때의 안내(`MULTI_LOGIN_HINT`)와 시트 창의 google.script.run 실패 문구(`dialogFailText`). 화면용 묶음에 들어간다 | install-guide.md 문제가 생기면 |
| `permission.js` | 관리 함수 실행자가 시트 편집자인지(`isSheetEditor`) | 5-4 |
| `directory-link.js` | 학교 서버와 공개 학교 목록 서비스(`directory/`)가 함께 쓰는 약속: 웹앱 주소·확인값·등록 비밀 모양, `?page=listcheck` 답, 검색어 정리, 메뉴 안내 문구. 목록 서비스의 순수 로직은 `directory/core/directory.js` | spec-board-pairing 8장 |

- 시각은 ISO 8601 문자열로 주고받고, 현재 시각(`now`)은 항상 인자로 받는다.
- 파일은 ES 모듈(`export`)이다. Apps Script용으로는 `npm run sync:core`가 `server/core_generated.js`로 묶는다. `core/`를 고치면 복사본도 같은 커밋에 올린다. 쓸 수 있는 문법은 `server/README.md`에 있다.
- 테스트의 이름·명단은 가명만 쓴다.
