import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAt, remainingPeriods, kstHm, kstDayStartMs, bellsFromStored, buildEntry, serializeEntry, parseEntry, entryKey, idFromKey,
  nextAt, mayBeDue, planDue, releaseRecord, teacherList, scheduledStatuses, cancelEntry, pendingCount, isOwnSchedule, normalizeSender, describeScheduleError, NEXT_NONE, MAX_PENDING,
} from './schedule.js';
import { serializeBells } from './bell.js';
import { CONFIG } from './config.js';

// 한국 시간 2026-12-28(월) 10:00 = UTC 01:00
const NOW = '2026-12-28T01:00:00.000Z';
const BELLS = { periods: [
  { start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' },
  { start: '11:45', end: '12:30' }, { start: '13:30', end: '14:15' },
] };
const ID = 'a'.repeat(32);
const ID2 = 'b'.repeat(32);

test('kstDayStartMs·kstHm: 한국 시간 기준', () => {
  assert.equal(new Date(kstDayStartMs(Date.parse(NOW))).toISOString(), '2026-12-27T15:00:00.000Z');
  // 한국 시간 0시 5분(UTC 전날 15:05)도 같은 날
  assert.equal(new Date(kstDayStartMs(Date.parse('2026-12-27T15:05:00.000Z'))).toISOString(), '2026-12-27T15:00:00.000Z');
  assert.equal(kstHm(NOW), '10:00');
  assert.equal(kstHm('없음'), '');
});

test('resolveAt: 표', () => {
  const rows = [
    // [이름, at, bells, 기대]
    ['3교시 시작', { period: 3 }, BELLS, { ok: true, at: '2026-12-28T01:50:00.000Z', label: '3교시 시작(10:50)' }],
    ['마지막 교시', { period: 5 }, BELLS, { ok: true, at: '2026-12-28T04:30:00.000Z', label: '5교시 시작(13:30)' }],
    ['이미 시작한 교시', { period: 2 }, BELLS, { ok: false, error: 'past_time' }],
    ['없는 교시', { period: 6 }, BELLS, { ok: false, error: 'bad_period' }],
    ['교시 0', { period: 0 }, BELLS, { ok: false, error: 'bad_period' }],
    ['교시가 글자', { period: '3' }, BELLS, { ok: false, error: 'bad_period' }],
    ['종 시간 없음', { period: 3 }, null, { ok: false, error: 'no_bells' }],
    ['시각', { time: '14:30' }, null, { ok: true, at: '2026-12-28T05:30:00.000Z', label: '14:30' }],
    ['한 자리 시', { time: '9:30' }, null, { ok: false, error: 'past_time' }],
    ['1분 뒤', { time: '10:01' }, null, { ok: true, at: '2026-12-28T01:01:00.000Z', label: '10:01' }],
    ['지금(같은 분)', { time: '10:00' }, null, { ok: false, error: 'past_time' }],
    ['하루 끝', { time: '23:59' }, null, { ok: true, at: '2026-12-28T14:59:00.000Z', label: '23:59' }],
    ['24시는 없다', { time: '24:00' }, null, { ok: false, error: 'bad_at' }],
    ['초까지', { time: '14:30:00' }, null, { ok: false, error: 'bad_at' }],
    ['숫자만', { time: '1430' }, null, { ok: false, error: 'bad_at' }],
    ['둘 다', { time: '14:30', period: 3 }, BELLS, { ok: false, error: 'bad_at' }],
    ['둘 다 없음', {}, BELLS, { ok: false, error: 'bad_at' }],
    ['객체 아님', '14:30', BELLS, { ok: false, error: 'bad_at' }],
    ['null', null, BELLS, { ok: false, error: 'bad_at' }],
  ];
  for (const [name, at, bells, want] of rows) assert.deepEqual(resolveAt(at, NOW, bells), want, name);
});

test('resolveAt: 내일로 넘기지 않는다 (한국 시간 23:58에 00:10은 지난 시각)', () => {
  assert.deepEqual(resolveAt({ time: '00:10' }, '2026-12-28T14:58:00.000Z', null), { ok: false, error: 'past_time' });
});

test('remainingPeriods: 아직 시작하지 않은 교시만', () => {
  assert.deepEqual(remainingPeriods(BELLS, NOW), [{ period: 3, start: '10:50' }, { period: 4, start: '11:45' }, { period: 5, start: '13:30' }]);
  assert.deepEqual(remainingPeriods(BELLS, '2026-12-28T05:00:00.000Z'), []);
  assert.deepEqual(remainingPeriods(null, NOW), []);
  assert.deepEqual(remainingPeriods({}, NOW), []);
});

test('bellsFromStored: 저장 글자 → 교시 목록, 깨지면 null', () => {
  assert.deepEqual(bellsFromStored(serializeBells({ params: null, periods: BELLS.periods, lunch: null })), { periods: BELLS.periods });
  assert.equal(bellsFromStored(null), null);
  assert.equal(bellsFromStored('{깨짐'), null);
});

const VALUE = { sender: '가명교사', grade: 1, class: 2, type: 'STUDENT', number: 3, name: '별하율', message: '교무실', place: '' };
const entry = (over = {}) => ({ ...buildEntry({ value: VALUE, id: ID, resolved: { at: '2026-12-28T01:50:00.000Z', label: '3교시 시작(10:50)' }, now: NOW }), ...over });

test('저장: 쓰고 읽으면 같다, 키의 ID와 다르거나 깨지면 null', () => {
  const e = entry();
  assert.deepEqual(parseEntry(entryKey(ID), serializeEntry(e)), e);
  assert.equal(parseEntry(entryKey(ID2), serializeEntry(e)), null, '키와 안의 ID가 다름');
  assert.equal(parseEntry('NOTICES', serializeEntry(e)), null);
  assert.equal(parseEntry(entryKey(ID), '{깨짐'), null);
  assert.equal(parseEntry(entryKey(ID), JSON.stringify({ ...e, v: 2 })), null);
  assert.equal(parseEntry(entryKey(ID), JSON.stringify({ ...e, type: 'X' })), null);
  assert.equal(idFromKey('SCHED_' + ID), ID);
  assert.equal(idFromKey('SCHED_xyz'), null);
  assert.equal(idFromKey('CLASS_LINK_1_2'), null);
});

test('nextAt·mayBeDue: 가장 이른 기다리는 예약, 취소한 것은 빼고', () => {
  const list = [entry({ id: ID, at: '2026-12-28T03:00:00.000Z' }), entry({ id: ID2, at: '2026-12-28T02:00:00.000Z', canceled: true })];
  assert.equal(nextAt(list), '2026-12-28T03:00:00.000Z');
  assert.equal(nextAt([]), null);
  const rows = [
    [NEXT_NONE, NOW, false],
    ['2026-12-28T01:00:00.000Z', NOW, true], // 정각이면 보낸다
    ['2026-12-28T01:00:01.000Z', NOW, false],
    [null, NOW, true], // 캐시 없음: 확인한다
    ['깨짐', NOW, true],
  ];
  for (const [cached, now, want] of rows) assert.equal(mayBeDue(cached, now), want, String(cached));
});

test('planDue: 시각이 된 것만 시각 순으로 풀고, 취소는 만료 시간 뒤에 지운다', () => {
  const a = entry({ id: ID, at: '2026-12-28T00:59:00.000Z' });
  const b = entry({ id: ID2, at: '2026-12-28T00:58:00.000Z' });
  const c = entry({ id: 'c'.repeat(32), at: '2026-12-28T01:00:01.000Z' });
  const oldCanceled = entry({ id: 'd'.repeat(32), at: '2026-12-28T00:49:59.000Z', canceled: true });
  const newCanceled = entry({ id: 'e'.repeat(32), at: '2026-12-28T00:55:00.000Z', canceled: true });
  const plan = planDue([a, b, c, oldCanceled, newCanceled], NOW, CONFIG);
  assert.deepEqual(plan.release.map((e) => e.id), [ID2, ID]);
  assert.deepEqual(plan.drop, [entryKey('d'.repeat(32))]);
});

test('releaseRecord: 같은 ID, 생성시각은 푼 시각, 만료는 예약 시각 + 10분, 너무 늦으면 만료로', () => {
  const e = entry();
  const r = releaseRecord(e, { seq: 7, now: '2026-12-28T01:50:02.000Z', config: CONFIG });
  assert.equal(r.id, ID);
  assert.equal(r.seq, 7);
  assert.equal(r.createdAt, '2026-12-28T01:50:02.000Z');
  assert.equal(r.expiresAt, '2026-12-28T02:00:00.000Z');
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.name, '별하율');
  assert.equal(r.receivedAt, '');
  assert.equal(releaseRecord(e, { seq: 8, now: '2026-12-28T02:00:00.000Z', config: CONFIG }).status, 'ACCEPTED', '만료 정각은 아직');
  assert.equal(releaseRecord(e, { seq: 8, now: '2026-12-28T02:00:01.000Z', config: CONFIG }).status, 'EXPIRED');
});

