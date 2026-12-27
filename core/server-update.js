// 서버 코드 업데이트 (이슈 #180, docs/design-server-update.md). 학교 관리자가 시트 메뉴 `칠팔이 > 서버 업데이트`를 누르면
// 학교 서버가 개발자 공개 페이지의 서명된 서버 묶음(/server1/)을 받아 확인하고, Apps Script API로 자기 프로젝트 내용을 바꾼 뒤
// 새 버전을 만들어 지금 웹앱 배포를 그 버전으로 옮긴다(웹앱 주소는 그대로). 이 파일은 그 규칙을 담은 순수 함수다.
//
// 규칙
// - 공개 페이지에는 주소만 있는 GET이 간다. 학교 서버 주소·토큰·열쇠·학생 정보는 보내지 않는다(절대 규칙 2).
// - 받은 목록(manifest.json)은 서명이 맞을 때만 읽고, 묶음(files.json)은 목록의 SHA-256·크기가 맞을 때만 읽는다(서버가 확인, core/ecdsa-p256.js).
// - 묶음의 appsscript.json은 업데이트에 필요한 권한을 모두 갖고, 웹앱 설정(나로 실행, 모든 사용자)이 지금과 같아야 한다.
//   아니면 받지 않는다(업데이트 뒤 다음 업데이트를 못 하거나 칠판이 끊기는 묶음을 막는다).
// - 사람에게 보이는 글은 고정 문구와, 모양을 검사한 버전 번호·서명된 변경 요약뿐이다.
// - 구글 오류 글에서 꺼내는 링크는 정해진 두 모양(사용자 설정, Cloud 콘솔의 Apps Script API 페이지)만 쓴다.

import { isBaseUrl, versionAtLeast } from './screen-update.js';

export const SERVER_BUNDLE_FORMAT = 1;
export const SERVER_BUNDLE_DIR = 'server1/'; // 묶음 모양(형식 번호)이 바뀌면 server2/로 옮긴다. 옛 서버는 server1/만 본다
export const SERVER_FILES_NAME = 'files.json';
export const MAX_SERVER_MANIFEST_BYTES = 16384;
export const MAX_SERVER_FILES_BYTES = 8000000;
export const MAX_CHANGES = 20;
export const MAX_CHANGE_CHARS = 200;

export const SCOPE_SPREADSHEETS = 'https://www.googleapis.com/auth/spreadsheets';
export const SCOPE_EXTERNAL = 'https://www.googleapis.com/auth/script.external_request';
export const SCOPE_PROJECTS = 'https://www.googleapis.com/auth/script.projects';
export const SCOPE_DEPLOYMENTS = 'https://www.googleapis.com/auth/script.deployments';
// 서버 묶음의 appsscript.json에 반드시 있어야 하는 권한: 시트, 외부 요청(묶음 받기·Apps Script API), 프로젝트·배포 고치기
export const REQUIRED_SCOPES = Object.freeze([SCOPE_SPREADSHEETS, SCOPE_EXTERNAL, SCOPE_PROJECTS, SCOPE_DEPLOYMENTS]);

