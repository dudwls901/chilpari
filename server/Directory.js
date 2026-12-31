// U1 공개 학교 목록 등록 (docs/spec-board-pairing.md 8장, 3-3).
// 시트 메뉴 `학교 등록`·`학교 등록 해제`와, 목록 서비스가 등록을 확인하러 부르는 `?page=listcheck`(Code.js doGet).
//
// 규칙
// - 목록 서비스에 가는 것은 NEIS 학교 코드, 이 서버의 웹앱 주소, 1회용 확인값, 등록 비밀뿐이다(core/directory-link.js).
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 보내지 않는다(절대 규칙 2).
// - 등록 비밀은 Script Properties DIRECTORY_SECRET에만 둔다. 안내창·로그에 쓰지 않는다. 목록은 해시만 둔다.
// - 1회용 확인값은 Script Properties에 5분 기한과 함께 둔다(스크립트 캐시는 메뉴 실행과 웹앱 실행 사이에 바로 보이지 않아 실제 시트에서 등록이 실패했다, 2026-12-22). ?page=listcheck는 그 값과 같은지만 답하고 아무것도 바꾸지 않는다.
// - 메뉴 함수는 편집자만(assertEditor_). 화면용 공개 함수는 늘지 않는다.
// - 학교 찾기는 학교 서버가 NEIS를 직접 부른다(Info.js neisFindSchools_, 이슈 #187). 키 없이 찾은 후보가 5곳을 넘을 때만 목록 서비스의 NEIS 후보 찾기를 쓴다.
// - 등록한 학교는 NEIS 학교(급식·학사일정)로도 저장한다(비어 있을 때만). `학교 등록`이 끝나면 교사용 링크 창을 바로 연다.

// 공개 학교 목록 서비스 주소 (8-2a). 저장소 전체에서 웹앱 주소를 쓸 수 있는 곳은 이 한 줄뿐이다(위생 검사가 확인한다).
// 운영자 배포 전에는 빈 값이고, 그동안 `학교 등록`은 "목록 서비스 준비 중"을 보인다.
// 앱 빌드(Gradle)와 공개 페이지 빌드(tools/build-public-pages.mjs, /board/ 웹 칠판 입구)도 이 줄을 읽으므로 한 줄 형식을 바꾸지 않는다: const DIRECTORY_URL = '<주소>'; // gitleaks:allow ...
// 줄 끝의 gitleaks:allow는 비밀 스캔(gitleaks)의 웹앱 주소 규칙에서 이 한 줄만 빼는 표시다(공개 값).
const DIRECTORY_URL = 'https://script.google.com/macros/s/AKfycbyfPOAKUZlD6uHYjyCErs0FMaW2DnffTg0b4BppyyQVR7jN76jPaaVjJGwgEOgHgJQt/exec'; // gitleaks:allow (공개 학교 목록 서비스 주소, 공개 값 예외 8-2a)

const DIRECTORY_SECRET_PROP = 'DIRECTORY_SECRET';
const DIRECTORY_CODE_PROP = 'DIRECTORY_CODE';
const DIRECTORY_NAME_PROP = 'DIRECTORY_NAME'; // 등록한 학교 이름(공개 값). `처음 설정` 창에 보일 때만 쓴다
// 마지막 등록 결과가 보류였으면 '1'(2026-12-31 현장). 처음 설정 창·시트를 열 때 알림이 "보류 중"을 보인다. 공개·주소 바꿈·해제면 지운다.
// 데이터 이전 묶음에는 넣지 않는다(새 서버는 가져온 뒤 다시 등록해 제 결과를 적는다).
const DIRECTORY_PENDING_PROP = 'DIRECTORY_PENDING';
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
const DIRECTORY_TEACHER_LINK_NOTE = '교사용 링크를 새로 만들었습니다. 아래 링크를 복사해 선생님들께 보내 주세요. 관리자 폰에서도 한 번 열어 두어야 칠판 연결을 승인할 수 있습니다.';
const DIRECTORY_TEACHER_LINK_NOTE_MENU = "교사용 링크를 새로 만들었습니다. 메뉴 '교사용 링크 복사'로 링크를 복사해 선생님들께 보내 주세요. 관리자 폰에서도 한 번 열어 두어야 칠판 연결을 승인할 수 있습니다.";

