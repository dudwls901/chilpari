// 자동 생성 파일입니다. 직접 고치지 마세요.
// 원본은 core/ 이고, `npm run sync:core`로 다시 만듭니다. (tools/sync-core.mjs)
// 파일마다 `이름_` 상수 하나만 전역에 둡니다. 함수가 아니라서 화면에서 부를 수 없습니다.

const directoryLink_ = (() => {
// 공개 학교 목록 서비스와 학교 서버가 함께 쓰는 약속 (docs/spec-board-pairing.md 8장).
// 학교 서버(server/Directory.js)와 운영자 목록 서비스(directory/)가 같은 규칙을 쓰도록 여기 한 곳에 둔다.
//
// 규칙
// - 목록에 가는 것은 NEIS 학교 코드와 이 학교 서버의 웹앱 주소, 1회용 확인값, 등록 비밀뿐이다.
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 어떤 요청에도 넣지 않는다(절대 규칙 2).
// - 등록 비밀은 목록의 이 학교 항목을 고치거나 내릴 때의 증명이다. 학교는 Script Properties에, 목록은 해시만 둔다.
// - 안내 문구는 고정 문구다. 서버가 돌려준 글자를 그대로 사람에게 보이지 않는다.

const LISTCHECK_PREFIX = 'chilpari-listcheck:';
const LISTCHECK_NONCE_SEC = 300; // 학교 서버가 1회용 확인값을 들고 있는 시간 (5분)
const SEARCH_MIN = 2;
const SEARCH_MAX = 20;
const SEARCH_LIMIT = 20;

const WEB_APP_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]{1,100}\/|macros\/)s\/[A-Za-z0-9_-]{10,200}\/exec$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const SECRET_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

// 구글 웹앱 배포 주소(/exec)만. /dev(시험 주소)·다른 사이트·물음표 붙은 주소는 아니다.
const isWebAppUrl = (s) => typeof s === 'string' && s.length <= 400 && WEB_APP_RE.test(s);
const isNonce = (s) => typeof s === 'string' && NONCE_RE.test(s);
const isSecret = (s) => typeof s === 'string' && SECRET_RE.test(s);
const isSchoolCode = (s) => typeof s === 'string' && /^\d{7}$/.test(s);

function uuidHex(u) {
  if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('UUID 형식이 아닙니다');
  return u.replace(/-/g, '').toLowerCase();
}

// 1회용 확인값: UUID 하나 → 16진수 32자
const makeNonce = (uuid) => uuidHex(uuid);

// 등록 비밀: UUID 둘 → 16진수 64자
function makeSecret(uuidA, uuidB) {
  const a = uuidHex(uuidA);
  const b = uuidHex(uuidB);
  if (a === b) throw new Error('같은 UUID로는 만들 수 없습니다');
  return a + b;
}

// 목록이 학교 서버에 묻는 주소: <서버주소>?page=listcheck&n=<확인값>
function listcheckUrl(serverUrl, nonce) {
  if (!isWebAppUrl(serverUrl) || !isNonce(nonce)) return null;
  return `${serverUrl}?page=listcheck&n=${nonce}`;
}

// 학교 서버의 답: 주소의 n이 지금 들고 있는 확인값과 같을 때만 'chilpari-listcheck:<n>', 아니면 'chilpari-listcheck:no'
function listcheckReply(paramNonce, storedNonce) {
  return isNonce(paramNonce) && isNonce(storedNonce) && paramNonce === storedNonce ? LISTCHECK_PREFIX + paramNonce : LISTCHECK_PREFIX + 'no';
}

// 목록 쪽: 받은 글이 기대한 답인지 (앞뒤 공백만 허용)
const isListcheckOk = (body, nonce) => isNonce(nonce) && typeof body === 'string' && body.trim() === LISTCHECK_PREFIX + nonce;

// 검색어 정리: 제어문자·꺾쇠 제거, 공백 하나로, 앞뒤 공백 제거. 2~20자가 아니면 null
function normalizeSearchQuery(q) {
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
const PENDING_TITLE = '아직 공개되지 않았습니다 (보류)';
const PENDING_FIX = "예전 칠팔이 시트(예: 시험용으로 만든 시트)가 있으면: 그 시트에서 칠팔이 > 학교 등록 해제 → 이 시트에서 칠팔이 > 학교 등록을 다시 누르면 바로 공개됩니다. 예전 시트가 없으면 '문의·소식'으로 운영자에게 알려 주세요(운영자가 확인한 뒤 공개합니다).";
const pendingMessage = (schoolLabel) =>
  `${schoolLabel || '이 학교'}는 이미 다른 서버 주소로 공개 학교 목록에 올라가 있어, 이 서버의 등록은 보류됐습니다. 지금 칠판에서 학교를 고르면 그 예전 서버로 연결됩니다(이 서버가 아님). ${PENDING_FIX} 예전 서버에 연결된 칠판은 공개된 뒤 QR로 다시 연결해 주세요.`;
// 처음 설정 창의 학교 등록 항목 설명과 시트를 열 때 알림(짧게)
const PENDING_DETAIL = '등록 보류 중: 다른 서버 주소가 이미 공개돼 있어 칠판이 이 서버를 찾지 못합니다. 예전 시트에서 학교 등록 해제 → 여기서 [이 학교로 등록]을 다시 누르세요';
const PENDING_OPEN_NOTICE = Object.freeze({ title: '학교 등록이 보류 중입니다', message: '칠판이 학교를 고르면 이 서버가 아닌 예전 서버로 연결됩니다. 칠팔이 > 처음 설정의 학교 등록에서 푸는 방법을 보세요.' });

function directoryNotice(kind, res, schoolLabel = '') {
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
const schoolLabel = (s) => (s && s.name ? (s.region ? `${s.name}(${s.region})` : s.name) : '이 학교');

// 등록 확인 문구 (spec 3-3)
const registerConfirmText = (s) => `${schoolLabel(s)}를 공개 학교 목록에 올릴까요? 학교 이름과 이 서버 주소만 올라갑니다. 학생 정보와 연결 코드는 올라가지 않습니다.`;

// 목록의 neisSearch 응답을 메뉴 후보 목록으로: [{ code, name, region, kind, address }] 중 모양이 맞는 것만
function readCandidates(res) {
  if (!res || res.ok !== true || !Array.isArray(res.schools)) return [];
  return res.schools
    .filter((s) => s && isSchoolCode(s.code) && typeof s.name === 'string' && s.name !== '')
    .slice(0, 10)
    .map((s) => ({ code: s.code, name: String(s.name).slice(0, 40), region: String(s.region ?? '').slice(0, 40), kind: String(s.kind ?? '').slice(0, 20), address: String(s.address ?? '').slice(0, 40) }));
}

return { LISTCHECK_PREFIX, LISTCHECK_NONCE_SEC, SEARCH_MIN, SEARCH_MAX, SEARCH_LIMIT, isWebAppUrl, isNonce, isSecret, isSchoolCode, makeNonce, makeSecret, listcheckUrl, listcheckReply, isListcheckOk, normalizeSearchQuery, PENDING_TITLE, PENDING_FIX, pendingMessage, PENDING_DETAIL, PENDING_OPEN_NOTICE, directoryNotice, schoolLabel, registerConfirmText, readCandidates };
})();

const token_ = (() => {
// 보드 토큰과 연결 코드 (docs/spec-poc1.md 5-2, 5-4). 해시 함수는 인자로 받는다(환경에 의존하지 않기 위해).
// 토큰 평문은 저장하지 않는다. 저장하는 것은 해시뿐이다.

const ERROR_BAD_TOKEN = 'bad_token';

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

// 무작위 UUID 2개(Utilities.getUuid())로 토큰을 만든다: 소문자 16진수 64자
function makeToken(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) {
    if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('토큰을 만들 수 없습니다 (UUID 형식이 아님)');
  }
  if (uuidA === uuidB) throw new Error('토큰을 만들 수 없습니다 (같은 UUID)');
  return (uuidA + uuidB).replace(/-/g, '').toLowerCase();
}

// sha256Hex: 글자 → 소문자 16진수 64자
function hashToken(token, sha256Hex) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new Error('토큰 형식이 맞지 않습니다');
  const h = sha256Hex(token);
  if (typeof h !== 'string' || !HASH_RE.test(h)) throw new Error('해시를 만들 수 없습니다');
  return h;
}

// 길이가 같을 때 모든 글자를 비교한다(맞는 앞부분을 시간차로 알아내지 못하게)
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 요청으로 받은 토큰이 저장된 해시와 맞는지. 토큰이 없거나 틀리거나, 저장된 해시가 없으면(연결 코드 전) bad_token
function verifyToken(token, storedHash, sha256Hex) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { ok: false, error: ERROR_BAD_TOKEN };
  if (typeof storedHash !== 'string' || !HASH_RE.test(storedHash)) return { ok: false, error: ERROR_BAD_TOKEN };
  return constantTimeEqual(hashToken(token, sha256Hex), storedHash) ? { ok: true } : { ok: false, error: ERROR_BAD_TOKEN };
}