export const API_BASE = 'https://script.googleapis.com/v1/projects/';
export const USER_SETTINGS_URL = 'https://script.google.com/home/usersettings';
export const PENDING_PROP = 'SERVER_UPDATE_PENDING'; // 내용은 바꿨지만 배포를 아직 옮기지 못한 업데이트 (JSON)
export const API_STATE_PROP = 'SERVER_UPDATE_API'; // 마지막으로 확인한 Apps Script API 상태 (처음 설정 창 표시용)

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const SHA_RE = /^[A-Za-z0-9+/]{43}=$/;
const FILE_NAME_RE = /^[A-Za-z0-9_]{1,60}$/;
const FILE_TYPES = ['SERVER_JS', 'HTML', 'JSON'];
// 묶음에 반드시 있어야 하는 파일: 설정, 진입점, core, 이 업데이트 기능(빠지면 다음 업데이트를 못 한다)
export const REQUIRED_FILES = Object.freeze(['appsscript', 'Code', 'core_generated', 'ServerUpdate', 'ServerUpdatePage']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function serverManifestUrl(base) {
  return isBaseUrl(base) ? base + SERVER_BUNDLE_DIR + 'manifest.json' : null;
}

export function serverFileUrl(base, name) {
  return isBaseUrl(base) && name === SERVER_FILES_NAME ? base + SERVER_BUNDLE_DIR + name : null;
}

// ---------- 묶음 만들기(빌드)와 받기에 같이 쓰는 모양 ----------

// clasp push가 올리는 파일 이름 → { name, type } (확장자를 뺀 이름). 올리지 않는 파일이면 null
export function fileEntryOf(fileName) {
  if (fileName === 'appsscript.json') return { name: 'appsscript', type: 'JSON' };
  let m = /^([A-Za-z0-9_]{1,60})\.js$/.exec(fileName);
  if (m) return { name: m[1], type: 'SERVER_JS' };
  m = /^([A-Za-z0-9_]{1,60})\.html$/.exec(fileName);
  if (m) return { name: m[1], type: 'HTML' };
  return null;
}

// 파일 순서: 설정 → core(다른 파일이 쓰는 전역) → 나머지 .js 이름순 → .html 이름순
export function orderServerFiles(files) {
  const rank = (f) => (f.name === 'appsscript' ? 0 : f.name === 'core_generated' ? 1 : f.type === 'SERVER_JS' ? 2 : 3);
  return [...files].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// appsscript.json 글 → { ok: true, scopes } 또는 { ok: false, reason }
export function checkAppsscript(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'appsscript_json' };
  }
  if (!isPlainObject(m)) return { ok: false, reason: 'appsscript_json' };
  if (m.timeZone !== 'Asia/Seoul' || m.runtimeVersion !== 'V8') return { ok: false, reason: 'appsscript_runtime' };
  if (!isPlainObject(m.webapp) || m.webapp.executeAs !== 'USER_DEPLOYING' || m.webapp.access !== 'ANYONE_ANONYMOUS') return { ok: false, reason: 'appsscript_webapp' };
  if (!Array.isArray(m.oauthScopes) || m.oauthScopes.some((s) => typeof s !== 'string')) return { ok: false, reason: 'appsscript_scopes' };
  for (const s of REQUIRED_SCOPES) if (m.oauthScopes.indexOf(s) < 0) return { ok: false, reason: 'appsscript_scopes' };
  return { ok: true, scopes: [...m.oauthScopes] };
}

// 지금 프로젝트의 appsscript.json 글(모르면 null)과 새 권한 목록 → 새로 승인받아야 하는 권한
// 지금 목록을 모르거나(권한을 자동으로 정하는 옛 설정) 읽지 못하면 모두 새 권한으로 본다(승인을 한 번 더 받는 쪽이 안전하다)
export function scopesAdded(currentAppsscriptText, nextScopes) {
  let current = [];
  try {
    const m = JSON.parse(currentAppsscriptText);
    if (isPlainObject(m) && Array.isArray(m.oauthScopes)) current = m.oauthScopes;
  } catch (e) {
    current = [];
  }
  return (Array.isArray(nextScopes) ? nextScopes : []).filter((s) => current.indexOf(s) < 0);
}

// 변경 요약: 글줄 배열(최대 20줄, 줄마다 200자). 모양이 틀리면 null
export function checkChanges(changes) {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > MAX_CHANGES) return null;
  for (const c of changes) if (typeof c !== 'string' || c.trim() === '' || c.length > MAX_CHANGE_CHARS || /[\u0000-\u001f]/.test(c)) return null;
  return [...changes];
}

