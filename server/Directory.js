// U1 공개 학교 목록 등록 (docs/spec-board-pairing.md 8장, 3-3).
// 시트 메뉴 `학교 등록`·`학교 등록 해제`와, 목록 서비스가 등록을 확인하러 부르는 `?page=listcheck`(Code.js doGet).
//
// 규칙
// - 목록 서비스에 가는 것은 NEIS 학교 코드, 이 서버의 웹앱 주소, 1회용 확인값, 등록 비밀뿐이다(core/directory-link.js).
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 보내지 않는다(절대 규칙 2).
// - 등록 비밀은 Script Properties DIRECTORY_SECRET에만 둔다. 안내창·로그에 쓰지 않는다. 목록은 해시만 둔다.
// - 1회용 확인값은 스크립트 캐시에 5분만 둔다. ?page=listcheck는 그 값과 같은지만 답하고 아무것도 바꾸지 않는다.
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
// 목록 서비스가 "이 주소의 서버가 지금 등록을 요청했나"를 묻는다. 캐시의 확인값과 같으면 'chilpari-listcheck:<n>', 아니면 'chilpari-listcheck:no'.
function directoryListcheck_(param) {
  let stored = null;
  try {
    stored = CacheService.getScriptCache().get(DIRECTORY_NONCE_KEY);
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

// ---- 1·2단계와의 연결 지점 ----
// - 웹앱 주소: webAppUrlForMenu_(ui) (server/TeacherKey.js, 1단계). 모르면 관리자에게 한 번 받아 둔다.
// - QR 연결 준비: pairReadiness_() (server/Pairing.js, 2단계 PR #162) → { ok, missing: ['teacher_key'|'board_token'|'url'] }.
//   2단계가 아직 없는 서버에서는 교사 열쇠만 본다(TEACHER_KEY).
// 열쇠·토큰을 이 메뉴가 몰래 만들지 않는다: 토큰을 새로 만들면 연결 코드로 연결한 칠판이 끊기고, 교사용 링크도 선생님들께 다시 보내야 하므로
// 관리자가 그 메뉴(`교사용 링크 복사`, `연결 코드 만들기`)에서 안내를 보고 직접 하게 한다.
const DIRECTORY_READY_NOTES = Object.freeze({
  teacher_key: "· 교사용 링크가 아직 없습니다. 메뉴 '교사용 링크 복사'를 먼저 하세요. 목록에 올리면 이 서버 주소가 공개되므로, 그 전에 교사 화면을 교사용 링크로만 열리게 잠가야 합니다.",
  board_token: "· 칠판 토큰이 QR 연결용으로 준비되지 않았습니다. 메뉴 '연결 코드 만들기'를 한 번 하세요. (연결 코드로 연결한 칠판은 다시 연결해야 합니다)",
  url: "· 웹앱 주소를 모릅니다. 메뉴 '교사용 링크 복사'에서 웹앱 주소를 한 번 알려 주세요.",
});

// 준비되면 true. 아니면 무엇을 먼저 할지 안내하고 false.
function directoryEnsureReady_(ui) {
  let missing;
  if (typeof pairReadiness_ === 'function') {
    const ready = pairReadiness_();
    missing = ready && ready.ok ? [] : (ready && Array.isArray(ready.missing) ? ready.missing : ['teacher_key']);
  } else {
    missing = PropertiesService.getScriptProperties().getProperty('TEACHER_KEY') ? [] : ['teacher_key'];
  }
  if (missing.length === 0) return true;
  ui.alert('학교 등록 전에 준비가 필요합니다', missing.map((m) => DIRECTORY_READY_NOTES[m] || '· 알 수 없는 준비 항목이 있습니다.').join('\n'), ui.ButtonSet.OK);
  return false;
}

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
      ui.alert('목록 서비스 준비 중', '공개 학교 목록 서비스가 아직 준비되지 않았습니다. 그동안 칠판은 `연결 코드 만들기`의 연결 코드로 연결해 주세요.', ui.ButtonSet.OK);
      return;
    }
    // 웹앱 주소를 먼저 알아 둔다(모르면 관리자에게 한 번 받아 저장). 그다음 QR 연결 준비 상태를 본다.
    const url = directoryWebAppUrl_(ui);
    if (url === null) return;
    if (!directoryEnsureReady_(ui)) return;
    const school = directoryChooseSchool_(ui);
    if (school === null) return;
    if (ui.alert('학교 등록 3/3: 확인', directoryLink_.registerConfirmText(school), ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

    const props = PropertiesService.getScriptProperties();
    const savedSecret = props.getProperty(DIRECTORY_SECRET_PROP);
    const nonce = directoryLink_.makeNonce(Utilities.getUuid());
    const cache = CacheService.getScriptCache();
    cache.put(DIRECTORY_NONCE_KEY, nonce, directoryLink_.LISTCHECK_NONCE_SEC);
    let res;
    try {
      const body = { action: 'register', code: school.code, url, nonce };
      // 저장된 비밀은 같은 학교 코드로 등록했을 때만 보낸다(다른 학교의 항목을 고치는 데 쓰이지 않게)
      if (directoryLink_.isSecret(savedSecret) && props.getProperty(DIRECTORY_CODE_PROP) === school.code) body.secret = savedSecret;
      res = directoryPost_(body);
    } finally {
      try {
        cache.remove(DIRECTORY_NONCE_KEY);
      } catch (e) {
        // 5분 뒤 저절로 사라진다
      }
    }
    if (res && res.ok === true) {
      if (directoryLink_.isSecret(res.secret)) props.setProperty(DIRECTORY_SECRET_PROP, res.secret);
      props.setProperty(DIRECTORY_CODE_PROP, school.code);
    }
    directoryAlert_(ui, directoryLink_.directoryNotice('register', res, directoryLink_.schoolLabel(res && res.school ? res.school : school)));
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
