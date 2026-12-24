import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReportArgs, REPORT_COLUMNS, reportCells } from './report.js';
import { CALL_COLUMNS } from './schema.js';

const ID = 'f4de23701edf4789a627f832f3f9a4a4';

// [이름, 인자, 기대]
const CASES = [
  ['수신', [ID, 'RECEIVED'], { ok: true, callId: ID, stage: 'RECEIVED', displayState: '' }],
  ['수신에 표시상태가 와도 버린다', [ID, 'RECEIVED', 'ANDROID'], { ok: true, callId: ID, stage: 'RECEIVED', displayState: '' }],
  ['표시 ANDROID', [ID, 'DISPLAYED', 'ANDROID'], { ok: true, callId: ID, stage: 'DISPLAYED', displayState: 'ANDROID' }],
  ['표시 EXTERNAL', [ID, 'DISPLAYED', 'EXTERNAL'], { ok: true, callId: ID, stage: 'DISPLAYED', displayState: 'EXTERNAL' }],
  ['표시 UNKNOWN(웹 보드)', [ID, 'DISPLAYED', 'UNKNOWN'], { ok: true, callId: ID, stage: 'DISPLAYED', displayState: 'UNKNOWN' }],
  ['표시인데 표시상태 없음', [ID, 'DISPLAYED'], { ok: false, error: 'bad_display_state' }],
  ['표시인데 표시상태가 이상함', [ID, 'DISPLAYED', 'TV'], { ok: false, error: 'bad_display_state' }],
  ['표시상태 소문자', [ID, 'DISPLAYED', 'android'], { ok: false, error: 'bad_display_state' }],
  ['단계가 이상함', [ID, 'CLOSED'], { ok: false, error: 'bad_stage' },],
  ['단계 없음', [ID, undefined], { ok: false, error: 'bad_stage' }],
  ['자동 닫힘 같은 단계는 받지 않는다', [ID, 'AUTO_CLOSED'], { ok: false, error: 'bad_stage' }],
  ['호출ID 없음', [undefined, 'RECEIVED'], { ok: false, error: 'bad_request' }],
  ['호출ID가 짧음', ['abc', 'RECEIVED'], { ok: false, error: 'bad_request' }],
  ['호출ID 대문자', [ID.toUpperCase(), 'RECEIVED'], { ok: false, error: 'bad_request' }],
  ['호출ID가 객체', [{}, 'RECEIVED'], { ok: false, error: 'bad_request' }],
  ['호출ID에 공백', [' ' + ID, 'RECEIVED'], { ok: false, error: 'bad_request' }],
];
for (const [name, args, expected] of CASES) test(`validateReportArgs: ${name}`, () => assert.deepEqual(validateReportArgs(...args), expected));

test('보고로 바뀌는 열은 호출 시트에서 이웃한 네 열이다', () => {
  const first = CALL_COLUMNS.indexOf(REPORT_COLUMNS[0]);
  REPORT_COLUMNS.forEach((c, i) => assert.equal(CALL_COLUMNS.indexOf(c), first + i));
});

test('reportCells: 열 순서대로', () => {
  assert.deepEqual(reportCells({ status: 'DISPLAY_ATTEMPTED', receivedAt: 'a', displayedAt: 'b', displayState: 'UNKNOWN', seq: 1 }), ['DISPLAY_ATTEMPTED', 'a', 'b', 'UNKNOWN']);
});
