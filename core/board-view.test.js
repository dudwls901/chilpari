import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBells, lunchAfter, currentPeriod, todaySubjects, todayPlan, dateParts, nowCard, noClassText, periodCards, sizeClass, mealView, eventItems, EVENT_DAYS, EVENT_MAX, callSize, nowSizeClass } from './board-view.js';

// 가명 시안과 같은 종: 45분 수업, 10분 쉬는 시간, 4교시 뒤 점심 60분
const BELLS = { periods: [['09:00', '09:45'], ['09:55', '10:40'], ['10:50', '11:35'], ['11:45', '12:30'], ['13:30', '14:15'], ['14:25', '15:10'], ['15:20', '16:05']].map(([start, end]) => ({ start, end })), lunch: { start: '12:30', end: '13:30' } };
const m = (hm) => { const [h, mi] = hm.split(':').map(Number); return h * 60 + mi; };

test('종 시간이 없거나 모양이 틀리면 null (현재 교시 계산은 null을 돌려준다)', () => {
  const bad = [undefined, null, 5, 'x', {}, { periods: [] }, { periods: 'x' }, { periods: [{ start: '09:00' }] }, { periods: [{ start: '9시', end: '10:00' }] },
    { periods: [{ start: '10:00', end: '09:00' }] }, { periods: [{ start: '09:00', end: '10:00' }, { start: '09:30', end: '10:30' }] }, // 겹침
    { periods: [{ start: '09:00', end: '09:45' }], lunch: { start: '13:00', end: '12:00' } }, { periods: Array.from({ length: 13 }, (_, i) => ({ start: `0${i}:00`, end: `0${i}:30` })) }];
  for (const b of bad) assert.equal(currentPeriod(b, 600, 7), null, JSON.stringify(b));
  assert.equal(currentPeriod(BELLS, NaN, 7), null);
  assert.equal(currentPeriod(BELLS, '10:37', 7), null);
  assert.equal(parseBells(null), null);
});

