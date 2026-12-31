// 웹 칠판 입구(공개 페이지 /board/, 2026-12-31 결정)와 앱의 `웹으로 열기` 주소 모양을 시험한다.
// - /board/는 학교 이름 검색어만 공개 학교 목록에 GET으로 보내고, 고른 학교 서버의 ?page=board로 창을 옮긴다.
// - 앱의 `웹으로 열기`는 웹 보드가 이미 읽는 조각(#t=&g=&c=, core/handover-move.js)을 그대로 쓴다.
// 학교·주소는 모두 가짜 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { BOARD_FILES, BOARD_OUT, buildBoardEntry, buildPublicPages, readDirectoryUrl, readPublicSources } from './build-public-pages.mjs';
import { parseBoardFragment, boardForwardUrl } from '../core/handover-move.js';

const PUB = readPublicSources();
const FILES = buildPublicPages(PUB);
const BOARD_JS = PUB.board['board.js'];
const EXEC = (id) => `https://script.google.com/macros/s/${id}/exec`;
const DIR = EXEC('EXAMPLE_DIRECTORY_0123456789');
const SCHOOL = EXEC('EXAMPLE_SCHOOL_A_0123456789');
const SCHOOL_B = 'https://script.google.com/a/macros/example.kr/s/' + 'B'.repeat(30) + '/exec'; // 학교(Workspace) 계정 주소 모양

function loadApi() {
  const ctx = {};
  vm.runInNewContext(BOARD_JS, ctx, { filename: 'board.js' });
  return ctx.chilpariBoardEntry;
}

test('웹 칠판 입구: 사이트에 /board/ 네 파일이 생기고, 공개 학교 목록 주소는 server/Directory.js의 한 줄에서 읽는다', () => {
  for (const p of [BOARD_OUT, 'board/board.js', 'board/board.css', 'board/config.js']) assert.equal(typeof FILES[p], 'string', p);
  const url = readDirectoryUrl(PUB.directoryJs);
  assert.equal(FILES['board/config.js'].split('\n')[1], `var CHILPARI_DIRECTORY_URL = '${url}';`);
  // 저장소의 손으로 쓴 파일에는 웹앱 주소가 없다(주소는 빌드가 끼운다)
  for (const name of BOARD_FILES) assert.ok(!/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec/.test(PUB.board[name]), name);
});

test('웹 칠판 입구: 목록 주소 읽기와 config.js 만들기 (표 기반)', () => {
  const rows = [
    [`const DIRECTORY_URL = '${DIR}'; // gitleaks:allow`, DIR],
    ["const DIRECTORY_URL = ''; // gitleaks:allow", ''],
    [`const DIRECTORY_URL = '${SCHOOL_B}';`, SCHOOL_B],
  ];
  for (const [src, want] of rows) assert.equal(readDirectoryUrl(src), want, src);
  assert.throws(() => readDirectoryUrl('// 없음'), /DIRECTORY_URL/);
  assert.throws(() => readDirectoryUrl("const DIRECTORY_URL = 'https://evil.example/exec';"), /웹앱 주소 모양/);
  assert.throws(() => readDirectoryUrl("const DIRECTORY_URL = 'x\\'; alert(1); //';"), /웹앱 주소 모양/);
  const empty = buildBoardEntry({ board: PUB.board, directoryUrl: '' });
  assert.match(empty['board/config.js'], /var CHILPARI_DIRECTORY_URL = '';/);
  assert.throws(() => buildBoardEntry({ board: { ...PUB.board, 'board.js': undefined }, directoryUrl: '' }), /board\.js/);
});

