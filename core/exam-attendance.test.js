import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAttendRequest, attachNames, rosterDefaults, attendanceKey, parseAttendanceKey, makeStoredAttendance, parseStoredAttendance,
  boardAttendance, listAttendanceForTeacher, shouldPurgeAttendance, studentId, attendanceView, parseNumberList, describeAttError, ATT_ERROR_TEXT,
  ABSENT_MAX, REASON_MAX,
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
  assert.deepEqual(boardAttendance(back, TODAY), { grade: 2, class: 5, ymd: TODAY, enrolled: 4, missing: [3], absent: back.absent });
  assert.equal(boardAttendance(back, '20270104'), null, '그날 것만 칠판에');
  assert.deepEqual(listAttendanceForTeacher([back, { ...back, ymd: '20261230' }], TODAY).map((a) => a.ymd), [TODAY]);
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
    rows: [{ id: '20501', name: '별하늘', reason: '-' }, { id: '20504', name: '봄여름', reason: '질병' }],
  });
  assert.deepEqual(attendanceView(att, 2, 6), { entered: false });
  assert.deepEqual(attendanceView(null, 2, 5), { entered: false });
  assert.equal(attendanceView({ ...att, missing: [], absent: [] }, 2, 5).missingText, '없음');
});

test('describeAttError: 아는 코드는 정해진 문구', () => {
  assert.equal(describeAttError('bad_student'), ATT_ERROR_TEXT.bad_student);
  assert.equal(describeAttError('모름'), ATT_ERROR_TEXT.server_error);
});
