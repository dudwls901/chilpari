// 데이터 이전 2·3단계(server/Handover.js, HandoverPage.html)를 가짜 Apps Script로 시험한다 (docs/design-handover.md 6장, 10장).
// 옛 서버에서 묶음을 받아 Node의 WebCrypto로 잠그고 풀어 새 서버에 되살리는 왕복까지 본다. 진짜 구글 창에서 파일이 내려받아지고
// 골라지는지는 사람이 확인한다(needs-device-test). 학교·학생은 가상(샘플중학교, 가명).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto, randomBytes } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';
import { encryptBackup, decryptBackup, KDF_ITER_MIN } from '../core/backup-crypto.js';

const fakeUrl = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const OLD_URL = fakeUrl('O');
const NEW_URL = fakeUrl('N');
const DIR_URL = fakeUrl('D');
const SECRET = 'c'.repeat(64);
const BOARD_TOKEN = 'a'.repeat(64);
const BOARD_HASH = createHash('sha256').update(BOARD_TOKEN).digest('hex');
const HEAD_S = ['학년', '반', '번호', '이름', '표시여부'];
const NOW = '2026-12-30T03:00:00.000Z';
const ROSTER = [['1', '1', '1', '가명하나', ''], ['1', '1', '2', '=가명둘', 'N'], ['1', '2', '1', '가명셋', '']];
const callHeader = () => plain(setup().run('schema_.CALL_COLUMNS'));
const callRow = (seq) => { const r = Array(16).fill(''); r[0] = seq; r[1] = 'x'.repeat(32); r[2] = NOW; r[3] = NOW; return r; };
const setDirectoryUrl = (v) => (src) => src.replace(/^const DIRECTORY_URL = '[^']*';/m, `const DIRECTORY_URL = '${v}';`);

const OLD_PROPS = () => ({
  TEACHER_KEY: TEST_TEACHER_KEY,
  BOARD_TOKEN,
  BOARD_TOKEN_HASH: BOARD_HASH,
  PAIR_LOG: JSON.stringify([{ at: '2026-12-29T10:00+09:00', grade: 1, class: 1, check: '1234', result: 'approved' }]),
  DIRECTORY_CODE: '1234567',
  DIRECTORY_NAME: '샘플중학교',
  DIRECTORY_SECRET: SECRET,
  NEIS_SCHOOL_CODE: '1234567',
  NEIS_OFFICE_CODE: 'Z99',
  NEIS_SCHOOL_KIND: '중학교',
  BELL_SCHEDULE: '{"v":1}',
  NOTICES: '[{"id":"n0123456789","text":"가짜 공지"}]',
  NOTICE_REV: 'abc',
  SEAT_1_1: '{"v":2,"rows":1}',
  WEB_APP_URL: OLD_URL,
  TEACHER_LINK_SHOWN: '1',
  RELEASE_LATEST: '0.2.3',
});

// 옛 서버: 명단·호출 기록(마지막 순번 57)·설정이 있음
function oldServer(opts = {}) {
  const t = setup({
    sheets: [fakeSheet('학생', { header: HEAD_S, data: ROSTER }), fakeSheet('호출', { header: callHeader(), data: [callRow(56), callRow(57)] })],
    props: OLD_PROPS(),
    serverUrl: OLD_URL,
    teacherKey: null,
    ...opts,
  });
  t.run(`nowIso_ = () => '${NOW}'`);
  t.ho = (req) => plain(t.sandbox.handoverRun(req));
  return t;
}

// 새 서버: 사본을 막 만든 시트(시트1만), 웹앱은 배포됨
function newServer(opts = {}) {
  const posts = [];
  let t;
  t = setup({
    sheets: opts.sheets ?? [fakeSheet('시트1')],
    props: opts.props ?? {},
    serverUrl: NEW_URL,
    teacherKey: null,
    patch: { 'Directory.js': setDirectoryUrl(DIR_URL) },
    fetchHandler: (url, options) => {
      if (url.startsWith(NEW_URL + '?')) return { code: 200, body: t.run(`doGet(${JSON.stringify({ parameter: Object.fromEntries(new URL(url).searchParams) })})`).text };
      if (url.startsWith('https://open.neis.go.kr/')) return { code: 200, body: { RESULT: { CODE: 'INFO-200' } } };
      if (url !== DIR_URL) return { code: 404, body: 'Not Found' };
      const body = JSON.parse(options.payload);
      posts.push(body);
      return { code: 200, body: { ok: true, state: 'public', school: { code: body.code, name: '샘플중학교', region: 'OO교육청', kind: '중학교' } } };
    },
    ...(opts.setup ?? {}),
  });
  t.run(`nowIso_ = () => '${NOW}'`);
  t.posts = posts;
  t.ho = (req) => plain(t.sandbox.handoverRun(req));
  t.run('ensureSetup_()'); // 창을 열면 시트를 준비한다
  return t;
}

