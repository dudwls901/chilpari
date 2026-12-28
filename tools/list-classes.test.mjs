// server/Classes.js의 listClasses, listStudents를 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 실제로 불러지는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [
  [1, 2, 1, '솔민준', 'Y'],
  [1, 1, 2, '숲서윤', ''],
  [1, 1, 1, '별하율', 'Y'],
  [1, 1, 3, '봄지아', 'N'],
  [2, 1, 1, '꿈도윤', 'Y'],
];

function env(options = {}) {
  const students = fakeSheet('학생', { header: options.header ?? STUDENT_HEADER, data: options.roster ?? ROSTER, stripQuote: true });
  const calls = fakeSheet('호출', { header: CALL_HEADER });
  const sheets = options.noStudents ? [calls] : options.noCalls ? [students] : [students, calls];
  const props = options.props ?? {};
  const t = setup({ sheets, ...options, props });
  t.props = props;
  t.students = students;
  t.run("nowIso_ = () => '2026-03-02T01:00:00.000Z'");
  t.classes = () => plain(t.run(`() => listClasses('${TEST_TEACHER_KEY}')`)());
  t.list = (...args) => plain(t.run(`(a, b) => listStudents('${TEST_TEACHER_KEY}', a, b)`)(...args));
  t.save = (g, c, change) => plain(t.run(`(a, b, ch) => listStudents('${TEST_TEACHER_KEY}', a, b, ch)`)(g, c, change));
  return t;
}

test('listClasses: 학년·반 순으로 학급과 보이는 학생 수만 돌려준다', () => {
  const t = env();
  const res = t.classes();
  assert.deepEqual(res, {
    ok: true,
    classes: [{ grade: 1, class: 1, count: 2 }, { grade: 1, class: 2, count: 1 }, { grade: 2, class: 1, count: 1 }],
    schedule: true, // 예약 호출을 아는 서버 (2026-12-27)
    apiVersion: 1,
  });
});

test('listClasses: 학생이 없으면 빈 목록', () => {
  assert.deepEqual(env({ roster: [] }).classes(), { ok: true, classes: [], schedule: true, apiVersion: 1 });
});

test('listStudents: 그 학급만, 표시여부 N 제외, { number, name }만', () => {
  const t = env();
  const res = t.list(1, 1);
  assert.deepEqual(res, { ok: true, students: [{ number: 1, name: '별하율' }, { number: 2, name: '숲서윤' }], seats: null, seatsVersion: 2, apiVersion: 1 });
  assert.deepEqual(Object.keys(res).sort(), ['apiVersion', 'ok', 'seats', 'seatsVersion', 'students']);
  assert.ok(!JSON.stringify(res).includes('봄지아'), '숨긴 학생은 응답에 없다');
  assert.ok(!JSON.stringify(res).includes('솔민준'), '다른 학급 학생은 응답에 없다');
});

test('listStudents: 글자로 온 학년·반도 받는다', () => {
  assert.deepEqual(env().list('2', '1').students, [{ number: 1, name: '꿈도윤' }]);
});

test('listStudents: 없는 학급은 bad_class', () => {
  const t = env();
  for (const args of [[1, 3], [3, 1], [9, 9]]) assert.deepEqual(t.list(...args), { ok: false, error: 'bad_class' });
});

test('listStudents: 인자가 이상하면 bad_request (시트를 읽기 전에 거른다)', () => {
  const t = env({ noStudents: true });
  for (const args of [[], [1], [0, 1], [1.5, 1], ['a', 1], [null, null], [{}, []]]) {
    assert.deepEqual(t.list(...args), { ok: false, error: 'bad_request' }, JSON.stringify(args));
  }
});

test('not_ready: 학생 시트가 없거나 머리글이 맞지 않으면', () => {
  const none = env({ noStudents: true });
  assert.deepEqual(none.classes(), { ok: false, error: 'not_ready' });
  assert.deepEqual(none.list(1, 1), { ok: false, error: 'not_ready' });
  const bad = env({ header: ['학년', '반', '번호', '성명', '표시여부'] });
  assert.deepEqual(bad.classes(), { ok: false, error: 'not_ready' });
  assert.deepEqual(bad.list(1, 1), { ok: false, error: 'not_ready' });
});

test('호출 시트가 없어도 명단은 읽을 수 있다', () => {
  assert.equal(env({ noCalls: true }).classes().ok, true);
});

test('읽기만 한다(자리표 바꾸기 없이): 시트에 아무것도 쓰지 않고 잠금도 쓰지 않는다', () => {
  const t = env();
  t.classes();
  t.list(1, 1);
  t.list(9, 9);
  assert.equal(t.students.log.values.length, 0);
  assert.equal(t.students.log.cleared.length, 0);
  assert.deepEqual(t.events, []);
});

test('예외가 나면 server_error이고 문구는 내보내지 않는다', () => {
  const t = env();
  t.students.getLastRow = () => { throw new Error('비밀 문구 시트오류'); };
  for (const res of [t.classes(), t.list(1, 1)]) {
    assert.deepEqual(res, { ok: false, error: 'server_error' });
    assert.ok(!JSON.stringify(res).includes('비밀'));
  }
  assert.ok(t.events.some((e) => e.startsWith('error: ') && e.includes('비밀 문구')), '로그에는 남는다');
});

