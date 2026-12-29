// 칠팔이 아이콘(바로가기·탭 아이콘)을 만든다 (2026-12-28, docs/design-teacher-shortcut.md).
// 사용:
//   node tools/make-app-icons.mjs           public-site/icon/의 PNG·ICO를 다시 만든다
//   node tools/make-app-icons.mjs --check   파일이 이 스크립트의 결과와 같은지만 검사한다(시험이 부른다)
//
// 그림: 주황(교사용 웹·보드의 포인트 색 #F2531F) 둥근 네모 위에 흰 점 하나와 퍼지는 고리 둘(호출 신호).
// 외부 그림·글꼴 없이 도형의 거리로만 그린다(같은 입력이면 같은 바이트). PNG·ICO 인코더도 외부 패키지 없이 node:zlib만 쓴다.
// 공개 페이지에 그대로 올라간다(tools/build-public-pages.mjs, /icon/). 주소는 server/ScreenUpdate.js가 SCREEN_PAGE_URL에서 만든다.
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ICON_DIR = join(ROOT, 'public-site', 'icon');
export const PNG_SIZES = [192, 512];
export const ICO_SIZES = [16, 32, 48, 256];
export const ORANGE = [242, 83, 31];
// 그림의 비율(한 변 = 1). 앱 아이콘(android/.../ic_launcher_foreground.xml)도 같은 값을 쓴다(시험이 맞춰 본다).
export const SHAPE = Object.freeze({ dot: 0.115, ring1: 0.235, ring1Half: 0.035, ring1Alpha: 0.9, ring2: 0.345, ring2Half: 0.03, ring2Alpha: 0.55 });
const WHITE = [255, 255, 255];

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// 한 점의 색: [r, g, b, a] (0~255)
function shade(x, y, n) {
  const c = n / 2;
  const u = (x - c) / n; // -0.5 ~ 0.5
  const v = (y - c) / n;
  const px = 1 / n; // 한 화소의 크기(단위: 한 변)
  // 둥근 네모(모서리 반지름 0.22)의 거리
  const r = 0.22;
  const qx = Math.abs(u) - (0.5 - r);
  const qy = Math.abs(v) - (0.5 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  const bgA = clamp01(0.5 - outside / px);
  if (bgA === 0) return [0, 0, 0, 0];
  const d = Math.hypot(u, v);
  const cover = (dist) => clamp01(0.5 - dist / px); // dist < 0 이면 안
  const dot = cover(d - SHAPE.dot);
  const ring1 = cover(Math.abs(d - SHAPE.ring1) - SHAPE.ring1Half) * SHAPE.ring1Alpha;
  const ring2 = cover(Math.abs(d - SHAPE.ring2) - SHAPE.ring2Half) * SHAPE.ring2Alpha;
  const w = Math.max(dot, ring1, ring2);
  const rgb = ORANGE.map((o, i) => Math.round(o + (WHITE[i] - o) * w));
  return [rgb[0], rgb[1], rgb[2], Math.round(bgA * 255)];
}

// n x n RGBA (4x4 표본으로 부드럽게)
export function renderIcon(n) {
  const out = Buffer.alloc(n * n * 4);
  const S = 4;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const p = shade(x + (sx + 0.5) / S, y + (sy + 0.5) / S, n);
          r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3];
        }
      }
      const i = (y * n + x) * 4;
      out[i] = a ? Math.round(r / a) : 0;
      out[i + 1] = a ? Math.round(g / a) : 0;
      out[i + 2] = a ? Math.round(b / a) : 0;
      out[i + 3] = Math.round(a / (S * S));
    }
  }
  return out;
}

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

// { 파일 이름: Buffer }
export function buildIcons() {
  const files = {};
  for (const n of PNG_SIZES) files[`chilpari-${n}.png`] = encodePng(n, renderIcon(n));
  files['chilpari.ico'] = encodeIco(ICO_SIZES.map((n) => ({ size: n, png: encodePng(n, renderIcon(n)) })));
  return files;
}

function main() {
  const check = process.argv.includes('--check');
  const files = buildIcons();
  let bad = 0;
  for (const [name, buf] of Object.entries(files)) {
    const path = join(ICON_DIR, name);
    if (check) {
      let cur = null;
      try { cur = readFileSync(path); } catch { cur = null; }
      if (!cur || !cur.equals(buf)) { console.error(`다름: public-site/icon/${name} (node tools/make-app-icons.mjs)`); bad++; }
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, buf);
      console.log(`생성: public-site/icon/${name} (${buf.length}바이트)`);
    }
  }
  if (bad) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
