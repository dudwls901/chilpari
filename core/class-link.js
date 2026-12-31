// 수업 링크 (2026-12-24 결정, docs/design-class-link.md). 환경에 의존하지 않는 순수 함수: 주소 검사, 보일 주소, 끝 시각, 저장 글자, 보드·교사 응답 모양.
// 교사가 교사용 웹에 한 학급의 링크를 넣어 두면, 그 학급 칠판의 대기 화면에 `공유 링크 보기` 단추가 생기고 누르면 큰 QR과 주소가 켜지고 꺼진다.
// 링크는 학교 서버(Script Properties 학급마다 키 하나)에만 둔다. 운영자 쪽이나 바깥 서비스(단축 주소·QR 그림 등)로 보내지 않고, 서버가 열어 보지도 않는다.
//
// 링크 하나(저장 모양): { id, url, title, createdAt, until, untilText }
//   url: normalizeLink를 통과한 http(s) 주소, title: 선택 제목(빈 글 가능), until: 끝 시각(ISO), untilText: 끝 시각 문구(서버가 만든 글자)
import { resolveTarget, cleanNoticeText } from './notice.js';
import { parseBells, currentPeriod } from './board-view.js';

export const LINK_MAX_LEN = 500;   // 정리한 주소의 최대 길이
export const LINK_LONG_LEN = 150;  // 이보다 길면 교실 뒤에서 QR이 안 읽힐 수 있다는 안내(막지 않음)
export const TITLE_MAX_LEN = 30;
export const DISPLAY_MAX_LEN = 32; // 칠판에 그대로 보일 주소의 최대 길이 (넘으면 줄여 보이고 "QR로 들어오세요")
export const NO_BELL_MIN = 50;     // 종 시간이 없거나 수업이 다 끝난 뒤: 넣은 때부터 50분
export const LAST_EXTRA_MIN = 10;  // 그날 마지막 교시: 교시 끝 + 10분
export const KEY_PREFIX = 'CLASS_LINK_';
export const LINK_ID_RE = /^l[0-9a-f]{10}$/;

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400000;
const MIN_MS = 60000;
const DAY_LAST_MIN = 23 * 60 + 59;
const length = (s) => [...s].length;
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// ---------- 주소 검사 ----------

const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

