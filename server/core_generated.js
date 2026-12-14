// 자동 생성 파일입니다. 직접 고치지 마세요.
// 원본은 core/ 이고, `npm run sync:core`로 다시 만듭니다. (tools/sync-core.mjs)
// 파일마다 `이름_` 상수 하나만 전역에 둡니다. 함수가 아니라서 화면에서 부를 수 없습니다.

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

function formatDate(date) {
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${DAYS[date.getDay()]}요일`;
}

function className(grade, klass) {
  return `${grade}학년 ${klass}반`;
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
  return { ok: false, text: texts[result.error] ?? '연결하지 못했습니다.' };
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

return { formatClock, formatClockSeconds, formatDate, className, BOARD_LIMITS, validateSettings, serializeSettings, parseStoredSettings, MASKED_CODE, CONNECTED_WITHIN_MS, connectionState, nextPollDelayMs, describePollResult, serializeShown, parseShown };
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
// 2. 본문 삭제: 생성시각으로부터 BODY_RETENTION_SEC(24시간)가 지난 행의 본문(보낸사람, 이름, 메시지, 장소)을 비운다.
//    순번·상태·시각은 남긴다. 본문이 이미 비어 있으면 다시 쓰지 않는다.
//
// 읽을 수 없는 행(순번이 없거나 시각을 읽을 수 없음)은 건드리지 않고 넘어간다. 오류를 던지지 않는다.
const { CALL_COLUMNS } = schema_;
const { rowToRecord } = callRecord_;
const { STATUS, isPastExpiry } = state_;

// 24시간이 지나면 비우는 열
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
  BODY_RETENTION_SEC: 86400, // 호출 본문(보낸사람, 이름, 메시지, 장소)을 남겨 두는 시간: 24시간 (정리 작업이 지운다)
  POLL_INTERVAL_SEC: 3,
  NO_RESPONSE_SEC: 20, // 접수 후 보드 수신이 없으면 "응답 없음"으로 보는 시간
  ALERT_REPEAT: 2, // 알림음 뒤 음성 반복 횟수
  TTS_INCLUDE_MESSAGE: false, // 음성에 메시지 본문을 넣을지
  RATE_LIMIT_PER_MIN: null, // 학교 전체 분당 호출 한도. 값은 부하 측정 뒤에 정한다(null이면 검사하지 않음)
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
  if (typeof config.TTS_INCLUDE_MESSAGE !== 'boolean') errors.push('TTS_INCLUDE_MESSAGE는 true/false여야 합니다');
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
  const src = String(text ?? '').replace(new RegExp("^" + String.fromCharCode(0xFEFF)), '');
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

const diag_ = (() => {
// 웹 보드 진단(B4)의 기록과 리포트 (docs/spec-poc1.md 7장, docs/decisions.md '보드 진단값').
// 진단값은 서버로 보내지 않고 보드 화면 안에서만 쓴다. 상태는 바꾸지 않고 새 객체를 돌려준다.
//
// 규칙
// - 리포트에는 정해 둔 항목만 넣는다(허용 목록). 연결 코드·토큰·학생 이름·메시지·장소는 기록에도 리포트에도 들어가지 않는다.
//   호출은 ID의 앞 8자만 남긴다. 오류는 영문 소문자 코드(bad_token 등)만 남기고 그 밖의 글은 "unknown"으로 바꾼다.
// - 응답 시간은 최근 20번만 기억한다.
const { formatClockSeconds } = boardUi_;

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

// env: { now(ms), grade, klass, connected(bool), failures, soundOn, hasSynth, voiceLang(없으면 null) } — 이 항목만 읽는다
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
    `마지막 수신 호출ID: ${diag.lastCallId ?? '없음'}`,
    `소리: ${env.soundOn ? '켜짐' : '꺼짐 ([시작하기]를 누르기 전)'}`,
    `음성 엔진: ${env.hasSynth ? '있음' : '없음'}`,
    `한국어 기기 음성: ${env.voiceLang ? `있음 (${/^[A-Za-z_-]{2,12}$/.test(env.voiceLang) ? env.voiceLang : '?'})` : '없음 (알림음만 낸다)'}`,
  ];
  return lines.join('\n');
}

return { MAX_SAMPLES, createDiag, recordPoll, recordCall, responseStats, buildReport };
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

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const compact = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();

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
      data.push({ line, problem: { code: c.code, line, number: c.number ?? null, name: c.name } });
      return;
    }
    data.push({ line, number: c.number, name: c.name });
  });

  // 번호 중복: 같은 번호가 둘 이상이면 전부 뺀다 (누가 맞는지 알 수 없다)
  const byNumber = new Map();
  for (const d of data) if (!d.problem) byNumber.set(d.number, [...(byNumber.get(d.number) ?? []), d]);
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
  return table.map((cells) => cells.map((c) => String(c ?? '')).join('\t')).join('\n');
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
  const keep = others.map((r) => [r[0], r[1], r[2], nameCell(r[3]), r[4] ?? '']);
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
      for (const a of m[2].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decodeEntities(a[2] ?? a[3] ?? '');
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
const firstChild = (el, name) => el.children.find((c) => c.name === name) ?? null;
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
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(String(ref ?? ''));
  if (m === null) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

// 'A2:A27' → { r1, c1, r2, c2 }. 칸 하나('B3')도 받는다
function parseRange(ref) {
  const [a, b = a] = String(ref ?? '').split(':');
  const p = parseCellRef(a);
  const q = parseCellRef(b);
  if (p === null || q === null) return null;
  return { r1: Math.min(p.row, q.row), c1: Math.min(p.col, q.col), r2: Math.max(p.row, q.row), c2: Math.max(p.col, q.col) };
}

// 엑셀이 글자 안에 넣는 _x000D_ 같은 이스케이프를 푼다
const unescapeX = (s) => (s.includes('_x') ? s.replace(/_x([0-9a-fA-F]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16))) : s);

// 숫자 칸의 글자: 정수는 군더더기 없이 ('10101', '3'), 소수는 읽은 그대로
function numberText(v) {
  const t = String(v ?? '').trim();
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
        const type = c.attrs.t ?? 'n';
        const v = firstChild(c, 'v');
        let text = '';
        if (type === 's') text = shared[Number(v?.text)] ?? '';
        else if (type === 'inlineStr') text = unescapeX(joinedText(firstChild(c, 'is') ?? { children: [] }, 't', ['rPh']));
        else if (type === 'str' || type === 'd') text = unescapeX(v?.text ?? '');
        else if (type === 'b') text = v?.text.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') text = '';
        else text = numberText(v?.text);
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
      const top = rows[r.r1]?.[r.c1] ?? '';
      if (top === '') continue;
      for (let rr = r.r1; rr <= Math.min(r.r2, XLSX_LIMITS.MAX_ROWS - 1); rr++) {
        for (let cc = r.c1; cc <= Math.min(r.c2, XLSX_LIMITS.MAX_COLS - 1); cc++) {
          if ((rows[rr]?.[cc] ?? '') === '') put(rr, cc, top);
        }
      }
    }
  }
  while (rows.length > 0 && rows[rows.length - 1].every((v) => v === '')) rows.pop();
  return { rows, merges, truncated };
}

// 'xl/' 아래 상대 경로를 풀어 정규화한다 ('/xl/worksheets/a.xml', 'worksheets/a.xml')
function resolveTarget(target) {
  const t = String(target ?? '');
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

  const sheetEls = childrenOf(firstChild(workbook, 'sheets') ?? { children: [] }, 'sheet').slice(0, XLSX_LIMITS.MAX_SHEETS);
  const sheets = [];
  for (const [i, s] of sheetEls.entries()) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = rels.get(s.attrs.id) ?? `worksheets/sheet${i + 1}.xml`;
    const path = resolveTarget(target);
    if (!byName.has(path)) continue;
    const parsed = readSheet(parseXml(await text(path)), shared);
    sheets.push({ name: s.attrs.name ?? `Sheet${i + 1}`, ...parsed });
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
const compact = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cell = (row, i) => squash(row[i] ?? '');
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
  const s = String(name ?? '');
  const m = GC_TITLE_RE.exec(s) ?? GC_NAME_RE.exec(s);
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
      if (k !== '') curC = Number(k.match(/^\d+/)?.[0] ?? NaN);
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
  return { groups: [{ grade: t?.grade ?? null, class: t?.class ?? null, source: t === null ? null : nameSource, table }], dropped: 0 };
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
  groups.sort((a, b) => (a.grade ?? 99) - (b.grade ?? 99) || (a.class ?? 99) - (b.class ?? 99));
  groups.forEach((g, i) => { g.id = i; });
  if (groups.length > FILE_LIMITS.MAX_GROUPS) {
    notes.push(`학급이 ${groups.length}개라 앞의 ${FILE_LIMITS.MAX_GROUPS}개만 보여 줍니다.`);
    groups.length = FILE_LIMITS.MAX_GROUPS;
  }
  return { groups, notes };
}

const baseName = (fileName) => String(fileName ?? '').replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');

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

const ttsText_ = (() => {
// 호출을 소리 내어 읽을 문장과 음성 고르기 (docs/spec-poc1.md 6장). 화면·브라우저는 건드리지 않는다.
//
// 규칙
// - 이름이 든 문장은 기기 안에서만 읽는다(절대 규칙 2). 그래서 음성은 기기에 설치된 한국어 음성(localService)만 고른다.
//   네트워크 음성은 문장을 외부로 보내므로 한국어여도 고르지 않는다. 고를 음성이 없으면 null을 돌려주고 화면이 소리 없이 간다.
// - 글자 앞뒤 공백은 정리하고, 안의 연속 공백은 하나로 줄인다. 정리 뒤 비어 있으면 "없음"으로 본다.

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

// call: { type, number, name, message, place }, grade·klass: 이 보드의 학년·반, config: TTS_INCLUDE_MESSAGE
function buildSpeech(call, grade, klass, config) {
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
  if (config && config.TTS_INCLUDE_MESSAGE === true && message) text += ` ${message}`;
  return text;
}

// 설치된 음성 목록(speechSynthesis.getVoices()의 값)에서 한국어이고 기기 안에서 만드는 음성 하나. 없으면 null.
function pickKoreanVoice(voices) {
  if (!Array.isArray(voices)) return null;
  const local = voices.filter((v) => v && v.localService === true && typeof v.lang === 'string' && /^ko([-_]|$)/i.test(v.lang));
  return local.find((v) => /^ko[-_]kr$/i.test(v.lang)) || local[0] || null;
}

return { buildSpeech, pickKoreanVoice };
})();
