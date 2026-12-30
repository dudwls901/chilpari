// U1 데이터 이전 ② 다른 계정으로 옮기기 / 쓰던 칠팔이 가져오기 (docs/design-handover.md 4장, 5-2, 10장 4단계).
// 주인을 넘길 수 없는 계정 사이(다른 기관, 개인 gmail ↔ 기관 계정)에서 쓴다.
//   옛 서버: `데이터 이전` 창의 [이전 코드 만들기](handoverRun moveCode) → 코드 `<옛 주소>#mv=<비밀>`(30분, 한 번만).
//   새 서버: `처음 설정` → `쓰던 칠팔이 가져오기` → [이전 코드] 붙여 넣기 → 미리보기(movePeek) → [가져오기](moveTake).
//            새 서버가 옛 서버의 doPost `handover`를 peek → take → done 순서로 부른다. done은 옛 서버가 새 주소의 ?page=listcheck로
//            "가져간 쪽이 지금 이 요청을 보냈나"를 확인한 뒤에만 옮김 상태(MOVED_TO)를 둔다.
//   옛 서버의 옮김 상태: 교사 함수·승인은 moved 오류(+ 새 주소, 열쇠가 맞을 때만), 칠판 폴링은 { ok, calls: [], moved }(토큰이 맞을 때만),
//            연결 요청(pairStart)은 moved, 시트 메뉴 `학교 등록`은 막는다. 시트를 열면 알림.
//   칠판 앱: 새 서버에 doPost `boardKnow`로 같은 토큰을 가졌는지 토큰을 보내지 않고 확인한 뒤에만 새 주소로 옮긴다.
//
// 규칙 (절대 규칙 2)
// - 데이터는 옛 서버 웹앱 → 새 서버(UrlFetchApp) 사이로만 간다. 개발자 쪽 서버·공개 학교 목록을 거치지 않는다. 목록에는 지금처럼 새 주소만 간다(reregister).
// - 옛 서버는 이전 코드의 비밀을 저장하지 않는다(HANDOVER_CODE에는 해시만). 새 서버도 코드를 저장하지 않는다(창이 들고 있다가 버린다).
// - 요청 본문·묶음·코드·예외 문구는 로그에 남기지 않는다.
// - 화면용 공개 함수는 13개 그대로다. doPost action만 handover, boardKnow 둘이 늘어 7개다(설계 8장).

const HANDOVER_CODE_PROP = 'HANDOVER_CODE'; // 옛 서버: 이전 코드 기록(core/handover-move.js codeStep)
const HANDOVER_FAILS_CACHE = 'HANDOVER_FAILS'; // 틀린 코드 시각 목록(10분)
const BOARD_KNOW_CACHE = 'BOARD_KNOW'; // boardKnow 시각 목록(10분 60번)

// ---- 옮김 상태 ----

// 옮김 상태면 { to, at }, 아니면 null. 읽지 못하면 null(옮기지 않은 것으로 본다)
function movedState_() {
  try {
    return handoverMove_.parseMoved(PropertiesService.getScriptProperties().getProperty(MOVED_TO_PROP));
  } catch (e) {
    return null;
  }
}

function movedTo_() {
  const m = movedState_();
  return m === null ? null : m.to;
}

// ---- onOpen(단순 트리거): 옮겨진 옛 시트 알림. 외부 요청 없음 ----
function movedNoticeOnOpen_() {
  try {
    if (movedState_() === null) return false;
    SpreadsheetApp.getActiveSpreadsheet().toast(handoverMove_.MOVED_SHEET_NOTICE.message, handoverMove_.MOVED_SHEET_NOTICE.title, 30);
    return true;
  } catch (e) {
    return false;
  }
}

// ---- 창(옛 서버 쪽) ----

// 창에 보일 ② 상태: 코드 상태(비밀·해시 없음), 옮김 상태
function handoverMoveState_() {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  const moved = movedState_();
  return {
    code: handoverMove_.codeView(handoverMove_.parseCodeRecord(props.getProperty(HANDOVER_CODE_PROP)), now),
    moved: moved === null ? null : { to: moved.to, at: moved.at, canCancel: handoverMove_.canCancelMove(moved, now) },
    keepDays: handoverMove_.MOVE_KEEP_DAYS,
  };
}

