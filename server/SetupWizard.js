// U1 `처음 설정` (이슈 #187, docs/design-admin-setup.md 2-1·2-2). 학교 관리자가 처음 설치할 때 메뉴 하나로 남은 일을 차례로 한다.
//   - 메뉴 `칠팔이 > 처음 설정`(menuSetup)이 창(SetupPage.html)을 연다. 창은 체크리스트와 다음 할 일 단추 하나를 보이고,
//     setupRun({ action, ... }) 하나로만 서버를 부른다. 단계가 끝날 때마다 상태를 다시 읽는다.
//   - 자동 초기화: ensureSetup_()이 시트(학생·호출)와 정리 작업 트리거를 멱등하게 준비한다. 시트·트리거가 필요한 메뉴가 맨 먼저 부른다.
//   - onOpen(단순 트리거)은 트리거를 만들거나 창을 열거나 외부 요청을 할 수 없다. 시트 머리글과 Script Properties만 보고
//     덜 됐으면 오른쪽 아래 알림만 띄운다(setupNoticeOnOpen_).
//
// 규칙
// - menuSetup·setupRun은 전역 함수라 교사용 웹 화면에서도 불릴 수 있다. 맨 먼저 편집자인지 검사한다(assertEditor_). bellSave·rosterPreview와 같은 창 진입점이고,
//   화면용 공개 함수 13개는 그대로다.
// - 창에는 고정 문구·참거짓·개수·학교 이름(공개 값)만 돌려준다. 교사용 링크는 `link` 단계에서만 돌려준다(편집자만, `교사용 링크 복사`와 같은 권한).
//   웹앱 주소·키·토큰은 상태 응답에 넣지 않는다. 예외 문구는 창에 내보내지 않는다.
// - 창 안에서 ui.alert·ui.prompt를 쓰지 않는다(창 위에 창이 뜨지 않게). 명단 등록·교시 시간 창은 이 창을 바꿔 연다(한 번에 창 하나).

// ---- 자동 초기화 ----
// 시트: 없으면 만들고, 머리글이 빈 시트는 채운다. 머리글이 다른 시트는 건드리지 않는다(applyPlan_, Setup.js).
// 정리 작업 트리거: 있으면 그대로, 겹쳐 있으면 하나만(ensureCleanupTrigger_, Cleanup.js).
// 결과 { plan, sheets: 'ok'|'mismatch', trigger: 'created'|'exists'|'failed' }
function ensureSetup_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const plan = schema_.planInit(readHeaders_(ss));
  if (plan.some((p) => p.action === 'create' || p.action === 'header')) {
    applyPlan_(ss, plan);
    clearPairClassesCache_();
  }
  let trigger;
  try {
    trigger = ensureCleanupTrigger_().created ? 'created' : 'exists';
  } catch (e) {
    console.error('정리 작업 켜기 실패'); // 승인 전일 수 있다. 다음 메뉴에서 다시 한다
    trigger = 'failed';
  }
  return { plan, sheets: plan.some((p) => p.action === 'mismatch') ? 'mismatch' : 'ok', trigger };
}

// 메뉴가 맨 먼저 부른다. 어떤 실패도 메뉴를 막지 않는다(그 메뉴가 원래 하던 검사를 그대로 한다).
function ensureSetupQuietly_() {
  try {
    return ensureSetup_();
  } catch (e) {
    return null;
  }
}

// ---- 상태 ----
function setupSheetsFacts_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const plan = schema_.planInit(readHeaders_(ss));
  const mismatch = plan.filter((p) => p.action === 'mismatch').map((p) => p.sheet);
  return { sheets: mismatch.length > 0 ? 'mismatch' : plan.every((p) => p.action === 'ok') ? 'ok' : 'missing', mismatchSheets: mismatch };
}

function setupRosterCounts_() {
  const sheet = rosterSheet_();
  if (sheet === null) return { classes: 0, students: 0 };
  const rows = readRows_(sheet, schema_.STUDENT_COLUMNS.length);
  const classes = new Set();
  let students = 0;
  for (const r of rows) {
    if (String(r[3] ?? '').trim() === '') continue;
    students++;
    classes.add(String(r[0]).trim() + '-' + String(r[1]).trim());
  }
  return { classes: classes.size, students };
}

function setupTriggerOn_() {
  try {
    return ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === CLEANUP_HANDLER);
  } catch (e) {
    return false;
  }
}

