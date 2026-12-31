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
      return { ok: true, removed };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('purgeExams 실패');
    return { ok: false, error: 'server_error' };
  }
}
