// 백업 파일 암호화·풀기 (docs/design-handover.md 6-1·6-2, 10장 3단계).
// 시트의 `데이터 이전` 창(브라우저) 안에서만 돈다. 비밀번호와 평문 묶음은 창 메모리에만 있고 서버·시트·로그로 가지 않는다.
//
// 방식: PBKDF2-SHA256(무작위 소금 16바이트, 600,000번) → AES-256-GCM(무작위 12바이트 iv).
// 파일은 JSON 한 덩어리: { format, v, school, at, kdf: { name, hash, iter }, salt, iv, data }
//   - 학교 이름과 백업한 날짜만 평문(파일을 고를 때 알아보라고). 이 머리 부분은 AES-GCM의 추가 인증 데이터(AAD)로 묶어, 고치면 풀리지 않는다.
//   - salt·iv·data는 base64.
// WebCrypto(subtle)와 무작위 바이트(randomBytes)는 인자로 받는다: 브라우저는 window.crypto, Node 시험은 crypto.webcrypto.
// 학교 서버(Apps Script)에도 이 파일이 묶여 들어가지만 서버는 부르지 않는다(WebCrypto가 없다).
export const BACKUP_FORMAT = 'chilpari-backup';
export const BACKUP_VERSION = 1;
export const KDF_ITER = 600000;
export const KDF_ITER_MIN = 100000; // 이보다 적은 반복으로 만든 파일은 받지 않는다(약한 파일)
export const KDF_ITER_MAX = 5000000; // 파일이 큰 반복 수로 창을 멈추게 하지 못하게
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
export const FILE_MAX_CHARS = 3000000; // 묶음 상한(1MB)의 base64 + 머리. 이보다 큰 파일은 읽지 않는다
export const FILE_EXT = '.chilpari';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Uint8Array → base64 (덧붙임 = 포함)
export function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

// base64 → Uint8Array, 모양이 틀리면 null
export function fromBase64(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n = (B64.indexOf(text[i]) << 18) | (B64.indexOf(text[i + 1]) << 12) | ((text[i + 2] === '=' ? 0 : B64.indexOf(text[i + 2])) << 6) | (text[i + 3] === '=' ? 0 : B64.indexOf(text[i + 3]));
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

// 비밀번호 검사. 결과 { ok: true } 또는 { ok: false, error: 'short'|'long'|'mismatch' }, 숫자만이면 weak: true(막지는 않음)
export function checkPassword(password, again) {
  const p = typeof password === 'string' ? password : '';
  if ([...p].length < PASSWORD_MIN) return { ok: false, error: 'short' };
  if (p.length > PASSWORD_MAX) return { ok: false, error: 'long' };
  if (again !== undefined && p !== again) return { ok: false, error: 'mismatch' };
  return { ok: true, weak: /^\d+$/.test(p) };
}

export const PASSWORD_ERROR_TEXT = Object.freeze({
  short: '비밀번호는 8자 이상으로 정해 주세요.',
  long: '비밀번호가 너무 깁니다(200자까지).',
  mismatch: '두 번 넣은 비밀번호가 다릅니다.',
});
export const PASSWORD_WEAK_TEXT = '숫자만 쓴 비밀번호는 맞히기 쉽습니다. 글자와 숫자를 섞어 주세요.';
export const PASSWORD_NOTE = '이 비밀번호를 잊으면 백업 파일을 열 수 없습니다. 개발자도 열 수 없습니다. 생일·전화번호는 쓰지 마세요.';

// AAD로 쓰는 머리 글자: 키 순서를 고정한다
function headerText(h) {
  return JSON.stringify([h.format, h.v, h.school, h.at, h.kdf.name, h.kdf.hash, h.kdf.iter]);
}

async function deriveKey(subtle, password, salt, iter, usage) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

// 암호화. 결과: 파일 글자(JSON)
//   subtle: WebCrypto SubtleCrypto, randomBytes(n): Uint8Array, text: 평문(묶음 JSON), password, school: 학교 이름(평문으로 남음), at: ISO 시각
//   iter: 반복 수(시험에서만 바꾼다)
export async function encryptBackup({ subtle, randomBytes, text, password, school, at, iter = KDF_ITER }) {
  const pw = checkPassword(password);
  if (!pw.ok) throw new Error(PASSWORD_ERROR_TEXT[pw.error]);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = { format: BACKUP_FORMAT, v: BACKUP_VERSION, school: String(school || '').slice(0, 60), at: String(at || ''), kdf: { name: 'PBKDF2', hash: 'SHA-256', iter } };
  const key = await deriveKey(subtle, password, salt, iter, 'encrypt');
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(headerText(header)) }, key, new TextEncoder().encode(text));
  return JSON.stringify({ ...header, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(sealed)) });
}

