// 호출 상태 전이 규칙 (docs/spec-poc1.md 4장).
// 순수 함수만 둔다. 시계는 `now`(ISO 8601 문자열)로 받는다.
//
// 전이표 (행: 현재 상태, 열: 입력)
//                      수신 보고         표시 시도 보고        만료 시각 경과
//  ACCEPTED            → BOARD_RECEIVED  → DISPLAY_ATTEMPTED   → EXPIRED
//  BOARD_RECEIVED      변화 없음         → DISPLAY_ATTEMPTED   → EXPIRED
//  DISPLAY_ATTEMPTED   변화 없음         변화 없음             변화 없음 (만료로 바꾸지 않는다)
//  EXPIRED             거부(expired)     거부(expired)         변화 없음

export const STATUS = Object.freeze({
  ACCEPTED: 'ACCEPTED', // 접수
  BOARD_RECEIVED: 'BOARD_RECEIVED', // 보드 수신
  DISPLAY_ATTEMPTED: 'DISPLAY_ATTEMPTED', // 표시 시도 (학생이 봤다는 뜻이 아니다)
  EXPIRED: 'EXPIRED', // 표시 시도 전에 만료
});

export const STAGE = Object.freeze({
  RECEIVED: 'RECEIVED',
  DISPLAYED: 'DISPLAYED',
});

export const DISPLAY_STATES = Object.freeze(['ANDROID', 'EXTERNAL', 'UNKNOWN']);

const toMs = (iso) => Date.parse(iso);

// 만료 시각이 지났는지. 정각은 아직 만료가 아니다(지나야 만료).
export function isPastExpiry(call, now) {
  return toMs(now) > toMs(call.expiresAt);
}

// 저장된 상태에 시간을 반영한 "지금의 상태". 읽는 쪽이 계산해도 된다(규칙 5).
// 표시 시도는 만료 뒤에도 그대로 둔다(규칙 6).
export function resolveStatus(call, now) {
  if (call.status === STATUS.DISPLAY_ATTEMPTED || call.status === STATUS.EXPIRED) return call.status;
  return isPastExpiry(call, now) ? STATUS.EXPIRED : call.status;
}

// 보드의 보고를 호출에 반영한다. 호출을 바꾸지 않고 새 객체를 돌려준다.
// 성공: { ok: true, changed: boolean, call }
// 실패: { ok: false, error: 'expired' | 'bad_stage' | 'bad_display_state' }
export function applyReport(call, stage, now, displayState) {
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
