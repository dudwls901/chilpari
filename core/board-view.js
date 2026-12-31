// 보드 대기 화면에 그릴 내용을 정하는 순수 로직 (시계·화면에 의존하지 않는다).
// - 현재 교시 계산(종 시간이 있을 때만): currentPeriod. 종 시간이 없으면 null이고 화면은 "오늘 N교시" 모양으로 동작한다.
// - 오늘 교시 수와 과목: todayPlan. 시간표가 없어도(NEIS 인증키 없음 등) 종 시간이 있으면 평일에는 종 시간의 교시 수로 만든다.
// - "지금 카드", 오늘 하루 카드, 급식·학사일정 보이기.
import { buildTimetable, formatDday, addDaysYmd, holidayName } from './neis.js';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

// ---------- 종 시간(교시 시간표) ----------
// 입력: { periods: [{ start: 'HH:MM', end: 'HH:MM' }, ...] (1교시부터), lunch?: { start, end } | null }
// 모양이 틀렸거나 시간이 거꾸로면 null (없는 것으로 본다). 돌려주는 값은 분 단위.
const hmToMin = (s) => {
  const m = typeof s === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function parseBells(bells) {
  if (!bells || typeof bells !== 'object' || !Array.isArray(bells.periods) || bells.periods.length === 0 || bells.periods.length > 12) return null;
  const periods = [];
  let last = -1;
  for (const p of bells.periods) {
    const s = p && hmToMin(p.start);
    const e = p && hmToMin(p.end);
    if (s === null || e === null || s === undefined || e === undefined || e <= s || s < last) return null;
    periods.push({ start: s, end: e });
    last = e;
  }
  let lunch = null;
  if (bells.lunch !== undefined && bells.lunch !== null) {
    const s = hmToMin(bells.lunch && bells.lunch.start);
    const e = hmToMin(bells.lunch && bells.lunch.end);
    if (s === null || e === null || e <= s) return null;
    lunch = { start: s, end: e };
  }
  return { periods, lunch };
}

// 점심이 몇 교시 뒤에 오는지 (그 교시 번호; 0이면 1교시 앞). 점심이 없으면 null.
export function lunchAfter(parsed, count) {
  if (!parsed || !parsed.lunch) return null;
  const n = Math.min(count, parsed.periods.length);
  let k = 0;
  for (let i = 0; i < n; i++) if (parsed.periods[i].end <= parsed.lunch.start) k = i + 1;
  return k;
}

// 지금(nowMin: 하루 중 분, 소수 가능)이 몇 교시·쉬는 시간·점심인지. 종 시간이 없으면 null.
// count: 오늘 수업이 있는 교시 수 (그 뒤 교시는 보지 않는다).
// 돌려주는 값: { k: 'class', i, remain, frac } | { k: 'lunch', remain, frac, next } | { k: 'before', remain, next: 0 } | { k: 'break', remain, frac, next } | { k: 'off' }
//   i·next는 0부터 센 교시 번호, remain은 남은 분(올림), frac은 지나온 비율(0~1)
export function currentPeriod(bells, nowMin, count) {
  const b = parseBells(bells);
  if (!b || typeof nowMin !== 'number' || !Number.isFinite(nowMin)) return null;
  const n = Math.min(Number.isInteger(count) && count > 0 ? count : b.periods.length, b.periods.length);
  const ps = b.periods.slice(0, n);
  const m = nowMin;
  for (let i = 0; i < ps.length; i++) {
    if (m >= ps[i].start && m < ps[i].end) return { k: 'class', i, remain: Math.ceil(ps[i].end - m), frac: (m - ps[i].start) / (ps[i].end - ps[i].start) };
  }
  const nextAfter = (t) => { const j = ps.findIndex((p) => p.start >= t); return j < 0 ? null : j; };
  if (b.lunch && m >= b.lunch.start && m < b.lunch.end) {
    return { k: 'lunch', remain: Math.ceil(b.lunch.end - m), frac: (m - b.lunch.start) / (b.lunch.end - b.lunch.start), next: nextAfter(b.lunch.end) };
  }
  if (m < ps[0].start) return { k: 'before', remain: Math.ceil(ps[0].start - m), next: 0, frac: 0 };
  for (let j = 0; j < ps.length - 1; j++) {
    if (m >= ps[j].end && m < ps[j + 1].start) return { k: 'break', remain: Math.ceil(ps[j + 1].start - m), frac: (m - ps[j].end) / (ps[j + 1].start - ps[j].end), next: j + 1 };
  }
  return { k: 'off' };
}

// ---------- 오늘 수업 ----------
// 이번(기본) 주 시간표(boardInfo의 timetable)에서 오늘 날짜의 교시 과목을 뽑는다.
// 돌려주는 값: { count, subjects: ['과학', '', ...] }  count는 가장 늦은 교시 번호(수업이 없으면 0), subjects[i]는 i+1교시(빈 칸은 '')
// 오늘이 휴일(neis.holidayName: 모든 교시가 '신정' 같은 휴일 이름)이면 수업이 없는 날로 보고 { count: 0, subjects: [], holiday: '신정' }을 돌려준다.
export function todaySubjects(timetable, todayYmd) {
  const tt = buildTimetable(timetable);
  if (tt.status !== 'ok' || typeof todayYmd !== 'string') return { count: 0, subjects: [] };
  const day = tt.days.find((d) => d.ymd === todayYmd);
  if (!day || day.periods.length === 0) return { count: 0, subjects: [] };
  const holiday = holidayName(day.periods);
  if (holiday !== '') return { count: 0, subjects: [], holiday };
  const count = Math.max(...day.periods.map((p) => p.period));
  const subjects = [];
  for (let i = 1; i <= count; i++) subjects.push((day.periods.find((p) => p.period === i) || { subject: '' }).subject);
  return { count, subjects };
}

// 오늘 하루의 교시 수와 과목을 정한다 (지금 카드·하루 카드가 쓴다).
// - 이번 주 시간표가 있으면(status 'ok') 그날 과목을 쓴다(그날 수업이 없으면 0교시).
// - 시간표가 'empty'(NEIS에 그 주 내용이 없음: 방학·휴일일 수 있다)면 만들지 않는다.
// - 그 밖(인증키 없음 no_key, 학급 모름, 미지원, 오류, 아직 못 받음)이고 종 시간이 있으면, 평일(월~금)에 한해
//   종 시간의 교시 수만큼 과목 없는 교시를 만든다. 그래야 인증키가 없는 학교도 "지금 N교시"·진행 막대가 나온다.
// input: { timetable (buildTimetable 모양 또는 null), todayYmd ('YYYYMMDD' 또는 ''), bells, dow (기기 시계 요일 0~6, todayYmd가 없을 때만 쓴다) }
// 돌려주는 값: { count, subjects, source: 'timetable' | 'bells' | 'none', holiday? }  holiday는 시간표로 오늘이 휴일일 때만(todaySubjects)
export function todayPlan({ timetable, todayYmd, bells, dow }) {
  const none = { count: 0, subjects: [], source: 'none' };
  const st = timetable && typeof timetable === 'object' ? timetable.status : null;
  if (st === 'ok') return { ...todaySubjects(timetable, todayYmd), source: 'timetable' };
  if (st === 'empty') return none;
  const b = parseBells(bells);
  if (!b) return none;
  let d = null;
  if (typeof todayYmd === 'string' && /^\d{8}$/.test(todayYmd)) d = new Date(Date.UTC(+todayYmd.slice(0, 4), +todayYmd.slice(4, 6) - 1, +todayYmd.slice(6, 8))).getUTCDay();
  else if (Number.isInteger(dow) && dow >= 0 && dow <= 6) d = dow;
  if (d === null || d === 0 || d === 6) return none;
  return { count: b.periods.length, subjects: b.periods.map(() => ''), source: 'bells' };
}

// 날짜 글자를 둘로: '12월 20일' / '일요일' (보드의 formatDate 결과 모양)
export function dateParts(date) {
  return { md: `${date.getMonth() + 1}월 ${date.getDate()}일`, dow: `${DOW[date.getDay()]}요일` };
}

// ---------- 지금 카드 ----------
// input: { state (currentPeriod의 결과 또는 null), count, subjects, todayEvent (오늘 일정 이름 또는 ''), date: {md, dow}, offline }
// 돌려주는 값: { tone: 'accent' | 'neutral' | 'bad', lab, sub, rem, frac, bar }  bar: 진행 막대를 보일지
// fromBells: 교시 수를 종 시간에서 만들었을 때(todayPlan의 source 'bells') true. 그날 실제 수업 수를 모르니 끝 문구에 교시 수를 쓰지 않는다.
// holiday: 오늘이 휴일이면 그 이름(todayPlan의 holiday). 교시·과목 대신 "오늘은 휴일 · 신정"을 보인다.
export function nowCard({ state, count, subjects, todayEvent, date, offline, fromBells, holiday }) {
  const subj = (i) => (subjects && subjects[i]) || '';
  const withSubj = (i) => (subj(i) ? `${i + 1}교시 ${subj(i)}` : `${i + 1}교시`);
  if (offline) return { tone: 'bad', lab: '연결 확인 중', sub: '연결이 끊겼습니다', rem: '와이파이를 확인해 주세요', frac: 0, bar: false };
  if (typeof holiday === 'string' && holiday !== '') return { tone: 'neutral', lab: '오늘은 휴일', sub: holiday, rem: `${date.md} ${date.dow}`, frac: 0, bar: false };
  if (state && count > 0) {
    switch (state.k) {
      case 'class': return { tone: 'accent', lab: `지금 · ${state.i + 1}교시`, sub: subj(state.i) || `${state.i + 1}교시`, rem: `종료까지 ${state.remain}분 남음`, frac: state.frac, bar: true };
      case 'break': return { tone: 'neutral', lab: '쉬는 시간', sub: subj(state.next) || `${state.next + 1}교시`, rem: `${state.remain}분 뒤 ${state.next + 1}교시 시작`, frac: state.frac, bar: true };
      case 'lunch': return { tone: 'neutral', lab: '점심시간', sub: '급식', rem: state.next === null ? `${state.remain}분 뒤 점심 끝` : `${state.remain}분 뒤 ${withSubj(state.next)}`, frac: state.frac, bar: true };
      case 'before': return { tone: 'neutral', lab: '등교 전', sub: withSubj(0), rem: `시작까지 ${state.remain}분`, frac: 0, bar: true };
      default: return { tone: 'neutral', lab: '오늘 수업 끝', sub: '수고했어요', rem: fromBells ? `${date.md} ${date.dow}` : `${count}교시 수업을 마쳤어요`, frac: 1, bar: true };
    }
  }
  // 종 시간이 없으면 시계로 "지금"을 가르지 않는다: 오늘 수업 수와 첫 과목을 알려 준다
  if (count > 0) {
    const first = (subjects || []).findIndex((s) => s);
    return { tone: 'accent', lab: '오늘 수업', sub: `오늘 ${count}교시`, rem: first < 0 ? '시간표를 확인하세요' : `${first + 1}교시 ${subjects[first]}부터`, frac: 0, bar: false };
  }
  if (todayEvent) return { tone: 'neutral', lab: '오늘 일정', sub: todayEvent, rem: `${date.md} ${date.dow}`, frac: 0, bar: false };
  return { tone: 'neutral', lab: '오늘', sub: date.md, rem: date.dow, frac: 0, bar: false };
}

// ---------- 오늘 하루 카드(가로 카드 / 세로 타임라인) ----------
// 교시 카드가 하나도 없을 때의 안내 글. 휴일이면 그 이름을 쓴다.
export const noClassText = (holiday) => (typeof holiday === 'string' && holiday !== '' ? `오늘은 휴일입니다 · ${holiday}` : '오늘은 수업 정보가 없습니다');

const mmText = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// 교시 카드 목록. 종 시간(bells)이 없거나 state가 없으면 시간 없이 모두 같은 보통 카드('')다.
// 항목: { lunch: false, n: 1, subject, cls, start, end } | { lunch: true, on, cls, start, end }   start·end는 'HH:MM' 또는 ''
export function periodCards({ count, subjects, bells, state }) {
  const parsed = state ? parseBells(bells) : null;
  const items = [];
  const lunchK = parsed ? lunchAfter(parsed, count) : null;
  const lunchRow = () => ({ lunch: true, on: state.k === 'lunch', cls: 'lunch' + (state.k === 'lunch' ? ' on' : ''), start: mmText(parsed.lunch.start), end: mmText(parsed.lunch.end) });
  const clsOf = (i) => {
    if (!state) return '';
    if (state.k === 'class' && state.i === i) return 'now';
    if ((state.k === 'class' && i < state.i) || (state.k === 'lunch' && (state.next === null || i < state.next)) || (state.k === 'break' && i < state.next) || state.k === 'off') return 'past';
    if (((state.k === 'break' || state.k === 'before' || state.k === 'lunch') && state.next === i) || (state.k === 'class' && state.i + 1 === i)) return 'next';
    return '';
  };
  if (lunchK === 0) items.push(lunchRow());
  for (let i = 0; i < count; i++) {
    const p = parsed && parsed.periods[i];
    items.push({ lunch: false, n: i + 1, subject: (subjects && subjects[i]) || '', cls: clsOf(i), start: p ? mmText(p.start) : '', end: p ? mmText(p.end) : '' });
    if (lunchK === i + 1) items.push(lunchRow());
  }
  return items;
}

// 글자 길이에 따른 크기 단계: 3자 이하 '', 4~5자 'm', 6자 이상 's' (칸 안에 들어가게 글자를 줄이는 데 쓴다)
export function sizeClass(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? '' : n <= 5 ? 'm' : 's';
}

// 지금 카드의 큰 글자 크기 단계: 3자 이하 'xl', 4자 '', 5~6자 'm', 7자 이상 's'
export function nowSizeClass(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? 'xl' : n === 4 ? '' : n <= 6 ? 'm' : 's';
}

// 호출 화면의 큰 글자(이름) 크기 단계: 글자가 길수록 작게 (칸을 넘지 않게). xl 3자 이하, l 4~5자, m 6자, s 7~8자, xs 9자 이상
export function callSize(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? 'xl' : n <= 5 ? 'l' : n === 6 ? 'm' : n <= 8 ? 's' : 'xs';
}

// ---------- 급식·학사일정 ----------
// 급식: { state: 'ok' | 'empty' | 'none', tag, kcal, dishes: [{ name, nums }] }
//   ok: 급식이 있다(중식이 있으면 중식, 아니면 첫 끼), empty: 급식이 없는 날, none: 받지 못했거나 설정이 없다
export function mealView(info) {
  const meals = info && typeof info === 'object' ? info.meals : null;
  if (meals && meals.status === 'ok' && Array.isArray(meals.items)) {
    const valid = meals.items.filter((it) => it && Array.isArray(it.dishes) && it.dishes.length > 0);
    const item = valid.find((it) => it.type === '중식') || valid[0];
    if (item) {
      const dishes = item.dishes.map((d) => ({ name: String(d && d.name), nums: (Array.isArray(d && d.allergens) ? d.allergens.filter(Number.isInteger) : []).join('.') })).filter((d) => d.name !== '');
      if (dishes.length > 0) return { state: 'ok', tag: String(item.type), kcal: Number.isFinite(item.kcal) ? `${Math.round(item.kcal)} kcal` : '', dishes };
    }
    return { state: 'empty', tag: '', kcal: '', dishes: [] };
  }
  if (meals && meals.status === 'empty') return { state: 'empty', tag: '', kcal: '', dishes: [] };
  return { state: 'none', tag: '', kcal: '', dishes: [] };
}

// 학사일정 칸에 보일 범위 (2026-12-30 현장 확인 뒤): 오늘부터 7일 뒤(D-7)까지, 많아야 5개. 카드는 이 개수가 잘리지 않고 들어가게 잡는다.
export const EVENT_DAYS = 7;
export const EVENT_MAX = 5;

// 학사일정 칸: [{ d: '오늘' | 'D-3', title, sub, today }]. 고르는 규칙:
// - 오늘 일정(today, 또는 upcoming의 dday 0)은 '오늘'로 표시하고 맨 앞에 둔다.
// - 다가오는 일정은 D-1 ~ D-EVENT_DAYS만, 가까운 날부터(같은 날은 받은 순서).
// - 모두 합쳐 EVENT_MAX개까지. 넘치는 것은 버린다(카드 아래로 잘려 보이지 않게).
// 모양이 틀린 항목은 건너뛰고, info가 틀리면 빈 배열.
export function eventItems(info, todayYmd) {
  const ev = info && typeof info === 'object' ? info.events : null;
  if (!ev || ev.status !== 'ok') return [];
  const picked = [];
  for (const t of Array.isArray(ev.today) ? ev.today : []) {
    if (typeof t === 'string' && t !== '') picked.push({ dday: 0, title: t });
  }
  for (const u of Array.isArray(ev.upcoming) ? ev.upcoming : []) {
    if (!u || !Number.isInteger(u.dday) || u.dday < 0 || u.dday > EVENT_DAYS || typeof u.title !== 'string' || u.title === '') continue;
    picked.push({ dday: u.dday, title: u.title });
  }
  const dated = typeof todayYmd === 'string' && /^\d{8}$/.test(todayYmd);
  return picked
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => a.dday - b.dday || a.i - b.i)
    .slice(0, EVENT_MAX)
    .map(({ dday, title }) => {
      if (dday === 0) return { d: '오늘', title, sub: '', today: true };
      let sub = '';
      if (dated) {
        const ymd = addDaysYmd(todayYmd, dday);
        sub = `${Number(ymd.slice(4, 6))}/${Number(ymd.slice(6, 8))} ${DOW[new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay()]}`;
      }
      return { d: formatDday(dday), title, sub, today: false };
    });
}
