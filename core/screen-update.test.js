import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { fakeScreenDom } from '../tools/fake-screen-dom.mjs';
import {
  apiDirUrl, base64ToBytes, boot, browserEnv, bytesToBase64, createOnce, isBaseUrl, isPublicKeyText, loadRemote, parseBundle, parseManifest,
  verifySignature, versionAtLeast, BAD_STORE_KEY, LOAD_TIMEOUT_MS, MAX_FILE_BYTES,
} from './screen-update.js';

const subtle = globalThis.crypto.subtle;
const BASE = 'https://example.github.io/chilpari/';
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder('utf-8').decode(b);

// 시험 안에서만 만드는 일회용 키 (진짜 서명 키가 아니다)
function testKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return { privateKey, pub: raw.toString('base64') };
}
const KEY = testKey();
const OTHER = testKey();
const sigOf = (text, key = KEY.privateKey) => sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
const sha = (text) => createHash('sha256').update(text).digest('base64');

function site({ page = 'board', version = '0.1.0', api = 1, bundle = null, key = KEY.privateKey, js = 'window.drawn = "remote";' } = {}) {
  const b = bundle ?? JSON.stringify({ format: 1, page, css: 'body{}', html: '<main id="x"></main>', core: 'var core_ = 1;', js });
  const manifest = JSON.stringify({ format: 1, api, version, files: { [`${page}.json`]: { sha256: sha(b), size: Buffer.byteLength(b) } } });
  return { [`${BASE}api${api}/manifest.json`]: manifest, [`${BASE}api${api}/manifest.sig`]: sigOf(manifest, key), [`${BASE}api${api}/${page}.json`]: b };
}

// ---------- 모양 ----------
test('base64: 왕복과 틀린 모양', () => {
  for (const n of [0, 1, 2, 3, 4, 5, 64, 65]) {
    const bytes = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);
    const s = bytesToBase64(bytes);
    assert.equal(s, Buffer.from(bytes).toString('base64'));
    assert.deepEqual([...base64ToBytes(s)], [...bytes]);
  }
  for (const bad of ['abc', 'a===', '!!!!', null, 12]) assert.equal(base64ToBytes(bad), null, String(bad));
});

test('공개키 모양: P-256 점 65바이트(0x04로 시작)만. 자리표시자(\'\')는 아니다', () => {
  assert.equal(isPublicKeyText(KEY.pub), true);
  assert.equal(isPublicKeyText(''), false);
  assert.equal(isPublicKeyText(Buffer.alloc(65, 3).toString('base64')), false, '0x04로 시작하지 않음');
  assert.equal(isPublicKeyText(Buffer.alloc(64, 4).toString('base64')), false);
});

test('공개 페이지 주소와 API 폴더: https, /로 끝남, 쿼리·조각 없음', () => {
  assert.equal(apiDirUrl(BASE, 1), `${BASE}api1/`);
  assert.equal(apiDirUrl('https://example.github.io/', 12), 'https://example.github.io/api12/');
  for (const bad of ['http://example.github.io/chilpari/', 'https://example.github.io/chilpari', 'https://example.github.io/c/?k=1', 'https://example.github.io/c/#k', '', null]) {
    assert.equal(isBaseUrl(bad), false, String(bad));
    assert.equal(apiDirUrl(bad, 1), null);
  }
  for (const api of [0, -1, 1.5, '1', null]) assert.equal(apiDirUrl(BASE, api), null, String(api));
});

test('버전 비교: 같거나 새로우면 true, 모양이 틀리면 false', () => {
  const table = [['0.1.0', '0.1.0', true], ['0.2.0', '0.1.9', true], ['1.0.0', '0.9.9', true], ['0.1.0', '0.1.1', false], ['0.10.0', '0.9.0', true], ['x', '0.1.0', false], ['0.1.0', null, false]];
  for (const [a, b, want] of table) assert.equal(versionAtLeast(a, b), want, `${a} >= ${b}`);
});

