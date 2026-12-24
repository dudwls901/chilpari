// core/class-link.js 시험 (수업 링크, docs/design-class-link.md). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLink, displayAddress, validateLinkRequest, linkTarget, linkWindow, linkKey, parseLinkKey, makeLinkId,
  makeStoredLink, serializeLink, parseStoredLink, isActiveLink, boardLink, listForTeacher, readBoardLink,
  applyBoardLink, expireBoardLink, toggleBoardLink, describeLinkError, LINK_ERROR_TEXT, LINK_MAX_LEN, LINK_LONG_LEN, TITLE_MAX_LEN,
} from './class-link.js';

// ---------- normalizeLink ----------
test('normalizeLink: 통과하는 주소와 정리 결과 (표)', () => {
  const table = [
    ['https 그대로', 'https://example.org/abc', 'https://example.org/abc'],
    ['http 그대로', 'http://example.org/abc', 'http://example.org/abc'],
    ['앞뒤 공백', '  https://example.org/a  ', 'https://example.org/a'],
    ['스킴 대문자', 'HTTPS://Example.ORG/AbC', 'https://example.org/AbC'],
    ['스킴 없음', 'example.org/abc', 'https://example.org/abc'],
    ['스킴 없음 + 포트', 'example.org:8080/x', 'https://example.org:8080/x'],
    ['스킴 상대', '//example.org/x', 'https://example.org/x'],
    ['포트', 'https://example.org:443/x?y=1#z', 'https://example.org:443/x?y=1#z'],
    ['경로 없음', 'https://example.org', 'https://example.org'],
    ['한글 경로는 퍼센트 인코딩', 'https://example.org/가?q=나', 'https://example.org/%EA%B0%80?q=%EB%82%98'],
    ['꺾쇠·따옴표 인코딩', 'https://example.org/a<b>"c"', 'https://example.org/a%3Cb%3E%22c%22'],
    ['IP 주소', 'http://10.0.0.1/x', 'http://10.0.0.1/x'],
  ];
  for (const [name, input, url] of table) {
    const r = normalizeLink(input);
    assert.equal(r.ok, true, name);
    assert.equal(r.url, url, name);
  }
});

test('normalizeLink: 거부하는 주소 (표)', () => {
  const table = [
    ['문자열 아님', 5, 'bad_link'],
    ['빈 글', '   ', 'bad_link'],
    ['javascript', 'javascript:alert(1)', 'bad_scheme'],
    ['JavaScript 대문자', 'JavaScript:alert(1)', 'bad_scheme'],
    ['data', 'data:text/html,<b>x</b>', 'bad_scheme'],
    ['data2', 'data:text/html;base64,AAAA', 'bad_scheme'],
    ['file', 'file:///etc/passwd', 'bad_scheme'],
    ['vbscript', 'vbscript:x', 'bad_scheme'],
    ['intent', 'intent://x#Intent;end', 'bad_scheme'],
    ['blob', 'blob:https://example.org/x', 'bad_scheme'],
    ['about', 'about:blank', 'bad_scheme'],
    ['mailto', 'mailto:a@example.org', 'bad_scheme'],
    ['tel', 'tel:0101234', 'bad_scheme'],
    ['ftp', 'ftp://example.org/x', 'bad_scheme'],
    ['https인데 // 없음', 'https:example.org', 'bad_link'],
    ['사용자 정보', 'https://a:b@example.org/', 'bad_link'],
    ['사용자 이름만', 'https://a@example.org/', 'bad_link'],
    ['호스트 없음', 'https:///x', 'bad_link'],
    ['점 없는 호스트', 'https://localhost/x', 'bad_link'],
    ['호스트에 밑줄', 'https://ex_ample.org/', 'bad_link'],
    ['하이픈으로 시작하는 이름', 'https://-a.org/', 'bad_link'],
    ['한글 도메인', 'https://예시.한국/', 'bad_link'],
    ['포트 범위 밖', 'https://example.org:70000/', 'bad_link'],
    ['중간 공백', 'https://example.org/a b', 'bad_link'],
    ['줄바꿈', 'https://example.org/a\nhttps://example.org/b', 'bad_link'],
    ['제어문자', 'https://example.org/\u0007', 'bad_link'],
    ['짝 없는 대리 문자', 'https://example.org/\ud800', 'bad_link'],
  ];
  for (const [name, input, error] of table) assert.deepEqual(normalizeLink(input), { ok: false, error }, name);
});