test('teacherList·scheduledStatuses·cancelEntry', () => {
  const a = entry({ id: ID, at: '2026-12-28T03:00:00.000Z' });
  const b = entry({ id: ID2, at: '2026-12-28T02:00:00.000Z' });
  const list = teacherList([a, b, cancelEntry(entry({ id: 'c'.repeat(32) }))]);
  assert.deepEqual(list.map((x) => x.id), [ID2, ID]);
  assert.deepEqual(Object.keys(list[0]).sort(), ['at', 'class', 'grade', 'id', 'label', 'name', 'number', 'sender', 'type'], '메시지·장소는 없다');
  const canceled = cancelEntry(a);
  assert.equal(canceled.canceled, true);
  assert.equal(canceled.name, '');
  assert.equal(canceled.message, '');
  assert.equal(canceled.sender, '가명교사', '누가 예약했는지는 남긴다');
  assert.deepEqual(scheduledStatuses([canceled, b], [ID, ID2, 'f'.repeat(32)]), [
    { id: ID, status: 'CANCELED', at: '2026-12-28T03:00:00.000Z' },
    { id: ID2, status: 'SCHEDULED', at: '2026-12-28T02:00:00.000Z' },
  ]);
  assert.equal(pendingCount([canceled, b]), 1);
});

test('describeScheduleError: 예약 오류 코드마다 문구, 모르는 코드는 null', () => {
  for (const code of ['bad_at', 'no_bells', 'bad_period', 'past_time', 'too_many_scheduled', 'already_sent', 'not_found', 'bad_id']) {
    assert.equal(typeof describeScheduleError(code), 'string', code);
  }
  assert.match(describeScheduleError('too_many_scheduled'), new RegExp(String(MAX_PENDING)));
  assert.equal(describeScheduleError('rate_limited'), null);
});

