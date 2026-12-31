// server/Exam.js(시험 시간표: saveNotices의 exam·unexam, listNotices의 exams, boardInfo의 exam, 정리)를 가짜 Apps Script 환경으로 시험한다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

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

function open(opts = {}) {
  const t = setup({ ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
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
    grade: 2, title: '기말고사', rangeText: '12월 29일(화)~12월 30일(수)',
    days: [
      { ymd: '20261229', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }, { period: 2, subject: '수학', start: '10:00', end: '10:45' }] },
      { ymd: '20261230', items: [{ period: 1, subject: '영어', start: '09:00', end: '09:45' }] },
    ],
  }]);
  assert.deepEqual(t.examKeys(), ['EXAM_2']);
  assert.ok('NOTICE_REV' in t.props, '칠판이 곧 다시 받는다');
  assert.deepEqual(t.fetched, []);
  assert.deepEqual(Object.keys(JSON.parse(t.props.EXAM_2)).sort(), ['days', 'grade', 'savedAt', 'title', 'v']);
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
  assert.deepEqual(two.exam, { grade: 2, title: '기말고사', days: t.list().exams.find((e) => e.grade === 2).days });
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
