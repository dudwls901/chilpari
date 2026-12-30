// 데이터 이전 ② 다른 계정으로 옮기기 / 쓰던 칠팔이 가져오기 (docs/design-handover.md 4장, 5장, 10장 4·5단계).
// 옛 서버가 이전 코드(<옛 주소>#mv=<비밀>)를 내고, 새 서버가 그 코드로 옛 서버의 doPost `handover`(peek → take → done)를 불러 데이터를 직접 가져온다.
// 가져가기가 끝나면 옛 서버는 옮김 상태(MOVED_TO)가 되어 교사 함수·칠판 폴링·승인 화면에 새 주소를 알려 준다.
// 칠판 앱은 새 서버가 같은 칠판 토큰을 가졌는지 토큰을 보내지 않고 확인한 뒤(`boardKnow`, HMAC) 새 주소로 옮겨 간다.
// 이 파일은 그 규칙(코드 수명·옮김 상태·넘겨 주기 조각·boardKnow 글)만 담은 순수 함수다. 시계는 인자로 받는다.
//
// 규칙 (절대 규칙 2)
// - 데이터는 학교 서버 둘 사이(구글 웹앱 → 구글 웹앱)로만 간다. 개발자 쪽 서버·목록을 거치지 않는다.
// - 옛 서버는 이전 코드의 비밀을 저장하지 않고 SHA-256 해시만 둔다(HANDOVER_CODE). 코드는 30분, 한 번만(take 뒤 무효), 새로 내면 이전 코드 무효.
// - 코드가 틀린 요청은 10분에 20번까지 세고, 넘으면 코드를 버린다(맞혀 보기 막기).
// - 새 주소는 토큰·열쇠가 맞는 응답에만 싣는다(아무에게나 알려 주지 않는다).
// - boardKnow는 토큰 자체를 보내지 않는다: HMAC-SHA256(토큰, 'chilpari-know|<역할>|<새 주소>|<n>')만 주고받는다. HMAC 계산은 서버(Utilities)·앱(javax.crypto)이 하고,
//   여기서는 글 모양과 검사만 한다(앱과 같은 시험 벡터: tools/make-board-fixtures.mjs → android/.../contract/board-know.json).
import { constantTimeEqual } from './token.js';
import { isTeacherKeyShape } from './teacher-key.js';

export const MOVE_CODE_SEC = 1800; // 이전 코드 30분 (설계 4-1)
export const MOVE_DONE_SEC = 1800; // take 뒤 done까지 30분 (설계 4-2)
export const MOVE_FAIL_WINDOW_SEC = 600; // 틀린 코드 세는 창 10분
export const MOVE_FAIL_MAX = 20; // 10분에 20번 넘게 틀리면 코드를 버린다 (설계 9-2)
export const MOVE_CANCEL_DAYS = 7; // 옛 담당자의 [옮기기 취소]는 7일 안 (설계 4-3)
export const MOVE_KEEP_DAYS = 14; // 옛 서버를 두는 최소 기간 안내 (설계 4-3)
export const KNOW_WINDOW_SEC = 600; // boardKnow 상한: 10분에
export const KNOW_MAX = 60; // 60번 (설계 5-2)
export const MOVE_STEPS = Object.freeze(['peek', 'take', 'done']);

