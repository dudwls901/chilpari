// 대기 화면 공지 (이슈 #139). 환경에 의존하지 않는 순수 함수: 검증·글자 정리·만료·선택.
// 공지는 학교 서버(Script Properties 한 키)에만 둔다. 운영자 쪽으로 나가지 않는다.
//
// 공지 하나: { id, text, grade, class, expiresAt, createdAt }
//   grade·class: 둘 다 정수면 그 학급, 둘 다 null이면 학교 공통
//   expiresAt: ISO 시각(이 시각이 되면 만료) 또는 null(직접 지울 때까지)

export const MAX_NOTICES = 10; // 저장할 수 있는 공지 수 (속성 값 크기 제한을 지키려고)
export const MAX_TEXT_LEN = 200;
export const MAX_BOARD_NOTICES = 3; // 보드가 받는 공지 수
export const MAX_STORED_BYTES = 9000; // Script Properties 값 하나의 크기 제한(9KB) 안
export const MAX_UNTIL_DAYS = 366; // 기간을 고를 때 오늘부터 최대 며칠 뒤까지
export const MAX_GRADE = 6;
export const MAX_CLASS = 99;
export const NOTICE_ID_RE = /^n[0-9a-f]{10}$/;
export const NOTICE_REV_RE = /^[0-9A-Za-z]{1,32}$/; // 공지 번호의 모양 (보드·앱·서버가 같은 규칙으로 검사한다)

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400000;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 제어문자와 `<` `>`를 없애고 공백을 정리한다. 문자열이 아니면 빈 글.
export function cleanNoticeText(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>]/g, ' ').replace(/\s+/g, ' ').trim();
}

const length = (s) => [...s].length;

// 한국 시간의 오늘 날짜 'YYYY-MM-DD'
export function kstYmd(ms) {
  return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

// 'YYYY-MM-DD'가 실제 있는 날짜면 그날 한국 시간 0시의 ms, 아니면 null
function ymdToMs(ymd) {
  const m = typeof ymd === 'string' ? YMD_RE.exec(ymd) : null;
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - KST_MS;
  return kstYmd(ms) === ymd ? ms : null;
}

// 기간: null/''/'none' → 없음, 'today' → 오늘까지, 'YYYY-MM-DD' → 그 날짜까지(그날 끝까지 보임).
// 성공: { ok: true, expiresAt: ISO | null }, 실패: { ok: false }
export function resolveUntil(until, nowMs) {
  if (until === undefined || until === null || until === '' || until === 'none') return { ok: true, expiresAt: null };
  const today = kstYmd(nowMs);
  const ymd = until === 'today' ? today : until;
  const start = ymdToMs(ymd);
  if (start === null) return { ok: false };
  const todayStart = ymdToMs(today);
  if (start < todayStart || (start - todayStart) / DAY_MS > MAX_UNTIL_DAYS) return { ok: false };
  return { ok: true, expiresAt: new Date(start + DAY_MS).toISOString() };
}

const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : null);

// 대상: 학년·반이 모두 없으면 학교 공통, 모두 있으면 그 학급, 하나만 있으면 오류
export function resolveTarget(grade, klass) {
  const none = (v) => v === undefined || v === null || v === '';
  if (none(grade) && none(klass)) return { ok: true, grade: null, class: null };
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || c === null || g < 1 || g > MAX_GRADE || c < 1 || c > MAX_CLASS) return { ok: false };
  return { ok: true, grade: g, class: c };
}

// 새 공지 요청 검증. req: { text, grade?, class?, until? }
// 성공: { ok: true, value: { text, grade, class, expiresAt } }
// 실패: { ok: false, error: 'bad_text' | 'too_long' | 'bad_target' | 'bad_until' }
export function validateNewNotice(req, nowMs) {
  const r = req && typeof req === 'object' ? req : {};
  const text = cleanNoticeText(r.text);
  if (text === '') return { ok: false, error: 'bad_text' };
  if (length(text) > MAX_TEXT_LEN) return { ok: false, error: 'too_long' };
  const target = resolveTarget(r.grade, r.class);
  if (!target.ok) return { ok: false, error: 'bad_target' };
  const until = resolveUntil(r.until, nowMs);
  if (!until.ok) return { ok: false, error: 'bad_until' };
  return { ok: true, value: { text, grade: target.grade, class: target.class, expiresAt: until.expiresAt } };
}

