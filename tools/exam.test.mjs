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

// ---------- 시험 응시 현황: 칠판에서 넣기 (2027-01-01 결정, docs/design-board-pages.md 7-2) ----------
// 칠판은 boardInfo(토큰, 학년, 반, { examRoster: true })로 이 반 명단을, { examAttend }로 저장한다. 교사용 웹 attend·unattend는 없앴다.
const board = (t, grade, klass, opt, token = TOKEN) => plain(t.run('(...a) => boardInfo(...a)')(token, grade, klass, opt));
const SAVE = { enrolled: 3, missing: [3], absent: [{ number: 4, reason: '질병' }] };
const xattKeys = (t) => Object.keys(t.props).filter((k) => k.startsWith('XATT_')).sort();

test('칠판 명단: 오늘이 그 학년 시험 날이면 그 반 명단(번호·이름)만 준다. 급식·시간표는 부르지 않는다', () => {
  const t = open();
  t.save(EXAM);
  t.clock.now = at('29', '08:10');
  const r = board(t, 2, 5, { examRoster: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.examRoster, { grade: 2, class: 5, ymd: '20261229', students: [{ number: 1, name: '별하늘' }, { number: 2, name: '숲바다' }, { number: 4, name: '봄여름' }] });
  assert.equal(r.examAttendance, undefined, '아직 넣은 것이 없다');
  assert.equal(r.info, undefined);
  assert.ok(!JSON.stringify(r).includes('달빛나'), '다른 반 이름은 없다');
  assert.deepEqual(board(t, 2, 6, { examRoster: true }).examRoster.students, [{ number: 1, name: '달빛나' }]);
  assert.deepEqual(t.fetched, [], '바깥으로 아무것도 보내지 않는다');
});

test('칠판 명단·저장이 안 되는 때 (표): 토큰·학년·반·시험 날·명단', () => {
  const t = open();
  t.save(EXAM);
  t.clock.now = at('29', '08:10');
  const table = [
    ['틀린 토큰', () => board(t, 2, 5, { examRoster: true }, 'b2'.repeat(32)), 'bad_token'],
    ['틀린 토큰(저장)', () => board(t, 2, 5, { examAttend: SAVE }, 'b2'.repeat(32)), 'bad_token'],
    ['반 없음', () => board(t, 2, 0, { examRoster: true }), 'bad_target'],
    ['학년 글자', () => board(t, 'x', 5, { examAttend: SAVE }), 'bad_target'],
    ['시험 없는 학년', () => board(t, 1, 5, { examRoster: true }), 'att_no_exam'],
    ['시험 없는 학년(저장)', () => board(t, 1, 5, { examAttend: SAVE }), 'att_no_exam'],
    ['명단에 없는 반', () => board(t, 2, 9, { examRoster: true }), 'no_roster'],
    ['명단에 없는 반(저장)', () => board(t, 2, 9, { examAttend: { ...SAVE, absent: [] } }), 'no_roster'],
    ['명단에 없는 번호', () => board(t, 2, 5, { examAttend: { ...SAVE, absent: [{ number: 9, reason: '' }] } }), 'bad_student'],
    ['다른 반 학생 번호', () => board(t, 2, 6, { examAttend: { enrolled: 1, missing: [], absent: [{ number: 2, reason: '' }] } }), 'bad_student'],
    ['결번인 번호', () => board(t, 2, 5, { examAttend: { ...SAVE, absent: [{ number: 3, reason: '' }] } }), 'bad_absent'],
    ['재적 글자', () => board(t, 2, 5, { examAttend: { ...SAVE, enrolled: 'x' } }), 'bad_enrolled'],
    ['사유 너무 김', () => board(t, 2, 5, { examAttend: { ...SAVE, absent: [{ number: 4, reason: '가'.repeat(21) }] } }), 'att_reason_too_long'],
  ];
  for (const [name, fn, error] of table) assert.deepEqual({ ok: fn().ok, error: fn().error }, { ok: false, error }, name);
  assert.deepEqual(xattKeys(t), []);
  t.clock.now = at('31', '08:10');
  assert.equal(board(t, 2, 5, { examRoster: true }).error, 'att_no_exam', '시험 날이 아닌 날');
  const n = open({ roster: false });
  n.save(EXAM);
  n.clock.now = at('29', '08:10');
  assert.equal(board(n, 2, 5, { examRoster: true }).error, 'not_ready', '학생 탭이 없다');
  assert.deepEqual(board(open({ lockTimeout: true }), 2, 5, { examAttend: SAVE }), { ok: false, error: 'busy', apiVersion: 1 });
});

test('칠판 저장: 그 칠판 반·서버의 오늘 키 하나에만 쓰고, 이름은 서버가 명단에서 붙인다. 화면이 보낸 학년·반·날짜·이름은 쓰지 않는다', () => {
  const t = open();
  t.save(EXAM);
  t.clock.now = at('29', '08:12');
  const rev = t.props.NOTICE_REV;
  const r = board(t, 2, 5, { examAttend: { ...SAVE, grade: 3, class: 6, ymd: '20261230', absent: [{ number: 4, name: '가짜이름', reason: '질병' }] } });
  assert.equal(r.ok, true);
  assert.equal(r.examAttendSaved, true);
  assert.deepEqual(r.examAttendance, { grade: 2, class: 5, ymd: '20261229', enrolled: 3, missing: [3], absent: [{ number: 4, name: '봄여름', reason: '질병' }], savedAt: Date.parse(at('29', '08:12')) });
  assert.deepEqual(xattKeys(t), ['XATT_2_5_20261229'], '다른 반·다른 날 키는 없다');
  assert.notEqual(t.props.NOTICE_REV, rev, '같은 반 다른 칠판(앱·웹)도 곧 다시 받는다');
  assert.ok(!/감독|가짜이름/.test(t.props.XATT_2_5_20261229));
  // 다른 반 칠판은 이 반 것을 받지 않는다. 명단을 다시 열면 넣은 값이 같이 온다
  assert.equal(t.info(2, 6).examAttendance, undefined);
  assert.equal(board(t, 2, 6, { examRoster: true }).examAttendance, undefined);
  assert.deepEqual(board(t, 2, 5, { examRoster: true }).examAttendance.absent, [{ number: 4, name: '봄여름', reason: '질병' }]);
  // 고쳐 저장하면 같은 키가 바뀐다. 결시생이 없어도 저장한다
  assert.equal(board(t, 2, 5, { examAttend: { enrolled: 3, missing: [3], absent: [] } }).ok, true);
  assert.deepEqual(JSON.parse(t.props.XATT_2_5_20261229).absent, []);
  // 2-6 칠판 저장은 2-5 키를 건드리지 않는다
  assert.equal(board(t, 2, 6, { examAttend: { enrolled: 1, missing: [], absent: [{ number: 1, reason: '인정' }] } }).ok, true);
  assert.deepEqual(xattKeys(t), ['XATT_2_5_20261229', 'XATT_2_6_20261229']);
  assert.deepEqual(JSON.parse(t.props.XATT_2_5_20261229).absent, []);
  assert.deepEqual(t.fetched, []);
});

test('boardInfo: 그 반의 오늘 응시 현황만 examAttendance로 준다. 숫자 넷째 인자(주 넘기기)는 그대로', () => {
  const t = open();
  t.save(EXAM);
  t.clock.now = at('29', '08:30');
  board(t, 2, 5, { examAttend: SAVE });
  t.clock.now = at('30', '08:10');
  board(t, 2, 5, { examAttend: { ...SAVE, absent: [] } });
  t.clock.now = at('29', '08:30');
  assert.deepEqual(t.info(2, 5).examAttendance.absent, [{ number: 4, name: '봄여름', reason: '질병' }]);
  assert.equal(board(t, 2, 5, 1).examAttendance.ymd, '20261229', '넷째 인자가 숫자면 보통 응답');
  assert.equal(board(t, 2, 5, 1).configured, false);
  assert.equal(t.info(2, 6).examAttendance, undefined, '다른 반 것은 주지 않는다');
  t.clock.now = at('30', '08:30');
  assert.deepEqual(t.info(2, 5).examAttendance.absent, [], '다음 날은 그날 것');
  t.props.XATT_2_5_20261230 = '{깨짐';
  assert.equal(t.info(2, 5).examAttendance, undefined);
  assert.equal(t.info(2, 5).ok, true);
});

test('응시 현황: 정리 작업이 그날이 지난 것을 지우고, 시험 시간표를 지우면 그 학년 것도 지운다', () => {
  const t = open();
  t.save(EXAM);
  t.clock.now = at('29', '08:30');
  board(t, 2, 5, { examAttend: SAVE });
  t.clock.now = at('30', '08:00');
  board(t, 2, 5, { examAttend: SAVE });
  t.run('purgeExams_()');
  assert.deepEqual(xattKeys(t), ['XATT_2_5_20261230']);
  t.save({ action: 'unexam', grade: 2 });
  assert.deepEqual(xattKeys(t), []);
});

test('교사용 웹의 옛 응시 현황 저장(attend·unattend)은 이제 bad_action', () => {
  const t = open();
  t.save(EXAM);
  assert.deepEqual(t.save({ action: 'attend', grade: 2, class: 5, ymd: '2026-12-29', enrolled: 3, missing: [], absent: [] }), { ok: false, error: 'bad_action' });
  assert.deepEqual(t.save({ action: 'unattend', grade: 2, class: 5, ymd: '2026-12-29' }), { ok: false, error: 'bad_action' });
  assert.equal('attendance' in t.list(), false);
});

// ---------- 학교 전체 시험 안내 (2027-01-01 결정) ----------
test('학교 전체 안내: 저장하면 시험이 있는 모든 학년 칠판에 common으로 붙고, 학년별 것은 그 학년에만', () => {
  const t = open();
  t.save({ ...EXAM, rules: ['2학년 줄'], footer: '2학년 안내' });
  t.save({ ...EXAM, grade: 1, rules: ['1학년 줄'] });
  assert.equal(t.list().examNote, null);
  const rev = t.props.NOTICE_REV;
  t.clock.now = at('23', '10:20');
  const r = t.save({ action: 'examNote', rules: ['휴대폰 제출'], footer: '급식 없음' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.examNote, { rules: ['휴대폰 제출'], footer: '급식 없음' });
  assert.notEqual(t.props.NOTICE_REV, rev);
  const two = t.info(2, 5).exam;
  assert.deepEqual([two.rules, two.footer, two.common], [['2학년 줄'], '2학년 안내', { rules: ['휴대폰 제출'], footer: '급식 없음' }]);
  const one = t.info(1, 1).exam;
  assert.deepEqual([one.rules, one.common.rules], [['1학년 줄'], ['휴대폰 제출']]);
  assert.ok(!JSON.stringify(one).includes('2학년 줄'), '다른 학년 것은 오지 않는다');
  assert.equal(t.info(3, 1).exam, undefined, '시험이 없는 학년에는 붙지 않는다');
  // 정리 작업은 지우지 않는다. 지우기는 unexamNote
  t.run('purgeExams_()');
  assert.ok('EXAM_ALL' in t.props);
  const d = t.save({ action: 'unexamNote' });
  assert.deepEqual([d.ok, d.examNote], [true, null]);
  assert.equal('common' in t.info(2, 5).exam, false);
  assert.deepEqual(t.save({ action: 'unexamNote' }), { ok: false, error: 'not_found' });
  assert.deepEqual(t.save({ action: 'examNote', rules: [], footer: '' }), { ok: false, error: 'note_empty' });
  assert.deepEqual(t.save({ action: 'examNote', rules: ['가'.repeat(41)] }), { ok: false, error: 'exam_rule_too_long' });
  t.props.EXAM_ALL = '{깨짐';
  assert.equal(t.list().examNote, null);
  assert.equal('common' in t.info(2, 5).exam, false, '깨진 값은 없는 것');
});
