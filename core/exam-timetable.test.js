// core/exam-timetable.js 시험 (시험 시간표, docs/design-board-pages.md 2장). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeYmd, hmToMin, validateExamRequest, examTarget, examKey, parseExamKey, makeStoredExam, serializeExam, parseStoredExam,
  isActiveExam, boardExam, cleanRules, examIsHome, RULES_MAX, examRangeText, listForTeacher, nextItemDefaults, examView, describeExamError, EXAM_ERROR_TEXT, MAX_DAYS, MAX_ITEMS,
  NOTE_KEY, validateExamNote, makeStoredNote, parseStoredNote,
} from './exam-timetable.js';

const TODAY = '20261231';
const it = (period, subject, start, end) => ({ period, subject, start, end });
const REQ = {
  grade: 2,
  title: '2학기 기말고사',
  days: [
    { ymd: '2027-01-05', items: [it(2, '수학', '10:00', '10:45'), it(1, '국어', '09:00', '09:45')] },
    { date: '20270104', items: [it(1, '영어', '09:00', '09:45')] },
  ],
};

test('normalizeYmd·hmToMin (표)', () => {
  for (const [v, want] of [['2027-01-05', '20270105'], ['20270105', '20270105'], ['2027-02-30', null], ['2027-1-5', null], [20270105, null], ['', null]]) assert.equal(normalizeYmd(v), want, String(v));
  for (const [v, want] of [['09:00', 540], ['9:05', 545], ['23:59', 1439], ['24:00', null], ['9시', null], [null, null]]) assert.equal(hmToMin(v), want, String(v));
});

test('validateExamRequest: 날짜순·시작순으로 정리하고 날짜 입력칸 값도 받는다', () => {
  const r = validateExamRequest(REQ, TODAY);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    grade: 2,
    title: '2학기 기말고사',
    rules: [],
    footer: '',
    days: [
      { ymd: '20270104', items: [{ period: 1, subject: '영어', start: '09:00', end: '09:45' }] },
      { ymd: '20270105', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }, { period: 2, subject: '수학', start: '10:00', end: '10:45' }] },
    ],
  });
  assert.equal(validateExamRequest({ ...REQ, title: undefined }, TODAY).value.title, '', '이름은 선택');
  assert.equal(validateExamRequest({ ...REQ, grade: '2' }, TODAY).value.grade, 2);
});

test('validateExamRequest: 틀린 요청은 오류 코드 (표)', () => {
  const day = (ymd, items) => ({ ymd, items });
  const one = [it(1, '국어', '09:00', '09:45')];
  const table = [
    [{ ...REQ, grade: 0 }, 'bad_target'], [{ ...REQ, grade: 7 }, 'bad_target'], [{ ...REQ, grade: '이' }, 'bad_target'],
    [{ ...REQ, title: '가'.repeat(21) }, 'exam_too_long'],
    [{ ...REQ, days: [] }, 'bad_exam_day'], [{ ...REQ, days: 'x' }, 'bad_exam_day'],
    [{ ...REQ, days: Array.from({ length: MAX_DAYS + 1 }, (_, i) => day(String(20270104 + i), one)) }, 'bad_exam_day'],
    [{ ...REQ, days: [day('20270104', one), day('2027-01-04', one)] }, 'bad_exam_day'],
    [{ ...REQ, days: [day('20270230', one)] }, 'bad_exam_day'],
    [{ ...REQ, days: [day('20270104', [])] }, 'bad_exam_item'],
    [{ ...REQ, days: [day('20270104', Array.from({ length: MAX_ITEMS + 1 }, () => one[0]))] }, 'bad_exam_item'],
    [{ ...REQ, days: [day('20270104', [it(0, '국어', '09:00', '09:45')])] }, 'bad_exam_item'],
    [{ ...REQ, days: [day('20270104', [it(13, '국어', '09:00', '09:45')])] }, 'bad_exam_item'],
    [{ ...REQ, days: [day('20270104', [it(1, '  ', '09:00', '09:45')])] }, 'bad_exam_item'],
    [{ ...REQ, days: [day('20270104', [it(1, '가'.repeat(21), '09:00', '09:45')])] }, 'exam_too_long'],
    [{ ...REQ, days: [day('20270104', [it(1, '국어', '09:45', '09:45')])] }, 'bad_exam_time'],
    [{ ...REQ, days: [day('20270104', [it(1, '국어', '9시', '09:45')])] }, 'bad_exam_time'],
    [{ ...REQ, days: [day('20261230', one)] }, 'exam_past'],
    [{ ...REQ, days: [day('20280105', one)] }, 'exam_too_far'],
    [null, 'bad_target'],
  ];
  for (const [req, want] of table) assert.deepEqual(validateExamRequest(req, TODAY), { ok: false, error: want }, JSON.stringify(req).slice(0, 80));
  assert.equal(validateExamRequest({ ...REQ, days: [day('20261230', one), day('20261231', one)] }, TODAY).ok, true, '지난 날이 섞여도 마지막 날이 오늘이면 된다');
  assert.equal(validateExamRequest({ ...REQ, days: [day('20270104', [it(1, '<b>국어</b>', '09:00', '09:45')])] }, TODAY).value.days[0].items[0].subject, 'b 국어 /b', '꺾쇠는 지운다');
});

