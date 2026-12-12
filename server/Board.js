// U1 서버 함수: 보드 폴링 (이슈 #12). 보드(웹 보드·안드로이드)가 3초마다 부른다.
// 응답은 { ok: true, calls, cursor, serverTime } 또는 { ok: false, error }. 예외 문구는 내보내지 않는다.

const BOARD_SEEN_TTL_SEC = 21600;

function boardPoll(token, grade, klass, cursor) {
  try {
    const auth = checkBoardToken_(token);
    if (!auth.ok) return { ok: false, error: auth.error };
    const args = poll_.validatePollArgs(grade, klass, cursor);
    if (!args.ok) return { ok: false, error: args.error };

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
    if (poll_.canSkipRead(lastSeq, args.cursor)) return { ok: true, calls: [], cursor: args.cursor, serverTime: now };

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
    if (sheet === null) return { ok: false, error: 'not_ready' };
    const picked = poll_.selectBoardCalls(readCallsAfter_(sheet, args.cursor), { grade: args.grade, class: args.class, cursor: args.cursor, now: now });
    return { ok: true, calls: picked.calls, cursor: picked.cursor, serverTime: now };
  } catch (e) {
    console.error('boardPoll 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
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
