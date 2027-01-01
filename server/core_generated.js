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

const adminSetup_ = (() => {
// 학교 관리자 `처음 설정` 체크리스트 (이슈 #187, docs/design-admin-setup.md 2-1). 서버(server/SetupWizard.js)가 모은 사실로 항목과 다음 할 일을 정하는 순수 함수.
//
// 규칙
// - 사실(facts)은 참/거짓·개수·상태 이름뿐이다. 키·토큰·주소·학생 이름은 받지 않는다(학교 이름만 공개 값으로 받는다).
// - 항목 순서는 관리자 흐름(docs/admin-flow.md) 순서다. 다음 할 일은 끝나지 않은 첫 항목 하나다.
// - 선택 항목(교시 시간, NEIS 인증키)은 체크리스트가 끝났는지에 넣지 않는다.

const { PENDING_DETAIL } = directoryLink_;

const STEP_IDS = Object.freeze(['sheets', 'webapp', 'roster', 'school', 'link']);

const WEBAPP_DETAIL = Object.freeze({
  ok: '이 시트의 웹앱이 최신 코드로 답합니다',
  none: '아직 배포하지 않았거나 주소를 모릅니다',
  old: '웹앱이 옛 코드로 배포돼 있습니다',
  unreachable: '알고 있는 웹앱 주소가 열리지 않습니다 (없어진 배포이거나 액세스 제한)',
});

// 웹앱 배포 절차 (처음 설정 창이 그대로 번호를 붙여 보인다). 구글 화면의 이름을 그대로 쓴다.
const WEBAPP_DEPLOY_STEPS = Object.freeze([
  '시트 위쪽 메뉴 확장 프로그램 > Apps Script를 엽니다.',
  '오른쪽 위 배포 > 새 배포를 누릅니다. (이미 배포가 있으면 배포 > 배포 관리 > 연필 > 버전: 새 버전 > 배포. 웹앱 배포는 하나만 둡니다)',
  '유형 선택(톱니바퀴)에서 웹 앱을 고릅니다.',
  '다음 사용자 인증 정보로 실행: 나, 액세스 권한이 있는 사용자: 모든 사용자로 두고 배포를 누릅니다.',
  '권한을 물으면 액세스 승인 > 내 계정 > 고급 > (안전하지 않음)으로 이동 > 허용을 누릅니다.',
  '웹 앱 주소(https://script.google.com/로 시작하고 /exec로 끝남)를 복사해 아래 칸에 붙여 넣습니다.',
]);

const n = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

// facts: { sheets: 'ok'|'missing'|'mismatch', mismatchSheets: ['학생'...], trigger: bool, webapp: 'ok'|'none'|'old'|'unreachable',
//          classes: int, students: int, directoryReady: bool, registered: bool, directoryPending: bool(등록이 보류 중), schoolName: string, neisSchool: bool,
//          teacherKey: bool, linkShown: bool, bells: bool, neisKey: bool }
// 결과: [{ id, title, done, detail }] (STEP_IDS 순서)
function setupSteps(f) {
  const facts = f && typeof f === 'object' ? f : {};
  const sheetsDone = facts.sheets === 'ok' && facts.trigger === true;
  let sheetsDetail = '학생·호출 탭과 정리 작업(1시간마다)이 준비됐습니다';
  if (facts.sheets === 'mismatch') {
    const names = Array.isArray(facts.mismatchSheets) && facts.mismatchSheets.length > 0 ? facts.mismatchSheets.map((s) => `'${String(s)}'`).join(', ') : '어떤';
    sheetsDetail = `${names} 탭의 머리글이 칠팔이와 다릅니다. 그 탭 이름을 바꾸면(예: 학생_예전) 새로 만듭니다`;
  } else if (facts.sheets !== 'ok') sheetsDetail = '아직 없습니다 (단추를 누르면 만듭니다)';
  else if (facts.trigger !== true) sheetsDetail = '정리 작업(1시간마다)을 켜지 못했습니다. 구글 권한 승인을 마친 뒤 다시 눌러 주세요';

  const classes = n(facts.classes);
  const students = n(facts.students);
  const schoolName = typeof facts.schoolName === 'string' ? facts.schoolName.slice(0, 40) : '';
  let schoolDetail;
  const pending = facts.registered === true && facts.directoryPending === true; // 보류는 끝난 것이 아니다(칠판이 이 서버를 찾지 못함)
  if (pending) schoolDetail = PENDING_DETAIL;
  else if (facts.registered === true) schoolDetail = `${schoolName || '학교'} 등록됨${facts.neisSchool === true ? ' · 급식·학사일정 나옴' : ''}`;
  else if (facts.directoryReady !== true) schoolDetail = '공개 학교 목록 서비스가 준비 중입니다';
  else schoolDetail = '학교를 찾아 공개 학교 목록에 올립니다 (칠판이 학교 이름으로 이 서버를 찾습니다)';

  const linkDone = facts.teacherKey === true && facts.linkShown === true;
  return [
    { id: 'sheets', title: '시트 준비', done: sheetsDone, detail: sheetsDetail },
    { id: 'webapp', title: '웹앱 배포', done: facts.webapp === 'ok', detail: WEBAPP_DETAIL[facts.webapp] ?? WEBAPP_DETAIL.none },
    { id: 'roster', title: '학생 명단', done: students > 0, detail: students > 0 ? `${classes}개 학급, ${students}명` : '아직 없습니다' },
    { id: 'school', title: '학교 등록', done: facts.registered === true && !pending, detail: schoolDetail },
    { id: 'link', title: '교사용 링크', done: linkDone, detail: linkDone ? '만들었습니다 (다시 보려면 단추)' : '선생님들께 보낼 링크를 만듭니다' },
  ];
}

// 선택 항목: 하지 않아도 체크리스트는 끝난다
function setupExtras(f) {
  const facts = f && typeof f === 'object' ? f : {};
  return [
    { id: 'bells', title: '교시 시간 (선택)', done: facts.bells === true, detail: facts.bells === true ? '저장됨' : '칠판에 지금 몇 교시인지 보입니다' },
    { id: 'neisKey', title: 'NEIS 인증키 (선택, 보통 필요 없음)', done: facts.neisKey === true, detail: facts.neisKey === true ? '저장됨 · 주간 시간표를 학교 인증키로 가져옴' : '보통 필요 없습니다. 급식·학사일정·주간 시간표가 키 없이 나옵니다 (주간 시간표는 개발자 공용 키)' },
  ];
}

// 다음 할 일: 끝나지 않은 첫 항목의 id, 모두 끝났으면 null
function nextStep(steps) {
  const s = Array.isArray(steps) ? steps.find((x) => x && x.done !== true) : undefined;
  return s ? s.id : null;
}

// 시트를 열 때(onOpen, 단순 트리거) 알림을 띄울지. 단순 트리거는 트리거 목록·외부 요청을 못 쓰므로 시트 머리글과 Script Properties만 본다.
// facts: { sheets: 'ok'|..., registered: bool, teacherKey: bool }
const needsSetupNotice = (f) => !(f && f.sheets === 'ok' && f.registered === true && f.teacherKey === true);

// 처음 설정은 끝났지만 학교 등록이 보류 중이면 시트를 열 때 따로 알린다(directory-link.js PENDING_OPEN_NOTICE)
const needsPendingNotice = (f) => Boolean(f && f.registered === true && f.directoryPending === true);

const SETUP_NOTICE = Object.freeze({ title: '칠팔이 처음 설정', message: '처음이면 칠팔이 > 처음 설정을 누르세요. 남은 할 일을 차례로 안내합니다. 그림 안내는 칠팔이 > 도움말에 있습니다.' });

return { STEP_IDS, WEBAPP_DEPLOY_STEPS, setupSteps, setupExtras, nextStep, needsSetupNotice, needsPendingNotice, SETUP_NOTICE };
})();

const backupCrypto_ = (() => {
// 백업 파일 암호화·풀기 (docs/design-handover.md 6-1·6-2, 10장 3단계).
// 시트의 `데이터 이전` 창(브라우저) 안에서만 돈다. 비밀번호와 평문 묶음은 창 메모리에만 있고 서버·시트·로그로 가지 않는다.
//
// 방식: PBKDF2-SHA256(무작위 소금 16바이트, 600,000번) → AES-256-GCM(무작위 12바이트 iv).
// 파일은 JSON 한 덩어리: { format, v, school, at, kdf: { name, hash, iter }, salt, iv, data }
//   - 학교 이름과 백업한 날짜만 평문(파일을 고를 때 알아보라고). 이 머리 부분은 AES-GCM의 추가 인증 데이터(AAD)로 묶어, 고치면 풀리지 않는다.
//   - salt·iv·data는 base64.
// WebCrypto(subtle)와 무작위 바이트(randomBytes)는 인자로 받는다: 브라우저는 window.crypto, Node 시험은 crypto.webcrypto.
// 학교 서버(Apps Script)에도 이 파일이 묶여 들어가지만 서버는 부르지 않는다(WebCrypto가 없다).
const BACKUP_FORMAT = 'chilpari-backup';
const BACKUP_VERSION = 1;
const KDF_ITER = 600000;
const KDF_ITER_MIN = 100000; // 이보다 적은 반복으로 만든 파일은 받지 않는다(약한 파일)
const KDF_ITER_MAX = 5000000; // 파일이 큰 반복 수로 창을 멈추게 하지 못하게
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const FILE_MAX_CHARS = 3000000; // 묶음 상한(1MB)의 base64 + 머리. 이보다 큰 파일은 읽지 않는다
const FILE_EXT = '.chilpari';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Uint8Array → base64 (덧붙임 = 포함)
function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

// base64 → Uint8Array, 모양이 틀리면 null
function fromBase64(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n = (B64.indexOf(text[i]) << 18) | (B64.indexOf(text[i + 1]) << 12) | ((text[i + 2] === '=' ? 0 : B64.indexOf(text[i + 2])) << 6) | (text[i + 3] === '=' ? 0 : B64.indexOf(text[i + 3]));
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

// 비밀번호 검사. 결과 { ok: true } 또는 { ok: false, error: 'short'|'long'|'mismatch' }, 숫자만이면 weak: true(막지는 않음)
function checkPassword(password, again) {
  const p = typeof password === 'string' ? password : '';
  if ([...p].length < PASSWORD_MIN) return { ok: false, error: 'short' };
  if (p.length > PASSWORD_MAX) return { ok: false, error: 'long' };
  if (again !== undefined && p !== again) return { ok: false, error: 'mismatch' };
  return { ok: true, weak: /^\d+$/.test(p) };
}

const PASSWORD_ERROR_TEXT = Object.freeze({
  short: '비밀번호는 8자 이상으로 정해 주세요.',
  long: '비밀번호가 너무 깁니다(200자까지).',
  mismatch: '두 번 넣은 비밀번호가 다릅니다.',
});
const PASSWORD_WEAK_TEXT = '숫자만 쓴 비밀번호는 맞히기 쉽습니다. 글자와 숫자를 섞어 주세요.';
const PASSWORD_NOTE = '이 비밀번호를 잊으면 백업 파일을 열 수 없습니다. 개발자도 열 수 없습니다. 생일·전화번호는 쓰지 마세요.';

// AAD로 쓰는 머리 글자: 키 순서를 고정한다
function headerText(h) {
  return JSON.stringify([h.format, h.v, h.school, h.at, h.kdf.name, h.kdf.hash, h.kdf.iter]);
}

async function deriveKey(subtle, password, salt, iter, usage) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

// 암호화. 결과: 파일 글자(JSON)
//   subtle: WebCrypto SubtleCrypto, randomBytes(n): Uint8Array, text: 평문(묶음 JSON), password, school: 학교 이름(평문으로 남음), at: ISO 시각
//   iter: 반복 수(시험에서만 바꾼다)
async function encryptBackup({ subtle, randomBytes, text, password, school, at, iter = KDF_ITER }) {
  const pw = checkPassword(password);
  if (!pw.ok) throw new Error(PASSWORD_ERROR_TEXT[pw.error]);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = { format: BACKUP_FORMAT, v: BACKUP_VERSION, school: String(school || '').slice(0, 60), at: String(at || ''), kdf: { name: 'PBKDF2', hash: 'SHA-256', iter } };
  const key = await deriveKey(subtle, password, salt, iter, 'encrypt');
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(headerText(header)) }, key, new TextEncoder().encode(text));
  return JSON.stringify({ ...header, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(sealed)) });
}

// 파일 머리만 읽기(비밀번호 없이, 고른 파일이 맞는지 보이려고).
// 결과 { ok: true, header: { school, at, iter }, parts } 또는 { ok: false, error: 'not_backup'|'newer'|'unsupported'|'damaged'|'too_big' }
function readBackupHeader(fileText) {
  if (typeof fileText !== 'string') return { ok: false, error: 'not_backup' };
  if (fileText.length > FILE_MAX_CHARS) return { ok: false, error: 'too_big' };
  let o;
  try {
    o = JSON.parse(fileText);
  } catch (e) {
    return { ok: false, error: 'not_backup' };
  }
  if (o === null || typeof o !== 'object' || Array.isArray(o) || o.format !== BACKUP_FORMAT) return { ok: false, error: 'not_backup' };
  if (!Number.isInteger(o.v)) return { ok: false, error: 'unsupported' };
  if (o.v > BACKUP_VERSION) return { ok: false, error: 'newer' };
  if (o.v < 1) return { ok: false, error: 'unsupported' };
  const k = o.kdf;
  if (!k || k.name !== 'PBKDF2' || k.hash !== 'SHA-256' || !Number.isInteger(k.iter)) return { ok: false, error: 'unsupported' };
  if (k.iter < KDF_ITER_MIN || k.iter > KDF_ITER_MAX) return { ok: false, error: 'unsupported' };
  if (typeof o.school !== 'string' || typeof o.at !== 'string') return { ok: false, error: 'damaged' };
  const salt = fromBase64(o.salt);
  const iv = fromBase64(o.iv);
  const data = fromBase64(o.data);
  if (!salt || salt.length !== 16 || !iv || iv.length !== 12 || !data || data.length < 17) return { ok: false, error: 'damaged' };
  return { ok: true, header: { school: o.school, at: o.at, iter: k.iter }, parts: { header: { format: o.format, v: o.v, school: o.school, at: o.at, kdf: { name: k.name, hash: k.hash, iter: k.iter } }, salt, iv, data } };
}

// 풀기. 결과 { ok: true, text, header } 또는 { ok: false, error: readBackupHeader의 오류 | 'bad_password' }
// AES-GCM은 비밀번호가 틀린 것과 파일이 고쳐진 것을 구별하지 못한다: 둘 다 'bad_password'(문구가 둘 다 말한다)
async function decryptBackup({ subtle, fileText, password }) {
  const read = readBackupHeader(fileText);
  if (!read.ok) return read;
  const { header, salt, iv, data } = read.parts;
  let plain;
  try {
    const key = await deriveKey(subtle, typeof password === 'string' ? password : '', salt, header.kdf.iter, 'decrypt');
    plain = await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(headerText(header)) }, key, data);
  } catch (e) {
    return { ok: false, error: 'bad_password' };
  }
  return { ok: true, text: new TextDecoder().decode(plain), header: read.header };
}

const BACKUP_ERROR_TEXT = Object.freeze({
  not_backup: '칠팔이 백업 파일이 아닙니다. 이름이 .chilpari로 끝나는 파일을 골라 주세요.',
  newer: '더 새 칠팔이에서 만든 백업 파일입니다. 이 시트의 칠팔이를 먼저 서버 업데이트해 주세요.',
  unsupported: '이 칠팔이가 읽을 수 없는 백업 파일 형식입니다.',
  damaged: '백업 파일이 손상됐습니다.',
  too_big: '파일이 너무 큽니다. 칠팔이 백업 파일이 맞는지 확인해 주세요.',
  bad_password: '비밀번호가 틀렸거나 파일이 바뀌었습니다. 비밀번호를 다시 확인해 주세요.',
});

// 내려받을 파일 이름: `칠팔이 백업 <학교> <YYYY-MM-DD>.chilpari`. 파일 이름에 못 쓰는 글자는 뺀다
function backupFileName(school, atIso) {
  const d = new Date(Date.parse(atIso) + 9 * 3600 * 1000); // 한국 날짜
  const ymd = Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  const name = String(school || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 40);
  return ['칠팔이 백업', name, ymd].filter((x) => x !== '').join(' ') + FILE_EXT;
}

return { BACKUP_FORMAT, BACKUP_VERSION, KDF_ITER, KDF_ITER_MIN, KDF_ITER_MAX, PASSWORD_MIN, PASSWORD_MAX, FILE_MAX_CHARS, FILE_EXT, toBase64, fromBase64, checkPassword, PASSWORD_ERROR_TEXT, PASSWORD_WEAK_TEXT, PASSWORD_NOTE, encryptBackup, readBackupHeader, decryptBackup, BACKUP_ERROR_TEXT, backupFileName };
})();

const bell_ = (() => {
// 종 시간(교시 시간표)을 계산·검사·저장 글자로 바꾸는 순수 로직 (환경에 의존하지 않는다).
// - 시트 메뉴 `교시 시간 설정` 창(server/BellPage.html)과 서버(server/Bell.js)가 같은 코드를 쓴다. 서버가 창이 보낸 값을 다시 검사한다.
// - 보드에는 { periods: [{ start, end }], lunch?: { start, end } } (시각은 'HH:MM')만 간다 (boardBells). 학생 정보는 없다.
// - 시각은 00:00~23:59, 교시는 5~8개.

const MIN_PERIODS = 5;
const MAX_PERIODS = 8;
const DEFAULT_PARAMS = { firstStart: '09:00', classMin: 40, breakMin: 10, count: 6, lunchAfter: 4, lunchMin: 60 };
const STORE_VERSION = 1;
const MAX_STORED_CHARS = 2000;

const RANGES = { classMin: [10, 120], breakMin: [0, 60], lunchMin: [0, 180] };

// 'H:MM' · 'HH:MM' · 'HHMM'을 'HH:MM'으로 (00:00~23:59). 아니면 null
function normalizeHm(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2}):?(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}

function hmToMin(value) {
  const hm = normalizeHm(value);
  return hm === null ? null : Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
}

// 분 → 'HH:MM'. 하루를 넘으면 24:10처럼 그대로 쓴다(검사가 오류로 알려 준다)
function minToHm(min) {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

// 입력 칸(계산 재료) 검사. errors: [{ field, message }]
function checkParams(p) {
  const errors = [];
  const q = p && typeof p === 'object' ? p : {};
  if (normalizeHm(q.firstStart) === null) errors.push({ field: 'firstStart', message: '09:00처럼 24시간 형식으로 써 주세요.' });
  for (const key of ['classMin', 'breakMin', 'lunchMin']) {
    const [lo, hi] = RANGES[key];
    if (!isInt(q[key]) || q[key] < lo || q[key] > hi) errors.push({ field: key, message: `${lo}~${hi}분 사이의 숫자로 써 주세요.` });
  }
  if (!isInt(q.count) || q.count < MIN_PERIODS || q.count > MAX_PERIODS) errors.push({ field: 'count', message: `${MIN_PERIODS}~${MAX_PERIODS} 사이의 숫자로 써 주세요.` });
  else if (isInt(q.lunchMin) && q.lunchMin > 0 && (!isInt(q.lunchAfter) || q.lunchAfter < 1 || q.lunchAfter > q.count - 1)) errors.push({ field: 'lunchAfter', message: `1~${q.count - 1}교시 뒤에만 둘 수 있어요.` });
  return errors;
}

// 입력 칸 → { periods: [{ start, end }], lunch: { start, end } | null }. 칸이 틀렸으면 null.
// 점심은 쉬는 시간 자리를 대신한다(점심 교시 뒤 쉬는 시간은 없고 점심이 끝나면 바로 다음 교시).
function computeSchedule(p) {
  if (checkParams(p).length > 0) return null;
  let t = hmToMin(p.firstStart);
  const periods = [];
  let lunch = null;
  for (let i = 1; i <= p.count; i++) {
    periods.push({ start: minToHm(t), end: minToHm(t + p.classMin) });
    t += p.classMin;
    if (i === p.count) break;
    if (p.lunchMin > 0 && i === p.lunchAfter) {
      lunch = { start: minToHm(t), end: minToHm(t + p.lunchMin) };
      t += p.lunchMin;
    } else {
      t += p.breakMin;
    }
  }
  return { periods, lunch };
}

const BAD_TIME = '시각을 09:00처럼 24시간 형식으로 써 주세요.';
const OUT_OF_DAY = '하루(00:00~23:59) 안의 시각이어야 해요.';

// 표(직접 고친 값 포함) 검사. 칸 이름: p1.start, p1.end, … , lunch.start, lunch.end
// 돌려주는 값: { ok, errors: [{ field, message }], value } — value는 시각을 HH:MM으로 고친 { periods, lunch } (ok일 때만)
function validateSchedule(input) {
  const errors = [];
  const add = (field, message) => { if (!errors.some((e) => e.field === field)) errors.push({ field, message }); };
  const src = input && typeof input === 'object' ? input : {};
  const list = Array.isArray(src.periods) ? src.periods : null;
  if (list === null || list.length < MIN_PERIODS || list.length > MAX_PERIODS) {
    return { ok: false, errors: [{ field: 'periods', message: `교시는 ${MIN_PERIODS}~${MAX_PERIODS}개여야 해요.` }], value: null };
  }
  const readTime = (field, raw) => {
    if (typeof raw === 'string') {
      const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
      if (m && Number(m[2]) <= 59 && Number(m[1]) >= 24) { add(field, OUT_OF_DAY); return null; }
    }
    const hm = normalizeHm(raw);
    if (hm === null) { add(field, BAD_TIME); return null; }
    return hm;
  };
  const periods = list.map((p, i) => ({
    start: readTime(`p${i + 1}.start`, p && p.start),
    end: readTime(`p${i + 1}.end`, p && p.end),
  }));
  let last = null; // { n, end(분) }: 앞에서 맞게 읽힌 마지막 교시
  periods.forEach((p, i) => {
    const n = i + 1;
    const s = p.start === null ? null : hmToMin(p.start);
    const e = p.end === null ? null : hmToMin(p.end);
    if (s !== null && e !== null && e <= s) add(`p${n}.end`, '끝나는 시각이 시작보다 늦어야 해요.');
    if (s !== null && last !== null && s < last.end) add(`p${n}.start`, `${last.n}교시가 끝나는 ${minToHm(last.end)} 이후에 시작해야 해요.`);
    if (s !== null && e !== null && e > s) last = { n, end: e };
  });
  let lunch = null;
  const rawLunch = src.lunch;
  if (rawLunch !== undefined && rawLunch !== null) {
    const ls = readTime('lunch.start', rawLunch && rawLunch.start);
    const le = readTime('lunch.end', rawLunch && rawLunch.end);
    const s = ls === null ? null : hmToMin(ls);
    const e = le === null ? null : hmToMin(le);
    if (s !== null && e !== null && e <= s) add('lunch.end', '점심 끝이 시작보다 늦어야 해요.');
    else if (s !== null && e !== null) {
      const first = periods[0].start === null ? null : hmToMin(periods[0].start);
      const lastEnd = periods[periods.length - 1].end === null ? null : hmToMin(periods[periods.length - 1].end);
      periods.forEach((p, i) => {
        const ps = p.start === null ? null : hmToMin(p.start);
        const pe = p.end === null ? null : hmToMin(p.end);
        if (ps !== null && pe !== null && s < pe && ps < e) add('lunch.start', `점심이 ${i + 1}교시와 겹쳐요. 교시와 교시 사이에 있어야 해요.`);
      });
      if (first !== null && s < first) add('lunch.start', '점심은 첫 교시가 시작한 뒤, 교시와 교시 사이에 있어야 해요.');
      if (lastEnd !== null && e > lastEnd) add('lunch.end', '점심은 마지막 교시가 끝나기 전, 교시와 교시 사이에 있어야 해요.');
    }
    lunch = { start: ls, end: le };
  }
  const ok = errors.length === 0;
  return { ok, errors, value: ok ? { periods: periods.map((p) => ({ start: p.start, end: p.end })), lunch } : null };
}

// v가 null·undefined이면 d (칠판 WebView가 오래되어 `??`를 쓰지 않는다, tools/client-compat.mjs)
const orElse = (v, d) => (v == null ? d : v);

// 입력 칸 모양을 읽어 정수로 만든다 (창이 글자로 보낸 값). 읽을 수 없는 칸은 NaN이라 checkParams가 오류로 알려 준다.
function readParams(raw) {
  const q = raw && typeof raw === 'object' ? raw : {};
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN);
  return { firstStart: orElse(normalizeHm(q.firstStart), q.firstStart), classMin: num(q.classMin), breakMin: num(q.breakMin), count: num(q.count), lunchAfter: num(q.lunchAfter), lunchMin: num(q.lunchMin) };
}

// 저장 글자 (Script Properties 한 키). 입력 칸 값도 함께 두어 창을 다시 열면 그대로 보인다.
function serializeBells({ params, periods, lunch }) {
  const out = { v: STORE_VERSION, periods: periods.map((p) => ({ start: p.start, end: p.end })), lunch: lunch ? { start: lunch.start, end: lunch.end } : null };
  if (params && checkParams(params).length === 0) out.params = { firstStart: normalizeHm(params.firstStart), classMin: params.classMin, breakMin: params.breakMin, count: params.count, lunchAfter: params.lunchAfter, lunchMin: params.lunchMin };
  return JSON.stringify(out);
}

// 저장 글자 → { params | null, periods, lunch } 또는 null (없음·깨짐·검사 통과 못 함은 모두 "종 시간 없음")
function parseStored(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_STORED_CHARS) return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.v !== STORE_VERSION) return null;
  const checked = validateSchedule({ periods: o.periods, lunch: o.lunch });
  if (!checked.ok) return null;
  const params = o.params && checkParams(o.params).length === 0 ? readParams(o.params) : null;
  return { params, periods: checked.value.periods, lunch: checked.value.lunch };
}

// 보드로 보낼 모양. 점심이 없으면 lunch 칸을 뺀다(화면 호출은 null 칸을 떨어뜨리므로 처음부터 없게 한다). 저장값이 없거나 깨졌으면 null.
function boardBells(stored) { // stored: 저장 글자
  const s = parseStored(stored);
  if (!s) return null;
  const out = { periods: s.periods.map((p) => ({ start: p.start, end: p.end })) };
  if (s.lunch) out.lunch = { start: s.lunch.start, end: s.lunch.end };
  return out;
}

return { MIN_PERIODS, MAX_PERIODS, DEFAULT_PARAMS, STORE_VERSION, MAX_STORED_CHARS, normalizeHm, hmToMin, minToHm, checkParams, computeSchedule, validateSchedule, readParams, serializeBells, parseStored, boardBells };
})();

const boardPages_ = (() => {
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

const PAGE_ORDER = Object.freeze(['exam', 'main', 'dday']);
const HOME = 'main';
const PAGE_LABELS = Object.freeze({ exam: '시험', main: '대기', dday: 'D-day' });
const RETURN_MS = 120000; // 2분 동안 만지지 않으면 대기 화면으로
const DRAG_START_PX = 14; // 이만큼 움직여야 끌기로 가른다 (그 전에는 누르기일 수 있다)
const DRAG_RATIO = 1.5; // 가로가 세로의 이 배보다 커야 가로 끌기
const FLIP_FRACTION = 0.22; // 화면 폭의 이 비율 넘게 끌면 넘긴다
const FLIP_SPEED = 0.6; // 또는 이 속도(px/ms, 화면 좌표) 넘게 튕기면 넘긴다 (짧게 튕겨도 넘어가게)
const FLIP_MIN_PX = 40; // 튕기기라도 이만큼은 움직여야 한다 (떨림으로 넘어가지 않게)

// 보일 쪽 목록 (왼쪽부터). hasExam: 지나지 않은 시험 시간표가 있나, hasDday: 다가오는 학사일정이 있나
function availablePages({ hasExam, hasDday } = {}) {
  return PAGE_ORDER.filter((p) => p === HOME || (p === 'exam' && hasExam === true) || (p === 'dday' && hasDday === true));
}

const isPage = (p) => typeof p === 'string' && PAGE_ORDER.includes(p);
const homeOf = (home, pages) => (isPage(home) && (!Array.isArray(pages) || pages.includes(home)) ? home : HOME);

// 처음 상태. now: 기기 시계(ms)
function createNav(now) {
  return { page: HOME, actAt: typeof now === 'number' && Number.isFinite(now) ? now : 0 };
}

// 지금 쪽이 목록에 없으면(시험이 지났거나 지워짐) 집(없으면 대기 화면)으로
function normalizeNav(state, pages, home) {
  const s = state && isPage(state.page) ? state : createNav(0);
  return Array.isArray(pages) && pages.includes(s.page) ? s : { page: homeOf(home, pages), actAt: s.actAt };
}

// 이웃 쪽 { left, right } (없으면 null)
function neighbors(pages, page) {
  const list = Array.isArray(pages) ? pages : [HOME];
  const i = list.indexOf(page);
  if (i < 0) return { left: null, right: null };
  return { left: i > 0 ? list[i - 1] : null, right: i < list.length - 1 ? list[i + 1] : null };
}

// 그 쪽으로 간다(만진 것으로 센다). 목록에 없는 쪽이면 그대로
function goTo(state, pages, page, now) {
  const s = normalizeNav(state, pages);
  if (!Array.isArray(pages) || !pages.includes(page)) return { page: s.page, actAt: now };
  return { page, actAt: now };
}

// 옆으로 한 칸. dir: -1(왼쪽 쪽으로) | 1(오른쪽 쪽으로). 끝이면 그대로(만진 것으로는 센다)
function stepPage(state, pages, dir, now) {
  const s = normalizeNav(state, pages);
  const n = neighbors(pages, s.page);
  const to = dir < 0 ? n.left : dir > 0 ? n.right : null;
  return { page: to || s.page, actAt: now };
}

// 화면을 만졌다: 돌아가기 시간을 새로 센다
function touch(state, now) {
  return { page: state && isPage(state.page) ? state.page : HOME, actAt: now };
}

// 호출이 닫혔을 때·새로 시작할 때: 집으로 (home: 'main' 기본 | 'exam' 시험 날)
function goHome(state, now, home) {
  return { page: homeOf(home), actAt: typeof now === 'number' ? now : state && state.actAt ? state.actAt : 0 };
}

// 시계가 1초마다 부른다: 집이 아닌 쪽에서 RETURN_MS 동안 만지지 않았으면 집으로
function autoReturn(state, now, home) {
  const h = homeOf(home);
  if (!state || state.page === h) return state;
  return now - state.actAt >= RETURN_MS ? { page: h, actAt: now } : state;
}

// 아래 점(쪽 이름) 줄: [{ page, label, on }]
function dots(pages, page) {
  return (Array.isArray(pages) ? pages : [HOME]).map((p) => ({ page: p, label: PAGE_LABELS[p], on: p === page }));
}

// 손잡이 단추: { left: { page, label } | null, right: … }
function handles(pages, page) {
  const n = neighbors(pages, page);
  const one = (p) => (p ? { page: p, label: PAGE_LABELS[p] } : null);
  return { left: one(n.left), right: one(n.right) };
}

// 누른 뒤 움직인 거리로 끌기를 가른다: 'pending'(아직 모름) | 'h'(가로: 쪽 넘기기) | 'v'(세로: 쪽 넘기기 아님)
function classifyDrag(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < DRAG_START_PX && ay < DRAG_START_PX) return 'pending';
  return ax > ay * DRAG_RATIO ? 'h' : 'v';
}

// 끌기를 놓았을 때 넘길 방향. dx: 손가락이 움직인 가로 거리(오른쪽 +), ms: 끈 시간, width: 화면 폭(같은 좌표)
// 손가락을 왼쪽으로 끌면(dx < 0) 오른쪽 쪽이 들어온다(1). 돌려줌: -1 | 0 | 1
function releaseDir(dx, ms, width) {
  if (!Number.isFinite(dx) || !(width > 0)) return 0;
  const speed = ms > 0 ? Math.abs(dx) / ms : 0;
  const far = Math.abs(dx) >= width * FLIP_FRACTION;
  const flick = Math.abs(dx) >= FLIP_MIN_PX && speed >= FLIP_SPEED;
  if (!far && !flick) return 0;
  return dx < 0 ? 1 : -1;
}

// 끄는 동안 쪽 묶음의 가로 위치(px). 끝 쪽에서 더 나갈 곳이 없으면 1/3만 따라간다(고무줄)
function dragOffset(pages, page, dx) {
  const n = neighbors(pages, page);
  if ((dx > 0 && !n.left) || (dx < 0 && !n.right)) return dx / 3;
  return dx;
}

return { PAGE_ORDER, HOME, PAGE_LABELS, RETURN_MS, DRAG_START_PX, DRAG_RATIO, FLIP_FRACTION, FLIP_SPEED, FLIP_MIN_PX, availablePages, createNav, normalizeNav, neighbors, goTo, stepPage, touch, goHome, autoReturn, dots, handles, classifyDrag, releaseDir, dragOffset };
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

const pairing_ = (() => {
// 칠판 QR 연결 (docs/spec-board-pairing.md 4~6장, 2026-12-21 결정).
// 칠판이 pairStart(h, 학년, 반)로 요청을 만들고, 교사용 웹(2026-12-24부터 기본: 기다리는 요청 카드·QR 찍기)이나 승인 화면이 pairInfo·pairDecide로 승인·거절하고,
// 칠판이 pairClaim(r, s)로 결과(승인이면 토큰)를 받는다. 이 파일은 그 사이의 모양 검사·상태 전이·상한·만료·연결 기록 줄만 다룬다.
// 캐시·Properties·시계·난수는 인자로 받는다(서버는 server/Pairing.js). 화면용 묶음에도 들어간다(기다리는 요청 목록 읽기, QR 글자 읽기, 화면 문구).
const { constantTimeEqual } = token_;

const STATE = Object.freeze({ WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected' });
const WAIT_SEC = 600; // 요청은 10분
const DONE_SEC = 120; // 승인·거절 뒤 2분 (끊긴 칠판이 같은 S로 다시 받을 수 있게)
const START_LIMIT = 30; // pairStart: 10분에 30건 (학교당)
const START_WINDOW_SEC = 600;
const MAX_BAD_SECRET = 5; // S 틀림 5번이면 요청을 지운다
const LOG_MAX = 50; // 연결 기록 최근 50건
const LOG_MAX_BYTES = 8000; // Script Properties 값 하나 9KB 안
const NAME_MAX = 20; // 기록에 남기는 교사 이름
const GRADE_MAX = 6;
const CLASS_MAX = 99;

const R_RE = /^[A-Za-z0-9]{16}$/;
const CHECK_RE = /^[0-9]{4}$/;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;
const R_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // 62자

function isRequestId(r) {
  return typeof r === 'string' && R_RE.test(r);
}

function isCheck(c) {
  return typeof c === 'string' && CHECK_RE.test(c);
}

// h와 S는 16진수 64자(대문자도 받는다). 맞으면 소문자로, 아니면 null
function normalizeHex64(v) {
  return typeof v === 'string' && HEX64_RE.test(v) ? v.toLowerCase() : null;
}

// 16진수 글자 → 바이트 배열(0~255)
function hexToBytes(hex) {
  const out = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

// 무작위 바이트(0~255)로 요청번호 R(62자 중 16자, 약 95비트)을 만든다. 치우치지 않게 248 이상은 버린다(248 = 62 × 4).
// 쓸 바이트가 모자라면 null (서버가 새 바이트로 다시 부른다)
function makeRequestId(bytes) {
  let out = '';
  for (const b of bytes) {
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error('바이트가 아닙니다');
    if (b >= 248) continue;
    out += R_ALPHABET[b % 62];
    if (out.length === 16) return out;
  }
  return null;
}

// 무작위 바이트 2개씩 묶어(0~65535) 60000 미만이면 10000으로 나눈 나머지: 확인 숫자 4자리 글자. 모자라면 null
function makeCheck(bytes) {
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i] * 256 + bytes[i + 1];
    if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error('바이트가 아닙니다');
    if (n < 60000) return String(n % 10000).padStart(4, '0');
  }
  return null;
}

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};

function validClass(grade, klass) {
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || g > GRADE_MAX || c === null || c < 1 || c > CLASS_MAX) return null;
  return { grade: g, class: c };
}

// pairStart 인자: h가 16진수 64자가 아니면 bad_request, 학년 1~6·반 1~99 정수가 아니면 bad_class
function validateStartArgs(h, grade, klass) {
  const hash = normalizeHex64(h);
  if (hash === null) return { ok: false, error: 'bad_request' };
  const gc = validClass(grade, klass);
  if (gc === null) return { ok: false, error: 'bad_class' };
  return { ok: true, h: hash, grade: gc.grade, class: gc.class };
}

// pairStart 상한: 최근 10분 안의 시각(ms) 목록. 넘으면 busy. 들어가면 지금 시각을 더한 목록
function admitStart(stamps, now) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > now - START_WINDOW_SEC * 1000 && t <= now);
  if (recent.length >= START_LIMIT) return { ok: false, error: 'busy', stamps: recent };
  return { ok: true, stamps: [...recent, now] };
}

function parseStamps(raw) {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((t) => Number.isFinite(t)) : [];
  } catch (e) {
    return [];
  }
}

// 새 요청. now는 ms
function newEntry({ h, check, grade, class: klass, now }) {
  return { h, check, grade, class: klass, state: STATE.WAITING, bad: 0, createdAt: now, expiresAt: now + WAIT_SEC * 1000 };
}

// 캐시에서 읽은 글자 → 살아 있는 요청 또는 null(없음·깨짐·만료)
function parseEntry(raw, now) {
  let e;
  try {
    e = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  if (e === null || typeof e !== 'object') return null;
  if (normalizeHex64(e.h) === null || !isCheck(e.check) || validClass(e.grade, e.class) === null) return null;
  if (!Object.values(STATE).includes(e.state) || !Number.isInteger(e.bad) || e.bad < 0) return null;
  if (!Number.isFinite(e.expiresAt) || now >= e.expiresAt) return null;
  return e;
}

// 캐시에 둘 남은 초(올림, 1 이상)
function ttlSec(entry, now) {
  return Math.max(1, Math.ceil((entry.expiresAt - now) / 1000));
}

// S가 h와 맞는지. sha256Bytes(바이트 배열) / sha256Text(글자) → 소문자 16진수 64자.
// 정식은 S 원본 32바이트의 해시이고, 안전망으로 16진수 글자의 해시도 받는다(설계 5-2a).
function secretMatches(s, h, sha256Bytes, sha256Text) {
  const secret = normalizeHex64(s);
  const hash = normalizeHex64(h);
  if (secret === null || hash === null) return false;
  const a = constantTimeEqual(String(sha256Bytes(hexToBytes(secret))).toLowerCase(), hash);
  const b = constantTimeEqual(String(sha256Text(secret)).toLowerCase(), hash);
  return a || b;
}

// pairClaim의 전이. entry: 살아 있는 요청 또는 null. secretOk: S가 맞나.
// 결과 { response, next } — next: 'keep'(바꾸지 않음) | 'delete' | 새 요청(저장할 값)
// 승인 응답의 토큰은 서버가 붙인다(response.needsToken).
function claim(entry, secretOk) {
  if (entry === null) return { response: { ok: false, error: 'not_found' }, next: 'keep' };
  if (!secretOk) {
    const bad = entry.bad + 1;
    if (bad >= MAX_BAD_SECRET) return { response: { ok: false, error: 'bad_secret' }, next: 'delete' };
    return { response: { ok: false, error: 'bad_secret' }, next: { ...entry, bad } };
  }
  if (entry.state === STATE.WAITING) return { response: { ok: true, state: STATE.WAITING }, next: 'keep' };
  if (entry.state === STATE.REJECTED) return { response: { ok: true, state: STATE.REJECTED }, next: 'keep' };
  return { response: { ok: true, state: STATE.APPROVED, grade: entry.grade, class: entry.class }, next: 'keep', needsToken: true };
}

// pairInfo: 대기 중인 요청만 보여 준다(이미 처리됐으면 not_found)
function info(entry, now, schoolName) {
  if (entry === null || entry.state !== STATE.WAITING) return { ok: false, error: 'not_found' };
  return { ok: true, schoolName: typeof schoolName === 'string' ? schoolName : '', grade: entry.grade, class: entry.class, check: entry.check, expiresInSec: Math.max(0, Math.floor((entry.expiresAt - now) / 1000)) };
}

// pairDecide의 전이: 대기 → 승인됨|거절됨(2분). 결정은 한 번뿐이다.
function decide(entry, decision, now) {
  if (decision !== 'approve' && decision !== 'reject') return { ok: false, error: 'bad_decision' };
  if (entry === null || entry.state !== STATE.WAITING) return { ok: false, error: 'not_found' };
  const state = decision === 'approve' ? STATE.APPROVED : STATE.REJECTED;
  return { ok: true, entry: { ...entry, state, decidedAt: now, expiresAt: now + DONE_SEC * 1000 }, response: { ok: true, decision, grade: entry.grade, class: entry.class } };
}

// 기록에 남길 교사 이름: 글자가 아니면 '', 제어 문자를 빼고 앞뒤 공백을 지우고 20자까지
function cleanName(name) {
  if (typeof name !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return Array.from(name.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, NAME_MAX).join('').trim();
}

// 한국 시각(+09:00, 서머타임 없음) 분 단위: '2026-12-21T09:12+09:00'
function kstMinute(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}+09:00`;
}

// 연결 기록 한 줄. 학생 정보·토큰·열쇠·S·R은 넣지 않는다
function logLine(entry, decision, now, name) {
  const line = { at: kstMinute(now), grade: entry.grade, class: entry.class, check: entry.check, result: decision === 'approve' ? 'approved' : 'rejected' };
  const by = cleanName(name);
  if (by !== '') line.by = by;
  return line;
}

function isLogLine(l) {
  return l !== null && typeof l === 'object' && typeof l.at === 'string' && validClass(l.grade, l.class) !== null && isCheck(l.check) && (l.result === 'approved' || l.result === 'rejected') && (l.by === undefined || typeof l.by === 'string');
}

function parseLog(raw) {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isLogLine) : [];
  } catch (e) {
    return [];
  }
}

function utf8Length(text) {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 새 줄을 맨 앞에 더한다. 최근 50건, 직렬화가 8000바이트를 넘으면 오래된 것부터 버린다. 결과는 저장할 글자
function appendLog(list, line) {
  const next = [line, ...list].slice(0, LOG_MAX);
  let text = JSON.stringify(next);
  while (next.length > 1 && utf8Length(text) > LOG_MAX_BYTES) {
    next.pop();
    text = JSON.stringify(next);
  }
  return { list: next, text };
}

// 시트 메뉴 `칠판 연결 기록 보기`에 보일 줄들
function formatLog(list) {
  if (list.length === 0) return '아직 연결 기록이 없습니다.';
  return list
    .map((l) => `${l.at.slice(0, 10)} ${l.at.slice(11, 16)}  ${l.grade}학년 ${l.class}반  확인 ${l.check}  ${l.result === 'approved' ? '승인' : '거절'}${l.by ? `  (${l.by})` : ''}`)
    .join('\n');
}

// pairStart가 쓸 수 있는지: 교사 열쇠, 토큰 평문(해시와 맞아야), 웹앱 주소
// tokenHashOk: 평문의 해시가 저장된 해시와 같은가(서버가 계산)
function readiness({ teacherKey, token, tokenHashOk, url }) {
  const missing = [];
  if (typeof teacherKey !== 'string' || teacherKey === '') missing.push('teacher_key');
  if (normalizeHex64(token) === null || !tokenHashOk) missing.push('board_token');
  if (typeof url !== 'string' || url === '') missing.push('url');
  return { ok: missing.length === 0, missing };
}

function approveUrl(serverUrl, r) {
  return `${serverUrl}?page=approve&r=${r}`;
}

// pairClasses: 학생 탭의 학급 목록 → 번호 쌍만(학년 1~6·반 1~99 밖은 뺀다, pairStart가 받지 않으므로)
function classPairs(classes) {
  return classes.filter((c) => validClass(c.grade, c.class) !== null).map((c) => ({ grade: c.grade, class: c.class }));
}

// ---- 기다리는 요청 목록 (교사용 웹 안에서 승인, 2026-12-24 결정) ----
// 캐시는 키를 나열할 수 없어서, pairStart가 잠금 안에서 요청번호와 만료 시각을 목록(캐시 PAIR_INDEX)에 더해 둔다.
// 목록은 안내용 색인일 뿐이고 상태의 기준은 요청 자체(PAIR:<R>)다. 교사용 웹은 pairInfo(열쇠)로 이 목록을 읽는다.
const INDEX_MAX = START_LIMIT; // 10분에 30건이 상한이라 목록도 30개를 넘지 않는다

function isIndexItem(v) {
  return v !== null && typeof v === 'object' && isRequestId(v.r) && Number.isFinite(v.exp);
}

// 캐시의 글자 → 아직 살아 있는 [{ r, exp }]. 깨졌으면 []
function parseIndex(raw, now) {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((it) => isIndexItem(it) && it.exp > now).map((it) => ({ r: it.r, exp: it.exp })) : [];
  } catch (e) {
    return [];
  }
}

// 새 요청을 더한다(같은 R은 바꾼다). 지난 것은 버리고 최근 INDEX_MAX개만
function indexAdd(list, r, exp, now) {
  const alive = list.filter((it) => it.exp > now && it.r !== r);
  return [...alive, { r, exp }].slice(-INDEX_MAX);
}

function indexRemove(list, r) {
  return list.filter((it) => it.r !== r);
}

// 캐시에 둘 남은 초: 가장 늦게 끝나는 요청까지(1 이상)
function indexTtlSec(list, now) {
  const last = list.reduce((m, it) => Math.max(m, it.exp), now);
  return Math.max(1, Math.ceil((last - now) / 1000));
}

// pairInfo(열쇠)의 목록: rows는 [{ r, entry }](entry는 parseEntry를 거친 값 또는 null).
// 대기 중인 것만, 최근 것이 앞. S의 해시(h)·틀린 횟수는 내보내지 않는다
function pendingList(rows, now) {
  return rows
    .filter((row) => isRequestId(row.r) && row.entry !== null && row.entry.state === STATE.WAITING)
    .sort((a, b) => (b.entry.createdAt || 0) - (a.entry.createdAt || 0))
    .map((row) => ({
      r: row.r,
      grade: row.entry.grade,
      class: row.entry.class,
      check: row.entry.check,
      expiresInSec: Math.max(0, Math.floor((row.entry.expiresAt - now) / 1000)),
      ageSec: Number.isFinite(row.entry.createdAt) ? Math.max(0, Math.floor((now - row.entry.createdAt) / 1000)) : 0,
    }));
}

// ---- 화면(승인 화면·교사 화면)이 쓰는 것 ----

// 교사용 웹: pairInfo(열쇠) 응답 → { kind: 'list', requests } | { kind: 'unsupported' }(목록을 모르는 이전 서버) | { kind: 'bad_key' } | { kind: 'error' }
// 요청 하나하나도 모양을 다시 본다(화면에 그리는 글자는 숫자·학년·반뿐)
function readPendingList(res) {
  if (!res || typeof res !== 'object') return { kind: 'error' };
  if (res.ok === true) {
    if (!Array.isArray(res.requests)) return { kind: 'unsupported' };
    const requests = res.requests
      .filter((q) => q !== null && typeof q === 'object' && isRequestId(q.r) && isCheck(q.check) && validClass(q.grade, q.class) !== null)
      .slice(0, INDEX_MAX)
      .map((q) => ({ r: q.r, grade: Number(q.grade), class: Number(q.class), check: q.check, expiresInSec: Number.isFinite(q.expiresInSec) ? q.expiresInSec : WAIT_SEC }));
    return { kind: 'list', requests };
  }
  if (res.error === 'bad_key') return { kind: 'bad_key' };
  if (res.error === 'not_found') return { kind: 'unsupported' }; // 이전 서버는 빈 요청번호에 not_found로 답한다
  return { kind: 'error' };
}

// 교사용 웹이 목록을 다시 묻는 간격(ms). 화면이 가려져 있으면 묻지 않는다(null).
// 보통 5초, 화면을 만진 지 10분이 넘으면 20초, 실패하면 두 배씩(10·20·40초, 최대 60초)
const LIST_POLL_MS = 5000;
const LIST_IDLE_POLL_MS = 20000;
const LIST_IDLE_AFTER_MS = 600000;
const LIST_MAX_BACKOFF_MS = 60000;
function listPollDelay({ visible, idleMs, failures }) {
  if (!visible) return null;
  const base = Number.isFinite(idleMs) && idleMs >= LIST_IDLE_AFTER_MS ? LIST_IDLE_POLL_MS : LIST_POLL_MS;
  const f = Number.isInteger(failures) && failures > 0 ? Math.min(failures, 4) : 0;
  return Math.min(LIST_MAX_BACKOFF_MS, base * 2 ** f);
}

// 교사용 웹의 카메라로 읽은 QR 글자 → 요청번호 R 또는 null.
// 칠판 QR은 `<서버주소>?page=approve&r=<R>`이다. 주소 안의 r 값만 꺼내고(주소로 이동하지 않는다), R 16자만 받는다
function requestIdFromScan(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (t.length > 2000) return null;
  if (isRequestId(t)) return t;
  const m = /[?&]r=([A-Za-z0-9]{16})(?:$|[&#])/.exec(t);
  if (m === null || !/[?&]page=approve(?:$|[&#])/.test(t)) return null;
  return m[1];
}

function classLabel(grade, klass) {
  return `${grade}학년 ${klass}반`;
}

// 승인 화면 제목: '샘플중학교 1학년 3반 칠판 연결 요청' (학교 이름이 없으면 빼고)
function requestTitle(schoolName, grade, klass) {
  const school = typeof schoolName === 'string' && schoolName.trim() !== '' ? `${schoolName.trim()} ` : '';
  return `${school}${classLabel(grade, klass)} 칠판 연결 요청`;
}

// '4827' → '4 8 2 7'
function spacedCheck(check) {
  return isCheck(check) ? check.split('').join(' ') : '';
}

// 남은 시간 한 줄
function remainingText(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '곧 끝납니다';
  const m = Math.ceil(sec / 60);
  return `${m}분 안에 승인하세요`;
}

// 카메라를 켜지 못한 까닭(getUserMedia가 거절한 오류의 name) → 안내 글의 TEXT 열쇠 (2026-12-31 현장: 찍기가 말없이 멈춘 듯 보였다)
// 권한 거부(NotAllowedError)는 사람이 거부한 것인지 화면(iframe)이 막은 것인지 오류로 가를 수 없어 둘 다 적은 SCAN_DENIED를 쓴다.
const SCAN_ERROR_KEYS = Object.freeze({
  NotAllowedError: 'SCAN_DENIED',
  PermissionDeniedError: 'SCAN_DENIED',
  SecurityError: 'SCAN_BLOCKED',
  NotFoundError: 'SCAN_NO_CAMERA',
  DevicesNotFoundError: 'SCAN_NO_CAMERA',
  OverconstrainedError: 'SCAN_NO_CAMERA',
  NotReadableError: 'SCAN_BUSY',
  TrackStartError: 'SCAN_BUSY',
  AbortError: 'SCAN_BUSY',
});
function scanErrorKey(err) {
  const name = err && typeof err.name === 'string' ? err.name : '';
  return Object.prototype.hasOwnProperty.call(SCAN_ERROR_KEYS, name) ? SCAN_ERROR_KEYS[name] : 'SCAN_DENIED';
}
// 카메라를 켜 달라고 한 뒤 이 시간 안에 켜지지도 거절되지도 않으면 SCAN_STALLED를 보인다(허용 창이 가려졌거나 브라우저가 답하지 않음)
const SCAN_START_WAIT_MS = 10000;

const TEXT = Object.freeze({
  // 교사용 웹 안 승인 카드 (2026-12-24)
  WAITING_TITLE: (label) => `${label} 칠판이 연결을 기다립니다`,
  CARD_HINT: '칠판 앞에서, 칠판에 뜬 숫자와 같을 때만 승인하세요.',
  TAKEN: '이 요청은 끝났습니다(다른 선생님이 처리했거나 10분이 지남).',
  SCAN_BUTTON: '칠판 QR 찍기',
  SCAN_GUIDE: '칠판에 뜬 QR을 네모 안에 비추세요.',
  SCAN_UNSUPPORTED: '이 브라우저는 카메라 찍기를 못 해요. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_DENIED: '카메라를 쓸 수 없습니다. 카메라 허용을 거부했다면 주소창 왼쪽의 자물쇠(사이트 설정) → 카메라 → 허용으로 바꾸고 이 화면을 새로 고친 뒤 다시 누르세요. 허용을 묻는 창이 뜨지 않았다면 이 화면에서는 브라우저가 카메라를 막는 것입니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_BLOCKED: '이 화면에서는 브라우저가 카메라를 막습니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_NO_CAMERA: '이 기기에서 카메라를 찾지 못했습니다. 칠판에서 학년·반을 고르면 몇 초 안에 이 화면 위에 요청 카드가 뜹니다. 그 카드로 승인하세요.',
  SCAN_BUSY: '카메라를 다른 앱이 쓰고 있습니다. 그 앱을 닫고 다시 누르거나, 이 화면 위에 뜨는 요청 카드로 승인하세요.',
  SCAN_STALLED: '카메라가 켜지지 않습니다. 브라우저 위쪽에 카메라 허용을 묻는 창이 있으면 [허용]을 누르세요. 그래도 안 되면 이 화면 위에 뜨는 요청 카드로 승인하세요.',
  SCAN_NOT_OURS: '칠팔이 칠판 연결 QR이 아닙니다.',
  SCAN_TIMEOUT: 'QR을 찾지 못했습니다. 다시 찍거나 위 요청 카드로 승인하세요.',
  SCAN_CLOSE: '닫기',
  CHECK_HINT: '칠판 화면의 숫자와 같은지 확인하세요',
  WARN: '지금 그 칠판 앞에 있을 때만 승인하세요. 메시지로 받은 링크는 승인하지 마세요.',
  NO_KEY: '교사용 웹에서 승인하세요. 평소 여는 교사용 링크(단톡방·즐겨찾기)를 열면 맨 위에 이 칠판의 연결 요청이 몇 초 안에 뜹니다.',
  NO_KEY_AGAIN: '이 브라우저에는 교사용 링크가 열린 적이 없어 여기서는 승인할 수 없습니다. 교사용 웹의 `칠판 QR 찍기`로 찍어도 됩니다.',
  BAD_KEY: '교사용 링크가 바뀌었습니다. 학교 관리자에게 새 링크를 받아 연 뒤 QR을 다시 찍어 주세요.',
  GONE: '이 연결 요청은 끝났습니다(10분이 지났거나 이미 처리됨). 칠판에 뜬 새 QR을 찍어 주세요.',
  FAIL: '학교 서버에 닿지 못했습니다. 잠시 뒤 다시 시도하세요.',
  APPROVED: (label) => `${label} 칠판 연결을 승인했습니다. 칠판에 '연결됨'이 뜨는지 확인하세요.`,
  REJECTED: "거절했습니다. 칠판에는 '연결이 거절됐습니다'가 뜹니다.",
});

return { STATE, WAIT_SEC, DONE_SEC, START_LIMIT, START_WINDOW_SEC, MAX_BAD_SECRET, LOG_MAX, LOG_MAX_BYTES, NAME_MAX, GRADE_MAX, CLASS_MAX, isRequestId, isCheck, normalizeHex64, hexToBytes, makeRequestId, makeCheck, validClass, validateStartArgs, admitStart, parseStamps, newEntry, parseEntry, ttlSec, secretMatches, claim, info, decide, cleanName, kstMinute, logLine, parseLog, utf8Length, appendLog, formatLog, readiness, approveUrl, classPairs, INDEX_MAX, parseIndex, indexAdd, indexRemove, indexTtlSec, pendingList, readPendingList, LIST_POLL_MS, LIST_IDLE_POLL_MS, LIST_IDLE_AFTER_MS, LIST_MAX_BACKOFF_MS, listPollDelay, requestIdFromScan, classLabel, requestTitle, spacedCheck, remainingText, scanErrorKey, SCAN_START_WAIT_MS, TEXT };
})();

const boardPairing_ = (() => {
// 웹 보드(노트북 브라우저, ?page=board)의 칠판 QR 연결 흐름 (docs/spec-board-pairing.md 11장, 13장 5단계).
// 앱의 연결 화면(android PairingPresenter)과 같은 규칙을 웹 보드에 맞게 줄였다:
// - 웹 보드는 학교 서버가 연 페이지라 학교를 고르지 않는다. 학년·반은 숫자 단추(학년 1~6, 반 1~20)로 고른다
//   (pairClasses는 doPost 전용이라 화면에서 부르지 않는다, 설계 5-1·11장).
// - S는 화면이 crypto.getRandomValues로 만들고 h = SHA-256(S의 원본 32바이트)는 crypto.subtle로 만든다(설계 5-2a). 둘 다 인자(makeSecret)로 받는다.
// - 서버는 google.script.run의 pairStart(h, 학년, 반)·pairClaim(r, s)만 부른다(인자 call). 새 공개 함수는 없다.
// - 승인되면 받은 토큰·학년·반을 save로 넘긴다(화면이 연결 코드로 저장할 때와 같은 저장소·같은 모양으로 저장한다).
// - S·토큰은 이 흐름 안에만 있고 ui(화면이 그리는 값)에는 담지 않는다.
// 시계·타이머·난수·서버 호출은 모두 인자라 Node에서 표로 시험한다(core/board-pairing.test.js).
const { isRequestId, isCheck, normalizeHex64, WAIT_SEC, GRADE_MAX } = pairing_;

const STEP = Object.freeze({ GRADE: 'grade', CLASS: 'class', QR: 'qr', CONNECTED: 'connected', FAILED: 'failed' });
const QR_STATE = Object.freeze({ STARTING: 'starting', WAITING: 'waiting', BUSY: 'busy', REJECTED: 'rejected', TIMED_OUT: 'timed_out', SAVING: 'saving' });
const FAILURE = Object.freeze({ UNREACHABLE: 'unreachable', UNSUPPORTED: 'unsupported', NOT_READY: 'not_ready', NO_CRYPTO: 'no_crypto' });

const FALLBACK_GRADES = 6;
const FALLBACK_CLASSES = 20;
const CLAIM_INTERVAL_MS = 3000;
const TICK_MS = 1000;
const BUSY_RETRY_MS = 10000;
const CONNECTED_SHOW_MS = 3000;
const MAX_RENEWALS = 3; // 요청이 끝나면 새 QR로 저절로 바꾸는 최대 횟수(설계 3-1)
const URL_MAX = 2000;
const CLASS_RESULT_MAX = 99;

const TEXT = Object.freeze({
  title: '칠판 연결',
  pickGrade: '이 칠판은 몇 학년인가요?',
  pickClass: (g) => `${g}학년 · 몇 반인가요?`,
  qrTitle: (g, c) => `${g}학년 ${c}반 · 선생님 폰의 교사용 웹에서 승인하세요`,
  checkLabel: '확인 숫자',
  qrGuide: '교사용 웹 맨 위에 뜬 요청의 숫자가 이 숫자와 같을 때만 승인하세요. 교사용 웹의 ‘칠판 QR 찍기’로 이 QR을 찍어도 됩니다.',
  remaining: (t) => `남은 시간 ${t}`,
  starting: '연결 요청을 만드는 중…',
  busy: '잠시 뒤 다시 시도하세요.',
  rejected: '연결이 거절됐습니다.',
  timedOut: '시간이 지났습니다.',
  saving: '연결하는 중…',
  connected: '연결됐습니다',
  connectedClass: (g, c) => `${g}학년 ${c}반`,
  failUnreachable: '학교 서버에 닿지 못했습니다. 잠시 뒤 다시 시도하세요. 학교 서버가 이전 버전이면 연결 코드로 연결하세요.',
  failUnsupported: '이 학교 서버는 QR 연결을 아직 지원하지 않습니다. 관리자에게 서버 업데이트를 요청하거나 연결 코드로 연결하세요.',
  failNotReady: "학교 관리자가 시트 메뉴에서 준비를 마쳐야 합니다('학교 등록'). 그 전에는 연결 코드로 연결하세요.",
  failNoCrypto: '이 브라우저에서는 QR 연결을 쓸 수 없습니다. 연결 코드로 연결하세요.',
  retry: '다시 요청',
  restart: '다시 시작',
  tryAgain: '다시 시도',
  backToGrades: '학년 다시 고르기',
  changeClass: '학년·반 바꾸기',
  useCode: '연결 코드로 연결',
  useQr: 'QR로 연결',
});

// 바이트(0~255) → 소문자 16진수
function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error('바이트가 아닙니다');
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

// 남은 초 → '9:42'
function formatRemaining(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// 숫자 단추 목록
function gradeChoices() {
  const out = [];
  for (let g = 1; g <= FALLBACK_GRADES; g++) out.push(g);
  return out;
}
function classChoices() {
  const out = [];
  for (let c = 1; c <= FALLBACK_CLASSES; c++) out.push(c);
  return out;
}

// pairStart 응답 → { kind: 'ok', r, check, link, expiresInSec } | { kind: 'busy' | 'not_ready' | 'unsupported' }
function readStart(res) {
  if (!res || typeof res !== 'object') return { kind: 'unsupported' };
  if (res.ok === true) {
    const link = typeof res.approveUrl === 'string' ? res.approveUrl : '';
    if (!isRequestId(res.r) || !isCheck(res.check) || link.length > URL_MAX || !/^https:\/\/\S+$/.test(link)) return { kind: 'unsupported' };
    const sec = Number.isInteger(res.expiresInSec) && res.expiresInSec > 0 && res.expiresInSec <= WAIT_SEC ? res.expiresInSec : WAIT_SEC;
    return { kind: 'ok', r: res.r, check: res.check, link, expiresInSec: sec };
  }
  if (res.error === 'busy') return { kind: 'busy' };
  if (res.error === 'not_ready') return { kind: 'not_ready' };
  return { kind: 'unsupported' }; // bad_request(이전 서버)·bad_class·server_error·모르는 응답
}

// pairClaim 응답 → { kind: 'waiting' | 'rejected' | 'expired' | 'not_ready' | 'unsupported' } | { kind: 'approved', token, grade, class }
// grade·klass: 요청에 실은 학년·반(응답 값이 없거나 범위 밖이면 이 값)
function readClaim(res, grade, klass) {
  if (!res || typeof res !== 'object') return { kind: 'waiting' };
  if (res.ok === true) {
    if (res.state === 'waiting') return { kind: 'waiting' };
    if (res.state === 'rejected') return { kind: 'rejected' };
    if (res.state === 'approved') {
      const token = normalizeHex64(res.token);
      if (token === null) return { kind: 'unsupported' };
      const g = Number.isInteger(res.grade) && res.grade >= 1 && res.grade <= GRADE_MAX ? res.grade : grade;
      const c = Number.isInteger(res['class']) && res['class'] >= 1 && res['class'] <= CLASS_RESULT_MAX ? res['class'] : klass;
      return { kind: 'approved', token, grade: g, class: c };
    }
    return { kind: 'waiting' };
  }
  if (res.error === 'not_found' || res.error === 'bad_secret') return { kind: 'expired' };
  if (res.error === 'not_ready') return { kind: 'not_ready' };
  return { kind: 'waiting' }; // busy·server_error: 다음 차례에 다시 묻는다
}

// 흐름 하나. deps:
//   call(name, args, onOk, onFail)  name은 'pairStart' | 'pairClaim' (화면은 google.script.run으로 이어 준다)
//   schedule(ms, fn) → 취소 함수
//   now() → ms
//   makeSecret(done)  done(s, h): s·h는 16진수 64자. 만들 수 없으면 done(null, null)
//   save({ token, grade, class }) → 저장했으면 true (화면이 연결 코드 경로와 같은 저장소에 저장)
//   done()            연결됨 화면을 잠깐 보인 뒤 대기 화면으로
//   render(ui)        화면 다시 그리기. ui에는 S·토큰이 없다
function createPairingFlow(deps) {
  let ui = { step: STEP.GRADE, grade: null, klass: null, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null, stored: true };
  let gen = 0;
  let secret = null;
  let renewals = 0;
  let disposed = false;
  let timers = [];

  const set = (patch) => {
    ui = Object.assign({}, ui, patch);
    if (!disposed) deps.render(ui);
  };

  const schedule = (mine, ms, task) => {
    if (disposed) return;
    let cancel = null;
    cancel = deps.schedule(ms, () => {
      timers = timers.filter((c) => c !== cancel);
      if (!disposed && mine === gen) task();
    });
    timers.push(cancel);
  };

  const cancelRequest = () => {
    gen++;
    secret = null;
    const list = timers;
    timers = [];
    for (const c of list) {
      try {
        if (typeof c === 'function') c();
      } catch (e) {
        // 이미 지난 타이머
      }
    }
  };

  const remaining = (req) => {
    const ms = req.expiresAt - deps.now();
    return ms <= 0 ? 0 : Math.ceil(ms / 1000);
  };

  const fail = (failure) => {
    cancelRequest();
    set({ step: STEP.FAILED, failure, request: null });
  };

  const newRequest = (resetRenewals) => {
    if (ui.grade === null || ui.klass === null) return;
    cancelRequest();
    if (resetRenewals) renewals = 0;
    const mine = gen;
    const grade = ui.grade;
    const klass = ui.klass;
    set({ step: STEP.QR, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null });
    let made = false;
    const onSecret = (s, h) => {
      if (made) return;
      made = true;
      if (disposed || mine !== gen) return;
      const sOk = normalizeHex64(s);
      const hOk = normalizeHex64(h);
      if (sOk === null || hOk === null) return fail(FAILURE.NO_CRYPTO);
      secret = sOk;
      deps.call('pairStart', [hOk, grade, klass], (res) => {
        if (disposed || mine !== gen) return;
        const out = readStart(res);
        if (out.kind === 'ok') {
          const request = { r: out.r, check: out.check, link: out.link, expiresAt: deps.now() + out.expiresInSec * 1000 };
          set({ qr: QR_STATE.WAITING, request, remainingSec: remaining(request) });
          schedule(mine, TICK_MS, () => tick(mine));
          schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
        } else if (out.kind === 'busy') {
          set({ qr: QR_STATE.BUSY });
          schedule(mine, BUSY_RETRY_MS, () => newRequest(false));
        } else if (out.kind === 'not_ready') {
          fail(FAILURE.NOT_READY);
        } else {
          fail(FAILURE.UNSUPPORTED);
        }
      }, () => {
        if (disposed || mine !== gen) return;
        fail(FAILURE.UNREACHABLE);
      });
    };
    try {
      deps.makeSecret(onSecret);
    } catch (e) {
      onSecret(null, null);
    }
  };

  const expired = () => {
    if (renewals >= MAX_RENEWALS) {
      cancelRequest();
      set({ qr: QR_STATE.TIMED_OUT, request: null, remainingSec: 0 });
      return;
    }
    renewals++;
    newRequest(false);
  };

  const tick = (mine) => {
    if (mine !== gen || ui.qr !== QR_STATE.WAITING || !ui.request) return;
    const left = remaining(ui.request);
    if (left <= 0) return expired();
    if (left !== ui.remainingSec) set({ remainingSec: left });
    schedule(mine, TICK_MS, () => tick(mine));
  };

  const approved = (out) => {
    cancelRequest();
    const mine = gen;
    set({ qr: QR_STATE.SAVING, grade: out.grade, klass: out['class'] });
    let stored = false;
    try {
      stored = deps.save({ token: out.token, grade: out.grade, class: out['class'] }) === true;
    } catch (e) {
      stored = false;
    }
    set({ step: STEP.CONNECTED, request: null, stored });
    schedule(mine, CONNECTED_SHOW_MS, () => deps.done(stored));
  };

  const claim = (mine) => {
    if (mine !== gen || ui.qr !== QR_STATE.WAITING || !ui.request || secret === null) return;
    const grade = ui.grade;
    const klass = ui.klass;
    deps.call('pairClaim', [ui.request.r, secret], (res) => {
      if (disposed || mine !== gen || ui.qr !== QR_STATE.WAITING) return;
      const out = readClaim(res, grade, klass);
      if (out.kind === 'waiting') schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
      else if (out.kind === 'rejected') {
        cancelRequest();
        set({ qr: QR_STATE.REJECTED, request: null });
      } else if (out.kind === 'expired') expired();
      else if (out.kind === 'not_ready') fail(FAILURE.NOT_READY);
      else if (out.kind === 'unsupported') fail(FAILURE.UNSUPPORTED);
      else approved(out);
    }, () => {
      // 잠깐 끊김: 다음 차례에 다시 묻는다
      if (disposed || mine !== gen || ui.qr !== QR_STATE.WAITING) return;
      schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
    });
  };

  // 학년 고르기부터
  const start = () => {
    cancelRequest();
    set({ step: STEP.GRADE, grade: null, klass: null, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null, stored: true });
  };

  return {
    state: () => ui,
    start,
    pickGrade(g) {
      if (ui.step !== STEP.GRADE || !Number.isInteger(g) || g < 1 || g > FALLBACK_GRADES) return;
      set({ step: STEP.CLASS, grade: g, klass: null });
    },
    // 반을 누르면 바로 QR로 간다
    pickClass(c) {
      if (ui.step !== STEP.CLASS || !Number.isInteger(c) || c < 1 || c > FALLBACK_CLASSES) return;
      set({ klass: c });
      newRequest(true);
    },
    backToGrades() {
      if (ui.step !== STEP.CLASS) return;
      set({ step: STEP.GRADE, grade: null });
    },
    // [학년·반 바꾸기]: 진행 중인 요청을 버리고 학년부터
    changeClass() {
      if (ui.step !== STEP.QR && ui.step !== STEP.FAILED) return;
      start();
    },
    // 거절·시간 지남 뒤 [다시 요청]·[다시 시작], 실패 화면의 [다시 시도]
    retry() {
      if (ui.grade === null || ui.klass === null) return;
      if ((ui.step === STEP.QR && (ui.qr === QR_STATE.REJECTED || ui.qr === QR_STATE.TIMED_OUT)) || ui.step === STEP.FAILED) newRequest(true);
    },
    // 화면을 떠날 때(연결 코드로, 취소): 요청과 타이머를 버린다. 다시 쓰려면 start()
    stop() {
      cancelRequest();
    },
    dispose() {
      disposed = true;
      cancelRequest();
    },
  };
}

return { STEP, QR_STATE, FAILURE, FALLBACK_GRADES, FALLBACK_CLASSES, CLAIM_INTERVAL_MS, TICK_MS, BUSY_RETRY_MS, CONNECTED_SHOW_MS, MAX_RENEWALS, TEXT, bytesToHex, formatRemaining, gradeChoices, classChoices, readStart, readClaim, createPairingFlow };
})();

const boardQueue_ = (() => {
// 웹 보드의 호출 큐 (docs/spec-poc1.md 7장). 시계는 인자(밀리초)로 받고, 화면·서버는 건드리지 않는다.
// 상태는 바꾸지 않고 새 객체를 돌려준다.
//
// 규칙
// - 호출은 순서대로 쌓고 한 번에 하나만 띄운다. 앞 호출이 닫히기 전에는 다음 호출을 띄우지 않는다.
// - 만료 시각이 지난 호출은 받았어도 띄우지 않고, 서버에 보고하지도 않는다.
// - 자동 닫힘과 화면 터치는 화면만 닫는다. 이 파일은 서버에 보고할 거리를 "받음"과 "띄움"만 돌려준다(절대 규칙 8).
// - 자동 닫힘은 음성이 끝나기 전에는 닫지 않는다(speaking). 터치는 언제든 닫는다.

function createQueue(lastShownSeq = 0) {
  return { queue: [], seen: {}, showing: null, lastShownSeq };
}

const expiryMs = (call) => Date.parse(call.expiresAt);
const isExpired = (call, nowMs) => !Number.isFinite(expiryMs(call)) || nowMs > expiryMs(call);

// 서버가 준 호출들을 받는다. 이미 본 것(같은 id, 또는 지난번에 띄운 순번 이하)은 무시한다.
// 반환: { state, received: [호출ID...] } — received는 서버에 "수신"을 보고할 호출들
function receive(state, calls, nowMs) {
  const seen = { ...state.seen };
  const queue = [...state.queue];
  const received = [];
  for (const call of calls) {
    if (!call || typeof call.id !== 'string' || !Number.isInteger(call.seq)) continue;
    if (seen[call.id] || call.seq <= state.lastShownSeq) continue;
    seen[call.id] = true;
    if (isExpired(call, nowMs)) continue; // 만료된 호출은 띄우지도, 보고하지도 않는다
    queue.push(call);
    received.push(call.id);
  }
  queue.sort((a, b) => a.seq - b.seq);
  return { state: { ...state, seen, queue }, received };
}

// 시간이 흐른 것을 반영한다: 자동 닫힘 → 다음 호출 띄우기.
// 반환: { state, shown: 새로 띄운 호출 또는 null, closed: 닫힌 호출 또는 null }
// shown이 있으면 화면에 그린 뒤 서버에 "표시 시도"를 보고한다.
function advance(state, nowMs, { speaking = false, config }) {
  let next = state;
  let closed = null;
  if (next.showing && nowMs >= next.showing.closeAt && !speaking) {
    closed = next.showing.call;
    next = { ...next, showing: null };
  }
  let shown = null;
  if (!next.showing) {
    const queue = [...next.queue];
    let lastShownSeq = next.lastShownSeq;
    while (queue.length > 0) {
      const head = queue.shift();
      lastShownSeq = Math.max(lastShownSeq, head.seq);
      if (isExpired(head, nowMs)) continue; // 기다리는 사이 만료됐다
      shown = head;
      break;
    }
    next = { ...next, queue, lastShownSeq, showing: shown ? { call: shown, shownAt: nowMs, closeAt: nowMs + config.AUTO_CLOSE_SEC * 1000 } : null };
  }
  return { state: next, shown, closed };
}

// 화면 터치: 지금 띄운 호출을 닫는다 (서버에 보고하지 않는다). 다음 호출은 advance가 띄운다.
function dismiss(state) {
  if (!state.showing) return { state, closed: null };
  return { state: { ...state, showing: null }, closed: state.showing.call };
}

// 남은 시간 막대: 1(가득) → 0. 띄운 호출이 없으면 null
function remainingFraction(state, nowMs, config) {
  if (!state.showing) return null;
  const total = config.AUTO_CLOSE_SEC * 1000;
  return Math.min(1, Math.max(0, (state.showing.closeAt - nowMs) / total));
}

function waitingCount(state) {
  return state.queue.length;
}

// 서버 시계와 기기 시계의 차이(ms). 만료 판단은 기기 시계에 서버와의 차이를 더해 한다.
function clockOffsetMs(serverTimeIso, deviceNowMs) {
  const server = Date.parse(serverTimeIso);
  return Number.isFinite(server) ? server - deviceNowMs : 0;
}

// 보고 결과에 따른 다음 행동: 'done'(끝) | 'retry'(다시 시도) | 'drop'(포기)
// 서버가 거부한 것(만료, 없는 호출, 잘못된 요청)은 다시 보내도 같으므로 포기하고, 통신 실패·서버 사정만 다시 시도한다.
function reportPolicy(result, tries, maxTries = 3) {
  if (result && result.ok) return 'done';
  const error = result && typeof result === 'object' ? result.error : undefined;
  const retryable = result === null || result === undefined || error === 'busy' || error === 'server_error';
  return retryable && tries < maxTries ? 'retry' : 'drop';
}

// 호출 화면에 쓸 글: 학생이면 "번호 이름", 반 전체 호출이면 반 이름은 화면이 따로 쓴다.
function callTitle(call, grade, klass) {
  if (call.type === 'CLASS') return `${grade}학년 ${klass}반`;
  return call.number === null || call.number === undefined ? call.name : `${call.number}번 ${call.name}`;
}

// 서버의 마지막 순번이 보드가 기억한 순번보다 작으면 호출 시트가 비워지거나 되돌려진 것이다.
// 그대로 두면 보드는 새 호출을 모두 "이미 본 것"으로 알고 조용해지므로, 기억한 순번을 버리고 처음부터 받는다.
// serverLastSeq가 숫자가 아니면(서버가 알려 주지 않았거나 읽지 못함) 판단하지 않는다.
function seqWentBack(serverLastSeq, rememberedSeq) {
  return Number.isInteger(serverLastSeq) && Number.isInteger(rememberedSeq) && serverLastSeq < rememberedSeq;
}

return { createQueue, receive, advance, dismiss, remainingFraction, waitingCount, clockOffsetMs, reportPolicy, callTitle, seqWentBack };
})();

const boardTheme_ = (() => {
// 보드 대기 화면의 테마(배치 3종 × 밝기 3종)의 순수 로직. 시계·저장소는 인자로 받는다.
// 원칙: 한 화면에 포인트 색 하나. 배치마다 포인트 색이 정해져 있다(a 주황, b 초록, c 보라).
// 선택은 이 보드의 브라우저 저장소에만 둔다(서버로 보내지 않는다).

const LAYOUTS = Object.freeze(['a', 'b', 'c']);
const MODES = Object.freeze(['dark', 'light', 'auto']);
const DEFAULT_THEME = Object.freeze({ lay: 'a', mode: 'dark' });

// 설정 화면에 보일 이름. 색 이름도 함께 보여 준다.
const LAYOUT_INFO = Object.freeze([
  Object.freeze({ lay: 'a', name: '히어로', color: '주황', hint: '큰 시계와 오늘 수업' }),
  Object.freeze({ lay: 'b', name: '타임라인', color: '초록', hint: '오늘 수업을 세로로' }),
  Object.freeze({ lay: 'c', name: '센터', color: '보라', hint: '시계가 가운데' }),
]);
const MODE_INFO = Object.freeze([
  Object.freeze({ mode: 'dark', name: '다크' }),
  Object.freeze({ mode: 'light', name: '라이트' }),
  Object.freeze({ mode: 'auto', name: '자동', hint: '07~18시 라이트, 그 밖은 다크' }),
]);

// 자동 밝기: 07시 이상 18시 미만이면 라이트, 아니면 다크 (해 뜨는 시간은 쓰지 않는다)
const AUTO_LIGHT_FROM_HOUR = 7;
const AUTO_LIGHT_UNTIL_HOUR = 18;

const isLayout = (v) => typeof v === 'string' && LAYOUTS.includes(v);
const isMode = (v) => typeof v === 'string' && MODES.includes(v);

// 저장하거나 고른 값을 다듬는다: 틀린 칸은 기본값으로 (두 칸이 따로 검사된다)
function normalizeTheme(t) {
  const o = t && typeof t === 'object' ? t : {};
  return { lay: isLayout(o.lay) ? o.lay : DEFAULT_THEME.lay, mode: isMode(o.mode) ? o.mode : DEFAULT_THEME.mode };
}

function serializeTheme(t) {
  const n = normalizeTheme(t);
  return JSON.stringify({ v: 1, lay: n.lay, mode: n.mode });
}

// 저장된 글자를 읽는다. 없거나 깨졌거나 모양이 다르면 기본값. 어느 한 칸만 틀리면 그 칸만 기본값.
function parseStoredTheme(text) {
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
function resolveMode(mode, hour) {
  if (mode === 'light') return 'light';
  if (mode === 'auto') return Number.isInteger(hour) && hour >= AUTO_LIGHT_FROM_HOUR && hour < AUTO_LIGHT_UNTIL_HOUR ? 'light' : 'dark';
  return 'dark';
}

// 주소의 미리보기 값(?lay=&mode=)을 읽는다: 허용된 값만, 아니면 빈 글자. 저장하지 않는다.
function parsePreview(params) {
  const p = params && typeof params === 'object' ? params : {};
  return { lay: isLayout(p.lay) ? p.lay : '', mode: isMode(p.mode) ? p.mode : '' };
}

// 화면에 입힐 테마. 미리보기 값이 저장값보다 우선한다. mode는 '다크'/'라이트'로 정해진 값, rawMode는 사람이 고른 값(자동 포함).
function effectiveTheme(stored, preview, hour) {
  const s = normalizeTheme(stored);
  const p = parsePreview(preview);
  const lay = p.lay || s.lay;
  const rawMode = p.mode || s.mode;
  return { lay, rawMode, mode: resolveMode(rawMode, hour), preview: p.lay !== '' || p.mode !== '' };
}

return { LAYOUTS, MODES, DEFAULT_THEME, LAYOUT_INFO, MODE_INFO, AUTO_LIGHT_FROM_HOUR, AUTO_LIGHT_UNTIL_HOUR, isLayout, isMode, normalizeTheme, serializeTheme, parseStoredTheme, resolveMode, parsePreview, effectiveTheme };
})();

const boardUi_ = (() => {
// 웹 보드 화면(B1 연결 설정, B2 대기)의 순수 로직 (docs/spec-poc1.md 7장). 시계는 인자로 받는다.
const { parseConnectionCode } = token_;

const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 기기의 지금 시각을 시:분으로 (24시간). date는 Date.
function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatClockSeconds(date) {
  return `${formatClock(date)}:${pad(date.getSeconds())}`;
}

// form: 'long' '12월 31일 목요일'(기본), 'mid' '12월 31일 (목)', 'short' '12.31 (목)'. 머리줄의 학교 이름이 들어갈 자리가 모자랄 때 줄인다(BADGE_FIT_STEPS)
function formatDate(date, form = 'long') {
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
const BADGE_FIT_STEPS = Object.freeze([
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
function chooseBadgeStep(hasSchool, fits) {
  if (!hasSchool) return BADGE_FIT_STEPS[0];
  for (const step of BADGE_FIT_STEPS) if (fits(step)) return step;
  return BADGE_FIT_STEPS[BADGE_FIT_STEPS.length - 1];
}

function className(grade, klass) {
  return `${grade}학년 ${klass}반`;
}

// 머리줄 학급 표 앞에 붙일 학교 이름. 글자가 아니거나 비었으면 ''. 제어 문자는 지우고 앞뒤 공백을 자르며 SCHOOL_LABEL_MAX자까지.
const SCHOOL_LABEL_MAX = 20;
function schoolLabel(name) {
  if (typeof name !== 'string') return '';
  return [...name.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, SCHOOL_LABEL_MAX).join('').trim();
}

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

const BOARD_LIMITS = Object.freeze({ MAX_GRADE: 9, MAX_CLASS: 99 });

// 연결 설정 검사. code는 새로 붙여넣은 연결 코드(비어 있으면 저장된 토큰을 쓴다), savedToken은 이미 저장된 토큰.
// 성공: { ok: true, settings: { token, grade, class } }  실패: { ok: false, error: 'bad_code' | 'bad_grade' | 'bad_class' }
function validateSettings({ code, grade, klass, savedToken }) {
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
function serializeSettings(settings) {
  return JSON.stringify({ v: 1, token: settings.token, grade: settings.grade, class: settings.class });
}

// 저장된 글자를 읽는다. 깨졌거나 모양이 다르면 null (다시 설정하게 한다).
function parseStoredSettings(text) {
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

const MASKED_CODE = '●●●●●●●●';

// 연결 상태: 마지막 성공이 15초 안이고 연속 실패가 2번 미만이면 연결됨
const CONNECTED_WITHIN_MS = 15000;
function connectionState({ lastOkAt, failures, now }) {
  const connected = lastOkAt !== null && lastOkAt !== undefined && failures < 2 && now - lastOkAt <= CONNECTED_WITHIN_MS;
  return { connected, label: connected ? '● 연결됨' : '○ 끊김' };
}

// 다음 폴링까지 기다릴 시간(ms). 응답이 느렸다면 그만큼 줄이고(0 미만은 0), 실패하면 점점 늘린다(최대 30초).
function nextPollDelayMs({ startedAt, finishedAt, intervalSec, failures }) {
  if (failures > 0) return Math.min(intervalSec * 1000 * 2 ** (Math.min(failures, 4) - 1), 30000);
  return Math.max(0, intervalSec * 1000 - (finishedAt - startedAt));
}

// 연결 테스트·폴링 결과를 사람이 읽을 안내로
function describePollResult(result) {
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
function serializeShown(grade, klass, seq) {
  return JSON.stringify({ v: 1, grade, class: klass, seq });
}

function parseShown(text, grade, klass) {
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

return { formatClock, formatClockSeconds, formatDate, BADGE_FIT_STEPS, chooseBadgeStep, className, SCHOOL_LABEL_MAX, schoolLabel, BOARD_LIMITS, validateSettings, serializeSettings, parseStoredSettings, MASKED_CODE, CONNECTED_WITHIN_MS, connectionState, nextPollDelayMs, describePollResult, serializeShown, parseShown };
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

const boardView_ = (() => {
// 보드 대기 화면에 그릴 내용을 정하는 순수 로직 (시계·화면에 의존하지 않는다).
// - 현재 교시 계산(종 시간이 있을 때만): currentPeriod. 종 시간이 없으면 null이고 화면은 "오늘 N교시" 모양으로 동작한다.
// - 오늘 교시 수와 과목: todayPlan. 시간표가 없어도(NEIS 인증키 없음 등) 종 시간이 있으면 평일에는 종 시간의 교시 수로 만든다.
// - "지금 카드", 오늘 하루 카드, 급식·학사일정 보이기.
const { buildTimetable, formatDday, addDaysYmd, holidayName } = neis_;

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

// ---------- 종 시간(교시 시간표) ----------
// 입력: { periods: [{ start: 'HH:MM', end: 'HH:MM' }, ...] (1교시부터), lunch?: { start, end } | null }
// 모양이 틀렸거나 시간이 거꾸로면 null (없는 것으로 본다). 돌려주는 값은 분 단위.
const hmToMin = (s) => {
  const m = typeof s === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function parseBells(bells) {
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
function lunchAfter(parsed, count) {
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
function currentPeriod(bells, nowMin, count) {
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
function todaySubjects(timetable, todayYmd) {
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
function todayPlan({ timetable, todayYmd, bells, dow }) {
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
function dateParts(date) {
  return { md: `${date.getMonth() + 1}월 ${date.getDate()}일`, dow: `${DOW[date.getDay()]}요일` };
}

// ---------- 지금 카드 ----------
// input: { state (currentPeriod의 결과 또는 null), count, subjects, todayEvent (오늘 일정 이름 또는 ''), date: {md, dow}, offline }
// 돌려주는 값: { tone: 'accent' | 'neutral' | 'bad', lab, sub, rem, frac, bar }  bar: 진행 막대를 보일지
// fromBells: 교시 수를 종 시간에서 만들었을 때(todayPlan의 source 'bells') true. 그날 실제 수업 수를 모르니 끝 문구에 교시 수를 쓰지 않는다.
// holiday: 오늘이 휴일이면 그 이름(todayPlan의 holiday). 교시·과목 대신 "오늘은 휴일 · 신정"을 보인다.
function nowCard({ state, count, subjects, todayEvent, date, offline, fromBells, holiday }) {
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
const noClassText = (holiday) => (typeof holiday === 'string' && holiday !== '' ? `오늘은 휴일입니다 · ${holiday}` : '오늘은 수업 정보가 없습니다');

const mmText = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// 교시 카드 목록. 종 시간(bells)이 없거나 state가 없으면 시간 없이 모두 같은 보통 카드('')다.
// 항목: { lunch: false, n: 1, subject, cls, start, end } | { lunch: true, on, cls, start, end }   start·end는 'HH:MM' 또는 ''
function periodCards({ count, subjects, bells, state }) {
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
function sizeClass(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? '' : n <= 5 ? 'm' : 's';
}

// 지금 카드의 큰 글자 크기 단계: 3자 이하 'xl', 4자 '', 5~6자 'm', 7자 이상 's'
function nowSizeClass(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? 'xl' : n === 4 ? '' : n <= 6 ? 'm' : 's';
}

// 호출 화면의 큰 글자(이름) 크기 단계: 글자가 길수록 작게 (칸을 넘지 않게). xl 3자 이하, l 4~5자, m 6자, s 7~8자, xs 9자 이상
function callSize(text) {
  const n = typeof text === 'string' ? [...text].length : 0;
  return n <= 3 ? 'xl' : n <= 5 ? 'l' : n === 6 ? 'm' : n <= 8 ? 's' : 'xs';
}

// ---------- 급식·학사일정 ----------
// 급식: { state: 'ok' | 'empty' | 'none', tag, kcal, dishes: [{ name, nums }] }
//   ok: 급식이 있다(중식이 있으면 중식, 아니면 첫 끼), empty: 급식이 없는 날, none: 받지 못했거나 설정이 없다
function mealView(info) {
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
const EVENT_DAYS = 7;
const EVENT_MAX = 5;

// 학사일정 칸: [{ d: '오늘' | 'D-3', title, sub, today }]. 고르는 규칙:
// - 오늘 일정(today, 또는 upcoming의 dday 0)은 '오늘'로 표시하고 맨 앞에 둔다.
// - 다가오는 일정은 D-1 ~ D-EVENT_DAYS만, 가까운 날부터(같은 날은 받은 순서).
// - 모두 합쳐 EVENT_MAX개까지. 넘치는 것은 버린다(카드 아래로 잘려 보이지 않게).
// 모양이 틀린 항목은 건너뛰고, info가 틀리면 빈 배열.
function eventItems(info, todayYmd) {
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

return { parseBells, lunchAfter, currentPeriod, todaySubjects, todayPlan, dateParts, nowCard, noClassText, periodCards, sizeClass, nowSizeClass, callSize, mealView, EVENT_DAYS, EVENT_MAX, eventItems };
})();

const bubblePhysics_ = (() => {
// D-day 방울의 움직임 (2026-12-31 사용자 결정, docs/design-board-pages.md 3장). 시계·DOM 없이 좌표만 다룬다.
// - 방울은 천천히 떠다니고(약한 흐름), 벽과 서로에 부딪혀 튕긴다(탄성 충돌, 면적을 무게로).
// - 끌면 손가락을 따라가고, 놓으면 끈 속도로 던져진다. 끄는 방울은 다른 방울을 밀지만 밀리지 않는다.
// - 크게(중요 표시)는 반지름 1.5배로 천천히 커진다.
// 화면은 매 그림마다 stepWorld를 부르고 body의 x·y·r로 그린다. 성능을 위해 body를 그 자리에서 고친다(같은 world를 돌려준다).
// 모션 줄이기(prefers-reduced-motion)면 화면이 drift: false로 불러 떠다니지 않고, 끌 때만 겹침을 푼다.

const BIG_SCALE = 1.5;
const MAX_SPEED = 170; // px/초
const DRIFT = 7; // 흐름 세기 (px/초²)
const DAMPING = 0.995; // 매 걸음 속도 감쇠
const RESTITUTION = 0.9; // 부딪힘 탄성 (1 = 완전 탄성)
const THROW_SCALE = 0.5; // 놓을 때 끈 속도의 이 비율로 던진다
const MAX_DT = 0.04; // 한 걸음 최대 시간(초): 탭이 숨었다 돌아와도 튀지 않게

// items: [{ key, r }] (year-events bubbleItems), bigKeys: 중요 표시 key 목록, box: { w, h, top, bottom } (캔버스 px)
// 처음 자리는 고정된 규칙(가까운 일정이 가운데 쪽)으로 정해 매번 같다. 처음 속도도 key에서 정한다.
function createWorld(items, bigKeys, box) {
  const b = { w: box.w, h: box.h, top: box.top || 0, bottom: box.bottom || box.h };
  const list = Array.isArray(items) ? items : [];
  const big = Array.isArray(bigKeys) ? bigKeys : [];
  // 처음 자리: 화면 비율에 맞춘 줄·칸에 고르게 (줄마다 수를 맞추고, 덜 찬 마지막 줄은 가운데로)
  const guess = Math.max(1, Math.ceil(Math.sqrt(list.length * (b.w / Math.max(1, b.bottom - b.top)))));
  const rows = Math.max(1, Math.ceil(list.length / guess));
  const cols = Math.max(1, Math.ceil(list.length / rows));
  const cw = b.w / cols;
  const ch = (b.bottom - b.top) / rows;
  const bodies = list.map((it, i) => {
    const h = hash(it.key);
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, list.length - row * cols);
    const col = (i % cols) + (cols - inRow) / 2;
    const isBig = big.indexOf(it.key) >= 0;
    const r = it.r * (isBig ? BIG_SCALE : 1);
    return {
      key: it.key,
      base: it.r,
      r,
      big: isBig,
      x: clamp(cw * (col + 0.5) + ((h % 41) - 20), r, b.w - r),
      y: clamp(b.top + ch * (row + 0.5) + (((h >> 6) % 31) - 15), b.top + r, b.bottom - r),
      vx: (((h >> 3) % 23) - 11) * 3,
      vy: (((h >> 9) % 19) - 9) * 3,
      seed: (h % 97) / 10,
    };
  });
  return { box: b, bodies, drag: null };
}

function clamp(v, lo, hi) {
  return hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

// 짧은 글자 해시 (정해진 값, 보안용 아님)
function hash(s) {
  let h = 2166136261;
  const t = String(s);
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function findBody(world, key) {
  for (let i = 0; i < world.bodies.length; i++) if (world.bodies[i].key === key) return world.bodies[i];
  return null;
}

// 한 걸음. dt: 초, opts: { drift: 떠다니기(기본 true) }
function stepWorld(world, dt, opts) {
  const drift = !opts || opts.drift !== false;
  const d = Math.max(0, Math.min(MAX_DT, Number(dt) || 0));
  const b = world.box;
  const s = world.bodies;
  const dragKey = world.drag ? world.drag.key : null;
  for (let i = 0; i < s.length; i++) {
    const a = s[i];
    const target = a.base * (a.big ? BIG_SCALE : 1);
    a.r += (target - a.r) * Math.min(1, d * 8);
    if (a.key === dragKey) continue;
    if (drift) {
      a.vx += Math.sin(a.seed * 1.7 + a.y * 0.01) * DRIFT * d;
      a.vy += Math.cos(a.seed * 2.3 + a.x * 0.01) * DRIFT * d;
      a.vx *= DAMPING;
      a.vy *= DAMPING;
    } else {
      a.vx = 0;
      a.vy = 0;
    }
    const sp = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
    if (sp > MAX_SPEED) { a.vx *= MAX_SPEED / sp; a.vy *= MAX_SPEED / sp; }
    a.x += a.vx * d;
    a.y += a.vy * d;
    keepInside(a, b);
  }
  // 겹침 풀기와 탄성 충돌
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length; j++) {
      const a = s[i];
      const c = s[j];
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const min = a.r + c.r;
      if (dist >= min) continue;
      const nx = dx / dist;
      const ny = dy / dist;
      const over = min - dist;
      const ad = a.key === dragKey;
      const cd = c.key === dragKey;
      const ma = a.r * a.r;
      const mc = c.r * c.r;
      const wa = cd ? 1 : ad ? 0 : mc / (ma + mc);
      const wc = ad ? 1 : cd ? 0 : ma / (ma + mc);
      a.x -= nx * over * wa; a.y -= ny * over * wa;
      c.x += nx * over * wc; c.y += ny * over * wc;
      const rel = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
      if (rel < 0 && drift) {
        const k = (-(1 + RESTITUTION) * rel) / (1 / ma + 1 / mc);
        if (!ad) { a.vx -= (k / ma) * nx; a.vy -= (k / ma) * ny; }
        if (!cd) { c.vx += (k / mc) * nx; c.vy += (k / mc) * ny; }
      }
      if (!ad) keepInside(a, b);
      if (!cd) keepInside(c, b);
    }
  }
  return world;
}

function keepInside(a, b) {
  if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx); }
  if (a.x > b.w - a.r) { a.x = b.w - a.r; a.vx = -Math.abs(a.vx); }
  if (a.y < b.top + a.r) { a.y = b.top + a.r; a.vy = Math.abs(a.vy); }
  if (a.y > b.bottom - a.r) { a.y = b.bottom - a.r; a.vy = -Math.abs(a.vy); }
}

// 끌기 시작. x·y: 캔버스 좌표, t: ms
function grab(world, key, x, y, t) {
  const a = findBody(world, key);
  if (!a) return world;
  world.drag = { key, ox: a.x - x, oy: a.y - y, lx: x, ly: y, lt: t, vx: 0, vy: 0 };
  a.vx = 0;
  a.vy = 0;
  return world;
}

// 끄는 중: 손가락을 따라간다(잡은 자리 그대로). 속도는 최근 움직임에서 센다
function dragTo(world, x, y, t) {
  const g = world.drag;
  const a = g ? findBody(world, g.key) : null;
  if (!a) return world;
  const dt = Math.max(8, t - g.lt) / 1000;
  g.vx = (x - g.lx) / dt;
  g.vy = (y - g.ly) / dt;
  g.lx = x; g.ly = y; g.lt = t;
  a.x = x + g.ox;
  a.y = y + g.oy;
  keepInside(a, world.box);
  return world;
}

// 놓기: 끈 속도의 일부로 던진다
function release(world) {
  const g = world.drag;
  const a = g ? findBody(world, g.key) : null;
  world.drag = null;
  if (!a) return world;
  a.vx = g.vx * THROW_SCALE;
  a.vy = g.vy * THROW_SCALE;
  const sp = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
  if (sp > MAX_SPEED * 2) { a.vx *= (MAX_SPEED * 2) / sp; a.vy *= (MAX_SPEED * 2) / sp; }
  return world;
}

// 중요 표시를 켜고 끈다 (반지름은 stepWorld가 천천히 맞춘다. now: true면 바로)
function setBig(world, key, big, now) {
  const a = findBody(world, key);
  if (!a) return world;
  a.big = !!big;
  if (now) a.r = a.base * (a.big ? BIG_SCALE : 1);
  return world;
}

return { BIG_SCALE, MAX_SPEED, DRIFT, DAMPING, RESTITUTION, THROW_SCALE, MAX_DT, createWorld, findBody, stepWorld, grab, dragTo, release, setBig };
})();

const call_ = (() => {
// 호출 요청 검증 (docs/spec-poc1.md 5-1).
// 시트는 읽지 않는다. 학급·학생 조회와 최근 호출 수는 `ctx`로 받는다.
//
// ctx = {
//   hasClass(grade, klass) → boolean,            // 학생 탭에 있는 학급인지
//   findStudent(grade, klass, number) → { name } | null, // 표시여부 N이 아닌 학생만
//   recentCallCount?: number,                    // 최근 1분간 학교 전체 호출 수 (한도 검사용)
// }
//
// 성공: { ok: true, value }  (value.name은 학생 탭의 이름. 클라이언트가 보낸 이름은 쓰지 않는다)
// 실패: { ok: false, error }  error는 아래 순서에서 먼저 걸린 것 하나.

const CALL_TYPE = Object.freeze({ STUDENT: 'STUDENT', CLASS: 'CLASS' });

const CLIENT_ID_MAX_LEN = 64;

// 정수 또는 숫자만 있는 문자열이면 정수로, 아니면 null.
function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}

// 앞뒤 공백을 지우고 안의 연속 공백을 하나로. 문자열이 아니면 빈 문자열.
function clean(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

// 글자 수 (이모지 같은 짝 문자도 한 글자로 센다)
function length(s) {
  return [...s].length;
}

function validateCallRequest(req, ctx, config) {
  const r = req && typeof req === 'object' ? req : {};

  const sender = clean(r.sender);
  if (sender === '' || length(sender) > config.SENDER_MAX_LEN) return { ok: false, error: 'bad_sender' };

  const grade = toInt(r.grade);
  const klass = toInt(r.class);
  if (grade === null || klass === null || !ctx.hasClass(grade, klass)) return { ok: false, error: 'bad_class' };

  if (r.type !== CALL_TYPE.STUDENT && r.type !== CALL_TYPE.CLASS) return { ok: false, error: 'bad_type' };

  let number = null;
  let name = '';
  if (r.type === CALL_TYPE.STUDENT) {
    number = toInt(r.number);
    const student = number === null ? null : ctx.findStudent(grade, klass, number);
    if (!student) return { ok: false, error: 'bad_student' };
    name = student.name;
  }

  const message = clean(r.message);
  const place = clean(r.place);
  if (length(message) > config.MESSAGE_MAX_LEN || length(place) > config.PLACE_MAX_LEN) return { ok: false, error: 'too_long' };

  if (config.RATE_LIMIT_PER_MIN !== null && (ctx.recentCallCount ?? 0) >= config.RATE_LIMIT_PER_MIN) {
    return { ok: false, error: 'rate_limited' };
  }

  const clientId = typeof r.clientId === 'string' ? r.clientId.slice(0, CLIENT_ID_MAX_LEN) : '';
  return { ok: true, value: { sender, grade, class: klass, type: r.type, number, name, message, place, clientId } };
}

return { CALL_TYPE, validateCallRequest };
})();

const schema_ = (() => {
// 시트 스키마와 초기화 계획 (docs/spec-poc1.md 2장, 5-4).
// 시트는 읽지 않는다. 시트의 머리글 행을 인자로 받아 "무엇을 해야 하는지"만 돌려준다.
// 열 이름과 순서는 여기 한 곳에서만 정의한다.

const SHEET_NAMES = Object.freeze({ STUDENTS: '학생', CALLS: '호출' });

const STUDENT_COLUMNS = Object.freeze(['학년', '반', '번호', '이름', '표시여부']);

const CALL_COLUMNS = Object.freeze([
  '순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형',
  '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태',
]);

const COLUMNS_BY_SHEET = Object.freeze({
  [SHEET_NAMES.STUDENTS]: STUDENT_COLUMNS,
  [SHEET_NAMES.CALLS]: CALL_COLUMNS,
});

// 시트 이름과 열 이름으로 열 번호(0부터)를 찾는다. 없으면 오류를 던진다(코드 실수를 빨리 잡기 위해).
function columnIndex(sheetName, columnName) {
  const columns = COLUMNS_BY_SHEET[sheetName];
  if (!columns) throw new Error(`알 수 없는 시트: ${sheetName}`);
  const i = columns.indexOf(columnName);
  if (i < 0) throw new Error(`${sheetName} 시트에 '${columnName}' 열이 없습니다`);
  return i;
}

// 머리글 행 뒤쪽의 빈 칸을 지운다 (시트에서 읽으면 빈 칸이 붙어 오는 경우가 있다).
function trimTrailingEmpty(row) {
  const cells = (row || []).map((c) => (c === null || c === undefined ? '' : String(c).trim()));
  while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return cells;
}

// existing: { '학생': 머리글 행(배열) 또는 null(시트 없음), '호출': ... }
// 돌려주는 값: 시트마다 { sheet, action, columns, textColumns, problems }
//   action
//     'create'   시트가 없다 → 만들고 머리글을 쓴다
//     'header'   시트는 있는데 머리글이 비어 있다 → 머리글을 쓴다
//     'ok'       머리글이 스키마와 같다 → 아무것도 바꾸지 않는다
//     'mismatch' 머리글이 다르다 → 건드리지 않고 무엇이 다른지 알린다 (데이터를 지우지 않는다)
//   textColumns: 텍스트 서식으로 맞출 열 수 (모든 열을 텍스트로 둬서 '1-2'가 날짜로, '01'이 숫자로 바뀌는 것을 막는다. 수식 방지는 이것만으로 되지 않는다. 아래 참고)
//   참고: 사람이 시트에 직접 입력하면 텍스트 서식이어도 '=1+1'이 계산된다(2026-12-11 확인). 스크립트가 쓸 때의 동작은 이슈 #10에서 실험으로 확인한다
function planInit(existing) {
  return Object.values(SHEET_NAMES).map((sheet) => {
    const columns = COLUMNS_BY_SHEET[sheet];
    const base = { sheet, columns, textColumns: columns.length, problems: [] };
    const header = existing ? existing[sheet] : undefined;
    if (header === null || header === undefined) return { ...base, action: 'create' };

    const cells = trimTrailingEmpty(header);
    if (cells.length === 0) return { ...base, action: 'header' };

    const problems = [];
    const len = Math.max(cells.length, columns.length);
    for (let i = 0; i < len; i++) {
      if (cells[i] !== columns[i]) {
        problems.push({ column: i + 1, expected: columns[i] ?? '(없음)', actual: cells[i] ?? '(없음)' });
      }
    }
    return problems.length === 0 ? { ...base, action: 'ok' } : { ...base, action: 'mismatch', problems };
  });
}

// 계획을 사람이 읽을 한국어 문장으로 (메뉴 실행 뒤 안내창에 쓴다)
function describePlan(plan) {
  return plan
    .map((p) => {
      if (p.action === 'create') return `'${p.sheet}' 시트를 만들었습니다.`;
      if (p.action === 'header') return `'${p.sheet}' 시트의 머리글을 채웠습니다.`;
      if (p.action === 'ok') return `'${p.sheet}' 시트는 이미 맞습니다.`;
      const first = p.problems[0];
      return `'${p.sheet}' 시트의 머리글이 다릅니다 (${first.column}번째 열: '${first.expected}'이어야 하는데 '${first.actual}'). 건드리지 않았습니다.`;
    })
    .join('\n');
}

return { SHEET_NAMES, STUDENT_COLUMNS, CALL_COLUMNS, columnIndex, planInit, describePlan };
})();

const cell_ = (() => {
// 시트에 쓰는 글을 준비한다 (docs/spec-poc1.md 2장 "쓰기 규칙", 근거: docs/spike-sheet-text-write.md).
// 사용자가 넣은 글(보낸사람, 메시지, 장소, 이름)은 맨 앞에 작은따옴표를 붙여 setValues로 쓴다.
// 시트가 그 작은따옴표를 "글자로 취급" 표시로 쓰고 저장값에는 남기지 않아서, `=`로 시작하는 글도 수식이 되지 않는다.
// 빈 글은 붙이지 않는다.

function toCellText(text) {
  const s = typeof text === 'string' ? text : '';
  return s === '' ? '' : "'" + s;
}

return { toCellText };
})();

const state_ = (() => {
// 호출 상태 전이 규칙 (docs/spec-poc1.md 4장).
// 순수 함수만 둔다. 시계는 `now`(ISO 8601 문자열)로 받는다.
//
// 전이표 (행: 현재 상태, 열: 입력)
//                      수신 보고         표시 시도 보고        만료 시각 경과
//  ACCEPTED            → BOARD_RECEIVED  → DISPLAY_ATTEMPTED   → EXPIRED
//  BOARD_RECEIVED      변화 없음         → DISPLAY_ATTEMPTED   → EXPIRED
//  DISPLAY_ATTEMPTED   변화 없음         변화 없음             변화 없음 (만료로 바꾸지 않는다)
//  EXPIRED             거부(expired)     거부(expired)         변화 없음

const STATUS = Object.freeze({
  ACCEPTED: 'ACCEPTED', // 접수
  BOARD_RECEIVED: 'BOARD_RECEIVED', // 보드 수신
  DISPLAY_ATTEMPTED: 'DISPLAY_ATTEMPTED', // 표시 시도 (학생이 봤다는 뜻이 아니다)
  EXPIRED: 'EXPIRED', // 표시 시도 전에 만료
});

const STAGE = Object.freeze({
  RECEIVED: 'RECEIVED',
  DISPLAYED: 'DISPLAYED',
});

const DISPLAY_STATES = Object.freeze(['ANDROID', 'EXTERNAL', 'UNKNOWN']);

const toMs = (iso) => Date.parse(iso);

// 만료 시각이 지났는지. 정각은 아직 만료가 아니다(지나야 만료).
function isPastExpiry(call, now) {
  return toMs(now) > toMs(call.expiresAt);
}

// 저장된 상태에 시간을 반영한 "지금의 상태". 읽는 쪽이 계산해도 된다(규칙 5).
// 표시 시도는 만료 뒤에도 그대로 둔다(규칙 6).
function resolveStatus(call, now) {
  if (call.status === STATUS.DISPLAY_ATTEMPTED || call.status === STATUS.EXPIRED) return call.status;
  return isPastExpiry(call, now) ? STATUS.EXPIRED : call.status;
}

// 보드의 보고를 호출에 반영한다. 호출을 바꾸지 않고 새 객체를 돌려준다.
// 성공: { ok: true, changed: boolean, call }
// 실패: { ok: false, error: 'expired' | 'bad_stage' | 'bad_display_state' }
function applyReport(call, stage, now, displayState) {
  if (stage !== STAGE.RECEIVED && stage !== STAGE.DISPLAYED) return { ok: false, error: 'bad_stage' };
  if (stage === STAGE.DISPLAYED && !DISPLAY_STATES.includes(displayState)) return { ok: false, error: 'bad_display_state' };

  const current = resolveStatus(call, now);
  if (current === STATUS.EXPIRED) return { ok: false, error: 'expired' };

  if (stage === STAGE.RECEIVED) {
    if (current !== STATUS.ACCEPTED) return { ok: true, changed: false, call };
    return { ok: true, changed: true, call: { ...call, status: STATUS.BOARD_RECEIVED, receivedAt: now } };
  }

  // DISPLAYED
  if (current === STATUS.DISPLAY_ATTEMPTED) return { ok: true, changed: false, call };
  return {
    ok: true,
    changed: true,
    call: {
      ...call,
      status: STATUS.DISPLAY_ATTEMPTED,
      receivedAt: call.receivedAt ? call.receivedAt : now, // 수신 보고가 유실돼도 상태가 맞도록 채운다
      displayedAt: now,
      displayState,
    },
  };
}

return { STATUS, STAGE, DISPLAY_STATES, isPastExpiry, resolveStatus, applyReport };
})();

const callRecord_ = (() => {
// 호출 한 건의 기록을 만들고 시트 한 줄로 바꾼다 (docs/spec-poc1.md 2-2, 5-1). 시트는 읽지 않는다.
const { CALL_COLUMNS } = schema_;
const { toCellText } = cell_;
const { STATUS } = state_;

// 시각 문자열(ISO 8601)에 초를 더한다
function addSeconds(iso, seconds) {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

// 무작위 UUID(Utilities.getUuid())를 호출ID로: 소문자 16진수 32자. 추측할 수 없는 값이어야 한다.
function makeCallId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('호출ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return hex;
}

// validateCallRequest가 통과시킨 값(value)으로 접수 상태의 호출 기록을 만든다
function buildCallRecord({ value, id, seq, now, config }) {
  return {
    seq,
    id,
    createdAt: now,
    expiresAt: addSeconds(now, config.CALL_TTL_SEC),
    sender: value.sender,
    grade: value.grade,
    class: value.class,
    type: value.type,
    number: value.number, // 반 전체 호출이면 null
    name: value.name,
    message: value.message,
    place: value.place,
    status: STATUS.ACCEPTED,
    receivedAt: '',
    displayedAt: '',
    displayState: '',
  };
}

// 기록 → 시트 한 줄 (호출 시트 열 순서). 사용자가 넣은 글은 쓰기 규칙대로 맨 앞에 작은따옴표를 붙인다.
function recordToRow(r) {
  const byColumn = {
    순번: r.seq,
    호출ID: r.id,
    생성시각: r.createdAt,
    만료시각: r.expiresAt,
    보낸사람: toCellText(r.sender),
    학년: r.grade,
    반: r.class,
    유형: r.type,
    번호: r.number === null ? '' : r.number,
    이름: toCellText(r.name),
    메시지: toCellText(r.message),
    장소: toCellText(r.place),
    상태: r.status,
    수신시각: r.receivedAt,
    표시시각: r.displayedAt,
    표시상태: r.displayState,
  };
  return CALL_COLUMNS.map((column) => {
    if (!(column in byColumn)) throw new Error(`호출 시트의 '${column}' 열 값을 만들지 못했습니다`);
    return byColumn[column];
  });
}

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};
const text = (v) => (v === null || v === undefined ? '' : String(v));

// 시트 한 줄 → 기록. 숫자가 글자로 와도 받는다. 시각은 시트가 날짜로 바꿨어도(Date) ISO 글자로 돌려준다.
function rowToRecord(row) {
  const get = (column) => row[CALL_COLUMNS.indexOf(column)];
  const time = (v) => (v instanceof Date ? v.toISOString() : text(v));
  return {
    seq: toInt(get('순번')),
    id: text(get('호출ID')),
    createdAt: time(get('생성시각')),
    expiresAt: time(get('만료시각')),
    sender: text(get('보낸사람')),
    grade: toInt(get('학년')),
    class: toInt(get('반')),
    type: text(get('유형')),
    number: toInt(get('번호')),
    name: text(get('이름')),
    message: text(get('메시지')),
    place: text(get('장소')),
    status: text(get('상태')),
    receivedAt: time(get('수신시각')),
    displayedAt: time(get('표시시각')),
    displayState: text(get('표시상태')),
  };
}

// 최근 windowSeconds 안에 만든 호출 수 (분당 한도 검사용). createdAts: ISO 글자 목록
function countRecentCalls(createdAts, now, windowSeconds) {
  const from = Date.parse(now) - windowSeconds * 1000;
  return createdAts.filter((t) => {
    const ms = Date.parse(t);
    return Number.isFinite(ms) && ms > from && ms <= Date.parse(now);
  }).length;
}

return { addSeconds, makeCallId, buildCallRecord, recordToRow, rowToRecord, countRecentCalls };
})();

const callStatus_ = (() => {
// 교사 화면의 호출 상태 조회(getCallStatuses)의 순수 로직 (docs/spec-poc1.md 5-3a). 시트·캐시는 읽지 않는다.
const { resolveStatus } = state_;

const MAX_STATUS_IDS = 50;

const ID_RE = /^[0-9a-f]{32}$/;

// 인자 검사: 호출ID 배열(소문자 16진수 32자), 최대 MAX_STATUS_IDS개. 같은 ID는 한 번만 남긴다(처음 나온 순서).
// 오류: bad_request(배열이 아님·형식이 틀린 ID), too_many(50개 초과; 형식 검사보다 먼저 거른다)
function validateStatusIds(ids) {
  if (!Array.isArray(ids)) return { ok: false, error: 'bad_request' };
  if (ids.length > MAX_STATUS_IDS) return { ok: false, error: 'too_many' };
  for (const id of ids) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, error: 'bad_request' };
  }
  return { ok: true, ids: [...new Set(ids)] };
}

// 학년-반 키: boardPoll이 캐시에 쓰는 BOARD_SEEN:{학년}-{반}의 뒷부분과 같다
const classKey = (grade, klass) => `${grade}-${klass}`;

// 요청한 ID에 해당하는 기록만 골라 교사 화면용 필드로 줄인다. 없는 ID는 뺀다. 요청한 순서를 지킨다.
// 저장된 상태가 접수·보드 수신인데 만료 시각이 지났으면 EXPIRED로 계산해 돌려준다(시트는 바꾸지 않는다).
// 반환 boardKeys: 찾은 호출들의 반(학년-반) 목록. 중복 없음.
function selectCallStatuses(records, ids, now) {
  const byId = new Map();
  for (const r of records) if (!byId.has(r.id)) byId.set(r.id, r);
  const calls = [];
  const keys = new Set();
  for (const id of ids) {
    const r = byId.get(id);
    if (r === undefined) continue;
    calls.push({ id: r.id, status: resolveStatus(r, now), receivedAt: r.receivedAt, displayedAt: r.displayedAt, displayState: r.displayState });
    keys.add(classKey(r.grade, r.class));
  }
  return { calls, boardKeys: [...keys] };
}

// 보드 마지막 신호 모음: 키마다 값이 있으면 그 시각, 한 번도 신호가 없으면 null
function buildBoards(boardKeys, lastSeen) {
  const boards = {};
  for (const key of boardKeys) {
    const v = lastSeen[key];
    boards[key] = typeof v === 'string' && v !== '' ? v : null;
  }
  return boards;
}

return { MAX_STATUS_IDS, validateStatusIds, classKey, selectCallStatuses, buildBoards };
})();

const notice_ = (() => {
// 대기 화면 공지 (이슈 #139). 환경에 의존하지 않는 순수 함수: 검증·글자 정리·만료·선택.
// 공지는 학교 서버(Script Properties 한 키)에만 둔다. 운영자 쪽으로 나가지 않는다.
//
// 공지 하나: { id, text, grade, class, expiresAt, createdAt }
//   grade·class: 둘 다 정수면 그 학급, 둘 다 null이면 학교 공통
//   expiresAt: ISO 시각(이 시각이 되면 만료) 또는 null(직접 지울 때까지)

const MAX_NOTICES = 10; // 저장할 수 있는 공지 수 (속성 값 크기 제한을 지키려고)
const MAX_TEXT_LEN = 200;
const MAX_BOARD_NOTICES = 3; // 보드가 받는 공지 수
const MAX_STORED_BYTES = 9000; // Script Properties 값 하나의 크기 제한(9KB) 안
const MAX_UNTIL_DAYS = 366; // 기간을 고를 때 오늘부터 최대 며칠 뒤까지
const MAX_GRADE = 6;
const MAX_CLASS = 99;
const NOTICE_ID_RE = /^n[0-9a-f]{10}$/;
const NOTICE_REV_RE = /^[0-9A-Za-z]{1,32}$/; // 공지 번호의 모양 (보드·앱·서버가 같은 규칙으로 검사한다)

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400000;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 제어문자와 `<` `>`를 없애고 공백을 정리한다. 문자열이 아니면 빈 글.
function cleanNoticeText(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>]/g, ' ').replace(/\s+/g, ' ').trim();
}

const length = (s) => [...s].length;

// 한국 시간의 오늘 날짜 'YYYY-MM-DD'
function kstYmd(ms) {
  return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

// 'YYYY-MM-DD'가 실제 있는 날짜면 그날 한국 시간 0시의 ms, 아니면 null
function ymdToMs(ymd) {
  const m = typeof ymd === 'string' ? YMD_RE.exec(ymd) : null;
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - KST_MS;
  return kstYmd(ms) === ymd ? ms : null;
}

// 기간: null/''/'none' → 없음, 'today' → 오늘까지, 'YYYY-MM-DD' → 그 날짜까지(그날 끝까지 보임).
// 성공: { ok: true, expiresAt: ISO | null }, 실패: { ok: false }
function resolveUntil(until, nowMs) {
  if (until === undefined || until === null || until === '' || until === 'none') return { ok: true, expiresAt: null };
  const today = kstYmd(nowMs);
  const ymd = until === 'today' ? today : until;
  const start = ymdToMs(ymd);
  if (start === null) return { ok: false };
  const todayStart = ymdToMs(today);
  if (start < todayStart || (start - todayStart) / DAY_MS > MAX_UNTIL_DAYS) return { ok: false };
  return { ok: true, expiresAt: new Date(start + DAY_MS).toISOString() };
}

const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : null);

// 대상: 학년·반이 모두 없으면 학교 공통, 모두 있으면 그 학급, 하나만 있으면 오류
function resolveTarget(grade, klass) {
  const none = (v) => v === undefined || v === null || v === '';
  if (none(grade) && none(klass)) return { ok: true, grade: null, class: null };
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || c === null || g < 1 || g > MAX_GRADE || c < 1 || c > MAX_CLASS) return { ok: false };
  return { ok: true, grade: g, class: c };
}

// 새 공지 요청 검증. req: { text, grade?, class?, until? }
// 성공: { ok: true, value: { text, grade, class, expiresAt } }
// 실패: { ok: false, error: 'bad_text' | 'too_long' | 'bad_target' | 'bad_until' }
function validateNewNotice(req, nowMs) {
  const r = req && typeof req === 'object' ? req : {};
  const text = cleanNoticeText(r.text);
  if (text === '') return { ok: false, error: 'bad_text' };
  if (length(text) > MAX_TEXT_LEN) return { ok: false, error: 'too_long' };
  const target = resolveTarget(r.grade, r.class);
  if (!target.ok) return { ok: false, error: 'bad_target' };
  const until = resolveUntil(r.until, nowMs);
  if (!until.ok) return { ok: false, error: 'bad_until' };
  return { ok: true, value: { text, grade: target.grade, class: target.class, expiresAt: until.expiresAt } };
}

// Utilities.getUuid() 값에서 짧은 불투명 id를 만든다 ('n' + 16진수 10자)
function makeNoticeId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('공지 ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return 'n' + hex.slice(-10); // 마지막 12자리는 무작위 UUID에서도 전부 무작위다
}

function isExpired(notice, nowMs) {
  return notice.expiresAt !== null && Date.parse(notice.expiresAt) <= nowMs;
}

// 저장된 글자(JSON)를 공지 목록으로. 깨진 것·모양이 틀린 것은 버리고 최대 MAX_NOTICES개만 남긴다. 어떤 입력이든 던지지 않는다.
function parseStored(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out = [];
  const seen = new Set();
  for (const n of data) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !NOTICE_ID_RE.test(n.id) || seen.has(n.id)) continue;
    const text = cleanNoticeText(n.text);
    if (text === '' || length(text) > MAX_TEXT_LEN) continue;
    const target = resolveTarget(n.grade, n.class);
    if (!target.ok) continue;
    const createdMs = typeof n.createdAt === 'string' ? Date.parse(n.createdAt) : NaN;
    if (Number.isNaN(createdMs)) continue;
    let expiresAt = null;
    if (n.expiresAt !== null && n.expiresAt !== undefined) {
      if (typeof n.expiresAt !== 'string' || Number.isNaN(Date.parse(n.expiresAt))) continue;
      expiresAt = new Date(Date.parse(n.expiresAt)).toISOString();
    }
    seen.add(n.id);
    out.push({ id: n.id, text, grade: target.grade, class: target.class, expiresAt, createdAt: new Date(createdMs).toISOString() });
    if (out.length >= MAX_NOTICES) break;
  }
  return out;
}

function utf8Bytes(s) {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 저장할 글자. 크기 제한을 넘으면 null (호출한 쪽이 'too_big'으로 알린다)
function serialize(list) {
  const text = JSON.stringify(list);
  return utf8Bytes(text) <= MAX_STORED_BYTES ? text : null;
}

// 만료되지 않은 공지만, 만든 시각이 늦은 것(최신)이 앞
function activeNotices(list, nowMs) {
  return list.filter((n) => !isExpired(n, nowMs)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? -1 : 1));
}

// 공지를 더한다. 만료된 것은 먼저 정리한다. 성공: { ok: true, list, added } / 실패: { ok: false, error: 'full' }
function addNotice(list, value, id, nowMs) {
  const active = activeNotices(list, nowMs);
  if (active.length >= MAX_NOTICES) return { ok: false, error: 'full' };
  const added = { id, text: value.text, grade: value.grade, class: value.class, expiresAt: value.expiresAt, createdAt: new Date(nowMs).toISOString() };
  return { ok: true, list: [...active, added], added };
}

// 공지를 지운다. 없으면 'not_found'. 만료된 것은 함께 정리한다.
function removeNotice(list, id, nowMs) {
  if (typeof id !== 'string' || !NOTICE_ID_RE.test(id)) return { ok: false, error: 'bad_id' };
  const active = activeNotices(list, nowMs);
  if (!active.some((n) => n.id === id)) return { ok: false, error: 'not_found' };
  return { ok: true, list: active.filter((n) => n.id !== id) };
}

// 올린 날짜 표시 'M/D'(한국 시간). 날짜를 못 읽으면 ''.
function postedLabel(createdAt) {
  const ms = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (Number.isNaN(ms)) return '';
  const [, m, d] = kstYmd(ms).split('-');
  return `${Number(m)}/${Number(d)}`;
}

// 보드가 받는 것: 이 학급 공지(먼저) + 학교 공통, 만료 제외, 각각 최신 순, 최대 MAX_BOARD_NOTICES. 글자와 올린 날짜('M/D')만 준다.
// grade·klass가 정수 범위 밖이면 학교 공통만.
function selectForBoard(list, nowMs, grade, klass) {
  const target = resolveTarget(grade, klass);
  const active = activeNotices(list, nowMs);
  const mine = target.ok && target.grade !== null ? active.filter((n) => n.grade === target.grade && n.class === target.class) : [];
  const school = active.filter((n) => n.grade === null);
  return [...mine, ...school].slice(0, MAX_BOARD_NOTICES).map((n) => ({ text: n.text, date: postedLabel(n.createdAt) }));
}

// 교사용 웹 목록: 화면이 쓰는 필드만, 새 것이 앞
function listForTeacher(list, nowMs) {
  return activeNotices(list, nowMs).map((n) => ({ id: n.id, text: n.text, grade: n.grade, class: n.class, expiresAt: n.expiresAt, createdAt: n.createdAt }));
}

// 구글 서버를 거치면 null 값이 빠져 undefined로 올 수 있어 null과 같게 본다
const targetLabel = (n) => (n.grade === null || n.grade === undefined ? '학교 공통' : `${n.grade}학년 ${n.class}반`);

function untilLabel(n) {
  const end = typeof n.expiresAt === 'string' ? Date.parse(n.expiresAt) : NaN;
  if (Number.isNaN(end)) return '직접 지울 때까지';
  return `${kstYmd(end - 1)}까지`; // 만료 시각은 그날 끝이라 1ms 앞이 마지막 날
}

const NOTICE_ERROR_TEXT = Object.freeze({
  bad_text: '공지 내용을 입력하세요.',
  too_long: `공지는 ${MAX_TEXT_LEN}자까지 쓸 수 있습니다.`,
  bad_target: '대상을 다시 고르세요.',
  bad_until: '기간(날짜)을 다시 고르세요. 오늘부터 1년 안의 날짜만 됩니다.',
  full: `공지는 ${MAX_NOTICES}개까지 둘 수 있습니다. 끝난 공지를 지운 뒤 다시 시도하세요.`,
  too_big: '공지가 너무 길어 저장하지 못했습니다. 다른 공지를 지우거나 줄여 주세요.',
  not_found: '이미 지워진 공지입니다. 목록을 새로 불러옵니다.',
  bad_id: '공지를 찾을 수 없습니다.',
  bad_action: '요청을 이해하지 못했습니다.',
  busy: '다른 요청을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
  server_error: '서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.',
});

function describeNoticeError(error) {
  return Object.prototype.hasOwnProperty.call(NOTICE_ERROR_TEXT, error) ? NOTICE_ERROR_TEXT[error] : NOTICE_ERROR_TEXT.server_error;
}

// ---- 공지 번호 (이슈 #139): 공지가 바뀔 때마다 달라지는 짧은 글자. 내용이 아니다 (공지 글자는 번호에 들어가지 않는다) ----

function validNoticeRev(v) {
  return typeof v === 'string' && NOTICE_REV_RE.test(v);
}

// 다음 번호: 지금 시각(ms)의 36진수. 앞 번호와 같거나 앞서면 앞 번호보다 1 큰 값이라 언제나 달라진다.
// 앞 번호가 이 방식이 아니면(없음·깨짐) 시각만 쓴다. 어떤 입력이든 던지지 않는다.
function nextNoticeRev(prev, nowMs) {
  const prevNum = validNoticeRev(prev) && /^[0-9a-z]{1,10}$/.test(prev) ? parseInt(prev, 36) : 0;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs) : 0;
  return Math.max(now, prevNum + 1).toString(36);
}

// 폴링 응답의 공지 번호를 받았을 때 보드가 할 일. prev: 지금까지 받은 번호(없으면 null), value: 이번 응답의 값.
// 이상한 값(없음·모양 틀림)은 무시한다. 처음 받은 값과 달라진 값은 공지를 한 번 새로 받는다.
// 돌려줌: { rev: 기억할 번호, refresh: 공지를 새로 받아야 하나 }
function noticeRevAction(prev, value) {
  if (!validNoticeRev(value) || value === prev) return { rev: prev === undefined ? null : prev, refresh: false };
  return { rev: value, refresh: true };
}

return { MAX_NOTICES, MAX_TEXT_LEN, MAX_BOARD_NOTICES, MAX_STORED_BYTES, MAX_UNTIL_DAYS, MAX_GRADE, MAX_CLASS, NOTICE_ID_RE, NOTICE_REV_RE, cleanNoticeText, kstYmd, resolveUntil, resolveTarget, validateNewNotice, makeNoticeId, isExpired, parseStored, utf8Bytes, serialize, activeNotices, addNotice, removeNotice, postedLabel, selectForBoard, listForTeacher, targetLabel, untilLabel, NOTICE_ERROR_TEXT, describeNoticeError, validNoticeRev, nextNoticeRev, noticeRevAction };
})();

const classLink_ = (() => {
// 수업 링크 (2026-12-24 결정, docs/design-class-link.md). 환경에 의존하지 않는 순수 함수: 주소 검사, 보일 주소, 끝 시각, 저장 글자, 보드·교사 응답 모양.
// 교사가 교사용 웹에 한 학급의 링크를 넣어 두면, 그 학급 칠판의 대기 화면에 `공유 링크 보기` 단추가 생기고 누르면 큰 QR과 주소가 켜지고 꺼진다.
// 링크는 학교 서버(Script Properties 학급마다 키 하나)에만 둔다. 운영자 쪽이나 바깥 서비스(단축 주소·QR 그림 등)로 보내지 않고, 서버가 열어 보지도 않는다.
//
// 링크 하나(저장 모양): { id, url, title, createdAt, until, untilText }
//   url: normalizeLink를 통과한 http(s) 주소, title: 선택 제목(빈 글 가능), until: 끝 시각(ISO), untilText: 끝 시각 문구(서버가 만든 글자)
const { resolveTarget, cleanNoticeText } = notice_;
const { parseBells, currentPeriod } = boardView_;

const LINK_MAX_LEN = 500;   // 정리한 주소의 최대 길이
const LINK_LONG_LEN = 150;  // 이보다 길면 교실 뒤에서 QR이 안 읽힐 수 있다는 안내(막지 않음)
const TITLE_MAX_LEN = 30;
const DISPLAY_MAX_LEN = 32; // 칠판에 그대로 보일 주소의 최대 길이 (넘으면 줄여 보이고 "QR로 들어오세요")
const NO_BELL_MIN = 50;     // 종 시간이 없거나 수업이 다 끝난 뒤: 넣은 때부터 50분
const LAST_EXTRA_MIN = 10;  // 그날 마지막 교시: 교시 끝 + 10분
const KEY_PREFIX = 'CLASS_LINK_';
const LINK_ID_RE = /^l[0-9a-f]{10}$/;

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400000;
const MIN_MS = 60000;
const DAY_LAST_MIN = 23 * 60 + 59;
const length = (s) => [...s].length;
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// ---------- 주소 검사 ----------

const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

// 주소를 검사하고 정리한다. 교사용 웹(입력하는 동안)과 서버(저장할 때)가 같은 함수를 쓴다. 서버 결과만 믿는다.
// 성공: { ok: true, url, long }  long: 길어서 교실 뒤에서 QR이 안 읽힐 수 있다(막지 않음)
// 실패: { ok: false, error: 'bad_link' | 'bad_scheme' | 'too_long' }
function normalizeLink(text) {
  if (typeof text !== 'string') return { ok: false, error: 'bad_link' };
  let s = text.trim();
  if (s === '' || /[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s)) return { ok: false, error: 'bad_link' }; // 여러 줄·공백이 섞인 붙여 넣기
  if (s.startsWith('//')) s = 'https:' + s;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(s);
  if (scheme && !scheme[1].includes('.')) {
    // 점이 없는 스킴: http(s)만 받는다 (javascript:, data:, file:, intent:, mailto: 등은 거부)
    if (!/^https?$/i.test(scheme[1])) return { ok: false, error: 'bad_scheme' };
    if (!s.slice(scheme[0].length).startsWith('//')) return { ok: false, error: 'bad_link' };
  } else {
    s = 'https://' + s; // 스킴 없음 (example.org/abc, example.org:8080/abc)
  }
  const m = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(s);
  if (!m) return { ok: false, error: 'bad_link' };
  const authority = m[2];
  if (authority.includes('@')) return { ok: false, error: 'bad_link' }; // 사용자 정보(비밀번호가 드러남, 피싱 모양)
  const hp = /^([^:]+)(?::(\d{1,5}))?$/.exec(authority);
  if (!hp) return { ok: false, error: 'bad_link' };
  const host = hp[1].toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL_RE.test(l))) return { ok: false, error: 'bad_link' }; // 점 없는 호스트, 한글 도메인, 허용되지 않는 글자
  if (hp[2] !== undefined && (Number(hp[2]) < 1 || Number(hp[2]) > 65535)) return { ok: false, error: 'bad_link' };
  let rest;
  try {
    // 경로·쿼리의 한글 등은 퍼센트 인코딩한다 (Apps Script에 URL 객체가 없을 수 있어 직접)
    rest = m[3].replace(/[^\x21-\x7e]|["<>\\^`{|}]/gu, (c) => encodeURIComponent(c));
  } catch (e) {
    return { ok: false, error: 'bad_link' }; // 짝 없는 대리 문자
  }
  const url = m[1].toLowerCase() + '://' + host + (hp[2] !== undefined ? ':' + hp[2] : '') + rest;
  if (url.length > LINK_MAX_LEN) return { ok: false, error: 'too_long' };
  return { ok: true, url, long: url.length > LINK_LONG_LEN };
}

// 칠판에 크게 보일 주소. 스킴·맨 앞 www.·끝 /·쿼리·조각을 뺀다. 대소문자는 그대로 둔다(짧은 링크의 코드는 대소문자를 가린다).
// 32자 이하면 그대로(typeable: 학생이 칠 수 있다), 넘으면 `호스트/…/끝 조각`으로 줄인다(typeable: false, 칠 수 없으니 "QR로 들어오세요").
// 돌려주는 값: { text, typeable }
function displayAddress(url) {
  if (typeof url !== 'string') return { text: '', typeable: false };
  let s = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  s = s.split(/[?#]/)[0];
  while (s.endsWith('/')) s = s.slice(0, -1);
  let text = s;
  try { text = decodeURI(s); } catch (e) { text = s; } // 퍼센트 인코딩한 한글은 읽기 쉽게 되돌린다 (QR에는 원래 주소)
  if (length(text) <= DISPLAY_MAX_LEN) return { text, typeable: true };
  const parts = text.split('/');
  const host = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  const cut = (t, n) => (length(t) <= n ? t : [...t].slice(0, n - 1).join('') + '…');
  if (last === '' || length(host) >= DISPLAY_MAX_LEN - 4) return { text: cut(host, DISPLAY_MAX_LEN) + (parts.length > 1 ? '/…' : ''), typeable: false };
  return { text: host + '/…/' + cut(last, Math.max(6, DISPLAY_MAX_LEN - length(host) - 3)), typeable: false };
}

// 제목: 공지와 같은 정리(제어문자·꺾쇠를 공백으로, 공백 하나로)
const cleanTitle = (v) => cleanNoticeText(v);

// 새 링크 요청 검사. req: { grade, class, url, title? }
// 성공: { ok: true, value: { grade, class, url, title, long } }
// 실패: { ok: false, error: 'bad_target' | 'bad_link' | 'bad_scheme' | 'too_long' }
function validateLinkRequest(req) {
  const r = req && typeof req === 'object' ? req : {};
  const target = resolveTarget(r.grade, r.class);
  if (!target.ok || target.grade === null) return { ok: false, error: 'bad_target' }; // 학교 공통은 받지 않는다
  const link = normalizeLink(r.url);
  if (!link.ok) return { ok: false, error: link.error };
  const title = cleanTitle(r.title);
  if (length(title) > TITLE_MAX_LEN) return { ok: false, error: 'too_long' };
  return { ok: true, value: { grade: target.grade, class: target.class, url: link.url, title, long: link.long } };
}

// 지우기 요청의 학급. 성공: { ok: true, grade, class } / 실패: { ok: false, error: 'bad_target' }
function linkTarget(req) {
  const r = req && typeof req === 'object' ? req : {};
  const target = resolveTarget(r.grade, r.class);
  return target.ok && target.grade !== null ? { ok: true, grade: target.grade, class: target.class } : { ok: false, error: 'bad_target' };
}

// ---------- 끝 시각 ----------

// 링크를 넣은 순간(nowMs)부터 "그 교시"가 끝난 뒤 쉬는 시간까지. bells: boardInfo의 bells 모양({ periods, lunch? }, 'HH:MM') 또는 null.
// - 그 교시: 수업 중이면 그 교시, 쉬는 시간·점심·1교시 전이면 다음 교시.
// - 끝: 그 다음 교시가 시작하는 시각(점심 앞 교시면 점심이 끝날 때). 그날 마지막 교시면 교시 끝 + 10분.
// - 종 시간이 없거나(깨짐 포함) 수업이 다 끝난 뒤: 넣은 때부터 50분.
// - 어떤 경우에도 그날(한국 시간) 23:59를 넘지 않는다. 주말·공휴일에도 종 시간이 있으면 같은 규칙이다(서버는 그날 수업이 있는지 모른다).
// 돌려주는 값: { untilMs, untilText }  untilText 예: '2교시 뒤 쉬는 시간 끝(10:50)까지', '점심시간 끝(13:00)까지', '6교시 끝나고 10분 뒤(15:40)까지', '11:20까지'
function linkWindow(bells, nowMs) {
  const kst = nowMs + KST_MS;
  const dayStart = Math.floor(kst / DAY_MS) * DAY_MS - KST_MS; // 그날 한국 시간 0시(ms)
  const nowMin = (kst - Math.floor(kst / DAY_MS) * DAY_MS) / MIN_MS;
  const capMs = dayStart + DAY_LAST_MIN * MIN_MS;
  const b = parseBells(bells);
  const st = b ? currentPeriod(bells, nowMin) : null;
  let target = null;
  if (st && st.k === 'class') target = st.i;
  else if (st && (st.k === 'break' || st.k === 'before' || (st.k === 'lunch' && st.next !== null))) target = st.next;
  let endMin = null;
  let text = '';
  if (target !== null) {
    const ps = b.periods;
    if (target >= ps.length - 1) {
      endMin = ps[target].end + LAST_EXTRA_MIN;
      text = `${target + 1}교시 끝나고 ${LAST_EXTRA_MIN}분 뒤(${hm(endMin % 1440)})까지`;
    } else {
      endMin = ps[target + 1].start;
      const lunchHere = b.lunch && b.lunch.start >= ps[target].end && b.lunch.end <= ps[target + 1].start;
      text = lunchHere ? `점심시간 끝(${hm(endMin)})까지` : `${target + 1}교시 뒤 쉬는 시간 끝(${hm(endMin)})까지`;
    }
  }
  let untilMs = endMin === null ? nowMs + NO_BELL_MIN * MIN_MS : dayStart + endMin * MIN_MS;
  if (endMin === null || untilMs > capMs) {
    untilMs = Math.min(untilMs, capMs);
    text = '';
  }
  if (untilMs <= nowMs) untilMs = nowMs + MIN_MS; // 23:59 바로 앞에 넣었을 때도 잠깐은 보이게
  if (text === '') {
    text = `${hm(Math.floor((untilMs - dayStart) / MIN_MS) % 1440)}까지`;
  }
  return { untilMs, untilText: text };
}

// ---------- 저장 ----------

function linkKey(grade, klass) {
  return `${KEY_PREFIX}${grade}_${klass}`;
}

// 저장 키 이름 → { grade, class } 또는 null (이 기능의 키가 아니면 null)
function parseLinkKey(key) {
  const m = typeof key === 'string' ? /^CLASS_LINK_(\d{1,3})_(\d{1,3})$/.exec(key) : null;
  if (!m) return null;
  const t = resolveTarget(Number(m[1]), Number(m[2]));
  return t.ok && t.grade !== null ? { grade: t.grade, class: t.class } : null;
}

// Utilities.getUuid() 값에서 짧은 불투명 id ('l' + 16진수 10자)
function makeLinkId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('링크 ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return 'l' + hex.slice(-10);
}

// 저장할 링크 하나를 만든다. value: validateLinkRequest의 value, window: linkWindow의 결과
function makeStoredLink(value, id, nowMs, window) {
  return { id, url: value.url, title: value.title, createdAt: new Date(nowMs).toISOString(), until: new Date(window.untilMs).toISOString(), untilText: window.untilText };
}

function serializeLink(link) {
  return JSON.stringify({ id: link.id, url: link.url, title: link.title, createdAt: link.createdAt, until: link.until, untilText: link.untilText });
}

// 저장 글자 → 링크 또는 null (없음·깨짐·모양이 틀림). 어떤 입력이든 던지지 않는다.
function parseStoredLink(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > 4000) return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.id !== 'string' || !LINK_ID_RE.test(o.id)) return null;
  const link = normalizeLink(o.url);
  if (!link.ok || link.url !== o.url) return null;
  const title = cleanTitle(o.title);
  if (length(title) > TITLE_MAX_LEN) return null;
  const created = typeof o.createdAt === 'string' ? Date.parse(o.createdAt) : NaN;
  const until = typeof o.until === 'string' ? Date.parse(o.until) : NaN;
  if (Number.isNaN(created) || Number.isNaN(until)) return null;
  const untilText = typeof o.untilText === 'string' ? cleanNoticeText(o.untilText).slice(0, 60) : '';
  return { id: o.id, url: link.url, title, createdAt: new Date(created).toISOString(), until: new Date(until).toISOString(), untilText };
}

function isActiveLink(link, nowMs) {
  return !!link && Date.parse(link.until) > nowMs;
}

// 보드가 받는 모양 (boardInfo의 classLink). 끝났으면 null. 절대 시각 대신 남은 초를 준다(칠판 시계가 틀려도 끝이 어긋나지 않게).
function boardLink(link, nowMs) {
  if (!isActiveLink(link, nowMs)) return null;
  const d = displayAddress(link.url);
  return { id: link.id, url: link.url, display: d.text, typeable: d.typeable, title: link.title, untilText: link.untilText, remainSec: Math.ceil((Date.parse(link.until) - nowMs) / 1000) };
}

// 교사용 웹 목록의 한 항목
function teacherLink(grade, klass, link) {
  const d = displayAddress(link.url);
  return { grade, class: klass, id: link.id, url: link.url, display: d.text, title: link.title, until: link.until, untilText: link.untilText, long: link.url.length > LINK_LONG_LEN };
}

// 교사용 웹 목록: [{ grade, class, link }] 중 끝나지 않은 것만, 학년·반 순
function listForTeacher(entries, nowMs) {
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => e && isActiveLink(e.link, nowMs))
    .sort((a, b) => a.grade - b.grade || a.class - b.class)
    .map((e) => teacherLink(e.grade, e.class, e.link));
}

// ---------- 칠판 화면 ----------

// 보드가 받은 classLink(boardInfo 응답)를 검사해 화면이 쓸 모양으로. 이상하면 null. receivedAt: 받은 순간의 기기 시계(ms)
function readBoardLink(v, receivedAt) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !LINK_ID_RE.test(v.id)) return null;
  if (typeof v.url !== 'string' || !/^https?:\/\//.test(v.url) || v.url.length > LINK_MAX_LEN) return null;
  if (typeof v.remainSec !== 'number' || !Number.isFinite(v.remainSec) || v.remainSec <= 0) return null;
  const str = (x) => (typeof x === 'string' ? x : '');
  return { id: v.id, url: v.url, display: str(v.display), typeable: v.typeable === true, title: str(v.title), untilText: str(v.untilText), endsAt: receivedAt + Math.min(v.remainSec, 86400) * 1000 };
}

// 칠판의 링크 상태. state: { link: readBoardLink 결과 | null, open: 카드를 켰나 }
// 새로 받은 값(incoming, readBoardLink 결과 또는 null)을 반영한다. 링크가 없어지면 카드도 꺼진다. 링크가 바뀌어도 켜 둔 카드는 켠 채로 새 내용을 보인다.
function applyBoardLink(state, incoming) {
  const open = !!(state && state.open);
  if (!incoming) return { link: null, open: false };
  return { link: incoming, open };
}

// 시간이 흐른 것을 반영한다: 끝 시각이 지났으면 링크와 카드를 모두 없앤다
function expireBoardLink(state, nowMs) {
  if (!state || !state.link) return { link: null, open: false };
  if (state.link.endsAt <= nowMs) return { link: null, open: false };
  return state;
}

// 단추를 누를 때: 링크가 있을 때만 켜고 끈다
function toggleBoardLink(state) {
  if (!state || !state.link) return { link: null, open: false };
  return { link: state.link, open: !state.open };
}

// ---------- 문구 ----------

const LINK_TEXT = Object.freeze({
  chip: '공유 링크 보기',
  scanHint: '폰 카메라로 QR을 찍으세요',
  qrOnly: 'QR로 들어오세요',
  close: '닫기',
  teacherHint: '교실 화면에 공개됩니다. 찍은 사람 누구나 열 수 있으니 편집 권한 링크나 개인정보가 든 링크는 넣지 마세요.',
  longWarn: '주소가 길어 교실 뒤에서는 QR이 안 읽힐 수 있습니다. 짧은 주소가 있으면 그것을 쓰세요.',
});

const LINK_ERROR_TEXT = Object.freeze({
  bad_link: '주소를 확인하세요. 브라우저 주소창에서 복사한 주소(영문, https://로 시작)를 붙여 넣으세요.',
  bad_scheme: 'http:// 또는 https://로 시작하는 웹 주소만 넣을 수 있습니다.',
  too_long: `주소는 ${LINK_MAX_LEN}자, 제목은 ${TITLE_MAX_LEN}자까지 쓸 수 있습니다.`,
  bad_target: '학급을 먼저 고르세요.',
  not_found: '이미 지워졌거나 끝난 링크입니다. 목록을 새로 불러옵니다.',
  bad_action: '요청을 이해하지 못했습니다.',
  busy: '다른 요청을 처리 중입니다. 잠시 뒤 다시 시도하세요.',
  server_error: '서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.',
});

function describeLinkError(error) {
  return Object.prototype.hasOwnProperty.call(LINK_ERROR_TEXT, error) ? LINK_ERROR_TEXT[error] : LINK_ERROR_TEXT.server_error;
}

return { LINK_MAX_LEN, LINK_LONG_LEN, TITLE_MAX_LEN, DISPLAY_MAX_LEN, NO_BELL_MIN, LAST_EXTRA_MIN, KEY_PREFIX, LINK_ID_RE, normalizeLink, displayAddress, cleanTitle, validateLinkRequest, linkTarget, linkWindow, linkKey, parseLinkKey, makeLinkId, makeStoredLink, serializeLink, parseStoredLink, isActiveLink, boardLink, teacherLink, listForTeacher, readBoardLink, applyBoardLink, expireBoardLink, toggleBoardLink, LINK_TEXT, LINK_ERROR_TEXT, describeLinkError };
})();

const rosterIndex_ = (() => {
// 학생 시트에서 읽은 행으로 학급·학생을 찾는다. 시트는 읽지 않는다(행을 인자로 받는다).
// 행: [학년, 반, 번호, 이름, 표시여부]. 시트가 숫자를 글자로 돌려주기도 하므로 둘 다 받는다.

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

// 표시여부: 비우면 Y. N이면 숨김
const isVisible = (v) => String(v ?? '').trim().toUpperCase() !== 'N';

// 행 하나를 읽는다. 학년·반·번호가 정수가 아니거나 이름이 비면 null (건너뛰는 행)
function parseRosterRow(row) {
  const grade = toInt(row[0]);
  const klass = toInt(row[1]);
  const number = toInt(row[2]);
  const name = typeof row[3] === 'string' ? row[3].trim() : '';
  if (grade === null || klass === null || number === null || name === '') return null;
  return { grade, class: klass, number, name, visible: isVisible(row[4]) };
}

function buildRosterIndex(rows) {
  const classes = new Set(); // '학년-반'
  const students = new Map(); // '학년-반-번호' → { name }
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null) continue; // 비었거나 깨진 행은 건너뛴다
    classes.add(`${r.grade}-${r.class}`);
    const key = `${r.grade}-${r.class}-${r.number}`;
    if (r.visible && !students.has(key)) students.set(key, { name: r.name }); // 번호가 겹치면 먼저 나온 행
  }
  return {
    hasClass: (grade, klass) => classes.has(`${grade}-${klass}`),
    findStudent: (grade, klass, number) => students.get(`${grade}-${klass}-${number}`) ?? null,
  };
}

return { parseRosterRow, buildRosterIndex };
})();

const classList_ = (() => {
// 학급 목록과 한 학급의 학생 목록 (docs/spec-poc1.md 5장 listClasses, listStudents).
// 시트는 읽지 않는다. 학생 시트의 행([학년, 반, 번호, 이름, 표시여부])을 인자로 받는다.
// 깨진 행을 건너뛰는 규칙, 번호가 겹칠 때 먼저 나온 행을 쓰는 규칙, 표시여부 규칙은 roster-index.js와 같다.
const { parseRosterRow } = rosterIndex_;

// listStudents의 인자 검사: 학년·반은 1 이상의 정수(글자로 온 숫자도 받는다). 아니면 bad_request.
function validateClassArgs(grade, klass) {
  const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || c === null || c < 1) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c };
}

// 학급 목록: 학년·반 순. count는 화면에 보이는(표시여부 N이 아닌) 학생 수.
// 숨긴 학생만 있는 학급도 목록에 넣는다(보낼 수 있는 학급 판정 hasClass와 같게 하려고).
function buildClassList(rows) {
  const classes = new Map(); // '학년-반' → { grade, class, numbers: Set }
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null) continue;
    const key = `${r.grade}-${r.class}`;
    if (!classes.has(key)) classes.set(key, { grade: r.grade, class: r.class, numbers: new Set() });
    if (r.visible) classes.get(key).numbers.add(r.number);
  }
  return [...classes.values()]
    .sort((a, b) => a.grade - b.grade || a.class - b.class)
    .map((c) => ({ grade: c.grade, class: c.class, count: c.numbers.size }));
}

// 한 학급의 학생 목록: 표시여부 N 제외, 번호 순. 학급이 시트에 없으면 null.
function buildStudentList(rows, grade, klass) {
  let found = false;
  const byNumber = new Map();
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null || r.grade !== grade || r.class !== klass) continue;
    found = true;
    if (r.visible && !byNumber.has(r.number)) byNumber.set(r.number, { number: r.number, name: r.name });
  }
  if (!found) return null;
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

return { validateClassArgs, buildClassList, buildStudentList };
})();

const cleanup_ = (() => {
// 정리 작업의 대상 선정 (docs/spec-poc1.md 2-2, 4-2 규칙 5·6). 시트는 읽지 않는다.
// 호출 시트의 행(열 순서는 schema.js)과 현재 시각을 받아 "어느 행에 무엇을 쓸지"만 돌려준다.
//
// 1. 만료 처리: 저장된 상태가 ACCEPTED/BOARD_RECEIVED이고 만료 시각이 지났으면 EXPIRED로 저장한다.
//    만료 시각 정각은 아직 만료가 아니다. DISPLAY_ATTEMPTED(띄운 사실)와 이미 EXPIRED인 행은 건드리지 않는다.
// 2. 본문 삭제: 생성시각으로부터 BODY_RETENTION_SEC(30일)가 지난 행의 본문(보낸사람, 이름, 메시지, 장소)을 비운다.
//    순번·상태·시각은 남긴다. 본문이 이미 비어 있으면 다시 쓰지 않는다.
//
// 읽을 수 없는 행(순번이 없거나 시각을 읽을 수 없음)은 건드리지 않고 넘어간다. 오류를 던지지 않는다.
const { CALL_COLUMNS } = schema_;
const { rowToRecord } = callRecord_;
const { STATUS, isPastExpiry } = state_;

// 보존 기간(30일)이 지나면 비우는 열
const BODY_COLUMNS = Object.freeze(['보낸사람', '이름', '메시지', '장소']);

const validMs = (iso) => Number.isFinite(Date.parse(iso));

// 정수 목록 → 이어지는 것끼리 묶은 { start, length } 목록. 시트에 쓰는 횟수를 줄이려고 쓴다.
function consecutiveRuns(indices) {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const runs = [];
  for (const i of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.start + last.length === i) last.length += 1;
    else runs.push({ start: i, length: 1 });
  }
  return runs;
}

// 본문 열 중 서로 이웃한 것끼리 묶은 { start(0부터), length }. 예: 보낸사람 / 이름·메시지·장소
function bodyColumnRuns() {
  return consecutiveRuns(BODY_COLUMNS.map((name) => CALL_COLUMNS.indexOf(name)));
}

// rows: 호출 시트 데이터 행(머리글 제외)들. now: ISO 8601 문자열.
// 돌려주는 값: { expire: [행 위치...], clear: [행 위치...] } (rows 안의 0부터 시작하는 위치, 오름차순)
function planCleanup(rows, now, config) {
  const plan = { expire: [], clear: [] };
  if (!Array.isArray(rows) || !validMs(now)) return plan;
  const retentionMs = config.BODY_RETENTION_SEC * 1000;
  rows.forEach((row, i) => {
    if (!Array.isArray(row)) return;
    const r = rowToRecord(row);
    if (r.seq === null) return; // 빈 줄이거나 읽을 수 없는 줄
    const open = r.status === STATUS.ACCEPTED || r.status === STATUS.BOARD_RECEIVED;
    if (open && validMs(r.expiresAt) && isPastExpiry(r, now)) plan.expire.push(i);
    const hasBody = r.sender !== '' || r.name !== '' || r.message !== '' || r.place !== '';
    if (hasBody && validMs(r.createdAt) && Date.parse(now) - Date.parse(r.createdAt) > retentionMs) plan.clear.push(i);
  });
  return plan;
}

return { BODY_COLUMNS, consecutiveRuns, bodyColumnRuns, planCleanup };
})();

const config_ = (() => {
// 설정 상수. 설정 탭은 두지 않고 코드 상수로 둔다(docs/spec-poc1.md 3장).
// 값은 이 한 곳에서만 정한다. 학교별로 다르게 쓰려면 이 파일을 복사본에서 고치지 말고 여기서 바꾼다.

const CONFIG = Object.freeze({
  SCHOOL_NAME: '샘플학교', // 저장소에는 가명 값만 둔다
  AUTO_CLOSE_SEC: 20, // 보드의 호출 화면이 자동으로 닫히는 시간 (최소 MIN_AUTO_CLOSE_SEC)
  MIN_AUTO_CLOSE_SEC: 5,
  CALL_TTL_SEC: 600, // 호출 만료까지 10분
  BODY_RETENTION_SEC: 30 * 24 * 3600, // 호출 본문(보낸사람, 이름, 메시지, 장소)을 남겨 두는 시간: 30일 고정 (2026-12-27 사용자 결정, 정리 작업이 지운다)
  POLL_INTERVAL_SEC: 3,
  NO_RESPONSE_SEC: 20, // 접수 후 보드 수신이 없으면 "응답 없음"으로 보는 시간
  ALERT_REPEAT: 2, // 알림음 뒤 음성 반복 횟수
  RATE_LIMIT_PER_MIN: 30, // 학교 전체 분당 호출 한도(2026-12-24 사용자 결정, 부하 실측 #79 뒤 장난 호출 방지용). null이면 검사하지 않음
  SENDER_MAX_LEN: 20,
  MESSAGE_MAX_LEN: 40,
  PLACE_MAX_LEN: 20,
});

// 설정이 규칙에 맞는지 검사한다. 문제가 없으면 빈 배열, 있으면 사람이 읽을 수 있는 메시지 목록.
function validateConfig(config) {
  const errors = [];
  const positiveInt = (key) => {
    if (!Number.isInteger(config[key]) || config[key] <= 0) errors.push(`${key}는 1 이상의 정수여야 합니다`);
  };
  for (const key of [
    'MIN_AUTO_CLOSE_SEC',
    'CALL_TTL_SEC',
    'BODY_RETENTION_SEC',
    'POLL_INTERVAL_SEC',
    'NO_RESPONSE_SEC',
    'ALERT_REPEAT',
    'SENDER_MAX_LEN',
    'MESSAGE_MAX_LEN',
    'PLACE_MAX_LEN',
  ]) {
    positiveInt(key);
  }
  if (!Number.isInteger(config.AUTO_CLOSE_SEC) || config.AUTO_CLOSE_SEC < config.MIN_AUTO_CLOSE_SEC) {
    errors.push(`AUTO_CLOSE_SEC는 ${config.MIN_AUTO_CLOSE_SEC}초 이상의 정수여야 합니다`);
  }
  if (config.RATE_LIMIT_PER_MIN !== null && (!Number.isInteger(config.RATE_LIMIT_PER_MIN) || config.RATE_LIMIT_PER_MIN <= 0)) {
    errors.push('RATE_LIMIT_PER_MIN은 null(검사 안 함) 또는 1 이상의 정수여야 합니다');
  }
  if (typeof config.SCHOOL_NAME !== 'string' || config.SCHOOL_NAME.trim() === '') errors.push('SCHOOL_NAME이 비어 있습니다');
  return errors;
}

return { CONFIG, validateConfig };
})();

const csvRead_ = (() => {
// csv·텍스트 파일 읽기 (이슈 #17). 환경에 의존하지 않는다(TextDecoder는 브라우저와 Node에 모두 있다).
//
// 글자 인코딩 판별(decodeBytes): BOM이 있으면 그것(UTF-8, UTF-16). 없으면 UTF-8로 엄격하게 읽어 보고(잘못된 바이트가 있으면 실패),
// 실패하면 한국어 윈도 엑셀이 저장하는 CP949로 읽는다. 브라우저의 'euc-kr' 디코더는 CP949(확장 완성형)를 포함한다.
// 칸 나누기(parseDelimited): 탭이 있으면 탭, 없고 쉼표가 있으면 쉼표, 둘 다 없으면 줄마다 한 칸. 큰따옴표로 감싼 칸을 지원한다.

const CSV_LIMITS = Object.freeze({ MAX_ROWS: 5000 });

// 바이트 → { text, encoding, lossy }
function decodeBytes(bytes) {
  const b = bytes;
  const has = (...sig) => sig.every((v, i) => b[i] === v);
  if (has(0xef, 0xbb, 0xbf)) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'utf-8', lossy: false };
  if (has(0xff, 0xfe)) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'utf-16le', lossy: false };
  if (has(0xfe, 0xff)) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'utf-16be', lossy: false };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8', lossy: false };
  } catch (e) {
    const text = new TextDecoder('euc-kr').decode(b);
    return { text, encoding: 'cp949', lossy: text.includes(String.fromCharCode(0xFFFD)) };
  }
}

// 글 → 줄마다 칸 배열. 칸 앞뒤 공백은 그대로 둔다(정리는 명단 파서가 한다).
function parseDelimited(text) {
  const src = (text == null ? '' : String(text)).replace(new RegExp("^" + String.fromCharCode(0xFEFF)), '');
  const probe = src.split(/\r\n|\n|\r/).slice(0, 30).join('\n');
  const delimiter = probe.includes('\t') ? '\t' : probe.includes(',') ? ',' : null;
  const rows = [];
  if (delimiter === null) {
    for (const line of src.split(/\r\n|\n|\r/)) rows.push([line]);
  } else {
    let row = [];
    let cell = '';
    let quoted = false;
    let touched = false; // 이 줄에 글자나 구분자가 있었나
    const endRow = () => {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      touched = false;
    };
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') {
        quoted = true;
        touched = true;
      } else if (ch === delimiter) {
        row.push(cell);
        cell = '';
        touched = true;
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        endRow();
      } else {
        cell += ch;
        touched = true;
      }
      if (rows.length > CSV_LIMITS.MAX_ROWS) break;
    }
    if (touched || cell !== '' || row.length > 0) endRow();
  }
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === '')) rows.pop();
  return rows.slice(0, CSV_LIMITS.MAX_ROWS);
}

return { CSV_LIMITS, decodeBytes, parseDelimited };
})();

const dayBar_ = (() => {
// 대기 화면 맨 위 "오늘 하루" 진행 막대 (2026-12-31 사용자 결정, docs/design-board-pages.md 4장).
// 사용자 원문: "최상단에는 그냥 오늘 시작 시간부터 집에가는시간까지 막대바로 진행률을 표시".
// 시작 = 1교시 시작, 끝 = 오늘 마지막 교시 끝(하교). 칸은 수업·쉬는 시간·점심으로 나누고, 길이는 분에 비례한다.
// 종 시간(boardInfo.bells, 시트 메뉴 `교시 시간 설정`)이 없거나 오늘 수업이 없으면(주말·방학) null: 막대를 숨긴다.
const { parseBells } = boardView_;

const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

// 남은 분 → '5시간 10분' | '40분' | '1시간'
function durationText(min) {
  const m = Math.max(0, Math.ceil(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}분`;
  return r === 0 ? `${h}시간` : `${h}시간 ${r}분`;
}

// 오늘의 칸들: [{ kind: 'class'|'break'|'lunch', start, end }] (분). count: 오늘 수업이 있는 교시 수
function daySegments(bells, count) {
  const b = parseBells(bells);
  if (!b || !Number.isInteger(count) || count < 1) return null;
  const ps = b.periods.slice(0, Math.min(count, b.periods.length));
  const out = [];
  for (let i = 0; i < ps.length; i++) {
    out.push({ kind: 'class', start: ps[i].start, end: ps[i].end });
    if (i === ps.length - 1) break;
    const gs = ps[i].end;
    const ge = ps[i + 1].start;
    if (ge <= gs) continue;
    const l = b.lunch;
    if (l && l.start < ge && l.end > gs) {
      // 점심이 이 쉬는 틈과 겹친다: 앞 쉬는 시간 · 점심 · 뒤 쉬는 시간으로 나눈다(겹치는 만큼만 점심)
      const ls = Math.max(gs, l.start);
      const le = Math.min(ge, l.end);
      if (ls > gs) out.push({ kind: 'break', start: gs, end: ls });
      out.push({ kind: 'lunch', start: ls, end: le });
      if (ge > le) out.push({ kind: 'break', start: le, end: ge });
    } else {
      out.push({ kind: 'break', start: gs, end: ge });
    }
  }
  return out;
}

// 막대 하나의 모양. input: { bells, count (todayPlan의 교시 수), nowMin (하루 중 분, 소수 가능) }
// 돌려줌: null(숨김) 또는 { pct (0~100 정수), startText, endText, phase: 'before'|'day'|'after', label, rem,
//   segments: [{ kind, weight (분), fill (0~1) }] }
function dayBar({ bells, count, nowMin }) {
  const segs = daySegments(bells, count);
  if (!segs || segs.length === 0 || typeof nowMin !== 'number' || !Number.isFinite(nowMin)) return null;
  const start = segs[0].start;
  const end = segs[segs.length - 1].end;
  const total = end - start;
  if (!(total > 0)) return null;
  const t = Math.min(Math.max(nowMin, start), end);
  const pct = Math.floor(((t - start) / total) * 100);
  const segments = segs.map((s) => ({ kind: s.kind, weight: s.end - s.start, fill: Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start))) }));
  let phase = 'day';
  let rem = `하교까지 ${durationText(end - nowMin)}`;
  if (nowMin < start) { phase = 'before'; rem = `시작까지 ${durationText(start - nowMin)}`; }
  else if (nowMin >= end) { phase = 'after'; rem = '오늘 수업 끝 · 하교'; }
  return { pct, startText: hm(start), endText: hm(end), phase, label: `오늘 하루 ${pct}%`, rem, segments };
}

return { durationText, daySegments, dayBar };
})();

const version_ = (() => {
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

const SERVER_VERSION = '0.2.7';
const API_VERSION = 1;
const PAGE_NEEDS_API_VERSION = 1;

// 개발자가 공개한 최신 릴리스를 학교 서버가 확인하는 간격 (정리 작업 트리거가 1시간마다 돌 때 이 간격이 지났을 때만 묻는다)
const RELEASE_CHECK_INTERVAL_SEC = 43200; // 12시간
// 최신 릴리스 파일(release/latest.json)에서 읽는 최대 글자 수. 이보다 크면 모양이 틀린 것으로 본다
const RELEASE_FILE_MAX_CHARS = 2048;

const SERVER_UPDATE_TEXT = '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요';

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

// '1.2.3' → [1, 2, 3]. 모양이 틀리면 null
function parseVersion(s) {
  if (typeof s !== 'string') return null;
  const m = VERSION_RE.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// a < b → -1, 같으면 0, a > b → 1. 둘 중 하나라도 모양이 틀리면 null
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (x === null || y === null) return null;
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

// latest가 current보다 새 릴리스인가. 모양이 틀리면 false(알리지 않는다)
const isNewerRelease = (current, latest) => compareVersions(current, latest) === -1;

// release/latest.json의 글 → 최신 릴리스 번호 또는 null. 모양: { "version": "주.부.수", ... } (다른 칸은 읽지 않는다)
function readLatestRelease(text) {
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
function shouldCheckRelease(lastCheckedMs, nowMs) {
  if (!Number.isFinite(nowMs)) return false;
  if (!Number.isFinite(lastCheckedMs) || lastCheckedMs > nowMs) return true; // 기록이 없거나 시계가 거꾸로 갔으면 다시 묻는다
  return nowMs - lastCheckedMs >= RELEASE_CHECK_INTERVAL_SEC * 1000;
}

// 시트를 열 때 띄울 안내 한 줄. 알릴 것이 없으면 null
function releaseNoticeText(current, latest) {
  if (!isNewerRelease(current, latest)) return null;
  return `칠팔이 새 버전 ${latest}이 나왔습니다. 이 학교 서버는 ${current}입니다. 시트 메뉴 칠팔이 > 서버 업데이트를 누르세요.`;
}

// 서버 응답의 apiVersion → 정수. 없거나 모양이 틀리면 0 (0단계 이전 서버)
function serverApiOf(result) {
  const v = result && typeof result === 'object' ? result.apiVersion : undefined;
  return Number.isInteger(v) && v >= 0 ? v : 0;
}

// 성공 응답을 보고 "학교 서버 업데이트 필요"를 보일지. 실패 응답(ok가 아님)으로는 판단하지 않는다(null = 모름)
function needsServerUpdate(result, need = PAGE_NEEDS_API_VERSION) {
  if (!result || typeof result !== 'object' || result.ok !== true) return null;
  return serverApiOf(result) < need;
}

// 진단에 보일 학교 서버 API 버전을 응답 하나로 고친다. prev: 지금 기억한 값(모르면 null).
// - 실패 응답이면 그대로 둔다.
// - partial(앱 모드의 폴링 사건처럼 서버 응답을 옮겨 담으면서 apiVersion 칸을 빠뜨릴 수 있는 것)이면 apiVersion이 실려 있을 때만 고친다.
//   칸이 없다고 0(옛 서버)으로 적으면, boardInfo로 안 바른 값을 다음 폴링 사건이 0으로 덮어 거짓 "서버 업데이트 필요"가 뜬다.
// - 서버가 준 응답 그대로면 칸이 없을 때 0(0단계 이전 서버)으로 본다.
function nextServerApi(prev, result, partial = false) {
  if (needsServerUpdate(result) === null) return prev;
  if (partial && (result.apiVersion === undefined || result.apiVersion === null)) return prev;
  return serverApiOf(result);
}

return { SERVER_VERSION, API_VERSION, PAGE_NEEDS_API_VERSION, RELEASE_CHECK_INTERVAL_SEC, RELEASE_FILE_MAX_CHARS, SERVER_UPDATE_TEXT, parseVersion, compareVersions, isNewerRelease, readLatestRelease, shouldCheckRelease, releaseNoticeText, serverApiOf, needsServerUpdate, nextServerApi };
})();

const diag_ = (() => {
// 웹 보드 진단(B4)의 기록과 리포트 (docs/spec-poc1.md 7장, docs/decisions.md '보드 진단값').
// 진단값은 서버로 보내지 않고 보드 화면 안에서만 쓴다. 상태는 바꾸지 않고 새 객체를 돌려준다.
//
// 규칙
// - 리포트에는 정해 둔 항목만 넣는다(허용 목록). 연결 코드·토큰·학생 이름·메시지·장소는 기록에도 리포트에도 들어가지 않는다.
//   호출은 ID의 앞 8자만 남긴다. 오류는 영문 소문자 코드(bad_token 등)만 남기고 그 밖의 글은 "unknown"으로 바꾼다.
// - 응답 시간은 최근 20번만 기억한다.
const { formatClockSeconds } = boardUi_;
const { PAGE_NEEDS_API_VERSION, SERVER_UPDATE_TEXT } = version_;

const MAX_SAMPLES = 20;

function createDiag() {
  return { samples: [], okCount: 0, failCount: 0, lastOk: null, lastFail: null, lastCallId: null };
}

const safeError = (e) => (typeof e === 'string' && /^[a-z_]{1,30}$/.test(e) ? e : 'unknown');

// 폴링 한 번의 결과를 기록한다. at: 끝난 시각(ms), ms: 걸린 시간, ok: 성공 여부, error: 실패 코드(네트워크 실패는 'network')
function recordPoll(diag, { ok, at, ms, error }) {
  const duration = Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const samples = duration === null ? diag.samples : [...diag.samples, duration].slice(-MAX_SAMPLES);
  if (ok) return { ...diag, samples, okCount: diag.okCount + 1, lastOk: { at, ms: duration } };
  return { ...diag, samples, failCount: diag.failCount + 1, lastFail: { at, error: safeError(error) } };
}

// 마지막으로 받은 호출. ID의 앞 8자만 남긴다.
function recordCall(diag, id) {
  return typeof id === 'string' && id ? { ...diag, lastCallId: id.slice(0, 8) } : diag;
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}초`;
const clock = (ms) => formatClockSeconds(new Date(ms));

// 응답 시간 통계: { count, avg, max } (기록이 없으면 count 0)
function responseStats(diag) {
  const s = diag.samples;
  if (s.length === 0) return { count: 0, avg: null, max: null };
  return { count: s.length, avg: s.reduce((a, b) => a + b, 0) / s.length, max: Math.max(...s) };
}

// 시간표를 어느 키로 가져왔나 (2026-12-31 결정, core/neis.js TIMETABLE_SOURCES)
const SOURCE_TEXT = { school: '학교 인증키로 가져옴', operator: '개발자 공용 키로 가져옴' };
const sourceSuffix = (t) => (Object.prototype.hasOwnProperty.call(SOURCE_TEXT, t.source) ? ` (${SOURCE_TEXT[t.source]})` : '');

// 시간표 상태 한 줄 (이슈 #93). t: { status, code, source? } 또는 null(아직 받지 못했거나 NEIS 설정이 없다)
function timetableLabel(t) {
  if (!t || typeof t !== 'object') return '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)';
  switch (t.status) {
    case 'ok': return `표시 중${sourceSuffix(t)}`;
    case 'empty': return `내용 없음 (이번 주 데이터 없음)${sourceSuffix(t)}`;
    case 'unsupported': return '학교급 미지원';
    case 'none': return '설정 없음 (학년·반 확인 불가)';
    case 'no_key': return '학교 등록 필요 (시트 메뉴 `처음 설정`의 학교 등록. 인증키는 보통 필요 없음)';
    case 'error': return `오류${typeof t.code === 'string' && /^(INFO|ERROR)-\d{3}$/.test(t.code) ? ` (${t.code})` : ''}`;
    default: return '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)';
  }
}

// env: { now(ms), grade, klass, connected(bool), failures, soundOn, hasSynth, voiceLang(없으면 null), info(infoOutcome 결과, 없으면 확인 전), timetable(선택) } — 이 항목만 읽는다
const PART_TEXT = { ok: '있음', empty: '자료 없음', error: '오류' };
// 급식·학사일정 한 줄 (이슈 #92). state: core/neis.js infoOutcome의 결과 (없으면 아직 확인 전). 토큰·키·학교 정보는 받지도 쓰지도 않는다.
function infoDiagText(state) {
  const kind = state && typeof state === 'object' ? state.kind : null;
  if (kind === 'shown') return '표시 중';
  if (kind === 'not_configured') return '서버에 학교 설정 없음 (시트 메뉴 `처음 설정`의 학교 등록)';
  if (kind === 'server_error') return `서버가 오류 응답 (${safeError(state.code)})`;
  if (kind === 'network') return '요청 실패 (통신)';
  if (kind === 'no_token') return '토큰 없음 (연결 코드를 확인)';
  if (kind === 'empty') return `받았으나 오늘 표시할 내용 없음 (급식 ${PART_TEXT[state.meals] || '?'}, 일정 ${PART_TEXT[state.events] || '?'})`;
  return '아직 확인 전';
}

// 학교 서버 API 버전 한 줄 (docs/design-auto-update.md 6장). api: 성공 응답의 apiVersion(core/version.js serverApiOf), 아직 받지 못했으면 null.
// 서버가 이 화면보다 낮으면 업데이트 안내를 붙인다. 진단 화면에만 보인다(학생 앞 화면에는 띄우지 않는다).
function serverApiLine(api, need = PAGE_NEEDS_API_VERSION) {
  if (!Number.isInteger(api) || api < 0) return '학교 서버 버전: 확인 전';
  if (api < need) return `학교 서버 버전: API ${api} (이 화면은 ${need} 이상 필요). ${SERVER_UPDATE_TEXT}`;
  return `학교 서버 버전: API ${api}`;
}

// 화면 코드 한 줄 (docs/design-auto-update.md 7장 2단계). screen: 껍데기가 둔 window.chilpariScreen { source, reason, version }.
// 이유는 고정 문구로만 바꾼다(받은 글을 그대로 보이지 않는다).
const SCREEN_REASONS = {
  off: '관리자가 자동 업데이트를 끔', no_key: '서명 공개키 없음', no_crypto: '이 기기에서 서명 확인 불가', no_storage: '기기 저장소 막힘',
  config: '설정 오류', timeout: '시간 초과', fetch_manifest: '공개 페이지에 닿지 못함', fetch_bundle: '공개 페이지에 닿지 못함',
  signature: '서명 불일치', older_than_builtin: '공개 페이지가 더 오래됨', crashed_before: '이전에 깨진 화면이라 건너뜀',
};
function screenLine(screen) {
  if (!screen || typeof screen !== 'object') return '화면 코드: 확인 전';
  const version = typeof screen.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(screen.version) ? screen.version : '?';
  if (screen.source === 'remote') return `화면 코드: 공개 페이지 ${version}`;
  if (screen.source === 'builtin') return `화면 코드: 학교 서버 내장본 ${version} (${Object.prototype.hasOwnProperty.call(SCREEN_REASONS, screen.reason) ? SCREEN_REASONS[screen.reason] : '확인 실패'})`;
  return '화면 코드: 확인 전';
}

function buildReport(diag, env) {
  const stats = responseStats(diag);
  const lines = [
    '칠팔이 웹 보드 진단 리포트',
    `시각: ${clock(env.now)}`,
    `반: ${Number.isInteger(env.grade) && Number.isInteger(env.klass) ? `${env.grade}학년 ${env.klass}반` : '설정 없음'}`,
    `연결: ${env.connected ? '연결됨' : '끊김'} (연속 실패 ${Number.isInteger(env.failures) ? env.failures : 0}번)`,
    `마지막 성공: ${diag.lastOk ? `${clock(diag.lastOk.at)}${diag.lastOk.ms === null ? '' : `, 응답 ${seconds(diag.lastOk.ms)}`}` : '없음'}`,
    `마지막 실패: ${diag.lastFail ? `${clock(diag.lastFail.at)}, ${diag.lastFail.error}` : '없음'}`,
    `응답 시간(최근 ${stats.count}번): ${stats.count === 0 ? '기록 없음' : `평균 ${seconds(stats.avg)}, 최대 ${seconds(stats.max)}`}`,
    `폴링 횟수: 성공 ${diag.okCount}번, 실패 ${diag.failCount}번`,
    `마지막 수신 호출ID: ${diag.lastCallId == null ? '없음' : diag.lastCallId}`,
    `소리: ${env.soundOn ? '켜짐' : '꺼짐 ([시작하기]를 누르기 전)'}`,
    `음성 엔진: ${env.hasSynth ? '있음' : '없음'}`,
    `한국어 기기 음성: ${env.voiceLang ? `있음 (${/^[A-Za-z_-]{2,12}$/.test(env.voiceLang) ? env.voiceLang : '?'})` : '없음 (알림음만 낸다)'}`,
    `급식·일정: ${infoDiagText(env.info)}`,
  ];
  if ('timetable' in env) lines.push(`시간표: ${timetableLabel(env.timetable)}`);
  if ('serverApi' in env) lines.push(serverApiLine(env.serverApi));
  if ('screen' in env) lines.push(screenLine(env.screen));
  return lines.join('\n');
}

return { MAX_SAMPLES, createDiag, recordPoll, recordCall, responseStats, timetableLabel, infoDiagText, serverApiLine, screenLine, buildReport };
})();

const examTimetable_ = (() => {
// 시험 시간표 (2026-12-31 사용자 결정, docs/design-board-pages.md 2장). 칠판 대기 화면 왼쪽 쪽에 보인다.
// - 교사용 웹에서 교사 누구나 학년별로 넣는다: 시험 이름(선택), 날짜마다 교시·과목·시작·끝 시각.
// - 저장은 학교 서버 Script Properties 학년별 키 하나(EXAM_<학년>, JSON). 학생 정보는 없다. 공지 함수(saveNotices의 exam·unexam,
//   listNotices의 exams)와 boardInfo의 exam으로 오가서 공개 함수 수는 13개 그대로다.
// - 마지막 날이 지나면 칠판에서 사라지고(쪽이 빠진다) 정리 작업이 키를 지운다.
// 서버(server/Exam.js)와 교사용 웹·칠판 화면이 같은 검사·모양을 쓴다.
const { cleanNoticeText } = notice_;
const { addDaysYmd, daysBetween } = neis_;

const KEY_PREFIX = 'EXAM_';
const MAX_GRADE = 6;
const MAX_DAYS = 10; // 시험 날짜 수 상한
const MAX_ITEMS = 8; // 하루 시험 수 상한
const MAX_PERIOD = 12;
const SUBJECT_MAX = 20;
const TITLE_MAX = 20;
const MAX_AHEAD_DAYS = 366; // 오늘부터 이만큼 뒤 날짜까지 넣을 수 있다
const BOARD_DAYS = 5; // 칠판 한 화면에 보이는 날짜 수
const DEFAULT_MINUTES = 45; // 교사용 웹에서 줄을 더할 때 미리 채우는 시험 길이
const DEFAULT_BREAK = 15; // 와 다음 시험까지의 쉬는 시간
// 시험 화면 2판(2026-12-31 현장 요구, docs/design-board-pages.md 7장): 시험 전체에 붙는 안내
const RULES_MAX = 6; // 지킬 것 줄 수 (예: 예비마킹 금지)
const RULE_MAX = 40; // 한 줄 글자 수
const FOOTER_MAX = 80; // 아래 안내 한 줄 (예: 시험 끝난 뒤 할 일)
// 시험 날 첫 화면(집) 창: 첫 시험 시작 HOME_BEFORE_MIN분 전부터 마지막 시험 끝 HOME_AFTER_MIN분 뒤까지 ([제안])
const HOME_BEFORE_MIN = 120;
const HOME_AFTER_MIN = 30;

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);

// 'YYYYMMDD' 또는 'YYYY-MM-DD'(날짜 입력칸 값) → 'YYYYMMDD'. 달력에 없는 날이면 null
function normalizeYmd(v) {
  const m = typeof v === 'string' ? /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v.trim()) : null;
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return m[1] + m[2] + m[3];
}

// 'H:MM'·'HH:MM' → 분. 아니면 null
function hmToMin(v) {
  const m = typeof v === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
const minToHm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};

function dowOf(ymd) {
  return DOW[new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay()];
}
const mdText = (ymd) => `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;
const dayText = (ymd) => `${mdText(ymd)}(${dowOf(ymd)})`;

// 시험 하나(한 교시)를 검사한다. 성공: { ok, item: { period, subject, start, end } }
function checkItem(it) {
  const r = it && typeof it === 'object' ? it : {};
  const period = toInt(r.period);
  if (period === null || period < 1 || period > MAX_PERIOD) return { ok: false, error: 'bad_exam_item' };
  const subject = cleanNoticeText(r.subject);
  if (subject === '') return { ok: false, error: 'bad_exam_item' };
  if (subject.length > SUBJECT_MAX) return { ok: false, error: 'exam_too_long' };
  const s = hmToMin(r.start);
  const e = hmToMin(r.end);
  if (s === null || e === null || e <= s) return { ok: false, error: 'bad_exam_time' };
  return { ok: true, item: { period, subject, start: minToHm(s), end: minToHm(e) } };
}

// 지킬 것 줄들: 글자 배열(또는 줄바꿈으로 나눈 글 하나). 빈 줄은 버린다. 성공: { ok, rules } 실패: { ok: false, error }
function cleanRules(v) {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/) : v === undefined || v === null ? [] : null;
  if (raw === null) return { ok: false, error: 'bad_exam_rules' };
  const rules = raw.map((x) => cleanNoticeText(typeof x === 'string' ? x : '')).filter((x) => x !== '');
  if (rules.length > RULES_MAX) return { ok: false, error: 'bad_exam_rules' };
  if (rules.some((x) => [...x].length > RULE_MAX)) return { ok: false, error: 'exam_rule_too_long' };
  return { ok: true, rules };
}

// 교사용 웹의 저장 요청을 검사한다. req: { grade, title?, rules?, footer?, days: [{ ymd (또는 date), items: [{ period, subject, start, end }] }] }
// 성공: { ok: true, value: { grade, title, rules, footer, days (날짜순, 시험은 시작 순) } }
// 실패: { ok: false, error: 'bad_target' | 'bad_exam_day' | 'bad_exam_item' | 'bad_exam_time' | 'exam_too_long' | 'exam_past' | 'exam_too_far'
//   | 'bad_exam_rules' | 'exam_rule_too_long' }
function validateExamRequest(req, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  const grade = toInt(r.grade);
  if (grade === null || grade < 1 || grade > MAX_GRADE) return { ok: false, error: 'bad_target' };
  const title = cleanNoticeText(r.title);
  if (title.length > TITLE_MAX) return { ok: false, error: 'exam_too_long' };
  const rc = cleanRules(r.rules);
  if (!rc.ok) return rc;
  const footer = cleanNoticeText(r.footer);
  if ([...footer].length > FOOTER_MAX) return { ok: false, error: 'exam_rule_too_long' };
  if (!Array.isArray(r.days) || r.days.length < 1 || r.days.length > MAX_DAYS) return { ok: false, error: 'bad_exam_day' };
  const days = [];
  const seen = {};
  for (const d of r.days) {
    const ymd = normalizeYmd(d && typeof d === 'object' ? (d.ymd !== undefined ? d.ymd : d.date) : null);
    if (ymd === null || seen[ymd]) return { ok: false, error: 'bad_exam_day' };
    seen[ymd] = true;
    if (!Array.isArray(d.items) || d.items.length < 1 || d.items.length > MAX_ITEMS) return { ok: false, error: 'bad_exam_item' };
    const items = [];
    for (const it of d.items) {
      const c = checkItem(it);
      if (!c.ok) return c;
      items.push(c.item);
    }
    items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.period - b.period));
    days.push({ ymd, items });
  }
  days.sort((a, b) => (a.ymd < b.ymd ? -1 : 1));
  if (isYmd(todayYmd)) {
    if (days[days.length - 1].ymd < todayYmd) return { ok: false, error: 'exam_past' };
    if (days[days.length - 1].ymd > addDaysYmd(todayYmd, MAX_AHEAD_DAYS)) return { ok: false, error: 'exam_too_far' };
  }
  return { ok: true, value: { grade, title, rules: rc.rules, footer, days } };
}

// 지우기 요청: { grade } → { ok, grade } | { ok: false, error: 'bad_target' }
function examTarget(req) {
  const g = toInt(req && typeof req === 'object' ? req.grade : null);
  return g === null || g < 1 || g > MAX_GRADE ? { ok: false, error: 'bad_target' } : { ok: true, grade: g };
}

const examKey = (grade) => `${KEY_PREFIX}${grade}`;
function parseExamKey(key) {
  const m = typeof key === 'string' ? /^EXAM_([1-9]\d?)$/.exec(key) : null;
  if (!m) return null;
  const g = Number(m[1]);
  return g >= 1 && g <= MAX_GRADE ? g : null;
}

// 저장 모양: { v: 1, grade, title, rules, footer, days, savedAt } (rules·footer는 2판에서 더함. 옛 값은 빈 것으로 읽는다)
function makeStoredExam(value, nowMs) {
  return { v: 1, grade: value.grade, title: value.title, rules: value.rules || [], footer: value.footer || '', days: value.days, savedAt: Math.floor(nowMs) };
}
const serializeExam = (exam) => JSON.stringify(exam);

// 저장 글자·칠판이 받은 값을 읽는다(모양을 다시 검사한다). 틀리면 null
// 칠판이 받은 값(boardExam)에는 학교 전체 안내 common이 붙어 있을 수 있다: 모양이 맞으면 남기고, 틀리면 그것만 버린다
function parseStoredExam(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const c = validateExamRequest({ grade: o.grade, title: typeof o.title === 'string' ? o.title : '', rules: Array.isArray(o.rules) ? o.rules : [], footer: typeof o.footer === 'string' ? o.footer : '', days: o.days }, null);
  if (!c.ok) return null;
  const out = { v: 1, grade: c.value.grade, title: c.value.title, rules: c.value.rules, footer: c.value.footer, days: c.value.days, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
  const common = o.common ? parseStoredNote(o.common) : null;
  if (common) out.common = { rules: common.rules, footer: common.footer };
  return out;
}

const lastDay = (exam) => exam.days[exam.days.length - 1].ymd;
const isActiveExam = (exam, todayYmd) => Boolean(exam) && isYmd(todayYmd) && lastDay(exam) >= todayYmd;

// 칠판에 보낼 값: { grade, title, rules, footer, days, common? } (지났으면 null)
// note: 학교 전체 안내(parseStoredNote 값). 주지 않으면 exam에 이미 붙은 common을 그대로 둔다(스냅숏을 다시 읽을 때)
function boardExam(exam, todayYmd, note) {
  if (!isActiveExam(exam, todayYmd)) return null;
  const out = { grade: exam.grade, title: exam.title, rules: exam.rules || [], footer: exam.footer || '', days: exam.days };
  const common = note === undefined ? exam.common : note;
  if (common && ((common.rules && common.rules.length) || common.footer)) out.common = { rules: common.rules || [], footer: common.footer || '' };
  return out;
}

// ---------- 학교 전체 시험 안내 (2027-01-01 사용자 결정, docs/design-board-pages.md 7-2) ----------
// 지킬 것·아래 안내를 학교 전체(모든 학년)로 하나 둔다. 칠판은 학교 전체 것 + 자기 학년 것만 보인다(다른 학년 것은 오지 않는다).
// 저장은 Script Properties 키 하나(EXAM_ALL). 학생 정보 없음. 시험이 있는 학년의 칠판에만 붙어 간다. 정리 작업은 지우지 않는다(다음 시험 때 다시 쓸 수 있게, 교사용 웹에서 지운다).
const NOTE_KEY = 'EXAM_ALL';

// 요청 { rules, footer } 검사. 성공: { ok, value: { rules, footer } } 실패: bad_exam_rules | exam_rule_too_long | note_empty(둘 다 비었음)
function validateExamNote(req) {
  const r = req && typeof req === 'object' ? req : {};
  const rc = cleanRules(r.rules);
  if (!rc.ok) return rc;
  const footer = cleanNoticeText(r.footer);
  if ([...footer].length > FOOTER_MAX) return { ok: false, error: 'exam_rule_too_long' };
  if (rc.rules.length === 0 && footer === '') return { ok: false, error: 'note_empty' };
  return { ok: true, value: { rules: rc.rules, footer } };
}
function makeStoredNote(value, nowMs) {
  return { v: 1, rules: value.rules, footer: value.footer, savedAt: Math.floor(nowMs) };
}
// 저장 글자(또는 받은 값)를 읽는다. 틀렸거나 비었으면 null
function parseStoredNote(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const c = validateExamNote({ rules: Array.isArray(o.rules) ? o.rules : [], footer: typeof o.footer === 'string' ? o.footer : '' });
  if (!c.ok) return null;
  return { rules: c.value.rules, footer: c.value.footer, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
}

// 날짜 범위 글자: '12월 7일(월)~12월 9일(수)' 또는 하루면 '12월 7일(월)'
function examRangeText(days) {
  const a = days[0].ymd;
  const b = days[days.length - 1].ymd;
  return a === b ? dayText(a) : `${dayText(a)}~${dayText(b)}`;
}

// 교사용 웹 목록: entries [{ grade, exam }] → 지나지 않은 것, 학년 순 [{ grade, title, days, rangeText }]
function listForTeacher(entries, todayYmd) {
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => e && isActiveExam(e.exam, todayYmd))
    .sort((a, b) => a.grade - b.grade)
    .map((e) => ({ grade: e.grade, title: e.exam.title, rules: e.exam.rules || [], footer: e.exam.footer || '', days: e.exam.days, rangeText: examRangeText(e.exam.days) }));
}

// 교사용 웹에서 줄을 더할 때 미리 채울 값: 앞 줄 다음 교시, 끝 + 15분에 시작, 45분
function nextItemDefaults(prev) {
  const end = prev ? hmToMin(prev.end) : null;
  const period = prev ? toInt(prev.period) : null;
  const start = end === null ? 9 * 60 : Math.min(end + DEFAULT_BREAK, 23 * 60);
  return { period: period === null ? 1 : Math.min(MAX_PERIOD, period + 1), subject: '', start: minToHm(start), end: minToHm(Math.min(start + DEFAULT_MINUTES, 23 * 60 + 59)) };
}

// ---------- 칠판 쪽 ----------

// 칠판 왼쪽 쪽에 그릴 모양. exam: boardInfo의 exam(검사 전 값), todayYmd: 서버가 알려 준 오늘, nowMin: 하루 중 분
// 돌려줌: null(쪽을 빼라) 또는 { title, rangeText, head: { kind, lab, main, sub }, days: [{ ymd, md, dow, today, past, items: [{ period, subject, time, state }] }] }
//   state: 'past' | 'now' | 'next' | ''   (오늘 칸에서만 now·next)
function examView(examIn, todayYmd, nowMin) {
  const exam = parseStoredExam(examIn);
  if (!exam || !isActiveExam(exam, todayYmd)) return null;
  const n = typeof nowMin === 'number' && Number.isFinite(nowMin) ? nowMin : 0;
  let nowItem = null;
  let nextItem = null;
  const all = exam.days.map((d) => {
    const today = d.ymd === todayYmd;
    const past = d.ymd < todayYmd;
    const items = d.items.map((it) => {
      const s = hmToMin(it.start);
      const e = hmToMin(it.end);
      let state = past ? 'past' : '';
      if (today) {
        if (n >= e) state = 'past';
        else if (n >= s) { state = 'now'; if (!nowItem) nowItem = { it, e }; }
      }
      return { period: it.period, subject: it.subject, start: it.start, time: `${it.start}–${it.end}`, state, s };
    });
    if (today) {
      const nx = items.find((x) => x.state === '' && x.s > n);
      if (nx && !nowItem) { nx.state = 'next'; nextItem = nx; }
    }
    return { ymd: d.ymd, md: mdText(d.ymd), dow: dowOf(d.ymd), today, past, items: items.map((x) => ({ period: x.period, subject: x.subject, time: x.time, state: x.state })) };
  });
  const first = exam.days[0].ymd;
  const upcoming = exam.days.find((d) => d.ymd > todayYmd);
  let head;
  if (nowItem) {
    head = { kind: 'now', lab: '시험 중', main: `${nowItem.it.period}교시 ${nowItem.it.subject}`, sub: `끝까지 ${Math.max(1, Math.ceil(nowItem.e - n))}분` };
  } else if (nextItem) {
    head = { kind: 'next', lab: '다음 시험', main: `${nextItem.period}교시 ${nextItem.subject}`, sub: `${nextItem.start} 시작 · ${Math.max(1, Math.ceil(nextItem.s - n))}분 뒤` };
  } else if (all.some((d) => d.today)) {
    head = { kind: 'done', lab: '오늘 시험 끝', main: '수고했어요', sub: upcoming ? `다음 시험 ${dayText(upcoming.ymd)}` : '시험이 모두 끝났습니다' };
  } else if (todayYmd < first) {
    head = { kind: 'before', lab: '시험까지', main: `D-${daysBetween(todayYmd, first)}`, sub: `${dayText(first)} 시작` };
  } else {
    head = { kind: 'gap', lab: '다음 시험', main: `D-${daysBetween(todayYmd, upcoming.ymd)}`, sub: dayText(upcoming.ymd) };
  }
  // 한 화면에 BOARD_DAYS일: 오늘(또는 다음 시험 날)부터 보이되 끝에서는 앞으로 당긴다
  let from = all.findIndex((d) => d.ymd >= todayYmd);
  if (from < 0) from = 0;
  // 2판 왼쪽 시간표: 한 날짜를 크게(오늘이 시험 날이면 오늘, 아니면 다음 시험 날). 다른 날짜는 아래에 한 줄씩
  const focusIdx = from;
  const focusDay = all[focusIdx];
  const otherDays = all.filter((d, i) => i !== focusIdx).map((d) => ({ md: d.md, dow: d.dow, past: d.past, subjects: d.items.map((x) => x.subject).join(' · ') }));
  from = Math.max(0, Math.min(from, all.length - BOARD_DAYS));
  return {
    title: exam.title || `${exam.grade}학년 시험 시간표`, rangeText: examRangeText(exam.days), head, days: all.slice(from, from + BOARD_DAYS),
    rules: exam.rules, footer: exam.footer, common: exam.common || null, focusDay, otherDays,
  };
}

// 시험 날 첫 화면(집)을 시험 화면으로 할 때인가 ([제안] 2026-12-31): 오늘이 이 학년의 시험 날이고
// 첫 시험 시작 HOME_BEFORE_MIN분 전 ~ 마지막 시험 끝 HOME_AFTER_MIN분 뒤 사이. 그 밖에는 대기 화면이 집이다.
function examIsHome(examIn, todayYmd, nowMin) {
  const exam = parseStoredExam(examIn);
  if (!exam || !isYmd(todayYmd) || typeof nowMin !== 'number' || !Number.isFinite(nowMin)) return false;
  const day = exam.days.find((d) => d.ymd === todayYmd);
  if (!day) return false;
  const first = Math.min(...day.items.map((x) => hmToMin(x.start)));
  const last = Math.max(...day.items.map((x) => hmToMin(x.end)));
  return nowMin >= first - HOME_BEFORE_MIN && nowMin < last + HOME_AFTER_MIN;
}

const EXAM_ERROR_TEXT = Object.freeze({
  bad_target: '학년을 고르세요.',
  bad_exam_day: '시험 날짜를 확인하세요. 날짜는 1~10일, 같은 날짜를 두 번 넣을 수 없습니다.',
  bad_exam_item: '날짜마다 시험을 1~8개 넣고, 교시(1~12)와 과목을 채우세요.',
  bad_exam_time: '시작·끝 시각을 확인하세요. 끝이 시작보다 늦어야 합니다.',
  exam_too_long: '시험 이름과 과목은 20자까지 쓸 수 있습니다.',
  exam_past: '시험 날짜가 모두 지났습니다. 날짜를 확인하세요.',
  exam_too_far: '1년 안의 날짜만 넣을 수 있습니다.',
  not_found: '이미 지워졌거나 끝난 시험 시간표입니다. 목록을 새로 불러왔습니다.',
  too_big: '시험 시간표가 너무 큽니다. 날짜나 시험 수를 줄이세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 누르세요.',
  bad_exam_rules: '지킬 것은 6줄까지 넣을 수 있습니다.',
  exam_rule_too_long: '지킬 것은 한 줄에 40자, 아래 안내는 80자까지 쓸 수 있습니다.',
  note_empty: '지킬 것이나 아래 안내를 한 가지 이상 넣으세요. 모두 없애려면 [지우기]를 누르세요.',
  bad_action: '이 학교 서버는 아직 시험 시간표를 지원하지 않습니다. 학교 관리자에게 서버 업데이트를 부탁하세요.',
  server_error: '서버 오류로 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.',
});

function describeExamError(error) {
  return Object.prototype.hasOwnProperty.call(EXAM_ERROR_TEXT, error) ? EXAM_ERROR_TEXT[error] : EXAM_ERROR_TEXT.server_error;
}

return { KEY_PREFIX, MAX_GRADE, MAX_DAYS, MAX_ITEMS, MAX_PERIOD, SUBJECT_MAX, TITLE_MAX, MAX_AHEAD_DAYS, BOARD_DAYS, DEFAULT_MINUTES, DEFAULT_BREAK, RULES_MAX, RULE_MAX, FOOTER_MAX, HOME_BEFORE_MIN, HOME_AFTER_MIN, normalizeYmd, hmToMin, minToHm, dowOf, mdText, dayText, cleanRules, validateExamRequest, examTarget, examKey, parseExamKey, makeStoredExam, serializeExam, parseStoredExam, lastDay, isActiveExam, boardExam, NOTE_KEY, validateExamNote, makeStoredNote, parseStoredNote, examRangeText, listForTeacher, nextItemDefaults, examView, examIsHome, EXAM_ERROR_TEXT, describeExamError };
})();

const examAttendance_ = (() => {
// 시험 응시 현황 (2026-12-31 현장 요구, docs/design-board-pages.md 7장 시험 화면 2판).
// 2027-01-01 사용자 결정: 담임 선생님이 시험 날 아침 한 번, **그 반 칠판 화면에서** 재적·결번·결시생(번호·사유)을 넣는다(교사용 웹 칸은 없앴다).
// - 칠판은 칠판 토큰으로 boardInfo의 넷째 인자(선택 개체)를 써서 자기 반 명단을 받고(examRoster) 저장한다(examAttend). 공개 함수 13개 그대로.
// - 저장은 학교 서버 Script Properties의 학년·반·날짜마다 키 하나(XATT_<학년>_<반>_<YYYYMMDD>, JSON). 운영자 쪽으로 가지 않는다(절대 규칙 2).
// - 결시생 이름은 서버가 학생 탭에서 번호로 붙인다(화면이 보낸 이름은 믿지 않는다). 칠판은 그 학교 서버에서 자기 반 것만 받는다.
// - 응시 = 재적 − 결시. 감독 선생님 이름 칸은 두지 않는다(현장 요구: 화면에 나오면 안 된다).
// - 그 날이 지나면 정리 작업이 키를 지운다.
// 서버(server/Exam.js)·칠판(웹·앱 오프라인 화면)이 같은 검사·모양을 쓴다.
const { cleanNoticeText } = notice_;
const { normalizeYmd, parseStoredExam, isActiveExam, MAX_GRADE } = examTimetable_;

const ATT_PREFIX = 'XATT_';
const MAX_CLASS = 99; // 칠판 연결의 반 상한과 같다
const ENROLLED_MAX = 60; // 재적 상한
const NUMBER_MAX = 99; // 번호 상한
const MISSING_MAX = 20; // 결번 수 상한
const ABSENT_MAX = 20; // 결시생 수 상한
const REASON_MAX = 20; // 결시 사유 글자 수
const NAME_MAX = 10; // 칠판에 싣는 이름 글자 수(학생 탭 이름의 앞 10자)

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};
const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);
const pad2 = (n) => (n < 10 ? '0' : '') + n;

// 결번: 숫자 배열 또는 '3, 17' 같은 글자. 성공: { ok, list (오름차순) } 실패: { ok: false }
function parseNumberList(v) {
  let raw;
  if (Array.isArray(v)) raw = v;
  else if (typeof v === 'string') raw = v.split(/[\s,·、]+/).filter((x) => x !== '');
  else if (v === undefined || v === null) raw = [];
  else return { ok: false };
  const out = [];
  for (const x of raw) {
    const n = toInt(x);
    if (n === null || n < 1 || n > NUMBER_MAX || out.indexOf(n) >= 0) return { ok: false };
    out.push(n);
  }
  out.sort((a, b) => a - b);
  return { ok: true, list: out };
}

// 담임의 저장 요청을 검사한다.
// req: { grade, class, ymd, enrolled, missing: [번호] | '3, 17', absent: [{ number, reason }] }
// exam: 그 학년의 저장된 시험 시간표(parseStoredExam 전 값도 됨), todayYmd: 서버의 오늘
// 성공: { ok, value: { grade, class, ymd, enrolled, missing, absent: [{ number, reason }] (번호 순) } }
// 실패: bad_target | att_no_exam(그 날짜가 이 학년 시험 날이 아니거나 지남) | bad_enrolled | bad_missing | bad_absent | att_reason_too_long
function validateAttendRequest(req, examIn, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  const grade = toInt(r.grade);
  const klass = toInt(r['class']);
  if (grade === null || grade < 1 || grade > MAX_GRADE || klass === null || klass < 1 || klass > MAX_CLASS) return { ok: false, error: 'bad_target' };
  const ymd = normalizeYmd(r.ymd);
  const exam = parseStoredExam(examIn);
  if (ymd === null || !exam || exam.grade !== grade || !exam.days.some((d) => d.ymd === ymd) || (isYmd(todayYmd) && ymd < todayYmd)) return { ok: false, error: 'att_no_exam' };
  const enrolled = toInt(r.enrolled);
  if (enrolled === null || enrolled < 0 || enrolled > ENROLLED_MAX) return { ok: false, error: 'bad_enrolled' };
  const miss = parseNumberList(r.missing);
  if (!miss.ok || miss.list.length > MISSING_MAX) return { ok: false, error: 'bad_missing' };
  if (!Array.isArray(r.absent) || r.absent.length > ABSENT_MAX || r.absent.length > enrolled) return { ok: false, error: 'bad_absent' };
  const absent = [];
  for (const a of r.absent) {
    const o = a && typeof a === 'object' ? a : {};
    const number = toInt(o.number);
    if (number === null || number < 1 || number > NUMBER_MAX || miss.list.indexOf(number) >= 0 || absent.some((x) => x.number === number)) return { ok: false, error: 'bad_absent' };
    const reason = cleanNoticeText(o.reason);
    if ([...reason].length > REASON_MAX) return { ok: false, error: 'att_reason_too_long' };
    absent.push({ number, reason });
  }
  absent.sort((a, b) => a.number - b.number);
  return { ok: true, value: { grade, class: klass, ymd, enrolled, missing: miss.list, absent } };
}

// 결시생 번호에 학생 탭 이름을 붙인다. students: [{ number, name }] (그 반, 숨긴 학생 제외)
// 성공: { ok, absent: [{ number, name, reason }] } 실패: { ok: false, error: 'bad_student' } (명단에 없는 번호)
function attachNames(absent, students) {
  const list = Array.isArray(students) ? students : [];
  const out = [];
  for (const a of absent) {
    const s = list.filter((x) => x && x.number === a.number)[0];
    if (!s || typeof s.name !== 'string') return { ok: false, error: 'bad_student' };
    out.push({ number: a.number, name: [...cleanNoticeText(s.name)].slice(0, NAME_MAX).join(''), reason: a.reason });
  }
  return { ok: true, absent: out };
}

// 명단으로 미리 채울 값: 재적(명단 인원)과 결번(1부터 마지막 번호 사이 빈 번호, MISSING_MAX개까지)
function rosterDefaults(students) {
  const nums = (Array.isArray(students) ? students : []).map((s) => (s ? s.number : null)).filter((n) => Number.isInteger(n) && n >= 1 && n <= NUMBER_MAX);
  const max = nums.length ? Math.max.apply(null, nums) : 0;
  const missing = [];
  for (let n = 1; n <= max && missing.length < MISSING_MAX; n++) if (nums.indexOf(n) < 0) missing.push(n);
  return { enrolled: Math.min(nums.length, ENROLLED_MAX), missing };
}

const attendanceKey = (grade, klass, ymd) => `${ATT_PREFIX}${grade}_${klass}_${ymd}`;
function parseAttendanceKey(key) {
  const m = typeof key === 'string' ? /^XATT_(\d{1,2})_(\d{1,2})_(\d{8})$/.exec(key) : null;
  if (!m) return null;
  const grade = Number(m[1]);
  const klass = Number(m[2]);
  if (grade < 1 || grade > MAX_GRADE || klass < 1 || klass > MAX_CLASS) return null;
  return { grade, class: klass, ymd: m[3] };
}

// 저장 모양: { v: 1, grade, class, ymd, enrolled, missing, absent: [{ number, name, reason }], savedAt }
function makeStoredAttendance(value, absentWithNames, nowMs) {
  return { v: 1, grade: value.grade, class: value['class'], ymd: value.ymd, enrolled: value.enrolled, missing: value.missing, absent: absentWithNames, savedAt: Math.floor(nowMs) };
}

// 저장 글자·칠판이 받은 값을 다시 검사해 읽는다. 틀리면 null
function parseStoredAttendance(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const grade = toInt(o.grade);
  const klass = toInt(o['class']);
  if (grade === null || grade < 1 || grade > MAX_GRADE || klass === null || klass < 1 || klass > MAX_CLASS || !isYmd(o.ymd)) return null;
  const enrolled = toInt(o.enrolled);
  if (enrolled === null || enrolled < 0 || enrolled > ENROLLED_MAX) return null;
  const miss = parseNumberList(o.missing);
  if (!miss.ok || miss.list.length > MISSING_MAX) return null;
  if (!Array.isArray(o.absent) || o.absent.length > ABSENT_MAX || o.absent.length > enrolled) return null;
  const absent = [];
  for (const a of o.absent) {
    if (!a || typeof a !== 'object') return null;
    const number = toInt(a.number);
    const name = cleanNoticeText(a.name);
    const reason = cleanNoticeText(a.reason);
    if (number === null || number < 1 || number > NUMBER_MAX || absent.some((x) => x.number === number)) return null;
    if (name === '' || [...name].length > NAME_MAX || [...reason].length > REASON_MAX) return null;
    absent.push({ number, name, reason });
  }
  absent.sort((a, b) => a.number - b.number);
  return { v: 1, grade, class: klass, ymd: o.ymd, enrolled, missing: miss.list, absent, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
}

// 칠판에 보낼 값(오늘 것만): { grade, class, ymd, enrolled, missing, absent, savedAt } 또는 null
// savedAt(넣은 시각)은 칠판 오른쪽 칸 머리에 `08:12 넣음`으로 보인다(누가 고쳤는지 모를 때 언제인지는 보이게)
function boardAttendance(att, todayYmd) {
  if (!att || att.ymd !== todayYmd) return null;
  return { grade: att.grade, class: att['class'], ymd: att.ymd, enrolled: att.enrolled, missing: att.missing, absent: att.absent, savedAt: att.savedAt || 0 };
}

// 정리 작업: 지난 날짜·깨진 값·시험 시간표가 없어진 학년의 키는 지운다
function shouldPurgeAttendance(key, raw, examsByGrade, todayYmd) {
  const k = parseAttendanceKey(key);
  if (!k) return false; // 다른 키는 건드리지 않는다
  const att = parseStoredAttendance(raw);
  if (!att || att.ymd < todayYmd) return true;
  const exam = examsByGrade ? examsByGrade[k.grade] : null;
  return !exam || !isActiveExam(exam, todayYmd);
}

// 학번: 학년 한 자리 + 반 두 자리 + 번호 두 자리 (예: 2학년 5반 7번 → 20507) ([제안] 흔히 쓰는 모양)
function studentId(grade, klass, number) {
  return `${grade}${pad2(klass)}${pad2(number)}`;
}

// 칠판 오른쪽 반 칸의 모양. att: boardAttendance 값(검사 전 값도 됨) 또는 null
// 돌려줌: { entered: false } 또는 { entered, enrolled, present, absentCount, missingText, rows: [{ id, name, reason }] }
function attendanceView(attIn, grade, klass) {
  const att = attIn ? parseStoredAttendance(attIn) : null;
  if (!att || att.grade !== grade || att['class'] !== klass) return { entered: false };
  const absentCount = att.absent.length;
  return {
    entered: true,
    enrolled: att.enrolled,
    present: Math.max(0, att.enrolled - absentCount),
    absentCount,
    missingText: att.missing.length ? att.missing.map((n) => n + '번').join(', ') : '없음',
    rows: att.absent.map((a) => ({ id: studentId(att.grade, att['class'], a.number), name: a.name, reason: a.reason || '-' })),
    savedText: att.savedAt > 0 ? hhmm(new Date(att.savedAt)) : '',
  };
}
const hhmm = (d) => pad2(d.getHours()) + ':' + pad2(d.getMinutes());

// ---------- 칠판에서 넣기 (2027-01-01 사용자 결정) ----------
// boardInfo(토큰, 학년, 반, 넷째 인자)의 넷째 인자: 숫자면 예전처럼 주 넘기기(weekOffset).
// 개체면 { examRoster: true }(이 반 명단 받기) 또는 { examAttend: { enrolled, missing, absent: [{ number, reason }] } }(저장).
// 돌려줌: { mode: 'info', week } | { mode: 'roster' } | { mode: 'attend', req }
function boardInfoMode(arg) {
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
    if (arg.examAttend && typeof arg.examAttend === 'object' && !Array.isArray(arg.examAttend)) return { mode: 'attend', req: arg.examAttend };
    if (arg.examRoster === true) return { mode: 'roster' };
    return { mode: 'info', week: 0 };
  }
  return { mode: 'info', week: arg };
}

// 칠판 저장 요청을 그 칠판의 학년·반·서버의 오늘로 묶는다. 화면이 보낸 학년·반·날짜는 쓰지 않는다(그 칠판 반, 오늘 것만 쓸 수 있다).
function boardAttendRequest(req, grade, klass, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  return { grade, class: klass, ymd: todayYmd, enrolled: r.enrolled, missing: r.missing, absent: r.absent };
}

// 결시 사유 빠른 단추. 자판 없이 고른다(칠판 자판은 불편하다, docs/poc2-field-notes.md). 직접 쓰기는 선택
const REASON_CHIPS = Object.freeze(['질병', '인정', '기타']);

// 편집 상태를 만든다. students: 이 반 명단 [{ number, name }], att: 오늘 넣어 둔 값(boardAttendance 모양) 또는 null
// 돌려줌: { enrolled, missing, students, absent: [{ number, name, reason }] }  (넣어 둔 값이 있으면 그 값, 없으면 명단으로)
function editorInit(students, att, grade, klass, todayYmd) {
  const list = (Array.isArray(students) ? students : []).filter((s) => s && Number.isInteger(s.number) && s.number >= 1 && s.number <= NUMBER_MAX && typeof s.name === 'string')
    .map((s) => ({ number: s.number, name: [...cleanNoticeText(s.name)].slice(0, NAME_MAX).join('') }))
    .sort((a, b) => a.number - b.number);
  const old = att ? parseStoredAttendance(att) : null;
  const def = rosterDefaults(list);
  if (old && old.grade === grade && old['class'] === klass && old.ymd === todayYmd) {
    return { enrolled: old.enrolled, missing: old.missing.slice(), students: list, absent: old.absent.map((a) => ({ number: a.number, name: a.name, reason: a.reason })) };
  }
  return { enrolled: def.enrolled, missing: def.missing, students: list, absent: [] };
}

const copyState = (st, patch) => ({ enrolled: st.enrolled, missing: st.missing, students: st.students, absent: st.absent, ...patch });

// 명단 칸을 눌렀다: 결시로 더하거나 뺀다. 결번이거나 20명·재적을 넘으면 그대로
function editorToggle(st, number) {
  if (st.absent.some((a) => a.number === number)) return copyState(st, { absent: st.absent.filter((a) => a.number !== number) });
  const s = st.students.filter((x) => x.number === number)[0];
  if (!s || st.missing.indexOf(number) >= 0 || st.absent.length >= ABSENT_MAX || st.absent.length >= st.enrolled) return st;
  const absent = st.absent.concat([{ number, name: s.name, reason: '' }]).sort((a, b) => a.number - b.number);
  return copyState(st, { absent });
}

// 사유 고르기: toggle이면(빠른 단추) 같은 단추를 다시 누를 때 지운다. 직접 쓴 글(toggle 아님)은 그대로 두고 20자까지
function editorReason(st, number, reason, toggle) {
  const text = [...cleanNoticeText(reason)].slice(0, REASON_MAX).join('');
  return copyState(st, { absent: st.absent.map((a) => (a.number === number ? { number: a.number, name: a.name, reason: toggle && a.reason === text ? '' : text } : a)) });
}

// 재적 − / +. 결시생 수보다 작게, 0보다 작게, 60보다 크게 못 한다
function editorEnrolled(st, delta) {
  const next = Math.max(st.absent.length, 0, Math.min(ENROLLED_MAX, st.enrolled + delta));
  return next === st.enrolled ? st : copyState(st, { enrolled: next });
}

// 서버로 보낼 값 (boardInfo 넷째 인자의 examAttend)
function editorRequest(st) {
  return { enrolled: st.enrolled, missing: st.missing.slice(), absent: st.absent.map((a) => ({ number: a.number, reason: a.reason })) };
}

// 그릴 값: 숫자, 명단 칸(결번 칸 포함, 번호 순), 결시생 줄
function editorView(st, grade, klass) {
  const byNum = {};
  st.students.forEach((s) => { byNum[s.number] = s; });
  const nums = st.students.map((s) => s.number).concat(st.missing).filter((v, i, arr) => arr.indexOf(v) === i).sort((a, b) => a - b);
  const cells = nums.map((num) => {
    const s = byNum[num];
    return { number: num, name: s ? s.name : '', missing: st.missing.indexOf(num) >= 0, absent: st.absent.some((a) => a.number === num) };
  });
  return {
    enrolled: st.enrolled,
    present: Math.max(0, st.enrolled - st.absent.length),
    absentCount: st.absent.length,
    missingText: st.missing.length ? st.missing.map((v) => v + '번').join(', ') : '없음',
    cells,
    rows: st.absent.map((a) => ({ number: a.number, id: studentId(grade, klass, a.number), name: a.name, reason: a.reason, chip: REASON_CHIPS.indexOf(a.reason) >= 0 ? a.reason : a.reason ? '직접' : '' })),
    full: st.absent.length >= ABSENT_MAX || st.absent.length >= st.enrolled,
  };
}

// 칠판 편집 창의 안내 (칠판은 고정 문구만 보인다)
const ATT_ERROR_TEXT = Object.freeze({
  bad_target: '이 칠판의 학년·반을 확인하세요.',
  att_no_exam: '오늘은 이 학년 시험 날이 아닙니다. 시험 날에만 넣을 수 있습니다.',
  bad_enrolled: '재적을 확인하세요(0~60명).',
  bad_missing: '결번을 확인하세요.',
  bad_absent: '결시생을 확인하세요. 결번인 번호나 재적보다 많은 학생은 넣을 수 없습니다(20명까지).',
  att_reason_too_long: '결시 사유는 20자까지 쓸 수 있습니다.',
  bad_student: '명단이 바뀌었습니다. 닫고 다시 여세요.',
  no_roster: '이 반 명단이 학교 서버에 없습니다. 학교 관리자에게 명단 등록을 부탁하세요.',
  not_ready: '학생 명단이 아직 없습니다. 학교 관리자에게 명단 등록을 부탁하세요.',
  bad_token: '칠판 연결이 끊겼습니다. 연결 설정을 확인하세요.',
  busy: '다른 곳에서 저장하는 중입니다. 잠시 뒤 다시 누르세요.',
  too_big: '응시 현황이 너무 큽니다.',
  bad_action: '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요.',
  network: '학교 서버에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 누르세요.',
  server_error: '서버 오류로 저장하지 못했습니다. 잠시 뒤 다시 누르세요.',
});
function describeAttError(error) {
  return Object.prototype.hasOwnProperty.call(ATT_ERROR_TEXT, error) ? ATT_ERROR_TEXT[error] : ATT_ERROR_TEXT.server_error;
}

return { ATT_PREFIX, MAX_CLASS, ENROLLED_MAX, NUMBER_MAX, MISSING_MAX, ABSENT_MAX, REASON_MAX, NAME_MAX, parseNumberList, validateAttendRequest, attachNames, rosterDefaults, attendanceKey, parseAttendanceKey, makeStoredAttendance, parseStoredAttendance, boardAttendance, shouldPurgeAttendance, studentId, attendanceView, boardInfoMode, boardAttendRequest, REASON_CHIPS, editorInit, editorToggle, editorReason, editorEnrolled, editorRequest, editorView, ATT_ERROR_TEXT, describeAttError };
})();

const examScreen_ = (() => {
// 시험 화면 2판 (2026-12-31 현장 요구, docs/design-board-pages.md 7장).
// 1920x1080 한 화면: 왼쪽 시간표(교시·과목·시간, 지금·다음 강조, 지난 것 흐리게) · 가운데 큰 시계·날짜·지킬 것·아래 안내 ·
// 오른쪽 이 칠판 반(재적·응시·결시, 결번, 결시생 학번·성명·사유).
// 화면 둘이 같은 모양을 쓴다: 학교 서버가 여는 칠판 화면(server/BoardPage.html)과, 네트워크가 없어 그 화면을 못 열 때
// 앱이 띄우는 오프라인 시험 화면(android assets offline-exam.html, tools/build-offline-exam.mjs가 만든다).
// 여기는 DOM이 없다: 그릴 모양(작은 나무 { t, c, x, k })과 스냅숏(앱·localStorage에 두는 마지막 값)만 만든다.
const { examView, examIsHome, boardExam, parseStoredExam, isActiveExam } = examTimetable_;
const { attendanceView, parseStoredAttendance, boardAttendance } = examAttendance_;

const pad = (n) => (n < 10 ? '0' : '') + n;
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 기기 시계 → 'YYYYMMDD', 하루 중 분, 'HH:MM', '12월 31일 목요일'. 오프라인 화면은 이 기기 시계만 믿는다
const localYmd = (d) => '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
const localMinutes = (d) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
const clockText = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const dateText = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`;

// 그릴 모양 노드
const n = (t, c, x, k) => ({ t, c: c || '', x: x === undefined ? '' : String(x), k: k || [] });

// 시험 화면 모델. exam: boardInfo의 exam, att: boardInfo의 examAttendance(없으면 null), grade·klass: 이 칠판
// 돌려줌: null(시험 화면이 없다) 또는 { title, rangeText, head, rules: [글], footer, tt: 노드, cls: 노드, home }
function examScreen(examIn, attIn, grade, klass, todayYmd, nowMin) {
  const v = examView(examIn, todayYmd, nowMin);
  if (!v) return null;
  // 왼쪽: 한 날짜를 크게
  const f = v.focusDay;
  const ttHead = n('div', 'xt-h', '', [n('b', '', f.today ? '오늘 시험' : '다음 시험 날'), n('span', '', `${f.md} (${f.dow})`)]);
  const rows = f.items.map((it) => {
    const p = it.time.split('–');
    return n('div', 'xr' + (it.state ? ' ' + it.state : ''), '', [
      n('div', 'xp', it.period + '교시'),
      n('div', 'xs', it.subject),
      n('div', 'xm', '', [n('span', '', p[0]), n('span', '', '~' + (p[1] || ''))]),
    ]);
  });
  const others = v.otherDays.length
    ? [n('div', 'xo', '', v.otherDays.slice(0, 4).map((d) => n('div', 'xo-r' + (d.past ? ' past' : ''), '', [n('b', '', `${d.md}(${d.dow})`), n('span', '', d.subjects)])))]
    : [];
  const tt = n('div', 'xt' + (f.items.length > 5 ? ' many' : ''), '', [ttHead, n('div', 'xrs', '', rows)].concat(others));
  // 오른쪽: 이 칠판 반
  const a = attendanceView(attIn, grade, klass);
  const clsHead = n('div', 'xc-h', '', [n('b', '', `${grade}학년 ${klass}반`), n('span', '', a.entered && a.savedText ? `응시 현황 · ${a.savedText} 넣음` : '응시 현황')]);
  let cls;
  if (!a.entered) {
    cls = n('div', 'xc', '', [clsHead, n('div', 'xc-empty', '', [n('b', '', '아직 넣지 않았습니다'), n('span', '', '담임 선생님이 이 칠판에서 넣습니다')])]);
  } else {
    const stat = (lab, val, cc) => n('div', 'xc-s' + (cc ? ' ' + cc : ''), '', [n('span', '', lab), n('b', '', val)]);
    const table = a.rows.length
      ? n('div', 'xc-t', '', [n('div', 'xc-tr xc-th', '', [n('span', '', '학번'), n('span', '', '성명'), n('span', '', '결시 사유')])]
        .concat(a.rows.slice(0, 12).map((r) => n('div', 'xc-tr', '', [n('span', '', r.id), n('span', '', r.name), n('span', '', r.reason)])))
        .concat(a.rows.length > 12 ? [n('div', 'xc-more', `외 ${a.rows.length - 12}명`)] : []))
      : n('div', 'xc-none', '결시생 없음');
    cls = n('div', 'xc' + (a.rows.length > 6 ? ' many' : ''), '', [
      clsHead,
      n('div', 'xc-ss', '', [stat('재적', a.enrolled), stat('응시', a.present, 'ok'), stat('결시', a.absentCount, a.absentCount ? 'bad' : '')]),
      n('div', 'xc-miss', '', [n('span', '', '결번'), n('b', '', a.missingText)]),
      table,
    ]);
  }
  // 가운데 지킬 것·아래 안내: 학교 전체 것이 먼저, 이 학년 것이 뒤(2027-01-01 결정). 두 가지가 다 있을 때만 작은 이름표를 붙인다
  const common = v.common || { rules: [], footer: '' };
  const groups = [{ label: '학교 전체', rules: common.rules || [] }, { label: `${grade}학년`, rules: v.rules || [] }].filter((g) => g.rules.length > 0);
  const both = groups.length > 1;
  const ruleGroups = groups.map((g) => ({ label: both ? g.label : '', rules: g.rules }));
  const footers = [common.footer || '', v.footer || ''].filter((x) => x !== '');
  const ruleCount = groups.reduce((sum, g) => sum + g.rules.length, 0);
  return { title: v.title, rangeText: v.rangeText, head: v.head, ruleGroups, ruleCount, footers, tt, cls, home: examIsHome(examIn, todayYmd, nowMin) };
}

// ---------- 스냅숏: 네트워크가 끊겨도 시험 화면을 그릴 마지막 값 ----------
// 웹: 이 칠판 localStorage(chilpari.board.exam). 앱: 다리 saveExamSnapshot으로 앱 전용 저장소(암호화, 백업 제외)에.
// 결시생 이름이 들어 있다: 학교 서버가 이 칠판에 준 그대로이고 운영자 쪽으로 가지 않는다(절대 규칙 2).
const SNAPSHOT_KEY = 'chilpari.board.exam';
const SNAPSHOT_MAX_CHARS = 16000;

// { v: 1, grade, class, ymd(받은 날, 서버의 오늘), exam, att, theme: { lay, mode }, savedAt } 의 글자. 시험이 없으면 null
function makeSnapshot({ grade, klass, todayYmd, exam, att, theme, savedAt }) {
  const e = boardExam(parseStoredExam(exam), todayYmd);
  if (!e) return null;
  const a = att ? boardAttendance(parseStoredAttendance(att), todayYmd) : null;
  const th = theme && typeof theme === 'object' ? { lay: String(theme.lay || ''), mode: String(theme.mode || '') } : { lay: '', mode: '' };
  const text = JSON.stringify({ v: 1, grade, class: klass, ymd: todayYmd, exam: e, att: a && a.grade === grade && a['class'] === klass ? a : null, theme: th, savedAt: Math.floor(savedAt || 0) });
  return text.length > SNAPSHOT_MAX_CHARS ? null : text;
}

// 스냅숏 글자를 읽는다. grade·klass가 있으면 같은 반 것만. todayYmd(그리는 날)에 시험이 끝났으면 null.
// 응시 현황은 그리는 날과 같은 날 것만 남긴다(어제 결시생을 오늘 보이지 않게).
function parseSnapshot(text, grade, klass, todayYmd) {
  if (typeof text !== 'string' || text.length > SNAPSHOT_MAX_CHARS) return null;
  let o;
  try { o = JSON.parse(text); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || o.v !== 1 || !Number.isInteger(o.grade) || !Number.isInteger(o['class'])) return null;
  if ((grade !== undefined && grade !== null && o.grade !== grade) || (klass !== undefined && klass !== null && o['class'] !== klass)) return null;
  const exam = parseStoredExam(o.exam);
  if (!exam || exam.grade !== o.grade || !isActiveExam(exam, todayYmd)) return null;
  const att = o.att ? parseStoredAttendance(o.att) : null;
  const theme = o.theme && typeof o.theme === 'object' ? { lay: typeof o.theme.lay === 'string' ? o.theme.lay : '', mode: typeof o.theme.mode === 'string' ? o.theme.mode : '' } : { lay: '', mode: '' };
  return {
    grade: o.grade, class: o['class'], ymd: typeof o.ymd === 'string' ? o.ymd : '',
    exam: boardExam(exam, todayYmd), att: att && att.ymd === todayYmd && att.grade === o.grade && att['class'] === o['class'] ? boardAttendance(att, todayYmd) : null,
    theme, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0,
  };
}

// 오프라인 표시 한 줄: '오프라인 · 12:40에 받은 내용' (savedAt이 없으면 '오프라인')
function offlineText(savedAt) {
  if (!(savedAt > 0)) return '오프라인';
  return '오프라인 · ' + clockText(new Date(savedAt)) + '에 받은 내용';
}

return { localYmd, localMinutes, clockText, dateText, examScreen, SNAPSHOT_KEY, SNAPSHOT_MAX_CHARS, makeSnapshot, parseSnapshot, offlineText };
})();

const handover_ = (() => {
// 데이터 이전 ① 담당자 바꾸기의 상황 판단 (docs/design-handover.md 3장, 10장 1단계).
// 같은 시트의 주인이 바뀌면 데이터는 그대로이고, "누구 계정으로 실행되는가" 둘만 새 주인으로 옮기면 된다: 웹앱 배포와 정리 작업 트리거.
// 이 파일은 그 판단(주인 바뀜 / 옮김 상태 / 보통)과 실행 계정 확인값(RUN_AS_PROBE)의 모양, 화면 문구를 담은 순수 함수다.
//
// 규칙 (절대 규칙 2)
// - 계정은 이메일이 아니라 해시로만 비교한다: SHA-256('chilpari-runas|<스크립트 ID>|<소문자 이메일>')의 16진수.
//   해시는 이 학교의 Script Properties(RUN_AS_HASH, RUN_AS_PROBE)에만 두고, 응답·창·로그·개발자 쪽 어디에도 내보내지 않는다.
//   스크립트 ID를 섞어 다른 학교 서버의 해시와 맞대어 볼 수 없게 한다.
// - 웹앱의 ?page=listcheck&o=1은 시트 메뉴가 먼저 적어 둔 확인값(기한 안, 아직 답이 없음)이 있을 때만 해시를 적는다.
//   그래서 바깥에서 아무 값으로 불러도 Script Properties가 바뀌지 않는다. 응답 본문은 지금과 같다(해시를 싣지 않는다).

const RUN_AS_PROBE_SEC = 300; // 확인값 기한 5분 (설계 3-4)
const RUN_AS_SEEN_SEC = 3600; // 웹앱이 자기 실행 계정 해시를 다시 적는 간격(캐시). 바뀐 때만 Script Properties에 쓴다
const NONCE_RE = /^[0-9a-f]{32}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

const isRunAsHash = (s) => typeof s === 'string' && HASH_RE.test(s);

// 해시에 넣을 글. 이메일이 비면(단순 트리거 등에서 구글이 이메일을 주지 않을 때) null
function runAsDigestInput(scriptId, email) {
  const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (e === '' || e.indexOf('@') < 1 || typeof scriptId !== 'string' || scriptId === '') return null;
  return 'chilpari-runas|' + scriptId + '|' + e;
}

// ---- 확인값 RUN_AS_PROBE ----
// 모양: '<확인값 32자>|<기한 ms>' (메뉴가 적음, 답 기다림) → '<확인값>|<기한 ms>|<해시>' (웹앱이 답함)

function probePending(nonce, nowMs) {
  if (!NONCE_RE.test(String(nonce)) || !Number.isFinite(nowMs)) return null;
  return nonce + '|' + (nowMs + RUN_AS_PROBE_SEC * 1000);
}

// 결과 { nonce, exp, hash(답이 없으면 null) } 또는 null(모양 틀림·기한 지남)
function parseProbe(raw, nowMs) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const parts = raw.split('|');
  if (parts.length < 2 || parts.length > 3 || !NONCE_RE.test(parts[0]) || !/^\d{1,16}$/.test(parts[1])) return null;
  const exp = Number(parts[1]);
  if (!(nowMs <= exp)) return null;
  if (parts.length === 3 && !HASH_RE.test(parts[2])) return null;
  return { nonce: parts[0], exp, hash: parts.length === 3 ? parts[2] : null };
}

// 웹앱(배포한 사람으로 실행)이 ?page=listcheck&n=…&o=1을 받았을 때 새로 적을 값. 적지 않을 때는 null
// (기다리는 확인값이 없음, 다른 확인값, 기한 지남, 이미 답함, 해시 모양 틀림)
function probeAnswer(raw, paramNonce, hash, nowMs) {
  const p = parseProbe(raw, nowMs);
  if (p === null || p.hash !== null || typeof paramNonce !== 'string' || paramNonce !== p.nonce || !HASH_RE.test(String(hash))) return null;
  return p.nonce + '|' + p.exp + '|' + hash;
}

// ---- 상황 판단 ----
// facts = {
//   moved: 옮김 상태(MOVED_TO가 있음, 설계 4-3. 4단계 전에는 늘 false),
//   ownerKnown: 시트 주인을 알았나(공유 드라이브 파일은 주인이 없다 → false),
//   isOwner: 지금 이 사람이 시트 주인인가,
//   myHash: 지금 이 사람의 해시(모르면 null),
//   runAsHash: 웹앱이 실행되는 계정의 해시(방금 확인했거나 마지막으로 안 값, 모르면 null),
// }
// 결과
//   'moved'          옮김 상태(②의 옛 서버)
//   'owner_changed'  이 사람이 주인(또는 주인이 없는 공유 드라이브의 편집자)인데 웹앱은 다른 계정으로 돈다 → 마무리하기
//   'normal'         웹앱이 이 사람 계정으로 돈다, 또는 이 사람은 주인이 아닌 편집자(옛 담당자 등)
//   'unknown'        웹앱 실행 계정이나 이 사람의 계정을 모른다(웹앱 주소를 확인하지 못함 등)
function judgeSituation(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  if (f.moved === true) return 'moved';
  if (!isRunAsHash(f.myHash) || !isRunAsHash(f.runAsHash)) return 'unknown';
  if (f.myHash === f.runAsHash) return 'normal';
  const incharge = f.ownerKnown === true ? f.isOwner === true : f.ownerKnown === false;
  return incharge ? 'owner_changed' : 'normal';
}

// 시트를 열 때(단순 트리거 onOpen) 오른쪽 아래 알림을 띄울까. 시트 주인에게만 띄운다(편집자마다 뜨지 않게, 설계 3-4).
// 공유 드라이브(주인 없음)는 `데이터 이전` 창에서만 보인다. 외부 요청 없이 마지막으로 안 실행 계정 해시(RUN_AS_HASH)만 본다
function needsOwnerNotice(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  return f.ownerKnown === true && f.isOwner === true && judgeSituation(f) === 'owner_changed';
}

const OWNER_NOTICE = Object.freeze({
  title: '담당자가 바뀌었습니다',
  message: '칠팔이를 선생님 계정으로 이어서 쓰려면 칠팔이 > 데이터 이전 > [마무리하기]를 눌러 주세요. 이전 담당 선생님이 시트에서 빠지기 전에 해야 합니다.',
});

// ---- 마무리하기 화면 (설계 3-5, 7장 새 주인 쪽) ----
// facts = { trigger: 이 사람의 정리 작업 트리거가 있나, runAs: 'mine'|'other'|'unknown', webapp: 웹앱 주소를 확인했나 }
// 결과 { done, lines: [{ ok, text }], message }
function ownerFinishView(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  const lines = [
    f.trigger === true
      ? { ok: true, text: '정리 작업을 선생님 계정으로 준비했습니다.' }
      : { ok: false, text: '정리 작업을 아직 준비하지 못했습니다. 창을 닫고 칠팔이 > 데이터 이전을 다시 열어 주세요.' },
    f.runAs === 'mine'
      ? { ok: true, text: '웹앱이 선생님 계정으로 돌아갑니다. 주소는 그대로입니다.' }
      : f.webapp === false || f.runAs === 'unknown'
        ? { ok: false, text: '웹앱 주소를 확인하지 못했습니다. 아래 순서로 옮긴 뒤 [확인]을 눌러 주세요.' }
        : { ok: false, text: '웹앱은 아직 이전 담당 선생님 계정으로 돌아갑니다. [옮기기 페이지 열기]로 옮겨 주세요.' },
  ];
  const done = f.trigger === true && f.runAs === 'mine';
  return {
    done,
    lines,
    message: done ? '모두 선생님 계정으로 옮겨졌습니다. 이제 이전 담당 선생님은 시트에서 빠져도 됩니다.' : '',
  };
}

// 업데이트 페이지가 막힐 때 손으로 하는 순서(설계 3-2 (c)). 새 버전을 새 주인이 만들어야 한다
const OWNER_MANUAL_STEPS = Object.freeze([
  '시트 메뉴 확장 프로그램 > Apps Script를 엽니다.',
  '오른쪽 위 배포 > 배포 관리를 누릅니다.',
  '웹 앱 배포를 고르고 연필(수정) 단추를 누릅니다.',
  '버전에서 "새 버전"을 고르고 [배포]를 누릅니다. 주소는 바뀌지 않습니다.',
  '처음이면 구글 권한 승인 창이 뜹니다. 선생님 계정으로 허용해 주세요.',
]);

return { RUN_AS_PROBE_SEC, RUN_AS_SEEN_SEC, isRunAsHash, runAsDigestInput, probePending, parseProbe, probeAnswer, judgeSituation, needsOwnerNotice, OWNER_NOTICE, ownerFinishView, OWNER_MANUAL_STEPS };
})();

const teacherKey_ = (() => {
// 교사용 링크 열쇠 (docs/spec-board-pairing.md 9장, 2026-12-21 결정).
// 교사용 링크 = <서버주소>?page=teacher&k=<열쇠>. 열쇠를 가진 사람이 교사 화면의 서버 함수를 부를 수 있다.
// 학교 공통 열쇠 하나이고 교사 개인 인증·가입은 없다. 열쇠는 학교 서버의 Script Properties(TEACHER_KEY)에만 둔다.
// 화면용 묶음에도 들어간다(모양 검사·안내 문구·열쇠 고르기). 비교(verifyTeacherKey)는 서버만 쓴다.
const { constantTimeEqual } = token_;

const ERROR_BAD_KEY = 'bad_key';
// 32바이트를 URL 안전 base64(덧붙임 없음)로 쓴 43자. 무작위 비트는 UUID 2개(v4, 각 122비트)라 244비트다.
const TEACHER_KEY_LENGTH = 43;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function isTeacherKeyShape(key) {
  return typeof key === 'string' && KEY_RE.test(key);
}

// 바이트 배열(0~255) → URL 안전 base64, 덧붙임(=) 없음
function toBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8) | (i + 2 < bytes.length ? bytes[i + 2] : 0);
    const chars = i + 1 >= bytes.length ? 2 : i + 2 >= bytes.length ? 3 : 4;
    for (let j = 0; j < chars; j++) out += B64URL[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

// 무작위 UUID 2개(Utilities.getUuid())로 열쇠를 만든다. 같은 UUID 둘이면 거부한다.
function makeTeacherKey(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) {
    if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('교사용 열쇠를 만들 수 없습니다 (UUID 형식이 아님)');
  }
  if (uuidA.toLowerCase() === uuidB.toLowerCase()) throw new Error('교사용 열쇠를 만들 수 없습니다 (같은 UUID)');
  const hex = (uuidA + uuidB).replace(/-/g, '').toLowerCase();
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return toBase64Url(bytes);
}

// 서버 검사. stored: Script Properties의 TEACHER_KEY(없으면 null).
// - 서버에 열쇠가 한 번도 만들어지지 않았으면(이행, 9-1) 열쇠 없이 통과한다: { ok: true, open: true }
// - 서버의 값이 망가졌으면(모양이 틀림) 아무도 통과시키지 않는다(관리자가 메뉴로 다시 만든다)
// - 받은 열쇠의 모양이 틀리거나 값이 다르면 bad_key. 없음·모양·값을 구분하지 않는다
function verifyTeacherKey(given, stored) {
  if (stored === null || stored === undefined || stored === '') return { ok: true, open: true };
  if (!isTeacherKeyShape(stored)) return { ok: false, error: ERROR_BAD_KEY };
  if (!isTeacherKeyShape(given)) return { ok: false, error: ERROR_BAD_KEY };
  return constantTimeEqual(given, stored) ? { ok: true, open: false } : { ok: false, error: ERROR_BAD_KEY };
}

// 교사용 링크. serverUrl은 웹앱 주소(https://…/exec)
function buildTeacherLink(serverUrl, key) {
  if (!isWebAppUrl(serverUrl)) throw new Error('웹앱 주소가 올바르지 않습니다');
  if (!isTeacherKeyShape(key)) throw new Error('교사용 열쇠 형식이 맞지 않습니다');
  return `${serverUrl}?page=teacher&k=${key}`;
}

// 배포된 웹앱 주소 모양: https://script.google.com/…/exec (물음표·샵·공백 없음). /dev(시험 주소)는 받지 않는다.
function isWebAppUrl(url) {
  return typeof url === 'string' && url.length <= 300 && /^https:\/\/script\.google\.com\/[^\s?#]+\/exec$/.test(url);
}

// 화면: 주소의 열쇠(서버가 모양을 확인해 끼워 준 값, 없으면 '')와 이 기기에 기억된 열쇠로 쓸 열쇠를 고른다.
// required: 서버에 열쇠가 있는가(없으면 이행 중이라 열쇠 없이 쓴다).
// 결과 { state: 'ok', key, store } | { state: 'missing' }. store면 화면이 이 기기에 기억한다(주소의 열쇠가 새것일 때).
function resolvePageKey(urlKey, storedKey, required) {
  if (isTeacherKeyShape(urlKey)) return { state: 'ok', key: urlKey, store: urlKey !== storedKey, fromUrl: true };
  if (isTeacherKeyShape(storedKey)) return { state: 'ok', key: storedKey, store: false, fromUrl: false };
  if (!required) return { state: 'ok', key: '', store: false, fromUrl: false };
  return { state: 'missing' };
}

const KEY_MISSING_TEXT = '교사용 링크로 열어 주세요. 학교 관리자에게 링크를 받을 수 있습니다.';
const KEY_BAD_TEXT = '교사용 링크로 다시 열어 주세요. 링크가 바뀌었으면 학교 관리자에게 새 링크를 받아 주세요.';
const KEY_BOOKMARK_TEXT = '이 링크를 즐겨찾기(또는 홈 화면에 추가)해 두세요. 다음에도 이 링크로 열면 됩니다.';

function isBadKeyResult(result) {
  return Boolean(result) && result.ok === false && result.error === ERROR_BAD_KEY;
}

return { ERROR_BAD_KEY, TEACHER_KEY_LENGTH, isTeacherKeyShape, toBase64Url, makeTeacherKey, verifyTeacherKey, buildTeacherLink, isWebAppUrl, resolvePageKey, KEY_MISSING_TEXT, KEY_BAD_TEXT, KEY_BOOKMARK_TEXT, isBadKeyResult };
})();

const seatLayout_ = (() => {
// 자리 반영 (2026-12-27 결정, docs/design-seat-layout.md). 환경에 의존하지 않는 순수 함수.
// 교사용 웹에서 학생을 고를 때 번호순 칸 대신 교실 자리 모양으로 보여 준다. 자리표는 학급마다 하나이고, 교사 누구나 고친다.
//
// 자리표 한 개: { rows, cols, cells }
//   rows·cols: 1 이상 SEAT_MAX(12) 이하의 정수 (줄 수, 한 줄의 칸 수)
//   cells: 길이 rows*cols인 배열, 줄 우선. 값은 학생 번호(1~SEAT_MAX_NUMBER), 0(빈 자리), GAP(-1, 빈 공간: 통로·기둥 등 책상이 없는 곳).
//   한 줄(칸) 전체가 빈 공간이면 화면이 좁게 그려 통로처럼 보인다(2판, 2026-12-27).
//   기준 방향: 교탁이 위. 0번 줄이 교탁에 가장 가까운 앞줄이고, 0번 칸이 그림에서 왼쪽이다.
//   교탁을 아래로 보기(뒤집기)는 기기마다 고르는 보기 설정일 뿐이고 저장값은 바뀌지 않는다(180도 돌려 그린다).
// 저장(학교 서버 Script Properties, 학급마다 키 SEAT_<학년>_<반>): { v: 2, r, c, s: cells, n: names, at: ISO 시각 }
//   names: cells와 같은 길이. 학생이 앉은 자리에는 저장할 때 학생 시트의 이름 사본(앞 SEAT_NAME_MAX글자), 나머지는 ''.
//   명단이 바뀌어 그 번호에 다른 학생이 오면 화면이 '확인 필요'로 알린다. 1판 값({ v: 1 }, 번호만)도 읽는다(names: null).
// 응답(listStudents의 seats): { rows, cols, cells, names, savedAt } 또는 null(자리표 없음)

const SEAT_MAX = 12; // 줄·칸 최댓값 (통로도 칸 하나를 쓴다: 1인 6열 = 자리 6 + 통로 5)
const SEAT_MAX_NUMBER = 999; // 학생 번호 최댓값
const SEAT_MAX_STORED = 8000; // 저장 바이트(UTF-8) 상한. 속성 값 하나 9KB 안. 12x12를 꽉 채워도 약 6KB
const SEAT_NAME_MAX = 10; // 이름 사본 글자 수
const SEAT_VERSION = 2; // listStudents 응답의 seatsVersion (2판 서버 표시)
const GAP = -1; // 빈 공간
const KEY_PREFIX = 'SEAT_';
const KST_MS = 9 * 3600 * 1000;

const isInt = (v, lo, hi) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

// ---------- 검사·저장 ----------

// 화면이 보낸 자리표를 검사한다. 응답: { ok: true, value: { rows, cols, cells } } 또는 { ok: false, error: bad_seats | dup_seat }
// 빈 자리는 0 또는 null로 받아 0으로 맞춘다. 같은 번호가 두 자리에 있으면 dup_seat.
function validateLayout(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'bad_seats' };
  const { rows, cols, cells } = input;
  if (!isInt(rows, 1, SEAT_MAX) || !isInt(cols, 1, SEAT_MAX)) return { ok: false, error: 'bad_seats' };
  if (!Array.isArray(cells) || cells.length !== rows * cols) return { ok: false, error: 'bad_seats' };
  const seen = new Set();
  const out = [];
  for (const v of cells) {
    if (v === 0 || v === null) {
      out.push(0);
      continue;
    }
    if (v === GAP) {
      out.push(GAP);
      continue;
    }
    if (!isInt(v, 1, SEAT_MAX_NUMBER)) return { ok: false, error: 'bad_seats' };
    if (seen.has(v)) return { ok: false, error: 'dup_seat' };
    seen.add(v);
    out.push(v);
  }
  return { ok: true, value: { rows, cols, cells: out } };
}

// listStudents의 넷째 인자(자리표 바꾸기) 검사. 응답: { ok: true, seats: 자리표 | null(지우기) } 또는 { ok: false, error }
// 모양: { seats: { rows, cols, cells } } 저장, { seats: null } 지우기
function validateSeatChange(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change) || !('seats' in change)) return { ok: false, error: 'bad_request' };
  if (change.seats === null) return { ok: true, seats: null };
  const v = validateLayout(change.seats);
  return v.ok ? { ok: true, seats: v.value } : v;
}

// 저장 키 이름. 학년·반은 validateClassArgs를 지난 정수.
function seatKey(grade, klass) {
  return `${KEY_PREFIX}${grade}_${klass}`;
}

// 저장 키 이름 → { grade, class } 또는 null (이 기능의 키가 아니면 null)
function parseSeatKey(key) {
  const m = typeof key === 'string' ? /^SEAT_([1-9]\d{0,2})_([1-9]\d{0,2})$/.exec(key) : null;
  return m ? { grade: Number(m[1]), class: Number(m[2]) } : null;
}

// UTF-8 바이트 수 (Script Properties 한도는 바이트로 잰다)
function utf8Length(text) {
  let n = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 이름 사본 한 개: 앞뒤 공백을 지우고 안의 공백을 하나로, 앞 SEAT_NAME_MAX글자
function snapshotName(name) {
  const t = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  return [...t].slice(0, SEAT_NAME_MAX).join('');
}

// 저장할 때 붙이는 이름 사본(서버가 학생 시트로 만든다). students: 지금 명단 [{ number, name }]
// 학생이 앉은 자리는 그 번호 학생의 이름 사본, 명단에 없는 번호(숨긴 학생 등)·빈 자리·빈 공간은 ''.
function snapshotNames(layout, students) {
  const byNumber = new Map();
  for (const s of Array.isArray(students) ? students : []) if (s && !byNumber.has(s.number)) byNumber.set(s.number, s);
  return layout.cells.map((n) => (n > 0 && byNumber.has(n) ? snapshotName(byNumber.get(n).name) : ''));
}

function validNames(names, length) {
  return Array.isArray(names) && names.length === length && names.every((x) => typeof x === 'string' && [...x].length <= SEAT_NAME_MAX);
}

// 저장할 글자. 검사를 지난 자리표만 받는다. names가 없으면 모두 ''. 너무 길면 null (서버는 too_big으로 답한다).
function serializeLayout(layout, nowMs, names) {
  const n = validNames(names, layout.cells.length) ? names : layout.cells.map(() => '');
  const text = JSON.stringify({ v: 2, r: layout.rows, c: layout.cols, s: layout.cells, n, at: new Date(nowMs).toISOString() });
  return utf8Length(text) <= SEAT_MAX_STORED ? text : null;
}

// 저장값 → 응답 모양 { rows, cols, cells, names, savedAt } 또는 null (없거나 깨졌으면). 1판 값은 names: null
function parseStoredLayout(raw) {
  if (typeof raw !== 'string' || raw === '' || utf8Length(raw) > SEAT_MAX_STORED) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!data || (data.v !== 1 && data.v !== 2)) return null;
  const v = validateLayout({ rows: data.r, cols: data.c, cells: data.s });
  if (!v.ok) return null;
  if (data.v === 1 && v.value.cells.includes(GAP)) return null;
  let names = null;
  if (data.v === 2) {
    if (!validNames(data.n, v.value.cells.length)) return null;
    names = data.n.slice();
  }
  const savedAt = typeof data.at === 'string' && !Number.isNaN(Date.parse(data.at)) ? data.at : null;
  return { ...v.value, names, savedAt };
}

// ---------- 화면: 응답 읽기 ----------

// listStudents 응답의 seats 칸. 옛 서버(칸이 없음)는 supported: false라 화면은 자리 기능을 숨긴다.
// editable: 2판 서버(seatsVersion 2)인가. 옛 서버는 빈 공간·12칸을 거부하므로 화면은 편집 대신 업데이트를 안내한다.
// 응답: { supported, editable, layout: { rows, cols, cells, names, savedAt } | null }
function readSeatsField(result) {
  if (!result || typeof result !== 'object' || !('seats' in result)) return { supported: false, editable: false, layout: null };
  const editable = result.seatsVersion === SEAT_VERSION;
  if (result.seats === null) return { supported: true, editable, layout: null };
  const s = result.seats;
  const v = validateLayout(s);
  if (!v.ok) return { supported: true, editable, layout: null };
  const names = validNames(s.names, v.value.cells.length) ? s.names.slice() : null;
  return { supported: true, editable, layout: { ...v.value, names, savedAt: typeof s.savedAt === 'string' ? s.savedAt : null } };
}

// 저장 시각 안내: '3월 2일 저장' (한국 시간). 없거나 이상하면 ''
function savedLabel(savedAt) {
  const ms = typeof savedAt === 'string' ? Date.parse(savedAt) : NaN;
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms + KST_MS);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 저장`;
}

// ---------- 화면: 명단과 합치기 ----------

// 자리표와 학생 목록(번호·이름)을 합쳐 그릴 모양을 만든다.
// - 빈 공간(GAP) 칸은 gap: true. 한 줄(칸) 전체가 빈 공간이면 rowGap[i](colGap[j])가 true라 화면이 좁게 그린다(그리는 순서 기준).
// - 명단에 없는 번호(전학·숨김 등)가 든 자리는 빈 자리로 보인다(저장값은 그대로).
// - 이름 사본(layout.names)이 있고 그 번호 학생의 이름이 다르면 check: { name: 사본 } ('확인 필요'). 그 학생은 자리 없음으로 간다.
// - 자리가 없는 학생은 unplaced(번호 순)로 모은다. 화면은 이것을 '자리 없음'에 보인다.
// - flipped: 교탁을 아래로(180도 돌려) 그린다.
// 응답: { rows, cols, front, seats: [{ index, gap, student | null, check | null }] (그리는 순서), rowGap, colGap, unplaced, checks: 확인 필요 수 }
// index는 저장값(cells)의 자리 번호라서 편집 동작(placeNumber 등)에 그대로 쓴다.
function layoutView(layout, students, flipped) {
  const list = Array.isArray(students) ? students : [];
  const byNumber = new Map();
  for (const s of list) if (s && isInt(s.number, 1, Number.MAX_SAFE_INTEGER) && !byNumber.has(s.number)) byNumber.set(s.number, s);
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names : null;
  const placed = new Set();
  const total = layout.rows * layout.cols;
  const seats = [];
  let checks = 0;
  for (let i = 0; i < total; i++) {
    const index = flipped ? total - 1 - i : i;
    const n = layout.cells[index];
    if (n === GAP) {
      seats.push({ index, gap: true, student: null, check: null });
      continue;
    }
    let student = n > 0 && byNumber.has(n) && !placed.has(n) ? byNumber.get(n) : null;
    let check = null;
    if (student !== null && names !== null && names[index] !== '' && snapshotName(student.name) !== names[index]) {
      check = { name: names[index] };
      student = null;
      checks++;
    }
    if (student !== null) placed.add(n);
    seats.push({ index, gap: false, student, check });
  }
  const isGap = (r, c) => layout.cells[r * layout.cols + c] === GAP;
  const rowGap = [];
  for (let r = 0; r < layout.rows; r++) {
    let all = true;
    for (let c = 0; c < layout.cols; c++) if (!isGap(r, c)) all = false;
    rowGap.push(all);
  }
  const colGap = [];
  for (let c = 0; c < layout.cols; c++) {
    let all = true;
    for (let r = 0; r < layout.rows; r++) if (!isGap(r, c)) all = false;
    colGap.push(all);
  }
  if (flipped) { rowGap.reverse(); colGap.reverse(); }
  const unplaced = [...byNumber.values()].filter((s) => !placed.has(s.number)).sort((a, b) => a.number - b.number);
  return { rows: layout.rows, cols: layout.cols, front: flipped ? 'bottom' : 'top', seats, rowGap, colGap, unplaced, checks };
}

// ---------- 화면: 기본 자리표와 끌어 놓기 (3판, 2026-12-27) ----------
// 따로 여는 편집 화면은 없다. 고르는 화면의 자리 격자에서 학생을 끌어 다른 자리에 놓으면 바로 저장한다.

// 빈 자리표
function emptyLayout(rows, cols) {
  return { rows, cols, cells: new Array(rows * cols).fill(0) };
}

// 학생 번호(겹침 없이, 번호순)
function sortedNumbers(students) {
  const numbers = (Array.isArray(students) ? students : []).map((s) => s && s.number).filter((n) => isInt(n, 1, SEAT_MAX_NUMBER));
  return [...new Set(numbers)].sort((a, b) => a - b);
}

// 짝 3분단 한 줄: 짝 책상 2개 + 통로, 3번 (자리 6 + 통로 2 = 8칸)
const PAIRS = 'SS-SS-SS';

// 자리표가 없는 학급의 기본: 짝 3분단에 번호순, 앞줄 왼쪽부터. 줄 수 = 학생 수 ÷ 6 올림 (1~SEAT_MAX)
// 우리나라 중·고등학교 교실에서 가장 흔한 배치라 저장 없이도 교실 모양으로 바로 보인다.
function defaultLayout(students) {
  const numbers = sortedNumbers(students);
  const rows = Math.min(SEAT_MAX, Math.max(1, Math.ceil(numbers.length / 6)));
  const layout = emptyLayout(rows, PAIRS.length);
  let k = 0;
  layout.cells.forEach((_, i) => {
    if (PAIRS[i % PAIRS.length] === '-') layout.cells[i] = GAP;
    else if (k < numbers.length) layout.cells[i] = numbers[k++];
  });
  return layout;
}

// 자리가 없는 학생보다 빈 자리가 적으면 뒷줄을 더해 놓을 곳을 만든다(뒷줄의 자리·빈 공간 모양을 따른다, SEAT_MAX줄까지).
// 이름 사본(names)과 저장 시각(savedAt)은 그대로 이어 간다(더한 칸의 이름은 ''). 더할 필요가 없으면 받은 것을 그대로 돌려준다.
function growLayout(layout, students) {
  const view = layoutView(layout, students, false);
  const free = view.seats.filter((c) => !c.gap && c.student === null && c.check === null).length;
  let need = view.unplaced.length - free;
  if (need <= 0 || layout.rows >= SEAT_MAX) return layout;
  // 본뜰 줄: 모두 빈 공간(통로 줄)이 아닌 가장 뒷줄. 없으면 모두 자리
  let pattern = new Array(layout.cols).fill(0);
  for (let r = layout.rows - 1; r >= 0; r--) {
    const row = layout.cells.slice(r * layout.cols, (r + 1) * layout.cols);
    if (row.some((n) => n !== GAP)) { pattern = row.map((n) => (n === GAP ? GAP : 0)); break; }
  }
  const perRow = pattern.filter((n) => n !== GAP).length;
  const cells = layout.cells.slice();
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names.slice() : null;
  let rows = layout.rows;
  while (need > 0 && rows < SEAT_MAX) {
    cells.push(...pattern);
    if (names !== null) names.push(...pattern.map(() => ''));
    rows++;
    need -= perRow;
  }
  const out = { ...layout, rows, cells };
  if ('names' in layout) out.names = names;
  return out;
}

// 편집 전에 명단과 맞춰 저장할 수 있는 자리표로 만든다(이름 사본은 떼고, 저장할 때 서버가 다시 붙인다).
// - 명단에 없는 번호는 빈 자리로.
// - 이름 사본과 이름이 다른 자리('확인 필요'): 사본 이름의 학생이 명단에 딱 한 명이고 아직 자리가 없으면 그 학생을(번호가 바뀐 경우), 아니면 빈 자리로.
// 응답: { layout, fixed: 이름으로 다시 앉힌 수, cleared: 비운 확인 필요 자리 수 }
function resolveForEdit(layout, students) {
  const list = Array.isArray(students) ? students : [];
  const byNumber = new Map();
  const byName = new Map();
  for (const s of list) {
    if (!s || !isInt(s.number, 1, SEAT_MAX_NUMBER) || byNumber.has(s.number)) continue;
    byNumber.set(s.number, s);
    const key = snapshotName(s.name);
    byName.set(key, [...(byName.get(key) || []), s.number]);
  }
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names : null;
  const ok = (n, i) => n > 0 && byNumber.has(n) && (names === null || names[i] === '' || snapshotName(byNumber.get(n).name) === names[i]);
  const used = new Set(layout.cells.filter((n, i) => ok(n, i)));
  let fixed = 0;
  let cleared = 0;
  const cells = layout.cells.map((n, i) => {
    if (n === GAP || n === 0) return n;
    if (!byNumber.has(n)) return 0;
    if (ok(n, i)) return n;
    const cands = byName.get(names[i]) || [];
    if (cands.length === 1 && !used.has(cands[0])) {
      used.add(cands[0]);
      fixed++;
      return cands[0];
    }
    cleared++;
    return 0;
  });
  return { layout: { rows: layout.rows, cols: layout.cols, cells }, fixed, cleared };
}

// 번호를 자리(index)에 놓는다.
// - 이미 다른 자리에 있던 학생이면 옮기고, 놓는 자리에 있던 학생은 원래 자리로 바꿔 앉힌다(맞바꾸기).
// - '자리 없음'에서 온 학생이면 놓는 자리에 있던 학생이 '자리 없음'으로 간다.
// index가 범위 밖이거나 빈 공간이거나 번호가 이상하면 그대로 돌려준다.
function placeNumber(layout, number, index) {
  if (!isInt(number, 1, SEAT_MAX_NUMBER) || !isInt(index, 0, layout.cells.length - 1) || layout.cells[index] === GAP) return layout;
  const cells = layout.cells.slice();
  const from = cells.indexOf(number);
  if (from === index) return layout;
  const occupant = cells[index];
  cells[index] = number;
  if (from >= 0) cells[from] = occupant;
  return { rows: layout.rows, cols: layout.cols, cells };
}

// 번호를 자리에서 뺀다('자리 없음'으로). 없으면 그대로.
function removeNumber(layout, number) {
  if (!layout.cells.includes(number)) return layout;
  return { rows: layout.rows, cols: layout.cols, cells: layout.cells.map((n) => (n === number ? 0 : n)) };
}

// 끌어 놓기 한 번. shown: 화면에 그린 자리표(저장값 또는 기본, growLayout을 지난 것), target: 자리 index 또는 null('자리 없음'으로)
// 명단과 먼저 맞춘 뒤(resolveForEdit) 놓는다. 응답: { changed, layout: 저장할 { rows, cols, cells }, tidied: 명단이 바뀌어 정리한 자리 수 }
// 놓아도 자리가 그대로면(같은 자리, 빈 공간, 이미 자리 없음) changed: false이고 저장하지 않는다.
function dropStudent(shown, students, number, target) {
  const r = resolveForEdit(shown, students);
  const next = target === null ? removeNumber(r.layout, number) : placeNumber(r.layout, number, target);
  const changed = next !== r.layout && next.cells.some((n, i) => n !== r.layout.cells[i]);
  return { changed, layout: next, tidied: r.fixed + r.cleared };
}

// ---------- 화면: 기기별 보기 설정 (localStorage) ----------
// 학생 정보는 넣지 않는다. { flip: true | false }(교탁을 아래로) 뿐이다. 3판에서 번호순 보기를 없앴다(옛 값의 view는 무시한다).

const SEAT_PREFS_DEFAULT = Object.freeze({ flip: false });

function parseSeatPrefs(raw) {
  let data = null;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch (e) {
    data = null;
  }
  if (!data || typeof data !== 'object') return { ...SEAT_PREFS_DEFAULT };
  return { flip: data.flip === true };
}

function serializeSeatPrefs(prefs) {
  return JSON.stringify({ flip: !!(prefs && prefs.flip === true) });
}

// ---------- 화면: 오류 안내 ----------

const SEAT_ERRORS = {
  bad_seats: '자리표 모양이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  dup_seat: '한 학생이 두 자리에 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  too_big: '자리표가 너무 큽니다. 되돌리기를 눌러 주세요.',
  old_server: '학교 서버가 옛 버전이라 자리를 바꿀 수 없습니다. 학교 관리자에게 서버 업데이트를 부탁해 주세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 옮겨 주세요.',
  bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
  bad_request: '요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  not_ready: '학교 서버가 아직 준비되지 않았습니다(명단 시트가 없습니다). 관리자에게 알려 주세요.',
  server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 옮겨 주세요.',
};

// 저장 실패 안내. 서버 문구는 그대로 내보내지 않고 코드만 본다.
function describeSeatError(result) {
  const code = result && typeof result.error === 'string' ? result.error : '';
  return SEAT_ERRORS[code] || SEAT_ERRORS.server_error;
}

return { SEAT_MAX, SEAT_MAX_NUMBER, SEAT_MAX_STORED, SEAT_NAME_MAX, SEAT_VERSION, GAP, validateLayout, validateSeatChange, seatKey, parseSeatKey, utf8Length, snapshotName, snapshotNames, serializeLayout, parseStoredLayout, readSeatsField, savedLabel, layoutView, emptyLayout, defaultLayout, growLayout, resolveForEdit, placeNumber, removeNumber, dropStudent, SEAT_PREFS_DEFAULT, parseSeatPrefs, serializeSeatPrefs, describeSeatError };
})();

const schedule_ = (() => {
// 예약 호출(2026-12-27 결정, docs/design-scheduled-call.md)의 순수 로직. 시트·Script Properties·캐시는 읽지 않는다.
// - 예약은 오늘(한국 시간) 안에서만: 'N교시 시작'(종 시간, core/bell.js) 또는 'HH:MM'.
// - 예약은 호출 시트가 아니라 학교 서버의 Script Properties에 한 건에 키 하나(SCHED_<호출ID>)로 둔다.
//   보낼 시각이 지나면 서버(보드 폴링·교사 상태 조회·정리 작업 중 먼저 온 것)가 호출 시트에 보통 호출로 옮긴다(풀어 주기).
//   순번은 풀어 줄 때 정한다. 그래서 보드의 커서(마지막 순번)보다 언제나 크고, 보드가 건너뛰지 않는다.
// - 풀어 주기 전 상태는 '예약'(SCHEDULED)뿐이다. 보드가 받았다는 뜻이 아니다(절대 규칙 8).
const { normalizeHm, hmToMin, parseStored } = bell_;
const { STATUS } = state_;

const SCHEDULE_STATUS = Object.freeze({ SCHEDULED: 'SCHEDULED', CANCELED: 'CANCELED' });
const KEY_PREFIX = 'SCHED_';
const MAX_PENDING = 30; // 학교 전체에서 기다리는 예약 수 한도
const STORE_VERSION = 1;

const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const ID_RE = /^[0-9a-f]{32}$/;
const toMs = (iso) => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const addSeconds = (iso, sec) => new Date(Date.parse(iso) + sec * 1000).toISOString();

// 그날 한국 시간 0시(ms)
function kstDayStartMs(nowMs) {
  return Math.floor((nowMs + KST_MS) / DAY_MS) * DAY_MS - KST_MS;
}

// 한국 시간 'HH:MM' (분 단위)
function kstHm(iso) {
  const ms = toMs(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + KST_MS);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

// 오늘 아직 시작하지 않은 교시: [{ period, start }]. 종 시간이 없으면 빈 배열.
//   bells: { periods: [{ start, end }] } (boardBells·listClasses 응답 모양) 또는 null
function remainingPeriods(bells, nowIso) {
  const nowMs = toMs(nowIso);
  if (!bells || !Array.isArray(bells.periods) || !Number.isFinite(nowMs)) return [];
  const day = kstDayStartMs(nowMs);
  const out = [];
  bells.periods.forEach((p, i) => {
    const min = hmToMin(p && p.start);
    if (min === null) return;
    if (day + min * 60000 > nowMs) out.push({ period: i + 1, start: normalizeHm(p.start) });
  });
  return out;
}

// 예약 시각 풀기. at: { period: N } 또는 { time: 'HH:MM' }. bells: remainingPeriods와 같은 모양 또는 null.
// 성공: { ok: true, at(ISO), label }   label: '3교시 시작(10:50)' / '14:30'
// 실패: bad_at(모양이 틀림) | no_bells(종 시간이 없는데 교시로 예약) | bad_period(없는 교시) | past_time(지금이거나 지난 시각, 오늘 안만 된다)
function resolveAt(at, nowIso, bells) {
  const nowMs = toMs(nowIso);
  if (!at || typeof at !== 'object' || Array.isArray(at) || !Number.isFinite(nowMs)) return { ok: false, error: 'bad_at' };
  const day = kstDayStartMs(nowMs);
  let min;
  let label;
  if (at.period !== undefined && at.time === undefined) {
    if (!bells || !Array.isArray(bells.periods) || bells.periods.length === 0) return { ok: false, error: 'no_bells' };
    const n = at.period;
    if (!Number.isInteger(n) || n < 1 || n > bells.periods.length) return { ok: false, error: 'bad_period' };
    min = hmToMin(bells.periods[n - 1].start);
    if (min === null) return { ok: false, error: 'bad_period' };
    label = `${n}교시 시작(${normalizeHm(bells.periods[n - 1].start)})`;
  } else if (at.time !== undefined && at.period === undefined) {
    const hm = typeof at.time === 'string' && /^\d{1,2}:\d{2}$/.test(at.time.trim()) ? normalizeHm(at.time) : null;
    if (hm === null) return { ok: false, error: 'bad_at' };
    min = hmToMin(hm);
    label = hm;
  } else {
    return { ok: false, error: 'bad_at' };
  }
  const ms = day + min * 60000;
  if (ms <= nowMs) return { ok: false, error: 'past_time' };
  return { ok: true, at: new Date(ms).toISOString(), label };
}

// 종 시간 저장 글자(Script Properties BELL_SCHEDULE) → resolveAt이 받는 모양 또는 null
function bellsFromStored(stored) {
  const s = parseStored(stored);
  return s ? { periods: s.periods } : null;
}

// ---------- 저장 ----------

const entryKey = (id) => KEY_PREFIX + id;
function idFromKey(key) {
  if (typeof key !== 'string' || !key.startsWith(KEY_PREFIX)) return null;
  const id = key.slice(KEY_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

// 새 예약. value: validateCallRequest가 통과시킨 값. resolved: resolveAt의 성공 값.
function buildEntry({ value, id, resolved, now }) {
  return {
    v: STORE_VERSION, id, at: resolved.at, label: resolved.label, createdAt: now,
    sender: value.sender, grade: value.grade, class: value.class, type: value.type, number: value.number,
    name: value.name, message: value.message, place: value.place, canceled: false,
  };
}

function serializeEntry(e) {
  return JSON.stringify(e);
}

// 저장 글자 → 예약 또는 null(깨짐). 키의 ID와 안의 ID가 다르면 깨진 것으로 본다.
function parseEntry(key, raw) {
  const id = idFromKey(key);
  if (id === null || typeof raw !== 'string' || raw === '') return null;
  let o;
  try { o = JSON.parse(raw); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || o.v !== STORE_VERSION || o.id !== id) return null;
  if (!Number.isFinite(toMs(o.at)) || !Number.isInteger(o.grade) || !Number.isInteger(o.class)) return null;
  if (o.type !== 'STUDENT' && o.type !== 'CLASS') return null;
  const str = (v) => (typeof v === 'string' ? v : '');
  return {
    v: STORE_VERSION, id, at: o.at, label: str(o.label), createdAt: str(o.createdAt),
    sender: str(o.sender), grade: o.grade, class: o.class, type: o.type,
    number: o.type === 'STUDENT' && Number.isInteger(o.number) ? o.number : null,
    name: str(o.name), message: str(o.message), place: str(o.place), canceled: o.canceled === true,
  };
}

const pending = (entries) => entries.filter((e) => !e.canceled);

function pendingCount(entries) {
  return pending(entries).length;
}

// 가장 이른 기다리는 예약 시각(ISO) 또는 null. 캐시(SCHED_NEXT)에 두어 보드 폴링이 Script Properties를 매번 읽지 않게 한다.
function nextAt(entries) {
  let best = null;
  for (const e of pending(entries)) if (best === null || toMs(e.at) < toMs(best)) best = e.at;
  return best;
}

// 캐시 값(가장 이른 시각 또는 'none')을 보고 풀어 줄 때가 됐는지. 캐시가 없거나 깨졌으면 true(확인해 본다).
const NEXT_NONE = 'none';
function mayBeDue(cached, nowIso) {
  if (cached === NEXT_NONE) return false;
  const ms = toMs(cached);
  if (!Number.isFinite(ms)) return true;
  return ms <= toMs(nowIso);
}

// 정리 계획: { release: [기다리던 예약 중 시각이 된 것(시각 순)], drop: [지울 키] }
//   취소한 예약은 예약 시각 + 만료 시간이 지나면 지운다(그때까지는 보낸 교사의 화면이 '예약 취소'를 받아 갈 수 있다).
function planDue(entries, nowIso, config) {
  const nowMs = toMs(nowIso);
  const release = pending(entries).filter((e) => toMs(e.at) <= nowMs).sort((a, b) => toMs(a.at) - toMs(b.at) || (a.id < b.id ? -1 : 1));
  const drop = entries.filter((e) => e.canceled && nowMs > toMs(e.at) + config.CALL_TTL_SEC * 1000).map((e) => entryKey(e.id));
  return { release, drop };
}

// 풀어 줄 때 호출 시트에 쓸 기록. 호출ID는 예약 때와 같다(교사 화면이 같은 ID로 상태를 이어 본다).
// 생성시각은 실제로 풀어 준 시각, 만료시각은 예약 시각 + CALL_TTL_SEC. 이미 지났으면(보드도 교사 화면도 없어 늦게 풀림) 만료로 쓴다.
function releaseRecord(entry, { seq, now, config }) {
  const expiresAt = addSeconds(entry.at, config.CALL_TTL_SEC);
  return {
    seq, id: entry.id, createdAt: now, expiresAt,
    sender: entry.sender, grade: entry.grade, class: entry.class, type: entry.type, number: entry.number,
    name: entry.name, message: entry.message, place: entry.place,
    status: toMs(now) > toMs(expiresAt) ? STATUS.EXPIRED : STATUS.ACCEPTED,
    receivedAt: '', displayedAt: '', displayState: '',
  };
}

// 교사용 웹의 예약 목록(기다리는 것만, 시각 순). 메시지·장소는 넣지 않는다.
function teacherList(entries) {
  return pending(entries)
    .sort((a, b) => toMs(a.at) - toMs(b.at))
    .map((e) => ({ id: e.id, at: e.at, label: e.label, sender: e.sender, grade: e.grade, class: e.class, type: e.type, number: e.number, name: e.name }));
}

// getCallStatuses에서 호출 시트에 없는 ID의 상태: [{ id, status: SCHEDULED | CANCELED, at }]
function scheduledStatuses(entries, ids) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out = [];
  for (const id of ids) {
    const e = byId.get(id);
    if (e) out.push({ id, status: e.canceled ? SCHEDULE_STATUS.CANCELED : SCHEDULE_STATUS.SCHEDULED, at: e.at });
  }
  return out;
}

// 취소: 본문을 지우고 표시만 남긴다. 이미 취소했으면 그대로.
function cancelEntry(entry) {
  return { ...entry, canceled: true, name: '', message: '', place: '' };
}

// 예약 취소 주인 확인 (2026-12-27 사용자 결정): 교사용 웹에서 지금 고른 선생님 이름이 예약한 선생님 이름과 같을 때만 취소한다.
// 이름은 호출 요청의 보낸 사람 검사(core/call.js)와 같이 앞뒤 공백을 지우고 안의 연속 공백을 하나로 맞춰 비교한다.
// 가입이 없으므로 인증이 아니다: 다른 이름을 고르면 누구나 취소할 수 있다. 실수로 남의 예약을 지우지 않게 하는 예의 확인이다.
function normalizeSender(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}
function isOwnSchedule(item, sender) {
  const mine = normalizeSender(sender);
  return mine !== '' && item !== null && typeof item === 'object' && normalizeSender(item.sender) === mine;
}

// 화면용: 서버 오류 코드 → 안내 (예약·취소에서만 나는 것)
function describeScheduleError(error) {
  const texts = {
    bad_at: '예약 시각이 올바르지 않습니다. 교시를 고르거나 09:00처럼 시각을 넣어 주세요.',
    no_bells: '이 학교는 교시 시간이 설정되지 않아 교시로 예약할 수 없습니다. 시각으로 예약하세요.',
    bad_period: '그 교시는 없습니다. 교시를 다시 고르세요.',
    past_time: '이미 지난 시각입니다. 오늘 안의 앞으로 시각만 예약할 수 있습니다.',
    too_many_scheduled: `기다리는 예약이 너무 많습니다(학교 전체 ${MAX_PENDING}건). 지난 예약이 나간 뒤 다시 예약하세요.`,
    already_sent: '이미 보낸 호출이라 취소할 수 없습니다. 최근 호출에서 상태를 확인하세요.',
    not_found: '그 예약을 찾을 수 없습니다. 이미 취소됐을 수 있습니다.',
    bad_id: '예약을 알 수 없습니다. 화면을 새로 고치세요.',
    not_owner: '예약한 선생님만 취소할 수 있습니다.',
  };
  return texts[error] != null ? texts[error] : null;
}

// 교사용 웹 예약 목록 한 줄: { title: '10:30 · 1학년 2반 3번 별하율', meta: '가명교사 선생님 예약' }
function scheduleRowView(item) {
  const i = item && typeof item === 'object' ? item : {};
  const where = `${i.grade}학년 ${i.class}반`;
  const who = i.type === 'STUDENT' ? `${where} ${i.number}번 ${typeof i.name === 'string' ? i.name : ''}`.trim() : `${where} 전체`;
  const when = typeof i.label === 'string' && /교시/.test(i.label) ? i.label : kstHm(i.at);
  const sender = typeof i.sender === 'string' && i.sender !== '' ? `${i.sender} 선생님 예약` : '예약';
  return { title: `${when} · ${who}`, meta: sender };
}

// 교사용 웹에서 받은 예약 목록을 믿을 만한 것만 남긴다
function shapeScheduleList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && typeof x.id === 'string' && ID_RE.test(x.id) && Number.isFinite(toMs(x.at)) && Number.isInteger(x.grade) && Number.isInteger(x.class));
}

return { SCHEDULE_STATUS, KEY_PREFIX, MAX_PENDING, STORE_VERSION, kstDayStartMs, kstHm, remainingPeriods, resolveAt, bellsFromStored, entryKey, idFromKey, buildEntry, serializeEntry, parseEntry, pendingCount, nextAt, NEXT_NONE, mayBeDue, planDue, releaseRecord, teacherList, scheduledStatuses, cancelEntry, normalizeSender, isOwnSchedule, describeScheduleError, scheduleRowView, shapeScheduleList };
})();

const handoverBundle_ = (() => {
// 데이터 이전 묶음 (docs/design-handover.md 2-1, 10장 2단계).
// 학교 서버 하나의 "옮길 값"을 한 덩어리로 만들고(buildBundle), 받은 덩어리를 검사하고(validateBundle),
// 새 서버에 무엇을 어떻게 쓸지 계획한다(planRestore). 백업 파일(3단계)과 다른 계정으로 옮기기(4단계)가 같은 묶음을 쓴다.
//
// 규칙
// - 넣는 것은 허용 목록(PROP_KEYS, PROP_PREFIXES)뿐이다. 목록에 없는 Script Properties는 모르는 값이라 넣지 않는다(새 서버가 스스로 만드는 값, 캐시성 값 포함).
// - 호출 탭(호출 기록)은 넣지 않는다(설계 4-5). 대신 옛 서버의 마지막 순번(lastSeq)을 실어 새 서버가 그 다음부터 순번을 매기게 한다(SEQ_FLOOR).
// - 예약 호출(SCHED_*)은 오늘 안의 것이라 옮기기(kind 'handover')에만 넣고 백업 파일(kind 'backup')에는 넣지 않는다.
// - 끝난 수업 링크(CLASS_LINK_*)는 넣지 않는다.
// - 받은 묶음은 믿지 않는다: 모양·버전·크기·키 이름·값 모양을 모두 다시 본다. 서버도 쓰기 전에 다시 검사한다.
// - 시계(now)와 다른 모듈의 판단(공지 번호 등)은 인자로 받거나 import한 순수 함수만 쓴다.
const { isTeacherKeyShape } = teacherKey_;
const { parseLinkKey, parseStoredLink, isActiveLink } = classLink_;
const { parseSeatKey, utf8Length } = seatLayout_;
const { idFromKey } = schedule_;
const { nextNoticeRev, validNoticeRev } = notice_;
const { parseLog } = pairing_;

const BUNDLE_FORMAT = 'chilpari-handover';
const BUNDLE_VERSION = 1;
const BUNDLE_MAX_BYTES = 1000000; // 묶음 JSON의 최대 바이트(UTF-8). 학생 3000명 + 속성 전부(Script Properties 전체 한도 500KB)도 넉넉히 들어간다
const MAX_STUDENTS = 5000;
const STUDENT_CELL_MAX = 40; // 학생 탭 한 칸의 최대 글자 수(이름 포함)
const PROP_VALUE_MAX_BYTES = 9216; // Script Properties 값 하나의 한도(9KB)
const KINDS = Object.freeze(['backup', 'handover']);

// 옮기는 Script Properties (설계 2-1 표의 "옮김"). 값 모양 검사는 PROP_CHECK
const PROP_KEYS = Object.freeze([
  'TEACHER_KEY',
  'BOARD_TOKEN',
  'BOARD_TOKEN_HASH',
  'PAIR_LOG',
  'DIRECTORY_CODE',
  'DIRECTORY_NAME',
  'DIRECTORY_SECRET',
  'NEIS_SCHOOL_CODE',
  'NEIS_OFFICE_CODE',
  'NEIS_SCHOOL_KIND',
  'NEIS_API_KEY',
  'SCHOOL_INFO_OFF',
  'BELL_SCHEDULE',
  'NOTICES',
  'NOTICE_REV',
  'SCREEN_UPDATE',
]);

// 학급·호출마다 하나인 키: 키 이름 검사 함수
const PROP_PREFIXES = Object.freeze({
  CLASS_LINK_: (k) => parseLinkKey(k) !== null,
  SEAT_: (k) => parseSeatKey(k) !== null,
  SCHED_: (k) => idFromKey(k) !== null,
});

// 새 서버가 스스로 만드는 값과 캐시성 값: 옮기지 않고, 덮어쓸 때 새 서버의 것도 지운다(옛 학교의 캐시가 남지 않게)
const DROP_ON_RESTORE_KEYS = Object.freeze(['NEIS_LAST_GOOD']);
const DROP_ON_RESTORE_PREFIXES = Object.freeze(['NEIS_LG_TT_']);

// 이 서버 자신의 값: 옮기지 않고 덮어쓸 때도 건드리지 않는다
//   WEB_APP_URL, TEACHER_LINK_SHOWN, RELEASE_*, DIR_NONCE, LAST_BACKUP_AT, BACKUP_REMIND_AT, SEQ_FLOOR(계획이 따로 정한다)

const HEX64 = /^[0-9a-f]{64}$/;
const PROP_CHECK = Object.freeze({
  TEACHER_KEY: (v) => isTeacherKeyShape(v),
  BOARD_TOKEN: (v) => HEX64.test(v),
  BOARD_TOKEN_HASH: (v) => HEX64.test(v),
  DIRECTORY_CODE: (v) => /^\d{7}$/.test(v),
  DIRECTORY_SECRET: (v) => /^[0-9a-f]{64}$/.test(v),
  NEIS_SCHOOL_CODE: (v) => /^\d{7}$/.test(v),
  NEIS_OFFICE_CODE: (v) => /^[A-Z]\d{2}$/.test(v),
  NOTICE_REV: (v) => validNoticeRev(v),
  SCHOOL_INFO_OFF: (v) => v === '1',
});

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 이 키를 옮기나. kind: 'backup' | 'handover'
function isBundleKey(key, kind) {
  if (typeof key !== 'string') return false;
  if (PROP_KEYS.includes(key)) return true;
  for (const prefix of Object.keys(PROP_PREFIXES)) {
    if (key.startsWith(prefix)) {
      if (prefix === 'SCHED_' && kind !== 'handover') return false;
      return PROP_PREFIXES[prefix](key);
    }
  }
  return false;
}

// 덮어쓸 때 새 서버에서 지울 키인가(옮기는 이름공간 + 캐시성 값). 새 서버 자신의 값(WEB_APP_URL 등)은 false
function isReplacedKey(key) {
  if (typeof key !== 'string') return false;
  if (PROP_KEYS.includes(key) || DROP_ON_RESTORE_KEYS.includes(key)) return true;
  if (DROP_ON_RESTORE_PREFIXES.some((p) => key.startsWith(p))) return true;
  return Object.keys(PROP_PREFIXES).some((p) => key.startsWith(p) && PROP_PREFIXES[p](key));
}

// 학생 탭 한 줄(학년·반·번호·이름·표시여부)을 글자 5개로. 시트에서 읽은 숫자·날짜도 글자로 바꾼다
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return typeof v === 'string' ? v.trim() : '';
}

// 묶음 만들기 (옛 서버). 결과: 묶음 객체
//   props: Script Properties 전체 { 키: 값 } (허용 목록만 골라 넣는다)
//   studentRows: 학생 탭의 데이터 줄(머리글 제외) 배열
//   lastSeq: 호출 탭 마지막 순번(없으면 0)
//   now: ISO 시각, serverVersion: 'x.y.z'
function buildBundle({ kind, props, studentRows, lastSeq, now, serverVersion }) {
  if (!KINDS.includes(kind)) throw new Error('kind는 backup 또는 handover입니다');
  const nowMs = Date.parse(now);
  const picked = {};
  for (const key of Object.keys(props || {}).sort()) {
    const value = props[key];
    if (typeof value !== 'string' || !isBundleKey(key, kind)) continue;
    if (key.startsWith('CLASS_LINK_')) {
      const link = parseStoredLink(value);
      if (!link || !isActiveLink(link, nowMs)) continue; // 끝난 수업 링크는 빼낸다
    }
    picked[key] = value;
  }
  const students = [];
  for (const row of studentRows || []) {
    if (!Array.isArray(row)) continue;
    const cells = [0, 1, 2, 3, 4].map((i) => cellText(row[i]));
    if (cells.every((c) => c === '')) continue; // 빈 줄은 건너뛴다
    students.push(cells);
  }
  const seq = Number(lastSeq);
  return {
    format: BUNDLE_FORMAT,
    v: BUNDLE_VERSION,
    kind,
    at: new Date(nowMs).toISOString(),
    serverVersion: typeof serverVersion === 'string' ? serverVersion : '',
    school: typeof picked.DIRECTORY_NAME === 'string' ? picked.DIRECTORY_NAME : '',
    lastSeq: Number.isInteger(seq) && seq > 0 ? seq : 0,
    students,
    props: picked,
  };
}

// 받은 묶음 검사. raw: 객체 또는 JSON 글자
// 결과: { ok: true, bundle } 또는 { ok: false, error: 'not_bundle'|'newer'|'unsupported'|'too_big'|'shape', detail? }
function validateBundle(raw) {
  let text = null;
  let obj = raw;
  if (typeof raw === 'string') {
    text = raw;
    if (utf8Length(text) > BUNDLE_MAX_BYTES) return { ok: false, error: 'too_big' };
    try {
      obj = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: 'not_bundle' };
    }
  }
  if (!isPlainObject(obj) || obj.format !== BUNDLE_FORMAT) return { ok: false, error: 'not_bundle' };
  if (!Number.isInteger(obj.v)) return { ok: false, error: 'unsupported' };
  if (obj.v > BUNDLE_VERSION) return { ok: false, error: 'newer' };
  if (obj.v < 1) return { ok: false, error: 'unsupported' };
  if (text === null) {
    let size;
    try {
      size = utf8Length(JSON.stringify(obj));
    } catch (e) {
      return { ok: false, error: 'shape', detail: 'json' };
    }
    if (size > BUNDLE_MAX_BYTES) return { ok: false, error: 'too_big' };
  }
  const bad = (detail) => ({ ok: false, error: 'shape', detail });
  if (!KINDS.includes(obj.kind)) return bad('kind');
  if (typeof obj.at !== 'string' || Number.isNaN(Date.parse(obj.at))) return bad('at');
  if (typeof obj.school !== 'string' || obj.school.length > 60) return bad('school');
  if (obj.serverVersion !== undefined && (typeof obj.serverVersion !== 'string' || obj.serverVersion.length > 20)) return bad('serverVersion');
  if (!Number.isInteger(obj.lastSeq) || obj.lastSeq < 0) return bad('lastSeq');
  if (!Array.isArray(obj.students) || obj.students.length > MAX_STUDENTS) return bad('students');
  for (const row of obj.students) {
    if (!Array.isArray(row) || row.length !== 5 || !row.every((c) => typeof c === 'string' && c.length <= STUDENT_CELL_MAX)) return bad('students');
  }
  if (!isPlainObject(obj.props)) return bad('props');
  for (const key of Object.keys(obj.props)) {
    const value = obj.props[key];
    if (!isBundleKey(key, obj.kind)) return bad('props');
    if (typeof value !== 'string' || utf8Length(value) > PROP_VALUE_MAX_BYTES) return bad('props');
    const check = PROP_CHECK[key];
    if (check && !check(value)) return bad('props');
  }
  return {
    ok: true,
    bundle: { format: obj.format, v: obj.v, kind: obj.kind, at: obj.at, serverVersion: obj.serverVersion || '', school: obj.school, lastSeq: obj.lastSeq, students: obj.students.map((r) => [...r]), props: { ...obj.props } },
  };
}

// 미리보기 숫자(학생 정보 없음): 학교 이름, 백업한 시각, 학생 수, 반 수, 연결 기록이 있는 칠판(학급) 수, 자리표·공지 유무, 교사용 열쇠·칠판 토큰 유무
function summarizeBundle(bundle) {
  const classes = new Set();
  let students = 0;
  for (const r of bundle.students) {
    if (r[3] === '') continue;
    students++;
    classes.add(r[0] + '-' + r[1]);
  }
  const boards = new Set(parseLog(bundle.props.PAIR_LOG).filter((l) => l.result === 'approved').map((l) => l.grade + '-' + l.class));
  const keys = Object.keys(bundle.props);
  let notices = 0;
  try {
    const list = JSON.parse(bundle.props.NOTICES || '[]');
    notices = Array.isArray(list) ? list.length : 0;
  } catch (e) {
    notices = 0;
  }
  return {
    school: bundle.school,
    at: bundle.at,
    students,
    classes: classes.size,
    boards: boards.size,
    seats: keys.filter((k) => k.startsWith('SEAT_')).length,
    links: keys.filter((k) => k.startsWith('CLASS_LINK_')).length,
    notices,
    bells: typeof bundle.props.BELL_SCHEDULE === 'string',
    teacherKey: isTeacherKeyShape(bundle.props.TEACHER_KEY),
    boardToken: HEX64.test(bundle.props.BOARD_TOKEN || ''),
    registered: typeof bundle.props.DIRECTORY_CODE === 'string',
  };
}

// 새 서버에 쓸 계획 (서버는 이 계획대로만 쓴다)
//   bundle: validateBundle을 지난 묶음
//   current: { props: 새 서버의 Script Properties 전체, students: 지금 학생 탭에 이름이 있는 줄 수 }
//   nowMs
// 결과 {
//   needsConfirm: 새 서버에 이미 명단이나 열쇠·토큰·학교 등록이 있어 덮어쓰기 확인이 필요한가,
//   overwrites: 덮어쓰게 되는 것 이름들(확인 문구용),
//   studentRows: 학생 탭에 쓸 줄(이름 칸은 서버가 작은따옴표를 붙인다),
//   setProps: { 키: 값 }, deleteProps: [키], seqFloor: 정수
// }
function planRestore(bundle, current, nowMs) {
  const props = (current && current.props) || {};
  const studentCount = Number(current && current.students) || 0;
  const overwrites = [];
  if (studentCount > 0) overwrites.push('학생 명단 ' + studentCount + '명');
  if (isTeacherKeyShape(props.TEACHER_KEY)) overwrites.push('교사용 링크 열쇠');
  if (typeof props.BOARD_TOKEN_HASH === 'string' || typeof props.BOARD_TOKEN === 'string') overwrites.push('칠판 토큰');
  if (typeof props.DIRECTORY_CODE === 'string') overwrites.push('학교 등록');
  const otherKeys = Object.keys(props).filter((k) => isReplacedKey(k) && !['TEACHER_KEY', 'BOARD_TOKEN', 'BOARD_TOKEN_HASH', 'DIRECTORY_CODE', 'DIRECTORY_NAME', 'DIRECTORY_SECRET', 'NOTICE_REV'].includes(k) && !DROP_ON_RESTORE_KEYS.includes(k) && !DROP_ON_RESTORE_PREFIXES.some((p) => k.startsWith(p)));
  if (otherKeys.length > 0) overwrites.push('설정(공지·자리·종 시간 등) ' + otherKeys.length + '개');

  const setProps = {};
  for (const [k, v] of Object.entries(bundle.props)) {
    if (k === 'NOTICE_REV') continue;
    setProps[k] = v;
  }
  // 공지 번호는 옛 값과 새 서버의 값보다 크게 하나 올린다: 칠판이 새 서버에서 공지를 다시 받는다(설계 4-2)
  const revs = [bundle.props.NOTICE_REV, props.NOTICE_REV].filter((r) => validNoticeRev(r));
  const prevRev = revs.reduce((a, b) => (a === null || parseInt(b, 36) > parseInt(a, 36) ? b : a), null);
  setProps.NOTICE_REV = nextNoticeRev(prevRev, nowMs);

  const deleteProps = Object.keys(props).filter((k) => isReplacedKey(k) && !(k in setProps)).sort();
  const floorNow = parseSeqFloor(props.SEQ_FLOOR);
  return {
    needsConfirm: overwrites.length > 0,
    overwrites,
    studentRows: bundle.students.map((r) => [...r]),
    setProps,
    deleteProps,
    seqFloor: Math.max(floorNow, bundle.lastSeq),
  };
}

// Script Properties SEQ_FLOOR 읽기: 0 이상 정수, 아니면 0
function parseSeqFloor(raw) {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : 0;
}

// 덮어쓰기 확인 문구
function overwriteConfirmText(plan) {
  return '가져오면 지금 이 시트의 명단과 설정을 덮어씁니다: ' + plan.overwrites.join(', ') + '. 계속할까요?';
}

const BUNDLE_ERROR_TEXT = Object.freeze({
  not_bundle: '칠팔이 데이터가 아닙니다.',
  newer: '더 새 칠팔이에서 만든 데이터입니다. 이 시트의 칠팔이를 먼저 서버 업데이트해 주세요.',
  unsupported: '이 칠팔이가 읽을 수 없는 형식입니다.',
  too_big: '데이터가 너무 큽니다.',
  shape: '데이터 모양이 맞지 않습니다. 파일이 손상됐을 수 있습니다.',
});

// ---- 백업 알림 (설계 6-4) ----
// 시트를 열 때 마지막 백업이 180일을 넘었거나 한 번도 없으면 한 달에 한 번 알린다. 명단이 없는 시트(아직 쓰지 않는 서버)에는 알리지 않는다.
// 값은 Script Properties의 ms 글자: LAST_BACKUP_AT(받은 때), BACKUP_REMIND_AT(마지막으로 알린 때). 학교 서버 안에서만 정한다.
const BACKUP_REMIND_DAYS = 180;
const BACKUP_REMIND_EVERY_DAYS = 30;
const BACKUP_REMIND_NOTICE = Object.freeze({
  title: '칠팔이 백업',
  message: '칠팔이 백업 파일을 받아 둔 지 오래됐습니다. 칠팔이 > 데이터 이전 > 백업 파일',
});
const DAY_MS = 86400000;
const msOf = (raw) => (typeof raw === 'string' && /^\d{1,16}$/.test(raw) ? Number(raw) : null);

function needsBackupReminder({ lastBackupAt, remindedAt, students, nowMs }) {
  if (!(Number(students) > 0)) return false;
  const reminded = msOf(remindedAt);
  if (reminded !== null && nowMs - reminded < BACKUP_REMIND_EVERY_DAYS * DAY_MS) return false;
  const last = msOf(lastBackupAt);
  return last === null || nowMs - last >= BACKUP_REMIND_DAYS * DAY_MS;
}

// 창에 보일 마지막 백업 문구
function lastBackupLabel(lastBackupAt, nowMs) {
  const last = msOf(lastBackupAt);
  if (last === null) return '아직 백업 파일을 받은 적이 없습니다.';
  const days = Math.max(0, Math.floor((nowMs - last) / DAY_MS));
  const d = new Date(last + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return '마지막 백업: ' + d + (days === 0 ? ' (오늘)' : ' (' + days + '일 전)');
}

return { BUNDLE_FORMAT, BUNDLE_VERSION, BUNDLE_MAX_BYTES, MAX_STUDENTS, STUDENT_CELL_MAX, PROP_VALUE_MAX_BYTES, KINDS, PROP_KEYS, PROP_PREFIXES, DROP_ON_RESTORE_KEYS, DROP_ON_RESTORE_PREFIXES, isBundleKey, isReplacedKey, buildBundle, validateBundle, summarizeBundle, planRestore, parseSeqFloor, overwriteConfirmText, BUNDLE_ERROR_TEXT, BACKUP_REMIND_DAYS, BACKUP_REMIND_EVERY_DAYS, BACKUP_REMIND_NOTICE, needsBackupReminder, lastBackupLabel };
})();

const handoverMove_ = (() => {
// 데이터 이전 ② 다른 계정으로 옮기기 / 쓰던 칠팔이 가져오기 (docs/design-handover.md 4장, 5장, 10장 4·5단계).
// 옛 서버가 이전 코드(<옛 주소>#mv=<비밀>)를 내고, 새 서버가 그 코드로 옛 서버의 doPost `handover`(peek → take → done)를 불러 데이터를 직접 가져온다.
// 가져가기가 끝나면 옛 서버는 옮김 상태(MOVED_TO)가 되어 교사 함수·칠판 폴링·승인 화면에 새 주소를 알려 준다.
// 칠판 앱은 새 서버가 같은 칠판 토큰을 가졌는지 토큰을 보내지 않고 확인한 뒤(`boardKnow`, HMAC) 새 주소로 옮겨 간다.
// 이 파일은 그 규칙(코드 수명·옮김 상태·넘겨 주기 조각·boardKnow 글)만 담은 순수 함수다. 시계는 인자로 받는다.
//
// 규칙 (절대 규칙 2)
// - 데이터는 학교 서버 둘 사이(구글 웹앱 → 구글 웹앱)로만 간다. 개발자 쪽 서버·목록을 거치지 않는다.
// - 옛 서버는 이전 코드의 비밀을 저장하지 않고 SHA-256 해시만 둔다(HANDOVER_CODE). 코드는 30분, 한 번만(take 뒤 무효), 새로 내면 이전 코드 무효.
// - 코드가 틀린 요청은 10분에 20번까지 세고, 넘으면 코드를 버린다(맞혀 보기 막기).
// - 새 주소는 토큰·열쇠가 맞는 응답에만 싣는다(아무에게나 알려 주지 않는다).
// - boardKnow는 토큰 자체를 보내지 않는다: HMAC-SHA256(토큰, 'chilpari-know|<역할>|<새 주소>|<n>')만 주고받는다. HMAC 계산은 서버(Utilities)·앱(javax.crypto)이 하고,
//   여기서는 글 모양과 검사만 한다(앱과 같은 시험 벡터: tools/make-board-fixtures.mjs → android/.../contract/board-know.json).
const { constantTimeEqual } = token_;
const { isTeacherKeyShape } = teacherKey_;

const MOVE_CODE_SEC = 1800; // 이전 코드 30분 (설계 4-1)
const MOVE_DONE_SEC = 1800; // take 뒤 done까지 30분 (설계 4-2)
const MOVE_FAIL_WINDOW_SEC = 600; // 틀린 코드 세는 창 10분
const MOVE_FAIL_MAX = 20; // 10분에 20번 넘게 틀리면 코드를 버린다 (설계 9-2)
const MOVE_CANCEL_DAYS = 7; // 옛 담당자의 [옮기기 취소]는 7일 안 (설계 4-3)
const MOVE_KEEP_DAYS = 14; // 옛 서버를 두는 최소 기간 안내 (설계 4-3)
const KNOW_WINDOW_SEC = 600; // boardKnow 상한: 10분에
const KNOW_MAX = 60; // 60번 (설계 5-2)
const MOVE_STEPS = Object.freeze(['peek', 'take', 'done']);

const SECRET_RE = /^[A-Za-z0-9_-]{32}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const NONCE_RE = /^[0-9a-f]{32}$/;
const PROOF_RE = /^[0-9a-f]{64}$/;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
// 옮김 상태에 둔 새 주소의 모양. 쓰는 곳(done)이 구글 웹앱 주소만 받으므로 읽을 때는 모양만 본다(시험용 가짜 서버는 로컬 http)
const MOVED_URL_RE = /^https?:\/\/[^\s?#"'<>\\]{3,380}\/exec$/;

const isMoveSecret = (s) => typeof s === 'string' && SECRET_RE.test(s);
const isKnowNonce = (s) => typeof s === 'string' && NONCE_RE.test(s);
const isKnowProof = (s) => typeof s === 'string' && PROOF_RE.test(s);
const isMovedUrl = (s) => typeof s === 'string' && MOVED_URL_RE.test(s);

// ---- 이전 코드 ----

// 비밀: UUID 둘(122비트씩) → 32바이트 → base64url 앞 32자(약 190비트)
function makeMoveSecret(uuidA, uuidB) {
  for (const u of [uuidA, uuidB]) if (typeof u !== 'string' || !UUID_RE.test(u)) throw new Error('이전 코드를 만들 수 없습니다 (UUID 형식이 아님)');
  if (uuidA.toLowerCase() === uuidB.toLowerCase()) throw new Error('이전 코드를 만들 수 없습니다 (같은 UUID)');
  const hex = (uuidA + uuidB).replace(/-/g, '').toLowerCase();
  let bits = '';
  for (let i = 0; i < hex.length; i++) bits += parseInt(hex[i], 16).toString(2).padStart(4, '0');
  let out = '';
  for (let i = 0; i + 6 <= bits.length && out.length < 32; i += 6) out += B64URL[parseInt(bits.slice(i, i + 6), 2)];
  return out;
}

// 이전 코드 한 줄: <옛 서버 웹앱 주소>#mv=<비밀>
function buildMoveCode(serverUrl, secret, isWebAppUrl) {
  if (!isWebAppUrl(serverUrl) || !isMoveSecret(secret)) return null;
  return serverUrl + '#mv=' + secret;
}

// 붙여 넣은 이전 코드 → { url, secret } 또는 null. 앞뒤 공백·줄바꿈은 떼고, 주소는 구글 웹앱(/exec)만
function parseMoveCode(text, isWebAppUrl) {
  if (typeof text !== 'string' || text.length > 600) return null;
  const t = text.trim();
  const i = t.indexOf('#mv=');
  if (i < 0) return null;
  const url = t.slice(0, i);
  const secret = t.slice(i + 4);
  if (!isWebAppUrl(url) || !isMoveSecret(secret)) return null;
  return { url, secret };
}

// 옛 서버의 Script Properties HANDOVER_CODE: { h: SHA-256(비밀), exp: 코드 기한, state: 'wait'|'taken'|'done', to?, takenAt?, doneAt? }
function newCodeRecord(hash, nowMs) {
  if (!HASH_RE.test(String(hash)) || !Number.isFinite(nowMs)) return null;
  return { h: hash, exp: nowMs + MOVE_CODE_SEC * 1000, state: 'wait' };
}

function serializeCodeRecord(rec) {
  return JSON.stringify(rec);
}

function parseCodeRecord(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  let r;
  try {
    r = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!r || typeof r !== 'object' || !HASH_RE.test(String(r.h)) || !Number.isFinite(r.exp)) return null;
  if (!['wait', 'taken', 'done'].includes(r.state)) return null;
  if (r.state !== 'wait' && (!isMovedUrl(r.to) || !Number.isFinite(r.takenAt))) return null;
  return { h: r.h, exp: r.exp, state: r.state, ...(r.state !== 'wait' ? { to: r.to, takenAt: r.takenAt } : {}), ...(r.state === 'done' && Number.isFinite(r.doneAt) ? { doneAt: r.doneAt } : {}) };
}

// 한 단계의 판정 (옛 서버). req = { step, hash: SHA-256(받은 비밀), to?: 새 서버 주소(take·done), nowMs }
// 결과 { ok: true, next: 새 기록 또는 null(그대로) } | { ok: false, error, fail: 틀린 코드로 셀까 }
//   bad_code  코드가 없거나 해시가 다름(맞혀 보기로 센다)
//   expired   코드 기한이 지남(take 전), 또는 take 뒤 30분 안에 done이 오지 않음
//   used      이미 가져간 코드(peek·take), 또는 이미 끝남
//   bad_to    done의 주소가 take한 주소와 다름
//   bad_step  모르는 단계
function codeStep(rec, req) {
  const r = req && typeof req === 'object' ? req : {};
  if (!MOVE_STEPS.includes(r.step)) return { ok: false, error: 'bad_step', fail: false };
  if (!rec || !HASH_RE.test(String(r.hash)) || !constantTimeEqual(rec.h, r.hash)) return { ok: false, error: 'bad_code', fail: true };
  const now = r.nowMs;
  if (r.step === 'peek' || r.step === 'take') {
    if (rec.state !== 'wait') return { ok: false, error: 'used', fail: false };
    if (!(now <= rec.exp)) return { ok: false, error: 'expired', fail: false };
    if (r.step === 'peek') return { ok: true, next: null };
    if (!isMovedUrl(r.to)) return { ok: false, error: 'bad_to', fail: false };
    return { ok: true, next: { h: rec.h, exp: rec.exp, state: 'taken', to: r.to, takenAt: now } };
  }
  // done
  if (rec.state === 'done') return { ok: false, error: 'used', fail: false };
  if (rec.state !== 'taken') return { ok: false, error: 'bad_step', fail: false };
  if (r.to !== rec.to) return { ok: false, error: 'bad_to', fail: false };
  if (!(now <= rec.takenAt + MOVE_DONE_SEC * 1000)) return { ok: false, error: 'expired', fail: false };
  return { ok: true, next: { ...rec, state: 'done', doneAt: now } };
}

// 틀린 코드 세기(캐시의 시각 목록). 결과 { stamps, discard: 이제 코드를 버릴까 }
function countFailure(stamps, nowMs) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > nowMs - MOVE_FAIL_WINDOW_SEC * 1000 && t <= nowMs);
  const next = [...recent, nowMs].slice(-MOVE_FAIL_MAX - 1);
  return { stamps: next, discard: next.length > MOVE_FAIL_MAX };
}

// 창의 상태 (옛 담당자 쪽). 비밀·해시는 싣지 않는다
//   none 코드 없음 / wait 기다림(minutesLeft) / expired 기한 지남 / taken 가져가는 중 / stalled take 뒤 30분이 지나도 done이 없음 / done 끝남
function codeView(rec, nowMs) {
  if (!rec) return { state: 'none' };
  if (rec.state === 'wait') {
    if (!(nowMs <= rec.exp)) return { state: 'expired' };
    return { state: 'wait', minutesLeft: Math.max(1, Math.ceil((rec.exp - nowMs) / 60000)) };
  }
  if (rec.state === 'taken') return nowMs <= rec.takenAt + MOVE_DONE_SEC * 1000 ? { state: 'taken', to: rec.to, at: rec.takenAt } : { state: 'stalled', to: rec.to, at: rec.takenAt };
  return { state: 'done', to: rec.to, at: Number.isFinite(rec.doneAt) ? rec.doneAt : rec.takenAt };
}

// ---- 옮김 상태 MOVED_TO ----
// 모양: { to: 새 주소, at: ms }

function serializeMoved(to, atMs) {
  if (!isMovedUrl(to) || !Number.isFinite(atMs)) return null;
  return JSON.stringify({ to, at: atMs });
}

function parseMoved(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > 600) return null;
  let m;
  try {
    m = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  return m && typeof m === 'object' && isMovedUrl(m.to) && Number.isFinite(m.at) ? { to: m.to, at: m.at } : null;
}

const canCancelMove = (moved, nowMs) => Boolean(moved) && nowMs - moved.at <= MOVE_CANCEL_DAYS * 86400000;

// 옮김 상태의 응답 (설계 4-3). 칠판 폴링은 ok: true(호출 없음 + 새 주소), 교사 함수는 moved 오류 + 새 주소
const movedPollResponse = (to, cursor) => ({ ok: true, calls: [], moved: to, ...(Number.isInteger(cursor) && cursor >= 0 ? { cursor } : {}) });
const movedError = (to) => ({ ok: false, error: 'moved', movedTo: to });
const isMovedResult = (r) => Boolean(r) && r.ok === false && r.error === 'moved' && isMovedUrl(r.movedTo);

// ---- 넘겨 주기 조각 (설계 4-6, 5-4). 조각(#)은 서버로 가지 않는다 ----
const enc = (v) => encodeURIComponent(String(v));
const pos = (v) => (Number.isInteger(v) && v >= 1 && v <= 99 ? v : null);
const length = (s) => [...s].length;
const cleanText = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

function fragmentPairs(hash) {
  const h = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  if (h === '' || h.length > 600) return null;
  const out = {};
  for (const part of h.split('&')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    try {
      out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
    } catch (e) {
      return null;
    }
  }
  return out;
}

const intOf = (s) => (typeof s === 'string' && /^\d{1,2}$/.test(s) ? Number(s) : null);

// 교사용 웹: 옛 주소의 안내 화면이 여는 새 주소. 열쇠는 주소(k=), 이름·학년·반·장소는 조각. teacher가 없으면 조각 없이
function teacherForwardUrl(to, key, teacher) {
  if (!isMovedUrl(to)) return null;
  let url = to + '?page=teacher' + (isTeacherKeyShape(key) ? '&k=' + key : '');
  const t = teacher && typeof teacher === 'object' ? teacher : null;
  const name = t ? cleanText(t.name) : '';
  if (name === '') return url;
  const parts = ['n=' + enc(name)];
  if (pos(t.grade) !== null && pos(t.class) !== null) parts.push('g=' + t.grade, 'c=' + t.class);
  const place = cleanText(t.place);
  if (place !== '') parts.push('p=' + enc(place));
  return url + '#' + parts.join('&');
}

// 새 교사용 웹이 받은 조각 → { name, grade?, class?, place? } 또는 null. nameMax·placeMax는 CONFIG의 길이
function parseTeacherFragment(hash, nameMax, placeMax) {
  const p = fragmentPairs(hash);
  if (!p) return null;
  const name = cleanText(p.n);
  if (name === '' || length(name) > nameMax) return null;
  const out = { name };
  const g = intOf(p.g);
  const c = intOf(p.c);
  if (pos(g) !== null && pos(c) !== null) {
    out.grade = g;
    out.class = c;
  }
  const place = cleanText(p.p);
  if (place !== '' && length(place) <= placeMax) out.place = place;
  return out;
}

// 웹 보드: 옛 주소의 보드가 여는 새 주소. 토큰·학년·반은 조각으로만
function boardForwardUrl(to, token, grade, klass) {
  if (!isMovedUrl(to) || !HASH_RE.test(String(token)) || pos(grade) === null || pos(klass) === null) return null;
  return to + '?page=board#t=' + token + '&g=' + grade + '&c=' + klass;
}

// 새 웹 보드가 받은 조각 → { token, grade, class } 또는 null
function parseBoardFragment(hash) {
  const p = fragmentPairs(hash);
  if (!p || !HASH_RE.test(String(p.t))) return null;
  const g = intOf(p.g);
  const c = intOf(p.c);
  if (pos(g) === null || pos(c) === null) return null;
  return { token: p.t, grade: g, class: c };
}

// ---- boardKnow (설계 5-2) ----

// HMAC에 넣을 글. role: 'board'(앱이 보냄, p) | 'server'(서버가 답함, q)
function knowMessage(role, url, n) {
  if ((role !== 'board' && role !== 'server') || typeof url !== 'string' || url === '' || !isKnowNonce(n)) return null;
  return 'chilpari-know|' + role + '|' + url + '|' + n;
}

// 서버: 받은 p가 후보 주소 중 하나로 계산한 값과 같은가. hmacHex(token, msg) → 16진수 64자.
// 결과 { ok: true, url: 맞은 주소, q } 또는 { ok: false, error: 'bad_request'|'not_ready'|'bad_proof' }
function answerKnow({ n, p, token, urls, hmacHex }) {
  if (!isKnowNonce(n) || !isKnowProof(p)) return { ok: false, error: 'bad_request' };
  if (!HASH_RE.test(String(token))) return { ok: false, error: 'not_ready' };
  for (const url of Array.isArray(urls) ? urls : []) {
    const m = knowMessage('board', url, n);
    if (m === null) continue;
    if (constantTimeEqual(hmacHex(token, m), p)) return { ok: true, url, q: hmacHex(token, knowMessage('server', url, n)) };
  }
  return { ok: false, error: 'bad_proof' };
}

// 시각 목록 창 상한(boardKnow 10분 60번). 결과 { ok, stamps }
function admitWindow(stamps, nowMs, windowSec, max) {
  const recent = (Array.isArray(stamps) ? stamps : []).filter((t) => Number.isFinite(t) && t > nowMs - windowSec * 1000 && t <= nowMs);
  if (recent.length >= max) return { ok: false, stamps: recent };
  return { ok: true, stamps: [...recent, nowMs] };
}

// ---- 화면 문구 ----
const MOVE_ERROR_TEXT = Object.freeze({
  bad_code: '이전 코드가 맞지 않습니다. 이전 담당 선생님께 받은 코드를 그대로 붙여 넣어 주세요.',
  expired: '이전 코드의 시간(30분)이 지났습니다. 이전 담당 선생님께 새 코드를 받아 주세요.',
  used: '이미 쓴 이전 코드입니다. 이전 담당 선생님께 새 코드를 받아 주세요.',
  bad_to: '이 시트의 웹앱 주소가 가져오기를 시작한 주소와 다릅니다. 새 코드를 받아 처음부터 다시 해 주세요.',
  same_server: '이 시트 자신의 이전 코드입니다. 새 계정에서 만든 칠팔이 시트에 붙여 넣어 주세요.',
  unreachable: '이전 칠팔이에 닿지 못했습니다. 이전 담당 선생님 계정이 아직 있는지, 코드를 끝까지 복사했는지 확인해 주세요.',
  moved: '이전 칠팔이는 이미 다른 곳으로 옮겨졌습니다.',
  busy: '이전 칠팔이가 다른 작업 중입니다. 잠시 뒤 다시 눌러 주세요.',
  not_handover: '이전 칠팔이에서 받은 데이터가 옮기기용이 아닙니다.',
  old_server: '이전 칠팔이가 옛 버전이라 옮기기를 모릅니다. 이전 담당 선생님이 먼저 칠팔이 > 서버 업데이트를 해 주세요.',
});

const MOVED_TEACHER_TEXT = Object.freeze({
  title: '칠팔이 주소가 바뀌었어요',
  open: '새 주소로 열기',
  shortcut: '바탕화면 아이콘이나 홈 화면 바로가기를 쓰셨다면, 새 주소에서 [바로가기 만들기]로 다시 만들어 주세요.',
});

const MOVED_BOARD_TEXT = Object.freeze({
  title: '이 칠판의 칠팔이 주소가 바뀌었습니다',
  open: '새 주소로 열기',
  note: '누르면 새 주소에서 같은 학년·반으로 이어서 연결됩니다.',
});

const MOVED_APPROVE_TEXT = '이 칠팔이는 새 주소로 옮겨졌습니다. 새 주소의 교사용 웹에서 칠판 연결을 승인해 주세요.';

const MOVED_SHEET_NOTICE = Object.freeze({
  title: '새 계정으로 옮겨진 칠팔이',
  message: '이 칠팔이는 새 계정으로 옮겨졌습니다. 여기서 바꾼 것은 새 칠팔이에 반영되지 않습니다. 칠팔이 > 데이터 이전에서 상태를 볼 수 있습니다.',
});

return { MOVE_CODE_SEC, MOVE_DONE_SEC, MOVE_FAIL_WINDOW_SEC, MOVE_FAIL_MAX, MOVE_CANCEL_DAYS, MOVE_KEEP_DAYS, KNOW_WINDOW_SEC, KNOW_MAX, MOVE_STEPS, isMoveSecret, isKnowNonce, isKnowProof, isMovedUrl, makeMoveSecret, buildMoveCode, parseMoveCode, newCodeRecord, serializeCodeRecord, parseCodeRecord, codeStep, countFailure, codeView, serializeMoved, parseMoved, canCancelMove, movedPollResponse, movedError, isMovedResult, teacherForwardUrl, parseTeacherFragment, boardForwardUrl, parseBoardFragment, knowMessage, answerKnow, admitWindow, MOVE_ERROR_TEXT, MOVED_TEACHER_TEXT, MOVED_BOARD_TEXT, MOVED_APPROVE_TEXT, MOVED_SHEET_NOTICE };
})();

const multiLogin_ = (() => {
// 크롬에 구글 계정이 여러 개 로그인돼 있을 때의 안내 (2026-12-31 현장 설치).
// 시트 창(처음 설정·데이터 이전·명단 등록·교시 시간)의 google.script.run은 브라우저에 구글 계정이 여럿 로그인돼 있으면
// 구글 쪽에서 막혀 실패한다(창은 "서버에 닿지 못했습니다"만 보였다). 학교 서버 주소를 그런 브라우저로 열면 구글이
// "현재 파일을 열 수 없습니다"를 보인다. 원인을 알아낼 방법이 없어(실패 객체에 이유가 없다) 실패하면 늘 같이 알린다.
// 화면용 묶음(core_client)에 들어간다. 글자만 있고 아무것도 보내지 않는다.

const MULTI_LOGIN_HINT = '크롬에 구글 계정이 여러 개 로그인돼 있으면 구글이 이 창을 막습니다. 시크릿 창(Ctrl+Shift+N)을 열고 이 시트를 만든 구글 계정 하나로만 로그인해 시트를 다시 여세요.';

// 시트 창의 google.script.run 실패 문구: 앞말(창마다 다름) + 여러 계정 안내 + 다시 시도
function dialogFailText(lead) {
  const head = typeof lead === 'string' && lead.trim() !== '' ? lead.trim() : '서버에 닿지 못했습니다.';
  return `${head} ${MULTI_LOGIN_HINT} 한 계정만 쓰는 중이면 잠시 뒤 다시 눌러 주세요.`;
}

return { MULTI_LOGIN_HINT, dialogFailText };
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

const permission_ = (() => {
// 관리 함수를 실행해도 되는 사람인지 (docs/spec-poc1.md 5-4).
// 시트 편집자(소유자 포함)의 메일 목록에 실행자가 있어야 한다.
// 메일을 알 수 없으면(교사용 웹처럼 익명으로 들어온 경우) 거부한다.

const norm = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

function isSheetEditor(activeEmail, editorEmails) {
  const email = norm(activeEmail);
  if (email === '') return false;
  return (editorEmails || []).some((e) => norm(e) === email);
}

return { isSheetEditor };
})();

const poll_ = (() => {
// 보드 폴링의 순수 로직 (docs/spec-poc1.md 5-2). 시트·캐시는 읽지 않는다.
const { resolveStatus, STATUS } = state_;

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

// 인자 검사: 학년·반은 1 이상의 정수, 커서는 0 이상의 정수(처음이면 0). 글자로 온 숫자도 받는다.
function validatePollArgs(grade, klass, cursor) {
  const g = toInt(grade);
  const c = toInt(klass);
  const cur = cursor === undefined || cursor === null || cursor === '' ? 0 : toInt(cursor);
  if (g === null || g < 1 || c === null || c < 1 || cur === null || cur < 0) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c, cursor: cur };
}

// 보드가 받을 호출만 골라 필드를 제한한다.
// records: rowToRecord가 만든 기록들. 반환 cursor는 읽은 기록 중 가장 큰 순번(다른 반의 호출도 건너뛰어 다음에 다시 읽지 않게)이며 줄어들지 않는다.
function selectBoardCalls(records, { grade, class: klass, cursor, now }) {
  let next = cursor;
  const calls = [];
  for (const r of records) {
    if (!Number.isInteger(r.seq) || r.seq <= cursor) continue;
    if (r.seq > next) next = r.seq;
    if (r.grade !== grade || r.class !== klass) continue;
    if (resolveStatus(r, now) === STATUS.EXPIRED) continue; // 만료된 호출은 울리지 않는다
    calls.push({ id: r.id, seq: r.seq, type: r.type, number: r.number, name: r.name, message: r.message, place: r.place, expiresAt: r.expiresAt });
  }
  calls.sort((a, b) => a.seq - b.seq);
  return { calls, cursor: next };
}

// 캐시의 마지막 순번이 커서 이하이면 시트를 읽지 않아도 된다. 캐시 값이 없거나 깨졌으면 읽는다.
function canSkipRead(lastSeqCached, cursor) {
  const last = toInt(lastSeqCached);
  return last !== null && last <= cursor;
}

return { validatePollArgs, selectBoardCalls, canSkipRead };
})();

const pseudonym_ = (() => {
// 가명 명단 만들기 (이슈 #8). 시트는 읽지 않는다. 학급 수와 학급당 인원으로 가명 학생 목록을 만든다.
//
// 실제 학생과 이름이 겹치지 않게 한다: 성 자리에 실제 성씨로 쓰이지 않는 글자(별, 봄, 숲 …)만 쓴다.
// 이름 부분은 보통 이름에 쓰는 글자(받침 포함)라서 음성 발음 시험에도 쓸 수 있다.
// 무작위는 seed로 정한다. 같은 seed면 같은 명단이 나온다(시험용). 서버는 시각을 seed로 준다.

const LIMITS = Object.freeze({
  MAX_CLASSES: 60, // 제안: 한 학교에 이보다 많은 학급은 시험용으로 쓰지 않는다
  MAX_PER_CLASS: 45,
  GRADES: 3,
  DEFAULT_CLASSES: 23,
  DEFAULT_PER_CLASS: 26,
});

// 실제 성씨로 쓰이지 않는 글자
const FAMILY = ['별', '봄', '솔', '숲', '샘', '꿈', '들', '해', '달', '잎', '벼', '쑥', '눈', '꽃', '솜', '밤', '틈', '뫼'];
// 이름 첫 글자 / 둘째 글자 (받침 있는 글자와 없는 글자를 섞는다)
const GIVEN_1 = ['하', '서', '지', '민', '도', '예', '주', '수', '현', '유', '재', '태', '은', '소', '시', '아', '채', '건', '율', '린'];
const GIVEN_2 = ['율', '윤', '진', '빈', '준', '솔', '람', '결', '찬', '혁', '훈', '언', '연', '안', '온', '늘', '봄', '영', '원', '우'];

// 숫자만 있는 글이면 정수로, 비어 있으면 기본값, 그 밖이면 null
function parseCount(text, defaultValue) {
  const s = typeof text === 'string' ? text.trim() : '';
  if (s === '') return defaultValue;
  return /^\d+$/.test(s) ? Number(s) : null;
}

// 학급을 학년에 나눈다. 23학급이면 8, 8, 7. 앞 학년이 하나씩 더 가진다.
function layoutClasses(classCount) {
  const base = Math.floor(classCount / LIMITS.GRADES);
  const extra = classCount % LIMITS.GRADES;
  const classes = [];
  for (let grade = 1; grade <= LIMITS.GRADES; grade++) {
    const n = base + (grade <= extra ? 1 : 0);
    for (let c = 1; c <= n; c++) classes.push({ grade, class: c });
  }
  return classes;
}

// 입력을 검사한다. 성공: { ok: true, total, classes } / 실패: { ok: false, error }
function planRoster({ classCount, perClass }) {
  const isCount = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  if (!isCount(classCount, LIMITS.MAX_CLASSES)) return { ok: false, error: `학급 수는 1~${LIMITS.MAX_CLASSES} 사이의 숫자여야 합니다.` };
  if (!isCount(perClass, LIMITS.MAX_PER_CLASS)) return { ok: false, error: `학급당 인원은 1~${LIMITS.MAX_PER_CLASS} 사이의 숫자여야 합니다.` };
  return { ok: true, total: classCount * perClass, classes: layoutClasses(classCount) };
}

// 같은 seed면 같은 값이 나오는 작은 난수 생성기 (mulberry32)
function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 학생 목록을 만든다. 각 항목: { grade, class, number, name, visible }
// 한 학급 안에서 이름이 겹치지 않는다. 입력이 올바르지 않으면 오류를 던진다(먼저 planRoster로 검사한다).
function generateRoster({ classCount, perClass, seed }) {
  const plan = planRoster({ classCount, perClass });
  if (!plan.ok) throw new Error(plan.error);
  const random = makeRandom(Number.isInteger(seed) ? seed : 0);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const rows = [];
  for (const { grade, class: klass } of plan.classes) {
    const used = new Set();
    for (let number = 1; number <= perClass; number++) {
      let name;
      do {
        name = pick(FAMILY) + pick(GIVEN_1) + pick(GIVEN_2);
      } while (used.has(name));
      used.add(name);
      rows.push({ grade, class: klass, number, name, visible: 'Y' });
    }
  }
  return rows;
}

return { LIMITS, parseCount, planRoster, generateRoster };
})();

const qr_ = (() => {
// QR 코드 만들기 (칠판 QR 연결의 웹 보드, 교사용 링크 창. docs/spec-board-pairing.md 10-3·11장).
// 화면 안(브라우저)에서만 그린다. 글자를 어디에도 보내지 않는다.
//
// 이 파일은 Project Nayuki의 QR Code generator library(MIT License)의 알고리즘을 이 저장소의 문법(순수 함수, 전역 상수 하나)에 맞춰
// 옮긴 것이다. 앱(android)이 쓰는 io.nayuki:qrcodegen 1.8.0과 같은 결과(버전·마스크·칸)를 내는지 시험(core/qr.test.js)이 확인한다.
//   Copyright (c) Project Nayuki. (MIT License)
//   https://www.nayuki.io/page/qr-code-generator-library
// 라이선스 전문은 저장소 맨 위의 NOTICE.md에 있다.
//
// 쓰는 법: encodeText('글자', 'M') → { version, size, ecl, mask, modules } (modules[y][x]가 참이면 검은 칸). 너무 길면 null.
// 칸 모양만 만든다. 그리는 것(캔버스 등)은 화면이 한다. 여백(조용한 구역 4칸)은 그리는 쪽이 둔다(QUIET_ZONE).

const QUIET_ZONE = 4;
const MIN_VERSION = 1;
const MAX_VERSION = 40;

// 오류 정정 수준: 표의 순서(0~3)와 형식 비트
const ECL = Object.freeze({
  L: { ordinal: 0, formatBits: 1 },
  M: { ordinal: 1, formatBits: 0 },
  Q: { ordinal: 2, formatBits: 3 },
  H: { ordinal: 3, formatBits: 2 },
});
const ECL_ORDER = ['L', 'M', 'Q', 'H'];

// 버전(1~40)별 블록 하나의 오류 정정 코드워드 수. 0번 칸은 쓰지 않는다
const ECC_CODEWORDS_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
// 버전별 오류 정정 블록 수
const NUM_ERROR_CORRECTION_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

// 부호화 방식: 방식 비트와 버전 구간(1~9, 10~26, 27~40)별 글자 수 비트
const MODE = Object.freeze({
  NUMERIC: { bits: 0x1, cc: [10, 12, 14] },
  ALPHANUMERIC: { bits: 0x2, cc: [9, 11, 13] },
  BYTE: { bits: 0x4, cc: [8, 16, 16] },
});
const ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const NUMERIC_RE = /^[0-9]*$/;
const ALPHANUMERIC_RE = /^[A-Z0-9 $%*+.\/:-]*$/;

function charCountBits(mode, version) {
  return mode.cc[Math.floor((version + 7) / 17)];
}

function appendBits(val, len, bb) {
  for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
}

function getBit(x, i) {
  return ((x >>> i) & 1) !== 0;
}

// 글자 → UTF-8 바이트(0~255). 짝 없는 대리 문자는 U+FFFD로
function utf8Bytes(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >>> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >>> 12), 0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >>> 18), 0x80 | ((c >>> 12) & 0x3f), 0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}

// 글자 하나를 조각 하나로: 숫자만 → 숫자 방식, 영문 대문자 등 45자만 → 영숫자 방식, 그 밖은 바이트(UTF-8)
function makeSegments(text) {
  if (text === '') return [];
  const bits = [];
  if (NUMERIC_RE.test(text)) {
    for (let i = 0; i < text.length; ) {
      const n = Math.min(text.length - i, 3);
      appendBits(parseInt(text.substring(i, i + n), 10), n * 3 + 1, bits);
      i += n;
    }
    return [{ mode: MODE.NUMERIC, numChars: text.length, bits }];
  }
  if (ALPHANUMERIC_RE.test(text)) {
    let i;
    for (i = 0; i + 2 <= text.length; i += 2) {
      appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45 + ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1)), 11, bits);
    }
    if (i < text.length) appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bits);
    return [{ mode: MODE.ALPHANUMERIC, numChars: text.length, bits }];
  }
  const bytes = utf8Bytes(text);
  for (const b of bytes) appendBits(b, 8, bits);
  return [{ mode: MODE.BYTE, numChars: bytes.length, bits }];
}

function totalBits(segs, version) {
  let result = 0;
  for (const seg of segs) {
    const ccbits = charCountBits(seg.mode, version);
    if (seg.numChars >= 1 << ccbits) return Infinity;
    result += 4 + ccbits + seg.bits.length;
  }
  return result;
}

// 버전 하나에서 데이터에 쓸 수 있는 칸 수(기능 칸을 뺀 것)
function numRawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function numDataCodewords(ver, ecl) {
  return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
}

// ---- 리드-솔로몬 (GF(2^8), 원시 다항식 0x11D) ----
function rsMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  const result = [];
  for (let i = 0; i < degree - 1; i++) result.push(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = rsMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = rsMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] ^= rsMultiply(coef, factor);
    });
  }
  return result;
}

function addEccAndInterleave(data, ver, ecl) {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
  const rawCodewords = Math.floor(numRawDataModules(ver) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const blocks = [];
  const divisor = rsDivisor(blockEccLen);
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, divisor);
    if (i < numShortBlocks) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
    });
  }
  return result;
}

function alignmentPositions(ver, size) {
  if (ver === 1) return [];
  const numAlign = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

// ---- 칸 그리기 ----
function makeGrid(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) row.push(false);
    rows.push(row);
  }
  return rows;
}

function buildMatrix(ver, ecl, dataCodewords, fixedMask) {
  const size = ver * 4 + 17;
  const modules = makeGrid(size);
  const isFunction = makeGrid(size);
  const setFunction = (x, y, dark) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  const drawFormatBits = (mask) => {
    const data = (ecl.formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(8, i, getBit(bits, i));
    setFunction(8, 7, getBit(bits, 6));
    setFunction(8, 8, getBit(bits, 7));
    setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, getBit(bits, i));
    setFunction(8, size - 8, true);
  };

  const drawVersion = () => {
    if (ver < 7) return;
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const color = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, color);
      setFunction(b, a, color);
    }
  };

  const drawFinder = (x, y) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFunction(xx, yy, dist !== 2 && dist !== 4);
      }
    }
  };

  const drawAlignment = (x, y) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) setFunction(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  };

  // 기능 칸: 타이밍, 찾기 무늬 3개, 정렬 무늬, 형식·버전 정보
  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);
  const align = alignmentPositions(ver, size);
  const numAlign = align.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if (!((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0))) drawAlignment(align[i], align[j]);
    }
  }
  drawFormatBits(0);
  drawVersion();

  // 데이터 칸: 오른쪽 아래부터 두 줄씩 지그재그
  const all = addEccAndInterleave(dataCodewords, ver, ecl);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bit < all.length * 8) {
          modules[y][x] = getBit(all[bit >>> 3], 7 - (bit & 7));
          bit++;
        }
      }
    }
  }

  const applyMask = (mask) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let invert;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          default: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (!isFunction[y][x] && invert) modules[y][x] = !modules[y][x];
      }
    }
  };

  const addHistory = (runLength, history) => {
    if (history[0] === 0) runLength += size; // 첫 줄 앞의 밝은 여백
    history.pop();
    history.unshift(runLength);
  };
  const countPatterns = (h) => {
    const n = h[1];
    const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
    return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
  };
  const terminateAndCount = (runColor, runLength, history) => {
    if (runColor) {
      addHistory(runLength, history);
      runLength = 0;
    }
    runLength += size; // 줄 끝의 밝은 여백
    addHistory(runLength, history);
    return countPatterns(history);
  };

  const penalty = () => {
    let result = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        let runColor = false;
        let run = 0;
        const history = [0, 0, 0, 0, 0, 0, 0];
        for (let b = 0; b < size; b++) {
          const cell = pass === 0 ? modules[a][b] : modules[b][a];
          if (cell === runColor) {
            run++;
            if (run === 5) result += PENALTY_N1;
            else if (run > 5) result++;
          } else {
            addHistory(run, history);
            if (!runColor) result += countPatterns(history) * PENALTY_N3;
            runColor = cell;
            run = 1;
          }
        }
        result += terminateAndCount(runColor, run, history) * PENALTY_N3;
      }
    }
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += PENALTY_N2;
      }
    }
    let dark = 0;
    for (const row of modules) for (const c of row) if (c) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * PENALTY_N4;
    return result;
  };

  let mask = fixedMask;
  if (mask === -1) {
    let minPenalty = Infinity;
    for (let i = 0; i < 8; i++) {
      applyMask(i);
      drawFormatBits(i);
      const p = penalty();
      if (p < minPenalty) {
        mask = i;
        minPenalty = p;
      }
      applyMask(i); // XOR이라 한 번 더 하면 되돌아간다
    }
  }
  applyMask(mask);
  drawFormatBits(mask);
  return { size, mask, modules };
}

// 글자 → QR 칸. ecl: 'L' | 'M' | 'Q' | 'H' (기본 'M'). 같은 버전 안에서 더 높은 오류 정정이 들어가면 올린다(boostEcl).
// options.mask: 0~7로 고정(시험용), 기본은 벌점이 가장 낮은 것. 실패(너무 김, 잘못된 인자)는 null
function encodeText(text, ecl = 'M', options = {}) {
  if (typeof text !== 'string' || !Object.prototype.hasOwnProperty.call(ECL, ecl)) return null;
  const fixedMask = options && Number.isInteger(options.mask) ? options.mask : -1;
  if (fixedMask < -1 || fixedMask > 7) return null;
  const segs = makeSegments(text);
  let level = ECL[ecl];
  let version;
  let usedBits = 0;
  for (version = MIN_VERSION; ; version++) {
    usedBits = totalBits(segs, version);
    if (usedBits <= numDataCodewords(version, level) * 8) break;
    if (version >= MAX_VERSION) return null;
  }
  for (const name of ['M', 'Q', 'H']) {
    if (usedBits <= numDataCodewords(version, ECL[name]) * 8 && ECL[name].ordinal > level.ordinal) level = ECL[name];
  }
  const bb = [];
  for (const seg of segs) {
    appendBits(seg.mode.bits, 4, bb);
    appendBits(seg.numChars, charCountBits(seg.mode, version), bb);
    for (const b of seg.bits) bb.push(b);
  }
  const capacity = numDataCodewords(version, level) * 8;
  appendBits(0, Math.min(4, capacity - bb.length), bb);
  appendBits(0, (8 - (bb.length % 8)) % 8, bb);
  for (let pad = 0xec; bb.length < capacity; pad ^= 0xec ^ 0x11) appendBits(pad, 8, bb);
  const codewords = [];
  while (codewords.length * 8 < bb.length) codewords.push(0);
  bb.forEach((b, i) => {
    codewords[i >>> 3] |= b << (7 - (i & 7));
  });
  const m = buildMatrix(version, level, codewords, fixedMask);
  return { version, size: m.size, ecl: ECL_ORDER[level.ordinal], mask: m.mask, modules: m.modules };
}

// 칸을 '1'·'0' 글자 줄로 (시험·비교용)
function toRows(qr) {
  return qr.modules.map((row) => row.map((c) => (c ? '1' : '0')).join(''));
}

// 화면에 그릴 크기: 여백 포함 칸 수와, 주어진 픽셀 안에 들어가는 정수 배율(칸이 흐려지지 않게)
// 성공: { cells, scale, px } (px = cells * scale). 칸이 픽셀보다 많으면 scale 1
function fitScale(size, maxPx, quiet = QUIET_ZONE) {
  const cells = size + quiet * 2;
  const scale = Math.max(1, Math.floor((Number(maxPx) || 0) / cells));
  return { cells, scale, px: cells * scale };
}

// 캔버스 2D 문맥(ctx)에 그린다: 흰 바탕(여백 포함) 위에 검은 칸. ctx는 fillStyle·fillRect만 쓴다(화면이 넘겨 준다).
// 다크 화면에서도 폰 카메라가 읽도록 늘 흰 바탕·검은 칸이다. 그린 한 변의 픽셀 수를 돌려준다
function paintQr(ctx, qr, scale, quiet = QUIET_ZONE) {
  const px = (qr.size + quiet * 2) * scale;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000000';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
  }
  return px;
}

return { QUIET_ZONE, MIN_VERSION, MAX_VERSION, utf8Bytes, encodeText, toRows, fitScale, paintQr };
})();

const report_ = (() => {
// 보드 보고(boardReport)의 입력 검사와 시트에 쓸 값 (docs/spec-poc1.md 5-3). 전이 규칙 자체는 state.js에 있다.
const { STAGE, DISPLAY_STATES } = state_;

const ID_RE = /^[0-9a-f]{32}$/;

// 잠금을 잡기 전에 거를 수 있는 오류를 먼저 거른다.
// 오류: bad_request(호출ID 형식), bad_stage, bad_display_state
function validateReportArgs(callId, stage, displayState) {
  if (typeof callId !== 'string' || !ID_RE.test(callId)) return { ok: false, error: 'bad_request' };
  if (stage !== STAGE.RECEIVED && stage !== STAGE.DISPLAYED) return { ok: false, error: 'bad_stage' };
  if (stage === STAGE.DISPLAYED && !DISPLAY_STATES.includes(displayState)) return { ok: false, error: 'bad_display_state' };
  return { ok: true, callId, stage, displayState: stage === STAGE.DISPLAYED ? displayState : '' };
}

// 보고로 바뀔 수 있는 열만: 상태, 수신시각, 표시시각, 표시상태 (호출 시트에서 이웃한 네 열)
const REPORT_COLUMNS = Object.freeze(['상태', '수신시각', '표시시각', '표시상태']);

function reportCells(record) {
  return [record.status, record.receivedAt, record.displayedAt, record.displayState];
}

return { validateReportArgs, REPORT_COLUMNS, reportCells };
})();

const rosterParse_ = (() => {
// 명단 등록 창의 붙여넣기 파서와 교체 계획 (이슈 #16, docs/spec-poc1.md 8장). 환경에 의존하지 않는다.
//
// 파서(parseRosterText): 스프레드시트에서 복사해 붙인 글(탭으로 나뉨, 쉼표·공백도 모호하지 않으면 받는다)을
//   { number, name } 행으로 읽는다. 머리글·제목·합계 행은 건너뛰고(skipped), 번호 중복·빈 이름·번호 누락·번호 모양 오류는
//   문제(problems)로 알리고 등록 대상에서 뺀다. 파일 올리기(#17)도 같은 규칙을 쓸 수 있게, 파일에서 읽은 표는
//   줄 단위 글로 바꿔 parseRosterText에 넘기거나 rowsToText로 만들면 된다.
// 교체 계획(planReplace): 한 학급의 기존 행을 새 행으로 바꾸고 다른 학급의 행은 그대로 둔 새 시트 내용을 계산한다.
//
// 용어: 읽은 행 수(readCount) = 머리글·제목·합계·빈 줄을 뺀 자료 행. 등록할 행 수(registerCount) = 그중 문제가 없는 행.

const { toCellText } = cell_;

const LIMITS = Object.freeze({
  MAX_GRADE: 3, // 학생 시트 학년은 1~3 (spec 2-1)
  MAX_CLASS: 99,
  MAX_NUMBER: 99, // 한 학급 번호 상한. 5자리 학번 해석은 파일 올리기(#17)에서 다룬다
  MAX_TEXT_LEN: 20000, // 붙여넣은 글의 최대 길이
});

// 머리글로 보는 낱말 (공백을 뺀 소문자로 비교)
const HEADER_WORDS = new Set(['번호', '번', '학번', '연번', '순번', '출석번호', 'no', 'no.', '번호순', '이름', '성명', '학생', '학생명', '학생이름', 'name']);
// 합계·요약 행의 낱말. 이름 자리에 올 수 없는 것만 둔다.
const SUMMARY_RE = /^(합계|총계|소계|총원|총인원|인원|인원수|계|남자|여자|남학생|여학생|total|sum)(\s*[:：]?\s*\d*\s*명?)?$/i;
const COUNT_RE = /^(총|합계)?\s*\d+\s*명$/; // '26명', '총 26명'
// 제목 행으로 보는 말: '2026학년도 1학년 3반 명렬표'
const TITLE_RE = /(명렬표|명단|출석부|학급|학년도|담임|\d\s*학년|\d\s*반)/;

const squash = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const compact = (s) => (s == null ? '' : String(s)).replace(/\s+/g, '').toLowerCase();

const isHeaderCell = (c) => HEADER_WORDS.has(compact(c));
const isSummaryCell = (c) => {
  const s = squash(c);
  return s !== '' && (SUMMARY_RE.test(s) || COUNT_RE.test(s));
};

// 번호 칸: '3', '3번', '3.', 앞뒤 공백 허용. 숫자가 아니면 null
function numberOf(cell) {
  const m = squash(cell).match(/^(\d{1,6})\s*(번|\.)?$/);
  return m === null ? null : Number(m[1]);
}

// 한 줄을 칸으로 나눈다. 탭이 있으면 탭, 없고 쉼표가 있으면 쉼표, 아니면 공백.
// 공백 나눔은 '번호 이름' 순서(첫 낱말이 번호)일 때만 둘로 나눈다: 이름 안에 공백이 있을 수 있어서 나머지는 모두 이름이다.
function splitLine(line) {
  if (line.includes('\t')) return line.split('\t');
  if (line.includes(',')) return line.split(',');
  const trimmed = line.trim();
  const m = trimmed.match(/^(\S+)\s+(.+)$/);
  if (m !== null && (numberOf(m[1]) !== null || isHeaderCell(m[1]) || isSummaryCell(m[1]))) return [m[1], m[2]];
  return [trimmed];
}

// 줄 하나를 분류한다. { kind: 'blank' | 'header' | 'summary' | 'title' | 'row' | 'problem', ... }
function classifyLine(line) {
  if (line.trim() === '') return { kind: 'blank' };
  const whole = squash(line.replace(/[\t,]/g, ' '));
  const cells = splitLine(line).map(squash);
  const [c0 = '', c1 = ''] = cells;
  const n0 = numberOf(c0);

  // 합계: 첫 칸이 합계 낱말이거나, 첫 칸이 번호가 아니고 둘째 칸이 합계 낱말
  if (isSummaryCell(c0) || (n0 === null && isSummaryCell(c1)) || (cells.length === 1 && isSummaryCell(whole))) return { kind: 'summary' };
  // 머리글: 첫 칸이 번호가 아니고 첫·둘째 칸 중 하나가 머리글 낱말
  if (n0 === null && (isHeaderCell(c0) || isHeaderCell(c1))) return { kind: 'header' };

  // 번호가 먼저: [번호, 이름]
  if (n0 !== null) return numbered(n0, c1);
  // 이름이 먼저: [이름, 번호] (둘째 칸이 번호이고 첫 칸이 글자일 때)
  const n1 = numberOf(c1);
  if (c0 !== '' && n1 !== null) return numbered(n1, c0);
  // 번호가 없는 줄: 제목 같으면 건너뛰고, 아니면 번호 누락
  const text = c0 !== '' ? c0 : c1;
  if (text === '') return { kind: 'blank' }; // 탭만 있는 줄
  if (c0 !== '' && c1 === '' && TITLE_RE.test(c0)) return { kind: 'title' };
  if (TITLE_RE.test(whole) && cells.filter((c) => c !== '').length === 1) return { kind: 'title' };
  return { kind: 'problem', code: 'missing_number', name: text };
}

function numbered(number, name) {
  if (number < 1 || number > LIMITS.MAX_NUMBER) return { kind: 'problem', code: 'bad_number', number, name };
  if (name === '') return { kind: 'problem', code: 'empty_name', number, name: '' };
  return { kind: 'row', number, name };
}

const MESSAGES = {
  missing_number: (p) => `번호가 없습니다 (${p.name})`,
  empty_name: (p) => `${p.number}번의 이름이 비어 있습니다`,
  bad_number: (p) => `번호 ${p.number}은(는) 1~${LIMITS.MAX_NUMBER} 범위가 아닙니다`,
  duplicate_number: (p) => `${p.number}번이 ${p.count}줄에 겹칩니다 (이름: ${p.names.slice(0, 5).join(', ')}${p.names.length > 5 ? ' 외' : ''}). 모두 등록하지 않습니다`,
};

// 붙여넣은 글을 읽는다.
// 돌려주는 값: { rows, readCount, registerCount, problems, skipped, notices }
//   notices: 등록은 하지만 알려 줄 것 [{ code, line, number, message }] (공백·로마자·4글자 이상 이름)
//   rows: 등록할 행 [{ number, name, line }] (번호 오름차순)
//   problems: [{ code, line, message, ... }]  (code: missing_number, empty_name, bad_number, duplicate_number)
//   skipped: [{ line, reason }]  (reason: header, title, summary) 빈 줄은 세지도 알리지도 않는다
function parseRosterText(text) {
  const source = typeof text === 'string' ? text.replace(/^﻿/, '') : '';
  const lines = source.split(/\r\n|\n|\r/);
  const data = []; // 자료 행: { line, number?, name, problem? }
  const skipped = [];
  lines.forEach((raw, i) => {
    const line = i + 1;
    const c = classifyLine(raw);
    if (c.kind === 'blank') return;
    if (c.kind === 'header' || c.kind === 'title' || c.kind === 'summary') {
      skipped.push({ line, reason: c.kind });
      return;
    }
    if (c.kind === 'problem') {
      data.push({ line, problem: { code: c.code, line, number: c.number == null ? null : c.number, name: c.name } });
      return;
    }
    data.push({ line, number: c.number, name: c.name });
  });

  // 번호 중복: 같은 번호가 둘 이상이면 전부 뺀다 (누가 맞는지 알 수 없다)
  const byNumber = new Map();
  for (const d of data) if (!d.problem) byNumber.set(d.number, [...(byNumber.get(d.number) || []), d]);
  const problems = data.filter((d) => d.problem).map((d) => d.problem);
  const dupLines = new Set();
  for (const [number, group] of byNumber) {
    if (group.length < 2) continue;
    group.forEach((g) => dupLines.add(g.line));
    problems.push({ code: 'duplicate_number', line: group[0].line, lines: group.map((g) => g.line), number, count: group.length, names: group.map((g) => g.name) });
  }
  const rows = data.filter((d) => !d.problem && !dupLines.has(d.line)).map((d) => ({ number: d.number, name: d.name, line: d.line })).sort((a, b) => a.number - b.number);
  problems.sort((a, b) => a.line - b.line);
  for (const p of problems) p.message = MESSAGES[p.code](p);
  return { rows, readCount: data.length, registerCount: rows.length, problems, skipped, notices: noticesFor(rows) };
}

// 등록은 하지만 눈으로 한 번 보면 좋은 이름 (이슈 #17). 등록할 행에서 빼지 않는다.
//   space_in_name: 이름 안에 공백이 있다(연속 공백은 하나로 줄여 등록한다)  latin_name: 로마자가 들어 있다(음성이 어색할 수 있다)
//   long_name: 한글 이름이 공백을 빼고 4글자 이상이다(복성 등일 수 있다. 길이 제한은 없다)
const NOTICE_MESSAGES = {
  space_in_name: (r) => `${r.number}번 이름에 공백이 있습니다 (공백 하나로 정리해 등록): ${r.name}`,
  latin_name: (r) => `${r.number}번 이름에 로마자가 있습니다 (음성이 어색할 수 있음): ${r.name}`,
  long_name: (r) => `${r.number}번 이름이 4글자 이상입니다 (그대로 등록): ${r.name}`,
};

function noticesFor(rows) {
  const notices = [];
  for (const r of rows) {
    const codes = [];
    if (r.name.includes(' ')) codes.push('space_in_name');
    if (/[A-Za-z]/.test(r.name)) codes.push('latin_name');
    else if (r.name.replace(/\s/g, '').length >= 4) codes.push('long_name');
    for (const code of codes) notices.push({ code, line: r.line, number: r.number, message: NOTICE_MESSAGES[code](r) });
  }
  return notices;
}

// 학년·반 검사. 글자로 온 숫자도 받는다. { ok: true, grade, class } 또는 { ok: false, error: 'bad_request' }
function validateTarget(grade, klass) {
  const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || g > LIMITS.MAX_GRADE || c === null || c < 1 || c > LIMITS.MAX_CLASS) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c };
}

// 파일에서 읽은 표(줄마다 칸 배열)를 붙여넣기와 같은 글로 바꾼다 (파일 올리기 #17에서 쓴다)
function rowsToText(table) {
  return table.map((cells) => cells.map((c) => (c == null ? '' : String(c))).join('\t')).join('\n');
}

// 교체 계획. existingRows: 학생 시트의 머리글 아래 모든 줄(5칸), target: { grade, class }, newRows: [{ number, name }]
// 돌려주는 값:
//   rows: 시트 2행부터 쓸 새 내용(5칸씩). 다른 학급의 줄은 원래 순서 그대로, 바꾼 학급의 줄은 맨 뒤에 번호순.
//         빈 줄은 빠진다. 이름은 쓰기 규칙대로 작은따옴표를 붙인 글이다.
//   replaced: 바뀌는 기존 줄 수(그 학급의 숨긴 학생 포함), added: 새 줄 수, kept: 그대로 둔 다른 학급 줄 수
//   clearCount: 새 내용 뒤에 지워야 하는 남는 줄 수
function planReplace(existingRows, target, newRows) {
  const isEmpty = (r) => r.every((v) => v === '' || v === null || v === undefined);
  const sameClass = (r) => asInt(r[0]) === target.grade && asInt(r[1]) === target.class;
  const others = [];
  let replaced = 0;
  for (const r of existingRows) {
    if (isEmpty(r)) continue;
    if (sameClass(r)) replaced++;
    else others.push(r);
  }
  const keep = others.map((r) => [r[0], r[1], r[2], nameCell(r[3]), r[4] == null ? '' : r[4]]);
  const added = [...newRows].sort((a, b) => a.number - b.number).map((r) => [target.grade, target.class, r.number, toCellText(r.name), 'Y']);
  const rows = [...keep, ...added];
  return { rows, replaced, added: added.length, kept: keep.length, clearCount: Math.max(existingRows.length - rows.length, 0) };
}

const asInt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : null) : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);

// 읽어 온 이름을 다시 쓸 글로: 시트가 접두 작은따옴표를 저장값에서 빼고 돌려주므로 다시 붙여야 같은 값이 된다
function nameCell(v) {
  if (v === '' || v === null || v === undefined) return '';
  return toCellText(String(v));
}

return { LIMITS, parseRosterText, validateTarget, rowsToText, planReplace };
})();

const zipRead_ = (() => {
// zip 읽기 (이슈 #17, xlsx 파일은 zip이다). 환경에 의존하지 않는다: 바이트(Uint8Array)를 받고, 압축 풀기는 인자로 받는다.
//
// 브라우저에서는 DecompressionStream('deflate-raw')로, Node 시험에서는 node:zlib로 풀도록 inflate를 바깥에서 넣는다.
// 지원하는 것: 저장(0)·deflate(8), 중앙 디렉터리 읽기. 지원하지 않는 것: zip64, 암호 걸린 파일, 여러 조각 zip.
// 오류는 Error에 code를 붙여 던진다: zip_broken, zip64, encrypted, zip_too_big, no_inflate.

const ZIP_LIMITS = Object.freeze({
  MAX_ENTRIES: 2000, // 한 zip 안의 파일 수
  MAX_ENTRY_BYTES: 30 * 1024 * 1024, // 한 파일을 푼 크기 (zip 폭탄 방지)
  MAX_TOTAL_BYTES: 100 * 1024 * 1024, // 우리가 푸는 파일 크기의 합
});

const fail = (code, message) => Object.assign(new Error(message), { code });

// 중앙 디렉터리를 읽는다. 돌려주는 값: [{ name, method, flags, compressedSize, size, offset }]
function readZipDirectory(bytes) {
  if (!(bytes instanceof Uint8Array)) throw fail('zip_broken', 'zip 바이트가 아닙니다');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  if (len < 22) throw fail('zip_broken', 'zip이 너무 짧습니다');
  // 끝 기록(EOCD)을 뒤에서부터 찾는다 (뒤에 주석이 최대 65535바이트 붙을 수 있다)
  let eocd = -1;
  for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw fail('zip_broken', 'zip의 끝 기록을 찾지 못했습니다');
  const count = view.getUint16(eocd + 10, true);
  const dirSize = view.getUint32(eocd + 12, true);
  const dirOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) throw fail('zip64', 'zip64는 읽지 않습니다');
  if (count > ZIP_LIMITS.MAX_ENTRIES) throw fail('zip_too_big', 'zip 안의 파일이 너무 많습니다');
  if (dirOffset + dirSize > len) throw fail('zip_broken', '중앙 디렉터리 위치가 잘못됐습니다');

  const entries = [];
  const utf8 = new TextDecoder('utf-8');
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > len || view.getUint32(p, true) !== 0x02014b50) throw fail('zip_broken', '중앙 디렉터리 항목이 잘못됐습니다');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw fail('zip64', 'zip64는 읽지 않습니다');
    if (p + 46 + nameLen > len) throw fail('zip_broken', '파일 이름이 잘못됐습니다');
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, flags, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// 한 파일의 내용을 꺼내는 함수를 만든다. inflate(Uint8Array) → Promise<Uint8Array>는 deflate(raw) 풀기.
// 만든 함수 하나가 푸는 크기의 합도 제한한다.
function makeExtractor(bytes, inflate) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  return async function extract(entry) {
    if ((entry.flags & 1) !== 0) throw fail('encrypted', '암호가 걸린 파일입니다');
    if (entry.size > ZIP_LIMITS.MAX_ENTRY_BYTES) throw fail('zip_too_big', `${entry.name}이(가) 너무 큽니다`);
    total += entry.size;
    if (total > ZIP_LIMITS.MAX_TOTAL_BYTES) throw fail('zip_too_big', '압축을 푼 크기가 너무 큽니다');
    const p = entry.offset;
    if (p + 30 > bytes.byteLength || view.getUint32(p, true) !== 0x04034b50) throw fail('zip_broken', '파일 머리가 잘못됐습니다');
    const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
    const end = start + entry.compressedSize;
    if (end > bytes.byteLength) throw fail('zip_broken', '파일 내용이 잘렸습니다');
    const raw = bytes.subarray(start, end);
    if (entry.method === 0) return raw;
    if (entry.method !== 8) throw fail('zip_broken', `지원하지 않는 압축 방식(${entry.method})입니다`);
    if (typeof inflate !== 'function') throw fail('no_inflate', '압축 풀기 기능이 없습니다');
    const out = await inflate(raw);
    if (!(out instanceof Uint8Array) || out.byteLength !== entry.size) throw fail('zip_broken', '압축을 푼 크기가 맞지 않습니다');
    return out;
  };
}

return { ZIP_LIMITS, readZipDirectory, makeExtractor };
})();

const xmlLite_ = (() => {
// 아주 작은 XML 읽기 (이슈 #17, xlsx 안의 XML용). 환경에 의존하지 않는다(브라우저의 DOMParser를 쓰지 않아 Node에서도 시험한다).
//
// 지원: 요소·속성·글자·CDATA·주석·XML 선언, 기본 문자 참조(&amp; &lt; &gt; &quot; &apos; &#N; &#xH;).
// 이름 앞 접두(x:, r:)는 떼고 본다. DOCTYPE은 받지 않는다(엔티티 부풀리기 공격을 막으려고).
// 요소 모양: { name, attrs: { 이름: 값 }, children: [요소], text: 직접 들어 있는 글자 }

const XML_LIMITS = Object.freeze({ MAX_CHARS: 40 * 1024 * 1024, MAX_NODES: 600000, MAX_DEPTH: 64 });

const fail = (message) => Object.assign(new Error(message), { code: 'xml_broken' });
const local = (qname) => qname.slice(qname.indexOf(':') + 1);

function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
  });
}

function parseXml(xml) {
  if (typeof xml !== 'string') throw fail('XML이 글자가 아닙니다');
  if (xml.length > XML_LIMITS.MAX_CHARS) throw fail('XML이 너무 큽니다');
  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let nodes = 0;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, textEnd));
    if (lt < 0) break;
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      if (e < 0) throw fail('주석이 닫히지 않았습니다');
      i = e + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const e = src.indexOf(']]>', i + 9);
      if (e < 0) throw fail('CDATA가 닫히지 않았습니다');
      stack[stack.length - 1].text += src.slice(i + 9, e);
      i = e + 3;
    } else if (src.startsWith('\u003c?', i) /* XML 선언·처리 명령. HTML에 끼우는 묶음에 여는 꺾쇠와 물음표가 붙어 나오면 안 돼서 이스케이프로 쓴다 */) {
      const e = src.indexOf('?>', i + 2);
      if (e < 0) throw fail('처리 명령이 닫히지 않았습니다');
      i = e + 2;
    } else if (src.startsWith('<!', i)) {
      throw fail('DOCTYPE 같은 선언은 읽지 않습니다');
    } else if (src.startsWith('</', i)) {
      const e = src.indexOf('>', i);
      if (e < 0) throw fail('닫는 태그가 닫히지 않았습니다');
      const name = local(src.slice(i + 2, e).trim());
      const top = stack.pop();
      if (stack.length === 0 || top.name !== name) throw fail(`태그가 맞지 않습니다: ${name}`);
      i = e + 1;
    } else {
      // 여는 태그. 속성 값 안의 '>'를 건너뛰며 끝을 찾는다.
      let j = i + 1;
      let quote = '';
      while (j < n) {
        const ch = src[j];
        if (quote !== '') {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
        j++;
      }
      if (j >= n) throw fail('태그가 닫히지 않았습니다');
      let inner = src.slice(i + 1, j);
      const selfClose = inner.endsWith('/');
      if (selfClose) inner = inner.slice(0, -1);
      const m = inner.match(/^([^\s/>]+)([\s\S]*)$/);
      if (m === null) throw fail('태그 이름이 없습니다');
      const attrs = {};
      for (const a of m[2].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decodeEntities(a[2] != null ? a[2] : a[3] != null ? a[3] : '');
      if (++nodes > XML_LIMITS.MAX_NODES) throw fail('요소가 너무 많습니다');
      const el = { name: local(m[1]), attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(el);
      if (!selfClose) {
        if (stack.length >= XML_LIMITS.MAX_DEPTH) throw fail('태그가 너무 깊습니다');
        stack.push(el);
      }
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw fail('닫히지 않은 태그가 있습니다');
  if (root.children.length !== 1) throw fail('루트 요소가 하나가 아닙니다');
  return root.children[0];
}

// 도우미
const childrenOf = (el, name) => el.children.filter((c) => c.name === name);
const firstChild = (el, name) => el.children.find((c) => c.name === name) || null;
// 요소 아래의 모든 <name> 글자를 이어 붙인다 (공유 문자열의 <r><t>…</t></r> 조각을 잇는 데 쓴다). skip에 든 이름의 하위는 건너뛴다.
function joinedText(el, name, skip = []) {
  let out = '';
  for (const c of el.children) {
    if (skip.includes(c.name)) continue;
    if (c.name === name) out += c.text;
    else out += joinedText(c, name, skip);
  }
  return out;
}

return { XML_LIMITS, decodeEntities, parseXml, childrenOf, firstChild, joinedText };
})();

const xlsxRead_ = (() => {
// xlsx 읽기 (이슈 #17). 환경에 의존하지 않는다: 바이트와 압축 풀기 함수를 받아 시트마다 글자 표(rows)를 돌려준다.
// 브라우저는 DecompressionStream, Node 시험은 node:zlib을 inflate로 넣는다.
//
// 읽는 것: 시트 이름·순서(숨긴 시트는 건너뜀), 공유 문자열, 직접 든 글(inlineStr), 숫자, 병합된 칸.
// 병합: 위아래로 합쳐진 칸(학년·반 열)은 맨 위 값을 아래 칸에도 채운다. 좌우로만 합쳐진 칸(제목 행)은 그대로 둔다.
// 수식은 계산해 둔 값(<v>)을 읽는다. 서식·그림·차트는 무시한다.
// 오류는 Error에 code를 붙여 던진다: not_xlsx, xml_broken, zip_*, no_inflate.

const { readZipDirectory, makeExtractor } = zipRead_;
const { parseXml, childrenOf, firstChild, joinedText } = xmlLite_;

const XLSX_LIMITS = Object.freeze({
  MAX_SHEETS: 60,
  MAX_ROWS: 3000, // 시트마다 읽는 줄 수 (명단은 학교 전체여도 이보다 훨씬 적다)
  MAX_COLS: 40,
});

const fail = (code, message) => Object.assign(new Error(message), { code });

// 'AB12' → { row: 11, col: 27 } (0부터). 모양이 아니면 null
function parseCellRef(ref) {
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec((ref == null ? '' : String(ref)));
  if (m === null) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

// 'A2:A27' → { r1, c1, r2, c2 }. 칸 하나('B3')도 받는다
function parseRange(ref) {
  const [a, b = a] = (ref == null ? '' : String(ref)).split(':');
  const p = parseCellRef(a);
  const q = parseCellRef(b);
  if (p === null || q === null) return null;
  return { r1: Math.min(p.row, q.row), c1: Math.min(p.col, q.col), r2: Math.max(p.row, q.row), c2: Math.max(p.col, q.col) };
}

// 엑셀이 글자 안에 넣는 _x000D_ 같은 이스케이프를 푼다
const unescapeX = (s) => (s.includes('_x') ? s.replace(/_x([0-9a-fA-F]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16))) : s);

// 숫자 칸의 글자: 정수는 군더더기 없이 ('10101', '3'), 소수는 읽은 그대로
function numberText(v) {
  const t = (v == null ? '' : String(v)).trim();
  if (t === '') return '';
  const n = Number(t);
  return Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : t;
}

function readSharedStrings(root) {
  return childrenOf(root, 'si').map((si) => unescapeX(joinedText(si, 't', ['rPh', 'phoneticPr'])));
}

function readSheet(root, shared) {
  const data = firstChild(root, 'sheetData');
  const rows = [];
  let truncated = false;
  const put = (r, c, text) => {
    if (r >= XLSX_LIMITS.MAX_ROWS || c >= XLSX_LIMITS.MAX_COLS) { if (text !== '') truncated = true; return; }
    while (rows.length <= r) rows.push([]);
    const row = rows[r];
    while (row.length <= c) row.push('');
    row[c] = text;
  };
  // 그 칸의 글자. 없는 줄·칸은 ''
  const cellAt = (r, c) => {
    const row = rows[r];
    const v = row === undefined ? undefined : row[c];
    return v == null ? '' : v;
  };
  if (data !== null) {
    let seqRow = -1;
    for (const rowEl of childrenOf(data, 'row')) {
      const rn = Number(rowEl.attrs.r);
      seqRow = Number.isInteger(rn) && rn >= 1 ? rn - 1 : seqRow + 1;
      let seqCol = -1;
      for (const c of childrenOf(rowEl, 'c')) {
        const pos = parseCellRef(c.attrs.r);
        const col = pos === null ? seqCol + 1 : pos.col;
        seqCol = col;
        const type = c.attrs.t == null ? 'n' : c.attrs.t;
        const v = firstChild(c, 'v');
        let text = '';
        const vText = v === null ? undefined : v.text;
        if (type === 's') { const sv = shared[Number(vText)]; text = sv == null ? '' : sv; }
        else if (type === 'inlineStr') text = unescapeX(joinedText(firstChild(c, 'is') || { children: [] }, 't', ['rPh']));
        else if (type === 'str' || type === 'd') text = unescapeX(vText == null ? '' : vText);
        else if (type === 'b') text = vText !== undefined && vText.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') text = '';
        else text = numberText(vText);
        put(pos === null ? seqRow : pos.row, col, text);
      }
    }
  }
  // 병합: 위아래로 이어진 칸은 맨 위 값을 채운다
  const merges = [];
  const mc = firstChild(root, 'mergeCells');
  if (mc !== null) {
    for (const m of childrenOf(mc, 'mergeCell')) {
      const r = parseRange(m.attrs.ref);
      if (r === null) continue;
      merges.push(r);
      if (r.r2 === r.r1) continue;
      const top = cellAt(r.r1, r.c1);
      if (top === '') continue;
      for (let rr = r.r1; rr <= Math.min(r.r2, XLSX_LIMITS.MAX_ROWS - 1); rr++) {
        for (let cc = r.c1; cc <= Math.min(r.c2, XLSX_LIMITS.MAX_COLS - 1); cc++) {
          if (cellAt(rr, cc) === '') put(rr, cc, top);
        }
      }
    }
  }
  while (rows.length > 0 && rows[rows.length - 1].every((v) => v === '')) rows.pop();
  return { rows, merges, truncated };
}

// 'xl/' 아래 상대 경로를 풀어 정규화한다 ('/xl/worksheets/a.xml', 'worksheets/a.xml')
function resolveTarget(target) {
  const t = (target == null ? '' : String(target));
  return t.startsWith('/') ? t.slice(1) : 'xl/' + t;
}

// bytes: Uint8Array, inflate: (Uint8Array) => Promise<Uint8Array>
// 돌려주는 값: { sheets: [{ name, rows, merges, truncated }] }
async function readXlsx(bytes, inflate) {
  const entries = readZipDirectory(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const extract = makeExtractor(bytes, inflate);
  const text = async (name) => new TextDecoder('utf-8').decode(await extract(byName.get(name)));

  if (!byName.has('xl/workbook.xml')) throw fail('not_xlsx', 'xlsx 파일이 아닙니다 (xl/workbook.xml이 없습니다)');
  const workbook = parseXml(await text('xl/workbook.xml'));
  const rels = new Map();
  if (byName.has('xl/_rels/workbook.xml.rels')) {
    for (const r of childrenOf(parseXml(await text('xl/_rels/workbook.xml.rels')), 'Relationship')) rels.set(r.attrs.Id, r.attrs.Target);
  }
  const shared = byName.has('xl/sharedStrings.xml') ? readSharedStrings(parseXml(await text('xl/sharedStrings.xml'))) : [];

  const sheetEls = childrenOf(firstChild(workbook, 'sheets') || { children: [] }, 'sheet').slice(0, XLSX_LIMITS.MAX_SHEETS);
  const sheets = [];
  for (const [i, s] of sheetEls.entries()) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = rels.has(s.attrs.id) && rels.get(s.attrs.id) != null ? rels.get(s.attrs.id) : `worksheets/sheet${i + 1}.xml`;
    const path = resolveTarget(target);
    if (!byName.has(path)) continue;
    const parsed = readSheet(parseXml(await text(path)), shared);
    sheets.push({ name: s.attrs.name == null ? `Sheet${i + 1}` : s.attrs.name, ...parsed });
  }
  return { sheets };
}

return { XLSX_LIMITS, parseCellRef, parseRange, readXlsx };
})();

const rosterFile_ = (() => {
// 명단 파일 올리기 (이슈 #17, docs/spec-poc1.md 5-5). 환경에 의존하지 않는다.
// 파일(xlsx, csv, 텍스트)의 바이트를 읽어 "학급별 묶음(groups)"으로 나눈다. 묶음마다 학년·반(찾았으면)과
// 붙여넣기와 같은 글(text)을 만든다. 그 글은 서버의 같은 파서·검사(parseRosterText)를 거친다: 파일과 붙여넣기의 검증 길이 하나다.
// 파일 내용은 이 안에서만 읽고 어디로도 보내지 않는다(네트워크·저장소 접근이 없다).
//
// 학년·반을 찾는 순서 (시트 하나마다, 앞에서 찾으면 멈춘다)
//   1. 열: 머리글에 학년·반·번호·이름 열이 다 있으면 그 열에서 읽는다. 비어 있는 학년·반 칸은 위 칸 값을 이어 쓴다(병합된 칸은 xlsx 읽기가 이미 채운다).
//   2. 제목 행: '1학년 3반'이 든 줄(다른 칸은 비거나 두 칸까지). 한 시트에 여러 개면 그 줄부터 다음 제목 줄 앞까지가 한 학급(반 블록).
//   3. 학번: 번호 칸이 5자리 숫자(예 10101 = 1학년 01반 01번)이면 학년·반·번호로 나눈다.
//   4. 탭 이름 / 파일 이름: '1-3', '1_3', '1.3', '1학년 3반', '1학년3반'.
//   5. 못 찾으면 학년·반이 비어 있는(null) 묶음. 창에서 사람이 정한다.
// 묶음의 text에서 번호·이름 두 칸 줄만 만든다(머리글 열 위치를 따라 고른다). 합계처럼 번호가 아닌 줄도 그대로 넘겨 파서가 건너뛰게 한다.

const { parseRosterText, rowsToText, validateTarget, LIMITS } = rosterParse_;
const { readXlsx } = xlsxRead_;
const { decodeBytes, parseDelimited } = csvRead_;

const FILE_LIMITS = Object.freeze({
  MAX_FILE_BYTES: 5 * 1024 * 1024,
  MAX_GROUPS: 120,
  HEADER_SCAN_ROWS: 15, // 머리글을 찾는 위쪽 줄 수
});

const fail = (code, message) => Object.assign(new Error(message), { code });
const compact = (s) => (s == null ? '' : String(s)).replace(/\s+/g, '').toLowerCase();
const squash = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const cell = (row, i) => squash(row[i] == null ? '' : row[i]);
const isBlankRow = (row) => row.every((c) => squash(c) === '');

const NUM_HEADERS = new Set(['번호', '번', '학번', '연번', '순번', '출석번호', 'no', 'no.']);
const NAME_HEADERS = new Set(['이름', '성명', '학생', '학생명', '학생이름', 'name']);
const GC_TITLE_RE = /(\d)\s*학년\s*(\d{1,2})\s*반/;
const GC_NAME_RE = /^\s*(\d)\s*(?:학년|[-_.])\s*(\d{1,2})\s*(?:반)?\s*$/;

// 학년·반이 맞는 범위인지 보고 { grade, class } 또는 null
function target(g, c) {
  const t = validateTarget(Number(g), Number(c));
  return t.ok ? { grade: t.grade, class: t.class } : null;
}

// 탭 이름·파일 이름에서 학년·반을 찾는다
function classFromName(name) {
  const s = (name == null ? '' : String(name));
  const m = GC_TITLE_RE.exec(s) || GC_NAME_RE.exec(s);
  return m === null ? null : target(m[1], m[2]);
}

// 제목 줄에서 학년·반을 찾는다: 칸이 3개를 넘게 차 있는 줄은 자료 줄이라 제외
function classFromTitleRow(row) {
  const filled = row.map(squash).filter((c) => c !== '');
  if (filled.length === 0 || filled.length > 3) return null;
  const m = GC_TITLE_RE.exec(filled.join(' '));
  return m === null ? null : target(m[1], m[2]);
}

// 5자리 학번 → { grade, class, number } 또는 null. 10101 = 1학년 01반 01번
function decodeStudentId(text) {
  const m = /^(\d)(\d{2})(\d{2})$/.exec(squash(text));
  if (m === null) return null;
  const t = target(m[1], Number(m[2]));
  const number = Number(m[3]);
  return t === null || number < 1 ? null : { grade: t.grade, class: t.class, number };
}

// 머리글 줄을 찾는다. need: 찾아야 하는 열 { num, name, grade?, klass? } → 열 위치 또는 null
function findHeader(rows, wantGradeClass) {
  const limit = Math.min(rows.length, FILE_LIMITS.HEADER_SCAN_ROWS);
  for (let r = 0; r < limit; r++) {
    const c = rows[r].map(compact);
    const ni = c.findIndex((v) => NUM_HEADERS.has(v));
    const mi = c.findIndex((v) => NAME_HEADERS.has(v));
    if (ni < 0 || mi < 0 || ni === mi) continue;
    if (!wantGradeClass) return { row: r, num: ni, name: mi };
    const gi = c.findIndex((v) => v === '학년');
    const ki = c.findIndex((v) => v === '반');
    if (gi >= 0 && ki >= 0) return { row: r, num: ni, name: mi, grade: gi, klass: ki };
  }
  return null;
}

// 한 학급 줄들을 [번호, 이름] 표로 줄인다. 머리글이 있으면 그 열 위치를 따르고(머리글 위의 줄은 버린다), 없으면 첫 두 칸.
function projectTable(rows) {
  const header = findHeader(rows, false);
  // 머리글이 없으면 첫 두 칸. 한 칸짜리 줄(탭·쉼표 없는 글자 파일의 '1 별하늘')은 그대로 둬 파서가 공백으로 나누게 한다.
  const body = header === null ? rows.map((r) => (r.length <= 1 ? [cell(r, 0)] : [cell(r, 0), cell(r, 1)])) : rows.slice(header.row + 1).map((r) => [cell(r, header.num), cell(r, header.name)]);
  return body.filter((r) => r[0] !== '' || r[1] !== '');
}

// ---------- 시트 하나에서 묶음 찾기 ----------
// 돌려주는 값: { groups: [{ grade, class, source, table }], dropped }
function detectSheet(sheet, nameSource) {
  const rows = sheet.rows;

  // 1. 열
  const header = findHeader(rows, true);
  if (header !== null) {
    const byKey = new Map();
    let curG = null;
    let curC = null;
    let dropped = 0;
    for (const r of rows.slice(header.row + 1)) {
      if (isBlankRow(r)) continue;
      const g = cell(r, header.grade);
      const k = cell(r, header.klass);
      const num = cell(r, header.num);
      const name = cell(r, header.name);
      if (g !== '' && !/^\d+\s*(학년)?$/.test(g)) {
        // 합계 같은 줄: 지금 학급에 붙여 파서가 건너뛰게 한다
        if (curG !== null) byKey.get(`${curG}-${curC}`).table.push([g, name || num]);
        continue;
      }
      if (g !== '') curG = Number(g.match(/^\d+/)[0]);
      if (k !== '') { const cm = k.match(/^\d+/); curC = cm === null ? NaN : Number(cm[0]); }
      const t = curG === null || curC === null ? null : target(curG, curC);
      if (t === null) { dropped++; continue; }
      const key = `${t.grade}-${t.class}`;
      if (!byKey.has(key)) byKey.set(key, { grade: t.grade, class: t.class, source: 'columns', table: [] });
      byKey.get(key).table.push([num, name]);
    }
    return { groups: [...byKey.values()], dropped };
  }

  // 2. 제목 행 (반 블록)
  const titles = [];
  rows.forEach((r, i) => {
    const t = classFromTitleRow(r);
    if (t !== null) titles.push({ index: i, ...t });
  });
  if (titles.length > 0) {
    const groups = titles.map((t, n) => {
      const end = n + 1 < titles.length ? titles[n + 1].index : rows.length;
      return { grade: t.grade, class: t.class, source: 'title', table: projectTable(rows.slice(t.index + 1, end)) };
    });
    return { groups, dropped: 0 };
  }

  // 3. 5자리 학번
  const table = projectTable(rows);
  const numeric = table.filter((r) => /^\d+$/.test(r[0]));
  const idRows = numeric.filter((r) => /^\d{5}$/.test(r[0]));
  if (idRows.length > 0 && idRows.length >= numeric.length * 0.6) {
    const byKey = new Map();
    let current = null;
    let dropped = 0;
    for (const r of table) {
      if (/^\d+$/.test(r[0])) {
        const id = decodeStudentId(r[0]);
        if (id === null) { dropped++; current = null; continue; }
        const key = `${id.grade}-${id.class}`;
        if (!byKey.has(key)) byKey.set(key, { grade: id.grade, class: id.class, source: 'studentId', table: [] });
        current = byKey.get(key);
        current.table.push([String(id.number), r[1]]);
      } else if (current !== null) {
        current.table.push(r); // 합계 같은 줄은 앞 학급에 붙여 파서가 건너뛰게 한다
      }
    }
    return { groups: [...byKey.values()], dropped };
  }

  // 4. 탭 이름 / 파일 이름, 5. 못 찾음
  const t = classFromName(sheet.name);
  return { groups: [{ grade: t === null ? null : t.grade, class: t === null ? null : t.class, source: t === null ? null : nameSource, table }], dropped: 0 };
}

// sheets: [{ name, rows }] → { groups, notes }. 번호·이름 줄이 하나도 없는 묶음은 뺀다.
function detectGroups(sheets, nameSource = 'sheetName') {
  const groups = [];
  const notes = [];
  for (const sheet of sheets) {
    const found = detectSheet(sheet, nameSource);
    let kept = 0;
    for (const g of found.groups) {
      const text = rowsToText(g.table);
      const parsed = parseRosterText(text);
      // 번호가 있는 줄이 하나도 없으면(안내 문구뿐인 탭 등) 명단이 아니다
      if (parsed.rows.length === 0 && parsed.problems.every((p) => p.code === 'missing_number')) continue;
      kept++;
      groups.push({
        grade: g.grade,
        class: g.class,
        source: g.source,
        sheet: sheet.name,
        readCount: parsed.readCount,
        registerCount: parsed.registerCount,
        problemCount: parsed.problems.length,
        tooLong: text.length > LIMITS.MAX_TEXT_LEN,
        text,
      });
    }
    if (kept === 0) notes.push(`'${sheet.name}'에서 번호와 이름 줄을 찾지 못해 건너뛰었습니다.`);
    if (found.dropped > 0) notes.push(`'${sheet.name}'에서 학년·반이나 학번을 해석하지 못한 ${found.dropped}줄은 뺐습니다.`);
    if (sheet.truncated) notes.push(`'${sheet.name}'이(가) 너무 커서 일부만 읽었습니다.`);
  }
  const orderOf = (v) => (v == null ? 99 : v);
  groups.sort((a, b) => orderOf(a.grade) - orderOf(b.grade) || orderOf(a.class) - orderOf(b.class));
  groups.forEach((g, i) => { g.id = i; });
  if (groups.length > FILE_LIMITS.MAX_GROUPS) {
    notes.push(`학급이 ${groups.length}개라 앞의 ${FILE_LIMITS.MAX_GROUPS}개만 보여 줍니다.`);
    groups.length = FILE_LIMITS.MAX_GROUPS;
  }
  return { groups, notes };
}

const baseName = (fileName) => (fileName == null ? '' : String(fileName)).replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');

// 파일 바이트를 읽는다. inflate는 xlsx 안의 압축을 푸는 함수(브라우저: DecompressionStream, 시험: node:zlib).
// 돌려주는 값: { kind: 'xlsx' | 'text', encoding, sheetCount, groups, notes }
// 오류(code): too_big, empty, xls_old, unsupported_type, not_xlsx, zip_broken, zip64, encrypted, zip_too_big, no_inflate, xml_broken
async function readUpload(bytes, fileName, { inflate } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw fail('empty', '빈 파일입니다');
  if (bytes.byteLength > FILE_LIMITS.MAX_FILE_BYTES) throw fail('too_big', '파일이 너무 큽니다');
  const is = (...sig) => sig.every((v, i) => bytes[i] === v);
  if (is(0x50, 0x4b, 0x03, 0x04)) {
    const { sheets } = await readXlsx(bytes, inflate);
    const found = detectGroups(sheets, 'sheetName');
    return { kind: 'xlsx', encoding: null, sheetCount: sheets.length, groups: found.groups, notes: found.notes };
  }
  if (is(0xd0, 0xcf, 0x11, 0xe0)) throw fail('xls_old', '예전 형식(.xls)입니다');
  const utf16 = is(0xff, 0xfe) || is(0xfe, 0xff);
  if (!utf16 && bytes.subarray(0, 4096).includes(0)) throw fail('unsupported_type', '글자 파일이 아닙니다');
  const decoded = decodeBytes(bytes);
  const rows = parseDelimited(decoded.text);
  const found = detectGroups([{ name: baseName(fileName), rows }], 'fileName');
  const notes = [...found.notes];
  if (decoded.lossy) notes.push('읽을 수 없는 글자가 섞여 있습니다. 파일을 UTF-8 또는 xlsx로 저장해 다시 올려 보세요.');
  return { kind: 'text', encoding: decoded.encoding, sheetCount: 1, groups: found.groups, notes };
}

return { FILE_LIMITS, classFromName, decodeStudentId, detectGroups, readUpload };
})();

const screenUpdate_ = (() => {
// 화면 코드 업데이트 2단계 (docs/design-auto-update.md 3장 (b-2)·7장, docs/decisions.md `화면 코드 업데이트 (2026-12-23 결정)`).
// 보드(?page=board)·교사용 웹(?page=teacher)은 학교 서버가 연다. 그 안의 껍데기가 개발자 공개 페이지의 /api<N>/에서
// 서명된 목록(manifest.json + manifest.sig)과 화면 묶음(<page>.json)을 받아 확인한 뒤에만 그린다. 아니면 학교 서버에 든 내장본을 그린다.
//
// 규칙
// - 이 파일은 아무것도 import하지 않는다. 껍데기(server/screen_loader.html)에 따로 들어가므로, 화면용 core(core_client)와
//   같은 전역 이름(version_ 등)을 만들면 화면 코드를 실행할 때 이름이 겹쳐 깨진다(tools/sync-core.mjs가 확인).
// - 개발자 공개 페이지에는 주소만 있는 GET을 보낸다. 쿠키·Referer를 보내지 않는다(credentials: 'omit', referrerPolicy: 'no-referrer').
//   학교 서버 주소·교사 열쇠·토큰·학생 정보는 주소·헤더·본문 어디에도 넣지 않는다(절대 규칙 2).
// - 받은 글은 서명과 해시가 맞을 때만 쓴다. 서명 확인 도구(crypto.subtle)가 없거나, 공개키가 자리표시자이거나,
//   5초 안에 끝나지 않거나, 무엇이든 틀리면 내장본이다(지금보다 나빠지지 않는다).
// - 내장본과 공개 페이지 화면은 둘 중 하나만, 한 번만 실행한다(createOnce). 받기 실패(onerror)와 시간 초과가 둘 다 와도 예비 전환은 한 번이다.
// - 공개 페이지 화면이 실행 중에 깨지면 이 기기에 그 묶음 표시(목록 해시)를 남기고 다시 연다. 다음에는 그 묶음을 건너뛰고 내장본을 쓴다.

const MANIFEST_FORMAT = 1;
const LOAD_TIMEOUT_MS = 5000;
const MAX_FILE_BYTES = 2000000; // 묶음 한 개의 최대 크기. 넘으면 받지 않은 것으로 본다
const MAX_MANIFEST_BYTES = 4096;
const PAGES = ['board', 'teacher'];
const SCREEN_UPDATE_PROP = 'SCREEN_UPDATE'; // Script Properties. 'off'이면 내장본만 쓴다. 없거나 그 밖의 값이면 켜짐
const BAD_STORE_KEY = 'chilpari.screen.bad'; // 이 기기에서 실행 중에 깨진 묶음의 목록 해시
const OK_FLAG = '__chilpariScreenOk'; // 공개 페이지 화면 JS가 끝까지 돌았는지 껍데기가 확인하는 전역 표시

// ---------- 설정 값 모양 ----------

// 개발자 공개 페이지 주소: https, 호스트와 경로, '/'로 끝남. 쿼리·조각 없음
const BASE_RE = /^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9._-]+)*\/$/;
const isBaseUrl = (s) => typeof s === 'string' && s.length <= 200 && BASE_RE.test(s);

// 공개키: P-256 압축하지 않은 점(65바이트, 0x04로 시작)의 base64(88자). 자리표시자('')는 false
function isPublicKeyText(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(s)) return false;
  const bytes = base64ToBytes(s);
  return bytes !== null && bytes.length === 65 && bytes[0] === 4;
}

const isApi = (n) => Number.isInteger(n) && n >= 1 && n <= 9999;

// 이 서버에 맞는 화면 폴더 주소. 모양이 틀리면 null
function apiDirUrl(base, api) {
  if (!isBaseUrl(base) || !isApi(api)) return null;
  return `${base}api${api}/`;
}

const bundleName = (page) => (PAGES.includes(page) ? `${page}.json` : null);

// ---------- base64 (atob가 없는 곳에서도 같게) ----------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

// 표준 base64 → Uint8Array. 모양이 틀리면 null
function base64ToBytes(s) {
  if (typeof s !== 'string' || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((s[i + 2] === '=' ? 0 : B64.indexOf(s[i + 2])) << 6) | (s[i + 3] === '=' ? 0 : B64.indexOf(s[i + 3]));
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

// ---------- 버전 비교 (version.js를 import하지 않으려고 따로 둔다) ----------

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

// a >= b 인가. 모양이 틀리면 false
function versionAtLeast(a, b) {
  const x = typeof a === 'string' ? VERSION_RE.exec(a) : null;
  const y = typeof b === 'string' ? VERSION_RE.exec(b) : null;
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) {
    if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  }
  return true;
}

// ---------- 목록(manifest)과 묶음 ----------
// 목록 모양: { format: 1, api: <정수>, version: '주.부.수', files: { 'board.json': { sha256: '<base64>', size: <바이트> }, ... } }
// 묶음 모양: { format: 1, page: 'board', css, html, core, js } (모두 글자)

const SHA_RE = /^[A-Za-z0-9+/]{43}=$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// 목록 글 → { ok: true, version, file: { name, sha256, size } } 또는 { ok: false, reason }
// api: 이 서버의 API_VERSION, serverVersion: 이 서버의 SERVER_VERSION(내장본 버전). 내장본보다 오래된 화면은 쓰지 않는다
function parseManifest(text, { api, serverVersion, page }) {
  if (typeof text !== 'string' || text.length > MAX_MANIFEST_BYTES) return { ok: false, reason: 'manifest_size' };
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'manifest_json' };
  }
  if (!isPlainObject(m) || m.format !== MANIFEST_FORMAT) return { ok: false, reason: 'manifest_format' };
  if (m.api !== api) return { ok: false, reason: 'manifest_api' };
  if (!VERSION_RE.test(String(m.version))) return { ok: false, reason: 'manifest_version' };
  if (!versionAtLeast(m.version, serverVersion)) return { ok: false, reason: 'older_than_builtin' };
  const name = bundleName(page);
  const f = name && isPlainObject(m.files) && Object.prototype.hasOwnProperty.call(m.files, name) ? m.files[name] : null;
  if (!isPlainObject(f) || !SHA_RE.test(String(f.sha256)) || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_FILE_BYTES) return { ok: false, reason: 'manifest_file' };
  return { ok: true, version: m.version, file: { name, sha256: f.sha256, size: f.size } };
}

// 묶음 글 → { css, html, core, js } 또는 null
function parseBundle(text, page) {
  let b;
  try {
    b = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!isPlainObject(b) || b.format !== MANIFEST_FORMAT || b.page !== page) return null;
  for (const k of ['css', 'html', 'core', 'js']) if (typeof b[k] !== 'string') return null;
  if (b.js.length === 0 || b.core.length === 0) return null;
  return { css: b.css, html: b.html, core: b.core, js: b.js };
}

// ---------- 한 번만 정하기 ----------
// decide(무엇)는 처음 부를 때만 true. 받기 실패와 시간 초과가 함께 와도 화면은 한 번만 그린다.
function createOnce() {
  let chosen = null;
  return {
    decide(kind) {
      if (chosen !== null) return false;
      chosen = kind;
      return true;
    },
    get chosen() {
      return chosen;
    },
  };
}

// ---------- 서명·해시 (WebCrypto. 브라우저와 Node가 같다) ----------

async function sha256Base64(subtle, bytes) {
  return bytesToBase64(new Uint8Array(await subtle.digest('SHA-256', bytes)));
}

// ECDSA P-256 / SHA-256. 서명은 r||s 64바이트(WebCrypto 모양)의 base64. 무엇이든 틀리거나 오류면 false
async function verifySignature(subtle, publicKeyB64, dataBytes, sigText) {
  try {
    if (!isPublicKeyText(publicKeyB64)) return false;
    const sig = base64ToBytes(String(sigText).trim());
    if (sig === null || sig.length !== 64) return false;
    const key = await subtle.importKey('raw', base64ToBytes(publicKeyB64), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return (await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, dataBytes)) === true;
  } catch (e) {
    return false;
  }
}

// ---------- 받기 ----------
// fetchBytes(url) → Promise<Uint8Array> (실패하면 reject). decode(bytes) → 글자(UTF-8)
// 돌려주는 값: { ok: true, version, id, bundle } 또는 { ok: false, reason }. id는 목록의 해시(이 묶음을 가리키는 표시)
async function loadRemote({ fetchBytes, decode, subtle, base, api, serverVersion, page, publicKey }) {
  const dir = apiDirUrl(base, api);
  const name = bundleName(page);
  if (dir === null || name === null) return { ok: false, reason: 'config' };
  if (!isPublicKeyText(publicKey)) return { ok: false, reason: 'no_key' };
  if (!subtle) return { ok: false, reason: 'no_crypto' };
  let manifestBytes;
  let sigBytes;
  try {
    [manifestBytes, sigBytes] = await Promise.all([fetchBytes(dir + 'manifest.json'), fetchBytes(dir + 'manifest.sig')]);
  } catch (e) {
    return { ok: false, reason: 'fetch_manifest' };
  }
  if (manifestBytes.length > MAX_MANIFEST_BYTES || sigBytes.length > 200) return { ok: false, reason: 'manifest_size' };
  if (!(await verifySignature(subtle, publicKey, manifestBytes, decode(sigBytes)))) return { ok: false, reason: 'signature' };
  const m = parseManifest(decode(manifestBytes), { api, serverVersion, page });
  if (!m.ok) return m;
  let bundleBytes;
  try {
    bundleBytes = await fetchBytes(dir + m.file.name);
  } catch (e) {
    return { ok: false, reason: 'fetch_bundle' };
  }
  if (bundleBytes.length !== m.file.size) return { ok: false, reason: 'bundle_size' };
  let hash;
  try {
    hash = await sha256Base64(subtle, bundleBytes);
  } catch (e) {
    return { ok: false, reason: 'no_crypto' };
  }
  if (hash !== m.file.sha256) return { ok: false, reason: 'bundle_hash' };
  const bundle = parseBundle(decode(bundleBytes), page);
  if (bundle === null) return { ok: false, reason: 'bundle_format' };
  return { ok: true, version: m.version, id: await sha256Base64(subtle, manifestBytes), bundle };
}

// ---------- 껍데기 (브라우저) ----------
// env: { document, window, fetch, subtle, setTimeout, clearTimeout, storage, decode, reload }
//   storage: { get(key), set(key, value), remove(key) } (localStorage 감싼 것. 실패하면 throw 해도 된다)
// cfg: { mode: 'on'|'off', base, publicKey, api, serverVersion, page }
// 내장본: 문서 안의 <script type="text/x-chilpari-builtin" data-part="core|page">(실행되지 않는 글)를 차례로 실행한다.
// 결과는 window.chilpariScreen = { source: 'remote'|'builtin', reason, version }에 둔다(진단 화면용, 서버로 보내지 않는다).
function boot(env, cfg) {
  const once = createOnce();
  const doc = env.document;
  const win = env.window;
  let timer = null;

  const unhide = () => {
    const w = doc.getElementById('chilpari-wait');
    if (w && w.parentNode) w.parentNode.removeChild(w);
  };
  const runScript = (text) => {
    const s = doc.createElement('script');
    s.textContent = text;
    doc.body.appendChild(s);
  };

  const builtin = (reason) => {
    if (!once.decide('builtin')) return false;
    if (timer !== null) env.clearTimeout(timer);
    win.chilpariScreen = { source: 'builtin', reason, version: cfg.serverVersion };
    unhide();
    const parts = doc.querySelectorAll('script[type="text/x-chilpari-builtin"]');
    for (let i = 0; i < parts.length; i++) runScript(parts[i].textContent);
    return true;
  };

  const remote = (r) => {
    // 내장본의 자리: 스타일은 가림 스타일(chilpari-wait) 바로 앞, 화면 틀은 body 처음부터 표시(chilpari-screen-end)까지.
    // 이 자리만 걷어 낸다(구글이 페이지에 넣었을 수 있는 다른 것은 건드리지 않는다). 자리를 못 찾으면 내장본
    const wait = doc.getElementById('chilpari-wait');
    const style = wait ? wait.previousElementSibling : null;
    const end = doc.getElementById('chilpari-screen-end');
    if (!style || String(style.tagName).toLowerCase() !== 'style' || !end || end.parentNode !== doc.body) return builtin('config');
    if (!once.decide('remote')) return false;
    if (timer !== null) env.clearTimeout(timer);
    style.parentNode.removeChild(style);
    while (doc.body.firstChild && doc.body.firstChild !== end) doc.body.removeChild(doc.body.firstChild);
    doc.body.removeChild(end);
    const inert = doc.querySelectorAll('script[type="text/x-chilpari-builtin"]');
    for (let i = 0; i < inert.length; i++) if (inert[i].parentNode) inert[i].parentNode.removeChild(inert[i]);
    const st = doc.createElement('style');
    st.textContent = r.bundle.css;
    wait.parentNode.insertBefore(st, wait);
    doc.body.insertAdjacentHTML('afterbegin', r.bundle.html);
    win.chilpariScreen = { source: 'remote', reason: '', version: r.version };
    unhide();
    let marked = true;
    try {
      env.storage.set(BAD_STORE_KEY, r.id); // 끝까지 돌면 지운다. 남아 있으면 다음에 이 묶음을 건너뛴다
    } catch (e) {
      marked = false;
    }
    win[OK_FLAG] = false;
    runScript(r.bundle.core + '\n;window.' + OK_FLAG + ' = "core";');
    if (win[OK_FLAG] === 'core') runScript(r.bundle.js + '\n;window.' + OK_FLAG + ' = true;');
    if (win[OK_FLAG] === true) {
      try {
        env.storage.remove(BAD_STORE_KEY);
      } catch (e) {
        // 지우지 못하면 다음에 내장본을 쓸 뿐이다
      }
      return true;
    }
    // 반쯤 실행된 화면 위에 내장본을 또 돌리지 않는다. 표시를 남겼으면 다시 열어 내장본을 띄운다
    // (표시를 남기지 못했으면 다시 열어도 같은 묶음이 돌므로 다시 열지 않는다)
    win.chilpariScreen = { source: 'remote', reason: 'crashed', version: r.version };
    if (marked) env.reload();
    return true;
  };

  if (cfg.mode !== 'on') return builtin('off');
  if (!isPublicKeyText(cfg.publicKey)) return builtin('no_key');
  if (apiDirUrl(cfg.base, cfg.api) === null || bundleName(cfg.page) === null) return builtin('config');
  if (!env.subtle || typeof env.fetch !== 'function' || typeof env.decode !== 'function') return builtin('no_crypto');
  let bad;
  try {
    bad = env.storage.get(BAD_STORE_KEY);
  } catch (e) {
    return builtin('no_storage'); // 깨진 묶음을 기억할 수 없으면 공개 페이지 화면을 쓰지 않는다(다시 열기가 되풀이되지 않게)
  }

  timer = env.setTimeout(() => builtin('timeout'), LOAD_TIMEOUT_MS);
  const fetchBytes = (url) =>
    env.fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache' }).then((res) => {
      if (!res || !res.ok) throw new Error('http');
      return res.arrayBuffer().then((buf) => {
        if (buf.byteLength > MAX_FILE_BYTES) throw new Error('size');
        return new Uint8Array(buf);
      });
    });
  loadRemote({ fetchBytes, decode: env.decode, subtle: env.subtle, base: cfg.base, api: cfg.api, serverVersion: cfg.serverVersion, page: cfg.page, publicKey: cfg.publicKey })
    .then((r) => {
      if (!r.ok) return builtin(r.reason);
      if (bad === r.id) return builtin('crashed_before');
      return remote(r);
    })
    .catch(() => builtin('error'));
  return true;
}

// 브라우저의 window로 boot의 env를 만든다. 없는 기능은 null로 두어 boot가 내장본을 고르게 한다
function browserEnv(win) {
  return {
    document: win.document,
    window: win,
    fetch: typeof win.fetch === 'function' ? (url, opts) => win.fetch(url, opts) : null,
    subtle: win.crypto && win.crypto.subtle ? win.crypto.subtle : null,
    setTimeout: (f, ms) => win.setTimeout(f, ms),
    clearTimeout: (t) => win.clearTimeout(t),
    storage: {
      get: (k) => win.localStorage.getItem(k),
      set: (k, v) => win.localStorage.setItem(k, v),
      remove: (k) => win.localStorage.removeItem(k),
    },
    decode: typeof win.TextDecoder === 'function' ? (bytes) => new win.TextDecoder('utf-8').decode(bytes) : null,
    reload: () => win.location.reload(),
  };
}

return { MANIFEST_FORMAT, LOAD_TIMEOUT_MS, MAX_FILE_BYTES, MAX_MANIFEST_BYTES, PAGES, SCREEN_UPDATE_PROP, BAD_STORE_KEY, OK_FLAG, isBaseUrl, isPublicKeyText, apiDirUrl, bundleName, bytesToBase64, base64ToBytes, versionAtLeast, parseManifest, parseBundle, createOnce, sha256Base64, verifySignature, loadRemote, boot, browserEnv };
})();

const serverUpdate_ = (() => {
// 서버 코드 업데이트 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정: 공개 업데이트 페이지).
// 학교 관리자가 시트 메뉴 `칠팔이 > 서버 업데이트`를 누르면 학교 서버는 지금 버전과 새 버전을 보이고, 개발자 공개 페이지의 업데이트 페이지(/update/)를
// 새 탭으로 연다. 업데이트 페이지가 서명된 서버 묶음(/server1/)을 확인하고, 관리자 본인의 구글 로그인으로 Apps Script API를 불러
// 이 학교 스크립트의 내용을 바꾸고 새 버전을 만들어 지금 웹앱 배포를 그 버전으로 옮긴다(웹앱 주소는 그대로).
// 이 파일은 묶음의 모양(빌드와 업데이트 페이지가 같이 쓴다)과 학교 서버가 업데이트 페이지로 넘기는 조각(#…)의 모양을 담은 순수 함수다.
//
// 규칙
// - 학교 서버가 업데이트 페이지로 넘기는 값은 스크립트 ID·웹앱 배포 ID·지금 버전뿐이고, 주소의 조각(#)에만 넣는다(GitHub Pages로 가지 않는다).
//   학생 정보·토큰·열쇠·웹앱 주소는 넣지 않는다(절대 규칙 2).
// - 받은 목록(manifest.json)은 서명이 맞을 때만 읽고, 묶음(files.json)은 목록의 SHA-256·크기가 맞을 때만 읽는다(업데이트 페이지가 WebCrypto로 확인).
// - 묶음의 appsscript.json은 필요한 권한을 모두 갖고, 웹앱 설정(나로 실행, 모든 사용자)이 지금과 같아야 한다.
//   아니면 받지 않는다(업데이트 뒤 칠판이 끊기는 묶음을 막는다).
// - 사람에게 보이는 글은 고정 문구와, 모양을 검사한 버전 번호·서명된 변경 요약뿐이다.

const { versionAtLeast } = screenUpdate_;

const SERVER_BUNDLE_FORMAT = 1;
const SERVER_BUNDLE_DIR = 'server1/'; // 묶음 모양(형식 번호)이 바뀌면 server2/로 옮긴다. 옛 서버는 server1/만 본다
const SERVER_FILES_NAME = 'files.json';
const MAX_SERVER_MANIFEST_BYTES = 16384;
const MAX_SERVER_FILES_BYTES = 8000000;
const MAX_CHANGES = 20;
const MAX_CHANGE_CHARS = 200;

const SCOPE_SPREADSHEETS = 'https://www.googleapis.com/auth/spreadsheets';
const SCOPE_EXTERNAL = 'https://www.googleapis.com/auth/script.external_request';
// 서버 묶음의 appsscript.json에 반드시 있어야 하는 권한: 시트, 외부 요청(NEIS·학교 목록·새 버전 확인)
// 학교 스크립트에는 Apps Script API 권한(script.projects·script.deployments)을 두지 않는다. 그 권한은 업데이트 페이지가 관리자에게 그때마다 받는다.
const REQUIRED_SCOPES = Object.freeze([SCOPE_SPREADSHEETS, SCOPE_EXTERNAL]);

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const SHA_RE = /^[A-Za-z0-9+/]{43}=$/;
const SCRIPT_ID_RE = /^[A-Za-z0-9_-]{20,120}$/;
const DEPLOYMENT_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const MAX_FRAGMENT_DEPLOYMENTS = 5;
const FILE_NAME_RE = /^[A-Za-z0-9_]{1,60}$/;
const FILE_TYPES = ['SERVER_JS', 'HTML', 'JSON'];
// 묶음에 반드시 있어야 하는 파일: 설정, 진입점, core, 서버 업데이트 메뉴(빠지면 다음 업데이트 페이지를 열 수 없다)
const REQUIRED_FILES = Object.freeze(['appsscript', 'Code', 'core_generated', 'ServerUpdate', 'ServerUpdatePage']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- 묶음 만들기(빌드)와 받기에 같이 쓰는 모양 ----------

// clasp push가 올리는 파일 이름 → { name, type } (확장자를 뺀 이름). 올리지 않는 파일이면 null
function fileEntryOf(fileName) {
  if (fileName === 'appsscript.json') return { name: 'appsscript', type: 'JSON' };
  let m = /^([A-Za-z0-9_]{1,60})\.js$/.exec(fileName);
  if (m) return { name: m[1], type: 'SERVER_JS' };
  m = /^([A-Za-z0-9_]{1,60})\.html$/.exec(fileName);
  if (m) return { name: m[1], type: 'HTML' };
  return null;
}

// 파일 순서: 설정 → core(다른 파일이 쓰는 전역) → 나머지 .js 이름순 → .html 이름순
function orderServerFiles(files) {
  const rank = (f) => (f.name === 'appsscript' ? 0 : f.name === 'core_generated' ? 1 : f.type === 'SERVER_JS' ? 2 : 3);
  return [...files].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// appsscript.json 글 → { ok: true, scopes } 또는 { ok: false, reason }
function checkAppsscript(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'appsscript_json' };
  }
  if (!isPlainObject(m)) return { ok: false, reason: 'appsscript_json' };
  if (m.timeZone !== 'Asia/Seoul' || m.runtimeVersion !== 'V8') return { ok: false, reason: 'appsscript_runtime' };
  if (!isPlainObject(m.webapp) || m.webapp.executeAs !== 'USER_DEPLOYING' || m.webapp.access !== 'ANYONE_ANONYMOUS') return { ok: false, reason: 'appsscript_webapp' };
  if (!Array.isArray(m.oauthScopes) || m.oauthScopes.some((s) => typeof s !== 'string')) return { ok: false, reason: 'appsscript_scopes' };
  for (const s of REQUIRED_SCOPES) if (m.oauthScopes.indexOf(s) < 0) return { ok: false, reason: 'appsscript_scopes' };
  return { ok: true, scopes: [...m.oauthScopes] };
}

// 지금 프로젝트의 appsscript.json 글(모르면 null)과 새 권한 목록 → 새로 승인받아야 하는 권한
// 지금 목록을 모르거나(권한을 자동으로 정하는 옛 설정) 읽지 못하면 모두 새 권한으로 본다(승인을 한 번 더 받는 쪽이 안전하다)
function scopesAdded(currentAppsscriptText, nextScopes) {
  let current = [];
  try {
    const m = JSON.parse(currentAppsscriptText);
    if (isPlainObject(m) && Array.isArray(m.oauthScopes)) current = m.oauthScopes;
  } catch (e) {
    current = [];
  }
  return (Array.isArray(nextScopes) ? nextScopes : []).filter((s) => current.indexOf(s) < 0);
}

// 변경 요약: 글줄 배열(최대 20줄, 줄마다 200자). 모양이 틀리면 null
function checkChanges(changes) {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > MAX_CHANGES) return null;
  for (const c of changes) if (typeof c !== 'string' || c.trim() === '' || c.length > MAX_CHANGE_CHARS || /[\u0000-\u001f]/.test(c)) return null;
  return [...changes];
}

// ---------- 목록 ----------
// 모양: { format: 1, kind: 'server', version: '주.부.수', api: <정수>, changes: ['…'], files: { 'files.json': { sha256, size } } }
// currentVersion: 이 서버의 SERVER_VERSION. 결과 { ok: true, version, api, changes, file, newer } 또는 { ok: false, reason }
function parseServerManifest(text, currentVersion) {
  if (typeof text !== 'string' || text.length > MAX_SERVER_MANIFEST_BYTES) return { ok: false, reason: 'manifest_size' };
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'manifest_json' };
  }
  // kind가 'server'인 목록만 읽는다. 화면 코드 목록(같은 키로 서명)을 서버 목록으로 쓰지 못하게 한다
  if (!isPlainObject(m) || m.format !== SERVER_BUNDLE_FORMAT || m.kind !== 'server') return { ok: false, reason: 'manifest_format' };
  if (!VERSION_RE.test(String(m.version))) return { ok: false, reason: 'manifest_version' };
  if (!Number.isInteger(m.api) || m.api < 1 || m.api > 9999) return { ok: false, reason: 'manifest_api' };
  const changes = checkChanges(m.changes);
  if (changes === null) return { ok: false, reason: 'manifest_changes' };
  const f = isPlainObject(m.files) && Object.keys(m.files).length === 1 && isPlainObject(m.files[SERVER_FILES_NAME]) ? m.files[SERVER_FILES_NAME] : null;
  if (!f || !SHA_RE.test(String(f.sha256)) || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_SERVER_FILES_BYTES) return { ok: false, reason: 'manifest_file' };
  const newer = VERSION_RE.test(String(currentVersion)) ? !versionAtLeast(currentVersion, m.version) : false;
  return { ok: true, version: m.version, api: m.api, changes, file: { name: SERVER_FILES_NAME, sha256: f.sha256, size: f.size }, newer };
}

// ---------- 묶음 ----------
// 모양: { format: 1, kind: 'server', version, files: [{ name, type, source }] }
// 결과 { ok: true, files(순서 정리됨), scopes } 또는 { ok: false, reason }
function parseServerFiles(text, version) {
  let b;
  try {
    b = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'files_json' };
  }
  if (!isPlainObject(b) || b.format !== SERVER_BUNDLE_FORMAT || b.kind !== 'server' || b.version !== version || !Array.isArray(b.files)) return { ok: false, reason: 'files_format' };
  const seen = {};
  const files = [];
  for (const f of b.files) {
    if (!isPlainObject(f) || typeof f.name !== 'string' || !FILE_NAME_RE.test(f.name) || FILE_TYPES.indexOf(f.type) < 0 || typeof f.source !== 'string') return { ok: false, reason: 'files_entry' };
    if ((f.type === 'JSON') !== (f.name === 'appsscript')) return { ok: false, reason: 'files_entry' };
    const key = f.name.toLowerCase(); // Apps Script는 확장자를 뺀 이름이 겹치면 안 된다
    if (seen[key]) return { ok: false, reason: 'files_duplicate' };
    seen[key] = true;
    files.push({ name: f.name, type: f.type, source: f.source });
  }
  for (const need of REQUIRED_FILES) if (!files.some((f) => f.name === need)) return { ok: false, reason: 'files_missing' };
  const manifest = checkAppsscript(files.find((f) => f.name === 'appsscript').source);
  if (!manifest.ok) return { ok: false, reason: manifest.reason };
  return { ok: true, files: orderServerFiles(files), scopes: manifest.scopes };
}

// ---------- 웹앱 배포 ID ----------

// 웹앱 주소 → 배포 ID. https://script.google.com/macros/s/<ID>/exec 또는 /a/macros/<도메인>/s/<ID>/exec. 아니면 null
function deploymentIdFromUrl(url) {
  if (typeof url !== 'string' || url.length > 300) return null;
  const m = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/([A-Za-z0-9_-]{10,200})\/exec$/.exec(url);
  return m ? m[1] : null;
}

// ---------- 업데이트 페이지로 넘기는 조각(#) ----------
// 모양: #s=<스크립트 ID>&d=<배포 ID>[&d=<배포 ID>...]&v=<지금 버전>. d는 0~5개(모르면 없음: 페이지가 웹앱 배포가 하나뿐일 때만 그것을 쓴다)
// 조각은 브라우저가 서버로 보내지 않는다. 그래도 학교를 알아볼 값은 이 셋뿐이다.

// mode: 'update'(서버 업데이트, 기본) | 'owner'(데이터 이전 ① 담당자 바꾸기: 새 주인이 같은 배포를 새 버전으로, docs/design-handover.md 3-2).
// 'owner'면 끝에 &m=owner를 붙인다. 이 값을 모르는 옛 업데이트 페이지는 링크를 통째로 거절한다(반쯤 믿지 않는다)
const UPDATE_MODES = Object.freeze(['update', 'owner']);

// 학교 서버가 만든다. 모양이 틀린 값이 있으면 null
function buildUpdateFragment({ scriptId, deploymentIds = [], version, mode = 'update' }) {
  if (typeof scriptId !== 'string' || !SCRIPT_ID_RE.test(scriptId) || !VERSION_RE.test(String(version))) return null;
  if (UPDATE_MODES.indexOf(mode) < 0) return null;
  const ids = Array.isArray(deploymentIds) ? deploymentIds : [];
  if (ids.length > MAX_FRAGMENT_DEPLOYMENTS || ids.some((d) => typeof d !== 'string' || !DEPLOYMENT_ID_RE.test(d))) return null;
  return '#' + ['s=' + scriptId, ...ids.map((d) => 'd=' + d), 'v=' + version, ...(mode === 'owner' ? ['m=owner'] : [])].join('&');
}

// 업데이트 페이지가 읽는다(location.hash). 결과 { ok: true, scriptId, deploymentIds, version, mode } 또는 { ok: false, reason: 'empty'|'format' }
// 모르는 이름·겹친 이름·모양이 틀린 값이 하나라도 있으면 통째로 거절한다(손으로 고친 링크를 반쯤 믿지 않는다)
function parseUpdateFragment(hash) {
  if (typeof hash !== 'string' || hash === '' || hash === '#') return { ok: false, reason: 'empty' };
  if (hash.length > 2000 || hash[0] !== '#') return { ok: false, reason: 'format' };
  let scriptId = null;
  let version = null;
  let mode = null;
  const deploymentIds = [];
  for (const part of hash.slice(1).split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) return { ok: false, reason: 'format' };
    const key = part.slice(0, i);
    const value = part.slice(i + 1);
    if (key === 's' && scriptId === null && SCRIPT_ID_RE.test(value)) scriptId = value;
    else if (key === 'v' && version === null && VERSION_RE.test(value)) version = value;
    else if (key === 'm' && mode === null && value === 'owner') mode = value;
    else if (key === 'd' && DEPLOYMENT_ID_RE.test(value) && deploymentIds.indexOf(value) < 0 && deploymentIds.length < MAX_FRAGMENT_DEPLOYMENTS) deploymentIds.push(value);
    else return { ok: false, reason: 'format' };
  }
  if (scriptId === null || version === null) return { ok: false, reason: 'format' };
  return { ok: true, scriptId, deploymentIds, version, mode: mode ?? 'update' };
}

return { SERVER_BUNDLE_FORMAT, SERVER_BUNDLE_DIR, SERVER_FILES_NAME, MAX_SERVER_MANIFEST_BYTES, MAX_SERVER_FILES_BYTES, MAX_CHANGES, MAX_CHANGE_CHARS, SCOPE_SPREADSHEETS, SCOPE_EXTERNAL, REQUIRED_SCOPES, MAX_FRAGMENT_DEPLOYMENTS, REQUIRED_FILES, fileEntryOf, orderServerFiles, checkAppsscript, scopesAdded, checkChanges, parseServerManifest, parseServerFiles, deploymentIdFromUrl, UPDATE_MODES, buildUpdateFragment, parseUpdateFragment };
})();

const shortcut_ = (() => {
// 교사용 웹 바로가기 만들기 (2026-12-28 사용자 요청, docs/design-teacher-shortcut.md).
// 선생님이 교사용 링크를 PC 바탕화면·폰 홈 화면에 아이콘으로 두게 돕는다. 화면용 묶음에 들어간다.
//
// 규칙
// - 바로가기는 학교 서버의 교사용 링크(<서버주소>?page=teacher&k=<열쇠>)를 곧바로 가리킨다. 개발자 공개 페이지를 거치지 않는다(절대 규칙 2).
// - 바로가기 파일(.url, .webloc)은 브라우저 안에서 만들어 내려받게 할 뿐이고 어디로도 보내지 않는다.
// - 다른 브라우저로 열기는 운영체제·앱의 주소 형식(kakaotalk://, intent://)으로만 넘긴다. 다른 웹 서버를 거치지 않는다.
// - 기기 판별은 User-Agent 글자와 터치 점 수만 본다(아이패드는 맥처럼 보이므로 터치 점으로 가른다). 틀려도 `링크 복사`와 다른 기기 안내를 늘 함께 보인다.
// - 화면 글은 짧게. 메뉴 이름은 2026-12 기준 각 브라우저의 한국어 메뉴(docs/design-teacher-shortcut.md 3장).

const SHORTCUT_NAME = '칠팔이 호출';
const SHORTCUT_HIDE_KEY = 'chilpari.shortcutHidden'; // localStorage: '1'이면 머리줄 단추를 숨긴다(아래쪽 작은 링크는 남는다)
const LINK_RE = /^https:\/\/script\.google\.com\/[^\s"'<>\\#]+$/;

// 바로가기에 넣어도 되는 주소: 학교 서버(script.google.com)의 https 주소이고 줄바꿈·따옴표·꺾쇠·# 이 없다.
function isShortcutLink(link) {
  return typeof link === 'string' && link.length <= 600 && LINK_RE.test(link);
}

// User-Agent → { os, browser, inApp }
// os: windows | mac | chromeos | linux | android | ios | other
// browser: chrome | edge | whale | samsung | safari | firefox | other
// inApp: kakaotalk | naver | band | line | instagram | facebook | daum | webview | null (앱 안 브라우저면 바로가기를 만들 수 없다)
function detectDevice(ua, maxTouchPoints) {
  const s = typeof ua === 'string' ? ua : '';
  const touch = typeof maxTouchPoints === 'number' && maxTouchPoints > 1;
  let os = 'other';
  if (/iPhone|iPad|iPod/.test(s)) os = 'ios';
  else if (/Android/.test(s)) os = 'android';
  else if (/Macintosh|Mac OS X/.test(s)) os = touch ? 'ios' : 'mac'; // iPadOS 사파리는 맥처럼 보인다
  else if (/Windows/.test(s)) os = 'windows';
  else if (/CrOS/.test(s)) os = 'chromeos';
  else if (/Linux|X11/.test(s)) os = 'linux';

  let inApp = null;
  if (/KAKAOTALK/i.test(s)) inApp = 'kakaotalk';
  else if (/NAVER\(inapp|NAVER\/\d|\bNAVER\b.*inapp/i.test(s)) inApp = 'naver';
  else if (/\bBAND\//.test(s)) inApp = 'band';
  else if (/\bLine\//.test(s)) inApp = 'line';
  else if (/Instagram/.test(s)) inApp = 'instagram';
  else if (/FBAN|FBAV|FB_IAB/.test(s)) inApp = 'facebook';
  else if (/DaumApps/.test(s)) inApp = 'daum';
  else if (os === 'android' && /; wv\)/.test(s)) inApp = 'webview';

  let browser = 'other';
  if (/Whale\//.test(s)) browser = 'whale';
  else if (/Edg(?:e|A|iOS)?\//.test(s)) browser = 'edge';
  else if (/SamsungBrowser\//.test(s)) browser = 'samsung';
  else if (/Firefox\/|FxiOS\//.test(s)) browser = 'firefox';
  else if (/CriOS\//.test(s)) browser = 'chrome';
  else if (/Chrome\//.test(s)) browser = 'chrome';
  else if (os === 'ios' || os === 'mac') browser = /Safari\//.test(s) || os === 'ios' ? 'safari' : 'other';
  return { os, browser, inApp };
}

// 교사가 보는 단추 이름(2026-12-28 사용자 의견: "바로가기 만들기"는 무슨 기능인지 모른다. 결과로 말한다)
function entryLabel(device) {
  const d = device || {};
  return d.inApp || d.os === 'android' || d.os === 'ios' ? '홈 화면에 아이콘 만들기' : '바탕화면에 아이콘 만들기';
}

const IN_APP_NAMES = { kakaotalk: '카카오톡', naver: '네이버 앱', band: '밴드', line: '라인', instagram: '인스타그램', facebook: '페이스북', daum: '다음 앱', webview: '앱' };

// 지금 화면이 이미 바로가기(앱 창, 홈 화면 아이콘)로 열렸나. displayMode: matchMedia로 찾은 display-mode 값, iosStandalone: navigator.standalone
function isInstalledMode(displayMode, iosStandalone) {
  return iosStandalone === true || displayMode === 'standalone' || displayMode === 'fullscreen' || displayMode === 'minimal-ui' || displayMode === 'window-controls-overlay';
}

// 기기에 맞는 안내. hasLink: 교사용 링크(열쇠 포함)를 만들 수 있나(못 만들면 파일 받기·링크 복사·다른 브라우저로 열기를 숨긴다)
// 결과 { kind: 'pc' | 'mobile' | 'inapp', title, file: 'url' | 'webloc' | null, fileHint, open: 'kakaotalk' | 'intent' | null, openLabel, steps: [글], note }
function shortcutPlan(device, hasLink) {
  const d = device || { os: 'other', browser: 'other', inApp: null };
  const link = hasLink === true;
  if (d.inApp) {
    const app = IN_APP_NAMES[d.inApp] || '앱';
    const plan = { kind: 'inapp', title: `${app}에서는 아이콘을 만들 수 없어요`, file: null, fileHint: '', open: null, openLabel: '', steps: [], note: '' };
    if (link && d.inApp === 'kakaotalk') {
      plan.open = 'kakaotalk';
      plan.openLabel = d.os === 'ios' ? '사파리로 열기' : '크롬(기본 브라우저)으로 열기';
    } else if (link && d.os === 'android') {
      plan.open = 'intent';
      plan.openLabel = '크롬으로 열기';
    }
    plan.steps = plan.open
      ? [`[${plan.openLabel}]를 누릅니다.`, `열린 브라우저에서 [${entryLabel(d)}]를 다시 누릅니다.`]
      : [
          `${app} 오른쪽 위(또는 아래) 메뉴에서 "다른 브라우저로 열기"(또는 "기본 브라우저로 열기")를 누릅니다.`,
          link ? '메뉴가 없으면 [링크 복사]를 누르고 ' + (d.os === 'ios' ? '사파리' : '크롬') + ' 주소창에 붙여 넣습니다.' : '메뉴가 없으면 처음 받은 교사용 링크를 ' + (d.os === 'ios' ? '사파리' : '크롬') + '에서 엽니다.',
          `열린 브라우저에서 [${entryLabel(d)}]를 다시 누릅니다.`,
        ];
    return plan;
  }
  if (d.os === 'android') {
    const samsung = d.browser === 'samsung';
    return {
      kind: 'mobile', title: '홈 화면에 아이콘 만들기', file: null, fileHint: '', open: null, openLabel: '',
      steps: samsung
        ? ['아래쪽 메뉴(줄 세 개 ≡)를 누릅니다.', '"현재 페이지 추가" → "홈 화면"을 누릅니다.', '"추가"를 누릅니다.']
        : ['오른쪽 위 점 세 개(⋮)를 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '"설치"(또는 "바로가기 만들기") → "추가"를 누릅니다.'],
      note: '홈 화면의 칠팔이 아이콘을 누르면 이 화면이 바로 열립니다.',
    };
  }
  if (d.os === 'ios') {
    const chrome = d.browser === 'chrome';
    return {
      kind: 'mobile', title: '홈 화면에 아이콘 만들기', file: null, fileHint: '', open: null, openLabel: '',
      steps: chrome
        ? ['주소창 오른쪽 공유 단추(□↑)를 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '오른쪽 위 "추가"를 누릅니다.']
        : ['아래(또는 주소창 옆) 공유 단추(□↑)를 누릅니다. 안 보이면 "⋯"을 먼저 누릅니다.', '목록을 올려 "홈 화면에 추가"를 누릅니다.', '오른쪽 위 "추가"를 누릅니다.'],
      note: d.browser === 'safari' || chrome ? '홈 화면의 아이콘을 누르면 이 화면이 바로 열립니다.' : '공유 단추가 없으면 [링크 복사] 뒤 사파리에서 열고 따라 하세요.',
    };
  }
  // PC (윈도우, 맥, 크롬북, 리눅스, 모름)
  const file = !link ? null : d.os === 'windows' ? 'url' : d.os === 'mac' ? 'webloc' : null;
  let steps;
  if (d.browser === 'edge') steps = ['오른쪽 위 점 세 개(⋯)를 누릅니다.', '"앱" → "이 사이트를 앱으로 설치"를 누릅니다.', '"설치"를 누릅니다. 바탕화면에 두는 칸을 켜면 아이콘이 생깁니다.'];
  else if (d.browser === 'chrome') steps = ['오른쪽 위 점 세 개(⋮)를 누릅니다.', '"전송, 저장 및 공유" → "바로가기 만들기..."를 누릅니다.', '"만들기"를 누릅니다.'];
  else if (d.browser === 'safari') steps = ['메뉴 막대의 "파일" → "Dock에 추가"를 누릅니다.'];
  else steps = ['주소창 왼쪽 자물쇠(사이트 정보) 그림을 바탕화면으로 끌어다 놓습니다.'];
  return {
    kind: 'pc',
    title: '바탕화면에 아이콘 만들기',
    file,
    fileHint: file === 'url' ? '받은 "칠팔이 호출" 파일을 바탕화면으로 끌어다 놓으세요. "위험할 수 있음" 안내가 뜨면 "유지"를 누릅니다.' : file === 'webloc' ? '받은 파일을 바탕화면이나 Dock으로 끌어다 놓으세요.' : '',
    open: null,
    openLabel: '',
    steps,
    note: '바탕화면의 칠팔이 아이콘을 두 번 누르면 이 화면이 바로 열립니다.',
  };
}

// 파일 이름: '칠팔이 호출.url' / '칠팔이 호출.webloc'
function shortcutFileName(kind) {
  return kind === 'webloc' ? `${SHORTCUT_NAME}.webloc` : `${SHORTCUT_NAME}.url`;
}

// 윈도우 인터넷 바로가기(.url). iconUrl은 공개 아이콘(.ico) 주소이거나 ''(없으면 브라우저 아이콘)
function buildUrlFile(link, iconUrl) {
  if (!isShortcutLink(link)) throw new Error('바로가기 주소가 올바르지 않습니다');
  const lines = ['[InternetShortcut]', `URL=${link}`];
  if (typeof iconUrl === 'string' && /^https:\/\/[^\s"'<>\\#?]+\.ico$/.test(iconUrl)) lines.push(`IconFile=${iconUrl}`, 'IconIndex=0');
  return lines.join('\r\n') + '\r\n';
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 맥 인터넷 위치(.webloc, XML plist)
function buildWeblocFile(link) {
  if (!isShortcutLink(link)) throw new Error('바로가기 주소가 올바르지 않습니다');
  return [
    '<' + '?xml version="1.0" encoding="UTF-8"?' + '>', // 화면용 묶음(HTML 안 스크립트)에 '<' 뒤 '?'가 바로 오면 안 되어 나눠 쓴다
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>URL</key>',
    `\t<string>${xmlEscape(link)}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// 앱 안 브라우저에서 바깥 브라우저로 넘기는 주소. 운영체제·앱이 처리하는 주소 형식뿐이다(웹 서버를 거치지 않는다)
// kakaotalk: 카카오톡이 기본 브라우저로 연다. intent: 안드로이드가 크롬으로 연다
function externalOpenUrl(kind, link) {
  if (!isShortcutLink(link)) return '';
  if (kind === 'kakaotalk') return 'kakaotalk://web/openExternal?url=' + encodeURIComponent(link);
  if (kind === 'intent') return 'intent://' + link.slice('https://'.length) + '#Intent;scheme=https;package=com.android.chrome;end';
  return '';
}

return { SHORTCUT_NAME, SHORTCUT_HIDE_KEY, isShortcutLink, detectDevice, entryLabel, isInstalledMode, shortcutPlan, shortcutFileName, buildUrlFile, buildWeblocFile, externalOpenUrl };
})();

const teacherUi_ = (() => {
// 교사용 웹 화면(T1 호출 화면)의 순수 로직 (docs/spec-poc1.md 9장). 시계·저장소·서버는 인자로 받는다.
// 가입은 없다: 이름은 그 브라우저에만 기억한다.
const { className } = boardUi_;

// 글자 수 (이모지 같은 짝 문자도 한 글자로 센다. 서버 core/call.js와 같은 방식)
const length = (s) => [...s].length;

// 앞뒤 공백을 지우고 안의 연속 공백을 하나로. 문자열이 아니면 빈 문자열. (서버 sendCall이 보낸사람을 다듬는 규칙과 같다)
function cleanText(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

// 보낸사람 이름 검사. maxLen은 config.SENDER_MAX_LEN.
// 성공: { ok: true, name }  실패: { ok: false, error: 'empty' | 'too_long' }
function validateSenderName(raw, maxLen) {
  const name = cleanText(raw);
  if (name === '') return { ok: false, error: 'empty' };
  if (length(name) > maxLen) return { ok: false, error: 'too_long' };
  return { ok: true, name };
}

function describeNameError(error, maxLen) {
  if (error === 'empty') return '이름을 입력하세요.';
  if (error === 'too_long') return `이름은 ${maxLen}자까지 쓸 수 있습니다.`;
  return '이름을 확인하세요.';
}

const toPositiveInt = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null);

// 브라우저 저장소에 넣을 글자. 이름, 마지막에 고른 학급, 마지막에 쓴 장소만 둔다. 학생·메시지는 기억하지 않는다.
// 장소(place)는 호출 화면 2(#19)가 더한 선택 필드다. 없거나 비면 키를 쓰지 않아 예전 저장값과 같은 모양이 된다(v도 그대로 1).
function serializeTeacher(state) {
  const out = { v: 1, name: state.name };
  if (toPositiveInt(state.grade) !== null && toPositiveInt(state.class) !== null) {
    out.grade = state.grade;
    out.class = state.class;
  }
  const place = cleanText(state.place);
  if (place !== '') out.place = place;
  return JSON.stringify(out);
}

// 저장된 글자를 읽는다. 깨졌거나 이름이 올바르지 않으면 null(이름을 다시 묻는다).
// 학급이 깨졌으면 이름만 살린다. 장소가 없거나 깨졌거나 placeMaxLen을 넘으면 빈 글자(이름·학급은 살린다).
// 돌려주는 값: { name, grade: number|null, class: number|null, place: string }
function parseStoredTeacher(text, maxLen, placeMaxLen = Infinity) {
  if (typeof text !== 'string' || text === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;
  const checked = validateSenderName(data.name, maxLen);
  if (!checked.ok) return null;
  const g = toPositiveInt(data.grade);
  const c = toPositiveInt(data.class);
  const both = g !== null && c !== null;
  const place = cleanText(data.place);
  return { name: checked.name, grade: both ? g : null, class: both ? c : null, place: length(place) <= placeMaxLen ? place : '' };
}

// 학급 선택 칩. 서버의 listClasses 응답을 화면용으로. count가 0이면 고를 학생이 없다는 뜻이다.
function shapeClassChips(classes) {
  if (!Array.isArray(classes)) return [];
  return classes
    .filter((c) => c && toPositiveInt(c.grade) !== null && toPositiveInt(c.class) !== null)
    .map((c) => ({
      key: `${c.grade}-${c.class}`,
      grade: c.grade,
      class: c.class,
      label: className(c.grade, c.class),
      count: Number.isInteger(c.count) && c.count >= 0 ? c.count : 0,
    }));
}

// 저장해 둔 마지막 학급이 지금 목록에 있으면 그 칩의 key, 없으면 null
function pickRememberedClass(chips, grade, klass) {
  const hit = chips.find((c) => c.grade === grade && c.class === klass);
  return hit ? hit.key : null;
}

// 학생 격자 칸. 이름은 서버가 준 그대로 보여 준다(앞뒤 공백은 서버가 이미 지웠다).
function shapeStudents(students) {
  if (!Array.isArray(students)) return [];
  return students
    .filter((s) => s && toPositiveInt(s.number) !== null && typeof s.name === 'string')
    .map((s) => ({ number: s.number, name: s.name, label: `${s.number} ${s.name}` }));
}

// 이름·번호 검색. 숫자만 쓰면 번호가 그 숫자로 시작하는 학생, 아니면 이름에 든 학생. 빈 검색어는 전부. 공백은 무시한다.
function filterStudents(students, query) {
  const q = cleanText(query).replace(/\s/g, '');
  if (q === '') return students;
  if (/^\d+$/.test(q)) return students.filter((s) => String(s.number).startsWith(q));
  return students.filter((s) => s.name.replace(/\s/g, '').includes(q));
}

const LIST_ERRORS = {
  not_ready: '학교 서버가 아직 준비되지 않았습니다(명단 시트가 없습니다). 관리자에게 알려 주세요.',
  bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
  bad_request: '학급 정보가 올바르지 않습니다. 학급을 다시 고르세요.',
  server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 시도하세요.',
};

// 목록 응답이 실패했을 때 사람이 읽을 안내. 서버 문구는 그대로 내보내지 않고 코드만 본다.
function describeListError(result) {
  if (!result || typeof result !== 'object') return '서버에서 알 수 없는 응답이 왔습니다.';
  return LIST_ERRORS[result.error] != null ? LIST_ERRORS[result.error] : '목록을 불러오지 못했습니다.';
}

const NETWORK_ERROR_TEXT = '서버에 닿지 않았습니다. 인터넷 연결을 확인하세요.';

return { cleanText, validateSenderName, describeNameError, serializeTeacher, parseStoredTeacher, shapeClassChips, pickRememberedClass, shapeStudents, filterStudents, describeListError, NETWORK_ERROR_TEXT };
})();

const teacherView_ = (() => {
// 교사용 웹 화면(T1 호출 화면 2, 이슈 #19)의 순수 로직 (docs/spec-poc1.md 4-3, 9장).
// 시계·저장소·서버는 인자로 받는다. 이 파일의 핵심 규칙은 하나다: 교사 화면은 "표시 시도"보다 더 많이 보여 주지 않는다.
// "표시 시도"는 보드가 화면에 띄웠다는 보고이고, 학생이 봤다는 뜻이 아니다(절대 규칙 8).
const { STATUS, DISPLAY_STATES, isPastExpiry } = state_;
const { MAX_STATUS_IDS } = callStatus_;
const { clockOffsetMs } = boardQueue_;
const { className } = boardUi_;
const { cleanText } = teacherUi_;
const { SCHEDULE_STATUS, describeScheduleError } = schedule_;

// ---------- 4-3 표시 상태 ----------

// 칩 종류. 화면에 보이는 글자(label)는 접수 / 보드 수신 / 표시 시도 / 응답 없음 / 만료, 그리고 예약 호출(2026-12-27)의 예약 / 예약 취소뿐이다.
// '예약'은 서버가 아직 보내지 않았다는 뜻이다. 보드에 닿았다는 뜻이 아니다(절대 규칙 8).
const CHIP = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  CANCELED: 'CANCELED',
  ACCEPTED: 'ACCEPTED',
  RECEIVED: 'RECEIVED',
  DISPLAY_ATTEMPTED: 'DISPLAY_ATTEMPTED',
  NO_RESPONSE: 'NO_RESPONSE',
  EXPIRED: 'EXPIRED',
});

const DISPLAY_ATTEMPTED_NOTE = '보드에 띄웠습니다(학생이 봤는지는 알 수 없음)';

const CHIP_TEXT = Object.freeze({
  [CHIP.ACCEPTED]: { label: '접수', note: '서버가 호출을 받았습니다. 보드가 가져가기를 기다립니다.' },
  [CHIP.RECEIVED]: { label: '보드 수신', note: '보드가 호출을 받았습니다. 화면에 표시했다는 보고는 아직 없습니다.' },
  [CHIP.DISPLAY_ATTEMPTED]: { label: '표시 시도', note: DISPLAY_ATTEMPTED_NOTE },
  [CHIP.NO_RESPONSE]: { label: '응답 없음', note: '보드가 호출을 받았다는 신호가 아직 없습니다. 보드가 켜져 있고 연결됐는지 확인하세요.' },
  [CHIP.EXPIRED]: { label: '만료', note: '보드에 띄우기 전에 시간이 지났습니다.' },
  [CHIP.SCHEDULED]: { label: '예약', note: '예약한 시각이 되면 서버가 보냅니다. 아직 보내지 않았습니다.' },
  [CHIP.CANCELED]: { label: '예약 취소', note: '예약을 취소했습니다. 보내지 않았습니다.' },
});

// 처음으로 null·undefined가 아닌 값 (`a ?? b ?? c`와 같다. 오래된 WebView 때문에 `??`를 쓰지 않는다, tools/client-compat.mjs)
const firstText = (...xs) => xs.find((x) => x != null);
const toMs = (iso) => (typeof iso === 'string' ? Date.parse(iso) : NaN);

// 교사 화면에 보여 줄 호출 상태 (4-3 표). 위에서부터 먼저 맞는 것.
//   call: { status, createdAt, expiresAt }  status는 서버가 돌려준 값(getCallStatuses), 시각은 sendCall 응답의 값
//   boardLastSeen: 그 반 보드의 마지막 신호 시각(ISO) 또는 null. 칩을 바꾸지 않는다(4-3 표에 없다). 안내용으로 경과 초만 돌려준다.
//   now: 서버 시계에 맞춘 지금(ISO). 기기 시계 + 서버와의 차이(deviceToServerNow)
//   config: { NO_RESPONSE_SEC }
// 만료·응답 없음의 경계는 모두 "지나야" 바뀐다(정각은 아직). 시각을 읽을 수 없으면 더 많이 보여 주는 쪽이 아니라 적게 보여 주는 쪽으로 간다.
// 돌려주는 값: { kind, label, note, canRecall, serverFinal, boardSeenAgoSec }
//   serverFinal: 서버가 돌려준 값이 더는 바뀌지 않는 상태(표시 시도·만료)라서 상태 조회를 멈춰도 되는가
function deriveTeacherStatus(call, boardLastSeen, now, config) {
  const c = call && typeof call === 'object' ? call : {};
  const nowMs = toMs(now);
  const seenMs = toMs(boardLastSeen);
  const boardSeenAgoSec = Number.isFinite(nowMs) && Number.isFinite(seenMs) ? Math.max(0, Math.round((nowMs - seenMs) / 1000)) : null;
  const done = (kind) => ({
    kind,
    label: CHIP_TEXT[kind].label,
    note: CHIP_TEXT[kind].note,
    canRecall: kind === CHIP.NO_RESPONSE || kind === CHIP.EXPIRED,
    serverFinal: c.status === STATUS.DISPLAY_ATTEMPTED || c.status === STATUS.EXPIRED || c.status === SCHEDULE_STATUS.CANCELED,
    boardSeenAgoSec,
  });

  // 예약: 서버가 아직 호출 시트에 옮기지 않았다. 예약 시각이 지났어도 서버가 옮겼다고 알려 줄 때까지 '예약'으로 둔다.
  if (c.status === SCHEDULE_STATUS.SCHEDULED) return done(CHIP.SCHEDULED);
  if (c.status === SCHEDULE_STATUS.CANCELED) return done(CHIP.CANCELED);

  if (c.status === STATUS.DISPLAY_ATTEMPTED) return done(CHIP.DISPLAY_ATTEMPTED);
  if (c.status === STATUS.EXPIRED) return done(CHIP.EXPIRED);
  if (Number.isFinite(nowMs) && Number.isFinite(toMs(c.expiresAt)) && isPastExpiry({ expiresAt: c.expiresAt }, now)) return done(CHIP.EXPIRED);
  if (c.status === STATUS.BOARD_RECEIVED) return done(CHIP.RECEIVED);
  // 접수. 알 수 없는 상태 값도 가장 낮은 단계(접수)로 본다.
  const createdMs = toMs(c.createdAt);
  const limitMs = (config && Number.isFinite(config.NO_RESPONSE_SEC) ? config.NO_RESPONSE_SEC : Infinity) * 1000;
  if (Number.isFinite(nowMs) && Number.isFinite(createdMs) && nowMs - createdMs > limitMs) return done(CHIP.NO_RESPONSE);
  return done(CHIP.ACCEPTED);
}

// 서버 시계에 맞춘 지금(ISO). offsetMs는 서버 시계 − 기기 시계.
function deviceToServerNow(deviceNowMs, offsetMs) {
  const ms = deviceNowMs + (Number.isFinite(offsetMs) ? offsetMs : 0);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

// ---------- 호출 보내기 ----------

const length = (s) => [...s].length;

// 화면 입력으로 sendCall 요청을 만든다. 서버가 같은 검사를 다시 하지만, 보내기 전에 걸러 헛된 왕복을 줄인다.
//   input: { sender, grade, class, type: 'STUDENT'|'CLASS', student: { number } | null, message, place }
//   limits: { MESSAGE_MAX_LEN, PLACE_MAX_LEN }
// 성공: { ok: true, req }  실패: { ok: false, error: 'no_class' | 'no_student' | 'message_too_long' | 'place_too_long' | 'bad_type' }
// 클라이언트는 학생 이름을 보내지 않는다(서버가 학생 탭에서 채운다).
function buildSendRequest(input, limits) {
  const i = input && typeof input === 'object' ? input : {};
  if (!Number.isInteger(i.grade) || !Number.isInteger(i.class)) return { ok: false, error: 'no_class' };
  if (i.type !== 'STUDENT' && i.type !== 'CLASS') return { ok: false, error: 'bad_type' };
  if (i.type === 'STUDENT' && !(i.student && Number.isInteger(i.student.number))) return { ok: false, error: 'no_student' };
  const message = cleanText(i.message);
  const place = cleanText(i.place);
  if (length(message) > limits.MESSAGE_MAX_LEN) return { ok: false, error: 'message_too_long' };
  if (length(place) > limits.PLACE_MAX_LEN) return { ok: false, error: 'place_too_long' };
  const req = { sender: cleanText(i.sender), grade: i.grade, class: i.class, type: i.type };
  if (i.type === 'STUDENT') req.number = i.student.number;
  req.message = message;
  req.place = place;
  return { ok: true, req };
}

function describeLocalSendError(error, limits) {
  const texts = {
    no_class: '학급을 먼저 고르세요.',
    no_student: '호출할 학생을 고르세요.',
    message_too_long: `메시지는 ${limits.MESSAGE_MAX_LEN}자까지 쓸 수 있습니다.`,
    place_too_long: `장소는 ${limits.PLACE_MAX_LEN}자까지 쓸 수 있습니다.`,
    bad_type: '호출 종류를 알 수 없습니다. 화면을 새로 고치세요.',
    no_when: '예약할 교시를 누르거나 시각을 넣어 주세요.',
  };
  return firstText(texts[error], describeScheduleError(error), '호출 내용을 확인하세요.');
}

// 서버가 돌려준 오류 코드 → 안내. 서버 문구는 내보내지 않고 코드만 본다. 아래는 server/Calls.js와 core/call.js가 돌려주는 코드 전부다.
function describeSendError(result, limits) {
  if (!result || typeof result !== 'object') return '서버에서 알 수 없는 응답이 왔습니다. 호출이 보내졌는지 최근 호출을 확인하세요.';
  const texts = {
    bad_request: '호출 내용이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도하세요.',
    bad_sender: '내 이름이 올바르지 않습니다. [이름 바꾸기]로 다시 입력하세요.',
    bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
    bad_type: '호출 종류를 알 수 없습니다. 화면을 새로 고치세요.',
    bad_student: '그 학생을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학생을 다시 고르세요.',
    too_long: `메시지는 ${limits.MESSAGE_MAX_LEN}자, 장소는 ${limits.PLACE_MAX_LEN}자까지 쓸 수 있습니다.`,
    rate_limited: '호출이 너무 많습니다. 잠시 뒤 다시 보내세요.',
    not_ready: '학교 서버가 아직 준비되지 않았습니다(명단·호출 시트가 없습니다). 관리자에게 알려 주세요.',
    busy: '서버가 바쁩니다. 호출은 보내지지 않았습니다. 잠시 뒤 다시 보내세요.',
    server_error: '서버에 문제가 있습니다. 호출이 보내졌는지 최근 호출을 확인한 뒤, 없으면 다시 보내세요.',
  };
  return firstText(texts[result.error], describeScheduleError(result.error), '호출을 보내지 못했습니다. 최근 호출을 확인한 뒤, 없으면 다시 보내세요.');
}

// 서버에 닿지 않았을 때: 서버가 호출을 저장했는지 알 수 없다. 그래서 자동으로 다시 보내지 않고 사람에게 알린다.
const SEND_NETWORK_TEXT = '서버에 닿지 않았습니다. 호출이 보내졌는지 알 수 없습니다. 최근 호출을 확인한 뒤, 없으면 다시 보내세요.';

// 최근 호출의 상태를 가져오지 못했을 때(오류 배너, core/teacher-detail.js). 서버 문구는 내보내지 않는다.
const STATUS_NETWORK_TEXT = '서버에 닿지 않아 호출 상태를 갱신하지 못했습니다. 다시 시도합니다. 화면의 상태는 마지막으로 받은 값입니다.';
const STATUS_FAIL_TEXT = '서버에서 호출 상태를 가져오지 못했습니다. 다시 시도합니다. 화면의 상태는 마지막으로 받은 값입니다.';

const ID_RE = /^[0-9a-f]{32}$/;

// sendCall 성공 응답을 검사한다. 호출ID·시각이 올바르지 않으면 카드를 만들지 않는다(없는 호출을 있다고 보여 주지 않는다).
// 성공: { ok: true, call: { id, createdAt, expiresAt, status } }  실패: { ok: false, result }  (result는 describeSendError에 넘긴다)
//   예약 호출이면 status가 SCHEDULED이고 createdAt은 예약 시각이다. 그 밖에는 ACCEPTED.
function parseSendResult(result) {
  if (!result || typeof result !== 'object' || result.ok !== true) return { ok: false, result };
  const c = result.call;
  if (!c || typeof c.id !== 'string' || !ID_RE.test(c.id) || !Number.isFinite(toMs(c.createdAt)) || !Number.isFinite(toMs(c.expiresAt))) {
    return { ok: false, result: { ok: false, error: 'bad_response' } };
  }
  const status = c.status === SCHEDULE_STATUS.SCHEDULED ? SCHEDULE_STATUS.SCHEDULED : STATUS.ACCEPTED;
  return { ok: true, call: { id: c.id, createdAt: c.createdAt, expiresAt: c.expiresAt, status } };
}

// ---------- 최근 호출 카드 ----------
// 카드에는 호출ID와 교사가 이미 고른 대상(학년·반·번호·이름)과 서버가 준 시각(생성·만료·수신·표시)·표시 상태, 마지막으로 받은 상태만 둔다. 메시지·장소·보낸사람은 두지 않는다.

const MAX_CARDS = MAX_STATUS_IDS; // 기억하는 최근 호출 수 = 한 번에 물을 수 있는 ID 수
const MAX_MISSES = 3; // 서버가 연달아 이만큼 "그런 호출 없음"이라고 하면 그 카드는 더 묻지 않는다

// 새 카드. target: { type, grade, class, number?, name? } (교사가 고른 대상), call: parseSendResult가 돌려준 call.
// offsetMs(서버 시계 − 기기 시계)는 서버가 호출을 만든 시각(createdAt)과 응답을 받은 기기 시각(deviceNowMs)으로 어림한다.
// 예약 호출이면 createdAt이 앞으로의 예약 시각이라 시계 차이를 어림할 수 없다: 0으로 둔다(교사 기기 시계를 믿는다).
// 응답이 오는 데 걸린 시간만큼 서버 시계를 조금 이르게 어림하므로 "응답 없음"이 더 일찍이 아니라 조금 늦게 뜬다(거짓 도달은 없다).
function makeCard(target, call, deviceNowMs) {
  const isStudent = target.type === 'STUDENT';
  return {
    id: call.id,
    type: isStudent ? 'STUDENT' : 'CLASS',
    grade: target.grade,
    class: target.class,
    number: isStudent ? target.number : null,
    name: isStudent ? target.name : '',
    createdAt: call.createdAt,
    expiresAt: call.expiresAt,
    offsetMs: call.status === SCHEDULE_STATUS.SCHEDULED ? 0 : clockOffsetMs(call.createdAt, deviceNowMs),
    status: call.status === SCHEDULE_STATUS.SCHEDULED ? SCHEDULE_STATUS.SCHEDULED : STATUS.ACCEPTED,
    receivedAt: '',
    displayedAt: '',
    displayState: '',
    boardSeen: null,
    serverFinal: false,
    misses: 0,
  };
}

// 서버 시각(ISO)이 읽히면 그대로, 아니면 빈 글자. 상태 상세(T2)에 보이는 시각은 이 검사를 거친 것뿐이다.
const cleanIso = (v) => (Number.isFinite(toMs(v)) ? v : '');
const cleanDisplayState = (v) => (DISPLAY_STATES.includes(v) ? v : '');

// 단계별 시각·표시 상태를 카드에 둘 값. 서버가 준 사실만 두되, 낮은 상태에서는 더 높은 단계의 값을 두지 않는다(거짓 도달 방지).
//   수신 시각은 접수 상태가 아닐 때만, 표시 시각·표시 상태는 표시 시도일 때만.
function stageFields(status, got, prev) {
  if (status === SCHEDULE_STATUS.SCHEDULED || status === SCHEDULE_STATUS.CANCELED) return { receivedAt: '', displayedAt: '', displayState: '' };
  const receivedAt = status === STATUS.ACCEPTED ? '' : cleanIso(got.receivedAt) || prev.receivedAt;
  if (status !== STATUS.DISPLAY_ATTEMPTED) return { receivedAt, displayedAt: '', displayState: '' };
  return { receivedAt, displayedAt: cleanIso(got.displayedAt) || prev.displayedAt, displayState: cleanDisplayState(got.displayState) || prev.displayState };
}

// 새 카드를 맨 앞에 두고 최대 max개만 남긴다. 같은 ID는 하나만.
function addCard(cards, card, max = MAX_CARDS) {
  return [card, ...cards.filter((c) => c.id !== card.id)].slice(0, max);
}

// 상태를 물어볼 호출ID (최근 것부터, 최대 max개). 서버가 값을 확정한 카드와 서버가 모른다고 한 카드는 뺀다.
// deviceNowMs를 주면 예약 시각이 아직 오지 않은 예약 카드도 뺀다(예약 시각까지는 물어볼 것이 없다).
function pickPollIds(cards, max = MAX_STATUS_IDS, deviceNowMs) {
  return cards.filter((c) => !c.serverFinal && c.misses < MAX_MISSES && !waitingSchedule(c, deviceNowMs)).slice(0, max).map((c) => c.id);
}

function waitingSchedule(card, deviceNowMs) {
  return card.status === SCHEDULE_STATUS.SCHEDULED && Number.isFinite(deviceNowMs) && toMs(card.createdAt) > deviceNowMs + (Number.isFinite(card.offsetMs) ? card.offsetMs : 0);
}

// 예약 시각이 아직 오지 않은 예약 카드 중 가장 이른 것까지 남은 ms (없으면 null). 그때 상태 조회를 다시 시작한다.
function nextScheduleDelayMs(cards, deviceNowMs) {
  let best = null;
  for (const c of cards) {
    if (!waitingSchedule(c, deviceNowMs) || c.misses >= MAX_MISSES) continue;
    const ms = toMs(c.createdAt) - (deviceNowMs + (Number.isFinite(c.offsetMs) ? c.offsetMs : 0));
    if (best === null || ms < best) best = ms;
  }
  return best;
}

const VALID_STATUS = new Set([...Object.values(STATUS), ...Object.values(SCHEDULE_STATUS)]);
// 예약은 가장 낮고, 예약 취소는 확정(더 바뀌지 않는다)
const RANK = { [SCHEDULE_STATUS.SCHEDULED]: -1, [STATUS.ACCEPTED]: 0, [STATUS.BOARD_RECEIVED]: 1, [STATUS.DISPLAY_ATTEMPTED]: 2, [STATUS.EXPIRED]: 2, [SCHEDULE_STATUS.CANCELED]: 2 };

// getCallStatuses 응답을 카드에 반영한다. requestedIds는 그때 물어본 ID.
// - 응답에 있는 카드: 상태·보드 마지막 신호를 갱신한다. 뒤로 가지 않는다(표시 시도·만료는 그대로, 접수가 수신보다 뒤에 오지 않는다).
// - 물었는데 응답에 없는 카드: misses를 올린다(서버가 모르는 호출). 물어보지 않은 카드는 그대로 둔다.
// 알 수 없는 상태 문자열은 무시한다(더 높은 단계로 보여 주지 않는다).
function applyStatuses(cards, response, requestedIds) {
  const calls = response && Array.isArray(response.calls) ? response.calls : [];
  const boards = response && response.boards && typeof response.boards === 'object' ? response.boards : {};
  const byId = new Map(calls.filter((c) => c && typeof c.id === 'string').map((c) => [c.id, c]));
  const asked = new Set(requestedIds);
  return cards.map((card) => {
    if (!asked.has(card.id)) return card;
    const got = byId.get(card.id);
    if (!got) return { ...card, misses: card.misses + 1 };
    let status = card.status;
    if (VALID_STATUS.has(got.status) && RANK[got.status] > RANK[card.status]) status = got.status;
    const seen = boards[`${card.grade}-${card.class}`];
    return {
      ...card,
      status,
      ...stageFields(status, got, card),
      boardSeen: typeof seen === 'string' && seen !== '' ? seen : null,
      serverFinal: isFinalStatus(status),
      misses: 0,
    };
  });
}

const isFinalStatus = (status) => status === STATUS.DISPLAY_ATTEMPTED || status === STATUS.EXPIRED || status === SCHEDULE_STATUS.CANCELED;

// 카드 한 장을 화면에 그릴 값으로: { title, time, timeText, chip }
//   title: '1학년 2반 12번 가명열둘' / '1학년 2반 전체'    time: 'HH:MM:SS'(기기의 시간대, 서버가 호출을 만든 시각)
//   timeText: 'HH:MM:SS 보냄' 또는 예약·예약 취소 카드면 'HH:MM 예약'
function cardView(card, deviceNowMs, config) {
  const where = className(card.grade, card.class);
  const title = card.type === 'STUDENT' ? `${where} ${card.number}번 ${card.name}` : `${where} 전체`;
  const chip = deriveTeacherStatus(card, card.boardSeen, deviceToServerNow(deviceNowMs, card.offsetMs), config);
  const time = formatClock(toMs(card.createdAt));
  const scheduled = card.status === SCHEDULE_STATUS.SCHEDULED || card.status === SCHEDULE_STATUS.CANCELED;
  return { title, time, timeText: scheduled ? `${time.slice(0, 5)} 예약` : `${time} 보냄`, chip };
}

function formatClock(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ---------- 세션 저장 (sessionStorage: 탭을 닫으면 사라진다) ----------

const toInt = (v) => (Number.isInteger(v) && v >= 1 ? v : null);

function serializeCards(cards) {
  return JSON.stringify({
    v: 1,
    cards: cards.slice(0, MAX_CARDS).map((c) => ({
      id: c.id, type: c.type, grade: c.grade, class: c.class, number: c.number, name: c.name,
      createdAt: c.createdAt, expiresAt: c.expiresAt, offsetMs: c.offsetMs,
      status: c.status, receivedAt: c.receivedAt, displayedAt: c.displayedAt, displayState: c.displayState, boardSeen: c.boardSeen, serverFinal: c.serverFinal, misses: c.misses,
    })),
  });
}

// 깨졌으면 빈 배열. 카드마다 검사해 올바르지 않은 것만 버린다. 저장된 상태가 위로 올라가 있어도 그대로 믿지 않고
// 알 수 없는 상태는 접수로 되돌린다(화면이 더 많이 보여 주지 않도록).
function parseCards(text) {
  if (typeof text !== 'string' || text === '') return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return [];
  }
  if (!data || data.v !== 1 || !Array.isArray(data.cards)) return [];
  const out = [];
  for (const c of data.cards) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !ID_RE.test(c.id)) continue;
    if (c.type !== 'STUDENT' && c.type !== 'CLASS') continue;
    if (toInt(c.grade) === null || toInt(c.class) === null) continue;
    if (c.type === 'STUDENT' && (toInt(c.number) === null || typeof c.name !== 'string')) continue;
    if (!Number.isFinite(toMs(c.createdAt)) || !Number.isFinite(toMs(c.expiresAt))) continue;
    if (out.some((o) => o.id === c.id)) continue;
    const status = VALID_STATUS.has(c.status) ? c.status : STATUS.ACCEPTED;
    // 단계별 시각은 예전 저장값에는 없다(없으면 빈 글자). 있어도 상태보다 높은 단계의 값은 믿지 않는다.
    const stages = stageFields(status, c, { receivedAt: '', displayedAt: '', displayState: '' });
    out.push({
      id: c.id,
      type: c.type,
      grade: c.grade,
      class: c.class,
      number: c.type === 'STUDENT' ? c.number : null,
      name: c.type === 'STUDENT' ? c.name : '',
      createdAt: c.createdAt,
      expiresAt: c.expiresAt,
      offsetMs: Number.isFinite(c.offsetMs) ? c.offsetMs : 0,
      status,
      ...stages,
      boardSeen: typeof c.boardSeen === 'string' && c.boardSeen !== '' ? c.boardSeen : null,
      serverFinal: isFinalStatus(status),
      misses: Number.isInteger(c.misses) && c.misses >= 0 ? c.misses : 0,
    });
  }
  return out.slice(0, MAX_CARDS);
}

return { CHIP, DISPLAY_ATTEMPTED_NOTE, deriveTeacherStatus, deviceToServerNow, buildSendRequest, describeLocalSendError, describeSendError, SEND_NETWORK_TEXT, STATUS_NETWORK_TEXT, STATUS_FAIL_TEXT, parseSendResult, MAX_CARDS, MAX_MISSES, makeCard, addCard, pickPollIds, nextScheduleDelayMs, applyStatuses, cardView, formatClock, serializeCards, parseCards };
})();

const teacherDetail_ = (() => {
// 교사용 웹 화면(T2 호출 상태 상세, 이슈 #20)의 순수 로직 (docs/spec-poc1.md 4-3, 9-2).
// 안내 문구, 단계별 시각, 다시 호출 요청, 오류 배너. 시계·저장소·서버는 인자로 받는다.
// 이 파일의 핵심 규칙도 하나다: "표시 시도"는 보드가 띄웠다는 보고이고, 학생이 봤다는 뜻이 아니다(절대 규칙 8).
// 어떤 문구도 서버가 알려 준 단계보다 앞서 "보드에 닿았다·학생이 봤다"고 말하지 않는다.
const { CHIP, cardView, buildSendRequest, formatClock, STATUS_NETWORK_TEXT, STATUS_FAIL_TEXT, SEND_NETWORK_TEXT, describeSendError } = teacherView_;
const { STATUS } = state_;
const { SCHEDULE_STATUS } = schedule_;

// ---------- 안내 문구 ----------

// "N초 전 보드 신호". 신호가 없으면(한 번도 없거나 캐시가 지워짐) 없다고 말한다. 시각을 못 읽으면 null(말하지 않는다).
function boardSeenText(boardSeenAgoSec, hasSeen) {
  if (Number.isFinite(boardSeenAgoSec)) {
    return boardSeenAgoSec < 60 ? `${boardSeenAgoSec}초 전 보드 신호` : `${Math.floor(boardSeenAgoSec / 60)}분 전 보드 신호`;
  }
  return hasSeen ? null : '이 반 보드의 신호가 아직 없습니다(꺼져 있거나 연결되지 않았을 수 있습니다)';
}

// 칩 종류마다 "무슨 뜻이고 교사가 할 수 있는 일". 서버가 확정한 만큼만 말한다.
// 권하는 행동은 기다리기 / 다시 호출 / 교실에 전화 세 가지뿐이다.
const GUIDANCE = Object.freeze({
  [CHIP.ACCEPTED]: '서버가 호출을 받았습니다. 보드가 가져가기를 기다리는 중이니 잠시 기다리세요.',
  [CHIP.RECEIVED]: '보드가 호출을 받았지만 화면에 띄웠다는 보고는 아직 없습니다. 조금 더 기다리세요. 오래 걸리면 교실에 전화하세요.',
  [CHIP.DISPLAY_ATTEMPTED]: '보드에 띄웠습니다. 학생이 봤는지는 알 수 없습니다. 꼭 알아야 하면 교실에 전화하세요. 같은 호출을 다시 보낼 필요는 없습니다.',
  [CHIP.NO_RESPONSE]: '보드가 호출을 받았다는 신호가 아직 없습니다. 보드가 켜져 있고 연결됐는지 보세요. 급하면 [다시 호출]하거나 교실에 전화하세요. 먼저 보낸 호출이 늦게 도착하면 같은 호출이 두 번 보일 수 있습니다.',
  [CHIP.EXPIRED]: '보드에 띄우기 전에 시간이 지났습니다. 필요하면 [다시 호출]하거나 교실에 전화하세요.',
  [CHIP.SCHEDULED]: '예약한 시각이 되면 학교 서버가 칠판으로 보냅니다. 이 창을 닫아도 됩니다. 취소하려면 아래 [예약 목록]에서 [취소]를 누르세요.',
  [CHIP.CANCELED]: '예약을 취소해서 보내지 않았습니다.',
});

function guidanceFor(kind) {
  return GUIDANCE[kind] != null ? GUIDANCE[kind] : '';
}

// 표시 상태(서버가 처음 보고한 값)를 사람이 읽을 말로. 모르는 값은 말하지 않는다.
const DISPLAY_STATE_TEXT = Object.freeze({
  UNKNOWN: '화면 상태는 알 수 없음',
  ANDROID: '기기 화면',
  EXTERNAL: '외부 화면',
});

const hasTime = (iso) => typeof iso === 'string' && iso !== '' && formatClock(Date.parse(iso)) !== '';
const clock = (iso) => formatClock(Date.parse(iso));

// 단계별 시각 줄. 서버가 알려 준 단계만 시각을 보이고, 아직 없는 단계는 "아직 없음"이라고 쓴다.
// 낮은 상태의 카드에 높은 단계의 시각이 남아 있어도 보이지 않는다(거짓 도달 방지).
function stageLines(card) {
  if (card.status === SCHEDULE_STATUS.SCHEDULED) {
    return [{ key: 'scheduled', text: `예약 ${clock(card.createdAt).slice(0, 5)}에 보낼 예정 (아직 보내지 않음)` }];
  }
  if (card.status === SCHEDULE_STATUS.CANCELED) return [{ key: 'canceled', text: '예약 취소 (보내지 않음)' }];
  const lines = [{ key: 'sent', text: `보냄 ${clock(card.createdAt)}` }];
  const reached = card.status === STATUS.BOARD_RECEIVED || card.status === STATUS.DISPLAY_ATTEMPTED;
  if (hasTime(card.receivedAt) && card.status !== STATUS.ACCEPTED) lines.push({ key: 'received', text: `보드 수신 ${clock(card.receivedAt)}` });
  else lines.push({ key: 'received', text: reached ? '보드 수신 (시각을 알 수 없음)' : '보드 수신 아직 없음' });
  if (card.status === STATUS.DISPLAY_ATTEMPTED) {
    const how = DISPLAY_STATE_TEXT[card.displayState];
    const when = hasTime(card.displayedAt) ? clock(card.displayedAt) : '(시각을 알 수 없음)';
    lines.push({ key: 'displayed', text: `표시 시도 ${when}${how ? ` · ${how}` : ''}` });
  } else {
    lines.push({ key: 'displayed', text: '표시 시도 아직 없음' });
  }
  if (card.status !== STATUS.DISPLAY_ATTEMPTED && hasTime(card.expiresAt)) lines.push({ key: 'expires', text: `만료 예정 ${clock(card.expiresAt)}` });
  return lines;
}

// 카드를 눌렀을 때 보이는 상세. { kind, label, stages: [{key,text}], boardSeen: string|null, guidance, canRecall }
//   보드 마지막 신호는 서버가 아직 확정하지 않은 호출에서만 보인다(확정된 뒤에는 더 묻지 않아 값이 오래된다).
// 학생 이름·메시지·장소는 여기에 없다(카드에 두지 않는다).
function detailView(card, deviceNowMs, config) {
  const chip = cardView(card, deviceNowMs, config).chip;
  return {
    kind: chip.kind,
    label: chip.label,
    stages: stageLines(card),
    boardSeen: chip.serverFinal ? null : boardSeenText(chip.boardSeenAgoSec, card.boardSeen !== null),
    guidance: guidanceFor(chip.kind),
    canRecall: chip.canRecall,
  };
}

// ---------- 다시 호출 ----------

// 같은 대상에게 새 호출을 보낼 요청을 만든다. 응답 없음·만료일 때만 쓸 수 있다(4-3). 그 밖의 칩이면 not_recallable.
//   content: { message, place } 또는 null. 호출한 화면이 메모리에만 기억한 값이다(저장소에는 두지 않는다). 없으면 빈 글자로 보낸다.
// 성공: { ok: true, req }  실패: buildSendRequest의 오류 또는 'not_recallable'
function buildRecallRequest(card, content, sender, limits, deviceNowMs, config) {
  if (!card || !cardView(card, deviceNowMs, config).chip.canRecall) return { ok: false, error: 'not_recallable' };
  const c = content && typeof content === 'object' ? content : {};
  return buildSendRequest({
    sender, grade: card.grade, class: card.class, type: card.type,
    student: card.type === 'STUDENT' ? { number: card.number } : null,
    message: c.message, place: c.place,
  }, limits);
}

function describeRecallError(error) {
  return error === 'not_recallable' ? '이 호출은 지금 다시 호출할 수 없습니다. 상태가 바뀌었는지 확인하세요.' : '호출 내용을 확인하세요.';
}

// 다시 호출 확인 문구. title은 카드 제목('1학년 2반 12번 이름' / '1학년 2반 전체').
function recallConfirmText(title, content) {
  const c = content && typeof content === 'object' ? content : null;
  const message = c && typeof c.message === 'string' ? c.message : '';
  const place = c && typeof c.place === 'string' ? c.place : '';
  const what = c === null
    ? '이전 메시지·장소는 남아 있지 않아 비워서 보냅니다.'
    : `메시지: ${message === '' ? '(없음)' : message} / 장소: ${place === '' ? '(없음)' : place}`;
  return `${title}에 다시 호출할까요? ${what}`;
}

// ---------- 오류 배너 ----------

// 서버가 저장하지 않았다고 분명한 오류 코드. 그 밖(server_error, 알 수 없는 응답·코드, 네트워크 실패)은 서버가 저장했는데 응답만 잃었을 수 있어 "모름"이다.
const NOT_SENT_CODES = new Set(['bad_request', 'bad_sender', 'bad_class', 'bad_type', 'bad_student', 'too_long', 'rate_limited', 'not_ready', 'busy']);

const BANNER = Object.freeze({
  STATUS_UNKNOWN: 'STATUS_UNKNOWN', // 호출 상태를 가져오지 못했다 (호출은 이미 보내졌다)
  NOT_SENT: 'NOT_SENT', // 호출을 보내지 못했다 (서버가 거부했다)
  SEND_UNKNOWN: 'SEND_UNKNOWN', // 호출이 보내졌는지 알 수 없다
});

const BANNER_TITLE = Object.freeze({
  [BANNER.STATUS_UNKNOWN]: '호출 상태를 알 수 없음',
  [BANNER.NOT_SENT]: '호출이 보내지지 않음',
  [BANNER.SEND_UNKNOWN]: '호출이 보내졌는지 알 수 없음',
});

// 배너에 둘 상태 값 두 가지(서로 독립이라 하나가 사라져도 다른 하나는 남는다).
//   poll: 상태 조회 실패 종류. 'network'(서버에 닿지 않음) | 'server'(서버가 오류로 답함) | null
//   send: 호출 보내기 실패. { network: true } | { result } | null. result는 sendCall 응답
// 돌려주는 값: [{ tone, title, text }] (위에서부터 보내기 실패, 상태 조회 실패). 문구는 모두 고정 문구이고 서버가 준 글자는 내보내지 않는다.
function describeBanner(state, limits) {
  const s = state && typeof state === 'object' ? state : {};
  const items = [];
  if (s.send && typeof s.send === 'object') {
    if (s.send.network) {
      items.push({ tone: BANNER.SEND_UNKNOWN, text: SEND_NETWORK_TEXT });
    } else {
      const r = s.send.result;
      const notSent = Boolean(r) && typeof r === 'object' && r.ok === false && typeof r.error === 'string' && NOT_SENT_CODES.has(r.error);
      items.push({ tone: notSent ? BANNER.NOT_SENT : BANNER.SEND_UNKNOWN, text: describeSendError(r, limits) });
    }
  }
  if (s.poll === 'network') items.push({ tone: BANNER.STATUS_UNKNOWN, text: STATUS_NETWORK_TEXT });
  else if (s.poll === 'server') items.push({ tone: BANNER.STATUS_UNKNOWN, text: STATUS_FAIL_TEXT });
  return items.map((i) => ({ ...i, title: BANNER_TITLE[i.tone] }));
}

return { boardSeenText, guidanceFor, detailView, buildRecallRequest, describeRecallError, recallConfirmText, BANNER, describeBanner };
})();

const ttsText_ = (() => {
// 호출을 소리 내어 읽을 문장과 음성 고르기 (docs/spec-poc1.md 6장). 화면·브라우저는 건드리지 않는다.
//
// 규칙
// - 이름이 든 문장은 기기 안에서만 읽는다(절대 규칙 2). 그래서 음성은 기기에 설치된 한국어 음성(localService)만 고른다.
//   네트워크 음성은 문장을 외부로 보내므로 한국어여도 고르지 않는다. 고를 음성이 없으면 null을 돌려주고 화면이 소리 없이 간다.
// - 글자 앞뒤 공백은 정리하고, 안의 연속 공백은 하나로 줄인다. 정리 뒤 비어 있으면 "없음"으로 본다.
// - 교사가 입력한 메시지는 문장 끝에 그대로 읽는다(2026-12-30 사용자 결정). 길이는 서버가 MESSAGE_MAX_LEN(40자)으로 막는다.

const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');

// 장소 뒤의 조사: 받침이 있으면 "으로", 없거나 ㄹ 받침이면 "로"
function toPlace(place) {
  const last = place.charCodeAt(place.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) {
    const jong = (last - 0xac00) % 28;
    return jong === 0 || jong === 8 ? `${place}로` : `${place}으로`;
  }
  return `${place}(으)로`; // 한글이 아닌 끝글자(숫자·영문)는 어느 쪽이 맞는지 알 수 없다
}

// call: { type, number, name, message, place }, grade·klass: 이 보드의 학년·반
function buildSpeech(call, grade, klass) {
  const place = clean(call.place);
  const message = clean(call.message);
  let who;
  if (call.type === 'CLASS') {
    who = `${grade}학년 ${klass}반`;
  } else {
    const name = clean(call.name);
    who = name ? `${name} 학생` : Number.isInteger(call.number) ? `${call.number}번 학생` : '학생';
  }
  let text = place ? `${who}, ${toPlace(place)} 오세요.` : `${who}.`;
  if (message) text += ` ${message}`;
  return text;
}

// 설치된 음성 목록(speechSynthesis.getVoices()의 값)에서 한국어이고 기기 안에서 만드는 음성 하나. 없으면 null.
function pickKoreanVoice(voices) {
  if (!Array.isArray(voices)) return null;
  const local = voices.filter((v) => v && v.localService === true && typeof v.lang === 'string' && /^ko([-_]|$)/i.test(v.lang));
  return local.find((v) => /^ko[-_]kr$/i.test(v.lang)) || local[0] || null;
}

// ---- 한국어 음성이 없는 칠판 알림 (2026-12-31 현장) ----
// 칠판에 기기 안 한국어 음성이 없으면 이름을 읽지 못하고 알림음만 난다. 호출이 오기 전에는 아무도 몰라서
// 대기 화면 바닥 줄에 작게 늘 보이고, 진단 화면에 고치는 순서를 보인다. 이름을 바깥 음성 서비스로 보내는 길은 만들지 않는다(절대 규칙 2).
const VOICE_MISSING_NOTE = '이 칠판에는 한국어 음성이 없어 이름을 읽지 못합니다 · 진단에서 확인';

// 고치는 순서 (안드로이드 칠판: 앱과 칠판 브라우저가 같은 기기 음성을 쓴다)
const VOICE_FIX_STEPS = Object.freeze([
  '한국어 음성 넣는 법 (호출 이름을 소리로 읽으려면)',
  '1. 칠판의 설정 → 시스템(또는 일반) → 언어 및 입력 → 텍스트 음성 변환(TTS) 출력을 엽니다.',
  '2. 기본 엔진을 Google 음성 엔진(Speech Services by Google)으로 고릅니다. 목록에 없으면 그 앱을 먼저 설치해야 합니다(칠판 업체·학교 담당에 문의).',
  '3. 엔진 옆 톱니(설정) → 음성 데이터 설치 → 한국어를 받습니다.',
  '4. 언어를 한국어로 두고 이 화면의 [음성 테스트]로 확인합니다.',
]);
// 웹으로 쓰는 칠판은 윈도우 PC일 수도 있다
const VOICE_FIX_PC = '윈도우 PC면: 설정 → 시간 및 언어 → 음성 → 음성 추가 → 한국어를 받은 뒤 브라우저를 다시 켭니다.';
const VOICE_PRIVACY = '이름은 이 칠판 안에서만 읽고 바깥 음성 서비스로 보내지 않습니다.';

// 바닥 줄 알림을 보일지. s: { appMode, appVoiceState('ok'|'novoice'|null: 앱이 알려 준 기기 음성 상태), soundOn(웹: 소리를 켰나), webVoice(웹: 고른 한국어 음성이 있나) }
// - 앱: 앱이 'novoice'라고 알려 줬을 때만(모르면 보이지 않는다)
// - 웹: 소리를 켠 뒤(음성 목록을 읽은 뒤) 한국어 음성이 없을 때만
function voiceMissing(s) {
  if (!s || typeof s !== 'object') return false;
  if (s.appMode === true) return s.appVoiceState === 'novoice';
  return s.soundOn === true && !s.webVoice;
}

// 진단 화면의 고치는 순서 글(줄바꿈으로 이음). 앱은 안드로이드 순서, 웹은 PC 순서도 더한다
function voiceFixText(appMode) {
  const lines = VOICE_FIX_STEPS.slice();
  if (appMode !== true) lines.push(VOICE_FIX_PC);
  lines.push(VOICE_PRIVACY);
  return lines.join('\n');
}

return { buildSpeech, pickKoreanVoice, VOICE_MISSING_NOTE, VOICE_FIX_STEPS, VOICE_FIX_PC, VOICE_PRIVACY, voiceMissing, voiceFixText };
})();

const updatePage_ = (() => {
// 서버 업데이트 페이지(개발자 공개 페이지 /update/)의 순서와 규칙 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정).
// 페이지(public-site/update/app.js)는 화면과 구글 로그인만 맡고, 무엇을 어떤 순서로 부를지는 이 파일의 순수 함수가 정한다.
// 네트워크는 밖에서 넣어 준다(fetchBytes, api). 그래서 Node 시험에서 가짜로 바꿀 수 있다.
//
// 순서
//   1. 묶음 확인: 같은 사이트의 server1/manifest.json·manifest.sig를 받아 화면 코드와 같은 공개키로 서명을 확인하고, files.json의 크기·SHA-256을 맞춘다.
//   2. 미리 보기(관리자가 [업데이트]를 누른 뒤, 토큰을 받고): GET projects/{s}/content. 칠팔이 서버인지(필수 파일), 새 권한이 생기는지 본다.
//   3. 바꾸기: PUT content → POST versions → 배포마다 GET deployments/{d}로 설정을 읽어 versionNumber만 바꿔 PUT.
//      새 권한이 생기면 버전까지만 만들고 멈춘다(관리자가 시트에서 승인한 뒤 [웹앱 옮기기]). 웹앱은 그때까지 이전 버전으로 돈다.
//   4. 실패하면 어디까지 했는지(state)를 남겨, 다시 누를 때 끝난 단계는 건너뛴다(내용 바꾸기는 다시 하지 않는다).
//
// 모드 (조각의 m, core/server-update.js parseUpdateFragment)
//   update  서버 업데이트. 묶음이 더 새로울 때만 위 순서를 한다.
//   owner   데이터 이전 ① 담당자 바꾸기(docs/design-handover.md 3-2). 시트의 새 주인이 로그인해 같은 웹앱 배포를 새 버전으로 옮긴다
//           (웹앱은 마지막으로 배포한 사람으로 실행된다, 주소는 그대로). 서버 코드가 이미 최신이거나 묶음을 받지 못하면 내용은 바꾸지 않고
//           새 버전 → 배포만 한다. 더 새 묶음이 있으면 같은 길로 내용까지 바꾼다(새 주인 한 번의 로그인으로 둘 다).
//
// 규칙
// - 구글 API에는 script.googleapis.com의 이 학교 스크립트 경로만 부른다. 토큰은 Authorization 머리말로만 보내고, 쿠키·Referer는 보내지 않는다.
// - 오류 글은 보이지 않는다. 종류(kind)만 꺼내 고정 문구로 바꾼다. 링크는 정해진 한 곳(Apps Script 사용자 설정)뿐이다.
// - 칠팔이 서버가 아닌 프로젝트(필수 파일이 없음)는 바꾸지 않는다. 남이 만든 링크로 관리자의 다른 스크립트를 덮어쓰는 일을 막는다.

const { isPublicKeyText, sha256Base64, verifySignature } = screenUpdate_;
const { MAX_SERVER_FILES_BYTES, MAX_SERVER_MANIFEST_BYTES, SERVER_FILES_NAME, parseServerFiles, parseServerManifest, scopesAdded } = serverUpdate_;

const API_BASE = 'https://script.googleapis.com/v1/projects/';
const USER_SETTINGS_URL = 'https://script.google.com/home/usersettings';
// 업데이트 페이지가 관리자에게 받는 권한(그때마다, 페이지 메모리에만)
const UPDATE_SCOPES = Object.freeze(['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments']);
// 덮어써도 되는 프로젝트인지: 지금 내용에 칠팔이 서버 파일이 모두 있어야 한다
const TARGET_FILES = Object.freeze(['appsscript', 'Code', 'core_generated', 'ServerUpdate']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- 1. 묶음 확인 ----------
// fetchBytes(url) → Promise<Uint8Array>. 실패하면 reject(404면 오류의 status가 404). decode(bytes) → UTF-8 글
// dir: 서버 묶음 폴더 주소('…/server1/'). 결과 { ok: true, version, changes, newer, files, scopes } 또는 { ok: false, reason }
async function loadServerBundle({ fetchBytes, decode, subtle, publicKey, dir, currentVersion }) {
  if (!subtle) return { ok: false, reason: 'no_crypto' };
  if (!isPublicKeyText(publicKey)) return { ok: false, reason: 'no_key' };
  let manifestBytes;
  let sigBytes;
  try {
    [manifestBytes, sigBytes] = await Promise.all([fetchBytes(dir + 'manifest.json'), fetchBytes(dir + 'manifest.sig')]);
  } catch (e) {
    return { ok: false, reason: e && e.status === 404 ? 'not_published' : 'unreachable' };
  }
  if (manifestBytes.length > MAX_SERVER_MANIFEST_BYTES || sigBytes.length > 200) return { ok: false, reason: 'format' };
  if (!(await verifySignature(subtle, publicKey, manifestBytes, decode(sigBytes)))) return { ok: false, reason: 'signature' };
  const m = parseServerManifest(decode(manifestBytes), currentVersion);
  if (!m.ok) return { ok: false, reason: 'format' };
  let filesBytes;
  try {
    filesBytes = await fetchBytes(dir + SERVER_FILES_NAME);
  } catch (e) {
    return { ok: false, reason: 'unreachable' };
  }
  if (filesBytes.length !== m.file.size || filesBytes.length > MAX_SERVER_FILES_BYTES) return { ok: false, reason: 'hash' };
  if ((await sha256Base64(subtle, filesBytes)) !== m.file.sha256) return { ok: false, reason: 'hash' };
  const parsed = parseServerFiles(decode(filesBytes), m.version);
  if (!parsed.ok) return { ok: false, reason: 'format' };
  return { ok: true, version: m.version, changes: m.changes, newer: m.newer, files: parsed.files, scopes: parsed.scopes };
}

function bundleProblemText(reason) {
  if (reason === 'unreachable') return '칠팔이 공개 페이지에서 서버 코드를 받지 못했습니다. 잠시 뒤 새로 고쳐 주세요.';
  if (reason === 'not_published') return '아직 공개된 서버 업데이트가 없습니다.';
  if (reason === 'no_crypto') return '이 브라우저는 서명을 확인할 수 없어 업데이트하지 않습니다. 최신 크롬이나 엣지로 열어 주세요.';
  if (reason === 'no_key') return '업데이트 페이지가 아직 준비되지 않았습니다(서명 확인 열쇠 없음).';
  if (reason === 'signature') return '받은 업데이트의 서명이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
  if (reason === 'hash') return '받은 서버 코드가 목록과 맞지 않아 쓰지 않았습니다. 잠시 뒤 새로 고쳐 주세요.';
  return '받은 업데이트의 모양이 맞지 않아 쓰지 않았습니다. 지금 버전 그대로 둡니다.';
}

// ---------- Apps Script API 부르기 ----------
// fetch: 브라우저 fetch. token: 접근 토큰(페이지 메모리). 결과 함수 api(method, path, body) → Promise<{ ok: true, json } | { ok: false, kind }>
function makeScriptApi({ fetch, token, scriptId }) {
  return async (method, path, body) => {
    const headers = { Authorization: 'Bearer ' + token };
    const init = { method, headers, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    let text;
    try {
      res = await fetch(API_BASE + encodeURIComponent(scriptId) + path, init);
      text = await res.text();
    } catch (e) {
      return { ok: false, kind: 'network' };
    }
    if (res.status >= 200 && res.status < 300) {
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (e) {
        json = null;
      }
      return { ok: true, json: isPlainObject(json) ? json : {} };
    }
    return { ok: false, kind: classifyApiError(res.status, text) };
  };
}

// 구글 오류 → 종류
//   user_disabled   : 관리자 계정의 Apps Script API 사용자 설정이 꺼짐(한 번 켠다)
//   service_disabled: 업데이트 페이지의 구글 Cloud 프로젝트 쪽 문제(개발자가 고친다)
//   auth            : 토큰이 만료됐거나 권한을 다 주지 않음(다시 로그인)
//   permission      : 이 계정은 이 스크립트를 고칠 수 없음
//   not_found       : 이 계정으로는 이 스크립트가 보이지 않음
//   quota | server | other
function classifyApiError(code, bodyText) {
  const text = typeof bodyText === 'string' ? bodyText.slice(0, 20000) : '';
  let err = {};
  try {
    const parsed = JSON.parse(text);
    if (isPlainObject(parsed) && isPlainObject(parsed.error)) err = parsed.error;
  } catch (e) {
    err = {};
  }
  const message = typeof err.message === 'string' ? err.message : text;
  const reasons = (Array.isArray(err.details) ? err.details : []).filter(isPlainObject).map((d) => String(d.reason || ''));
  if (/User has not enabled the Apps Script API/i.test(message)) return 'user_disabled';
  if (reasons.indexOf('SERVICE_DISABLED') >= 0 || /has not been used in project|accessNotConfigured/i.test(message)) return 'service_disabled';
  if (code === 401 || reasons.indexOf('ACCESS_TOKEN_SCOPE_INSUFFICIENT') >= 0 || /insufficient authentication scopes/i.test(message)) return 'auth';
  if (code === 403) return 'permission';
  if (code === 404) return 'not_found';
  if (code === 429) return 'quota';
  if (code >= 500 && code <= 599) return 'server';
  return 'other';
}

// 관리자에게 보일 고정 문구
const API_TEXT = Object.freeze({
  user_disabled: '이 구글 계정의 Apps Script API 설정이 꺼져 있습니다. 아래 [Apps Script 설정 열기]에서 "Google Apps Script API"를 사용으로 바꾼 뒤(한 번만), 몇 분 뒤 다시 눌러 주세요.',
  service_disabled: '업데이트 페이지 쪽 구글 설정에 문제가 있습니다. 학교 쪽에서 고칠 것은 없습니다. 칠팔이 GitHub 이슈로 알려 주세요.',
  auth: '구글 로그인이 끝났거나 권한이 모자랍니다. 다시 눌러 로그인하고, 권한 두 개를 모두 체크해 허용해 주세요.',
  permission: '이 구글 계정은 이 시트의 서버 코드를 바꿀 수 없습니다. 칠팔이 시트를 만든(웹앱을 배포한) 계정으로 다시 로그인해 주세요.',
  not_found: '이 구글 계정으로는 이 시트의 서버 코드가 보이지 않습니다. 칠팔이 시트를 만든 계정으로 다시 로그인하거나, 시트 메뉴에서 이 페이지를 다시 열어 주세요.',
  not_chilpari: '이 링크가 가리키는 스크립트는 칠팔이 학교 서버가 아니어서 바꾸지 않았습니다. 시트 메뉴 칠팔이 > 서버 업데이트에서 다시 열어 주세요.',
  quota: '구글이 요청이 많다고 잠시 막았습니다. 몇 분 뒤 다시 눌러 주세요.',
  server: '구글 서버가 잠시 답하지 않습니다. 몇 분 뒤 다시 눌러 주세요.',
  network: '구글 서버에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  other: '구글이 요청을 거절했습니다. 잠시 뒤 다시 눌러 주세요.',
  deploy_none: '웹앱 배포를 찾지 못했습니다.',
  deploy_ambiguous: '웹앱 배포가 여럿인데 어느 것이 칠판이 쓰는 주소인지 모릅니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤, 칠팔이 > 서버 업데이트로 이 페이지를 다시 열어 주세요.',
  deploy_not_webapp: '시트가 알려 준 배포가 웹앱 배포가 아닙니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤 다시 열어 주세요.',
  deploy_list_bad: '배포 목록을 읽지 못했습니다.',
});
// 담당자 바꾸기 모드에서 바꿔 보일 문구: 로그인할 계정이 "시트를 만든 계정"이 아니라 "시트의 새 주인"이다
const OWNER_API_TEXT = Object.freeze({
  permission: '이 구글 계정은 이 시트의 편집자가 아니어서 웹앱을 옮길 수 없습니다. 시트의 새 주인(새 담당 선생님) 계정으로 다시 로그인해 주세요.',
  not_found: '이 구글 계정으로는 이 시트의 서버 코드가 보이지 않습니다. 시트의 새 주인(새 담당 선생님) 계정으로 다시 로그인하거나, 시트 메뉴 칠팔이 > 데이터 이전에서 이 페이지를 다시 열어 주세요.',
  not_chilpari: '이 링크가 가리키는 스크립트는 칠팔이 학교 서버가 아니어서 바꾸지 않았습니다. 시트 메뉴 칠팔이 > 데이터 이전에서 다시 열어 주세요.',
  deploy_ambiguous: '웹앱 배포가 여럿인데 어느 것이 칠판이 쓰는 주소인지 모릅니다. 시트에서 칠팔이 > 교사용 링크 복사를 한 번 누른 뒤, 칠팔이 > 데이터 이전으로 이 페이지를 다시 열어 주세요.',
});
const apiText = (kind, mode = 'update') => (mode === 'owner' && OWNER_API_TEXT[kind]) || API_TEXT[kind] || API_TEXT.other;

// 담당자 바꾸기에서 페이지가 막혔을 때 손으로 하는 방법(고정 문구). 새 주인이 새 버전을 만들어야 한다
const OWNER_MANUAL_DEPLOY_TEXT =
  '시트의 새 주인 계정으로 시트에서 확장 프로그램 > Apps Script > 배포 > 배포 관리 > 연필 단추 > 버전: 새 버전 > 배포를 누르면 됩니다(웹앱 주소는 그대로입니다). 그 뒤 시트의 데이터 이전 창에서 [확인]을 눌러 주세요.';

// ---------- 모드별 할 일 ----------
// mode: 'update'|'owner'. bundle: loadServerBundle 결과({ ok, newer, … }, 못 받았으면 { ok: false, reason })
// 결과 { run: true, content: 내용까지 바꾸나 } 또는 { run: false, reason: 'latest'|'bundle'|'mode' }
//   update: 묶음이 있고 더 새로울 때만 내용 → 버전 → 배포. 같은 버전이면 할 일 없음, 묶음이 없으면 멈춤
//   owner : 늘 버전 → 배포. 묶음이 있고 더 새로우면 내용도(받지 못한 묶음 때문에 담당자 바꾸기를 막지 않는다)
function planRun(mode, bundle) {
  const ok = Boolean(bundle && bundle.ok === true);
  const newer = ok && bundle.newer === true;
  if (mode === 'owner') return { run: true, content: newer };
  if (mode !== 'update') return { run: false, reason: 'mode' };
  if (!ok) return { run: false, reason: 'bundle' };
  return newer ? { run: true, content: true } : { run: false, reason: 'latest' };
}

// 새 버전 설명(Apps Script 배포 관리에 보인다)
function versionDescription(mode, version) {
  return '칠팔이 ' + version + (mode === 'owner' ? ' 담당자 바꾸기' : '');
}

// 내용은 바뀌었지만 웹앱을 옮기지 못했을 때 손으로 마무리하는 방법(고정 문구)
const MANUAL_DEPLOY_TEXT =
  '시트에서 확장 프로그램 > Apps Script > 배포 > 배포 관리 > 연필 단추 > 버전: 가장 큰 번호 > 배포를 누르면 됩니다(웹앱 주소는 그대로입니다). 그동안 칠판은 이전 버전으로 동작합니다.';

// ---------- 2. 미리 보기 ----------

// projects.getContent 응답 → { ok: true, appsscript(글) } 또는 { ok: false }
function checkTarget(content) {
  const files = isPlainObject(content) && Array.isArray(content.files) ? content.files : [];
  const names = files.filter(isPlainObject).map((f) => f.name);
  for (const need of TARGET_FILES) if (names.indexOf(need) < 0) return { ok: false };
  const a = files.find((f) => isPlainObject(f) && f.name === 'appsscript');
  return { ok: true, appsscript: typeof a.source === 'string' ? a.source : '' };
}

// bundle: 내용을 바꿀 때의 묶음. 내용을 바꾸지 않으면(담당자 바꾸기만) null → 새 권한 없음
// 결과 { ok: true, added: [새로 승인할 권한] } 또는 { ok: false, kind }
async function preflight(api, bundle) {
  const r = await api('GET', '/content');
  if (!r.ok) return r;
  const t = checkTarget(r.json);
  if (!t.ok) return { ok: false, kind: 'not_chilpari' };
  return { ok: true, added: bundle ? scopesAdded(t.appsscript, bundle.scopes) : [] };
}

// ---------- 3. 바꾸기 ----------

// 어디까지 했는지. 페이지 메모리에만 둔다
function newUpdateState() {
  return { contentDone: false, versionNumber: null, targets: null, deployed: [] };
}

// deployments.list 응답 → 웹앱이고 버전이 정해진 배포(HEAD 시험 배포 제외)가 하나뿐일 때만 그것
// 결과 { ok: true, targets: [ID] } 또는 { ok: false, reason: 'list_bad'|'none'|'ambiguous' }
function soleWebAppDeployment(list) {
  if (!isPlainObject(list)) return { ok: false, reason: 'list_bad' };
  const web = (Array.isArray(list.deployments) ? list.deployments : []).filter((d) => isWebAppVersioned(d)).map((d) => d.deploymentId);
  if (web.length === 0) return { ok: false, reason: 'none' };
  if (web.length !== 1) return { ok: false, reason: 'ambiguous' };
  return { ok: true, targets: web };
}

function isWebAppVersioned(d) {
  if (!isPlainObject(d) || typeof d.deploymentId !== 'string' || !isPlainObject(d.deploymentConfig)) return false;
  if (!Number.isInteger(d.deploymentConfig.versionNumber)) return false;
  return (Array.isArray(d.entryPoints) ? d.entryPoints : []).some((e) => isPlainObject(e) && e.entryPointType === 'WEB_APP');
}

// deployments.get 응답과 새 버전 번호 → deployments.update 본문(설정은 그대로, versionNumber만 바꾼다). 웹앱 배포가 아니면 null
function deploymentUpdateBody(deployment, versionNumber) {
  if (!isWebAppVersioned(deployment) || !Number.isInteger(versionNumber) || versionNumber < 1) return null;
  return { deploymentConfig: { ...deployment.deploymentConfig, versionNumber } };
}

// bundle: loadServerBundle 결과. deploymentIds: 조각의 d(없으면 []). hold: 새 권한이 생겨 웹앱은 옮기지 않음
// content: false면 내용은 바꾸지 않고 지금 내용 그대로 새 버전 → 배포만(담당자 바꾸기, bundle은 null이어도 된다)
// description: 새 버전 설명(없으면 '칠팔이 <묶음 버전>')
// state를 고쳐 가며 진행한다. 결과
//   { ok: true, done: true, versionNumber }          끝
//   { ok: true, hold: true, versionNumber }          새 버전까지 만들고 멈춤(관리자 승인 뒤 다시 부른다: hold 없이)
//   { ok: false, step: 'content'|'version'|'deploy', kind }  실패. step이 'content'면 아무것도 바뀌지 않았다
async function applyUpdate({ api, scriptId, bundle, deploymentIds, state, hold = false, content = true, description = null, onStep = () => {} }) {
  if (!content) state.contentDone = true; // 바꿀 내용이 없다(지금 내용 그대로 새 버전)
  if (!state.contentDone) {
    onStep('content');
    const put = await api('PUT', '/content', { scriptId, files: bundle.files.map((f) => ({ name: f.name, type: f.type, source: f.source })) });
    if (!put.ok) return { ok: false, step: 'content', kind: put.kind };
    state.contentDone = true;
  }
  if (state.versionNumber === null) {
    onStep('version');
    const made = await api('POST', '/versions', { description: typeof description === 'string' && description !== '' ? description : '칠팔이 ' + bundle.version });
    if (!made.ok) return { ok: false, step: 'version', kind: made.kind };
    if (!Number.isInteger(made.json.versionNumber) || made.json.versionNumber < 1) return { ok: false, step: 'version', kind: 'other' };
    state.versionNumber = made.json.versionNumber;
  }
  if (hold) return { ok: true, hold: true, versionNumber: state.versionNumber };
  if (state.targets === null) {
    if (Array.isArray(deploymentIds) && deploymentIds.length > 0) {
      state.targets = [...deploymentIds];
    } else {
      onStep('deploy');
      const list = await api('GET', '/deployments?pageSize=50');
      if (!list.ok) return { ok: false, step: 'deploy', kind: list.kind };
      const plan = soleWebAppDeployment(list.json);
      if (!plan.ok) return { ok: false, step: 'deploy', kind: 'deploy_' + plan.reason };
      state.targets = plan.targets;
    }
  }
  for (const id of state.targets) {
    if (state.deployed.indexOf(id) >= 0) continue;
    onStep('deploy');
    const path = '/deployments/' + encodeURIComponent(id);
    const got = await api('GET', path);
    if (!got.ok) return { ok: false, step: 'deploy', kind: got.kind };
    const body = deploymentUpdateBody(got.json, state.versionNumber);
    if (body === null) return { ok: false, step: 'deploy', kind: 'deploy_not_webapp' };
    const put = await api('PUT', path, body);
    if (!put.ok) return { ok: false, step: 'deploy', kind: put.kind };
    state.deployed.push(id);
  }
  return { ok: true, done: true, versionNumber: state.versionNumber };
}

return { API_BASE, USER_SETTINGS_URL, UPDATE_SCOPES, TARGET_FILES, loadServerBundle, bundleProblemText, makeScriptApi, classifyApiError, API_TEXT, OWNER_API_TEXT, apiText, OWNER_MANUAL_DEPLOY_TEXT, planRun, versionDescription, MANUAL_DEPLOY_TEXT, checkTarget, preflight, newUpdateState, soleWebAppDeployment, deploymentUpdateBody, applyUpdate };
})();

const yearEvents_ = (() => {
// D-day 방울 쪽의 연간 학사일정 (2026-12-31 사용자 결정, docs/design-board-pages.md 3장).
// 사용자 원문: "연간 행사들을 가져와서 공기방울 디자인으로 만든 다음에, 떠다니고, 부딪히는 물리 인터렉션을 주고, 터치해서 이동, 사이즈 키우기(중요한 일정이라고 생각되면)".
//
// 서버 쪽(server/Info.js)
// - 오늘부터 YEAR_DAYS일 안의 NEIS 학사일정을 모은다. 학교 키가 있으면 한 번에, 없으면 한 번에 5행뿐이라 "좁혀 가며 받기"를
//   여러 번에 나눠 한다(정리 작업 트리거가 1시간마다 이어 받고, boardInfo의 NEIS 새로고침도 조금 거든다). 진행 상황은 Script Properties 한 키(NEIS_YEAR).
// - 주말의 휴업일(토요휴업일 등)은 버리고, 같은 이름이 며칠 이어지면(방학·시험 기간) 한 덩어리 { s, e, t }로 묶는다.
// - 새로 모으는 동안에는 앞서 다 모은 목록(prev)을 아직 못 받은 날짜 뒤쪽에 이어 보여 준다(방울이 줄었다 늘었다 하지 않게).
// 화면 쪽(server/BoardPage.html)
// - 받은 목록을 방울 항목으로 만든다(가까울수록 크게, 14일 안은 주황). 중요 표시(톡 눌러 크게)는 이 칠판 localStorage에만 둔다.
// 학생 정보는 없다. 행사 이름은 학교가 NEIS에 올린 공개 학사일정 그대로다.
const { addDaysYmd, daysBetween, isWeekendYmd } = neis_;

const YEAR_DAYS = 200; // 오늘부터 며칠 뒤까지 (남은 학년도를 대략 덮는다)
const MERGE_GAP_DAYS = 4; // 같은 이름이 이만큼 안에서 다시 나오면 한 덩어리 (금 → 월, 공휴일이 낀 목 → 월)
const MAX_RANGES = 80; // 저장하는 덩어리 수 상한
const BOARD_MAX = 40; // 칠판에 보내는 수
const BUBBLE_MAX = 16; // 한 화면에 띄우는 방울 수 (가까운 것부터)
const SOON_DAYS = 14; // 이 안이면 주황 방울
const STORE_VERSION = 1;
const MAX_STORED_BYTES = 8500; // Script Properties 값 하나(9KB) 안
const KEYLESS_BUDGET_TRIGGER = 24; // 정리 작업 한 번에 키 없이 부르는 최대 횟수
const KEYLESS_BUDGET_INFO = 3; // boardInfo의 NEIS 새로고침이 거드는 최대 횟수
const BIG_KEY_MAX = 60; // 칠판이 기억하는 중요 표시 수

const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);
const TITLE_MAX = 40;
const cleanTitle = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : '');

// 주말의 휴업일·휴무는 방울로 만들지 않는다 (해마다 수십 개라 다른 일정을 가린다)
function isNoiseEvent(e) {
  return !e || !isYmd(e.ymd) || cleanTitle(e.title) === '' || (isWeekendYmd(e.ymd) && /휴업|휴무/.test(e.title));
}

const byStart = (a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.t < b.t ? -1 : a.t > b.t ? 1 : 0);

// 덩어리 목록에 일정(ymd, title)을 더한다. 같은 이름이 앞뒤 MERGE_GAP_DAYS 안에 있으면 늘린다. 새 배열을 돌려준다.
function mergeRanges(ranges, events) {
  const out = (Array.isArray(ranges) ? ranges : []).filter(validRange).map((r) => ({ s: r.s, e: r.e, t: r.t }));
  for (const ev of Array.isArray(events) ? events : []) {
    if (isNoiseEvent(ev)) continue;
    const t = cleanTitle(ev.title);
    const hit = out.find((r) => r.t === t && daysBetween(r.e, ev.ymd) <= MERGE_GAP_DAYS && daysBetween(ev.ymd, r.s) <= MERGE_GAP_DAYS);
    if (hit) {
      if (ev.ymd < hit.s) hit.s = ev.ymd;
      if (ev.ymd > hit.e) hit.e = ev.ymd;
    } else {
      out.push({ s: ev.ymd, e: ev.ymd, t });
    }
  }
  // 늘어난 덩어리끼리 이어졌을 수 있다: 같은 이름을 한 번 더 묶는다
  out.sort(byStart);
  const joined = [];
  for (const r of out) {
    const prev = joined.find((j) => j.t === r.t && daysBetween(j.e, r.s) <= MERGE_GAP_DAYS);
    if (prev) { if (r.e > prev.e) prev.e = r.e; } else joined.push(r);
  }
  return joined.sort(byStart);
}

function validRange(r) {
  return r && typeof r === 'object' && isYmd(r.s) && isYmd(r.e) && r.s <= r.e && typeof r.t === 'string' && r.t !== '' && r.t.length <= TITLE_MAX;
}

// ---------- 모으기 진행 상황 (Script Properties NEIS_YEAR) ----------
// { v, school, builtYmd (이번 모으기를 시작한 날), toYmd, next (다음에 받을 첫날, 다 받았으면 null), ranges (이번 것), prev (앞서 다 모은 것) }

function emptyStore() {
  return { v: STORE_VERSION, school: '', builtYmd: '', toYmd: '', next: null, ranges: [], prev: [] };
}

function parseYearStore(raw) {
  try {
    const o = typeof raw === 'string' && raw !== '' ? JSON.parse(raw) : null;
    if (!o || typeof o !== 'object' || o.v !== STORE_VERSION) return emptyStore();
    return {
      v: STORE_VERSION,
      school: typeof o.school === 'string' ? o.school : '',
      builtYmd: isYmd(o.builtYmd) ? o.builtYmd : '',
      toYmd: isYmd(o.toYmd) ? o.toYmd : '',
      next: isYmd(o.next) ? o.next : null,
      ranges: Array.isArray(o.ranges) ? o.ranges.filter(validRange) : [],
      prev: Array.isArray(o.prev) ? o.prev.filter(validRange) : [],
    };
  } catch (e) {
    return emptyStore();
  }
}

const utf8Len = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? (i++, 4) : 3;
  }
  return n;
};

// 저장 글자. 너무 크면 먼 덩어리부터 줄인다(prev부터). 늘 MAX_STORED_BYTES 안이다.
function serializeYearStore(store) {
  const s = { v: STORE_VERSION, school: store.school, builtYmd: store.builtYmd, toYmd: store.toYmd, next: store.next, ranges: store.ranges.slice(0, MAX_RANGES), prev: store.prev.slice(0, MAX_RANGES) };
  let text = JSON.stringify(s);
  while (utf8Len(text) > MAX_STORED_BYTES && (s.prev.length > 0 || s.ranges.length > 0)) {
    if (s.prev.length > 0) s.prev.pop(); else s.ranges.pop();
    text = JSON.stringify(s);
  }
  return text;
}

// 오늘 할 일이 남았나: 학교가 바뀌었거나, 오늘 시작한 모으기가 없거나, 아직 끝나지 않았으면 true
function needsWork(store, school, todayYmd) {
  return !store || store.school !== school || store.builtYmd !== todayYmd || store.next !== null;
}

// 오늘 모으기를 시작한다(이미 오늘 시작했으면 그대로). 앞서 끝낸 목록은 prev로 남긴다. 학교가 바뀌면 모두 버린다.
function beginBuild(store, school, todayYmd) {
  const s = store && store.v === STORE_VERSION ? store : emptyStore();
  if (s.school === school && s.builtYmd === todayYmd) return s;
  const sameSchool = s.school === school;
  const prev = sameSchool ? (s.next === null ? s.ranges : combineRanges(s)) : [];
  return { v: STORE_VERSION, school, builtYmd: todayYmd, toYmd: addDaysYmd(todayYmd, YEAR_DAYS), next: todayYmd, ranges: [], prev: prev.filter((r) => r.e >= todayYmd) };
}

// 키 없이 받은 한 번(core/neis.js parseScheduleChunk 결과)을 반영한다. 행은 날짜 오름차순으로 온다고 본다(collectKeylessSchedule과 같은 가정).
// 잘렸으면 마지막 날짜 앞까지만 완전하다고 보고 그 날부터 다시 받는다. 한 날짜만으로 잘렸으면 받은 만큼 담고 다음 날로 넘어간다.
// 돌려줌: 새 store (실패면 그대로 두고 { error: true }를 붙여 돌려준다)
function applyChunk(store, chunk) {
  if (!store || store.next === null) return store;
  if (!chunk || chunk.status === 'error') return { ...store, error: true };
  const from = store.next;
  if (chunk.status !== 'ok') return { ...store, next: null }; // 데이터 없음: 이 뒤로는 일정이 없다
  const events = Array.isArray(chunk.events) ? chunk.events : [];
  const truncated = Number.isInteger(chunk.total) && Number.isInteger(chunk.rawCount) && chunk.total > chunk.rawCount && isYmd(chunk.lastYmd);
  if (!truncated) return { ...store, ranges: mergeRanges(store.ranges, events), next: null };
  if (chunk.lastYmd <= from) {
    const next = addDaysYmd(from, 1);
    return { ...store, ranges: mergeRanges(store.ranges, events.filter((e) => e.ymd <= from)), next: next > store.toYmd ? null : next };
  }
  return { ...store, ranges: mergeRanges(store.ranges, events.filter((e) => e.ymd < chunk.lastYmd)), next: chunk.lastYmd };
}

// 키로 한 번에 받은 결과(parseScheduleChunk 또는 parseScheduleResponse 모양)를 반영한다
function applyWhole(store, parsed) {
  if (!store || store.next === null) return store;
  if (!parsed || parsed.status === 'error') return { ...store, error: true };
  return { ...store, ranges: mergeRanges([], parsed.status === 'ok' && Array.isArray(parsed.events) ? parsed.events : []), next: null };
}

// 지금 보여 줄 덩어리: 이번에 받은 것(받은 날짜까지) + 앞서 다 모은 것 중 아직 못 받은 날짜 뒤쪽
function combineRanges(store) {
  if (!store) return [];
  if (store.next === null) return store.ranges.slice();
  const covered = store.next; // 이 날짜부터는 아직 이번에 받지 않았다
  const out = store.ranges.map((r) => ({ ...r }));
  for (const p of store.prev) {
    if (p.e < covered) continue; // 이번 것으로 덮였다
    const same = out.find((r) => r.t === p.t && daysBetween(r.e, p.s) <= MERGE_GAP_DAYS && daysBetween(p.e, r.s) <= MERGE_GAP_DAYS);
    if (same) { if (p.e > same.e) same.e = p.e; continue; }
    out.push({ ...p });
  }
  return out.sort(byStart);
}

// 칠판에 보낼 목록: [{ ymd (시작), end, title }] 끝나지 않은 것만, 시작 순, BOARD_MAX개까지
function boardYearEvents(store, school, todayYmd) {
  if (!store || store.school !== school || !isYmd(todayYmd)) return [];
  return combineRanges(store)
    .filter((r) => r.e >= todayYmd && daysBetween(todayYmd, r.s) <= YEAR_DAYS)
    .slice(0, BOARD_MAX)
    .map((r) => ({ ymd: r.s, end: r.e, title: r.t }));
}

// ---------- 화면 쪽 ----------

// 가까울수록 큰 방울 (1920x1080 캔버스 px)
function bubbleRadius(dday) {
  const d = Math.max(0, Number(dday) || 0);
  return Math.round(Math.max(76, Math.min(156, 158 - d * 0.45)));
}

const md = (ymd) => `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;

// 받은 목록(boardInfo의 yearEvents) → 방울 항목. 이상한 항목은 건너뛴다. 가까운 것부터 BUBBLE_MAX개.
// 항목: { key, title, ymd, end, dday (시작까지, 진행 중이면 0), label ('D-3' | 'D-day' | '진행 중'), dateText, soon, r }
function bubbleItems(list, todayYmd) {
  if (!Array.isArray(list) || !isYmd(todayYmd)) return [];
  const out = [];
  const seen = {};
  for (const e of list) {
    if (!e || !isYmd(e.ymd) || typeof e.title !== 'string') continue;
    const title = cleanTitle(e.title);
    const end = isYmd(e.end) && e.end >= e.ymd ? e.end : e.ymd;
    if (title === '' || end < todayYmd) continue;
    const key = `${e.ymd}|${title}`;
    if (seen[key]) continue;
    seen[key] = true;
    const start = daysBetween(todayYmd, e.ymd);
    const ongoing = start < 0 || (start === 0 && end > e.ymd);
    const dday = Math.max(0, start);
    const label = ongoing ? '진행 중' : dday === 0 ? 'D-day' : `D-${dday}`;
    const dateText = end > e.ymd ? `${md(e.ymd)}~${md(end)}` : md(e.ymd);
    out.push({ key, title, ymd: e.ymd, end, dday, label, dateText, soon: dday <= SOON_DAYS, r: bubbleRadius(dday) });
  }
  out.sort((a, b) => a.dday - b.dday || (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0));
  return out.slice(0, BUBBLE_MAX);
}

// 중요 표시(톡 눌러 크게)는 칠판 localStorage에 { v: 1, big: [key...] } 로. 지난 일정의 표시는 읽을 때 버린다.
function parseBigKeys(text, todayYmd) {
  try {
    const o = typeof text === 'string' && text !== '' ? JSON.parse(text) : null;
    if (!o || o.v !== 1 || !Array.isArray(o.big)) return [];
    return o.big.filter((k) => typeof k === 'string' && /^\d{8}\|.{1,40}$/.test(k) && (!isYmd(todayYmd) || k.slice(0, 8) >= addDaysYmd(todayYmd, -YEAR_DAYS))).slice(-BIG_KEY_MAX);
  } catch (e) {
    return [];
  }
}

function serializeBigKeys(keys) {
  return JSON.stringify({ v: 1, big: (Array.isArray(keys) ? keys : []).slice(-BIG_KEY_MAX) });
}

function toggleBigKey(keys, key) {
  const list = Array.isArray(keys) ? keys.slice() : [];
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  return list.slice(-BIG_KEY_MAX);
}

return { YEAR_DAYS, MERGE_GAP_DAYS, MAX_RANGES, BOARD_MAX, BUBBLE_MAX, SOON_DAYS, STORE_VERSION, MAX_STORED_BYTES, KEYLESS_BUDGET_TRIGGER, KEYLESS_BUDGET_INFO, BIG_KEY_MAX, isNoiseEvent, mergeRanges, emptyStore, parseYearStore, serializeYearStore, needsWork, beginBuild, applyChunk, applyWhole, combineRanges, boardYearEvents, bubbleRadius, bubbleItems, parseBigKeys, serializeBigKeys, toggleBigKey };
})();
