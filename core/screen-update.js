// 화면 코드 업데이트 2단계 (docs/design-auto-update.md 3장 (b-2)·7장, docs/decisions.md `화면 코드 업데이트 (2026-12-23 결정)`).
// 보드(?page=board)·교사용 웹(?page=teacher)은 학교 서버가 연다. 그 안의 껍데기가 개발자 공개 페이지의 /api<N>/에서
// 서명된 목록(manifest.json + manifest.sig)과 화면 묶음(<page>.json)을 받아 확인한 뒤에만 그린다. 아니면 학교 서버에 든 내장본을 그린다.
//
// 규칙
// - 이 파일은 아무것도 import하지 않는다. 껍데기(server/screen_loader.html)에 따로 들어가므로, 화면용 core(core_client)와
//   같은 전역 이름(version_ 등)을 만들면 화면 코드를 실행할 때 이름이 겹쳐 깨진다(tools/sync-core.mjs가 확인).
// - 개발자 공개 페이지에는 주소만 있는 GET을 보낸다. 쿠키·Referer를 보내지 않는다(credentials: 'omit', referrerPolicy: 'no-referrer').
//   학교 서버 주소·교사 열쇠·토큰·학생 정보는 주소·헤더·본문 어디에도 넣지 않는다(절대 규칙 2).
// - 받은 글은 서명과 해시가 맞을 때만 쓴다. 서명 확인 도구(crypto.subtle)가 없거나, 공개키가 자리표시자이거나,
//   5초 안에 끝나지 않거나, 무엇이든 틀리면 내장본이다(지금보다 나빠지지 않는다).
// - 내장본과 공개 페이지 화면은 둘 중 하나만, 한 번만 실행한다(createOnce). 받기 실패(onerror)와 시간 초과가 둘 다 와도 예비 전환은 한 번이다.
// - 공개 페이지 화면이 실행 중에 깨지면 이 기기에 그 묶음 표시(목록 해시)를 남기고 다시 연다. 다음에는 그 묶음을 건너뛰고 내장본을 쓴다.

export const MANIFEST_FORMAT = 1;
export const LOAD_TIMEOUT_MS = 5000;
export const MAX_FILE_BYTES = 2000000; // 묶음 한 개의 최대 크기. 넘으면 받지 않은 것으로 본다
export const MAX_MANIFEST_BYTES = 4096;
export const PAGES = ['board', 'teacher'];
export const SCREEN_UPDATE_PROP = 'SCREEN_UPDATE'; // Script Properties. 'off'이면 내장본만 쓴다. 없거나 그 밖의 값이면 켜짐
export const BAD_STORE_KEY = 'chilpari.screen.bad'; // 이 기기에서 실행 중에 깨진 묶음의 목록 해시
export const OK_FLAG = '__chilpariScreenOk'; // 공개 페이지 화면 JS가 끝까지 돌았는지 껍데기가 확인하는 전역 표시

// ---------- 설정 값 모양 ----------

// 개발자 공개 페이지 주소: https, 호스트와 경로, '/'로 끝남. 쿼리·조각 없음
const BASE_RE = /^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9._-]+)*\/$/;
export const isBaseUrl = (s) => typeof s === 'string' && s.length <= 200 && BASE_RE.test(s);

// 공개키: P-256 압축하지 않은 점(65바이트, 0x04로 시작)의 base64(88자). 자리표시자('')는 false
export function isPublicKeyText(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(s)) return false;
  const bytes = base64ToBytes(s);
  return bytes !== null && bytes.length === 65 && bytes[0] === 4;
}

const isApi = (n) => Number.isInteger(n) && n >= 1 && n <= 9999;

// 이 서버에 맞는 화면 폴더 주소. 모양이 틀리면 null
export function apiDirUrl(base, api) {
  if (!isBaseUrl(base) || !isApi(api)) return null;
  return `${base}api${api}/`;
}

export const bundleName = (page) => (PAGES.includes(page) ? `${page}.json` : null);

// ---------- base64 (atob가 없는 곳에서도 같게) ----------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