function directoryMissing_() {
  const ready = pairReadiness_();
  return ready && ready.ok ? [] : (ready && Array.isArray(ready.missing) ? ready.missing : ['teacher_key']);
}

function directoryReadyAlert_(ui, missing) {
  ui.alert('학교 등록 전에 준비가 필요합니다', missing.map((m) => DIRECTORY_READY_NOTES[m] || '· 알 수 없는 준비 항목이 있습니다.').join('\n'), ui.ButtonSet.OK);
}

// 무엇을 만들지 정한다(아직 바꾸지 않는다, 안내창 없음). `처음 설정` 창과 메뉴가 같이 쓴다.
// 결과 { rest: 만들 수 없는 빠진 것(url 등), teacherKey, boardToken, tokenNeedsConfirm(해시만 있는 이전 서버라 한 번 물어야 함) }
function directoryReadyPlan_() {
  const missing = directoryMissing_();
  const plan = { rest: missing.filter((m) => m !== 'teacher_key' && m !== 'board_token'), teacherKey: missing.includes('teacher_key'), boardToken: false, tokenNeedsConfirm: false };
  if (missing.includes('board_token')) {
    const state = boardTokenState_();
    plan.tokenNeedsConfirm = state === 'hash_only';
    plan.boardToken = state !== 'ok';
  }
  return plan;
}

// 메뉴용: 무엇을 만들지 정하고 필요하면 묻는다. 결과 plan 또는 null(멈춤, 안내는 여기서)
function directoryPlanReady_(ui) {
  const plan = directoryReadyPlan_();
  if (plan.rest.length > 0) {
    directoryReadyAlert_(ui, plan.rest);
    return null;
  }
  if (plan.tokenNeedsConfirm) {
    const answer = ui.alert('칠판 토큰을 QR 연결용으로 새로 만듭니다', BOARD_TOKEN_RECONNECT_NOTE + ' 계속할까요?', ui.ButtonSet.YES_NO);
    if (answer !== ui.Button.YES) return null;
  }
  return plan;
}

// 정한 준비를 만들고 다시 본다. 결과: 아직 빠진 것 목록(빈 배열이면 준비됨)
function directoryApplyReadyPlan_(plan) {
  if (plan.teacherKey) PropertiesService.getScriptProperties().setProperty(TEACHER_KEY_PROP, newTeacherKey_());
  if (plan.boardToken) makeBoardToken_();
  return directoryMissing_();
}

// 웹앱 주소는 webAppUrlForMenu_(TeacherKey.js)가 ?page=listcheck 점검까지 마친 것을 받는다. 목록 서비스도 같은 주소로 확인한다.

// ---- 학교 고르기 ----
// 등록에 쓰는 학교 모양: { code, name, region, kind, office(교육청 코드, 모르면 null) }. NEIS 후보(core/neis.js parseSchoolResponse 모양)에서 바꾼다.
const directorySchoolOf_ = (s) => ({ code: s.school, name: s.name, region: s.officeName || '', kind: s.kind || '', office: neis_.isOfficeCode(s.office) ? s.office : null });

// NEIS 학교가 저장돼 있으면 그 학교(이슈 #187: 학교는 한 번만 고른다. 키가 없어도 된다), 없거나 못 읽으면 학교 이름 → 후보 → 번호(Info.js neisPickSchoolByPrompt_).
// 결과: 위 모양 또는 null(취소·실패, 안내는 여기서 한다)
function directoryChooseSchool_(ui) {
  const cfg = neisConfig_();
  if (cfg !== null) {
    const s = neisSchoolByCode_(cfg.school);
    if (s) return directorySchoolOf_(s);
  }
  const picked = neisPickSchoolByPrompt_(ui, { name: '학교 등록 1/3: 학교 이름', pick: '학교 등록 2/3: 학교 선택' });
  return picked === null ? null : directorySchoolOf_(picked);
}

