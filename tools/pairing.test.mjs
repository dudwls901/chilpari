// server/Pairing.js(칠판 QR 연결: pairClasses·pairStart·pairClaim·pairInfo·pairDecide, 연결 기록 메뉴)를 가짜 Apps Script 환경으로 시험한다.
// 실제 배포에서 폰으로 QR을 찍어 승인하는 것은 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 3, 1, '솔민준', 'Y'], [2, 1, 1, '숲가온', 'N'], [7, 1, 1, '봄나래', 'Y']];
const TOKEN = 'c0ffee00'.repeat(8); // 가짜 토큰 (시험용)
const TOKEN_HASH = createHash('sha256').update(TOKEN).digest('hex');
const S = '5a'.repeat(32); // 가짜 비밀값 (시험용)
const H = createHash('sha256').update(Buffer.from(S, 'hex')).digest('hex');
const URL_ = 'https://script.google.com/macros/s/EXAMPLE/exec';
const T0 = Date.parse('2026-12-21T00:12:30.000Z');
const TK = TEST_TEACHER_KEY;

function env({ props = {}, roster = ROSTER, ...opts } = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: roster });
  const t = setup({ sheets: [students], props: { BOARD_TOKEN: TOKEN, BOARD_TOKEN_HASH: TOKEN_HASH, ...props }, ...opts });
  t.run(`var __now = ${T0}; nowIso_ = () => new Date(__now).toISOString();`);
  t.at = (ms) => { t.sandbox.__now = ms; };
  t.later = (sec) => { t.sandbox.__now += sec * 1000; };
  // 캐시에 넘긴 유지 시간도 기록한다
  t.ttl = {};
  const realCache = t.sandbox.CacheService.getScriptCache;
  t.sandbox.CacheService.getScriptCache = () => {
    const c = realCache();
    return { get: c.get, getAll: c.getAll, remove: c.remove, put: (k, v, s) => { t.ttl[k] = s; c.put(k, v, s); } };
  };
  t.post = (body) => JSON.parse(t.run('(e) => doPost(e)')({ postData: { contents: JSON.stringify(body), length: Buffer.byteLength(JSON.stringify(body)) } }).getContent());
  t.start = (h = H, g = 1, c = 3) => t.post({ action: 'pairStart', h, grade: g, class: c });
  t.claim = (r, s = S) => t.post({ action: 'pairClaim', r, s });
  t.info = (r, key = TK) => plain(t.run('(k, r) => pairInfo(k, r)')(key, r));
  t.decide = (r, d, name, key = TK) => plain(t.run('(k, r, d, n) => pairDecide(k, r, d, n)')(key, r, d, name));
  t.log = () => JSON.parse(t.props.PAIR_LOG ?? '[]');
  return t;
}

// ---- pairClasses ----
test('pairClasses: 학생 탭의 학년·반 번호 쌍만(이름·인원 없음), 범위 밖은 뺀다, 10분 캐시', () => {
  const t = env();
  const r = t.post({ action: 'pairClasses' });
  assert.deepEqual(r, { ok: true, classes: [{ grade: 1, class: 1 }, { grade: 1, class: 3 }, { grade: 2, class: 1 }] });
  assert.ok(!JSON.stringify(r).includes('별하율'));
  assert.equal(t.ttl.PAIR_CLASSES, 600);
  // 캐시가 있으면 시트를 다시 읽지 않는다
  t.list[0].cells[1] = [3, 9, 1, '가명', 'Y'];
  assert.deepEqual(t.post({ action: 'pairClasses' }).classes.length, 3);
});

test('pairClasses: 명단을 다시 쓰면(가명 명단·초기화) 캐시를 지운다', () => {
  const t = env({ answers: { prompts: [{ button: 'OK', text: '1' }, { button: 'OK', text: '2' }], alerts: ['YES'] } });
  t.post({ action: 'pairClasses' });
  assert.ok('PAIR_CLASSES' in t.cache);
  t.run('menuPseudonymRoster()');
  assert.ok(!('PAIR_CLASSES' in t.cache), '가명 명단 뒤 지움');
  t.post({ action: 'pairClasses' });
  t.run('menuInit()');
  assert.ok(!('PAIR_CLASSES' in t.cache), '초기화 뒤 지움');
});

