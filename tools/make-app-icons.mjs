// 칠팔이 아이콘을 하나의 SVG(assets/icon/chilpari.svg)에서 만든다 (2026-12-28, 그림은 2026-12-30·2026-12-31 바꿈).
// 사용:
//   node tools/make-app-icons.mjs           아래 파일을 모두 다시 만든다
//   node tools/make-app-icons.mjs --check   파일이 이 스크립트의 결과와 같은지만 검사한다(시험이 부른다)
//
// 만드는 것:
//   public-site/icon/chilpari-120.png(구글 OAuth 로고), chilpari-192.png, chilpari-512.png, chilpari.ico(16·32·48·256)
//     공개 페이지 /icon/에 올라가 교사용 웹·보드 탭 아이콘과 바로가기 아이콘이 된다(server/ScreenUpdate.js의 appIconUrls_).
//   android/app/src/main/res/drawable/ic_launcher_{background,foreground,monochrome}.xml
//     앱 적응형 아이콘의 세 층. SVG의 path d를 그대로 옮긴다(안드로이드 pathData와 문법이 같다).
//   android/app/src/main/res/drawable/ic_notification.xml
//     알림 작은 아이콘(상시 알림 등). 단색 층과 같은 모양을 앞 그림 크기로 잘라 24dp에 채운다.
//
// SVG는 안드로이드 적응형 아이콘 캔버스(108x108) 좌표로 그린다. viewBox는 보이는 영역 72x72(18~90)이다.
//   <rect id="background" .../>     웹 아이콘의 둥근 네모 바탕. 앱에서는 이 색으로 108 캔버스 전체를 칠한다(런처가 모양을 자른다).
//   <g id="foreground" fill="...">  앞 그림. path만 쓰고(fill, fill-opacity, fill-rule) 선(stroke)은 쓰지 않는다.
//                                   모두 안전 영역(가운데 지름 66dp 원) 안에 있어야 한다(시험이 본다).
// 단색(테마 아이콘) 층은 앞 그림의 모양을 그대로 쓰고 색만 흰색으로 둔다(런처가 알파만 쓴다).
//
// 래스터는 외부 패키지 없이 이 파일의 스캔라인으로 그린다(같은 입력이면 같은 바이트). PNG·ICO 인코더도 node:zlib만 쓴다.
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SVG_PATH = join(ROOT, 'assets', 'icon', 'chilpari.svg');
export const ICON_DIR = join(ROOT, 'public-site', 'icon');
export const ANDROID_DRAWABLE_DIR = join(ROOT, 'android', 'app', 'src', 'main', 'res', 'drawable');
export const PNG_SIZES = [120, 192, 512]; // 120: 구글 OAuth 동의 화면 로고(docs/oauth-verification.md)
export const ICO_SIZES = [16, 32, 48, 256];
export const CANVAS = 108; // 적응형 아이콘 캔버스(dp)
export const SAFE_RADIUS = 33; // 안전 영역 반지름(dp)

// ---------- SVG 읽기(이 아이콘에 쓰는 만큼만) ----------

const attrOf = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
};

