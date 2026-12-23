// U1 관리 메뉴: 명단 등록 창 (이슈 #16, #17). 시트에서 `칠팔이 > 명단 등록`으로 열고, 학년·반을 정해 엑셀에서 복사한 번호·이름을 붙여 넣거나 파일(xlsx/csv)에서 채워 등록한다.
// 파일은 창 안(브라우저)에서만 읽고 이 서버 함수들은 붙여넣기 때와 같은 글만 받는다(그래서 서버 함수는 늘지 않았다).
// 글을 읽고 검사하는 일은 core(rosterParse_)가 하고, 여기서는 창을 열고 시트를 읽고 쓰기만 한다.
//
// 규칙
// - 창이 부르는 함수(rosterPreview, rosterRegister)와 메뉴 함수(menuRosterDialog)는 전역 함수라 교사용 웹에서도 불릴 수 있다.
//   그래서 모두 맨 먼저 편집자인지 검사하고(assertEditor_, Setup.js), 아니면 { ok: false, error: 'forbidden' }으로 거부한다.
// - 창이 부르는 함수는 { ok: true, ... } 또는 { ok: false, error: '<코드>' }를 돌려주고, 예외 문구는 화면에 내보내지 않는다(서버 로그에만 남긴다).
// - 서버는 창이 보낸 글을 다시 읽는다. 창의 미리보기 결과를 믿고 쓰지 않는다.
// - 쓰기는 잠금 안에서 행 위치를 정해 setValues로 쓰고(appendRow 금지), 이름은 맨 앞에 작은따옴표를 붙인다(docs/spec-poc1.md 2장).
//   잠금을 풀기 전에 SpreadsheetApp.flush()로 쓴 값을 시트에 반영한다(Calls.js 참고).
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

function menuRosterDialog() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    ensureSetupQuietly_(); // 시트·정리 작업이 없으면 조용히 준비한다(이슈 #187, server/SetupWizard.js)
    if (rosterSheet_() === null) throw new Error("'학생' 시트의 머리글이 칠팔이와 다릅니다. 그 탭 이름을 바꾸면(예: 학생_예전) 새로 만듭니다.");
    const page = HtmlService.createTemplateFromFile('RosterDialogPage').evaluate().setWidth(760).setHeight(720);
    ui.showModalDialog(page, '명단 등록');
  } catch (e) {
    ui.alert('명단 등록 창을 열지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// req = { grade, class, text }. 미리보기: 시트에는 쓰지 않는다.
function rosterPreview(req) {
  try {
    assertEditor_();
    const input = rosterInput_(req);
    if (!input.ok) return { ok: false, error: input.error };
    const sheet = rosterSheet_();
    if (sheet === null) return { ok: false, error: 'not_ready' };
    const parsed = rosterParse_.parseRosterText(input.text);
    const plan = rosterParse_.planReplace(readRows_(sheet, schema_.STUDENT_COLUMNS.length), input.target, parsed.rows);
    return {
      ok: true,
      grade: input.target.grade,
      class: input.target.class,
      readCount: parsed.readCount,
      registerCount: parsed.registerCount,
      existingCount: plan.replaced,
      rows: parsed.rows.map((r) => ({ number: r.number, name: r.name })),
      problems: parsed.problems.map((p) => ({ code: p.code, line: p.line, message: p.message })),
      skipped: parsed.skipped,
      notices: parsed.notices.map((n) => ({ code: n.code, line: n.line, message: n.message })),
    };
  } catch (e) {
    return rosterFail_('rosterPreview', e);
  }
}

// req = { grade, class, text, replace }. 그 학급에 기존 줄이 있으면 replace가 true일 때만 교체한다(창이 확인을 받은 뒤 true로 보낸다).
function rosterRegister(req) {
  try {
    assertEditor_();
    const input = rosterInput_(req);
    if (!input.ok) return { ok: false, error: input.error };
    const sheet = rosterSheet_();
    if (sheet === null) return { ok: false, error: 'not_ready' };
    const parsed = rosterParse_.parseRosterText(input.text);
    if (parsed.registerCount === 0) return { ok: false, error: 'no_rows' };

    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const columns = schema_.STUDENT_COLUMNS.length;
      const plan = rosterParse_.planReplace(readRows_(sheet, columns), input.target, parsed.rows);
      if (plan.replaced > 0 && req.replace !== true) return { ok: false, error: 'confirm_required', existingCount: plan.replaced };
      writeRosterPlan_(sheet, plan, columns);
      return { ok: true, registered: plan.added, replaced: plan.replaced, excluded: parsed.readCount - parsed.registerCount };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    return rosterFail_('rosterRegister', e);
  }
}

// 학생 시트가 있고 머리글이 맞으면 그 시트, 아니면 null
function rosterSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const plan = schema_.planInit(readHeaders_(ss)).find((p) => p.sheet === schema_.SHEET_NAMES.STUDENTS);
  return plan.action === 'ok' ? ss.getSheetByName(schema_.SHEET_NAMES.STUDENTS) : null;
}

// 창이 보낸 값 검사: { ok: true, target, text } 또는 { ok: false, error }
function rosterInput_(req) {
  if (req === null || typeof req !== 'object' || typeof req.text !== 'string') return { ok: false, error: 'bad_request' };
  const target = rosterParse_.validateTarget(req.grade, req.class);
  if (!target.ok) return { ok: false, error: target.error };
  if (req.text.length > rosterParse_.LIMITS.MAX_TEXT_LEN) return { ok: false, error: 'too_long' };
  return { ok: true, target: { grade: target.grade, class: target.class }, text: req.text };
}

// 잠금 안에서만 부른다. 새 내용을 2행부터 위치를 정해 한 번에 쓰고 남는 줄을 지운다 (appendRow 아님)
function writeRosterPlan_(sheet, plan, columns) {
  const need = plan.rows.length + 1; // 머리글 한 줄 포함
  if (sheet.getMaxRows() < need) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
  const range = sheet.getRange(2, 1, plan.rows.length, columns);
  range.setNumberFormat('@'); // 늘어난 행도 텍스트 서식으로 (1-2가 날짜로, 01이 숫자로 바뀌지 않게)
  range.setValues(plan.rows);
  if (plan.clearCount > 0) sheet.getRange(2 + plan.rows.length, 1, plan.clearCount, columns).clearContent();
  // 쓴 값을 시트에 반영한 뒤에 잠금을 푼다 (Calls.js의 appendCall_과 같은 이유)
  SpreadsheetApp.flush();
  clearPairClassesCache_(); // 칠판 연결의 학급 단추 목록(server/Pairing.js)
}

function rosterFail_(name, e) {
  if (e && e.code === 'forbidden') return { ok: false, error: 'forbidden' };
  console.error(name + ' 실패: ' + (e && e.message ? e.message : e));
  return { ok: false, error: 'server_error' };
}
