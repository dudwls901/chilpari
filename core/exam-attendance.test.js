import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAttendRequest, attachNames, rosterDefaults, attendanceKey, parseAttendanceKey, makeStoredAttendance, parseStoredAttendance,
  boardAttendance, shouldPurgeAttendance, studentId, attendanceView, parseNumberList, describeAttError, ATT_ERROR_TEXT,
  ABSENT_MAX, REASON_MAX, ENROLLED_MAX, boardInfoMode, boardAttendRequest, editorInit, editorToggle, editorReason, editorEnrolled, editorRequest, editorView, REASON_CHIPS,
} from './exam-attendance.js';
import { makeStoredExam, validateExamRequest } from './exam-timetable.js';

const TODAY = '20261231';
const it = (period, subject, start, end) => ({ period, subject, start, end });
const EXAM = makeStoredExam(validateExamRequest({ grade: 2, days: [{ ymd: '20261231', items: [it(1, '국어', '09:00', '09:45')] }, { ymd: '20270104', items: [it(1, '수학', '09:00', '09:45')] }] }, TODAY).value, 0);
const ROSTER = [{ number: 1, name: '별하늘' }, { number: 2, name: '숲바다' }, { number: 4, name: '봄여름' }, { number: 5, name: '달빛나' }];
const REQ = { grade: 2, class: 5, ymd: '2026-12-31', enrolled: 4, missing: '3', absent: [{ number: 4, reason: ' 질병 ' }, { number: 1, reason: '' }] };

test('validateAttendRequest: 번호 순으로 정리, 결번은 글자도 받는다', () => {
  const r = validateAttendRequest(REQ, EXAM, TODAY);
  assert.deepEqual(r, { ok: true, value: { grade: 2, class: 5, ymd: '20261231', enrolled: 4, missing: [3], absent: [{ number: 1, reason: '' }, { number: 4, reason: '질병' }] } });
  assert.equal(validateAttendRequest({ ...REQ, ymd: '20270104' }, EXAM, TODAY).ok, true, '뒤 시험 날도 미리 넣을 수 있다');
});

test('validateAttendRequest: 틀린 요청은 오류 코드 (표)', () => {
  const table = [
    [{ grade: 0 }, 'bad_target'],
    [{ class: 100 }, 'bad_target'],
    [{ ymd: '20270101' }, 'att_no_exam'], // 시험 날이 아니다
    [{ grade: 3 }, 'att_no_exam'], // 그 학년 시간표가 아니다
    [{ enrolled: 61 }, 'bad_enrolled'],
    [{ enrolled: -1 }, 'bad_enrolled'],
    [{ missing: '3, 3' }, 'bad_missing'],
    [{ missing: [0] }, 'bad_missing'],
    [{ absent: [{ number: 3, reason: '' }] }, 'bad_absent'], // 결번인 번호
    [{ absent: [{ number: 1 }, { number: 1 }] }, 'bad_absent'],
    [{ enrolled: 1 }, 'bad_absent'], // 결시가 재적보다 많다
    [{ absent: 'x' }, 'bad_absent'],
    [{ absent: Array.from({ length: ABSENT_MAX + 1 }, (_, i) => ({ number: i + 10 })), enrolled: 60 }, 'bad_absent'],
    [{ absent: [{ number: 1, reason: '가'.repeat(REASON_MAX + 1) }] }, 'att_reason_too_long'],
  ];
  for (const [patch, error] of table) assert.equal(validateAttendRequest({ ...REQ, ...patch }, EXAM, TODAY).error, error, JSON.stringify(patch).slice(0, 50));
  assert.equal(validateAttendRequest(REQ, EXAM, '20270101').error, 'att_no_exam', '지난 날짜');
  assert.equal(validateAttendRequest(REQ, null, TODAY).error, 'att_no_exam', '시험 시간표가 없다');
});

test('attachNames: 이름은 명단에서 붙이고, 명단에 없는 번호는 bad_student', () => {
  const v = validateAttendRequest(REQ, EXAM, TODAY).value;
  assert.deepEqual(attachNames(v.absent, ROSTER), { ok: true, absent: [{ number: 1, name: '별하늘', reason: '' }, { number: 4, name: '봄여름', reason: '질병' }] });
  assert.deepEqual(attachNames([{ number: 9, reason: '' }], ROSTER), { ok: false, error: 'bad_student' });
});

test('rosterDefaults: 재적은 명단 인원, 결번은 빈 번호', () => {
  assert.deepEqual(rosterDefaults(ROSTER), { enrolled: 4, missing: [3] });
  assert.deepEqual(rosterDefaults([]), { enrolled: 0, missing: [] });
  assert.deepEqual(parseNumberList('3 7,9'), { ok: true, list: [3, 7, 9] });
});