// [이전 코드 만들기]: 새 코드를 내면 이전 코드는 바로 무효. 코드는 이 창에만 한 번 보인다
function handoverMoveCode_() {
  if (movedState_() !== null) return { ok: false, error: 'moved' };
  const auto = webAppUrlAuto_();
  if (!auto.url) return { ok: false, error: 'webapp' };
  const secret = handoverMove_.makeMoveSecret(Utilities.getUuid(), Utilities.getUuid());
  const code = handoverMove_.buildMoveCode(auto.url, secret, directoryLink_.isWebAppUrl);
  if (code === null) return { ok: false, error: 'webapp' };
  const props = PropertiesService.getScriptProperties();
  props.setProperty(HANDOVER_CODE_PROP, handoverMove_.serializeCodeRecord(handoverMove_.newCodeRecord(sha256Hex_(secret), Date.now())));
  try {
    CacheService.getScriptCache().remove(HANDOVER_FAILS_CACHE);
  } catch (e) {
    // 세는 것은 덤이다
  }
  return { ok: true, code, move: handoverMoveState_() };
}

// [옮기기 취소] (7일 안): 옮김 상태만 지운다. 새 서버와 학교 목록은 그대로라 새 담당자와 맞춰야 한다(창 문구)
function handoverMoveCancel_() {
  const moved = movedState_();
  if (moved === null) return { ok: true, move: handoverMoveState_() };
  if (!handoverMove_.canCancelMove(moved, Date.now())) return { ok: false, error: 'too_late' };
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(MOVED_TO_PROP);
  props.deleteProperty(HANDOVER_CODE_PROP);
  return { ok: true, move: handoverMoveState_() };
}

// ---- doPost action 'handover' (옛 서버) ----
// 본문 { action: 'handover', step: 'peek'|'take'|'done', s: 비밀, to?: 새 서버 주소, n?: 확인값 }
// 응답
//   peek  { ok, school, students, classes, boards, version }  (이름·명단 없이 숫자만)
//   take  { ok, bundle }                                       (kind 'handover' 묶음, 한 번만)
//   done  { ok }                                               (새 주소의 listcheck를 확인한 뒤 옮김 상태)
//   오류  bad_request | bad_code | expired | used | bad_to | same_server | not_confirmed | busy | server_error
function handoverPost_(body) {
  const step = body.step;
  if (!handoverMove_.MOVE_STEPS.includes(step) || !handoverMove_.isMoveSecret(body.s)) return { ok: false, error: 'bad_request' };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const now = Date.now();
    const rec = handoverMove_.parseCodeRecord(props.getProperty(HANDOVER_CODE_PROP));
    const to = typeof body.to === 'string' ? body.to : undefined;
    if ((step === 'take' || step === 'done') && !directoryLink_.isWebAppUrl(to)) return { ok: false, error: 'bad_to' };
    const res = handoverMove_.codeStep(rec, { step, hash: sha256Hex_(body.s), to, nowMs: now });
    if (!res.ok) {
      if (res.fail) handoverCountFailure_(props, now);
      return { ok: false, error: res.error };
    }
    if (step === 'peek') {
      const built = handoverBuildMoveBundle_();
      if (!built.ok) return built;
      const s = handoverBundle_.summarizeBundle(built.bundle);
      return { ok: true, school: s.school, students: s.students, classes: s.classes, boards: s.boards, version: version_.SERVER_VERSION };
    }
    if (step === 'take') {
      if (to === props.getProperty(WEB_APP_URL_PROP)) return { ok: false, error: 'same_server' };
      const built = handoverBuildMoveBundle_();
      if (!built.ok) return built;
      props.setProperty(HANDOVER_CODE_PROP, handoverMove_.serializeCodeRecord(res.next));
      return { ok: true, bundle: built.bundle };
    }
    // done: 가져간 주소의 칠팔이가 지금 이 요청을 보냈는지 확인값으로 본다(공개 학교 목록 등록과 같은 방식)
    if (!directoryLink_.isNonce(body.n)) return { ok: false, error: 'bad_request' };
    if (!handoverListcheck_(to, body.n)) return { ok: false, error: 'not_confirmed' };
    props.setProperty(MOVED_TO_PROP, handoverMove_.serializeMoved(to, now));
    props.setProperty(HANDOVER_CODE_PROP, handoverMove_.serializeCodeRecord(res.next));
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// 옮기기 묶음(예약 호출 포함)
function handoverBuildMoveBundle_() {
  const sheet = rosterSheet_();
  if (sheet === null) return { ok: false, error: 'server_error' };
  const bundle = handoverBundle_.buildBundle({
    kind: 'handover',
    props: handoverReadProps_(),
    studentRows: readRows_(sheet, schema_.STUDENT_COLUMNS.length),
    lastSeq: handoverLastSeq_(),
    now: nowIso_(),
    serverVersion: version_.SERVER_VERSION,
  });
  const checked = handoverBundle_.validateBundle(bundle);
  return checked.ok ? { ok: true, bundle: checked.bundle } : { ok: false, error: 'server_error' };
}

// 틀린 코드를 센다. 10분에 20번을 넘으면 코드를 버린다
function handoverCountFailure_(props, now) {
  try {
    const cache = CacheService.getScriptCache();
    const counted = handoverMove_.countFailure(pairing_.parseStamps(cache.get(HANDOVER_FAILS_CACHE)), now);
    cache.put(HANDOVER_FAILS_CACHE, JSON.stringify(counted.stamps), handoverMove_.MOVE_FAIL_WINDOW_SEC);
    if (counted.discard) props.deleteProperty(HANDOVER_CODE_PROP);
  } catch (e) {
    // 세지 못하면 코드를 버린다(맞혀 보기를 막는 쪽으로)
    props.deleteProperty(HANDOVER_CODE_PROP);
  }
}

// 새 주소의 ?page=listcheck&n=…가 같은 확인값으로 답하는가
function handoverListcheck_(url, nonce) {
  try {
    const target = directoryLink_.listcheckUrl(url, nonce);
    if (target === null) return false;
    const res = UrlFetchApp.fetch(target, { method: 'get', muteHttpExceptions: true, followRedirects: true });
    return res.getResponseCode() === 200 && directoryLink_.isListcheckOk(String(res.getContentText()), nonce);
  } catch (e) {
    return false; // 주소·응답은 남기지 않는다
  }
}

// ---- 창(새 서버 쪽): 이전 코드로 가져오기 ----

// 옛 서버에 JSON POST. 결과 객체 또는 { ok: false, error: 'unreachable'|'old_server' }
function handoverPostTo_(url, body) {
  try {
    const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) return { ok: false, error: 'unreachable' };
    let parsed;
    try {
      parsed = JSON.parse(res.getContentText());
    } catch (e) {
      return { ok: false, error: 'unreachable' };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'unreachable' };
    if (parsed.ok !== true && parsed.error === 'bad_request') return { ok: false, error: 'old_server' }; // 옮기기를 모르는 옛 버전
    return parsed;
  } catch (e) {
    return { ok: false, error: 'unreachable' }; // 본문(비밀)과 예외 문구는 남기지 않는다
  }
}