test('pairClasses: 학생 탭이 없으면 빈 목록(칠판은 숫자 단추), 예외는 server_error', () => {
  const t = setup({ sheets: [] });
  assert.deepEqual(JSON.parse(t.run('(e) => doPost(e)')({ postData: { contents: '{"action":"pairClasses"}' } }).getContent()), { ok: true, classes: [] });
  const u = env();
  u.run("studentRows_ = () => { throw new Error('비밀 내부 문구'); }");
  const r = u.post({ action: 'pairClasses' });
  assert.deepEqual(r, { ok: false, error: 'server_error' });
});

// ---- pairStart ----
test('pairStart: R 16자·C 4자리·승인 주소 전체·600초, 캐시에 h·C·학년·반·대기만(S 없음) 10분', () => {
  const t = env();
  const r = t.start(H.toUpperCase());
  assert.equal(r.ok, true);
  assert.match(r.r, /^[A-Za-z0-9]{16}$/);
  assert.match(r.check, /^[0-9]{4}$/);
  assert.equal(r.approveUrl, `${URL_}?page=approve&r=${r.r}`);
  assert.equal(r.expiresInSec, 600);
  assert.deepEqual(Object.keys(r).sort(), ['approveUrl', 'check', 'expiresInSec', 'ok', 'r']);
  const stored = JSON.parse(t.cache['PAIR:' + r.r]);
  assert.deepEqual(stored, { h: H, check: r.check, grade: 1, class: 3, state: 'waiting', bad: 0, createdAt: T0, expiresAt: T0 + 600_000 });
  assert.equal(t.ttl['PAIR:' + r.r], 600);
  assert.ok(!JSON.stringify(t.cache).includes(S), 'S는 어디에도 없다');
  assert.ok(!JSON.stringify(t.cache).includes(TOKEN), '토큰도 캐시에 없다');
  assert.equal(t.list[0].log.values.length, 0, '시트에 쓰지 않는다');
});

test('pairStart: 요청마다 R·C가 다르다', () => {
  const t = env();
  const rs = new Set();
  for (let i = 0; i < 20; i++) rs.add(t.start().r);
  assert.equal(rs.size, 20);
});

test('pairStart: 인자 오류는 캐시·잠금을 건드리지 않는다', () => {
  for (const [body, error] of [[{ h: 'x' }, 'bad_request'], [{ h: H.slice(1) }, 'bad_request'], [{ h: undefined }, 'bad_request'], [{ grade: 0 }, 'bad_class'], [{ grade: 7 }, 'bad_class'], [{ class: 100 }, 'bad_class'], [{ class: 1.5 }, 'bad_class'], [{ grade: '하나' }, 'bad_class']]) {
    const t = env();
    assert.deepEqual(t.post({ action: 'pairStart', h: H, grade: 1, class: 3, ...body }), { ok: false, error }, JSON.stringify(body));
    assert.deepEqual(t.cache, {});
    assert.ok(!t.events.includes('lock'));
  }
});

