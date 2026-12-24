import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THEME, LAYOUTS, MODES, LAYOUT_INFO, MODE_INFO, normalizeTheme, serializeTheme, parseStoredTheme, resolveMode, parsePreview, effectiveTheme } from './board-theme.js';

test('기본값은 히어로(a)·다크', () => assert.deepEqual(DEFAULT_THEME, { lay: 'a', mode: 'dark' }));

test('배치 3종·밝기 3종과 설정 화면에 보일 이름(색 이름 포함)', () => {
  assert.deepEqual([...LAYOUTS], ['a', 'b', 'c']);
  assert.deepEqual([...MODES], ['dark', 'light', 'auto']);
  assert.deepEqual(LAYOUT_INFO.map((l) => [l.lay, l.name, l.color]), [['a', '히어로', '주황'], ['b', '타임라인', '초록'], ['c', '센터', '보라']]);
  assert.deepEqual(MODE_INFO.map((m) => m.mode), ['dark', 'light', 'auto']);
});

// [이름, 입력, 기대]
const PARSE = [
  ['정상(b·light)', JSON.stringify({ v: 1, lay: 'b', mode: 'light' }), { lay: 'b', mode: 'light' }],
  ['정상(c·auto)', JSON.stringify({ v: 1, lay: 'c', mode: 'auto' }), { lay: 'c', mode: 'auto' }],
  ['없음(null)', null, DEFAULT_THEME],
  ['빈 글자', '', DEFAULT_THEME],
  ['깨진 JSON', '{lay', DEFAULT_THEME],
  ['글자가 아닌 값', 5, DEFAULT_THEME],
  ['버전이 다름', JSON.stringify({ v: 2, lay: 'b', mode: 'light' }), DEFAULT_THEME],
  ['배열', '[1,2]', DEFAULT_THEME],
  ['배치만 틀림 → 그 칸만 기본값', JSON.stringify({ v: 1, lay: 'z', mode: 'light' }), { lay: 'a', mode: 'light' }],
  ['밝기만 틀림 → 그 칸만 기본값', JSON.stringify({ v: 1, lay: 'c', mode: 'night' }), { lay: 'c', mode: 'dark' }],
  ['대문자는 틀린 값', JSON.stringify({ v: 1, lay: 'B', mode: 'LIGHT' }), DEFAULT_THEME],
  ['칸이 없음', JSON.stringify({ v: 1 }), DEFAULT_THEME],
];
for (const [name, input, want] of PARSE) test(`저장값 읽기: ${name}`, () => assert.deepEqual(parseStoredTheme(input), want));

test('저장 글자는 읽으면 같은 값이 된다 (모든 조합)', () => {
  for (const lay of LAYOUTS) for (const mode of MODES) assert.deepEqual(parseStoredTheme(serializeTheme({ lay, mode })), { lay, mode });
});

test('저장 글자에는 배치·밝기 값만 있다', () => {
  assert.deepEqual(JSON.parse(serializeTheme({ lay: 'b', mode: 'auto', token: 'x', extra: 1 })), { v: 1, lay: 'b', mode: 'auto' });
  assert.deepEqual(JSON.parse(serializeTheme({ lay: '?', mode: 5 })), { v: 1, lay: 'a', mode: 'dark' });
  assert.deepEqual(normalizeTheme(null), DEFAULT_THEME);
});

// [밝기, 시, 기대]  자동: 07시 이상 18시 미만이 라이트
const MODE_TABLE = [
  ['dark', 12, 'dark'], ['light', 3, 'light'], ['light', 23, 'light'],
  ['auto', 0, 'dark'], ['auto', 6, 'dark'], ['auto', 7, 'light'], ['auto', 12, 'light'], ['auto', 17, 'light'], ['auto', 18, 'dark'], ['auto', 23, 'dark'],
  ['auto', undefined, 'dark'], ['auto', 7.5, 'dark'], ['auto', '12', 'dark'], ['auto', -1, 'dark'], ['auto', 24, 'dark'],
  ['모름', 12, 'dark'], [undefined, 12, 'dark'],
];
for (const [mode, hour, want] of MODE_TABLE) test(`밝기 정하기: ${mode} ${hour}시 → ${want}`, () => assert.equal(resolveMode(mode, hour), want));

test('미리보기 값은 허용된 것만 읽는다', () => {
  assert.deepEqual(parsePreview({ lay: 'b', mode: 'light' }), { lay: 'b', mode: 'light' });
  assert.deepEqual(parsePreview({ lay: 'b' }), { lay: 'b', mode: '' });
  assert.deepEqual(parsePreview({ lay: 'x', mode: '<script>' }), { lay: '', mode: '' });
  assert.deepEqual(parsePreview(null), { lay: '', mode: '' });
  assert.deepEqual(parsePreview({ lay: ['a'], mode: 5 }), { lay: '', mode: '' });
});

test('화면에 입힐 테마: 미리보기가 저장값보다 우선하고 없는 칸은 저장값을 쓴다', () => {
  const stored = { lay: 'c', mode: 'light' };
  assert.deepEqual(effectiveTheme(stored, {}, 12), { lay: 'c', rawMode: 'light', mode: 'light', preview: false });
  assert.deepEqual(effectiveTheme(stored, { lay: 'b' }, 12), { lay: 'b', rawMode: 'light', mode: 'light', preview: true });
  assert.deepEqual(effectiveTheme(stored, { mode: 'dark' }, 12), { lay: 'c', rawMode: 'dark', mode: 'dark', preview: true });
  assert.deepEqual(effectiveTheme(stored, { lay: 'a', mode: 'auto' }, 20), { lay: 'a', rawMode: 'auto', mode: 'dark', preview: true });
  assert.deepEqual(effectiveTheme(null, null, 12), { lay: 'a', rawMode: 'dark', mode: 'dark', preview: false });
  assert.deepEqual(effectiveTheme({ lay: 'zz', mode: 'auto' }, { lay: 'q' }, 9), { lay: 'a', rawMode: 'auto', mode: 'light', preview: false }, '틀린 미리보기는 없는 것으로 본다');
});
