// core/bubble-physics.js 시험 (D-day 방울의 움직임). 정해진 입력으로 늘 같은 결과인지, 상자 밖으로 나가지 않는지, 겹침이 풀리는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, stepWorld, grab, dragTo, release, setBig, findBody, BIG_SCALE, MAX_SPEED } from './bubble-physics.js';

const BOX = { w: 1920, h: 1080, top: 130, bottom: 990 };
const items = (n) => Array.from({ length: n }, (_, i) => ({ key: `2027010${i % 10}|행사${i}`, r: 150 - i * 4 }));
const inside = (w) => w.bodies.every((a) => a.x >= a.r - 0.001 && a.x <= BOX.w - a.r + 0.001 && a.y >= BOX.top + a.r - 0.001 && a.y <= BOX.bottom - a.r + 0.001);
const overlap = (w) => {
  let worst = 0;
  for (let i = 0; i < w.bodies.length; i++) for (let j = i + 1; j < w.bodies.length; j++) {
    const a = w.bodies[i]; const b = w.bodies[j];
    worst = Math.max(worst, a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y));
  }
  return worst;
};

test('createWorld: 같은 입력이면 같은 자리, 모두 상자 안, 중요 표시는 1.5배', () => {
  const a = createWorld(items(12), ['20270101|행사1'], BOX);
  const b = createWorld(items(12), ['20270101|행사1'], BOX);
  assert.deepEqual(a, b);
  assert.ok(inside(a));
  assert.equal(findBody(a, '20270101|행사1').r, 146 * BIG_SCALE);
  assert.equal(findBody(a, '20270101|행사1').big, true);
  assert.equal(findBody(a, '20270100|행사0').big, false);
  assert.deepEqual(createWorld([], [], BOX).bodies, []);
});

test('stepWorld: 오래 돌려도 상자 밖으로 나가지 않고, 속도 상한을 넘지 않으며, 겹침이 거의 없다', () => {
  const w = createWorld(items(14), [], BOX);
  for (let i = 0; i < 1800; i++) stepWorld(w, 1 / 60); // 30초
  assert.ok(inside(w));
  assert.ok(w.bodies.every((a) => Math.hypot(a.vx, a.vy) <= MAX_SPEED + 1e-9));
  assert.ok(overlap(w) < 30, `겹침 ${overlap(w)}px`);
  assert.ok(w.bodies.some((a) => Math.hypot(a.vx, a.vy) > 1), '떠다닌다');
});

test('stepWorld: 모션 줄이기(drift false)면 움직이지 않고 겹침만 푼다', () => {
  const w = createWorld([{ key: 'a', r: 100 }, { key: 'b', r: 100 }], [], BOX);
  w.bodies[0].x = 900; w.bodies[0].y = 500; w.bodies[1].x = 950; w.bodies[1].y = 500;
  for (let i = 0; i < 20; i++) stepWorld(w, 1 / 60, { drift: false });
  assert.ok(overlap(w) < 1);
  const before = JSON.stringify(w.bodies.map((a) => [a.x, a.y]));
  for (let i = 0; i < 20; i++) stepWorld(w, 1 / 60, { drift: false });
  assert.equal(JSON.stringify(w.bodies.map((a) => [a.x, a.y])), before, '겹침이 없으면 그대로');
});

test('stepWorld: 큰 dt(탭이 숨었다 돌아옴)도 한 걸음 0.04초로 자른다', () => {
  const w = createWorld([{ key: 'a', r: 100 }], [], BOX);
  const a = w.bodies[0];
  a.x = 960; a.y = 560; a.vx = 100; a.vy = 0;
  stepWorld(w, 30);
  assert.ok(a.x - 960 <= 100 * 0.04 + 1);
});

test('끌기: 손가락을 따라가고 다른 방울을 밀며, 놓으면 끈 방향으로 던져진다', () => {
  const w = createWorld([{ key: 'a', r: 100 }, { key: 'b', r: 100 }], [], BOX);
  const [a, b] = w.bodies;
  a.x = 500; a.y = 500; b.x = 760; b.y = 500;
  grab(w, 'a', 510, 500, 0);
  dragTo(w, 610, 500, 100);
  assert.equal(a.x, 600, '잡은 자리 그대로 따라간다');
  stepWorld(w, 1 / 60);
  assert.equal(a.x, 600, '끄는 방울은 밀리지 않는다');
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) >= 200 - 0.001 && b.x > 780, '다른 방울이 밀린다');
  dragTo(w, 710, 500, 200);
  release(w);
  assert.equal(w.drag, null);
  assert.ok(a.vx > 0 && a.vy === 0, '오른쪽으로 던져진다');
  assert.equal(a.vx, MAX_SPEED * 2, '던지는 속도는 상한의 2배까지');
});

test('끌기: 상자 밖으로 끌어도 상자 안에 머문다. 없는 방울은 무시', () => {
  const w = createWorld([{ key: 'a', r: 100 }], [], BOX);
  grab(w, 'a', w.bodies[0].x, w.bodies[0].y, 0);
  dragTo(w, -500, 5000, 50);
  assert.ok(inside(w));
  assert.equal(grab(w, '없음', 0, 0, 0).drag.key, 'a');
  release(w);
  assert.equal(release(w).drag, null);
});

test('setBig: 켜면 천천히 1.5배가 되고, now면 바로', () => {
  const w = createWorld([{ key: 'a', r: 100 }], [], BOX);
  setBig(w, 'a', true);
  assert.equal(w.bodies[0].r, 100);
  for (let i = 0; i < 120; i++) stepWorld(w, 1 / 60);
  assert.ok(Math.abs(w.bodies[0].r - 150) < 0.5);
  setBig(w, 'a', false, true);
  assert.equal(w.bodies[0].r, 100);
});
