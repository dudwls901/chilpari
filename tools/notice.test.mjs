// server/Notice.js(listNotices, saveNotices, boardInfo의 공지, 정리)를 가짜 Apps Script 환경으로 시험한다 (이슈 #139).
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const NOW = '2026-12-16T03:00:00.000Z'; // 한국 시간 12월 16일 12시
const END_OF_TODAY = '2026-12-16T15:00:00.000Z';

function open(opts = {}) {
  const t = setup({ ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
  t.clock = { now: NOW };
  t.sandbox.__clock = t.clock;
  t.run('nowIso_ = () => __clock.now');
  t.list = () => plain(t.run(`listNotices('${TEST_TEACHER_KEY}')`));
  t.save = (req) => plain(t.run(`(r) => saveNotices('${TEST_TEACHER_KEY}', r)`)(req));
  t.info = (grade, klass) => plain(t.run('(...a) => boardInfo(...a)')(TOKEN, grade, klass));
  t.stored = () => (t.props.NOTICES === undefined ? null : JSON.parse(t.props.NOTICES));
  return t;
}
const add = (t, text, extra = {}) => t.save({ action: 'add', text, ...extra });

test('처음에는 공지가 없다', () => {
  assert.deepEqual(open().list(), { ok: true, notices: [], links: [], exams: [], examNote: null, apiVersion: 1 });
});

test('공지를 더하면 Script Properties(NOTICES와 공지 번호 NOTICE_REV)에만 저장되고 시트·외부 요청은 쓰지 않는다', () => {
  const t = open();
  const r = add(t, '가명 공지입니다');
  assert.equal(r.ok, true);
  assert.equal(r.notices.length, 1);
  assert.match(r.notices[0].id, /^n[0-9a-f]{10}$/);
  assert.deepEqual({ ...r.notices[0], id: 'x' }, { id: 'x', text: '가명 공지입니다', grade: null, class: null, expiresAt: null, createdAt: NOW });
  assert.deepEqual(Object.keys(t.props).sort(), ['BOARD_TOKEN_HASH', 'NOTICES', 'NOTICE_REV', 'TEACHER_KEY']);
  assert.deepEqual(t.fetched, []);
  assert.deepEqual(t.list, t.list);
  assert.deepEqual(open().list().notices, []);
});

test('쓰기는 잠금 안에서 하고 잠금을 푼다', () => {
  const t = open();
  add(t, '가명 공지');
  assert.deepEqual(t.events.filter((e) => e === 'lock' || e === 'unlock'), ['lock', 'unlock']);
});

test('대상과 기간: 학급 + 오늘까지', () => {
  const t = open();
  const r = add(t, '가명 학급 공지', { grade: 2, class: 3, until: 'today' });
  assert.equal(r.notices[0].grade, 2);
  assert.equal(r.notices[0].class, 3);
  assert.equal(r.notices[0].expiresAt, END_OF_TODAY);
});

test('글자 정리: 꺾쇠·제어문자 제거, 길이 제한(200자 정각은 통과)', () => {
  const t = open();
  assert.equal(add(t, ' <b>가명</b>\u0000 공지 ').notices[0].text, 'b 가명 /b 공지');
  assert.equal(add(t, '가'.repeat(200)).ok, true);
  assert.deepEqual(add(t, '가'.repeat(201)), { ok: false, error: 'too_long' });
});

test('잘못된 요청은 아무것도 저장하지 않는다 (표 기반)', () => {
  const table = [
    ['요청 없음', undefined, 'bad_action'],
    ['글자 요청', '가명', 'bad_action'],
    ['action 없음', { text: '가명' }, 'bad_action'],
    ['모르는 action', { action: 'drop', text: '가명' }, 'bad_action'],
    ['빈 글', { action: 'add', text: '  ' }, 'bad_text'],
    ['글자가 아님', { action: 'add', text: 5 }, 'bad_text'],
    ['대상 하나만', { action: 'add', text: '가명', grade: 1 }, 'bad_target'],
    ['대상 범위 밖', { action: 'add', text: '가명', grade: 7, class: 1 }, 'bad_target'],
    ['지난 날짜', { action: 'add', text: '가명', until: '2026-12-15' }, 'bad_until'],
    ['날짜 모양', { action: 'add', text: '가명', until: 'soon' }, 'bad_until'],
    ['id 모양', { action: 'remove', id: 'x' }, 'bad_id'],
    ['없는 id', { action: 'remove', id: 'n0000000000' }, 'not_found'],
  ];
  for (const [name, req, error] of table) {
    const t = open();
    assert.deepEqual(t.save(req), { ok: false, error }, name);
    assert.equal(t.props.NOTICES, undefined, name);
  }
});

test('10개까지: 11번째는 full, 지우면 다시 더할 수 있다', () => {
  const t = open();
  let last;
  for (let i = 0; i < 10; i++) last = add(t, '가명 공지 ' + i);
  assert.equal(last.notices.length, 10);
  assert.deepEqual(add(t, '열한 번째'), { ok: false, error: 'full' });
  assert.equal(t.stored().length, 10);
  assert.equal(t.save({ action: 'remove', id: last.notices[0].id }).notices.length, 9);
  assert.equal(add(t, '다시').ok, true);
});

test('저장 크기(9KB)를 넘으면 too_big이고 저장하지 않는다', () => {
  const t = open();
  for (let i = 0; i < 9; i++) assert.equal(add(t, '😀'.repeat(200)).ok, true, String(i)); // 앞의 9개는 들어간다
  const before = t.props.NOTICES;
  assert.deepEqual(add(t, '😀'.repeat(200)), { ok: false, error: 'too_big' });
  assert.equal(t.props.NOTICES, before);
});

test('지우기: 해당 공지만 지운다', () => {
  const t = open();
  add(t, '하나');
  const two = add(t, '둘');
  const id = two.notices.find((n) => n.text === '하나').id;
  const r = t.save({ action: 'remove', id });
  assert.deepEqual(r.notices.map((n) => n.text), ['둘']);
  assert.deepEqual(t.stored().map((n) => n.text), ['둘']);
});

test('만료된 공지는 목록에 없고 새 공지를 더할 때 정리된다', () => {
  const t = open();
  add(t, '오늘까지', { until: 'today' });
  add(t, '계속');
  t.clock.now = '2026-12-17T00:00:00.000Z'; // 한국 시간 12월 17일 9시
  assert.deepEqual(t.list().notices.map((n) => n.text), ['계속']);
  assert.equal(t.stored().length, 2, '조회는 쓰지 않는다');
  add(t, '새것');
  assert.deepEqual(t.stored().map((n) => n.text).sort(), ['계속', '새것']);
});

test('만료 시각 정각에 사라진다', () => {
  const t = open();
  add(t, '오늘까지', { until: 'today' });
  t.clock.now = '2026-12-16T14:59:59.999Z';
  assert.equal(t.list().notices.length, 1);
  t.clock.now = END_OF_TODAY;
  assert.equal(t.list().notices.length, 0);
});

test('잠금을 못 얻으면 busy이고 저장하지 않는다', () => {
  const t = open({ lockTimeout: true });
  assert.deepEqual(add(t, '가명'), { ok: false, error: 'busy' });
  assert.equal(t.props.NOTICES, undefined);
});

test('저장값이 깨져 있어도 던지지 않는다 (빈 목록으로 본다)', () => {
  const t = open({ props: { NOTICES: '{깨짐' } });
  assert.deepEqual(t.list(), { ok: true, notices: [], links: [], exams: [], examNote: null, apiVersion: 1 });
  assert.equal(add(t, '가명').ok, true);
});

test('속성을 쓸 수 없는 오류는 server_error이고 예외 문구를 내보내지 않는다', () => {
  const t = open();
  t.sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => { throw new Error('비밀 문구 xyz'); } }) };
  const r = add(t, '가명');
  assert.deepEqual(r, { ok: false, error: 'server_error' });
  assert.ok(!JSON.stringify(t.events).includes('xyz'), '로그에도 예외 문구가 없다');
  assert.deepEqual(t.events.filter((e) => e === 'lock' || e === 'unlock'), ['lock', 'unlock']);
});

