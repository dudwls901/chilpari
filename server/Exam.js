// U1 서버: 시험 시간표 (2026-12-31 결정, docs/design-board-pages.md 2장·7장). 새 공개 함수는 없다: 공지 함수(listNotices·saveNotices)와 boardInfo가 함께 쓴다.
// 응시 현황은 칠판이 boardInfo의 넷째 인자로 명단을 받고 저장한다(2027-01-01 결정).
// - 저장: Script Properties에 학년마다 키 하나(EXAM_<학년>, JSON). 시트 탭은 늘리지 않는다. 학생 정보·교사 이름은 없다.
// - 저장·지우기 때 공지 번호를 올려(bumpNoticeRev_) 칠판이 몇 초 안에 boardInfo를 다시 받는다.
// - 마지막 날이 지나면 칠판·교사용 웹 목록에서 빠지고, 정리 작업이 키를 지운다.
// - 검사·모양은 core/exam-timetable.js(examTimetable_)가 하고, 여기서는 읽고 쓰기만 한다. 도우미 이름은 밑줄(_)로 끝난다(화면에서 부를 수 없다).

const EXAM_MAX_BYTES = 9000; // Script Properties 값 하나의 크기 제한(9KB) 안

// 모든 학년의 시험 시간표: [{ grade, exam }] (깨진 값은 건너뛴다)
function readExams_() {
  const props = PropertiesService.getScriptProperties();
  const out = [];
  for (const key of props.getKeys()) {
    const grade = examTimetable_.parseExamKey(key);
    if (grade === null) continue;
    const exam = examTimetable_.parseStoredExam(props.getProperty(key));
    if (exam !== null) out.push({ grade, exam });
  }
  return out;
}

// listNotices·saveNotices 응답에 펼쳐 넣는 칸: { exams } (지나지 않은 것, 학년 순). 읽지 못하면 {} (교사용 웹은 시험 시간표 칸에 오류를 보인다)
function examsField_(nowMs) {
  try {
    return { exams: examTimetable_.listForTeacher(readExams_(), neis_.ymdKst(nowMs)) };
  } catch (e) {
    return {};
  }
}

// saveNotices의 exam·unexam. 잠금 안에서 부른다. 응답: { ok: true } 또는 { ok: false, error }
// exam: value = validateExamRequest의 value (같은 학년에 있던 것은 바뀐다)
// unexam: value = { grade } (없거나 이미 지났으면 not_found)
function saveExam_(req, value, nowMs) {
  const props = PropertiesService.getScriptProperties();
  const key = examTimetable_.examKey(value.grade);
  if (req.action === 'exam') {
    const text = examTimetable_.serializeExam(examTimetable_.makeStoredExam(value, nowMs));
    if (notice_.utf8Bytes(text) > EXAM_MAX_BYTES) return { ok: false, error: 'too_big' };
    props.setProperty(key, text);
    bumpNoticeRev_(nowMs);
    return { ok: true };
  }
  const raw = props.getProperty(key);
  if (raw === null || raw === undefined) return { ok: false, error: 'not_found' };
  const old = examTimetable_.parseStoredExam(raw);
  props.deleteProperty(key);
  for (const k of props.getKeys()) { // 그 학년 응시 현황도 함께 지운다
    const a = examAttendance_.parseAttendanceKey(k);
    if (a !== null && a.grade === value.grade) props.deleteProperty(k);
  }
  if (old === null || !examTimetable_.isActiveExam(old, neis_.ymdKst(nowMs))) return { ok: false, error: 'not_found' }; // 깨졌거나 지난 것은 지우기만 한다
  bumpNoticeRev_(nowMs);
  return { ok: true };
}

// boardInfo 응답에 펼쳐 넣는 칸: { exam } (그 학년 것, 지나지 않았을 때만. 학교 전체 안내가 있으면 exam.common) 또는 {}. 어떤 실패도 던지지 않는다. 키 두 개를 읽기만 한다.
function examField_(grade) {
  try {
    const g = examTimetable_.examTarget({ grade });
    if (!g.ok) return {};
    const exam = examTimetable_.parseStoredExam(PropertiesService.getScriptProperties().getProperty(examTimetable_.examKey(g.grade)));
    if (exam === null) return {};
    let note = null;
    try { note = readExamNote_(); } catch (e) { note = null; } // 학교 전체 안내를 못 읽어도 시간표는 준다
    const field = examTimetable_.boardExam(exam, neis_.ymdKst(Date.parse(nowIso_())), note);
    return field === null ? {} : { exam: field };
  } catch (e) {
    return {};
  }
}

