// U1 서버 함수: 호출 보내기 (이슈 #10). 교사 화면(google.script.run)에서 부르는 공개 함수 sendCall.
//
// 규칙
// - 공개 함수는 응답을 { ok: true, ..., apiVersion } 또는 { ok: false, error: '<코드>' }로 돌려준다. 예외 문구는 화면에 내보내지 않는다.
// - 순번은 잠금 안에서 정하고 쓴다. 호출 한 줄은 쓰기 규칙(docs/spec-poc1.md 2장)대로 쓴다:
//   appendRow를 쓰지 않고, 행 위치를 정해 setValues로 쓴다. 사용자 글에 작은따옴표를 붙이는 일은 callRecord_.recordToRow가 한다.
// - 첫 인자는 교사용 링크 열쇠다. 맨 먼저 검사하고 틀리면 bad_key (server/TeacherKey.js).
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

const LOCK_WAIT_MS = 10000;

function nowIso_() {
  return new Date().toISOString();
}

function sendCall(key, req) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    // 예약 취소 (2026-12-27 결정, server/Schedule.js)
    if (req && typeof req === 'object' && req.action === 'cancel') return cancelScheduledCall_(req.id, req.sender);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = callSheets_(ss);
    if (sheets === null) return { ok: false, error: 'not_ready' };

    const index = rosterIndex_.buildRosterIndex(readRows_(sheets.students, schema_.STUDENT_COLUMNS.length));
    const ctx = {
      hasClass: index.hasClass,
      findStudent: index.findStudent,
      recentCallCount: config_.CONFIG.RATE_LIMIT_PER_MIN === null ? 0 : recentCallCount_(sheets.calls),
    };
    const checked = call_.validateCallRequest(req, ctx, config_.CONFIG);
    if (!checked.ok) return { ok: false, error: checked.error };
    // 예약 호출: 지금 시트에 쓰지 않고 예약으로 둔다. 시각이 되면 서버가 보통 호출로 쓴다 (server/Schedule.js)
    if (req.at !== undefined && req.at !== null) return scheduleCall_(checked.value, req.at);

    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const record = appendCall_(sheets.calls, checked.value);
      try {
        CacheService.getScriptCache().put('LAST_SEQ', String(record.seq), 21600);
      } catch (e) {
        // 캐시는 보드가 시트를 덜 읽기 위한 값이다. 실패해도 호출은 저장됐다.
      }
      return { ok: true, call: { id: record.id, seq: record.seq, status: record.status, createdAt: record.createdAt, expiresAt: record.expiresAt }, ...apiVersionField_() };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('sendCall 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 학생·호출 시트가 모두 있고 머리글이 맞을 때만 { students, calls }. 아니면 null (초기화가 안 된 시트)
function callSheets_(ss) {
  const plan = schema_.planInit(readHeaders_(ss));
  if (!plan.every((p) => p.action === 'ok')) return null;
  return { students: ss.getSheetByName(schema_.SHEET_NAMES.STUDENTS), calls: ss.getSheetByName(schema_.SHEET_NAMES.CALLS) };
}

// 머리글 아래의 모든 행 (없으면 빈 배열)
function readRows_(sheet, columns) {
  const last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, columns).getValues();
}

// 잠금 안에서 불러야 한다: 순번을 정하고 한 줄을 쓴다
function appendCall_(sheet, value) {
  return appendRecord_(sheet, (seq) => callRecord_.buildCallRecord({
    value: value,
    id: callRecord_.makeCallId(Utilities.getUuid()),
    seq: seq,
    now: nowIso_(),
    config: config_.CONFIG,
  }));
}

// 잠금 안에서 불러야 한다: 순번을 정하고 makeRecord(순번)이 만든 기록을 다음 줄에 쓴다 (예약 호출을 풀어 줄 때도 쓴다)
function appendRecord_(sheet, makeRecord) {
  const last = sheet.getLastRow(); // 머리글이 있으니 1 이상
  // 순번 바닥(SEQ_FLOOR): 백업 파일로 되살린 서버는 옛 서버의 마지막 순번 다음부터 매긴다(server/Handover.js)
  const lastSeq = Math.max(sheetLastSeq_(sheet, last), cachedLastSeq_(), seqFloor_());
  const row = last + 1;
  const record = makeRecord(lastSeq + 1);
  if (sheet.getMaxRows() < row) sheet.insertRowsAfter(sheet.getMaxRows(), row - sheet.getMaxRows());
  sheet.getRange(row, 1, 1, schema_.CALL_COLUMNS.length).setValues([callRecord_.recordToRow(record)]);
  // 쓴 값을 시트에 반영한다. 반영하기 전에 잠금이 풀리면 동시에 온 다음 호출이 이전 줄·순번을 읽어 순번이 겹치고 줄을 덮어쓴다
  // (실제 배포에서 3건을 동시에 보냈을 때 확인된 결함). 잠금을 풀기 전에 반드시 불러야 한다.
  SpreadsheetApp.flush();
  return record;
}

// 마지막 줄의 순번. 실제 배포에서 동시 호출 때 방금 쓴 줄의 순번 칸이 빈 값으로 읽혀 순번이 1로 돌아간 일이 있었다.
// 줄이 있는데 순번 칸이 비어 있으면 잠시 기다려 다시 읽고, 끝내 못 읽으면 순번을 지어내지 않고 실패시킨다.
function sheetLastSeq_(sheet, last) {
  if (last <= 1) return 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    const value = sheet.getRange(last, 1).getValue();
    if (value !== '' && value !== null) {
      const n = Number(value);
      if (!Number.isInteger(n)) throw new Error('마지막 순번을 읽을 수 없습니다');
      return n;
    }
    SpreadsheetApp.flush();
    Utilities.sleep(300);
  }
  throw new Error('마지막 순번 칸이 비어 있습니다');
}

// 캐시에 남은 마지막 순번 (없거나 읽지 못하면 0). 순번이 줄지 않게 시트 값과 큰 쪽을 쓴다.
function cachedLastSeq_() {
  try {
    const n = Number(CacheService.getScriptCache().get('LAST_SEQ'));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch (e) {
    return 0;
  }
}

// 최근 1분 안의 호출 수 (분당 한도를 켰을 때만 부른다). 끝에서부터 최대 500행만 본다.
function recentCallCount_(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const first = Math.max(2, last - 499);
  const column = schema_.CALL_COLUMNS.indexOf('생성시각') + 1;
  const times = sheet.getRange(first, column, last - first + 1, 1).getValues().map((r) => (r[0] instanceof Date ? r[0].toISOString() : String(r[0])));
  return callRecord_.countRecentCalls(times, nowIso_(), 60);
}