// ---- boardInfo ----
test('boardInfo: 공지가 없으면 notices 필드가 없다 (NEIS 설정이 없을 때도 같다)', () => {
  assert.deepEqual(open().info(1, 1), { ok: true, configured: false, apiVersion: 1 });
});

test('boardInfo: NEIS 설정이 없어도 이 학급 + 학교 공통 공지를 글자만 준다 (최대 3개, 만료 제외)', () => {
  const t = open();
  const later = (text, extra) => { t.clock.now = new Date(Date.parse(t.clock.now) + 1000).toISOString(); add(t, text, extra); }; // 만든 시각이 서로 다르게
  later('공통1');
  later('1학년 2반', { grade: 1, class: 2 });
  later('2학년 1반', { grade: 2, class: 1 });
  later('공통2');
  later('공통3');
  later('지난것', { until: 'today' });
  t.clock.now = '2026-12-17T00:00:00.000Z';
  const r = t.info(1, 2);
  assert.deepEqual(r, { ok: true, configured: false, notices: [{ text: '1학년 2반', date: '12/16' }, { text: '공통3', date: '12/16' }, { text: '공통2', date: '12/16' }], apiVersion: 1 });
});

test('boardInfo: 학급을 모르면(범위 밖) 학교 공통만', () => {
  const t = open();
  add(t, '학급', { grade: 1, class: 1 });
  add(t, '공통');
  assert.deepEqual(t.info(undefined, undefined).notices, [{ text: '공통', date: '12/16' }]);
  assert.deepEqual(t.info(99, 99).notices, [{ text: '공통', date: '12/16' }]);
});

