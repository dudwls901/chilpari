import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import { CALL_COLUMNS } from './schema.js';
import { STATUS } from './state.js';
import { BODY_COLUMNS, bodyColumnRuns, consecutiveRuns, planCleanup } from './cleanup.js';

const H = 3600 * 1000;
const D = 24 * H;
const R = 30 * D; // 본문 보존 기간 30일 (BODY_RETENTION_SEC, 2026-12-27 사용자 결정)
const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();

// 가명 호출 한 줄. 생성시각 T0, 만료시각 T0+10분이 기본이다.
function row(extra = {}) {
  const v = {
    순번: 1, 호출ID: 'a'.repeat(32), 생성시각: at(0), 만료시각: at(600 * 1000), 보낸사람: '가명교사', 학년: 1, 반: 1, 유형: 'STUDENT',
    번호: 1, 이름: '별하율', 메시지: '가방', 장소: '교무실', 상태: STATUS.ACCEPTED, 수신시각: '', 표시시각: '', 표시상태: '', ...extra,
  };
  return CALL_COLUMNS.map((c) => v[c]);
}

// [이름, 상태, 지금(T0 기준 ms), 만료 대상인가]
const EXPIRE_TABLE = [
  ['ACCEPTED, 만료 전', STATUS.ACCEPTED, 599 * 1000, false],
  ['ACCEPTED, 만료 시각 정각은 만료가 아니다', STATUS.ACCEPTED, 600 * 1000, false],
  ['ACCEPTED, 1ms 지남', STATUS.ACCEPTED, 600 * 1000 + 1, true],
  ['BOARD_RECEIVED, 정각', STATUS.BOARD_RECEIVED, 600 * 1000, false],
  ['BOARD_RECEIVED, 지남', STATUS.BOARD_RECEIVED, 601 * 1000, true],
  ['DISPLAY_ATTEMPTED는 만료 뒤에도 그대로', STATUS.DISPLAY_ATTEMPTED, 601 * 1000, false],
  ['이미 EXPIRED는 다시 쓰지 않는다', STATUS.EXPIRED, 601 * 1000, false],
  ['알 수 없는 상태는 건드리지 않는다', 'WEIRD', 601 * 1000, false],
  ['상태가 비어 있으면 건드리지 않는다', '', 601 * 1000, false],
];
for (const [name, status, nowMs, expected] of EXPIRE_TABLE) {
  test(`만료 처리: ${name}`, () => {
    const plan = planCleanup([row({ 상태: status })], at(nowMs), CONFIG);
    assert.deepEqual(plan.expire, expected ? [0] : []);
  });
}

// [이름, 지금(생성시각 기준 ms), 본문을 비우나]
const CLEAR_TABLE = [
  ['하루 뒤는 남긴다', 24 * H + 1, false],
  ['29일 23시간 59분 59초', R - 1000, false],
  ['정확히 30일은 아직 아니다', R, false],
  ['30일 1ms 지남', R + 1, true],
  ['40일 뒤', 40 * D, true],
];
for (const [name, nowMs, expected] of CLEAR_TABLE) {
  test(`본문 삭제: ${name}`, () => {
    const plan = planCleanup([row()], at(nowMs), CONFIG);
    assert.deepEqual(plan.clear, expected ? [0] : []);
  });
}

test('본문 삭제는 상태와 상관없이 생성시각만 본다 (표시 시도 호출도 지운다)', () => {
  for (const status of Object.values(STATUS)) {
    assert.deepEqual(planCleanup([row({ 상태: status })], at(R + H), CONFIG).clear, [0], status);
  }
});

test('본문이 이미 비어 있으면 다시 쓰지 않는다 (일부만 남았으면 지운다)', () => {
  const empty = row({ 보낸사람: '', 이름: '', 메시지: '', 장소: '' });
  assert.deepEqual(planCleanup([empty], at(R + D), CONFIG).clear, []);
  for (const col of BODY_COLUMNS) {
    assert.deepEqual(planCleanup([row({ 보낸사람: '', 이름: '', 메시지: '', 장소: '', [col]: '남음' })], at(R + D), CONFIG).clear, [0], col);
  }
});

test('반 전체 호출(이름 빈칸)도 보낸사람이 있으면 지운다', () => {
  assert.deepEqual(planCleanup([row({ 유형: 'CLASS', 번호: '', 이름: '' })], at(R + H), CONFIG).clear, [0]);
});

