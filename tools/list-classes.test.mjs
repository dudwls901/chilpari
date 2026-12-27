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
  const t = setup({ sheets, ...options });
  t.students = students;
  t.classes = () => plain(t.run(`() => listClasses('${TEST_TEACHER_KEY}')`)());
  t.list = (...args) => plain(t.run(`(a, b) => listStudents('${TEST_TEACHER_KEY}', a, b)`)(...args));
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
  assert.deepEqual(res, { ok: true, students: [{ number: 1, name: '별하율' }, { number: 2, name: '숲서윤' }], apiVersion: 1 });
  assert.deepEqual(Object.keys(res).sort(), ['apiVersion', 'ok', 'students']);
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

test('읽기만 한다: 시트에 아무것도 쓰지 않고 잠금도 쓰지 않는다', () => {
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
