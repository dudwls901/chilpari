// D-day 방울의 움직임 (2026-12-31 사용자 결정, docs/design-board-pages.md 3장). 시계·DOM 없이 좌표만 다룬다.
// - 방울은 천천히 떠다니고(약한 흐름), 벽과 서로에 부딪혀 튕긴다(탄성 충돌, 면적을 무게로).
// - 끌면 손가락을 따라가고, 놓으면 끈 속도로 던져진다. 끄는 방울은 다른 방울을 밀지만 밀리지 않는다.
// - 크게(중요 표시)는 반지름 1.5배로 천천히 커진다.
// 화면은 매 그림마다 stepWorld를 부르고 body의 x·y·r로 그린다. 성능을 위해 body를 그 자리에서 고친다(같은 world를 돌려준다).
// 모션 줄이기(prefers-reduced-motion)면 화면이 drift: false로 불러 떠다니지 않고, 끌 때만 겹침을 푼다.

export const BIG_SCALE = 1.5;
export const MAX_SPEED = 170; // px/초
export const DRIFT = 7; // 흐름 세기 (px/초²)
export const DAMPING = 0.995; // 매 걸음 속도 감쇠
export const RESTITUTION = 0.9; // 부딪힘 탄성 (1 = 완전 탄성)
export const THROW_SCALE = 0.5; // 놓을 때 끈 속도의 이 비율로 던진다
export const MAX_DT = 0.04; // 한 걸음 최대 시간(초): 탭이 숨었다 돌아와도 튀지 않게

// items: [{ key, r }] (year-events bubbleItems), bigKeys: 중요 표시 key 목록, box: { w, h, top, bottom } (캔버스 px)
// 처음 자리는 고정된 규칙(가까운 일정이 가운데 쪽)으로 정해 매번 같다. 처음 속도도 key에서 정한다.
export function createWorld(items, bigKeys, box) {
  const b = { w: box.w, h: box.h, top: box.top || 0, bottom: box.bottom || box.h };
  const list = Array.isArray(items) ? items : [];
  const big = Array.isArray(bigKeys) ? bigKeys : [];
  // 처음 자리: 화면 비율에 맞춘 줄·칸에 고르게 (줄마다 수를 맞추고, 덜 찬 마지막 줄은 가운데로)
  const guess = Math.max(1, Math.ceil(Math.sqrt(list.length * (b.w / Math.max(1, b.bottom - b.top)))));
  const rows = Math.max(1, Math.ceil(list.length / guess));
  const cols = Math.max(1, Math.ceil(list.length / rows));
  const cw = b.w / cols;
  const ch = (b.bottom - b.top) / rows;
  const bodies = list.map((it, i) => {
    const h = hash(it.key);
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, list.length - row * cols);
    const col = (i % cols) + (cols - inRow) / 2;
    const isBig = big.indexOf(it.key) >= 0;
    const r = it.r * (isBig ? BIG_SCALE : 1);
    return {
      key: it.key,
      base: it.r,
      r,
      big: isBig,
      x: clamp(cw * (col + 0.5) + ((h % 41) - 20), r, b.w - r),
      y: clamp(b.top + ch * (row + 0.5) + (((h >> 6) % 31) - 15), b.top + r, b.bottom - r),
      vx: (((h >> 3) % 23) - 11) * 3,
      vy: (((h >> 9) % 19) - 9) * 3,
      seed: (h % 97) / 10,
    };
  });
  return { box: b, bodies, drag: null };
}

