// U1 데이터 이전 (docs/design-handover.md). 10장 1단계(① 담당자 바꾸기), 2·3단계(이전 묶음과 백업 파일), 4단계(② 다른 계정으로 옮기기)가 된다.
//   - 메뉴 `칠팔이 > 데이터 이전`(menuHandover)이 창(HandoverPage.html)을 연다. 창은 세 가지(담당자 바꾸기, 다른 계정으로 옮기기, 백업 파일)를 보인다.
//   - ② 다른 계정으로 옮기기의 이전 코드·서버 사이 가져오기·옮김 상태는 server/HandoverMove.js.
//   - ① 담당자 바꾸기(설계 3장): 시트 주인이 바뀌어도 웹앱은 마지막으로 배포한 사람으로, 정리 작업 트리거는 만든 사람으로 돈다.
//     창을 여는 것만으로 새 주인의 트리거가 생기고(ensureSetupQuietly_), 웹앱은 공개 업데이트 페이지의 m=owner 모드로 새 주인이 같은 배포를 새 버전으로 옮긴다.
//     누구 계정으로 도는지는 자기 웹앱의 ?page=listcheck&o=1(RUN_AS_PROBE)로 확인한다.
//   - 창은 handoverRun({ action, ... }) 하나로만 서버를 부른다(편집자만). 화면용 공개 함수 13개는 그대로다(설계 8장).
//   - `처음 설정` 창의 `쓰던 칠팔이 가져오기`도 이 창을 가져오기 화면으로 연다(setupRun의 'handover'). 창이 이전 코드와 백업 파일 중 고르게 한다(설계 4-8).
//
// 규칙 (절대 규칙 2)
// - 백업 파일의 암호화·풀기는 창(브라우저) 안에서만 한다(core/backup-crypto.js). 비밀번호는 서버로 오지 않고, 서버 로그·시트에도 남지 않는다.
// - `backup`은 평문 묶음(명단·열쇠·토큰)을 이 창에만 돌려준다(편집자만, `교사용 링크 복사`·`연결 코드 보기`와 같은 급). 다른 곳으로 보내지 않는다.
// - `restore`는 창이 푼 묶음을 다시 검사하고(core/handover-bundle.js), 덮어쓸 것이 있으면 한 번 더 묻는다. 잠금 안에서 쓰고, 실패하면 쓰기 전으로 되돌린다.
// - 예외 문구·묶음 내용은 로그에 남기지 않는다.
// - 계정은 이메일이 아니라 해시(core/handover.js runAsDigestInput → SHA-256)로만 비교하고, 해시는 이 학교의 Script Properties(RUN_AS_HASH, RUN_AS_PROBE)에만 둔다.
//   창·웹앱 응답·로그·업데이트 페이지 어디에도 이메일이나 해시를 내보내지 않는다. 업데이트 페이지로 가는 것은 스크립트 ID·배포 ID·버전뿐이다(조각).

const LAST_BACKUP_AT_PROP = 'LAST_BACKUP_AT'; // 마지막으로 백업 파일을 받은 때(ms 글자). 알림용(설계 6-4)
const BACKUP_REMIND_AT_PROP = 'BACKUP_REMIND_AT'; // 마지막으로 백업 알림을 띄운 때(ms 글자). 한 달에 한 번만
const SEQ_FLOOR_PROP = 'SEQ_FLOOR'; // 가져온 서버의 순번 바닥: 새 호출 순번은 이보다 크다(설계 4-2)
const RUN_AS_HASH_PROP = 'RUN_AS_HASH'; // 웹앱이 실행되는 계정의 해시(마지막으로 안 값). 시트를 열 때의 알림이 쓴다(설계 3-4)
const RUN_AS_PROBE_PROP = 'RUN_AS_PROBE'; // 메뉴가 적은 확인값과 웹앱의 답(5분). core/handover.js probePending·probeAnswer
const MOVED_TO_PROP = 'MOVED_TO'; // ② 옮김 상태(설계 4-3): { to: 새 주소, at }. server/HandoverMove.js가 done에서 둔다
const RUN_AS_SEEN_CACHE = 'RUN_AS_SEEN';

