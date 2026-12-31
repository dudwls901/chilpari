// 교사용 웹 화면(T1 호출 화면)의 순수 로직 (docs/spec-poc1.md 9장). 시계·저장소·서버는 인자로 받는다.
// 가입은 없다: 이름은 그 브라우저에만 기억한다.
import { className } from './board-ui.js';

// 글자 수 (이모지 같은 짝 문자도 한 글자로 센다. 서버 core/call.js와 같은 방식)
const length = (s) => [...s].length;

// 앞뒤 공백을 지우고 안의 연속 공백을 하나로. 문자열이 아니면 빈 문자열. (서버 sendCall이 보낸사람을 다듬는 규칙과 같다)
export function cleanText(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

// 보낸사람 이름 검사. maxLen은 config.SENDER_MAX_LEN.
// 성공: { ok: true, name }  실패: { ok: false, error: 'empty' | 'too_long' }
export function validateSenderName(raw, maxLen) {
  const name = cleanText(raw);
  if (name === '') return { ok: false, error: 'empty' };
  if (length(name) > maxLen) return { ok: false, error: 'too_long' };
  return { ok: true, name };
}

export function describeNameError(error, maxLen) {
  if (error === 'empty') return '이름을 입력하세요.';
  if (error === 'too_long') return `이름은 ${maxLen}자까지 쓸 수 있습니다.`;
  return '이름을 확인하세요.';
}

const toPositiveInt = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null);

// 브라우저 저장소에 넣을 글자. 이름, 마지막에 고른 학급, 마지막에 쓴 장소만 둔다. 학생·메시지는 기억하지 않는다.
// 장소(place)는 호출 화면 2(#19)가 더한 선택 필드다. 없거나 비면 키를 쓰지 않아 예전 저장값과 같은 모양이 된다(v도 그대로 1).
export function serializeTeacher(state) {
  const out = { v: 1, name: state.name };
  if (toPositiveInt(state.grade) !== null && toPositiveInt(state.class) !== null) {
    out.grade = state.grade;
    out.class = state.class;
  }
  const place = cleanText(state.place);
  if (place !== '') out.place = place;
  return JSON.stringify(out);
}

// 저장된 글자를 읽는다. 깨졌거나 이름이 올바르지 않으면 null(이름을 다시 묻는다).
// 학급이 깨졌으면 이름만 살린다. 장소가 없거나 깨졌거나 placeMaxLen을 넘으면 빈 글자(이름·학급은 살린다).
// 돌려주는 값: { name, grade: number|null, class: number|null, place: string }
export function parseStoredTeacher(text, maxLen, placeMaxLen = Infinity) {
  if (typeof text !== 'string' || text === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;
  const checked = validateSenderName(data.name, maxLen);
  if (!checked.ok) return null;
  const g = toPositiveInt(data.grade);
  const c = toPositiveInt(data.class);
  const both = g !== null && c !== null;
  const place = cleanText(data.place);
  return { name: checked.name, grade: both ? g : null, class: both ? c : null, place: length(place) <= placeMaxLen ? place : '' };
}

// 학급 선택 칩. 서버의 listClasses 응답을 화면용으로. count가 0이면 고를 학생이 없다는 뜻이다.
export function shapeClassChips(classes) {
  if (!Array.isArray(classes)) return [];
  return classes
    .filter((c) => c && toPositiveInt(c.grade) !== null && toPositiveInt(c.class) !== null)
    .map((c) => ({
      key: `${c.grade}-${c.class}`,
      grade: c.grade,
      class: c.class,
      label: className(c.grade, c.class),
      count: Number.isInteger(c.count) && c.count >= 0 ? c.count : 0,
    }));
}

// 저장해 둔 마지막 학급이 지금 목록에 있으면 그 칩의 key, 없으면 null
export function pickRememberedClass(chips, grade, klass) {
  const hit = chips.find((c) => c.grade === grade && c.class === klass);
  return hit ? hit.key : null;
}

// 학생 격자 칸. 이름은 서버가 준 그대로 보여 준다(앞뒤 공백은 서버가 이미 지웠다).
export function shapeStudents(students) {
  if (!Array.isArray(students)) return [];
  return students
    .filter((s) => s && toPositiveInt(s.number) !== null && typeof s.name === 'string')
    .map((s) => ({ number: s.number, name: s.name, label: `${s.number} ${s.name}` }));
}

// 이름·번호 검색. 숫자만 쓰면 번호가 그 숫자로 시작하는 학생, 아니면 이름에 든 학생. 빈 검색어는 전부. 공백은 무시한다.
export function filterStudents(students, query) {
  const q = cleanText(query).replace(/\s/g, '');
  if (q === '') return students;
  if (/^\d+$/.test(q)) return students.filter((s) => String(s.number).startsWith(q));
  return students.filter((s) => s.name.replace(/\s/g, '').includes(q));
}

const LIST_ERRORS = {
  not_ready: '학교 서버가 아직 준비되지 않았습니다(명단 시트가 없습니다). 관리자에게 알려 주세요.',
  bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
  bad_request: '학급 정보가 올바르지 않습니다. 학급을 다시 고르세요.',
  server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 시도하세요.',
};

// 목록 응답이 실패했을 때 사람이 읽을 안내. 서버 문구는 그대로 내보내지 않고 코드만 본다.
export function describeListError(result) {
  if (!result || typeof result !== 'object') return '서버에서 알 수 없는 응답이 왔습니다.';
  return LIST_ERRORS[result.error] != null ? LIST_ERRORS[result.error] : '목록을 불러오지 못했습니다.';
}

export const NETWORK_ERROR_TEXT = '서버에 닿지 않았습니다. 인터넷 연결을 확인하세요.';
