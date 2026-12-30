// U1 교사용 링크 열쇠 (docs/spec-board-pairing.md 9장, 2026-12-21 결정).
// 교사용 링크 = <웹앱 주소>?page=teacher&k=<열쇠>. 교사 화면이 부르는 공개 함수 6개(listClasses, listStudents, sendCall,
// getCallStatuses, listNotices, saveNotices)는 첫 인자로 열쇠를 받아 맨 먼저 checkTeacherKey_로 검사한다.
//
// 규칙
// - 열쇠는 Script Properties TEACHER_KEY에만 둔다(메뉴가 링크를 다시 보여 주려면 평문이 필요하다). 로그·시트에 남기지 않는다.
// - 이행(9-1): 열쇠가 한 번도 만들어지지 않은 서버는 지금처럼 열쇠 없이 동작한다. 관리자가 `교사용 링크 복사`를 처음 누르면 열쇠가 생기고
//   그때부터 열쇠가 필요하다. 공개 학교 목록에 올리기(`학교 등록`) 전에는 반드시 열쇠가 있어야 하므로, 없으면 `학교 등록`이 만든다(2026-12-22 결정).
// - 열쇠 오류는 하나(bad_key)로만 답한다(없음·모양·값을 구분하지 않는다). 비교는 상수 시간.
// - 메뉴의 웹앱 주소는 저장해 둔 주소(WEB_APP_URL) → getUrl() 순으로 ?page=listcheck 점검을 통과한 것만 쓴다. 없으면 관리자가 붙여 넣은 주소를 점검해 저장한다.
//   (getUrl()이 이미 없어진 배포 주소를 줄 수 있다, 2026-12-22 실제 시트)
// - 메뉴 함수는 편집자만(assertEditor_). 링크 창(TeacherLinkPage.html)은 서버 함수를 부르지 않는다(공개 함수가 늘지 않는다).

const TEACHER_KEY_PROP = 'TEACHER_KEY';
const WEB_APP_URL_PROP = 'WEB_APP_URL';

// 교사용 공개 함수가 맨 먼저 부른다. { ok: true } 또는 { ok: false, error: 'bad_key' }.
// 데이터 이전 ②로 옮겨진 옛 서버면 열쇠가 맞을 때만 { ok: false, error: 'moved', movedTo }(교사 화면이 새 주소 안내로 바뀐다, server/HandoverMove.js)
function checkTeacherKey_(key) {
  const stored = PropertiesService.getScriptProperties().getProperty(TEACHER_KEY_PROP);
  const result = teacherKey_.verifyTeacherKey(key, stored);
  if (!result.ok) return { ok: false, error: result.error };
  const to = movedTo_();
  return to === null ? { ok: true } : handoverMove_.movedError(to);
}

// 교사 화면(doGet ?page=teacher)에 끼워 줄 값: 주소의 열쇠(모양이 맞을 때만), 서버에 열쇠가 있는지
function teacherPageKeyInfo_(param) {
  const k = param && typeof param.k === 'string' ? param.k : '';
  let required = true; // 읽지 못하면 잠근 쪽으로 본다
  try {
    required = Boolean(PropertiesService.getScriptProperties().getProperty(TEACHER_KEY_PROP));
  } catch (e) {
    required = true;
  }
  return { urlKey: teacherKey_.isTeacherKeyShape(k) ? k : '', required: required };
}

function newTeacherKey_() {
  return teacherKey_.makeTeacherKey(Utilities.getUuid(), Utilities.getUuid());
}