// 연결 코드 = 서버 주소 + '#' + 토큰. '#' 뒤는 주소창에서 서버로 보내지지 않는다.
function makeConnectionCode(serverUrl, token) {
  if (typeof serverUrl !== 'string' || !/^https:\/\/[^\s#]+$/.test(serverUrl)) throw new Error('서버 주소가 올바르지 않습니다 (웹앱을 먼저 배포해야 합니다)');
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new Error('토큰 형식이 맞지 않습니다');
  return `${serverUrl}#${token}`;
}

function parseConnectionCode(code) {
  const text = typeof code === 'string' ? code.trim() : '';
  const at = text.lastIndexOf('#');
  if (at < 0) return { ok: false, error: 'bad_code' };
  const serverUrl = text.slice(0, at);
  const token = text.slice(at + 1);
  if (!/^https:\/\/[^\s#]+$/.test(serverUrl) || !TOKEN_RE.test(token)) return { ok: false, error: 'bad_code' };
  return { ok: true, serverUrl, token };
}

// 화면에 보여 줄 가린 표시: 토큰 앞 4자만
function maskConnectionCode(code) {
  const parsed = parseConnectionCode(code);
  return parsed.ok ? `${parsed.serverUrl.slice(0, 24)}…#${parsed.token.slice(0, 4)}${'•'.repeat(8)}` : '(올바르지 않은 코드)';
}

return { ERROR_BAD_TOKEN, makeToken, hashToken, constantTimeEqual, verifyToken, makeConnectionCode, parseConnectionCode, maskConnectionCode };
})();

const neis_ = (() => {
// NEIS 교육정보 Open API의 급식·학사일정 응답을 읽고 보드에 보낼 모양으로 줄이는 순수 함수 (이슈 #92).
// 네트워크와 키 저장은 server/Info.js가 하고, 여기는 문자열·JSON만 다룬다.
//
// 규칙
// - 학생 정보는 다루지 않는다. 보드에 가는 것은 급식 메뉴 글자와 학사일정 제목뿐이다.
// - 키는 URL을 만들 때만 쓰고, 이 파일의 어떤 반환값·오류에도 넣지 않는다.
// - 응답 필드 (공개 Open API 문서 기준)
//   급식 mealServiceDietInfo: MMEAL_SC_NM(조식/중식/석식), DDISH_NM(메뉴, <br/>로 구분, 끝에 알레르기 번호 괄호), CAL_INFO(칼로리 글자)
//   학사일정 SchoolSchedule: AA_YMD(날짜 YYYYMMDD), EVENT_NM(행사명)
//   정상 INFO-000, 데이터 없음 INFO-200, 그 밖의 코드(ERROR-xxx, INFO-300 등)는 오류로 본다. 인증키 오류는 ERROR-290.
//   학교기본정보 schoolInfo: ATPT_OFCDC_SC_CODE(교육청 코드), ATPT_OFCDC_SC_NM(교육청 이름), SD_SCHUL_CODE(학교 코드),
//   SCHUL_NM(학교명), SCHUL_KND_SC_NM(학교급), ORG_RDNMA(도로명주소). 학교 이름 검색은 부분 일치이고 head의 list_total_count가 전체 개수다.
//   시간표 (이슈 #93): 학교급마다 주소가 다르다. 초 elsTimetable, 중 misTimetable, 고 hisTimetable, 특수 spsTimetable.
//   요청 인자는 ATPT_OFCDC_SC_CODE, SD_SCHUL_CODE, TI_FROM_YMD·TI_TO_YMD(주 단위: 월~금, 이슈 #138), GRADE, CLASS_NM. 행에서 읽는 열은 ALL_TI_YMD(날짜), PERIO(교시), ITRT_CNTNT(과목)뿐이다.
//   중·고는 키 없이 실제 응답으로 모양을 확인했다(중: 열 DGHT_CRSE_SC_NM..ITRT_CNTNT, 고: 거기에 ORD_SC_NM·DDDEP_NM·CLRM_NM이 더 있고
//   학과·계열이 다르면 같은 학급 이름의 행이 여러 개일 수 있다). 초(elsTimetable)와 특수(spsTimetable)는 같은 열 이름을 쓸 것으로 보지만 행 응답은 확인하지 못했다(미확인).

const NEIS_BASE = 'https://open.neis.go.kr/hub/';
const MAX_DISHES = 20;
const MAX_TEXT = 40;
const MAX_EVENTS = 40;
const MAX_SCHOOL_CANDIDATES = 10; // 학교 검색에서 한 번에 보여 주는 최대 후보 수 (이보다 많으면 더 구체적으로 입력하게 한다)
const MAX_SCHOOL_QUERY = 30;
const MAX_ADDRESS_WORDS = 3;
const UPCOMING_DAYS = 30;
const MAX_PERIODS = 12; // 시간표에서 받는 교시 수 상한 (PERIO가 1~12인 행만)
const MAX_SUBJECT = 20;
const MAX_SUBJECTS_PER_PERIOD = 3; // 고등학교에서 같은 교시에 행이 여러 개일 때 이어 붙이는 최대 개수
const TIMETABLE_PAGE_SIZE = 200; // 주간 시간표 한 번에 받는 행 수 (월~금 x 최대 12교시 = 60행이 보통이라 한 번이면 충분)
const TIMETABLE_MAX_PAGES = 3; // list_total_count가 더 크면 추가로 받는 최대 쪽 수 (그보다 많으면 받은 것까지만 쓴다)
const WEEK_DAYS = 5; // 월~금
const MAX_GRADE = 6;
const MAX_CLASS = 99;
const TIMETABLE_ENDPOINTS = Object.freeze({ 초등학교: 'elsTimetable', 중학교: 'misTimetable', 고등학교: 'hisTimetable', 특수학교: 'spsTimetable' });
const MAX_UPCOMING = 5; // 보드는 이 가운데 D-7까지 많아야 5개를 보인다(board-view.js EVENT_DAYS·EVENT_MAX)

const ALLERGENS = Object.freeze({
  1: '난류', 2: '우유', 3: '메밀', 4: '땅콩', 5: '대두', 6: '밀', 7: '고등어', 8: '게', 9: '새우', 10: '돼지고기',
  11: '복숭아', 12: '토마토', 13: '아황산류', 14: '호두', 15: '닭고기', 16: '쇠고기', 17: '오징어', 18: '조개류', 19: '잣',
});

const isOfficeCode = (s) => typeof s === 'string' && /^[A-Z]\d{2}$/.test(s);
const isSchoolCode = (s) => typeof s === 'string' && /^\d{7}$/.test(s);
const isNeisKey = (s) => typeof s === 'string' && /^[A-Za-z0-9]{16,64}$/.test(s);

// ---------- 날짜 (한국 시간 기준 YYYYMMDD) ----------
const fmtYmd = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;

function ymdKst(ms) {
  return fmtYmd(new Date(ms + 9 * 3600 * 1000));
}

const ymdToDay = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)) / 86400000;
const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);

function addDaysYmd(ymd, n) {
  return fmtYmd(new Date((ymdToDay(ymd) + n) * 86400000));
}

const daysBetween = (fromYmd, toYmd) => ymdToDay(toYmd) - ymdToDay(fromYmd);

// 그 날이 든 주의 월요일 (일요일은 앞의 월요일). 날짜 모양이 틀리면 null.
function weekStartYmd(ymd) {
  if (!isYmd(ymd)) return null;
  const dow = (ymdToDay(ymd) + 4) % 7; // 0=일 ... 6=토
  return addDaysYmd(ymd, -((dow + 6) % 7));
}

// 월요일이면 true
const isMondayYmd = (ymd) => isYmd(ymd) && weekStartYmd(ymd) === ymd;

// 주 이동 값: 기본 주 기준 정수(음수=지난 주). -26~+26주만 받고, 정수가 아니거나 범위 밖이면 0 (이전 호출의 0·1은 그대로)
const MAX_WEEK_OFFSET = 26;
const normalizeWeekOffset = (v) => (Number.isInteger(v) && Math.abs(v) <= MAX_WEEK_OFFSET ? v + 0 : 0);

// 기본 주(weekOffset 0)의 월요일. 평일(월~금)은 이번 주, 토·일은 다음 주(수업이 없는 주말에 지난 주를 보여 주지 않는다).
// 거기서 offset주만큼 옮긴다(주말에도 똑같이 옮긴다). 날짜가 틀리면 null.
const weekStartFor = (todayYmd, offset) => {
  const start = weekStartYmd(todayYmd);
  if (start === null) return null;
  return addDaysYmd(start, 7 * ((isWeekendYmd(todayYmd) ? 1 : 0) + normalizeWeekOffset(offset)));
};

const isGradeClass = (grade, klass) => Number.isInteger(grade) && grade >= 1 && grade <= MAX_GRADE && Number.isInteger(klass) && klass >= 1 && klass <= MAX_CLASS;

// 한국 시간 HH:MM
function hmKst(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

// 토·일이면 true (학교 시간표가 없는 날이라 NEIS를 부르지 않는다)
function isWeekendYmd(ymd) {
  const dow = (ymdToDay(ymd) + 4) % 7; // 1970-01-01은 목요일: 0=일 ... 6=토
  return dow === 0 || dow === 6;
}

// ---------- 요청 주소 (키가 들어가므로 만든 곳 밖으로 내보내지 않는다) ----------
// 인증키는 선택이다(이슈 #187). 키가 없으면 KEY 인자를 빼고 부른다: NEIS는 키 없이도 답하지만 한 번에 최대 KEYLESS_MAX_ROWS행이고
// pIndex(쪽)는 무시돼 늘 처음 행만 준다(2026-12-23 확인). 응답 머리의 list_total_count(전체 개수)는 맞게 온다.
const KEYLESS_MAX_ROWS = 5;
const hasNeisKey = (cfg) => Boolean(cfg) && typeof cfg.key === 'string' && cfg.key !== '';
const keyPart = (key) => (typeof key === 'string' && key !== '' ? { KEY: key } : {});

function query(params) {
  return Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

function buildMealUrl(cfg, ymd) {
  return `${NEIS_BASE}mealServiceDietInfo?${query({ ...keyPart(cfg.key), Type: 'json', pIndex: 1, pSize: 10, ATPT_OFCDC_SC_CODE: cfg.office, SD_SCHUL_CODE: cfg.school, MLSV_YMD: ymd })}`;
}

// pSize: 한 번에 받을 행 수(기본 100). 연간 학사일정(core/year-events.js)은 키가 있을 때 1000으로 한 번에 받는다(NEIS 상한)
function buildScheduleUrl(cfg, fromYmd, toYmd, pSize = 100) {
  return `${NEIS_BASE}SchoolSchedule?${query({ ...keyPart(cfg.key), Type: 'json', pIndex: 1, pSize, ATPT_OFCDC_SC_CODE: cfg.office, SD_SCHUL_CODE: cfg.school, AA_FROM_YMD: fromYmd, AA_TO_YMD: toYmd })}`;
}

// 학교급 글자(SCHUL_KND_SC_NM)에 맞는 시간표 주소 이름. 지원하지 않는 학교급이면 null.
const timetableEndpoint = (kind) => (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(TIMETABLE_ENDPOINTS, kind) ? TIMETABLE_ENDPOINTS[kind] : null);

// 학급 주간 시간표 요청 (월~금 한 번에). weekStart는 월요일이어야 한다. 학년·반이 틀렸거나 지원하지 않는 학교급이면 null (요청을 만들지 않는다).
// page: 1부터. 응답의 list_total_count가 TIMETABLE_PAGE_SIZE보다 크면 다음 쪽을 부른다.
function buildTimetableUrl(cfg, kind, weekStart, grade, klass, page = 1) {
  const endpoint = timetableEndpoint(kind);
  if (endpoint === null || !isGradeClass(grade, klass) || !isMondayYmd(weekStart) || !Number.isInteger(page) || page < 1 || page > TIMETABLE_MAX_PAGES) return null;
  return `${NEIS_BASE}${endpoint}?${query({ ...keyPart(cfg.key), Type: 'json', pIndex: page, pSize: TIMETABLE_PAGE_SIZE, ATPT_OFCDC_SC_CODE: cfg.office, SD_SCHUL_CODE: cfg.school, TI_FROM_YMD: weekStart, TI_TO_YMD: addDaysYmd(weekStart, WEEK_DAYS - 1), GRADE: grade, CLASS_NM: klass })}`;
}

// 방금 받은 쪽까지로 부족하면(받은 행 < 전체) 다음 쪽이 필요하다. 쪽 수 상한을 넘기면 받은 것까지만 쓴다.
const timetableNeedsNextPage = (fetchedRows, total, page) => Number.isInteger(total) && total > fetchedRows && page < TIMETABLE_MAX_PAGES;

// 이미 고른 학교의 학교급을 다시 알아내는 요청 (설정에 학교급이 없을 때 한 번)
function buildSchoolKindUrl(cfg) {
  return `${NEIS_BASE}schoolInfo?${query({ ...keyPart(cfg.key), Type: 'json', pIndex: 1, pSize: 5, ATPT_OFCDC_SC_CODE: cfg.office, SD_SCHUL_CODE: cfg.school })}`;
}

// 학교 코드 하나로 학교기본정보(교육청 코드·이름·학교급)를 읽는 요청. 교육청 코드를 모를 때 쓴다(이슈 #187: 학교 등록에서 고른 학교를 NEIS 학교로도 저장).
// 키가 없어도 된다(행 하나). 학교 코드 모양이 틀리면 null.
function buildSchoolByCodeUrl(key, schoolCode) {
  if (!isSchoolCode(schoolCode)) return null;
  return `${NEIS_BASE}schoolInfo?${query({ ...keyPart(key), Type: 'json', pIndex: 1, pSize: 5, SD_SCHUL_CODE: schoolCode })}`;
}

// 학교 이름으로 학교 코드를 찾는 요청 (이슈 #92). 후보가 MAX_SCHOOL_CANDIDATES보다 많은지는 응답의 전체 개수로 안다.
// 키가 없으면(null) 키 없이 부른다: 후보는 최대 KEYLESS_MAX_ROWS곳만 오고, 더 있는지는 keylessSearchTruncated로 안다.
function buildSchoolSearchUrl(key, schoolName) {
  return `${NEIS_BASE}schoolInfo?${query({ ...keyPart(key), Type: 'json', pIndex: 1, pSize: MAX_SCHOOL_CANDIDATES, SCHUL_NM: schoolName })}`;
}

// 키 없이 찾은 결과가 잘렸는가(전체 개수가 받은 후보보다 많다). 잘렸으면 목록 서비스의 후보 찾기(최대 10곳)를 쓴다.
const keylessSearchTruncated = (found) => Boolean(found) && found.status === 'ok' && Number.isInteger(found.total) && found.total > found.schools.length;

// 입력한 학교 이름을 정리한다 (제어문자 제거, 공백 정리, 길이 제한). 비어 있으면 ''.
function normalizeSchoolQuery(text) {
  return (text == null ? '' : String(text)).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_SCHOOL_QUERY).trim();
}

// ---------- 응답 읽기 ----------
// { status: 'ok' | 'empty' | 'error', rows }  (empty = 데이터 없음, error = 오류. 둘은 다르게 다룬다)
function unwrap(json, rootName) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return { status: 'error', rows: [], code: null, total: 0 };
  const result = json.RESULT;
  if (result && typeof result === 'object' && !Array.isArray(json[rootName])) {
    const c = typeof result.CODE === 'string' ? result.CODE : null;
    return { status: c === 'INFO-200' ? 'empty' : 'error', rows: [], code: c, total: 0 };
  }
  const root = json[rootName];
  if (!Array.isArray(root)) return { status: 'error', rows: [], code: null, total: 0 };
  let code = null;
  let rows = null;
  let total = 0;
  for (const part of root) {
    if (part && Array.isArray(part.head)) {
      for (const h of part.head) {
        if (h && h.RESULT && typeof h.RESULT.CODE === 'string') code = h.RESULT.CODE;
        if (h && Number.isInteger(h.list_total_count)) total = h.list_total_count;
      }
    }
    if (part && Array.isArray(part.row)) rows = part.row;
  }
  if (code === 'INFO-200') return { status: 'empty', rows: [], code, total: 0 };
  if (code !== 'INFO-000' || rows === null) return { status: 'error', rows: [], code, total };
  return { status: 'ok', rows: rows.filter((r) => r && typeof r === 'object'), code, total };
}

const clean = (s) => (s == null ? '' : String(s)).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

// "된장국 (5.6.13)" → { name: '된장국', allergens: [5, 6, 13] }
function parseDish(text) {
  const m = (text == null ? '' : String(text)).match(/\s*\((\d{1,2}(?:\.\d{1,2})*)\)\s*$/);
  const allergens = m ? [...new Set(m[1].split('.').map(Number).filter((n) => n >= 1 && n <= 19))].sort((a, b) => a - b) : [];
  const name = clean(m ? String(text).slice(0, m.index) : text);
  return { name, allergens };
}

function parseMealResponse(json) {
  const u = unwrap(json, 'mealServiceDietInfo');
  if (u.status !== 'ok') return { status: u.status, items: [] };
  const items = [];
  for (const row of u.rows) {
    const dishes = (row.DDISH_NM == null ? '' : String(row.DDISH_NM)).split(/<br\s*\/?>/i).map(parseDish).filter((d) => d.name !== '').slice(0, MAX_DISHES);
    if (dishes.length === 0) continue;
    const kcal = parseFloat((row.CAL_INFO == null ? '' : String(row.CAL_INFO)));
    items.push({ type: clean(row.MMEAL_SC_NM) || '급식', dishes, kcal: Number.isFinite(kcal) && kcal > 0 ? Math.round(kcal) : null });
  }
  return items.length === 0 ? { status: 'empty', items: [] } : { status: 'ok', items };
}

const byYmd = (a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0);

function dedupeEvents(list) {
  const seen = new Set();
  const events = [];
  for (const e of list) {
    if (seen.has(e.ymd + e.title)) continue;
    seen.add(e.ymd + e.title);
    events.push(e);
  }
  return events.sort(byYmd);
}

function parseScheduleResponse(json) {
  const c = parseScheduleChunk(json);
  if (c.status !== 'ok') return { status: c.status, events: [] };
  return c.events.length === 0 ? { status: 'empty', events: [] } : { status: 'ok', events: c.events.slice(0, MAX_EVENTS) };
}

// 학사일정 한 번의 응답: { status, events(중복 뺀 것, 날짜순), rawCount(응답 행 수), total(NEIS가 말한 전체 개수), lastYmd(행 중 가장 늦은 날짜 또는 null) }
// 키 없이 부를 때 잘렸는지(total > rawCount)와 어디까지 믿을 수 있는지(lastYmd)를 가리는 데 쓴다.
function parseScheduleChunk(json) {
  const u = unwrap(json, 'SchoolSchedule');
  if (u.status !== 'ok') return { status: u.status, events: [], rawCount: 0, total: 0, lastYmd: null };
  const list = [];
  let lastYmd = null;
  for (const row of u.rows) {
    const ymd = (row.AA_YMD == null ? '' : String(row.AA_YMD));
    if (!isYmd(ymd)) continue;
    if (lastYmd === null || ymd > lastYmd) lastYmd = ymd;
    const title = clean(row.EVENT_NM);
    if (title !== '') list.push({ ymd, title });
  }
  return { status: 'ok', events: dedupeEvents(list), rawCount: u.rows.length, total: u.total, lastYmd };
}

// ---------- 키 없는 학사일정: 좁혀 가며 받기 (이슈 #187, docs/design-admin-setup.md 2-4) ----------
// 키 없이는 한 번에 KEYLESS_MAX_ROWS행만 오고 쪽 넘기기가 안 된다. 행은 날짜 오름차순으로 온다고 본다(확인한 학교들에서 그랬다. 보장된 규칙은 아니다).
// fetchRange(fromYmd, toYmd) → parseScheduleChunk 결과. 동기 함수다(서버의 UrlFetchApp).
// 1) [from, to]를 부른다. 잘리지 않았으면(total ≤ rawCount) 끝.
// 2) 잘렸으면 마지막 날짜 L보다 앞선 날의 일정만 완전하다고 보고 담는다. 다음은 [L, to].
// 3) 한 날짜만으로 잘렸으면(L = from) 그 날의 받은 행만 담고 다음 날로 넘어간다(같은 요청을 되풀이하지 않는다).
// 4) 오늘 일정과 다가오는 일정 MAX_UPCOMING개가 완전해지면 멈춘다. 요청은 최대 maxRequests번.
// 5) 첫 요청이 실패하면 { status: 'error' }. 나중 요청이 실패하면 그때까지 완전한 날만 쓴다.
// 결과: parseScheduleResponse와 같은 모양 { status: 'ok'|'empty'|'error', events } 에 requests(부른 횟수)를 붙인다.
const KEYLESS_SCHEDULE_MAX_REQUESTS = 4;

function collectKeylessSchedule(fetchRange, fromYmd, toYmd, maxRequests = KEYLESS_SCHEDULE_MAX_REQUESTS) {
  if (!isYmd(fromYmd) || !isYmd(toYmd) || fromYmd > toYmd) return { status: 'error', events: [], requests: 0 };
  const done = [];
  let from = fromYmd;
  let requests = 0;
  const finish = () => {
    const events = dedupeEvents(done).slice(0, MAX_EVENTS);
    return { status: events.length === 0 ? 'empty' : 'ok', events, requests };
  };
  while (requests < maxRequests && from <= toYmd) {
    let r;
    try {
      r = fetchRange(from, toYmd);
    } catch (e) {
      r = null;
    }
    requests++;
    if (!r || r.status === 'error') return requests === 1 ? { status: 'error', events: [], requests } : finish();
    if (r.status !== 'ok') break; // empty: 이 범위에는 더 없다
    const events = Array.isArray(r.events) ? r.events : [];
    const truncated = Number.isInteger(r.total) && Number.isInteger(r.rawCount) && r.total > r.rawCount && isYmd(r.lastYmd);
    if (!truncated) {
      done.push(...events);
      break;
    }
    if (r.lastYmd <= from) {
      done.push(...events.filter((e) => e.ymd <= from)); // 그 날 하나로 넘쳤다: 받은 만큼만
      from = addDaysYmd(from, 1);
    } else {
      done.push(...events.filter((e) => e.ymd < r.lastYmd));
      from = r.lastYmd;
    }
    if (summarizeEvents(dedupeEvents(done), fromYmd).upcoming.length >= MAX_UPCOMING) break;
  }
  return finish();
}

// 시간표 한 쪽 읽기: { status: 'ok'|'empty'|'error', rows: [{ ymd, period, subject }], rawCount, total, code? }
// rawCount는 응답의 행 수, total은 NEIS가 말한 전체 행 수(다음 쪽이 필요한지 가리는 데 쓴다). code는 NEIS 결과 코드(INFO-xxx/ERROR-xxx 모양만).
// 날짜가 아닌 행, 교시가 1~12가 아닌 행, 과목이 빈 행은 버린다. 주 단위로 모으는 것은 buildWeekTimetable이 한다.
const safeNeisCode = (c) => (typeof c === 'string' && /^(INFO|ERROR)-\d{3}$/.test(c) ? c : undefined);
const subjectText = (s) => clean(s).slice(0, MAX_SUBJECT).trim();

function parseTimetableResponse(json, kind) {
  const endpoint = timetableEndpoint(kind);
  if (endpoint === null) return { status: 'error', rows: [], rawCount: 0, total: 0 };
  const u = unwrap(json, endpoint);
  const code = safeNeisCode(u.code);
  if (u.status !== 'ok') return { status: u.status, rows: [], rawCount: 0, total: 0, ...(u.status === 'error' && code ? { code } : {}) };
  const rows = [];
  for (const row of u.rows) {
    const ymd = (row.ALL_TI_YMD == null ? '' : String(row.ALL_TI_YMD)).trim();
    const period = Number((row.PERIO == null ? '' : String(row.PERIO)).trim());
    const subject = subjectText(row.ITRT_CNTNT);
    if (!isYmd(ymd) || !Number.isInteger(period) || period < 1 || period > MAX_PERIODS || subject === '') continue;
    rows.push({ ymd, period, subject });
  }
  return { status: 'ok', rows, rawCount: u.rows.length, total: u.total };
}

// 여러 쪽에서 모은 행으로 그 주(월~금)의 시간표를 만든다: { status: 'ok'|'empty', weekStartYmd, days: [{ ymd, periods: [{ period, subject }] }] }
// 같은 날·같은 교시 행이 여러 개(고등학교의 학과·계열)면 서로 다른 과목을 ' / '로 잇는다(최대 3개). 그 주 밖 날짜의 행은 버린다.
function buildWeekTimetable(weekStart, rows) {
  if (!isMondayYmd(weekStart)) return { status: 'empty', days: [] };
  const days = [];
  for (let i = 0; i < WEEK_DAYS; i++) days.push({ ymd: addDaysYmd(weekStart, i), map: new Map() });
  for (const r of Array.isArray(rows) ? rows : []) {
    const day = r && days.find((d) => d.ymd === r.ymd);
    if (!day || !Number.isInteger(r.period) || r.period < 1 || r.period > MAX_PERIODS || typeof r.subject !== 'string' || r.subject === '') continue;
    const list = day.map.get(r.period) || [];
    if (!list.includes(r.subject) && list.length < MAX_SUBJECTS_PER_PERIOD) list.push(r.subject);
    day.map.set(r.period, list);
  }
  const out = days.map((d) => ({ ymd: d.ymd, periods: [...d.map.entries()].sort((a, b) => a[0] - b[0]).map(([period, list]) => ({ period, subject: list.join(' / ') })) }));
  return out.some((d) => d.periods.length > 0) ? { status: 'ok', weekStartYmd: weekStart, days: out } : { status: 'empty', weekStartYmd: weekStart, days: [] };
}

// 그 주(월~금)의 시간표 행을 쪽마다 받아 모은다(학교 서버 Info.js와 목록 서비스의 시간표 중계가 같이 쓴다).
// fetchParsed(url, parse): 요청해 parse(JSON 또는 null)를 돌려준다. 키가 든 주소라 부르는 쪽이 예외 문구를 남기지 않는다.
// 전체 행이 한 쪽을 넘으면 최대 TIMETABLE_MAX_PAGES쪽까지 받고, 중간 쪽이 실패하면 일부만 보이지 않게 통째로 오류로 본다.
// 결과: buildWeekTimetable 모양({ status: 'ok'|'empty', weekStartYmd, days }) 또는 { status: 'empty'|'error', code? }
function collectWeekTimetable(fetchParsed, cfg, kind, weekStart, grade, klass) {
  const rows = [];
  let raw = 0;
  for (let page = 1; page <= TIMETABLE_MAX_PAGES; page++) {
    const url = buildTimetableUrl(cfg, kind, weekStart, grade, klass, page);
    if (url === null) return { status: 'error' };
    const r = fetchParsed(url, (json) => parseTimetableResponse(json, kind));
    if (!r || r.status !== 'ok') return page === 1 && r ? { status: r.status, code: r.code } : { status: 'error' };
    rows.push(...r.rows);
    raw += r.rawCount;
    if (!timetableNeedsNextPage(raw, r.total, page) || r.rawCount === 0) break;
  }
  return buildWeekTimetable(weekStart, rows);
}

// 학교기본정보 응답에서 학교급 글자를 읽는다. 못 읽으면 null.
function parseSchoolKind(json) {
  const found = parseSchoolResponse(json);
  return found.status === 'ok' && found.schools.length > 0 && found.schools[0].kind !== '' ? found.schools[0].kind : null;
}

// ---------- 학교 찾기 ----------
// 결과: { status, schools, total }
//   status: 'ok' | 'empty'(검색 결과 없음) | 'bad_key'(인증키 오류) | 'too_many'(후보가 너무 많음, schools는 비운다) | 'error'
//   schools: [{ office, officeName, school, name, kind, address }]  (교육청 코드·학교 코드는 모양이 맞는 것만)
function parseSchoolResponse(json) {
  const u = unwrap(json, 'schoolInfo');
  if (u.code === 'ERROR-290') return { status: 'bad_key', schools: [], total: 0 };
  if (u.status !== 'ok') return { status: u.status, schools: [], total: 0 };
  const schools = [];
  for (const row of u.rows) {
    const office = (row.ATPT_OFCDC_SC_CODE == null ? '' : String(row.ATPT_OFCDC_SC_CODE));
    const school = (row.SD_SCHUL_CODE == null ? '' : String(row.SD_SCHUL_CODE));
    const name = clean(row.SCHUL_NM);
    if (!isOfficeCode(office) || !isSchoolCode(school) || name === '') continue;
    schools.push({ office, officeName: clean(row.ATPT_OFCDC_SC_NM), school, name, kind: clean(row.SCHUL_KND_SC_NM), address: addressHead(row.ORG_RDNMA) });
  }
  const total = Math.max(u.total, schools.length);
  if (total > MAX_SCHOOL_CANDIDATES) return { status: 'too_many', schools: [], total };
  return schools.length === 0 ? { status: 'empty', schools: [], total: 0 } : { status: 'ok', schools, total };
}

// 도로명주소의 앞부분(시·구·길 정도). 상세 번지는 후보를 가리는 데 필요 없으므로 버린다.
function addressHead(text) {
  return clean(text).split(' ').slice(0, MAX_ADDRESS_WORDS).join(' ');
}

// 후보 한 줄: "1. 가나다초등학교 (초등학교) / 가상교육청 / 가상시 나구 다로"
function schoolCandidateLine(school, index) {
  const parts = [school.kind ? `${school.name} (${school.kind})` : school.name, school.officeName, school.address].filter((x) => x !== '');
  return `${index + 1}. ${parts.join(' / ')}`;
}

const schoolCandidateText = (schools) => schools.map(schoolCandidateLine).join('\n');

// 후보 번호 입력 읽기: '2', ' 2 ', '2번'만 받는다. 범위 밖이거나 그 밖의 글자면 null, 맞으면 0부터 시작하는 위치.
function parseSchoolChoice(text, count) {
  const m = (text == null ? '' : String(text)).trim().match(/^(\d{1,2})\s*번?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= count ? n - 1 : null;
}

// 학교 찾기 실패 안내문 (고정 문구. 요청 주소와 키는 어디에도 들어가지 않는다)
const SCHOOL_SEARCH_NOTICE = Object.freeze({
  empty_query: { title: '학교 이름을 입력하세요', message: '학교 이름이 비어 있습니다. 이름의 일부만 입력해도 됩니다 (예: 가나다초).' },
  empty: { title: '찾은 학교가 없습니다', message: '입력한 이름으로 찾은 학교가 없습니다. 이름의 일부만 입력하거나 띄어쓰기를 바꿔 다시 시도해 보세요.' },
  too_many: { title: '학교가 너무 많습니다', message: `검색된 학교가 ${MAX_SCHOOL_CANDIDATES}곳을 넘습니다. 학교 이름을 더 구체적으로 입력해 다시 시도해 주세요 (예: 지역 이름까지 붙여서).` },
  bad_key: { title: '인증키를 확인해 주세요', message: '인증키가 올바르지 않다고 나옵니다. 저장하지 않았습니다. NEIS 교육정보 개방 포털의 인증키를 확인해 메뉴 `NEIS 인증키 넣기 (선택, 보통 필요 없음)`로 다시 넣어 주세요. 인증키가 없어도 급식·학사일정·주간 시간표는 나옵니다.' },
  error: { title: '학교를 찾지 못했습니다', message: 'NEIS에서 학교 정보를 가져오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' },
  bad_choice: { title: '저장하지 않았습니다', message: '번호를 잘못 입력했습니다. 목록에 있는 번호 하나만 입력해 주세요. 처음부터 다시 시도해 주세요.' },
});

// 오늘 일정과 앞으로 UPCOMING_DAYS일 안의 가까운 일정(D-day)
function summarizeEvents(events, todayYmd) {
  const today = [];
  const upcoming = [];
  for (const e of events) {
    const d = daysBetween(todayYmd, e.ymd);
    if (d === 0) today.push(e.title);
    else if (d > 0 && d <= UPCOMING_DAYS && upcoming.length < MAX_UPCOMING) upcoming.push({ title: e.title, dday: d });
  }
  return { today, upcoming };
}

// ---------- 마지막 성공값 ----------
// part: { ymd, data } (가져온 날과 읽은 결과). 지금 쓸 수 있으면 data, 아니면 null.
function usablePart(part, todayYmd, maxAgeDays) {
  if (!part || typeof part !== 'object' || !isYmd(part.ymd) || !part.data || typeof part.data !== 'object') return null;
  const age = daysBetween(part.ymd, todayYmd);
  return age >= 0 && age <= maxAgeDays ? part.data : null;
}

// 보드에 보낼 값. meal: parseMealResponse 결과 또는 null(못 가져옴), schedule: parseScheduleResponse 결과 또는 null.
// 못 가져온 부분은 status 'error'로 보내고, 보드는 그 부분을 조용히 숨긴다.
// timetable(선택): buildTimetable의 결과. 없으면 status 'none'(학급을 모름)으로 보낸다.
function buildInfo(todayYmd, meal, schedule, timetable) {
  const m = meal && meal.status !== 'error' ? meal : { status: 'error', items: [] };
  const s = schedule && schedule.status !== 'error' ? schedule : { status: 'error', events: [] };
  return {
    ymd: todayYmd,
    meals: { status: m.status, items: m.status === 'ok' ? m.items : [] },
    events: { status: s.status, ...(s.status === 'ok' ? summarizeEvents(s.events, todayYmd) : { today: [], upcoming: [] }) },
    timetable: buildTimetable(timetable),
  };
}

const TIMETABLE_STATUSES = Object.freeze(['ok', 'empty', 'error', 'unsupported', 'none', 'no_key']);
// 시간표를 어느 키로 가져왔나 (2026-12-31 결정): school = 학교가 넣은 인증키로 학교 서버가 직접, operator = 개발자 공용 키로 목록 서비스가 중계
const TIMETABLE_SOURCES = Object.freeze(['school', 'operator']);

// 시간표(주간)를 보드에 보낼 모양으로 줄인다:
//   { status, days: [{ ymd, periods: [{ period, subject }] }], weekStartYmd?, weekOffset?, updatedYmd?, updatedHm?, code? }
// status: ok(표시) / empty(내용 없음) / error(가져오지 못함) / unsupported(학교급 미지원) / none(학급을 모름)
//   / no_key(학교 인증키가 없고 개발자 공용 키 중계도 쓸 수 없어 부르지 않음: 목록 서비스에 학교가 공개 등록돼 있지 않음. 이슈 #187, 2026-12-31)
// source(선택): ok·empty일 때만 TIMETABLE_SOURCES 중 하나를 싣는다(진단 화면용).
// days는 ok일 때만 채우고(월~금 최대 5일), 어느 날에도 교시가 없으면 empty로 바꾼다. weekStartYmd는 월요일일 때만, weekOffset은 -26~26 정수일 때만 싣는다.
function buildTimetable(t) {
  if (!t || typeof t !== 'object' || !TIMETABLE_STATUSES.includes(t.status)) return { status: 'none', days: [] };
  const days = [];
  if (t.status === 'ok' && Array.isArray(t.days)) {
    for (const d of t.days.slice(0, WEEK_DAYS)) {
      if (!d || !isYmd(d.ymd)) continue;
      const periods = (Array.isArray(d.periods) ? d.periods : []).filter((p) => p && Number.isInteger(p.period) && p.period >= 1 && p.period <= MAX_PERIODS && typeof p.subject === 'string' && p.subject !== '').slice(0, MAX_PERIODS).map((p) => ({ period: p.period, subject: subjectText(p.subject) })).filter((p) => p.subject !== '');
      days.push({ ymd: d.ymd, periods });
    }
  }
  const status = t.status === 'ok' && !days.some((d) => d.periods.length > 0) ? 'empty' : t.status;
  const out = { status, days: status === 'ok' ? days : [] };
  if (isMondayYmd(t.weekStartYmd)) out.weekStartYmd = t.weekStartYmd;
  if (Number.isInteger(t.weekOffset) && Math.abs(t.weekOffset) <= MAX_WEEK_OFFSET) out.weekOffset = t.weekOffset + 0;
  if ((status === 'ok' || status === 'empty') && TIMETABLE_SOURCES.includes(t.source)) out.source = t.source;
  if (status === 'ok') {
    if (isYmd(t.updatedYmd)) out.updatedYmd = t.updatedYmd;
    if (typeof t.updatedHm === 'string' && /^\d{2}:\d{2}$/.test(t.updatedHm)) out.updatedHm = t.updatedHm;
  }
  const code = safeNeisCode(t.code);
  if (status === 'error' && code) out.code = code;
  return out;
}

// ---------- 주간 시간표 표시 모델 (이슈 #138) ----------
const DOW_LABELS = ['월', '화', '수', '목', '금'];
const mdText = (ymd) => `${Number(ymd.slice(4, 6))}/${Number(ymd.slice(6, 8))}`;

// "지난 주 12/7~12/11" / "이번 주 12/14~12/18" / "다음 주 12/21~12/25" / 그 밖은 "12/28~1/1".
// 오늘 날짜(서버 기준)가 든 주가 '이번 주'이고, 주말의 기본 주는 다음 주다. 날짜가 틀리면 빈 글자.
function weekRangeLabel(todayYmd, offset) {
  const start = weekStartFor(todayYmd, offset);
  if (start === null) return '';
  const diff = daysBetween(weekStartYmd(todayYmd), start) / 7;
  const range = `${mdText(start)}~${mdText(addDaysYmd(start, WEEK_DAYS - 1))}`;
  const name = diff === 0 ? '이번 주' : diff === 1 ? '다음 주' : diff === -1 ? '지난 주' : '';
  return name === '' ? range : `${name} ${range}`;
}

// 요일 칸의 표시: 오늘이 그 주의 월~금 안에 있을 때만 today/past/future로 가르고, 아니면(다음 주, 주말) 모두 plain(강조도 흐림도 없음)
function dayMark(dayYmd, weekStart, todayYmd) {
  if (!isYmd(todayYmd) || !isMondayYmd(weekStart)) return 'plain';
  const d = daysBetween(weekStart, todayYmd);
  if (d < 0 || d >= WEEK_DAYS) return 'plain';
  const c = daysBetween(todayYmd, dayYmd);
  return c === 0 ? 'today' : c < 0 ? 'past' : 'future';
}

// ---------- 휴일 (2026-12-31 현장 사진) ----------
// 공휴일·휴업일에 NEIS 시간표는 그날 교시마다 과목 자리에 휴일 이름('신정' 등)을 넣어 준다. 그대로 그리면 휴일 이름이 과목처럼 1~6교시에 되풀이된다.
// 규칙: 그날 교시가 하나 이상이고 모든 교시의 글자가 같으며, 그 글자에 휴일 낱말이 들어 있으면 휴일로 본다.
// 낱말은 공휴일 이름과 휴업·방학·연휴 같은 말이다. '방학식'·'졸업식'처럼 학교에 오는 날의 행사, '재량활동' 같은 과목, '학생회 선거' 같은 활동은 휴일이 아니다.
// 모든 교시가 같은 '현장체험학습'처럼 휴일 낱말이 없는 하루 행사는 휴일로 보지 않고 교시마다 그대로 둔다(학사일정만으로는 쉬는 날인지 알 수 없다).
const HOLIDAY_RE = /(휴업|휴일|공휴|방학(?!식)|연휴|신정|설날|추석|삼일절|3[.·]1절|어린이날|석가탄신|부처님\s*오신\s*날|현충일|광복절|개천절|한글날|성탄절|기독탄신|선거일|개교기념일)/;
function holidayName(periods) {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length === 0) return '';
  const first = list[0] && typeof list[0].subject === 'string' ? list[0].subject.trim() : '';
  if (first === '' || !list.every((p) => p && typeof p.subject === 'string' && p.subject.trim() === first)) return '';
  return HOLIDAY_RE.test(first) ? first : '';
}

// 표로 그릴 모델. tt.status가 ok가 아니면 null.
// { days: [{ ymd, label: '월', md: '12/14', mark, holiday }], rows: [{ period, cells: ['국어', '', ...] }] }  (rows는 1교시부터 가장 늦은 교시까지 빈 교시도 포함)
// holiday: 그날이 휴일(holidayName)이면 그 이름, 아니면 ''. 휴일 열의 칸은 모두 ''이고 화면이 열 전체를 한 칸으로 합쳐 이름을 한 번만 쓴다.
function timetableGrid(timetable, todayYmd) {
  const tt = buildTimetable(timetable);
  if (tt.status !== 'ok') return null;
  const first = tt.days[0].ymd;
  const start = weekStartYmd(first);
  const days = [];
  for (let i = 0; i < WEEK_DAYS; i++) {
    const ymd = addDaysYmd(start, i);
    const found = tt.days.find((d) => d.ymd === ymd);
    const periods = found ? found.periods : [];
    days.push({ ymd, label: DOW_LABELS[i], md: mdText(ymd), mark: dayMark(ymd, start, todayYmd), holiday: holidayName(periods), periods });
  }
  const last = Math.max(...days.flatMap((d) => d.periods.map((p) => p.period)));
  const rows = [];
  for (let period = 1; period <= last; period++) rows.push({ period, cells: days.map((d) => (d.holiday !== '' ? '' : (d.periods.find((p) => p.period === period) || { subject: '' }).subject)) });
  return { days: days.map(({ ymd, label, md, mark, holiday }) => ({ ymd, label, md, mark, holiday })), rows };
}

// 진단 화면에 보일 시간표 상태 (info가 없거나 모양이 틀리면 null)
function timetableState(info) {
  const t = info && typeof info === 'object' ? info.timetable : null;
  if (!t || typeof t !== 'object' || !TIMETABLE_STATUSES.includes(t.status)) return null;
  const b = buildTimetable(t);
  return { status: b.status, code: b.code == null ? null : b.code, source: b.source == null ? null : b.source };
}

// 시간표 아래 한 줄: "NEIS 시간표 · 갱신 09:30 · 실제와 다를 수 있음"
function timetableNote(t) {
  const parts = ['NEIS 시간표'];
  if (typeof t.updatedHm === 'string' && /^\d{2}:\d{2}$/.test(t.updatedHm)) parts.push(`갱신 ${t.updatedHm}`);
  parts.push('실제와 다를 수 있음');
  return parts.join(' · ');
}

// ---------- 보드 표시용 글자 ----------
const formatDday = (n) => (n === 0 ? 'D-day' : `D-${n}`);

function allergenNames(numbers) {
  return numbers.filter((n) => ALLERGENS[n]).map((n) => `${ALLERGENS[n]}(${n})`).join(', ');
}

// 급식 한 끼를 보드에 보일 글자로: { title, dishes: '쌀밥, 된장국', allergy: '난류(1), ...' }
function mealText(item) {
  const all = [...new Set(item.dishes.flatMap((d) => d.allergens))].sort((a, b) => a - b);
  return {
    title: item.kcal === null ? item.type : `${item.type} ${item.kcal}kcal`,
    dishes: item.dishes.map((d) => d.name).join(', '),
    allergy: all.length === 0 ? '' : allergenNames(all),
  };
}

// 보드가 받은 info의 모양을 확인하고 그릴 줄 목록(급식·학사일정)을 만든다. 시간표는 표라서 timetableGrid로 따로 그린다. 모양이 틀리면 빈 배열(아무것도 안 그린다).
function infoLines(info) {
  const lines = [];
  if (!info || typeof info !== 'object') return lines;
  const meals = info.meals;
  if (meals && meals.status === 'ok' && Array.isArray(meals.items)) {
    for (const item of meals.items) {
      if (!item || !Array.isArray(item.dishes) || item.dishes.length === 0) continue;
      const dishes = item.dishes.map((d) => ({ name: String(d && d.name), allergens: Array.isArray(d && d.allergens) ? d.allergens.filter(Number.isInteger) : [] }));
      const t = mealText({ type: String(item.type), kcal: Number.isFinite(item.kcal) ? item.kcal : null, dishes });
      lines.push({ kind: 'meal-title', text: t.title }, { kind: 'meal', text: t.dishes });
      if (t.allergy) lines.push({ kind: 'allergy', text: '알레르기: ' + t.allergy });
    }
  } else if (meals && meals.status === 'empty') {
    lines.push({ kind: 'none', text: '오늘 급식 정보가 없습니다' });
  }
  const ev = info.events;
  if (ev && ev.status === 'ok') {
    for (const t of Array.isArray(ev.today) ? ev.today : []) lines.push({ kind: 'event', text: `오늘: ${String(t)}` });
    for (const u of Array.isArray(ev.upcoming) ? ev.upcoming : []) {
      if (u && Number.isInteger(u.dday)) lines.push({ kind: 'event', text: `${formatDday(u.dday)} ${String(u.title)}` });
    }
  }
  return lines;
}

// ---------- 진단 (이슈 #92): 원인을 사람이 가려내게 한다. 고정 문구와 결과 종류만 돌려주고, 요청 주소·키·예외 문구는 어디에도 넣지 않는다 ----------

// 보드 쪽: boardInfo 호출 결과를 한 가지 종류로 줄인다. 보드가 이 결과를 진단 줄에 쓴다.
// input: { noToken: true } (앱 모드에서 토큰을 못 받음) | { failed: true } (통신 실패) | { result } (서버 응답)
// 돌려주는 값: { kind: 'shown' | 'not_configured' | 'server_error' | 'network' | 'empty' | 'no_token', code?, meals?, events? }
//   code: 서버가 준 오류 코드(영문 소문자·밑줄만, 아니면 'unknown'), meals·events: 'ok' | 'empty' | 'error' | '?'
const safeCode = (e) => (typeof e === 'string' && /^[a-z_]{1,30}$/.test(e) ? e : 'unknown');
const safePart = (p) => (p && (p.status === 'ok' || p.status === 'empty' || p.status === 'error') ? p.status : '?');

function infoOutcome(input) {
  if (input && input.noToken === true) return { kind: 'no_token' };
  if (input && input.failed === true) return { kind: 'network' };
  const result = input ? input.result : null;
  if (!result || typeof result !== 'object') return { kind: 'server_error', code: 'unknown' };
  if (result.ok !== true) return { kind: 'server_error', code: safeCode(result.error) };
  if (result.configured !== true) return { kind: 'not_configured' };
  if (infoLines(result.info).length > 0) return { kind: 'shown' };
  const info = result.info && typeof result.info === 'object' ? result.info : {};
  return { kind: 'empty', meals: safePart(info.meals), events: safePart(info.events) };
}

// 시트 메뉴 쪽: NEIS 요청 한 번의 결과를 종류로 줄인다.
// raw: { thrown: 예외 문구 또는 null, http: 응답 코드 또는 null, json: 읽은 JSON 또는 undefined(읽지 못함) }
// 예외 문구는 종류를 가르는 데만 쓰고 돌려주지 않는다. 돌려주는 값: { kind, code } (code는 NEIS 오류 코드 모양일 때만, 아니면 null)
//   kind: 'ok' | 'empty' | 'bad_key' | 'limit' | 'error' | 'network' | 'permission'
const PERMISSION_WORDS = /permission|authoriz|scope|not allowed|권한|승인|허용/i;
const KEY_CODES = new Set(['ERROR-290', 'INFO-100', 'INFO-300']); // 인증키가 맞지 않거나 사용이 제한됨
const LIMIT_CODES = new Set(['ERROR-337']); // 일별 요청 한도 초과

function probeStatus(raw, rootName) {
  if (!raw || typeof raw !== 'object') return { kind: 'network', code: null };
  if (raw.thrown !== null && raw.thrown !== undefined) return { kind: PERMISSION_WORDS.test(String(raw.thrown)) ? 'permission' : 'network', code: null };
  if (raw.http === 429) return { kind: 'limit', code: null };
  if (raw.http !== 200 || raw.json === undefined) return { kind: 'network', code: null };
  const u = unwrap(raw.json, rootName);
  const code = typeof u.code === 'string' && /^(INFO|ERROR)-\d{3}$/.test(u.code) ? u.code : null;
  if (u.status === 'ok') return { kind: 'ok', code };
  if (u.status === 'empty') return { kind: 'empty', code };
  if (KEY_CODES.has(code)) return { kind: 'bad_key', code };
  if (LIMIT_CODES.has(code)) return { kind: 'limit', code };
  return { kind: 'error', code };
}

const PROBE_TEXT = Object.freeze({
  ok: '정상',
  empty: '데이터 없음 (오늘 해당 자료가 없거나, 학교가 아직 입력하지 않았습니다)',
  bad_key: '키 거부됨 (인증키가 맞지 않거나 사용이 제한됨)',
  limit: '요청 한도 초과',
  error: 'NEIS가 오류로 답함',
  network: '통신 오류 (NEIS에 닿지 못했거나 답을 읽지 못함)',
  permission: '구글 외부 요청 권한 없음 (스크립트 승인 화면에서 외부 서비스 연결을 허용해야 함)',
});

const shapeText = (saved, shapeOk) => (!saved ? '없음' : shapeOk ? '저장됨 (모양 맞음)' : '저장됨 (모양이 맞지 않음)');
const probeText = (p) => (p ? `${PROBE_TEXT[p.kind] || PROBE_TEXT.network}${p.code ? ` [${p.code}]` : ''}` : '요청하지 않음');

// 주간 시간표 한 줄 (2026-12-31 결정: 학교 키가 있으면 학교 키, 없으면 목록 서비스가 개발자 공용 키로 중계)
// relay: 'ready'(학교가 목록에 등록돼 있고 목록 서비스 주소가 있음) | 'not_registered'(등록 기록이 없거나 다른 학교) | 'off'(목록 서비스 주소 없음)
function timetableSourceLine(keyOk, relay) {
  if (keyOk) return '주간 시간표: 학교 인증키로 가져옴';
  if (relay === 'ready') return '주간 시간표: 개발자 공용 키로 가져옴 (목록 서비스가 학교 코드·학년·반·주만 받아 대신 가져옵니다)';
  if (relay === 'not_registered') return '주간 시간표: 나오지 않음 (학교 등록이 필요합니다: 메뉴 `처음 설정`의 학교 등록)';
  return `주간 시간표: 나오지 않음 (목록 서비스 준비 전입니다. 학교 인증키를 넣으면 나옵니다: 메뉴 \`${NEIS_KEY_MENU}\`)`;
}

// 시트 메뉴 이름 (server/Setup.js와 같아야 한다. 시험이 확인한다)
const NEIS_KEY_MENU = 'NEIS 인증키 넣기 (선택, 보통 필요 없음)';

// s: { keySaved, keyShapeOk, officeSaved, officeShapeOk, schoolSaved, schoolShapeOk, meal, schedule(probeStatus 결과 또는 null),
//      cacheHit, cooling, lastGoodMeal, lastGoodSchedule, relay(timetableSourceLine의 relay) }  값 자체(키·코드)는 받지 않는다.
function neisStatusText(s) {
  const yesNo = (b) => (b ? '있음' : '없음');
  // 인증키는 선택이고 보통 필요 없다(이슈 #187, 2026-12-31): 없거나 모양이 틀리면 급식·학사일정은 키 없이, 주간 시간표는 목록 서비스 중계로.
  const keyOk = Boolean(s.keySaved && s.keyShapeOk);
  const lines = [
    `인증키: ${s.keySaved ? shapeText(true, s.keyShapeOk) : '없음 (선택: 보통 필요 없습니다. 급식·학사일정은 키 없이, 주간 시간표는 개발자 공용 키로 나옵니다)'}`,
    `교육청 코드: ${shapeText(s.officeSaved, s.officeShapeOk)}`,
    `학교 코드: ${shapeText(s.schoolSaved, s.schoolShapeOk)}`,
  ];
  const ready = s.officeSaved && s.officeShapeOk && s.schoolSaved && s.schoolShapeOk;
  if (!ready) lines.push('NEIS 요청: 하지 않음 (학교가 정해지지 않았습니다. 메뉴 `처음 설정`에서 학교 등록을 하면 저장됩니다)');
  lines.push(`급식 요청: ${probeText(s.meal)}`, `학사일정 요청: ${probeText(s.schedule)}`);
  lines.push(timetableSourceLine(keyOk, s.relay));
  lines.push(
    `캐시: 오늘 값이 ${s.cacheHit ? '캐시에 있음 (보드는 이 값을 씀)' : '캐시에 없음'}`,
    `실패 뒤 쉬는 중(5분): ${s.cooling ? '예 (이 동안 보드는 마지막 성공값을 씀)' : '아니오'}`,
    `마지막 성공값: 급식 ${yesNo(s.lastGoodMeal)}, 학사일정 ${yesNo(s.lastGoodSchedule)}`,
  );
  const kinds = [s.meal, s.schedule].filter(Boolean).map((p) => p.kind);
  if (ready && kinds.length === 2 && kinds.every((k) => k === 'ok' || k === 'empty')) {
    lines.push('', '서버 쪽은 정상입니다. 보드에 안 나오면 보드를 새 웹앱 주소와 연결 코드로 다시 연결했는지, 보드 진단 화면의 `급식·일정` 줄을 확인하세요.');
  }
  return lines.join('\n');
}

return { MAX_SCHOOL_CANDIDATES, MAX_SCHOOL_QUERY, UPCOMING_DAYS, MAX_PERIODS, TIMETABLE_PAGE_SIZE, TIMETABLE_MAX_PAGES, WEEK_DAYS, MAX_GRADE, MAX_CLASS, TIMETABLE_ENDPOINTS, MAX_UPCOMING, ALLERGENS, isOfficeCode, isSchoolCode, isNeisKey, ymdKst, addDaysYmd, daysBetween, weekStartYmd, isMondayYmd, MAX_WEEK_OFFSET, normalizeWeekOffset, weekStartFor, isGradeClass, hmKst, isWeekendYmd, KEYLESS_MAX_ROWS, hasNeisKey, buildMealUrl, buildScheduleUrl, timetableEndpoint, buildTimetableUrl, timetableNeedsNextPage, buildSchoolKindUrl, buildSchoolByCodeUrl, buildSchoolSearchUrl, keylessSearchTruncated, normalizeSchoolQuery, parseDish, parseMealResponse, parseScheduleResponse, parseScheduleChunk, KEYLESS_SCHEDULE_MAX_REQUESTS, collectKeylessSchedule, parseTimetableResponse, buildWeekTimetable, collectWeekTimetable, parseSchoolKind, parseSchoolResponse, schoolCandidateLine, schoolCandidateText, parseSchoolChoice, SCHOOL_SEARCH_NOTICE, summarizeEvents, usablePart, buildInfo, TIMETABLE_STATUSES, TIMETABLE_SOURCES, buildTimetable, weekRangeLabel, dayMark, holidayName, timetableGrid, timetableState, timetableNote, formatDday, allergenNames, mealText, infoLines, infoOutcome, probeStatus, timetableSourceLine, NEIS_KEY_MENU, neisStatusText };
})();

