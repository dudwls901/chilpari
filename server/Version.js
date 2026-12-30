// U1 버전 확인 0단계 (docs/design-auto-update.md 6장·7장). 상수와 비교 규칙은 core/version.js(version_)에 있다.
//   1. 응답의 apiVersion: boardPoll·boardInfo·교사 함수 6개의 성공 응답에 { apiVersion } 칸을 더한다(apiVersionField_).
//   2. "새 버전 있음": 정리 작업 트리거(server/Cleanup.js, 1시간마다)가 12시간에 한 번 개발자의 공개 파일 release/latest.json을 읽어
//      최신 릴리스 번호를 Script Properties에 둔다(refreshLatestRelease_). 시트를 열 때 onOpen이 그 값만 보고 알린다(releaseNoticeOnOpen_).
//
// 왜 이렇게 하나
// - onOpen은 단순 트리거라 UrlFetchApp(외부 요청)을 쓸 수 없다. 그래서 요청은 이미 있는 정리 작업 트리거(관리자가 `초기화`로 켠 것)가 하고,
//   onOpen은 저장된 값만 읽어 시트 오른쪽 아래 알림(toast)으로 보인다. 관리자가 할 일·메뉴·권한은 늘지 않는다
//   (외부 요청 권한은 NEIS·학교 등록이 이미 쓴다).
// - 요청은 주소만 있는 GET이다. 학교를 알아볼 수 있는 값(학교 코드·서버 주소·토큰·열쇠·학생 정보)은 주소·헤더·본문 어디에도 넣지 않는다(절대 규칙 2).
// - 받은 글은 버전 번호 모양만 꺼내 쓰고, 그 밖의 글은 버린다. 실패해도 정리 작업과 메뉴에는 영향이 없다.

// 개발자가 공개한 최신 릴리스 파일 (공개 값, 절대 규칙 4의 공개 주소 예외와 같은 성격). 저장소에서 이 주소를 쓰는 곳은 이 한 줄뿐이다(시험이 확인한다).
// 기본 브랜치(main)의 release/latest.json이므로 develop → main 릴리스 병합 때 바뀐다.
const RELEASE_LATEST_URL = 'https://raw.githubusercontent.com/dudwls901/chilpari/main/release/latest.json';

const RELEASE_LATEST_PROP = 'RELEASE_LATEST'; // 마지막으로 읽은 최신 릴리스 번호 ('주.부.수')
const RELEASE_CHECKED_PROP = 'RELEASE_CHECKED_AT'; // 마지막으로 물어본 시각(ms). 실패해도 남겨 12시간 동안 다시 묻지 않는다

// 응답에 더할 칸. 성공 응답에만 쓴다: { ok: true, ..., ...apiVersionField_() }
function apiVersionField_() {
  return { apiVersion: version_.API_VERSION };
}

// 정리 작업 트리거가 부른다. 12시간이 지났을 때만 한 번 GET. 돌려주는 값(시험용): 'skipped' | 'saved' | 'bad' | 'failed'
function refreshLatestRelease_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const now = Date.now();
    const raw = props.getProperty(RELEASE_CHECKED_PROP);
    if (!version_.shouldCheckRelease(raw === null ? null : Number(raw), now)) return 'skipped';
    props.setProperty(RELEASE_CHECKED_PROP, String(now));
    const got = readLatestReleaseFile_();
    if (got.result !== 'saved') return got.result;
    props.setProperty(RELEASE_LATEST_PROP, got.latest);
    return 'saved';
  } catch (e) {
    console.error('최신 릴리스 확인 실패');
    return 'failed';
  }
}

// release/latest.json을 한 번 읽는다(주소만 있는 GET). 결과 { result: 'saved'|'bad'|'failed', latest }
function readLatestReleaseFile_() {
  let res;
  try {
    res = UrlFetchApp.fetch(RELEASE_LATEST_URL, { method: 'get', muteHttpExceptions: true, followRedirects: true });
  } catch (e) {
    return { result: 'failed', latest: null }; // 닿지 못함. 예외 문구는 남기지 않는다
  }
  if (res.getResponseCode() !== 200) return { result: 'failed', latest: null };
  const latest = version_.readLatestRelease(res.getContentText());
  return latest === null ? { result: 'bad', latest: null } : { result: 'saved', latest };
}

// 메뉴 `서버 업데이트` 창이 부른다: 지금 최신 번호(못 읽으면 null). 읽으면 알림용 값도 고쳐 둔다
function fetchLatestRelease_() {
  try {
    const got = readLatestReleaseFile_();
    if (got.result !== 'saved') return null;
    PropertiesService.getScriptProperties().setProperty(RELEASE_LATEST_PROP, got.latest);
    return got.latest;
  } catch (e) {
    return null;
  }
}

// onOpen(단순 트리거)이 메뉴를 만든 뒤 부른다. 외부 요청은 하지 않고 저장된 값만 본다. 실패해도 아무것도 하지 않는다.
// 알림을 띄웠으면 true (알림은 한 번에 하나라서 onOpen이 다음 알림을 건너뛴다)
function releaseNoticeOnOpen_() {
  try {
    const latest = PropertiesService.getScriptProperties().getProperty(RELEASE_LATEST_PROP);
    const text = version_.releaseNoticeText(version_.SERVER_VERSION, latest);
    if (text !== null) {
      SpreadsheetApp.getActiveSpreadsheet().toast(text, '칠팔이 업데이트', 15);
      return true;
    }
  } catch (e) {
    // 안내는 덤이다. 메뉴는 이미 만들었다
  }
  return false;
}