// Utilities.getUuid() 값에서 짧은 불투명 id를 만든다 ('n' + 16진수 10자)
export function makeNoticeId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('공지 ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return 'n' + hex.slice(-10); // 마지막 12자리는 무작위 UUID에서도 전부 무작위다
}

export function isExpired(notice, nowMs) {
  return notice.expiresAt !== null && Date.parse(notice.expiresAt) <= nowMs;
}

// 저장된 글자(JSON)를 공지 목록으로. 깨진 것·모양이 틀린 것은 버리고 최대 MAX_NOTICES개만 남긴다. 어떤 입력이든 던지지 않는다.
export function parseStored(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out = [];
  const seen = new Set();
  for (const n of data) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !NOTICE_ID_RE.test(n.id) || seen.has(n.id)) continue;
    const text = cleanNoticeText(n.text);
    if (text === '' || length(text) > MAX_TEXT_LEN) continue;
    const target = resolveTarget(n.grade, n.class);
    if (!target.ok) continue;
    const createdMs = typeof n.createdAt === 'string' ? Date.parse(n.createdAt) : NaN;
    if (Number.isNaN(createdMs)) continue;
    let expiresAt = null;
    if (n.expiresAt !== null && n.expiresAt !== undefined) {
      if (typeof n.expiresAt !== 'string' || Number.isNaN(Date.parse(n.expiresAt))) continue;
      expiresAt = new Date(Date.parse(n.expiresAt)).toISOString();
    }
    seen.add(n.id);
    out.push({ id: n.id, text, grade: target.grade, class: target.class, expiresAt, createdAt: new Date(createdMs).toISOString() });
    if (out.length >= MAX_NOTICES) break;
  }
  return out;
}

export function utf8Bytes(s) {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 저장할 글자. 크기 제한을 넘으면 null (호출한 쪽이 'too_big'으로 알린다)
export function serialize(list) {
  const text = JSON.stringify(list);
  return utf8Bytes(text) <= MAX_STORED_BYTES ? text : null;
}

// 만료되지 않은 공지만, 만든 시각이 늦은 것(최신)이 앞
export function activeNotices(list, nowMs) {
  return list.filter((n) => !isExpired(n, nowMs)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? -1 : 1));
}

// 공지를 더한다. 만료된 것은 먼저 정리한다. 성공: { ok: true, list, added } / 실패: { ok: false, error: 'full' }
export function addNotice(list, value, id, nowMs) {
  const active = activeNotices(list, nowMs);
  if (active.length >= MAX_NOTICES) return { ok: false, error: 'full' };
  const added = { id, text: value.text, grade: value.grade, class: value.class, expiresAt: value.expiresAt, createdAt: new Date(nowMs).toISOString() };
  return { ok: true, list: [...active, added], added };
}

// 공지를 지운다. 없으면 'not_found'. 만료된 것은 함께 정리한다.
export function removeNotice(list, id, nowMs) {
  if (typeof id !== 'string' || !NOTICE_ID_RE.test(id)) return { ok: false, error: 'bad_id' };
  const active = activeNotices(list, nowMs);
  if (!active.some((n) => n.id === id)) return { ok: false, error: 'not_found' };
  return { ok: true, list: active.filter((n) => n.id !== id) };
}

// 올린 날짜 표시 'M/D'(한국 시간). 날짜를 못 읽으면 ''.
export function postedLabel(createdAt) {
  const ms = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (Number.isNaN(ms)) return '';
  const [, m, d] = kstYmd(ms).split('-');
  return `${Number(m)}/${Number(d)}`;
}

