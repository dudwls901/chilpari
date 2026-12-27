// U1 서버 코드 업데이트 (이슈 #180, docs/design-server-update.md, 2026-12-27 사용자 결정).
// 시트 메뉴 `칠팔이 > 서버 업데이트`(편집자만)가 창(ServerUpdatePage.html)을 연다. 창은 serverUpdateRun({ action }) 하나로만 서버를 부른다.
//   check  : 지금 버전, 공개된 새 버전과 변경 요약, Apps Script API 상태, 마무리가 남은 업데이트
//   apply  : 관리자가 본 버전(version, manifestSha)과 같을 때만 → 묶음을 다시 받아 확인 → 프로젝트 내용 바꾸기 → 새 버전 → 웹앱 배포 옮기기
//   finish : 내용은 바뀌었지만 배포를 옮기지 못한 업데이트(새 권한 승인 뒤 포함)를 마저 한다
//   probe  : Apps Script API를 쓸 수 있는지만 다시 본다
//
// 규칙
// - 서명 확인은 이 서버가 직접 한다(core/ecdsa-p256.js, 공개키는 ScreenUpdate.js의 SCREEN_PUBLIC_KEY). 창은 결과를 보여 주고 [업데이트]를 누르게 할 뿐이고,
//   창이 보낸 내용으로 코드를 바꾸지 않는다(창이 보내는 것은 관리자가 본 버전 번호와 목록 해시뿐).
// - 공개 페이지에는 주소만 있는 GET을 보낸다. Apps Script API(script.googleapis.com)에는 이 학교의 스크립트 ID와 관리자 토큰(ScriptApp.getOAuthToken)으로만 간다.
//   토큰·주소·오류 원문은 로그에 남기지 않는다.
// - 웹앱 주소는 바뀌지 않는다: 새 배포를 만들지 않고, `?page=listcheck`로 점검한 지금 웹앱 주소의 배포(와 다른 웹앱 배포)를 새 버전으로 옮긴다.
// - 실패해도 칠판·교사용 웹은 멈추지 않게 한다: 배포를 옮기기 전까지 웹앱은 이전 버전으로 돈다. 내용만 바뀐 상태는 Script Properties에 남겨 다음에 마무리한다.
// - Apps Script API 설정을 켜지 않은 학교도 칠팔이는 그대로 동작한다. 이 메뉴만 쓸 수 없고, 켜는 방법을 안내한다.

const SERVER_UPDATE_LAST_PROP = 'SERVER_UPDATE_LAST'; // 마지막으로 끝낸 업데이트 { version, at } (안내용)

// ---- 메뉴 ----
// 업데이트에 필요한 구글 권한. 구글은 권한을 골라서 허용할 수 있게 바뀌어(세분화된 동의),
// 메뉴를 다시 눌러도 빠진 권한을 저절로 묻지 않는다. 그래서 창을 열기 전에 직접 요청한다.
const SERVER_UPDATE_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/script.projects',
  'https://www.googleapis.com/auth/script.deployments',
]);

// 빠진 권한이 있으면 구글 승인 창을 띄우고 이번 실행을 멈춘다(메뉴에서 부를 때만 창이 뜬다).
// try 밖에서 불러야 한다: 잡아 버리면 승인 창이 뜨지 않는다.
function serverUpdateRequireScopes_() {
  if (typeof ScriptApp.requireScopes === 'function') ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, SERVER_UPDATE_SCOPES);
}

