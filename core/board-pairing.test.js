// core/board-pairing.js 시험: 웹 보드 QR 연결 흐름을 가짜 서버(google.script.run 대신)·가짜 타이머·가짜 시계로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createPairingFlow, readStart, readClaim, bytesToHex, formatRemaining, gradeChoices, classChoices,
  STEP, QR_STATE, FAILURE, CLAIM_INTERVAL_MS, BUSY_RETRY_MS, CONNECTED_SHOW_MS, MAX_RENEWALS, TICK_MS,
} from './board-pairing.js';
import { secretMatches, WAIT_SEC } from './pairing.js';

const R1 = 'AbCdEfGh12345678';
const R2 = 'ZyXwVuTs87654321';
const TOKEN = 'ab'.repeat(32);
const LINK = (r) => `https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=${r}`;
const START_OK = (r = R1, check = '0427') => ({ ok: true, r, check, approveUrl: LINK(r), expiresInSec: 600 });

const sha256Bytes = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const sha256Text = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

// 가짜 환경: 서버 호출은 calls에 쌓고 시험이 ok/fail로 답한다. 타이머는 시험이 시계를 움직여 실행한다.
function harness({ secretFails = false } = {}) {
  const env = { now: 1_000_000, calls: [], timers: [], renders: [], saved: [], done: [], secrets: [], saveResult: true };
  let n = 0;
  const flow = createPairingFlow({
    call: (name, args, ok, fail) => env.calls.push({ name, args, ok, fail }),
    schedule: (ms, fn) => {
      const t = { at: env.now + ms, fn, live: true };
      env.timers.push(t);
      return () => { t.live = false; };
    },
    now: () => env.now,
    makeSecret: (done) => {
      if (secretFails) return done(null, null);
      n++;
      const bytes = Array.from({ length: 32 }, (_, i) => (i * 7 + n) & 255);
      const s = bytesToHex(bytes);
      env.secrets.push(s);
      done(s, sha256Bytes(bytes));
    },
    save: (s) => { env.saved.push(s); return env.saveResult; },
    done: (stored) => env.done.push(stored),
    render: (ui) => env.renders.push(ui),
  });
  env.flow = flow;
  env.ui = () => flow.state();
  env.last = (name) => env.calls.filter((c) => c.name === name).at(-1);
  env.count = (name) => env.calls.filter((c) => c.name === name).length;
  // 시계를 ms만큼 움직이며 때가 된 타이머를 순서대로 실행한다
  env.advance = (ms) => {
    const end = env.now + ms;
    for (;;) {
      const due = env.timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      env.now = due.at;
      due.fn();
    }
    env.now = end;
  };
  return env;
}

function toQr(env, grade = 1, klass = 3) {
  env.flow.start();
  env.flow.pickGrade(grade);
  env.flow.pickClass(klass);
}

