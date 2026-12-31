// 칠판 대기 화면의 쪽(페이지) 넘기기 (2026-12-31 사용자 결정, docs/design-board-pages.md).
// 쪽은 왼쪽부터 [시험 시간표] ← [대기(메인)] → [D-day 방울]. 내용이 없는 쪽은 빠진다(시험 시간표가 없거나 지났을 때, 다가오는 학사일정이 없을 때).
// 화면(server/BoardPage.html)은 이 결과대로 그리기만 한다. 시계·DOM에 의존하지 않는다.
//
// 규칙
// - 집(home)은 대기 화면이다. 다른 쪽에서 RETURN_MS 동안 아무도 만지지 않으면 집으로 돌아온다.
//   시험 날 시험 시간 앞뒤에는 시험 화면이 집이다(2026-12-31 [제안], core/exam-timetable.js examIsHome). 그래서 집을 받는 함수는 home 인자를 받는다(없으면 대기).
// - 호출이 오면 어느 쪽이든 호출 화면이 덮고, 호출이 닫히면 대기 화면으로 돌아온다(화면이 goHome을 부른다).
// - 넘기기는 가장자리 손잡이 단추, 아래 점(쪽 이름) 단추, 화면을 가로로 끌기(스와이프) 세 가지다.
// - 끌기는 방울·시간표 카드·단추 위에서 시작하면 쪽 넘기기로 보지 않는다(화면이 시작 자리를 가린다). 여기서는 움직인 거리만 본다.

export const PAGE_ORDER = Object.freeze(['exam', 'main', 'dday']);
export const HOME = 'main';
export const PAGE_LABELS = Object.freeze({ exam: '시험', main: '대기', dday: 'D-day' });
export const RETURN_MS = 120000; // 2분 동안 만지지 않으면 대기 화면으로
export const DRAG_START_PX = 14; // 이만큼 움직여야 끌기로 가른다 (그 전에는 누르기일 수 있다)
export const DRAG_RATIO = 1.5; // 가로가 세로의 이 배보다 커야 가로 끌기
export const FLIP_FRACTION = 0.22; // 화면 폭의 이 비율 넘게 끌면 넘긴다
export const FLIP_SPEED = 0.6; // 또는 이 속도(px/ms, 화면 좌표) 넘게 튕기면 넘긴다 (짧게 튕겨도 넘어가게)
export const FLIP_MIN_PX = 40; // 튕기기라도 이만큼은 움직여야 한다 (떨림으로 넘어가지 않게)

// 보일 쪽 목록 (왼쪽부터). hasExam: 지나지 않은 시험 시간표가 있나, hasDday: 다가오는 학사일정이 있나
export function availablePages({ hasExam, hasDday } = {}) {
  return PAGE_ORDER.filter((p) => p === HOME || (p === 'exam' && hasExam === true) || (p === 'dday' && hasDday === true));
}

const isPage = (p) => typeof p === 'string' && PAGE_ORDER.includes(p);
const homeOf = (home, pages) => (isPage(home) && (!Array.isArray(pages) || pages.includes(home)) ? home : HOME);

// 처음 상태. now: 기기 시계(ms)
export function createNav(now) {
  return { page: HOME, actAt: typeof now === 'number' && Number.isFinite(now) ? now : 0 };
}

// 지금 쪽이 목록에 없으면(시험이 지났거나 지워짐) 집(없으면 대기 화면)으로
export function normalizeNav(state, pages, home) {
  const s = state && isPage(state.page) ? state : createNav(0);
  return Array.isArray(pages) && pages.includes(s.page) ? s : { page: homeOf(home, pages), actAt: s.actAt };
}

// 이웃 쪽 { left, right } (없으면 null)
export function neighbors(pages, page) {
  const list = Array.isArray(pages) ? pages : [HOME];
  const i = list.indexOf(page);
  if (i < 0) return { left: null, right: null };
  return { left: i > 0 ? list[i - 1] : null, right: i < list.length - 1 ? list[i + 1] : null };
}

// 그 쪽으로 간다(만진 것으로 센다). 목록에 없는 쪽이면 그대로
export function goTo(state, pages, page, now) {
  const s = normalizeNav(state, pages);
  if (!Array.isArray(pages) || !pages.includes(page)) return { page: s.page, actAt: now };
  return { page, actAt: now };
}

// 옆으로 한 칸. dir: -1(왼쪽 쪽으로) | 1(오른쪽 쪽으로). 끝이면 그대로(만진 것으로는 센다)
export function stepPage(state, pages, dir, now) {
  const s = normalizeNav(state, pages);
  const n = neighbors(pages, s.page);
  const to = dir < 0 ? n.left : dir > 0 ? n.right : null;
  return { page: to || s.page, actAt: now };
}

// 화면을 만졌다: 돌아가기 시간을 새로 센다
export function touch(state, now) {
  return { page: state && isPage(state.page) ? state.page : HOME, actAt: now };
}

// 호출이 닫혔을 때·새로 시작할 때: 집으로 (home: 'main' 기본 | 'exam' 시험 날)
export function goHome(state, now, home) {
  return { page: homeOf(home), actAt: typeof now === 'number' ? now : state && state.actAt ? state.actAt : 0 };
}

// 시계가 1초마다 부른다: 집이 아닌 쪽에서 RETURN_MS 동안 만지지 않았으면 집으로
export function autoReturn(state, now, home) {
  const h = homeOf(home);
  if (!state || state.page === h) return state;
  return now - state.actAt >= RETURN_MS ? { page: h, actAt: now } : state;
}

// 아래 점(쪽 이름) 줄: [{ page, label, on }]
export function dots(pages, page) {
  return (Array.isArray(pages) ? pages : [HOME]).map((p) => ({ page: p, label: PAGE_LABELS[p], on: p === page }));
}

// 손잡이 단추: { left: { page, label } | null, right: … }
export function handles(pages, page) {
  const n = neighbors(pages, page);
  const one = (p) => (p ? { page: p, label: PAGE_LABELS[p] } : null);
  return { left: one(n.left), right: one(n.right) };
}

// 누른 뒤 움직인 거리로 끌기를 가른다: 'pending'(아직 모름) | 'h'(가로: 쪽 넘기기) | 'v'(세로: 쪽 넘기기 아님)
export function classifyDrag(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < DRAG_START_PX && ay < DRAG_START_PX) return 'pending';
  return ax > ay * DRAG_RATIO ? 'h' : 'v';
}

// 끌기를 놓았을 때 넘길 방향. dx: 손가락이 움직인 가로 거리(오른쪽 +), ms: 끈 시간, width: 화면 폭(같은 좌표)
// 손가락을 왼쪽으로 끌면(dx < 0) 오른쪽 쪽이 들어온다(1). 돌려줌: -1 | 0 | 1
export function releaseDir(dx, ms, width) {
  if (!Number.isFinite(dx) || !(width > 0)) return 0;
  const speed = ms > 0 ? Math.abs(dx) / ms : 0;
  const far = Math.abs(dx) >= width * FLIP_FRACTION;
  const flick = Math.abs(dx) >= FLIP_MIN_PX && speed >= FLIP_SPEED;
  if (!far && !flick) return 0;
  return dx < 0 ? 1 : -1;
}

// 끄는 동안 쪽 묶음의 가로 위치(px). 끝 쪽에서 더 나갈 곳이 없으면 1/3만 따라간다(고무줄)
export function dragOffset(pages, page, dx) {
  const n = neighbors(pages, page);
  if ((dx > 0 && !n.left) || (dx < 0 && !n.right)) return dx / 3;
  return dx;
}
