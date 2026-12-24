// 보드 폴링의 순수 로직 (docs/spec-poc1.md 5-2). 시트·캐시는 읽지 않는다.
import { resolveStatus, STATUS } from './state.js';

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

// 인자 검사: 학년·반은 1 이상의 정수, 커서는 0 이상의 정수(처음이면 0). 글자로 온 숫자도 받는다.
export function validatePollArgs(grade, klass, cursor) {
  const g = toInt(grade);
  const c = toInt(klass);
  const cur = cursor === undefined || cursor === null || cursor === '' ? 0 : toInt(cursor);
  if (g === null || g < 1 || c === null || c < 1 || cur === null || cur < 0) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c, cursor: cur };
}

// 보드가 받을 호출만 골라 필드를 제한한다.
// records: rowToRecord가 만든 기록들. 반환 cursor는 읽은 기록 중 가장 큰 순번(다른 반의 호출도 건너뛰어 다음에 다시 읽지 않게)이며 줄어들지 않는다.
export function selectBoardCalls(records, { grade, class: klass, cursor, now }) {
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
export function canSkipRead(lastSeqCached, cursor) {
  const last = toInt(lastSeqCached);
  return last !== null && last <= cursor;
}