// ---- 순번 바닥 (Calls.js appendRecord_, Board.js lastSeqOf_) ----
function seqFloor_() {
  try {
    return handoverBundle_.parseSeqFloor(PropertiesService.getScriptProperties().getProperty(SEQ_FLOOR_PROP));
  } catch (e) {
    return 0;
  }
}

// ---- 메뉴 `데이터 이전` ----
function menuHandover() {
  handoverOpen_('home');
}

// mode: 'home'(세 가지 고르기) | 'restore'(쓰던 칠팔이 가져오기: 이전 코드 또는 백업 파일, `처음 설정`에서 연다)
function handoverOpen_(mode) {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    ensureSetupQuietly_(); // 되살리기는 학생 탭이 있어야 한다(server/SetupWizard.js)
    const tpl = HtmlService.createTemplateFromFile('HandoverPage');
    tpl.startMode = mode === 'restore' ? 'restore' : 'home';
    ui.showModalDialog(tpl.evaluate().setWidth(720).setHeight(660), '데이터 이전');
  } catch (e) {
    ui.alert('데이터 이전 창을 열지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// 창이 부르는 함수 하나. req = { action, ... }. 응답 { ok: true, ... } 또는 { ok: false, error, message? }
//   state                    마지막 백업, 학교 이름, 명단 수, 웹앱 상태
//   backup                   묶음(평문)을 창에 돌려준다. 창이 암호화해 내려받는다
//   backupDone               창이 파일을 만든 뒤 부른다: LAST_BACKUP_AT
//   webapp { url }           붙여 넣은 웹앱 주소를 점검해 저장(처음 설정과 같다)
//   restore { bundle, confirm }  창이 푼 묶음을 이 시트에 쓴다
//   reregister               가져온 학교 등록으로 공개 학교 목록의 주소를 이 서버로 바꾼다(같은 등록 비밀)
//   link                     새 교사용 링크
//   owner                    ① 담당자 바꾸기 상황: 트리거를 이 사람 것으로 준비하고, 웹앱 실행 계정을 확인한다. 업데이트 페이지 링크(m=owner)
//   moveCode                 ② 옛 서버: 이전 코드를 새로 낸다(이전 코드는 무효). 코드는 이 응답에만
//   moveCancel               ② 옛 서버: 옮김 상태를 지운다(7일 안)
//   movePeek { code }        ② 새 서버: 이전 코드로 옛 서버의 학교 이름·숫자를 본다
//   moveTake { code, confirm }  ② 새 서버: 옛 서버에서 가져와 이 시트에 쓰고 옛 서버에 끝났다고 알린다
//   moveDone { code }        ② 새 서버: 끝났다는 알림만 다시
function handoverRun(req) {
  try {
    assertEditor_();
    const action = req && typeof req === 'object' && typeof req.action === 'string' ? req.action : '';
    if (action === 'state') return { ok: true, state: handoverState_() };
    if (action === 'backup') return handoverBackup_();
    if (action === 'backupDone') {
      PropertiesService.getScriptProperties().setProperty(LAST_BACKUP_AT_PROP, String(Date.now()));
      return { ok: true, state: handoverState_() };
    }
    if (action === 'webapp') {
      const saved = webAppUrlSavePasted_(req.url);
      return saved.ok ? { ok: true, state: handoverState_() } : { ok: false, error: saved.error, state: handoverState_() };
    }
    if (action === 'restore') return handoverRestore_(req.bundle, req.confirm === true);
    if (action === 'reregister') return handoverReregister_();
    if (action === 'link') return setupLink_({});
    if (action === 'owner') return { ok: true, owner: handoverOwnerCheck_() };
    if (action === 'moveCode') return handoverMoveCode_();
    if (action === 'moveCancel') return handoverMoveCancel_();
    if (action === 'movePeek') return handoverMovePeek_(req.code);
    if (action === 'moveTake') return handoverMoveTake_(req.code, req.confirm === true);
    if (action === 'moveDone') return handoverMoveDone_(req.code);
    return { ok: false, error: 'bad_request' };
  } catch (e) {
    if (e && e.code === 'forbidden') return { ok: false, error: 'forbidden' };
    console.error('handoverRun 실패'); // 예외 문구·묶음은 남기지 않는다
    return { ok: false, error: 'server_error' };
  }
}

// 창에 보일 상태: 고정 값과 숫자·학교 이름(공개 값), ②의 옮겨 간 새 주소뿐. 열쇠·토큰·이전 코드 없음
function handoverState_() {
  const props = PropertiesService.getScriptProperties();
  const counts = setupRosterCounts_();
  return {
    school: String(props.getProperty(DIRECTORY_NAME_PROP) || ''),
    lastBackup: handoverBundle_.lastBackupLabel(props.getProperty(LAST_BACKUP_AT_PROP), Date.now()),
    students: counts.students,
    classes: counts.classes,
    webapp: setupWebAppState_(),
    deploySteps: adminSetup_.WEBAPP_DEPLOY_STEPS,
    directoryReady: directoryReady_(),
    move: handoverMoveState_(), // ② 이전 코드·옮김 상태(server/HandoverMove.js). 새 주소는 이 학교 서버의 것이라 관리자에게 보여도 된다
  };
}

// Script Properties 전체 { 키: 값 }
function handoverReadProps_() {
  const props = PropertiesService.getScriptProperties();
  const out = {};
  for (const k of props.getKeys()) {
    const v = props.getProperty(k);
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

// 호출 탭의 마지막 순번(시트·캐시·바닥 중 큰 값)
function handoverLastSeq_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
  const fromSheet = sheet === null ? 0 : lastSeqOf_(sheet) || 0;
  return Math.max(fromSheet, cachedLastSeq_(), seqFloor_());
}

function handoverBackup_() {
  const sheet = rosterSheet_();
  if (sheet === null) return { ok: false, error: 'mismatch' };
  const bundle = handoverBundle_.buildBundle({
    kind: 'backup',
    props: handoverReadProps_(),
    studentRows: readRows_(sheet, schema_.STUDENT_COLUMNS.length),
    lastSeq: handoverLastSeq_(),
    now: nowIso_(),
    serverVersion: version_.SERVER_VERSION,
  });
  const checked = handoverBundle_.validateBundle(bundle); // 만든 것도 되살릴 수 있는 모양인지 본다
  if (!checked.ok) return { ok: false, error: 'bundle_' + checked.error };
  return { ok: true, bundle: checked.bundle };
}

// 되살리기. 덮어쓸 것이 있으면 confirm 없이는 쓰지 않는다
function handoverRestore_(raw, confirm) {
  const checked = handoverBundle_.validateBundle(raw);
  if (!checked.ok) return { ok: false, error: 'bundle_' + checked.error, message: handoverBundle_.BUNDLE_ERROR_TEXT[checked.error] };
  const bundle = checked.bundle;
  const sheet = rosterSheet_();
  if (sheet === null) return { ok: false, error: 'mismatch' };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    const columns = schema_.STUDENT_COLUMNS.length;
    const props = PropertiesService.getScriptProperties();
    const before = handoverReadProps_();
    const beforeRows = readRows_(sheet, columns);
    const plan = handoverBundle_.planRestore(bundle, { props: before, students: setupRosterCounts_().students }, Date.now());
    if (plan.needsConfirm && !confirm) return { ok: false, error: 'confirm_overwrite', message: handoverBundle_.overwriteConfirmText(plan) };
    try {
      handoverWriteStudents_(sheet, plan.studentRows.map((r) => [r[0], r[1], r[2], cell_.toCellText(r[3]), r[4]]), beforeRows.length, columns);
      for (const k of plan.deleteProps) props.deleteProperty(k);
      for (const k of Object.keys(plan.setProps)) props.setProperty(k, plan.setProps[k]);
      props.setProperty(SEQ_FLOOR_PROP, String(plan.seqFloor));
    } catch (e) {
      handoverRollback_(sheet, beforeRows, before, plan, columns);
      console.error('되살리기 쓰기 실패, 되돌림');
      return { ok: false, error: 'write_failed' };
    }
    SpreadsheetApp.flush();
    handoverAfterRestoreCaches_(plan);
    return { ok: true, summary: handoverBundle_.summarizeBundle(bundle), state: handoverState_() };
  } finally {
    lock.releaseLock();
  }
}

// 학생 탭의 데이터 줄을 rows로 바꾼다(남는 옛 줄은 지운다). 잠금 안에서만
function handoverWriteStudents_(sheet, rows, oldCount, columns) {
  if (oldCount > 0) sheet.getRange(2, 1, oldCount, columns).clearContent();
  if (rows.length === 0) return;
  const need = rows.length + 1;
  if (sheet.getMaxRows() < need) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
  const range = sheet.getRange(2, 1, rows.length, columns);
  range.setNumberFormat('@');
  range.setValues(rows);
}

// 쓰기 중 실패: 학생 탭과 바꾼 속성을 쓰기 전으로 되돌린다(되돌리기도 실패하면 로그만)
function handoverRollback_(sheet, beforeRows, before, plan, columns) {
  try {
    const now = readRows_(sheet, columns).length;
    handoverWriteStudents_(sheet, beforeRows.map((r) => [r[0], r[1], r[2], cell_.toCellText(String(r[3] ?? '')), r[4]]), now, columns);
    const props = PropertiesService.getScriptProperties();
    const touched = [...plan.deleteProps, ...Object.keys(plan.setProps), SEQ_FLOOR_PROP];
    for (const k of touched) {
      if (typeof before[k] === 'string') props.setProperty(k, before[k]);
      else props.deleteProperty(k);
    }
  } catch (e) {
    console.error('되살리기 되돌림 실패');
  }
}

// 되살린 뒤 캐시: 학급 단추 목록, 공지 번호, 마지막 순번(칠판이 기억한 커서보다 작은 순번이 오지 않게)
function handoverAfterRestoreCaches_(plan) {
  try {
    clearPairClassesCache_();
    const cache = CacheService.getScriptCache();
    cache.put(NOTICE_REV_KEY, plan.setProps.NOTICE_REV, NOTICE_REV_TTL_SEC);
    if (plan.seqFloor > cachedLastSeq_()) cache.put('LAST_SEQ', String(plan.seqFloor), 21600);
  } catch (e) {
    // 캐시는 곧 Properties·시트 값으로 다시 채워진다
  }
}

// 가져온 학교 등록(같은 학교 코드·등록 비밀)으로 목록의 서버 주소를 이 서버로 바꾼다(설계 4-4, 6-2)
function handoverReregister_() {
  const props = PropertiesService.getScriptProperties();
  const code = props.getProperty(DIRECTORY_CODE_PROP);
  if (!directoryLink_.isSchoolCode(code) || !directoryLink_.isSecret(props.getProperty(DIRECTORY_SECRET_PROP))) return { ok: true, skipped: 'not_registered' };
  if (!directoryReady_()) return { ok: false, error: 'directory_not_ready' };
  const auto = webAppUrlAuto_();
  if (!auto.url) return { ok: false, error: 'webapp', state: handoverState_() };
  const plan = directoryReadyPlan_();
  if (plan.rest.length > 0 || plan.tokenNeedsConfirm) return { ok: false, error: 'not_ready' };
  const office = props.getProperty(NEIS_OFFICE_PROP);
  const school = { code, name: String(props.getProperty(DIRECTORY_NAME_PROP) || ''), region: '', kind: String(props.getProperty(NEIS_KIND_PROP) || ''), office: neis_.isOfficeCode(office) ? office : null };
  const done = directoryRegisterSchool_(school, auto.url, plan);
  if (done.missing) return { ok: false, error: 'not_ready' };
  return { ok: done.ok, error: done.ok ? undefined : 'register', notice: done.notice };
}

// ---- onOpen(단순 트리거)용 백업 알림 (설계 6-4) ----
// 마지막 백업이 180일을 넘었거나 한 번도 없으면 한 달에 한 번. 명단이 없는 시트는 알리지 않는다. 외부 요청 없음
function backupNoticeOnOpen_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const nowMs = Date.now();
    const show = handoverBundle_.needsBackupReminder({
      lastBackupAt: props.getProperty(LAST_BACKUP_AT_PROP),
      remindedAt: props.getProperty(BACKUP_REMIND_AT_PROP),
      students: setupRosterCounts_().students,
      nowMs,
    });
    if (!show) return false;
    SpreadsheetApp.getActiveSpreadsheet().toast(handoverBundle_.BACKUP_REMIND_NOTICE.message, handoverBundle_.BACKUP_REMIND_NOTICE.title, 20);
    props.setProperty(BACKUP_REMIND_AT_PROP, String(nowMs));
    return true;
  } catch (e) {
    return false; // 알림은 덤이다
  }
}

