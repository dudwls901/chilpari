// 보드 토큰과 연결 코드 (docs/spec-poc1.md 5-2, 5-4). 해시 함수는 인자로 받는다(환경에 의존하지 않기 위해).
// 토큰 평문은 저장하지 않는다. 저장하는 것은 해시뿐이다.

export const ERROR_BAD_TOKEN = 'bad_token';

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

// 무작위 UUID 2개(Utilities.getUuid())로 토큰을 만든다: 소문자 16진수 64자
export function makeToken(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) {
    if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('토큰을 만들 수 없습니다 (UUID 형식이 아님)');
  }
  if (uuidA === uuidB) throw new Error('토큰을 만들 수 없습니다 (같은 UUID)');
  return (uuidA + uuidB).replace(/-/g, '').toLowerCase();
}

// sha256Hex: 글자 → 소문자 16진수 64자
export function hashToken(token, sha256Hex) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new Error('토큰 형식이 맞지 않습니다');
  const h = sha256Hex(token);
  if (typeof h !== 'string' || !HASH_RE.test(h)) throw new Error('해시를 만들 수 없습니다');
  return h;
}

// 길이가 같을 때 모든 글자를 비교한다(맞는 앞부분을 시간차로 알아내지 못하게)
export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 요청으로 받은 토큰이 저장된 해시와 맞는지. 토큰이 없거나 틀리거나, 저장된 해시가 없으면(연결 코드 전) bad_token
export function verifyToken(token, storedHash, sha256Hex) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { ok: false, error: ERROR_BAD_TOKEN };
  if (typeof storedHash !== 'string' || !HASH_RE.test(storedHash)) return { ok: false, error: ERROR_BAD_TOKEN };
  return constantTimeEqual(hashToken(token, sha256Hex), storedHash) ? { ok: true } : { ok: false, error: ERROR_BAD_TOKEN };
}

// 연결 코드 = 서버 주소 + '#' + 토큰. '#' 뒤는 주소창에서 서버로 보내지지 않는다.
export function makeConnectionCode(serverUrl, token) {
  if (typeof serverUrl !== 'string' || !/^https:\/\/[^\s#]+$/.test(serverUrl)) throw new Error('서버 주소가 올바르지 않습니다 (웹앱을 먼저 배포해야 합니다)');
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new Error('토큰 형식이 맞지 않습니다');
  return `${serverUrl}#${token}`;
}

export function parseConnectionCode(code) {
  const text = typeof code === 'string' ? code.trim() : '';
  const at = text.lastIndexOf('#');
  if (at < 0) return { ok: false, error: 'bad_code' };
  const serverUrl = text.slice(0, at);
  const token = text.slice(at + 1);
  if (!/^https:\/\/[^\s#]+$/.test(serverUrl) || !TOKEN_RE.test(token)) return { ok: false, error: 'bad_code' };
  return { ok: true, serverUrl, token };
}

// 화면에 보여 줄 가린 표시: 토큰 앞 4자만
export function maskConnectionCode(code) {
  const parsed = parseConnectionCode(code);
  return parsed.ok ? `${parsed.serverUrl.slice(0, 24)}…#${parsed.token.slice(0, 4)}${'•'.repeat(8)}` : '(올바르지 않은 코드)';
}