test('examTarget·examKey·parseExamKey (표)', () => {
  assert.deepEqual(examTarget({ grade: 3 }), { ok: true, grade: 3 });
  assert.deepEqual(examTarget({ grade: 9 }), { ok: false, error: 'bad_target' });
  assert.equal(examKey(2), 'EXAM_2');
  for (const [k, want] of [['EXAM_2', 2], ['EXAM_6', 6], ['EXAM_7', null], ['EXAM_0', null], ['EXAM_02', null], ['NOTICES', null], [null, null]]) assert.equal(parseExamKey(k), want, String(k));
});

test('저장 왕복, 깨진 값은 null, 지난 시험은 칠판·목록에서 빠진다', () => {
  const v = validateExamRequest(REQ, TODAY).value;
  const stored = makeStoredExam(v, 1234.5);
  const back = parseStoredExam(serializeExam(stored));
  assert.deepEqual(back, { v: 1, grade: 2, title: '2학기 기말고사', rules: [], footer: '', days: v.days, savedAt: 1234 });
  // 1판 값(rules·footer 없음)도 읽는다
  assert.deepEqual(parseStoredExam(JSON.stringify({ v: 1, grade: 2, title: '', days: v.days, savedAt: 1 })).rules, []);
  for (const bad of [null, '', '{', '{"grade":2}', JSON.stringify({ ...stored, grade: 8 })]) assert.equal(parseStoredExam(bad), null, String(bad));
  assert.equal(isActiveExam(back, '20270105'), true);
  assert.equal(isActiveExam(back, '20270106'), false);
  assert.deepEqual(boardExam(back, TODAY), { grade: 2, title: '2학기 기말고사', rules: [], footer: '', days: v.days });
  assert.equal(boardExam(back, '20270106'), null);
  assert.equal(examRangeText(v.days), '1월 4일(월)~1월 5일(화)');
  assert.equal(examRangeText(v.days.slice(0, 1)), '1월 4일(월)');
  const list = listForTeacher([{ grade: 3, exam: back }, { grade: 1, exam: { ...back, days: [{ ymd: '20261201', items: v.days[0].items }] } }, { grade: 2, exam: null }], TODAY);
  assert.deepEqual(list.map((x) => [x.grade, x.rangeText]), [[3, '1월 4일(월)~1월 5일(화)']]);
});

test('nextItemDefaults: 앞 줄 다음 교시, 끝 + 15분, 45분 (표)', () => {
  assert.deepEqual(nextItemDefaults(null), { period: 1, subject: '', start: '09:00', end: '09:45' });
  assert.deepEqual(nextItemDefaults(it(1, '국어', '09:00', '09:50')), { period: 2, subject: '', start: '10:05', end: '10:50' });
  assert.deepEqual(nextItemDefaults(it(12, '국어', '23:30', '23:50')), { period: 12, subject: '', start: '23:00', end: '23:45' });
});

