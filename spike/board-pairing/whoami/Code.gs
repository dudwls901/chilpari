// 기술 시험 A·B (docs/spec-board-pairing.md 10-1, 10-2) — 버릴 실험이다. 제품 코드가 아니다.
//
// 쓰는 법: 칠팔이와 무관한 새 구글 시트 → 확장 프로그램 > Apps Script → 이 파일과 Page.html을 붙여 넣는다.
// 칠팔이 학교 시트·테스트 시트의 스크립트에는 붙이지 않는다. 시험이 끝나면 시트째 지운다.
// 이 페이지는 학생 정보·토큰을 다루지 않는다. 보이는 것은 "지금 누구로 열었나"와 저장 시험 값뿐이다.

function doGet() {
  return HtmlService.createTemplateFromFile('Page')
    .evaluate()
    .setTitle('승인 시험')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 이 페이지를 연 사람을 서버가 알 수 있는가, 그 사람이 이 시트의 편집자인가.
function whoAmI() {
  const active = Session.getActiveUser().getEmail();
  const effective = Session.getEffectiveUser().getEmail();
  let editor = 'no-email';
  let sheetError = '';
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const emails = ss.getEditors().map((u) => u.getEmail().toLowerCase());
    const owner = ss.getOwner();
    if (owner) emails.push(owner.getEmail().toLowerCase());
    if (active) editor = emails.indexOf(active.toLowerCase()) >= 0 ? 'yes' : 'no';
  } catch (err) {
    sheetError = 'sheet_error'; // 시트를 열 권한이 없을 때(방문자로 실행 + 편집자 아님) 여기로 온다
  }
  const url = ScriptApp.getService().getUrl() || '';
  return {
    activeEmailPresent: Boolean(active),
    activeMasked: mask_(active),
    sameAsEffective: Boolean(active) && active === effective,
    editor: editor,
    sheetError: sheetError,
    serviceUrlTail: url.slice(-14), // 배포마다 끝이 다르다: 어느 배포의 주소를 주는지 본다
  };
}

// 두 배포(나로 실행 / 방문자로 실행)가 같은 스크립트 캐시·속성을 함께 보는지 본다.
function sharedPut(value) {
  const v = String(value).replace(/[^0-9]/g, '').slice(0, 8);
  CacheService.getScriptCache().put('SPIKE_SHARED', v, 600);
  PropertiesService.getScriptProperties().setProperty('SPIKE_SHARED', v);
  return v;
}

function sharedGet() {
  return {
    cache: CacheService.getScriptCache().get('SPIKE_SHARED'),
    prop: PropertiesService.getScriptProperties().getProperty('SPIKE_SHARED'),
  };
}

function mask_(email) {
  if (!email) return '';
  const at = email.indexOf('@');
  return at < 0 ? '***' : email.slice(0, 2) + '***' + email.slice(at);
}