test('키·저장 왕복·칠판 값·목록·학번', () => {
  assert.equal(attendanceKey(2, 5, TODAY), 'XATT_2_5_20261231');
  assert.deepEqual(parseAttendanceKey('XATT_2_5_20261231'), { grade: 2, class: 5, ymd: TODAY });
  for (const k of ['XATT_7_5_20261231', 'XATT_2_0_20261231', 'EXAM_2', 'XATT_2_5_2026']) assert.equal(parseAttendanceKey(k), null, k);
  const v = validateAttendRequest(REQ, EXAM, TODAY).value;
  const stored = makeStoredAttendance(v, attachNames(v.absent, ROSTER).absent, 99.9);
  const back = parseStoredAttendance(JSON.stringify(stored));
  assert.deepEqual(back, { ...stored, savedAt: 99 });
  for (const bad of ['{', null, JSON.stringify({ ...stored, enrolled: 1 }), JSON.stringify({ ...stored, absent: [{ number: 1, name: '', reason: '' }] })]) assert.equal(parseStoredAttendance(bad), null, String(bad).slice(0, 40));
  assert.deepEqual(boardAttendance(back, TODAY), { grade: 2, class: 5, ymd: TODAY, enrolled: 4, missing: [3], absent: back.absent, savedAt: 99 });
  assert.equal(boardAttendance(back, '20270104'), null, '그날 것만 칠판에');
  assert.equal(studentId(2, 5, 7), '20507');
  assert.equal(studentId(1, 12, 30), '11230');
});

test('shouldPurgeAttendance: 지난 날·깨진 값·시험 시간표가 없어진 학년 (표)', () => {
  const v = validateAttendRequest(REQ, EXAM, TODAY).value;
  const raw = JSON.stringify(makeStoredAttendance(v, [], 0));
  const exams = { 2: EXAM };
  assert.equal(shouldPurgeAttendance('XATT_2_5_20261231', raw, exams, TODAY), false);
  assert.equal(shouldPurgeAttendance('XATT_2_5_20261231', raw, exams, '20270101'), true);
  assert.equal(shouldPurgeAttendance('XATT_2_5_20261231', '{', exams, TODAY), true);
  assert.equal(shouldPurgeAttendance('XATT_2_5_20261231', raw, {}, TODAY), true);
  assert.equal(shouldPurgeAttendance('NOTICES', raw, {}, TODAY), false, '다른 키는 건드리지 않는다');
});

test('attendanceView: 재적·응시·결시, 결번 글, 결시생 줄. 다른 반 값·없는 값은 entered: false', () => {
  const v = validateAttendRequest(REQ, EXAM, TODAY).value;
  const att = boardAttendance(makeStoredAttendance(v, attachNames(v.absent, ROSTER).absent, 0), TODAY);
  assert.deepEqual(attendanceView(att, 2, 5), {
    entered: true, enrolled: 4, present: 2, absentCount: 2, missingText: '3번',
    rows: [{ id: '20501', name: '별하늘', reason: '-' }, { id: '20504', name: '봄여름', reason: '질병' }], savedText: '',
  });
  const at812 = new Date(2026, 11, 31, 8, 12).getTime();
  assert.equal(attendanceView({ ...att, savedAt: at812 }, 2, 5).savedText, '08:12', '넣은 시각(기기 시계)');
  assert.deepEqual(attendanceView(att, 2, 6), { entered: false });
  assert.deepEqual(attendanceView(null, 2, 5), { entered: false });
  assert.equal(attendanceView({ ...att, missing: [], absent: [] }, 2, 5).missingText, '없음');
});

test('describeAttError: 아는 코드는 정해진 문구', () => {
  assert.equal(describeAttError('bad_student'), ATT_ERROR_TEXT.bad_student);
  assert.equal(describeAttError('모름'), ATT_ERROR_TEXT.server_error);
});

// ---------- 칠판에서 넣기 (2027-01-01 결정) ----------
test('boardInfoMode: 넷째 인자가 숫자면 주 넘기기, 개체면 명단·저장 (표)', () => {
  const table = [
    [undefined, { mode: 'info', week: undefined }],
    [0, { mode: 'info', week: 0 }],
    [-2, { mode: 'info', week: -2 }],
    [{ examRoster: true }, { mode: 'roster' }],
    [{ examRoster: 'yes' }, { mode: 'info', week: 0 }],
    [{ examAttend: { enrolled: 3 } }, { mode: 'attend', req: { enrolled: 3 } }],
    [{ examAttend: [1] }, { mode: 'info', week: 0 }],
    [{ examAttend: { enrolled: 3 }, examRoster: true }, { mode: 'attend', req: { enrolled: 3 } }],
    [[1], { mode: 'info', week: [1] }],
    [{}, { mode: 'info', week: 0 }],
  ];
  for (const [arg, want] of table) assert.deepEqual(boardInfoMode(arg), want, JSON.stringify(arg));
});

test('boardAttendRequest: 학년·반·날짜는 칠판 쪽 값으로 덮는다(화면이 보낸 것은 쓰지 않는다)', () => {
  const r = boardAttendRequest({ grade: 3, class: 9, ymd: '20270104', enrolled: 4, missing: [3], absent: [{ number: 1, reason: '질병' }] }, 2, 5, TODAY);
  assert.deepEqual(r, { grade: 2, class: 5, ymd: TODAY, enrolled: 4, missing: [3], absent: [{ number: 1, reason: '질병' }] });
  assert.equal(validateAttendRequest(r, EXAM, TODAY).ok, true);
  assert.deepEqual(boardAttendRequest(null, 2, 5, TODAY), { grade: 2, class: 5, ymd: TODAY, enrolled: undefined, missing: undefined, absent: undefined });
});