function menuServerUpdate() {
  const ui = SpreadsheetApp.getUi();
  serverUpdateRequireScopes_();
  try {
    assertEditor_();
    const tpl = HtmlService.createTemplateFromFile('ServerUpdatePage');
    tpl.installGuide = guideUrls_().install; // 공개 값(설치 안내)
    ui.showModalDialog(tpl.evaluate().setWidth(640).setHeight(600), '칠팔이 서버 업데이트');
  } catch (e) {
    ui.alert('서버 업데이트 창을 열지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// 창이 부르는 함수 하나(편집자만). 응답 { ok: true, ... } 또는 { ok: false, error, message? }
function serverUpdateRun(req) {
  try {
    assertEditor_();
    const action = req && typeof req === 'object' && typeof req.action === 'string' ? req.action : '';
    if (action === 'check') return serverUpdateCheck_();
    if (action === 'probe') return { ok: true, api: serverUpdateApiView_(serverUpdateProbe_()) };
    if (action === 'apply') return serverUpdateLocked_(() => serverUpdateApply_(req));
    if (action === 'finish') return serverUpdateLocked_(() => serverUpdateFinish_());
    return { ok: false, error: 'bad_request' };
  } catch (e) {
    if (e && e.code === 'forbidden') return { ok: false, error: 'forbidden' };
    console.error('serverUpdateRun 실패'); // 예외 문구는 남기지 않는다(주소·토큰이 섞일 수 있다)
    return { ok: false, error: 'server_error' };
  }
}

// 업데이트는 한 번에 하나. 호출·폴링이 쓰는 스크립트 잠금은 잡지 않는다(업데이트 중에도 칠판은 돈다)
function serverUpdateLocked_(fn) {
  const lock = LockService.getDocumentLock();
  if (lock && !lock.tryLock(1000)) return { ok: false, error: 'busy', message: '다른 창에서 업데이트가 진행 중입니다. 잠시 뒤 다시 열어 주세요.' };
  try {
    return fn();
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ---- Apps Script API ----
// path: '' | '/content' | '/versions' | '/deployments…'. 결과 { ok: true, json } 또는 { ok: false, kind, link }
function serverUpdateApi_(method, path, body) {
  const options = { method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body !== undefined) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  let res;
  try {
    res = UrlFetchApp.fetch(serverUpdate_.API_BASE + encodeURIComponent(ScriptApp.getScriptId()) + path, options);
  } catch (e) {
    return { ok: false, kind: 'network', link: '' };
  }
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 200 && code < 300) {
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (e) {
      json = null;
    }
    return { ok: true, json: json || {} };
  }
  const c = serverUpdate_.classifyApiError(code, text);
  return { ok: false, kind: c.kind, link: c.link };
}

// API를 쓸 수 있는지: 프로젝트 정보 읽기(projects.get). 결과를 처음 설정 창 표시용으로 남긴다
function serverUpdateProbe_() {
  const r = serverUpdateApi_('get', '');
  const kind = r.ok ? 'ok' : r.kind;
  try {
    if (['ok', 'user_disabled', 'project_disabled'].indexOf(kind) >= 0) PropertiesService.getScriptProperties().setProperty(serverUpdate_.API_STATE_PROP, kind);
  } catch (e) {
    // 표시용 기록이라 실패해도 된다
  }
  return { kind, link: r.ok ? '' : r.link };
}

function serverUpdateApiView_(p) {
  return { kind: p.kind, link: p.link, text: serverUpdate_.API_GUIDE[p.kind] || serverUpdate_.API_GUIDE.other };
}

// ---- 공개 페이지의 서명된 서버 묶음 ----
// 결과 { ok: true, manifest(parseServerManifest 결과), manifestSha } 또는 { ok: false, reason }
function serverUpdateFetchRelease_() {
  if (!ecdsaP256_.supported() || !screenUpdate_.isPublicKeyText(SCREEN_PUBLIC_KEY)) return { ok: false, reason: 'no_verifier' };
  const url = serverUpdate_.serverManifestUrl(SCREEN_PAGE_URL);
  if (url === null) return { ok: false, reason: 'unreachable' };
  let mRes;
  let sRes;
  try {
    mRes = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true, followRedirects: true });
    if (mRes.getResponseCode() === 404) return { ok: false, reason: 'not_published' };
    if (mRes.getResponseCode() !== 200) return { ok: false, reason: 'unreachable' };
    sRes = UrlFetchApp.fetch(url.replace(/manifest\.json$/, 'manifest.sig'), { method: 'get', muteHttpExceptions: true, followRedirects: true });
    if (sRes.getResponseCode() !== 200) return { ok: false, reason: sRes.getResponseCode() === 404 ? 'signature' : 'unreachable' };
  } catch (e) {
    return { ok: false, reason: 'unreachable' };
  }
  const raw = mRes.getContent();
  if (raw.length > serverUpdate_.MAX_SERVER_MANIFEST_BYTES) return { ok: false, reason: 'format' };
  const digest = serverUpdateDigest_(raw);
  const sig = screenUpdate_.base64ToBytes(String(sRes.getContentText()).trim());
  if (sig === null || sig.length !== 64 || !ecdsaP256_.verifyP256(screenUpdate_.base64ToBytes(SCREEN_PUBLIC_KEY), digest, sig)) return { ok: false, reason: 'signature' };
  const manifest = serverUpdate_.parseServerManifest(mRes.getContentText('UTF-8'), version_.SERVER_VERSION);
  if (!manifest.ok) return { ok: false, reason: 'format' };
  return { ok: true, manifest, manifestSha: screenUpdate_.bytesToBase64(digest) };
}

// 바이트(구글의 부호 있는 바이트) → SHA-256 0~255 배열
function serverUpdateDigest_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map((b) => b & 255);
}

// 목록이 가리키는 files.json을 받아 해시·크기·모양을 확인한다. 결과 { ok: true, files, scopes } 또는 { ok: false, reason }
function serverUpdateFetchFiles_(manifest) {
  const url = serverUpdate_.serverFileUrl(SCREEN_PAGE_URL, manifest.file.name);
  let res;
  try {
    res = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true, followRedirects: true });
  } catch (e) {
    return { ok: false, reason: 'unreachable' };
  }
  if (res.getResponseCode() !== 200) return { ok: false, reason: 'unreachable' };
  const raw = res.getContent();
  if (raw.length !== manifest.file.size || screenUpdate_.bytesToBase64(serverUpdateDigest_(raw)) !== manifest.file.sha256) return { ok: false, reason: 'hash' };
  const parsed = serverUpdate_.parseServerFiles(res.getContentText('UTF-8'), manifest.version);
  return parsed.ok ? parsed : { ok: false, reason: 'format' };
}