function parseColor(s) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(s ?? '');
  if (!m) throw new Error(`색은 #RRGGBB로 적는다: ${s}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}

// { viewBox: [x, y, w, h], background: { x, y, width, height, rx, color, hex }, foreground: [{ d, color, hex, opacity, evenOdd }] }
export function parseIconSvg(text) {
  const svgTag = text.match(/<svg\b[^>]*>/)?.[0];
  if (!svgTag) throw new Error('svg 태그가 없다');
  const viewBox = attrOf(svgTag, 'viewBox').trim().split(/[\s,]+/).map(Number);
  const bgTag = text.match(/<rect\b[^>]*\sid="background"[^>]*\/>/)?.[0];
  if (!bgTag) throw new Error('<rect id="background"/>가 없다');
  const num = (t, n, d = 0) => (attrOf(t, n) == null ? d : Number(attrOf(t, n)));
  const bgHex = attrOf(bgTag, 'fill').toUpperCase();
  const background = {
    x: num(bgTag, 'x'), y: num(bgTag, 'y'), width: num(bgTag, 'width'), height: num(bgTag, 'height'),
    rx: num(bgTag, 'rx'), color: parseColor(bgHex), hex: bgHex,
  };
  const g = text.match(/<g\b[^>]*\sid="foreground"[^>]*>([\s\S]*?)<\/g>/);
  if (!g) throw new Error('<g id="foreground">가 없다');
  const gTag = g[0].match(/<g\b[^>]*>/)[0];
  if (/\sstroke=/.test(g[0])) throw new Error('앞 그림에는 선(stroke)을 쓰지 않는다');
  const foreground = [...g[1].matchAll(/<path\b[^>]*\/>/g)].map(([tag]) => {
    const hex = (attrOf(tag, 'fill') ?? attrOf(gTag, 'fill')).toUpperCase();
    return {
      d: attrOf(tag, 'd').replace(/\s+/g, ' ').trim(),
      color: parseColor(hex),
      hex,
      opacity: num(tag, 'fill-opacity', 1),
      evenOdd: attrOf(tag, 'fill-rule') === 'evenodd',
    };
  });
  if (!foreground.length) throw new Error('앞 그림에 path가 없다');
  return { viewBox, background, foreground };
}

// ---------- path를 꺾은선으로 ----------

const BEZIER_STEPS = 24;

function arcToPoints(x1, y1, rx, ry, phiDeg, largeArc, sweep, x2, y2, out) {
  // SVG 명세 F.6의 끝점 → 중심 변환
  if (rx === 0 || ry === 0) { out.push([x2, y2]); return; }
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((Math.abs(dt) / (2 * Math.PI)) * 96));
  for (let i = 1; i <= steps; i++) {
    const t = t1 + (dt * i) / steps;
    if (i === steps) { out.push([x2, y2]); break; }
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    out.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
}

// path d → 닫힌 꺾은선들 [[x, y], ...][] (SVG 좌표 그대로). M L H V C S Q T A Z와 소문자(상대)를 읽는다.
export function flattenPath(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const polys = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0, cmd = '', lastCtrl = null, lastCmd = '';
  let i = 0;
  const n = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const start = () => { cur = [[x, y]]; polys.push(cur); };
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    const x0 = x, y0 = y;
    for (let s = 1; s <= BEZIER_STEPS; s++) {
      const t = s / BEZIER_STEPS, mt = 1 - t;
      cur.push([
        mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * ex,
        mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * ey,
      ]);
    }
    lastCtrl = [x2, y2];
    x = ex; y = ey;
  };
  const quad = (qx, qy, ex, ey) => {
    cubic(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey);
    lastCtrl = [qx, qy];
  };
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      x = sx; y = sy; cur = null; lastCtrl = null; lastCmd = 'Z';
      continue;
    }
    if (C !== 'M' && !cur) start();
    switch (C) {
      case 'M':
        x = ox + n(); y = oy + n(); sx = x; sy = y; start();
        cmd = rel ? 'l' : 'L';
        lastCtrl = null;
        break;
      case 'L': x = ox + n(); y = oy + n(); cur.push([x, y]); lastCtrl = null; break;
      case 'H': x = (rel ? x : 0) + n(); cur.push([x, y]); lastCtrl = null; break;
      case 'V': y = (rel ? y : 0) + n(); cur.push([x, y]); lastCtrl = null; break;
      case 'C': { const a = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()]; cubic(...a); break; }
      case 'S': {
        const r1 = lastCtrl && 'CS'.includes(lastCmd) ? [2 * x - lastCtrl[0], 2 * y - lastCtrl[1]] : [x, y];
        const a = [ox + n(), oy + n(), ox + n(), oy + n()];
        cubic(r1[0], r1[1], ...a);
        break;
      }
      case 'Q': { const a = [ox + n(), oy + n(), ox + n(), oy + n()]; quad(...a); break; }
      case 'T': {
        const q = lastCtrl && 'QT'.includes(lastCmd) ? [2 * x - lastCtrl[0], 2 * y - lastCtrl[1]] : [x, y];
        quad(q[0], q[1], ox + n(), oy + n());
        break;
      }
      case 'A': {
        const rx = n(), ry = n(), rot = n(), la = n(), sw = n(), ex = ox + n(), ey = oy + n();
        arcToPoints(x, y, rx, ry, rot, !!la, !!sw, ex, ey, cur);
        x = ex; y = ey; lastCtrl = null;
        break;
      }
      default:
        throw new Error(`읽지 못하는 path 명령: ${cmd}`);
    }
    lastCmd = C;
  }
  return polys.filter((p) => p.length > 2);
}

function roundRectPolys({ x, y, width: w, height: h, rx }) {
  const r = Math.min(rx, w / 2, h / 2);
  return flattenPath(`M${x + r},${y} H${x + w - r} A${r},${r} 0 0 1 ${x + w},${y + r} V${y + h - r} A${r},${r} 0 0 1 ${x + w - r},${y + h} H${x + r} A${r},${r} 0 0 1 ${x},${y + h - r} V${y + r} A${r},${r} 0 0 1 ${x + r},${y} Z`);
}

// ---------- 래스터(스캔라인, 세로 16줄 표본 · 가로는 정확한 겹친 길이) ----------

const SUB = 16;

function coverage(polys, evenOdd, n, map) {
  const cov = new Float64Array(n * n);
  const edges = [];
  for (const poly of polys) {
    for (let k = 0; k < poly.length; k++) {
      const [ax, ay] = map(poly[k]);
      const [bx, by] = map(poly[(k + 1) % poly.length]);
      if (ay === by) continue;
      edges.push(ay < by ? { y0: ay, y1: by, x0: ax, x1: bx, w: 1 } : { y0: by, y1: ay, x0: bx, x1: ax, w: -1 });
    }
  }
  const xs = [];
  for (let row = 0; row < n * SUB; row++) {
    const yy = (row + 0.5) / SUB;
    const py = Math.floor(yy);
    xs.length = 0;
    for (const e of edges) {
      if (yy < e.y0 || yy >= e.y1) continue;
      xs.push([e.x0 + ((yy - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), e.w]);
    }
    if (!xs.length) continue;
    xs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let wind = 0;
    for (let k = 0; k < xs.length - 1; k++) {
      wind += xs[k][1];
      const inside = evenOdd ? (wind & 1) === 1 : wind !== 0;
      if (!inside) continue;
      const a = Math.max(0, xs[k][0]), b = Math.min(n, xs[k + 1][0]);
      if (b <= a) continue;
      for (let px = Math.floor(a); px < b && px < n; px++) {
        const len = Math.min(b, px + 1) - Math.max(a, px);
        if (len > 0) cov[py * n + px] += len / SUB;
      }
    }
  }
  return cov;
}

// 아이콘(웹: viewBox 영역, 둥근 네모 바탕)을 n x n RGBA로
export function renderIcon(n, icon = loadIcon()) {
  const [vx, vy, vw, vh] = icon.viewBox;
  const map = ([x, y]) => [((x - vx) / vw) * n, ((y - vy) / vh) * n];
  const layers = [
    { polys: roundRectPolys(icon.background), evenOdd: false, color: icon.background.color, opacity: 1 },
    ...icon.foreground.map((p) => ({ polys: flattenPath(p.d), evenOdd: p.evenOdd, color: p.color, opacity: p.opacity })),
  ];
  // 미리 곱한(premultiplied) 색으로 겹친다
  const acc = new Float64Array(n * n * 4);
  for (const L of layers) {
    const cov = coverage(L.polys, L.evenOdd, n, map);
    for (let p = 0; p < n * n; p++) {
      const a = Math.min(1, cov[p]) * L.opacity;
      if (a <= 0) continue;
      const o = p * 4;
      for (let c = 0; c < 3; c++) acc[o + c] = (L.color[c] / 255) * a + acc[o + c] * (1 - a);
      acc[o + 3] = a + acc[o + 3] * (1 - a);
    }
  }
  const out = Buffer.alloc(n * n * 4);
  for (let p = 0; p < n * n; p++) {
    const o = p * 4;
    const a = acc[o + 3];
    for (let c = 0; c < 3; c++) out[o + c] = a > 0 ? Math.round(Math.min(1, acc[o + c] / a) * 255) : 0;
    out[o + 3] = Math.round(Math.min(1, a) * 255);
  }
  return out;
}

// ---------- PNG·ICO ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function encodePng(n, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) {
    raw[y * (n * 4 + 1)] = 0; // 필터 없음
    rgba.copy(raw, y * (n * 4 + 1) + 1, y * n * 4, (y + 1) * n * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// PNG를 담은 ICO (윈도우 비스타 이후)
export function encodeIco(pngs) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, o + 4); // 면
    dir.writeUInt16LE(32, o + 6); // 비트
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([head, dir, ...pngs.map((p) => p.png)]);
}

// ---------- 안드로이드 벡터 ----------

const XML_HEAD = '<?xml version="1.0" encoding="utf-8"?>\n';
const GENERATED = 'tools/make-app-icons.mjs가 assets/icon/chilpari.svg에서 만든 파일이다. 손으로 고치지 말고 SVG를 고친 뒤 다시 만든다.';

function vector(comment, paths, { size = CANVAS, viewport = [0, 0, CANVAS] } = {}) {
  const body = paths
    .map((p) => {
      const attrs = [`android:fillColor="${p.fill}"`];
      if (p.alpha != null && p.alpha !== 1) attrs.push(`android:fillAlpha="${p.alpha}"`);
      if (p.evenOdd) attrs.push('android:fillType="evenOdd"');
      attrs.push(`android:pathData="${p.d}"`);
      return `    <path\n        ${attrs.join('\n        ')} />`;
    })
    .join('\n');
  const [vx, vy, vs] = viewport;
  const inner = vx || vy
    ? `    <group\n        android:translateX="${-vx}"\n        android:translateY="${-vy}">\n${body.replace(/^/gm, '    ')}\n    </group>`
    : body;
  return `${XML_HEAD}<!-- ${comment}\n     ${GENERATED} -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="${size}dp"\n    android:height="${size}dp"\n    android:viewportWidth="${vs}"\n    android:viewportHeight="${vs}">\n${inner}\n</vector>\n`;
}

export const NOTIFICATION_DP = 24; // 알림 작은 아이콘 크기(dp)

// 앞 그림을 꼭 감싸는 정사각형 [x, y, 한 변] (108 캔버스 좌표, 정수로 바깥쪽 올림, 둘레 1 여백).
// 알림 작은 아이콘은 적응형 아이콘처럼 안전 여백이 없어 앞 그림만 잘라 24dp에 채운다.
export function foregroundBox(icon = loadIcon()) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of icon.foreground) {
    for (const poly of flattenPath(p.d)) {
      for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
  }
  const side = Math.ceil(Math.max(x1 - x0, y1 - y0)) + 2;
  return [Math.floor((x0 + x1) / 2 - side / 2), Math.floor((y0 + y1) / 2 - side / 2), side];
}

// { 파일 이름: 문자열 } (res/drawable/ 아래)
export function buildAndroidDrawables(icon = loadIcon()) {
  const fg = icon.foreground.map((p) => ({ fill: p.hex, alpha: p.opacity, evenOdd: p.evenOdd, d: p.d }));
  return {
    'ic_launcher_background.xml': vector('칠팔이 앱 아이콘의 바탕 층(108dp 전체, 런처가 모양을 자른다).', [
      { fill: icon.background.hex, d: `M0,0 H${CANVAS} V${CANVAS} H0 Z` },
    ]),
    'ic_launcher_foreground.xml': vector('칠팔이 앱 아이콘의 앞 층. 안전 영역(가운데 지름 66dp) 안에 그린다.', fg),
    'ic_launcher_monochrome.xml': vector('칠팔이 앱 아이콘의 단색 층(테마 아이콘). 앞 층과 같은 모양이고 런처가 알파만 쓴다.', fg.map((p) => ({ ...p, fill: '#FFFFFF' }))),
    'ic_notification.xml': vector('칠팔이 알림 작은 아이콘(상태 표시줄). 앞 그림만 잘라 24dp에 채우고 시스템이 알파만 쓴다.', fg.map((p) => ({ ...p, fill: '#FFFFFF' })), {
      size: NOTIFICATION_DP, viewport: foregroundBox(icon),
    }),
  };
}

// ---------- 묶기 ----------

export function loadIcon() {
  return parseIconSvg(readFileSync(SVG_PATH, 'utf8'));
}

// { 파일 이름: Buffer } (public-site/icon/ 아래)
export function buildIcons(icon = loadIcon()) {
  const files = {};
  for (const n of PNG_SIZES) files[`chilpari-${n}.png`] = encodePng(n, renderIcon(n, icon));
  files['chilpari.ico'] = encodeIco(ICO_SIZES.map((n) => ({ size: n, png: encodePng(n, renderIcon(n, icon)) })));
  return files;
}

// { 저장소 안 절대 경로: Buffer }
export function buildAll(icon = loadIcon()) {
  const out = {};
  for (const [name, buf] of Object.entries(buildIcons(icon))) out[join(ICON_DIR, name)] = buf;
  for (const [name, xml] of Object.entries(buildAndroidDrawables(icon))) out[join(ANDROID_DRAWABLE_DIR, name)] = Buffer.from(xml, 'utf8');
  return out;
}

function main() {
  const check = process.argv.includes('--check');
  let bad = 0;
  for (const [path, buf] of Object.entries(buildAll())) {
    const rel = relative(ROOT, path);
    if (check) {
      let cur = null;
      try { cur = readFileSync(path); } catch { cur = null; }
      if (!cur || !cur.equals(buf)) { console.error(`다름: ${rel} (node tools/make-app-icons.mjs)`); bad++; }
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, buf);
      console.log(`생성: ${rel} (${buf.length}바이트)`);
    }
  }
  if (bad) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
