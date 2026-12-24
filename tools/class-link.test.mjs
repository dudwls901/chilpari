// server/ClassLink.js(수업 링크: saveNotices의 link·unlink, listNotices의 links, boardInfo의 classLink, 정리)를 가짜 Apps Script 환경으로 시험한다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const at = (time) => new Date(Date.parse(`2026-12-23T${time}:00+09:00`)).toISOString(); // 수요일, 한국 시간
const BELLS = JSON.stringify({
  v: 1,
  periods: [
    { start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' }, { start: '11:45', end: '12:30' },
    { start: '13:30', end: '14:15' }, { start: '14:25', end: '15:10' },
  ],
  lunch: { start: '12:30', end: '13:30' },
});
const URL1 = 'https://example.org/abc';

function open(opts = {}) {
  const t = setup({ ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
  t.clock = { now: at('10:15') };
  t.sandbox.__clock = t.clock;
  t.run('nowIso_ = () => __clock.now');
  t.list = () => plain(t.run(`listNotices('${TEST_TEACHER_KEY}')`));
  t.save = (req) => plain(t.run(`(r) => saveNotices('${TEST_TEACHER_KEY}', r)`)(req));
  t.info = (grade, klass) => plain(t.run('(...a) => boardInfo(...a)')(TOKEN, grade, klass));
  t.linkKeys = () => Object.keys(t.props).filter((k) => k.startsWith('CLASS_LINK_')).sort();
  return t;
}
const link = (t, extra = {}) => t.save({ action: 'link', grade: 1, class: 3, url: URL1, title: '모둠 활동지', ...extra });

test('링크 저장: 학급 키 하나에만 두고, 끝 시각은 종 시간으로 정한다 (2교시 중 → 2교시 뒤 쉬는 시간 끝)', () => {
  const t = open({ props: { BELL_SCHEDULE: BELLS } });
  const r = link(t);
  assert.equal(r.ok, true);
  assert.deepEqual(r.notices, []);
  assert.equal(r.links.length, 1);
  const l = r.links[0];
  assert.match(l.id, /^l[0-9a-f]{10}$/);
  assert.deepEqual({ ...l, id: 'x' }, { grade: 1, class: 3, id: 'x', url: URL1, display: 'example.org/abc', title: '모둠 활동지', until: at('10:50'), untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지', long: false });
  assert.deepEqual(t.linkKeys(), ['CLASS_LINK_1_3']);
  assert.ok('NOTICE_REV' in t.props, '공지 번호를 올려 칠판이 곧 받는다');
  assert.deepEqual(t.fetched, [], '바깥으로 아무것도 보내지 않는다');
  const stored = JSON.parse(t.props.CLASS_LINK_1_3);
  assert.deepEqual(Object.keys(stored).sort(), ['createdAt', 'id', 'title', 'until', 'untilText', 'url']);
  assert.deepEqual(t.list().links, r.links);
});

test('종 시간이 없으면 50분', () => {
  const t = open();
  assert.equal(link(t).links[0].until, at('11:05'));
});

test('같은 학급에 다시 넣으면 바뀐다 (학급당 하나), 다른 학급은 따로', () => {
  const t = open({ props: { BELL_SCHEDULE: BELLS } });
  link(t);
  const rev1 = t.props.NOTICE_REV;
  t.clock.now = at('10:16');
  const r = link(t, { url: 'example.org/new', title: '' });
  assert.equal(r.links.length, 1);
  assert.equal(r.links[0].url, 'https://example.org/new');
  assert.notEqual(t.props.NOTICE_REV, rev1);
  const r2 = link(t, { grade: 2, class: 1 });
  assert.deepEqual(r2.links.map((l) => `${l.grade}-${l.class}`), ['1-3', '2-1']);
});

test('지우기: 바로 없어지고 번호가 바뀐다. 없는 것은 not_found', () => {
  const t = open();
  link(t);
  const rev1 = t.props.NOTICE_REV;
  t.clock.now = at('10:16');
  const r = t.save({ action: 'unlink', grade: 1, class: 3 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.links, []);
  assert.deepEqual(t.linkKeys(), []);
  assert.notEqual(t.props.NOTICE_REV, rev1);
  assert.deepEqual(t.save({ action: 'unlink', grade: 1, class: 3 }), { ok: false, error: 'not_found' });
});

test('끝난 링크를 지우려 하면 not_found이고 키는 지운다', () => {
  const t = open();
  link(t);
  t.clock.now = at('12:00');
  assert.deepEqual(t.save({ action: 'unlink', grade: 1, class: 3 }), { ok: false, error: 'not_found' });
  assert.deepEqual(t.linkKeys(), []);
});

test('잘못된 요청은 아무것도 저장하지 않는다 (표)', () => {
  const table = [
    ['학교 공통', { action: 'link', url: URL1 }, 'bad_target'],
    ['반 없음', { action: 'link', grade: 1, url: URL1 }, 'bad_target'],
    ['위험한 스킴', { action: 'link', grade: 1, class: 1, url: 'javascript:alert(1)' }, 'bad_scheme'],
    ['data 주소', { action: 'link', grade: 1, class: 1, url: 'data:text/html,x' }, 'bad_scheme'],
    ['사용자 정보', { action: 'link', grade: 1, class: 1, url: 'https://a:b@example.org/' }, 'bad_link'],
    ['너무 김', { action: 'link', grade: 1, class: 1, url: 'https://example.org/' + 'a'.repeat(490) }, 'too_long'],
    ['제목 김', { action: 'link', grade: 1, class: 1, url: URL1, title: '가'.repeat(31) }, 'too_long'],
    ['지우기 학급 없음', { action: 'unlink' }, 'bad_target'],
    ['모르는 action', { action: 'reshow', grade: 1, class: 1 }, 'bad_action'],
  ];
  for (const [name, req, error] of table) {
    const t = open();
    assert.deepEqual(t.save(req), { ok: false, error }, name);
    assert.deepEqual(t.linkKeys(), [], name);
    assert.equal('NOTICE_REV' in t.props, false, name);
  }
});

test('열쇠가 틀리면 bad_key이고 저장하지 않는다', () => {
  const t = open();
  assert.deepEqual(plain(t.run('(r) => saveNotices("x", r)')({ action: 'link', grade: 1, class: 1, url: URL1 })), { ok: false, error: 'bad_key' });
  assert.deepEqual(t.linkKeys(), []);
});

test('잠금을 못 얻으면 busy', () => {
  const t = open({ lockTimeout: true });
  assert.deepEqual(link(t), { ok: false, error: 'busy' });
  assert.deepEqual(t.linkKeys(), []);
});

test('공지와 링크는 서로를 지우지 않는다', () => {
  const t = open();
  t.save({ action: 'add', text: '가명 공지' });
  const r = link(t);
  assert.equal(r.notices.length, 1);
  assert.equal(t.save({ action: 'add', text: '가명 공지 둘' }).links.length, 1);
});

// ---- boardInfo ----
test('boardInfo: 그 학급의 링크만 남은 초와 함께 준다 (NEIS 설정이 없어도)', () => {
  const t = open({ props: { BELL_SCHEDULE: BELLS } });
  const id = link(t).links[0].id;
  t.clock.now = at('10:20');
  const r = t.info(1, 3);
  assert.equal(r.ok, true);
  assert.deepEqual(r.classLink, { id, url: URL1, display: 'example.org/abc', typeable: true, title: '모둠 활동지', untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지', remainSec: 30 * 60 });
  assert.equal('classLink' in t.info(1, 4), false, '다른 반에는 없다');
  assert.equal('classLink' in t.info(99, 99), false);
  t.clock.now = at('10:50');
  assert.equal('classLink' in t.info(1, 3), false, '끝났으면 없다');
});

test('boardInfo: 링크가 깨져 있거나 읽기가 실패해도 classLink만 빠진다', () => {
  const t = open({ props: { CLASS_LINK_1_3: '{깨짐' } });
  const r = t.info(1, 3);
  assert.equal(r.ok, true);
  assert.equal('classLink' in r, false);
});

test('boardInfo: 토큰이 틀리면 링크도 주지 않는다', () => {
  const t = open();
  link(t);
  assert.deepEqual(plain(t.run('(...a) => boardInfo(...a)')('b'.repeat(64), 1, 3)), { ok: false, error: 'bad_token' });
});

// ---- 목록·정리 ----
test('listNotices: 다른 Script Properties 키는 links에 들어가지 않고, 끝난 것은 빠진다', () => {
  const t = open({ props: { CLASS_LINK_X: 'x', CLASS_LINK_0_1: 'x' } });
  link(t);
  link(t, { grade: 2, class: 2 });
  t.clock.now = at('11:04');
  assert.equal(t.list().links.length, 2);
  t.clock.now = at('11:05');
  assert.deepEqual(t.list().links, []);
  const body = JSON.stringify(t.list());
  for (const k of ['TEACHER_KEY', 'BOARD_TOKEN_HASH', HASH, TEST_TEACHER_KEY]) assert.ok(!body.includes(k), k);
});

test('정리 작업(cleanupCalls)이 끝났거나 깨진 링크 키만 지우고 번호는 올리지 않는다', () => {
  const t = open({ props: { CLASS_LINK_3_3: '{깨짐', CLASS_LINK_X: 'keep' } });
  link(t);
  link(t, { grade: 2, class: 2 });
  t.clock.now = at('10:16');
  link(t, { grade: 1, class: 9 }); // 11:06까지
  const rev = t.props.NOTICE_REV;
  t.clock.now = at('11:05');
  t.run('cleanupCalls()');
  assert.deepEqual(t.linkKeys(), ['CLASS_LINK_1_9', 'CLASS_LINK_X']);
  assert.equal(t.props.NOTICE_REV, rev);
});

test('정리 도우미는 실패해도 던지지 않는다', () => {
  const t = open({ lockTimeout: true });
  assert.deepEqual(plain(t.run('purgeClassLinks_()')), { ok: false, error: 'busy' });
});