// ---- 웹앱 주소 점검 ----
// 주소의 ?page=listcheck를 불러 이 코드가 답하는지 본다. 보내는 값은 아무 확인값이라 답은 'chilpari-listcheck:no'이고 머리말만 본다.
// 결과 'ok'(이 코드가 답함) | 'old'(200이지만 다른 답 = 옛 코드가 도는 배포) | 'unreachable'(404 등 200이 아님, 닿지 못함 = 없는 배포이거나 액세스 제한)
// 2026-12-22 실제 시트: getUrl()이 이미 없어진 배포 주소(404)를 줬다. 그래서 메뉴는 쓰기 전에 반드시 이 점검을 통과한 주소만 쓴다.
// 주소·응답은 로그에 남기지 않는다.
function webAppSelfCheck_(url) {
  if (!teacherKey_.isWebAppUrl(url)) return 'unreachable';
  const target = url + '?page=listcheck&n=' + directoryLink_.makeNonce(Utilities.getUuid());
  try {
    const res = UrlFetchApp.fetch(target, { method: 'get', muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) return 'unreachable';
    return String(res.getContentText()).trim().indexOf(directoryLink_.LISTCHECK_PREFIX) === 0 ? 'ok' : 'old';
  } catch (e) {
    return 'unreachable'; // 이 파일은 로그를 남기지 않는다(열쇠·주소가 섞일 수 있다)
  }
}

const WEB_APP_CHECK_NOTICES = Object.freeze({
  old: {
    title: '이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다',
    message: '확장 프로그램 > Apps Script > 배포 > 배포 관리에서 모든 배포를 최신 버전으로 바꾸거나(연필 > 버전: 새 버전 > 배포), 옛 배포를 보관(삭제)해 주세요. 웹앱 배포는 하나만 두는 것이 좋습니다. 그다음 메뉴를 다시 눌러 주세요.',
  },
  unreachable: {
    title: '이 시트의 웹앱 주소에 닿지 못했습니다',
    message: '확장 프로그램 > Apps Script > 배포 > 배포 관리에서 그 배포가 남아 있는지, 웹 앱의 액세스가 "모든 사용자"인지 확인해 주세요. 배포가 없으면 새 배포(웹 앱, 실행: 나, 액세스: 모든 사용자)를 한 뒤, 메뉴를 다시 눌러 지금 웹 앱 주소를 붙여 넣어 주세요.',
  },
});

// 메뉴가 쓰는 웹앱 주소. 후보는 저장해 둔 주소(WEB_APP_URL) → getUrl() 순서이고, 점검('ok')을 통과한 첫 주소를 쓴다(저장한 것과 다르면 저장).
// 통과한 후보가 없으면 관리자에게 붙여 넣게 하고 그 주소도 점검한다. 취소·모양 틀림·점검 실패면 null(안내는 여기서 한다).
// 안내창 없이 알아본다(`처음 설정` 창도 쓴다). 결과 { url } 또는 { url: null, known: 후보가 있었는가, check: 마지막 후보의 점검 결과('old'|'unreachable'|null) }
function webAppUrlAuto_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty(WEB_APP_URL_PROP) || '';
  let current = '';
  try {
    current = ScriptApp.getService().getUrl() || '';
  } catch (e) {
    current = '';
  }
  const candidates = [];
  for (const u of [saved, current]) if (teacherKey_.isWebAppUrl(u) && candidates.indexOf(u) < 0) candidates.push(u);
  let check = null;
  for (const u of candidates) {
    check = webAppSelfCheck_(u);
    if (check !== 'ok') continue;
    if (u !== saved) props.setProperty(WEB_APP_URL_PROP, u);
    return { url: u };
  }
  return { url: null, known: candidates.length > 0, check };
}

// 관리자가 붙여 넣은 주소를 점검해 저장한다(안내창 없음). 결과 { ok: true, url } | { ok: false, error: 'bad_url'|'old'|'unreachable' }
function webAppUrlSavePasted_(text) {
  const pasted = String(text || '').trim();
  if (!teacherKey_.isWebAppUrl(pasted)) return { ok: false, error: 'bad_url' };
  const check = webAppSelfCheck_(pasted);
  if (check !== 'ok') return { ok: false, error: check };
  PropertiesService.getScriptProperties().setProperty(WEB_APP_URL_PROP, pasted);
  return { ok: true, url: pasted };
}

function webAppUrlForMenu_(ui) {
  const auto = webAppUrlAuto_();
  if (auto.url) return auto.url;
  const how = '확장 프로그램 > Apps Script > 배포 > 배포 관리에서 지금 웹 앱 주소(https://script.google.com/로 시작하고 /exec로 끝남)를 복사해 붙여 넣으세요. 아직 배포하지 않았다면 먼저 새 배포(웹 앱)를 하세요.';
  const answer = ui.prompt(
    '웹앱 주소를 한 번 알려 주세요',
    auto.known ? '이 시트가 알고 있는 웹앱 주소가 열리지 않습니다(없어진 배포이거나 옛 코드). ' + how : how,
    ui.ButtonSet.OK_CANCEL
  );
  if (answer.getSelectedButton() !== ui.Button.OK) return null;
  const saved = webAppUrlSavePasted_(answer.getResponseText());
  if (saved.ok) return saved.url;
  if (saved.error === 'bad_url') {
    ui.alert('웹앱 주소가 아닙니다', 'https://script.google.com/ 로 시작하고 /exec 로 끝나는 주소를 붙여 넣어 주세요. (/dev 로 끝나는 시험 주소는 쓸 수 없습니다)', ui.ButtonSet.OK);
    return null;
  }
  const n = WEB_APP_CHECK_NOTICES[saved.error];
  ui.alert(n.title, n.message, ui.ButtonSet.OK);
  return null;
}

