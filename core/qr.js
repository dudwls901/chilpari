// QR 코드 만들기 (칠판 QR 연결의 웹 보드, 교사용 링크 창. docs/spec-board-pairing.md 10-3·11장).
// 화면 안(브라우저)에서만 그린다. 글자를 어디에도 보내지 않는다.
//
// 이 파일은 Project Nayuki의 QR Code generator library(MIT License)의 알고리즘을 이 저장소의 문법(순수 함수, 전역 상수 하나)에 맞춰
// 옮긴 것이다. 앱(android)이 쓰는 io.nayuki:qrcodegen 1.8.0과 같은 결과(버전·마스크·칸)를 내는지 시험(core/qr.test.js)이 확인한다.
//   Copyright (c) Project Nayuki. (MIT License)
//   https://www.nayuki.io/page/qr-code-generator-library
// 라이선스 전문은 저장소 맨 위의 NOTICE.md에 있다.
//
// 쓰는 법: encodeText('글자', 'M') → { version, size, ecl, mask, modules } (modules[y][x]가 참이면 검은 칸). 너무 길면 null.
// 칸 모양만 만든다. 그리는 것(캔버스 등)은 화면이 한다. 여백(조용한 구역 4칸)은 그리는 쪽이 둔다(QUIET_ZONE).

export const QUIET_ZONE = 4;
export const MIN_VERSION = 1;
export const MAX_VERSION = 40;

// 오류 정정 수준: 표의 순서(0~3)와 형식 비트
const ECL = Object.freeze({
  L: { ordinal: 0, formatBits: 1 },
  M: { ordinal: 1, formatBits: 0 },
  Q: { ordinal: 2, formatBits: 3 },
  H: { ordinal: 3, formatBits: 2 },
});
const ECL_ORDER = ['L', 'M', 'Q', 'H'];

// 버전(1~40)별 블록 하나의 오류 정정 코드워드 수. 0번 칸은 쓰지 않는다
const ECC_CODEWORDS_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
// 버전별 오류 정정 블록 수
const NUM_ERROR_CORRECTION_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

// 부호화 방식: 방식 비트와 버전 구간(1~9, 10~26, 27~40)별 글자 수 비트
const MODE = Object.freeze({
  NUMERIC: { bits: 0x1, cc: [10, 12, 14] },
  ALPHANUMERIC: { bits: 0x2, cc: [9, 11, 13] },
  BYTE: { bits: 0x4, cc: [8, 16, 16] },
});
const ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const NUMERIC_RE = /^[0-9]*$/;
const ALPHANUMERIC_RE = /^[A-Z0-9 $%*+.\/:-]*$/;

function charCountBits(mode, version) {
  return mode.cc[Math.floor((version + 7) / 17)];
}

function appendBits(val, len, bb) {
  for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
}

function getBit(x, i) {
  return ((x >>> i) & 1) !== 0;
}

// 글자 → UTF-8 바이트(0~255). 짝 없는 대리 문자는 U+FFFD로
export function utf8Bytes(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >>> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >>> 12), 0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >>> 18), 0x80 | ((c >>> 12) & 0x3f), 0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}

// 글자 하나를 조각 하나로: 숫자만 → 숫자 방식, 영문 대문자 등 45자만 → 영숫자 방식, 그 밖은 바이트(UTF-8)
function makeSegments(text) {
  if (text === '') return [];
  const bits = [];
  if (NUMERIC_RE.test(text)) {
    for (let i = 0; i < text.length; ) {
      const n = Math.min(text.length - i, 3);
      appendBits(parseInt(text.substring(i, i + n), 10), n * 3 + 1, bits);
      i += n;
    }
    return [{ mode: MODE.NUMERIC, numChars: text.length, bits }];
  }
  if (ALPHANUMERIC_RE.test(text)) {
    let i;
    for (i = 0; i + 2 <= text.length; i += 2) {
      appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45 + ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1)), 11, bits);
    }
    if (i < text.length) appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bits);
    return [{ mode: MODE.ALPHANUMERIC, numChars: text.length, bits }];
  }
  const bytes = utf8Bytes(text);
  for (const b of bytes) appendBits(b, 8, bits);
  return [{ mode: MODE.BYTE, numChars: bytes.length, bits }];
}

