// 웹 보드 화면(B1 연결 설정, B2 대기)의 순수 로직 (docs/spec-poc1.md 7장). 시계는 인자로 받는다.
import { parseConnectionCode } from './token.js';

const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 기기의 지금 시각을 시:분으로 (24시간). date는 Date.
export function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatClockSeconds(date) {
  return `${formatClock(date)}:${pad(date.getSeconds())}`;
}

// form: 'long' '12월 31일 목요일'(기본), 'mid' '12월 31일 (목)', 'short' '12.31 (목)'. 머리줄의 학교 이름이 들어갈 자리가 모자랄 때 줄인다(BADGE_FIT_STEPS)
export function formatDate(date, form = 'long') {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const day = DAYS[date.getDay()];
  if (form === 'short') return `${m}.${d} (${day})`;
  if (form === 'mid') return `${m}월 ${d}일 (${day})`;
  return `${m}월 ${d}일 ${day}요일`;
}

// 대기 화면 머리줄(날짜 + 학급 표의 학교 이름·학년 반)을 맞추는 순서 (2026-12-31 현장: 4K 칠판에서 다섯 글자 학교 이름(가명 예: `가나중학교`)이 `가나...`으로 잘렸다).
// 캔버스가 1920x1080 고정이라 칠판 해상도와 상관없이 왼쪽 칸 폭(배치 A 640px, B 600px)에서 날짜가 자리를 많이 차지한다.
// 학교 이름이 잘리지 않는 첫 단계를 쓴다: 학교 이름 글자를 조금 줄이고 → 날짜를 줄이고 → 그래도 모자라면 마지막 단계에서 말줄임(…).
// 학년 반 글자(42px)는 줄이지 않는다(교실 뒤에서도 보여야 한다). 학교 이름은 22px 아래로 줄이지 않는다.
export const BADGE_FIT_STEPS = Object.freeze([
  Object.freeze({ date: 'long', schoolPx: 30 }),
  Object.freeze({ date: 'long', schoolPx: 26 }),
  Object.freeze({ date: 'mid', schoolPx: 30 }),
  Object.freeze({ date: 'mid', schoolPx: 26 }),
  Object.freeze({ date: 'short', schoolPx: 30 }),
  Object.freeze({ date: 'short', schoolPx: 26 }),
  Object.freeze({ date: 'short', schoolPx: 22 }),
]);

// fits(step) → 그 단계를 입혔을 때 학교 이름이 다 보이면 true. 처음 맞는 단계, 없으면 마지막 단계(말줄임)를 돌려준다.
// 학교 이름이 없으면 첫 단계(날짜를 줄이지 않는다).
export function chooseBadgeStep(hasSchool, fits) {
  if (!hasSchool) return BADGE_FIT_STEPS[0];
  for (const step of BADGE_FIT_STEPS) if (fits(step)) return step;
  return BADGE_FIT_STEPS[BADGE_FIT_STEPS.length - 1];
}

export function className(grade, klass) {
  return `${grade}학년 ${klass}반`;
}

// 머리줄 학급 표 앞에 붙일 학교 이름. 글자가 아니거나 비었으면 ''. 제어 문자는 지우고 앞뒤 공백을 자르며 SCHOOL_LABEL_MAX자까지.
export const SCHOOL_LABEL_MAX = 20;
export function schoolLabel(name) {
  if (typeof name !== 'string') return '';
  return [...name.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, SCHOOL_LABEL_MAX).join('').trim();
}

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

export const BOARD_LIMITS = Object.freeze({ MAX_GRADE: 9, MAX_CLASS: 99 });

