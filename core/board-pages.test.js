// core/board-pages.js 시험 (칠판 쪽 넘기기, docs/design-board-pages.md). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  availablePages, createNav, normalizeNav, neighbors, goTo, stepPage, touch, goHome, autoReturn, dots, handles,
  classifyDrag, releaseDir, dragOffset, RETURN_MS, HOME, PAGE_ORDER,
} from './board-pages.js';

test('availablePages: 대기 화면은 늘 있고, 시험·D-day는 내용이 있을 때만 (표)', () => {
  const table = [
    [{}, ['main']],
    [{ hasExam: true }, ['exam', 'main']],
    [{ hasDday: true }, ['main', 'dday']],
    [{ hasExam: true, hasDday: true }, ['exam', 'main', 'dday']],
    [{ hasExam: 1, hasDday: 'yes' }, ['main']], // 참 값만 (불리언이 아니면 없음)
    [undefined, ['main']],
  ];
  for (const [input, want] of table) assert.deepEqual(availablePages(input), want, JSON.stringify(input));
  assert.deepEqual(PAGE_ORDER, ['exam', 'main', 'dday']);
  assert.equal(HOME, 'main');
});

test('neighbors·handles: 이웃 쪽과 손잡이 이름 (표)', () => {
  const all = ['exam', 'main', 'dday'];
  const table = [
    [all, 'main', 'exam', 'dday'],
    [all, 'exam', null, 'main'],
    [all, 'dday', 'main', null],
    [['main', 'dday'], 'main', null, 'dday'],
    [['exam', 'main'], 'main', 'exam', null],
    [['main'], 'main', null, null],
    [['main'], 'exam', null, null], // 목록에 없는 쪽
  ];
  for (const [pages, page, left, right] of table) assert.deepEqual(neighbors(pages, page), { left, right }, `${pages}/${page}`);
  assert.deepEqual(handles(all, 'main'), { left: { page: 'exam', label: '시험' }, right: { page: 'dday', label: 'D-day' } });
  assert.deepEqual(handles(all, 'dday'), { left: { page: 'main', label: '대기' }, right: null });
});

test('goTo·stepPage·touch: 옮길 때마다 만진 시각을 새로 센다. 없는 쪽·끝에서는 그대로', () => {
  const all = ['exam', 'main', 'dday'];
  let s = createNav(1000);
  assert.deepEqual(s, { page: 'main', actAt: 1000 });
  s = stepPage(s, all, 1, 2000);
  assert.deepEqual(s, { page: 'dday', actAt: 2000 });
  s = stepPage(s, all, 1, 3000);
  assert.deepEqual(s, { page: 'dday', actAt: 3000 }, '오른쪽 끝');
  s = stepPage(s, all, -1, 4000);
  s = stepPage(s, all, -1, 5000);
  assert.deepEqual(s, { page: 'exam', actAt: 5000 });
  assert.deepEqual(goTo(s, ['main', 'dday'], 'exam', 6000), { page: 'main', actAt: 6000 }, '없어진 쪽에 있었으면 대기 화면');
  assert.deepEqual(goTo(createNav(0), all, 'dday', 7000), { page: 'dday', actAt: 7000 });
  assert.deepEqual(touch({ page: 'dday', actAt: 1 }, 9), { page: 'dday', actAt: 9 });
  assert.deepEqual(goHome({ page: 'exam', actAt: 1 }, 50), { page: 'main', actAt: 50 });
});

test('normalizeNav: 시험이 지나 쪽이 사라지면 대기 화면으로', () => {
  assert.deepEqual(normalizeNav({ page: 'exam', actAt: 5 }, ['main', 'dday']), { page: 'main', actAt: 5 });
  const keep = { page: 'dday', actAt: 5 };
  assert.equal(normalizeNav(keep, ['main', 'dday']), keep);
  assert.deepEqual(normalizeNav(null, ['main']), { page: 'main', actAt: 0 });
  assert.deepEqual(normalizeNav({ page: '모름' }, ['main']), { page: 'main', actAt: 0 });
});

