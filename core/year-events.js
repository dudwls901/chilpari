// D-day 방울 쪽의 연간 학사일정 (2026-12-31 사용자 결정, docs/design-board-pages.md 3장).
// 사용자 원문: "연간 행사들을 가져와서 공기방울 디자인으로 만든 다음에, 떠다니고, 부딪히는 물리 인터렉션을 주고, 터치해서 이동, 사이즈 키우기(중요한 일정이라고 생각되면)".
//
// 서버 쪽(server/Info.js)
// - 오늘부터 YEAR_DAYS일 안의 NEIS 학사일정을 모은다. 학교 키가 있으면 한 번에, 없으면 한 번에 5행뿐이라 "좁혀 가며 받기"를
//   여러 번에 나눠 한다(정리 작업 트리거가 1시간마다 이어 받고, boardInfo의 NEIS 새로고침도 조금 거든다). 진행 상황은 Script Properties 한 키(NEIS_YEAR).
// - 주말의 휴업일(토요휴업일 등)은 버리고, 같은 이름이 며칠 이어지면(방학·시험 기간) 한 덩어리 { s, e, t }로 묶는다.
// - 새로 모으는 동안에는 앞서 다 모은 목록(prev)을 아직 못 받은 날짜 뒤쪽에 이어 보여 준다(방울이 줄었다 늘었다 하지 않게).
// 화면 쪽(server/BoardPage.html)
// - 받은 목록을 방울 항목으로 만든다(가까울수록 크게, 14일 안은 주황). 중요 표시(톡 눌러 크게)는 이 칠판 localStorage에만 둔다.
// 학생 정보는 없다. 행사 이름은 학교가 NEIS에 올린 공개 학사일정 그대로다.
import { addDaysYmd, daysBetween, isWeekendYmd } from './neis.js';

export const YEAR_DAYS = 200; // 오늘부터 며칠 뒤까지 (남은 학년도를 대략 덮는다)
export const MERGE_GAP_DAYS = 4; // 같은 이름이 이만큼 안에서 다시 나오면 한 덩어리 (금 → 월, 공휴일이 낀 목 → 월)
export const MAX_RANGES = 80; // 저장하는 덩어리 수 상한
export const BOARD_MAX = 40; // 칠판에 보내는 수
export const BUBBLE_MAX = 16; // 한 화면에 띄우는 방울 수 (가까운 것부터)
export const SOON_DAYS = 14; // 이 안이면 주황 방울
export const STORE_VERSION = 1;
export const MAX_STORED_BYTES = 8500; // Script Properties 값 하나(9KB) 안
export const KEYLESS_BUDGET_TRIGGER = 24; // 정리 작업 한 번에 키 없이 부르는 최대 횟수
export const KEYLESS_BUDGET_INFO = 3; // boardInfo의 NEIS 새로고침이 거드는 최대 횟수
export const BIG_KEY_MAX = 60; // 칠판이 기억하는 중요 표시 수

const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);
const TITLE_MAX = 40;
const cleanTitle = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : '');

// 주말의 휴업일·휴무는 방울로 만들지 않는다 (해마다 수십 개라 다른 일정을 가린다)
export function isNoiseEvent(e) {
  return !e || !isYmd(e.ymd) || cleanTitle(e.title) === '' || (isWeekendYmd(e.ymd) && /휴업|휴무/.test(e.title));
}

const byStart = (a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.t < b.t ? -1 : a.t > b.t ? 1 : 0);

// 덩어리 목록에 일정(ymd, title)을 더한다. 같은 이름이 앞뒤 MERGE_GAP_DAYS 안에 있으면 늘린다. 새 배열을 돌려준다.
export function mergeRanges(ranges, events) {
  const out = (Array.isArray(ranges) ? ranges : []).filter(validRange).map((r) => ({ s: r.s, e: r.e, t: r.t }));
  for (const ev of Array.isArray(events) ? events : []) {
    if (isNoiseEvent(ev)) continue;
    const t = cleanTitle(ev.title);
    const hit = out.find((r) => r.t === t && daysBetween(r.e, ev.ymd) <= MERGE_GAP_DAYS && daysBetween(ev.ymd, r.s) <= MERGE_GAP_DAYS);
    if (hit) {
      if (ev.ymd < hit.s) hit.s = ev.ymd;
      if (ev.ymd > hit.e) hit.e = ev.ymd;
    } else {
      out.push({ s: ev.ymd, e: ev.ymd, t });
    }
  }
  // 늘어난 덩어리끼리 이어졌을 수 있다: 같은 이름을 한 번 더 묶는다
  out.sort(byStart);
  const joined = [];
  for (const r of out) {
    const prev = joined.find((j) => j.t === r.t && daysBetween(j.e, r.s) <= MERGE_GAP_DAYS);
    if (prev) { if (r.e > prev.e) prev.e = r.e; } else joined.push(r);
  }
  return joined.sort(byStart);
}