// ---------- 목록 ----------
test('목록 검사: 모양·API·내장본보다 오래됨·묶음 칸을 표로 확인한다', () => {
  const file = { sha256: sha('x'), size: 10 };
  const m = (o) => JSON.stringify({ format: 1, api: 1, version: '0.1.0', files: { 'board.json': file }, ...o });
  const opts = { api: 1, serverVersion: '0.1.0', page: 'board' };
  const table = [
    [m({}), true, ''],
    [m({ version: '0.2.0' }), true, ''],
    ['{', false, 'manifest_json'],
    ['[]', false, 'manifest_format'],
    [m({ format: 2 }), false, 'manifest_format'],
    [m({ api: 2 }), false, 'manifest_api'],
    [m({ version: '0.0.9' }), false, 'older_than_builtin'],
    [m({ version: 'v1' }), false, 'manifest_version'],
    [m({ files: {} }), false, 'manifest_file'],
    [m({ files: { 'board.json': { sha256: 'abc', size: 10 } } }), false, 'manifest_file'],
    [m({ files: { 'board.json': { ...file, size: MAX_FILE_BYTES + 1 } } }), false, 'manifest_file'],
    [m({ files: { 'board.json': { ...file, size: 0 } } }), false, 'manifest_file'],
    ['x'.repeat(5000), false, 'manifest_size'],
  ];
  for (const [text, ok, reason] of table) {
    const r = parseManifest(text, opts);
    assert.equal(r.ok, ok, text.slice(0, 80));
    if (!ok) assert.equal(r.reason, reason, text.slice(0, 80));
  }
  assert.deepEqual(parseManifest(m({}), opts).file, { name: 'board.json', ...file });
  assert.equal(parseManifest(m({}), { ...opts, page: 'teacher' }).ok, false, '교사용 묶음이 없다');
  assert.equal(parseManifest(m({}), { ...opts, page: 'approve' }).ok, false, '모르는 화면');
  assert.equal(parseManifest(m({ files: Object.create({ 'board.json': file }) }), opts).ok, false);
});

test('묶음 검사: 화면 이름이 맞고 css·html·core·js가 글자여야 한다', () => {
  const b = (o) => JSON.stringify({ format: 1, page: 'board', css: '', html: '', core: 'c', js: 'j', ...o });
  assert.deepEqual(parseBundle(b({}), 'board'), { css: '', html: '', core: 'c', js: 'j' });
  assert.equal(parseBundle(b({}), 'teacher'), null);
  assert.equal(parseBundle(b({ js: 1 }), 'board'), null);
  assert.equal(parseBundle(b({ js: '' }), 'board'), null);
  assert.equal(parseBundle(b({ format: 2 }), 'board'), null);
  assert.equal(parseBundle('nope', 'board'), null);
});

// ---------- 서명 ----------
test('서명 확인: 맞는 키·글이면 true, 다른 키·바뀐 글·틀린 서명·자리표시자 공개키면 false', async () => {
  const text = enc('{"a":1}');
  const sig = sigOf('{"a":1}');
  assert.equal(await verifySignature(subtle, KEY.pub, text, sig), true);
  assert.equal(await verifySignature(subtle, KEY.pub, text, sig + '\n'), true, '끝 줄바꿈은 괜찮다');
  assert.equal(await verifySignature(subtle, OTHER.pub, text, sig), false);
  assert.equal(await verifySignature(subtle, KEY.pub, enc('{"a":2}'), sig), false);
  assert.equal(await verifySignature(subtle, KEY.pub, text, 'AAAA'), false);
  assert.equal(await verifySignature(subtle, KEY.pub, text, sigOf('{"a":1}', OTHER.privateKey)), false);
  assert.equal(await verifySignature(subtle, '', text, sig), false);
  assert.equal(await verifySignature({ importKey: () => { throw new Error('x'); } }, KEY.pub, text, sig), false, '도구 오류는 false');
});

