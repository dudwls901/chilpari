// U1 공개 학교 목록 등록 (docs/spec-board-pairing.md 8장, 3-3).
// 시트 메뉴 `학교 등록`·`학교 등록 해제`와, 목록 서비스가 등록을 확인하러 부르는 `?page=listcheck`(Code.js doGet).
//
// 규칙
// - 목록 서비스에 가는 것은 NEIS 학교 코드, 이 서버의 웹앱 주소, 1회용 확인값, 등록 비밀뿐이다(core/directory-link.js).
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 보내지 않는다(절대 규칙 2).
// - 등록 비밀은 Script Properties DIRECTORY_SECRET에만 둔다. 안내창·로그에 쓰지 않는다. 목록은 해시만 둔다.
// - 1회용 확인값은 Script Properties에 5분 기한과 함께 둔다(스크립트 캐시는 메뉴 실행과 웹앱 실행 사이에 바로 보이지 않아 실제 시트에서 등록이 실패했다, 2026-12-22). ?page=listcheck는 그 값과 같은지만 답하고 아무것도 바꾸지 않는다.
// - 메뉴 함수는 편집자만(assertEditor_). 화면용 공개 함수는 늘지 않는다.

// 공개 학교 목록 서비스 주소 (8-2a). 저장소 전체에서 웹앱 주소를 쓸 수 있는 곳은 이 한 줄뿐이다(위생 검사가 확인한다).
// 운영자 배포 전에는 빈 값이고, 그동안 `학교 등록`은 "목록 서비스 준비 중"을 보인다.
// 앱 빌드(Gradle)도 이 줄을 읽으므로 한 줄 형식을 바꾸지 않는다: const DIRECTORY_URL = '<주소>'; // gitleaks:allow ...
// 줄 끝의 gitleaks:allow는 비밀 스캔(gitleaks)의 웹앱 주소 규칙에서 이 한 줄만 빼는 표시다(공개 값).
const DIRECTORY_URL = 'https://script.google.com/macros/s/AKfycbyfPOAKUZlD6uHYjyCErs0FMaW2DnffTg0b4BppyyQVR7jN76jPaaVjJGwgEOgHgJQt/exec'; // gitleaks:allow (공개 학교 목록 서비스 주소, 공개 값 예외 8-2a)

const DIRECTORY_SECRET_PROP = 'DIRECTORY_SECRET';
const DIRECTORY_CODE_PROP = 'DIRECTORY_CODE';
const DIRECTORY_NONCE_KEY = 'DIR_NONCE';

const directoryReady_ = () => directoryLink_.isWebAppUrl(DIRECTORY_URL);

// ---- ?page=listcheck (Code.js doGet) ----
// 목록 서비스가 "이 주소의 서버가 지금 등록을 요청했나"를 묻는다. 저장된 확인값(기한 안)과 같으면 'chilpari-listcheck:<n>', 아니면 'chilpari-listcheck:no'.
// 저장 모양: '<확인값>|<기한 ms>'
function directoryNonceRead_() {
  const raw = PropertiesService.getScriptProperties().getProperty(DIRECTORY_NONCE_KEY);
  if (typeof raw !== 'string') return null;
  const i = raw.indexOf('|');
  if (i < 0) return null;
  const exp = Number(raw.slice(i + 1));
  return Number.isFinite(exp) && Date.now() <= exp ? raw.slice(0, i) : null;
}

function directoryNonceWrite_(nonce) {
  PropertiesService.getScriptProperties().setProperty(DIRECTORY_NONCE_KEY, nonce + '|' + (Date.now() + directoryLink_.LISTCHECK_NONCE_SEC * 1000));
}

function directoryNonceClear_() {
  PropertiesService.getScriptProperties().deleteProperty(DIRECTORY_NONCE_KEY);
}

function directoryListcheck_(param) {
  let stored = null;
  try {
    stored = directoryNonceRead_();
  } catch (e) {
    stored = null;
  }
  const n = param && typeof param.n === 'string' ? param.n : '';
  return ContentService.createTextOutput(directoryLink_.listcheckReply(n, stored));
}

// 목록 서비스에 JSON POST. 응답 객체 또는 null(닿지 못함·알 수 없는 응답)
function directoryPost_(body) {
  try {
    const res = UrlFetchApp.fetch(DIRECTORY_URL, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) return null;
    const parsed = JSON.parse(res.getContentText());
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    console.error('목록 서비스 요청 실패'); // 본문(등록 비밀 포함)과 예외 문구는 남기지 않는다
    return null;
  }
}

