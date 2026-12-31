// 종 시간(교시 시간표)을 계산·검사·저장 글자로 바꾸는 순수 로직 (환경에 의존하지 않는다).
// - 시트 메뉴 `교시 시간 설정` 창(server/BellPage.html)과 서버(server/Bell.js)가 같은 코드를 쓴다. 서버가 창이 보낸 값을 다시 검사한다.
// - 보드에는 { periods: [{ start, end }], lunch?: { start, end } } (시각은 'HH:MM')만 간다 (boardBells). 학생 정보는 없다.
// - 시각은 00:00~23:59, 교시는 5~8개.

export const MIN_PERIODS = 5;
export const MAX_PERIODS = 8;
export const DEFAULT_PARAMS = { firstStart: '09:00', classMin: 40, breakMin: 10, count: 6, lunchAfter: 4, lunchMin: 60 };
export const STORE_VERSION = 1;
export const MAX_STORED_CHARS = 2000;

const RANGES = { classMin: [10, 120], breakMin: [0, 60], lunchMin: [0, 180] };

// 'H:MM' · 'HH:MM' · 'HHMM'을 'HH:MM'으로 (00:00~23:59). 아니면 null
export function normalizeHm(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2}):?(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}

export function hmToMin(value) {
  const hm = normalizeHm(value);
  return hm === null ? null : Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
}

// 분 → 'HH:MM'. 하루를 넘으면 24:10처럼 그대로 쓴다(검사가 오류로 알려 준다)
export function minToHm(min) {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

// 입력 칸(계산 재료) 검사. errors: [{ field, message }]
export function checkParams(p) {
  const errors = [];
  const q = p && typeof p === 'object' ? p : {};
  if (normalizeHm(q.firstStart) === null) errors.push({ field: 'firstStart', message: '09:00처럼 24시간 형식으로 써 주세요.' });
  for (const key of ['classMin', 'breakMin', 'lunchMin']) {
    const [lo, hi] = RANGES[key];
    if (!isInt(q[key]) || q[key] < lo || q[key] > hi) errors.push({ field: key, message: `${lo}~${hi}분 사이의 숫자로 써 주세요.` });
  }
  if (!isInt(q.count) || q.count < MIN_PERIODS || q.count > MAX_PERIODS) errors.push({ field: 'count', message: `${MIN_PERIODS}~${MAX_PERIODS} 사이의 숫자로 써 주세요.` });
  else if (isInt(q.lunchMin) && q.lunchMin > 0 && (!isInt(q.lunchAfter) || q.lunchAfter < 1 || q.lunchAfter > q.count - 1)) errors.push({ field: 'lunchAfter', message: `1~${q.count - 1}교시 뒤에만 둘 수 있어요.` });
  return errors;
}

// 입력 칸 → { periods: [{ start, end }], lunch: { start, end } | null }. 칸이 틀렸으면 null.
// 점심은 쉬는 시간 자리를 대신한다(점심 교시 뒤 쉬는 시간은 없고 점심이 끝나면 바로 다음 교시).
export function computeSchedule(p) {
  if (checkParams(p).length > 0) return null;
  let t = hmToMin(p.firstStart);
  const periods = [];
  let lunch = null;
  for (let i = 1; i <= p.count; i++) {
    periods.push({ start: minToHm(t), end: minToHm(t + p.classMin) });
    t += p.classMin;
    if (i === p.count) break;
    if (p.lunchMin > 0 && i === p.lunchAfter) {
      lunch = { start: minToHm(t), end: minToHm(t + p.lunchMin) };
      t += p.lunchMin;
    } else {
      t += p.breakMin;
    }
  }
  return { periods, lunch };
}

const BAD_TIME = '시각을 09:00처럼 24시간 형식으로 써 주세요.';
const OUT_OF_DAY = '하루(00:00~23:59) 안의 시각이어야 해요.';

// 표(직접 고친 값 포함) 검사. 칸 이름: p1.start, p1.end, … , lunch.start, lunch.end
// 돌려주는 값: { ok, errors: [{ field, message }], value } — value는 시각을 HH:MM으로 고친 { periods, lunch } (ok일 때만)
export function validateSchedule(input) {
  const errors = [];
  const add = (field, message) => { if (!errors.some((e) => e.field === field)) errors.push({ field, message }); };
  const src = input && typeof input === 'object' ? input : {};
  const list = Array.isArray(src.periods) ? src.periods : null;
  if (list === null || list.length < MIN_PERIODS || list.length > MAX_PERIODS) {
    return { ok: false, errors: [{ field: 'periods', message: `교시는 ${MIN_PERIODS}~${MAX_PERIODS}개여야 해요.` }], value: null };
  }
  const readTime = (field, raw) => {
    if (typeof raw === 'string') {
      const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
      if (m && Number(m[2]) <= 59 && Number(m[1]) >= 24) { add(field, OUT_OF_DAY); return null; }
    }
    const hm = normalizeHm(raw);
    if (hm === null) { add(field, BAD_TIME); return null; }
    return hm;
  };
  const periods = list.map((p, i) => ({
    start: readTime(`p${i + 1}.start`, p && p.start),
    end: readTime(`p${i + 1}.end`, p && p.end),
  }));
  let last = null; // { n, end(분) }: 앞에서 맞게 읽힌 마지막 교시
  periods.forEach((p, i) => {
    const n = i + 1;
    const s = p.start === null ? null : hmToMin(p.start);
    const e = p.end === null ? null : hmToMin(p.end);
    if (s !== null && e !== null && e <= s) add(`p${n}.end`, '끝나는 시각이 시작보다 늦어야 해요.');
    if (s !== null && last !== null && s < last.end) add(`p${n}.start`, `${last.n}교시가 끝나는 ${minToHm(last.end)} 이후에 시작해야 해요.`);
    if (s !== null && e !== null && e > s) last = { n, end: e };
  });
  let lunch = null;
  const rawLunch = src.lunch;
  if (rawLunch !== undefined && rawLunch !== null) {
    const ls = readTime('lunch.start', rawLunch && rawLunch.start);
    const le = readTime('lunch.end', rawLunch && rawLunch.end);
    const s = ls === null ? null : hmToMin(ls);
    const e = le === null ? null : hmToMin(le);
    if (s !== null && e !== null && e <= s) add('lunch.end', '점심 끝이 시작보다 늦어야 해요.');
    else if (s !== null && e !== null) {
      const first = periods[0].start === null ? null : hmToMin(periods[0].start);
      const lastEnd = periods[periods.length - 1].end === null ? null : hmToMin(periods[periods.length - 1].end);
      periods.forEach((p, i) => {
        const ps = p.start === null ? null : hmToMin(p.start);
        const pe = p.end === null ? null : hmToMin(p.end);
        if (ps !== null && pe !== null && s < pe && ps < e) add('lunch.start', `점심이 ${i + 1}교시와 겹쳐요. 교시와 교시 사이에 있어야 해요.`);
      });
      if (first !== null && s < first) add('lunch.start', '점심은 첫 교시가 시작한 뒤, 교시와 교시 사이에 있어야 해요.');
      if (lastEnd !== null && e > lastEnd) add('lunch.end', '점심은 마지막 교시가 끝나기 전, 교시와 교시 사이에 있어야 해요.');
    }
    lunch = { start: ls, end: le };
  }
  const ok = errors.length === 0;
  return { ok, errors, value: ok ? { periods: periods.map((p) => ({ start: p.start, end: p.end })), lunch } : null };
}

// v가 null·undefined이면 d (칠판 WebView가 오래되어 `??`를 쓰지 않는다, tools/client-compat.mjs)
const orElse = (v, d) => (v == null ? d : v);

// 입력 칸 모양을 읽어 정수로 만든다 (창이 글자로 보낸 값). 읽을 수 없는 칸은 NaN이라 checkParams가 오류로 알려 준다.
export function readParams(raw) {
  const q = raw && typeof raw === 'object' ? raw : {};
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN);
  return { firstStart: orElse(normalizeHm(q.firstStart), q.firstStart), classMin: num(q.classMin), breakMin: num(q.breakMin), count: num(q.count), lunchAfter: num(q.lunchAfter), lunchMin: num(q.lunchMin) };
}

