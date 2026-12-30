import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, formatClockSeconds, formatDate, className, schoolLabel, SCHOOL_LABEL_MAX, validateSettings, serializeSettings, parseStoredSettings, connectionState, nextPollDelayMs, describePollResult, serializeShown, parseShown, MASKED_CODE } from './board-ui.js';

const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', ''); // 시험용 값(UUID 두 개를 이은 것)
const CODE = `https://script.google.com/macros/s/EXAMPLE/exec#${TOKEN}`;

test('시계와 날짜', () => {
  const d = new Date(2026, 11, 12, 9, 5, 3); // 2026-12-12 토요일
  assert.equal(formatClock(d), '09:05');
  assert.equal(formatClockSeconds(d), '09:05:03');
  assert.equal(formatDate(d), '12월 12일 토요일');
  assert.equal(formatClock(new Date(2026, 0, 1, 0, 0, 0)), '00:00');
  assert.equal(formatClock(new Date(2026, 0, 1, 23, 59, 59)), '23:59');
});

test('반 이름', () => assert.equal(className(1, 3), '1학년 3반'));

test('학교 이름 표시', () => {
  for (const [input, want] of [
    ['샘플중학교', '샘플중학교'],
    ['  샘플중학교 ', '샘플중학교'],
    ['', ''],
    ['   ', ''],
    [undefined, ''],
    [null, ''],
    [123, ''],
    ['샘플\n중학교', '샘플중학교'],
    ['가'.repeat(30), '가'.repeat(SCHOOL_LABEL_MAX)],
  ]) assert.equal(schoolLabel(input), want, String(input));
});

// [이름, 입력, 기대]
const SETTINGS = [
  ['정상', { code: CODE, grade: 1, klass: 3 }, { ok: true, settings: { token: TOKEN, grade: 1, class: 3 } }],
  ['글자로 온 숫자', { code: CODE, grade: '2', klass: '11' }, { ok: true, settings: { token: TOKEN, grade: 2, class: 11 } }],
  ['앞뒤 공백이 있는 코드', { code: `  ${CODE}\n`, grade: 1, klass: 1 }, { ok: true, settings: { token: TOKEN, grade: 1, class: 1 } }],
  ['코드를 비우면 저장된 토큰', { code: '', grade: 1, klass: 1, savedToken: TOKEN }, { ok: true, settings: { token: TOKEN, grade: 1, class: 1 } }],
  ['새 코드가 저장된 토큰보다 우선', { code: CODE, grade: 1, klass: 1, savedToken: 'a'.repeat(64) }, { ok: true, settings: { token: TOKEN, grade: 1, class: 1 } }],
  ['코드도 저장된 토큰도 없음', { code: '', grade: 1, klass: 1 }, { ok: false, error: 'bad_code' }],
  ['엉터리 코드', { code: '엉터리', grade: 1, klass: 1, savedToken: TOKEN }, { ok: false, error: 'bad_code' }],
  ['토큰이 짧은 코드', { code: 'https://x.example/exec#abc', grade: 1, klass: 1 }, { ok: false, error: 'bad_code' }],
  ['저장된 토큰이 깨짐', { code: '', grade: 1, klass: 1, savedToken: 'xyz' }, { ok: false, error: 'bad_code' }],
  ['학년 0', { code: CODE, grade: 0, klass: 1 }, { ok: false, error: 'bad_grade' }],
  ['학년 10', { code: CODE, grade: 10, klass: 1 }, { ok: false, error: 'bad_grade' }],
  ['학년이 글자', { code: CODE, grade: '가', klass: 1 }, { ok: false, error: 'bad_grade' }],
  ['학년 없음', { code: CODE, klass: 1 }, { ok: false, error: 'bad_grade' }],
  ['반 0', { code: CODE, grade: 1, klass: 0 }, { ok: false, error: 'bad_class' }],
  ['반 100', { code: CODE, grade: 1, klass: 100 }, { ok: false, error: 'bad_class' }],
  ['반이 소수', { code: CODE, grade: 1, klass: 1.5 }, { ok: false, error: 'bad_class' }],
];
for (const [name, input, expected] of SETTINGS) test(`validateSettings: ${name}`, () => assert.deepEqual(validateSettings(input), expected));

test('저장: 서버 주소는 저장하지 않고, 다시 읽으면 같다', () => {
  const text = serializeSettings({ token: TOKEN, grade: 2, class: 5 });
  assert.ok(!text.includes('script.google.com'));
  assert.deepEqual(parseStoredSettings(text), { token: TOKEN, grade: 2, class: 5 });
});