// 보드가 받는 것: 이 학급 공지(먼저) + 학교 공통, 만료 제외, 각각 최신 순, 최대 MAX_BOARD_NOTICES. 글자와 올린 날짜('M/D')만 준다.
// grade·klass가 정수 범위 밖이면 학교 공통만.
export function selectForBoard(list, nowMs, grade, klass) {
  const target = resolveTarget(grade, klass);
  const active = activeNotices(list, nowMs);
  const mine = target.ok && target.grade !== null ? active.filter((n) => n.grade === target.grade && n.class === target.class) : [];
  const school = active.filter((n) => n.grade === null);
  return [...mine, ...school].slice(0, MAX_BOARD_NOTICES).map((n) => ({ text: n.text, date: postedLabel(n.createdAt) }));
}

// 교사용 웹 목록: 화면이 쓰는 필드만, 새 것이 앞
export function listForTeacher(list, nowMs) {
  return activeNotices(list, nowMs).map((n) => ({ id: n.id, text: n.text, grade: n.grade, class: n.class, expiresAt: n.expiresAt, createdAt: n.createdAt }));
}

// 구글 서버를 거치면 null 값이 빠져 undefined로 올 수 있어 null과 같게 본다
export const targetLabel = (n) => (n.grade === null || n.grade === undefined ? '학교 공통' : `${n.grade}학년 ${n.class}반`);

export function untilLabel(n) {
  const end = typeof n.expiresAt === 'string' ? Date.parse(n.expiresAt) : NaN;
  if (Number.isNaN(end)) return '직접 지울 때까지';
  return `${kstYmd(end - 1)}까지`; // 만료 시각은 그날 끝이라 1ms 앞이 마지막 날
}

export const NOTICE_ERROR_TEXT = Object.freeze({
  bad_text: '공지 내용을 입력하세요.',
  too_long: `공지는 ${MAX_TEXT_LEN}자까지 쓸 수 있습니다.`,
  bad_target: '대상을 다시 고르세요.',
  bad_until: '기간(날짜)을 다시 고르세요. 오늘부터 1년 안의 날짜만 됩니다.',
  full: `공지는 ${MAX_NOTICES}개까지 둘 수 있습니다. 끝난 공지를 지운 뒤 다시 시도하세요.`,
  too_big: '공지가 너무 길어 저장하지 못했습니다. 다른 공지를 지우거나 줄여 주세요.',
  not_found: '이미 지워진 공지입니다. 목록을 새로 불러옵니다.',
  bad_id: '공지를 찾을 수 없습니다.',
  bad_action: '요청을 이해하지 못했습니다.',
  busy: '다른 요청을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
  server_error: '서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.',
});

export function describeNoticeError(error) {
  return Object.prototype.hasOwnProperty.call(NOTICE_ERROR_TEXT, error) ? NOTICE_ERROR_TEXT[error] : NOTICE_ERROR_TEXT.server_error;
}

// ---- 공지 번호 (이슈 #139): 공지가 바뀔 때마다 달라지는 짧은 글자. 내용이 아니다 (공지 글자는 번호에 들어가지 않는다) ----

export function validNoticeRev(v) {
  return typeof v === 'string' && NOTICE_REV_RE.test(v);
}

// 다음 번호: 지금 시각(ms)의 36진수. 앞 번호와 같거나 앞서면 앞 번호보다 1 큰 값이라 언제나 달라진다.
// 앞 번호가 이 방식이 아니면(없음·깨짐) 시각만 쓴다. 어떤 입력이든 던지지 않는다.
export function nextNoticeRev(prev, nowMs) {
  const prevNum = validNoticeRev(prev) && /^[0-9a-z]{1,10}$/.test(prev) ? parseInt(prev, 36) : 0;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs) : 0;
  return Math.max(now, prevNum + 1).toString(36);
}

// 폴링 응답의 공지 번호를 받았을 때 보드가 할 일. prev: 지금까지 받은 번호(없으면 null), value: 이번 응답의 값.
// 이상한 값(없음·모양 틀림)은 무시한다. 처음 받은 값과 달라진 값은 공지를 한 번 새로 받는다.
// 돌려줌: { rev: 기억할 번호, refresh: 공지를 새로 받아야 하나 }
export function noticeRevAction(prev, value) {
  if (!validNoticeRev(value) || value === prev) return { rev: prev === undefined ? null : prev, refresh: false };
  return { rev: value, refresh: true };
}
