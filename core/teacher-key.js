// 교사용 링크 열쇠 (docs/spec-board-pairing.md 9장, 2026-12-21 결정).
// 교사용 링크 = <서버주소>?page=teacher&k=<열쇠>. 열쇠를 가진 사람이 교사 화면의 서버 함수를 부를 수 있다.
// 학교 공통 열쇠 하나이고 교사 개인 인증·가입은 없다. 열쇠는 학교 서버의 Script Properties(TEACHER_KEY)에만 둔다.
// 화면용 묶음에도 들어간다(모양 검사·안내 문구·열쇠 고르기). 비교(verifyTeacherKey)는 서버만 쓴다.
import { constantTimeEqual } from './token.js';

export const ERROR_BAD_KEY = 'bad_key';
// 32바이트를 URL 안전 base64(덧붙임 없음)로 쓴 43자. 무작위 비트는 UUID 2개(v4, 각 122비트)라 244비트다.
export const TEACHER_KEY_LENGTH = 43;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function isTeacherKeyShape(key) {
  return typeof key === 'string' && KEY_RE.test(key);
}

// 바이트 배열(0~255) → URL 안전 base64, 덧붙임(=) 없음
export function toBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8) | (i + 2 < bytes.length ? bytes[i + 2] : 0);
    const chars = i + 1 >= bytes.length ? 2 : i + 2 >= bytes.length ? 3 : 4;
    for (let j = 0; j < chars; j++) out += B64URL[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

// 무작위 UUID 2개(Utilities.getUuid())로 열쇠를 만든다. 같은 UUID 둘이면 거부한다.
export function makeTeacherKey(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) {
    if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('교사용 열쇠를 만들 수 없습니다 (UUID 형식이 아님)');
  }
  if (uuidA.toLowerCase() === uuidB.toLowerCase()) throw new Error('교사용 열쇠를 만들 수 없습니다 (같은 UUID)');
  const hex = (uuidA + uuidB).replace(/-/g, '').toLowerCase();
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return toBase64Url(bytes);
}

// 서버 검사. stored: Script Properties의 TEACHER_KEY(없으면 null).
// - 서버에 열쇠가 한 번도 만들어지지 않았으면(이행, 9-1) 열쇠 없이 통과한다: { ok: true, open: true }
// - 서버의 값이 망가졌으면(모양이 틀림) 아무도 통과시키지 않는다(관리자가 메뉴로 다시 만든다)
// - 받은 열쇠의 모양이 틀리거나 값이 다르면 bad_key. 없음·모양·값을 구분하지 않는다
export function verifyTeacherKey(given, stored) {
  if (stored === null || stored === undefined || stored === '') return { ok: true, open: true };
  if (!isTeacherKeyShape(stored)) return { ok: false, error: ERROR_BAD_KEY };
  if (!isTeacherKeyShape(given)) return { ok: false, error: ERROR_BAD_KEY };
  return constantTimeEqual(given, stored) ? { ok: true, open: false } : { ok: false, error: ERROR_BAD_KEY };
}

// 교사용 링크. serverUrl은 웹앱 주소(https://…/exec)
export function buildTeacherLink(serverUrl, key) {
  if (!isWebAppUrl(serverUrl)) throw new Error('웹앱 주소가 올바르지 않습니다');
  if (!isTeacherKeyShape(key)) throw new Error('교사용 열쇠 형식이 맞지 않습니다');
  return `${serverUrl}?page=teacher&k=${key}`;
}

// 배포된 웹앱 주소 모양: https://script.google.com/…/exec (물음표·샵·공백 없음). /dev(시험 주소)는 받지 않는다.
export function isWebAppUrl(url) {
  return typeof url === 'string' && url.length <= 300 && /^https:\/\/script\.google\.com\/[^\s?#]+\/exec$/.test(url);
}

// 화면: 주소의 열쇠(서버가 모양을 확인해 끼워 준 값, 없으면 '')와 이 기기에 기억된 열쇠로 쓸 열쇠를 고른다.
// required: 서버에 열쇠가 있는가(없으면 이행 중이라 열쇠 없이 쓴다).
// 결과 { state: 'ok', key, store } | { state: 'missing' }. store면 화면이 이 기기에 기억한다(주소의 열쇠가 새것일 때).
export function resolvePageKey(urlKey, storedKey, required) {
  if (isTeacherKeyShape(urlKey)) return { state: 'ok', key: urlKey, store: urlKey !== storedKey, fromUrl: true };
  if (isTeacherKeyShape(storedKey)) return { state: 'ok', key: storedKey, store: false, fromUrl: false };
  if (!required) return { state: 'ok', key: '', store: false, fromUrl: false };
  return { state: 'missing' };
}

export const KEY_MISSING_TEXT = '교사용 링크로 열어 주세요. 학교 관리자에게 링크를 받을 수 있습니다.';
export const KEY_BAD_TEXT = '교사용 링크로 다시 열어 주세요. 링크가 바뀌었으면 학교 관리자에게 새 링크를 받아 주세요.';
export const KEY_BOOKMARK_TEXT = '이 링크를 즐겨찾기(또는 홈 화면에 추가)해 두세요. 다음에도 이 링크로 열면 됩니다.';

export function isBadKeyResult(result) {
  return Boolean(result) && result.ok === false && result.error === ERROR_BAD_KEY;
}
