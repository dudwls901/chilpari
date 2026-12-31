// 예약 호출(2026-12-27 결정, docs/design-scheduled-call.md)의 순수 로직. 시트·Script Properties·캐시는 읽지 않는다.
// - 예약은 오늘(한국 시간) 안에서만: 'N교시 시작'(종 시간, core/bell.js) 또는 'HH:MM'.
// - 예약은 호출 시트가 아니라 학교 서버의 Script Properties에 한 건에 키 하나(SCHED_<호출ID>)로 둔다.
//   보낼 시각이 지나면 서버(보드 폴링·교사 상태 조회·정리 작업 중 먼저 온 것)가 호출 시트에 보통 호출로 옮긴다(풀어 주기).
//   순번은 풀어 줄 때 정한다. 그래서 보드의 커서(마지막 순번)보다 언제나 크고, 보드가 건너뛰지 않는다.
// - 풀어 주기 전 상태는 '예약'(SCHEDULED)뿐이다. 보드가 받았다는 뜻이 아니다(절대 규칙 8).
import { normalizeHm, hmToMin, parseStored } from './bell.js';
import { STATUS } from './state.js';

export const SCHEDULE_STATUS = Object.freeze({ SCHEDULED: 'SCHEDULED', CANCELED: 'CANCELED' });
export const KEY_PREFIX = 'SCHED_';
export const MAX_PENDING = 30; // 학교 전체에서 기다리는 예약 수 한도
export const STORE_VERSION = 1;

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const ID_RE = /^[0-9a-f]{32}$/;
const toMs = (iso) => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const addSeconds = (iso, sec) => new Date(Date.parse(iso) + sec * 1000).toISOString();

// 그날 한국 시간 0시(ms)
export function kstDayStartMs(nowMs) {
  return Math.floor((nowMs + KST_MS) / DAY_MS) * DAY_MS - KST_MS;
}

