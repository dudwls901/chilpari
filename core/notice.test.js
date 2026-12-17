import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_NOTICES, MAX_TEXT_LEN, MAX_BOARD_NOTICES, MAX_STORED_BYTES, cleanNoticeText, kstYmd, resolveUntil, resolveTarget, validateNewNotice,
  makeNoticeId, isExpired, parseStored, utf8Bytes, serialize, activeNotices, addNotice, removeNotice, selectForBoard, listForTeacher,
  targetLabel, untilLabel, postedLabel, describeNoticeError, NOTICE_ERROR_TEXT, validNoticeRev, nextNoticeRev, noticeRevAction,
} from './notice.js';

const NOW = Date.parse('2026-12-16T03:00:00.000Z'); // 한국 시간 12월 16일 12시
const END_OF_TODAY = '2026-12-16T15:00:00.000Z'; // 한국 시간 12월 17일 0시
const at = (ms) => new Date(NOW + ms).toISOString();
let seq = 0;
const note = (extra = {}) => ({ id: 'n' + String(++seq).padStart(10, '0'), text: '가명 공지', grade: null, class: null, expiresAt: null, createdAt: at(-1000 * seq), ...extra });

test('cleanNoticeText: 표 기반', () => {
  const table = [
    ['앞뒤 공백', '  가명 공지  ', '가명 공지'],
    ['연속 공백·줄바꿈', '가명\n\n 공지\t끝', '가명 공지 끝'],
    ['꺾쇠 제거', '<b>가명</b> 공지', 'b 가명 /b 공지'],
    ['제어문자', '가\u0000명\u0007 공지', '가 명 공지'],
    ['DEL·C1 제어문자', '가\u007f명\u0085 공지', '가 명 공지'],
    ['줄 구분 문자', '가\u2028명', '가 명'],
    ['문자열이 아니면 빈 글', 123, ''],
    ['null', null, ''],
  ];
  for (const [name, input, expected] of table) assert.equal(cleanNoticeText(input), expected, name);
  assert.ok(!/[<>]/.test(cleanNoticeText('<script>x</script>')));
});

test('kstYmd: 한국 시간 날짜', () => {
  assert.equal(kstYmd(Date.parse('2026-12-16T14:59:59.999Z')), '2026-12-16');
  assert.equal(kstYmd(Date.parse('2026-12-16T15:00:00.000Z')), '2026-12-17');
});

test('resolveUntil: 표 기반', () => {
  const table = [
    ['없음 null', null, { ok: true, expiresAt: null }],
    ['없음 빈 글', '', { ok: true, expiresAt: null }],
    ['없음 none', 'none', { ok: true, expiresAt: null }],
    ['undefined', undefined, { ok: true, expiresAt: null }],
    ['오늘까지', 'today', { ok: true, expiresAt: END_OF_TODAY }],
    ['오늘 날짜', '2026-12-16', { ok: true, expiresAt: END_OF_TODAY }],
    ['내일', '2026-12-17', { ok: true, expiresAt: '2026-12-17T15:00:00.000Z' }],
    ['어제는 안 됨', '2026-12-15', { ok: false }],
    ['없는 날짜', '2026-02-30', { ok: false }],
    ['모양이 틀림', '12/20', { ok: false }],
    ['숫자', 5, { ok: false }],
    ['1년(366일) 뒤까지', '2027-12-17', { ok: true, expiresAt: '2027-12-17T15:00:00.000Z' }],
    ['366일을 넘으면 안 됨', '2027-12-18', { ok: false }],
  ];
  for (const [name, input, expected] of table) assert.deepEqual(resolveUntil(input, NOW), expected, name);
});

test('resolveTarget: 표 기반', () => {
  const table = [
    ['학교 공통', [null, null], { ok: true, grade: null, class: null }],
    ['빈 글 둘', ['', ''], { ok: true, grade: null, class: null }],
    ['학급', [2, 3], { ok: true, grade: 2, class: 3 }],
    ['숫자 글자', ['2', ' 3 '], { ok: true, grade: 2, class: 3 }],
    ['학년만', [2, null], { ok: false }],
    ['반만', [null, 3], { ok: false }],
    ['학년 0', [0, 1], { ok: false }],
    ['학년 7', [7, 1], { ok: false }],
    ['반 100', [1, 100], { ok: false }],
    ['소수', [1.5, 1], { ok: false }],
    ['글자', ['가', 1], { ok: false }],
  ];
  for (const [name, [g, c], expected] of table) assert.deepEqual(resolveTarget(g, c), expected, name);
});

