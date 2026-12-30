// 데이터 이전 ② 다른 계정으로 옮기기의 순수 규칙 시험 (docs/design-handover.md 4장, 5-2). 주소·토큰·비밀은 시험용 가짜 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import * as m from './handover-move.js';
import { isWebAppUrl } from './directory-link.js';

const OLD = 'https://script.google.com/macros/s/' + 'O'.repeat(40) + '/exec';
const NEW = 'https://script.google.com/macros/s/' + 'N'.repeat(40) + '/exec';
const UA = '11111111-2222-4333-8444-555555555555';
const UB = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hmacHex = (k, msg) => createHmac('sha256', Buffer.from(k, 'utf8')).update(msg, 'utf8').digest('hex');
const T0 = Date.parse('2026-12-30T03:00:00Z');
const MIN = 60000;

test('이전 코드: 비밀은 base64url 32자, UUID가 틀리거나 같으면 만들지 않는다, 코드 모양 왕복', () => {
  const s = m.makeMoveSecret(UA, UB);
  assert.match(s, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(s, m.makeMoveSecret(UB, UA));
  assert.throws(() => m.makeMoveSecret(UA, UA));
  assert.throws(() => m.makeMoveSecret('x', UB));
  const code = m.buildMoveCode(OLD, s, isWebAppUrl);
  assert.equal(code, OLD + '#mv=' + s);
  assert.deepEqual(m.parseMoveCode('  ' + code + '\n', isWebAppUrl), { url: OLD, secret: s });
  const table = [
    ['빈 값', ''],
    ['샵 없음', OLD],
    ['시험 주소(/dev)', OLD.replace('/exec', '/dev') + '#mv=' + s],
    ['다른 사이트', 'https://example.com/exec#mv=' + s],
    ['비밀 짧음', OLD + '#mv=abc'],
    ['비밀에 다른 글자', OLD + '#mv=' + s.slice(0, 31) + '!'],
    ['글자가 아님', null],
  ];
  for (const [name, text] of table) assert.equal(m.parseMoveCode(text, isWebAppUrl), null, name);
  assert.equal(m.buildMoveCode('http://x/exec', s, isWebAppUrl), null);
});

// 코드 수명 표: [이름, 기록, 요청, 기대(ok·error·fail·다음 상태)]
test('코드 수명 (표): 기한, 한 번만, 주소, 단계 순서', () => {
  const h = sha('secret');
  const wait = m.newCodeRecord(h, T0);
  const taken = { h, exp: wait.exp, state: 'taken', to: NEW, takenAt: T0 + 5 * MIN };
  const done = { ...taken, state: 'done', doneAt: T0 + 6 * MIN };
  const table = [
    ['peek: 기한 안', wait, { step: 'peek', hash: h, nowMs: T0 + 29 * MIN }, { ok: true, next: null }],
    ['peek: 30분 지남', wait, { step: 'peek', hash: h, nowMs: T0 + 31 * MIN }, { ok: false, error: 'expired', fail: false }],
    ['peek: 틀린 비밀', wait, { step: 'peek', hash: sha('other'), nowMs: T0 }, { ok: false, error: 'bad_code', fail: true }],
    ['peek: 코드 없음', null, { step: 'peek', hash: h, nowMs: T0 }, { ok: false, error: 'bad_code', fail: true }],
    ['peek: 이미 가져감', taken, { step: 'peek', hash: h, nowMs: T0 + 6 * MIN }, { ok: false, error: 'used', fail: false }],
    ['take: 기한 안', wait, { step: 'take', hash: h, to: NEW, nowMs: T0 + 10 * MIN }, { ok: true, state: 'taken' }],
    ['take: 두 번째', taken, { step: 'take', hash: h, to: NEW, nowMs: T0 + 6 * MIN }, { ok: false, error: 'used', fail: false }],
    ['take: 기한 지남', wait, { step: 'take', hash: h, to: NEW, nowMs: T0 + 30 * MIN + 1 }, { ok: false, error: 'expired', fail: false }],
    ['take: 주소 없음', wait, { step: 'take', hash: h, nowMs: T0 }, { ok: false, error: 'bad_to', fail: false }],
    ['done: take 전', wait, { step: 'done', hash: h, to: NEW, nowMs: T0 }, { ok: false, error: 'bad_step', fail: false }],
    ['done: take한 주소', taken, { step: 'done', hash: h, to: NEW, nowMs: T0 + 20 * MIN }, { ok: true, state: 'done' }],
    ['done: 코드 기한이 지나도 take 뒤 30분 안이면', taken, { step: 'done', hash: h, to: NEW, nowMs: T0 + 34 * MIN }, { ok: true, state: 'done' }],
    ['done: 다른 주소', taken, { step: 'done', hash: h, to: OLD, nowMs: T0 + 6 * MIN }, { ok: false, error: 'bad_to', fail: false }],
    ['done: take 뒤 30분 지남', taken, { step: 'done', hash: h, to: NEW, nowMs: T0 + 36 * MIN }, { ok: false, error: 'expired', fail: false }],
    ['done: 이미 끝남', done, { step: 'done', hash: h, to: NEW, nowMs: T0 + 7 * MIN }, { ok: false, error: 'used', fail: false }],
    ['done: 틀린 비밀', taken, { step: 'done', hash: sha('x'), to: NEW, nowMs: T0 + 6 * MIN }, { ok: false, error: 'bad_code', fail: true }],
    ['모르는 단계', wait, { step: 'push', hash: h, nowMs: T0 }, { ok: false, error: 'bad_step', fail: false }],
  ];
  for (const [name, rec, req, want] of table) {
    const got = m.codeStep(rec, req);
    assert.equal(got.ok, want.ok, name);
    if (!want.ok) assert.deepEqual(got, want, name);
    else if (want.state) assert.equal(got.next.state, want.state, name);
    else assert.deepEqual(got, want, name);
  }
  const t = m.codeStep(wait, { step: 'take', hash: h, to: NEW, nowMs: T0 + 10 * MIN });
  assert.deepEqual(t.next, { h, exp: wait.exp, state: 'taken', to: NEW, takenAt: T0 + 10 * MIN });
});

test('코드 다시 내기: 새 기록은 이전 해시를 버리므로 이전 코드는 bad_code', () => {
  const first = m.newCodeRecord(sha('first'), T0);
  const second = m.newCodeRecord(sha('second'), T0 + MIN);
  assert.equal(m.codeStep(second, { step: 'peek', hash: sha('first'), nowMs: T0 + 2 * MIN }).error, 'bad_code');
  assert.equal(m.codeStep(second, { step: 'peek', hash: sha('second'), nowMs: T0 + 2 * MIN }).ok, true);
  assert.equal(first.state, 'wait');
});

test('실패 상한 (표): 10분에 20번까지는 두고 21번째에 버린다, 10분 지난 것은 세지 않는다', () => {
  let stamps = [];
  for (let i = 1; i <= 20; i++) {
    const r = m.countFailure(stamps, T0 + i * 1000);
    assert.equal(r.discard, false, String(i));
    stamps = r.stamps;
  }
  assert.equal(m.countFailure(stamps, T0 + 21000).discard, true);
  assert.equal(m.countFailure(stamps, T0 + 11 * MIN).discard, false, '10분 지난 실패는 빠진다');
  assert.equal(m.countFailure('깨진 값', T0).discard, false);
});

test('기록 읽기: 모양이 틀리면 null, 저장 모양 왕복', () => {
  const rec = m.newCodeRecord(sha('a'), T0);
  assert.deepEqual(m.parseCodeRecord(m.serializeCodeRecord(rec)), rec);
  for (const raw of [null, '', '{', '{"h":"x","exp":1,"state":"wait"}', JSON.stringify({ ...rec, state: 'taken' }), JSON.stringify({ ...rec, state: 'zz' })]) assert.equal(m.parseCodeRecord(raw), null, String(raw));
  assert.equal(m.newCodeRecord('짧음', T0), null);
});

test('창 상태 (표): none·wait·expired·taken·stalled·done, 비밀·해시는 싣지 않는다', () => {
  const h = sha('s');
  const wait = m.newCodeRecord(h, T0);
  const taken = { h, exp: wait.exp, state: 'taken', to: NEW, takenAt: T0 };
  const table = [
    ['없음', null, T0, { state: 'none' }],
    ['기다림', wait, T0 + 10 * MIN, { state: 'wait', minutesLeft: 20 }],
    ['기한 지남', wait, T0 + 31 * MIN, { state: 'expired' }],
    ['가져가는 중', taken, T0 + MIN, { state: 'taken', to: NEW, at: T0 }],
    ['멈춤', taken, T0 + 31 * MIN, { state: 'stalled', to: NEW, at: T0 }],
    ['끝', { ...taken, state: 'done', doneAt: T0 + MIN }, T0 + 2 * MIN, { state: 'done', to: NEW, at: T0 + MIN }],
  ];
  for (const [name, rec, now, want] of table) {
    const v = m.codeView(rec, now);
    assert.deepEqual(v, want, name);
    assert.ok(!JSON.stringify(v).includes(h), name);
  }
});

test('옮김 상태와 응답 (표)', () => {
  const raw = m.serializeMoved(NEW, T0);
  assert.deepEqual(m.parseMoved(raw), { to: NEW, at: T0 });
  for (const bad of [null, '', NEW, '{"to":"javascript:1/exec","at":1}', '{"to":"https://x/exec"}']) assert.equal(m.parseMoved(bad), null, String(bad));
  assert.equal(m.serializeMoved('ftp://x/exec', T0), null);
  const table = [
    ['7일 안', T0 + 6 * 86400000, true],
    ['7일 지남', T0 + 8 * 86400000, false],
  ];
  for (const [name, now, want] of table) assert.equal(m.canCancelMove({ to: NEW, at: T0 }, now), want, name);
  assert.equal(m.canCancelMove(null, T0), false);
  assert.deepEqual(m.movedPollResponse(NEW, 57), { ok: true, calls: [], moved: NEW, cursor: 57 });
  assert.deepEqual(m.movedPollResponse(NEW, -1), { ok: true, calls: [], moved: NEW });
  assert.deepEqual(m.movedError(NEW), { ok: false, error: 'moved', movedTo: NEW });
  assert.equal(m.isMovedResult(m.movedError(NEW)), true);
  assert.equal(m.isMovedResult({ ok: false, error: 'moved', movedTo: 'javascript:alert(1)' }), false);
  assert.equal(m.isMovedResult({ ok: false, error: 'bad_key' }), false);
});

test('교사 이름 넘겨 주기: 새 주소 링크(열쇠는 k=, 이름·학년·반·장소는 조각) 왕복, 틀린 조각은 버린다', () => {
  const key = 'k'.repeat(43);
  const url = m.teacherForwardUrl(NEW, key, { name: ' 가명 교사 ', grade: 2, class: 3, place: '교무실 & 2층' });
  assert.equal(url, NEW + '?page=teacher&k=' + key + '#n=' + encodeURIComponent('가명 교사') + '&g=2&c=3&p=' + encodeURIComponent('교무실 & 2층'));
  assert.deepEqual(m.parseTeacherFragment(url.slice(url.indexOf('#')), 20, 20), { name: '가명 교사', grade: 2, class: 3, place: '교무실 & 2층' });
  assert.equal(m.teacherForwardUrl(NEW, key, null), NEW + '?page=teacher&k=' + key);
  assert.equal(m.teacherForwardUrl(NEW, '', { name: '가명' }), NEW + '?page=teacher#n=' + encodeURIComponent('가명'));
  assert.equal(m.teacherForwardUrl('javascript:x', key, null), null);
  const table = [
    ['빈 조각', '', null],
    ['이름 없음', '#g=1&c=2', null],
    ['이름이 김', '#n=' + 'ㄱ'.repeat(21), null],
    ['깨진 글자', '#n=%E0%A4%A', null],
    ['학년만', '#n=a&g=1', { name: 'a' }],
    ['반이 0', '#n=a&g=1&c=0', { name: 'a' }],
    ['장소가 김', '#n=a&p=' + 'x'.repeat(21), { name: 'a' }],
  ];
  for (const [name, hash, want] of table) assert.deepEqual(m.parseTeacherFragment(hash, 20, 20), want, name);
});

test('웹 보드 넘겨 주기: 토큰·학년·반은 조각으로만, 틀리면 null', () => {
  const token = 'a'.repeat(64);
  const url = m.boardForwardUrl(NEW, token, 1, 2);
  assert.equal(url, NEW + '?page=board#t=' + token + '&g=1&c=2');
  assert.deepEqual(m.parseBoardFragment(url.slice(url.indexOf('#'))), { token, grade: 1, class: 2 });
  for (const hash of ['', '#t=abc&g=1&c=1', '#t=' + token + '&g=0&c=1', '#t=' + token + '&g=1']) assert.equal(m.parseBoardFragment(hash), null, hash);
  assert.equal(m.boardForwardUrl(NEW, 'x', 1, 1), null);
});

test('boardKnow: 같은 토큰이면 맞는 주소로 답하고, 틀린 토큰·다른 주소·모양 틀림은 거절 (토큰은 오가지 않는다)', () => {
  const token = 'b'.repeat(64);
  const n = '0123456789abcdef0123456789abcdef';
  const p = hmacHex(token, m.knowMessage('board', NEW, n));
  const ok = m.answerKnow({ n, p, token, urls: [OLD, NEW], hmacHex });
  assert.deepEqual(ok, { ok: true, url: NEW, q: hmacHex(token, 'chilpari-know|server|' + NEW + '|' + n) });
  assert.equal(m.knowMessage('board', NEW, n), 'chilpari-know|board|' + NEW + '|' + n);
  const table = [
    ['다른 토큰으로 만든 p', { n, p: hmacHex('c'.repeat(64), m.knowMessage('board', NEW, n)), token, urls: [NEW] }, 'bad_proof'],
    ['다른 서버 주소로 만든 p', { n, p: hmacHex(token, m.knowMessage('board', OLD, n)), token, urls: [NEW] }, 'bad_proof'],
    ['n 모양', { n: 'xyz', p, token, urls: [NEW] }, 'bad_request'],
    ['p 모양', { n, p: 'zz', token, urls: [NEW] }, 'bad_request'],
    ['서버에 토큰 평문 없음', { n, p, token: null, urls: [NEW] }, 'not_ready'],
  ];
  for (const [name, args, error] of table) assert.deepEqual(m.answerKnow({ ...args, hmacHex }), { ok: false, error }, name);
  assert.ok(!JSON.stringify(ok).includes(token));
  assert.equal(m.knowMessage('other', NEW, n), null);
});

test('boardKnow 상한: 10분에 60번', () => {
  let stamps = [];
  for (let i = 0; i < 60; i++) {
    const r = m.admitWindow(stamps, T0 + i, m.KNOW_WINDOW_SEC, m.KNOW_MAX);
    assert.equal(r.ok, true);
    stamps = r.stamps;
  }
  assert.equal(m.admitWindow(stamps, T0 + 100, m.KNOW_WINDOW_SEC, m.KNOW_MAX).ok, false);
  assert.equal(m.admitWindow(stamps, T0 + 11 * MIN, m.KNOW_WINDOW_SEC, m.KNOW_MAX).ok, true);
});