const neisRelay_ = (() => {
// 주간 시간표 중계 (2026-12-31 사용자 결정): 학교가 NEIS 인증키를 넣지 않아도 주간 시간표가 나오게,
// 운영자 공개 학교 목록 서비스(directory/)가 개발자 공용 NEIS 키로 시간표를 대신 가져온다.
// 학교 서버(server/Info.js)와 목록 서비스(directory/Code.js)가 같이 쓰는 순수 함수만 둔다. 네트워크·캐시·시계는 부르는 쪽이 한다.
//
// 규칙
// - 학교 서버가 목록 서비스에 보내는 것은 공개 값 넷뿐이다: NEIS 학교 코드, 학년, 반, 주(월요일 날짜). relayRequestBody가 이 칸만 만든다.
//   학생 정보·보드 토큰·교사 열쇠·학교 서버 주소는 보내지 않는다(절대 규칙 2의 예외 범위).
// - 교육청 코드·학교급은 학교가 보낸 값이 아니라 목록 서비스가 자기 목록(공개 항목)과 NEIS 학교기본정보로 정한다. 목록에 공개 등록된 학교만 받는다.
// - 개발자 키는 목록 서비스의 Script Properties에만 있고, 응답에는 시간표 칸(날짜·교시·과목)과 결과 종류만 싣는다.
const { isSchoolCode, isGradeClass, isMondayYmd, weekStartYmd, daysBetween, MAX_WEEK_OFFSET, buildTimetable } = neis_;

const RELAY_ACTION = 'timetable';
// 주는 오늘이 든 주에서 앞뒤로 MAX_WEEK_OFFSET + 1주까지만 받는다(주말의 기본 주가 다음 주라 1주 더). 캐시를 아무 주로나 채우지 못하게 한다.
const RELAY_MAX_WEEKS = MAX_WEEK_OFFSET + 1;
// 목록 서비스의 NEIS 요청 빈도 제한(한 시간, 한국 시간 기준). 캐시에 없어 NEIS를 부를 때만 센다.
// 학교 하나: 학급 40개 x 3주를 한 시간에 새로 받아도 넘지 않는 값. 전체: 개인 계정 UrlFetch 하루 20,000번 안에서 쓰도록.
const RELAY_LIMITS = Object.freeze({ perCodeHour: 150, allHour: 1500 });

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 학교 서버 → 목록 서비스 본문. 칸이 하나라도 틀리면 null(보내지 않는다).
function relayRequestBody(code, grade, klass, week) {
  if (!isSchoolCode(code) || !isGradeClass(grade, klass) || !isMondayYmd(week)) return null;
  return { action: RELAY_ACTION, code, grade, klass, week };
}

// 목록 서비스가 받은 본문 검사. todayYmd: 목록 서비스의 오늘(한국 날짜).
// 결과: { ok: true, req: { code, grade, klass, week } } 또는 { ok: false, error: 'bad_request' }
function validateRelayRequest(body, todayYmd) {
  const bad = { ok: false, error: 'bad_request' };
  if (!isPlainObject(body) || body.action !== RELAY_ACTION) return bad;
  const { code, grade, klass, week } = body;
  if (!isSchoolCode(code) || !isGradeClass(grade, klass) || !isMondayYmd(week)) return bad;
  const base = weekStartYmd(todayYmd);
  if (base === null || Math.abs(daysBetween(base, week)) > 7 * RELAY_MAX_WEEKS) return bad;
  return { ok: true, req: { code, grade, klass, week } };
}

// 캐시 열쇠 조각: 학교코드_학년_반_주
const relayCacheId = (req) => `${req.code}_${req.grade}_${req.klass}_${req.week}`;

// 빈도 제한 열쇠. ymdh: 한국 시간 'YYYYMMDDHH'. 결과 [{ key, limit }]
function relayRateKeys(code, ymdh) {
  return [{ key: `TTR_${ymdh}_${code}`, limit: RELAY_LIMITS.perCodeHour }, { key: `TTR_${ymdh}`, limit: RELAY_LIMITS.allHour }];
}

const NEIS_CODE_RE = /^(INFO|ERROR)-\d{3}$/;

// 목록 서비스 응답. week: core/neis.js collectWeekTimetable 결과 또는 { status: 'unsupported' }.
//   { ok: true, status: 'ok', weekStartYmd, days } | { ok: true, status: 'empty', weekStartYmd } | { ok: true, status: 'unsupported' }
//   | { ok: true, status: 'error', code? }  (code는 NEIS 결과 코드 모양일 때만)
function relayReply(week, weekStart) {
  const status = week && typeof week === 'object' ? week.status : null;
  if (status === 'unsupported') return { ok: true, status: 'unsupported' };
  if (status === 'ok' || status === 'empty') {
    const tt = buildTimetable({ status, days: week.days, weekStartYmd: weekStart });
    return tt.status === 'ok' ? { ok: true, status: 'ok', weekStartYmd: weekStart, days: tt.days } : { ok: true, status: 'empty', weekStartYmd: weekStart };
  }
  const code = week && typeof week.code === 'string' && NEIS_CODE_RE.test(week.code) ? week.code : null;
  return code ? { ok: true, status: 'error', code } : { ok: true, status: 'error' };
}

// 학교 서버가 목록 서비스 응답을 읽는다. res: 응답 객체 또는 null(닿지 못함).
// 결과(Info.js neisTimetableWeek_가 쓰는 모양): { status: 'ok', days } | { status: 'empty' } | { status: 'unsupported' }
//   | { status: 'no_relay' }(목록에 공개 등록된 학교가 아님: 중계를 쓸 수 없다) | { status: 'error', code? }
// 그 주(weekStart)가 아닌 응답, 모양이 틀린 응답은 error. 날짜·교시·과목은 buildTimetable로 다시 거른다.
function readRelayReply(res, weekStart) {
  if (!isPlainObject(res)) return { status: 'error' };
  if (res.ok !== true) return res.error === 'not_registered' ? { status: 'no_relay' } : { status: 'error' };
  if (res.status === 'unsupported') return { status: 'unsupported' };
  if (res.status === 'error') return typeof res.code === 'string' && NEIS_CODE_RE.test(res.code) ? { status: 'error', code: res.code } : { status: 'error' };
  if ((res.status !== 'ok' && res.status !== 'empty') || res.weekStartYmd !== weekStart || !isMondayYmd(weekStart)) return { status: 'error' };
  if (res.status === 'empty') return { status: 'empty' };
  const days = (Array.isArray(res.days) ? res.days : []).filter((d) => d && typeof d.ymd === 'string' && daysBetween(weekStart, d.ymd) >= 0 && daysBetween(weekStart, d.ymd) < 5);
  const tt = buildTimetable({ status: 'ok', days, weekStartYmd: weekStart });
  return tt.status === 'ok' ? { status: 'ok', days: tt.days } : { status: 'empty' };
}

return { RELAY_ACTION, RELAY_MAX_WEEKS, RELAY_LIMITS, relayRequestBody, validateRelayRequest, relayCacheId, relayRateKeys, relayReply, readRelayReply };
})();