// 표준 base64 → Uint8Array. 모양이 틀리면 null
export function base64ToBytes(s) {
  if (typeof s !== 'string' || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((s[i + 2] === '=' ? 0 : B64.indexOf(s[i + 2])) << 6) | (s[i + 3] === '=' ? 0 : B64.indexOf(s[i + 3]));
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

// ---------- 버전 비교 (version.js를 import하지 않으려고 따로 둔다) ----------

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

// a >= b 인가. 모양이 틀리면 false
export function versionAtLeast(a, b) {
  const x = typeof a === 'string' ? VERSION_RE.exec(a) : null;
  const y = typeof b === 'string' ? VERSION_RE.exec(b) : null;
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) {
    if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  }
  return true;
}

// ---------- 목록(manifest)과 묶음 ----------
// 목록 모양: { format: 1, api: <정수>, version: '주.부.수', files: { 'board.json': { sha256: '<base64>', size: <바이트> }, ... } }
// 묶음 모양: { format: 1, page: 'board', css, html, core, js } (모두 글자)

const SHA_RE = /^[A-Za-z0-9+/]{43}=$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// 목록 글 → { ok: true, version, file: { name, sha256, size } } 또는 { ok: false, reason }
// api: 이 서버의 API_VERSION, serverVersion: 이 서버의 SERVER_VERSION(내장본 버전). 내장본보다 오래된 화면은 쓰지 않는다
export function parseManifest(text, { api, serverVersion, page }) {
  if (typeof text !== 'string' || text.length > MAX_MANIFEST_BYTES) return { ok: false, reason: 'manifest_size' };
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'manifest_json' };
  }
  if (!isPlainObject(m) || m.format !== MANIFEST_FORMAT) return { ok: false, reason: 'manifest_format' };
  if (m.api !== api) return { ok: false, reason: 'manifest_api' };
  if (!VERSION_RE.test(String(m.version))) return { ok: false, reason: 'manifest_version' };
  if (!versionAtLeast(m.version, serverVersion)) return { ok: false, reason: 'older_than_builtin' };
  const name = bundleName(page);
  const f = name && isPlainObject(m.files) && Object.prototype.hasOwnProperty.call(m.files, name) ? m.files[name] : null;
  if (!isPlainObject(f) || !SHA_RE.test(String(f.sha256)) || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_FILE_BYTES) return { ok: false, reason: 'manifest_file' };
  return { ok: true, version: m.version, file: { name, sha256: f.sha256, size: f.size } };
}

// 묶음 글 → { css, html, core, js } 또는 null
export function parseBundle(text, page) {
  let b;
  try {
    b = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!isPlainObject(b) || b.format !== MANIFEST_FORMAT || b.page !== page) return null;
  for (const k of ['css', 'html', 'core', 'js']) if (typeof b[k] !== 'string') return null;
  if (b.js.length === 0 || b.core.length === 0) return null;
  return { css: b.css, html: b.html, core: b.core, js: b.js };
}

// ---------- 한 번만 정하기 ----------
// decide(무엇)는 처음 부를 때만 true. 받기 실패와 시간 초과가 함께 와도 화면은 한 번만 그린다.
export function createOnce() {
  let chosen = null;
  return {
    decide(kind) {
      if (chosen !== null) return false;
      chosen = kind;
      return true;
    },
    get chosen() {
      return chosen;
    },
  };
}

// ---------- 서명·해시 (WebCrypto. 브라우저와 Node가 같다) ----------

export async function sha256Base64(subtle, bytes) {
  return bytesToBase64(new Uint8Array(await subtle.digest('SHA-256', bytes)));
}

// ECDSA P-256 / SHA-256. 서명은 r||s 64바이트(WebCrypto 모양)의 base64. 무엇이든 틀리거나 오류면 false
export async function verifySignature(subtle, publicKeyB64, dataBytes, sigText) {
  try {
    if (!isPublicKeyText(publicKeyB64)) return false;
    const sig = base64ToBytes(String(sigText).trim());
    if (sig === null || sig.length !== 64) return false;
    const key = await subtle.importKey('raw', base64ToBytes(publicKeyB64), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return (await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, dataBytes)) === true;
  } catch (e) {
    return false;
  }
}

