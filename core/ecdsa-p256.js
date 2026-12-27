// ECDSA P-256 / SHA-256 서명 확인 (서버 코드 업데이트, docs/design-server-update.md 4장).
// Apps Script에는 서명을 확인하는 도구가 없다(Utilities에는 해시·RSA 서명 만들기만 있다). 그래서 학교 서버가 직접 확인하려고
// 공개된 수식(FIPS 186-4, SEC 1)대로 BigInt로 쓴 확인 함수다. 서명을 만들지는 않는다(비밀 키는 개발자 쪽 CI에만 있다).
//
// 규칙
// - 확인만 한다. 같은 값이 들어오면 같은 답이다. 시간·난수·외부 요청이 없다.
// - BigInt 리터럴(123n)을 쓰지 않는다: 이 파일은 server/core_generated.js 한 파일에 함께 들어가므로, 리터럴을 못 읽는 실행 환경이면
//   파일 전체가 깨져 서버가 멈춘다. 상수는 함수 안에서 BigInt('0x…')로 만든다. BigInt가 없으면 supported()가 false이고 확인은 false(닫힌 쪽으로 실패).
// - 모양이 틀린 입력(길이, 범위 밖 값, 곡선 위에 없는 공개키)은 모두 false.
// - 입력 바이트는 0~255 정수 배열(Uint8Array 또는 Array). Apps Script의 부호 있는 바이트(-128~127)는 부르는 쪽이 & 255로 바꿔 넘긴다.

let curveCache = null;

export function supported() {
  return typeof BigInt === 'function';
}

function curve() {
  if (curveCache !== null) return curveCache;
  const B = (hex) => BigInt('0x' + hex);
  curveCache = {
    p: B('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
    b: B('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
    n: B('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
    gx: B('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
    gy: B('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
    zero: BigInt(0),
    one: BigInt(1),
    two: BigInt(2),
    three: BigInt(3),
    four: BigInt(4),
    eight: BigInt(8),
  };
  return curveCache;
}

function isByteArray(a, len) {
  if (!a || typeof a.length !== 'number' || a.length !== len) return false;
  for (let i = 0; i < len; i++) if (!Number.isInteger(a[i]) || a[i] < 0 || a[i] > 255) return false;
  return true;
}

function toBig(bytes, from, to) {
  let hex = '';
  for (let i = from; i < to; i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return BigInt('0x' + (hex || '0'));
}

function mod(a, m) {
  const r = a % m;
  return r < curve().zero ? r + m : r;
}

function powMod(base, exp, m) {
  const c = curve();
  let result = c.one;
  let b = mod(base, m);
  let e = exp;
  while (e > c.zero) {
    if (e & c.one) result = (result * b) % m;
    b = (b * b) % m;
    e >>= c.one;
  }
  return result;
}

// m은 소수(p, n)라서 페르마의 작은 정리로 역원을 구한다
const invMod = (a, m) => powMod(a, m - curve().two, m);

// 야코비 좌표 (X, Y, Z). Z = 0이면 무한원점
function jDouble(P) {
  const c = curve();
  const p = c.p;
  if (P.z === c.zero || P.y === c.zero) return { x: c.one, y: c.one, z: c.zero };
  const delta = (P.z * P.z) % p;
  const gamma = (P.y * P.y) % p;
  const beta = (P.x * gamma) % p;
  const alpha = mod(c.three * mod(P.x - delta, p) * ((P.x + delta) % p), p); // a = -3
  const x3 = mod(alpha * alpha - c.eight * beta, p);
  const z3 = mod((P.y + P.z) * (P.y + P.z) - gamma - delta, p);
  const y3 = mod(alpha * mod(c.four * beta - x3, p) - c.eight * ((gamma * gamma) % p), p);
  return { x: x3, y: y3, z: z3 };
}

function jAdd(P, Q) {
  const c = curve();
  const p = c.p;
  if (P.z === c.zero) return Q;
  if (Q.z === c.zero) return P;
  const z1z1 = (P.z * P.z) % p;
  const z2z2 = (Q.z * Q.z) % p;
  const u1 = (P.x * z2z2) % p;
  const u2 = (Q.x * z1z1) % p;
  const s1 = (((P.y * Q.z) % p) * z2z2) % p;
  const s2 = (((Q.y * P.z) % p) * z1z1) % p;
  if (u1 === u2) return s1 === s2 ? jDouble(P) : { x: c.one, y: c.one, z: c.zero };
  const h = mod(u2 - u1, p);
  const i = (c.four * h * h) % p;
  const j = (h * i) % p;
  const r = mod(c.two * (s2 - s1), p);
  const v = (u1 * i) % p;
  const x3 = mod(r * r - j - c.two * v, p);
  const y3 = mod(r * mod(v - x3, p) - c.two * ((s1 * j) % p), p);
  const z3 = mod(((P.z + Q.z) * (P.z + Q.z) - z1z1 - z2z2) * h, p);
  return { x: x3, y: y3, z: z3 };
}

// u1·G + u2·Q (두 배수를 한 번에, 샤미르 방법)
function twoMul(u1, G, u2, Q) {
  const c = curve();
  const GQ = jAdd(G, Q);
  let R = { x: c.one, y: c.one, z: c.zero };
  const bits = Math.max(u1.toString(2).length, u2.toString(2).length);
  for (let i = bits - 1; i >= 0; i--) {
    R = jDouble(R);
    const k = BigInt(i);
    const a = (u1 >> k) & c.one;
    const b = (u2 >> k) & c.one;
    if (a === c.one && b === c.one) R = jAdd(R, GQ);
    else if (a === c.one) R = jAdd(R, G);
    else if (b === c.one) R = jAdd(R, Q);
  }
  return R;
}

// publicKey: 65바이트(0x04 || X || Y), digest: SHA-256 32바이트, signature: r || s 64바이트(WebCrypto 모양)
export function verifyP256(publicKey, digest, signature) {
  if (!supported()) return false;
  if (!isByteArray(publicKey, 65) || publicKey[0] !== 4 || !isByteArray(digest, 32) || !isByteArray(signature, 64)) return false;
  const c = curve();
  const qx = toBig(publicKey, 1, 33);
  const qy = toBig(publicKey, 33, 65);
  if (qx >= c.p || qy >= c.p) return false;
  // 공개키가 곡선 위에 있는가: y² = x³ - 3x + b (mod p)
  if (mod(qy * qy, c.p) !== mod(qx * qx * qx - c.three * qx + c.b, c.p)) return false;
  const r = toBig(signature, 0, 32);
  const s = toBig(signature, 32, 64);
  if (r <= c.zero || r >= c.n || s <= c.zero || s >= c.n) return false;
  const e = toBig(digest, 0, 32);
  const w = invMod(s, c.n);
  const u1 = (e * w) % c.n;
  const u2 = (r * w) % c.n;
  const R = twoMul(u1, { x: c.gx, y: c.gy, z: c.one }, u2, { x: qx, y: qy, z: c.one });
  if (R.z === c.zero) return false;
  const zinv = invMod(R.z, c.p);
  const x = (R.x * ((zinv * zinv) % c.p)) % c.p;
  return x % c.n === r;
}
