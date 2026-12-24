// U1 관리 메뉴: 가명 명단 만들기 (이슈 #8). 시험용 가명 학생 명단을 학생 시트에 채운다.
// 실제 학생 이름은 쓰지 않는다. 명단은 core(pseudonym_)가 만들고, 여기서는 묻고 쓰기만 한다.
// 메뉴에서 부르는 menuPseudonymRoster는 전역 함수라 편집자가 아니면 거부한다(assertEditor_, Setup.js).

function menuPseudonymRoster() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    ensureSetupQuietly_(); // 시트·정리 작업이 없으면 조용히 준비한다(이슈 #187, server/SetupWizard.js)
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(schema_.SHEET_NAMES.STUDENTS);
    if (sheet === null) throw new Error("'학생' 시트가 없습니다. 먼저 메뉴 '칠팔이 > 초기화'를 실행하세요.");
    const header = schema_.planInit(readHeaders_(ss)).find((p) => p.sheet === schema_.SHEET_NAMES.STUDENTS);
    if (header.action !== 'ok') throw new Error("'학생' 시트의 머리글이 맞지 않습니다. 메뉴 '칠팔이 > 초기화'로 확인하세요.");

    const defaults = pseudonym_.LIMITS;
    const classCount = askCount_(ui, '가명 명단 만들기 (1/2)', '학급 수를 입력하세요. (비우면 ' + defaults.DEFAULT_CLASSES + ')', defaults.DEFAULT_CLASSES);
    if (classCount === undefined) return;
    const perClass = askCount_(ui, '가명 명단 만들기 (2/2)', '학급당 인원을 입력하세요. (비우면 ' + defaults.DEFAULT_PER_CLASS + ')', defaults.DEFAULT_PER_CLASS);
    if (perClass === undefined) return;

    const plan = pseudonym_.planRoster({ classCount: classCount, perClass: perClass });
    if (!plan.ok) throw new Error(plan.error);

    const existing = Math.max(sheet.getLastRow() - 1, 0);
    if (existing > 0) {
      const answer = ui.alert('기존 명단을 지울까요?', "'학생' 시트에 " + existing + '행이 있습니다. 모두 지우고 가명 명단 ' + plan.total + '명으로 바꿉니다.', ui.ButtonSet.YES_NO);
      if (answer !== ui.Button.YES) return;
    }

    const rows = pseudonym_.generateRoster({ classCount: classCount, perClass: perClass, seed: Date.now() });
    writeRoster_(sheet, rows, existing);
    ui.alert('가명 명단', '가명 명단 ' + rows.length + '명(' + classCount + '학급 × ' + perClass + '명)을 만들었습니다.', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('가명 명단을 만들지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 숫자를 묻는다. 취소하면 undefined, 비우면 기본값, 숫자가 아니면 오류.
function askCount_(ui, title, message, defaultValue) {
  const response = ui.prompt(title, message, ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() !== ui.Button.OK) return undefined;
  const n = pseudonym_.parseCount(response.getResponseText(), defaultValue);
  if (n === null) throw new Error('숫자만 입력하세요.');
  return n;
}

function writeRoster_(sheet, rows, existing) {
  const columns = schema_.STUDENT_COLUMNS.length;
  const need = rows.length + 1; // 머리글 한 줄 포함
  if (sheet.getMaxRows() < need) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
  if (existing > 0) sheet.getRange(2, 1, existing, columns).clearContent();
  // 이름은 사용자가 넣은 글과 같은 규칙으로 쓴다: 맨 앞에 작은따옴표 (docs/spec-poc1.md 2장). appendRow는 쓰지 않는다.
  const data = rows.map((r) => [r.grade, r.class, r.number, cell_.toCellText(r.name), r.visible]);
  sheet.getRange(2, 1, data.length, columns).setValues(data);
  clearPairClassesCache_(); // 칠판 연결의 학급 단추 목록(server/Pairing.js)
}