test('examView: 시각마다 머리 줄과 시험 칸 상태 (표)', () => {
  const exam = makeStoredExam(validateExamRequest(REQ, TODAY).value, 0);
  const at = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  const table = [
    // [오늘, 시각, head.kind, main, sub]
    [TODAY, '10:00', 'before', 'D-4', '1월 4일(월) 시작'],
    ['20270104', '08:30', 'next', '1교시 영어', '09:00 시작 · 30분 뒤'],
    ['20270104', '09:20', 'now', '1교시 영어', '끝까지 25분'],
    ['20270104', '10:00', 'done', '수고했어요', '다음 시험 1월 5일(화)'],
    ['20270105', '09:50', 'next', '2교시 수학', '10:00 시작 · 10분 뒤'],
    ['20270105', '11:00', 'done', '수고했어요', '시험이 모두 끝났습니다'],
  ];
  for (const [today, hm, kind, main, sub] of table) {
    const v = examView(exam, today, at(hm));
    assert.deepEqual([v.head.kind, v.head.main, v.head.sub], [kind, main, sub], `${today} ${hm}`);
    assert.equal(v.title, '2학기 기말고사');
  }
  const v = examView(exam, '20270105', at('09:50'));
  assert.deepEqual(v.days.map((d) => [d.md, d.dow, d.today, d.past]), [['1월 4일', '월', false, true], ['1월 5일', '화', true, false]]);
  assert.deepEqual(v.days[1].items.map((x) => [x.period, x.subject, x.time, x.state]), [[1, '국어', '09:00–09:45', 'past'], [2, '수학', '10:00–10:45', 'next']]);
  assert.deepEqual(v.days[0].items.map((x) => x.state), ['past']);
  const gap = makeStoredExam(validateExamRequest({ ...REQ, days: [{ ymd: '20270104', items: REQ.days[1].items }, { ymd: '20270106', items: REQ.days[1].items }] }, TODAY).value, 0);
  assert.deepEqual(examView(gap, '20270105', 600).head, { kind: 'gap', lab: '다음 시험', main: 'D-1', sub: '1월 6일(수)' });
  assert.equal(examView(exam, '20270106', 600), null, '지났으면 쪽을 뺀다');
  assert.equal(examView(null, TODAY, 600), null);
  assert.equal(examView({ grade: 2, days: 'x' }, TODAY, 600), null);
  assert.equal(examView({ ...exam, title: '' }, TODAY, 600).title, '2학년 시험 시간표');
});

test('examView: 날짜가 많으면 한 화면에 5일, 오늘부터 보이되 끝에서는 당긴다', () => {
  const days = Array.from({ length: 8 }, (_, i) => ({ ymd: String(20270104 + i), items: [it(1, '국어', '09:00', '09:45')] }));
  const exam = makeStoredExam(validateExamRequest({ grade: 1, days }, TODAY).value, 0);
  assert.deepEqual(examView(exam, TODAY, 600).days.map((d) => d.ymd), ['20270104', '20270105', '20270106', '20270107', '20270108']);
  assert.deepEqual(examView(exam, '20270106', 600).days.map((d) => d.ymd), ['20270106', '20270107', '20270108', '20270109', '20270110']);
  assert.deepEqual(examView(exam, '20270110', 600).days.map((d) => d.ymd), ['20270107', '20270108', '20270109', '20270110', '20270111']);
});

test('describeExamError: 아는 코드는 정해진 문구, 모르면 서버 오류 문구', () => {
  assert.equal(describeExamError('exam_past'), EXAM_ERROR_TEXT.exam_past);
  assert.equal(describeExamError('모름'), EXAM_ERROR_TEXT.server_error);
  assert.match(describeExamError('bad_action'), /서버 업데이트/);
});

test('시험 화면 2판: 지킬 것(rules)·아래 안내(footer) 검사 (표)', () => {
  const ok = validateExamRequest({ ...REQ, rules: [' 예비마킹 금지 ', '', '전자기기 소지 시 0점 처리'], footer: '시험 종료 후 담임 선생님 지시에 따라 청소·점심 후 귀가' }, TODAY);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.rules, ['예비마킹 금지', '전자기기 소지 시 0점 처리']);
  assert.equal(ok.value.footer, '시험 종료 후 담임 선생님 지시에 따라 청소·점심 후 귀가');
  assert.deepEqual(cleanRules('가\n\n나').rules, ['가', '나'], '줄바꿈 글도 받는다');
  const table = [
    [{ rules: 'x'.repeat(41) }, 'exam_rule_too_long'],
    [{ rules: Array(RULES_MAX + 1).fill('줄') }, 'bad_exam_rules'],
    [{ rules: 5 }, 'bad_exam_rules'],
    [{ footer: '가'.repeat(81) }, 'exam_rule_too_long'],
  ];
  for (const [patch, error] of table) assert.equal(validateExamRequest({ ...REQ, ...patch }, TODAY).error, error, JSON.stringify(patch).slice(0, 40));
  const stored = makeStoredExam(ok.value, 0);
  assert.deepEqual(parseStoredExam(serializeExam(stored)).rules, ok.value.rules);
  assert.equal(boardExam(stored, TODAY).footer, ok.value.footer);
  const v = examView(stored, '20270105', 600);
  assert.deepEqual([v.rules, v.footer], [ok.value.rules, ok.value.footer]);
});