function handoverMoveError_(error) {
  return { ok: false, error: 'move_' + error, message: handoverMove_.MOVE_ERROR_TEXT[error] || handoverMove_.MOVE_ERROR_TEXT.unreachable };
}

// 붙여 넣은 코드를 풀고 이 서버 자신의 코드인지 본다. 결과 { ok, url, secret, own } 또는 오류
function handoverReadCode_(text) {
  const code = handoverMove_.parseMoveCode(text, directoryLink_.isWebAppUrl);
  if (code === null) return handoverMoveError_('bad_code');
  const own = webAppUrlAuto_().url;
  if (own && own === code.url) return handoverMoveError_('same_server');
  return { ok: true, url: code.url, secret: code.secret, own };
}

// 미리보기: 학교 이름과 숫자, 덮어쓰기 확인이 필요한지
function handoverMovePeek_(text) {
  const code = handoverReadCode_(text);
  if (!code.ok) return code;
  const res = handoverPostTo_(code.url, { action: 'handover', step: 'peek', s: code.secret });
  if (!res.ok) return handoverMoveError_(res.error);
  const plan = handoverBundle_.planRestore({ props: {}, students: [], lastSeq: 0 }, { props: handoverReadProps_(), students: setupRosterCounts_().students }, Date.now());
  return {
    ok: true,
    preview: { school: String(res.school || '').slice(0, 60), students: Number(res.students) || 0, classes: Number(res.classes) || 0, boards: Number(res.boards) || 0, version: String(res.version || '').slice(0, 20) },
    confirmText: plan.needsConfirm ? handoverBundle_.overwriteConfirmText(plan) : '',
    state: handoverState_(),
  };
}