test('validateNewNotice: 표 기반', () => {
  const ok = (text, extra = {}) => ({ text, grade: null, class: null, expiresAt: null, ...extra });
  const table = [
    ['기본', { text: '가명 공지' }, { ok: true, value: ok('가명 공지') }],
    ['글자 정리', { text: ' <i>가명</i>\n공지 ' }, { ok: true, value: ok('i 가명 /i 공지') }],
    ['학급+오늘까지', { text: '가명', grade: 1, class: 2, until: 'today' }, { ok: true, value: ok('가명', { grade: 1, class: 2, expiresAt: END_OF_TODAY }) }],
    ['200자 정각', { text: '가'.repeat(MAX_TEXT_LEN) }, { ok: true, value: ok('가'.repeat(MAX_TEXT_LEN)) }],
    ['201자', { text: '가'.repeat(MAX_TEXT_LEN + 1) }, { ok: false, error: 'too_long' }],
    ['이모지는 한 글자', { text: '😀'.repeat(MAX_TEXT_LEN) }, { ok: true, value: ok('😀'.repeat(MAX_TEXT_LEN)) }],
    ['빈 글', { text: '   ' }, { ok: false, error: 'bad_text' }],
    ['꺾쇠만 남으면 글자가 남는다', { text: '<>' }, { ok: false, error: 'bad_text' }],
    ['글자가 아님', { text: 5 }, { ok: false, error: 'bad_text' }],
    ['대상 오류', { text: '가명', grade: 9, class: 1 }, { ok: false, error: 'bad_target' }],
    ['기간 오류', { text: '가명', until: '2020-01-01' }, { ok: false, error: 'bad_until' }],
    ['요청이 객체가 아님', null, { ok: false, error: 'bad_text' }],
    ['문자열 요청', '가명', { ok: false, error: 'bad_text' }],
  ];
  for (const [name, req, expected] of table) assert.deepEqual(validateNewNotice(req, NOW), expected, name);
});

test('makeNoticeId', () => {
  assert.equal(makeNoticeId('A1B2C3D4-0000-4000-8000-000000000001'), 'n0000000001');
  for (const bad of [null, '', 'abc', 'g'.repeat(32)]) assert.throws(() => makeNoticeId(bad), /UUID/);
});

test('isExpired: 만료 시각 정각부터 만료', () => {
  assert.equal(isExpired(note({ expiresAt: null }), NOW), false);
  assert.equal(isExpired(note({ expiresAt: at(1) }), NOW), false);
  assert.equal(isExpired(note({ expiresAt: at(0) }), NOW), true);
  assert.equal(isExpired(note({ expiresAt: at(-1) }), NOW), true);
});

test('parseStored: 깨진 입력은 던지지 않고 버린다', () => {
  const good = note();
  assert.deepEqual(parseStored(JSON.stringify([good])), [good]);
  for (const raw of [null, undefined, '', '{깨짐', '{}', '"x"', 'null', '[1,2]']) assert.deepEqual(parseStored(raw), [], String(raw));
  const bad = [
    { ...good, id: 'x' }, { ...good, text: '' }, { ...good, text: '가'.repeat(201) }, { ...good, grade: 1, class: null },
    { ...good, createdAt: 'x' }, { ...good, expiresAt: 'x' }, { ...good, expiresAt: 5 }, null,
  ];
  assert.deepEqual(parseStored(JSON.stringify([...bad, good])), [good]);
  assert.deepEqual(parseStored(JSON.stringify([good, good])), [good], '같은 id는 하나만');
  const many = Array.from({ length: 15 }, () => note());
  assert.equal(parseStored(JSON.stringify(many)).length, MAX_NOTICES);
  assert.equal(parseStored(JSON.stringify([{ ...good, text: '<b>가명</b>' }]))[0].text, 'b 가명 /b', '저장된 글도 다시 정리한다');
});

test('utf8Bytes·serialize: 크기 제한', () => {
  assert.equal(utf8Bytes('a가😀'), 1 + 3 + 4);
  assert.ok(serialize([note()]) !== null);
  const huge = Array.from({ length: MAX_NOTICES }, () => note({ text: '😀'.repeat(MAX_TEXT_LEN) }));
  assert.equal(serialize(huge), null, '4바이트 글자 200자 10개는 9KB를 넘는다');
  const korean = Array.from({ length: MAX_NOTICES }, () => note({ text: '가'.repeat(MAX_TEXT_LEN) }));
  assert.ok(utf8Bytes(serialize(korean)) <= MAX_STORED_BYTES, '한글 200자 10개는 들어간다');
});

