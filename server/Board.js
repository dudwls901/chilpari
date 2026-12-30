// U1 서버 함수: 보드 폴링 (이슈 #12). 보드(웹 보드·안드로이드)가 3초마다 부른다.
// 응답은 { ok: true, calls, cursor, lastSeq, serverTime, noticeRev?, apiVersion } 또는 { ok: false, error }. 예외 문구는 내보내지 않는다.
// 옮겨진 옛 서버(데이터 이전 ②)는 { ok: true, calls: [], cursor, moved: <새 주소>, serverTime, apiVersion }.

const BOARD_SEEN_TTL_SEC = 21600;

function boardPoll(token, grade, klass, cursor) {
  try {
    const auth = checkBoardToken_(token);
    if (!auth.ok) return { ok: false, error: auth.error };
    const args = poll_.validatePollArgs(grade, klass, cursor);
    if (!args.ok) return { ok: false, error: args.error };
    // 데이터 이전 ②로 옮겨진 옛 서버: 토큰이 맞을 때만 새 주소를 알려 준다(호출은 없다). 칠판 앱은 boardKnow로 확인한 뒤 옮긴다(server/HandoverMove.js)
    const movedTo = movedTo_();
    if (movedTo !== null) return { ...handoverMove_.movedPollResponse(movedTo, args.cursor), serverTime: nowIso_(), ...apiVersionField_() };

    // 시각이 된 예약 호출을 먼저 호출 시트에 쓴다(있을 때만 잠근다, server/Schedule.js). 그래서 아래의 순번·커서 비교에 들어간다
    releaseScheduleIfDue_();
    const now = nowIso_();
    const cache = CacheService.getScriptCache();
    try {
      cache.put('BOARD_SEEN:' + args.grade + '-' + args.class, now, BOARD_SEEN_TTL_SEC);
    } catch (e) {
      // 마지막 신호는 교사 화면의 "응답 없음" 판정용이다. 실패해도 폴링은 계속한다.
    }

    let lastSeq = null;
    try {
      lastSeq = cache.get('LAST_SEQ');
    } catch (e) {
      lastSeq = null;
    }
    // 공지 번호(이슈 #139): 캐시 읽기 한 번. 호출 내용·커서·권한 검사와 무관하고, 실패하면 필드만 빠진다.
    const noticeRev = noticeRevField_(cache);
    if (poll_.canSkipRead(lastSeq, args.cursor)) return { ok: true, calls: [], cursor: args.cursor, lastSeq: Number(lastSeq), serverTime: now, ...noticeRev, ...apiVersionField_() };

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
    if (sheet === null) return { ok: false, error: 'not_ready' };
    const picked = poll_.selectBoardCalls(readCallsAfter_(sheet, args.cursor), { grade: args.grade, class: args.class, cursor: args.cursor, now: now });
    return { ok: true, calls: picked.calls, cursor: picked.cursor, lastSeq: lastSeqOf_(sheet), serverTime: now, ...noticeRev, ...apiVersionField_() };
  } catch (e) {
    console.error('boardPoll 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 시트 마지막 줄의 순번. 줄이 없으면 0, 읽을 수 없으면 null (보드는 null이면 비교하지 않는다).
// 보드가 기억한 순번보다 작으면 호출 시트가 비워진 것이라 보드가 순번을 처음부터 다시 받는다.
// 줄이 없으면 순번 바닥(SEQ_FLOOR, 되살린 서버의 옛 마지막 순번, server/Handover.js)을 준다: 칠판이 기억한 커서와 같아 처음부터 다시 받지 않는다.
function lastSeqOf_(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return seqFloor_();
  const n = Number(sheet.getRange(last, 1).getValue());
  return Number.isInteger(n) && n >= 0 ? n : null;
}

// 순번 > cursor인 기록들. 순번 열만 먼저 읽어 읽을 범위를 좁힌다 (순번은 위에서 아래로 커진다).
function readCallsAfter_(sheet, cursor) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const seqs = sheet.getRange(2, 1, last - 1, 1).getValues();
  let first = -1;
  for (let i = seqs.length - 1; i >= 0; i--) {
    const seq = Number(seqs[i][0]);
    if (Number.isInteger(seq) && seq > cursor) first = i;
    else if (Number.isInteger(seq) && first !== -1) break; // 이보다 위는 모두 커서 이하
  }
  if (first === -1) return [];
  const rows = sheet.getRange(2 + first, 1, last - 1 - first, schema_.CALL_COLUMNS.length).getValues();
  return rows.map((row) => callRecord_.rowToRecord(row));
}

// 보드가 호출을 받았다(RECEIVED), 화면에 띄웠다(DISPLAYED)고 알린다 (이슈 #13).
// 자동 닫힘·화면 터치는 보고하지 않는다(절대 규칙 8): stage는 두 가지뿐이다.
// 응답: { ok: true, status } 또는 { ok: false, error: bad_token | bad_request | bad_stage | bad_display_state | not_found | expired | busy | not_ready | server_error }
function boardReport(token, callId, stage, displayState) {
  try {
    const auth = checkBoardToken_(token);
    if (!auth.ok) return { ok: false, error: auth.error };
    const args = report_.validateReportArgs(callId, stage, displayState);
    if (!args.ok) return { ok: false, error: args.error };

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
    if (sheet === null) return { ok: false, error: 'not_ready' };

    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const row = findCallRow_(sheet, args.callId);
      if (row === -1) return { ok: false, error: 'not_found' };
      const record = callRecord_.rowToRecord(sheet.getRange(row, 1, 1, schema_.CALL_COLUMNS.length).getValues()[0]);
      const result = state_.applyReport(record, args.stage, nowIso_(), args.displayState);
      if (!result.ok) return { ok: false, error: result.error };
      if (result.changed) {
        const first = schema_.CALL_COLUMNS.indexOf(report_.REPORT_COLUMNS[0]) + 1;
        sheet.getRange(row, first, 1, report_.REPORT_COLUMNS.length).setValues([report_.reportCells(result.call)]);
        SpreadsheetApp.flush(); // 잠금을 풀기 전에 반영한다 (동시에 온 보고가 이전 상태를 읽지 않도록)
      }
      return { ok: true, status: result.call.status };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('boardReport 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 호출ID가 있는 시트 행 번호 (없으면 -1). 최근 호출이 아래에 있으니 아래에서부터 찾는다.
function findCallRow_(sheet, callId) {
  const last = sheet.getLastRow();
  if (last < 2) return -1;
  const column = schema_.CALL_COLUMNS.indexOf('호출ID') + 1;
  const ids = sheet.getRange(2, column, last - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === callId) return i + 2;
  }
  return -1;
}