function totalBits(segs, version) {
  let result = 0;
  for (const seg of segs) {
    const ccbits = charCountBits(seg.mode, version);
    if (seg.numChars >= 1 << ccbits) return Infinity;
    result += 4 + ccbits + seg.bits.length;
  }
  return result;
}

// 버전 하나에서 데이터에 쓸 수 있는 칸 수(기능 칸을 뺀 것)
function numRawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function numDataCodewords(ver, ecl) {
  return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
}

// ---- 리드-솔로몬 (GF(2^8), 원시 다항식 0x11D) ----
function rsMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  const result = [];
  for (let i = 0; i < degree - 1; i++) result.push(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = rsMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = rsMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] ^= rsMultiply(coef, factor);
    });
  }
  return result;
}

function addEccAndInterleave(data, ver, ecl) {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
  const rawCodewords = Math.floor(numRawDataModules(ver) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const blocks = [];
  const divisor = rsDivisor(blockEccLen);
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, divisor);
    if (i < numShortBlocks) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
    });
  }
  return result;
}

function alignmentPositions(ver, size) {
  if (ver === 1) return [];
  const numAlign = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

// ---- 칸 그리기 ----
function makeGrid(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) row.push(false);
    rows.push(row);
  }
  return rows;
}

function buildMatrix(ver, ecl, dataCodewords, fixedMask) {
  const size = ver * 4 + 17;
  const modules = makeGrid(size);
  const isFunction = makeGrid(size);
  const setFunction = (x, y, dark) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  const drawFormatBits = (mask) => {
    const data = (ecl.formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(8, i, getBit(bits, i));
    setFunction(8, 7, getBit(bits, 6));
    setFunction(8, 8, getBit(bits, 7));
    setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, getBit(bits, i));
    setFunction(8, size - 8, true);
  };

  const drawVersion = () => {
    if (ver < 7) return;
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const color = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, color);
      setFunction(b, a, color);
    }
  };

  const drawFinder = (x, y) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFunction(xx, yy, dist !== 2 && dist !== 4);
      }
    }
  };

  const drawAlignment = (x, y) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) setFunction(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  };

  // 기능 칸: 타이밍, 찾기 무늬 3개, 정렬 무늬, 형식·버전 정보
  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);
  const align = alignmentPositions(ver, size);
  const numAlign = align.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if (!((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0))) drawAlignment(align[i], align[j]);
    }
  }
  drawFormatBits(0);
  drawVersion();

  // 데이터 칸: 오른쪽 아래부터 두 줄씩 지그재그
  const all = addEccAndInterleave(dataCodewords, ver, ecl);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bit < all.length * 8) {
          modules[y][x] = getBit(all[bit >>> 3], 7 - (bit & 7));
          bit++;
        }
      }
    }
  }

  const applyMask = (mask) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let invert;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          default: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (!isFunction[y][x] && invert) modules[y][x] = !modules[y][x];
      }
    }
  };

  const addHistory = (runLength, history) => {
    if (history[0] === 0) runLength += size; // 첫 줄 앞의 밝은 여백
    history.pop();
    history.unshift(runLength);
  };
  const countPatterns = (h) => {
    const n = h[1];
    const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
    return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
  };
  const terminateAndCount = (runColor, runLength, history) => {
    if (runColor) {
      addHistory(runLength, history);
      runLength = 0;
    }
    runLength += size; // 줄 끝의 밝은 여백
    addHistory(runLength, history);
    return countPatterns(history);
  };

  const penalty = () => {
    let result = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        let runColor = false;
        let run = 0;
        const history = [0, 0, 0, 0, 0, 0, 0];
        for (let b = 0; b < size; b++) {
          const cell = pass === 0 ? modules[a][b] : modules[b][a];
          if (cell === runColor) {
            run++;
            if (run === 5) result += PENALTY_N1;
            else if (run > 5) result++;
          } else {
            addHistory(run, history);
            if (!runColor) result += countPatterns(history) * PENALTY_N3;
            runColor = cell;
            run = 1;
          }
        }
        result += terminateAndCount(runColor, run, history) * PENALTY_N3;
      }
    }
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += PENALTY_N2;
      }
    }
    let dark = 0;
    for (const row of modules) for (const c of row) if (c) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * PENALTY_N4;
    return result;
  };

  let mask = fixedMask;
  if (mask === -1) {
    let minPenalty = Infinity;
    for (let i = 0; i < 8; i++) {
      applyMask(i);
      drawFormatBits(i);
      const p = penalty();
      if (p < minPenalty) {
        mask = i;
        minPenalty = p;
      }
      applyMask(i); // XOR이라 한 번 더 하면 되돌아간다
    }
  }
  applyMask(mask);
  drawFormatBits(mask);
  return { size, mask, modules };
}