const TEACHER_LINK_SHOWN_PROP = 'TEACHER_LINK_SHOWN'; // 교사용 링크를 관리자에게 한 번 보여 줬다('1'). `처음 설정`의 마지막 항목이 끝났는지 보는 데만 쓴다

function markTeacherLinkShown_() {
  try {
    PropertiesService.getScriptProperties().setProperty(TEACHER_LINK_SHOWN_PROP, '1');
  } catch (e) {
    // 표시용 기록이라 실패해도 링크는 보인다
  }
}

function showTeacherLink_(ui, link, note) {
  markTeacherLinkShown_();
  const page = HtmlService.createTemplateFromFile('TeacherLinkPage');
  page.link = link;
  page.note = note;
  page.teacherGuide = guideUrls_().teacher; // 교사 안내 링크(공개 값, server/ScreenUpdate.js). 열쇠는 넣지 않는다
  page.contactPage = guideUrls_().contact; // 문의·소식 링크(공개 값, 2026-12-30). 열쇠는 넣지 않는다
  ui.showModalDialog(page.evaluate().setWidth(640).setHeight(480), '교사용 링크');
}

// 시트 메뉴 `교사용 링크 복사`: 열쇠가 없으면 (확인 뒤) 만들고 링크 창을 연다.
function menuTeacherLink() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    ensureSetupQuietly_(); // 시트·정리 작업이 없으면 조용히 준비한다(server/SetupWizard.js)
    const url = webAppUrlForMenu_(ui);
    if (url === null) return;
    const props = PropertiesService.getScriptProperties();
    let key = props.getProperty(TEACHER_KEY_PROP);
    let note = '';
    if (!teacherKey_.isTeacherKeyShape(key)) {
      const answer = ui.alert(
        '교사용 링크를 만들까요?',
        '이제부터 교사 화면은 교사용 링크로만 열립니다. 지금까지 쓰던 교사용 주소(열쇠 없는 주소)는 더 이상 열리지 않으니, 새 링크를 선생님들께 보내 주세요.',
        ui.ButtonSet.YES_NO
      );
      if (answer !== ui.Button.YES) return;
      key = newTeacherKey_();
      props.setProperty(TEACHER_KEY_PROP, key);
      note = '새 교사용 링크를 만들었습니다. 이제부터 예전 교사용 주소는 열리지 않습니다. 새 링크를 선생님들께 보내 주세요.';
    }
    showTeacherLink_(ui, teacherKey_.buildTeacherLink(url, key), note);
  } catch (e) {
    ui.alert('교사용 링크를 보여 주지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 시트 메뉴 `교사용 열쇠 새로 만들기`: 두 번 확인한 뒤 열쇠를 바꾼다. 옛 링크와 기기에 기억된 옛 열쇠는 바로 막힌다.
function menuTeacherKeyRenew() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const first = ui.alert(
      '교사용 열쇠를 새로 만들까요?',
      '이전 교사용 링크는 더 이상 열리지 않습니다. 선생님들께 새 링크를 다시 보내야 합니다. 링크가 새어 나갔을 때 씁니다. (칠판 연결에는 영향이 없습니다)',
      ui.ButtonSet.YES_NO
    );
    if (first !== ui.Button.YES) return;
    const second = ui.alert('한 번 더 확인합니다', '정말 새로 만들까요? 지금 교사 화면을 열어 둔 선생님은 새 링크로 다시 열어야 합니다.', ui.ButtonSet.YES_NO);
    if (second !== ui.Button.YES) return;
    const url = webAppUrlForMenu_(ui);
    if (url === null) return;
    const key = newTeacherKey_();
    PropertiesService.getScriptProperties().setProperty(TEACHER_KEY_PROP, key);
    showTeacherLink_(ui, teacherKey_.buildTeacherLink(url, key), '교사용 열쇠를 새로 만들었습니다. 이전 링크는 이제 열리지 않습니다. 새 링크를 선생님들께 보내 주세요.');
  } catch (e) {
    ui.alert('교사용 열쇠를 새로 만들지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