test('examView 2판: 크게 보일 날짜(focusDay)는 오늘 시험 날, 아니면 다음 시험 날. 나머지는 otherDays', () => {
  const exam = makeStoredExam(validateExamRequest(REQ, TODAY).value, 0);
  const before = examView(exam, TODAY, 600);
  assert.equal(before.focusDay.ymd, '20270104');
  assert.equal(before.focusDay.today, false);
  assert.deepEqual(before.otherDays, [{ md: '1월 5일', dow: '화', past: false, subjects: '국어 · 수학' }]);
  const on = examView(exam, '20270105', 9 * 60 + 20);
  assert.equal(on.focusDay.ymd, '20270105');
  assert.deepEqual(on.focusDay.items.map((x) => x.state), ['now', '']);
  assert.deepEqual(on.otherDays.map((d) => d.past), [true]);
});

test('examIsHome: 시험 날, 첫 시험 2시간 전 ~ 마지막 시험 30분 뒤만 시험 화면이 첫 화면 (표)', () => {
  const exam = makeStoredExam(validateExamRequest(REQ, TODAY).value, 0); // 1/5: 09:00~10:45
  const m = (h, mm) => h * 60 + mm;
  const table = [
    ['20270105', m(6, 59), false],
    ['20270105', m(7, 0), true],
    ['20270105', m(10, 0), true],
    ['20270105', m(11, 14), true],
    ['20270105', m(11, 15), false],
    [TODAY, m(9, 0), false], // 시험 날이 아니다
    ['20270106', m(9, 0), false], // 끝났다
  ];
  for (const [day, min, want] of table) assert.equal(examIsHome(exam, day, min), want, `${day} ${min}`);
  assert.equal(examIsHome(null, '20270105', 600), false);
});

// ---------- 학교 전체 시험 안내 (2027-01-01 결정) ----------
test('validateExamNote: 지킬 것·아래 안내 검사 (표)', () => {
  const table = [
    [{ rules: ['예비마킹 금지', ' '], footer: ' 급식 없음 ' }, { ok: true, value: { rules: ['예비마킹 금지'], footer: '급식 없음' } }],
    [{ rules: '한 줄\n두 줄' }, { ok: true, value: { rules: ['한 줄', '두 줄'], footer: '' } }],
    [{ footer: '안내만' }, { ok: true, value: { rules: [], footer: '안내만' } }],
    [{}, { ok: false, error: 'note_empty' }],
    [{ rules: [' '], footer: '' }, { ok: false, error: 'note_empty' }],
    [{ rules: Array(RULES_MAX + 1).fill('줄') }, { ok: false, error: 'bad_exam_rules' }],
    [{ rules: ['가'.repeat(41)] }, { ok: false, error: 'exam_rule_too_long' }],
    [{ rules: 5 }, { ok: false, error: 'bad_exam_rules' }],
    [{ footer: '가'.repeat(81) }, { ok: false, error: 'exam_rule_too_long' }],
  ];
  for (const [req, want] of table) assert.deepEqual(validateExamNote(req), want, JSON.stringify(req).slice(0, 40));
  assert.equal(NOTE_KEY, 'EXAM_ALL');
  assert.equal(parseExamKey(NOTE_KEY), null, '학년 시간표 키로 읽지 않는다(정리 작업이 지우지 않는다)');
});

test('학교 전체 안내: 저장 왕복, 칠판 값에 common으로 붙고, 없거나 깨지면 붙지 않는다', () => {
  const note = parseStoredNote(JSON.stringify(makeStoredNote({ rules: ['휴대폰 제출'], footer: '' }, 5.5)));
  assert.deepEqual(note, { rules: ['휴대폰 제출'], footer: '', savedAt: 5 });
  for (const bad of ['{', null, '{"rules":[],"footer":""}']) assert.equal(parseStoredNote(bad), null, String(bad));
  const exam = makeStoredExam(validateExamRequest(REQ, TODAY).value, 0);
  assert.deepEqual(boardExam(exam, TODAY, note).common, { rules: ['휴대폰 제출'], footer: '' });
  assert.equal('common' in boardExam(exam, TODAY, null), false);
  assert.equal(boardExam(exam, '20991231', note), null, '지난 시험에는 붙지 않는다');
  // 칠판이 받은 값을 다시 읽으면(스냅숏) common이 남고, 모양이 틀린 common은 그것만 버린다
  assert.deepEqual(parseStoredExam(boardExam(exam, TODAY, note)).common, { rules: ['휴대폰 제출'], footer: '' });
  assert.equal(parseStoredExam({ ...boardExam(exam, TODAY, note), common: { rules: 'x'.repeat(50) } }).common, undefined);
  assert.notEqual(parseStoredExam({ ...boardExam(exam, TODAY, note), common: { rules: 7 } }), null);
});