// ---------- 목록 ----------
// 모양: { format: 1, kind: 'server', version: '주.부.수', api: <정수>, changes: ['…'], files: { 'files.json': { sha256, size } } }
// currentVersion: 이 서버의 SERVER_VERSION. 결과 { ok: true, version, api, changes, file, newer } 또는 { ok: false, reason }
export function parseServerManifest(text, currentVersion) {
  if (typeof text !== 'string' || text.length > MAX_SERVER_MANIFEST_BYTES) return { ok: false, reason: 'manifest_size' };
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'manifest_json' };
  }
  // kind가 'server'인 목록만 읽는다. 화면 코드 목록(같은 키로 서명)을 서버 목록으로 쓰지 못하게 한다
  if (!isPlainObject(m) || m.format !== SERVER_BUNDLE_FORMAT || m.kind !== 'server') return { ok: false, reason: 'manifest_format' };
  if (!VERSION_RE.test(String(m.version))) return { ok: false, reason: 'manifest_version' };
  if (!Number.isInteger(m.api) || m.api < 1 || m.api > 9999) return { ok: false, reason: 'manifest_api' };
  const changes = checkChanges(m.changes);
  if (changes === null) return { ok: false, reason: 'manifest_changes' };
  const f = isPlainObject(m.files) && Object.keys(m.files).length === 1 && isPlainObject(m.files[SERVER_FILES_NAME]) ? m.files[SERVER_FILES_NAME] : null;
  if (!f || !SHA_RE.test(String(f.sha256)) || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_SERVER_FILES_BYTES) return { ok: false, reason: 'manifest_file' };
  const newer = VERSION_RE.test(String(currentVersion)) ? !versionAtLeast(currentVersion, m.version) : false;
  return { ok: true, version: m.version, api: m.api, changes, file: { name: SERVER_FILES_NAME, sha256: f.sha256, size: f.size }, newer };
}

// ---------- 묶음 ----------
// 모양: { format: 1, kind: 'server', version, files: [{ name, type, source }] }
// 결과 { ok: true, files(순서 정리됨), scopes } 또는 { ok: false, reason }
export function parseServerFiles(text, version) {
  let b;
  try {
    b = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'files_json' };
  }
  if (!isPlainObject(b) || b.format !== SERVER_BUNDLE_FORMAT || b.kind !== 'server' || b.version !== version || !Array.isArray(b.files)) return { ok: false, reason: 'files_format' };
  const seen = {};
  const files = [];
  for (const f of b.files) {
    if (!isPlainObject(f) || typeof f.name !== 'string' || !FILE_NAME_RE.test(f.name) || FILE_TYPES.indexOf(f.type) < 0 || typeof f.source !== 'string') return { ok: false, reason: 'files_entry' };
    if ((f.type === 'JSON') !== (f.name === 'appsscript')) return { ok: false, reason: 'files_entry' };
    const key = f.name.toLowerCase(); // Apps Script는 확장자를 뺀 이름이 겹치면 안 된다
    if (seen[key]) return { ok: false, reason: 'files_duplicate' };
    seen[key] = true;
    files.push({ name: f.name, type: f.type, source: f.source });
  }
  for (const need of REQUIRED_FILES) if (!files.some((f) => f.name === need)) return { ok: false, reason: 'files_missing' };
  const manifest = checkAppsscript(files.find((f) => f.name === 'appsscript').source);
  if (!manifest.ok) return { ok: false, reason: manifest.reason };
  return { ok: true, files: orderServerFiles(files), scopes: manifest.scopes };
}

// ---------- 배포 ----------

// 웹앱 주소 → 배포 ID. https://script.google.com/macros/s/<ID>/exec 또는 /a/macros/<도메인>/s/<ID>/exec. 아니면 null
export function deploymentIdFromUrl(url) {
  if (typeof url !== 'string' || url.length > 300) return null;
  const m = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/([A-Za-z0-9_-]{10,200})\/exec$/.exec(url);
  return m ? m[1] : null;
}