function directoryAlert_(ui, notice) {
  ui.alert(notice.title, notice.message, ui.ButtonSet.OK);
}

// ---- 학교 등록 전 준비 (2026-12-22 결정: `학교 등록`이 빠진 준비를 알아서 만든다) ----
// QR 연결 준비는 pairReadiness_() (server/Pairing.js) → { ok, missing: ['teacher_key'|'board_token'|'url'] }.
// - teacher_key(교사용 열쇠 없음): 말없이 만든다(아직 교사용 링크를 받은 사람이 없다). 등록 끝 안내에 '교사용 링크 복사'를 적는다.
// - board_token, 해시도 평문도 없음: 말없이 만든다(연결된 칠판이 없다).
// - board_token, 해시만 있음(평문이 생기기 전 서버): 연결 코드로 붙은 칠판이 끊기므로 한 번 묻는다.
// - url: 웹앱 주소를 모르면 지금처럼 안내하고 멈춘다.
// 묻는 것은 학교를 고르기 전에 하고, 실제로 만드는 것은 마지막 확인(3/3)에서 예를 누른 뒤에 한다(중간에 취소하면 아무것도 바뀌지 않는다).
const DIRECTORY_READY_NOTES = Object.freeze({
  teacher_key: "· 교사용 열쇠를 만들지 못했습니다. 메뉴 '교사용 링크 복사'를 한 번 한 뒤 다시 해 주세요.",
  board_token: "· 칠판 토큰을 준비하지 못했습니다. 메뉴 '칠판 토큰 새로 만들기'를 한 뒤 다시 해 주세요.",
  url: "· 웹앱 주소를 모릅니다. 메뉴 '교사용 링크 복사'에서 웹앱 주소를 한 번 알려 주세요.",
});
const DIRECTORY_TEACHER_LINK_NOTE = "교사용 링크를 새로 만들었습니다. 메뉴 '교사용 링크 복사'로 링크를 복사해 선생님들께 보내 주세요. 관리자 폰에서도 한 번 열어 두어야 칠판 연결을 승인할 수 있습니다.";

function directoryMissing_() {
  const ready = pairReadiness_();
  return ready && ready.ok ? [] : (ready && Array.isArray(ready.missing) ? ready.missing : ['teacher_key']);
}

function directoryReadyAlert_(ui, missing) {
  ui.alert('학교 등록 전에 준비가 필요합니다', missing.map((m) => DIRECTORY_READY_NOTES[m] || '· 알 수 없는 준비 항목이 있습니다.').join('\n'), ui.ButtonSet.OK);
}

// 무엇을 만들지 정한다(아직 바꾸지 않는다). 결과 { teacherKey, boardToken } 또는 null(멈춤, 안내는 여기서)
function directoryPlanReady_(ui) {
  const missing = directoryMissing_();
  const rest = missing.filter((m) => m !== 'teacher_key' && m !== 'board_token');
  if (rest.length > 0) {
    directoryReadyAlert_(ui, rest);
    return null;
  }
  const plan = { teacherKey: missing.includes('teacher_key'), boardToken: false };
  if (missing.includes('board_token')) {
    const state = boardTokenState_();
    if (state === 'hash_only') {
      const answer = ui.alert('칠판 토큰을 QR 연결용으로 새로 만듭니다', BOARD_TOKEN_RECONNECT_NOTE + ' 계속할까요?', ui.ButtonSet.YES_NO);
      if (answer !== ui.Button.YES) return null;
    }
    plan.boardToken = state !== 'ok';
  }
  return plan;
}

// 정한 준비를 만들고 다시 본다. 준비되면 true, 아니면 안내하고 false
function directoryApplyReady_(ui, plan) {
  if (plan.teacherKey) PropertiesService.getScriptProperties().setProperty(TEACHER_KEY_PROP, newTeacherKey_());
  if (plan.boardToken) makeBoardToken_();
  const missing = directoryMissing_();
  if (missing.length === 0) return true;
  directoryReadyAlert_(ui, missing);
  return false;
}

