// 서버 코드 업데이트 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정: 공개 업데이트 페이지).
// 학교 관리자가 시트 메뉴 `칠팔이 > 서버 업데이트`를 누르면 학교 서버는 지금 버전과 새 버전을 보이고, 개발자 공개 페이지의 업데이트 페이지(/update/)를
// 새 탭으로 연다. 업데이트 페이지가 서명된 서버 묶음(/server1/)을 확인하고, 관리자 본인의 구글 로그인으로 Apps Script API를 불러
// 이 학교 스크립트의 내용을 바꾸고 새 버전을 만들어 지금 웹앱 배포를 그 버전으로 옮긴다(웹앱 주소는 그대로).
// 이 파일은 묶음의 모양(빌드와 업데이트 페이지가 같이 쓴다)과 학교 서버가 업데이트 페이지로 넘기는 조각(#…)의 모양을 담은 순수 함수다.
//
// 규칙
// - 학교 서버가 업데이트 페이지로 넘기는 값은 스크립트 ID·웹앱 배포 ID·지금 버전뿐이고, 주소의 조각(#)에만 넣는다(GitHub Pages로 가지 않는다).
//   학생 정보·토큰·열쇠·웹앱 주소는 넣지 않는다(절대 규칙 2).
// - 받은 목록(manifest.json)은 서명이 맞을 때만 읽고, 묶음(files.json)은 목록의 SHA-256·크기가 맞을 때만 읽는다(업데이트 페이지가 WebCrypto로 확인).
// - 묶음의 appsscript.json은 필요한 권한을 모두 갖고, 웹앱 설정(나로 실행, 모든 사용자)이 지금과 같아야 한다.
//   아니면 받지 않는다(업데이트 뒤 칠판이 끊기는 묶음을 막는다).
// - 사람에게 보이는 글은 고정 문구와, 모양을 검사한 버전 번호·서명된 변경 요약뿐이다.

import { versionAtLeast } from './screen-update.js';

export const SERVER_BUNDLE_FORMAT = 1;
export const SERVER_BUNDLE_DIR = 'server1/'; // 묶음 모양(형식 번호)이 바뀌면 server2/로 옮긴다. 옛 서버는 server1/만 본다
export const SERVER_FILES_NAME = 'files.json';
export const MAX_SERVER_MANIFEST_BYTES = 16384;
export const MAX_SERVER_FILES_BYTES = 8000000;
export const MAX_CHANGES = 20;
export const MAX_CHANGE_CHARS = 200;