// ---- ① 담당자 바꾸기 (설계 3장, 10장 1단계) ----

// 이메일 → 이 학교 서버 안에서만 쓰는 해시(16진수 64자). 이메일을 모르면 null
function runAsHashOf_(email) {
  const input = handover_.runAsDigestInput(ScriptApp.getScriptId(), email);
  return input === null ? null : sha256Hex_(input);
}

// 웹앱 쪽(배포한 사람으로 실행): ?page=listcheck&n=…&o=1. 메뉴가 적어 둔 확인값(기한 안, 아직 답 없음)과 같을 때만 자기 실행 계정의 해시를 적는다.
// 응답은 바꾸지 않는다(Code.js가 지금처럼 listcheck 한 줄로 답한다). 실패는 조용히 넘긴다
function handoverProbeAnswer_(param) {
  try {
    const n = param && typeof param.n === 'string' ? param.n : '';
    const props = PropertiesService.getScriptProperties();
    const raw = props.getProperty(RUN_AS_PROBE_PROP);
    if (raw === null) return;
    const next = handover_.probeAnswer(raw, n, runAsHashOf_(Session.getEffectiveUser().getEmail()), Date.now());
    if (next !== null) props.setProperty(RUN_AS_PROBE_PROP, next);
  } catch (e) {
    // 확인은 덤이다. 메뉴가 '모름'으로 본다
  }
}