test('pairStart: 교사 열쇠·토큰 평문(해시와 맞아야)·웹앱 주소가 없으면 not_ready', () => {
  const cases = [
    ['교사 열쇠 없음(이행 중 서버)', { teacherKey: null }],
    ['교사 열쇠가 망가짐', { props: { TEACHER_KEY: 'broken' } }],
    ['토큰 평문 없음(연결 코드만 만든 이전 서버)', { props: { BOARD_TOKEN: undefined } }],
    ['평문과 해시가 다름', { props: { BOARD_TOKEN: 'd'.repeat(64) } }],
    ['해시 없음', { props: { BOARD_TOKEN_HASH: undefined } }],
    ['웹앱 주소를 모름', { serverUrl: 'https://script.google.com/macros/s/EXAMPLE/dev' }],
  ];
  for (const [name, opts] of cases) {
    const t = env(opts);
    for (const k of Object.keys(t.props)) if (t.props[k] === undefined) delete t.props[k];
    assert.deepEqual(t.start(), { ok: false, error: 'not_ready' }, name);
    assert.deepEqual(t.cache, {}, name);
  }
  // 주소는 메뉴에서 받아 둔 WEB_APP_URL로도 된다
  const t = env({ serverUrl: '', props: { WEB_APP_URL: URL_ } });
  assert.equal(t.start().approveUrl.startsWith(URL_ + '?page=approve&r='), true);
});

test('pairStart: 승인 주소는 메뉴가 점검해 저장한 WEB_APP_URL이 getUrl()보다 먼저다 (getUrl()이 없어진 배포를 줄 수 있다)', () => {
  const saved = 'https://script.google.com/macros/s/CHECKEDDEPLOY/exec';
  const t = env({ props: { WEB_APP_URL: saved } });
  assert.equal(t.start().approveUrl.startsWith(saved + '?page=approve&r='), true);
});

test('pairStart: 10분에 30건, 31번째는 busy이고 요청을 만들지 않는다. 10분 지나면 다시', () => {
  const t = env();
  for (let i = 0; i < 30; i++) { assert.equal(t.start().ok, true, String(i)); t.later(1); }
  const before = Object.keys(t.cache).length;
  assert.deepEqual(t.start(), { ok: false, error: 'busy' });
  assert.equal(Object.keys(t.cache).length, before);
  assert.equal(t.ttl.PAIR_STARTS, 600);
  t.at(T0 + 600_000);
  assert.equal(t.start().ok, true);
});

test('pairStart: 잠금을 얻지 못하면 busy', () => {
  const t = env({ lockTimeout: true });
  assert.deepEqual(t.start(), { ok: false, error: 'busy' });
});

// ---- 흐름 (doPost와 승인 화면 함수) ----
test('흐름: 대기 → 승인 → 수령(토큰·학년·반) → 2분 안 다시 받기 → 2분 뒤 not_found, 기록 한 줄', () => {
  const t = env();
  const s = t.start();
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'waiting' });
  assert.deepEqual(t.info(s.r), { ok: true, schoolName: '샘플학교', grade: 1, class: 3, check: s.check, expiresInSec: 600 });
  t.later(30);
  assert.deepEqual(t.decide(s.r, 'approve', '가명교사'), { ok: true, decision: 'approve', grade: 1, class: 3 });
  assert.equal(t.ttl['PAIR:' + s.r], 120, '처리 뒤 2분');
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'approved', token: TOKEN, grade: 1, class: 3 });
  t.later(119);
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'approved', token: TOKEN, grade: 1, class: 3 });
  t.later(1);
  assert.deepEqual(t.claim(s.r), { ok: false, error: 'not_found' });
  assert.deepEqual(t.log(), [{ at: '2026-12-21T09:13+09:00', grade: 1, class: 3, check: s.check, result: 'approved', by: '가명교사' }]);
  const logText = t.props.PAIR_LOG;
  for (const secret of [TOKEN, TK, S, H, s.r]) assert.ok(!logText.includes(secret), '기록에 비밀·요청번호 없음');
  assert.ok(!t.events.some((e) => String(e).includes(TOKEN)), '로그에 토큰 없음');
});

test('흐름: 대기 → 거절. 칠판은 rejected(토큰 없음), 승인 화면은 not_found, 기록은 rejected(이름 없으면 by 없음)', () => {
  const t = env();
  const s = t.start(H, 2, 1);
  assert.deepEqual(t.decide(s.r, 'reject'), { ok: true, decision: 'reject', grade: 2, class: 1 });
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'rejected' });
  assert.deepEqual(t.info(s.r), { ok: false, error: 'not_found' });
  assert.deepEqual(t.log(), [{ at: '2026-12-21T09:12+09:00', grade: 2, class: 1, check: s.check, result: 'rejected' }]);
});