// 한국 시간 'HH:MM' (분 단위)
export function kstHm(iso) {
  const ms = toMs(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + KST_MS);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

// 오늘 아직 시작하지 않은 교시: [{ period, start }]. 종 시간이 없으면 빈 배열.
//   bells: { periods: [{ start, end }] } (boardBells·listClasses 응답 모양) 또는 null
export function remainingPeriods(bells, nowIso) {
  const nowMs = toMs(nowIso);
  if (!bells || !Array.isArray(bells.periods) || !Number.isFinite(nowMs)) return [];
  const day = kstDayStartMs(nowMs);
  const out = [];
  bells.periods.forEach((p, i) => {
    const min = hmToMin(p && p.start);
    if (min === null) return;
    if (day + min * 60000 > nowMs) out.push({ period: i + 1, start: normalizeHm(p.start) });
  });
  return out;
}

// 예약 시각 풀기. at: { period: N } 또는 { time: 'HH:MM' }. bells: remainingPeriods와 같은 모양 또는 null.
// 성공: { ok: true, at(ISO), label }   label: '3교시 시작(10:50)' / '14:30'
// 실패: bad_at(모양이 틀림) | no_bells(종 시간이 없는데 교시로 예약) | bad_period(없는 교시) | past_time(지금이거나 지난 시각, 오늘 안만 된다)
export function resolveAt(at, nowIso, bells) {
  const nowMs = toMs(nowIso);
  if (!at || typeof at !== 'object' || Array.isArray(at) || !Number.isFinite(nowMs)) return { ok: false, error: 'bad_at' };
  const day = kstDayStartMs(nowMs);
  let min;
  let label;
  if (at.period !== undefined && at.time === undefined) {
    if (!bells || !Array.isArray(bells.periods) || bells.periods.length === 0) return { ok: false, error: 'no_bells' };
    const n = at.period;
    if (!Number.isInteger(n) || n < 1 || n > bells.periods.length) return { ok: false, error: 'bad_period' };
    min = hmToMin(bells.periods[n - 1].start);
    if (min === null) return { ok: false, error: 'bad_period' };
    label = `${n}교시 시작(${normalizeHm(bells.periods[n - 1].start)})`;
  } else if (at.time !== undefined && at.period === undefined) {
    const hm = typeof at.time === 'string' && /^\d{1,2}:\d{2}$/.test(at.time.trim()) ? normalizeHm(at.time) : null;
    if (hm === null) return { ok: false, error: 'bad_at' };
    min = hmToMin(hm);
    label = hm;
  } else {
    return { ok: false, error: 'bad_at' };
  }
  const ms = day + min * 60000;
  if (ms <= nowMs) return { ok: false, error: 'past_time' };
  return { ok: true, at: new Date(ms).toISOString(), label };
}

// 종 시간 저장 글자(Script Properties BELL_SCHEDULE) → resolveAt이 받는 모양 또는 null
export function bellsFromStored(stored) {
  const s = parseStored(stored);
  return s ? { periods: s.periods } : null;
}

// ---------- 저장 ----------

export const entryKey = (id) => KEY_PREFIX + id;
export function idFromKey(key) {
  if (typeof key !== 'string' || !key.startsWith(KEY_PREFIX)) return null;
  const id = key.slice(KEY_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

// 새 예약. value: validateCallRequest가 통과시킨 값. resolved: resolveAt의 성공 값.
export function buildEntry({ value, id, resolved, now }) {
  return {
    v: STORE_VERSION, id, at: resolved.at, label: resolved.label, createdAt: now,
    sender: value.sender, grade: value.grade, class: value.class, type: value.type, number: value.number,
    name: value.name, message: value.message, place: value.place, canceled: false,
  };
}

export function serializeEntry(e) {
  return JSON.stringify(e);
}

// 저장 글자 → 예약 또는 null(깨짐). 키의 ID와 안의 ID가 다르면 깨진 것으로 본다.
export function parseEntry(key, raw) {
  const id = idFromKey(key);
  if (id === null || typeof raw !== 'string' || raw === '') return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || o.v !== STORE_VERSION || o.id !== id) return null;
  if (!Number.isFinite(toMs(o.at)) || !Number.isInteger(o.grade) || !Number.isInteger(o.class)) return null;
  if (o.type !== 'STUDENT' && o.type !== 'CLASS') return null;
  const str = (v) => (typeof v === 'string' ? v : '');
  return {
    v: STORE_VERSION, id, at: o.at, label: str(o.label), createdAt: str(o.createdAt),
    sender: str(o.sender), grade: o.grade, class: o.class, type: o.type,
    number: o.type === 'STUDENT' && Number.isInteger(o.number) ? o.number : null,
    name: str(o.name), message: str(o.message), place: str(o.place), canceled: o.canceled === true,
  };
}

const pending = (entries) => entries.filter((e) => !e.canceled);

export function pendingCount(entries) {
  return pending(entries).length;
}

// 가장 이른 기다리는 예약 시각(ISO) 또는 null. 캐시(SCHED_NEXT)에 두어 보드 폴링이 Script Properties를 매번 읽지 않게 한다.
export function nextAt(entries) {
  let best = null;
  for (const e of pending(entries)) if (best === null || toMs(e.at) < toMs(best)) best = e.at;
  return best;
}

// 캐시 값(가장 이른 시각 또는 'none')을 보고 풀어 줄 때가 됐는지. 캐시가 없거나 깨졌으면 true(확인해 본다).
export const NEXT_NONE = 'none';
export function mayBeDue(cached, nowIso) {
  if (cached === NEXT_NONE) return false;
  const ms = toMs(cached);
  if (!Number.isFinite(ms)) return true;
  return ms <= toMs(nowIso);
}

// 정리 계획: { release: [기다리던 예약 중 시각이 된 것(시각 순)], drop: [지울 키] }
//   취소한 예약은 예약 시각 + 만료 시간이 지나면 지운다(그때까지는 보낸 교사의 화면이 '예약 취소'를 받아 갈 수 있다).
export function planDue(entries, nowIso, config) {
  const nowMs = toMs(nowIso);
  const release = pending(entries).filter((e) => toMs(e.at) <= nowMs).sort((a, b) => toMs(a.at) - toMs(b.at) || (a.id < b.id ? -1 : 1));
  const drop = entries.filter((e) => e.canceled && nowMs > toMs(e.at) + config.CALL_TTL_SEC * 1000).map((e) => entryKey(e.id));
  return { release, drop };
}

// 풀어 줄 때 호출 시트에 쓸 기록. 호출ID는 예약 때와 같다(교사 화면이 같은 ID로 상태를 이어 본다).
// 생성시각은 실제로 풀어 준 시각, 만료시각은 예약 시각 + CALL_TTL_SEC. 이미 지났으면(보드도 교사 화면도 없어 늦게 풀림) 만료로 쓴다.
export function releaseRecord(entry, { seq, now, config }) {
  const expiresAt = addSeconds(entry.at, config.CALL_TTL_SEC);
  return {
    seq, id: entry.id, createdAt: now, expiresAt,
    sender: entry.sender, grade: entry.grade, class: entry.class, type: entry.type, number: entry.number,
    name: entry.name, message: entry.message, place: entry.place,
    status: toMs(now) > toMs(expiresAt) ? STATUS.EXPIRED : STATUS.ACCEPTED,
    receivedAt: '', displayedAt: '', displayState: '',
  };
}

// 교사용 웹의 예약 목록(기다리는 것만, 시각 순). 메시지·장소는 넣지 않는다.
export function teacherList(entries) {
  return pending(entries)
    .sort((a, b) => toMs(a.at) - toMs(b.at))
    .map((e) => ({ id: e.id, at: e.at, label: e.label, sender: e.sender, grade: e.grade, class: e.class, type: e.type, number: e.number, name: e.name }));
}

// getCallStatuses에서 호출 시트에 없는 ID의 상태: [{ id, status: SCHEDULED | CANCELED, at }]
export function scheduledStatuses(entries, ids) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out = [];
  for (const id of ids) {
    const e = byId.get(id);
    if (e) out.push({ id, status: e.canceled ? SCHEDULE_STATUS.CANCELED : SCHEDULE_STATUS.SCHEDULED, at: e.at });
  }
  return out;
}

// 취소: 본문을 지우고 표시만 남긴다. 이미 취소했으면 그대로.
export function cancelEntry(entry) {
  return { ...entry, canceled: true, name: '', message: '', place: '' };
}

// 예약 취소 주인 확인 (2026-12-27 사용자 결정): 교사용 웹에서 지금 고른 선생님 이름이 예약한 선생님 이름과 같을 때만 취소한다.
// 이름은 호출 요청의 보낸 사람 검사(core/call.js)와 같이 앞뒤 공백을 지우고 안의 연속 공백을 하나로 맞춰 비교한다.
// 가입이 없으므로 인증이 아니다: 다른 이름을 고르면 누구나 취소할 수 있다. 실수로 남의 예약을 지우지 않게 하는 예의 확인이다.
export function normalizeSender(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}
export function isOwnSchedule(item, sender) {
  const mine = normalizeSender(sender);
  return mine !== '' && item !== null && typeof item === 'object' && normalizeSender(item.sender) === mine;
}

// 화면용: 서버 오류 코드 → 안내 (예약·취소에서만 나는 것)
export function describeScheduleError(error) {
  const texts = {
    bad_at: '예약 시각이 올바르지 않습니다. 교시를 고르거나 09:00처럼 시각을 넣어 주세요.',
    no_bells: '이 학교는 교시 시간이 설정되지 않아 교시로 예약할 수 없습니다. 시각으로 예약하세요.',
    bad_period: '그 교시는 없습니다. 교시를 다시 고르세요.',
    past_time: '이미 지난 시각입니다. 오늘 안의 앞으로 시각만 예약할 수 있습니다.',
    too_many_scheduled: `기다리는 예약이 너무 많습니다(학교 전체 ${MAX_PENDING}건). 지난 예약이 나간 뒤 다시 예약하세요.`,
    already_sent: '이미 보낸 호출이라 취소할 수 없습니다. 최근 호출에서 상태를 확인하세요.',
    not_found: '그 예약을 찾을 수 없습니다. 이미 취소됐을 수 있습니다.',
    bad_id: '예약을 알 수 없습니다. 화면을 새로 고치세요.',
    not_owner: '예약한 선생님만 취소할 수 있습니다.',
  };
  return texts[error] != null ? texts[error] : null;
}

// 교사용 웹 예약 목록 한 줄: { title: '10:30 · 1학년 2반 3번 별하율', meta: '가명교사 선생님 예약' }
export function scheduleRowView(item) {
  const i = item && typeof item === 'object' ? item : {};
  const where = `${i.grade}학년 ${i.class}반`;
  const who = i.type === 'STUDENT' ? `${where} ${i.number}번 ${typeof i.name === 'string' ? i.name : ''}`.trim() : `${where} 전체`;
  const when = typeof i.label === 'string' && /교시/.test(i.label) ? i.label : kstHm(i.at);
  const sender = typeof i.sender === 'string' && i.sender !== '' ? `${i.sender} 선생님 예약` : '예약';
  return { title: `${when} · ${who}`, meta: sender };
}

// 교사용 웹에서 받은 예약 목록을 믿을 만한 것만 남긴다
export function shapeScheduleList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && typeof x.id === 'string' && ID_RE.test(x.id) && Number.isFinite(toMs(x.at)) && Number.isInteger(x.grade) && Number.isInteger(x.class));
}