test('activeNotices: 만료 제외, 최신이 앞', () => {
  const a = note({ createdAt: at(-3000) });
  const b = note({ createdAt: at(-1000) });
  const c = note({ createdAt: at(-2000), expiresAt: at(-1) });
  assert.deepEqual(activeNotices([a, b, c], NOW).map((n) => n.id), [b.id, a.id]);
});

test('addNotice: 가득 차면 거부, 만료된 것은 자리를 비운다', () => {
  const value = { text: '가명', grade: null, class: null, expiresAt: null };
  const full = Array.from({ length: MAX_NOTICES }, () => note());
  assert.deepEqual(addNotice(full, value, 'n0000000099', NOW), { ok: false, error: 'full' });
  const withExpired = [...full.slice(1), note({ expiresAt: at(-1) })];
  const r = addNotice(withExpired, value, 'n0000000099', NOW);
  assert.equal(r.ok, true);
  assert.equal(r.list.length, MAX_NOTICES);
  assert.equal(r.added.createdAt, at(0));
  assert.ok(!r.list.some((n) => n.expiresAt !== null && isExpired(n, NOW)));
});

test('removeNotice: 표 기반', () => {
  const a = note();
  const b = note();
  assert.deepEqual(removeNotice([a, b], a.id, NOW).list.map((n) => n.id), [b.id]);
  assert.deepEqual(removeNotice([a, b], 'n0000000099', NOW), { ok: false, error: 'not_found' });
  for (const bad of [null, 5, '', 'x', a.id + '0']) assert.deepEqual(removeNotice([a], bad, NOW), { ok: false, error: 'bad_id' }, String(bad));
  assert.deepEqual(removeNotice([a, note({ expiresAt: at(-5) })], a.id, NOW).list, [], '만료된 것은 함께 정리');
});

test('selectForBoard: 표 기반', () => {
  const school1 = note({ text: '공통1', createdAt: at(-1000) });
  const school2 = note({ text: '공통2', createdAt: at(-2000) });
  const cls12 = note({ text: '1-2', grade: 1, class: 2, createdAt: at(-9000) });
  const cls13 = note({ text: '1-3', grade: 1, class: 3 });
  const expired = note({ text: '만료', expiresAt: at(-1), createdAt: at(-1) });
  const list = [school1, school2, cls12, cls13, expired];
  const table = [
    ['이 학급 먼저, 그다음 공통', [1, 2], ['1-2', '공통1', '공통2']],
    ['다른 학급 공지는 제외', [2, 2], ['공통1', '공통2']],
    ['학급을 모르면 공통만', [null, null], ['공통1', '공통2']],
    ['범위 밖이면 공통만', [9, 99], ['공통1', '공통2']],
    ['글자 학급', ['1', '3'], ['1-3', '공통1', '공통2']],
  ];
  for (const [name, [g, c], expected] of table) assert.deepEqual(selectForBoard(list, NOW, g, c).map((n) => n.text), expected, name);
  const many = Array.from({ length: 6 }, (_, i) => note({ text: 'm' + i, createdAt: at(-i * 1000) }));
  assert.equal(selectForBoard(many, NOW, 1, 1).length, MAX_BOARD_NOTICES);
  assert.deepEqual(Object.keys(selectForBoard([school1], NOW, 1, 1)[0]), ['text', 'date'], '글자와 올린 날짜만 준다');
  assert.deepEqual(selectForBoard([], NOW, 1, 1), []);
});

test('listForTeacher·라벨', () => {
  const a = note({ grade: 3, class: 4, expiresAt: END_OF_TODAY });
  const b = note();
  const list = listForTeacher([a, b], NOW);
  assert.deepEqual(Object.keys(list[0]).sort(), ['class', 'createdAt', 'expiresAt', 'grade', 'id', 'text']);
  assert.equal(targetLabel(a), '3학년 4반');
  assert.equal(targetLabel(b), '학교 공통');
  assert.equal(untilLabel(a), '2026-12-16까지');
  assert.equal(untilLabel(b), '직접 지울 때까지');
  // 구글 서버를 거치면 null 값 필드가 빠져서 온다(실제 오류: Invalid time value)
  assert.equal(untilLabel({ id: 'n1', text: 'x' }), '직접 지울 때까지');
  assert.equal(untilLabel({ expiresAt: undefined }), '직접 지울 때까지');
  assert.equal(untilLabel({ expiresAt: 'not a date' }), '직접 지울 때까지');
  assert.equal(targetLabel({ id: 'n1', text: 'x' }), '학교 공통');
});

