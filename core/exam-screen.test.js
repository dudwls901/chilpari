import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examScreen, makeSnapshot, parseSnapshot, offlineText, localYmd, clockText, dateText, SNAPSHOT_MAX_CHARS } from './exam-screen.js';
import { makeStoredExam, validateExamRequest, boardExam } from './exam-timetable.js';

const TODAY = '20261231';
const it = (period, subject, start, end) => ({ period, subject, start, end });
const VALUE = validateExamRequest({
  grade: 2, title: '2학기 기말고사', rules: ['예비마킹 금지', '전자기기 소지 시 0점 처리'], footer: '시험 종료 후 담임 선생님 지시에 따라 귀가',
  days: [{ ymd: TODAY, items: [it(1, '국어', '09:00', '09:45'), it(2, '수학', '10:00', '10:45'), it(3, '과학', '11:00', '11:45')] }, { ymd: '20270104', items: [it(1, '영어', '09:00', '09:45')] }],
}, TODAY).value;
const EXAM = boardExam(makeStoredExam(VALUE, 0), TODAY);
const ATT = { grade: 2, class: 5, ymd: TODAY, enrolled: 28, missing: [13], absent: [{ number: 7, name: '별하늘', reason: '질병' }] };
const text = (node) => node.x + node.k.map(text).join('|');
const find = (node, c) => (node.c.split(' ').includes(c) ? [node] : []).concat(...node.k.map((k) => find(k, c)));

test('examScreen: 왼쪽 오늘 시간표(지금·다음·지난), 오른쪽 이 반 응시 현황, 지킬 것·아래 안내 (시각 표)', () => {
  const table = [
    // [분, 각 줄 상태, head.kind]
    [8 * 60 + 30, ['xr next', 'xr', 'xr'], 'next'],
    [9 * 60 + 10, ['xr now', 'xr', 'xr'], 'now'],
    [9 * 60 + 50, ['xr past', 'xr next', 'xr'], 'next'],
    [12 * 60, ['xr past', 'xr past', 'xr past'], 'done'],
  ];
  for (const [min, rows, kind] of table) {
    const s = examScreen(EXAM, ATT, 2, 5, TODAY, min);
    assert.deepEqual(find(s.tt, 'xr').map((r) => r.c), rows, String(min));
    assert.equal(s.head.kind, kind);
  }
  const s = examScreen(EXAM, ATT, 2, 5, TODAY, 9 * 60 + 10);
  assert.equal(s.title, '2학기 기말고사');
  assert.deepEqual(s.ruleGroups, [{ label: '', rules: ['예비마킹 금지', '전자기기 소지 시 0점 처리'] }], '학년 것만 있으면 이름표 없음');
  assert.equal(s.ruleCount, 2);
  assert.deepEqual(s.footers, ['시험 종료 후 담임 선생님 지시에 따라 귀가']);
  assert.equal(s.home, true);
  assert.match(text(s.tt), /오늘 시험\|12월 31일 \(목\)/);
  assert.match(text(s.tt), /1교시\|국어\|09:00\|~09:45/);
  assert.match(text(s.tt), /1월 4일\(월\)\|영어/, '다른 시험 날은 아래 한 줄');
  assert.match(text(s.cls), /2학년 5반/);
  assert.deepEqual(find(s.cls, 'xc-s').map(text), ['재적|28', '응시|27', '결시|1']);
  assert.match(text(s.cls), /결번\|13번/);
  assert.match(text(s.cls), /20507\|별하늘\|질병/);
  assert.ok(!/감독/.test(JSON.stringify(s)), '감독 칸은 없다');
});

test('examScreen: 응시 현황이 없거나 다른 반이면 안내만, 시험이 없으면 null', () => {
  assert.match(text(examScreen(EXAM, null, 2, 5, TODAY, 600).cls), /아직 넣지 않았습니다\|담임 선생님이 이 칠판에서 넣습니다/);
  assert.match(text(examScreen(EXAM, { ...ATT, savedAt: new Date(2026, 11, 31, 8, 12).getTime() }, 2, 5, TODAY, 600).cls), /응시 현황 · 08:12 넣음/);
  assert.match(text(examScreen(EXAM, ATT, 2, 6, TODAY, 600).cls), /아직 넣지 않았습니다/);
  assert.match(text(examScreen(EXAM, { ...ATT, absent: [] }, 2, 5, TODAY, 600).cls), /결시생 없음/);
  assert.equal(examScreen(null, ATT, 2, 5, TODAY, 600), null);
  assert.equal(examScreen(EXAM, ATT, 2, 5, '20270105', 600), null);
  const many = { ...ATT, enrolled: 30, missing: [], absent: Array.from({ length: 14 }, (_, i) => ({ number: i + 1, name: '숲바다', reason: '' })) };
  assert.match(text(examScreen(EXAM, many, 2, 5, TODAY, 600).cls), /외 2명/);
});