// ---- check ----
function serverUpdateCheck_() {
  const props = PropertiesService.getScriptProperties();
  const out = { ok: true, current: version_.SERVER_VERSION, settingsUrl: serverUpdate_.USER_SETTINGS_URL };
  const pending = serverUpdate_.parsePending(props.getProperty(serverUpdate_.PENDING_PROP));
  if (pending !== null) {
    out.state = 'pending';
    out.pending = { version: pending.version, needsAuth: pending.needsAuth };
    return out;
  }
  out.api = serverUpdateApiView_(serverUpdateProbe_());
  const rel = serverUpdateFetchRelease_();
  if (!rel.ok) {
    out.state = 'problem';
    out.message = serverUpdate_.releaseProblemText(rel.reason);
    return out;
  }
  out.state = rel.manifest.newer ? 'newer' : 'latest';
  out.latest = rel.manifest.version;
  out.changes = rel.manifest.changes;
  out.manifestSha = rel.manifestSha;
  return out;
}

// ---- apply ----
function serverUpdateApply_(req) {
  const props = PropertiesService.getScriptProperties();
  if (serverUpdate_.parsePending(props.getProperty(serverUpdate_.PENDING_PROP)) !== null) return { ok: false, error: 'pending', message: '마무리하지 못한 업데이트가 있습니다. 창을 닫고 다시 열어 [마무리하기]를 눌러 주세요.' };
  const rel = serverUpdateFetchRelease_();
  if (!rel.ok) return { ok: false, error: 'release', message: serverUpdate_.releaseProblemText(rel.reason) };
  if (!req || req.version !== rel.manifest.version || req.manifestSha !== rel.manifestSha) return { ok: false, error: 'release', message: serverUpdate_.releaseProblemText('changed') };
  if (!rel.manifest.newer) return { ok: false, error: 'latest', message: '이미 최신 버전입니다.' };
  const bundle = serverUpdateFetchFiles_(rel.manifest);
  if (!bundle.ok) return { ok: false, error: 'release', message: serverUpdate_.releaseProblemText(bundle.reason) };

  // 지금 프로젝트의 설정(appsscript)을 읽어 새 권한이 생기는지 본다. API를 쓸 수 있는지도 여기서 드러난다
  const current = serverUpdateApi_('get', '/content');
  if (!current.ok) return serverUpdateApiFail_(current);
  const currentFiles = Array.isArray(current.json.files) ? current.json.files : [];
  const currentManifest = currentFiles.find((f) => f && f.name === 'appsscript');
  const added = serverUpdate_.scopesAdded(currentManifest ? currentManifest.source : '', bundle.scopes);

  const scriptId = ScriptApp.getScriptId();
  const put = serverUpdateApi_('put', '/content', { scriptId, files: bundle.files });
  if (!put.ok) return serverUpdateApiFail_(put); // 아무것도 바뀌지 않았다
  const version = rel.manifest.version;
  props.setProperty(serverUpdate_.PENDING_PROP, serverUpdate_.makePending(version, null, added.length > 0, Date.now()));
  const made = serverUpdateApi_('post', '/versions', { description: '칠팔이 ' + version });
  if (!made.ok || !Number.isInteger(made.json.versionNumber)) return serverUpdatePartial_(made.ok ? 'other' : made.kind);
  const pending = { version, versionNumber: made.json.versionNumber, needsAuth: added.length > 0, at: Date.now() };
  props.setProperty(serverUpdate_.PENDING_PROP, serverUpdate_.makePending(pending.version, pending.versionNumber, pending.needsAuth, pending.at));
  // 새 권한이 생기면 배포를 옮기기 전에 관리자가 승인해야 한다(웹앱은 관리자 권한으로 돈다). 그동안 웹앱은 이전 버전으로 돈다
  if (pending.needsAuth) return { ok: true, needsAuth: true, version };
  return serverUpdateDeploy_(pending);
}