// 정리 작업이 부른다: 지났거나 깨진 시험 시간표 키를 지운다. 번호는 올리지 않는다(칠판은 날짜가 지나면 스스로 뺀다). 어떤 실패도 던지지 않는다.
// 응답: { ok: true, removed } 또는 { ok: false, error: busy | server_error }
function purgeExams_() {
  try {
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const props = PropertiesService.getScriptProperties();
      const today = neis_.ymdKst(Date.parse(nowIso_()));
      let removed = 0;
      for (const key of props.getKeys()) {
        if (examTimetable_.parseExamKey(key) === null) continue;
        const exam = examTimetable_.parseStoredExam(props.getProperty(key));
        if (exam === null || !examTimetable_.isActiveExam(exam, today)) {
          props.deleteProperty(key);
          removed++;
        }
      }
      removed += purgeAttendanceIn_(props, today); // 응시 현황(결시생 이름이 든 값)도 그날이 지나면 지운다
      return { ok: true, removed };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('purgeExams 실패');
    return { ok: false, error: 'server_error' };
  }
}

// ---------- 학교 전체 시험 안내 (2027-01-01 사용자 결정, docs/design-board-pages.md 7-2) ----------
// 지킬 것·아래 안내를 학교 전체로 하나(EXAM_ALL). 학년별 것은 EXAM_<학년> 안에 그대로. 칠판은 학교 전체 것 + 자기 학년 것만 받는다.

function readExamNote_() {
  return examTimetable_.parseStoredNote(PropertiesService.getScriptProperties().getProperty(examTimetable_.NOTE_KEY));
}

// listNotices·saveNotices 응답에 펼쳐 넣는 칸: { examNote: { rules, footer } | null }. 읽지 못하면 {}
function examNoteField_() {
  try {
    const note = readExamNote_();
    return { examNote: note === null ? null : { rules: note.rules, footer: note.footer } };
  } catch (e) {
    return {};
  }
}

// saveNotices의 examNote·unexamNote. 잠금 안에서 부른다. value: validateExamNote의 value(examNote일 때)
function saveExamNote_(req, value, nowMs) {
  const props = PropertiesService.getScriptProperties();
  if (req.action === 'examNote') {
    props.setProperty(examTimetable_.NOTE_KEY, JSON.stringify(examTimetable_.makeStoredNote(value, nowMs)));
  } else {
    const raw = props.getProperty(examTimetable_.NOTE_KEY);
    if (raw === null || raw === undefined) return { ok: false, error: 'not_found' };
    props.deleteProperty(examTimetable_.NOTE_KEY);
  }
  bumpNoticeRev_(nowMs);
  return { ok: true };
}

// ---------- 시험 응시 현황 (2026-12-31 현장 요구, 2027-01-01 칠판에서 넣기로 바꿈. docs/design-board-pages.md 7-2) ----------
// 담임 선생님이 시험 날 아침 그 반 칠판 화면에서 넣는다. 칠판은 boardInfo(토큰, 학년, 반, { examRoster: true })로 이 반 명단을 받고
// boardInfo(토큰, 학년, 반, { examAttend })로 저장한다. 공개 함수는 늘지 않는다.
// - 토큰은 학교 공통이다(docs/spec-board-pairing.md). 한 요청은 그 요청의 학년·반 하나만 읽고 쓴다(다른 반 명단·응시 현황은 섞이지 않는다).
// - 오늘이 그 학년 시험 날일 때만 명단을 주고 저장한다. 날짜는 서버의 오늘로 정한다(화면이 보낸 날짜는 쓰지 않는다).
// - Script Properties XATT_<학년>_<반>_<날짜> 하나(JSON). 결시생 이름은 학생 탭에서 서버가 붙인다. 감독 선생님 이름 칸은 없다.
const ATT_MAX_BYTES = 9000;

// 학년·반이 맞고 오늘이 그 학년 시험 날인가. 성공: { ok, grade, klass, today, exam(저장 글자) } 실패: { ok: false, error }
function attendTarget_(grade, klass) {
  const g = typeof grade === 'number' ? grade : Number(grade);
  const c = typeof klass === 'number' ? klass : Number(klass);
  if (!Number.isInteger(g) || g < 1 || g > examTimetable_.MAX_GRADE || !Number.isInteger(c) || c < 1 || c > examAttendance_.MAX_CLASS) return { ok: false, error: 'bad_target' };
  const today = neis_.ymdKst(Date.parse(nowIso_()));
  const raw = PropertiesService.getScriptProperties().getProperty(examTimetable_.examKey(g));
  const exam = examTimetable_.parseStoredExam(raw);
  if (exam === null || !exam.days.some((d) => d.ymd === today)) return { ok: false, error: 'att_no_exam' };
  return { ok: true, grade: g, klass: c, today, exam: raw };
}