// 저장 글자 (Script Properties 한 키). 입력 칸 값도 함께 두어 창을 다시 열면 그대로 보인다.
export function serializeBells({ params, periods, lunch }) {
  const out = { v: STORE_VERSION, periods: periods.map((p) => ({ start: p.start, end: p.end })), lunch: lunch ? { start: lunch.start, end: lunch.end } : null };
  if (params && checkParams(params).length === 0) out.params = { firstStart: normalizeHm(params.firstStart), classMin: params.classMin, breakMin: params.breakMin, count: params.count, lunchAfter: params.lunchAfter, lunchMin: params.lunchMin };
  return JSON.stringify(out);
}

// 저장 글자 → { params | null, periods, lunch } 또는 null (없음·깨짐·검사 통과 못 함은 모두 "종 시간 없음")
export function parseStored(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_STORED_CHARS) return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.v !== STORE_VERSION) return null;
  const checked = validateSchedule({ periods: o.periods, lunch: o.lunch });
  if (!checked.ok) return null;
  const params = o.params && checkParams(o.params).length === 0 ? readParams(o.params) : null;
  return { params, periods: checked.value.periods, lunch: checked.value.lunch };
}

// 보드로 보낼 모양. 점심이 없으면 lunch 칸을 뺀다(화면 호출은 null 칸을 떨어뜨리므로 처음부터 없게 한다). 저장값이 없거나 깨졌으면 null.
export function boardBells(stored) { // stored: 저장 글자
  const s = parseStored(stored);
  if (!s) return null;
  const out = { periods: s.periods.map((p) => ({ start: p.start, end: p.end })) };
  if (s.lunch) out.lunch = { start: s.lunch.start, end: s.lunch.end };
  return out;
}