// ---- finish ----
function serverUpdateFinish_() {
  const props = PropertiesService.getScriptProperties();
  const pending = serverUpdate_.parsePending(props.getProperty(serverUpdate_.PENDING_PROP));
  if (pending === null) return { ok: false, error: 'nothing', message: '마무리할 업데이트가 없습니다.' };
  let p = pending;
  if (p.versionNumber === null) {
    const made = serverUpdateApi_('post', '/versions', { description: '칠팔이 ' + p.version });
    if (!made.ok || !Number.isInteger(made.json.versionNumber)) return serverUpdatePartial_(made.ok ? 'other' : made.kind);
    p = { version: p.version, versionNumber: made.json.versionNumber, needsAuth: p.needsAuth, at: p.at };
    props.setProperty(serverUpdate_.PENDING_PROP, serverUpdate_.makePending(p.version, p.versionNumber, p.needsAuth, p.at));
  }
  return serverUpdateDeploy_(p);
}

// 웹앱 배포를 새 버전으로 옮긴다. 주 배포(점검한 웹앱 주소의 배포)가 실패하면 마무리 남음으로 둔다
function serverUpdateDeploy_(pending) {
  const props = PropertiesService.getScriptProperties();
  const auto = webAppUrlAuto_();
  const primaryId = auto.url ? serverUpdate_.deploymentIdFromUrl(auto.url) : null;
  const list = serverUpdateApi_('get', '/deployments?pageSize=50');
  if (!list.ok) return serverUpdatePartial_(list.kind);
  const plan = serverUpdate_.planDeployments(list.json, primaryId);
  if (!plan.ok) return serverUpdatePartial_('deployments_' + plan.reason);
  const body = serverUpdate_.deploymentUpdateBody(ScriptApp.getScriptId(), pending.versionNumber, pending.version);
  let othersFailed = 0;
  for (const id of plan.targets) {
    const r = serverUpdateApi_('put', '/deployments/' + encodeURIComponent(id), body);
    if (r.ok) continue;
    if (id === plan.primary) return serverUpdatePartial_(r.kind);
    othersFailed++;
  }
  props.deleteProperty(serverUpdate_.PENDING_PROP);
  props.setProperty(SERVER_UPDATE_LAST_PROP, JSON.stringify({ version: pending.version, at: Date.now() }));
  return { ok: true, done: true, version: pending.version, others: plan.targets.length - 1, othersFailed };
}

