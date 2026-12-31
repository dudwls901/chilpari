// 버전 맞추기 0단계 (docs/design-auto-update.md 6장·7장, docs/decisions.md `화면 코드 업데이트`).
// 서버·화면이 서로 버전을 알고, 맞지 않으면 사람에게 알린다. 새로 믿을 것도, 관리자가 할 일도 없다.
//
// 규칙
// - SERVER_VERSION: 사람에게 보여 주는 릴리스 번호('주.부.수'). 릴리스할 때마다 올리고, release/latest.json의 version도 같은 값으로 고친다(시험이 확인한다).
// - API_VERSION: 정수. 공개 함수의 인자·응답 모양이 **호환되지 않게** 바뀔 때만 올린다. 함수·필드를 더하는 것은 올리지 않는다.
// - PAGE_NEEDS_API_VERSION: 이 화면 코드(교사용 웹·보드)가 쓰려면 학교 서버가 최소 몇 API 버전이어야 하는지. 0단계에서는 화면이 서버와 함께 배포되므로 API_VERSION과 같다.
//   화면 코드를 개발자 공개 페이지에서 받게 되면(2단계) 화면이 서버보다 새로울 수 있어 이 값이 쓰인다.
// - 서버 응답의 apiVersion이 없으면 0단계 이전 서버로 보고 0으로 읽는다.
// - 안내 문구는 고정 문구다. 서버나 외부에서 받은 글자를 그대로 사람에게 보이지 않는다(버전 번호는 모양을 검사한 뒤에만 쓴다).

export const SERVER_VERSION = '0.2.6';
export const API_VERSION = 1;
export const PAGE_NEEDS_API_VERSION = 1;

// 개발자가 공개한 최신 릴리스를 학교 서버가 확인하는 간격 (정리 작업 트리거가 1시간마다 돌 때 이 간격이 지났을 때만 묻는다)
export const RELEASE_CHECK_INTERVAL_SEC = 43200; // 12시간
// 최신 릴리스 파일(release/latest.json)에서 읽는 최대 글자 수. 이보다 크면 모양이 틀린 것으로 본다
export const RELEASE_FILE_MAX_CHARS = 2048;

export const SERVER_UPDATE_TEXT = '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요';

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

// '1.2.3' → [1, 2, 3]. 모양이 틀리면 null
export function parseVersion(s) {
  if (typeof s !== 'string') return null;
  const m = VERSION_RE.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// a < b → -1, 같으면 0, a > b → 1. 둘 중 하나라도 모양이 틀리면 null
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (x === null || y === null) return null;
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

// latest가 current보다 새 릴리스인가. 모양이 틀리면 false(알리지 않는다)
export const isNewerRelease = (current, latest) => compareVersions(current, latest) === -1;

// release/latest.json의 글 → 최신 릴리스 번호 또는 null. 모양: { "version": "주.부.수", ... } (다른 칸은 읽지 않는다)
export function readLatestRelease(text) {
  if (typeof text !== 'string' || text.length > RELEASE_FILE_MAX_CHARS) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parseVersion(parsed.version) === null ? null : parsed.version;
}

// 마지막 확인 시각(ms, 없으면 null)과 지금(ms) → 다시 물을 때인가
export function shouldCheckRelease(lastCheckedMs, nowMs) {
  if (!Number.isFinite(nowMs)) return false;
  if (!Number.isFinite(lastCheckedMs) || lastCheckedMs > nowMs) return true; // 기록이 없거나 시계가 거꾸로 갔으면 다시 묻는다
  return nowMs - lastCheckedMs >= RELEASE_CHECK_INTERVAL_SEC * 1000;
}

// 시트를 열 때 띄울 안내 한 줄. 알릴 것이 없으면 null
export function releaseNoticeText(current, latest) {
  if (!isNewerRelease(current, latest)) return null;
  return `칠팔이 새 버전 ${latest}이 나왔습니다. 이 학교 서버는 ${current}입니다. 시트 메뉴 칠팔이 > 서버 업데이트를 누르세요.`;
}

// 서버 응답의 apiVersion → 정수. 없거나 모양이 틀리면 0 (0단계 이전 서버)
export function serverApiOf(result) {
  const v = result && typeof result === 'object' ? result.apiVersion : undefined;
  return Number.isInteger(v) && v >= 0 ? v : 0;
}

// 성공 응답을 보고 "학교 서버 업데이트 필요"를 보일지. 실패 응답(ok가 아님)으로는 판단하지 않는다(null = 모름)
export function needsServerUpdate(result, need = PAGE_NEEDS_API_VERSION) {
  if (!result || typeof result !== 'object' || result.ok !== true) return null;
  return serverApiOf(result) < need;
}

// 진단에 보일 학교 서버 API 버전을 응답 하나로 고친다. prev: 지금 기억한 값(모르면 null).
// - 실패 응답이면 그대로 둔다.
// - partial(앱 모드의 폴링 사건처럼 서버 응답을 옮겨 담으면서 apiVersion 칸을 빠뜨릴 수 있는 것)이면 apiVersion이 실려 있을 때만 고친다.
//   칸이 없다고 0(옛 서버)으로 적으면, boardInfo로 안 바른 값을 다음 폴링 사건이 0으로 덮어 거짓 "서버 업데이트 필요"가 뜬다.
// - 서버가 준 응답 그대로면 칸이 없을 때 0(0단계 이전 서버)으로 본다.
export function nextServerApi(prev, result, partial = false) {
  if (needsServerUpdate(result) === null) return prev;
  if (partial && (result.apiVersion === undefined || result.apiVersion === null)) return prev;
  return serverApiOf(result);
}