// 글자 → QR 칸. ecl: 'L' | 'M' | 'Q' | 'H' (기본 'M'). 같은 버전 안에서 더 높은 오류 정정이 들어가면 올린다(boostEcl).
// options.mask: 0~7로 고정(시험용), 기본은 벌점이 가장 낮은 것. 실패(너무 김, 잘못된 인자)는 null
export function encodeText(text, ecl = 'M', options = {}) {
  if (typeof text !== 'string' || !Object.prototype.hasOwnProperty.call(ECL, ecl)) return null;
  const fixedMask = options && Number.isInteger(options.mask) ? options.mask : -1;
  if (fixedMask < -1 || fixedMask > 7) return null;
  const segs = makeSegments(text);
  let level = ECL[ecl];
  let version;
  let usedBits = 0;
  for (version = MIN_VERSION; ; version++) {
    usedBits = totalBits(segs, version);
    if (usedBits <= numDataCodewords(version, level) * 8) break;
    if (version >= MAX_VERSION) return null;
  }
  for (const name of ['M', 'Q', 'H']) {
    if (usedBits <= numDataCodewords(version, ECL[name]) * 8 && ECL[name].ordinal > level.ordinal) level = ECL[name];
  }
  const bb = [];
  for (const seg of segs) {
    appendBits(seg.mode.bits, 4, bb);
    appendBits(seg.numChars, charCountBits(seg.mode, version), bb);
    for (const b of seg.bits) bb.push(b);
  }
  const capacity = numDataCodewords(version, level) * 8;
  appendBits(0, Math.min(4, capacity - bb.length), bb);
  appendBits(0, (8 - (bb.length % 8)) % 8, bb);
  for (let pad = 0xec; bb.length < capacity; pad ^= 0xec ^ 0x11) appendBits(pad, 8, bb);
  const codewords = [];
  while (codewords.length * 8 < bb.length) codewords.push(0);
  bb.forEach((b, i) => {
    codewords[i >>> 3] |= b << (7 - (i & 7));
  });
  const m = buildMatrix(version, level, codewords, fixedMask);
  return { version, size: m.size, ecl: ECL_ORDER[level.ordinal], mask: m.mask, modules: m.modules };
}

// 칸을 '1'·'0' 글자 줄로 (시험·비교용)
export function toRows(qr) {
  return qr.modules.map((row) => row.map((c) => (c ? '1' : '0')).join(''));
}

// 화면에 그릴 크기: 여백 포함 칸 수와, 주어진 픽셀 안에 들어가는 정수 배율(칸이 흐려지지 않게)
// 성공: { cells, scale, px } (px = cells * scale). 칸이 픽셀보다 많으면 scale 1
export function fitScale(size, maxPx, quiet = QUIET_ZONE) {
  const cells = size + quiet * 2;
  const scale = Math.max(1, Math.floor((Number(maxPx) || 0) / cells));
  return { cells, scale, px: cells * scale };
}

// 캔버스 2D 문맥(ctx)에 그린다: 흰 바탕(여백 포함) 위에 검은 칸. ctx는 fillStyle·fillRect만 쓴다(화면이 넘겨 준다).
// 다크 화면에서도 폰 카메라가 읽도록 늘 흰 바탕·검은 칸이다. 그린 한 변의 픽셀 수를 돌려준다
export function paintQr(ctx, qr, scale, quiet = QUIET_ZONE) {
  const px = (qr.size + quiet * 2) * scale;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000000';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
  }
  return px;
}