test('공개 함수 목록에 listClasses, listStudents가 있고 도우미는 밑줄로 끝난다', () => {
  const t = env();
  assert.equal(t.run('typeof listClasses'), 'function');
  assert.equal(t.run('typeof listStudents'), 'function');
  assert.equal(t.run('typeof studentRows_'), 'function');
});

// ---------- 자리 반영 (2026-12-27 결정, docs/design-seat-layout.md) ----------
const LAYOUT = { rows: 1, cols: 4, cells: [2, 0, -1, 1] };
const LAYOUT_NAMES = ['숲서윤', '', '', '별하율'];

test('자리표: 저장하면 같은 응답 모양으로 돌려주고 Script Properties 키 하나에 번호와 이름 사본(서버가 붙임)을 둔다', () => {
  const t = env();
  const res = t.save(1, 1, { seats: { ...LAYOUT, names: ['가짜', '가짜', '가짜', '가짜'] } });
  assert.deepEqual(res, {
    ok: true,
    students: [{ number: 1, name: '별하율' }, { number: 2, name: '숲서윤' }],
    seats: { ...LAYOUT, names: LAYOUT_NAMES, savedAt: '2026-03-02T01:00:00.000Z' },
    seatsVersion: 2,
    apiVersion: 1,
  });
  assert.equal(JSON.parse(t.props.SEAT_1_1).v, 2);
  assert.ok(!t.props.SEAT_1_1.includes('가짜'), '화면이 보낸 이름은 쓰지 않는다');
  assert.equal(t.students.log.values.length, 0, '시트에는 쓰지 않는다');
  assert.deepEqual(t.events, ['lock', 'unlock'], '잠금 안에서 쓴다');
  // 다른 교사가 읽으면 같은 자리표가 보인다. 다른 학급에는 없다
  assert.deepEqual(t.list(1, 1).seats, { ...LAYOUT, names: LAYOUT_NAMES, savedAt: '2026-03-02T01:00:00.000Z' });
  assert.equal(t.list(1, 2).seats, null);
});

test('자리표: 1판 값(번호만)도 읽는다', () => {
  const t = env({ props: { SEAT_1_1: JSON.stringify({ v: 1, r: 1, c: 2, s: [2, 1], at: '2026-03-01T01:00:00.000Z' }) } });
  assert.deepEqual(t.list(1, 1).seats, { rows: 1, cols: 2, cells: [2, 1], names: null, savedAt: '2026-03-01T01:00:00.000Z' });
});

test('자리표: 12x12까지 저장한다', () => {
  const t = env();
  const cells = new Array(144).fill(-1);
  cells[0] = 1;
  assert.equal(t.save(1, 1, { seats: { rows: 12, cols: 12, cells } }).seats.rows, 12);
});

test('자리표: 지우기', () => {
  const t = env();
  t.save(1, 1, { seats: LAYOUT });
  assert.equal(t.save(1, 1, { seats: null }).seats, null);
  assert.ok(!('SEAT_1_1' in t.props));
});

test('자리표: 이상한 요청은 쓰지 않고 거부한다 (표)', () => {
  const table = [
    ['seats 없음', { x: 1 }, 'bad_request'],
    ['글자', 'seats', 'bad_request'],
    ['모양 깨짐', { seats: { rows: 2, cols: 2, cells: [1] } }, 'bad_seats'],
    ['13줄', { seats: { rows: 13, cols: 1, cells: new Array(13).fill(0) } }, 'bad_seats'],
    ['이름이 든 칸', { seats: { rows: 1, cols: 1, cells: ['별하율'] } }, 'bad_seats'],
    ['같은 번호 두 자리', { seats: { rows: 1, cols: 2, cells: [1, 1] } }, 'dup_seat'],
  ];
  for (const [name, change, error] of table) {
    const t = env();
    assert.deepEqual(t.save(1, 1, change), { ok: false, error }, name);
    assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('SEAT_')), [], name);
  }
});

test('자리표: 없는 학급에는 저장하지 않는다(bad_class), 잠금을 못 얻으면 busy', () => {
  const t = env();
  assert.deepEqual(t.save(9, 9, { seats: LAYOUT }), { ok: false, error: 'bad_class' });
  assert.ok(!('SEAT_9_9' in t.props));
  const busy = env({ lockTimeout: true });
  assert.deepEqual(busy.save(1, 1, { seats: LAYOUT }), { ok: false, error: 'busy' });
  assert.ok(!('SEAT_1_1' in busy.props));
});

test('자리표: 저장값이 깨졌으면 null로 답한다(목록은 그대로)', () => {
  const t = env({ props: { SEAT_1_1: '{깨짐' } });
  const res = t.list(1, 1);
  assert.equal(res.ok, true);
  assert.equal(res.seats, null);
  assert.equal(res.students.length, 2);
});

test('자리표: 명단에서 빠진 번호도 저장값에는 남는다(화면이 빈 자리로 보인다)', () => {
  const t = env();
  t.save(1, 1, { seats: { rows: 1, cols: 2, cells: [3, 1] } }); // 3번은 숨긴 학생
  assert.deepEqual(t.list(1, 1).seats.cells, [3, 1]);
  assert.deepEqual(t.list(1, 1).seats.names, ['', '별하율'], '숨긴 학생의 이름 사본은 남기지 않는다');
  assert.ok(!JSON.stringify(t.list(1, 1)).includes('봄지아'), '숨긴 학생 이름은 여전히 응답에 없다');
});