// 주소를 검사하고 정리한다. 교사용 웹(입력하는 동안)과 서버(저장할 때)가 같은 함수를 쓴다. 서버 결과만 믿는다.
// 성공: { ok: true, url, long }  long: 길어서 교실 뒤에서 QR이 안 읽힐 수 있다(막지 않음)
// 실패: { ok: false, error: 'bad_link' | 'bad_scheme' | 'too_long' }
export function normalizeLink(text) {
  if (typeof text !== 'string') return { ok: false, error: 'bad_link' };
  let s = text.trim();
  if (s === '' || /[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s)) return { ok: false, error: 'bad_link' }; // 여러 줄·공백이 섞인 붙여 넣기
  if (s.startsWith('//')) s = 'https:' + s;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(s);
  if (scheme && !scheme[1].includes('.')) {
    // 점이 없는 스킴: http(s)만 받는다 (javascript:, data:, file:, intent:, mailto: 등은 거부)
    if (!/^https?$/i.test(scheme[1])) return { ok: false, error: 'bad_scheme' };
    if (!s.slice(scheme[0].length).startsWith('//')) return { ok: false, error: 'bad_link' };
  } else {
    s = 'https://' + s; // 스킴 없음 (example.org/abc, example.org:8080/abc)
  }
  const m = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(s);
  if (!m) return { ok: false, error: 'bad_link' };
  const authority = m[2];
  if (authority.includes('@')) return { ok: false, error: 'bad_link' }; // 사용자 정보(비밀번호가 드러남, 피싱 모양)
  const hp = /^([^:]+)(?::(\d{1,5}))?$/.exec(authority);
  if (!hp) return { ok: false, error: 'bad_link' };
  const host = hp[1].toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL_RE.test(l))) return { ok: false, error: 'bad_link' }; // 점 없는 호스트, 한글 도메인, 허용되지 않는 글자
  if (hp[2] !== undefined && (Number(hp[2]) < 1 || Number(hp[2]) > 65535)) return { ok: false, error: 'bad_link' };
  let rest;
  try {
    // 경로·쿼리의 한글 등은 퍼센트 인코딩한다 (Apps Script에 URL 객체가 없을 수 있어 직접)
    rest = m[3].replace(/[^\x21-\x7e]|["<>\\^`{|}]/gu, (c) => encodeURIComponent(c));
  } catch (e) {
    return { ok: false, error: 'bad_link' }; // 짝 없는 대리 문자
  }
  const url = m[1].toLowerCase() + '://' + host + (hp[2] !== undefined ? ':' + hp[2] : '') + rest;
  if (url.length > LINK_MAX_LEN) return { ok: false, error: 'too_long' };
  return { ok: true, url, long: url.length > LINK_LONG_LEN };
}

// 칠판에 크게 보일 주소. 스킴·맨 앞 www.·끝 /·쿼리·조각을 뺀다. 대소문자는 그대로 둔다(짧은 링크의 코드는 대소문자를 가린다).
// 32자 이하면 그대로(typeable: 학생이 칠 수 있다), 넘으면 `호스트/…/끝 조각`으로 줄인다(typeable: false, 칠 수 없으니 "QR로 들어오세요").
// 돌려주는 값: { text, typeable }
export function displayAddress(url) {
  if (typeof url !== 'string') return { text: '', typeable: false };
  let s = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  s = s.split(/[?#]/)[0];
  while (s.endsWith('/')) s = s.slice(0, -1);
  let text = s;
  try { text = decodeURI(s); } catch (e) { text = s; } // 퍼센트 인코딩한 한글은 읽기 쉽게 되돌린다 (QR에는 원래 주소)
  if (length(text) <= DISPLAY_MAX_LEN) return { text, typeable: true };
  const parts = text.split('/');
  const host = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  const cut = (t, n) => (length(t) <= n ? t : [...t].slice(0, n - 1).join('') + '…');
  if (last === '' || length(host) >= DISPLAY_MAX_LEN - 4) return { text: cut(host, DISPLAY_MAX_LEN) + (parts.length > 1 ? '/…' : ''), typeable: false };
  return { text: host + '/…/' + cut(last, Math.max(6, DISPLAY_MAX_LEN - length(host) - 3)), typeable: false };
}

// 제목: 공지와 같은 정리(제어문자·꺾쇠를 공백으로, 공백 하나로)
export const cleanTitle = (v) => cleanNoticeText(v);

// 새 링크 요청 검사. req: { grade, class, url, title? }
// 성공: { ok: true, value: { grade, class, url, title, long } }
// 실패: { ok: false, error: 'bad_target' | 'bad_link' | 'bad_scheme' | 'too_long' }
export function validateLinkRequest(req) {
  const r = req && typeof req === 'object' ? req : {};
  const target = resolveTarget(r.grade, r.class);
  if (!target.ok || target.grade === null) return { ok: false, error: 'bad_target' }; // 학교 공통은 받지 않는다
  const link = normalizeLink(r.url);
  if (!link.ok) return { ok: false, error: link.error };
  const title = cleanTitle(r.title);
  if (length(title) > TITLE_MAX_LEN) return { ok: false, error: 'too_long' };
  return { ok: true, value: { grade: target.grade, class: target.class, url: link.url, title, long: link.long } };
}

// 지우기 요청의 학급. 성공: { ok: true, grade, class } / 실패: { ok: false, error: 'bad_target' }
export function linkTarget(req) {
  const r = req && typeof req === 'object' ? req : {};
  const target = resolveTarget(r.grade, r.class);
  return target.ok && target.grade !== null ? { ok: true, grade: target.grade, class: target.class } : { ok: false, error: 'bad_target' };
}

// ---------- 끝 시각 ----------

// 링크를 넣은 순간(nowMs)부터 "그 교시"가 끝난 뒤 쉬는 시간까지. bells: boardInfo의 bells 모양({ periods, lunch? }, 'HH:MM') 또는 null.
// - 그 교시: 수업 중이면 그 교시, 쉬는 시간·점심·1교시 전이면 다음 교시.
// - 끝: 그 다음 교시가 시작하는 시각(점심 앞 교시면 점심이 끝날 때). 그날 마지막 교시면 교시 끝 + 10분.
// - 종 시간이 없거나(깨짐 포함) 수업이 다 끝난 뒤: 넣은 때부터 50분.
// - 어떤 경우에도 그날(한국 시간) 23:59를 넘지 않는다. 주말·공휴일에도 종 시간이 있으면 같은 규칙이다(서버는 그날 수업이 있는지 모른다).
// 돌려주는 값: { untilMs, untilText }  untilText 예: '2교시 뒤 쉬는 시간 끝(10:50)까지', '점심시간 끝(13:00)까지', '6교시 끝나고 10분 뒤(15:40)까지', '11:20까지'
export function linkWindow(bells, nowMs) {
  const kst = nowMs + KST_MS;
  const dayStart = Math.floor(kst / DAY_MS) * DAY_MS - KST_MS; // 그날 한국 시간 0시(ms)
  const nowMin = (kst - Math.floor(kst / DAY_MS) * DAY_MS) / MIN_MS;
  const capMs = dayStart + DAY_LAST_MIN * MIN_MS;
  const b = parseBells(bells);
  const st = b ? currentPeriod(bells, nowMin) : null;
  let target = null;
  if (st && st.k === 'class') target = st.i;
  else if (st && (st.k === 'break' || st.k === 'before' || (st.k === 'lunch' && st.next !== null))) target = st.next;
  let endMin = null;
  let text = '';
  if (target !== null) {
    const ps = b.periods;
    if (target >= ps.length - 1) {
      endMin = ps[target].end + LAST_EXTRA_MIN;
      text = `${target + 1}교시 끝나고 ${LAST_EXTRA_MIN}분 뒤(${hm(endMin % 1440)})까지`;
    } else {
      endMin = ps[target + 1].start;
      const lunchHere = b.lunch && b.lunch.start >= ps[target].end && b.lunch.end <= ps[target + 1].start;
      text = lunchHere ? `점심시간 끝(${hm(endMin)})까지` : `${target + 1}교시 뒤 쉬는 시간 끝(${hm(endMin)})까지`;
    }
  }
  let untilMs = endMin === null ? nowMs + NO_BELL_MIN * MIN_MS : dayStart + endMin * MIN_MS;
  if (endMin === null || untilMs > capMs) {
    untilMs = Math.min(untilMs, capMs);
    text = '';
  }
  if (untilMs <= nowMs) untilMs = nowMs + MIN_MS; // 23:59 바로 앞에 넣었을 때도 잠깐은 보이게
  if (text === '') {
    text = `${hm(Math.floor((untilMs - dayStart) / MIN_MS) % 1440)}까지`;
  }
  return { untilMs, untilText: text };
}

// ---------- 저장 ----------

export function linkKey(grade, klass) {
  return `${KEY_PREFIX}${grade}_${klass}`;
}

// 저장 키 이름 → { grade, class } 또는 null (이 기능의 키가 아니면 null)
export function parseLinkKey(key) {
  const m = typeof key === 'string' ? /^CLASS_LINK_(\d{1,3})_(\d{1,3})$/.exec(key) : null;
  if (!m) return null;
  const t = resolveTarget(Number(m[1]), Number(m[2]));
  return t.ok && t.grade !== null ? { grade: t.grade, class: t.class } : null;
}

// Utilities.getUuid() 값에서 짧은 불투명 id ('l' + 16진수 10자)
export function makeLinkId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('링크 ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return 'l' + hex.slice(-10);
}

// 저장할 링크 하나를 만든다. value: validateLinkRequest의 value, window: linkWindow의 결과
export function makeStoredLink(value, id, nowMs, window) {
  return { id, url: value.url, title: value.title, createdAt: new Date(nowMs).toISOString(), until: new Date(window.untilMs).toISOString(), untilText: window.untilText };
}

export function serializeLink(link) {
  return JSON.stringify({ id: link.id, url: link.url, title: link.title, createdAt: link.createdAt, until: link.until, untilText: link.untilText });
}

// 저장 글자 → 링크 또는 null (없음·깨짐·모양이 틀림). 어떤 입력이든 던지지 않는다.
export function parseStoredLink(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > 4000) return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.id !== 'string' || !LINK_ID_RE.test(o.id)) return null;
  const link = normalizeLink(o.url);
  if (!link.ok || link.url !== o.url) return null;
  const title = cleanTitle(o.title);
  if (length(title) > TITLE_MAX_LEN) return null;
  const created = typeof o.createdAt === 'string' ? Date.parse(o.createdAt) : NaN;
  const until = typeof o.until === 'string' ? Date.parse(o.until) : NaN;
  if (Number.isNaN(created) || Number.isNaN(until)) return null;
  const untilText = typeof o.untilText === 'string' ? cleanNoticeText(o.untilText).slice(0, 60) : '';
  return { id: o.id, url: link.url, title, createdAt: new Date(created).toISOString(), until: new Date(until).toISOString(), untilText };
}

export function isActiveLink(link, nowMs) {
  return !!link && Date.parse(link.until) > nowMs;
}

// 보드가 받는 모양 (boardInfo의 classLink). 끝났으면 null. 절대 시각 대신 남은 초를 준다(칠판 시계가 틀려도 끝이 어긋나지 않게).
export function boardLink(link, nowMs) {
  if (!isActiveLink(link, nowMs)) return null;
  const d = displayAddress(link.url);
  return { id: link.id, url: link.url, display: d.text, typeable: d.typeable, title: link.title, untilText: link.untilText, remainSec: Math.ceil((Date.parse(link.until) - nowMs) / 1000) };
}

// 교사용 웹 목록의 한 항목
export function teacherLink(grade, klass, link) {
  const d = displayAddress(link.url);
  return { grade, class: klass, id: link.id, url: link.url, display: d.text, title: link.title, until: link.until, untilText: link.untilText, long: link.url.length > LINK_LONG_LEN };
}

// 교사용 웹 목록: [{ grade, class, link }] 중 끝나지 않은 것만, 학년·반 순
export function listForTeacher(entries, nowMs) {
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => e && isActiveLink(e.link, nowMs))
    .sort((a, b) => a.grade - b.grade || a.class - b.class)
    .map((e) => teacherLink(e.grade, e.class, e.link));
}

