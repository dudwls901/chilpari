// U1 정리 작업 (이슈 #15). 시간 기반 트리거가 정해진 간격으로 부른다.
//   1. 만료 시각이 지난 ACCEPTED/BOARD_RECEIVED 호출을 EXPIRED로 저장한다 (DISPLAY_ATTEMPTED는 그대로).
//   2. 생성 후 30일(BODY_RETENTION_SEC)이 지난 호출의 본문(보낸사람, 이름, 메시지, 장소)을 비운다. 순번·상태·시각은 남긴다.
// 어느 행을 바꿀지는 core/cleanup.js(cleanup_)가 정한다. 여기서는 시트를 읽고 쓰고 잠그기만 한다.
//
// 규칙
// - 트리거가 부르는 함수는 전역 이름이 있어야 해서 `cleanupCalls`는 이름이 밑줄로 끝나지 않는다. 화면에서 불러도 같은 일(멱등한 정리)만 하고
//   아무것도 돌려주지 않는다. 일은 `cleanupCalls_`가 하고, 시험은 그쪽 결과를 본다.
// - 읽고 계산하고 쓰는 일을 모두 잠금 안에서 한다 (sendCall·boardReport와 같은 잠금). 잠금을 얻은 뒤에 시트를 읽으므로 그 사이에 바뀐 값을 덮어쓰지 않는다.
// - 쓰기 규칙(docs/spec-poc1.md 2장): appendRow를 쓰지 않고, 행 위치를 정해 setValues로 필요한 칸만 쓴다. 지우는 값은 빈 글이다.
// - 쓴 뒤 잠금을 풀기 전에 SpreadsheetApp.flush()를 부른다 (반영되기 전에 잠금이 풀리면 이어서 온 보고가 이전 값을 읽는다).
// - 오류 문구는 로그에만 남기고 돌려주는 값에는 넣지 않는다.

const CLEANUP_HANDLER = 'cleanupCalls';
const CLEANUP_INTERVAL_HOURS = 1;

// 트리거가 부르는 진입점
function cleanupCalls() {
  releaseScheduleForCleanup_(); // 보드도 교사 화면도 없어 남은 예약 호출을 풀어 준다 (server/Schedule.js)
  cleanupCalls_();
  purgeNotices_(); // 만료된 공지도 함께 지운다 (이슈 #139)
  purgeClassLinks_(); // 끝난 수업 링크 키도 지운다 (server/ClassLink.js)
  purgeExams_(); // 지난 시험 시간표 키도 지운다 (server/Exam.js)
  refreshYearEventsForCleanup_(); // D-day 방울 쪽의 연간 학사일정을 이어 받는다 (server/Info.js, 키가 없으면 여러 시간에 나눠 받는다)
  refreshLatestRelease_(); // 12시간에 한 번 개발자가 공개한 최신 릴리스 번호를 확인해 둔다 (server/Version.js, 시트를 열 때 알린다)
}

// 응답: { ok: true, expired, cleared } 또는 { ok: false, error: not_ready | busy | server_error }
function cleanupCalls_() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const calls = schema_.planInit(readHeaders_(ss)).find((p) => p.sheet === schema_.SHEET_NAMES.CALLS);
    if (!calls || calls.action !== 'ok') return { ok: false, error: 'not_ready' };
    const sheet = ss.getSheetByName(schema_.SHEET_NAMES.CALLS);

    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      console.error('cleanupCalls: 잠금을 얻지 못했습니다. 다음 실행에서 다시 합니다.');
      return { ok: false, error: 'busy' };
    }
    try {
      const last = sheet.getLastRow();
      if (last < 2) return { ok: true, expired: 0, cleared: 0 };
      const rows = sheet.getRange(2, 1, last - 1, schema_.CALL_COLUMNS.length).getValues(); // 잠금 안에서 읽는다
      const plan = cleanup_.planCleanup(rows, nowIso_(), config_.CONFIG);
      writeCleanup_(sheet, plan);
      if (plan.expire.length > 0 || plan.clear.length > 0) SpreadsheetApp.flush(); // 잠금을 풀기 전에 반영한다
      return { ok: true, expired: plan.expire.length, cleared: plan.clear.length };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('cleanupCalls 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 잠금 안에서 불러야 한다. 바꿀 칸만 쓴다: 만료는 상태 열 하나, 본문 삭제는 본문 열뿐(순번·상태·시각 열은 건드리지 않는다).
// 이어지는 행·열은 한 번에 묶어 쓴다. plan의 위치는 데이터 첫 행(시트 2행)부터 0.
function writeCleanup_(sheet, plan) {
  const firstDataRow = 2;
  const statusColumn = schema_.CALL_COLUMNS.indexOf('상태') + 1;
  cleanup_.consecutiveRuns(plan.expire).forEach((run) => {
    const values = [];
    for (let i = 0; i < run.length; i++) values.push([state_.STATUS.EXPIRED]);
    sheet.getRange(firstDataRow + run.start, statusColumn, run.length, 1).setValues(values);
  });
  const columnRuns = cleanup_.bodyColumnRuns();
  cleanup_.consecutiveRuns(plan.clear).forEach((run) => {
    columnRuns.forEach((cols) => {
      const values = [];
      for (let i = 0; i < run.length; i++) values.push(new Array(cols.length).fill(''));
      sheet.getRange(firstDataRow + run.start, cols.start + 1, run.length, cols.length).setValues(values);
    });
  });
}

// 정리 트리거를 켠다. 이미 있으면 새로 만들지 않고, 겹쳐 있는 것은 하나만 남긴다.
// 돌려주는 값: { created: boolean, removed: 겹쳐서 지운 수 }
function ensureCleanupTrigger_() {
  const mine = ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === CLEANUP_HANDLER);
  mine.slice(1).forEach((t) => ScriptApp.deleteTrigger(t));
  if (mine.length > 0) return { created: false, removed: mine.length - 1 };
  ScriptApp.newTrigger(CLEANUP_HANDLER).timeBased().everyHours(CLEANUP_INTERVAL_HOURS).create();
  return { created: true, removed: 0 };
}

// 초기화 안내창에 덧붙일 한 줄. 트리거를 못 켜도(승인 전 등) 초기화 결과는 그대로 보여 준다.
function cleanupTriggerNote_() {
  try {
    const r = ensureCleanupTrigger_();
    return r.created ? '정리 작업을 켰습니다 (' + CLEANUP_INTERVAL_HOURS + '시간마다).' : '정리 작업은 이미 켜져 있습니다.';
  } catch (e) {
    console.error('정리 작업 켜기 실패: ' + (e && e.message ? e.message : e));
    return '정리 작업을 켜지 못했습니다. 초기화를 다시 실행해 주세요.';
  }
}