// ---- 등록 (메뉴 `학교 등록`과 `처음 설정` 창이 같이 쓴다) ----
const DIRECTORY_NEIS_REPLACED_NOTE = '보드 대기 화면의 급식·학사일정도 이 학교 것으로 바꿨습니다.';
const DIRECTORY_NEIS_CLEARED_NOTE = '보드 대기 화면의 급식·학사일정은 잠시 뒤 이 학교 것으로 나옵니다.';
// 준비(plan)를 만들고 목록 서비스에 등록한다. 성공하면 등록 비밀·학교 코드를 저장하고, 고른 학교를 NEIS 학교로도 저장한다(다른 학교가 있으면 바꾼다).
// 결과: { ok: 등록됨(목록이 ok로 답함), notice: { title, message }, teacherKeyMade, missing?: 준비가 덜 됨 }
function directoryRegisterSchool_(school, url, plan) {
  const missing = directoryApplyReadyPlan_(plan);
  if (missing.length > 0) return { ok: false, missing, teacherKeyMade: plan.teacherKey };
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
  const ok = Boolean(res && res.ok === true);
  let neisResult = null;
  if (ok) {
    if (directoryLink_.isSecret(res.secret)) props.setProperty(DIRECTORY_SECRET_PROP, res.secret);
    props.setProperty(DIRECTORY_CODE_PROP, school.code);
    if (res.state === 'pending') props.setProperty(DIRECTORY_PENDING_PROP, '1');
    else props.deleteProperty(DIRECTORY_PENDING_PROP);
    neisRelayReset_(); // 주간 시간표 중계를 바로 다시 쓴다(등록 전 not_registered로 쉬던 표시를 지운다)
    const name = res.school && typeof res.school.name === 'string' && res.school.name !== '' ? res.school.name : school.name;
    if (name) props.setProperty(DIRECTORY_NAME_PROP, String(name).slice(0, 40)); // 처음 설정 창에 보일 학교 이름(공개 값)
    // 학교는 한 번만 고른다(이슈 #187): 급식·학사일정에도 이 학교를 쓴다. 다른 NEIS 학교가 저장돼 있어도 등록한 학교로 맞춘다(2026-12-24 결정).
    // 교육청 코드를 모르면 NEIS에서 학교 코드로 읽는다(키 없이 됨)
    try {
      neisResult = neisAdoptSchool_({ office: school.office, school: school.code, kind: school.kind }, { replace: true });
      if (!neis_.isOfficeCode(school.office)) {
        const found = neisSchoolByCode_(school.code);
        if (found) neisResult = neisAdoptSchool_(found, { replace: true });
      }
    } catch (e) {
      // 등록은 끝났다. 아래에서 앞 학교만 지우면 boardInfo가 나중에 등록 기록으로 채운다(neisAdoptRegisteredSchool_)
    }
    // 교육청 코드를 못 읽어 바꾸지 못했는데 다른 학교가 남아 있으면 그 학교를 지운다(앞 학교 급식이 계속 나오지 않게)
    if (neisResult === null) {
      try {
        if (neisDropOtherSchool_(school.code)) neisResult = 'cleared';
      } catch (e) {
        // 지우지 못해도 등록 결과는 그대로다
      }
    }
  }
  const notice = directoryLink_.directoryNotice('register', res, directoryLink_.schoolLabel(res && res.school ? res.school : school));
  const neisNote = neisResult === 'replaced' ? DIRECTORY_NEIS_REPLACED_NOTE : neisResult === 'cleared' ? DIRECTORY_NEIS_CLEARED_NOTE : '';
  // 보류는 등록 기록은 남지만 끝난 것이 아니다(칠판이 이 서버를 찾지 못함). 부르는 쪽이 크게 알린다
  const pending = ok && res.state === 'pending';
  return { ok, pending, notice: neisNote && !pending ? { title: notice.title, message: notice.message + ' ' + neisNote } : notice, teacherKeyMade: plan.teacherKey };
}

