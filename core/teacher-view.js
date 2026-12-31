// 교사용 웹 화면(T1 호출 화면 2, 이슈 #19)의 순수 로직 (docs/spec-poc1.md 4-3, 9장).
// 시계·저장소·서버는 인자로 받는다. 이 파일의 핵심 규칙은 하나다: 교사 화면은 "표시 시도"보다 더 많이 보여 주지 않는다.
// "표시 시도"는 보드가 화면에 띄웠다는 보고이고, 학생이 봤다는 뜻이 아니다(절대 규칙 8).
import { STATUS, DISPLAY_STATES, isPastExpiry } from './state.js';
import { MAX_STATUS_IDS } from './call-status.js';
import { clockOffsetMs } from './board-queue.js';
import { className } from './board-ui.js';
import { cleanText } from './teacher-ui.js';
import { SCHEDULE_STATUS, describeScheduleError } from './schedule.js';

// ---------- 4-3 표시 상태 ----------

// 칩 종류. 화면에 보이는 글자(label)는 접수 / 보드 수신 / 표시 시도 / 응답 없음 / 만료, 그리고 예약 호출(2026-12-27)의 예약 / 예약 취소뿐이다.
// '예약'은 서버가 아직 보내지 않았다는 뜻이다. 보드에 닿았다는 뜻이 아니다(절대 규칙 8).
export const CHIP = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  CANCELED: 'CANCELED',
  ACCEPTED: 'ACCEPTED',
  RECEIVED: 'RECEIVED',
  DISPLAY_ATTEMPTED: 'DISPLAY_ATTEMPTED',
  NO_RESPONSE: 'NO_RESPONSE',
  EXPIRED: 'EXPIRED',
});

export const DISPLAY_ATTEMPTED_NOTE = '보드에 띄웠습니다(학생이 봤는지는 알 수 없음)';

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
export function deriveTeacherStatus(call, boardLastSeen, now, config) {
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
export function deviceToServerNow(deviceNowMs, offsetMs) {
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
export function buildSendRequest(input, limits) {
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

export function describeLocalSendError(error, limits) {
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
export function describeSendError(result, limits) {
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
export const SEND_NETWORK_TEXT = '서버에 닿지 않았습니다. 호출이 보내졌는지 알 수 없습니다. 최근 호출을 확인한 뒤, 없으면 다시 보내세요.';

// 최근 호출의 상태를 가져오지 못했을 때(오류 배너, core/teacher-detail.js). 서버 문구는 내보내지 않는다.
export const STATUS_NETWORK_TEXT = '서버에 닿지 않아 호출 상태를 갱신하지 못했습니다. 다시 시도합니다. 화면의 상태는 마지막으로 받은 값입니다.';
export const STATUS_FAIL_TEXT = '서버에서 호출 상태를 가져오지 못했습니다. 다시 시도합니다. 화면의 상태는 마지막으로 받은 값입니다.';

const ID_RE = /^[0-9a-f]{32}$/;

// sendCall 성공 응답을 검사한다. 호출ID·시각이 올바르지 않으면 카드를 만들지 않는다(없는 호출을 있다고 보여 주지 않는다).
// 성공: { ok: true, call: { id, createdAt, expiresAt, status } }  실패: { ok: false, result }  (result는 describeSendError에 넘긴다)
//   예약 호출이면 status가 SCHEDULED이고 createdAt은 예약 시각이다. 그 밖에는 ACCEPTED.
export function parseSendResult(result) {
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

export const MAX_CARDS = MAX_STATUS_IDS; // 기억하는 최근 호출 수 = 한 번에 물을 수 있는 ID 수
export const MAX_MISSES = 3; // 서버가 연달아 이만큼 "그런 호출 없음"이라고 하면 그 카드는 더 묻지 않는다

// 새 카드. target: { type, grade, class, number?, name? } (교사가 고른 대상), call: parseSendResult가 돌려준 call.
// offsetMs(서버 시계 − 기기 시계)는 서버가 호출을 만든 시각(createdAt)과 응답을 받은 기기 시각(deviceNowMs)으로 어림한다.
// 예약 호출이면 createdAt이 앞으로의 예약 시각이라 시계 차이를 어림할 수 없다: 0으로 둔다(교사 기기 시계를 믿는다).
// 응답이 오는 데 걸린 시간만큼 서버 시계를 조금 이르게 어림하므로 "응답 없음"이 더 일찍이 아니라 조금 늦게 뜬다(거짓 도달은 없다).
export function makeCard(target, call, deviceNowMs) {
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
export function addCard(cards, card, max = MAX_CARDS) {
  return [card, ...cards.filter((c) => c.id !== card.id)].slice(0, max);
}

// 상태를 물어볼 호출ID (최근 것부터, 최대 max개). 서버가 값을 확정한 카드와 서버가 모른다고 한 카드는 뺀다.
// deviceNowMs를 주면 예약 시각이 아직 오지 않은 예약 카드도 뺀다(예약 시각까지는 물어볼 것이 없다).
export function pickPollIds(cards, max = MAX_STATUS_IDS, deviceNowMs) {
  return cards.filter((c) => !c.serverFinal && c.misses < MAX_MISSES && !waitingSchedule(c, deviceNowMs)).slice(0, max).map((c) => c.id);
}

function waitingSchedule(card, deviceNowMs) {
  return card.status === SCHEDULE_STATUS.SCHEDULED && Number.isFinite(deviceNowMs) && toMs(card.createdAt) > deviceNowMs + (Number.isFinite(card.offsetMs) ? card.offsetMs : 0);
}

// 예약 시각이 아직 오지 않은 예약 카드 중 가장 이른 것까지 남은 ms (없으면 null). 그때 상태 조회를 다시 시작한다.
export function nextScheduleDelayMs(cards, deviceNowMs) {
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
export function applyStatuses(cards, response, requestedIds) {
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
export function cardView(card, deviceNowMs, config) {
  const where = className(card.grade, card.class);
  const title = card.type === 'STUDENT' ? `${where} ${card.number}번 ${card.name}` : `${where} 전체`;
  const chip = deriveTeacherStatus(card, card.boardSeen, deviceToServerNow(deviceNowMs, card.offsetMs), config);
  const time = formatClock(toMs(card.createdAt));
  const scheduled = card.status === SCHEDULE_STATUS.SCHEDULED || card.status === SCHEDULE_STATUS.CANCELED;
  return { title, time, timeText: scheduled ? `${time.slice(0, 5)} 예약` : `${time} 보냄`, chip };
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ---------- 세션 저장 (sessionStorage: 탭을 닫으면 사라진다) ----------

const toInt = (v) => (Number.isInteger(v) && v >= 1 ? v : null);

export function serializeCards(cards) {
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
export function parseCards(text) {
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
