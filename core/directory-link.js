// 공개 학교 목록 서비스와 학교 서버가 함께 쓰는 약속 (docs/spec-board-pairing.md 8장).
// 학교 서버(server/Directory.js)와 운영자 목록 서비스(directory/)가 같은 규칙을 쓰도록 여기 한 곳에 둔다.
//
// 규칙
// - 목록에 가는 것은 NEIS 학교 코드와 이 학교 서버의 웹앱 주소, 1회용 확인값, 등록 비밀뿐이다.
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 어떤 요청에도 넣지 않는다(절대 규칙 2).
// - 등록 비밀은 목록의 이 학교 항목을 고치거나 내릴 때의 증명이다. 학교는 Script Properties에, 목록은 해시만 둔다.
// - 안내 문구는 고정 문구다. 서버가 돌려준 글자를 그대로 사람에게 보이지 않는다.

export const LISTCHECK_PREFIX = 'chilpari-listcheck:';
export const LISTCHECK_NONCE_SEC = 300; // 학교 서버가 1회용 확인값을 들고 있는 시간 (5분)
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 20;
export const SEARCH_LIMIT = 20;

const WEB_APP_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]{1,100}\/|macros\/)s\/[A-Za-z0-9_-]{10,200}\/exec$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const SECRET_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

// 구글 웹앱 배포 주소(/exec)만. /dev(시험 주소)·다른 사이트·물음표 붙은 주소는 아니다.
export const isWebAppUrl = (s) => typeof s === 'string' && s.length <= 400 && WEB_APP_RE.test(s);
export const isNonce = (s) => typeof s === 'string' && NONCE_RE.test(s);
export const isSecret = (s) => typeof s === 'string' && SECRET_RE.test(s);
export const isSchoolCode = (s) => typeof s === 'string' && /^\d{7}$/.test(s);

function uuidHex(u) {
  if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('UUID 형식이 아닙니다');
  return u.replace(/-/g, '').toLowerCase();
}

// 1회용 확인값: UUID 하나 → 16진수 32자
export const makeNonce = (uuid) => uuidHex(uuid);

// 등록 비밀: UUID 둘 → 16진수 64자
export function makeSecret(uuidA, uuidB) {
  const a = uuidHex(uuidA);
  const b = uuidHex(uuidB);
  if (a === b) throw new Error('같은 UUID로는 만들 수 없습니다');
  return a + b;
}

// 목록이 학교 서버에 묻는 주소: <서버주소>?page=listcheck&n=<확인값>
export function listcheckUrl(serverUrl, nonce) {
  if (!isWebAppUrl(serverUrl) || !isNonce(nonce)) return null;
  return `${serverUrl}?page=listcheck&n=${nonce}`;
}

// 학교 서버의 답: 주소의 n이 지금 들고 있는 확인값과 같을 때만 'chilpari-listcheck:<n>', 아니면 'chilpari-listcheck:no'
export function listcheckReply(paramNonce, storedNonce) {
  return isNonce(paramNonce) && isNonce(storedNonce) && paramNonce === storedNonce ? LISTCHECK_PREFIX + paramNonce : LISTCHECK_PREFIX + 'no';
}

// 목록 쪽: 받은 글이 기대한 답인지 (앞뒤 공백만 허용)
export const isListcheckOk = (body, nonce) => isNonce(nonce) && typeof body === 'string' && body.trim() === LISTCHECK_PREFIX + nonce;

// 검색어 정리: 제어문자·꺾쇠 제거, 공백 하나로, 앞뒤 공백 제거. 2~20자가 아니면 null
export function normalizeSearchQuery(q) {
  if (typeof q !== 'string') return null;
  const s = q.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = [...s].length;
  return n >= SEARCH_MIN && n <= SEARCH_MAX ? s : null;
}

// ---- 학교 시트 메뉴의 안내 문구 ----