// 연결 설정 검사. code는 새로 붙여넣은 연결 코드(비어 있으면 저장된 토큰을 쓴다), savedToken은 이미 저장된 토큰.
// 성공: { ok: true, settings: { token, grade, class } }  실패: { ok: false, error: 'bad_code' | 'bad_grade' | 'bad_class' }
export function validateSettings({ code, grade, klass, savedToken }) {
  let token = '';
  const pasted = typeof code === 'string' ? code.trim() : '';
  if (pasted !== '') {
    const parsed = parseConnectionCode(pasted);
    if (!parsed.ok) return { ok: false, error: 'bad_code' };
    token = parsed.token;
  } else if (typeof savedToken === 'string' && /^[0-9a-f]{64}$/.test(savedToken)) {
    token = savedToken;
  } else {
    return { ok: false, error: 'bad_code' };
  }
  const g = toInt(grade);
  if (g === null || g < 1 || g > BOARD_LIMITS.MAX_GRADE) return { ok: false, error: 'bad_grade' };
  const c = toInt(klass);
  if (c === null || c < 1 || c > BOARD_LIMITS.MAX_CLASS) return { ok: false, error: 'bad_class' };
  return { ok: true, settings: { token, grade: g, class: c } };
}

// 브라우저 저장소에 넣을 글자. 서버 주소는 저장하지 않는다(보드 화면이 그 서버에서 내려온다).
export function serializeSettings(settings) {
  return JSON.stringify({ v: 1, token: settings.token, grade: settings.grade, class: settings.class });
}

// 저장된 글자를 읽는다. 깨졌거나 모양이 다르면 null (다시 설정하게 한다).
export function parseStoredSettings(text) {
  if (typeof text !== 'string' || text === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;
  const checked = validateSettings({ code: '', grade: data.grade, klass: data.class, savedToken: data.token });
  return checked.ok ? checked.settings : null;
}

export const MASKED_CODE = '●●●●●●●●';

// 연결 상태: 마지막 성공이 15초 안이고 연속 실패가 2번 미만이면 연결됨
export const CONNECTED_WITHIN_MS = 15000;
export function connectionState({ lastOkAt, failures, now }) {
  const connected = lastOkAt !== null && lastOkAt !== undefined && failures < 2 && now - lastOkAt <= CONNECTED_WITHIN_MS;
  return { connected, label: connected ? '● 연결됨' : '○ 끊김' };
}

// 다음 폴링까지 기다릴 시간(ms). 응답이 느렸다면 그만큼 줄이고(0 미만은 0), 실패하면 점점 늘린다(최대 30초).
export function nextPollDelayMs({ startedAt, finishedAt, intervalSec, failures }) {
  if (failures > 0) return Math.min(intervalSec * 1000 * 2 ** (Math.min(failures, 4) - 1), 30000);
  return Math.max(0, intervalSec * 1000 - (finishedAt - startedAt));
}

// 연결 테스트·폴링 결과를 사람이 읽을 안내로
export function describePollResult(result) {
  if (!result || typeof result !== 'object') return { ok: false, text: '서버에서 알 수 없는 응답이 왔습니다.' };
  if (result.ok) return { ok: true, text: '연결되었습니다.' };
  const texts = {
    bad_token: '연결 코드가 맞지 않습니다. 관리자에게 새 코드를 받으세요.',
    bad_request: '학년·반을 확인하세요.',
    not_ready: '학교 서버가 아직 준비되지 않았습니다. 관리자에게 알려 주세요.',
    server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 시도하세요.',
  };
  return { ok: false, text: texts[result.error] != null ? texts[result.error] : '연결하지 못했습니다.' };
}

// 마지막으로 띄운 호출 순번을 브라우저에 기억한다 (보드를 껐다 켜도 같은 호출을 또 띄우지 않기 위해).
// 학년·반이 다르면 다른 기록이므로 함께 저장한다.
export function serializeShown(grade, klass, seq) {
  return JSON.stringify({ v: 1, grade, class: klass, seq });
}

export function parseShown(text, grade, klass) {
  if (typeof text !== 'string' || text === '') return 0;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return 0;
  }
  if (!data || data.v !== 1 || data.grade !== grade || data.class !== klass) return 0;
  return Number.isInteger(data.seq) && data.seq >= 0 ? data.seq : 0;
}
