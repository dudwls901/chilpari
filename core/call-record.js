// 호출 한 건의 기록을 만들고 시트 한 줄로 바꾼다 (docs/spec-poc1.md 2-2, 5-1). 시트는 읽지 않는다.
import { CALL_COLUMNS } from './schema.js';
import { toCellText } from './cell.js';
import { STATUS } from './state.js';

// 시각 문자열(ISO 8601)에 초를 더한다
export function addSeconds(iso, seconds) {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

// 무작위 UUID(Utilities.getUuid())를 호출ID로: 소문자 16진수 32자. 추측할 수 없는 값이어야 한다.
export function makeCallId(uuid) {
  const hex = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('호출ID를 만들 수 없습니다 (UUID 형식이 아님)');
  return hex;
}

// validateCallRequest가 통과시킨 값(value)으로 접수 상태의 호출 기록을 만든다
export function buildCallRecord({ value, id, seq, now, config }) {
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
export function recordToRow(r) {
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
export function rowToRecord(row) {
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
export function countRecentCalls(createdAts, now, windowSeconds) {
  const from = Date.parse(now) - windowSeconds * 1000;
  return createdAts.filter((t) => {
    const ms = Date.parse(t);
    return Number.isFinite(ms) && ms > from && ms <= Date.parse(now);
  }).length;
}