test('scheduleRowView·shapeScheduleList: 예약 목록 한 줄', async () => {
  const { scheduleRowView, shapeScheduleList } = await import('./schedule.js');
  const item = { id: ID, at: '2026-12-28T01:50:00.000Z', label: '3교시 시작(10:50)', sender: '가명교사', grade: 1, class: 2, type: 'STUDENT', number: 3, name: '별하율' };
  assert.deepEqual(scheduleRowView(item), { title: '3교시 시작(10:50) · 1학년 2반 3번 별하율', meta: '가명교사 선생님 예약' });
  assert.deepEqual(scheduleRowView({ ...item, label: '14:30', at: '2026-12-28T05:30:00.000Z', type: 'CLASS', number: null, name: '' }), { title: '14:30 · 1학년 2반 전체', meta: '가명교사 선생님 예약' });
  assert.deepEqual(shapeScheduleList([item, { id: 'x' }, null, { ...item, at: '없음' }]), [item]);
  assert.deepEqual(shapeScheduleList(undefined), []);
});

test('isOwnSchedule: 지금 고른 이름과 예약한 이름이 같을 때만 (공백은 맞춰 비교)', () => {
  const rows = [
    ['가명교사', '가명교사', true],
    ['가명교사', '  가명교사 ', true],
    ['김 가명', '김   가명', true],
    ['가명교사', '다른교사', false],
    ['가명교사', '', false],
    ['', '', false],
    ['가명교사', null, false],
    [undefined, '가명교사', false],
  ];
  for (const [stored, mine, want] of rows) assert.equal(isOwnSchedule({ sender: stored }, mine), want, `${stored}/${mine}`);
  assert.equal(isOwnSchedule(null, '가명교사'), false);
  assert.equal(normalizeSender(' a  b '), 'a b');
  assert.match(describeScheduleError('not_owner'), /예약한 선생님만 취소할 수 있습니다/);
});