// 목록 서비스 POST 응답(또는 학교 서버 쪽 실패)을 안내창 { title, message }로 바꾼다.
// kind: 'register' | 'unregister' | 'neisSearch'
const COMMON = Object.freeze({
  network: { title: '목록 서비스에 닿지 못했습니다', message: '인터넷 연결을 확인하고 잠시 뒤 다시 시도해 주세요. 이미 연결된 칠판에는 영향이 없습니다.' },
  busy: { title: '잠시 뒤 다시 시도해 주세요', message: '오늘 등록 요청이 너무 많습니다. 내일 다시 시도하거나 운영자에게 알려 주세요.' },
  bad_request: { title: '요청이 올바르지 않습니다', message: '학교 서버 코드가 오래됐을 수 있습니다. 서버 코드를 새로 넣고 다시 시도해 주세요.' },
  server_error: { title: '목록 서비스에 문제가 있습니다', message: '잠시 뒤 다시 시도해 주세요. 계속되면 운영자에게 알려 주세요.' },
  neis_error: { title: '학교 정보를 가져오지 못했습니다', message: '목록 서비스가 NEIS에서 학교 정보를 가져오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' },
});

const REGISTER = Object.freeze({
  bad_url: { title: '등록하지 못했습니다', message: '이 서버의 웹앱 주소가 배포 주소(https://script.google.com/…/exec)가 아닙니다. 배포 > 배포 관리의 웹 앱 주소를 확인해 주세요.' },
  check_failed: { title: '등록하지 못했습니다', message: '목록 서비스가 이 서버에 확인 요청을 보냈지만 맞는 답을 받지 못했습니다. 웹앱이 "모든 사용자" 액세스로, 최신 코드로 배포돼 있는지 확인해 주세요.' },
  not_found: { title: '등록하지 못했습니다', message: '고른 학교를 NEIS에서 찾지 못했습니다. 학교를 다시 골라 주세요.' },
  url_taken: { title: '등록하지 못했습니다', message: '이 서버 주소는 이미 다른 학교로 목록에 올라가 있습니다. 학교를 잘못 고르지 않았는지 확인해 주세요.' },
});

const UNREGISTER = Object.freeze({
  not_found: { title: '목록에 없습니다', message: '목록에서 이 학교 항목을 찾지 못했습니다. 이미 내려갔을 수 있습니다.' },
  bad_secret: { title: '해제하지 못했습니다', message: '이 서버의 등록 비밀이 목록과 맞지 않습니다. 다른 서버에서 등록한 학교라면 그 서버에서 해제하거나 운영자에게 알려 주세요.' },
});

const UNKNOWN = Object.freeze({ title: '알 수 없는 응답입니다', message: '목록 서비스가 알 수 없는 답을 보냈습니다. 잠시 뒤 다시 시도해 주세요.' });

// 보류(같은 학교 코드에 다른 서버 주소가 이미 공개됨, 2026-12-31 현장: 시험용 서버 주소가 공개로 남아 칠판이 그 서버에 연결됐다).
// 보류는 조용히 지나가면 안 된다: 지금 칠판이 어디로 가는지와, 같은 관리자가 스스로 풀 수 있는 길(예전 시트에서 해제 → 여기서 다시 등록)을 말한다.
// 다시 등록하면 목록은 공개 줄이 없을 때 같은 주소의 보류 줄을 공개로 올린다(directory/core/directory.js planRegister). 목록 서비스를 바꾸지 않는 길이다.
export const PENDING_TITLE = '아직 공개되지 않았습니다 (보류)';
export const PENDING_FIX = "예전 칠팔이 시트(예: 시험용으로 만든 시트)가 있으면: 그 시트에서 칠팔이 > 학교 등록 해제 → 이 시트에서 칠팔이 > 학교 등록을 다시 누르면 바로 공개됩니다. 예전 시트가 없으면 '문의·소식'으로 운영자에게 알려 주세요(운영자가 확인한 뒤 공개합니다).";
export const pendingMessage = (schoolLabel) =>
  `${schoolLabel || '이 학교'}는 이미 다른 서버 주소로 공개 학교 목록에 올라가 있어, 이 서버의 등록은 보류됐습니다. 지금 칠판에서 학교를 고르면 그 예전 서버로 연결됩니다(이 서버가 아님). ${PENDING_FIX} 예전 서버에 연결된 칠판은 공개된 뒤 QR로 다시 연결해 주세요.`;
