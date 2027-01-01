// U1 서버: 대기 화면 공지 (이슈 #139). 교사용 웹이 부르는 공개 함수 listNotices, saveNotices.
// 같은 두 함수가 수업 링크(2026-12-24 결정, server/ClassLink.js)와 시험 시간표(2026-12-31 결정, server/Exam.js)도 맡는다: "교실 화면 게시물". 공개 함수 수는 그대로다.
// 공지는 학교 서버의 Script Properties 한 키(NOTICES, JSON)에만 둔다. 시트 탭은 늘리지 않는다. 운영자 쪽으로 나가지 않는다.
// 검증·정리·만료·선택은 core/notice.js(notice_)가 하고, 여기서는 읽고 쓰고 잠그기만 한다.
//
// 규칙 (sendCall과 같다)
// - 응답은 { ok: true, ..., apiVersion } 또는 { ok: false, error: '<코드>' }. 예외 문구는 화면에 내보내지 않는다.
// - 읽고 바꾸고 쓰는 일을 모두 스크립트 잠금 안에서 한다 (동시에 쓰는 두 교사가 서로의 공지를 덮어쓰지 않게).
// - 보드가 받는 것은 공지 글자뿐이다 (noticesField_). 이 일이 실패해도 급식·일정·호출에는 영향이 없다 (빈 값을 준다).
// - 가입·로그인은 없다. 교사 누구나 쓴다 (사용자 결정 2026-12-16). 입력칸 아래 한 줄 힌트만 있고 막지 않는다.
// - 첫 인자는 교사용 링크 열쇠다. 맨 먼저 검사하고 틀리면 bad_key (server/TeacherKey.js, 2026-12-21 결정).
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

const NOTICES_KEY = 'NOTICES';

// 공지 번호 (이슈 #139): 공지가 저장·삭제·정리될 때마다 바뀌는 짧은 글자. 보드가 폴링 응답에서 번호가 달라진 것을 보고 공지를 새로 받는다.
// 번호는 Script Properties(영속)와 캐시(폴링이 읽는 곳) 양쪽에 둔다. 공지 글자는 번호에도 폴링 응답에도 없다.
// 캐시는 오래 믿지 않는다: 쓰기에 실패했거나 오래된 값이 남아도 몇 분 안에 Properties 값으로 돌아온다.
const NOTICE_REV_KEY = 'NOTICE_REV';
const NOTICE_REV_NONE = '-'; // 번호가 한 번도 없었다는 표시 (캐시에만 둔다. 응답에는 싣지 않는다)
const NOTICE_REV_TTL_SEC = 300;
const NOTICE_REV_FILL_TTL_SEC = 60; // 폴링이 Properties에서 채울 때는 더 짧게 (저장과 겹쳐 낡은 값을 채워도 곧 바로잡힌다)

function readNotices_() {
  return notice_.parseStored(PropertiesService.getScriptProperties().getProperty(NOTICES_KEY));
}

function listNotices(key) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const now = Date.parse(nowIso_());
    return { ok: true, notices: notice_.listForTeacher(readNotices_(), now), ...classLinksField_(now), ...examsField_(now), ...examNoteField_(), ...apiVersionField_() };
  } catch (e) {
    console.error('listNotices 실패');
    return { ok: false, error: 'server_error' };
  }
}

