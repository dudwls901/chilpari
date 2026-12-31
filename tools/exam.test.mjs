// server/Exam.js(시험 시간표: saveNotices의 exam·unexam, listNotices의 exams, boardInfo의 exam, 정리)를 가짜 Apps Script 환경으로 시험한다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const at = (day, time) => new Date(Date.parse(`2026-12-${day}T${time}:00+09:00`)).toISOString(); // 한국 시간
const item = (period, subject, start, end) => ({ period, subject, start, end });
const EXAM = {
  action: 'exam',
  grade: 2,
  title: '기말고사',
  days: [
    { ymd: '2026-12-29', items: [item(1, '국어', '09:00', '09:45'), item(2, '수학', '10:00', '10:45')] },
    { ymd: '2026-12-30', items: [item(1, '영어', '09:00', '09:45')] },
  ],
};

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const ROSTER = [[2, 5, 1, '별하늘', 'Y'], [2, 5, 2, '숲바다', 'Y'], [2, 5, 4, '봄여름', 'Y'], [2, 6, 1, '달빛나', 'Y']];

function open(opts = {}) {
  const sheets = opts.roster === false ? [] : [fakeSheet('학생', { header: STUDENT_HEADER, data: opts.roster ?? ROSTER, stripQuote: true })];
  const t = setup({ sheets, ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
  t.clock = { now: at('23', '10:15') };
  t.sandbox.__clock = t.clock;
  t.run('nowIso_ = () => __clock.now');
  t.list = () => plain(t.run(`listNotices('${TEST_TEACHER_KEY}')`));
  t.save = (req) => plain(t.run(`(r) => saveNotices('${TEST_TEACHER_KEY}', r)`)(req));
  t.info = (grade, klass) => plain(t.run('(...a) => boardInfo(...a)')(TOKEN, grade, klass));
  t.examKeys = () => Object.keys(t.props).filter((k) => k.startsWith('EXAM_')).sort();
  return t;
}

test('시험 시간표 저장: 학년 키 하나에 두고, 목록(exams)과 공지 번호가 바뀐다. 바깥으로 아무것도 보내지 않는다', () => {
  const t = open();
  const r = t.save(EXAM);
  assert.equal(r.ok, true);
  assert.deepEqual(r.notices, []);
  assert.deepEqual(r.exams, [{
    grade: 2, title: '기말고사', rules: [], footer: '', rangeText: '12월 29일(화)~12월 30일(수)',
    days: [
      { ymd: '20261229', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }, { period: 2, subject: '수학', start: '10:00', end: '10:45' }] },
      { ymd: '20261230', items: [{ period: 1, subject: '영어', start: '09:00', end: '09:45' }] },
    ],
  }]);
  assert.deepEqual(t.examKeys(), ['EXAM_2']);
  assert.ok('NOTICE_REV' in t.props, '칠판이 곧 다시 받는다');
  assert.deepEqual(t.fetched, []);
  assert.deepEqual(Object.keys(JSON.parse(t.props.EXAM_2)).sort(), ['days', 'footer', 'grade', 'rules', 'savedAt', 'title', 'v']);
  assert.deepEqual(t.list().exams, r.exams);
});

test('같은 학년에 다시 저장하면 바뀌고, 다른 학년은 따로. 지우면 목록에서 빠진다', () => {
  const t = open();
  t.save(EXAM);
  t.save({ ...EXAM, grade: 1, title: '' });
  const r = t.save({ ...EXAM, title: '바뀐 이름' });
  assert.deepEqual(r.exams.map((e) => [e.grade, e.title]), [[1, ''], [2, '바뀐 이름']]);
  const rev = t.props.NOTICE_REV;
  t.clock.now = at('23', '10:16');
  const d = t.save({ action: 'unexam', grade: 1 });
  assert.equal(d.ok, true);
  assert.deepEqual(d.exams.map((e) => e.grade), [2]);
  assert.notEqual(t.props.NOTICE_REV, rev);
  assert.deepEqual(t.save({ action: 'unexam', grade: 1 }), { ok: false, error: 'not_found' });
});