test('숫자 단추: 학년 1~6, 반 1~20 (pairClasses는 doPost 전용이라 화면에서 부르지 않는다)', () => {
  assert.deepEqual(gradeChoices(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(classChoices(), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('학년 → 반 → pairStart(h, 학년, 반): h는 S 원본 바이트의 SHA-256이라 서버 검사와 맞는다', () => {
  const env = harness();
  env.flow.start();
  assert.equal(env.ui().step, STEP.GRADE);
  env.flow.pickGrade(2);
  assert.equal(env.ui().step, STEP.CLASS);
  assert.equal(env.ui().grade, 2);
  env.flow.pickClass(7);
  assert.equal(env.ui().step, STEP.QR);
  assert.equal(env.ui().qr, QR_STATE.STARTING);
  const start = env.last('pairStart');
  assert.equal(start.args[1], 2);
  assert.equal(start.args[2], 7);
  assert.match(start.args[0], /^[0-9a-f]{64}$/);
  assert.ok(secretMatches(env.secrets[0], start.args[0], (b) => sha256Bytes(b), sha256Text), '서버(core/pairing.js)의 S 확인을 통과한다');
});

test('범위 밖 학년·반, 순서가 틀린 단추는 무시한다', () => {
  const env = harness();
  env.flow.start();
  env.flow.pickClass(3);
  assert.equal(env.ui().step, STEP.GRADE);
  for (const g of [0, 7, 1.5, '1', null]) env.flow.pickGrade(g);
  assert.equal(env.ui().step, STEP.GRADE);
  env.flow.pickGrade(1);
  for (const c of [0, 21, '3']) env.flow.pickClass(c);
  assert.equal(env.ui().step, STEP.CLASS);
  assert.equal(env.count('pairStart'), 0);
  env.flow.backToGrades();
  assert.equal(env.ui().step, STEP.GRADE);
  assert.equal(env.ui().grade, null);
});

test('대기 → 승인: 3초마다 pairClaim(r, s), 승인되면 토큰·학년·반을 저장하고 3초 뒤 대기 화면', () => {
  const env = harness();
  toQr(env, 1, 3);
  env.last('pairStart').ok(START_OK());
  const ui = env.ui();
  assert.equal(ui.qr, QR_STATE.WAITING);
  assert.deepEqual(ui.request, { r: R1, check: '0427', link: LINK(R1), expiresAt: env.now + 600000 });
  assert.equal(ui.remainingSec, 600);
  assert.equal(env.count('pairClaim'), 0, '바로 묻지 않는다');
  env.advance(CLAIM_INTERVAL_MS);
  assert.deepEqual(env.last('pairClaim').args, [R1, env.secrets[0]]);
  env.last('pairClaim').ok({ ok: true, state: 'waiting' });
  env.advance(CLAIM_INTERVAL_MS);
  assert.equal(env.count('pairClaim'), 2);
  env.last('pairClaim').ok({ ok: true, state: 'approved', token: TOKEN.toUpperCase(), grade: 1, class: 3 });
  assert.equal(env.ui().step, STEP.CONNECTED);
  assert.deepEqual(env.saved, [{ token: TOKEN, grade: 1, class: 3 }], '연결 코드 경로와 같은 모양 { token, grade, class }');
  assert.equal(env.ui().request, null);
  assert.equal(env.done.length, 0);
  env.advance(CONNECTED_SHOW_MS);
  assert.deepEqual(env.done, [true]);
  env.advance(60000);
  assert.equal(env.count('pairClaim'), 2, '연결 뒤에는 묻지 않는다');
  for (const r of env.renders) {
    assert.ok(!JSON.stringify(r).includes(TOKEN), '화면 값에 토큰이 없다');
    assert.ok(!JSON.stringify(r).includes(env.secrets[0]), '화면 값에 S가 없다');
  }
});

test('저장하지 못해도(시크릿 창 등) 연결은 되고 done(false)로 알린다', () => {
  const env = harness();
  env.saveResult = false;
  toQr(env);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').ok({ ok: true, state: 'approved', token: TOKEN, grade: 1, class: 3 });
  assert.equal(env.ui().stored, false);
  env.advance(CONNECTED_SHOW_MS);
  assert.deepEqual(env.done, [false]);
});

test('승인 응답의 학년·반이 없거나 범위 밖이면 요청한 값을 쓴다', () => {
  assert.deepEqual(readClaim({ ok: true, state: 'approved', token: TOKEN }, 2, 4), { kind: 'approved', token: TOKEN, grade: 2, class: 4 });
  assert.deepEqual(readClaim({ ok: true, state: 'approved', token: TOKEN, grade: 9, class: 0 }, 2, 4), { kind: 'approved', token: TOKEN, grade: 2, class: 4 });
  assert.deepEqual(readClaim({ ok: true, state: 'approved', token: TOKEN, grade: 3, class: 12 }, 2, 4), { kind: 'approved', token: TOKEN, grade: 3, class: 12 });
});

// pairStart 응답 표
for (const [name, res, want] of [
  ['정상', START_OK(), 'ok'],
  ['만료 초가 없으면 10분', { ok: true, r: R1, check: '0001', approveUrl: LINK(R1) }, 'ok'],
  ['busy', { ok: false, error: 'busy' }, 'busy'],
  ['not_ready', { ok: false, error: 'not_ready' }, 'not_ready'],
  ['bad_request(이전 서버)', { ok: false, error: 'bad_request' }, 'unsupported'],
  ['server_error', { ok: false, error: 'server_error' }, 'unsupported'],
  ['R 모양 틀림', { ok: true, r: 'short', check: '0427', approveUrl: LINK(R1) }, 'unsupported'],
  ['확인 숫자 모양 틀림', { ok: true, r: R1, check: '427', approveUrl: LINK(R1) }, 'unsupported'],
  ['승인 주소가 https가 아님', { ok: true, r: R1, check: '0427', approveUrl: 'javascript:alert(1)' }, 'unsupported'],
  ['승인 주소에 공백', { ok: true, r: R1, check: '0427', approveUrl: 'https://a b' }, 'unsupported'],
  ['응답 없음', undefined, 'unsupported'],
]) {
  test(`readStart: ${name} → ${want}`, () => {
    const out = readStart(res);
    assert.equal(out.kind, want);
    if (want === 'ok') assert.equal(out.expiresInSec, WAIT_SEC);
  });
}

// pairClaim 응답 표
for (const [name, res, want] of [
  ['waiting', { ok: true, state: 'waiting' }, 'waiting'],
  ['rejected', { ok: true, state: 'rejected' }, 'rejected'],
  ['approved', { ok: true, state: 'approved', token: TOKEN, grade: 1, class: 1 }, 'approved'],
  ['approved인데 토큰 모양이 틀림', { ok: true, state: 'approved', token: 'xyz' }, 'unsupported'],
  ['not_found', { ok: false, error: 'not_found' }, 'expired'],
  ['bad_secret', { ok: false, error: 'bad_secret' }, 'expired'],
  ['not_ready', { ok: false, error: 'not_ready' }, 'not_ready'],
  ['busy', { ok: false, error: 'busy' }, 'waiting'],
  ['server_error', { ok: false, error: 'server_error' }, 'waiting'],
  ['모르는 상태', { ok: true, state: '??' }, 'waiting'],
  ['응답 없음', null, 'waiting'],
]) {
  test(`readClaim: ${name} → ${want}`, () => {
    assert.equal(readClaim(res, 1, 1).kind, want);
  });
}

// 흐름 표: [이름, pairStart 응답 또는 'fail', 그 뒤 기대 단계·상태·실패]
for (const [name, answer, step, qr, failure] of [
  ['서버에 닿지 않음', 'fail', STEP.FAILED, null, FAILURE.UNREACHABLE],
  ['not_ready', { ok: false, error: 'not_ready' }, STEP.FAILED, null, FAILURE.NOT_READY],
  ['이전 서버(bad_request)', { ok: false, error: 'bad_request' }, STEP.FAILED, null, FAILURE.UNSUPPORTED],
  ['busy', { ok: false, error: 'busy' }, STEP.QR, QR_STATE.BUSY, null],
]) {
  test(`pairStart ${name} → ${step}${qr ? '/' + qr : ''}${failure ? '/' + failure : ''}`, () => {
    const env = harness();
    toQr(env);
    if (answer === 'fail') env.last('pairStart').fail(new Error('x'));
    else env.last('pairStart').ok(answer);
    assert.equal(env.ui().step, step);
    if (qr) assert.equal(env.ui().qr, qr);
    assert.equal(env.ui().failure, failure);
  });
}

test('busy: 10초 뒤 새 S로 다시 요청한다', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok({ ok: false, error: 'busy' });
  env.advance(BUSY_RETRY_MS - 1);
  assert.equal(env.count('pairStart'), 1);
  env.advance(1);
  assert.equal(env.count('pairStart'), 2);
  assert.notEqual(env.secrets[1], env.secrets[0]);
  assert.equal(env.ui().qr, QR_STATE.STARTING);
});

test('실패 화면의 [다시 시도]: 같은 학년·반으로 새 요청', () => {
  const env = harness();
  toQr(env, 4, 9);
  env.last('pairStart').fail();
  env.flow.retry();
  assert.equal(env.ui().step, STEP.QR);
  assert.deepEqual(env.last('pairStart').args.slice(1), [4, 9]);
});

test('거절됨 → 묻기를 멈추고 [다시 요청]이면 새 S·R', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').ok({ ok: true, state: 'rejected' });
  assert.equal(env.ui().qr, QR_STATE.REJECTED);
  assert.equal(env.ui().request, null);
  env.advance(60000);
  assert.equal(env.count('pairClaim'), 1);
  env.flow.retry();
  assert.equal(env.count('pairStart'), 2);
  env.last('pairStart').ok(START_OK(R2, '9999'));
  env.advance(CLAIM_INTERVAL_MS);
  assert.deepEqual(env.last('pairClaim').args, [R2, env.secrets[1]]);
});

test('묻는 중 끊김(실패 처리기)·busy는 다음 차례에 다시 묻는다', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').fail();
  assert.equal(env.ui().qr, QR_STATE.WAITING);
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').ok({ ok: false, error: 'busy' });
  env.advance(CLAIM_INTERVAL_MS);
  assert.equal(env.count('pairClaim'), 3);
});

test('not_found(캐시에서 사라짐)·bad_secret은 새 요청으로 바꾸고, 3번 바꾼 뒤에는 시간 지남', () => {
  const env = harness();
  toQr(env);
  for (let i = 0; i < MAX_RENEWALS; i++) {
    env.last('pairStart').ok(START_OK());
    env.advance(CLAIM_INTERVAL_MS);
    env.last('pairClaim').ok({ ok: false, error: i % 2 ? 'bad_secret' : 'not_found' });
    assert.equal(env.ui().qr, QR_STATE.STARTING, `${i + 1}번째 새 요청`);
  }
  assert.equal(env.count('pairStart'), MAX_RENEWALS + 1);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').ok({ ok: false, error: 'not_found' });
  assert.equal(env.ui().qr, QR_STATE.TIMED_OUT);
  env.flow.retry();
  assert.equal(env.count('pairStart'), MAX_RENEWALS + 2, '[다시 시작]은 횟수를 새로 센다');
});

test('남은 시간이 0이 되면 새 QR로 바꾼다(만료)', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok({ ...START_OK(), expiresInSec: 5 });
  env.advance(TICK_MS);
  assert.equal(env.ui().remainingSec, 4);
  env.advance(2000);
  env.last('pairClaim').ok({ ok: true, state: 'waiting' }); // 3초째 물음
  env.advance(2000);
  assert.equal(env.ui().qr, QR_STATE.STARTING);
  assert.equal(env.count('pairStart'), 2);
});

test('pairClaim not_ready(서버 토큰이 지워짐)는 실패 화면', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  env.last('pairClaim').ok({ ok: false, error: 'not_ready' });
  assert.equal(env.ui().step, STEP.FAILED);
  assert.equal(env.ui().failure, FAILURE.NOT_READY);
});