const lock = (text, password = 'sample-pass-2026') => encryptBackup({ subtle: webcrypto.subtle, randomBytes: (n) => new Uint8Array(randomBytes(n)), text, password, school: '샘플중학교', at: NOW, iter: KDF_ITER_MIN });

test('handoverRun: 편집자가 아니면 어떤 action이든 forbidden', () => {
  const t = oldServer({ email: 'someone@example.com' });
  for (const action of ['state', 'backup', 'backupDone', 'restore', 'reregister', 'link', 'webapp']) assert.deepEqual(t.ho({ action }), { ok: false, error: 'forbidden' }, action);
  assert.equal(t.props.LAST_BACKUP_AT, undefined);
});

test('handoverRun: 모르는 action은 bad_request', () => {
  assert.deepEqual(oldServer().ho({ action: 'take' }), { ok: false, error: 'bad_request' });
  assert.deepEqual(oldServer().ho(null), { ok: false, error: 'bad_request' });
});

test('state: 숫자·학교 이름만, 주소·열쇠·토큰·비밀은 없다', () => {
  const res = oldServer().ho({ action: 'state' });
  assert.equal(res.ok, true);
  assert.equal(res.state.school, '샘플중학교');
  assert.equal(res.state.students, 3);
  assert.equal(res.state.lastBackup, '아직 백업 파일을 받은 적이 없습니다.');
  const text = JSON.stringify(res);
  for (const s of [OLD_URL, TEST_TEACHER_KEY, BOARD_TOKEN, BOARD_HASH, SECRET, '가명']) assert.ok(!text.includes(s), s.slice(0, 10));
});

test('backup: 명단·설정과 마지막 순번을 돌려주고, 새 서버 자신의 값은 넣지 않는다. backupDone이 LAST_BACKUP_AT을 둔다', () => {
  const t = oldServer();
  const res = t.ho({ action: 'backup' });
  assert.equal(res.ok, true);
  const b = res.bundle;
  assert.equal(b.kind, 'backup');
  assert.equal(b.lastSeq, 57);
  assert.deepEqual(b.students, ROSTER);
  for (const k of ['WEB_APP_URL', 'TEACHER_LINK_SHOWN', 'RELEASE_LATEST']) assert.equal(k in b.props, false, k);
  assert.equal(b.props.TEACHER_KEY, TEST_TEACHER_KEY);
  assert.equal(t.props.LAST_BACKUP_AT, undefined, '받기만으로는 기록하지 않는다(창이 파일을 만든 뒤)');
  t.run('Date.now = () => ' + Date.parse(NOW));
  const done = t.ho({ action: 'backupDone' });
  assert.equal(t.props.LAST_BACKUP_AT, String(Date.parse(NOW)));
  assert.equal(done.state.lastBackup, '마지막 백업: 2026-12-30 (오늘)');
  assert.ok(!t.events.some((e) => String(e).includes('가명')), '로그에 명단이 없다');
});