// deployments.list 응답(JSON 글 또는 객체)과 점검을 통과한 웹앱 주소의 배포 ID(모르면 null) → 옮길 배포
// 웹앱 진입점이 있고 버전이 정해진 배포(HEAD 시험 배포는 제외)만 옮긴다. 주 배포(점검한 주소)는 반드시 있어야 한다.
// 결과 { ok: true, primary, targets: [ID...] } 또는 { ok: false, reason: 'list_bad'|'primary_missing'|'none'|'ambiguous' }
export function planDeployments(list, primaryId) {
  let body = list;
  if (typeof list === 'string') {
    try {
      body = JSON.parse(list);
    } catch (e) {
      return { ok: false, reason: 'list_bad' };
    }
  }
  if (!isPlainObject(body)) return { ok: false, reason: 'list_bad' };
  const all = Array.isArray(body.deployments) ? body.deployments : [];
  const web = [];
  for (const d of all) {
    if (!isPlainObject(d) || typeof d.deploymentId !== 'string') continue;
    const cfg = isPlainObject(d.deploymentConfig) ? d.deploymentConfig : {};
    if (!Number.isInteger(cfg.versionNumber)) continue; // HEAD(@HEAD, 시험 배포)
    const eps = Array.isArray(d.entryPoints) ? d.entryPoints : [];
    if (!eps.some((e) => isPlainObject(e) && e.entryPointType === 'WEB_APP')) continue;
    web.push(d.deploymentId);
  }
  if (web.length === 0) return { ok: false, reason: 'none' };
  let primary = typeof primaryId === 'string' && primaryId !== '' ? primaryId : null;
  if (primary === null) {
    if (web.length !== 1) return { ok: false, reason: 'ambiguous' };
    primary = web[0];
  }
  if (web.indexOf(primary) < 0) return { ok: false, reason: 'primary_missing' };
  return { ok: true, primary, targets: [primary, ...web.filter((id) => id !== primary)] };
}

// 배포 옮기기 요청 본문 (deployments.update)
export function deploymentUpdateBody(scriptId, versionNumber, version) {
  return { deploymentConfig: { scriptId, versionNumber, manifestFileName: 'appsscript', description: `칠팔이 ${version}` } };
}

// ---------- Apps Script API 오류 ----------
// 응답 코드와 본문 → { kind, link }
//   kind: 'user_disabled'(사용자 설정에서 API가 꺼짐) | 'project_disabled'(스크립트의 Cloud 프로젝트에서 API가 꺼짐) | 'auth'(권한 승인 필요)
//         | 'not_found' | 'quota' | 'server' | 'other'
//   link: 관리자에게 보일 설정 주소(정해진 모양만) 또는 ''
const CONSOLE_LINK_RE = /https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/(?:api\/script\.googleapis\.com\/overview|library\/script\.googleapis\.com)\?project=\d{1,20}/;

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
  const details = Array.isArray(err.details) ? err.details : [];
  const reasons = details.filter(isPlainObject).map((d) => String(d.reason || ''));
  if (/User has not enabled the Apps Script API/i.test(message)) return { kind: 'user_disabled', link: USER_SETTINGS_URL };
  if (reasons.indexOf('SERVICE_DISABLED') >= 0 || /has not been used in project|accessNotConfigured|it is disabled/i.test(message)) {
    const m = CONSOLE_LINK_RE.exec(message) || CONSOLE_LINK_RE.exec(text);
    return { kind: 'project_disabled', link: m ? m[0] : '' };
  }
  if (code === 401 || reasons.indexOf('ACCESS_TOKEN_SCOPE_INSUFFICIENT') >= 0 || /insufficient authentication scopes|insufficientPermissions/i.test(message)) return { kind: 'auth', link: '' };
  if (code === 404) return { kind: 'not_found', link: '' };
  if (code === 429) return { kind: 'quota', link: '' };
  if (code >= 500 && code <= 599) return { kind: 'server', link: '' };
  return { kind: 'other', link: '' };
}