// req: { action: 'add', text, grade?, class?, until? } 또는 { action: 'remove', id }
//      수업 링크(2026-12-24 결정, server/ClassLink.js): { action: 'link', grade, class, url, title? } 또는 { action: 'unlink', grade, class }
//      시험 시간표(2026-12-31 결정, server/Exam.js): { action: 'exam', grade, title?, rules?, footer?, days: [{ ymd, items: [{ period, subject, start, end }] }] } 또는 { action: 'unexam', grade }
//      학교 전체 시험 안내(2027-01-01 결정, server/Exam.js): { action: 'examNote', rules?, footer? } 또는 { action: 'unexamNote' }
//      (시험 응시 현황은 2027-01-01부터 칠판에서 넣는다: boardInfo의 넷째 인자, server/Exam.js)
// 응답: { ok: true, notices, links, exams, examNote, apiVersion } (바뀐 뒤의 목록) 또는 { ok: false, error: bad_key | bad_action | bad_text | too_long | bad_target | bad_until | full | too_big | bad_id | not_found | bad_link | bad_scheme
//   | bad_exam_day | bad_exam_item | bad_exam_time | exam_too_long | exam_past | exam_too_far | bad_exam_rules | exam_rule_too_long
//   | note_empty | busy | server_error }
function saveNotices(key, req) {
  try {
    const auth = checkTeacherKey_(key);
    if (!auth.ok) return auth;
    const r = req && typeof req === 'object' ? req : {};
    if (['add', 'remove', 'link', 'unlink', 'exam', 'unexam', 'examNote', 'unexamNote'].indexOf(r.action) < 0) return { ok: false, error: 'bad_action' };
    const now = Date.parse(nowIso_());
    const isLink = r.action === 'link' || r.action === 'unlink';
    const isExam = r.action === 'exam' || r.action === 'unexam';
    const isNote = r.action === 'examNote' || r.action === 'unexamNote';
    let value = null;
    if (r.action === 'add') {
      const checked = notice_.validateNewNotice(r, now);
      if (!checked.ok) return { ok: false, error: checked.error };
      value = checked.value;
    } else if (isLink) {
      const checked = r.action === 'link' ? classLink_.validateLinkRequest(r) : classLink_.linkTarget(r);
      if (!checked.ok) return { ok: false, error: checked.error };
      value = r.action === 'link' ? checked.value : checked;
    } else if (isExam) {
      const checked = r.action === 'exam' ? examTimetable_.validateExamRequest(r, neis_.ymdKst(now)) : examTimetable_.examTarget(r);
      if (!checked.ok) return { ok: false, error: checked.error };
      value = r.action === 'exam' ? checked.value : checked;
    } else if (r.action === 'examNote') {
      const checked = examTimetable_.validateExamNote(r);
      if (!checked.ok) return { ok: false, error: checked.error };
      value = checked.value;
    }
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      if (isLink || isExam || isNote) {
        const done = isLink ? saveClassLink_(r, value, now) : isExam ? saveExam_(r, value, now) : saveExamNote_(r, value, now);
        if (!done.ok) return done;
        return { ok: true, notices: notice_.listForTeacher(readNotices_(), now), ...classLinksField_(now), ...examsField_(now), ...examNoteField_(), ...apiVersionField_() };
      }
      const list = readNotices_();
      const changed = r.action === 'add' ? notice_.addNotice(list, value, notice_.makeNoticeId(Utilities.getUuid()), now) : notice_.removeNotice(list, r.id, now);
      if (!changed.ok) return { ok: false, error: changed.error };
      const text = notice_.serialize(changed.list);
      if (text === null) return { ok: false, error: 'too_big' };
      PropertiesService.getScriptProperties().setProperty(NOTICES_KEY, text);
      bumpNoticeRev_(now);
      return { ok: true, notices: notice_.listForTeacher(changed.list, now), ...classLinksField_(now), ...examsField_(now), ...examNoteField_(), ...apiVersionField_() };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('saveNotices 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 보드가 받는 공지 글자 (해당 학급 + 학교 공통, 만료 제외, 최대 3개). boardInfo 응답에 펼쳐 넣는다.
// 없거나 읽지 못하면 {} (보드는 공지 구획을 숨긴다). 잠금은 쓰지 않는다: 읽기만 한다.
function noticesField_(grade, klass) {
  try {
    const notices = notice_.selectForBoard(readNotices_(), Date.parse(nowIso_()), grade, klass);
    return notices.length > 0 ? { notices } : {};
  } catch (e) {
    return {};
  }
}

// 정리 작업이 부른다: 만료된 공지를 지운다. 바꿀 것이 없으면 쓰지 않는다. 어떤 실패도 던지지 않는다.
// 응답: { ok: true, removed } 또는 { ok: false, error: busy | server_error }
function purgeNotices_() {
  try {
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const props = PropertiesService.getScriptProperties();
      const raw = props.getProperty(NOTICES_KEY);
      if (raw === null || raw === undefined) return { ok: true, removed: 0 };
      const list = notice_.parseStored(raw);
      const active = notice_.activeNotices(list, Date.parse(nowIso_()));
      const text = notice_.serialize(active);
      if (text === null || text === raw) return { ok: true, removed: list.length - active.length };
      props.setProperty(NOTICES_KEY, text);
      bumpNoticeRev_(Date.parse(nowIso_()));
      return { ok: true, removed: list.length - active.length };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('purgeNotices 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 공지 번호를 새로 만든다. 공지를 바꾼 잠금 안에서 부른다. 실패해도 던지지 않는다 (공지 저장은 이미 끝났다).
function bumpNoticeRev_(nowMs) {
  try {
    const props = PropertiesService.getScriptProperties();
    const next = notice_.nextNoticeRev(props.getProperty(NOTICE_REV_KEY), nowMs);
    props.setProperty(NOTICE_REV_KEY, next);
    try {
      CacheService.getScriptCache().put(NOTICE_REV_KEY, next, NOTICE_REV_TTL_SEC);
    } catch (e) {
      // 캐시에 못 써도 Properties에는 있다. 캐시의 낡은 값은 곧 만료되어 Properties 값으로 채워진다.
    }
  } catch (e) {
    console.error('공지 번호 갱신 실패');
  }
}

// boardPoll 응답에 펼쳐 넣을 공지 번호: { noticeRev } 또는 {} (한 번도 없었거나, 읽지 못했거나, 값이 이상할 때).
// 캐시에서 읽는다 (호출 경로에 시트·잠금을 더하지 않는다). 캐시에 없을 때만 Properties를 한 번 읽어 캐시에 채운다.
// 어떤 실패도 던지지 않는다: 호출 응답에 영향이 없어야 한다.
function noticeRevField_(cache) {
  try {
    let rev = cache.get(NOTICE_REV_KEY);
    if (rev === null || rev === undefined) {
      const stored = PropertiesService.getScriptProperties().getProperty(NOTICE_REV_KEY);
      rev = notice_.validNoticeRev(stored) ? stored : NOTICE_REV_NONE;
      try {
        cache.put(NOTICE_REV_KEY, rev, NOTICE_REV_FILL_TTL_SEC);
      } catch (e) {
        // 채우지 못해도 이번 응답에는 쓴다
      }
    }
    return notice_.validNoticeRev(rev) ? { noticeRev: rev } : {};
  } catch (e) {
    return {};
  }
}