// [시각, 기대]  시안(v5)의 state()와 같은 결과
const STATE_TABLE = [
  ['08:30', { k: 'before', remain: 30, next: 0 }],
  ['09:00', { k: 'class', i: 0, remain: 45 }],
  ['09:44', { k: 'class', i: 0, remain: 1 }],
  ['09:45', { k: 'break', next: 1, remain: 10 }],
  ['09:55', { k: 'class', i: 1, remain: 45 }],
  ['10:37', { k: 'class', i: 1, remain: 3 }],
  ['10:44', { k: 'break', next: 2, remain: 6 }],
  ['12:29', { k: 'class', i: 3, remain: 1 }],
  ['12:30', { k: 'lunch', next: 4, remain: 60 }],
  ['13:29', { k: 'lunch', next: 4, remain: 1 }],
  ['13:30', { k: 'class', i: 4, remain: 45 }],
  ['15:10', { k: 'break', next: 6, remain: 10 }],
  ['16:04', { k: 'class', i: 6, remain: 1 }],
  ['16:05', { k: 'off' }],
  ['23:00', { k: 'off' }],
];
for (const [t, want] of STATE_TABLE) {
  test(`현재 교시: ${t}`, () => {
    const got = currentPeriod(BELLS, m(t), 7);
    for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${t}.${k}`);
  });
}

test('현재 교시: 수업이 5교시인 날은 6교시 뒤를 보지 않는다 (5교시가 끝나면 수업 끝)', () => {
  assert.deepEqual(currentPeriod(BELLS, m('14:15'), 5), { k: 'off' });
  assert.equal(currentPeriod(BELLS, m('14:00'), 5).k, 'class');
  assert.equal(currentPeriod(BELLS, m('14:30'), 7).i, 5);
});

test('현재 교시: 점심이 없는 종 / 점심 뒤에 수업이 없는 날', () => {
  const noLunch = { periods: BELLS.periods };
  assert.equal(currentPeriod(noLunch, m('12:45'), 7).k, 'break');
  assert.equal(currentPeriod(noLunch, m('12:45'), 7).next, 4);
  assert.deepEqual(currentPeriod(BELLS, m('12:45'), 4), { k: 'lunch', remain: 45, frac: 0.25, next: null });
});

test('현재 교시: 진행 비율(frac)과 소수 분', () => {
  assert.equal(currentPeriod(BELLS, m('09:00') + 22.5, 7).frac, 0.5);
  assert.equal(currentPeriod(BELLS, m('09:45') + 5, 7).frac, 0.5, '쉬는 시간 10분의 절반');
  assert.equal(currentPeriod(BELLS, m('09:44') + 0.5, 7).remain, 1);
});

test('점심 위치: 몇 교시 뒤인지', () => {
  assert.equal(lunchAfter(parseBells(BELLS), 7), 4);
  assert.equal(lunchAfter(parseBells(BELLS), 3), 3, '수업이 3교시뿐이면 3교시 뒤');
  assert.equal(lunchAfter(parseBells({ periods: BELLS.periods }), 7), null);
  assert.equal(lunchAfter(parseBells({ periods: BELLS.periods, lunch: { start: '08:00', end: '08:30' } }), 7), 0);
  assert.equal(lunchAfter(null, 7), null);
});

const SUBJ7 = ['과학', '영어', '수학', '국어', '음악', '사회', '도덕'];

test('지금 카드: 종 시간이 없으면(state가 null) 오늘 N교시와 첫 과목을 알려 준다 (시계 기반 지금 없음)', () => {
  const date = { md: '12월 17일', dow: '목요일' };
  assert.deepEqual(nowCard({ state: null, count: 7, subjects: SUBJ7, todayEvent: '학교 축제', date, offline: false }), { tone: 'accent', lab: '오늘 수업', sub: '오늘 7교시', rem: '1교시 과학부터', frac: 0, bar: false });
  assert.equal(nowCard({ state: null, count: 5, subjects: ['', '국어', '', '', ''], todayEvent: '', date }).rem, '2교시 국어부터', '첫 칸이 비면 첫 과목이 있는 교시');
  assert.equal(nowCard({ state: null, count: 5, subjects: ['', '', '', '', ''], todayEvent: '', date }).rem, '시간표를 확인하세요');
  assert.deepEqual(nowCard({ state: null, count: 0, subjects: [], todayEvent: '학교 축제', date }), { tone: 'neutral', lab: '오늘 일정', sub: '학교 축제', rem: '12월 17일 목요일', frac: 0, bar: false });
  assert.deepEqual(nowCard({ state: null, count: 0, subjects: [], todayEvent: '', date }), { tone: 'neutral', lab: '오늘', sub: '12월 17일', rem: '목요일', frac: 0, bar: false });
});

test('지금 카드: 연결이 끊기면 상태와 상관없이 빨간 카드', () => {
  for (const state of [null, { k: 'class', i: 0, remain: 3, frac: 0.1 }]) {
    assert.deepEqual(nowCard({ state, count: 7, subjects: SUBJ7, todayEvent: '', date: { md: '', dow: '' }, offline: true }), { tone: 'bad', lab: '연결 확인 중', sub: '연결이 끊겼습니다', rem: '와이파이를 확인해 주세요', frac: 0, bar: false });
  }
});

// [시각, 기대 lab/sub/rem/tone]  종 시간이 있을 때(시안과 같다)
const CARD_TABLE = [
  ['08:30', ['등교 전', '1교시 과학', '시작까지 30분', 'neutral']],
  ['10:37', ['지금 · 2교시', '영어', '종료까지 3분 남음', 'accent']],
  ['10:44', ['쉬는 시간', '수학', '6분 뒤 3교시 시작', 'neutral']],
  ['12:40', ['점심시간', '급식', '50분 뒤 5교시 음악', 'neutral']],
  ['17:20', ['오늘 수업 끝', '수고했어요', '7교시 수업을 마쳤어요', 'neutral']],
];
for (const [t, [lab, sub, rem, tone]] of CARD_TABLE) {
  test(`지금 카드(종 시간 있음): ${t}`, () => {
    const state = currentPeriod(BELLS, m(t) + 0.2, 7);
    const c = nowCard({ state, count: 7, subjects: SUBJ7, todayEvent: '', date: { md: 'x', dow: 'y' } });
    assert.deepEqual([c.lab, c.sub, c.rem, c.tone], [lab, sub, rem, tone]);
    assert.equal(c.bar, true);
  });
}

test('오늘 하루 카드: 종 시간이 없으면 시간 없이 모두 보통 카드, 점심 줄도 없다', () => {
  const items = periodCards({ count: 7, subjects: SUBJ7, bells: null, state: null });
  assert.equal(items.length, 7);
  assert.ok(items.every((x) => !x.lunch && x.cls === '' && x.start === '' && x.end === ''));
  assert.deepEqual(items.map((x) => x.subject), SUBJ7);
});

test('오늘 하루 카드: 종 시간이 있으면 지금·다음·지난 교시와 점심 줄과 시간이 붙는다', () => {
  const at = (t) => periodCards({ count: 7, subjects: SUBJ7, bells: BELLS, state: currentPeriod(BELLS, m(t) + 0.2, 7) });
  const cls = (items) => items.map((x) => (x.lunch ? `L:${x.cls}` : x.cls));
  assert.deepEqual(cls(at('10:37')), ['past', 'now', 'next', '', 'L:lunch', '', '', '']);
  assert.equal(at('10:37').length, 8);
  assert.deepEqual(cls(at('10:44')), ['past', 'past', 'next', '', 'L:lunch', '', '', '']);
  assert.deepEqual(cls(at('12:40')), ['past', 'past', 'past', 'past', 'L:lunch on', 'next', '', '']);
  assert.deepEqual(cls(at('08:30')), ['next', '', '', '', 'L:lunch', '', '', '']);
  assert.deepEqual(cls(at('17:20')), ['past', 'past', 'past', 'past', 'L:lunch', 'past', 'past', 'past']);
  const first = at('10:37')[0];
  assert.deepEqual([first.n, first.start, first.end], [1, '09:00', '09:45']);
  const lunch = at('10:37')[4];
  assert.deepEqual([lunch.start, lunch.end], ['12:30', '13:30']);
});

test('오늘 하루 카드: 점심 뒤에 수업이 없는 날(4교시까지)은 점심이 끝에 온다', () => {
  const items = periodCards({ count: 4, subjects: SUBJ7.slice(0, 4), bells: BELLS, state: currentPeriod(BELLS, m('12:45'), 4) });
  assert.deepEqual(items.map((x) => x.cls), ['past', 'past', 'past', 'past', 'lunch on']);
});

test('오늘 수업: 이번 주 시간표에서 오늘 날짜의 과목을 교시 순서로 (빈 교시는 빈 글자)', () => {
  const tt = { status: 'ok', weekStartYmd: '20261214', weekOffset: 0, days: [
    { ymd: '20261214', periods: [{ period: 1, subject: '월국어' }] },
    { ymd: '20261217', periods: [{ period: 1, subject: '과학' }, { period: 3, subject: '체육' }, { period: 5, subject: '음악' }] },
    { ymd: '20261218', periods: [] },
  ] };
  assert.deepEqual(todaySubjects(tt, '20261217'), { count: 5, subjects: ['과학', '', '체육', '', '음악'] });
  assert.deepEqual(todaySubjects(tt, '20261218'), { count: 0, subjects: [] }, '그날 수업이 없음');
  assert.deepEqual(todaySubjects(tt, '20261219'), { count: 0, subjects: [] }, '그 주에 없는 날(주말)');
  assert.deepEqual(todaySubjects({ status: 'empty', days: [] }, '20261217'), { count: 0, subjects: [] });
  assert.deepEqual(todaySubjects({ status: 'error', days: [] }, '20261217'), { count: 0, subjects: [] });
  assert.deepEqual(todaySubjects(null, '20261217'), { count: 0, subjects: [] });
  assert.deepEqual(todaySubjects(tt, ''), { count: 0, subjects: [] });
});

test('날짜 두 조각', () => assert.deepEqual(dateParts(new Date(2026, 11, 20)), { md: '12월 20일', dow: '일요일' }));

test('글자 크기 단계: 3자 이하·4~5자·6자 이상', () => {
  for (const [t, want] of [['', ''], ['국어', ''], ['자율활', ''], ['자율·자치', 'm'], ['창의적체험', 'm'], ['창의적체험활동', 's'], [undefined, ''], [5, '']]) assert.equal(sizeClass(t), want, String(t));
});

test('급식 보이기: 중식을 우선하고 칼로리·알레르기 번호를 줄인다', () => {
  const info = { meals: { status: 'ok', items: [
    { type: '조식', kcal: 300, dishes: [{ name: '죽', allergens: [] }] },
    { type: '중식', kcal: 702.4, dishes: [{ name: '잡곡밥', allergens: [] }, { name: '소고기미역국', allergens: [5, 6, 16] }, { name: '', allergens: [] }, { name: '김치', allergens: ['x', 9] }] },
  ] } };
  assert.deepEqual(mealView(info), { state: 'ok', tag: '중식', kcal: '702 kcal', dishes: [{ name: '잡곡밥', nums: '' }, { name: '소고기미역국', nums: '5.6.16' }, { name: '김치', nums: '9' }] });
  assert.equal(mealView({ meals: { status: 'ok', items: [{ type: '석식', kcal: null, dishes: [{ name: '밥', allergens: [] }] }] } }).kcal, '');
  assert.equal(mealView({ meals: { status: 'ok', items: [{ type: '석식', kcal: null, dishes: [{ name: '밥', allergens: [] }] }] } }).tag, '석식');
});

// [이름, info, 기대 state]
const MEAL_STATE = [
  ['없는 날', { meals: { status: 'empty', items: [] } }, 'empty'],
  ['끼니는 있는데 반찬이 없음', { meals: { status: 'ok', items: [{ type: '중식', kcal: 1, dishes: [] }] } }, 'empty'],
  ['오류', { meals: { status: 'error', items: [] } }, 'none'],
  ['meals 없음', {}, 'none'],
  ['info가 글자', 'x', 'none'],
  ['null', null, 'none'],
  ['items가 배열이 아님', { meals: { status: 'ok', items: 'x' } }, 'none'],
];
for (const [name, info, want] of MEAL_STATE) test(`급식 상태: ${name}`, () => assert.equal(mealView(info).state, want));

test('학사일정: 오늘 것이 먼저, D-n과 날짜·요일', () => {
  const info = { events: { status: 'ok', today: ['학교 축제'], upcoming: [{ title: '학급 단합 행사', dday: 1 }, { title: '가짜 행사', dday: 7 }] } };
  assert.deepEqual(eventItems(info, '20261217'), [
    { d: '오늘', title: '학교 축제', sub: '', today: true },
    { d: 'D-1', title: '학급 단합 행사', sub: '12/18 금', today: false },
    { d: 'D-7', title: '가짜 행사', sub: '12/24 목', today: false },
  ]);
  assert.equal(eventItems(info, '')[1].sub, '', '오늘 날짜를 모르면 날짜 글은 비운다');
  assert.deepEqual(eventItems({ events: { status: 'error', today: ['x'], upcoming: [] } }, '20261217'), []);
  assert.deepEqual(eventItems({ events: { status: 'ok', today: 'x', upcoming: [{ title: 't' }, null, { title: 'u', dday: 'x' }] } }, '20261217'), []);
  assert.deepEqual(eventItems(null, '20261217'), []);
});

// 고르는 규칙 표: [이름, today, upcoming([제목, dday]), 기대([표시, 제목, 오늘?])]
const ev = (title, dday) => ({ title, dday });
const EVENT_RULES = [
  ['아무것도 없음', [], [], []],
  ['D-7까지는 보이고 D-8부터는 뺀다', [], [ev('가', 7), ev('나', 8), ev('다', 30)], [['D-7', '가', false]]],
  ['많아야 5개, 가까운 날부터', [], [ev('a', 1), ev('b', 2), ev('c', 3), ev('d', 4), ev('e', 5), ev('f', 6)], [['D-1', 'a', false], ['D-2', 'b', false], ['D-3', 'c', false], ['D-4', 'd', false], ['D-5', 'e', false]]],
  ['오늘 일정도 5개에 든다', ['오늘1', '오늘2'], [ev('a', 1), ev('b', 2), ev('c', 3), ev('d', 4)], [['오늘', '오늘1', true], ['오늘', '오늘2', true], ['D-1', 'a', false], ['D-2', 'b', false], ['D-3', 'c', false]]],
  ['오늘 일정이 6개면 5개만', ['1', '2', '3', '4', '5', '6'], [ev('a', 1)], [['오늘', '1', true], ['오늘', '2', true], ['오늘', '3', true], ['오늘', '4', true], ['오늘', '5', true]]],
  ['순서가 뒤섞여 와도 날짜순, 같은 날은 받은 순서', [], [ev('늦음', 6), ev('첫째', 2), ev('둘째', 2)], [['D-2', '첫째', false], ['D-2', '둘째', false], ['D-6', '늦음', false]]],
  ['upcoming의 dday 0은 오늘로 표시', [], [ev('당일', 0), ev('내일', 1)], [['오늘', '당일', true], ['D-1', '내일', false]]],
  ['지난 날(음수)·정수 아님·빈 제목은 건너뜀', [''], [ev('지남', -1), ev('반', 1.5), ev('', 2), ev('좋음', 3)], [['D-3', '좋음', false]]],
];
for (const [name, today, upcoming, want] of EVENT_RULES) {
  test(`학사일정 고르기: ${name}`, () => {
    const got = eventItems({ events: { status: 'ok', today, upcoming } }, '20261230').map((it) => [it.d, it.title, it.today]);
    assert.deepEqual(got, want);
    assert.ok(got.length <= EVENT_MAX);
  });
}
test('학사일정 범위 상수', () => {
  assert.equal(EVENT_DAYS, 7);
  assert.equal(EVENT_MAX, 5);
});

test('호출 화면 이름 크기 단계', () => {
  for (const [t, want] of [['', 'xl'], ['별', 'xl'], ['별하율', 'xl'], ['3번 별', 'l'], ['별하율이', 'l'], ['3번 별하율', 'm'], ['12번 별하율', 's'], ['2학년 5반', 'm'], ['12번 별하율이', 's'], ['12번 가명 이름이다', 'xs'], [undefined, 'xl']]) assert.equal(callSize(t), want, String(t));
});

test('지금 카드 큰 글자 단계', () => {
  for (const [t, want] of [['', 'xl'], ['영어', 'xl'], ['과학실', 'xl'], ['자율활동', ''], ['오늘 7교시', 'm'], ['점심시간', ''], ['창의적체험활동', 's'], [undefined, 'xl']]) assert.equal(nowSizeClass(t), want, String(t));
});

// ---------- 오늘 교시 정하기(todayPlan): 시간표가 없어도 종 시간으로 ----------
const TT_OK = { status: 'ok', weekStartYmd: '20261214', weekOffset: 0, days: [
  { ymd: '20261217', periods: [{ period: 1, subject: '과학' }, { period: 3, subject: '체육' }] },
] };
const BLANK7 = ['', '', '', '', '', '', ''];
// [이름, 입력, 기대 { count, subjects, source }]   20261217은 목요일, 20261219는 토요일
const PLAN_TABLE = [
  ['시간표가 있으면 시간표(종 시간이 있어도)', { timetable: TT_OK, todayYmd: '20261217', bells: BELLS }, { count: 3, subjects: ['과학', '', '체육'], source: 'timetable' }],
  ['시간표가 있는데 오늘 수업이 없으면 0 (종 시간으로 채우지 않는다)', { timetable: TT_OK, todayYmd: '20261218', bells: BELLS }, { count: 0, subjects: [], source: 'timetable' }],
  ['시간표 empty(방학·휴일일 수 있음)는 만들지 않는다', { timetable: { status: 'empty', days: [] }, todayYmd: '20261217', bells: BELLS }, { count: 0, subjects: [], source: 'none' }],
  ['인증키 없음(no_key) + 종 시간 + 평일 → 종 시간의 교시 수', { timetable: { status: 'no_key', days: [] }, todayYmd: '20261217', bells: BELLS }, { count: 7, subjects: BLANK7, source: 'bells' }],
  ['학급 모름(none)도 같다', { timetable: { status: 'none', days: [] }, todayYmd: '20261217', bells: BELLS }, { count: 7, subjects: BLANK7, source: 'bells' }],
  ['미지원(unsupported)도 같다', { timetable: { status: 'unsupported', days: [] }, todayYmd: '20261217', bells: BELLS }, { count: 7, subjects: BLANK7, source: 'bells' }],
  ['오류(error)도 같다', { timetable: { status: 'error', days: [] }, todayYmd: '20261217', bells: BELLS }, { count: 7, subjects: BLANK7, source: 'bells' }],
  ['정보를 아직 못 받았으면 기기 요일로 (목)', { timetable: null, todayYmd: '', bells: BELLS, dow: 4 }, { count: 7, subjects: BLANK7, source: 'bells' }],
  ['토요일(서버 날짜)은 만들지 않는다', { timetable: { status: 'no_key', days: [] }, todayYmd: '20261219', bells: BELLS, dow: 4 }, { count: 0, subjects: [], source: 'none' }],
  ['일요일(기기 요일)은 만들지 않는다', { timetable: null, todayYmd: '', bells: BELLS, dow: 0 }, { count: 0, subjects: [], source: 'none' }],
  ['요일을 모르면 만들지 않는다', { timetable: null, todayYmd: '', bells: BELLS }, { count: 0, subjects: [], source: 'none' }],
  ['종 시간이 없으면 만들지 않는다', { timetable: { status: 'no_key', days: [] }, todayYmd: '20261217', bells: null }, { count: 0, subjects: [], source: 'none' }],
  ['종 시간 모양이 틀리면 만들지 않는다', { timetable: { status: 'no_key', days: [] }, todayYmd: '20261217', bells: { periods: [] } }, { count: 0, subjects: [], source: 'none' }],
  ['오늘이 휴일(모든 교시가 신정)이면 수업 0과 휴일 이름', { timetable: { status: 'ok', days: [{ ymd: '20270101', periods: [1, 2, 3, 4, 5, 6].map((period) => ({ period, subject: '신정' })) }] }, todayYmd: '20270101', bells: BELLS }, { count: 0, subjects: [], holiday: '신정', source: 'timetable' }],
  ['휴일 낱말 없는 하루 행사는 교시마다 그대로', { timetable: { status: 'ok', days: [{ ymd: '20261217', periods: [1, 2].map((period) => ({ period, subject: '현장체험학습' })) }] }, todayYmd: '20261217', bells: BELLS }, { count: 2, subjects: ['현장체험학습', '현장체험학습'], source: 'timetable' }],
];
for (const [name, input, want] of PLAN_TABLE) {
  test(`오늘 교시 정하기: ${name}`, () => assert.deepEqual(todayPlan(input), want));
}

// 시간표 없이 종 시간만 있을 때 지금 카드 (과목 없이 교시 번호만, 진행 막대는 보인다)
const BELL_ONLY_TABLE = [
  ['08:30', ['등교 전', '1교시', '시작까지 30분', 'neutral']],
  ['10:37', ['지금 · 2교시', '2교시', '종료까지 3분 남음', 'accent']],
  ['10:44', ['쉬는 시간', '3교시', '6분 뒤 3교시 시작', 'neutral']],
  ['12:40', ['점심시간', '급식', '50분 뒤 5교시', 'neutral']],
  ['17:20', ['오늘 수업 끝', '수고했어요', '12월 17일 목요일', 'neutral']],
];
for (const [t, [lab, sub, rem, tone]] of BELL_ONLY_TABLE) {
  test(`지금 카드(시간표 없이 종 시간만): ${t}`, () => {
    const plan = todayPlan({ timetable: { status: 'no_key', days: [] }, todayYmd: '20261217', bells: BELLS });
    const state = currentPeriod(BELLS, m(t) + 0.2, plan.count);
    const c = nowCard({ state, count: plan.count, subjects: plan.subjects, todayEvent: '', date: { md: '12월 17일', dow: '목요일' }, fromBells: true });
    assert.deepEqual([c.lab, c.sub, c.rem, c.tone], [lab, sub, rem, tone]);
    assert.equal(c.bar, true);
  });
}

test('오늘 하루 카드(시간표 없이 종 시간만): 지금·다음·지난 교시와 점심 줄과 시간, 과목은 빈 글자', () => {
  const plan = todayPlan({ timetable: { status: 'no_key', days: [] }, todayYmd: '20261217', bells: BELLS });
  const items = periodCards({ count: plan.count, subjects: plan.subjects, bells: BELLS, state: currentPeriod(BELLS, m('10:37') + 0.2, plan.count) });
  assert.deepEqual(items.map((x) => (x.lunch ? `L:${x.cls}` : x.cls)), ['past', 'now', 'next', '', 'L:lunch', '', '', '']);
  assert.ok(items.filter((x) => !x.lunch).every((x) => x.subject === '' && x.start !== ''));
});

// ---------- 휴일 (2026-12-31 현장 사진) ----------
test('지금 카드: 오늘이 휴일이면 교시 대신 휴일 이름 (연결 끊김이 먼저)', () => {
  const date = { md: '1월 1일', dow: '금요일' };
  // [이름, 입력, 기대]
  const table = [
    ['휴일', { state: null, count: 0, subjects: [], todayEvent: '신정', date, holiday: '신정' }, { tone: 'neutral', lab: '오늘은 휴일', sub: '신정', rem: '1월 1일 금요일', frac: 0, bar: false }],
    ['휴일이어도 연결이 끊기면 그것부터', { state: null, count: 0, subjects: [], todayEvent: '', date, holiday: '신정', offline: true }, { tone: 'bad', lab: '연결 확인 중', sub: '연결이 끊겼습니다', rem: '와이파이를 확인해 주세요', frac: 0, bar: false }],
    ['휴일 이름이 빈 글자면 예전대로', { state: null, count: 0, subjects: [], todayEvent: '', date, holiday: '' }, { tone: 'neutral', lab: '오늘', sub: '1월 1일', rem: '금요일', frac: 0, bar: false }],
  ];
  for (const [name, input, want] of table) assert.deepEqual(nowCard(input), want, name);
});

test('교시 카드가 없을 때 안내 글: 휴일이면 이름을 쓴다', () => {
  assert.equal(noClassText('신정'), '오늘은 휴일입니다 · 신정');
  assert.equal(noClassText(''), '오늘은 수업 정보가 없습니다');
  assert.equal(noClassText(undefined), '오늘은 수업 정보가 없습니다');
});