export const SCOPE_SPREADSHEETS = 'https://www.googleapis.com/auth/spreadsheets';
export const SCOPE_EXTERNAL = 'https://www.googleapis.com/auth/script.external_request';
// 서버 묶음의 appsscript.json에 반드시 있어야 하는 권한: 시트, 외부 요청(NEIS·학교 목록·새 버전 확인)
// 학교 스크립트에는 Apps Script API 권한(script.projects·script.deployments)을 두지 않는다. 그 권한은 업데이트 페이지가 관리자에게 그때마다 받는다.
export const REQUIRED_SCOPES = Object.freeze([SCOPE_SPREADSHEETS, SCOPE_EXTERNAL]);

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const SHA_RE = /^[A-Za-z0-9+/]{43}=$/;
const SCRIPT_ID_RE = /^[A-Za-z0-9_-]{20,120}$/;
const DEPLOYMENT_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
export const MAX_FRAGMENT_DEPLOYMENTS = 5;
const FILE_NAME_RE = /^[A-Za-z0-9_]{1,60}$/;
const FILE_TYPES = ['SERVER_JS', 'HTML', 'JSON'];
// 묶음에 반드시 있어야 하는 파일: 설정, 진입점, core, 서버 업데이트 메뉴(빠지면 다음 업데이트 페이지를 열 수 없다)
export const REQUIRED_FILES = Object.freeze(['appsscript', 'Code', 'core_generated', 'ServerUpdate', 'ServerUpdatePage']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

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

// ---------- 웹앱 배포 ID ----------

// 웹앱 주소 → 배포 ID. https://script.google.com/macros/s/<ID>/exec 또는 /a/macros/<도메인>/s/<ID>/exec. 아니면 null
export function deploymentIdFromUrl(url) {
  if (typeof url !== 'string' || url.length > 300) return null;
  const m = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/([A-Za-z0-9_-]{10,200})\/exec$/.exec(url);
  return m ? m[1] : null;
}

// ---------- 업데이트 페이지로 넘기는 조각(#) ----------
// 모양: #s=<스크립트 ID>&d=<배포 ID>[&d=<배포 ID>...]&v=<지금 버전>. d는 0~5개(모르면 없음: 페이지가 웹앱 배포가 하나뿐일 때만 그것을 쓴다)
// 조각은 브라우저가 서버로 보내지 않는다. 그래도 학교를 알아볼 값은 이 셋뿐이다.

// mode: 'update'(서버 업데이트, 기본) | 'owner'(데이터 이전 ① 담당자 바꾸기: 새 주인이 같은 배포를 새 버전으로, docs/design-handover.md 3-2).
// 'owner'면 끝에 &m=owner를 붙인다. 이 값을 모르는 옛 업데이트 페이지는 링크를 통째로 거절한다(반쯤 믿지 않는다)
export const UPDATE_MODES = Object.freeze(['update', 'owner']);

// 학교 서버가 만든다. 모양이 틀린 값이 있으면 null
export function buildUpdateFragment({ scriptId, deploymentIds = [], version, mode = 'update' }) {
  if (typeof scriptId !== 'string' || !SCRIPT_ID_RE.test(scriptId) || !VERSION_RE.test(String(version))) return null;
  if (UPDATE_MODES.indexOf(mode) < 0) return null;
  const ids = Array.isArray(deploymentIds) ? deploymentIds : [];
  if (ids.length > MAX_FRAGMENT_DEPLOYMENTS || ids.some((d) => typeof d !== 'string' || !DEPLOYMENT_ID_RE.test(d))) return null;
  return '#' + ['s=' + scriptId, ...ids.map((d) => 'd=' + d), 'v=' + version, ...(mode === 'owner' ? ['m=owner'] : [])].join('&');
}

// 업데이트 페이지가 읽는다(location.hash). 결과 { ok: true, scriptId, deploymentIds, version, mode } 또는 { ok: false, reason: 'empty'|'format' }
// 모르는 이름·겹친 이름·모양이 틀린 값이 하나라도 있으면 통째로 거절한다(손으로 고친 링크를 반쯤 믿지 않는다)
export function parseUpdateFragment(hash) {
  if (typeof hash !== 'string' || hash === '' || hash === '#') return { ok: false, reason: 'empty' };
  if (hash.length > 2000 || hash[0] !== '#') return { ok: false, reason: 'format' };
  let scriptId = null;
  let version = null;
  let mode = null;
  const deploymentIds = [];
  for (const part of hash.slice(1).split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) return { ok: false, reason: 'format' };
    const key = part.slice(0, i);
    const value = part.slice(i + 1);
    if (key === 's' && scriptId === null && SCRIPT_ID_RE.test(value)) scriptId = value;
    else if (key === 'v' && version === null && VERSION_RE.test(value)) version = value;
    else if (key === 'm' && mode === null && value === 'owner') mode = value;
    else if (key === 'd' && DEPLOYMENT_ID_RE.test(value) && deploymentIds.indexOf(value) < 0 && deploymentIds.length < MAX_FRAGMENT_DEPLOYMENTS) deploymentIds.push(value);
    else return { ok: false, reason: 'format' };
  }
  if (scriptId === null || version === null) return { ok: false, reason: 'format' };
  return { ok: true, scriptId, deploymentIds, version, mode: mode ?? 'update' };
}