test('boardInfo: 토큰이 틀리면 공지도 주지 않는다', () => {
  const t = open();
  add(t, '가명');
  assert.deepEqual(plain(t.run('(...a) => boardInfo(...a)')('b'.repeat(64), 1, 1)), { ok: false, error: 'bad_token' });
});

test('boardInfo: 공지 읽기가 실패해도 boardInfo는 공지만 빼고 정상이다', () => {
  const t = open();
  add(t, '가명');
  t.run('notice_.selectForBoard = () => { throw new Error("x"); }');
  assert.deepEqual(t.info(1, 1), { ok: true, configured: false, apiVersion: 1 });
});

test('boardInfo: NEIS가 설정돼 있으면 info 옆에 notices가 온다', () => {
  const t = open({ props: { NEIS_API_KEY: 'k'.repeat(20), NEIS_OFFICE_CODE: 'X99', NEIS_SCHOOL_CODE: '7654321', NEIS_SCHOOL_KIND: '기타' } });
  add(t, '가명 공지');
  const r = t.info(1, 1);
  assert.equal(r.configured, true);
  assert.deepEqual(r.notices, [{ text: '가명 공지', date: '12/16' }]);
  assert.ok(!('notices' in r.info));
});

// ---- 정리 ----
test('정리 작업: 만료된 공지를 지우고 나머지는 그대로 둔다', () => {
  const t = open();
  add(t, '오늘까지', { until: 'today' });
  add(t, '계속');
  t.clock.now = '2026-12-17T00:00:00.000Z';
  assert.deepEqual(plain(t.run('purgeNotices_()')), { ok: true, removed: 1 });
  assert.deepEqual(t.stored().map((n) => n.text), ['계속']);
});

test('정리 작업: 지울 것이 없으면 쓰지 않는다 (속성 값이 그대로)', () => {
  const t = open();
  assert.deepEqual(plain(t.run('purgeNotices_()')), { ok: true, removed: 0 });
  assert.equal(t.props.NOTICES, undefined);
  add(t, '계속');
  const before = t.props.NOTICES;
  t.run('purgeNotices_()');
  assert.equal(t.props.NOTICES, before);
});

test('정리 트리거 진입점 cleanupCalls는 호출 시트가 없어도 공지를 지운다', () => {
  const t = open();
  add(t, '오늘까지', { until: 'today' });
  t.clock.now = '2026-12-17T00:00:00.000Z';
  t.run('cleanupCalls()');
  assert.equal(t.stored().length, 0);
});

