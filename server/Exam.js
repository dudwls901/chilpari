// U1 서버: 시험 시간표 (2026-12-31 결정, docs/design-board-pages.md 2장). 새 공개 함수는 없다: 공지 함수(listNotices·saveNotices)와 boardInfo가 함께 쓴다.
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

// boardInfo 응답에 펼쳐 넣는 칸: { exam } (그 학년 것, 지나지 않았을 때만) 또는 {}. 어떤 실패도 던지지 않는다. 키 하나를 읽기만 한다.
function examField_(grade) {
  try {
    const g = examTimetable_.examTarget({ grade });
    if (!g.ok) return {};
    const exam = examTimetable_.parseStoredExam(PropertiesService.getScriptProperties().getProperty(examTimetable_.examKey(g.grade)));
    const field = examTimetable_.boardExam(exam, neis_.ymdKst(Date.parse(nowIso_())));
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

// ---------- 시험 응시 현황 (2026-12-31 현장 요구, docs/design-board-pages.md 7장 시험 화면 2판) ----------
// 담임 선생님이 시험 날 아침 교사용 웹에서 넣는다. Script Properties XATT_<학년>_<반>_<날짜> 하나(JSON). 결시생 이름은 학생 탭에서 서버가 붙인다.
// 칠판은 boardInfo의 examAttendance로 자기 반 오늘 것만 받는다. 감독 선생님 이름 칸은 없다.
const ATT_MAX_BYTES = 9000;

// 모든 응시 현황: [값] (깨진 값은 건너뛴다)
function readAttendance_() {
  const props = PropertiesService.getScriptProperties();
  const out = [];
  for (const key of props.getKeys()) {
    if (examAttendance_.parseAttendanceKey(key) === null) continue;
    const att = examAttendance_.parseStoredAttendance(props.getProperty(key));
    if (att !== null) out.push(att);
  }
  return out;
}

// listNotices·saveNotices 응답에 펼쳐 넣는 칸: { attendance } (오늘과 뒤 날짜). 읽지 못하면 {}
function attendanceField_(nowMs) {
  try {
    return { attendance: examAttendance_.listAttendanceForTeacher(readAttendance_(), neis_.ymdKst(nowMs)) };
  } catch (e) {
    return {};
  }
}

// saveNotices의 attend·unattend. 잠금 안에서 부른다. 응답: { ok: true } 또는 { ok: false, error }
// attend: { grade, class, ymd, enrolled, missing, absent: [{ number, reason }] } (같은 반·날짜에 있던 것은 바뀐다)
// unattend: { grade, class, ymd }
function saveAttendance_(req, nowMs) {
  const props = PropertiesService.getScriptProperties();
  const today = neis_.ymdKst(nowMs);
  if (req.action === 'unattend') {
    const g = examTimetable_.examTarget(req);
    const ymd = examTimetable_.normalizeYmd(req.ymd);
    const klass = typeof req['class'] === 'number' ? req['class'] : Number(req['class']);
    if (!g.ok || ymd === null || !Number.isInteger(klass) || klass < 1 || klass > examAttendance_.MAX_CLASS) return { ok: false, error: 'bad_target' };
    const key = examAttendance_.attendanceKey(g.grade, klass, ymd);
    if (props.getProperty(key) === null || props.getProperty(key) === undefined) return { ok: false, error: 'not_found' };
    props.deleteProperty(key);
    bumpNoticeRev_(nowMs);
    return { ok: true };
  }
  const grade = examTimetable_.examTarget(req);
  const exam = grade.ok ? props.getProperty(examTimetable_.examKey(grade.grade)) : null;
  const checked = examAttendance_.validateAttendRequest(req, exam, today);
  if (!checked.ok) return checked;
  const v = checked.value;
  let absent = [];
  if (v.absent.length > 0) {
    const rows = studentRows_();
    if (rows === null) return { ok: false, error: 'not_ready' };
    const students = classList_.buildStudentList(rows, v.grade, v['class']);
    const named = examAttendance_.attachNames(v.absent, students || []);
    if (!named.ok) return named;
    absent = named.absent;
  }
  const text = JSON.stringify(examAttendance_.makeStoredAttendance(v, absent, nowMs));
  if (notice_.utf8Bytes(text) > ATT_MAX_BYTES) return { ok: false, error: 'too_big' };
  props.setProperty(examAttendance_.attendanceKey(v.grade, v['class'], v.ymd), text);
  bumpNoticeRev_(nowMs);
  return { ok: true };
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