test('스냅숏: 만들고 읽기. 다른 반·지난 시험·다른 날 응시 현황·큰 값은 버린다', () => {
  const snap = makeSnapshot({ grade: 2, klass: 5, todayYmd: TODAY, exam: EXAM, att: ATT, theme: { lay: 'b', mode: 'light' }, savedAt: 1000.7 });
  const back = parseSnapshot(snap, 2, 5, TODAY);
  assert.deepEqual(back, { grade: 2, class: 5, ymd: TODAY, exam: EXAM, att: { ...ATT, savedAt: 0 }, theme: { lay: 'b', mode: 'light' }, savedAt: 1000 });
  assert.equal(parseSnapshot(snap, 2, 6, TODAY), null, '다른 반');
  assert.equal(parseSnapshot(snap, null, null, TODAY).class, 5, '반을 모르면(앱 오프라인 화면) 스냅숏 그대로');
  assert.equal(parseSnapshot(snap, 2, 5, '20270105'), null, '시험이 끝났다');
  assert.equal(parseSnapshot(snap, 2, 5, '20270104').att, null, '다음 날에는 어제 결시생을 보이지 않는다');
  for (const bad of [null, '', '{', '{"v":2}', 'x'.repeat(SNAPSHOT_MAX_CHARS + 1)]) assert.equal(parseSnapshot(bad, 2, 5, TODAY), null);
  assert.equal(makeSnapshot({ grade: 2, klass: 5, todayYmd: TODAY, exam: null }), null);
  assert.equal(JSON.parse(makeSnapshot({ grade: 2, klass: 6, todayYmd: TODAY, exam: EXAM, att: ATT })).att, null, '다른 반 응시 현황은 싣지 않는다');
  assert.ok(!/token|https?:/i.test(snap), '토큰·주소 없음');
});

test('시계 글자: 기기 시계로 날짜·시각·오프라인 줄', () => {
  const d = new Date(2026, 11, 31, 9, 5, 0);
  assert.equal(localYmd(d), '20261231');
  assert.equal(clockText(d), '09:05');
  assert.equal(dateText(d), '12월 31일 목요일');
  assert.equal(offlineText(d.getTime()), '오프라인 · 09:05에 받은 내용');
  assert.equal(offlineText(0), '오프라인');
});

test('examScreen: 학교 전체 안내가 먼저, 이 학년 것이 뒤. 둘 다 있으면 이름표 (2027-01-01 결정, 표)', () => {
  const note = { rules: ['휴대폰은 아침에 제출'], footer: '시험 기간에는 급식이 없습니다' };
  const table = [
    // [학교 전체, 학년 rules, 학년 footer, 그룹 [이름표, 줄 수], 아래 안내]
    [note, VALUE.rules, VALUE.footer, [['학교 전체', 1], ['2학년', 2]], [note.footer, VALUE.footer]],
    [note, [], '', [['', 1]], [note.footer]],
    [null, VALUE.rules, '', [['', 2]], []],
    [{ rules: [], footer: '전체 한 줄' }, [], '', [], ['전체 한 줄']],
  ];
  for (const [common, rules, footer, groups, footers] of table) {
    const exam = boardExam(makeStoredExam({ ...VALUE, rules, footer }, 0), TODAY, common);
    const s = examScreen(exam, null, 2, 5, TODAY, 600);
    assert.deepEqual(s.ruleGroups.map((g) => [g.label, g.rules.length]), groups, JSON.stringify(common));
    assert.deepEqual(s.footers, footers);
  }
  // 스냅숏에도 학교 전체 안내가 남는다 (인터넷을 끈 뒤에도 보이게)
  const exam = boardExam(makeStoredExam(VALUE, 0), TODAY, note);
  const back = parseSnapshot(makeSnapshot({ grade: 2, klass: 5, todayYmd: TODAY, exam, att: null }), 2, 5, TODAY);
  assert.deepEqual(back.exam.common, { rules: note.rules, footer: note.footer });
});