// 웹앱 쪽: 한 시간에 한 번만 자기 실행 계정의 해시를 RUN_AS_HASH에 맞춘다(바뀐 때만 쓴다). 시트를 열 때의 알림(외부 요청 없음)이 이 값을 본다.
// 칠판 폴링·교사 화면이 부른다. 캐시가 있으면 아무것도 하지 않는다
function handoverRunAsSeen_() {
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get(RUN_AS_SEEN_CACHE) !== null) return;
    cache.put(RUN_AS_SEEN_CACHE, '1', handover_.RUN_AS_SEEN_SEC);
    const hash = runAsHashOf_(Session.getEffectiveUser().getEmail());
    if (hash === null) return;
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(RUN_AS_HASH_PROP) !== hash) props.setProperty(RUN_AS_HASH_PROP, hash);
  } catch (e) {
    // 덤이다
  }
}

// 메뉴 쪽: 자기 웹앱에 ?page=listcheck&o=1을 불러 웹앱이 실행되는 계정의 해시를 받는다. 모르면 null
function handoverProbeRunAs_(url) {
  const props = PropertiesService.getScriptProperties();
  const nonce = directoryLink_.makeNonce(Utilities.getUuid());
  props.setProperty(RUN_AS_PROBE_PROP, handover_.probePending(nonce, Date.now()));
  try {
    const res = UrlFetchApp.fetch(url + '?page=listcheck&n=' + nonce + '&o=1', { method: 'get', muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) return null;
    const p = handover_.parseProbe(props.getProperty(RUN_AS_PROBE_PROP), Date.now());
    return p !== null && p.nonce === nonce ? p.hash : null;
  } catch (e) {
    return null; // 주소·응답은 남기지 않는다
  } finally {
    props.deleteProperty(RUN_AS_PROBE_PROP);
  }
}

// 지금 이 사람과 시트 주인. 공유 드라이브 파일은 주인이 없다(ownerKnown: false)
function handoverAccountFacts_() {
  const me = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  let owner = null;
  try {
    const o = SpreadsheetApp.getActiveSpreadsheet().getOwner();
    owner = o ? String(o.getEmail() || '').trim().toLowerCase() : null;
  } catch (e) {
    owner = null;
  }
  return { ownerKnown: owner !== null, isOwner: owner !== null && me !== '' && owner === me, myHash: runAsHashOf_(me) };
}

// 창의 ① 담당자 바꾸기. 결과 { situation, runAs: 'mine'|'other'|'unknown', trigger, webapp, view, pageUrl, manualSteps }
// 이메일·해시·웹앱 주소는 돌려주지 않는다. pageUrl은 업데이트 페이지 + 조각(스크립트 ID·배포 ID·버전·m=owner, 서버 업데이트와 같은 값)
function handoverOwnerCheck_() {
  const setup = ensureSetupQuietly_(); // 3-3: 정리 작업 트리거를 이 사람 것으로(없으면 만든다)
  const props = PropertiesService.getScriptProperties();
  const acct = handoverAccountFacts_();
  const auto = webAppUrlAuto_();
  let runAsHash = null;
  if (auto.url) {
    runAsHash = handoverProbeRunAs_(auto.url);
    if (runAsHash !== null) props.setProperty(RUN_AS_HASH_PROP, runAsHash);
  }
  const situation = handover_.judgeSituation({ ...acct, moved: Boolean(props.getProperty(MOVED_TO_PROP)), runAsHash });
  const runAs = runAsHash === null || acct.myHash === null ? 'unknown' : runAsHash === acct.myHash ? 'mine' : 'other';
  const trigger = setupTriggerOn_();
  const deploymentId = auto.url ? serverUpdate_.deploymentIdFromUrl(auto.url) : null;
  const fragment = serverUpdate_.buildUpdateFragment({ scriptId: ScriptApp.getScriptId(), deploymentIds: deploymentId ? [deploymentId] : [], version: version_.SERVER_VERSION, mode: 'owner' });
  return {
    situation,
    runAs,
    trigger,
    triggerFailed: setup !== null && setup.trigger === 'failed',
    webapp: Boolean(auto.url),
    view: handover_.ownerFinishView({ trigger, runAs, webapp: Boolean(auto.url) }),
    pageUrl: fragment === null ? '' : guideUrls_().update + fragment,
    manualSteps: handover_.OWNER_MANUAL_STEPS,
  };
}

// ---- onOpen(단순 트리거)용 담당자 바뀜 알림 (설계 3-4) ----
// 시트를 연 사람이 시트 주인이고, 마지막으로 안 웹앱 실행 계정(RUN_AS_HASH)이 그 사람이 아니면 알린다. 외부 요청 없음.
// 단순 트리거에서 구글이 이메일을 주지 않으면 알리지 않는다(창에서는 같은 판단을 한다)
function ownerNoticeOnOpen_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const facts = { ...handoverAccountFacts_(), moved: Boolean(props.getProperty(MOVED_TO_PROP)), runAsHash: props.getProperty(RUN_AS_HASH_PROP) };
    if (!handover_.needsOwnerNotice(facts)) return false;
    SpreadsheetApp.getActiveSpreadsheet().toast(handover_.OWNER_NOTICE.message, handover_.OWNER_NOTICE.title, 30);
    return true;
  } catch (e) {
    return false; // 알림은 덤이다
  }
}
