// 보드 보고(boardReport)의 입력 검사와 시트에 쓸 값 (docs/spec-poc1.md 5-3). 전이 규칙 자체는 state.js에 있다.
import { STAGE, DISPLAY_STATES } from './state.js';

const ID_RE = /^[0-9a-f]{32}$/;

// 잠금을 잡기 전에 거를 수 있는 오류를 먼저 거른다.
// 오류: bad_request(호출ID 형식), bad_stage, bad_display_state
export function validateReportArgs(callId, stage, displayState) {
  if (typeof callId !== 'string' || !ID_RE.test(callId)) return { ok: false, error: 'bad_request' };
  if (stage !== STAGE.RECEIVED && stage !== STAGE.DISPLAYED) return { ok: false, error: 'bad_stage' };
  if (stage === STAGE.DISPLAYED && !DISPLAY_STATES.includes(displayState)) return { ok: false, error: 'bad_display_state' };
  return { ok: true, callId, stage, displayState: stage === STAGE.DISPLAYED ? displayState : '' };
}

// 보고로 바뀔 수 있는 열만: 상태, 수신시각, 표시시각, 표시상태 (호출 시트에서 이웃한 네 열)
export const REPORT_COLUMNS = Object.freeze(['상태', '수신시각', '표시시각', '표시상태']);

export function reportCells(record) {
  return [record.status, record.receivedAt, record.displayedAt, record.displayState];
}
