// 서버 업데이트 페이지(개발자 공개 페이지 /update/)의 순서와 규칙 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정).
// 페이지(public-site/update/app.js)는 화면과 구글 로그인만 맡고, 무엇을 어떤 순서로 부를지는 이 파일의 순수 함수가 정한다.
// 네트워크는 밖에서 넣어 준다(fetchBytes, api). 그래서 Node 시험에서 가짜로 바꿀 수 있다.
//
// 순서
//   1. 묶음 확인: 같은 사이트의 server1/manifest.json·manifest.sig를 받아 화면 코드와 같은 공개키로 서명을 확인하고, files.json의 크기·SHA-256을 맞춘다.
//   2. 미리 보기(관리자가 [업데이트]를 누른 뒤, 토큰을 받고): GET projects/{s}/content. 칠팔이 서버인지(필수 파일), 새 권한이 생기는지 본다.
//   3. 바꾸기: PUT content → POST versions → 배포마다 GET deployments/{d}로 설정을 읽어 versionNumber만 바꿔 PUT.
//      새 권한이 생기면 버전까지만 만들고 멈춘다(관리자가 시트에서 승인한 뒤 [웹앱 옮기기]). 웹앱은 그때까지 이전 버전으로 돈다.
//   4. 실패하면 어디까지 했는지(state)를 남겨, 다시 누를 때 끝난 단계는 건너뛴다(내용 바꾸기는 다시 하지 않는다).
//
// 모드 (조각의 m, core/server-update.js parseUpdateFragment)
//   update  서버 업데이트. 묶음이 더 새로울 때만 위 순서를 한다.
//   owner   데이터 이전 ① 담당자 바꾸기(docs/design-handover.md 3-2). 시트의 새 주인이 로그인해 같은 웹앱 배포를 새 버전으로 옮긴다
//           (웹앱은 마지막으로 배포한 사람으로 실행된다, 주소는 그대로). 서버 코드가 이미 최신이거나 묶음을 받지 못하면 내용은 바꾸지 않고
//           새 버전 → 배포만 한다. 더 새 묶음이 있으면 같은 길로 내용까지 바꾼다(새 주인 한 번의 로그인으로 둘 다).
//
// 규칙
// - 구글 API에는 script.googleapis.com의 이 학교 스크립트 경로만 부른다. 토큰은 Authorization 머리말로만 보내고, 쿠키·Referer는 보내지 않는다.
// - 오류 글은 보이지 않는다. 종류(kind)만 꺼내 고정 문구로 바꾼다. 링크는 정해진 한 곳(Apps Script 사용자 설정)뿐이다.
// - 칠팔이 서버가 아닌 프로젝트(필수 파일이 없음)는 바꾸지 않는다. 남이 만든 링크로 관리자의 다른 스크립트를 덮어쓰는 일을 막는다.

import { isPublicKeyText, sha256Base64, verifySignature } from './screen-update.js';
import { MAX_SERVER_FILES_BYTES, MAX_SERVER_MANIFEST_BYTES, SERVER_FILES_NAME, parseServerFiles, parseServerManifest, scopesAdded } from './server-update.js';