// 처음 설정 창의 학교 등록 항목 설명과 시트를 열 때 알림(짧게)
export const PENDING_DETAIL = '등록 보류 중: 다른 서버 주소가 이미 공개돼 있어 칠판이 이 서버를 찾지 못합니다. 예전 시트에서 학교 등록 해제 → 여기서 [이 학교로 등록]을 다시 누르세요';
export const PENDING_OPEN_NOTICE = Object.freeze({ title: '학교 등록이 보류 중입니다', message: '칠판이 학교를 고르면 이 서버가 아닌 예전 서버로 연결됩니다. 칠팔이 > 처음 설정의 학교 등록에서 푸는 방법을 보세요.' });

export function directoryNotice(kind, res, schoolLabel = '') {
  if (res && res.ok === true) {
    if (kind === 'register') {
      if (res.state === 'public') return { title: '등록했습니다', message: `${schoolLabel}를 공개 학교 목록에 올렸습니다. 칠판 앱의 '학교 고르기'에서 학교 이름 두세 글자를 입력하면 나옵니다.` };
      if (res.state === 'updated') return { title: '주소를 바꿨습니다', message: `${schoolLabel}의 목록 주소를 이 서버 주소로 바꿨습니다. 이미 연결된 칠판은 예전 주소를 쓰므로, 예전 배포를 지웠다면 칠판을 다시 연결해 주세요.` };
      if (res.state === 'pending') return { title: PENDING_TITLE, message: pendingMessage(schoolLabel) };
      return UNKNOWN;
    }
    if (kind === 'unregister') return { title: '목록에서 내렸습니다', message: '공개 학교 목록에서 이 학교를 내렸습니다. 이미 연결된 칠판은 영향이 없습니다. 새 칠팔이 시트의 등록이 보류돼 있었다면 그 시트에서 칠팔이 > 학교 등록을 다시 누르세요. 그러면 바로 공개됩니다.' };
    return UNKNOWN;
  }
  const error = res && typeof res.error === 'string' ? res.error : 'network';
  const table = kind === 'register' ? REGISTER : kind === 'unregister' ? UNREGISTER : {};
  return (Object.hasOwn(table, error) ? table[error] : null) ?? (Object.hasOwn(COMMON, error) ? COMMON[error] : UNKNOWN);
}

// 학교 한 줄 이름: '샘플중학교(OO교육청)'
export const schoolLabel = (s) => (s && s.name ? (s.region ? `${s.name}(${s.region})` : s.name) : '이 학교');

// 등록 확인 문구 (spec 3-3)
export const registerConfirmText = (s) => `${schoolLabel(s)}를 공개 학교 목록에 올릴까요? 학교 이름과 이 서버 주소만 올라갑니다. 학생 정보와 연결 코드는 올라가지 않습니다.`;

// 목록의 neisSearch 응답을 메뉴 후보 목록으로: [{ code, name, region, kind, address }] 중 모양이 맞는 것만
export function readCandidates(res) {
  if (!res || res.ok !== true || !Array.isArray(res.schools)) return [];
  return res.schools
    .filter((s) => s && isSchoolCode(s.code) && typeof s.name === 'string' && s.name !== '')
    .slice(0, 10)
    .map((s) => ({ code: s.code, name: String(s.name).slice(0, 40), region: String(s.region ?? '').slice(0, 40), kind: String(s.kind ?? '').slice(0, 20), address: String(s.address ?? '').slice(0, 40) }));
}