const directory_ = (() => {
// 공개 학교 목록 서비스(운영자)의 순수 로직 (docs/spec-board-pairing.md 8장).
// 시트·캐시·네트워크·시계에 의존하지 않는다. Apps Script 쪽(directory/*.js)은 읽고 쓰기만 한다.
//
// 목록이 두는 것: NEIS 학교 코드, 학교명, 교육청, 학교급, 서버 주소, 상태, 등록·확인 시각, 등록 비밀 해시.
// 학생 정보·보드 토큰·교사 열쇠·연결 코드는 받지도 두지도 않는다.
const { isWebAppUrl, isNonce, isSecret, isSchoolCode, normalizeSearchQuery, SEARCH_LIMIT } = directoryLink_;
const { constantTimeEqual } = token_;
const { parseSchoolResponse, buildSchoolSearchUrl } = neis_;
const { relayRateKeys } = neisRelay_;

const SHEET_NAME = '학교';
const COLUMNS = Object.freeze(['NEIS 학교 코드', '학교명', '교육청', '학교급', '서버 주소', '상태', '등록 시각', '마지막 확인 시각', '등록 비밀 해시']);
const STATE_LABELS = Object.freeze({ public: '공개', pending: '보류', removed: '해제' });
const LABEL_TO_STATE = Object.freeze({ 공개: 'public', 보류: 'pending', 해제: 'removed' });

const MAX_PENDING_PER_CODE = 3; // 한 학교 코드에 쌓일 수 있는 보류 항목 수
// 빈도 제한(하루, 한국 날짜 기준). 등록·해제는 같은 코드 하루 5번, 전체 하루 200번. NEIS 후보 찾기는 전체 하루 500번(운영자 NEIS 키 보호).
const RATE_LIMITS = Object.freeze({ writePerCode: 5, writeAll: 200, neisAll: 500 });
const CACHE_CHUNK_BYTES = 90000; // 캐시 값 하나 100KB 제한보다 작게

const HASH_RE = /^[0-9a-f]{64}$/;
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// 한국 시간 ISO 문자열: '2026-12-22T09:05:03+09:00'
function kstIso(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+09:00`;
}

// 한국 날짜 YYYYMMDD (빈도 제한의 하루)
const kstYmd = (ms) => kstIso(ms).slice(0, 10).replace(/-/g, '');

// 한국 시간 YYYYMMDDHH (시간표 중계 빈도 제한의 한 시간)
const kstYmdh = (ms) => kstIso(ms).slice(0, 13).replace(/[-T]/g, '');

// 빈도 제한 열쇠 중 오늘 것이 아닌 것(지울 것)
const staleRateKeys = (keys, ymd) => keys.filter((k) => /^RATE_[WN]_\d{8}/.test(k) && k.slice(7, 15) !== ymd);

// ---------- 시트 한 줄 ↔ 항목 ----------

// 시트 값(맨 앞 작은따옴표는 시트가 빼고 준다) → 항목. 코드·상태 모양이 틀린 줄은 null(검색·규칙에서 빠진다)
function rowToEntry(row) {
  if (!Array.isArray(row)) return null;
  const code = String(row[0] ?? '').trim();
  const state = LABEL_TO_STATE[String(row[5] ?? '').trim()];
  if (!isSchoolCode(code) || !state) return null;
  return {
    code,
    name: text(row[1], 40),
    region: text(row[2], 40),
    kind: text(row[3], 20),
    url: String(row[4] ?? '').trim(),
    state,
    registeredAt: String(row[6] ?? ''),
    checkedAt: String(row[7] ?? ''),
    secretHash: String(row[8] ?? '').trim(),
  };
}

// 항목 → 시트에 쓸 값. 글자로 남도록 맨 앞에 작은따옴표(수식·숫자로 바뀌지 않게, 코드의 앞자리 0 보존)
function entryToRow(e) {
  const q = (v) => "'" + String(v ?? '');
  return [q(e.code), q(e.name), q(e.region), q(e.kind), q(e.url), STATE_LABELS[e.state], q(e.registeredAt), q(e.checkedAt), q(e.secretHash)];
}

// ---------- 요청 검사 ----------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// register { code, url, nonce, secret? } → { ok, req } 또는 { ok: false, error }
function validateRegister(body) {
  if (!isPlainObject(body) || !isSchoolCode(body.code) || !isNonce(body.nonce)) return { ok: false, error: 'bad_request' };
  if (body.secret !== undefined && body.secret !== null && !isSecret(body.secret)) return { ok: false, error: 'bad_request' };
  if (!isWebAppUrl(body.url)) return { ok: false, error: 'bad_url' };
  return { ok: true, req: { code: body.code, url: body.url, nonce: body.nonce, secret: isSecret(body.secret) ? body.secret : null } };
}

// unregister { code, secret }
function validateUnregister(body) {
  if (!isPlainObject(body) || !isSchoolCode(body.code) || !isSecret(body.secret)) return { ok: false, error: 'bad_request' };
  return { ok: true, req: { code: body.code, secret: body.secret } };
}

// neisSearch { q } (학교 이름 2~20자)
function validateNeisSearch(body) {
  const q = isPlainObject(body) ? normalizeSearchQuery(body.q) : null;
  return q === null ? { ok: false, error: 'bad_request' } : { ok: true, q };
}

const hashMatches = (given, stored) => typeof given === 'string' && HASH_RE.test(given) && typeof stored === 'string' && HASH_RE.test(stored) && constantTimeEqual(given, stored);

// ---------- 등록 규칙 (8-3) ----------
// entries: 시트 순서대로 항목(null 줄 포함 가능, 그 줄은 건드리지 않는다)
// req: { code, url, secretHash }  secretHash는 학교가 보낸 등록 비밀의 해시(없으면 null)
// ctx: { school: { name, region, kind }(NEIS 공식 정보), now(ISO), newSecretHash }
// 결과: { ok: true, state: 'public'|'updated'|'pending', index(바꿀 줄의 위치, null이면 새 줄), entry, issueSecret }
//       issueSecret이면 학교에 새 등록 비밀을 돌려주고 entry.secretHash는 newSecretHash다.
//       또는 { ok: false, error: 'url_taken'|'busy' }
function planRegister(entries, req, ctx) {
  const list = entries.map((e, i) => ({ e, i })).filter((x) => x.e);
  if (list.some(({ e }) => e.state === 'public' && e.url === req.url && e.code !== req.code)) return { ok: false, error: 'url_taken' };
  const info = { name: text(ctx.school.name, 40), region: text(ctx.school.region, 40), kind: text(ctx.school.kind, 20) };
  const fresh = (base) => ({ code: req.code, ...info, url: req.url, registeredAt: ctx.now, checkedAt: ctx.now, ...base });
  const pub = list.find(({ e }) => e.code === req.code && e.state === 'public');

  if (pub) {
    if (hashMatches(req.secretHash, pub.e.secretHash)) {
      // 등록 비밀이 맞음: 같은 학교가 주소를 바꿨다(새 배포). 주소가 같으면 확인 시각만 고친다.
      const state = pub.e.url === req.url ? 'public' : 'updated';
      return { ok: true, state, index: pub.i, entry: { ...pub.e, ...info, url: req.url, checkedAt: ctx.now }, issueSecret: false };
    }
    if (pub.e.url === req.url) {
      // 비밀은 없지만 같은 주소가 확인값에 답했다 = 그 배포의 주인. 비밀을 잃은 학교라 새로 준다.
      return { ok: true, state: 'public', index: pub.i, entry: { ...pub.e, ...info, checkedAt: ctx.now, secretHash: ctx.newSecretHash }, issueSecret: true };
    }
    // 같은 코드에 다른 주소가 이미 공개돼 있다: 보류(운영자 확인)
    const same = list.find(({ e }) => e.code === req.code && e.state === 'pending' && e.url === req.url);
    if (same) return { ok: true, state: 'pending', index: same.i, entry: { ...same.e, ...info, checkedAt: ctx.now, secretHash: ctx.newSecretHash }, issueSecret: true };
    if (list.filter(({ e }) => e.code === req.code && e.state === 'pending').length >= MAX_PENDING_PER_CODE) return { ok: false, error: 'busy' };
    return { ok: true, state: 'pending', index: null, entry: fresh({ state: 'pending', secretHash: ctx.newSecretHash }), issueSecret: true };
  }

  // 공개 항목이 없다: 공개로 올린다. 같은 코드의 해제 줄이나 같은 주소의 보류 줄이 있으면 그 줄을 다시 쓴다(시트가 늘지 않게).
  const reuse = list.find(({ e }) => e.code === req.code && (e.state === 'removed' || (e.state === 'pending' && e.url === req.url)));
  const entry = fresh({ state: 'public', secretHash: ctx.newSecretHash });
  return { ok: true, state: 'public', index: reuse ? reuse.i : null, entry, issueSecret: true };
}

// ---------- 해제 ----------
// 같은 코드의 공개·보류 항목 중 등록 비밀이 맞는 것을 해제로. { ok, index, entry } 또는 { ok: false, error: 'not_found'|'bad_secret' }
function planUnregister(entries, code, secretHash, now) {
  const live = entries.map((e, i) => ({ e, i })).filter((x) => x.e && x.e.code === code && (x.e.state === 'public' || x.e.state === 'pending'));
  if (live.length === 0) return { ok: false, error: 'not_found' };
  const hit = live.find(({ e }) => hashMatches(secretHash, e.secretHash));
  if (!hit) return { ok: false, error: 'bad_secret' };
  return { ok: true, index: hit.i, entry: { ...hit.e, state: 'removed', checkedAt: now } };
}

// ---------- 보류 승인 (운영자 메뉴) ----------
// index 줄(보류)을 공개로, 같은 코드의 다른 공개 줄은 해제로. 결과: { ok, changes: [{ index, entry }] } 또는 { ok: false, error }
function planApprove(entries, index, now) {
  const target = entries[index];
  if (!target) return { ok: false, error: 'not_found' };
  if (target.state !== 'pending') return { ok: false, error: 'not_pending' };
  if (entries.some((e) => e && e.state === 'public' && e.url === target.url && e.code !== target.code)) return { ok: false, error: 'url_taken' };
  const changes = [{ index, entry: { ...target, state: 'public', checkedAt: now } }];
  entries.forEach((e, i) => {
    if (e && i !== index && e.code === target.code && e.state === 'public') changes.push({ index: i, entry: { ...e, state: 'removed', checkedAt: now } });
  });
  return { ok: true, changes };
}

// 보류 줄 목록(운영자 메뉴 안내용): [{ row(시트 행 번호), code, name, region, url, other(같은 코드의 공개 주소) }]
function pendingList(entries) {
  return entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e && e.state === 'pending')
    .map(({ e, i }) => ({ row: i + 2, code: e.code, name: e.name, region: e.region, url: e.url, other: (entries.find((x) => x && x.code === e.code && x.state === 'public') || {}).url || '' }));
}

// ---------- 빈도 제한 ----------
// action: 'write'(등록·해제) | 'neis'. 결과: [{ key, limit }] (캐시 계수 열쇠, 하루 단위)
function rateKeys(action, code, ymd) {
  if (action === 'write') return [{ key: `RATE_W_${ymd}_${code}`, limit: RATE_LIMITS.writePerCode }, { key: `RATE_W_${ymd}`, limit: RATE_LIMITS.writeAll }];
  if (action === 'neis') return [{ key: `RATE_N_${ymd}`, limit: RATE_LIMITS.neisAll }];
  throw new Error('알 수 없는 제한 종류');
}

// 지금 셈(counts: key → 숫자 또는 null)으로 한 번 더 해도 되는지
const rateAllowed = (keys, counts) => keys.every(({ key, limit }) => (Number(counts[key]) || 0) < limit);

// ---------- 검색 ----------
// 검색용 줄: 공개 항목만 [코드, 이름, 교육청, 학교급, 주소], 이름 순
function buildIndex(entries) {
  return entries
    .filter((e) => e && e.state === 'public' && isWebAppUrl(e.url) && e.name !== '')
    .map((e) => [e.code, e.name, e.region, e.kind, e.url])
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
}

const squash = (s) => String(s).replace(/\s+/g, '').toLowerCase();

// q: 정리 전 검색어. 결과: { ok: true, schools: [{ code, name, region, kind, url }], more } 또는 { ok: false, error: 'bad_request' }
// 이름에 검색어가 들어 있으면(띄어쓰기 무시) 맞음. 이름이 검색어로 시작하는 학교 먼저, 그다음 짧은 이름, 이름·교육청 순. 최대 20개.
function searchIndex(index, q, limit = SEARCH_LIMIT) {
  const norm = normalizeSearchQuery(q);
  if (norm === null) return { ok: false, error: 'bad_request' };
  const needle = squash(norm);
  const hits = [];
  for (const t of index) {
    const name = squash(t[1]);
    const at = name.indexOf(needle);
    if (at >= 0) hits.push({ t, starts: at === 0 ? 0 : 1, len: name.length });
  }
  hits.sort((a, b) => a.starts - b.starts || a.len - b.len || (a.t[1] < b.t[1] ? -1 : a.t[1] > b.t[1] ? 1 : 0) || (a.t[2] < b.t[2] ? -1 : a.t[2] > b.t[2] ? 1 : 0));
  return {
    ok: true,
    schools: hits.slice(0, limit).map(({ t }) => ({ code: t[0], name: t[1], region: t[2], kind: t[3], url: t[4] })),
    more: hits.length > limit,
  };
}

// ---------- 캐시 조각 ----------
function utf8Bytes(s) {
  let n = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 검색 줄 배열을 JSON 조각 여러 개로 나눈다(각 조각 maxBytes 이하). 줄 하나가 maxBytes를 넘으면 그 줄은 버린다.
function splitIndex(index, maxBytes = CACHE_CHUNK_BYTES) {
  const chunks = [];
  let cur = [];
  let size = 2; // '[]'
  for (const t of index) {
    const n = utf8Bytes(JSON.stringify(t)) + 1;
    if (n + 2 > maxBytes) continue;
    if (size + n > maxBytes && cur.length > 0) {
      chunks.push(JSON.stringify(cur));
      cur = [];
      size = 2;
    }
    cur.push(t);
    size += n;
  }
  if (cur.length > 0 || chunks.length === 0) chunks.push(JSON.stringify(cur));
  return chunks;
}

// 조각 글자 배열 → 검색 줄 배열. 하나라도 없거나 깨졌으면 null(시트에서 다시 만든다)
function joinIndex(parts) {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const out = [];
  for (const p of parts) {
    if (typeof p !== 'string') return null;
    let arr;
    try {
      arr = JSON.parse(p);
    } catch (e) {
      return null;
    }
    if (!Array.isArray(arr)) return null;
    for (const t of arr) if (Array.isArray(t) && t.length === 5) out.push(t);
  }
  return out;
}

// ---------- NEIS (운영자 키로 학교 공식 정보) ----------
const NEIS_SCHOOL_INFO = 'https://open.neis.go.kr/hub/schoolInfo';

// 학교 코드 하나로 학교기본정보를 찾는 요청 (교육청 코드 없이). 키가 들어가므로 만든 곳 밖으로 내보내지 않는다.
function buildSchoolByCodeUrl(key, code) {
  if (!isSchoolCode(code)) return null;
  return `${NEIS_SCHOOL_INFO}?KEY=${encodeURIComponent(key)}&Type=json&pIndex=1&pSize=5&SD_SCHUL_CODE=${code}`;
}

// 학교 이름으로 후보를 찾는 요청 (core/neis.js와 같은 주소, 최대 10곳)
const buildNeisSearchUrl = (key, q) => buildSchoolSearchUrl(key, q);

// core/neis.js parseSchoolResponse의 학교 → 목록이 쓰는 모양
const toCandidate = (s) => ({ code: s.school, name: s.name, region: s.officeName, kind: s.kind, address: s.address });

// NEIS 학교기본정보 응답 → { status: 'ok'|'empty'|'too_many'|'bad_key'|'error', schools: [{ code, name, region, kind, address }] }
function parseNeisSchools(json) {
  const r = parseSchoolResponse(json);
  return { status: r.status, schools: r.schools.map(toCandidate) };
}

// ---------- 주간 시간표 중계 (2026-12-31 결정, core/neis-relay.js) ----------
// 공개 항목인 학교만 중계한다. index: buildIndex 결과. 결과: { code, kind } 또는 null(목록에 공개 등록돼 있지 않음)
function publicSchool(index, code) {
  const t = Array.isArray(index) ? index.find((x) => Array.isArray(x) && x[0] === code) : null;
  return t ? { code: t[0], kind: String(t[3] ?? '') } : null;
}

// 시간표 중계 빈도 제한 열쇠(한 시간 단위, 캐시 계수). ms: 지금 시각
const timetableRateKeys = (code, ms) => relayRateKeys(code, kstYmdh(ms));

// 학교기본정보 응답에서 그 학교의 교육청 코드. 못 찾으면 null
function officeFromSchoolInfo(json, code) {
  const r = parseSchoolResponse(json);
  const s = r.status === 'ok' ? r.schools.find((x) => x.school === code) : null;
  return s ? s.office : null;
}

return { SHEET_NAME, COLUMNS, STATE_LABELS, MAX_PENDING_PER_CODE, RATE_LIMITS, CACHE_CHUNK_BYTES, kstIso, kstYmd, kstYmdh, staleRateKeys, rowToEntry, entryToRow, validateRegister, validateUnregister, validateNeisSearch, planRegister, planUnregister, planApprove, pendingList, rateKeys, rateAllowed, buildIndex, searchIndex, utf8Bytes, splitIndex, joinIndex, buildSchoolByCodeUrl, buildNeisSearchUrl, toCandidate, parseNeisSchools, publicSchool, timetableRateKeys, officeFromSchoolInfo };
})();
