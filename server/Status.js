// U1 서버 함수(교사용): 호출 상태 조회 (이슈 #14). 읽기만 한다. 시트도 캐시도 쓰지 않는다.
// 응답은 { ok: true, calls, boards, apiVersion } 또는 { ok: false, error: bad_key | bad_request | too_many | not_ready | server_error }.
// 첫 인자는 교사용 링크 열쇠다(가입은 없다, server/TeacherKey.js). 보드 토큰은 받지 않는다. 호출ID는 추측할 수 없는 값이고, 응답에는 이름·메시지·장소가 없다.

function getCallStatuses(key, ids) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const args = callStatus_.validateStatusIds(ids);
    if (!args.ok) return { ok: false, error: args.error };
    if (args.ids.length === 0) return { ok: true, calls: [], boards: {}, ...apiVersionField_() };

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
    if (sheet === null) return { ok: false, error: 'not_ready' };

    const picked = callStatus_.selectCallStatuses(readCallsByIds_(sheet, args.ids), args.ids, nowIso_());
    return { ok: true, calls: picked.calls, boards: callStatus_.buildBoards(picked.boardKeys, readBoardSeen_(picked.boardKeys)), ...apiVersionField_() };
  } catch (e) {
    console.error('getCallStatuses 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 호출ID 열만 먼저 읽어 요청한 ID가 가장 위에 있는 줄부터 끝까지 한 번에 읽는다 (최근 호출은 아래쪽에 있다).
function readCallsByIds_(sheet, ids) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const wanted = new Set(ids);
  const column = schema_.CALL_COLUMNS.indexOf('호출ID') + 1;
  const idCells = sheet.getRange(2, column, last - 1, 1).getValues();
  let first = -1;
  for (let i = 0; i < idCells.length; i++) {
    if (wanted.has(String(idCells[i][0]))) {
      first = i;
      break;
    }
  }
  if (first === -1) return [];
  const rows = sheet.getRange(2 + first, 1, last - 1 - first, schema_.CALL_COLUMNS.length).getValues();
  return rows.map((row) => callRecord_.rowToRecord(row));
}

// 보드 마지막 신호 (boardPoll이 캐시 BOARD_SEEN:{학년}-{반}에 쓴다). 캐시가 실패하면 신호 없음(null)으로 본다.
function readBoardSeen_(keys) {
  const seen = {};
  let cache;
  try {
    cache = CacheService.getScriptCache();
  } catch (e) {
    return seen;
  }
  for (const key of keys) {
    try {
      seen[key] = cache.get('BOARD_SEEN:' + key);
    } catch (e) {
      seen[key] = null;
    }
  }
  return seen;
}
