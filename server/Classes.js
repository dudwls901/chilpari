// U1 서버 함수: 학급 목록과 학생 목록 (이슈 #9). 교사 화면(google.script.run)에서 부르는 공개 함수 listClasses, listStudents.
// 읽기만 한다(시트에 쓰지 않는다). 명단 전체를 한 번에 주지 않고, 학급 목록과 한 학급의 학생만 준다.
// 가공은 core(classList_)가 하고, 여기서는 시트를 읽고 응답 모양을 맞춘다.
//
// 규칙 (sendCall과 같다)
// - 첫 인자는 교사용 링크 열쇠다. 맨 먼저 검사하고 틀리면 bad_key (server/TeacherKey.js).
// - 응답은 { ok: true, ..., apiVersion } 또는 { ok: false, error: '<코드>' }. 예외 문구는 화면에 내보내지 않는다.
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

function listClasses(key) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const rows = studentRows_();
    if (rows === null) return { ok: false, error: 'not_ready' };
    // 예약 호출(2026-12-27): schedule은 이 서버가 sendCall의 at을 안다는 표시(옛 서버는 at을 모르고 바로 보내므로 화면이 예약 칸을 숨긴다).
    // bells는 'N교시 시작' 단추를 만들 종 시간(없으면 칸이 빠진다, server/Bell.js)
    return { ok: true, classes: classList_.buildClassList(rows), schedule: true, ...bellsField_(), ...apiVersionField_() };
  } catch (e) {
    console.error('listClasses 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

function listStudents(key, grade, klass) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const args = classList_.validateClassArgs(grade, klass);
    if (!args.ok) return { ok: false, error: args.error };
    const rows = studentRows_();
    if (rows === null) return { ok: false, error: 'not_ready' };
    const students = classList_.buildStudentList(rows, args.grade, args.class);
    if (students === null) return { ok: false, error: 'bad_class' };
    return { ok: true, students: students, ...apiVersionField_() };
  } catch (e) {
    console.error('listStudents 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 학생 시트의 모든 행. 학생 시트가 없거나 머리글이 맞지 않으면 null (초기화가 안 된 시트)
function studentRows_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const plan = schema_.planInit(readHeaders_(ss)).find((p) => p.sheet === schema_.SHEET_NAMES.STUDENTS);
  if (plan.action !== 'ok') return null;
  return readRows_(ss.getSheetByName(schema_.SHEET_NAMES.STUDENTS), schema_.STUDENT_COLUMNS.length);
}