test('웹 칠판 입구 페이지: 자기 스크립트만, 연결은 구글 웹앱(목록 검색)뿐, 인라인 스크립트·스타일·이벤트 속성 없음', () => {
  const html = FILES[BOARD_OUT];
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.match(html, /<html lang="ko">/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src https:\/\/script\.google\.com https:\/\/script\.googleusercontent\.com; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'"/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.deepEqual(scripts.map((m) => /src="([^"]+)"/.exec(m[1])[1]), ['config.js', 'board.js']);
  for (const m of scripts) assert.equal(m[2], '', '인라인 스크립트 없음');
  assert.ok(!/\son[a-z]+=|style="|<iframe|<object|<embed/i.test(html));
  assert.ok(!/\{\{|<body>\n<!--/.test(html), '틀 표시·설명 주석이 남지 않는다');
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  // 위 메뉴는 다른 페이지와 같고 설치 칸에 속한다
  assert.match(html, /<a href="\.\.\/install\/" aria-current="true">설치<\/a>/);
  // 화면 요소: 검색 폼·결과·상태·지난번 학교
  for (const id of ['find', 'q', 'go', 'status', 'results', 'last', 'last-name', 'last-open']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /학년 → 반/);
});

test('웹 칠판 입구: 소개·설치 페이지에서 `앱 없이 웹으로 쓰기`로 이어진다', () => {
  assert.ok(FILES['index.html'].includes('href="board/"'));
  assert.ok(FILES['install/index.html'].includes('href="../board/"'));
  assert.match(FILES['install/index.html'], /앱 없이 웹으로 쓰기/);
});

test('board.js: 오래된 칠판 브라우저에서도 도는 스크립트(모듈·?.·??·replaceAll 없음), 보내는 곳은 fetch 한 번뿐', () => {
  assert.doesNotThrow(() => new vm.Script(BOARD_JS));
  assert.ok(!/^\s*(import|export)\b/m.test(BOARD_JS), '모듈 문법 없음');
  const code = BOARD_JS.replace(/\/\/[^\n]*/g, '');
  assert.ok(!/\?\.|\?\?|replaceAll|XMLHttpRequest|sendBeacon|WebSocket|\.innerHTML|document\.write/.test(code));
  assert.equal((code.match(/fetch\(/g) || []).length, 1);
});

test('board.js 규칙: 검색어 다듬기·검색 주소·웹 칠판 주소 (표 기반)', () => {
  const api = loadApi();
  const q = [
    ['', null], [' 샘 ', null], ['샘플', '샘플'], ['  샘플중학교 ', '샘플중학교'],
    ['가'.repeat(25), '가'.repeat(20)], [null, null], [12, null],
  ];
  for (const [raw, want] of q) assert.equal(api.normalizeQuery(raw), want, String(raw));
  assert.equal(api.searchUrl(DIR, ' 샘플 중 '), `${DIR}?q=${encodeURIComponent('샘플 중')}`);
  assert.equal(api.searchUrl(DIR, '샘'), null);
  assert.equal(api.searchUrl('', '샘플'), null, '목록 준비 중');
  assert.equal(api.searchUrl('https://evil.example/exec', '샘플'), null);
  const b = [
    [SCHOOL, `${SCHOOL}?page=board`],
    [SCHOOL_B, `${SCHOOL_B}?page=board`],
    ['https://evil.example/macros/s/EXAMPLE_0123456789/exec', null],
    ['http://script.google.com/macros/s/EXAMPLE_0123456789/exec', null],
    [`${SCHOOL}?x=1`, null],
    [`${SCHOOL}#t=1`, null],
    ['javascript:alert(1)', null],
    [undefined, null],
  ];
  for (const [u, want] of b) assert.equal(api.boardUrl(u), want, String(u));
});

test('board.js 규칙: 목록 응답 읽기는 학교 서버 주소 모양이 아닌 줄을 버리고 글자를 다듬는다', () => {
  const api = loadApi();
  const r = api.parseSearch({
    ok: true,
    more: true,
    schools: [
      { code: '1000001', name: '샘플중학교', region: 'OO교육청', kind: '중학교', url: SCHOOL },
      { name: '가짜중학교', region: 'OO교육청', kind: '중학교', url: 'https://evil.example/exec' },
      { name: '', url: SCHOOL },
      null,
      { name: ' 샘플고등학교\u0007 ', region: 7, url: SCHOOL_B },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.more, true);
  assert.deepEqual(JSON.parse(JSON.stringify(r.schools)), [
    { name: '샘플중학교', region: 'OO교육청', kind: '중학교', url: SCHOOL },
    { name: '샘플고등학교', region: '', kind: '', url: SCHOOL_B },
  ]);
  assert.equal(api.schoolMeta(r.schools[0]), 'OO교육청 · 중학교');
  assert.equal(api.schoolMeta(r.schools[1]), '');
  for (const bad of [null, {}, { ok: false, error: 'bad_request' }, { ok: true }, { ok: true, schools: 'x' }]) assert.equal(api.parseSearch(bad).ok, false);
  const many = api.parseSearch({ ok: true, schools: Array.from({ length: 30 }, (_, i) => ({ name: `샘플${i}`, url: SCHOOL })) });
  assert.equal(many.schools.length, api.MAX_SCHOOLS);
  // 지난번 학교
  assert.deepEqual(JSON.parse(JSON.stringify(api.parseLast(api.serializeLast({ name: '샘플중학교', url: SCHOOL })))), { name: '샘플중학교', url: SCHOOL });
  for (const bad of ['', 'x', 'null', '{"name":"a","url":"https://evil.example/exec"}', '{"url":"' + SCHOOL + '"}']) assert.equal(api.parseLast(bad), null, bad);
});

// ---- 화면 흐름: 아주 작은 가짜 문서 ----
function fakeDoc(ids) {
  const els = {};
  const make = (tag) => {
    const el = {
      tagName: tag, kids: [], textContent: '', className: '', hidden: false, disabled: false, value: '', href: '', type: '', listeners: {},
      get firstChild() { return this.kids[0] || null; },
      appendChild(c) { this.kids.push(c); return c; },
      removeChild(c) { this.kids.splice(this.kids.indexOf(c), 1); return c; },
      addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
      fire(type) { const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; for (const fn of this.listeners[type] || []) fn(ev); return ev; },
    };
    return el;
  };
  for (const id of ids) els[id] = make('div');
  if (els.last) els.last.hidden = true; // 페이지에서 hidden으로 시작한다
  return { els, document: { getElementById: (id) => els[id] || null, createElement: make } };
}

const IDS = ['find', 'q', 'go', 'status', 'results', 'last', 'last-name', 'last-open'];
const tick = () => new Promise((r) => setImmediate(r));

test('board.js 흐름: 찾기 → 목록 GET 한 번(쿠키·리퍼러 없이) → 학교를 누르면 기억하고 ?page=board로 옮긴다', async () => {
  const api = loadApi();
  const { els, document } = fakeDoc(IDS);
  const calls = [];
  const assigned = [];
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  const fetch = (url, opts) => {
    calls.push({ url, opts });
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, more: false, schools: [{ name: '샘플중학교', region: 'OO교육청', kind: '중학교', url: SCHOOL }] }) });
  };
  api.start({ document, location: { assign: (u) => assigned.push(u) }, fetch, storage, directoryUrl: DIR });
  assert.equal(els.last.hidden, true, '처음에는 지난번 학교가 없다');
  els.q.value = '샘';
  const ev0 = els.find.fire('submit');
  assert.equal(ev0.defaultPrevented, true);
  assert.equal(calls.length, 0, '두 글자 미만은 보내지 않는다');
  assert.equal(els.status.textContent, api.TEXT.tooShort);
  els.q.value = '샘플';
  els.find.fire('submit');
  els.find.fire('submit'); // 찾는 중에 또 눌러도 한 번만
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${DIR}?q=${encodeURIComponent('샘플')}`);
  assert.equal(calls[0].opts.credentials, 'omit');
  assert.equal(calls[0].opts.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].opts.method, 'GET');
  assert.equal(els.results.kids.length, 1);
  const button = els.results.kids[0].kids[0];
  assert.equal(button.kids[0].textContent, '샘플중학교');
  assert.equal(button.kids[1].textContent, 'OO교육청 · 중학교');
  assert.equal(els.go.disabled, false);
  button.fire('click');
  assert.deepEqual(assigned, [`${SCHOOL}?page=board`]);
  assert.deepEqual(JSON.parse(store.get(api.LAST_KEY)), { name: '샘플중학교', url: SCHOOL });

  // 다시 열면 지난번 학교 단추가 보인다
  const again = fakeDoc(IDS);
  const assigned2 = [];
  api.start({ document: again.document, location: { assign: (u) => assigned2.push(u) }, fetch, storage, directoryUrl: DIR });
  assert.equal(again.els.last.hidden, false);
  assert.equal(again.els['last-name'].textContent, '샘플중학교');
  assert.equal(again.els['last-open'].href, `${SCHOOL}?page=board`);
  again.els['last-open'].fire('click');
  assert.deepEqual(assigned2, [`${SCHOOL}?page=board`]);
});

test('board.js 흐름: 목록에 닿지 못함·빈 결과·목록 준비 중', async () => {
  const api = loadApi();
  const run = async (fetch, directoryUrl = DIR) => {
    const { els, document } = fakeDoc(IDS);
    api.start({ document, location: { assign() { throw new Error('옮기지 않아야 한다'); } }, fetch, storage: null, directoryUrl });
    els.q.value = '샘플';
    els.find.fire('submit');
    await tick();
    await tick();
    return els;
  };
  let els = await run(() => Promise.reject(new Error('net')));
  assert.equal(els.status.textContent, api.TEXT.failed);
  assert.equal(els.go.disabled, false, '다시 찾을 수 있다');
  els = await run(() => Promise.resolve({ ok: false }));
  assert.equal(els.status.textContent, api.TEXT.failed);
  els = await run(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, schools: [] }) }));
  assert.equal(els.status.textContent, api.TEXT.none);
  let fetched = false;
  els = await run(() => { fetched = true; return Promise.reject(new Error('x')); }, '');
  assert.equal(fetched, false);
  assert.equal(els.status.textContent, api.TEXT.notReady);
  assert.equal(els.last.hidden, true);
});

test('앱의 `웹으로 열기` 주소는 웹 보드가 읽는 조각 모양과 같다 (WebBoardLink.kt ↔ core/handover-move.js)', () => {
  const kt = readFileSync(new URL('../android/app/src/main/kotlin/kr/chilpari/board/host/WebBoardLink.kt', import.meta.url), 'utf8');
  assert.ok(kt.includes('return "$page#t=$token&g=$grade&c=$klass"'), 'Kotlin이 만드는 모양');
  const token = '0a'.repeat(32); // 가짜 토큰(소문자 16진수 64자)
  const url = `${SCHOOL}?page=board#t=${token}&g=3&c=7`;
  assert.equal(boardForwardUrl(SCHOOL, token, 3, 7), url, '데이터 이전의 [새 주소로 열기]와 같은 주소');
  assert.deepEqual(parseBoardFragment(url.slice(url.indexOf('#'))), { token, grade: 3, class: 7 });
  // 웹 보드는 그 조각을 읽어 저장하고 주소창에서 지운다
  const board = readFileSync(new URL('../server/BoardPage.html', import.meta.url), 'utf8');
  assert.match(board, /function takeBoardHandoff\(done\)[\s\S]*?boardMoveFragment\(hash\)[\s\S]*?applySettings\(checked\.settings\)[\s\S]*?google\.script\.history\.replace\(null, \{ page: 'board' \}, ''\)/);
});

test('빈 결과 안내는 앱의 학교 고르기와 같은 말이고, 학교 등록을 마친 학교만 나온다고 알린다 (2026-12-31 현장)', () => {
  const api = loadApi();
  const xml = readFileSync(new URL('../android/app/src/main/res/values/pairing_strings.xml', import.meta.url), 'utf8');
  const app = /<string name="pairing_school_empty">([^<]*)<\/string>/.exec(xml)[1];
  assert.equal(api.TEXT.none, app);
  assert.match(api.TEXT.none, /학교 등록을 마친 학교만 검색됩니다/);
  assert.match(api.TEXT.none, /학교 담당 선생님께/);
});