test('편집: 명단으로 시작, 칸 누르기로 결시 더하고 빼기, 사유 단추, 재적 − +, 보낼 값 (표)', () => {
  let st = editorInit(ROSTER, null, 2, 5, TODAY);
  assert.deepEqual([st.enrolled, st.missing, st.absent], [4, [3], []]);
  const steps = [
    // [하는 일, 결시 번호들, 재적]
    [(s) => editorToggle(s, 4), [4], 4],
    [(s) => editorToggle(s, 1), [1, 4], 4],
    [(s) => editorToggle(s, 3), [1, 4], 4], // 결번은 누를 수 없다
    [(s) => editorToggle(s, 9), [1, 4], 4], // 명단에 없다
    [(s) => editorToggle(s, 1), [4], 4], // 다시 누르면 빠진다
    [(s) => editorEnrolled(s, -1), [4], 3],
    [(s) => editorEnrolled(s, -5), [4], 1], // 결시생 수 밑으로는 못 줄인다
    [(s) => editorToggle(s, 2), [4], 1], // 재적보다 많이 못 넣는다
    [(s) => editorEnrolled(s, 1), [4], 2],
    [(s) => editorEnrolled(s, 100), [4], ENROLLED_MAX],
  ];
  for (const [fn, absent, enrolled] of steps) {
    st = fn(st);
    assert.deepEqual([st.absent.map((a) => a.number), st.enrolled], [absent, enrolled]);
  }
  st = editorReason(st, 4, '질병', true);
  assert.equal(st.absent[0].reason, '질병');
  st = editorReason(st, 4, '질병', true);
  assert.equal(st.absent[0].reason, '', '같은 단추를 다시 누르면 지운다');
  st = editorReason(st, 4, ' 체험학습 ', false);
  assert.equal(st.absent[0].reason, '체험학습');
  assert.equal(editorReason(st, 4, '가'.repeat(30), false).absent[0].reason.length, REASON_MAX);
  assert.deepEqual(editorRequest(st), { enrolled: ENROLLED_MAX, missing: [3], absent: [{ number: 4, reason: '체험학습' }] });
  assert.deepEqual(REASON_CHIPS, ['질병', '인정', '기타']);
  // 보낸 값이 서버 검사를 지난다
  assert.equal(validateAttendRequest(boardAttendRequest(editorRequest(st), 2, 5, TODAY), EXAM, TODAY).ok, true);
});

test('편집: 넣어 둔 오늘 값이 있으면 그 값으로 시작하고, 다른 반·다른 날 값은 쓰지 않는다', () => {
  const att = { grade: 2, class: 5, ymd: TODAY, enrolled: 5, missing: [3], absent: [{ number: 2, name: '숲바다', reason: '인정' }] };
  assert.deepEqual(editorInit(ROSTER, att, 2, 5, TODAY).absent, [{ number: 2, name: '숲바다', reason: '인정' }]);
  assert.equal(editorInit(ROSTER, att, 2, 5, TODAY).enrolled, 5);
  assert.deepEqual(editorInit(ROSTER, att, 2, 6, TODAY).absent, [], '다른 반');
  assert.deepEqual(editorInit(ROSTER, { ...att, ymd: '20261230' }, 2, 5, TODAY).absent, [], '다른 날');
  assert.deepEqual(editorInit([{ number: 1, name: '가'.repeat(15) }, { number: 0, name: 'x' }, null], null, 2, 5, TODAY).students, [{ number: 1, name: '가'.repeat(10) }]);
});

test('editorView: 명단 칸(결번 칸 포함)·숫자·결시생 줄·사유 단추 표시', () => {
  let st = editorInit(ROSTER, null, 2, 5, TODAY);
  st = editorReason(editorToggle(editorToggle(st, 4), 5), 5, '조퇴 뒤 귀가', false);
  st = editorReason(st, 4, '인정', true);
  const v = editorView(st, 2, 5);
  assert.deepEqual(v.cells.map((c) => [c.number, c.name, c.missing, c.absent]), [[1, '별하늘', false, false], [2, '숲바다', false, false], [3, '', true, false], [4, '봄여름', false, true], [5, '달빛나', false, true]]);
  assert.deepEqual([v.enrolled, v.present, v.absentCount, v.missingText, v.full], [4, 2, 2, '3번', false]);
  assert.deepEqual(v.rows, [
    { number: 4, id: '20504', name: '봄여름', reason: '인정', chip: '인정' },
    { number: 5, id: '20505', name: '달빛나', reason: '조퇴 뒤 귀가', chip: '직접' },
  ]);
  assert.equal(editorView(editorEnrolled(st, -2), 2, 5).full, true, '재적만큼 고르면 더 못 고른다');
});
