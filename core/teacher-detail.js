// 교사용 웹 화면(T2 호출 상태 상세, 이슈 #20)의 순수 로직 (docs/spec-poc1.md 4-3, 9-2).
// 안내 문구, 단계별 시각, 다시 호출 요청, 오류 배너. 시계·저장소·서버는 인자로 받는다.
// 이 파일의 핵심 규칙도 하나다: "표시 시도"는 보드가 띄웠다는 보고이고, 학생이 봤다는 뜻이 아니다(절대 규칙 8).
// 어떤 문구도 서버가 알려 준 단계보다 앞서 "보드에 닿았다·학생이 봤다"고 말하지 않는다.
import { CHIP, cardView, buildSendRequest, formatClock, STATUS_NETWORK_TEXT, STATUS_FAIL_TEXT, SEND_NETWORK_TEXT, describeSendError } from './teacher-view.js';
import { STATUS } from './state.js';
import { SCHEDULE_STATUS } from './schedule.js';

// ---------- 안내 문구 ----------

// "N초 전 보드 신호". 신호가 없으면(한 번도 없거나 캐시가 지워짐) 없다고 말한다. 시각을 못 읽으면 null(말하지 않는다).
export function boardSeenText(boardSeenAgoSec, hasSeen) {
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

export function guidanceFor(kind) {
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
export function detailView(card, deviceNowMs, config) {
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
export function buildRecallRequest(card, content, sender, limits, deviceNowMs, config) {
  if (!card || !cardView(card, deviceNowMs, config).chip.canRecall) return { ok: false, error: 'not_recallable' };
  const c = content && typeof content === 'object' ? content : {};
  return buildSendRequest({
    sender, grade: card.grade, class: card.class, type: card.type,
    student: card.type === 'STUDENT' ? { number: card.number } : null,
    message: c.message, place: c.place,
  }, limits);
}

export function describeRecallError(error) {
  return error === 'not_recallable' ? '이 호출은 지금 다시 호출할 수 없습니다. 상태가 바뀌었는지 확인하세요.' : '호출 내용을 확인하세요.';
}

// 다시 호출 확인 문구. title은 카드 제목('1학년 2반 12번 이름' / '1학년 2반 전체').
export function recallConfirmText(title, content) {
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

export const BANNER = Object.freeze({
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
export function describeBanner(state, limits) {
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
