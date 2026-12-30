// 화면 진실 도구 시험 (이슈 #245): 창 관리자 덤프 해석과 원본 캡처 비교. 기기는 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { overlayWindowState, parseRawScreencap, changedFraction, CALL_COVERS_FRACTION } from './screen-truth.mjs';

const PKG = 'kr.chilpari.board';

// 에뮬레이터 API 33 덤프를 줄인 모양(가명 없음, 창 상태 줄만)
const block = ({ pkg = PKG, ty = 'APPLICATION_OVERLAY', size = 'fillxfill', forced = false, onScreen = true, activity = '' } = {}) => [
  `  Window #6 Window{b573a21 u0 ${pkg}${activity}}:`,
  `    mOwnerUid=10179 showForAllUsers=false package=${pkg} appop=SYSTEM_ALERT_WINDOW`,
  `    mAttrs={(0,0)(${size}) gr=TOP START CENTER ty=${ty} fmt=TRANSLUCENT`,
  `    mPolicyVisibility=${!forced} mAppOpVisibility=true mForceHideNonSystemOverlayWindow=${forced}`,
  `    isOnScreen=${onScreen}`,
  `    isVisible=${onScreen}`,
].join('\n');
const dump = (...blocks) => ['WINDOW MANAGER WINDOWS (dumpsys window windows)', ...blocks].join('\n');

test('overlayWindowState: 표', () => {
  const rows = [
    ['홈 화면이 앞: 보임', dump(block()), { found: true, onScreen: true, forceHidden: false, full: true }],
    ['설정 앱이 앞: 시스템이 숨김', dump(block({ forced: true, onScreen: false })), { found: true, onScreen: false, forceHidden: true, full: true }],
    ['대기 중 1x1 창', dump(block({ size: '1x1' })), { found: true, onScreen: true, forceHidden: false, full: false }],
    ['오버레이 창 없음(앱 화면만)', dump(block({ ty: 'BASE_APPLICATION', activity: '/kr.chilpari.board.MainActivity' })), { found: false, onScreen: false, forceHidden: false, full: false }],
    ['다른 앱의 오버레이는 보지 않는다', dump(block({ pkg: 'com.android.systemui' })), { found: false, onScreen: false, forceHidden: false, full: false }],
    ['앱 화면 창과 오버레이가 함께 있으면 오버레이를 본다', dump(block({ ty: 'BASE_APPLICATION', activity: '/x.Main' }), block({ forced: true, onScreen: false })), { found: true, onScreen: false, forceHidden: true, full: true }],
  ];
  for (const [title, text, want] of rows) assert.deepEqual(overlayWindowState(text, PKG), want, title);
});

function raw(w, h, fill, header = 16) {
  const b = Buffer.alloc(header + w * h * 4);
  b.writeUInt32LE(w, 0);
  b.writeUInt32LE(h, 4);
  b.writeUInt32LE(1, 8);
  for (let i = 0; i < w * h; i++) {
    const [r, g, bl] = fill(i);
    b[header + i * 4] = r; b[header + i * 4 + 1] = g; b[header + i * 4 + 2] = bl; b[header + i * 4 + 3] = 255;
  }
  return b;
}

test('parseRawScreencap: 머리 12·16바이트, 어긋나면 null', () => {
  assert.equal(parseRawScreencap(raw(4, 3, () => [0, 0, 0], 12)).header, 12);
  assert.equal(parseRawScreencap(raw(4, 3, () => [0, 0, 0], 16)).header, 16);
  assert.equal(parseRawScreencap(Buffer.alloc(5)), null);
  assert.equal(parseRawScreencap(raw(4, 3, () => [0, 0, 0]).subarray(0, 40)), null);
});

test('changedFraction: 숨겨진 창(시계만 바뀜)과 전체 호출 화면을 가른다', () => {
  const w = 60; const h = 120;
  const settings = parseRawScreencap(raw(w, h, () => [250, 250, 250]));
  const clockTick = parseRawScreencap(raw(w, h, (i) => (i < w * 3 ? [20, 20, 20] : [250, 250, 250]))); // 맨 위 3줄만 다름
  const call = parseRawScreencap(raw(w, h, () => [13, 14, 19]));
  assert.ok(changedFraction(settings, clockTick, { step: 1 }) < CALL_COVERS_FRACTION, '시계만 바뀐 화면은 호출로 보지 않는다');
  assert.ok(changedFraction(settings, call, { step: 1 }) >= CALL_COVERS_FRACTION, '전체 호출 화면은 크게 바뀐다');
  assert.equal(changedFraction(settings, parseRawScreencap(raw(w + 1, h, () => [0, 0, 0]))), null, '크기가 다르면 비교하지 않는다');
});
