// 운영자 시트 메뉴 `칠팔이 목록`. 운영자 본인만 쓰는 시트라 편집자 검사 대신, 시트 주인이 아니면 거부한다.
// 이 프로젝트는 화면(HtmlService)을 내려 주지 않으므로 이 함수들을 웹에서 부를 길은 없다(겹으로 막아 둔다).

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('칠팔이 목록')
    .addItem('초기화', 'menuDirInit')
    .addItem('NEIS 인증키 넣기', 'menuDirNeisKey')
    .addItem('보류 목록 보기', 'menuDirPending')
    .addItem('보류 승인', 'menuDirApprove')
    .addItem('검색 캐시 다시 만들기', 'menuDirRebuild')
    .addToUi();
}

function assertOwner_() {
  const owner = SpreadsheetApp.getActiveSpreadsheet().getOwner();
  const me = Session.getActiveUser().getEmail();
  if (!owner || !me || owner.getEmail() !== me) throw new Error('목록 시트의 주인만 실행할 수 있습니다.');
}

function menuAlert_(title, fn) {
  const ui = SpreadsheetApp.getUi();
  try {
    assertOwner_();
    fn(ui);
  } catch (e) {
    ui.alert(title, String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 탭 `학교`와 머리글을 만든다. 있으면 머리글만 확인한다.
function menuDirInit() {
  menuAlert_('초기화하지 못했습니다', (ui) => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(directory_.SHEET_NAME);
    const cols = directory_.COLUMNS;
    if (sheet === null) {
      sheet = ss.insertSheet(directory_.SHEET_NAME);
      sheet.getRange(1, 1, sheet.getMaxRows(), cols.length).setNumberFormat('@');
      sheet.getRange(1, 1, 1, cols.length).setValues([cols.slice()]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      ui.alert('초기화', `'${directory_.SHEET_NAME}' 탭을 만들었습니다. 다음으로 메뉴 'NEIS 인증키 넣기'를 하세요.`, ui.ButtonSet.OK);
      return;
    }
    const header = sheet.getRange(1, 1, 1, cols.length).getValues()[0].map(String);
    const same = cols.every((c, i) => header[i] === c);
    ui.alert('초기화', same ? `'${directory_.SHEET_NAME}' 탭은 이미 맞습니다.` : `'${directory_.SHEET_NAME}' 탭의 머리글이 다릅니다. 건드리지 않았습니다.`, ui.ButtonSet.OK);
  });
}

function menuDirNeisKey() {
  menuAlert_('저장하지 않았습니다', (ui) => {
    const answer = ui.prompt('NEIS 인증키', '운영자가 NEIS 교육정보 개방 포털에서 직접 발급받은 인증키를 입력하세요. 이 스크립트의 속성에만 저장되고 다시 보여 주지 않습니다.', ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    const key = String(answer.getResponseText() || '').trim();
    if (!neis_.isNeisKey(key)) {
      ui.alert('저장하지 않았습니다', '인증키의 모양이 맞지 않습니다. 입력한 값은 다시 보여 주지 않습니다.', ui.ButtonSet.OK);
      return;
    }
    PropertiesService.getScriptProperties().setProperty(NEIS_KEY_PROP, key);
    ui.alert('저장했습니다', 'NEIS 인증키를 저장했습니다.', ui.ButtonSet.OK);
  });
}

function menuDirPending() {
  menuAlert_('보류 목록을 보이지 못했습니다', (ui) => {
    const list = directory_.pendingList(readEntries_());
    const text = list.length === 0 ? '보류 항목이 없습니다.' : list.map((p) => `${p.row}행: ${p.name}(${p.region}) [${p.code}]\n  새 주소: ${p.url}\n  지금 공개 주소: ${p.other || '(없음)'}`).join('\n\n');
    ui.alert('보류 목록', text + (list.length ? '\n\n학교에 확인한 뒤 메뉴 `보류 승인`에 행 번호를 넣으면 공개되고, 같은 학교의 예전 공개 줄은 해제됩니다.' : ''), ui.ButtonSet.OK);
  });
}

function menuDirApprove() {
  menuAlert_('승인하지 못했습니다', (ui) => {
    const answer = ui.prompt('보류 승인', '공개할 보류 줄의 행 번호를 입력하세요 (메뉴 `보류 목록 보기`에서 확인).', ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    const row = Number(String(answer.getResponseText() || '').trim());
    if (!Number.isInteger(row) || row < 2) {
      ui.alert('승인하지 않았습니다', '행 번호를 숫자로 입력하세요.', ui.ButtonSet.OK);
      return;
    }
    const result = withLock_(() => {
      const entries = readEntries_();
      const plan = directory_.planApprove(entries, row - 2, directory_.kstIso(nowMs_()));
      if (!plan.ok) return plan;
      plan.changes.forEach((c) => writeEntry_(c.index, c.entry, entries.length));
      rebuildIndex_();
      return plan;
    });
    const why = { not_found: '그 행에 목록 항목이 없습니다.', not_pending: '그 행은 보류 상태가 아닙니다.', url_taken: '그 주소는 이미 다른 학교로 공개돼 있습니다.' };
    ui.alert(result.ok ? '승인했습니다' : '승인하지 않았습니다', result.ok ? `${row}행을 공개했습니다.` : why[result.error] || '알 수 없는 이유입니다.', ui.ButtonSet.OK);
  });
}

function menuDirRebuild() {
  menuAlert_('검색 캐시를 만들지 못했습니다', (ui) => {
    const index = rebuildIndex_();
    ui.alert('검색 캐시', `공개 학교 ${index.length}곳으로 검색 캐시를 다시 만들었습니다.`, ui.ButtonSet.OK);
  });
}
