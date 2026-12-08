# server — U1 학교 서버 (Apps Script)

학교 관리자의 구글 계정에서 도는 Apps Script 웹앱과 구글 시트(학생, 호출 두 탭). 학생 정보는 여기에만 있다.

- 화면에서 부를 수 있는 함수 6개: `listClasses`, `listStudents`, `sendCall`, `getCallStatuses`, `boardPoll`, `boardReport`
- 명단 등록 창(붙여넣기, xlsx/csv 올리기), 가명 명단 만들기, 연결 코드 만들기 메뉴
- 배포: `clasp push` (사용자 Mac에서, 테스트 계정으로). `.clasp.json`은 커밋하지 않고 `.clasp.json.example`만 둔다
- 실제 학교의 값(NEIS 키, 보드 토큰)은 Script Properties에만 둔다

기술 명세 작성 전이라 아직 코드가 없다.
