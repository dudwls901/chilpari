import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import { validateCallRequest, CALL_TYPE } from './call.js';

// 가명 명단: 1학년 1반 (1번 가명01, 2번 가명02), 1학년 2반, 3학년 5반(학생 없음)
const CLASSES = new Set(['1-1', '1-2', '3-5']);
const STUDENTS = { '1-1': { 1: '가명01', 2: '가명02' } };
const ctx = (extra = {}) => ({
  hasClass: (g, c) => CLASSES.has(`${g}-${c}`),
  findStudent: (g, c, n) => (STUDENTS[`${g}-${c}`]?.[n] ? { name: STUDENTS[`${g}-${c}`][n] } : null),
  ...extra,
});

const OK = { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' };
const run = (patch, c = ctx(), config = CONFIG) => validateCallRequest({ ...OK, ...patch }, c, config);

test('올바른 개별 호출은 통과하고 이름은 서버(학생 탭)에서 채운다', () => {
  const r = run({ message: '준비물 챙겨서', place: '과학실' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, name: '가명01',
    message: '준비물 챙겨서', place: '과학실', clientId: '',
  });
});

test('클라이언트가 보낸 이름은 무시한다', () => {
  const r = run({ name: '다른이름', number: 2 });
  assert.equal(r.value.name, '가명02');
});

test('반 전체 호출은 번호와 이름을 비우고, 번호가 와도 학생 검사를 하지 않는다', () => {
  const r = run({ type: 'CLASS', number: 999, name: '아무개' });
  assert.equal(r.ok, true);
  assert.equal(r.value.number, null);
  assert.equal(r.value.name, '');
});

test('반 전체 호출은 학생이 없는 학급에도 보낼 수 있다', () => {
  assert.equal(run({ type: 'CLASS', grade: 3, class: 5 }).ok, true);
});

// 오류 코드별. [이름, 요청 바꿈, 기대 오류]
const ERRORS = [
  ['보낸사람이 없음', { sender: '' }, 'bad_sender'],
  ['보낸사람이 공백뿐', { sender: '   ' }, 'bad_sender'],
  ['보낸사람이 문자열이 아님', { sender: 123 }, 'bad_sender'],
  ['보낸사람 21자', { sender: '가'.repeat(21) }, 'bad_sender'],
  ['학년이 숫자가 아님', { grade: 'a' }, 'bad_class'],
  ['반이 소수', { class: 1.5 }, 'bad_class'],
  ['학급이 학생 탭에 없음', { grade: 2, class: 9 }, 'bad_class'],
  ['학년이 음수 문자열', { grade: '-1' }, 'bad_class'],
  ['유형이 없음', { type: undefined }, 'bad_type'],
  ['알 수 없는 유형', { type: 'ALL' }, 'bad_type'],
  ['소문자 유형', { type: 'student' }, 'bad_type'],
  ['개별 호출인데 번호가 없음', { number: undefined }, 'bad_student'],
  ['개별 호출인데 번호가 숫자가 아님', { number: 'x' }, 'bad_student'],
  ['명단에 없는 번호', { number: 30 }, 'bad_student'],
  ['학생이 없는 학급에 개별 호출', { grade: 3, class: 5, number: 1 }, 'bad_student'],
  ['메시지 41자', { message: '가'.repeat(41) }, 'too_long'],
  ['장소 21자', { place: '가'.repeat(21) }, 'too_long'],
];
for (const [name, patch, error] of ERRORS) {
  test(`오류 코드: ${name} → ${error}`, () => {
    assert.deepEqual(run(patch), { ok: false, error });
  });
}

test('요청이 객체가 아니면 첫 검사(bad_sender)에서 막힌다', () => {
  for (const bad of [null, undefined, 'x', 42]) {
    assert.deepEqual(validateCallRequest(bad, ctx(), CONFIG), { ok: false, error: 'bad_sender' });
  }
});

test('여러 문제가 있으면 순서상 먼저인 오류 하나만 돌려준다', () => {
  assert.equal(run({ sender: '', grade: 'x', type: 'ALL', message: '가'.repeat(99) }).error, 'bad_sender');
  assert.equal(run({ grade: 'x', type: 'ALL', message: '가'.repeat(99) }).error, 'bad_class');
  assert.equal(run({ type: 'ALL', message: '가'.repeat(99) }).error, 'bad_type');
  assert.equal(run({ number: 30, message: '가'.repeat(99) }).error, 'bad_student');
});

// 길이 경계
test('경계값: 보낸사람 20자, 메시지 40자, 장소 20자는 통과', () => {
  assert.equal(run({ sender: '가'.repeat(20), message: '나'.repeat(40), place: '다'.repeat(20) }).ok, true);
});

test('글자 수는 짝 문자(이모지)를 한 글자로 센다', () => {
  assert.equal(run({ message: '😀'.repeat(40) }).ok, true);
  assert.equal(run({ message: '😀'.repeat(41) }).error, 'too_long');
});

test('설정의 상한을 따른다', () => {
  const config = { ...CONFIG, MESSAGE_MAX_LEN: 5, PLACE_MAX_LEN: 3 };
  assert.equal(run({ message: '가나다라마' }, ctx(), config).ok, true);
  assert.equal(run({ message: '가나다라마바' }, ctx(), config).error, 'too_long');
  assert.equal(run({ place: '가나다라' }, ctx(), config).error, 'too_long');
});

// 정리
test('앞뒤 공백을 지우고 안의 연속 공백은 하나로 한다', () => {
  const r = run({ sender: '  가명  교사 ', message: ' 빨리   오세요 ', place: '  과학실  ' });
  assert.equal(r.value.sender, '가명 교사');
  assert.equal(r.value.message, '빨리 오세요');
  assert.equal(r.value.place, '과학실');
});

test('길이는 공백 정리 뒤의 글자 수로 센다', () => {
  assert.equal(run({ place: ' ' + '가'.repeat(20) + ' ' }).ok, true);
});

test('메시지와 장소는 비워도 된다 (문자열이 아니면 빈 값)', () => {
  const r = run({ message: undefined, place: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.value.message, '');
  assert.equal(r.value.place, '');
});

test('학년·반·번호는 숫자 문자열도 받는다 (HTML 입력값)', () => {
  const r = run({ grade: '1', class: ' 1 ', number: '2' });
  assert.equal(r.ok, true);
  assert.equal(r.value.grade, 1);
  assert.equal(r.value.number, 2);
});

test('clientId는 문자열만 받고 64자로 자른다', () => {
  assert.equal(run({ clientId: 'x'.repeat(100) }).value.clientId.length, 64);
  assert.equal(run({ clientId: 5 }).value.clientId, '');
});

test('유형 상수', () => {
  assert.deepEqual({ ...CALL_TYPE }, { STUDENT: 'STUDENT', CLASS: 'CLASS' });
});

// 분당 한도
test('한도가 null이면 최근 호출이 아무리 많아도 검사하지 않는다', () => {
  assert.equal(run({}, ctx({ recentCallCount: 100000 }), { ...CONFIG, RATE_LIMIT_PER_MIN: null }).ok, true);
});

test('한도를 정하면 그 수에 닿았을 때부터 거부한다', () => {
  const config = { ...CONFIG, RATE_LIMIT_PER_MIN: 10 };
  assert.equal(run({}, ctx({ recentCallCount: 9 }), config).ok, true);
  assert.deepEqual(run({}, ctx({ recentCallCount: 10 }), config), { ok: false, error: 'rate_limited' });
});

test('한도 검사는 마지막이다 (앞의 오류가 먼저)', () => {
  const config = { ...CONFIG, RATE_LIMIT_PER_MIN: 1 };
  assert.equal(run({ message: '가'.repeat(99) }, ctx({ recentCallCount: 50 }), config).error, 'too_long');
});

test('기본 한도는 분당 30: 29건까지는 보내고 30건째부터 거부한다', () => {
  assert.equal(CONFIG.RATE_LIMIT_PER_MIN, 30);
  assert.equal(run({}, ctx({ recentCallCount: 29 })).ok, true);
  assert.deepEqual(run({}, ctx({ recentCallCount: 30 })), { ok: false, error: 'rate_limited' });
});
