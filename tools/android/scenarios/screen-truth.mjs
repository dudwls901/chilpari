// 화면에 정말 보였는가를 앱 밖에서 보는 순수 도구 (이슈 #245).
// WebView 글자 점검(observe)은 창이 시스템에 의해 숨겨져도 '보인다'고 답한다. 그래서 오버레이가 실제로 화면에 있는지는
// 창 관리자 상태(`dumpsys window windows`)와 화면 캡처(`screencap` 원본 픽셀)로 따로 본다. 기기는 쓰지 않는다(입력은 문자열·바이트).

/**
 * `dumpsys window windows` 글에서 [pkg]의 오버레이 창(ty=APPLICATION_OVERLAY) 상태를 찾는다.
 * 돌려줌: { found, onScreen, forceHidden, full }
 *   onScreen: 창 관리자가 그 창을 화면에 두는가(isOnScreen=true)
 *   forceHidden: 시스템이 다른 앱의 오버레이를 숨기는 중인가(mForceHideNonSystemOverlayWindow=true, 설정 앱 등이 앞)
 *   full: 창이 전체 크기인가(fillxfill)
 */
export function overlayWindowState(dump, pkg) {
  const blocks = String(dump).split(/\n(?=\s*Window #\d+ Window\{)/);
  const mine = blocks.find((b) => new RegExp(`package=${pkg.replace(/\./g, '\\.')}\\b`).test(b) && /ty=APPLICATION_OVERLAY/.test(b));
  if (!mine) return { found: false, onScreen: false, forceHidden: false, full: false };
  return {
    found: true,
    onScreen: /isOnScreen=true/.test(mine),
    forceHidden: /mForceHideNonSystemOverlayWindow=true/.test(mine),
    full: /\(fillxfill\)/.test(mine),
  };
}

/**
 * `adb exec-out screencap`(‑p 없음) 원본: 머리(너비·높이·형식, API 28 이상은 색 공간까지 4바이트 더) 뒤에 RGBA 픽셀.
 * 머리 길이는 전체 길이에서 픽셀 길이를 빼서 정한다. 맞지 않으면 null.
 */
export function parseRawScreencap(buf) {
  if (!buf || buf.length < 12) return null;
  const w = buf.readUInt32LE(0);
  const h = buf.readUInt32LE(4);
  const header = buf.length - w * h * 4;
  if (w === 0 || h === 0 || (header !== 12 && header !== 16)) return null;
  return { w, h, header, buf };
}

/**
 * 두 캡처에서 달라진 픽셀의 비율(0~1). 상태 표시줄 시계 같은 작은 변화는 비율이 작다.
 * [step] 픽셀마다 하나씩 견주고, 채널 차이 합이 [tolerance]를 넘으면 달라진 것으로 센다. 크기가 다르면 null.
 */
export function changedFraction(a, b, { step = 31, tolerance = 12 } = {}) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return null;
  const n = a.w * a.h;
  let seen = 0;
  let changed = 0;
  for (let i = 0; i < n; i += step) {
    const pa = a.header + i * 4;
    const pb = b.header + i * 4;
    const d = Math.abs(a.buf[pa] - b.buf[pb]) + Math.abs(a.buf[pa + 1] - b.buf[pb + 1]) + Math.abs(a.buf[pa + 2] - b.buf[pb + 2]);
    seen += 1;
    if (d > tolerance) changed += 1;
  }
  return seen ? changed / seen : null;
}

/** 전체 화면 호출이 떴다고 볼 만큼 화면이 바뀌었는가. 호출 화면은 화면 전체를 덮으므로 크게 바뀐다(숨겨진 창이면 시계 정도만 바뀐다). */
export const CALL_COVERS_FRACTION = 0.3;
