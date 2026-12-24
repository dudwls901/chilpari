import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import { CALL_COLUMNS } from './schema.js';
import { addSeconds, makeCallId, buildCallRecord, recordToRow, rowToRecord, countRecentCalls } from './call-record.js';

const NOW = '2026-12-10T09:00:00.000Z';
const UUID = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const VALUE = { sender: '가명교사', grade: 1, class: 2, type: 'STUDENT', number: 3, name: '별하율', message: '준비물', place: '과학실', clientId: 'x' };
const record = (patch = {}) => buildCallRecord({ value: { ...VALUE, ...patch }, id: makeCallId(UUID), seq: 7, now: NOW, config: CONFIG });

test('addSeconds', () => {
  assert.equal(addSeconds(NOW, 600), '2026-12-10T09:10:00.000Z');
  assert.equal(addSeconds(NOW, 0), NOW);
  assert.equal(addSeconds('2026-12-31T23:59:30.000Z', 45), '2027-01-01T00:00:15.000Z');
});

// [이름, 입력, 기대 오류 또는 null]
const IDS = [
  ['소문자 UUID', UUID, null],
  ['대문자 UUID', UUID.toUpperCase(), null],
  ['하이픈 없는 32자', UUID.replaceAll('-', ''), null],
  ['비어 있음', '', 'UUID'],
  ['너무 짧음', 'abc', 'UUID'],
  ['16진수가 아님', 'z'.repeat(32), 'UUID'],
  ['문자열이 아님', undefined, 'UUID'],
];
for (const [name, input, bad] of IDS) {
  test(`makeCallId: ${name}`, () => {
    if (bad) return assert.throws(() => makeCallId(input), (e) => e.message.includes(bad));
    const id = makeCallId(input);
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.equal(id, UUID.replaceAll('-', ''));
  });
}

test('호출ID는 16자 이상이다 (추측할 수 없는 값)', () => assert.ok(makeCallId(UUID).length >= 16));

test('buildCallRecord: 접수 상태, 만료는 생성 + 10분, 수신·표시 칸은 비어 있다', () => {
  const r = record();
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.seq, 7);
  assert.equal(r.createdAt, NOW);
  assert.equal(r.expiresAt, '2026-12-10T09:10:00.000Z');
  assert.deepEqual([r.receivedAt, r.displayedAt, r.displayState], ['', '', '']);
});

test('buildCallRecord: 설정의 만료 시간을 따른다', () => {
  const r = buildCallRecord({ value: VALUE, id: 'i', seq: 1, now: NOW, config: { ...CONFIG, CALL_TTL_SEC: 60 } });
  assert.equal(r.expiresAt, '2026-12-10T09:01:00.000Z');
});

test('recordToRow: 호출 시트 열 순서와 같고 열 수가 같다', () => {
  const row = recordToRow(record());
  assert.equal(row.length, CALL_COLUMNS.length);
  const at = (c) => row[CALL_COLUMNS.indexOf(c)];
  assert.equal(at('순번'), 7);
  assert.equal(at('호출ID'), makeCallId(UUID));
  assert.equal(at('학년'), 1);
  assert.equal(at('반'), 2);
  assert.equal(at('번호'), 3);
  assert.equal(at('유형'), 'STUDENT');
  assert.equal(at('상태'), 'ACCEPTED');
  assert.equal(at('수신시각'), '');
});

test('recordToRow: 사용자가 넣은 글(보낸사람·이름·메시지·장소)에만 작은따옴표를 붙인다', () => {
  const at = (c, r) => recordToRow(r)[CALL_COLUMNS.indexOf(c)];
  const r = record();
  assert.equal(at('보낸사람', r), "'가명교사");
  assert.equal(at('이름', r), "'별하율");
  assert.equal(at('메시지', r), "'준비물");
  assert.equal(at('장소', r), "'과학실");
  assert.equal(at('생성시각', r), NOW, '시각은 붙이지 않는다');
  assert.equal(at('상태', r), 'ACCEPTED');
  assert.equal(at('호출ID', r), makeCallId(UUID));
});

test('recordToRow: 수식처럼 생긴 글도 그대로 접두만 붙는다', () => {
  const r = record({ message: '=HYPERLINK("https://example.com","x")', place: '+1+1' });
  const row = recordToRow(r);
  assert.equal(row[CALL_COLUMNS.indexOf('메시지')], '\'=HYPERLINK("https://example.com","x")');
  assert.equal(row[CALL_COLUMNS.indexOf('장소')], "'+1+1");
});

test('recordToRow: 빈 글에는 붙이지 않고, 반 전체 호출은 번호·이름이 빈칸이다', () => {
  const row = recordToRow(record({ type: 'CLASS', number: null, name: '', message: '', place: '' }));
  const at = (c) => row[CALL_COLUMNS.indexOf(c)];
  assert.deepEqual([at('번호'), at('이름'), at('메시지'), at('장소')], ['', '', '', '']);
});

test('rowToRecord: 쓴 것을 그대로 읽는다 (작은따옴표는 시트가 지운 뒤의 값으로)', () => {
  const written = recordToRow(record());
  const sheetValues = written.map((v) => (typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v));
  assert.deepEqual(rowToRecord(sheetValues), record());
});

test('rowToRecord: 숫자가 글자로 와도, 시각이 날짜로 와도 받는다', () => {
  const row = recordToRow(record()).map((v) => (typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v));
  row[CALL_COLUMNS.indexOf('순번')] = '7';
  row[CALL_COLUMNS.indexOf('학년')] = '1';
  row[CALL_COLUMNS.indexOf('생성시각')] = new Date(NOW);
  const r = rowToRecord(row);
  assert.equal(r.seq, 7);
  assert.equal(r.grade, 1);
  assert.equal(r.createdAt, NOW);
});

test('rowToRecord: 번호가 빈칸이면 null', () => {
  const row = recordToRow(record({ type: 'CLASS', number: null, name: '' }));
  assert.equal(rowToRecord(row).number, null);
});

// [이름, 최근 시각들, 기대 수]
const RECENT = [
  ['모두 최근', ['2026-12-10T08:59:30.000Z', '2026-12-10T08:59:59.000Z'], 2],
  ['1분보다 오래됨', ['2026-12-10T08:58:00.000Z'], 0],
  ['정확히 60초 전은 제외', ['2026-12-10T08:59:00.000Z'], 0],
  ['미래 시각은 제외', ['2026-12-10T09:00:01.000Z'], 0],
  ['지금 정각은 포함', [NOW], 1],
  ['깨진 값은 건너뜀', ['abc', '', undefined], 0],
  ['빈 목록', [], 0],
];
for (const [name, times, expected] of RECENT) {
  test(`countRecentCalls: ${name}`, () => assert.equal(countRecentCalls(times, NOW, 60), expected));
}