test('두 번 결정: 두 번째는 not_found이고 결과·기록은 처음 그대로', () => {
  const t = env();
  const s = t.start();
  assert.equal(t.decide(s.r, 'reject').ok, true);
  assert.deepEqual(t.decide(s.r, 'approve'), { ok: false, error: 'not_found' });
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'rejected' });
  assert.equal(t.log().length, 1);
});

test('대기 10분 만료: 칠판·승인 화면 모두 not_found, 결정도 안 된다', () => {
  const t = env();
  const s = t.start();
  t.later(599);
  assert.equal(t.info(s.r).expiresInSec, 1);
  t.later(1);
  assert.deepEqual(t.claim(s.r), { ok: false, error: 'not_found' });
  assert.deepEqual(t.info(s.r), { ok: false, error: 'not_found' });
  assert.deepEqual(t.decide(s.r, 'approve'), { ok: false, error: 'not_found' });
  assert.equal(t.props.PAIR_LOG, undefined, '만료는 기록하지 않는다');
});

test('S 틀림 5번이면 요청을 지운다(맞는 S도 그 뒤엔 not_found). 틀린 응답에 토큰 없음', () => {
  const t = env();
  const s = t.start();
  assert.equal(t.decide(s.r, 'approve').ok, true);
  const wrong = ['00'.repeat(32), H, 'short', null, S.slice(2) + 'ff'];
  for (const [i, w] of wrong.entries()) {
    const r = t.claim(s.r, w);
    assert.deepEqual(r, { ok: false, error: 'bad_secret' }, String(i));
    if (i < 4) assert.ok(t.cache['PAIR:' + s.r], `${i + 1}번째까지는 남는다`);
  }
  assert.equal(t.cache['PAIR:' + s.r], undefined);
  assert.deepEqual(t.claim(s.r), { ok: false, error: 'not_found' });
});

test('S 틀림 계수 중 잠금을 못 얻으면 busy, 맞는 S의 폴링은 잠그지 않는다', () => {
  const t = env();
  const s = t.start();
  t.events.length = 0;
  t.claim(s.r);
  assert.ok(!t.events.includes('lock'), '정상 폴링은 잠그지 않는다');
  t.run('LockService.getScriptLock = () => ({ waitLock() { throw new Error("x"); }, releaseLock() {} })');
  assert.deepEqual(t.claim(s.r, '00'.repeat(32)), { ok: false, error: 'busy' });
  assert.equal(JSON.parse(t.cache['PAIR:' + s.r]).bad, 0);
});

test('S는 16진수 글자의 해시(안전망)로 만든 h도 받는다', () => {
  const t = env();
  const s = t.start(createHash('sha256').update(S).digest('hex'));
  t.decide(s.r, 'approve');
  assert.equal(t.claim(s.r).token, TOKEN);
});

test('pairClaim: R 모양이 틀리거나 없으면 not_found', () => {
  const t = env();
  for (const r of ['short', 'a'.repeat(17), undefined, 123, 'Ab3dEf7hIj9kLm1n']) assert.deepEqual(t.claim(r), { ok: false, error: 'not_found' }, String(r));
});

test('승인 뒤 토큰 평문이 사라졌으면 not_ready(토큰을 주지 않는다)', () => {
  const t = env();
  const s = t.start();
  t.decide(s.r, 'approve');
  delete t.props.BOARD_TOKEN;
  assert.deepEqual(t.claim(s.r), { ok: false, error: 'not_ready' });
  t.props.BOARD_TOKEN = 'd'.repeat(64);
  assert.deepEqual(t.claim(s.r), { ok: false, error: 'not_ready' }, '해시와 다른 평문은 주지 않는다');
});