// 내용은 바뀌었지만 배포를 옮기지 못함: 웹앱은 이전 버전으로 돈다. 다시 열면 [마무리하기]
const SERVER_UPDATE_PARTIAL_NOTE =
  '서버 코드는 새 버전으로 바뀌었지만, 칠판·교사용 화면이 쓰는 웹앱은 아직 이전 버전입니다(칠판은 그대로 동작합니다). ' +
  '창을 닫고 칠팔이 > 서버 업데이트를 다시 누르면 [마무리하기]가 나옵니다. 계속 안 되면 확장 프로그램 > Apps Script > 배포 > 배포 관리 > 연필 > 버전: 가장 큰 번호 > 배포를 누르면 됩니다(웹앱 주소는 그대로입니다).';

const SERVER_UPDATE_DEPLOY_NOTES = Object.freeze({
  deployments_none: '웹앱 배포를 찾지 못했습니다.',
  deployments_ambiguous: '웹앱 배포가 여럿인데 이 시트가 지금 웹앱 주소를 모릅니다. 칠팔이 > 교사용 링크 복사를 한 번 눌러 주소를 확인한 뒤 다시 해 주세요.',
  deployments_primary_missing: '이 시트가 알고 있는 웹앱 주소의 배포를 찾지 못했습니다. 칠팔이 > 교사용 링크 복사를 한 번 눌러 주소를 다시 확인해 주세요.',
  deployments_list_bad: '배포 목록을 읽지 못했습니다.',
});

function serverUpdatePartial_(kind) {
  const why = SERVER_UPDATE_DEPLOY_NOTES[kind] || serverUpdate_.API_GUIDE[kind] || serverUpdate_.API_GUIDE.other;
  return { ok: false, error: 'partial', message: why + '\n\n' + SERVER_UPDATE_PARTIAL_NOTE };
}

// 아무것도 바꾸기 전의 API 실패
function serverUpdateApiFail_(r) {
  return { ok: false, error: 'api', api: serverUpdateApiView_({ kind: r.kind, link: r.link }), message: serverUpdate_.API_GUIDE[r.kind] || serverUpdate_.API_GUIDE.other };
}

// onOpen(단순 트리거)용: 마무리가 남은 업데이트가 있으면 알린다. 외부 요청 없이 Script Properties만 본다. 알렸으면 true
function serverUpdateNoticeOnOpen_() {
  try {
    const pending = serverUpdate_.parsePending(PropertiesService.getScriptProperties().getProperty(serverUpdate_.PENDING_PROP));
    if (pending === null) return false;
    SpreadsheetApp.getActiveSpreadsheet().toast(`서버 업데이트 ${pending.version}의 마무리가 남았습니다. 칠팔이 > 서버 업데이트를 눌러 주세요.`, '칠팔이 업데이트', 20);
    return true;
  } catch (e) {
    return false;
  }
}
