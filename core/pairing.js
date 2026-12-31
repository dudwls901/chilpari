// 칠판 QR 연결 (docs/spec-board-pairing.md 4~6장, 2026-12-21 결정).
// 칠판이 pairStart(h, 학년, 반)로 요청을 만들고, 교사용 웹(2026-12-24부터 기본: 기다리는 요청 카드·QR 찍기)이나 승인 화면이 pairInfo·pairDecide로 승인·거절하고,
// 칠판이 pairClaim(r, s)로 결과(승인이면 토큰)를 받는다. 이 파일은 그 사이의 모양 검사·상태 전이·상한·만료·연결 기록 줄만 다룬다.
// 캐시·Properties·시계·난수는 인자로 받는다(서버는 server/Pairing.js). 화면용 묶음에도 들어간다(기다리는 요청 목록 읽기, QR 글자 읽기, 화면 문구).
import { constantTimeEqual } from './token.js';

export const STATE = Object.freeze({ WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected' });
export const WAIT_SEC = 600; // 요청은 10분
export const DONE_SEC = 120; // 승인·거절 뒤 2분 (끊긴 칠판이 같은 S로 다시 받을 수 있게)
export const START_LIMIT = 30; // pairStart: 10분에 30건 (학교당)
export const START_WINDOW_SEC = 600;
export const MAX_BAD_SECRET = 5; // S 틀림 5번이면 요청을 지운다
export const LOG_MAX = 50; // 연결 기록 최근 50건
export const LOG_MAX_BYTES = 8000; // Script Properties 값 하나 9KB 안
export const NAME_MAX = 20; // 기록에 남기는 교사 이름
export const GRADE_MAX = 6;
export const CLASS_MAX = 99;

const R_RE = /^[A-Za-z0-9]{16}$/;
const CHECK_RE = /^[0-9]{4}$/;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;
const R_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // 62자

export function isRequestId(r) {
  return typeof r === 'string' && R_RE.test(r);
}

export function isCheck(c) {
  return typeof c === 'string' && CHECK_RE.test(c);
}

// h와 S는 16진수 64자(대문자도 받는다). 맞으면 소문자로, 아니면 null
export function normalizeHex64(v) {
  return typeof v === 'string' && HEX64_RE.test(v) ? v.toLowerCase() : null;
}

// 16진수 글자 → 바이트 배열(0~255)
export function hexToBytes(hex) {
  const out = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

// 무작위 바이트(0~255)로 요청번호 R(62자 중 16자, 약 95비트)을 만든다. 치우치지 않게 248 이상은 버린다(248 = 62 × 4).
// 쓸 바이트가 모자라면 null (서버가 새 바이트로 다시 부른다)
export function makeRequestId(bytes) {
  let out = '';
  for (const b of bytes) {
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error('바이트가 아닙니다');
    if (b >= 248) continue;
    out += R_ALPHABET[b % 62];
    if (out.length === 16) return out;
  }
  return null;
}

// 무작위 바이트 2개씩 묶어(0~65535) 60000 미만이면 10000으로 나눈 나머지: 확인 숫자 4자리 글자. 모자라면 null
export function makeCheck(bytes) {
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i] * 256 + bytes[i + 1];
    if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error('바이트가 아닙니다');
    if (n < 60000) return String(n % 10000).padStart(4, '0');
  }
  return null;
}

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};

export function validClass(grade, klass) {
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || g > GRADE_MAX || c === null || c < 1 || c > CLASS_MAX) return null;
  return { grade: g, class: c };
}

// pairStart 인자: h가 16진수 64자가 아니면 bad_request, 학년 1~6·반 1~99 정수가 아니면 bad_class
export function validateStartArgs(h, grade, klass) {
  const hash = normalizeHex64(h);
  if (hash === null) return { ok: false, error: 'bad_request' };
  const gc = validClass(grade, klass);
  if (gc === null) return { ok: false, error: 'bad_class' };
  return { ok: true, h: hash, grade: gc.grade, class: gc.class };
}

// pairStart 상한: 최근 10분 안의 시각(ms) 목록. 넘으면 busy. 들어가면 지금 시각을 더한 목록
export function admitStart(stamps, now) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > now - START_WINDOW_SEC * 1000 && t <= now);
  if (recent.length >= START_LIMIT) return { ok: false, error: 'busy', stamps: recent };
  return { ok: true, stamps: [...recent, now] };
}

export function parseStamps(raw) {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((t) => Number.isFinite(t)) : [];
  } catch (e) {
    return [];
  }
}