function validRange(r) {
  return r && typeof r === 'object' && isYmd(r.s) && isYmd(r.e) && r.s <= r.e && typeof r.t === 'string' && r.t !== '' && r.t.length <= TITLE_MAX;
}

// ---------- 모으기 진행 상황 (Script Properties NEIS_YEAR) ----------
// { v, school, builtYmd (이번 모으기를 시작한 날), toYmd, next (다음에 받을 첫날, 다 받았으면 null), ranges (이번 것), prev (앞서 다 모은 것) }

export function emptyStore() {
  return { v: STORE_VERSION, school: '', builtYmd: '', toYmd: '', next: null, ranges: [], prev: [] };
}

export function parseYearStore(raw) {
  try {
    const o = typeof raw === 'string' && raw !== '' ? JSON.parse(raw) : null;
    if (!o || typeof o !== 'object' || o.v !== STORE_VERSION) return emptyStore();
    return {
      v: STORE_VERSION,
      school: typeof o.school === 'string' ? o.school : '',
      builtYmd: isYmd(o.builtYmd) ? o.builtYmd : '',
      toYmd: isYmd(o.toYmd) ? o.toYmd : '',
      next: isYmd(o.next) ? o.next : null,
      ranges: Array.isArray(o.ranges) ? o.ranges.filter(validRange) : [],
      prev: Array.isArray(o.prev) ? o.prev.filter(validRange) : [],
    };
  } catch (e) {
    return emptyStore();
  }
}

const utf8Len = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? (i++, 4) : 3;
  }
  return n;
};

// 저장 글자. 너무 크면 먼 덩어리부터 줄인다(prev부터). 늘 MAX_STORED_BYTES 안이다.
export function serializeYearStore(store) {
  const s = { v: STORE_VERSION, school: store.school, builtYmd: store.builtYmd, toYmd: store.toYmd, next: store.next, ranges: store.ranges.slice(0, MAX_RANGES), prev: store.prev.slice(0, MAX_RANGES) };
  let text = JSON.stringify(s);
  while (utf8Len(text) > MAX_STORED_BYTES && (s.prev.length > 0 || s.ranges.length > 0)) {
    if (s.prev.length > 0) s.prev.pop(); else s.ranges.pop();
    text = JSON.stringify(s);
  }
  return text;
}

// 오늘 할 일이 남았나: 학교가 바뀌었거나, 오늘 시작한 모으기가 없거나, 아직 끝나지 않았으면 true
export function needsWork(store, school, todayYmd) {
  return !store || store.school !== school || store.builtYmd !== todayYmd || store.next !== null;
}

// 오늘 모으기를 시작한다(이미 오늘 시작했으면 그대로). 앞서 끝낸 목록은 prev로 남긴다. 학교가 바뀌면 모두 버린다.
export function beginBuild(store, school, todayYmd) {
  const s = store && store.v === STORE_VERSION ? store : emptyStore();
  if (s.school === school && s.builtYmd === todayYmd) return s;
  const sameSchool = s.school === school;
  const prev = sameSchool ? (s.next === null ? s.ranges : combineRanges(s)) : [];
  return { v: STORE_VERSION, school, builtYmd: todayYmd, toYmd: addDaysYmd(todayYmd, YEAR_DAYS), next: todayYmd, ranges: [], prev: prev.filter((r) => r.e >= todayYmd) };
}

// 키 없이 받은 한 번(core/neis.js parseScheduleChunk 결과)을 반영한다. 행은 날짜 오름차순으로 온다고 본다(collectKeylessSchedule과 같은 가정).
// 잘렸으면 마지막 날짜 앞까지만 완전하다고 보고 그 날부터 다시 받는다. 한 날짜만으로 잘렸으면 받은 만큼 담고 다음 날로 넘어간다.
// 돌려줌: 새 store (실패면 그대로 두고 { error: true }를 붙여 돌려준다)
export function applyChunk(store, chunk) {
  if (!store || store.next === null) return store;
  if (!chunk || chunk.status === 'error') return { ...store, error: true };
  const from = store.next;
  if (chunk.status !== 'ok') return { ...store, next: null }; // 데이터 없음: 이 뒤로는 일정이 없다
  const events = Array.isArray(chunk.events) ? chunk.events : [];
  const truncated = Number.isInteger(chunk.total) && Number.isInteger(chunk.rawCount) && chunk.total > chunk.rawCount && isYmd(chunk.lastYmd);
  if (!truncated) return { ...store, ranges: mergeRanges(store.ranges, events), next: null };
  if (chunk.lastYmd <= from) {
    const next = addDaysYmd(from, 1);
    return { ...store, ranges: mergeRanges(store.ranges, events.filter((e) => e.ymd <= from)), next: next > store.toYmd ? null : next };
  }
  return { ...store, ranges: mergeRanges(store.ranges, events.filter((e) => e.ymd < chunk.lastYmd)), next: chunk.lastYmd };
}

