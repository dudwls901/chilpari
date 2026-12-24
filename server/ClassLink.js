// U1 서버: 수업 링크 (2026-12-24 결정, docs/design-class-link.md). 새 공개 함수는 없다: 공지 함수(listNotices·saveNotices)와 boardInfo가 함께 쓴다.
// - 저장: Script Properties에 학급마다 키 하나(CLASS_LINK_<학년>_<반>, JSON). 시트 탭은 늘리지 않는다. 학생 정보·교사 이름은 없다.
// - 링크를 바깥으로 보내거나 열어 보지 않는다(단축 주소·QR 그림 서비스 없음, QR은 칠판 화면이 기기 안에서 그린다).
// - 끝 시각은 저장할 때 서버 시계와 종 시간(server/Bell.js)으로 정한다(core/class-link.js linkWindow). 보드에는 남은 초를 준다.
// - 저장·지우기 때 공지 번호를 올려(bumpNoticeRev_) 칠판이 몇 초 안에 boardInfo를 다시 받는다. 끝 시각에 사라지는 것은 칠판이 스스로 센다.
// - 검사·정리·모양은 core/class-link.js(classLink_)가 하고, 여기서는 읽고 쓰기만 한다. 도우미 이름은 밑줄(_)로 끝난다(화면에서 부를 수 없다).

// 종 시간 저장값을 linkWindow가 받는 모양으로 (없거나 깨졌으면 null)
function classLinkBells_() {
  try {
    return bell_.boardBells(PropertiesService.getScriptProperties().getProperty(BELL_KEY));
  } catch (e) {
    return null;
  }
}

// 모든 학급의 링크: [{ grade, class, link }] (깨진 값은 건너뛴다). 다른 키는 읽지 않는다.
function readClassLinks_() {
  const props = PropertiesService.getScriptProperties();
  const out = [];
  for (const key of props.getKeys()) {
    const target = classLink_.parseLinkKey(key);
    if (target === null) continue;
    const link = classLink_.parseStoredLink(props.getProperty(key));
    if (link !== null) out.push({ grade: target.grade, class: target.class, link });
  }
  return out;
}

// listNotices·saveNotices 응답에 펼쳐 넣는 칸: { links } (끝나지 않은 것, 학년·반 순). 읽지 못하면 {} (교사용 웹은 수업 링크 칸에 오류를 보인다)
function classLinksField_(nowMs) {
  try {
    return { links: classLink_.listForTeacher(readClassLinks_(), nowMs) };
  } catch (e) {
    return {};
  }
}

// saveNotices의 link·unlink. 잠금 안에서 부른다. 응답: { ok: true } 또는 { ok: false, error }
// link: req = { action: 'link', grade, class, url, title? }  (같은 학급에 있던 링크는 바뀐다)
// unlink: req = { action: 'unlink', grade, class }  (없거나 이미 끝났으면 not_found)
function saveClassLink_(req, value, nowMs) {
  const props = PropertiesService.getScriptProperties();
  if (req.action === 'link') {
    const window = classLink_.linkWindow(classLinkBells_(), nowMs);
    const link = classLink_.makeStoredLink(value, classLink_.makeLinkId(Utilities.getUuid()), nowMs, window);
    props.setProperty(classLink_.linkKey(value.grade, value.class), classLink_.serializeLink(link));
    bumpNoticeRev_(nowMs);
    return { ok: true };
  }
  const key = classLink_.linkKey(value.grade, value.class);
  const raw = props.getProperty(key);
  if (raw === null || raw === undefined) return { ok: false, error: 'not_found' };
  const old = classLink_.parseStoredLink(raw);
  props.deleteProperty(key);
  if (old === null || !classLink_.isActiveLink(old, nowMs)) return { ok: false, error: 'not_found' }; // 깨졌거나 끝난 것은 지우기만 한다
  bumpNoticeRev_(nowMs);
  return { ok: true };
}

// boardInfo 응답에 펼쳐 넣는 칸: { classLink } (그 학급 것, 끝나지 않았을 때만) 또는 {}. 어떤 실패도 던지지 않는다.
// 잠금은 쓰지 않는다: 키 하나를 읽기만 한다.
function classLinkField_(grade, klass) {
  try {
    const target = notice_.resolveTarget(grade, klass);
    if (!target.ok || target.grade === null) return {};
    const link = classLink_.parseStoredLink(PropertiesService.getScriptProperties().getProperty(classLink_.linkKey(target.grade, target.class)));
    const field = classLink_.boardLink(link, Date.parse(nowIso_()));
    return field === null ? {} : { classLink: field };
  } catch (e) {
    return {};
  }
}

// 정리 작업이 부른다: 끝났거나 깨진 링크 키를 지운다. 번호는 올리지 않는다(칠판은 이미 스스로 닫았다). 어떤 실패도 던지지 않는다.
// 응답: { ok: true, removed } 또는 { ok: false, error: busy | server_error }
function purgeClassLinks_() {
  try {
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const props = PropertiesService.getScriptProperties();
      const now = Date.parse(nowIso_());
      let removed = 0;
      for (const key of props.getKeys()) {
        if (classLink_.parseLinkKey(key) === null) continue;
        const link = classLink_.parseStoredLink(props.getProperty(key));
        if (link === null || !classLink_.isActiveLink(link, now)) {
          props.deleteProperty(key);
          removed++;
        }
      }
      return { ok: true, removed };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('purgeClassLinks 실패');
    return { ok: false, error: 'server_error' };
  }
}