// 파일 머리만 읽기(비밀번호 없이, 고른 파일이 맞는지 보이려고).
// 결과 { ok: true, header: { school, at, iter }, parts } 또는 { ok: false, error: 'not_backup'|'newer'|'unsupported'|'damaged'|'too_big' }
export function readBackupHeader(fileText) {
  if (typeof fileText !== 'string') return { ok: false, error: 'not_backup' };
  if (fileText.length > FILE_MAX_CHARS) return { ok: false, error: 'too_big' };
  let o;
  try {
    o = JSON.parse(fileText);
  } catch (e) {
    return { ok: false, error: 'not_backup' };
  }
  if (o === null || typeof o !== 'object' || Array.isArray(o) || o.format !== BACKUP_FORMAT) return { ok: false, error: 'not_backup' };
  if (!Number.isInteger(o.v)) return { ok: false, error: 'unsupported' };
  if (o.v > BACKUP_VERSION) return { ok: false, error: 'newer' };
  if (o.v < 1) return { ok: false, error: 'unsupported' };
  const k = o.kdf;
  if (!k || k.name !== 'PBKDF2' || k.hash !== 'SHA-256' || !Number.isInteger(k.iter)) return { ok: false, error: 'unsupported' };
  if (k.iter < KDF_ITER_MIN || k.iter > KDF_ITER_MAX) return { ok: false, error: 'unsupported' };
  if (typeof o.school !== 'string' || typeof o.at !== 'string') return { ok: false, error: 'damaged' };
  const salt = fromBase64(o.salt);
  const iv = fromBase64(o.iv);
  const data = fromBase64(o.data);
  if (!salt || salt.length !== 16 || !iv || iv.length !== 12 || !data || data.length < 17) return { ok: false, error: 'damaged' };
  return { ok: true, header: { school: o.school, at: o.at, iter: k.iter }, parts: { header: { format: o.format, v: o.v, school: o.school, at: o.at, kdf: { name: k.name, hash: k.hash, iter: k.iter } }, salt, iv, data } };
}

// 풀기. 결과 { ok: true, text, header } 또는 { ok: false, error: readBackupHeader의 오류 | 'bad_password' }
// AES-GCM은 비밀번호가 틀린 것과 파일이 고쳐진 것을 구별하지 못한다: 둘 다 'bad_password'(문구가 둘 다 말한다)
export async function decryptBackup({ subtle, fileText, password }) {
  const read = readBackupHeader(fileText);
  if (!read.ok) return read;
  const { header, salt, iv, data } = read.parts;
  let plain;
  try {
    const key = await deriveKey(subtle, typeof password === 'string' ? password : '', salt, header.kdf.iter, 'decrypt');
    plain = await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(headerText(header)) }, key, data);
  } catch (e) {
    return { ok: false, error: 'bad_password' };
  }
  return { ok: true, text: new TextDecoder().decode(plain), header: read.header };
}

export const BACKUP_ERROR_TEXT = Object.freeze({
  not_backup: '칠팔이 백업 파일이 아닙니다. 이름이 .chilpari로 끝나는 파일을 골라 주세요.',
  newer: '더 새 칠팔이에서 만든 백업 파일입니다. 이 시트의 칠팔이를 먼저 서버 업데이트해 주세요.',
  unsupported: '이 칠팔이가 읽을 수 없는 백업 파일 형식입니다.',
  damaged: '백업 파일이 손상됐습니다.',
  too_big: '파일이 너무 큽니다. 칠팔이 백업 파일이 맞는지 확인해 주세요.',
  bad_password: '비밀번호가 틀렸거나 파일이 바뀌었습니다. 비밀번호를 다시 확인해 주세요.',
});

// 내려받을 파일 이름: `칠팔이 백업 <학교> <YYYY-MM-DD>.chilpari`. 파일 이름에 못 쓰는 글자는 뺀다
export function backupFileName(school, atIso) {
  const d = new Date(Date.parse(atIso) + 9 * 3600 * 1000); // 한국 날짜
  const ymd = Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  const name = String(school || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 40);
  return ['칠팔이 백업', name, ymd].filter((x) => x !== '').join(' ') + FILE_EXT;
}