test('normalizeLink: 길이 경계 (500자 통과, 501자 too_long, 150자 넘으면 long)', () => {
  const base = 'https://example.org/';
  const of = (n) => base + 'a'.repeat(n - base.length);
  assert.deepEqual(normalizeLink(of(LINK_MAX_LEN)), { ok: true, url: of(LINK_MAX_LEN), long: true });
  assert.deepEqual(normalizeLink(of(LINK_MAX_LEN + 1)), { ok: false, error: 'too_long' });
  assert.equal(normalizeLink(of(LINK_LONG_LEN)).long, false);
  assert.equal(normalizeLink(of(LINK_LONG_LEN + 1)).long, true);
});

// ---------- displayAddress ----------
test('displayAddress: 스킴·www·끝 /·쿼리·조각을 빼고, 32자 경계에서 줄인다 (표)', () => {
  const table = [
    ['https://example.org/', 'example.org', true],
    ['https://www.example.org/abc/', 'example.org/abc', true],
    ['http://example.org/AbC12', 'example.org/AbC12', true],
    ['https://example.org/x?utm=1#top', 'example.org/x', true],
    ['https://example.org/%EA%B0%80', 'example.org/가', true],
    ['https://example.org/' + 'a'.repeat(20), 'example.org/' + 'a'.repeat(20), true], // 32자 정각
    ['https://docs.example.com/forms/d/e/1FAIpQLSexample/viewform', 'docs.example.com/…/viewform', false],
    ['https://example.org/' + 'b'.repeat(21), 'example.org/…/' + 'b'.repeat(17) + '…', false],
    ['https://' + 'h'.repeat(40) + '.org/x', 'h'.repeat(31) + '…/…', false],
  ];
  for (const [url, text, typeable] of table) assert.deepEqual(displayAddress(url), { text, typeable }, url);
  assert.deepEqual(displayAddress(null), { text: '', typeable: false });
});

// ---------- 요청 검사 ----------
test('validateLinkRequest: 학급은 꼭 있어야 하고(학교 공통 없음) 제목은 30자까지 (표)', () => {
  const ok = validateLinkRequest({ grade: 1, class: '3', url: 'example.org/a', title: ' <b>모둠</b> 활동 ' });
  assert.deepEqual(ok, { ok: true, value: { grade: 1, class: 3, url: 'https://example.org/a', title: 'b 모둠 /b 활동', long: false } });
  assert.equal(validateLinkRequest({ grade: 1, class: 1, url: 'example.org' }).value.title, '', '제목은 비어도 된다');
  const table = [
    ['요청 없음', undefined, 'bad_target'],
    ['학교 공통', { url: 'example.org' }, 'bad_target'],
    ['반 없음', { grade: 1, url: 'example.org' }, 'bad_target'],
    ['범위 밖', { grade: 9, class: 1, url: 'example.org' }, 'bad_target'],
    ['주소 틀림', { grade: 1, class: 1, url: 'javascript:x' }, 'bad_scheme'],
    ['주소 없음', { grade: 1, class: 1 }, 'bad_link'],
    ['제목 31자', { grade: 1, class: 1, url: 'example.org', title: '가'.repeat(TITLE_MAX_LEN + 1) }, 'too_long'],
  ];
  for (const [name, req, error] of table) assert.deepEqual(validateLinkRequest(req), { ok: false, error }, name);
  assert.equal(validateLinkRequest({ grade: 1, class: 1, url: 'example.org', title: '가'.repeat(TITLE_MAX_LEN) }).ok, true);
  assert.deepEqual(linkTarget({ grade: 2, class: 4 }), { ok: true, grade: 2, class: 4 });
  assert.deepEqual(linkTarget({}), { ok: false, error: 'bad_target' });
});