// boardInfo의 examRoster: 이 반 명단(번호·이름)과 오늘 넣어 둔 값. 토큰 검사는 boardInfo가 먼저 한다.
// 응답: { ok, examRoster: { grade, class, ymd, students: [{ number, name }] }, examAttendance? } 또는 { ok: false, error: bad_target | att_no_exam | not_ready | no_roster }
function boardExamRoster_(grade, klass) {
  const t = attendTarget_(grade, klass);
  if (!t.ok) return t;
  const rows = studentRows_();
  if (rows === null) return { ok: false, error: 'not_ready' };
  const students = classList_.buildStudentList(rows, t.grade, t.klass);
  if (students === null || students.length === 0) return { ok: false, error: 'no_roster' };
  return {
    ok: true,
    examRoster: { grade: t.grade, class: t.klass, ymd: t.today, students: students.map((s) => ({ number: s.number, name: s.name })) },
    ...examAttendanceField_(t.grade, t.klass),
  };
}

// boardInfo의 examAttend: 이 반 오늘 응시 현황 저장. req: { enrolled, missing, absent: [{ number, reason }] }
// 응답: { ok, examAttendSaved: true, examAttendance } 또는 { ok: false, error: bad_target | att_no_exam | bad_enrolled | bad_missing | bad_absent | att_reason_too_long | bad_student | not_ready | no_roster | too_big | busy }
function boardExamAttend_(grade, klass, req) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    const t = attendTarget_(grade, klass);
    if (!t.ok) return t;
    const nowMs = Date.parse(nowIso_());
    const checked = examAttendance_.validateAttendRequest(examAttendance_.boardAttendRequest(req, t.grade, t.klass, t.today), t.exam, t.today);
    if (!checked.ok) return checked;
    const v = checked.value;
    const rows = studentRows_();
    if (rows === null) return { ok: false, error: 'not_ready' };
    const students = classList_.buildStudentList(rows, v.grade, v['class']);
    if (students === null) return { ok: false, error: 'no_roster' };
    const named = examAttendance_.attachNames(v.absent, students);
    if (!named.ok) return named;
    const stored = examAttendance_.makeStoredAttendance(v, named.absent, nowMs);
    const text = JSON.stringify(stored);
    if (notice_.utf8Bytes(text) > ATT_MAX_BYTES) return { ok: false, error: 'too_big' };
    PropertiesService.getScriptProperties().setProperty(examAttendance_.attendanceKey(v.grade, v['class'], v.ymd), text);
    bumpNoticeRev_(nowMs); // 같은 반 칠판이 둘이면(앱·웹) 다른 쪽도 몇 초 안에 받는다
    return { ok: true, examAttendSaved: true, examAttendance: examAttendance_.boardAttendance(stored, t.today) };
  } finally {
    lock.releaseLock();
  }
}

// boardInfo 응답에 펼쳐 넣는 칸: { examAttendance } (그 반 오늘 것만) 또는 {}. 키 하나를 읽기만 한다. 던지지 않는다.
function examAttendanceField_(grade, klass) {
  try {
    const g = Number(grade);
    const c = Number(klass);
    if (!Number.isInteger(g) || !Number.isInteger(c)) return {};
    const today = neis_.ymdKst(Date.parse(nowIso_()));
    const att = examAttendance_.parseStoredAttendance(PropertiesService.getScriptProperties().getProperty(examAttendance_.attendanceKey(g, c, today)));
    const field = examAttendance_.boardAttendance(att, today);
    return field === null || field.grade !== g || field['class'] !== c ? {} : { examAttendance: field };
  } catch (e) {
    return {};
  }
}

// 정리 작업(purgeExams_ 안, 잠금 안): 지난 날·깨진 값·시험 시간표가 없어진 학년의 응시 현황을 지운다. 지운 수
function purgeAttendanceIn_(props, today) {
  const exams = {};
  for (const key of props.getKeys()) {
    const g = examTimetable_.parseExamKey(key);
    if (g !== null) exams[g] = examTimetable_.parseStoredExam(props.getProperty(key));
  }
  let removed = 0;
  for (const key of props.getKeys()) {
    if (examAttendance_.parseAttendanceKey(key) === null) continue;
    if (examAttendance_.shouldPurgeAttendance(key, props.getProperty(key), exams, today)) {
      props.deleteProperty(key);
      removed++;
    }
  }
  return removed;
}
