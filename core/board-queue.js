// 웹 보드의 호출 큐 (docs/spec-poc1.md 7장). 시계는 인자(밀리초)로 받고, 화면·서버는 건드리지 않는다.
// 상태는 바꾸지 않고 새 객체를 돌려준다.
//
// 규칙
// - 호출은 순서대로 쌓고 한 번에 하나만 띄운다. 앞 호출이 닫히기 전에는 다음 호출을 띄우지 않는다.
// - 만료 시각이 지난 호출은 받았어도 띄우지 않고, 서버에 보고하지도 않는다.
// - 자동 닫힘과 화면 터치는 화면만 닫는다. 이 파일은 서버에 보고할 거리를 "받음"과 "띄움"만 돌려준다(절대 규칙 8).
// - 자동 닫힘은 음성이 끝나기 전에는 닫지 않는다(speaking). 터치는 언제든 닫는다.

export function createQueue(lastShownSeq = 0) {
  return { queue: [], seen: {}, showing: null, lastShownSeq };
}

const expiryMs = (call) => Date.parse(call.expiresAt);
const isExpired = (call, nowMs) => !Number.isFinite(expiryMs(call)) || nowMs > expiryMs(call);

// 서버가 준 호출들을 받는다. 이미 본 것(같은 id, 또는 지난번에 띄운 순번 이하)은 무시한다.
// 반환: { state, received: [호출ID...] } — received는 서버에 "수신"을 보고할 호출들
export function receive(state, calls, nowMs) {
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
export function advance(state, nowMs, { speaking = false, config }) {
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
export function dismiss(state) {
  if (!state.showing) return { state, closed: null };
  return { state: { ...state, showing: null }, closed: state.showing.call };
}

// 남은 시간 막대: 1(가득) → 0. 띄운 호출이 없으면 null
export function remainingFraction(state, nowMs, config) {
  if (!state.showing) return null;
  const total = config.AUTO_CLOSE_SEC * 1000;
  return Math.min(1, Math.max(0, (state.showing.closeAt - nowMs) / total));
}

export function waitingCount(state) {
  return state.queue.length;
}

// 서버 시계와 기기 시계의 차이(ms). 만료 판단은 기기 시계에 서버와의 차이를 더해 한다.
export function clockOffsetMs(serverTimeIso, deviceNowMs) {
  const server = Date.parse(serverTimeIso);
  return Number.isFinite(server) ? server - deviceNowMs : 0;
}

// 보고 결과에 따른 다음 행동: 'done'(끝) | 'retry'(다시 시도) | 'drop'(포기)
// 서버가 거부한 것(만료, 없는 호출, 잘못된 요청)은 다시 보내도 같으므로 포기하고, 통신 실패·서버 사정만 다시 시도한다.
export function reportPolicy(result, tries, maxTries = 3) {
  if (result && result.ok) return 'done';
  const error = result && typeof result === 'object' ? result.error : undefined;
  const retryable = result === null || result === undefined || error === 'busy' || error === 'server_error';
  return retryable && tries < maxTries ? 'retry' : 'drop';
}

// 호출 화면에 쓸 글: 학생이면 "번호 이름", 반 전체 호출이면 반 이름은 화면이 따로 쓴다.
export function callTitle(call, grade, klass) {
  if (call.type === 'CLASS') return `${grade}학년 ${klass}반`;
  return call.number === null || call.number === undefined ? call.name : `${call.number}번 ${call.name}`;
}

// 서버의 마지막 순번이 보드가 기억한 순번보다 작으면 호출 시트가 비워지거나 되돌려진 것이다.
// 그대로 두면 보드는 새 호출을 모두 "이미 본 것"으로 알고 조용해지므로, 기억한 순번을 버리고 처음부터 받는다.
// serverLastSeq가 숫자가 아니면(서버가 알려 주지 않았거나 읽지 못함) 판단하지 않는다.
export function seqWentBack(serverLastSeq, rememberedSeq) {
  return Number.isInteger(serverLastSeq) && Number.isInteger(rememberedSeq) && serverLastSeq < rememberedSeq;
}