// ---------- 받기 ----------
function fetcher(files, log = []) {
  return (url) => {
    log.push(url);
    return Object.prototype.hasOwnProperty.call(files, url) ? Promise.resolve(enc(files[url])) : Promise.reject(new Error('404'));
  };
}
const remoteOpts = (files, o = {}) => ({ fetchBytes: fetcher(files), decode: dec, subtle, base: BASE, api: 1, serverVersion: '0.1.0', page: 'board', publicKey: KEY.pub, ...o });

test('받기: 서명·해시가 맞으면 묶음을 돌려주고, 하나라도 틀리면 이유를 돌려준다', async () => {
  const good = site();
  const r = await loadRemote(remoteOpts(good));
  assert.equal(r.ok, true);
  assert.equal(r.version, '0.1.0');
  assert.equal(r.bundle.js, 'window.drawn = "remote";');
  assert.equal(r.id, sha(good[`${BASE}api1/manifest.json`]));

  const tamperedBundle = { ...good, [`${BASE}api1/board.json`]: good[`${BASE}api1/board.json`].replace('remote', 'evil!!') };
  assert.equal((await loadRemote(remoteOpts(tamperedBundle))).reason, 'bundle_hash');
  const longer = { ...good, [`${BASE}api1/board.json`]: good[`${BASE}api1/board.json`] + ' ' };
  assert.equal((await loadRemote(remoteOpts(longer))).reason, 'bundle_size');
  const otherSigner = site({ key: OTHER.privateKey });
  assert.equal((await loadRemote(remoteOpts(otherSigner))).reason, 'signature');
  const tamperedManifest = { ...good, [`${BASE}api1/manifest.json`]: good[`${BASE}api1/manifest.json`].replace('0.1.0', '9.9.9') };
  assert.equal((await loadRemote(remoteOpts(tamperedManifest))).reason, 'signature');
  assert.equal((await loadRemote(remoteOpts(site({ version: '0.0.1' })))).reason, 'older_than_builtin', '내장본보다 오래된 화면은 쓰지 않는다(되돌리기 공격)');
  assert.equal((await loadRemote(remoteOpts({}))).reason, 'fetch_manifest');
  const noBundle = { ...good };
  delete noBundle[`${BASE}api1/board.json`];
  assert.equal((await loadRemote(remoteOpts(noBundle))).reason, 'fetch_bundle');
  assert.equal((await loadRemote(remoteOpts(good, { publicKey: '' }))).reason, 'no_key');
  assert.equal((await loadRemote(remoteOpts(good, { subtle: null }))).reason, 'no_crypto');
  assert.equal((await loadRemote(remoteOpts(good, { page: 'teacher' }))).reason, 'manifest_file', '목록에 교사용 묶음이 없다');
  assert.equal((await loadRemote(remoteOpts(good, { base: 'http://x/' }))).reason, 'config');
  // 서버의 API 버전에 맞는 폴더만 묻는다
  const api2 = site({ api: 2 });
  assert.equal((await loadRemote(remoteOpts(api2))).reason, 'fetch_manifest');
  assert.equal((await loadRemote(remoteOpts(api2, { api: 2 }))).ok, true);
  // 다른 폴더의 서명된 목록을 옮겨 와도 api 칸이 달라 쓰지 않는다
  const moved = { [`${BASE}api1/manifest.json`]: api2[`${BASE}api2/manifest.json`], [`${BASE}api1/manifest.sig`]: api2[`${BASE}api2/manifest.sig`], [`${BASE}api1/board.json`]: api2[`${BASE}api2/board.json`] };
  assert.equal((await loadRemote(remoteOpts(moved))).reason, 'manifest_api');
});

test('받기: 공개 페이지에는 /api<N>/ 아래 파일 주소만 묻는다 (학교 값이 주소에 없다)', async () => {
  const log = [];
  await loadRemote({ ...remoteOpts(site()), fetchBytes: fetcher(site(), log) });
  assert.deepEqual(log.sort(), [`${BASE}api1/board.json`, `${BASE}api1/manifest.json`, `${BASE}api1/manifest.sig`]);
});

