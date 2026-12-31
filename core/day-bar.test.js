// core/day-bar.js 시험 (대기 화면 맨 위 오늘 하루 막대, docs/design-board-pages.md 4장). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayBar, daySegments, durationText } from './day-bar.js';

// 09:00 시작, 45분 수업, 10분 쉬는 시간, 4교시 뒤 점심 60분, 7교시
const BELLS = {
  periods: [
    { start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' }, { start: '11:45', end: '12:30' },
    { start: '13:30', end: '14:15' }, { start: '14:25', end: '15:10' }, { start: '15:20', end: '16:05' },
  ],
  lunch: { start: '12:30', end: '13:30' },
};
const min = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

test('durationText (표)', () => {
  for (const [m, want] of [[0, '0분'], [40, '40분'], [59.2, '1시간'], [60, '1시간'], [310, '5시간 10분'], [-3, '0분'], [125, '2시간 5분']]) assert.equal(durationText(m), want, String(m));
});

test('daySegments: 수업·쉬는 시간·점심 칸이 이어지고 교시 수만큼만 (표)', () => {
  const s = daySegments(BELLS, 7);
  assert.deepEqual(s.map((x) => x.kind), ['class', 'break', 'class', 'break', 'class', 'break', 'class', 'lunch', 'class', 'break', 'class', 'break', 'class']);
  assert.equal(s[0].start, min('09:00'));
  assert.equal(s.at(-1).end, min('16:05'));
  for (let i = 1; i < s.length; i++) assert.equal(s[i].start, s[i - 1].end, '빈틈 없이 이어진다');
  const six = daySegments(BELLS, 6);
  assert.equal(six.at(-1).end, min('15:10'), '오늘 6교시면 6교시 끝이 하교');
  assert.equal(daySegments(BELLS, 0), null);
  assert.equal(daySegments(null, 6), null);
  assert.equal(daySegments({ periods: [] }, 3), null);
  assert.equal(daySegments(BELLS, 20).at(-1).end, min('16:05'), '종 시간보다 많으면 종 시간까지');
});

test('daySegments: 점심이 쉬는 틈보다 짧으면 앞뒤에 쉬는 시간이 붙는다', () => {
  const b = { periods: [{ start: '09:00', end: '09:40' }, { start: '10:40', end: '11:20' }], lunch: { start: '09:50', end: '10:30' } };
  assert.deepEqual(daySegments(b, 2).map((x) => [x.kind, x.end - x.start]), [['class', 40], ['break', 10], ['lunch', 40], ['break', 10], ['class', 40]]);
});

test('dayBar: 시각마다 진행률·남은 시간·칸 채움 (표)', () => {
  const table = [
    // [지금, pct, phase, rem]
    ['08:20', 0, 'before', '시작까지 40분'],
    ['07:00', 0, 'before', '시작까지 2시간'],
    ['09:00', 0, 'day', '하교까지 7시간 5분'],
    ['10:55', 27, 'day', '하교까지 5시간 10분'],
    ['13:00', 56, 'day', '하교까지 3시간 5분'],
    ['16:05', 100, 'after', '오늘 수업 끝 · 하교'],
    ['18:00', 100, 'after', '오늘 수업 끝 · 하교'],
  ];
  for (const [now, pct, phase, rem] of table) {
    const v = dayBar({ bells: BELLS, count: 7, nowMin: min(now) });
    assert.equal(v.pct, pct, now);
    assert.equal(v.phase, phase, now);
    assert.equal(v.rem, rem, now);
    assert.equal(v.label, `오늘 하루 ${pct}%`);
    assert.equal(v.startText, '09:00');
    assert.equal(v.endText, '16:05');
  }
  const mid = dayBar({ bells: BELLS, count: 7, nowMin: min('09:50') });
  assert.deepEqual(mid.segments.slice(0, 3).map((s) => [s.kind, s.weight, Math.round(s.fill * 100)]), [['class', 45, 100], ['break', 10, 50], ['class', 45, 0]]);
  const lunch = dayBar({ bells: BELLS, count: 7, nowMin: min('13:00') });
  assert.equal(lunch.segments.find((s) => s.kind === 'lunch').fill, 0.5);
});

test('dayBar: 종 시간이 없거나 오늘 수업이 없으면 null (막대를 숨긴다)', () => {
  assert.equal(dayBar({ bells: null, count: 6, nowMin: 600 }), null);
  assert.equal(dayBar({ bells: BELLS, count: 0, nowMin: 600 }), null);
  assert.equal(dayBar({ bells: BELLS, count: 6, nowMin: NaN }), null);
  assert.equal(dayBar({ bells: { periods: [{ start: '10:00', end: '09:00' }] }, count: 1, nowMin: 600 }), null);
});
