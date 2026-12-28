// 정리 작업의 대상 선정 (docs/spec-poc1.md 2-2, 4-2 규칙 5·6). 시트는 읽지 않는다.
// 호출 시트의 행(열 순서는 schema.js)과 현재 시각을 받아 "어느 행에 무엇을 쓸지"만 돌려준다.
//
// 1. 만료 처리: 저장된 상태가 ACCEPTED/BOARD_RECEIVED이고 만료 시각이 지났으면 EXPIRED로 저장한다.
//    만료 시각 정각은 아직 만료가 아니다. DISPLAY_ATTEMPTED(띄운 사실)와 이미 EXPIRED인 행은 건드리지 않는다.
// 2. 본문 삭제: 생성시각으로부터 BODY_RETENTION_SEC(30일)가 지난 행의 본문(보낸사람, 이름, 메시지, 장소)을 비운다.
//    순번·상태·시각은 남긴다. 본문이 이미 비어 있으면 다시 쓰지 않는다.
//
// 읽을 수 없는 행(순번이 없거나 시각을 읽을 수 없음)은 건드리지 않고 넘어간다. 오류를 던지지 않는다.
import { CALL_COLUMNS } from './schema.js';
import { rowToRecord } from './call-record.js';
import { STATUS, isPastExpiry } from './state.js';

// 보존 기간(30일)이 지나면 비우는 열
export const BODY_COLUMNS = Object.freeze(['보낸사람', '이름', '메시지', '장소']);

const validMs = (iso) => Number.isFinite(Date.parse(iso));

// 정수 목록 → 이어지는 것끼리 묶은 { start, length } 목록. 시트에 쓰는 횟수를 줄이려고 쓴다.
export function consecutiveRuns(indices) {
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
export function bodyColumnRuns() {
  return consecutiveRuns(BODY_COLUMNS.map((name) => CALL_COLUMNS.indexOf(name)));
}

// rows: 호출 시트 데이터 행(머리글 제외)들. now: ISO 8601 문자열.
// 돌려주는 값: { expire: [행 위치...], clear: [행 위치...] } (rows 안의 0부터 시작하는 위치, 오름차순)
export function planCleanup(rows, now, config) {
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
