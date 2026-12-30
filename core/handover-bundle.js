// 데이터 이전 묶음 (docs/design-handover.md 2-1, 10장 2단계).
// 학교 서버 하나의 "옮길 값"을 한 덩어리로 만들고(buildBundle), 받은 덩어리를 검사하고(validateBundle),
// 새 서버에 무엇을 어떻게 쓸지 계획한다(planRestore). 백업 파일(3단계)과 다른 계정으로 옮기기(4단계)가 같은 묶음을 쓴다.
//
// 규칙
// - 넣는 것은 허용 목록(PROP_KEYS, PROP_PREFIXES)뿐이다. 목록에 없는 Script Properties는 모르는 값이라 넣지 않는다(새 서버가 스스로 만드는 값, 캐시성 값 포함).
// - 호출 탭(호출 기록)은 넣지 않는다(설계 4-5). 대신 옛 서버의 마지막 순번(lastSeq)을 실어 새 서버가 그 다음부터 순번을 매기게 한다(SEQ_FLOOR).
// - 예약 호출(SCHED_*)은 오늘 안의 것이라 옮기기(kind 'handover')에만 넣고 백업 파일(kind 'backup')에는 넣지 않는다.
// - 끝난 수업 링크(CLASS_LINK_*)는 넣지 않는다.
// - 받은 묶음은 믿지 않는다: 모양·버전·크기·키 이름·값 모양을 모두 다시 본다. 서버도 쓰기 전에 다시 검사한다.
// - 시계(now)와 다른 모듈의 판단(공지 번호 등)은 인자로 받거나 import한 순수 함수만 쓴다.
import { isTeacherKeyShape } from './teacher-key.js';
import { parseLinkKey, parseStoredLink, isActiveLink } from './class-link.js';
import { parseSeatKey, utf8Length } from './seat-layout.js';
import { idFromKey } from './schedule.js';
import { nextNoticeRev, validNoticeRev } from './notice.js';
import { parseLog } from './pairing.js';

export const BUNDLE_FORMAT = 'chilpari-handover';
export const BUNDLE_VERSION = 1;
export const BUNDLE_MAX_BYTES = 1000000; // 묶음 JSON의 최대 바이트(UTF-8). 학생 3000명 + 속성 전부(Script Properties 전체 한도 500KB)도 넉넉히 들어간다
export const MAX_STUDENTS = 5000;
export const STUDENT_CELL_MAX = 40; // 학생 탭 한 칸의 최대 글자 수(이름 포함)
export const PROP_VALUE_MAX_BYTES = 9216; // Script Properties 값 하나의 한도(9KB)
export const KINDS = Object.freeze(['backup', 'handover']);

// 옮기는 Script Properties (설계 2-1 표의 "옮김"). 값 모양 검사는 PROP_CHECK
export const PROP_KEYS = Object.freeze([
  'TEACHER_KEY',
  'BOARD_TOKEN',
  'BOARD_TOKEN_HASH',
  'PAIR_LOG',
  'DIRECTORY_CODE',
  'DIRECTORY_NAME',
  'DIRECTORY_SECRET',
  'NEIS_SCHOOL_CODE',
  'NEIS_OFFICE_CODE',
  'NEIS_SCHOOL_KIND',
  'NEIS_API_KEY',
  'SCHOOL_INFO_OFF',
  'BELL_SCHEDULE',
  'NOTICES',
  'NOTICE_REV',
  'SCREEN_UPDATE',
]);

// 학급·호출마다 하나인 키: 키 이름 검사 함수
export const PROP_PREFIXES = Object.freeze({
  CLASS_LINK_: (k) => parseLinkKey(k) !== null,
  SEAT_: (k) => parseSeatKey(k) !== null,
  SCHED_: (k) => idFromKey(k) !== null,
});

// 새 서버가 스스로 만드는 값과 캐시성 값: 옮기지 않고, 덮어쓸 때 새 서버의 것도 지운다(옛 학교의 캐시가 남지 않게)
export const DROP_ON_RESTORE_KEYS = Object.freeze(['NEIS_LAST_GOOD']);
export const DROP_ON_RESTORE_PREFIXES = Object.freeze(['NEIS_LG_TT_']);

// 이 서버 자신의 값: 옮기지 않고 덮어쓸 때도 건드리지 않는다
//   WEB_APP_URL, TEACHER_LINK_SHOWN, RELEASE_*, DIR_NONCE, LAST_BACKUP_AT, BACKUP_REMIND_AT, SEQ_FLOOR(계획이 따로 정한다)