test('틀린 요청은 저장하지 않고 오류 코드 (표)', () => {
  const t = open();
  const table = [
    [{ ...EXAM, grade: 0 }, 'bad_target'],
    [{ ...EXAM, days: [] }, 'bad_exam_day'],
    [{ ...EXAM, days: [{ ymd: '2026-12-29', items: [item(1, '국어', '10:00', '09:00')] }] }, 'bad_exam_time'],
    [{ ...EXAM, days: [{ ymd: '2026-12-01', items: [item(1, '국어', '09:00', '09:45')] }] }, 'exam_past'],
    [{ action: 'unexam', grade: 'x' }, 'bad_target'],
  ];
  for (const [req, error] of table) assert.deepEqual(t.save(req), { ok: false, error }, JSON.stringify(req).slice(0, 60));
  assert.deepEqual(t.examKeys(), []);
  assert.equal(t.props.NOTICE_REV, undefined);
});

test('잠금을 못 얻으면 busy, 열쇠가 틀리면 bad_key', () => {
  assert.deepEqual(open({ lockTimeout: true }).save(EXAM), { ok: false, error: 'busy' });
  const t = open();
  assert.equal(plain(t.run('(r) => saveNotices("틀린열쇠", r)')(EXAM)).error, 'bad_key');
});

test('boardInfo: 그 학년의 지나지 않은 시험 시간표만 exam으로 준다 (NEIS 설정이 없어도)', () => {
  const t = open();
  t.save(EXAM);
  t.save({ ...EXAM, grade: 3, days: [{ ymd: '2026-12-24', items: [item(1, '과학', '09:00', '09:45')] }] });
  const two = t.info(2, 5);
  assert.equal(two.configured, false);
  assert.deepEqual(two.exam, { grade: 2, title: '기말고사', rules: [], footer: '', days: t.list().exams.find((e) => e.grade === 2).days });
  assert.equal(t.info(1, 1).exam, undefined);
  assert.equal(t.info(3, 1).exam.days[0].ymd, '20261224');
  t.clock.now = at('25', '08:00');
  assert.equal(t.info(3, 1).exam, undefined, '지나면 칠판에서 빠진다');
  assert.equal(t.info(2, 5).exam.grade, 2);
  t.props.EXAM_2 = '{깨짐';
  assert.equal(t.info(2, 5).exam, undefined, '깨진 값은 없는 것');
  assert.equal(t.info(2, 5).ok, true);
});

test('정리 작업이 지났거나 깨진 시험 시간표 키를 지우고 번호는 올리지 않는다', () => {
  const t = open({ props: { EXAM_5: '{깨짐', EXAM_X: 'keep' } });
  t.save(EXAM);
  t.save({ ...EXAM, grade: 3, days: [{ ymd: '2026-12-24', items: [item(1, '과학', '09:00', '09:45')] }] });
  const rev = t.props.NOTICE_REV;
  t.clock.now = at('25', '08:00');
  t.run('cleanupCalls()');
  assert.deepEqual(t.examKeys(), ['EXAM_2', 'EXAM_X']);
  assert.equal(t.props.NOTICE_REV, rev);
  assert.deepEqual(plain(open({ lockTimeout: true }).run('purgeExams_()')), { ok: false, error: 'busy' });
});

test('옛 교사용 웹(시험 시간표를 모름)의 공지·링크 저장은 그대로다', () => {
  const t = open();
  const r = t.save({ action: 'add', text: '가명 공지' });
  assert.equal(r.ok, true);
  assert.equal(r.notices.length, 1);
  assert.deepEqual(r.exams, []);
});

// ---------- 시험 응시 현황 (시험 화면 2판, docs/design-board-pages.md 7장) ----------
const ATT = { action: 'attend', grade: 2, class: 5, ymd: '2026-12-29', enrolled: 3, missing: '3', absent: [{ number: 4, reason: '질병' }] };

