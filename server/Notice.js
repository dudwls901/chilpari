// U1 서버: 대기 화면 공지 (이슈 #139). 교사용 웹이 부르는 공개 함수 listNotices, saveNotices.
// 공지는 학교 서버의 Script Properties 한 키(NOTICES, JSON)에만 둔다. 시트 탭은 늘리지 않는다. 운영자 쪽으로 나가지 않는다.
// 검증·정리·만료·선택은 core/notice.js(notice_)가 하고, 여기서는 읽고 쓰고 잠그기만 한다.
//
// 규칙 (sendCall과 같다)
// - 응답은 { ok: true, ... } 또는 { ok: false, error: '<코드>' }. 예외 문구는 화면에 내보내지 않는다.
// - 읽고 바꾸고 쓰는 일을 모두 스크립트 잠금 안에서 한다 (동시에 쓰는 두 교사가 서로의 공지를 덮어쓰지 않게).
// - 보드가 받는 것은 공지 글자뿐이다 (noticesField_). 이 일이 실패해도 급식·일정·호출에는 영향이 없다 (빈 값을 준다).
// - 가입·로그인은 없다. 교사 누구나 쓴다 (사용자 결정 2026-12-16). 입력칸 아래 한 줄 힌트만 있고 막지 않는다.
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

const NOTICES_KEY = 'NOTICES';

function readNotices_() {
  return notice_.parseStored(PropertiesService.getScriptProperties().getProperty(NOTICES_KEY));
}

function listNotices() {
  try {
    return { ok: true, notices: notice_.listForTeacher(readNotices_(), Date.parse(nowIso_())) };
  } catch (e) {
    console.error('listNotices 실패');
    return { ok: false, error: 'server_error' };
  }
}

// req: { action: 'add', text, grade?, class?, until? } 또는 { action: 'remove', id }
// 응답: { ok: true, notices } (바뀐 뒤의 목록) 또는 { ok: false, error: bad_action | bad_text | too_long | bad_target | bad_until | full | too_big | bad_id | not_found | busy | server_error }
function saveNotices(req) {
  try {
    const r = req && typeof req === 'object' ? req : {};
    if (r.action !== 'add' && r.action !== 'remove') return { ok: false, error: 'bad_action' };
    const now = Date.parse(nowIso_());
    let value = null;
    if (r.action === 'add') {
      const checked = notice_.validateNewNotice(r, now);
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
      const list = readNotices_();
      const changed = r.action === 'add' ? notice_.addNotice(list, value, notice_.makeNoticeId(Utilities.getUuid()), now) : notice_.removeNotice(list, r.id, now);
      if (!changed.ok) return { ok: false, error: changed.error };
      const text = notice_.serialize(changed.list);
      if (text === null) return { ok: false, error: 'too_big' };
      PropertiesService.getScriptProperties().setProperty(NOTICES_KEY, text);
      return { ok: true, notices: notice_.listForTeacher(changed.list, now) };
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
      return { ok: true, removed: list.length - active.length };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('purgeNotices 실패');
    return { ok: false, error: 'server_error' };
  }
}
