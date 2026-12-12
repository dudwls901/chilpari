import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePollArgs, selectBoardCalls, canSkipRead } from './poll.js';

const NOW = '2026-12-10T09:05:00.000Z';
const rec = (seq, patch = {}) => ({
  seq, id: 'id' + seq, createdAt: '2026-12-10T09:00:00.000Z', expiresAt: '2026-12-10T09:10:00.000Z',
  sender: '가명교사', grade: 1, class: 2, type: 'STUDENT', number: 3, name: '별하율', message: '준비물', place: '과학실',
  status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '', ...patch,
});
const sel = (records, cursor = 0, grade = 1, klass = 2) => selectBoardCalls(records, { grade, class: klass, cursor, now: NOW });

// [이름, 인자, 기대]
const ARGS = [
  ['정상', [1, 2, 5], { ok: true, grade: 1, class: 2, cursor: 5 }],
  ['글자로 온 숫자', ['1', '2', '5'], { ok: true, grade: 1, class: 2, cursor: 5 }],
  ['커서 없음은 0', [1, 2, undefined], { ok: true, grade: 1, class: 2, cursor: 0 }],
  ['커서 null/빈 글은 0', [1, 2, null], { ok: true, grade: 1, class: 2, cursor: 0 }],
  ['학년 0', [0, 2, 0], { ok: false, error: 'bad_request' }],
  ['반이 글자', [1, '가', 0], { ok: false, error: 'bad_request' }],
  ['학년 없음', [undefined, 2, 0], { ok: false, error: 'bad_request' }],
  ['커서가 음수', [1, 2, -1], { ok: false, error: 'bad_request' }],
  ['커서가 소수', [1, 2, 1.5], { ok: false, error: 'bad_request' }],
  ['커서가 글자', [1, 2, 'abc'], { ok: false, error: 'bad_request' }],
];
for (const [name, args, expected] of ARGS) test(`validatePollArgs: ${name}`, () => assert.deepEqual(validatePollArgs(...args), expected));

test('반 필터: 같은 학년·반의 학생 호출과 반 호출만, 다른 반은 제외', () => {
  const r = sel([rec(1), rec(2, { type: 'CLASS', number: null, name: '' }), rec(3, { class: 3 }), rec(4, { grade: 2 })]);
  assert.deepEqual(r.calls.map((c) => c.seq), [1, 2]);
});

// [이름, 커서, 기대 순번들]
const CURSOR = [
  ['0이면 전부', 0, [1, 2, 3]],
  ['커서와 같은 순번은 제외', 2, [3]],
  ['마지막 순번이면 없음', 3, []],
  ['커서가 더 크면 없음', 9, []],
];
for (const [name, cursor, seqs] of CURSOR) test(`커서: ${name}`, () => assert.deepEqual(sel([rec(1), rec(2), rec(3)], cursor).calls.map((c) => c.seq), seqs));

test('만료 제외: 정각은 아직 보이고, 지나면 제외, 저장된 EXPIRED도 제외', () => {
  const r = sel([rec(1, { expiresAt: NOW }), rec(2, { expiresAt: '2026-12-10T09:04:59.999Z' }), rec(3, { status: 'EXPIRED' })]);
  assert.deepEqual(r.calls.map((c) => c.seq), [1]);
});

test('표시 시도 호출은 만료 전이면 그대로 돌려준다 (커서가 중복을 막는다)', () => {
  assert.deepEqual(sel([rec(1, { status: 'DISPLAY_ATTEMPTED' })]).calls.map((c) => c.seq), [1]);
});

test('필드 제한: 보낸사람·상태·학년·반 등은 담지 않는다', () => {
  const [c] = sel([rec(1)]).calls;
  assert.deepEqual(Object.keys(c).sort(), ['expiresAt', 'id', 'message', 'name', 'number', 'place', 'seq', 'type']);
  assert.ok(!JSON.stringify(c).includes('가명교사'));
});

test('순번 순서로 돌려준다', () => assert.deepEqual(sel([rec(3), rec(1), rec(2)]).calls.map((c) => c.seq), [1, 2, 3]));

test('반환 커서: 다른 반·만료 호출도 읽은 것이니 건너뛴다. 줄어들지 않는다', () => {
  assert.equal(sel([rec(1), rec(2, { class: 9 }), rec(3, { status: 'EXPIRED' })], 0).cursor, 3);
  assert.equal(sel([], 7).cursor, 7);
  assert.equal(sel([rec(1)], 7).cursor, 7);
});

test('순번이 깨진 기록은 건너뛴다', () => {
  assert.deepEqual(sel([rec(null), rec(undefined), rec(2)]).calls.map((c) => c.seq), [2]);
});

// [이름, 캐시값, 커서, 기대]
const SKIP = [
  ['캐시 ≤ 커서', '5', 5, true],
  ['캐시 < 커서', '3', 5, true],
  ['캐시 > 커서', '6', 5, false],
  ['캐시 없음', undefined, 5, false],
  ['캐시 null', null, 5, false],
  ['캐시가 깨짐', 'abc', 5, false],
  ['숫자 캐시', 5, 5, true],
];
for (const [name, cache, cursor, expected] of SKIP) test(`canSkipRead: ${name}`, () => assert.equal(canSkipRead(cache, cursor), expected));