// ---------- 끝 시각 ----------
// 종 시간: 1교시 09:00~09:45, 쉬는 시간 10분, 4교시 뒤 점심 12:25~13:25, 6교시 14:20~15:05
const BELLS = {
  periods: [
    { start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' }, { start: '11:45', end: '12:30' },
    { start: '13:30', end: '14:15' }, { start: '14:25', end: '15:10' },
  ],
  lunch: { start: '12:30', end: '13:30' },
};
const kst = (ymd, time) => Date.parse(`${ymd}T${time}:00+09:00`);
const WED = '2026-12-23'; // 수요일
const SAT = '2026-12-26';

test('linkWindow: 그 교시가 끝난 뒤 쉬는 시간까지 (표)', () => {
  const table = [
    ['1교시 전', '08:20', '09:55', '1교시 뒤 쉬는 시간 끝(09:55)까지'],
    ['1교시 시작', '09:00', '09:55', '1교시 뒤 쉬는 시간 끝(09:55)까지'],
    ['2교시 중간', '10:15', '10:50', '2교시 뒤 쉬는 시간 끝(10:50)까지'],
    ['2교시 끝 1분 전', '10:39', '10:50', '2교시 뒤 쉬는 시간 끝(10:50)까지'],
    ['2교시 뒤 쉬는 시간 → 3교시', '10:45', '11:45', '3교시 뒤 쉬는 시간 끝(11:45)까지'],
    ['4교시 중 → 점심이 쉬는 시간', '12:00', '13:30', '점심시간 끝(13:30)까지'],
    ['점심 중 → 5교시', '12:50', '14:25', '5교시 뒤 쉬는 시간 끝(14:25)까지'],
    ['마지막 교시 중 → 끝 + 10분', '14:40', '15:20', '6교시 끝나고 10분 뒤(15:20)까지'],
    ['마지막 교시 앞 쉬는 시간', '14:20', '15:20', '6교시 끝나고 10분 뒤(15:20)까지'],
    ['수업이 다 끝난 뒤 → 50분', '16:00', '16:50', '16:50까지'],
  ];
  for (const [name, now, until, text] of table) {
    const w = linkWindow(BELLS, kst(WED, now));
    assert.deepEqual(w, { untilMs: kst(WED, until), untilText: text }, name);
  }
});

test('linkWindow: 종 시간이 없거나 깨졌으면 50분, 그날 23:59를 넘지 않는다', () => {
  assert.deepEqual(linkWindow(null, kst(WED, '10:15')), { untilMs: kst(WED, '11:05'), untilText: '11:05까지' });
  assert.deepEqual(linkWindow({ periods: 'x' }, kst(WED, '10:15')), { untilMs: kst(WED, '11:05'), untilText: '11:05까지' });
  assert.deepEqual(linkWindow(null, kst(WED, '23:30')), { untilMs: kst(WED, '23:59'), untilText: '23:59까지' });
  assert.deepEqual(linkWindow(BELLS, kst(WED, '23:30')), { untilMs: kst(WED, '23:59'), untilText: '23:59까지' }, '수업 끝난 뒤도 같다');
  const late = kst(WED, '23:59') + 30000;
  assert.equal(linkWindow(null, late).untilMs, late + 60000, '23:59 넘어 넣으면 1분만');
});

test('linkWindow: 마지막 교시 끝 + 10분이 23:59를 넘으면 23:59', () => {
  const night = { periods: [{ start: '22:00', end: '22:30' }, { start: '22:40', end: '23:55' }] };
  assert.deepEqual(linkWindow(night, kst(WED, '23:00')), { untilMs: kst(WED, '23:59'), untilText: '23:59까지' });
});

test('linkWindow: 주말에도 종 시간이 있으면 같은 규칙 (서버는 수업이 있는 날인지 모른다)', () => {
  assert.deepEqual(linkWindow(BELLS, kst(SAT, '10:15')), { untilMs: kst(SAT, '10:50'), untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지' });
  assert.deepEqual(linkWindow(null, kst(SAT, '10:15')), { untilMs: kst(SAT, '11:05'), untilText: '11:05까지' });
});

test('linkWindow: 쉬는 시간이 0분인 학교는 다음 교시 시작 = 그 교시 끝', () => {
  const tight = { periods: [{ start: '09:00', end: '09:40' }, { start: '09:40', end: '10:20' }, { start: '10:20', end: '11:00' }, { start: '11:00', end: '11:40' }, { start: '11:40', end: '12:20' }] };
  assert.deepEqual(linkWindow(tight, kst(WED, '09:10')), { untilMs: kst(WED, '09:40'), untilText: '1교시 뒤 쉬는 시간 끝(09:40)까지' });
});

// ---------- 저장 ----------
const NOW = kst(WED, '10:15');
const ID = makeLinkId('3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b');

test('키 이름과 id', () => {
  assert.equal(linkKey(1, 3), 'CLASS_LINK_1_3');
  assert.deepEqual(parseLinkKey('CLASS_LINK_2_10'), { grade: 2, class: 10 });
  for (const k of ['CLASS_LINK_0_1', 'CLASS_LINK_1', 'NOTICES', 'CLASS_LINK_1_1x', null]) assert.equal(parseLinkKey(k), null, String(k));
  assert.equal(ID, 'l' + '0c1d2e3f4a5b'.slice(-10));
  assert.match(ID, /^l[0-9a-f]{10}$/);
  assert.throws(() => makeLinkId('x'));
});

test('저장 글자 왕복, 깨진 값은 null (표)', () => {
  const value = validateLinkRequest({ grade: 1, class: 3, url: 'example.org/a', title: '모둠' }).value;
  const link = makeStoredLink(value, ID, NOW, linkWindow(BELLS, NOW));
  assert.deepEqual(parseStoredLink(serializeLink(link)), link);
  assert.equal(link.until, new Date(kst(WED, '10:50')).toISOString());
  const bad = [
    ['없음', null], ['빈 글', ''], ['JSON 아님', '{'], ['배열', '[]'],
    ['id 모양', JSON.stringify({ ...link, id: 'x' })],
    ['위험한 주소', JSON.stringify({ ...link, url: 'javascript:alert(1)' })],
    ['정리 안 된 주소', JSON.stringify({ ...link, url: 'example.org/a' })],
    ['제목 길이', JSON.stringify({ ...link, title: '가'.repeat(31) })],
    ['끝 시각 없음', JSON.stringify({ ...link, until: 'x' })],
  ];
  for (const [name, raw] of bad) assert.equal(parseStoredLink(raw), null, name);
});

test('보드 모양: 남은 초와 보일 주소, 끝났으면 null', () => {
  const value = validateLinkRequest({ grade: 1, class: 3, url: 'https://www.example.org/AbC/', title: '' }).value;
  const link = makeStoredLink(value, ID, NOW, linkWindow(BELLS, NOW));
  assert.deepEqual(boardLink(link, NOW), { id: ID, url: 'https://www.example.org/AbC/', display: 'example.org/AbC', typeable: true, title: '', untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지', remainSec: 35 * 60 });
  assert.equal(boardLink(link, kst(WED, '10:50')), null);
  assert.equal(isActiveLink(link, kst(WED, '10:49')), true);
  assert.equal(boardLink(null, NOW), null);
});

test('교사 목록: 끝나지 않은 것만 학년·반 순', () => {
  const mk = (g, c, until) => ({ grade: g, class: c, link: { id: ID, url: 'https://example.org/' + g + c, title: '', createdAt: new Date(NOW).toISOString(), until: new Date(until).toISOString(), untilText: 'x' } });
  const list = listForTeacher([mk(2, 1, NOW + 1000), mk(1, 10, NOW + 1000), mk(1, 2, NOW - 1), mk(1, 3, NOW + 1000), null], NOW);
  assert.deepEqual(list.map((l) => `${l.grade}-${l.class}`), ['1-3', '1-10', '2-1']);
  assert.deepEqual(Object.keys(list[0]).sort(), ['class', 'display', 'grade', 'id', 'long', 'title', 'until', 'untilText', 'url']);
});

// ---------- 칠판 화면 상태 ----------
test('readBoardLink: 받은 값 검사, 남은 초로 기기 시계의 끝을 센다 (표)', () => {
  const v = { id: ID, url: 'https://example.org/a', display: 'example.org/a', typeable: true, title: '모둠', untilText: 'x', remainSec: 60 };
  assert.deepEqual(readBoardLink(v, 1000), { id: ID, url: v.url, display: v.display, typeable: true, title: '모둠', untilText: 'x', endsAt: 61000 });
  const bad = [
    ['없음', undefined], ['id', { ...v, id: 'x' }], ['주소', { ...v, url: 'javascript:x' }], ['남은 초 0', { ...v, remainSec: 0 }], ['남은 초 글자', { ...v, remainSec: '5' }],
  ];
  for (const [name, x] of bad) assert.equal(readBoardLink(x, 1000), null, name);
  assert.equal(readBoardLink({ ...v, remainSec: 10 ** 9 }, 0).endsAt, 86400000, '하루를 넘게 세지 않는다');
});

test('칠판 상태 전이 (표): 단추로 켜고 끄기, 링크가 바뀌거나 없어지거나 끝날 때', () => {
  const A = { id: 'la000000000', endsAt: 5000 };
  const B = { id: 'lb000000000', endsAt: 9000 };
  const none = { link: null, open: false };
  const table = [
    ['처음 받음: 단추만, 카드는 꺼짐', () => applyBoardLink(none, A), { link: A, open: false }],
    ['단추 → 켜짐', () => toggleBoardLink({ link: A, open: false }), { link: A, open: true }],
    ['다시 누르면 꺼짐', () => toggleBoardLink({ link: A, open: true }), { link: A, open: false }],
    ['링크 없을 때 누르면 그대로 없음', () => toggleBoardLink(none), none],
    ['켜 둔 채 링크가 바뀜: 켠 채 새 내용', () => applyBoardLink({ link: A, open: true }, B), { link: B, open: true }],
    ['꺼 둔 채 링크가 바뀜: 꺼진 채', () => applyBoardLink({ link: A, open: false }, B), { link: B, open: false }],
    ['교사가 지움: 단추·카드 모두 없음', () => applyBoardLink({ link: A, open: true }, null), none],
    ['끝 시각 전', () => expireBoardLink({ link: A, open: true }, 4999), { link: A, open: true }],
    ['끝 시각: 단추·카드 모두 없음', () => expireBoardLink({ link: A, open: true }, 5000), none],
    ['상태 없음', () => expireBoardLink(null, 0), none],
  ];
  for (const [name, run, want] of table) assert.deepEqual(run(), want, name);
});

test('오류 문구: 모르는 코드는 서버 오류 문구', () => {
  assert.equal(describeLinkError('bad_scheme'), LINK_ERROR_TEXT.bad_scheme);
  assert.equal(describeLinkError('??'), LINK_ERROR_TEXT.server_error);
  assert.equal(describeLinkError('toString'), LINK_ERROR_TEXT.server_error);
});