// ---------- 받기 ----------
// fetchBytes(url) → Promise<Uint8Array> (실패하면 reject). decode(bytes) → 글자(UTF-8)
// 돌려주는 값: { ok: true, version, id, bundle } 또는 { ok: false, reason }. id는 목록의 해시(이 묶음을 가리키는 표시)
export async function loadRemote({ fetchBytes, decode, subtle, base, api, serverVersion, page, publicKey }) {
  const dir = apiDirUrl(base, api);
  const name = bundleName(page);
  if (dir === null || name === null) return { ok: false, reason: 'config' };
  if (!isPublicKeyText(publicKey)) return { ok: false, reason: 'no_key' };
  if (!subtle) return { ok: false, reason: 'no_crypto' };
  let manifestBytes;
  let sigBytes;
  try {
    [manifestBytes, sigBytes] = await Promise.all([fetchBytes(dir + 'manifest.json'), fetchBytes(dir + 'manifest.sig')]);
  } catch (e) {
    return { ok: false, reason: 'fetch_manifest' };
  }
  if (manifestBytes.length > MAX_MANIFEST_BYTES || sigBytes.length > 200) return { ok: false, reason: 'manifest_size' };
  if (!(await verifySignature(subtle, publicKey, manifestBytes, decode(sigBytes)))) return { ok: false, reason: 'signature' };
  const m = parseManifest(decode(manifestBytes), { api, serverVersion, page });
  if (!m.ok) return m;
  let bundleBytes;
  try {
    bundleBytes = await fetchBytes(dir + m.file.name);
  } catch (e) {
    return { ok: false, reason: 'fetch_bundle' };
  }
  if (bundleBytes.length !== m.file.size) return { ok: false, reason: 'bundle_size' };
  let hash;
  try {
    hash = await sha256Base64(subtle, bundleBytes);
  } catch (e) {
    return { ok: false, reason: 'no_crypto' };
  }
  if (hash !== m.file.sha256) return { ok: false, reason: 'bundle_hash' };
  const bundle = parseBundle(decode(bundleBytes), page);
  if (bundle === null) return { ok: false, reason: 'bundle_format' };
  return { ok: true, version: m.version, id: await sha256Base64(subtle, manifestBytes), bundle };
}