test('열쇠 틀림: pairInfo·pairDecide는 맨 먼저 bad_key, 요청은 그대로', () => {
  const t = env();
  const s = t.start();
  for (const key of ['', null, 'x', TK.slice(1) + 'A', { k: TK }]) {
    assert.deepEqual(t.info(s.r, key), { ok: false, error: 'bad_key' });
    assert.deepEqual(t.decide(s.r, 'approve', '', key), { ok: false, error: 'bad_key' });
    assert.deepEqual(t.decide('bad', 'nope', '', key), { ok: false, error: 'bad_key' }, '다른 오류보다 먼저');
  }
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'waiting' });
});

test('열쇠가 없는 서버(이행 중)에서는 승인 함수가 늘 bad_key다', () => {
  const t = env();
  const s = t.start();
  delete t.props.TEACHER_KEY;
  assert.deepEqual(t.info(s.r, ''), { ok: false, error: 'bad_key' });
  assert.deepEqual(t.decide(s.r, 'approve', '', ''), { ok: false, error: 'bad_key' });
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'waiting' });
});

test('pairDecide: 결정 값이 틀리면 bad_decision, R이 틀리면 not_found, 이름은 20자까지만 기록', () => {
  const t = env();
  const s = t.start();
  for (const d of ['APPROVE', '', undefined, 'yes']) assert.deepEqual(t.decide(s.r, d), { ok: false, error: 'bad_decision' });
  assert.deepEqual(t.decide('short', 'approve'), { ok: false, error: 'not_found' });
  assert.deepEqual(t.decide('Ab3dEf7hIj9kLm1n', 'approve'), { ok: false, error: 'not_found' });
  assert.equal(t.decide(s.r, 'approve', '가'.repeat(30)).ok, true);
  assert.equal(t.log()[0].by, '가'.repeat(20));
});

test('연결 기록을 쓰지 못해도 결정은 성공이다', () => {
  const t = env();
  const s = t.start();
  const real = t.sandbox.PropertiesService.getScriptProperties;
  t.sandbox.PropertiesService.getScriptProperties = () => { const p = real(); return { ...p, setProperty: (k, v) => { if (k === 'PAIR_LOG') throw new Error('x'); p.setProperty(k, v); } }; };
  assert.equal(t.decide(s.r, 'approve').ok, true);
  assert.equal(t.claim(s.r).state, 'approved');
  assert.ok(t.events.includes('error: 연결 기록을 남기지 못했습니다'));
});

test('연결 기록은 새 것이 앞, 50건까지', () => {
  const t = env();
  for (let i = 0; i < 52; i++) {
    const s = t.start(H, 1, (i % 9) + 1);
    t.decide(s.r, i % 2 ? 'reject' : 'approve', '가명교사');
    if (i % 25 === 24) t.later(600); // 상한(10분 30건)을 피한다
  }
  const log = t.log();
  assert.equal(log.length, 50);
  assert.equal(log[0].class, (51 % 9) + 1);
  assert.ok(Buffer.byteLength(t.props.PAIR_LOG) <= 8000);
});

test('doPost: pairInfo·pairDecide와 교사 함수는 열지 않는다(bad_request), 승인 상태를 바꾸지 않는다', () => {
  const t = env();
  const s = t.start();
  for (const body of [{ action: 'pairInfo', key: TK, r: s.r }, { action: 'pairDecide', key: TK, r: s.r, decision: 'approve' }, { action: 'PairStart', h: H, grade: 1, class: 3 }, { action: 'pairclaim', r: s.r, s: S }]) {
    assert.deepEqual(t.post(body), { ok: false, error: 'bad_request' }, JSON.stringify(body));
  }
  assert.deepEqual(t.claim(s.r), { ok: true, state: 'waiting' });
});

