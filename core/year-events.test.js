// core/year-events.js 시험 (D-day 방울 쪽의 연간 학사일정, docs/design-board-pages.md 3장). 표 기반. 일정 이름은 가상의 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isNoiseEvent, mergeRanges, emptyStore, parseYearStore, serializeYearStore, needsWork, beginBuild, applyChunk, applyWhole,
  combineRanges, boardYearEvents, bubbleRadius, bubbleItems, parseBigKeys, serializeBigKeys, toggleBigKey,
  YEAR_DAYS, MAX_STORED_BYTES, BUBBLE_MAX, BOARD_MAX,
} from './year-events.js';

const S = '7000001'; // 가상의 학교 코드

test('isNoiseEvent: 주말의 휴업·휴무만 버린다 (표)', () => {
  const table = [
    [{ ymd: '20270102', title: '토요휴업일' }, true], // 토
    [{ ymd: '20270103', title: '휴업일' }, true], // 일
    [{ ymd: '20270104', title: '재량휴업일' }, false], // 월: 학생에게 의미 있다
    [{ ymd: '20270102', title: '신정 연휴' }, false], // 주말이어도 휴업이 아니면 둔다
    [{ ymd: '20270105', title: '' }, true],
    [{ ymd: '2027-01-05', title: '종업식' }, true],
    [null, true],
  ];
  for (const [e, want] of table) assert.equal(isNoiseEvent(e), want, JSON.stringify(e));
});

test('mergeRanges: 같은 이름이 4일 안에 이어지면 한 덩어리 (방학·시험 기간), 다른 이름·먼 날은 따로', () => {
  const days = (from, n, title) => Array.from({ length: n }, (_, i) => ({ ymd: String(Number(from) + i), title }));
  const r = mergeRanges([], [
    ...days('20270111', 5, '겨울방학'), ...days('20270118', 5, '겨울방학'), // 월~금, 주말 건너뜀
    { ymd: '20270106', title: '종업식' }, { ymd: '20270106', title: '종업식' },
    { ymd: '20270120', title: '중간 점검' }, { ymd: '20270127', title: '중간 점검' }, // 7일 떨어짐: 따로
    { ymd: '20270109', title: '토요휴업일' },
  ]);
  assert.deepEqual(r, [
    { s: '20270106', e: '20270106', t: '종업식' },
    { s: '20270111', e: '20270122', t: '겨울방학' },
    { s: '20270120', e: '20270120', t: '중간 점검' },
    { s: '20270127', e: '20270127', t: '중간 점검' },
  ]);
  const again = mergeRanges(r, [{ ymd: '20270125', title: '겨울방학' }]);
  assert.deepEqual(again.find((x) => x.t === '겨울방학'), { s: '20270111', e: '20270125', t: '겨울방학' }, '이어 받은 날을 늘린다');
  assert.deepEqual(mergeRanges([{ s: '20270101', e: '20270101', t: '<b>' }, { s: 'x' }], []), [{ s: '20270101', e: '20270101', t: '<b>' }].slice(0, 1), '모양이 틀린 덩어리는 버린다');
});

test('beginBuild·needsWork: 날마다 새로 모으고, 앞서 다 모은 것은 prev로 남긴다. 학교가 바뀌면 버린다', () => {
  const s0 = beginBuild(emptyStore(), S, '20261231');
  assert.equal(s0.toYmd, '20270719');
  assert.equal(s0.next, '20261231');
  assert.equal(needsWork(s0, S, '20261231'), true);
  const done = { ...s0, next: null, ranges: [{ s: '20270106', e: '20270106', t: '종업식' }] };
  assert.equal(needsWork(done, S, '20261231'), false);
  assert.equal(needsWork(done, S, '20270101'), true, '날이 바뀌면 다시');
  assert.equal(needsWork(done, '7000002', '20261231'), true, '학교가 바뀌면 다시');
  assert.equal(beginBuild(done, S, '20261231'), done, '오늘 이미 시작했으면 그대로');
  const next = beginBuild(done, S, '20270101');
  assert.deepEqual(next.prev, done.ranges);
  assert.deepEqual(next.ranges, []);
  assert.equal(next.next, '20270101');
  assert.deepEqual(beginBuild(done, '7000002', '20270101').prev, [], '다른 학교의 것은 남기지 않는다');
  assert.equal(YEAR_DAYS, 200);
});

