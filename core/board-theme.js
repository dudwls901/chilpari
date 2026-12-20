// 보드 대기 화면의 테마(배치 3종 × 밝기 3종)의 순수 로직. 시계·저장소는 인자로 받는다.
// 원칙: 한 화면에 포인트 색 하나. 배치마다 포인트 색이 정해져 있다(a 주황, b 초록, c 보라).
// 선택은 이 보드의 브라우저 저장소에만 둔다(서버로 보내지 않는다).

export const LAYOUTS = Object.freeze(['a', 'b', 'c']);
export const MODES = Object.freeze(['dark', 'light', 'auto']);
export const DEFAULT_THEME = Object.freeze({ lay: 'a', mode: 'dark' });

// 설정 화면에 보일 이름. 색 이름도 함께 보여 준다.
export const LAYOUT_INFO = Object.freeze([
  Object.freeze({ lay: 'a', name: '히어로', color: '주황', hint: '큰 시계와 오늘 수업' }),
  Object.freeze({ lay: 'b', name: '타임라인', color: '초록', hint: '오늘 수업을 세로로' }),
  Object.freeze({ lay: 'c', name: '센터', color: '보라', hint: '시계가 가운데' }),
]);
export const MODE_INFO = Object.freeze([
  Object.freeze({ mode: 'dark', name: '다크' }),
  Object.freeze({ mode: 'light', name: '라이트' }),
  Object.freeze({ mode: 'auto', name: '자동', hint: '07~18시 라이트, 그 밖은 다크' }),
]);

// 자동 밝기: 07시 이상 18시 미만이면 라이트, 아니면 다크 (해 뜨는 시간은 쓰지 않는다)
export const AUTO_LIGHT_FROM_HOUR = 7;
export const AUTO_LIGHT_UNTIL_HOUR = 18;

export const isLayout = (v) => typeof v === 'string' && LAYOUTS.includes(v);
export const isMode = (v) => typeof v === 'string' && MODES.includes(v);

// 저장하거나 고른 값을 다듬는다: 틀린 칸은 기본값으로 (두 칸이 따로 검사된다)
export function normalizeTheme(t) {
  const o = t && typeof t === 'object' ? t : {};
  return { lay: isLayout(o.lay) ? o.lay : DEFAULT_THEME.lay, mode: isMode(o.mode) ? o.mode : DEFAULT_THEME.mode };
}

export function serializeTheme(t) {
  const n = normalizeTheme(t);
  return JSON.stringify({ v: 1, lay: n.lay, mode: n.mode });
}

// 저장된 글자를 읽는다. 없거나 깨졌거나 모양이 다르면 기본값. 어느 한 칸만 틀리면 그 칸만 기본값.
export function parseStoredTheme(text) {
  if (typeof text !== 'string' || text === '') return { ...DEFAULT_THEME };
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ...DEFAULT_THEME };
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return { ...DEFAULT_THEME };
  return normalizeTheme(data);
}

// 밝기를 '다크' 또는 '라이트'로 정한다. hour는 0~23 정수(아니면 다크).
export function resolveMode(mode, hour) {
  if (mode === 'light') return 'light';
  if (mode === 'auto') return Number.isInteger(hour) && hour >= AUTO_LIGHT_FROM_HOUR && hour < AUTO_LIGHT_UNTIL_HOUR ? 'light' : 'dark';
  return 'dark';
}

// 주소의 미리보기 값(?lay=&mode=)을 읽는다: 허용된 값만, 아니면 빈 글자. 저장하지 않는다.
export function parsePreview(params) {
  const p = params && typeof params === 'object' ? params : {};
  return { lay: isLayout(p.lay) ? p.lay : '', mode: isMode(p.mode) ? p.mode : '' };
}

// 화면에 입힐 테마. 미리보기 값이 저장값보다 우선한다. mode는 '다크'/'라이트'로 정해진 값, rawMode는 사람이 고른 값(자동 포함).
export function effectiveTheme(stored, preview, hour) {
  const s = normalizeTheme(stored);
  const p = parsePreview(preview);
  const lay = p.lay || s.lay;
  const rawMode = p.mode || s.mode;
  return { lay, rawMode, mode: resolveMode(rawMode, hour), preview: p.lay !== '' || p.mode !== '' };
}