test('describeNoticeError: 모든 오류 코드에 문구가 있고 모르는 코드는 서버 오류', () => {
  for (const k of Object.keys(NOTICE_ERROR_TEXT)) assert.ok(describeNoticeError(k).length > 0);
  assert.equal(describeNoticeError('zzz'), NOTICE_ERROR_TEXT.server_error);
  assert.equal(describeNoticeError('constructor'), NOTICE_ERROR_TEXT.server_error);
});

// ---- 공지 번호 (이슈 #139) ----

test('validNoticeRev: 영숫자 1~32자만 (표 기반)', () => {
  const table = [
    ['짧은 값', 'a', true], ['시각 36진수', 'mj8k3z1q', true], ['대문자·숫자', 'AZaz09', true], ['32자 정각', 'a'.repeat(32), true],
    ['33자', 'a'.repeat(33), false], ['빈 글', '', false], ['공백', 'a b', false], ['하이픈', 'a-b', false], ['한글', '가나', false], ['따옴표', "a'b", false],
    ['꺾쇠', '<b>', false], ['줄바꿈', 'a\n', false], ['숫자 형', 12, false], ['null', null, false], ['undefined', undefined, false], ['객체', {}, false], ['배열', ['a'], false],
  ];
  for (const [name, v, want] of table) assert.equal(validNoticeRev(v), want, name);
});

test('nextNoticeRev: 언제나 앞 번호와 달라지고 올라간다 (표 기반)', () => {
  const t = 1796893200000;
  const first = nextNoticeRev(null, t);
  assert.equal(first, t.toString(36));
  assert.ok(validNoticeRev(first));
  assert.notEqual(nextNoticeRev(first, t + 5000), first);
  assert.equal(parseInt(nextNoticeRev(first, t), 36), t + 1, '같은 ms에 또 바뀌면 1 큰 값');
  assert.equal(parseInt(nextNoticeRev(first, t - 99999), 36), t + 1, '시계가 거꾸로 가도 앞 번호보다 크다');
  for (const bad of [undefined, '', '가', 'A!', 'z'.repeat(40), 5, {}]) assert.equal(nextNoticeRev(bad, t), first, `앞 번호가 이상하면 시각만: ${String(bad).slice(0, 8)}`);
  for (const now of [undefined, NaN, Infinity, -5, '7']) assert.ok(validNoticeRev(nextNoticeRev(first, now)), '시각이 이상해도 던지지 않고 번호를 준다');
  assert.notEqual(nextNoticeRev(first, NaN), first);
  assert.ok(validNoticeRev(nextNoticeRev('ZZ', t)), '36진수가 아닌 대문자 번호는 시각만');
});

test('noticeRevAction: 처음 받은 값과 달라진 값만 새로 받는다 (표 기반)', () => {
  const table = [
    ['처음 받음', null, 'a1', { rev: 'a1', refresh: true }],
    ['같음', 'a1', 'a1', { rev: 'a1', refresh: false }],
    ['달라짐', 'a1', 'b2', { rev: 'b2', refresh: true }],
    ['필드 없음', 'a1', undefined, { rev: 'a1', refresh: false }],
    ['처음부터 없음', null, undefined, { rev: null, refresh: false }],
    ['이상한 값은 무시', 'a1', 'a b', { rev: 'a1', refresh: false }],
    ['너무 긴 값은 무시', 'a1', 'x'.repeat(33), { rev: 'a1', refresh: false }],
    ['숫자 형은 무시', 'a1', 5, { rev: 'a1', refresh: false }],
    ['null 값은 무시', null, null, { rev: null, refresh: false }],
    ['앞 값이 undefined', undefined, 'a1', { rev: 'a1', refresh: true }],
    ['앞 값이 undefined, 새 값 없음', undefined, undefined, { rev: null, refresh: false }],
  ];
  for (const [name, prev, value, want] of table) assert.deepEqual(noticeRevAction(prev, value), want, name);
});

test('postedLabel: 올린 날짜 M/D (한국 시간) 표 기반', () => {
  const table = [
    ['한국 시간 같은 날', '2026-12-16T03:00:00.000Z', '12/16'],
    ['UTC로는 전날이지만 한국은 다음 날', '2026-12-16T15:30:00.000Z', '12/17'],
    ['한 자리 월·일', '2027-01-05T00:00:00.000Z', '1/5'],
    ['날짜 아님', 'abc', ''],
    ['없음', undefined, ''],
    ['null', null, ''],
  ];
  for (const [name, input, expected] of table) assert.equal(postedLabel(input), expected, name);
});

test('selectForBoard: 올린 날짜를 함께 준다', () => {
  const a = note({ text: '공통', createdAt: '2026-12-15T23:00:00.000Z' });
  assert.deepEqual(selectForBoard([a], NOW, 1, 1), [{ text: '공통', date: '12/16' }]);
});