test('왕복: 옛 서버 백업 → 잠금 → 풀기 → 빈 새 서버에 되살리면 명단·설정·순번이 같다', async () => {
  const old = oldServer();
  const file = await lock(JSON.stringify(old.ho({ action: 'backup' }).bundle));
  const opened = await decryptBackup({ subtle: webcrypto.subtle, fileText: file, password: 'sample-pass-2026' });
  assert.equal(opened.ok, true);
  const t = newServer();
  const res = t.ho({ action: 'restore', bundle: JSON.parse(opened.text) });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(res.summary, { school: '샘플중학교', at: NOW, students: 3, classes: 2, boards: 1, seats: 1, links: 0, notices: 1, bells: true, teacherKey: true, boardToken: true, registered: true });
  // 학생 탭: 이름은 작은따옴표를 붙여 쓴다(수식 방지, 시트는 저장값에서 뺀다)
  const sheet = t.list.find((s) => s.getName() === '학생');
  assert.deepEqual(sheet.cells.slice(1, 4).map((r) => r.slice(0, 5)), ROSTER.map((r) => [r[0], r[1], r[2], "'" + r[3], r[4]]));
  // 설정: 옮기는 값은 같고, 공지 번호는 올리고, 새 서버 자신의 값은 그대로
  const oldProps = OLD_PROPS();
  for (const k of ['TEACHER_KEY', 'BOARD_TOKEN', 'BOARD_TOKEN_HASH', 'PAIR_LOG', 'DIRECTORY_CODE', 'DIRECTORY_SECRET', 'NEIS_SCHOOL_CODE', 'BELL_SCHEDULE', 'NOTICES', 'SEAT_1_1']) assert.equal(t.props[k], oldProps[k], k);
  assert.ok(parseInt(t.props.NOTICE_REV, 36) > parseInt('abc', 36));
  assert.equal(t.props.SEQ_FLOOR, '57');
  assert.notEqual(t.props.WEB_APP_URL, OLD_URL, '옛 주소는 가져오지 않는다');
  assert.equal(t.cache.LAST_SEQ, '57');
  // 순번: 새 서버의 첫 호출은 58, 호출이 없을 때 칠판이 받는 lastSeq는 57(칠판 커서와 같아 다시 받지 않는다)
  delete t.cache.LAST_SEQ;
  assert.equal(t.run("lastSeqOf_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName('호출'))"), 57);
  const sent = plain(t.run(`sendCall('${TEST_TEACHER_KEY}', { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' })`));
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal(t.list.find((s) => s.getName() === '호출').cells[1][0], 58);
  // 칠판 토큰도 같아서 옛 칠판의 토큰으로 폴링이 된다
  const poll = plain(t.run(`boardPoll('${BOARD_TOKEN}', 1, 1, 57)`));
  assert.equal(poll.ok, true);
  assert.equal(poll.calls.length, 1);
});

test('restore: 이미 쓰던 새 서버면 덮어쓰기 확인을 받고, 확인하면 남은 자리표·캐시는 지운다', () => {
  const old = oldServer();
  const bundle = old.ho({ action: 'backup' }).bundle;
  const t = newServer({
    sheets: [fakeSheet('학생', { header: HEAD_S, data: [['3', '3', '1', '가명넷', ''], ['3', '3', '2', '가명다섯', ''], ['3', '3', '3', '가명여섯', ''], ['3', '3', '4', '가명일곱', '']] }), fakeSheet('호출', { header: callHeader() })],
    props: { TEACHER_KEY: TEST_TEACHER_KEY.replace('t', 'T'), SEAT_3_3: '{}', NEIS_LAST_GOOD: '{}', WEB_APP_URL: NEW_URL, LAST_BACKUP_AT: '1' },
  });
  const ask = t.ho({ action: 'restore', bundle });
  assert.equal(ask.ok, false);
  assert.equal(ask.error, 'confirm_overwrite');
  assert.match(ask.message, /학생 명단 4명, 교사용 링크 열쇠/);
  assert.equal(t.props.SEAT_3_3, '{}', '묻기만 하고 바꾸지 않았다');
  const res = t.ho({ action: 'restore', bundle, confirm: true });
  assert.equal(res.ok, true);
  const sheet = t.list.find((s) => s.getName() === '학생');
  assert.equal(sheet.getLastRow(), 4, '옛 4명 → 가져온 3명(남는 줄은 비움)');
  assert.equal(t.props.SEAT_3_3, undefined);
  assert.equal(t.props.NEIS_LAST_GOOD, undefined);
  assert.equal(t.props.TEACHER_KEY, TEST_TEACHER_KEY);
  assert.equal(t.props.WEB_APP_URL, NEW_URL);
  assert.equal(t.props.LAST_BACKUP_AT, '1');
});

test('restore: 틀린 묶음은 아무것도 바꾸지 않는다 (표)', () => {
  const bundle = oldServer().ho({ action: 'backup' }).bundle;
  const table = [
    ['묶음 아님', { hello: 1 }, 'bundle_not_bundle'],
    ['더 새 버전', { ...bundle, v: 99 }, 'bundle_newer'],
    ['모르는 키', { ...bundle, props: { ...bundle.props, WEB_APP_URL: NEW_URL } }, 'bundle_shape'],
    ['없음', undefined, 'bundle_not_bundle'],
  ];
  for (const [name, b, error] of table) {
    const t = newServer();
    const before = JSON.stringify(t.props);
    const res = t.ho({ action: 'restore', bundle: b, confirm: true });
    assert.equal(res.ok, false, name);
    assert.equal(res.error, error, name);
    assert.equal(JSON.stringify(t.props), before, name);
  }
});