test('S·h를 만들 수 없는 브라우저(crypto.subtle 없음)는 서버를 부르지 않고 실패 화면', () => {
  const env = harness({ secretFails: true });
  toQr(env);
  assert.equal(env.count('pairStart'), 0);
  assert.equal(env.ui().step, STEP.FAILED);
  assert.equal(env.ui().failure, FAILURE.NO_CRYPTO);
});

test('늦게 온 응답은 버린다: 학년·반을 바꾼 뒤의 이전 pairStart·pairClaim 응답', () => {
  const env = harness();
  toQr(env, 1, 3);
  const oldStart = env.last('pairStart');
  env.flow.changeClass();
  assert.equal(env.ui().step, STEP.GRADE);
  oldStart.ok(START_OK());
  assert.equal(env.ui().step, STEP.GRADE, '이전 요청의 응답은 화면을 바꾸지 않는다');
  env.flow.pickGrade(2);
  env.flow.pickClass(1);
  env.last('pairStart').ok(START_OK());
  env.advance(CLAIM_INTERVAL_MS);
  const oldClaim = env.last('pairClaim');
  env.flow.changeClass();
  oldClaim.ok({ ok: true, state: 'approved', token: TOKEN, grade: 2, class: 1 });
  assert.equal(env.saved.length, 0, '취소한 요청의 승인은 저장하지 않는다');
  env.advance(60000);
  assert.equal(env.count('pairClaim'), 1, '취소한 뒤에는 묻지 않는다');
});

test('stop·dispose: 타이머를 끊고 더 묻지 않는다', () => {
  const env = harness();
  toQr(env);
  env.last('pairStart').ok(START_OK());
  env.flow.stop();
  env.advance(60000);
  assert.equal(env.count('pairClaim'), 0);
  env.flow.start();
  env.flow.pickGrade(1);
  env.flow.pickClass(1);
  env.last('pairStart').ok(START_OK());
  const before = env.renders.length;
  env.flow.dispose();
  env.advance(60000);
  assert.equal(env.count('pairClaim'), 0);
  assert.equal(env.renders.length, before);
});

test('도우미: 16진수, 남은 시간 글자', () => {
  assert.equal(bytesToHex([0, 15, 16, 255]), '000f10ff');
  assert.equal(bytesToHex(new Uint8Array([1, 2])), '0102');
  assert.throws(() => bytesToHex([256]));
  assert.equal(formatRemaining(582), '9:42');
  assert.equal(formatRemaining(5), '0:05');
  assert.equal(formatRemaining(-3), '0:00');
});