const HEX64 = /^[0-9a-f]{64}$/;
const PROP_CHECK = Object.freeze({
  TEACHER_KEY: (v) => isTeacherKeyShape(v),
  BOARD_TOKEN: (v) => HEX64.test(v),
  BOARD_TOKEN_HASH: (v) => HEX64.test(v),
  DIRECTORY_CODE: (v) => /^\d{7}$/.test(v),
  DIRECTORY_SECRET: (v) => /^[0-9a-f]{64}$/.test(v),
  NEIS_SCHOOL_CODE: (v) => /^\d{7}$/.test(v),
  NEIS_OFFICE_CODE: (v) => /^[A-Z]\d{2}$/.test(v),
  NOTICE_REV: (v) => validNoticeRev(v),
  SCHOOL_INFO_OFF: (v) => v === '1',
});

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 이 키를 옮기나. kind: 'backup' | 'handover'
export function isBundleKey(key, kind) {
  if (typeof key !== 'string') return false;
  if (PROP_KEYS.includes(key)) return true;
  for (const prefix of Object.keys(PROP_PREFIXES)) {
    if (key.startsWith(prefix)) {
      if (prefix === 'SCHED_' && kind !== 'handover') return false;
      return PROP_PREFIXES[prefix](key);
    }
  }
  return false;
}

// 덮어쓸 때 새 서버에서 지울 키인가(옮기는 이름공간 + 캐시성 값). 새 서버 자신의 값(WEB_APP_URL 등)은 false
export function isReplacedKey(key) {
  if (typeof key !== 'string') return false;
  if (PROP_KEYS.includes(key) || DROP_ON_RESTORE_KEYS.includes(key)) return true;
  if (DROP_ON_RESTORE_PREFIXES.some((p) => key.startsWith(p))) return true;
  return Object.keys(PROP_PREFIXES).some((p) => key.startsWith(p) && PROP_PREFIXES[p](key));
}

// 학생 탭 한 줄(학년·반·번호·이름·표시여부)을 글자 5개로. 시트에서 읽은 숫자·날짜도 글자로 바꾼다
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return typeof v === 'string' ? v.trim() : '';
}

// 묶음 만들기 (옛 서버). 결과: 묶음 객체
//   props: Script Properties 전체 { 키: 값 } (허용 목록만 골라 넣는다)
//   studentRows: 학생 탭의 데이터 줄(머리글 제외) 배열
//   lastSeq: 호출 탭 마지막 순번(없으면 0)
//   now: ISO 시각, serverVersion: 'x.y.z'
export function buildBundle({ kind, props, studentRows, lastSeq, now, serverVersion }) {
  if (!KINDS.includes(kind)) throw new Error('kind는 backup 또는 handover입니다');
  const nowMs = Date.parse(now);
  const picked = {};
  for (const key of Object.keys(props || {}).sort()) {
    const value = props[key];
    if (typeof value !== 'string' || !isBundleKey(key, kind)) continue;
    if (key.startsWith('CLASS_LINK_')) {
      const link = parseStoredLink(value);
      if (!link || !isActiveLink(link, nowMs)) continue; // 끝난 수업 링크는 빼낸다
    }
    picked[key] = value;
  }
  const students = [];
  for (const row of studentRows || []) {
    if (!Array.isArray(row)) continue;
    const cells = [0, 1, 2, 3, 4].map((i) => cellText(row[i]));
    if (cells.every((c) => c === '')) continue; // 빈 줄은 건너뛴다
    students.push(cells);
  }
  const seq = Number(lastSeq);
  return {
    format: BUNDLE_FORMAT,
    v: BUNDLE_VERSION,
    kind,
    at: new Date(nowMs).toISOString(),
    serverVersion: typeof serverVersion === 'string' ? serverVersion : '',
    school: typeof picked.DIRECTORY_NAME === 'string' ? picked.DIRECTORY_NAME : '',
    lastSeq: Number.isInteger(seq) && seq > 0 ? seq : 0,
    students,
    props: picked,
  };
}