test('restore: 쓰다가 실패하면 쓰기 전으로 되돌린다', () => {
  const bundle = oldServer().ho({ action: 'backup' }).bundle;
  const t = newServer({ props: { SEAT_9_9: '{}' } });
  const props = t.props;
  t.sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { if (k === 'NOTICES') throw new Error('x'); props[k] = v; }, deleteProperty: (k) => { delete props[k]; }, getKeys: () => Object.keys(props) }) };
  const res = t.ho({ action: 'restore', bundle, confirm: true });
  assert.deepEqual(res, { ok: false, error: 'write_failed' });
  assert.equal(props.SEAT_9_9, '{}');
  assert.equal(props.TEACHER_KEY, undefined);
  assert.equal(props.SEQ_FLOOR, undefined);
  assert.equal(t.list.find((s) => s.getName() === '학생').getLastRow(), 1, '학생 탭도 비운 채로 되돌렸다');
});

test('reregister: 가져온 학교 코드·같은 등록 비밀로 목록의 주소를 새 서버로 바꾼다 (명단·열쇠·토큰은 보내지 않는다)', () => {
  const bundle = oldServer().ho({ action: 'backup' }).bundle;
  const t = newServer();
  t.ho({ action: 'restore', bundle });
  const res = t.ho({ action: 'reregister' });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(t.posts.length, 1);
  const body = t.posts[0];
  assert.equal(body.action, 'register');
  assert.equal(body.code, '1234567');
  assert.equal(body.url, NEW_URL);
  assert.equal(body.secret, SECRET);
  assert.deepEqual(Object.keys(body).sort(), ['action', 'code', 'nonce', 'secret', 'url']);
});

test('reregister: 학교 등록 기록이 없으면 건너뛴다', () => {
  const t = newServer();
  assert.deepEqual(t.ho({ action: 'reregister' }), { ok: true, skipped: 'not_registered' });
  assert.equal(t.posts.length, 0);
});

test('onOpen: 명단이 있고 백업이 180일 넘으면 한 달에 한 번 백업 알림 (처음 설정·새 버전 알림이 먼저)', () => {
  const newer = oldServer(); // 새 버전 알림이 있으면 그것만
  newer.run('onOpen()');
  assert.deepEqual(newer.toasts.map((x) => x.title), ['칠팔이 업데이트']);
  const { RELEASE_LATEST, ...noRelease } = OLD_PROPS();
  const t = oldServer({ props: noRelease });
  t.run('Date.now = () => ' + Date.parse(NOW));
  t.run('onOpen()');
  assert.deepEqual(t.toasts.map((x) => x.title), ['칠팔이 백업']);
  assert.match(t.toasts[0].msg, /칠팔이 > 데이터 이전 > 백업 파일/);
  assert.equal(t.props.BACKUP_REMIND_AT, String(Date.parse(NOW)));
  assert.equal(t.fetched.length, 0);
  t.run('onOpen()');
  assert.equal(t.toasts.length, 1, '한 달 안에는 다시 알리지 않는다');
  const recent = oldServer({ props: { ...noRelease, LAST_BACKUP_AT: String(Date.parse(NOW) - 86400000) } });
  recent.run('Date.now = () => ' + Date.parse(NOW));
  recent.run('onOpen()');
  assert.equal(recent.toasts.length, 0);
});

test('setupRun handover: 처음 설정 창이 데이터 이전 창(되살리기)으로 바꿔 열고, 빈 시트면 fresh', () => {
  const t = newServer();
  const state = plain(t.sandbox.setupRun({ action: 'state' }));
  assert.equal(state.state.fresh, true);
  assert.deepEqual(plain(t.sandbox.setupRun({ action: 'handover' })), { ok: true });
  assert.equal(t.dialogs.at(-1).title, '데이터 이전');
  assert.match(t.dialogs.at(-1).output.content, /id="start-mode" value="restore"/);
  const used = oldServer();
  assert.equal(plain(used.sandbox.setupRun({ action: 'state' })).state.fresh, false);
});

test('메뉴 데이터 이전: 첫 화면으로 연다', () => {
  const t = oldServer();
  t.run('menuHandover()');
  assert.equal(t.dialogs.at(-1).title, '데이터 이전');
  assert.match(t.dialogs.at(-1).output.content, /id="start-mode" value="home"/);
});