const SECRET_RE = /^[A-Za-z0-9_-]{32}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const NONCE_RE = /^[0-9a-f]{32}$/;
const PROOF_RE = /^[0-9a-f]{64}$/;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
// 옮김 상태에 둔 새 주소의 모양. 쓰는 곳(done)이 구글 웹앱 주소만 받으므로 읽을 때는 모양만 본다(시험용 가짜 서버는 로컬 http)
const MOVED_URL_RE = /^https?:\/\/[^\s?#"'<>\\]{3,380}\/exec$/;

export const isMoveSecret = (s) => typeof s === 'string' && SECRET_RE.test(s);
export const isKnowNonce = (s) => typeof s === 'string' && NONCE_RE.test(s);
export const isKnowProof = (s) => typeof s === 'string' && PROOF_RE.test(s);
export const isMovedUrl = (s) => typeof s === 'string' && MOVED_URL_RE.test(s);

// ---- 이전 코드 ----

// 비밀: UUID 둘(122비트씩) → 32바이트 → base64url 앞 32자(약 190비트)
export function makeMoveSecret(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('이전 코드를 만들 수 없습니다 (UUID 형식이 아님)');
  if (uuidA.toLowerCase() === uuidB.toLowerCase()) throw new Error('이전 코드를 만들 수 없습니다 (같은 UUID)');
  const hex = (uuidA + uuidB).replace(/-/g, '').toLowerCase();
  let bits = '';
  for (let i = 0; i < hex.length; i++) bits += parseInt(hex[i], 16).toString(2).padStart(4, '0');
  let out = '';
  for (let i = 0; i + 6 <= bits.length && out.length < 32; i += 6) out += B64URL[parseInt(bits.slice(i, i + 6), 2)];
  return out;
}

// 이전 코드 한 줄: <옛 서버 웹앱 주소>#mv=<비밀>
export function buildMoveCode(serverUrl, secret, isWebAppUrl) {
  if (!isWebAppUrl(serverUrl) || !isMoveSecret(secret)) return null;
  return serverUrl + '#mv=' + secret;
}

// 붙여 넣은 이전 코드 → { url, secret } 또는 null. 앞뒤 공백·줄바꿈은 떼고, 주소는 구글 웹앱(/exec)만
export function parseMoveCode(text, isWebAppUrl) {
  if (typeof text !== 'string' || text.length > 600) return null;
  const t = text.trim();
  const i = t.indexOf('#mv=');
  if (i < 0) return null;
  const url = t.slice(0, i);
  const secret = t.slice(i + 4);
  if (!isWebAppUrl(url) || !isMoveSecret(secret)) return null;
  return { url, secret };
}

// 옛 서버의 Script Properties HANDOVER_CODE: { h: SHA-256(비밀), exp: 코드 기한, state: 'wait'|'taken'|'done', to?, takenAt?, doneAt? }
export function newCodeRecord(hash, nowMs) {
  if (!HASH_RE.test(String(hash)) || !Number.isFinite(nowMs)) return null;
  return { h: hash, exp: nowMs + MOVE_CODE_SEC * 1000, state: 'wait' };
}

export function serializeCodeRecord(rec) {
  return JSON.stringify(rec);
}

export function parseCodeRecord(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  let r;
  try {
    r = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!r || typeof r !== 'object' || !HASH_RE.test(String(r.h)) || !Number.isFinite(r.exp)) return null;
  if (!['wait', 'taken', 'done'].includes(r.state)) return null;
  if (r.state !== 'wait' && (!isMovedUrl(r.to) || !Number.isFinite(r.takenAt))) return null;
  return { h: r.h, exp: r.exp, state: r.state, ...(r.state !== 'wait' ? { to: r.to, takenAt: r.takenAt } : {}), ...(r.state === 'done' && Number.isFinite(r.doneAt) ? { doneAt: r.doneAt } : {}) };
}

// 한 단계의 판정 (옛 서버). req = { step, hash: SHA-256(받은 비밀), to?: 새 서버 주소(take·done), nowMs }
// 결과 { ok: true, next: 새 기록 또는 null(그대로) } | { ok: false, error, fail: 틀린 코드로 셀까 }
//   bad_code  코드가 없거나 해시가 다름(맞혀 보기로 센다)
//   expired   코드 기한이 지남(take 전), 또는 take 뒤 30분 안에 done이 오지 않음
//   used      이미 가져간 코드(peek·take), 또는 이미 끝남
//   bad_to    done의 주소가 take한 주소와 다름
//   bad_step  모르는 단계
export function codeStep(rec, req) {
  const r = req && typeof req === 'object' ? req : {};
  if (!MOVE_STEPS.includes(r.step)) return { ok: false, error: 'bad_step', fail: false };
  if (!rec || !HASH_RE.test(String(r.hash)) || !constantTimeEqual(rec.h, r.hash)) return { ok: false, error: 'bad_code', fail: true };
  const now = r.nowMs;
  if (r.step === 'peek' || r.step === 'take') {
    if (rec.state !== 'wait') return { ok: false, error: 'used', fail: false };
    if (!(now <= rec.exp)) return { ok: false, error: 'expired', fail: false };
    if (r.step === 'peek') return { ok: true, next: null };
    if (!isMovedUrl(r.to)) return { ok: false, error: 'bad_to', fail: false };
    return { ok: true, next: { h: rec.h, exp: rec.exp, state: 'taken', to: r.to, takenAt: now } };
  }
  // done
  if (rec.state === 'done') return { ok: false, error: 'used', fail: false };
  if (rec.state !== 'taken') return { ok: false, error: 'bad_step', fail: false };
  if (r.to !== rec.to) return { ok: false, error: 'bad_to', fail: false };
  if (!(now <= rec.takenAt + MOVE_DONE_SEC * 1000)) return { ok: false, error: 'expired', fail: false };
  return { ok: true, next: { ...rec, state: 'done', doneAt: now } };
}

// 틀린 코드 세기(캐시의 시각 목록). 결과 { stamps, discard: 이제 코드를 버릴까 }
export function countFailure(stamps, nowMs) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > nowMs - MOVE_FAIL_WINDOW_SEC * 1000 && t <= nowMs);
  const next = [...recent, nowMs].slice(-MOVE_FAIL_MAX - 1);
  return { stamps: next, discard: next.length > MOVE_FAIL_MAX };
}