for (const [name, text] of [['빈 글', ''], ['null', null], ['JSON이 아님', '{깨짐'], ['배열', '[]'], ['버전이 다름', JSON.stringify({ v: 2, token: TOKEN, grade: 1, class: 1 })], ['토큰이 짧음', JSON.stringify({ v: 1, token: 'abc', grade: 1, class: 1 })], ['학년이 이상함', JSON.stringify({ v: 1, token: TOKEN, grade: 0, class: 1 })]]) {
  test(`parseStoredSettings: ${name} → null`, () => assert.equal(parseStoredSettings(text), null));
}

test('가려서 보여 주는 글자에는 토큰이 없다', () => assert.ok(!MASKED_CODE.includes('3f2b') && MASKED_CODE.length > 0));

// [이름, 마지막 성공(ms) 또는 null, 연속 실패, 지금(ms), 기대 연결됨]
const NOW = 1_000_000;
const STATES = [
  ['방금 성공', NOW - 2000, 0, NOW, true],
  ['15초 전 정각', NOW - 15000, 0, NOW, true],
  ['15초보다 오래됨', NOW - 15001, 0, NOW, false],
  ['실패 1번은 아직 연결됨', NOW - 4000, 1, NOW, true],
  ['실패 2번이면 끊김', NOW - 4000, 2, NOW, false],
  ['한 번도 성공 못 함', null, 0, NOW, false],
];
for (const [name, lastOkAt, failures, now, expected] of STATES) {
  test(`connectionState: ${name}`, () => {
    const s = connectionState({ lastOkAt, failures, now });
    assert.equal(s.connected, expected);
    assert.equal(s.label, expected ? '● 연결됨' : '○ 끊김');
  });
}

// [이름, 입력, 기대 ms]
const DELAYS = [
  ['빠른 응답은 나머지만 기다린다', { startedAt: 0, finishedAt: 1000, intervalSec: 3, failures: 0 }, 2000],
  ['느린 응답은 곧바로(0)', { startedAt: 0, finishedAt: 3057, intervalSec: 3, failures: 0 }, 0],
  ['응답이 간격과 같으면 0', { startedAt: 0, finishedAt: 3000, intervalSec: 3, failures: 0 }, 0],
  ['실패 1번: 3초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 1 }, 3000],
  ['실패 2번: 6초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 2 }, 6000],
  ['실패 3번: 12초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 3 }, 12000],
  ['실패 4번: 24초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 4 }, 24000],
  ['실패가 아주 많아도 24초에서 멈춘다(4번째부터 같다)', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 50 }, 24000],
];
for (const [name, input, expected] of DELAYS) test(`nextPollDelayMs: ${name}`, () => assert.equal(nextPollDelayMs(input), expected));

test('nextPollDelayMs: 간격이 길면 30초에서 멈춘다', () => assert.equal(nextPollDelayMs({ startedAt: 0, finishedAt: 0, intervalSec: 20, failures: 3 }), 30000));

test('describePollResult', () => {
  assert.deepEqual(describePollResult({ ok: true, calls: [] }), { ok: true, text: '연결되었습니다.' });
  assert.match(describePollResult({ ok: false, error: 'bad_token' }).text, /연결 코드가 맞지 않습니다/);
  assert.match(describePollResult({ ok: false, error: 'not_ready' }).text, /준비되지 않았습니다/);
  assert.match(describePollResult({ ok: false, error: '???' }).text, /연결하지 못했습니다/);
  assert.equal(describePollResult(null).ok, false);
  assert.equal(describePollResult({ ok: false, error: 'bad_token' }).ok, false);
});

test('띄운 순번 저장: 같은 학년·반이면 읽고, 다르거나 깨졌으면 0', () => {
  const text = serializeShown(1, 3, 42);
  assert.equal(parseShown(text, 1, 3), 42);
  assert.equal(parseShown(text, 1, 4), 0, '다른 반');
  assert.equal(parseShown(text, 2, 3), 0, '다른 학년');
  for (const bad of ['', null, undefined, '{깨짐', '[]', JSON.stringify({ v: 2, grade: 1, class: 3, seq: 5 }), JSON.stringify({ v: 1, grade: 1, class: 3, seq: -1 }), JSON.stringify({ v: 1, grade: 1, class: 3, seq: '5' })]) {
    assert.equal(parseShown(bad, 1, 3), 0, String(bad));
  }
});