// 관리자에게 보일 안내 (고정 문구)
export const API_GUIDE = Object.freeze({
  ok: '서버 업데이트를 쓸 수 있습니다.',
  user_disabled: '구글 Apps Script API 설정이 꺼져 있습니다. 아래 [설정 열기]로 Apps Script 설정 페이지를 열고 "Google Apps Script API"를 사용으로 바꾼 뒤 [다시 확인]을 눌러 주세요. 바꾸고 나서 몇 분 걸릴 수 있습니다.',
  project_disabled: '이 시트의 Apps Script 프로젝트에서 Apps Script API가 꺼져 있습니다. 아래 [설정 열기]로 구글 Cloud 콘솔 페이지를 열어 "사용"을 누른 뒤 몇 분 뒤 [다시 확인]을 눌러 주세요. 열리지 않거나 "사용"이 없으면 서버 업데이트는 쓸 수 없고, 서버 코드는 지금처럼 사본을 새로 받아 옮깁니다(칠팔이 설치 안내의 업데이트).',
  auth: '구글 권한 승인이 필요합니다. 창을 닫고 시트 메뉴 칠팔이 > 서버 업데이트를 다시 누르면 구글이 승인 창을 띄웁니다. 목록의 권한을 모두 선택하고 허용해 주세요.',
  not_found: '이 시트의 Apps Script 프로젝트를 찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  quota: '구글이 요청이 많다고 잠시 막았습니다. 몇 분 뒤 다시 시도해 주세요.',
  server: '구글 서버가 잠시 답하지 않습니다. 몇 분 뒤 다시 시도해 주세요.',
  network: '구글 서버에 닿지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  other: '구글이 요청을 거절했습니다. 잠시 뒤 다시 시도해 주세요. 계속되면 칠팔이 설치 안내의 업데이트 방법(사본 새로 받기)을 써 주세요.',
});

// 처음 설정 창의 선택 항목 한 줄 (stored: API_STATE_PROP 값, 없으면 확인 전)
export function apiStateDetail(stored) {
  if (stored === 'ok') return '준비됨 · 새 버전이 나오면 칠팔이 > 서버 업데이트로 받습니다';
  if (stored === 'user_disabled') return 'Apps Script API 설정이 꺼져 있습니다 · [설정 열기]에서 켠 뒤 [확인]';
  if (stored === 'project_disabled') return '이 프로젝트에서 Apps Script API를 쓸 수 없습니다 · 서버 업데이트는 사본 새로 받기로 합니다';
  return '새 버전을 메뉴 한 번으로 받으려면 Apps Script API 설정을 한 번 켭니다 · [설정 열기]에서 켠 뒤 [확인]';
}

// ---------- 마무리 기다리는 업데이트 ----------
// { version, versionNumber(없으면 null), needsAuth, at(ms) }
export function makePending(version, versionNumber, needsAuth, at) {
  return JSON.stringify({ version, versionNumber: Number.isInteger(versionNumber) ? versionNumber : null, needsAuth: needsAuth === true, at: Number.isFinite(at) ? at : 0 });
}

export function parsePending(text) {
  if (typeof text !== 'string' || text === '') return null;
  try {
    const p = JSON.parse(text);
    if (!isPlainObject(p) || !VERSION_RE.test(String(p.version))) return null;
    return { version: p.version, versionNumber: Number.isInteger(p.versionNumber) && p.versionNumber > 0 ? p.versionNumber : null, needsAuth: p.needsAuth === true, at: Number.isFinite(p.at) ? p.at : 0 };
  } catch (e) {
    return null;
  }
}

// 묶음을 받지 못하거나 확인에 실패했을 때 관리자에게 보일 글
export function releaseProblemText(reason) {
  if (reason === 'unreachable') return '칠팔이 공개 페이지에 닿지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  if (reason === 'not_published') return '아직 공개된 서버 업데이트가 없습니다.';
  if (reason === 'no_verifier') return '이 구글 실행 환경에서는 서명을 확인할 수 없어 업데이트하지 않습니다.';
  if (reason === 'signature') return '받은 업데이트의 서명이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
  if (reason === 'changed') return '그 사이 공개된 업데이트가 바뀌었습니다. 창을 닫고 다시 열어 주세요.';
  if (reason === 'hash') return '받은 서버 코드가 목록과 맞지 않아 쓰지 않았습니다. 잠시 뒤 다시 시도해 주세요.';
  return '받은 업데이트의 모양이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
}