test('공지 함수는 시트를 건드리지 않는다', () => {
  const t = open();
  add(t, '가명');
  t.list();
  t.info(1, 1);
  assert.deepEqual(t.events.filter((e) => e === 'flush'), []);
});

// ---- 공지 번호 (이슈 #139): 공지가 바뀔 때마다 번호가 바뀌고, 폴링은 번호만 본다 ----
const REV_TOKEN = TOKEN;
const rev = (t) => t.props.NOTICE_REV ?? null;
const cached = (t) => t.cache.NOTICE_REV ?? null;
const POLL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];

test('공지 번호: 공지를 더하면 Properties와 캐시에 같은 번호가 생기고, 공지 글자는 번호에 없다', () => {
  const t = open();
  assert.equal(rev(t), null);
  add(t, '가명 공지 글자');
  assert.match(rev(t), /^[0-9a-z]{1,32}$/);
  assert.equal(cached(t), rev(t));
  assert.ok(!rev(t).includes('공지'));
});

test('공지 번호: 더하기·지우기·정리마다 달라진다. 실패한 요청과 바뀐 것이 없는 정리는 그대로다', () => {
  const t = open();
  const seen = [];
  const mark = () => { seen.push(rev(t)); };
  add(t, '가명 하나', { until: 'today' }); mark();
  const id = add(t, '가명 둘').notices.find((n) => n.text === '가명 둘').id; mark();
  t.save({ action: 'remove', id }); mark();
  t.clock.now = '2026-12-17T00:00:00.000Z';
  assert.deepEqual(plain(t.run('purgeNotices_()')), { ok: true, removed: 1 });
  mark();
  assert.equal(new Set(seen).size, 4, '네 번 모두 다른 번호');
  const before = rev(t);
  t.save({ action: 'add', text: '' });
  t.save({ action: 'remove', id: 'n0000000000' });
  t.save({ action: 'drop' });
  t.run('purgeNotices_()');
  assert.equal(rev(t), before, '실패·무변화는 번호를 바꾸지 않는다');
  assert.equal(cached(t), before);
});

test('공지 번호: 같은 시각에 연달아 바꿔도 번호가 같지 않다', () => {
  const t = open();
  add(t, '가명 하나');
  const a = rev(t);
  add(t, '가명 둘');
  const b = rev(t);
  add(t, '가명 셋');
  assert.equal(new Set([a, b, rev(t)]).size, 3);
});

test('공지 번호: 만료된 공지가 정리 작업으로 지워지면 번호가 바뀐다 (cleanupCalls 진입점)', () => {
  const t = open();
  add(t, '오늘까지', { until: 'today' });
  const before = rev(t);
  t.clock.now = '2026-12-17T00:00:00.000Z';
  t.run('cleanupCalls()');
  assert.notEqual(rev(t), before);
  assert.equal(cached(t), rev(t));
});

test('공지 번호: 캐시에 못 써도 공지 저장은 성공하고 Properties에 번호가 있다', () => {
  const t = open({ cacheFails: true });
  const r = add(t, '가명 공지');
  assert.equal(r.ok, true);
  assert.equal(t.stored().length, 1);
  assert.match(rev(t), /^[0-9a-z]+$/);
});

test('공지 번호: Properties에 번호를 못 써도(번호만 실패) 공지 저장 응답은 그대로 성공이다', () => {
  const t = open();
  t.run(`(() => { const real = PropertiesService.getScriptProperties; PropertiesService.getScriptProperties = () => { const p = real(); return { ...p, setProperty: (k, v) => { if (k === 'NOTICE_REV') throw new Error('번호 쓰기 실패 (시험용)'); p.setProperty(k, v); } }; }; })()`);
  const r = add(t, '가명 공지');
  assert.equal(r.ok, true);
  assert.equal(t.stored().length, 1);
  assert.equal(rev(t), null);
});

// ---- boardPoll의 noticeRev ----
function pollEnv(opts = {}) {
  const t = open({ sheets: [fakeSheet('학생', { header: ['학년', '반', '번호', '이름', '표시여부'], data: [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '솔민준', 'Y']] }), fakeSheet('호출', { header: POLL_HEADER, data: [], stripQuote: true })], ...opts });
  t.poll = (cursor = 0, grade = 1, klass = 1) => plain(t.run('(a, b, c, d) => boardPoll(a, b, c, d)')(REV_TOKEN, grade, klass, cursor));
  t.send = (req) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', type: 'STUDENT', message: '', place: '', ...req }));
  return t;
}