// 받은 묶음 검사. raw: 객체 또는 JSON 글자
// 결과: { ok: true, bundle } 또는 { ok: false, error: 'not_bundle'|'newer'|'unsupported'|'too_big'|'shape', detail? }
export function validateBundle(raw) {
  let text = null;
  let obj = raw;
  if (typeof raw === 'string') {
    text = raw;
    if (utf8Length(text) > BUNDLE_MAX_BYTES) return { ok: false, error: 'too_big' };
    try {
      obj = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: 'not_bundle' };
    }
  }
  if (!isPlainObject(obj) || obj.format !== BUNDLE_FORMAT) return { ok: false, error: 'not_bundle' };
  if (!Number.isInteger(obj.v)) return { ok: false, error: 'unsupported' };
  if (obj.v > BUNDLE_VERSION) return { ok: false, error: 'newer' };
  if (obj.v < 1) return { ok: false, error: 'unsupported' };
  if (text === null) {
    let size;
    try {
      size = utf8Length(JSON.stringify(obj));
    } catch (e) {
      return { ok: false, error: 'shape', detail: 'json' };
    }
    if (size > BUNDLE_MAX_BYTES) return { ok: false, error: 'too_big' };
  }
  const bad = (detail) => ({ ok: false, error: 'shape', detail });
  if (!KINDS.includes(obj.kind)) return bad('kind');
  if (typeof obj.at !== 'string' || Number.isNaN(Date.parse(obj.at))) return bad('at');
  if (typeof obj.school !== 'string' || obj.school.length > 60) return bad('school');
  if (obj.serverVersion !== undefined && (typeof obj.serverVersion !== 'string' || obj.serverVersion.length > 20)) return bad('serverVersion');
  if (!Number.isInteger(obj.lastSeq) || obj.lastSeq < 0) return bad('lastSeq');
  if (!Array.isArray(obj.students) || obj.students.length > MAX_STUDENTS) return bad('students');
  for (const row of obj.students) {
    if (!Array.isArray(row) || row.length !== 5 || !row.every((c) => typeof c === 'string' && c.length <= STUDENT_CELL_MAX)) return bad('students');
  }
  if (!isPlainObject(obj.props)) return bad('props');
  for (const key of Object.keys(obj.props)) {
    const value = obj.props[key];
    if (!isBundleKey(key, obj.kind)) return bad('props');
    if (typeof value !== 'string' || utf8Length(value) > PROP_VALUE_MAX_BYTES) return bad('props');
    const check = PROP_CHECK[key];
    if (check && !check(value)) return bad('props');
  }
  return {
    ok: true,
    bundle: { format: obj.format, v: obj.v, kind: obj.kind, at: obj.at, serverVersion: obj.serverVersion || '', school: obj.school, lastSeq: obj.lastSeq, students: obj.students.map((r) => [...r]), props: { ...obj.props } },
  };
}

// 미리보기 숫자(학생 정보 없음): 학교 이름, 백업한 시각, 학생 수, 반 수, 연결 기록이 있는 칠판(학급) 수, 자리표·공지 유무, 교사용 열쇠·칠판 토큰 유무
export function summarizeBundle(bundle) {
  const classes = new Set();
  let students = 0;
  for (const r of bundle.students) {
    if (r[3] === '') continue;
    students++;
    classes.add(r[0] + '-' + r[1]);
  }
  const boards = new Set(parseLog(bundle.props.PAIR_LOG).filter((l) => l.result === 'approved').map((l) => l.grade + '-' + l.class));
  const keys = Object.keys(bundle.props);
  let notices = 0;
  try {
    const list = JSON.parse(bundle.props.NOTICES || '[]');
    notices = Array.isArray(list) ? list.length : 0;
  } catch (e) {
    notices = 0;
  }
  return {
    school: bundle.school,
    at: bundle.at,
    students,
    classes: classes.size,
    boards: boards.size,
    seats: keys.filter((k) => k.startsWith('SEAT_')).length,
    links: keys.filter((k) => k.startsWith('CLASS_LINK_')).length,
    notices,
    bells: typeof bundle.props.BELL_SCHEDULE === 'string',
    teacherKey: isTeacherKeyShape(bundle.props.TEACHER_KEY),
    boardToken: HEX64.test(bundle.props.BOARD_TOKEN || ''),
    registered: typeof bundle.props.DIRECTORY_CODE === 'string',
  };
}