// ---------- 창 화면 (HandoverPage.html) ----------
const PAGE = readFileSync(new URL('../server/HandoverPage.html', import.meta.url), 'utf8');
const SCRIPT = [...PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');

test('창: 서버 호출은 handoverRun 하나뿐이고 innerHTML·외부 요청·저장소가 없다, 스크립트 문법이 맞다', () => {
  assert.doesNotThrow(() => new vm.Script(SCRIPT));
  assert.equal((SCRIPT.match(/google\.script\.run/g) || []).length, 1);
  assert.match(SCRIPT, /\.handoverRun\(req\)/);
  for (const bad of ['innerHTML', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'sessionStorage', 'console.']) assert.ok(!SCRIPT.includes(bad), bad);
  // 비밀번호는 서버 요청에 실리지 않는다: run({ ... })의 인자에 password가 없다
  for (const m of SCRIPT.matchAll(/run\(\{([^}]*)\}/g)) assert.ok(!/pw|password/i.test(m[1]), m[1]);
});

test('창: 화면 문구에 이사·마이그레이션을 쓰지 않고, 세 가지 이름과 준비 중을 보인다', () => {
  const visible = PAGE.replace(/<!--[\s\S]*?-->/g, ''); // 맨 위 규칙 주석은 뺀다
  for (const bad of ['이사', '마이그레이션']) assert.ok(!visible.includes(bad), bad);
  for (const want of ['담당자 바꾸기', '다른 계정으로 옮기기', '백업 파일', '준비 중', '칠판마다 QR로 다시 연결해야 합니다', '교사용 링크를 선생님들께 다시 보내']) assert.ok(PAGE.includes(want), want);
});

// 창을 가짜 DOM에서 돌린다: 받기(잠금·내려받기)와 되살리기(파일 고르기·풀기·미리보기·가져오기)를 진짜 서버 함수와 Node WebCrypto로
const CORE_CLIENT = readFileSync(new URL('../server/core_client.html', import.meta.url), 'utf8').replace(/^<script>\n/, '').replace(/<\/script>\n$/, '');
function fakeEl(tag, init = {}) {
  let text = '';
  const e = {
    tag, hidden: false, disabled: false, value: '', className: '', type: '', children: [], listeners: {}, dataset: {}, files: null, ...init,
    get textContent() { return text; },
    set textContent(v) { text = String(v); if (text === '') e.children = []; },
    get firstChild() { return e.children[0] ?? null; },
    removeChild(c) { e.children.splice(e.children.indexOf(c), 1); return c; },
    appendChild(c) { e.children.push(c); return c; },
    addEventListener(type, fn) { (e.listeners[type] ??= []).push(fn); },
    fire(type) { (e.listeners[type] ?? []).forEach((fn) => fn({})); },
    focus() {}, select() {}, click() { if (e.onDownload) e.onDownload(e); },
  };
  return e;
}

function openDialog(t, html) {
  const els = {};
  for (const m of html.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const attrs = `${m[2]} ${m[4]}`;
    const value = /value="([^"]*)"/.exec(attrs);
    els[m[3]] = fakeEl(m[1], { hidden: /(^|\s)hidden(\s|$)/.test(attrs), value: value ? value[1] : '' });
  }
  const calls = [];
  const downloads = [];
  const blobs = new Map();
  let n = 0;
  const sandbox = {
    document: {
      getElementById: (id) => els[id],
      createElement: (tag) => { const a = fakeEl(tag); a.onDownload = (x) => downloads.push({ name: x.download, text: blobs.get(x.href) }); return a; },
      body: { appendChild() {}, removeChild() {} },
      execCommand: () => true,
    },
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: (b) => { const u = 'blob:' + ++n; blobs.set(u, b.text); return u; }, revokeObjectURL() {} },
    FileReader: class { readAsText(f) { this.result = f.text; Promise.resolve().then(() => this.onload()); } },
    setTimeout: () => {},
    crypto: webcrypto,
    TextEncoder, TextDecoder, Uint8Array,
    google: { script: { host: { close: () => {} }, run: { withSuccessHandler: (ok) => ({ withFailureHandler: (fail) => new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args: plain(args), ok, fail }) }) }) } } },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CORE_CLIENT, sandbox);
  vm.runInContext([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).at(-1), sandbox);
  // 쌓인 요청과 비동기(암호화·파일 읽기)를 처리한다. until()이 참이 될 때까지(없으면 잠깐) 기다린다. 느린 CI에서도 되게 최대 60초
  const settle = async (until = null) => {
    const end = Date.now() + (until ? 60000 : 300);
    while (Date.now() < end) {
      while (calls.length > 0) { const c = calls.shift(); assert.equal(c.name, 'handoverRun'); c.ok(plain(t.sandbox.handoverRun(...c.args))); }
      if (until && until() && calls.length === 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    while (calls.length > 0) { const c = calls.shift(); c.ok(plain(t.sandbox.handoverRun(...c.args))); }
  };
  return { els, calls, downloads, settle };
}

test('창: 받기 → 내려받은 파일을 새 시트 창에서 골라 되살리기 (끝에서 끝, 가짜 DOM + 진짜 서버 함수 + WebCrypto)', async () => {
  const old = oldServer();
  old.run('menuHandover()');
  const a = openDialog(old, old.dialogs.at(-1).output.content);
  await a.settle();
  assert.equal(a.els['v-home'].hidden, false);
  a.els['go-backup'].fire('click');
  a.els.pw1.value = 'short';
  a.els.pw2.value = 'short';
  a.els['backup-btn'].fire('click');
  assert.match(a.els.message.textContent, /8자 이상/);
  a.els.pw1.value = 'sample-pass-2026';
  a.els.pw2.value = 'sample-pass-2026';
  a.els['backup-btn'].fire('click');
  await a.settle(() => a.downloads.length > 0 && Boolean(old.props.LAST_BACKUP_AT));
  assert.equal(a.downloads.length, 1, a.els.message.textContent);
  assert.match(a.downloads[0].name, /^칠팔이 백업 샘플중학교 2026-12-30\.chilpari$/);
  const fileText = a.downloads[0].text;
  assert.ok(!fileText.includes('가명') && !fileText.includes(TEST_TEACHER_KEY) && !fileText.includes('sample-pass'), '파일에 평문 명단·열쇠·비밀번호가 없다');
  assert.ok(old.props.LAST_BACKUP_AT, '받은 뒤 LAST_BACKUP_AT');
  assert.equal(a.els.pw1.value, '', '비밀번호 칸을 비운다');

  const t = newServer();
  t.sandbox.setupRun({ action: 'handover' });
  const b = openDialog(t, t.dialogs.at(-1).output.content);
  await b.settle();
  assert.equal(b.els['v-restore'].hidden, false);
  b.els.file.files = [{ size: fileText.length, text: fileText }];
  b.els.rpw.value = 'wrong-pass-0000';
  b.els['open-btn'].fire('click');
  await b.settle(() => /비밀번호가 틀렸거나/.test(b.els.message.textContent));
  assert.match(b.els.message.textContent, /비밀번호가 틀렸거나/);
  assert.equal(b.els['r-preview'].hidden, true);
  b.els.rpw.value = 'sample-pass-2026';
  b.els['open-btn'].fire('click');
  await b.settle(() => !b.els['r-preview'].hidden);
  assert.equal(b.els['r-preview'].hidden, false, b.els.message.textContent);
  assert.equal(b.els['pv-title'].textContent, '샘플중학교 칠팔이를 찾았습니다.');
  b.els['import-btn'].fire('click');
  await b.settle(() => !b.els['r-done'].hidden && b.els['done-dir'].textContent !== '');
  assert.equal(b.els['r-done'].hidden, false, b.els.message.textContent);
  assert.equal(t.props.TEACHER_KEY, TEST_TEACHER_KEY);
  assert.equal(t.props.SEQ_FLOOR, '57');
  assert.equal(t.list.find((s) => s.getName() === '학생').getLastRow(), 4);
  b.els['link-btn'].fire('click');
  await b.settle(() => b.els.link.value !== '');
  assert.equal(b.els.link.value, NEW_URL + '?page=teacher&k=' + TEST_TEACHER_KEY, '같은 열쇠, 새 주소');
});

// ---------- ① 담당자 바꾸기 (설계 3장, 10장 1단계) ----------
// 계정은 가짜(example.org). 웹앱 실행 계정은 fake의 session.runAs, 시트를 연 사람은 session.active, 시트 주인은 session.owner
const OLD_T = 'old-teacher@example.org';
const NEW_T = 'new-teacher@example.org';
const runAsHash = (email) => createHash('sha256').update('chilpari-runas|TEST_SCRIPT_ID_0123456789|' + email).digest('hex');

// 주인을 막 새 담당자에게 넘긴 시트: 옛 담당자는 편집자로 남고, 웹앱·트리거는 아직 옛 담당자 것
function transferred(opts = {}) {
  return oldServer({ email: NEW_T, owner: NEW_T, editors: [OLD_T], runAs: OLD_T, ...opts });
}
const DEPLOY_ID = 'O'.repeat(40);

test('listcheck o=1: 메뉴가 적어 둔 확인값이 없으면 아무것도 쓰지 않고, 응답 본문은 지금과 같다', () => {
  const t = oldServer();
  const before = JSON.stringify(t.props);
  const out = t.asWebApp(() => t.run(`doGet({ parameter: { page: 'listcheck', n: '${'f'.repeat(32)}', o: '1' } })`));
  assert.equal(out.text, 'chilpari-listcheck:no');
  assert.equal(JSON.stringify(t.props), before);
});

test('owner: 처음부터 한 사람이면 보통 상태, 트리거·웹앱 모두 이 계정이라 끝', () => {
  const t = oldServer({ email: OLD_T, owner: OLD_T, editors: [] });
  const res = t.ho({ action: 'owner' });
  assert.equal(res.ok, true);
  assert.equal(res.owner.situation, 'normal');
  assert.equal(res.owner.runAs, 'mine');
  assert.equal(res.owner.trigger, true, '창을 열면 정리 작업 트리거를 준비한다');
  assert.equal(res.owner.view.done, true);
  assert.equal(t.props.RUN_AS_HASH, runAsHash(OLD_T));
  assert.equal(t.props.RUN_AS_PROBE, undefined, '확인값은 쓰고 지운다');
});

test('owner: 주인이 바뀌었는데 웹앱은 옛 담당자로 돌면 owner_changed와 m=owner 링크, 새 주인이 다시 배포하면 끝 (이메일·해시·주소는 창에 가지 않는다)', () => {
  const t = transferred();
  const res = t.ho({ action: 'owner' });
  assert.equal(res.owner.situation, 'owner_changed');
  assert.equal(res.owner.runAs, 'other');
  assert.equal(res.owner.view.done, false);
  assert.match(res.owner.view.lines[1].text, /옮기기 페이지 열기/);
  assert.match(res.owner.pageUrl, new RegExp(`update/#s=TEST_SCRIPT_ID_0123456789&d=${DEPLOY_ID}&v=\\d+\\.\\d+\\.\\d+&m=owner$`));
  const text = JSON.stringify(res);
  for (const s of [OLD_T, NEW_T, runAsHash(OLD_T), runAsHash(NEW_T), OLD_URL, TEST_TEACHER_KEY, BOARD_TOKEN]) assert.ok(!text.includes(s), s.slice(0, 12));
  assert.equal(t.props.RUN_AS_HASH, runAsHash(OLD_T), '마지막으로 안 실행 계정(해시)');
  assert.ok(!Object.values(t.props).some((v) => String(v).includes('@')), 'Script Properties에도 이메일은 두지 않는다');
  // 업데이트 페이지(m=owner)로 새 주인이 같은 배포를 새 버전으로 옮겼다
  t.session.runAs = NEW_T;
  const after = t.ho({ action: 'owner' });
  assert.equal(after.owner.situation, 'normal');
  assert.equal(after.owner.runAs, 'mine');
  assert.equal(after.owner.view.done, true);
  assert.match(after.owner.view.message, /이전 담당 선생님은 시트에서 빠져도 됩니다/);
  assert.equal(t.props.RUN_AS_HASH, runAsHash(NEW_T));
});

test('owner: 편집자로 남은 옛 담당자가 열면 보통, 웹앱 주소를 모르면 unknown, 공유 드라이브(주인 없음)는 편집자에게 owner_changed (표)', () => {
  const table = [
    ['옛 담당자(편집자)', transferred({ email: OLD_T }), 'normal', 'mine'],
    ['웹앱 주소 모름', transferred({ serverUrl: null, webApps: {} }), 'unknown', 'unknown'],
    ['공유 드라이브', oldServer({ email: NEW_T, owner: null, editors: [NEW_T, OLD_T], runAs: OLD_T }), 'owner_changed', 'other'],
    ['옮김 상태', transferred({ props: { ...OLD_PROPS(), MOVED_TO: NEW_URL } }), 'moved', 'other'],
  ];
  for (const [name, t, situation, runAs] of table) {
    const res = t.ho({ action: 'owner' });
    assert.equal(res.ok, true, name);
    assert.equal(res.owner.situation, situation, name);
    assert.equal(res.owner.runAs, runAs, name);
  }
});

test('owner: 편집자가 아니면 forbidden', () => {
  assert.deepEqual(transferred({ email: 'someone@example.org' }).ho({ action: 'owner' }), { ok: false, error: 'forbidden' });
});

test('onOpen: 시트 주인이 열었고 마지막으로 안 웹앱 실행 계정이 다른 사람이면 담당자 바뀜 알림이 맨 먼저 (주인 아님·모름이면 없음)', () => {
  const t = transferred({ props: { ...OLD_PROPS(), RUN_AS_HASH: runAsHash(OLD_T) } });
  t.run('onOpen()');
  assert.equal(t.toasts.length, 1);
  assert.equal(t.toasts[0].title, '담당자가 바뀌었습니다');
  assert.match(t.toasts[0].msg, /데이터 이전 > \[마무리하기\]/);
  const table = [
    ['편집자(옛 담당자)', transferred({ email: OLD_T, props: { ...OLD_PROPS(), RUN_AS_HASH: runAsHash(OLD_T) } })],
    ['실행 계정을 아직 모름', transferred()],
    ['새 주인으로 옮긴 뒤', transferred({ props: { ...OLD_PROPS(), RUN_AS_HASH: runAsHash(NEW_T) } })],
    ['단순 트리거에서 이메일을 주지 않음', transferred({ email: '', props: { ...OLD_PROPS(), RUN_AS_HASH: runAsHash(OLD_T) } })],
  ];
  for (const [name, u] of table) {
    u.run('onOpen()');
    assert.ok(!u.toasts.some((x) => x.title === '담당자가 바뀌었습니다'), name);
  }
});

test('웹앱이 칠판 폴링 때 한 시간에 한 번 자기 실행 계정 해시를 맞춘다(바뀐 때만 쓴다)', () => {
  const t = transferred();
  const poll = () => t.asWebApp(() => t.run(`doPost({ postData: { contents: JSON.stringify({ action: 'boardPoll', token: '${BOARD_TOKEN}', grade: 1, class: 1, cursor: 0 }) } })`));
  poll();
  assert.equal(t.props.RUN_AS_HASH, runAsHash(OLD_T));
  t.session.runAs = NEW_T;
  poll();
  assert.equal(t.props.RUN_AS_HASH, runAsHash(OLD_T), '한 시간 안에는 다시 보지 않는다');
  delete t.cache.RUN_AS_SEEN;
  poll();
  assert.equal(t.props.RUN_AS_HASH, runAsHash(NEW_T));
});

test('창: 주인이 바뀐 것을 알아채면 바로 마무리하기, [옮기기 페이지 열기]는 m=owner 링크, 다시 배포한 뒤 [확인]이면 끝 (가짜 DOM + 진짜 서버 함수)', async () => {
  const t = transferred();
  t.run('menuHandover()');
  const d = openDialog(t, t.dialogs.at(-1).output.content);
  await d.settle(() => !d.els['v-finish'].hidden);
  assert.equal(d.els['v-finish'].hidden, false, d.els.message.textContent);
  assert.equal(d.els['owner-banner'].hidden, false);
  assert.equal(d.els['finish-go'].hidden, false);
  assert.equal(d.els['owner-page'].hidden, false);
  assert.match(d.els['owner-page'].href, /update\/#s=TEST_SCRIPT_ID_0123456789&d=O+&v=[\d.]+&m=owner$/);
  assert.deepEqual(d.els['finish-checks'].children.map((c) => c.className), ['ok', '']);
  d.els['finish-check'].fire('click');
  await d.settle();
  assert.match(d.els.message.textContent, /아직 이전 담당 선생님 계정/);
  t.session.runAs = NEW_T; // 업데이트 페이지에서 웹앱을 옮겼다
  d.els['finish-check'].fire('click');
  await d.settle(() => !d.els['finish-done'].hidden);
  assert.equal(d.els['finish-done'].hidden, false);
  assert.match(d.els['finish-done'].textContent, /모두 선생님 계정으로 옮겨졌습니다/);
  assert.equal(d.els['finish-go'].hidden, true);
});

test('창: 보통 상태에서 ①을 누르면 이전 담당자용 순서(소유권 이전)를 보인다', async () => {
  const t = oldServer({ email: OLD_T, owner: OLD_T, editors: [] });
  t.run('menuHandover()');
  const d = openDialog(t, t.dialogs.at(-1).output.content);
  await d.settle();
  assert.equal(d.els['v-home'].hidden, false);
  assert.equal(d.els['owner-banner'].hidden, true);
  d.els['go-owner'].fire('click');
  assert.equal(d.els['v-owner'].hidden, false);
  assert.match(PAGE, /소유권 이전/);
});