test('boardPoll: 공지가 한 번도 없었으면 noticeRev 필드가 없다 (읽기 쉬운 응답 그대로)', () => {
  const t = pollEnv();
  const r = t.poll();
  assert.equal(r.ok, true);
  assert.equal('noticeRev' in r, false);
  assert.deepEqual(Object.keys(r).sort(), ['apiVersion', 'calls', 'cursor', 'lastSeq', 'ok', 'serverTime']);
  t.send({ grade: 1, class: 1, number: 1 });
  assert.equal('noticeRev' in t.poll(0), false, '호출이 있는 읽기 경로도 같다');
});

test('boardPoll: 공지를 저장하면 바로 다음 폴링의 noticeRev가 바뀐다 (더하기·지우기·정리, 빈 폴링·호출 폴링 모두)', () => {
  const t = pollEnv();
  const seen = [];
  const note = () => { const r = t.poll(0); assert.match(r.noticeRev, /^[0-9a-z]{1,32}$/); seen.push(r.noticeRev); return r; };
  add(t, '가명 하나', { until: 'today' }); note();
  const id = add(t, '가명 둘').notices.find((n) => n.text === '가명 둘').id; note();
  t.save({ action: 'remove', id }); note();
  t.clock.now = '2026-12-17T00:00:00.000Z';
  t.run('purgeNotices_()'); note();
  assert.equal(new Set(seen).size, 4);
  // 빈 폴링(읽기 생략 경로)에서도 같다
  t.send({ grade: 1, class: 1, number: 1 });
  const caught = t.poll(0);
  const empty = t.poll(caught.cursor);
  assert.deepEqual(empty.calls, []);
  assert.equal(empty.noticeRev, rev(t));
  assert.equal(caught.noticeRev, rev(t));
});

test('boardPoll: 폴링은 공지 번호를 캐시에서 읽는다 (캐시에 있으면 NOTICE_REV를 Properties에서 읽지 않는다)', () => {
  const t = pollEnv();
  add(t, '가명 공지');
  t.sandbox.__reads = [];
  t.run(`(() => { const real = PropertiesService.getScriptProperties; PropertiesService.getScriptProperties = () => { const p = real(); return { ...p, getProperty: (k) => { __reads.push(k); return p.getProperty(k); } }; }; })()`);
  t.poll(0); t.poll(0); t.poll(0);
  assert.equal(t.sandbox.__reads.filter((k) => k === 'NOTICE_REV').length, 0);
  delete t.cache.NOTICE_REV;
  t.poll(0); t.poll(0);
  assert.equal(t.sandbox.__reads.filter((k) => k === 'NOTICE_REV').length, 1, '캐시가 비면 한 번만 읽고 채운다');
});

test('boardPoll: 캐시에서 번호가 사라지면 Properties를 한 번 읽어 다시 채운다 (짧은 만료)', () => {
  const t = pollEnv();
  add(t, '가명 공지');
  const want = rev(t);
  delete t.cache.NOTICE_REV;
  assert.equal(t.poll(0).noticeRev, want);
  assert.equal(cached(t), want);
});

test('boardPoll: 번호가 한 번도 없으면 캐시에 없음 표시만 두고 응답에는 싣지 않는다 (매 폴링마다 Properties를 읽지 않는다)', () => {
  const t = pollEnv();
  t.poll(0);
  assert.equal(cached(t), '-');
  assert.equal('noticeRev' in t.poll(0), false);
});