// ---------- 칠판 화면 ----------

// 보드가 받은 classLink(boardInfo 응답)를 검사해 화면이 쓸 모양으로. 이상하면 null. receivedAt: 받은 순간의 기기 시계(ms)
export function readBoardLink(v, receivedAt) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !LINK_ID_RE.test(v.id)) return null;
  if (typeof v.url !== 'string' || !/^https?:\/\//.test(v.url) || v.url.length > LINK_MAX_LEN) return null;
  if (typeof v.remainSec !== 'number' || !Number.isFinite(v.remainSec) || v.remainSec <= 0) return null;
  const str = (x) => (typeof x === 'string' ? x : '');
  return { id: v.id, url: v.url, display: str(v.display), typeable: v.typeable === true, title: str(v.title), untilText: str(v.untilText), endsAt: receivedAt + Math.min(v.remainSec, 86400) * 1000 };
}

// 칠판의 링크 상태. state: { link: readBoardLink 결과 | null, open: 카드를 켰나 }
// 새로 받은 값(incoming, readBoardLink 결과 또는 null)을 반영한다. 링크가 없어지면 카드도 꺼진다. 링크가 바뀌어도 켜 둔 카드는 켠 채로 새 내용을 보인다.
export function applyBoardLink(state, incoming) {
  const open = !!(state && state.open);
  if (!incoming) return { link: null, open: false };
  return { link: incoming, open };
}