// 웹앱: 저장한 주소가 있으면 믿는다(외부 요청 없음). 없으면 스크립트가 아는 주소를 한 번 점검한다(webAppUrlAuto_, TeacherKey.js).
// 등록·링크 단계는 쓰기 전에 다시 점검한다.
function setupWebAppState_() {
  const saved = PropertiesService.getScriptProperties().getProperty(WEB_APP_URL_PROP);
  if (teacherKey_.isWebAppUrl(saved)) return 'ok';
  const auto = webAppUrlAuto_();
  if (auto.url) return 'ok';
  return auto.known && (auto.check === 'old' || auto.check === 'unreachable') ? auto.check : 'none';
}

function setupFacts_() {
  const props = PropertiesService.getScriptProperties();
  return {
    ...setupSheetsFacts_(),
    trigger: setupTriggerOn_(),
    webapp: setupWebAppState_(),
    ...setupRosterCounts_(),
    directoryReady: directoryReady_(),
    registered: directoryLink_.isSchoolCode(props.getProperty(DIRECTORY_CODE_PROP)),
    directoryPending: props.getProperty(DIRECTORY_PENDING_PROP) === '1',
    schoolName: String(props.getProperty(DIRECTORY_NAME_PROP) || ''),
    neisSchool: neisConfig_() !== null,
    teacherKey: teacherKey_.isTeacherKeyShape(props.getProperty(TEACHER_KEY_PROP)),
    linkShown: props.getProperty(TEACHER_LINK_SHOWN_PROP) === '1',
    bells: bellStored_() !== null,
    neisKey: neisSavedKey_() !== null,
  };
}

function setupStatePayload_() {
  const facts = setupFacts_();
  const steps = adminSetup_.setupSteps(facts);
  // fresh: 아직 아무것도 넣지 않은 시트(명단·학교 등록·교사용 열쇠 없음). 창 첫 화면에 `쓰던 칠팔이 가져오기`를 보인다(docs/design-handover.md 4-8)
  const fresh = facts.students === 0 && !facts.registered && !facts.teacherKey;
  // pending: 학교 등록이 보류 중이면 학교 등록 칸에 크게 보일 안내(그 밖에는 빈 글자)
  const pending = facts.registered && facts.directoryPending ? directoryLink_.PENDING_TITLE + '. ' + directoryLink_.pendingMessage(facts.schoolName) : '';
  return { steps, extras: adminSetup_.setupExtras(facts), next: adminSetup_.nextStep(steps), webapp: facts.webapp, deploySteps: adminSetup_.WEBAPP_DEPLOY_STEPS, directoryReady: facts.directoryReady, neisSchool: facts.neisSchool, fresh, pending };
}