// 창의 상태 (옛 담당자 쪽). 비밀·해시는 싣지 않는다
//   none 코드 없음 / wait 기다림(minutesLeft) / expired 기한 지남 / taken 가져가는 중 / stalled take 뒤 30분이 지나도 done이 없음 / done 끝남
export function codeView(rec, nowMs) {
  if (!rec) return { state: 'none' };
  if (rec.state === 'wait') {
    if (!(nowMs <= rec.exp)) return { state: 'expired' };
    return { state: 'wait', minutesLeft: Math.max(1, Math.ceil((rec.exp - nowMs) / 60000)) };
  }
  if (rec.state === 'taken') return nowMs <= rec.takenAt + MOVE_DONE_SEC * 1000 ? { state: 'taken', to: rec.to, at: rec.takenAt } : { state: 'stalled', to: rec.to, at: rec.takenAt };
  return { state: 'done', to: rec.to, at: Number.isFinite(rec.doneAt) ? rec.doneAt : rec.takenAt };
}

// ---- 옮김 상태 MOVED_TO ----
// 모양: { to: 새 주소, at: ms }

export function serializeMoved(to, atMs) {
  if (!isMovedUrl(to) || !Number.isFinite(atMs)) return null;
  return JSON.stringify({ to, at: atMs });
}

export function parseMoved(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > 600) return null;
  let m;
  try {
    m = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  return m && typeof m === 'object' && isMovedUrl(m.to) && Number.isFinite(m.at) ? { to: m.to, at: m.at } : null;
}

export const canCancelMove = (moved, nowMs) => Boolean(moved) && nowMs - moved.at <= MOVE_CANCEL_DAYS * 86400000;

// 옮김 상태의 응답 (설계 4-3). 칠판 폴링은 ok: true(호출 없음 + 새 주소), 교사 함수는 moved 오류 + 새 주소
export const movedPollResponse = (to, cursor) => ({ ok: true, calls: [], moved: to, ...(Number.isInteger(cursor) && cursor >= 0 ? { cursor } : {}) });
export const movedError = (to) => ({ ok: false, error: 'moved', movedTo: to });
export const isMovedResult = (r) => Boolean(r) && r.ok === false && r.error === 'moved' && isMovedUrl(r.movedTo);

// ---- 넘겨 주기 조각 (설계 4-6, 5-4). 조각(#)은 서버로 가지 않는다 ----
const enc = (v) => encodeURIComponent(String(v));
const pos = (v) => (Number.isInteger(v) && v >= 1 && v <= 99 ? v : null);
const length = (s) => [...s].length;
const cleanText = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

function fragmentPairs(hash) {
  const h = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  if (h === '' || h.length > 600) return null;
  const out = {};
  for (const part of h.split('&')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    try {
      out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
    } catch (e) {
      return null;
    }
  }
  return out;
}

const intOf = (s) => (typeof s === 'string' && /^\d{1,2}$/.test(s) ? Number(s) : null);

// 교사용 웹: 옛 주소의 안내 화면이 여는 새 주소. 열쇠는 주소(k=), 이름·학년·반·장소는 조각. teacher가 없으면 조각 없이
export function teacherForwardUrl(to, key, teacher) {
  if (!isMovedUrl(to)) return null;
  let url = to + '?page=teacher' + (isTeacherKeyShape(key) ? '&k=' + key : '');
  const t = teacher && typeof teacher === 'object' ? teacher : null;
  const name = t ? cleanText(t.name) : '';
  if (name === '') return url;
  const parts = ['n=' + enc(name)];
  if (pos(t.grade) !== null && pos(t.class) !== null) parts.push('g=' + t.grade, 'c=' + t.class);
  const place = cleanText(t.place);
  if (place !== '') parts.push('p=' + enc(place));
  return url + '#' + parts.join('&');
}

// 새 교사용 웹이 받은 조각 → { name, grade?, class?, place? } 또는 null. nameMax·placeMax는 CONFIG의 길이
export function parseTeacherFragment(hash, nameMax, placeMax) {
  const p = fragmentPairs(hash);
  if (!p) return null;
  const name = cleanText(p.n);
  if (name === '' || length(name) > nameMax) return null;
  const out = { name };
  const g = intOf(p.g);
  const c = intOf(p.c);
  if (pos(g) !== null && pos(c) !== null) {
    out.grade = g;
    out.class = c;
  }
  const place = cleanText(p.p);
  if (place !== '' && length(place) <= placeMax) out.place = place;
  return out;
}

// 웹 보드: 옛 주소의 보드가 여는 새 주소. 토큰·학년·반은 조각으로만
export function boardForwardUrl(to, token, grade, klass) {
  if (!isMovedUrl(to) || !HASH_RE.test(String(token)) || pos(grade) === null || pos(klass) === null) return null;
  return to + '?page=board#t=' + token + '&g=' + grade + '&c=' + klass;
}