// 시간이 흐른 것을 반영한다: 끝 시각이 지났으면 링크와 카드를 모두 없앤다
export function expireBoardLink(state, nowMs) {
  if (!state || !state.link) return { link: null, open: false };
  if (state.link.endsAt <= nowMs) return { link: null, open: false };
  return state;
}

// 단추를 누를 때: 링크가 있을 때만 켜고 끈다
export function toggleBoardLink(state) {
  if (!state || !state.link) return { link: null, open: false };
  return { link: state.link, open: !state.open };
}

// ---------- 문구 ----------

export const LINK_TEXT = Object.freeze({
  chip: '공유 링크 보기',
  scanHint: '폰 카메라로 QR을 찍으세요',
  qrOnly: 'QR로 들어오세요',
  close: '닫기',
  teacherHint: '교실 화면에 공개됩니다. 찍은 사람 누구나 열 수 있으니 편집 권한 링크나 개인정보가 든 링크는 넣지 마세요.',
  longWarn: '주소가 길어 교실 뒤에서는 QR이 안 읽힐 수 있습니다. 짧은 주소가 있으면 그것을 쓰세요.',
});

export const LINK_ERROR_TEXT = Object.freeze({
  bad_link: '주소를 확인하세요. 브라우저 주소창에서 복사한 주소(영문, https://로 시작)를 붙여 넣으세요.',
  bad_scheme: 'http:// 또는 https://로 시작하는 웹 주소만 넣을 수 있습니다.',
  too_long: `주소는 ${LINK_MAX_LEN}자, 제목은 ${TITLE_MAX_LEN}자까지 쓸 수 있습니다.`,
  bad_target: '학급을 먼저 고르세요.',
  not_found: '이미 지워졌거나 끝난 링크입니다. 목록을 새로 불러옵니다.',
  bad_action: '요청을 이해하지 못했습니다.',
  busy: '다른 요청을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
  server_error: '서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.',
});

export function describeLinkError(error) {
  return Object.prototype.hasOwnProperty.call(LINK_ERROR_TEXT, error) ? LINK_ERROR_TEXT[error] : LINK_ERROR_TEXT.server_error;
}