test('doGet ?page=approve는 화면만 내려 주고 요청 상태를 바꾸지 않는다. R은 모양이 맞을 때만 끼운다', () => {
  const t = env();
  const s = t.start();
  const before = JSON.stringify(t.cache);
  const out = t.run('(e) => doGet(e)')({ parameter: { page: 'approve', r: s.r, k: TK, decision: 'approve' } });
  assert.equal(out.title, '칠팔이 칠판 연결');
  assert.equal(out.meta.viewport, 'width=device-width, initial-scale=1');
  assert.ok(out.content.includes(`var REQUEST_ID = '${s.r}';`));
  assert.ok(!out.content.includes(TK), '주소의 열쇠를 화면에 끼우지 않는다');
  assert.equal(JSON.stringify(t.cache), before);
  const bad = t.run('(e) => doGet(e)')({ parameter: { page: 'approve', r: "x';alert(1);'" } });
  assert.ok(bad.content.includes("var REQUEST_ID = '';"));
});

test('예외 문구를 내보내지 않는다 (server_error만)', () => {
  const t = env();
  const s = t.start();
  t.run("CacheService.getScriptCache = () => { throw new Error('비밀 내부 문구'); }");
  for (const r of [t.start(), t.claim(s.r), t.info(s.r), t.decide(s.r, 'approve')]) assert.deepEqual(r, { ok: false, error: 'server_error' });
  assert.ok(!t.events.some((e) => String(e).includes('비밀')));
});

// ---- 메뉴 `칠판 연결 기록 보기` ----
test('메뉴 칠판 연결 기록 보기: 편집자만, 준비 상태와 기록을 보인다', () => {
  const t = env();
  const s = t.start();
  t.decide(s.r, 'approve', '가명교사');
  t.run('menuPairLog()');
  assert.equal(t.alerts.length, 1);
  assert.equal(t.alerts[0].title, '칠판 연결 기록 (최근 50건)');
  assert.match(t.alerts[0].msg, /^QR 연결 준비: 됨/);
  assert.ok(t.alerts[0].msg.includes(`2026-12-21 09:12  1학년 3반  확인 ${s.check}  승인  (가명교사)`));
  assert.ok(!t.alerts[0].msg.includes(TOKEN) && !t.alerts[0].msg.includes(TK));

  const empty = env({ teacherKey: null, props: { BOARD_TOKEN: 'd'.repeat(64) } });
  empty.run('menuPairLog()');
  assert.match(empty.alerts[0].msg, /아직 안 됨/);
  assert.match(empty.alerts[0].msg, /교사용 링크 복사/);
  assert.match(empty.alerts[0].msg, /학교 등록/);
  assert.doesNotMatch(empty.alerts[0].msg, /연결 코드 만들기/, '없어진 메뉴를 안내하지 않는다');
  assert.match(empty.alerts[0].msg, /아직 연결 기록이 없습니다/);

  const stranger = env({ email: 'student@example.com' });
  stranger.run('menuPairLog()');
  assert.match(stranger.alerts[0].msg, /편집자만/);
  assert.ok(!stranger.alerts[0].msg.includes('기록'), '기록을 보이지 않는다');
});

test('이전 서버(평문 없음)도 연결 코드 보기에서 토큰을 만들거나 칠판 토큰 새로 만들기를 하면 QR 연결이 준비된다', () => {
  const t = env({ props: { BOARD_TOKEN: undefined } });
  delete t.props.BOARD_TOKEN;
  assert.deepEqual(t.start(), { ok: false, error: 'not_ready' });
  t.run('menuConnectionCode()');
  const s = t.start();
  assert.equal(s.ok, true);
  t.decide(s.r, 'approve');
  const claimed = t.claim(s.r);
  assert.equal(claimed.token, t.props.BOARD_TOKEN);
  assert.deepEqual(plain(t.run('(x) => checkBoardToken_(x)')(claimed.token)), { ok: true }, '받은 토큰으로 보드 함수를 쓸 수 있다');
});
  const r = env({ props: { BOARD_TOKEN: undefined } });
  delete r.props.BOARD_TOKEN;
  r.run('menuBoardTokenRenew()');
  assert.equal(r.start().ok, true, '칠판 토큰 새로 만들기(두 번 예)로도 준비된다');