// 새 서버에 쓸 계획 (서버는 이 계획대로만 쓴다)
//   bundle: validateBundle을 지난 묶음
//   current: { props: 새 서버의 Script Properties 전체, students: 지금 학생 탭에 이름이 있는 줄 수 }
//   nowMs
// 결과 {
//   needsConfirm: 새 서버에 이미 명단이나 열쇠·토큰·학교 등록이 있어 덮어쓰기 확인이 필요한가,
//   overwrites: 덮어쓰게 되는 것 이름들(확인 문구용),
//   studentRows: 학생 탭에 쓸 줄(이름 칸은 서버가 작은따옴표를 붙인다),
//   setProps: { 키: 값 }, deleteProps: [키], seqFloor: 정수
// }
export function planRestore(bundle, current, nowMs) {
  const props = (current && current.props) || {};
  const studentCount = Number(current && current.students) || 0;
  const overwrites = [];
  if (studentCount > 0) overwrites.push('학생 명단 ' + studentCount + '명');
  if (isTeacherKeyShape(props.TEACHER_KEY)) overwrites.push('교사용 링크 열쇠');
  if (typeof props.BOARD_TOKEN_HASH === 'string' || typeof props.BOARD_TOKEN === 'string') overwrites.push('칠판 토큰');
  if (typeof props.DIRECTORY_CODE === 'string') overwrites.push('학교 등록');
  const otherKeys = Object.keys(props).filter((k) => isReplacedKey(k) && !['TEACHER_KEY', 'BOARD_TOKEN', 'BOARD_TOKEN_HASH', 'DIRECTORY_CODE', 'DIRECTORY_NAME', 'DIRECTORY_SECRET', 'NOTICE_REV'].includes(k) && !DROP_ON_RESTORE_KEYS.includes(k) && !DROP_ON_RESTORE_PREFIXES.some((p) => k.startsWith(p)));
  if (otherKeys.length > 0) overwrites.push('설정(공지·자리·종 시간 등) ' + otherKeys.length + '개');

  const setProps = {};
  for (const [k, v] of Object.entries(bundle.props)) {
    if (k === 'NOTICE_REV') continue;
    setProps[k] = v;
  }
  // 공지 번호는 옛 값과 새 서버의 값보다 크게 하나 올린다: 칠판이 새 서버에서 공지를 다시 받는다(설계 4-2)
  const revs = [bundle.props.NOTICE_REV, props.NOTICE_REV].filter((r) => validNoticeRev(r));
  const prevRev = revs.reduce((a, b) => (a === null || parseInt(b, 36) > parseInt(a, 36) ? b : a), null);
  setProps.NOTICE_REV = nextNoticeRev(prevRev, nowMs);

  const deleteProps = Object.keys(props).filter((k) => isReplacedKey(k) && !(k in setProps)).sort();
  const floorNow = parseSeqFloor(props.SEQ_FLOOR);
  return {
    needsConfirm: overwrites.length > 0,
    overwrites,
    studentRows: bundle.students.map((r) => [...r]),
    setProps,
    deleteProps,
    seqFloor: Math.max(floorNow, bundle.lastSeq),
  };
}

// Script Properties SEQ_FLOOR 읽기: 0 이상 정수, 아니면 0
export function parseSeqFloor(raw) {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : 0;
}

// 덮어쓰기 확인 문구
export function overwriteConfirmText(plan) {
  return '가져오면 지금 이 시트의 명단과 설정을 덮어씁니다: ' + plan.overwrites.join(', ') + '. 계속할까요?';
}

export const BUNDLE_ERROR_TEXT = Object.freeze({
  not_bundle: '칠팔이 데이터가 아닙니다.',
  newer: '더 새 칠팔이에서 만든 데이터입니다. 이 시트의 칠팔이를 먼저 서버 업데이트해 주세요.',
  unsupported: '이 칠팔이가 읽을 수 없는 형식입니다.',
  too_big: '데이터가 너무 큽니다.',
  shape: '데이터 모양이 맞지 않습니다. 파일이 손상됐을 수 있습니다.',
});

// ---- 백업 알림 (설계 6-4) ----
// 시트를 열 때 마지막 백업이 180일을 넘었거나 한 번도 없으면 한 달에 한 번 알린다. 명단이 없는 시트(아직 쓰지 않는 서버)에는 알리지 않는다.
// 값은 Script Properties의 ms 글자: LAST_BACKUP_AT(받은 때), BACKUP_REMIND_AT(마지막으로 알린 때). 학교 서버 안에서만 정한다.
export const BACKUP_REMIND_DAYS = 180;
export const BACKUP_REMIND_EVERY_DAYS = 30;
export const BACKUP_REMIND_NOTICE = Object.freeze({
  title: '칠팔이 백업',
  message: '칠팔이 백업 파일을 받아 둔 지 오래됐습니다. 칠팔이 > 데이터 이전 > 백업 파일',
});
const DAY_MS = 86400000;
const msOf = (raw) => (typeof raw === 'string' && /^\d{1,16}$/.test(raw) ? Number(raw) : null);

export function needsBackupReminder({ lastBackupAt, remindedAt, students, nowMs }) {
  if (!(Number(students) > 0)) return false;
  const reminded = msOf(remindedAt);
  if (reminded !== null && nowMs - reminded < BACKUP_REMIND_EVERY_DAYS * DAY_MS) return false;
  const last = msOf(lastBackupAt);
  return last === null || nowMs - last >= BACKUP_REMIND_DAYS * DAY_MS;
}

// 창에 보일 마지막 백업 문구
export function lastBackupLabel(lastBackupAt, nowMs) {
  const last = msOf(lastBackupAt);
  if (last === null) return '아직 백업 파일을 받은 적이 없습니다.';
  const days = Math.max(0, Math.floor((nowMs - last) / DAY_MS));
  const d = new Date(last + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return '마지막 백업: ' + d + (days === 0 ? ' (오늘)' : ' (' + days + '일 전)');
}