// ---------- 한 번만 ----------
test('createOnce: 처음 정한 것만 true, 그 뒤 무엇이 와도 false', () => {
  const o = createOnce();
  assert.equal(o.chosen, null);
  assert.equal(o.decide('builtin'), true);
  assert.equal(o.decide('builtin'), false, '받기 실패와 시간 초과가 함께 와도 한 번');
  assert.equal(o.decide('remote'), false);
  assert.equal(o.chosen, 'builtin');
});

// ---------- 껍데기 (가짜 브라우저) ----------
function fakeBrowser({ files = site(), stored = {}, storageFails = false, storageSetFails = false, subtleImpl = subtle, fetchImpl, noDecode = false } = {}) {
  const ctx = vm.createContext({});
  const win = vm.runInContext('this', ctx);
  win.window = win;
  const ran = [];
  const timers = [];
  const fetchLog = [];
  const store = { ...stored };
  let reloads = 0;
  const dom = fakeScreenDom({
    inert: [{ part: 'core', textContent: 'window.drawn = "builtin-core";' }, { part: 'page', textContent: 'window.drawn += "+page";' }],
    onScript(text) {
      ran.push(text);
      try {
        vm.runInContext(text, ctx);
      } catch (e) {
        // 진짜 브라우저처럼 스크립트 오류는 삽입한 쪽으로 오지 않는다
      }
    },
  });
  const doc = dom.document;
  const env = {
    document: doc,
    window: win,
    fetch: fetchImpl ?? ((url, opts) => {
      fetchLog.push({ url, opts });
      return Object.prototype.hasOwnProperty.call(files, url)
        ? Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(enc(files[url]).buffer) })
        : Promise.resolve({ ok: false, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
    }),
    subtle: subtleImpl,
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: (t) => { if (timers[t - 1]) timers[t - 1].cleared = true; },
    storage: {
      get: (k) => { if (storageFails) throw new Error('blocked'); return store[k] ?? null; },
      set: (k, v) => { if (storageFails || storageSetFails) throw new Error('blocked'); store[k] = v; },
      remove: (k) => { delete store[k]; },
    },
    decode: noDecode ? null : dec,
    reload: () => { reloads++; },
  };
  return { env, win, doc, dom, ran, timers, fetchLog, store, reloads: () => reloads, fire: () => timers.filter((t) => !t.cleared).forEach((t) => t.f()) };
}
const CFG = { mode: 'on', base: BASE, publicKey: KEY.pub, api: 1, serverVersion: '0.1.0', page: 'board' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 껍데기가 정할 때까지 기다린다(진짜 WebCrypto라 시험이 몰리면 느릴 수 있다). b가 없으면 잠깐만
async function settle(b) {
  const until = Date.now() + 5000;
  while (b && !b.win.chilpariScreen && Date.now() < until) await sleep(5);
  await sleep(20);
}

test('껍데기: 꺼짐·공개키 자리표시자·서명 도구 없음·저장소 막힘이면 묻지 않고 곧바로 내장본 (core → 화면 JS 순서)', async () => {
  const cases = [
    [{}, { ...CFG, mode: 'off' }, 'off'],
    [{}, { ...CFG, publicKey: '' }, 'no_key'],
    [{ subtleImpl: null }, CFG, 'no_crypto'],
    [{ noDecode: true }, CFG, 'no_crypto'],
    [{ storageFails: true }, CFG, 'no_storage'],
    [{}, { ...CFG, base: 'http://x/' }, 'config'],
    [{}, { ...CFG, page: 'approve' }, 'config'],
  ];
  for (const [opts, cfg, reason] of cases) {
    const b = fakeBrowser(opts);
    boot(b.env, cfg);
    assert.equal(b.win.drawn, 'builtin-core+page', reason);
    assert.equal(b.win.chilpariScreen.source, 'builtin');
    assert.equal(b.win.chilpariScreen.reason, reason);
    assert.equal(b.fetchLog.length, 0, `${reason}: 공개 페이지에 묻지 않는다`);
    assert.equal(b.timers.length, 0);
    assert.equal(b.doc.getElementById('chilpari-wait'), null, '가림을 걷는다');
    assert.equal(b.dom.head.kids[0], b.dom.style, '내장본 스타일은 그대로');
    assert.ok(b.dom.body.kids.includes(b.dom.end), '내장본 틀은 그대로');
  }
});

test('껍데기: 서명된 화면을 받으면 내장본을 걷어 내고 공개 페이지 화면만 한 번 실행한다', async () => {
  const b = fakeBrowser();
  boot(b.env, CFG);
  assert.equal(b.win.drawn, undefined, '정하기 전에는 아무것도 실행하지 않는다');
  assert.equal(b.timers[0].ms, LOAD_TIMEOUT_MS);
  await settle(b);
  assert.equal(b.win.drawn, 'remote');
  assert.deepEqual(b.win.chilpariScreen, { source: 'remote', reason: '', version: '0.1.0' });
  assert.deepEqual(b.dom.head.kids.map((el) => el.textContent), ['body{}'], '내장본 스타일·가림을 걷고 공개 페이지 스타일만');
  const left = b.dom.body.kids.map((el) => el.html ?? el.tagName);
  assert.deepEqual(left, ['<main id="x"></main>', '(서버가 끼워 주는 값)', '(껍데기)', 'SCRIPT', 'SCRIPT'], '내장본 틀·표시·실행되지 않은 글만 걷고 그 밖의 것은 둔다');
  assert.ok(b.timers[0].cleared, '시간 제한을 끈다');
  assert.equal(b.store[BAD_STORE_KEY], undefined, '끝까지 돌았으면 표시를 지운다');
  for (const { url, opts } of b.fetchLog) {
    assert.ok(url.startsWith(`${BASE}api1/`), url);
    assert.equal(opts.credentials, 'omit', '쿠키를 보내지 않는다');
    assert.equal(opts.referrerPolicy, 'no-referrer', '학교 서버 주소가 Referer로 가지 않는다');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.body, undefined);
    assert.equal(opts.headers, undefined, '직접 만든 헤더가 없다');
  }
  b.fire(); // 늦게 온 시간 초과
  await settle();
  assert.equal(b.win.drawn, 'remote', '시간 초과가 뒤늦게 와도 내장본을 또 돌리지 않는다');
  assert.equal(b.ran.filter((t) => t.includes('builtin')).length, 0);
});