test('autoReturn: 대기 화면이 아닌 쪽에서 2분 동안 만지지 않으면 돌아온다 (표)', () => {
  const table = [
    [{ page: 'dday', actAt: 0 }, RETURN_MS - 1, 'dday'],
    [{ page: 'dday', actAt: 0 }, RETURN_MS, 'main'],
    [{ page: 'exam', actAt: 1000 }, 1000 + RETURN_MS, 'main'],
    [{ page: 'main', actAt: 0 }, RETURN_MS * 5, 'main'],
  ];
  for (const [s, now, want] of table) assert.equal(autoReturn(s, now).page, want, `${s.page} ${now}`);
  const same = { page: 'main', actAt: 0 };
  assert.equal(autoReturn(same, 10), same, '바뀌지 않으면 같은 값');
  assert.equal(RETURN_MS, 120000);
});

test('dots: 보이는 쪽만 왼쪽부터, 지금 쪽 표시', () => {
  assert.deepEqual(dots(['exam', 'main', 'dday'], 'main'), [
    { page: 'exam', label: '시험', on: false }, { page: 'main', label: '대기', on: true }, { page: 'dday', label: 'D-day', on: false },
  ]);
  assert.deepEqual(dots(['main'], 'main'), [{ page: 'main', label: '대기', on: true }]);
});

test('classifyDrag: 작은 움직임은 아직 모름, 가로가 세로의 1.5배를 넘어야 가로 (표)', () => {
  const table = [
    [0, 0, 'pending'], [10, 10, 'pending'], [13, -13, 'pending'],
    [14, 0, 'h'], [-30, 10, 'h'], [30, 20, 'v'], [30, 19, 'h'], [0, 20, 'v'], [-5, -40, 'v'],
  ];
  for (const [dx, dy, want] of table) assert.equal(classifyDrag(dx, dy), want, `${dx},${dy}`);
});

test('releaseDir: 화면 폭의 22% 넘게 끌거나 빨리 튕기면 넘긴다. 왼쪽으로 끌면 오른쪽 쪽 (표)', () => {
  const W = 1920;
  const table = [
    [-500, 1000, W, 1], [500, 1000, W, -1], [-400, 1000, W, 0], [-423, 2000, W, 1],
    [-100, 100, W, 1], // 튕기기 1px/ms
    [-30, 10, W, 0], // 튕겨도 너무 짧다
    [-100, 400, W, 0], // 느리고 짧다
    [0, 100, W, 0], [NaN, 100, W, 0], [-500, 100, 0, 0],
  ];
  for (const [dx, ms, w, want] of table) assert.equal(releaseDir(dx, ms, w), want, `${dx}/${ms}/${w}`);
});

test('dragOffset: 끝 쪽에서 더 나갈 곳이 없으면 1/3만 따라간다', () => {
  assert.equal(dragOffset(['main', 'dday'], 'main', 90), 30);
  assert.equal(dragOffset(['main', 'dday'], 'main', -90), -90);
  assert.equal(dragOffset(['main', 'dday'], 'dday', -90), -30);
  assert.equal(dragOffset(['exam', 'main', 'dday'], 'main', 90), 90);
});

test('집 인자(시험 날 시험 화면이 집): goHome·autoReturn·normalizeNav가 그 집으로 (표)', () => {
  assert.deepEqual(goHome({ page: 'main', actAt: 1 }, 50, 'exam'), { page: 'exam', actAt: 50 });
  assert.deepEqual(goHome({ page: 'main', actAt: 1 }, 50, '모름'), { page: 'main', actAt: 50 });
  const table = [
    // [상태, 지금, 집, 바뀐 쪽]
    [{ page: 'main', actAt: 0 }, 119999, 'exam', 'main'],
    [{ page: 'main', actAt: 0 }, 120000, 'exam', 'exam'],
    [{ page: 'dday', actAt: 0 }, 120000, 'exam', 'exam'],
    [{ page: 'exam', actAt: 0 }, 999999, 'exam', 'exam'],
    [{ page: 'exam', actAt: 0 }, 120000, 'main', 'main'],
  ];
  for (const [s, now, home, want] of table) assert.equal(autoReturn(s, now, home).page, want, `${s.page} ${now} ${home}`);
  assert.deepEqual(normalizeNav({ page: 'dday', actAt: 3 }, ['exam', 'main'], 'exam'), { page: 'exam', actAt: 3 });
  assert.deepEqual(normalizeNav({ page: 'dday', actAt: 3 }, ['main'], 'exam'), { page: 'main', actAt: 3 }, '집 쪽이 없으면 대기');
});