// 값이 이상할 때: 응답의 나머지 필드는 번호가 없는 폴링과 정확히 같아야 한다
const rest = (r) => { const { noticeRev, ...others } = r; return others; };
for (const [name, cacheValue, propValue] of [
  ['캐시 값이 너무 김', 'x'.repeat(33), null],
  ['캐시 값에 이상한 글자', "a'b<", null],
  ['캐시 값이 빈 글', '', null],
  ['캐시에 없고 Properties 값이 이상함', undefined, 'a b'],
  ['캐시에 없고 Properties 값이 너무 김', undefined, 'y'.repeat(40)],
]) {
  test(`boardPoll: 번호 값이 이상해도(${name}) noticeRev만 빠지고 호출 응답은 그대로다`, () => {
    const base = pollEnv();
    base.send({ grade: 1, class: 1, number: 1 });
    base.send({ grade: 1, class: 2, number: 1 });
    const want = base.poll(0);
    const t = pollEnv();
    t.send({ grade: 1, class: 1, number: 1 });
    t.send({ grade: 1, class: 2, number: 1 });
    if (cacheValue !== undefined) t.cache.NOTICE_REV = cacheValue;
    if (propValue !== null) t.props.NOTICE_REV = propValue;
    const got = t.poll(0);
    assert.equal('noticeRev' in got, false);
    assert.deepEqual(got, want);
  });
}

test('boardPoll: 캐시가 통째로 실패해도 호출 응답은 번호가 없을 때와 같다 (번호 필드만 없다)', () => {
  const base = pollEnv();
  base.send({ grade: 1, class: 1, number: 1 });
  const want = base.poll(0);
  const t = pollEnv({ cacheFails: true });
  t.send({ grade: 1, class: 1, number: 1 });
  const got = t.poll(0);
  assert.equal(got.ok, true);
  assert.deepEqual(got, want);
});

test('boardPoll: Properties 읽기가 실패해도(캐시에 번호 없음) 호출 응답은 그대로다', () => {
  const base = pollEnv();
  base.send({ grade: 1, class: 1, number: 1 });
  const want = base.poll(0);
  const t = pollEnv();
  t.send({ grade: 1, class: 1, number: 1 });
  t.run(`(() => { const real = PropertiesService.getScriptProperties; PropertiesService.getScriptProperties = () => { const p = real(); return { ...p, getProperty: (k) => { if (k === 'NOTICE_REV') throw new Error('번호 읽기 실패 (시험용)'); return p.getProperty(k); } }; }; })()`);
  assert.deepEqual(t.poll(0), want);
});

test('boardPoll: 번호는 호출 필드·커서·권한 검사를 바꾸지 않는다 (번호 있음/없음 응답을 견줘 본다)', () => {
  const base = pollEnv();
  const withRev = pollEnv();
  for (const t of [base, withRev]) {
    t.send({ grade: 1, class: 1, number: 1, message: '준비물', place: '과학실' });
    t.send({ grade: 1, class: 2, number: 1 });
    t.send({ grade: 1, class: 1, type: 'CLASS' });
  }
  add(withRev, '가명 공지');
  for (const cursor of [0, 1, 2, 3, 99]) assert.deepEqual(rest(withRev.poll(cursor)), rest(base.poll(cursor)), `커서 ${cursor}`);
  assert.deepEqual(rest(withRev.poll(0, 1, 2)), rest(base.poll(0, 1, 2)), '다른 반');
  // 권한 검사: 틀린 토큰·잘못된 인자는 번호가 있어도 오류만 돌려주고 번호를 싣지 않는다
  const bad = plain(withRev.run('(a, b, c, d) => boardPoll(a, b, c, d)')('0'.repeat(64), 1, 1, 0));
  assert.deepEqual(bad, { ok: false, error: 'bad_token' });
  const badArgs = plain(withRev.run('(a, b, c, d) => boardPoll(a, b, c, d)')(REV_TOKEN, 0, 1, 0));
  assert.equal(badArgs.ok, false);
  assert.equal('noticeRev' in badArgs, false);
});

test('boardPoll: 응답 어디에도 공지 글자와 다른 반 이름이 없다', () => {
  const t = pollEnv();
  add(t, '가명 비밀스런 공지 글자');
  add(t, '가명 학급 공지', { grade: 1, class: 1 });
  t.send({ grade: 1, class: 2, number: 1 });
  const json = JSON.stringify(t.poll(0)) + JSON.stringify(t.poll(5));
  assert.ok(!json.includes('공지'), '공지 글자 없음');
  assert.ok(!json.includes('솔민준'), '다른 반 이름 없음');
});