test('응시 현황: 담임이 넣으면 학년·반·날짜 키 하나에 두고, 이름은 서버가 명단에서 붙인다', () => {
  const t = open();
  t.save({ ...EXAM, rules: ['예비마킹 금지'], footer: '시험 끝나면 청소 후 귀가' });
  const rev = t.props.NOTICE_REV;
  t.clock.now = at('23', '10:20');
  const r = t.save({ ...ATT, absent: [{ number: 4, name: '가짜이름', reason: '질병' }] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.attendance, [{ grade: 2, class: 5, ymd: '20261229', enrolled: 3, missing: [3], absent: [{ number: 4, name: '봄여름', reason: '질병' }] }]);
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('XATT_')), ['XATT_2_5_20261229']);
  assert.notEqual(t.props.NOTICE_REV, rev, '칠판이 곧 다시 받는다');
  assert.deepEqual(t.list().attendance, r.attendance);
  assert.deepEqual(t.fetched, [], '바깥으로 아무것도 보내지 않는다');
  assert.ok(!/감독/.test(t.props.XATT_2_5_20261229));
});

test('응시 현황: 틀린 요청 (표)', () => {
  const t = open();
  t.save(EXAM);
  const table = [
    [{ ...ATT, ymd: '2026-12-31' }, 'att_no_exam'],
    [{ ...ATT, grade: 1 }, 'att_no_exam'],
    [{ ...ATT, absent: [{ number: 9, reason: '' }] }, 'bad_student'],
    [{ ...ATT, absent: [{ number: 3, reason: '' }] }, 'bad_absent'],
    [{ ...ATT, enrolled: 'x' }, 'bad_enrolled'],
    [{ action: 'unattend', grade: 2, class: 5, ymd: '2026-12-29' }, 'not_found'],
  ];
  for (const [req, error] of table) assert.deepEqual(t.save(req), { ok: false, error }, JSON.stringify(req).slice(0, 60));
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('XATT_')), []);
  const n = open({ roster: false });
  n.save(EXAM);
  assert.deepEqual(n.save(ATT), { ok: false, error: 'not_ready' }, '명단이 없으면');
  assert.equal(n.save({ ...ATT, absent: [] }).ok, true, '결시생이 없으면 명단 없이도 넣는다');
});

test('boardInfo: 그 반의 오늘 응시 현황만 examAttendance로 준다', () => {
  const t = open();
  t.save(EXAM);
  t.save(ATT);
  t.save({ ...ATT, ymd: '2026-12-30', absent: [] });
  t.clock.now = at('29', '08:30');
  assert.deepEqual(t.info(2, 5).examAttendance, { grade: 2, class: 5, ymd: '20261229', enrolled: 3, missing: [3], absent: [{ number: 4, name: '봄여름', reason: '질병' }] });
  assert.equal(t.info(2, 6).examAttendance, undefined, '다른 반 것은 주지 않는다');
  t.clock.now = at('30', '08:30');
  assert.deepEqual(t.info(2, 5).examAttendance.absent, [], '다음 날은 그날 것');
  t.props.XATT_2_5_20261230 = '{깨짐';
  assert.equal(t.info(2, 5).examAttendance, undefined);
  assert.equal(t.info(2, 5).ok, true);
});

test('응시 현황: 정리 작업이 그날이 지난 것을 지우고, 시험 시간표를 지우면 그 학년 것도 지운다. unattend로 지운다', () => {
  const t = open();
  t.save(EXAM);
  t.save(ATT);
  t.save({ ...ATT, ymd: '2026-12-30' });
  t.clock.now = at('30', '08:00');
  t.run('purgeExams_()');
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('XATT_')), ['XATT_2_5_20261230']);
  assert.equal(t.save({ action: 'unattend', grade: 2, class: 5, ymd: '20261230' }).ok, true);
  t.save(ATT.ymd ? { ...ATT, ymd: '2026-12-30' } : ATT);
  t.save({ action: 'unexam', grade: 2 });
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('XATT_')), []);
});