test('applyChunk: 키 없이 5행씩 받을 때 잘린 마지막 날부터 다시 받는다 (표)', () => {
  let s = beginBuild(emptyStore(), S, '20261231');
  const ev = (ymd, title) => ({ ymd, title });
  // 1) 5행 중 마지막 날(1/7)은 잘렸을 수 있다: 1/6까지만 담고 1/7부터
  s = applyChunk(s, { status: 'ok', events: [ev('20270101', '신정'), ev('20270102', '토요휴업일'), ev('20270106', '종업식'), ev('20270107', '겨울방학')], rawCount: 5, total: 40, lastYmd: '20270107' });
  assert.equal(s.next, '20270107');
  assert.deepEqual(s.ranges.map((r) => r.t), ['신정', '종업식']);
  // 2) 한 날짜만으로 잘렸다(5행 모두 1/7): 받은 만큼 담고 다음 날로
  s = applyChunk(s, { status: 'ok', events: [ev('20270107', '겨울방학')], rawCount: 5, total: 30, lastYmd: '20270107' });
  assert.equal(s.next, '20270108');
  // 3) 잘리지 않았다: 다 담고 끝
  s = applyChunk(s, { status: 'ok', events: [ev('20270108', '겨울방학'), ev('20270302', '입학식')], rawCount: 2, total: 2, lastYmd: '20270302' });
  assert.equal(s.next, null);
  assert.deepEqual(s.ranges, [{ s: '20270101', e: '20270101', t: '신정' }, { s: '20270106', e: '20270106', t: '종업식' }, { s: '20270107', e: '20270108', t: '겨울방학' }, { s: '20270302', e: '20270302', t: '입학식' }]);
  assert.equal(applyChunk(s, { status: 'ok', events: [] }), s, '끝났으면 그대로');
  const t = beginBuild(emptyStore(), S, '20261231');
  assert.equal(applyChunk(t, { status: 'error' }).error, true, '실패는 표시만 하고 진행은 그대로');
  assert.equal(applyChunk(t, { status: 'error' }).next, '20261231');
  assert.equal(applyChunk(t, { status: 'empty', events: [] }).next, null, '데이터 없음이면 끝');
  const end = { ...t, next: '20270719' };
  assert.equal(applyChunk(end, { status: 'ok', events: [], rawCount: 5, total: 9, lastYmd: '20270719' }).next, null, '마지막 날을 넘기면 끝');
});

test('applyWhole: 키로 한 번에 받으면 바로 끝난다', () => {
  const s = applyWhole(beginBuild(emptyStore(), S, '20261231'), { status: 'ok', events: [{ ymd: '20270106', title: '종업식' }] });
  assert.equal(s.next, null);
  assert.deepEqual(s.ranges, [{ s: '20270106', e: '20270106', t: '종업식' }]);
  assert.equal(applyWhole(beginBuild(emptyStore(), S, '20261231'), null).error, true);
});

test('combineRanges·boardYearEvents: 새로 모으는 동안 아직 못 받은 날짜 뒤쪽은 앞서 모은 것으로 채운다', () => {
  const old = { s: '20270302', e: '20270302', t: '입학식' };
  const vac = { s: '20261228', e: '20270227', t: '겨울방학' };
  let s = beginBuild({ ...emptyStore(), school: S, builtYmd: '20261230', next: null, ranges: [vac, old] }, S, '20261231');
  s = applyChunk(s, { status: 'ok', events: [{ ymd: '20261231', title: '겨울방학' }, { ymd: '20270104', title: '겨울방학' }], rawCount: 5, total: 50, lastYmd: '20270105' });
  const view = combineRanges(s);
  assert.deepEqual(view, [{ s: '20261228', e: '20270227', t: '겨울방학' }, old].sort((a, b) => (a.s < b.s ? -1 : 1)).map((r) => (r.t === '겨울방학' ? { s: '20261231', e: '20270227', t: '겨울방학' } : r)));
  const board = boardYearEvents(s, S, '20261231');
  assert.deepEqual(board, [{ ymd: '20261231', end: '20270227', title: '겨울방학' }, { ymd: '20270302', end: '20270302', title: '입학식' }]);
  assert.deepEqual(boardYearEvents(s, '7000002', '20261231'), [], '다른 학교');
  const many = { ...emptyStore(), school: S, builtYmd: '20261231', next: null, ranges: Array.from({ length: 60 }, (_, i) => ({ s: String(20270101 + i), e: String(20270101 + i), t: `행사${i}` })) };
  assert.equal(boardYearEvents(many, S, '20261231').length, BOARD_MAX);
});

