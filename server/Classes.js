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

// 자리 반영(2026-12-27 결정, docs/design-seat-layout.md): 응답에 그 학급의 자리표(seats, 없으면 null)와 seatsVersion(2판 서버 표시)을 함께 준다.
// 자리표: 번호·빈 자리(0)·빈 공간(-1)과, 저장할 때 학생 시트에서 붙인 이름 사본(names). 명단이 바뀌면 화면이 '확인 필요'로 알린다.
// 넷째 인자 change가 있으면 자리표를 바꾼 뒤 같은 모양으로 답한다: { seats: { rows, cols, cells } } 저장, { seats: null } 지우기.
// 이름 사본은 화면이 보낸 값이 아니라 서버가 학생 시트로 만든다.
// 공개 함수를 늘리지 않으려고 목록 함수가 저장도 맡는다(같은 학급의 학생과 자리표를 늘 함께 돌려주는 함수라서).
// 저장 오류: bad_request | bad_seats | dup_seat | too_big | busy (학급 검사는 저장 전에 한다: bad_class)
function listStudents(key, grade, klass, change) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const args = classList_.validateClassArgs(grade, klass);
    if (!args.ok) return { ok: false, error: args.error };
    let seatChange = null;
    if (change !== undefined && change !== null) {
      seatChange = seatLayout_.validateSeatChange(change);
      if (!seatChange.ok) return { ok: false, error: seatChange.error };
    }
    const rows = studentRows_();
    if (rows === null) return { ok: false, error: 'not_ready' };
    const students = classList_.buildStudentList(rows, args.grade, args.class);
    if (students === null) return { ok: false, error: 'bad_class' };
    if (seatChange !== null) {
      const names = seatChange.seats === null ? null : seatLayout_.snapshotNames(seatChange.seats, students);
      const saved = saveSeats_(args.grade, args.class, seatChange.seats, names);
      if (!saved.ok) return saved;
    }
    return { ok: true, students: students, seats: readSeats_(args.grade, args.class), seatsVersion: seatLayout_.SEAT_VERSION, ...apiVersionField_() };
  } catch (e) {
    console.error('listStudents 실패: ' + (e && e.message ? e.message : e));
    return { ok: false, error: 'server_error' };
  }
}

// 학급의 자리표 (없거나 깨졌으면 null). 잠금 없이 키 하나를 읽기만 한다.
function readSeats_(grade, klass) {
  return seatLayout_.parseStoredLayout(PropertiesService.getScriptProperties().getProperty(seatLayout_.seatKey(grade, klass)));
}

// 자리표 저장(layout + 이름 사본 names) 또는 지우기(null). 스크립트 잠금 안에서 쓴다. 두 선생님이 동시에 저장하면 나중 것이 남는다.
// 응답: { ok: true } 또는 { ok: false, error: too_big | busy }
function saveSeats_(grade, klass, layout, names) {
  const text = layout === null ? null : seatLayout_.serializeLayout(layout, Date.parse(nowIso_()), names);
  if (layout !== null && text === null) return { ok: false, error: 'too_big' };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const name = seatLayout_.seatKey(grade, klass);
    if (text === null) props.deleteProperty(name);
    else props.setProperty(name, text);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// 학생 시트의 모든 행. 학생 시트가 없거나 머리글이 맞지 않으면 null (초기화가 안 된 시트)
function studentRows_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const plan = schema_.planInit(readHeaders_(ss)).find((p) => p.sheet === schema_.SHEET_NAMES.STUDENTS);
  if (plan.action !== 'ok') return null;
  return readRows_(ss.getSheetByName(schema_.SHEET_NAMES.STUDENTS), schema_.STUDENT_COLUMNS.length);
}