function clamp(v, lo, hi) {
  return hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

// 짧은 글자 해시 (정해진 값, 보안용 아님)
function hash(s) {
  let h = 2166136261;
  const t = String(s);
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function findBody(world, key) {
  for (let i = 0; i < world.bodies.length; i++) if (world.bodies[i].key === key) return world.bodies[i];
  return null;
}

// 한 걸음. dt: 초, opts: { drift: 떠다니기(기본 true) }
export function stepWorld(world, dt, opts) {
  const drift = !opts || opts.drift !== false;
  const d = Math.max(0, Math.min(MAX_DT, Number(dt) || 0));
  const b = world.box;
  const s = world.bodies;
  const dragKey = world.drag ? world.drag.key : null;
  for (let i = 0; i < s.length; i++) {
    const a = s[i];
    const target = a.base * (a.big ? BIG_SCALE : 1);
    a.r += (target - a.r) * Math.min(1, d * 8);
    if (a.key === dragKey) continue;
    if (drift) {
      a.vx += Math.sin(a.seed * 1.7 + a.y * 0.01) * DRIFT * d;
      a.vy += Math.cos(a.seed * 2.3 + a.x * 0.01) * DRIFT * d;
      a.vx *= DAMPING;
      a.vy *= DAMPING;
    } else {
      a.vx = 0;
      a.vy = 0;
    }
    const sp = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
    if (sp > MAX_SPEED) { a.vx *= MAX_SPEED / sp; a.vy *= MAX_SPEED / sp; }
    a.x += a.vx * d;
    a.y += a.vy * d;
    keepInside(a, b);
  }
  // 겹침 풀기와 탄성 충돌
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length; j++) {
      const a = s[i];
      const c = s[j];
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const min = a.r + c.r;
      if (dist >= min) continue;
      const nx = dx / dist;
      const ny = dy / dist;
      const over = min - dist;
      const ad = a.key === dragKey;
      const cd = c.key === dragKey;
      const ma = a.r * a.r;
      const mc = c.r * c.r;
      const wa = cd ? 1 : ad ? 0 : mc / (ma + mc);
      const wc = ad ? 1 : cd ? 0 : ma / (ma + mc);
      a.x -= nx * over * wa; a.y -= ny * over * wa;
      c.x += nx * over * wc; c.y += ny * over * wc;
      const rel = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
      if (rel < 0 && drift) {
        const k = (-(1 + RESTITUTION) * rel) / (1 / ma + 1 / mc);
        if (!ad) { a.vx -= (k / ma) * nx; a.vy -= (k / ma) * ny; }
        if (!cd) { c.vx += (k / mc) * nx; c.vy += (k / mc) * ny; }
      }
      if (!ad) keepInside(a, b);
      if (!cd) keepInside(c, b);
    }
  }
  return world;
}

function keepInside(a, b) {
  if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx); }
  if (a.x > b.w - a.r) { a.x = b.w - a.r; a.vx = -Math.abs(a.vx); }
  if (a.y < b.top + a.r) { a.y = b.top + a.r; a.vy = Math.abs(a.vy); }
  if (a.y > b.bottom - a.r) { a.y = b.bottom - a.r; a.vy = -Math.abs(a.vy); }
}

// 끌기 시작. x·y: 캔버스 좌표, t: ms
export function grab(world, key, x, y, t) {
  const a = findBody(world, key);
  if (!a) return world;
  world.drag = { key, ox: a.x - x, oy: a.y - y, lx: x, ly: y, lt: t, vx: 0, vy: 0 };
  a.vx = 0;
  a.vy = 0;
  return world;
}

// 끄는 중: 손가락을 따라간다(잡은 자리 그대로). 속도는 최근 움직임에서 센다
export function dragTo(world, x, y, t) {
  const g = world.drag;
  const a = g ? findBody(world, g.key) : null;
  if (!a) return world;
  const dt = Math.max(8, t - g.lt) / 1000;
  g.vx = (x - g.lx) / dt;
  g.vy = (y - g.ly) / dt;
  g.lx = x; g.ly = y; g.lt = t;
  a.x = x + g.ox;
  a.y = y + g.oy;
  keepInside(a, world.box);
  return world;
}

// 놓기: 끈 속도의 일부로 던진다
export function release(world) {
  const g = world.drag;
  const a = g ? findBody(world, g.key) : null;
  world.drag = null;
  if (!a) return world;
  a.vx = g.vx * THROW_SCALE;
  a.vy = g.vy * THROW_SCALE;
  const sp = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
  if (sp > MAX_SPEED * 2) { a.vx *= (MAX_SPEED * 2) / sp; a.vy *= (MAX_SPEED * 2) / sp; }
  return world;
}

// 중요 표시를 켜고 끈다 (반지름은 stepWorld가 천천히 맞춘다. now: true면 바로)
export function setBig(world, key, big, now) {
  const a = findBody(world, key);
  if (!a) return world;
  a.big = !!big;
  if (now) a.r = a.base * (a.big ? BIG_SCALE : 1);
  return world;
}