test('parseYearStore·serializeYearStore: 왕복하고, 깨진 값은 빈 값, 크면 먼 덩어리부터 줄여 8.5KB 안', () => {
  const s = { ...beginBuild(emptyStore(), S, '20261231'), ranges: [{ s: '20270106', e: '20270106', t: '종업식' }] };
  assert.deepEqual(parseYearStore(serializeYearStore(s)), s);
  for (const bad of [null, '', '{', '{"v":9}', '[]']) assert.deepEqual(parseYearStore(bad), emptyStore(), String(bad));
  const big = { ...s, ranges: Array.from({ length: 80 }, (_, i) => ({ s: '20270106', e: '20270106', t: '아주 긴 이름의 행사 '.repeat(2).slice(0, 38) + i })), prev: Array.from({ length: 80 }, (_, i) => ({ s: '20270106', e: '20270106', t: '지난 목록의 긴 이름 행사'.repeat(2).slice(0, 38) + i })) };
  const text = serializeYearStore(big);
  assert.ok(Buffer.byteLength(text, 'utf8') <= MAX_STORED_BYTES);
  const back = parseYearStore(text);
  assert.ok(back.prev.length < big.prev.length, 'prev부터 줄인다');
  assert.equal(back.ranges.length, 80, '이번 것은 남긴다');
});

test('bubbleRadius: 가까울수록 크고 76~156px 안 (표)', () => {
  for (const [d, r] of [[0, 156], [1, 156], [14, 152], [60, 131], [100, 113], [180, 77], [300, 76]]) assert.equal(bubbleRadius(d), r, String(d));
});

test('bubbleItems: 라벨·날짜·주황(14일 안)·진행 중, 지난 것 빼고 가까운 것부터 16개', () => {
  const items = bubbleItems([
    { ymd: '20270106', end: '20270106', title: '종업식' },
    { ymd: '20261228', end: '20270227', title: '겨울방학' },
    { ymd: '20261231', end: '20261231', title: '오늘 행사' },
    { ymd: '20261220', end: '20261225', title: '지난 행사' },
    { ymd: '20270302', title: '입학식' },
    { ymd: '20270302', title: '입학식' },
    { ymd: 'x', title: '깨짐' }, null, { ymd: '20270302', title: '' },
  ], '20261231');
  assert.deepEqual(items.map((i) => [i.title, i.label, i.dateText, i.soon]), [
    ['겨울방학', '진행 중', '12월 28일~2월 27일', true],
    ['오늘 행사', 'D-day', '12월 31일', true],
    ['종업식', 'D-6', '1월 6일', true],
    ['입학식', 'D-61', '3월 2일', false],
  ]);
  assert.equal(items[2].key, '20270106|종업식');
  assert.equal(items[2].r, bubbleRadius(6));
  const many = bubbleItems(Array.from({ length: 30 }, (_, i) => ({ ymd: String(20270101 + i), title: `행사${i}` })), '20261231');
  assert.equal(many.length, BUBBLE_MAX);
  assert.equal(many[0].title, '행사0');
  assert.deepEqual(bubbleItems(null, '20261231'), []);
});

test('중요 표시: 켜고 끄고, 저장 왕복, 깨진 값·오래된 표시는 버린다', () => {
  let keys = toggleBigKey([], '20270106|종업식');
  keys = toggleBigKey(keys, '20270302|입학식');
  assert.deepEqual(keys, ['20270106|종업식', '20270302|입학식']);
  keys = toggleBigKey(keys, '20270106|종업식');
  assert.deepEqual(keys, ['20270302|입학식']);
  assert.deepEqual(parseBigKeys(serializeBigKeys(keys), '20261231'), keys);
  for (const bad of [null, '', '{', '{"v":2,"big":[]}', '{"v":1,"big":"x"}']) assert.deepEqual(parseBigKeys(bad, '20261231'), [], String(bad));
  assert.deepEqual(parseBigKeys(JSON.stringify({ v: 1, big: ['20250101|아주 오래된', 'x', 5, '20270106|종업식'] }), '20261231'), ['20270106|종업식']);
});
