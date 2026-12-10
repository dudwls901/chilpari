// 호출 요청 검증 (docs/spec-poc1.md 5-1).
// 시트는 읽지 않는다. 학급·학생 조회와 최근 호출 수는 `ctx`로 받는다.
//
// ctx = {
//   hasClass(grade, klass) → boolean,            // 학생 탭에 있는 학급인지
//   findStudent(grade, klass, number) → { name } | null, // 표시여부 N이 아닌 학생만
//   recentCallCount?: number,                    // 최근 1분간 학교 전체 호출 수 (한도 검사용)
// }
//
// 성공: { ok: true, value }  (value.name은 학생 탭의 이름. 클라이언트가 보낸 이름은 쓰지 않는다)
// 실패: { ok: false, error }  error는 아래 순서에서 먼저 걸린 것 하나.

export const CALL_TYPE = Object.freeze({ STUDENT: 'STUDENT', CLASS: 'CLASS' });

const CLIENT_ID_MAX_LEN = 64;

// 정수 또는 숫자만 있는 문자열이면 정수로, 아니면 null.
function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}

// 앞뒤 공백을 지우고 안의 연속 공백을 하나로. 문자열이 아니면 빈 문자열.
function clean(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

// 글자 수 (이모지 같은 짝 문자도 한 글자로 센다)
function length(s) {
  return [...s].length;
}

export function validateCallRequest(req, ctx, config) {
  const r = req && typeof req === 'object' ? req : {};

  const sender = clean(r.sender);
  if (sender === '' || length(sender) > config.SENDER_MAX_LEN) return { ok: false, error: 'bad_sender' };

  const grade = toInt(r.grade);
  const klass = toInt(r.class);
  if (grade === null || klass === null || !ctx.hasClass(grade, klass)) return { ok: false, error: 'bad_class' };

  if (r.type !== CALL_TYPE.STUDENT && r.type !== CALL_TYPE.CLASS) return { ok: false, error: 'bad_type' };

  let number = null;
  let name = '';
  if (r.type === CALL_TYPE.STUDENT) {
    number = toInt(r.number);
    const student = number === null ? null : ctx.findStudent(grade, klass, number);
    if (!student) return { ok: false, error: 'bad_student' };
    name = student.name;
  }

  const message = clean(r.message);
  const place = clean(r.place);
  if (length(message) > config.MESSAGE_MAX_LEN || length(place) > config.PLACE_MAX_LEN) return { ok: false, error: 'too_long' };

  if (config.RATE_LIMIT_PER_MIN !== null && (ctx.recentCallCount ?? 0) >= config.RATE_LIMIT_PER_MIN) {
    return { ok: false, error: 'rate_limited' };
  }

  const clientId = typeof r.clientId === 'string' ? r.clientId.slice(0, CLIENT_ID_MAX_LEN) : '';
  return { ok: true, value: { sender, grade, class: klass, type: r.type, number, name, message, place, clientId } };
}