export const API_BASE = 'https://script.googleapis.com/v1/projects/';
export const USER_SETTINGS_URL = 'https://script.google.com/home/usersettings';
// 업데이트 페이지가 관리자에게 받는 권한(그때마다, 페이지 메모리에만)
export const UPDATE_SCOPES = Object.freeze(['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments']);
// 덮어써도 되는 프로젝트인지: 지금 내용에 칠팔이 서버 파일이 모두 있어야 한다
export const TARGET_FILES = Object.freeze(['appsscript', 'Code', 'core_generated', 'ServerUpdate']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- 1. 묶음 확인 ----------
// fetchBytes(url) → Promise<Uint8Array>. 실패하면 reject(404면 오류의 status가 404). decode(bytes) → UTF-8 글
// dir: 서버 묶음 폴더 주소('…/server1/'). 결과 { ok: true, version, changes, newer, files, scopes } 또는 { ok: false, reason }
export async function loadServerBundle({ fetchBytes, decode, subtle, publicKey, dir, currentVersion }) {
  if (!subtle) return { ok: false, reason: 'no_crypto' };
  if (!isPublicKeyText(publicKey)) return { ok: false, reason: 'no_key' };
  let manifestBytes;
  let sigBytes;
  try {
    [manifestBytes, sigBytes] = await Promise.all([fetchBytes(dir + 'manifest.json'), fetchBytes(dir + 'manifest.sig')]);
  } catch (e) {
    return { ok: false, reason: e && e.status === 404 ? 'not_published' : 'unreachable' };
  }
  if (manifestBytes.length > MAX_SERVER_MANIFEST_BYTES || sigBytes.length > 200) return { ok: false, reason: 'format' };
  if (!(await verifySignature(subtle, publicKey, manifestBytes, decode(sigBytes)))) return { ok: false, reason: 'signature' };
  const m = parseServerManifest(decode(manifestBytes), currentVersion);
  if (!m.ok) return { ok: false, reason: 'format' };
  let filesBytes;
  try {
    filesBytes = await fetchBytes(dir + SERVER_FILES_NAME);
  } catch (e) {
    return { ok: false, reason: 'unreachable' };
  }
  if (filesBytes.length !== m.file.size || filesBytes.length > MAX_SERVER_FILES_BYTES) return { ok: false, reason: 'hash' };
  if ((await sha256Base64(subtle, filesBytes)) !== m.file.sha256) return { ok: false, reason: 'hash' };
  const parsed = parseServerFiles(decode(filesBytes), m.version);
  if (!parsed.ok) return { ok: false, reason: 'format' };
  return { ok: true, version: m.version, changes: m.changes, newer: m.newer, files: parsed.files, scopes: parsed.scopes };
}

export function bundleProblemText(reason) {
  if (reason === 'unreachable') return '칠팔이 공개 페이지에서 서버 코드를 받지 못했습니다. 잠시 뒤 새로 고쳐 주세요.';
  if (reason === 'not_published') return '아직 공개된 서버 업데이트가 없습니다.';
  if (reason === 'no_crypto') return '이 브라우저는 서명을 확인할 수 없어 업데이트하지 않습니다. 최신 크롬이나 엣지로 열어 주세요.';
  if (reason === 'no_key') return '업데이트 페이지가 아직 준비되지 않았습니다(서명 확인 열쇠 없음).';
  if (reason === 'signature') return '받은 업데이트의 서명이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
  if (reason === 'hash') return '받은 서버 코드가 목록과 맞지 않아 쓰지 않았습니다. 잠시 뒤 새로 고쳐 주세요.';
  return '받은 업데이트의 모양이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
}

// ---------- Apps Script API 부르기 ----------
// fetch: 브라우저 fetch. token: 접근 토큰(페이지 메모리). 결과 함수 api(method, path, body) → Promise<{ ok: true, json } | { ok: false, kind }>
export function makeScriptApi({ fetch, token, scriptId }) {
  return async (method, path, body) => {
    const headers = { Authorization: 'Bearer ' + token };
    const init = { method, headers, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    let text;
    try {
      res = await fetch(API_BASE + encodeURIComponent(scriptId) + path, init);
      text = await res.text();
    } catch (e) {
      return { ok: false, kind: 'network' };
    }
    if (res.status >= 200 && res.status < 300) {
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (e) {
        json = null;
      }
      return { ok: true, json: isPlainObject(json) ? json : {} };
    }
    return { ok: false, kind: classifyApiError(res.status, text) };
  };
}

// 구글 오류 → 종류
//   user_disabled   : 관리자 계정의 Apps Script API 사용자 설정이 꺼짐(한 번 켠다)
//   service_disabled: 업데이트 페이지의 구글 Cloud 프로젝트 쪽 문제(개발자가 고친다)
//   auth            : 토큰이 만료됐거나 권한을 다 주지 않음(다시 로그인)
//   permission      : 이 계정은 이 스크립트를 고칠 수 없음
//   not_found       : 이 계정으로는 이 스크립트가 보이지 않음
//   quota | server | other
export function classifyApiError(code, bodyText) {
  const text = typeof bodyText === 'string' ? bodyText.slice(0, 20000) : '';
  let err = {};
  try {
    const parsed = JSON.parse(text);
    if (isPlainObject(parsed) && isPlainObject(parsed.error)) err = parsed.error;
  } catch (e) {
    err = {};
  }
  const message = typeof err.message === 'string' ? err.message : text;
  const reasons = (Array.isArray(err.details) ? err.details : []).filter(isPlainObject).map((d) => String(d.reason || ''));
  if (/User has not enabled the Apps Script API/i.test(message)) return 'user_disabled';
  if (reasons.indexOf('SERVICE_DISABLED') >= 0 || /has not been used in project|accessNotConfigured/i.test(message)) return 'service_disabled';
  if (code === 401 || reasons.indexOf('ACCESS_TOKEN_SCOPE_INSUFFICIENT') >= 0 || /insufficient authentication scopes/i.test(message)) return 'auth';
  if (code === 403) return 'permission';
  if (code === 404) return 'not_found';
  if (code === 429) return 'quota';
  if (code >= 500 && code <= 599) return 'server';
  return 'other';
}

// 관리자에게 보일 고정 문구
export const API_TEXT = Object.freeze({
  user_disabled: '이 구글 계정의 Apps Script API 설정이 꺼져 있습니다. 아래 [Apps Script 설정 열기]에서 "Google Apps Script API"를 사용으로 바꾼 뒤(한 번만), 몇 분 뒤 다시 눌러 주세요.',
  service_disabled: '업데이트 페이지 쪽 구글 설정에 문제가 있습니다. 학교 쪽에서 고칠 것은 없습니다. 칠팔이 GitHub 이슈로 알려 주세요.',
  auth: '구글 로그인이 끝났거나 권한이 모자랍니다. 다시 눌러 로그인하고, 권한 두 개를 모두 체크해 허용해 주세요.',
  permission: '이 구글 계정은 이 시트의 서버 코드를 바꿀 수 없습니다. 칠팔이 시트를 만든(웹앱을 배포한) 계정으로 다시 로그인해 주세요.',
  not_found: '이 구글 계정으로는 이 시트의 서버 코드가 보이지 않습니다. 칠팔이 시트를 만든 계정으로 다시 로그인하거나, 시트 메뉴에서 이 페이지를 다시 열어 주세요.',
  not_chilpari: '이 링크가 가리키는 스크립트는 칠팔이 학교 서버가 아니어서 바꾸지 않았습니다. 시트 메뉴 칠팔이 > 서버 업데이트에서 다시 열어 주세요.',
  quota: '구글이 요청이 많다고 잠시 막았습니다. 몇 분 뒤 다시 눌러 주세요.',
  server: '구글 서버가 잠시 답하지 않습니다. 몇 분 뒤 다시 눌러 주세요.',
  network: '구글 서버에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  other: '구글이 요청을 거절했습니다. 잠시 뒤 다시 눌러 주세요.',
  deploy_none: '웹앱 배포를 찾지 못했습니다.',
  deploy_ambiguous: '웹앱 배포가 여럿인데 어느 것이 칠판이 쓰는 주소인지 모릅니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤, 칠팔이 > 서버 업데이트로 이 페이지를 다시 열어 주세요.',
  deploy_not_webapp: '시트가 알려 준 배포가 웹앱 배포가 아닙니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤 다시 열어 주세요.',
  deploy_list_bad: '배포 목록을 읽지 못했습니다.',
});
// 담당자 바꾸기 모드에서 바꿔 보일 문구: 로그인할 계정이 "시트를 만든 계정"이 아니라 "시트의 새 주인"이다
export const OWNER_API_TEXT = Object.freeze({
  permission: '이 구글 계정은 이 시트의 편집자가 아니어서 웹앱을 옮길 수 없습니다. 시트의 새 주인(새 담당 선생님) 계정으로 다시 로그인해 주세요.',
  not_found: '이 구글 계정으로는 이 시트의 서버 코드가 보이지 않습니다. 시트의 새 주인(새 담당 선생님) 계정으로 다시 로그인하거나, 시트 메뉴 칠팔이 > 데이터 이전에서 이 페이지를 다시 열어 주세요.',
  not_chilpari: '이 링크가 가리키는 스크립트는 칠팔이 학교 서버가 아니어서 바꾸지 않았습니다. 시트 메뉴 칠팔이 > 데이터 이전에서 다시 열어 주세요.',
  deploy_ambiguous: '웹앱 배포가 여럿인데 어느 것이 칠판이 쓰는 주소인지 모릅니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤, 칠팔이 > 데이터 이전으로 이 페이지를 다시 열어 주세요.',
});
export const apiText = (kind, mode = 'update') => (mode === 'owner' && OWNER_API_TEXT[kind]) || API_TEXT[kind] || API_TEXT.other;

// 담당자 바꾸기에서 페이지가 막혔을 때 손으로 하는 방법(고정 문구). 새 주인이 새 버전을 만들어야 한다
export const OWNER_MANUAL_DEPLOY_TEXT =
  '시트의 새 주인 계정으로 시트에서 확장 프로그램 > Apps Script > 배포 > 배포 관리 > 연필 단추 > 버전: 새 버전 > 배포를 누르면 됩니다(웹앱 주소는 그대로입니다). 그 뒤 시트의 데이터 이전 창에서 [확인]을 눌러 주세요.';

// ---------- 모드별 할 일 ----------
// mode: 'update'|'owner'. bundle: loadServerBundle 결과({ ok, newer, … }, 못 받았으면 { ok: false, reason })
// 결과 { run: true, content: 내용까지 바꾸나 } 또는 { run: false, reason: 'latest'|'bundle'|'mode' }
//   update: 묶음이 있고 더 새로울 때만 내용 → 버전 → 배포. 같은 버전이면 할 일 없음, 묶음이 없으면 멈춤
//   owner : 늘 버전 → 배포. 묶음이 있고 더 새로우면 내용도(받지 못한 묶음 때문에 담당자 바꾸기를 막지 않는다)
export function planRun(mode, bundle) {
  const ok = Boolean(bundle && bundle.ok === true);
  const newer = ok && bundle.newer === true;
  if (mode === 'owner') return { run: true, content: newer };
  if (mode !== 'update') return { run: false, reason: 'mode' };
  if (!ok) return { run: false, reason: 'bundle' };
  return newer ? { run: true, content: true } : { run: false, reason: 'latest' };
}

// 새 버전 설명(Apps Script 배포 관리에 보인다)
export function versionDescription(mode, version) {
  return '칠팔이 ' + version + (mode === 'owner' ? ' 담당자 바꾸기' : '');
}

// 내용은 바뀌었지만 웹앱을 옮기지 못했을 때 손으로 마무리하는 방법(고정 문구)
export const MANUAL_DEPLOY_TEXT =
  '시트에서 확장 프로그램 > Apps Script > 배포 > 배포 관리 > 연필 단추 > 버전: 가장 큰 번호 > 배포를 누르면 됩니다(웹앱 주소는 그대로입니다). 그동안 칠판은 이전 버전으로 동작합니다.';

// ---------- 2. 미리 보기 ----------

// projects.getContent 응답 → { ok: true, appsscript(글) } 또는 { ok: false }
export function checkTarget(content) {
  const files = isPlainObject(content) && Array.isArray(content.files) ? content.files : [];
  const names = files.filter(isPlainObject).map((f) => f.name);
  for (const need of TARGET_FILES) if (names.indexOf(need) < 0) return { ok: false };
  const a = files.find((f) => isPlainObject(f) && f.name === 'appsscript');
  return { ok: true, appsscript: typeof a.source === 'string' ? a.source : '' };
}

// bundle: 내용을 바꿀 때의 묶음. 내용을 바꾸지 않으면(담당자 바꾸기만) null → 새 권한 없음
// 결과 { ok: true, added: [새로 승인할 권한] } 또는 { ok: false, kind }
export async function preflight(api, bundle) {
  const r = await api('GET', '/content');
  if (!r.ok) return r;
  const t = checkTarget(r.json);
  if (!t.ok) return { ok: false, kind: 'not_chilpari' };
  return { ok: true, added: bundle ? scopesAdded(t.appsscript, bundle.scopes) : [] };
}

// ---------- 3. 바꾸기 ----------

// 어디까지 했는지. 페이지 메모리에만 둔다
export function newUpdateState() {
  return { contentDone: false, versionNumber: null, targets: null, deployed: [] };
}

// deployments.list 응답 → 웹앱이고 버전이 정해진 배포(HEAD 시험 배포 제외)가 하나뿐일 때만 그것
// 결과 { ok: true, targets: [ID] } 또는 { ok: false, reason: 'list_bad'|'none'|'ambiguous' }
export function soleWebAppDeployment(list) {
  if (!isPlainObject(list)) return { ok: false, reason: 'list_bad' };
  const web = (Array.isArray(list.deployments) ? list.deployments : []).filter((d) => isWebAppVersioned(d)).map((d) => d.deploymentId);
  if (web.length === 0) return { ok: false, reason: 'none' };
  if (web.length !== 1) return { ok: false, reason: 'ambiguous' };
  return { ok: true, targets: web };
}

function isWebAppVersioned(d) {
  if (!isPlainObject(d) || typeof d.deploymentId !== 'string' || !isPlainObject(d.deploymentConfig)) return false;
  if (!Number.isInteger(d.deploymentConfig.versionNumber)) return false;
  return (Array.isArray(d.entryPoints) ? d.entryPoints : []).some((e) => isPlainObject(e) && e.entryPointType === 'WEB_APP');
}

// deployments.get 응답과 새 버전 번호 → deployments.update 본문(설정은 그대로, versionNumber만 바꾼다). 웹앱 배포가 아니면 null
export function deploymentUpdateBody(deployment, versionNumber) {
  if (!isWebAppVersioned(deployment) || !Number.isInteger(versionNumber) || versionNumber < 1) return null;
  return { deploymentConfig: { ...deployment.deploymentConfig, versionNumber } };
}

// bundle: loadServerBundle 결과. deploymentIds: 조각의 d(없으면 []). hold: 새 권한이 생겨 웹앱은 옮기지 않음
// content: false면 내용은 바꾸지 않고 지금 내용 그대로 새 버전 → 배포만(담당자 바꾸기, bundle은 null이어도 된다)
// description: 새 버전 설명(없으면 '칠팔이 <묶음 버전>')
// state를 고쳐 가며 진행한다. 결과
//   { ok: true, done: true, versionNumber }          끝
//   { ok: true, hold: true, versionNumber }          새 버전까지 만들고 멈춤(관리자 승인 뒤 다시 부른다: hold 없이)
//   { ok: false, step: 'content'|'version'|'deploy', kind }  실패. step이 'content'면 아무것도 바뀌지 않았다
export async function applyUpdate({ api, scriptId, bundle, deploymentIds, state, hold = false, content = true, description = null, onStep = () => {} }) {
  if (!content) state.contentDone = true; // 바꿀 내용이 없다(지금 내용 그대로 새 버전)
  if (!state.contentDone) {
    onStep('content');
    const put = await api('PUT', '/content', { scriptId, files: bundle.files.map((f) => ({ name: f.name, type: f.type, source: f.source })) });
    if (!put.ok) return { ok: false, step: 'content', kind: put.kind };
    state.contentDone = true;
  }
  if (state.versionNumber === null) {
    onStep('version');
    const made = await api('POST', '/versions', { description: typeof description === 'string' && description !== '' ? description : '칠팔이 ' + bundle.version });
    if (!made.ok) return { ok: false, step: 'version', kind: made.kind };
    if (!Number.isInteger(made.json.versionNumber) || made.json.versionNumber < 1) return { ok: false, step: 'version', kind: 'other' };
    state.versionNumber = made.json.versionNumber;
  }
  if (hold) return { ok: true, hold: true, versionNumber: state.versionNumber };
  if (state.targets === null) {
    if (Array.isArray(deploymentIds) && deploymentIds.length > 0) {
      state.targets = [...deploymentIds];
    } else {
      onStep('deploy');
      const list = await api('GET', '/deployments?pageSize=50');
      if (!list.ok) return { ok: false, step: 'deploy', kind: list.kind };
      const plan = soleWebAppDeployment(list.json);
      if (!plan.ok) return { ok: false, step: 'deploy', kind: 'deploy_' + plan.reason };
      state.targets = plan.targets;
    }
  }
  for (const id of state.targets) {
    if (state.deployed.indexOf(id) >= 0) continue;
    onStep('deploy');
    const path = '/deployments/' + encodeURIComponent(id);
    const got = await api('GET', path);
    if (!got.ok) return { ok: false, step: 'deploy', kind: got.kind };
    const body = deploymentUpdateBody(got.json, state.versionNumber);
    if (body === null) return { ok: false, step: 'deploy', kind: 'deploy_not_webapp' };
    const put = await api('PUT', path, body);
    if (!put.ok) return { ok: false, step: 'deploy', kind: put.kind };
    state.deployed.push(id);
  }
  return { ok: true, done: true, versionNumber: state.versionNumber };
}