test('여러 줄: 위치를 오름차순으로 고른다, 만료와 삭제는 따로 센다', () => {
  const rows = [
    row({ 순번: 1, 생성시각: at(-(R + 6 * H)), 만료시각: at(-(R + 6 * H) + 600 * 1000), 상태: STATUS.EXPIRED }), // 삭제만
    row({ 순번: 2, 생성시각: at(-(R + 2 * H)), 만료시각: at(-(R + 2 * H) + 600 * 1000), 상태: STATUS.ACCEPTED }), // 만료+삭제
    row({ 순번: 3, 생성시각: at(-1 * H), 만료시각: at(-1 * H + 600 * 1000), 상태: STATUS.BOARD_RECEIVED }), // 만료만
    row({ 순번: 4, 생성시각: at(0), 만료시각: at(600 * 1000), 상태: STATUS.ACCEPTED }), // 둘 다 아님
  ];
  assert.deepEqual(planCleanup(rows, at(0), CONFIG), { expire: [1, 2], clear: [0, 1] });
});

test('읽을 수 없는 줄은 안전하게 넘어간다', () => {
  const rows = [
    null,
    undefined,
    'text',
    [],
    row({ 순번: '' }), // 순번 없음
    row({ 순번: 'abc' }),
    row({ 순번: 2, 만료시각: '아님', 생성시각: '아님' }), // 시각을 읽을 수 없음: 만료·삭제 모두 하지 않는다
    row({ 순번: 3, 만료시각: '', 생성시각: '' }),
    row({ 순번: 4 }).slice(0, 3), // 짧은 줄 (본문·상태 열이 없다)
  ];
  assert.deepEqual(planCleanup(rows, at(R + D), CONFIG), { expire: [], clear: [] });
});

test('시트가 날짜로 바꾼 시각(Date)과 글자로 온 순번도 읽는다', () => {
  const r = row({ 순번: '7', 생성시각: new Date(T0), 만료시각: new Date(T0 + 600 * 1000) });
  assert.deepEqual(planCleanup([r], at(R + H), CONFIG), { expire: [0], clear: [0] });
});

test('지금 시각을 읽을 수 없거나 rows가 배열이 아니면 아무것도 하지 않는다', () => {
  assert.deepEqual(planCleanup([row()], 'bad', CONFIG), { expire: [], clear: [] });
  assert.deepEqual(planCleanup([row()], undefined, CONFIG), { expire: [], clear: [] });
  assert.deepEqual(planCleanup(null, at(0), CONFIG), { expire: [], clear: [] });
});

test('입력 행을 바꾸지 않는다', () => {
  const rows = [row({ 순번: 1 })];
  const before = JSON.stringify(rows);
  planCleanup(rows, at(R + D), CONFIG);
  assert.equal(JSON.stringify(rows), before);
});

test('보존 기간은 30일이다 (2026-12-27 사용자 결정, 관리자 선택 없음)', () => {
  assert.equal(CONFIG.BODY_RETENTION_SEC, 30 * 24 * 3600);
});

test('보존 시간은 설정값을 따른다', () => {
  const short = { ...CONFIG, BODY_RETENTION_SEC: 60 };
  assert.deepEqual(planCleanup([row()], at(60 * 1000), short).clear, []);
  assert.deepEqual(planCleanup([row()], at(60 * 1000 + 1), short).clear, [0]);
});

test('consecutiveRuns: 이어지는 것끼리 묶는다', () => {
  assert.deepEqual(consecutiveRuns([]), []);
  assert.deepEqual(consecutiveRuns([4]), [{ start: 4, length: 1 }]);
  assert.deepEqual(consecutiveRuns([5, 1, 2, 3, 3, 9, 10]), [{ start: 1, length: 3 }, { start: 5, length: 1 }, { start: 9, length: 2 }]);
});

test('bodyColumnRuns: 보낸사람 / 이름·메시지·장소 두 덩어리이고 상태·순번·시각 열은 들어 있지 않다', () => {
  const runs = bodyColumnRuns();
  assert.deepEqual(runs, [{ start: 4, length: 1 }, { start: 9, length: 3 }]);
  const covered = runs.flatMap((r) => CALL_COLUMNS.slice(r.start, r.start + r.length));
  assert.deepEqual(covered, ['보낸사람', '이름', '메시지', '장소']);
});