test('껍데기: 시간 초과가 먼저면 내장본, 그 뒤에 화면이 도착해도 실행하지 않는다 (예비 전환은 한 번)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const files = site();
  const b = fakeBrowser({ fetchImpl: (url) => gate.then(() => ({ ok: true, arrayBuffer: () => Promise.resolve(enc(files[url]).buffer) })) });
  boot(b.env, CFG);
  b.fire();
  b.fire(); // 시간 초과가 두 번 와도
  assert.equal(b.win.drawn, 'builtin-core+page');
  assert.equal(b.win.chilpariScreen.reason, 'timeout');
  release();
  await settle();
  assert.equal(b.win.drawn, 'builtin-core+page', '늦게 온 공개 페이지 화면은 버린다');
  assert.equal(b.ran.length, 2, '내장본 두 조각만 한 번 실행');
});

test('껍데기: 받기 실패(오류)와 시간 초과가 둘 다 와도 내장본은 한 번만', async () => {
  const b = fakeBrowser({ fetchImpl: () => Promise.reject(new Error('blocked')) });
  boot(b.env, CFG);
  await settle(b);
  assert.equal(b.win.chilpariScreen.reason, 'fetch_manifest');
  b.fire();
  assert.equal(b.ran.length, 2);
  assert.equal(b.win.drawn, 'builtin-core+page');
});

test('껍데기: 서명이 틀리면·내장본보다 오래되면·HTTP 오류면 내장본', async () => {
  for (const [files, reason] of [[site({ key: OTHER.privateKey }), 'signature'], [site({ version: '0.0.9' }), 'older_than_builtin'], [{}, 'fetch_manifest']]) {
    const b = fakeBrowser({ files });
    boot(b.env, CFG);
    await settle(b);
    assert.equal(b.win.chilpariScreen.reason, reason);
    assert.equal(b.win.drawn, 'builtin-core+page');
  }
});