// 가져오기: take → 이 시트에 쓰기 → done. 덮어쓸 것이 있으면 take 전에 묻는다(take는 한 번만 되므로)
function handoverMoveTake_(text, confirm) {
  const code = handoverReadCode_(text);
  if (!code.ok) return code;
  if (!code.own) return { ok: false, error: 'webapp', state: handoverState_() };
  const plan = handoverBundle_.planRestore({ props: {}, students: [], lastSeq: 0 }, { props: handoverReadProps_(), students: setupRosterCounts_().students }, Date.now());
  if (plan.needsConfirm && !confirm) return { ok: false, error: 'confirm_overwrite', message: handoverBundle_.overwriteConfirmText(plan) };
  const res = handoverPostTo_(code.url, { action: 'handover', step: 'take', s: code.secret, to: code.own });
  if (!res.ok) return handoverMoveError_(res.error);
  const checked = handoverBundle_.validateBundle(res.bundle);
  if (!checked.ok) return { ok: false, error: 'bundle_' + checked.error, message: handoverBundle_.BUNDLE_ERROR_TEXT[checked.error] };
  if (checked.bundle.kind !== 'handover') return handoverMoveError_('not_handover');
  const restored = handoverRestore_(checked.bundle, true);
  if (!restored.ok) return restored;
  const done = handoverMoveDoneCall_(code);
  return { ok: true, summary: restored.summary, done: done.ok, doneError: done.ok ? undefined : done.message, state: handoverState_() };
}

// done만 다시(가져온 뒤 옛 서버에 알리지 못했을 때)
function handoverMoveDone_(text) {
  const code = handoverReadCode_(text);
  if (!code.ok) return code;
  if (!code.own) return { ok: false, error: 'webapp', state: handoverState_() };
  const done = handoverMoveDoneCall_(code);
  return done.ok ? { ok: true, done: true } : done;
}

// 이 서버의 listcheck에 확인값을 잠깐 두고 옛 서버에 done을 보낸다
function handoverMoveDoneCall_(code) {
  const nonce = directoryLink_.makeNonce(Utilities.getUuid());
  directoryNonceWrite_(nonce);
  try {
    const res = handoverPostTo_(code.url, { action: 'handover', step: 'done', s: code.secret, to: code.own, n: nonce });
    return res.ok ? { ok: true } : handoverMoveError_(res.error === 'not_confirmed' ? 'unreachable' : res.error);
  } finally {
    directoryNonceClear_();
  }
}

// ---- doPost action 'boardKnow' (새 서버, 설계 5-2) ----
// 본문 { action: 'boardKnow', n: 16진수 32자, p: HMAC-SHA256(토큰, 'chilpari-know|board|<이 서버 주소>|<n>') }
// 응답 { ok: true, q: HMAC-SHA256(토큰, 'chilpari-know|server|<이 서버 주소>|<n>') } | bad_request | bad_proof | not_ready | busy | server_error
// 토큰은 받지도 보내지도 않는다. 이 서버 주소는 저장한 웹앱 주소와 getUrl() 둘 중 맞는 것
function boardKnowPost_(body) {
  const cache = CacheService.getScriptCache();
  let admitted;
  try {
    admitted = handoverMove_.admitWindow(pairing_.parseStamps(cache.get(BOARD_KNOW_CACHE)), Date.now(), handoverMove_.KNOW_WINDOW_SEC, handoverMove_.KNOW_MAX);
    if (!admitted.ok) return { ok: false, error: 'busy' };
    cache.put(BOARD_KNOW_CACHE, JSON.stringify(admitted.stamps), handoverMove_.KNOW_WINDOW_SEC);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  const token = boardTokenPlain_();
  if (token === null) return { ok: false, error: 'not_ready' };
  const urls = [];
  const saved = PropertiesService.getScriptProperties().getProperty(WEB_APP_URL_PROP);
  if (handoverMove_.isMovedUrl(saved)) urls.push(saved);
  try {
    const u = ScriptApp.getService().getUrl();
    if (handoverMove_.isMovedUrl(u) && urls.indexOf(u) < 0) urls.push(u);
  } catch (e) {
    // 저장한 주소로만 본다
  }
  const res = handoverMove_.answerKnow({ n: body.n, p: body.p, token, urls, hmacHex: hmacSha256Hex_ });
  return res.ok ? { ok: true, q: res.q } : { ok: false, error: res.error };
}

function hmacSha256Hex_(key, message) {
  const bytes = Utilities.computeHmacSha256Signature(message, key, Utilities.Charset.UTF_8);
  return bytes.map((b) => ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2)).join('');
}