// 새 웹 보드가 받은 조각 → { token, grade, class } 또는 null
export function parseBoardFragment(hash) {
  const p = fragmentPairs(hash);
  if (!p || !HASH_RE.test(String(p.t))) return null;
  const g = intOf(p.g);
  const c = intOf(p.c);
  if (pos(g) === null || pos(c) === null) return null;
  return { token: p.t, grade: g, class: c };
}

// ---- boardKnow (설계 5-2) ----

// HMAC에 넣을 글. role: 'board'(앱이 보냄, p) | 'server'(서버가 답함, q)
export function knowMessage(role, url, n) {
  if ((role !== 'board' && role !== 'server') || typeof url !== 'string' || url === '' || !isKnowNonce(n)) return null;
  return 'chilpari-know|' + role + '|' + url + '|' + n;
}

// 서버: 받은 p가 후보 주소 중 하나로 계산한 값과 같은가. hmacHex(token, msg) → 16진수 64자.
// 결과 { ok: true, url: 맞은 주소, q } 또는 { ok: false, error: 'bad_request'|'not_ready'|'bad_proof' }
export function answerKnow({ n, p, token, urls, hmacHex }) {
  if (!isKnowNonce(n) || !isKnowProof(p)) return { ok: false, error: 'bad_request' };
  if (!HASH_RE.test(String(token))) return { ok: false, error: 'not_ready' };
  for (const url of Array.isArray(urls) ? urls : []) {
    const m = knowMessage('board', url, n);
    if (m === null) continue;
    if (constantTimeEqual(hmacHex(token, m), p)) return { ok: true, url, q: hmacHex(token, knowMessage('server', url, n)) };
  }
  return { ok: false, error: 'bad_proof' };
}

// 시각 목록 창 상한(boardKnow 10분 60번). 결과 { ok, stamps }
export function admitWindow(stamps, nowMs, windowSec, max) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > nowMs - windowSec * 1000 && t <= nowMs);
  if (recent.length >= max) return { ok: false, stamps: recent };
  return { ok: true, stamps: [...recent, nowMs] };
}

// ---- 화면 문구 ----
export const MOVE_ERROR_TEXT = Object.freeze({
  bad_code: '이전 코드가 맞지 않습니다. 이전 담당 선생님께 받은 코드를 그대로 붙여 넣어 주세요.',
  expired: '이전 코드의 시간(30분)이 지났습니다. 이전 담당 선생님께 새 코드를 받아 주세요.',
  used: '이미 쓴 이전 코드입니다. 이전 담당 선생님께 새 코드를 받아 주세요.',
  bad_to: '이 시트의 웹앱 주소가 가져오기를 시작한 주소와 다릅니다. 새 코드를 받아 처음부터 다시 해 주세요.',
  same_server: '이 시트 자신의 이전 코드입니다. 새 계정에서 만든 칠팔이 시트에 붙여 넣어 주세요.',
  unreachable: '이전 칠팔이에 닿지 못했습니다. 이전 담당 선생님 계정이 아직 있는지, 코드를 끝까지 복사했는지 확인해 주세요.',
  moved: '이전 칠팔이는 이미 다른 곳으로 옮겨졌습니다.',
  busy: '이전 칠팔이가 다른 작업 중입니다. 잠시 뒤 다시 눌러 주세요.',
  not_handover: '이전 칠팔이에서 받은 데이터가 옮기기용이 아닙니다.',
  old_server: '이전 칠팔이가 옛 버전이라 옮기기를 모릅니다. 이전 담당 선생님이 먼저 칠팔이 > 서버 업데이트를 해 주세요.',
});

export const MOVED_TEACHER_TEXT = Object.freeze({
  title: '칠팔이 주소가 바뀌었어요',
  open: '새 주소로 열기',
  shortcut: '바탕화면 아이콘이나 홈 화면 바로가기를 쓰셨다면, 새 주소에서 [바로가기 만들기]로 다시 만들어 주세요.',
});

export const MOVED_BOARD_TEXT = Object.freeze({
  title: '이 칠판의 칠팔이 주소가 바뀌었습니다',
  open: '새 주소로 열기',
  note: '누르면 새 주소에서 같은 학년·반으로 이어서 연결됩니다.',
});

export const MOVED_APPROVE_TEXT = '이 칠팔이는 새 주소로 옮겨졌습니다. 새 주소의 교사용 웹에서 칠판 연결을 승인해 주세요.';

export const MOVED_SHEET_NOTICE = Object.freeze({
  title: '새 계정으로 옮겨진 칠팔이',
  message: '이 칠팔이는 새 계정으로 옮겨졌습니다. 여기서 바꾼 것은 새 칠팔이에 반영되지 않습니다. 칠팔이 > 데이터 이전에서 상태를 볼 수 있습니다.',
});