// 새 요청. now는 ms
export function newEntry({ h, check, grade, class: klass, now }) {
  return { h, check, grade, class: klass, state: STATE.WAITING, bad: 0, createdAt: now, expiresAt: now + WAIT_SEC * 1000 };
}

// 캐시에서 읽은 글자 → 살아 있는 요청 또는 null(없음·깨짐·만료)
export function parseEntry(raw, now) {
  let e;
  try {
    e = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  if (e === null || typeof e !== 'object') return null;
  if (normalizeHex64(e.h) === null || !isCheck(e.check) || validClass(e.grade, e.class) === null) return null;
  if (!Object.values(STATE).includes(e.state) || !Number.isInteger(e.bad) || e.bad < 0) return null;
  if (!Number.isFinite(e.expiresAt) || now >= e.expiresAt) return null;
  return e;
}

// 캐시에 둘 남은 초(올림, 1 이상)
export function ttlSec(entry, now) {
  return Math.max(1, Math.ceil((entry.expiresAt - now) / 1000));
}

// S가 h와 맞는지. sha256Bytes(바이트 배열) / sha256Text(글자) → 소문자 16진수 64자.
// 정식은 S 원본 32바이트의 해시이고, 안전망으로 16진수 글자의 해시도 받는다(설계 5-2a).
export function secretMatches(s, h, sha256Bytes, sha256Text) {
  const secret = normalizeHex64(s);
  const hash = normalizeHex64(h);
  if (secret === null || hash === null) return false;
  const a = constantTimeEqual(String(sha256Bytes(hexToBytes(secret))).toLowerCase(), hash);
  const b = constantTimeEqual(String(sha256Text(secret)).toLowerCase(), hash);
  return a || b;
}

// pairClaim의 전이. entry: 살아 있는 요청 또는 null. secretOk: S가 맞나.
// 결과 { response, next } — next: 'keep'(바꾸지 않음) | 'delete' | 새 요청(저장할 값)
// 승인 응답의 토큰은 서버가 붙인다(response.needsToken).
export function claim(entry, secretOk) {
  if (entry === null) return { response: { ok: false, error: 'not_found' }, next: 'keep' };
  if (!secretOk) {
    const bad = entry.bad + 1;
    if (bad >= MAX_BAD_SECRET) return { response: { ok: false, error: 'bad_secret' }, next: 'delete' };
    return { response: { ok: false, error: 'bad_secret' }, next: { ...entry, bad } };
  }
  if (entry.state === STATE.WAITING) return { response: { ok: true, state: STATE.WAITING }, next: 'keep' };
  if (entry.state === STATE.REJECTED) return { response: { ok: true, state: STATE.REJECTED }, next: 'keep' };
  return { response: { ok: true, state: STATE.APPROVED, grade: entry.grade, class: entry.class }, next: 'keep', needsToken: true };
}

// pairInfo: 대기 중인 요청만 보여 준다(이미 처리됐으면 not_found)
export function info(entry, now, schoolName) {
  if (entry === null || entry.state !== STATE.WAITING) return { ok: false, error: 'not_found' };
  return { ok: true, schoolName: typeof schoolName === 'string' ? schoolName : '', grade: entry.grade, class: entry.class, check: entry.check, expiresInSec: Math.max(0, Math.floor((entry.expiresAt - now) / 1000)) };
}

// pairDecide의 전이: 대기 → 승인됨|거절됨(2분). 결정은 한 번뿐이다.
export function decide(entry, decision, now) {
  if (decision !== 'approve' && decision !== 'reject') return { ok: false, error: 'bad_decision' };
  if (entry === null || entry.state !== STATE.WAITING) return { ok: false, error: 'not_found' };
  const state = decision === 'approve' ? STATE.APPROVED : STATE.REJECTED;
  return { ok: true, entry: { ...entry, state, decidedAt: now, expiresAt: now + DONE_SEC * 1000 }, response: { ok: true, decision, grade: entry.grade, class: entry.class } };
}

// 기록에 남길 교사 이름: 글자가 아니면 '', 제어 문자를 빼고 앞뒤 공백을 지우고 20자까지
export function cleanName(name) {
  if (typeof name !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return Array.from(name.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, NAME_MAX).join('').trim();
}

// 한국 시각(+09:00, 서머타임 없음) 분 단위: '2026-12-21T09:12+09:00'
export function kstMinute(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}+09:00`;
}

// 연결 기록 한 줄. 학생 정보·토큰·열쇠·S·R은 넣지 않는다
export function logLine(entry, decision, now, name) {
  const line = { at: kstMinute(now), grade: entry.grade, class: entry.class, check: entry.check, result: decision === 'approve' ? 'approved' : 'rejected' };
  const by = cleanName(name);
  if (by !== '') line.by = by;
  return line;
}

function isLogLine(l) {
  return l !== null && typeof l === 'object' && typeof l.at === 'string' && validClass(l.grade, l.class) !== null && isCheck(l.check) && (l.result === 'approved' || l.result === 'rejected') && (l.by === undefined || typeof l.by === 'string');
}

export function parseLog(raw) {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isLogLine) : [];
  } catch (e) {
    return [];
  }
}

export function utf8Length(text) {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 새 줄을 맨 앞에 더한다. 최근 50건, 직렬화가 8000바이트를 넘으면 오래된 것부터 버린다. 결과는 저장할 글자
export function appendLog(list, line) {
  const next = [line, ...list].slice(0, LOG_MAX);
  let text = JSON.stringify(next);
  while (next.length > 1 && utf8Length(text) > LOG_MAX_BYTES) {
    next.pop();
    text = JSON.stringify(next);
  }
  return { list: next, text };
}

// 시트 메뉴 `칠판 연결 기록 보기`에 보일 줄들
export function formatLog(list) {
  if (list.length === 0) return '아직 연결 기록이 없습니다.';
  return list
    .map((l) => `${l.at.slice(0, 10)} ${l.at.slice(11, 16)}  ${l.grade}학년 ${l.class}반  확인 ${l.check}  ${l.result === 'approved' ? '승인' : '거절'}${l.by ? `  (${l.by})` : ''}`)
    .join('\n');
}

// pairStart가 쓸 수 있는지: 교사 열쇠, 토큰 평문(해시와 맞아야), 웹앱 주소
// tokenHashOk: 평문의 해시가 저장된 해시와 같은가(서버가 계산)
export function readiness({ teacherKey, token, tokenHashOk, url }) {
  const missing = [];
  if (typeof teacherKey !== 'string' || teacherKey === '') missing.push('teacher_key');
  if (normalizeHex64(token) === null || !tokenHashOk) missing.push('board_token');
  if (typeof url !== 'string' || url === '') missing.push('url');
  return { ok: missing.length === 0, missing };
}

export function approveUrl(serverUrl, r) {
  return `${serverUrl}?page=approve&r=${r}`;
}

// pairClasses: 학생 탭의 학급 목록 → 번호 쌍만(학년 1~6·반 1~99 밖은 뺀다, pairStart가 받지 않으므로)
export function classPairs(classes) {
  return classes.filter((c) => validClass(c.grade, c.class) !== null).map((c) => ({ grade: c.grade, class: c.class }));
}

// ---- 기다리는 요청 목록 (교사용 웹 안에서 승인, 2026-12-24 결정) ----
// 캐시는 키를 나열할 수 없어서, pairStart가 잠금 안에서 요청번호와 만료 시각을 목록(캐시 PAIR_INDEX)에 더해 둔다.
// 목록은 안내용 색인일 뿐이고 상태의 기준은 요청 자체(PAIR:<R>)다. 교사용 웹은 pairInfo(열쇠)로 이 목록을 읽는다.
export const INDEX_MAX = START_LIMIT; // 10분에 30건이 상한이라 목록도 30개를 넘지 않는다

function isIndexItem(v) {
  return v !== null && typeof v === 'object' && isRequestId(v.r) && Number.isFinite(v.exp);
}

// 캐시의 글자 → 아직 살아 있는 [{ r, exp }]. 깨졌으면 []
export function parseIndex(raw, now) {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((it) => isIndexItem(it) && it.exp > now).map((it) => ({ r: it.r, exp: it.exp })) : [];
  } catch (e) {
    return [];
  }
}

// 새 요청을 더한다(같은 R은 바꾼다). 지난 것은 버리고 최근 INDEX_MAX개만
export function indexAdd(list, r, exp, now) {
  const alive = list.filter((it) => it.exp > now && it.r !== r);
  return [...alive, { r, exp }].slice(-INDEX_MAX);
}

export function indexRemove(list, r) {
  return list.filter((it) => it.r !== r);
}

// 캐시에 둘 남은 초: 가장 늦게 끝나는 요청까지(1 이상)
export function indexTtlSec(list, now) {
  const last = list.reduce((m, it) => Math.max(m, it.exp), now);
  return Math.max(1, Math.ceil((last - now) / 1000));
}

// pairInfo(열쇠)의 목록: rows는 [{ r, entry }](entry는 parseEntry를 거친 값 또는 null).
// 대기 중인 것만, 최근 것이 앞. S의 해시(h)·틀린 횟수는 내보내지 않는다
export function pendingList(rows, now) {
  return rows
    .filter((row) => isRequestId(row.r) && row.entry !== null && row.entry.state === STATE.WAITING)
    .sort((a, b) => (b.entry.createdAt || 0) - (a.entry.createdAt || 0))
    .map((row) => ({
      r: row.r,
      grade: row.entry.grade,
      class: row.entry.class,
      check: row.entry.check,
      expiresInSec: Math.max(0, Math.floor((row.entry.expiresAt - now) / 1000)),
      ageSec: Number.isFinite(row.entry.createdAt) ? Math.max(0, Math.floor((now - row.entry.createdAt) / 1000)) : 0,
    }));
}

// ---- 화면(승인 화면·교사 화면)이 쓰는 것 ----

// 교사용 웹: pairInfo(열쇠) 응답 → { kind: 'list', requests } | { kind: 'unsupported' }(목록을 모르는 이전 서버) | { kind: 'bad_key' } | { kind: 'error' }
// 요청 하나하나도 모양을 다시 본다(화면에 그리는 글자는 숫자·학년·반뿐)
export function readPendingList(res) {
  if (!res || typeof res !== 'object') return { kind: 'error' };
  if (res.ok === true) {
    if (!Array.isArray(res.requests)) return { kind: 'unsupported' };
    const requests = res.requests
      .filter((q) => q !== null && typeof q === 'object' && isRequestId(q.r) && isCheck(q.check) && validClass(q.grade, q.class) !== null)
      .slice(0, INDEX_MAX)
      .map((q) => ({ r: q.r, grade: Number(q.grade), class: Number(q.class), check: q.check, expiresInSec: Number.isFinite(q.expiresInSec) ? q.expiresInSec : WAIT_SEC }));
    return { kind: 'list', requests };
  }
  if (res.error === 'bad_key') return { kind: 'bad_key' };
  if (res.error === 'not_found') return { kind: 'unsupported' }; // 이전 서버는 빈 요청번호에 not_found로 답한다
  return { kind: 'error' };
}

// 교사용 웹이 목록을 다시 묻는 간격(ms). 화면이 가려져 있으면 묻지 않는다(null).
// 보통 5초, 화면을 만진 지 10분이 넘으면 20초, 실패하면 두 배씩(10·20·40초, 최대 60초)
export const LIST_POLL_MS = 5000;
export const LIST_IDLE_POLL_MS = 20000;
export const LIST_IDLE_AFTER_MS = 600000;
export const LIST_MAX_BACKOFF_MS = 60000;
export function listPollDelay({ visible, idleMs, failures }) {
  if (!visible) return null;
  const base = Number.isFinite(idleMs) && idleMs >= LIST_IDLE_AFTER_MS ? LIST_IDLE_POLL_MS : LIST_POLL_MS;
  const f = Number.isInteger(failures) && failures > 0 ? Math.min(failures, 4) : 0;
  return Math.min(LIST_MAX_BACKOFF_MS, base * 2 ** f);
}

// 교사용 웹의 카메라로 읽은 QR 글자 → 요청번호 R 또는 null.
// 칠판 QR은 `<서버주소>?page=approve&r=<R>`이다. 주소 안의 r 값만 꺼내고(주소로 이동하지 않는다), R 16자만 받는다
export function requestIdFromScan(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (t.length > 2000) return null;
  if (isRequestId(t)) return t;
  const m = /[?&]r=([A-Za-z0-9]{16})(?:$|[&#])/.exec(t);
  if (m === null || !/[?&]page=approve(?:$|[&#])/.test(t)) return null;
  return m[1];
}

export function classLabel(grade, klass) {
  return `${grade}학년 ${klass}반`;
}

// 승인 화면 제목: '샘플중학교 1학년 3반 칠판 연결 요청' (학교 이름이 없으면 빼고)
export function requestTitle(schoolName, grade, klass) {
  const school = typeof schoolName === 'string' && schoolName.trim() !== '' ? `${schoolName.trim()} ` : '';
  return `${school}${classLabel(grade, klass)} 칠판 연결 요청`;
}

// '4827' → '4 8 2 7'
export function spacedCheck(check) {
  return isCheck(check) ? check.split('').join(' ') : '';
}

// 남은 시간 한 줄
export function remainingText(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '곧 끝납니다';
  const m = Math.ceil(sec / 60);
  return `${m}분 안에 승인하세요`;
}

// 카메라를 켜지 못한 까닭(getUserMedia가 거절한 오류의 name) → 안내 글의 TEXT 열쇠 (2026-12-31 현장: 찍기가 말없이 멈춘 듯 보였다)
// 권한 거부(NotAllowedError)는 사람이 거부한 것인지 화면(iframe)이 막은 것인지 오류로 가를 수 없어 둘 다 적은 SCAN_DENIED를 쓴다.
const SCAN_ERROR_KEYS = Object.freeze({
  NotAllowedError: 'SCAN_DENIED',
  PermissionDeniedError: 'SCAN_DENIED',
  SecurityError: 'SCAN_BLOCKED',
  NotFoundError: 'SCAN_NO_CAMERA',
  DevicesNotFoundError: 'SCAN_NO_CAMERA',
  OverconstrainedError: 'SCAN_NO_CAMERA',
  NotReadableError: 'SCAN_BUSY',
  TrackStartError: 'SCAN_BUSY',
  AbortError: 'SCAN_BUSY',
});
export function scanErrorKey(err) {
  const name = err && typeof err.name === 'string' ? err.name : '';
  return Object.prototype.hasOwnProperty.call(SCAN_ERROR_KEYS, name) ? SCAN_ERROR_KEYS[name] : 'SCAN_DENIED';
}
// 카메라를 켜 달라고 한 뒤 이 시간 안에 켜지지도 거절되지도 않으면 SCAN_STALLED를 보인다(허용 창이 가려졌거나 브라우저가 답하지 않음)
export const SCAN_START_WAIT_MS = 10000;

export const TEXT = Object.freeze({
  // 교사용 웹 안 승인 카드 (2026-12-24)
  WAITING_TITLE: (label) => `${label} 칠판이 연결을 기다립니다`,
  CARD_HINT: '칠판 앞에서, 칠판에 뜬 숫자와 같을 때만 승인하세요.',
  TAKEN: '이 요청은 끝났습니다(다른 선생님이 처리했거나 10분이 지남).',
  SCAN_BUTTON: '칠판 QR 찍기',
  SCAN_GUIDE: '칠판에 뜬 QR을 네모 안에 비추세요.',
  SCAN_UNSUPPORTED: '이 브라우저는 카메라 찍기를 못 해요. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_DENIED: '카메라를 쓸 수 없습니다. 카메라 허용을 거부했다면 주소창 왼쪽의 자물쇠(사이트 설정) → 카메라 → 허용으로 바꾸고 이 화면을 새로 고친 뒤 다시 누르세요. 허용을 묻는 창이 뜨지 않았다면 이 화면에서는 브라우저가 카메라를 막는 것입니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_BLOCKED: '이 화면에서는 브라우저가 카메라를 막습니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_NO_CAMERA: '이 기기에서 카메라를 찾지 못했습니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_BUSY: '카메라를 다른 앱이 쓰고 있습니다. 그 앱을 닫고 다시 누르거나, 이 화면 위에 뜨는 요청 카드로 승인하세요.',
  SCAN_STALLED: '카메라가 켜지지 않습니다. 브라우저 위쪽에 카메라 허용을 묻는 창이 있으면 [허용]을 누르세요. 그래도 안 되면 이 화면 위에 뜨는 요청 카드로 승인하세요.',
  SCAN_NOT_OURS: '칠팔이 칠판 연결 QR이 아닙니다.',
  SCAN_TIMEOUT: 'QR을 찾지 못했습니다. 다시 찍거나 위 요청 카드로 승인하세요.',
  SCAN_CLOSE: '닫기',
  CHECK_HINT: '칠판 화면의 숫자와 같은지 확인하세요',
  WARN: '지금 그 칠판 앞에 있을 때만 승인하세요. 메시지로 받은 링크는 승인하지 마세요.',
  NO_KEY: '교사용 웹에서 승인하세요. 평소 여는 교사용 링크(단톡방·즐겨찾기)를 열면 맨 위에 이 칠판의 연결 요청이 몇 초 안에 뜹니다.',
  NO_KEY_AGAIN: '이 브라우저에는 교사용 링크가 열린 적이 없어 여기서는 승인할 수 없습니다. 교사용 웹의 `칠판 QR 찍기`로 찍어도 됩니다.',
  BAD_KEY: '교사용 링크가 바뀌었습니다. 학교 관리자에게 새 링크를 받아 연 뒤 QR을 다시 찍어 주세요.',
  GONE: '이 연결 요청은 끝났습니다(10분이 지났거나 이미 처리됨). 칠판에 뜬 새 QR을 찍어 주세요.',
  FAIL: '학교 서버에 닿지 못했습니다. 잠시 뒤 다시 시도하세요.',
  APPROVED: (label) => `${label} 칠판 연결을 승인했습니다. 칠판에 '연결됨'이 뜨는지 확인하세요.`,
  REJECTED: "거절했습니다. 칠판에는 '연결이 거절됐습니다'가 뜹니다.",
});