test('껍데기: 공개 페이지 화면이 실행 중에 깨지면 내장본을 겹쳐 돌리지 않고, 표시를 남겨 다시 연다. 다음에는 그 묶음을 건너뛴다', async () => {
  const files = site({ js: 'throw new Error("broken");' });
  const b = fakeBrowser({ files });
  boot(b.env, CFG);
  await settle(b);
  assert.equal(b.reloads(), 1);
  assert.equal(b.win.chilpariScreen.reason, 'crashed');
  assert.ok(!b.ran.some((t) => t.includes('builtin')), '반쯤 실행된 화면 위에 내장본을 돌리지 않는다');
  const id = b.store[BAD_STORE_KEY];
  assert.equal(id, sha(files[`${BASE}api1/manifest.json`]));

  const again = fakeBrowser({ files, stored: { [BAD_STORE_KEY]: id } });
  boot(again.env, CFG);
  await settle(again);
  assert.equal(again.win.chilpariScreen.reason, 'crashed_before');
  assert.equal(again.win.drawn, 'builtin-core+page');
  assert.equal(again.reloads(), 0);

  const fixed = fakeBrowser({ files: site({ js: 'window.drawn = "fixed";' }), stored: { [BAD_STORE_KEY]: id } });
  boot(fixed.env, CFG);
  await settle(fixed);
  assert.equal(fixed.win.drawn, 'fixed', '새 묶음은 다시 시도한다');
  assert.equal(fixed.store[BAD_STORE_KEY], undefined);
});

test('껍데기: 깨진 표시를 저장하지 못하면 다시 열지 않는다 (다시 열기가 되풀이되지 않게)', async () => {
  const b = fakeBrowser({ files: site({ js: 'throw new Error("broken");' }), storageSetFails: true });
  boot(b.env, CFG);
  await settle(b);
  assert.equal(b.reloads(), 0);
});

test('browserEnv: 없는 기능은 null이고, 있는 것은 window의 것을 쓴다', () => {
  const calls = [];
  const win = {
    document: {},
    fetch: (u, o) => calls.push(['fetch', u, o]),
    crypto: { subtle: 'S' },
    setTimeout: (f, ms) => calls.push(['set', ms]),
    clearTimeout: (t) => calls.push(['clear', t]),
    localStorage: { getItem: (k) => `v:${k}`, setItem: (k, v) => calls.push(['setItem', k, v]), removeItem: (k) => calls.push(['removeItem', k]) },
    TextDecoder,
    location: { reload: () => calls.push(['reload']) },
  };
  const env = browserEnv(win);
  assert.equal(env.subtle, 'S');
  env.fetch('u', { a: 1 });
  env.setTimeout(() => {}, 5);
  env.clearTimeout(3);
  assert.equal(env.storage.get('k'), 'v:k');
  env.storage.set('k', 'v');
  env.storage.remove('k');
  assert.equal(env.decode(enc('가')), '가');
  env.reload();
  assert.deepEqual(calls.map((c) => c[0]), ['fetch', 'set', 'clear', 'setItem', 'removeItem', 'reload']);
  const bare = browserEnv({ document: {} });
  assert.equal(bare.fetch, null);
  assert.equal(bare.subtle, null);
  assert.equal(bare.decode, null);
});

test('껍데기: 내장본 자리(가림 바로 앞 스타일, 화면 틀 끝 표시)를 못 찾으면 공개 페이지 화면을 쓰지 않는다', async () => {
  const b = fakeBrowser();
  b.dom.end.id = 'renamed';
  boot(b.env, CFG);
  await settle(b);
  assert.equal(b.win.chilpariScreen.reason, 'config');
  assert.equal(b.win.drawn, 'builtin-core+page');
  const c = fakeBrowser();
  c.dom.head.removeChild(c.dom.style);
  boot(c.env, CFG);
  await settle(c);
  assert.equal(c.win.chilpariScreen.reason, 'config');
});