// 키로 한 번에 받은 결과(parseScheduleChunk 또는 parseScheduleResponse 모양)를 반영한다
export function applyWhole(store, parsed) {
  if (!store || store.next === null) return store;
  if (!parsed || parsed.status === 'error') return { ...store, error: true };
  return { ...store, ranges: mergeRanges([], parsed.status === 'ok' && Array.isArray(parsed.events) ? parsed.events : []), next: null };
}

// 지금 보여 줄 덩어리: 이번에 받은 것(받은 날짜까지) + 앞서 다 모은 것 중 아직 못 받은 날짜 뒤쪽
export function combineRanges(store) {
  if (!store) return [];
  if (store.next === null) return store.ranges.slice();
  const covered = store.next; // 이 날짜부터는 아직 이번에 받지 않았다
  const out = store.ranges.map((r) => ({ ...r }));
  for (const p of store.prev) {
    if (p.e < covered) continue; // 이번 것으로 덮였다
    const same = out.find((r) => r.t === p.t && daysBetween(r.e, p.s) <= MERGE_GAP_DAYS && daysBetween(p.e, r.s) <= MERGE_GAP_DAYS);
    if (same) { if (p.e > same.e) same.e = p.e; continue; }
    out.push({ ...p });
  }
  return out.sort(byStart);
}

// 칠판에 보낼 목록: [{ ymd (시작), end, title }] 끝나지 않은 것만, 시작 순, BOARD_MAX개까지
export function boardYearEvents(store, school, todayYmd) {
  if (!store || store.school !== school || !isYmd(todayYmd)) return [];
  return combineRanges(store)
    .filter((r) => r.e >= todayYmd && daysBetween(todayYmd, r.s) <= YEAR_DAYS)
    .slice(0, BOARD_MAX)
    .map((r) => ({ ymd: r.s, end: r.e, title: r.t }));
}

// ---------- 화면 쪽 ----------

// 가까울수록 큰 방울 (1920x1080 캔버스 px)
export function bubbleRadius(dday) {
  const d = Math.max(0, Number(dday) || 0);
  return Math.round(Math.max(76, Math.min(156, 158 - d * 0.45)));
}

const md = (ymd) => `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;

// 받은 목록(boardInfo의 yearEvents) → 방울 항목. 이상한 항목은 건너뛴다. 가까운 것부터 BUBBLE_MAX개.
// 항목: { key, title, ymd, end, dday (시작까지, 진행 중이면 0), label ('D-3' | 'D-day' | '진행 중'), dateText, soon, r }
export function bubbleItems(list, todayYmd) {
  if (!Array.isArray(list) || !isYmd(todayYmd)) return [];
  const out = [];
  const seen = {};
  for (const e of list) {
    if (!e || !isYmd(e.ymd) || typeof e.title !== 'string') continue;
    const title = cleanTitle(e.title);
    const end = isYmd(e.end) && e.end >= e.ymd ? e.end : e.ymd;
    if (title === '' || end < todayYmd) continue;
    const key = `${e.ymd}|${title}`;
    if (seen[key]) continue;
    seen[key] = true;
    const start = daysBetween(todayYmd, e.ymd);
    const ongoing = start < 0 || (start === 0 && end > e.ymd);
    const dday = Math.max(0, start);
    const label = ongoing ? '진행 중' : dday === 0 ? 'D-day' : `D-${dday}`;
    const dateText = end > e.ymd ? `${md(e.ymd)}~${md(end)}` : md(e.ymd);
    out.push({ key, title, ymd: e.ymd, end, dday, label, dateText, soon: dday <= SOON_DAYS, r: bubbleRadius(dday) });
  }
  out.sort((a, b) => a.dday - b.dday || (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0));
  return out.slice(0, BUBBLE_MAX);
}

// 중요 표시(톡 눌러 크게)는 칠판 localStorage에 { v: 1, big: [key...] } 로. 지난 일정의 표시는 읽을 때 버린다.
export function parseBigKeys(text, todayYmd) {
  try {
    const o = typeof text === 'string' && text !== '' ? JSON.parse(text) : null;
    if (!o || o.v !== 1 || !Array.isArray(o.big)) return [];
    return o.big.filter((k) => typeof k === 'string' && /^\d{8}\|.{1,40}$/.test(k) && (!isYmd(todayYmd) || k.slice(0, 8) >= addDaysYmd(todayYmd, -YEAR_DAYS))).slice(-BIG_KEY_MAX);
  } catch (e) {
    return [];
  }
}

export function serializeBigKeys(keys) {
  return JSON.stringify({ v: 1, big: (Array.isArray(keys) ? keys : []).slice(-BIG_KEY_MAX) });
}

export function toggleBigKey(keys, key) {
  const list = Array.isArray(keys) ? keys.slice() : [];
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  return list.slice(-BIG_KEY_MAX);
}