// ---- 기다리는 요청 목록 (교사용 웹 안에서 승인, 2026-12-24 결정) ----
test('목록: pairInfo(열쇠)(요청번호 없이)는 대기 중인 요청을 최근 것부터, h·S·토큰 없이', () => {
  const t = env();
  assert.deepEqual(t.info(''), { ok: true, requests: [] });
  const a = t.start(H, 1, 3);
  t.later(5);
  const b = t.start(H, 2, 1);
  for (const empty of ['', undefined, null]) {
    const list = t.info(empty);
    assert.equal(list.ok, true);
    assert.deepEqual(list.requests.map((q) => [q.r, q.grade, q.class, q.check]), [[b.r, 2, 1, b.check], [a.r, 1, 3, a.check]]);
    assert.deepEqual(list.requests[0], { r: b.r, grade: 2, class: 1, check: b.check, expiresInSec: 600, ageSec: 0 });
    const text = JSON.stringify(list);
    for (const secret of [H, S, TOKEN, TK]) assert.ok(!text.includes(secret));
  }
  assert.equal(t.ttl.PAIR_INDEX, 600);
});

test('목록: 열쇠가 없거나 틀리면(학생) bad_key, 열쇠가 없는 서버도 bad_key', () => {
  const t = env();
  t.start();
  for (const k of ['', 'x', 'A'.repeat(43), null]) assert.deepEqual(t.info('', k), { ok: false, error: 'bad_key' }, String(k));
  assert.deepEqual(plain(t.run('pairInfo()')), { ok: false, error: 'bad_key' });
  const u = env({ teacherKey: null });
  assert.deepEqual(u.info('', ''), { ok: false, error: 'bad_key' });
});

test('목록: 승인·거절하면 빠지고(모든 교사 화면에서 사라짐), 10분이 지나면 빠진다', () => {
  const t = env();
  const a = t.start(H, 1, 3);
  const b = t.start(H, 1, 4);
  const c = t.start(H, 1, 5);
  assert.equal(t.decide(a.r, 'approve', '가명교사').ok, true);
  assert.equal(t.decide(b.r, 'reject').ok, true);
  assert.deepEqual(t.info('').requests.map((q) => q.r), [c.r]);
  assert.deepEqual(JSON.parse(t.cache.PAIR_INDEX).map((x) => x.r), [c.r]);
  assert.equal(t.log().length, 2, '기록은 그대로 남는다');
  t.later(600);
  assert.deepEqual(t.info(''), { ok: true, requests: [] });
});

test('목록: S를 5번 틀려 지워진 요청도 빠진다, 색인이 깨졌거나 요청이 캐시에서 사라졌으면 그것만 빼고 보인다', () => {
  const t = env();
  const a = t.start(H, 1, 3);
  const b = t.start(H, 1, 4);
  for (let i = 0; i < 5; i++) t.claim(a.r, 'ff'.repeat(32));
  assert.deepEqual(t.info('').requests.map((q) => q.r), [b.r]);
  delete t.cache['PAIR:' + b.r];
  assert.deepEqual(t.info(''), { ok: true, requests: [] });
  t.cache.PAIR_INDEX = '{깨짐';
  assert.deepEqual(t.info(''), { ok: true, requests: [] });
  const c = t.start(H, 2, 2);
  assert.deepEqual(t.info('').requests.map((q) => q.r), [c.r], '깨진 색인 위에 다시 쓴다');
});

test('목록: 목록을 읽는 것은 잠그지 않고 아무것도 바꾸지 않는다', () => {
  const t = env();
  t.start();
  const before = JSON.stringify(t.cache);
  const locks = t.events.filter((e) => e === 'lock').length;
  t.info('');
  assert.equal(JSON.stringify(t.cache), before);
  assert.equal(t.events.filter((e) => e === 'lock').length, locks);
});

test('목록: 캐시 오류는 server_error (예외 문구를 내보내지 않는다)', () => {
  const t = env({ cacheFails: true });
  assert.deepEqual(t.info(''), { ok: false, error: 'server_error' });
});