// ---- 시트 메뉴 `학교 등록` ----
// 성공하면 다음 할 일인 교사용 링크 창을 바로 연다(이슈 #187). 창 위쪽에 등록 결과를 적는다.
function menuDirectoryRegister() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    if (movedTo_() !== null) {
      // 옮겨진 옛 서버가 다시 등록하면 목록의 주소가 옛 주소로 되돌아간다(docs/design-handover.md 4-4)
      ui.alert('새 계정으로 옮겨진 칠팔이입니다', '이 칠팔이는 새 계정으로 옮겨졌습니다. 학교 등록은 새 칠팔이 시트에서만 합니다. 옮기기를 되돌리려면 칠팔이 > 데이터 이전에서 [옮기기 취소]를 먼저 해 주세요.', ui.ButtonSet.OK);
      return;
    }
    ensureSetupQuietly_(); // 시트·정리 작업이 없으면 조용히 준비한다(server/SetupWizard.js)
    if (!directoryReady_()) {
      ui.alert('목록 서비스 준비 중', '공개 학교 목록 서비스가 아직 준비되지 않았습니다. 그동안 칠판은 `연결 코드 보기 (예비)`의 연결 코드로 연결해 주세요.', ui.ButtonSet.OK);
      return;
    }
    // 웹앱 주소를 먼저 알아 둔다: 저장한 주소·getUrl() 중 이 코드로 답하는 것(?page=listcheck 점검), 없으면 관리자에게 받아 점검한다.
    // 점검을 통과하지 못하면(없어진 배포·옛 코드·액세스 제한) 안내하고 멈춘다. 그다음 빠진 준비를 정한다.
    const url = webAppUrlForMenu_(ui);
    if (url === null) return;
    const plan = directoryPlanReady_(ui);
    if (plan === null) return;
    const school = directoryChooseSchool_(ui);
    if (school === null) return;
    if (ui.alert('학교 등록 3/3: 확인', directoryLink_.registerConfirmText(school), ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    const done = directoryRegisterSchool_(school, url, plan);
    if (done.missing) {
      directoryReadyAlert_(ui, done.missing);
      return;
    }
    const key = PropertiesService.getScriptProperties().getProperty(TEACHER_KEY_PROP);
    if (done.pending) {
      // 보류: 교사용 링크 창 위쪽 한 줄로 묻히지 않게 따로 띄운다(2026-12-31 현장)
      directoryAlert_(ui, done.teacherKeyMade ? { title: done.notice.title, message: done.notice.message + '\n\n' + DIRECTORY_TEACHER_LINK_NOTE_MENU } : done.notice);
      return;
    }
    if (done.ok && teacherKey_.isTeacherKeyShape(key)) {
      const next = done.teacherKeyMade ? DIRECTORY_TEACHER_LINK_NOTE : '다음 할 일: 아래 교사용 링크를 선생님들께 보내 주세요. 관리자 폰에서도 한 번 열어 두어야 칠판 연결을 승인할 수 있습니다.';
      showTeacherLink_(ui, teacherKey_.buildTeacherLink(url, key), done.notice.title + '. ' + done.notice.message + '\n' + next);
      return;
    }
    directoryAlert_(ui, done.teacherKeyMade ? { title: done.notice.title, message: done.notice.message + '\n\n' + DIRECTORY_TEACHER_LINK_NOTE_MENU } : done.notice);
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
      props.deleteProperty(DIRECTORY_NAME_PROP);
      props.deleteProperty(DIRECTORY_PENDING_PROP);
    }
    directoryAlert_(ui, directoryLink_.directoryNotice('unregister', res));
  } catch (e) {
    ui.alert('학교 등록을 해제하지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}