// ---- 메뉴 `처음 설정` ----
function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    ensureSetupQuietly_();
    const tpl = HtmlService.createTemplateFromFile('SetupPage');
    tpl.installGuide = guideUrls_().install; // 창 맨 위 `그림으로 된 설치 안내 보기` 링크(공개 값)
    const page = tpl.evaluate().setWidth(720).setHeight(640);
    ui.showModalDialog(page, '칠팔이 처음 설정');
  } catch (e) {
    ui.alert('처음 설정 창을 열지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// ---- 메뉴 `도움말 (설치 안내)` ----
// 그림으로 된 설치 안내·교사 안내(개발자 공개 페이지의 정적 안내, guideUrls_ in ScreenUpdate.js)로 가는 링크만 보이는 작은 창.
// 창은 서버 함수를 부르지 않고, 링크는 새 탭으로 열며 referrer를 보내지 않는다. 학교 정보는 아무것도 넘기지 않는다.
function menuHelp() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const tpl = HtmlService.createTemplateFromFile('HelpPage');
    const urls = guideUrls_();
    tpl.installGuide = urls.install;
    tpl.teacherGuide = urls.teacher;
    tpl.contactPage = urls.contact; // 문의·소식 페이지(공개 값, 2026-12-30)
    ui.showModalDialog(tpl.evaluate().setWidth(460).setHeight(380), '칠팔이 도움말');
  } catch (e) {
    ui.alert('도움말을 열지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// 창이 부르는 함수 하나. req = { action, ... }. 응답 { ok: true, ...결과, state } 또는 { ok: false, error, message?, state? }
//   state: 다시 읽은 체크리스트(setupStatePayload_)
//   action
//     state                     상태만 (창을 열 때 시트·정리 작업을 조용히 준비한다)
//     init                      시트·정리 작업 준비
//     webapp { url }            붙여 넣은 웹앱 주소를 점검해 저장
//     roster                    명단 등록 창으로 바꿔 연다
//     bells                     교시 시간 창으로 바꿔 연다
//     search { q }              학교 찾기. q가 비면 저장된 NEIS 학교를 제안한다
//     register { code, confirmToken }  학교 등록(빠진 교사용 열쇠·칠판 토큰도 만든다)
//     link { confirm }          교사용 링크 (열쇠가 없으면 confirm 뒤 만든다)
//     handover                  데이터 이전 창을 가져오기 화면(이전 코드 또는 백업 파일)으로 바꿔 연다(쓰던 칠팔이 가져오기)
function setupRun(req) {
  try {
    assertEditor_();
    const action = req && typeof req === 'object' && typeof req.action === 'string' ? req.action : '';
    if (action === 'state') {
      ensureSetupQuietly_();
      return { ok: true, state: setupStatePayload_() };
    }
    if (['init', 'webapp', 'roster', 'bells', 'search', 'register', 'link', 'handover'].indexOf(action) < 0) return { ok: false, error: 'bad_request' };
    if (action !== 'init') ensureSetupQuietly_(); // 어느 단계에서 시작해도 시트·정리 작업은 준비돼 있다(멱등)
    if (action === 'init') {
      const r = ensureSetup_();
      return { ok: r.sheets === 'ok' && r.trigger !== 'failed', error: r.sheets !== 'ok' ? 'mismatch' : r.trigger === 'failed' ? 'trigger' : undefined, state: setupStatePayload_() };
    }
    if (action === 'webapp') {
      const saved = webAppUrlSavePasted_(req.url);
      return saved.ok ? { ok: true, state: setupStatePayload_() } : { ok: false, error: saved.error, state: setupStatePayload_() };
    }
    if (action === 'roster') {
      if (rosterSheet_() === null) return { ok: false, error: 'mismatch', state: setupStatePayload_() };
      SpreadsheetApp.getUi().showModalDialog(HtmlService.createTemplateFromFile('RosterDialogPage').evaluate().setWidth(760).setHeight(720), '명단 등록');
      return { ok: true };
    }
    if (action === 'bells') {
      menuBellSchedule();
      return { ok: true };
    }
    if (action === 'handover') {
      handoverOpen_('restore'); // 쓰던 칠팔이 가져오기: 데이터 이전 창을 가져오기 화면(이전 코드·백업 파일)으로 바꿔 연다(server/Handover.js)
      return { ok: true };
    }
    if (action === 'search') return setupSearch_(req.q);
    if (action === 'register') return setupRegister_(req);
    if (action === 'link') return setupLink_(req);
    return { ok: false, error: 'bad_request' };
  } catch (e) {
    if (e && e.code === 'forbidden') return { ok: false, error: 'forbidden' };
    console.error('setupRun 실패'); // 예외 문구는 남기지 않는다(요청 주소에 키가 있을 수 있다)
    return { ok: false, error: 'server_error' };
  }
}

// 창에 보낼 후보 모양: 학교 코드·이름·교육청 이름·학교급·주소 앞부분(모두 공개 값)
const setupCandidate_ = (s) => ({ code: s.school, name: s.name, region: s.officeName || '', kind: s.kind || '', address: s.address || '' });

function setupSearch_(q) {
  const text = typeof q === 'string' ? q : '';
  if (text.trim() === '') {
    // 저장된 NEIS 학교(예전에 `NEIS 급식·일정 설정`으로 고른 학교)가 있으면 그 학교를 먼저 제안한다
    const cfg = neisConfig_();
    const s = cfg !== null ? neisSchoolByCode_(cfg.school) : null;
    return { ok: true, status: s ? 'ok' : 'empty', schools: s ? [setupCandidate_(s)] : [], suggested: Boolean(s) };
  }
  const name = neis_.normalizeSchoolQuery(text);
  if (name === '') return { ok: true, status: 'empty_query', schools: [], notice: neis_.SCHOOL_SEARCH_NOTICE.empty_query };
  const found = neisFindSchools_(name);
  if (found.status !== 'ok') return { ok: true, status: found.status, schools: [], notice: neis_.SCHOOL_SEARCH_NOTICE[found.status] || neis_.SCHOOL_SEARCH_NOTICE.error };
  return { ok: true, status: 'ok', schools: found.schools.map(setupCandidate_) };
}

function setupRegister_(req) {
  if (!directoryReady_()) return { ok: false, error: 'directory_not_ready', state: setupStatePayload_() };
  const code = req && typeof req.code === 'string' ? req.code : '';
  if (!directoryLink_.isSchoolCode(code)) return { ok: false, error: 'bad_request' };
  const auto = webAppUrlAuto_();
  if (!auto.url) return { ok: false, error: 'webapp', state: setupStatePayload_() };
  const plan = directoryReadyPlan_();
  if (plan.rest.length > 0) return { ok: false, error: 'not_ready', message: plan.rest.map((m) => DIRECTORY_READY_NOTES[m] || '').join('\n'), state: setupStatePayload_() };
  if (plan.tokenNeedsConfirm && req.confirmToken !== true) return { ok: false, error: 'confirm_token', message: '칠판 토큰을 QR 연결용으로 새로 만듭니다. ' + BOARD_TOKEN_RECONNECT_NOTE };
  // 창이 보낸 이름은 믿지 않는다: 학교 코드로 NEIS 공식 정보를 다시 읽는다(교육청 코드도 여기서). 못 읽으면 코드만으로 등록한다(목록 서비스가 NEIS로 확인한다)
  const official = neisSchoolByCode_(code);
  const school = official ? directorySchoolOf_(official) : { code, name: '', region: '', kind: '', office: null };
  const done = directoryRegisterSchool_(school, auto.url, plan);
  if (done.missing) return { ok: false, error: 'not_ready', message: done.missing.map((m) => DIRECTORY_READY_NOTES[m] || '').join('\n'), state: setupStatePayload_() };
  return { ok: done.ok, pending: done.pending === true, error: done.ok ? undefined : 'register', notice: done.notice, state: setupStatePayload_() };
}

function setupLink_(req) {
  const auto = webAppUrlAuto_();
  if (!auto.url) return { ok: false, error: 'webapp', state: setupStatePayload_() };
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(TEACHER_KEY_PROP);
  let note = '';
  if (!teacherKey_.isTeacherKeyShape(key)) {
    if (req.confirm !== true) return { ok: false, error: 'confirm_key', message: '이제부터 교사 화면은 교사용 링크로만 열립니다. 지금까지 쓰던 교사용 주소(열쇠 없는 주소)가 있었다면 더 이상 열리지 않으니, 새 링크를 선생님들께 보내 주세요.' };
    key = newTeacherKey_();
    props.setProperty(TEACHER_KEY_PROP, key);
    note = '새 교사용 링크를 만들었습니다.';
  }
  markTeacherLinkShown_();
  return { ok: true, link: teacherKey_.buildTeacherLink(auto.url, key), note, state: setupStatePayload_() };
}

// ---- onOpen(단순 트리거)용 알림 ----
// 시트 머리글과 Script Properties만 읽는다(트리거 목록·외부 요청은 단순 트리거에서 못 쓴다). 덜 됐으면 처음 설정 안내를, 아니면 새 버전 알림을 띄운다(알림은 한 번에 하나).
function setupNoticeOnOpen_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const facts = {
      sheets: setupSheetsFacts_().sheets,
      registered: directoryLink_.isSchoolCode(props.getProperty(DIRECTORY_CODE_PROP)),
      teacherKey: teacherKey_.isTeacherKeyShape(props.getProperty(TEACHER_KEY_PROP)),
      directoryPending: props.getProperty(DIRECTORY_PENDING_PROP) === '1',
    };
    if (adminSetup_.needsSetupNotice(facts)) {
      SpreadsheetApp.getActiveSpreadsheet().toast(adminSetup_.SETUP_NOTICE.message, adminSetup_.SETUP_NOTICE.title, 20);
      return true;
    }
    if (adminSetup_.needsPendingNotice(facts)) {
      // 학교 등록이 보류 중: 칠판이 예전 서버로 간다(2026-12-31 현장)
      SpreadsheetApp.getActiveSpreadsheet().toast(directoryLink_.PENDING_OPEN_NOTICE.message, directoryLink_.PENDING_OPEN_NOTICE.title, 30);
      return true;
    }
  } catch (e) {
    // 안내는 덤이다. 메뉴는 이미 만들었다
  }
  return false;
}