// ---------- 껍데기 (브라우저) ----------
// env: { document, window, fetch, subtle, setTimeout, clearTimeout, storage, decode, reload }
//   storage: { get(key), set(key, value), remove(key) } (localStorage 감싼 것. 실패하면 throw 해도 된다)
// cfg: { mode: 'on'|'off', base, publicKey, api, serverVersion, page }
// 내장본: 문서 안의 <script type="text/x-chilpari-builtin" data-part="core|page">(실행되지 않는 글)를 차례로 실행한다.
// 결과는 window.chilpariScreen = { source: 'remote'|'builtin', reason, version }에 둔다(진단 화면용, 서버로 보내지 않는다).
export function boot(env, cfg) {
  const once = createOnce();
  const doc = env.document;
  const win = env.window;
  let timer = null;

  const unhide = () => {
    const w = doc.getElementById('chilpari-wait');
    if (w && w.parentNode) w.parentNode.removeChild(w);
  };
  const runScript = (text) => {
    const s = doc.createElement('script');
    s.textContent = text;
    doc.body.appendChild(s);
  };

  const builtin = (reason) => {
    if (!once.decide('builtin')) return false;
    if (timer !== null) env.clearTimeout(timer);
    win.chilpariScreen = { source: 'builtin', reason, version: cfg.serverVersion };
    unhide();
    const parts = doc.querySelectorAll('script[type="text/x-chilpari-builtin"]');
    for (let i = 0; i < parts.length; i++) runScript(parts[i].textContent);
    return true;
  };

  const remote = (r) => {
    // 내장본의 자리: 스타일은 가림 스타일(chilpari-wait) 바로 앞, 화면 틀은 body 처음부터 표시(chilpari-screen-end)까지.
    // 이 자리만 걷어 낸다(구글이 페이지에 넣었을 수 있는 다른 것은 건드리지 않는다). 자리를 못 찾으면 내장본
    const wait = doc.getElementById('chilpari-wait');
    const style = wait ? wait.previousElementSibling : null;
    const end = doc.getElementById('chilpari-screen-end');
    if (!style || String(style.tagName).toLowerCase() !== 'style' || !end || end.parentNode !== doc.body) return builtin('config');
    if (!once.decide('remote')) return false;
    if (timer !== null) env.clearTimeout(timer);
    style.parentNode.removeChild(style);
    while (doc.body.firstChild && doc.body.firstChild !== end) doc.body.removeChild(doc.body.firstChild);
    doc.body.removeChild(end);
    const inert = doc.querySelectorAll('script[type="text/x-chilpari-builtin"]');
    for (let i = 0; i < inert.length; i++) if (inert[i].parentNode) inert[i].parentNode.removeChild(inert[i]);
    const st = doc.createElement('style');
    st.textContent = r.bundle.css;
    wait.parentNode.insertBefore(st, wait);
    doc.body.insertAdjacentHTML('afterbegin', r.bundle.html);
    win.chilpariScreen = { source: 'remote', reason: '', version: r.version };
    unhide();
    let marked = true;
    try {
      env.storage.set(BAD_STORE_KEY, r.id); // 끝까지 돌면 지운다. 남아 있으면 다음에 이 묶음을 건너뛴다
    } catch (e) {
      marked = false;
    }
    win[OK_FLAG] = false;
    runScript(r.bundle.core + '\n;window.' + OK_FLAG + ' = "core";');
    if (win[OK_FLAG] === 'core') runScript(r.bundle.js + '\n;window.' + OK_FLAG + ' = true;');
    if (win[OK_FLAG] === true) {
      try {
        env.storage.remove(BAD_STORE_KEY);
      } catch (e) {
        // 지우지 못하면 다음에 내장본을 쓸 뿐이다
      }
      return true;
    }
    // 반쯤 실행된 화면 위에 내장본을 또 돌리지 않는다. 표시를 남겼으면 다시 열어 내장본을 띄운다
    // (표시를 남기지 못했으면 다시 열어도 같은 묶음이 돌므로 다시 열지 않는다)
    win.chilpariScreen = { source: 'remote', reason: 'crashed', version: r.version };
    if (marked) env.reload();
    return true;
  };

  if (cfg.mode !== 'on') return builtin('off');
  if (!isPublicKeyText(cfg.publicKey)) return builtin('no_key');
  if (apiDirUrl(cfg.base, cfg.api) === null || bundleName(cfg.page) === null) return builtin('config');
  if (!env.subtle || typeof env.fetch !== 'function' || typeof env.decode !== 'function') return builtin('no_crypto');
  let bad;
  try {
    bad = env.storage.get(BAD_STORE_KEY);
  } catch (e) {
    return builtin('no_storage'); // 깨진 묶음을 기억할 수 없으면 공개 페이지 화면을 쓰지 않는다(다시 열기가 되풀이되지 않게)
  }

  timer = env.setTimeout(() => builtin('timeout'), LOAD_TIMEOUT_MS);
  const fetchBytes = (url) =>
    env.fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache' }).then((res) => {
      if (!res || !res.ok) throw new Error('http');
      return res.arrayBuffer().then((buf) => {
        if (buf.byteLength > MAX_FILE_BYTES) throw new Error('size');
        return new Uint8Array(buf);
      });
    });
  loadRemote({ fetchBytes, decode: env.decode, subtle: env.subtle, base: cfg.base, api: cfg.api, serverVersion: cfg.serverVersion, page: cfg.page, publicKey: cfg.publicKey })
    .then((r) => {
      if (!r.ok) return builtin(r.reason);
      if (bad === r.id) return builtin('crashed_before');
      return remote(r);
    })
    .catch(() => builtin('error'));
  return true;
}

// 브라우저의 window로 boot의 env를 만든다. 없는 기능은 null로 두어 boot가 내장본을 고르게 한다
export function browserEnv(win) {
  return {
    document: win.document,
    window: win,
    fetch: typeof win.fetch === 'function' ? (url, opts) => win.fetch(url, opts) : null,
    subtle: win.crypto && win.crypto.subtle ? win.crypto.subtle : null,
    setTimeout: (f, ms) => win.setTimeout(f, ms),
    clearTimeout: (t) => win.clearTimeout(t),
    storage: {
      get: (k) => win.localStorage.getItem(k),
      set: (k, v) => win.localStorage.setItem(k, v),
      remove: (k) => win.localStorage.removeItem(k),
    },
    decode: typeof win.TextDecoder === 'function' ? (bytes) => new win.TextDecoder('utf-8').decode(bytes) : null,
    reload: () => win.location.reload(),
  };
}
