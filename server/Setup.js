// U1 관리 메뉴: 시트 초기화 (이슈 #7). 학교 관리자가 시트에서 메뉴로 실행한다.
//
// 규칙
// - 메뉴에서 부르는 함수는 이름으로 불려서 전역 함수가 된다. 전역 함수는 교사용 웹 화면의 콘솔에서도
//   부를 수 있으므로, 시트 편집자가 아니면 거부한다(assertEditor_). 확인용 배포 시험은 이슈 #11에서 한다.
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝내 화면에서 부를 수 없게 한다.
// - 스키마와 점검 규칙은 core(schema_, permission_)에 있고, 여기서는 시트를 읽고 쓰기만 한다.

// 메뉴 순서는 관리자 흐름(docs/admin-flow.md) 순서다: 처음 설정(한 곳) → 각 단계 메뉴 → 날마다 쓰는 것 → 예비·되돌리기 어려운 메뉴(맨 뒤).
// 칠판 토큰과 교사용 열쇠는 `학교 등록`이 알아서 만든다(2026-12-22 결정). 연결 코드는 QR 연결이 안 될 때만 쓰는 예비 수단이다.
// `도움말 (설치 안내)`는 처음 설정 바로 아래: 처음 설치하는 관리자가 막히면 바로 찾는 자리다(그림 안내 링크만 보이는 창, server/SetupWizard.js).
// `처음 설정`이 시트·정리 작업을 알아서 준비하고, 시트가 필요한 메뉴도 먼저 준비하므로 `초기화`는 예비 메뉴로 내렸다(이슈 #187).
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('칠팔이')
    .addItem('처음 설정', 'menuSetup')
    .addItem('도움말 (설치 안내)', 'menuHelp')
    .addSeparator()
    .addItem('명단 등록', 'menuRosterDialog')
    .addItem('가명 명단 만들기', 'menuPseudonymRoster')
    .addItem('학교 등록', 'menuDirectoryRegister')
    .addItem('교사용 링크 복사', 'menuTeacherLink')
    .addItem('교시 시간 설정', 'menuBellSchedule')
    .addItem('NEIS 인증키 넣기 (선택, 보통 필요 없음)', 'menuNeisSetup')
    .addSeparator()
    .addItem('칠판 연결 기록 보기', 'menuPairLog')
    .addItem('NEIS 상태 확인', 'menuNeisStatus')
    .addItem('화면 자동 업데이트 켜기·끄기', 'menuScreenUpdate')
    .addItem('서버 업데이트', 'menuServerUpdate')
    .addItem('데이터 이전', 'menuHandover')
    .addSeparator()
    .addItem('초기화', 'menuInit')
    .addItem('연결 코드 보기 (예비)', 'menuConnectionCode')
    .addItem('NEIS 설정 지우기', 'menuNeisClear')
    .addItem('학교 등록 해제', 'menuDirectoryUnregister')
    .addItem('교사용 열쇠 새로 만들기', 'menuTeacherKeyRenew')
    .addItem('칠판 토큰 새로 만들기', 'menuBoardTokenRenew')
    .addToUi();
  // 오른쪽 아래 알림은 한 번에 하나: 새 계정으로 옮겨진 옛 시트면 그 안내(server/HandoverMove.js), 시트 주인이 바뀌었는데 웹앱이 아직 이전 주인으로 돌면 그 안내(server/Handover.js, 이전 담당자가 빠지면 멈추므로 먼저),
  // 처음 설정이 덜 됐으면 그 안내(server/SetupWizard.js), 아니면 새 버전 알림(server/Version.js),
  // 모두 없고 백업이 오래됐으면 백업 알림(server/Handover.js, 한 달에 한 번). 모두 외부 요청은 하지 않는다
  if (!movedNoticeOnOpen_() && !ownerNoticeOnOpen_() && !setupNoticeOnOpen_() && !releaseNoticeOnOpen_()) backupNoticeOnOpen_();
}

function menuInit() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const plan = schema_.planInit(readHeaders_(ss));
    applyPlan_(ss, plan);
    clearPairClassesCache_();
    ui.alert('초기화', schema_.describePlan(plan) + '\n' + cleanupTriggerNote_(), ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('초기화하지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

function assertEditor_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const emails = ss.getEditors().map((u) => u.getEmail());
  const owner = ss.getOwner();
  if (owner) emails.push(owner.getEmail());
  if (!permission_.isSheetEditor(Session.getActiveUser().getEmail(), emails)) {
    const err = new Error('이 시트의 편집자만 실행할 수 있습니다.');
    err.code = 'forbidden'; // 명세 5-4: 편집자가 아니면 forbidden
    throw err;
  }
}

// { '학생': 머리글 행 또는 null(시트 없음), '호출': ... }
function readHeaders_(ss) {
  const headers = {};
  Object.values(schema_.SHEET_NAMES).forEach((name) => {
    const sheet = ss.getSheetByName(name);
    headers[name] = sheet === null ? null : sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
  });
  return headers;
}

function applyPlan_(ss, plan) {
  plan.forEach((p) => {
    if (p.action === 'ok' || p.action === 'mismatch') return; // 있는 데이터는 건드리지 않는다
    const sheet = p.action === 'create' ? ss.insertSheet(p.sheet) : ss.getSheetByName(p.sheet);
    // 모든 열을 텍스트 서식으로: '1-2'가 날짜로, '01'이 숫자로 바뀌는 것을 막는다.
    // 수식 방지는 이 서식만으로 되지 않는다(사람이 직접 입력하면 계산된다). 스크립트로 쓰는 값은 이슈 #10에서 따로 다룬다.
    sheet.getRange(1, 1, sheet.getMaxRows(), p.textColumns).setNumberFormat('@');
    sheet.getRange(1, 1, 1, p.columns.length).setValues([p.columns]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  if (plan.some((p) => p.action === 'create')) removeEmptyDefaultSheet_(ss);
}

// 새 스프레드시트에 기본으로 있는 빈 시트를 지운다 (시트 탭은 학생, 호출 두 개뿐). 내용이 있으면 지우지 않는다.
function removeEmptyDefaultSheet_(ss) {
  const names = Object.values(schema_.SHEET_NAMES);
  ss.getSheets().forEach((sheet) => {
    const isDefaultName = /^(Sheet|시트)\d+$/.test(sheet.getName());
    const isEmpty = sheet.getLastRow() === 0 && sheet.getLastColumn() === 0;
    if (isDefaultName && isEmpty && !names.includes(sheet.getName()) && ss.getSheets().length > 1) ss.deleteSheet(sheet);
  });
}
