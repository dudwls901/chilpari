// 교사 화면의 호출 상태 조회(getCallStatuses)의 순수 로직 (docs/spec-poc1.md 5-3a). 시트·캐시는 읽지 않는다.
import { resolveStatus } from './state.js';

export const MAX_STATUS_IDS = 50;

const ID_RE = /^[0-9a-f]{32}$/;

// 인자 검사: 호출ID 배열(소문자 16진수 32자), 최대 MAX_STATUS_IDS개. 같은 ID는 한 번만 남긴다(처음 나온 순서).
// 오류: bad_request(배열이 아님·형식이 틀린 ID), too_many(50개 초과; 형식 검사보다 먼저 거른다)
export function validateStatusIds(ids) {
  if (!Array.isArray(ids)) return { ok: false, error: 'bad_request' };
  if (ids.length > MAX_STATUS_IDS) return { ok: false, error: 'too_many' };
  for (const id of ids) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, error: 'bad_request' };
  }
  return { ok: true, ids: [...new Set(ids)] };
}

// 학년-반 키: boardPoll이 캐시에 쓰는 BOARD_SEEN:{학년}-{반}의 뒷부분과 같다
export const classKey = (grade, klass) => `${grade}-${klass}`;

// 요청한 ID에 해당하는 기록만 골라 교사 화면용 필드로 줄인다. 없는 ID는 뺀다. 요청한 순서를 지킨다.
// 저장된 상태가 접수·보드 수신인데 만료 시각이 지났으면 EXPIRED로 계산해 돌려준다(시트는 바꾸지 않는다).
// 반환 boardKeys: 찾은 호출들의 반(학년-반) 목록. 중복 없음.
export function selectCallStatuses(records, ids, now) {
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
export function buildBoards(boardKeys, lastSeen) {
  const boards = {};
  for (const key of boardKeys) {
    const v = lastSeen[key];
    boards[key] = typeof v === 'string' && v !== '' ? v : null;
  }
  return boards;
}