// ---- 자기 주소 점검 ----
// 등록 요청 전에 이 서버가 자기 웹앱 주소의 ?page=listcheck를 불러 본다. 목록 서비스도 같은 주소로 확인하므로,
// 시트에 웹앱 배포가 여럿이고 getUrl()이 옛 코드가 도는 배포를 가리키면 여기서 먼저 알아챈다.
// 보내는 값은 캐시에 없는 아무 확인값이라 답은 'chilpari-listcheck:no'다. 머리말만 본다. 결과 'ok' | 'old' | 'unreachable'
function directorySelfCheck_(url) {
  const target = directoryLink_.listcheckUrl(url, directoryLink_.makeNonce(Utilities.getUuid()));
  if (target === null) return 'unreachable';
  try {
    const res = UrlFetchApp.fetch(target, { method: 'get', muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) {
      console.warn('웹앱 주소 점검: 응답 코드 ' + res.getResponseCode());
      return 'unreachable';
    }
    return String(res.getContentText()).trim().indexOf(directoryLink_.LISTCHECK_PREFIX) === 0 ? 'ok' : 'old';
  } catch (e) {
    console.error('웹앱 주소 점검 실패'); // 예외 문구는 남기지 않는다
    return 'unreachable';
  }
}

const DIRECTORY_SELF_CHECK_NOTICES = Object.freeze({
  old: {
    title: '이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다',
    message: '확장 프로그램 > Apps Script > 배포 > 배포 관리에서 모든 배포를 최신 버전으로 바꾸거나(연필 > 버전: 새 버전 > 배포), 옛 배포를 보관(삭제)해 주세요. 웹앱 배포는 하나만 두는 것이 좋습니다. 그다음 다시 `학교 등록`을 해 주세요.',
  },
  unreachable: {
    title: '이 시트의 웹앱 주소에 닿지 못했습니다',
    message: '확장 프로그램 > Apps Script > 배포 > 배포 관리에서 웹 앱의 액세스가 "모든 사용자"인지, 배포가 최신 버전인지 확인해 주세요. 옛 배포가 남아 있으면 보관(삭제)해 주세요. 그다음 다시 `학교 등록`을 해 주세요.',
  },
});

function directoryWebAppUrl_(ui) {
  if (typeof webAppUrlForMenu_ === 'function') return webAppUrlForMenu_(ui);
  let url = '';
  try {
    url = ScriptApp.getService().getUrl() || '';
  } catch (e) {
    url = '';
  }
  if (directoryLink_.isWebAppUrl(url)) return url;
  ui.alert('웹앱 주소를 알 수 없습니다', '확장 프로그램 > Apps Script > 배포 > 새 배포(웹 앱, 실행: 나, 액세스: 모든 사용자)를 먼저 한 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  return null;
}

// ---- 학교 고르기 ----
// NEIS 설정이 있으면 그 학교(학교 NEIS 키로 학교기본정보 한 번), 없거나 못 읽으면 학교 이름 → 목록 서비스의 NEIS 후보 → 번호.
// 결과: { code, name, region, kind } 또는 null(취소·실패, 안내는 여기서 한다)
function directoryChooseSchool_(ui) {
  const cfg = neisConfig_();
  if (cfg !== null) {
    const found = neisFetchParsed_(neis_.buildSchoolKindUrl(cfg), neis_.parseSchoolResponse);
    const s = found.status === 'ok' ? found.schools.find((x) => x.school === cfg.school) : null;
    if (s) return { code: s.school, name: s.name, region: s.officeName, kind: s.kind };
  }
  const typed = neisPrompt_(ui, '학교 등록 1/3: 학교 이름', '공개 학교 목록에 올릴 학교 이름을 두 글자 이상 입력하세요 (예: 샘플중). 다음 단계에서 NEIS에서 찾은 학교 목록을 보여 드립니다.');
  if (typed === null) return null;
  const q = directoryLink_.normalizeSearchQuery(typed);
  if (q === null) {
    ui.alert('학교 이름을 확인해 주세요', '학교 이름을 2~20자로 입력해 주세요.', ui.ButtonSet.OK);
    return null;
  }
  const res = directoryPost_({ action: 'neisSearch', q });
  if (!res || res.ok !== true) {
    directoryAlert_(ui, directoryLink_.directoryNotice('neisSearch', res));
    return null;
  }
  if (res.status === 'too_many') {
    neisNotice_(ui, 'too_many');
    return null;
  }
  const list = directoryLink_.readCandidates(res);
  if (list.length === 0) {
    neisNotice_(ui, 'empty');
    return null;
  }
  const lines = neis_.schoolCandidateText(list.map((s) => ({ name: s.name, kind: s.kind, officeName: s.region, address: s.address })));
  const pick = neisPrompt_(ui, '학교 등록 2/3: 학교 선택', '찾은 학교입니다. 등록할 학교의 번호를 입력하세요. 이름이 같은 학교가 다른 지역에 있을 수 있으니 교육청과 주소를 확인하세요.\n\n' + lines);
  if (pick === null) return null;
  const index = neis_.parseSchoolChoice(pick, list.length);
  if (index === null) {
    neisNotice_(ui, 'bad_choice');
    return null;
  }
  const c = list[index];
  return { code: c.code, name: c.name, region: c.region, kind: c.kind };
}

// ---- 시트 메뉴 `학교 등록` ----
function menuDirectoryRegister() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    if (!directoryReady_()) {
      ui.alert('목록 서비스 준비 중', '공개 학교 목록 서비스가 아직 준비되지 않았습니다. 그동안 칠판은 `연결 코드 보기 (예비)`의 연결 코드로 연결해 주세요.', ui.ButtonSet.OK);
      return;
    }
    // 웹앱 주소를 먼저 알아 둔다(모르면 관리자에게 한 번 받아 저장). 그 주소가 이 코드로 답하는지 점검하고, 빠진 준비를 정한다.
    const url = directoryWebAppUrl_(ui);
    if (url === null) return;
    // 'old'(옛 코드가 답함)만 멈춘다. 'unreachable'은 Apps Script가 자기 웹앱을 부르지 못하는 경우가 있어(2026-12-22 실제 시트에서 확인)
    // 그대로 진행하고, 진짜 확인은 목록 서비스가 한다(그쪽 실패는 check_failed 안내).
    const self = directorySelfCheck_(url);
    if (self === 'old') {
      directoryAlert_(ui, DIRECTORY_SELF_CHECK_NOTICES[self]);
      return;
    }
    const plan = directoryPlanReady_(ui);
    if (plan === null) return;
    const school = directoryChooseSchool_(ui);
    if (school === null) return;
    if (ui.alert('학교 등록 3/3: 확인', directoryLink_.registerConfirmText(school), ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    if (!directoryApplyReady_(ui, plan)) return;

    const props = PropertiesService.getScriptProperties();
    const savedSecret = props.getProperty(DIRECTORY_SECRET_PROP);
    const nonce = directoryLink_.makeNonce(Utilities.getUuid());
    directoryNonceWrite_(nonce);
    let res;
    try {
      const body = { action: 'register', code: school.code, url, nonce };
      // 저장된 비밀은 같은 학교 코드로 등록했을 때만 보낸다(다른 학교의 항목을 고치는 데 쓰이지 않게)
      if (directoryLink_.isSecret(savedSecret) && props.getProperty(DIRECTORY_CODE_PROP) === school.code) body.secret = savedSecret;
      res = directoryPost_(body);
    } finally {
      try {
        directoryNonceClear_();
      } catch (e) {
        // 기한(5분)이 지나면 읽어도 무효다
      }
    }
    if (res && res.ok === true) {
      if (directoryLink_.isSecret(res.secret)) props.setProperty(DIRECTORY_SECRET_PROP, res.secret);
      props.setProperty(DIRECTORY_CODE_PROP, school.code);
    }
    const notice = directoryLink_.directoryNotice('register', res, directoryLink_.schoolLabel(res && res.school ? res.school : school));
    directoryAlert_(ui, plan.teacherKey ? { title: notice.title, message: notice.message + '\n\n' + DIRECTORY_TEACHER_LINK_NOTE } : notice);
  } catch (e) {
    ui.alert('학교를 등록하지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// ---- 시트 메뉴 `학교 등록 해제` ----
function menuDirectoryUnregister() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    if (!directoryReady_()) {
      ui.alert('목록 서비스 준비 중', '공개 학교 목록 서비스가 아직 준비되지 않았습니다.', ui.ButtonSet.OK);
      return;
    }
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty(DIRECTORY_SECRET_PROP);
    const code = props.getProperty(DIRECTORY_CODE_PROP);
    if (!directoryLink_.isSecret(secret) || !directoryLink_.isSchoolCode(code)) {
      ui.alert('등록 기록이 없습니다', '이 서버에서 `학교 등록`을 한 기록이 없습니다. 다른 서버에서 등록했다면 그 서버에서 해제하거나 운영자에게 알려 주세요.', ui.ButtonSet.OK);
      return;
    }
    if (ui.alert('학교 등록을 해제할까요?', '공개 학교 목록에서 이 학교를 내립니다. 이미 연결된 칠판은 영향이 없지만, 새 칠판은 학교 고르기에서 이 학교를 찾을 수 없습니다.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    const res = directoryPost_({ action: 'unregister', code, secret });
    if (res && (res.ok === true || res.error === 'not_found')) {
      props.deleteProperty(DIRECTORY_SECRET_PROP);
      props.deleteProperty(DIRECTORY_CODE_PROP);
    }
    directoryAlert_(ui, directoryLink_.directoryNotice('unregister', res));
  } catch (e) {
    ui.alert('학교 등록을 해제하지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}
