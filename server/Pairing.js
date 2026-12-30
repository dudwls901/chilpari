// U1 칠판 QR 연결 (docs/spec-board-pairing.md 4~6장, 13장 2단계).
// 칠판(앱)은 doPost로 pairClasses·pairStart·pairClaim을, 교사용 웹(?page=teacher, 기다리는 요청 카드)과 승인 화면(?page=approve)은 google.script.run으로 pairInfo·pairDecide를 부른다.
// 교사용 웹은 pairInfo(열쇠)를 요청번호 없이 불러 기다리는 요청 목록을 받는다(2026-12-24 결정, 공개 함수 13개 그대로).
//
// 규칙
// - 연결 요청은 스크립트 캐시(PAIR:<R>)에만 둔다. 시트를 건드리지 않는다(시트 탭 2개 그대로). S 평문은 어디에도 없다.
// - 승인·거절은 화면 안 google.script.run(pairDecide)으로만 바뀐다. doGet·doPost는 승인 상태를 바꾸지 않는다(CSRF, 설계 7장).
// - pairInfo·pairDecide는 교사용 링크 열쇠를 맨 먼저 검사한다. 열쇠가 없는 서버(이행 중)에서도 늘 bad_key다(승인은 열쇠가 생긴 뒤에만).
// - 토큰은 S를 보인 칠판(pairClaim)만 받는다. 토큰 평문은 Script Properties BOARD_TOKEN(server/Token.js makeBoardToken_가 둔다: `학교 등록` 준비, `칠판 토큰 새로 만들기`).
// - 승인·거절마다 연결 기록 한 줄을 Script Properties PAIR_LOG에 남긴다(학생 정보·토큰·열쇠·S·R 없음). 기록이 실패해도 결정은 성공.
// - 응답은 { ok: true, ... } 또는 { ok: false, error }. 예외 문구는 내보내지 않는다.
// - 형식·전이·상한은 core/pairing.js(pairing_)가 정한다. 여기서는 캐시·Properties·잠금만 다룬다. 도우미는 밑줄로 끝난다.

const PAIR_ENTRY_PREFIX = 'PAIR:';
const PAIR_STARTS_KEY = 'PAIR_STARTS';
const PAIR_CLASSES_KEY = 'PAIR_CLASSES';
const PAIR_CLASSES_TTL_SEC = 600;
const BOARD_TOKEN_PROP = 'BOARD_TOKEN';
const PAIR_LOG_PROP = 'PAIR_LOG';
const PAIR_INDEX_KEY = 'PAIR_INDEX'; // 기다리는 요청번호 목록 [{ r, exp }] (잠금 안에서만 쓴다)

// Apps Script의 부호 있는 바이트(-128~127) ↔ 0~255
function unsignedBytes_(bytes) {
  return bytes.map((b) => (b < 0 ? b + 256 : b));
}

function sha256BytesHex_(bytes) {
  const signed = bytes.map((b) => (b > 127 ? b - 256 : b));
  return unsignedBytes_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signed)).map((b) => ('0' + b.toString(16)).slice(-2)).join('');
}

// 무작위 32바이트: UUID 3개(v4)를 SHA-256으로 섞는다
function pairRandomBytes_() {
  const seed = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
  return unsignedBytes_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8));
}

// 웹앱 주소(/exec). 메뉴가 점검해 저장해 둔 WEB_APP_URL이 먼저, 없으면 getUrl()이 배포 주소일 때 그것. 모르면 ''
// (getUrl()은 이미 없어진 배포 주소를 줄 수 있다, 2026-12-22 실제 시트. 여기는 웹 실행 중이라 매번 불러 점검하지 않는다)
function webAppUrl_() {
  const saved = PropertiesService.getScriptProperties().getProperty(WEB_APP_URL_PROP);
  if (teacherKey_.isWebAppUrl(saved)) return saved;
  let url = '';
  try {
    url = ScriptApp.getService().getUrl() || '';
  } catch (e) {
    url = '';
  }
  return teacherKey_.isWebAppUrl(url) ? url : '';
}

// 서버에 저장된 토큰 평문. 해시와 맞을 때만(다른 길로 해시만 바뀌었으면 쓰지 않는다). 없으면 null
function boardTokenPlain_() {
  const props = PropertiesService.getScriptProperties();
  const token = pairing_.normalizeHex64(props.getProperty(BOARD_TOKEN_PROP));
  if (token === null) return null;
  const stored = props.getProperty(TOKEN_HASH_KEY);
  return token_.verifyToken(token, stored, sha256Hex_).ok ? token : null;
}

function pairReadiness_() {
  const key = PropertiesService.getScriptProperties().getProperty(TEACHER_KEY_PROP);
  const token = boardTokenPlain_();
  return pairing_.readiness({ teacherKey: teacherKey_.isTeacherKeyShape(key) ? key : '', token: token, tokenHashOk: token !== null, url: webAppUrl_() });
}

// 승인 화면의 열쇠 검사: 열쇠가 없는 서버(이행 중)도 통과시키지 않는다
function checkPairKey_(key) {
  const stored = PropertiesService.getScriptProperties().getProperty(TEACHER_KEY_PROP);
  const result = teacherKey_.verifyTeacherKey(key, stored);
  if (!(result.ok && !result.open)) return { ok: false, error: 'bad_key' };
  const to = movedTo_(); // 옮겨진 옛 서버: 승인은 새 주소에서(server/HandoverMove.js)
  return to === null ? { ok: true } : handoverMove_.movedError(to);
}

function readPairEntry_(cache, r, now) {
  const raw = cache.get(PAIR_ENTRY_PREFIX + r);
  return raw === null ? null : pairing_.parseEntry(raw, now);
}

function writePairEntry_(cache, r, entry, now) {
  cache.put(PAIR_ENTRY_PREFIX + r, JSON.stringify(entry), pairing_.ttlSec(entry, now));
}

// 기다리는 요청 목록 고치기(잠금 안에서 부른다). change(list) → 새 목록. 실패해도 요청 자체는 그대로다(목록은 안내용)
function updatePairIndex_(cache, now, change) {
  try {
    const next = change(pairing_.parseIndex(cache.get(PAIR_INDEX_KEY), now));
    if (next.length === 0) cache.remove(PAIR_INDEX_KEY);
    else cache.put(PAIR_INDEX_KEY, JSON.stringify(next), pairing_.indexTtlSec(next, now));
  } catch (e) {
    console.error('연결 요청 목록을 고치지 못했습니다');
  }
}

// 교사용 웹의 목록: 색인의 요청번호로 요청을 한 번에 읽어 대기 중인 것만
function pendingPairs_(now) {
  const cache = CacheService.getScriptCache();
  const index = pairing_.parseIndex(cache.get(PAIR_INDEX_KEY), now);
  if (index.length === 0) return [];
  const raw = cache.getAll(index.map((it) => PAIR_ENTRY_PREFIX + it.r));
  const rows = index.map((it) => {
    const text = raw[PAIR_ENTRY_PREFIX + it.r];
    return { r: it.r, entry: typeof text === 'string' ? pairing_.parseEntry(text, now) : null };
  });
  return pairing_.pendingList(rows, now);
}

// ---- doPost 전용: 학생 탭의 학년·반 번호 쌍 (이름·인원 없음). 화면용 공개 함수가 아니다 ----
function pairClassesPost_() {
  try {
    const cache = CacheService.getScriptCache();
    try {
      const hit = cache.get(PAIR_CLASSES_KEY);
      if (hit !== null) return { ok: true, classes: JSON.parse(hit) };
    } catch (e) {
      // 캐시가 없거나 깨졌으면 시트를 읽는다
    }
    const rows = studentRows_();
    const classes = rows === null ? [] : pairing_.classPairs(classList_.buildClassList(rows));
    try {
      cache.put(PAIR_CLASSES_KEY, JSON.stringify(classes), PAIR_CLASSES_TTL_SEC);
    } catch (e) {
      // 캐시는 부하용이다
    }
    return { ok: true, classes: classes };
  } catch (e) {
    console.error('pairClasses 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 명단 등록·초기화 뒤 부른다(다음 pairClasses가 시트를 다시 읽는다)
function clearPairClassesCache_() {
  try {
    CacheService.getScriptCache().remove(PAIR_CLASSES_KEY);
  } catch (e) {
    // 지우지 못해도 10분 뒤 사라진다
  }
}

// 칠판: 연결 요청을 만든다. 누구나 부를 수 있다(칠판은 아직 토큰이 없다). 캐시에만 쓴다.
// 응답 { ok, r, check, approveUrl, expiresInSec } / bad_request | bad_class | not_ready | busy | server_error
function pairStart(h, grade, klass) {
  try {
    const args = pairing_.validateStartArgs(h, grade, klass);
    if (!args.ok) return { ok: false, error: args.error };
    if (movedTo_() !== null) return { ok: false, error: 'moved' }; // 옮겨진 옛 서버는 새 연결을 받지 않는다(학교 목록은 새 주소를 가리킨다)
    if (!pairReadiness_().ok) return { ok: false, error: 'not_ready' };
    const url = webAppUrl_();
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const now = Date.parse(nowIso_());
      const cache = CacheService.getScriptCache();
      const admitted = pairing_.admitStart(pairing_.parseStamps(cache.get(PAIR_STARTS_KEY)), now);
      if (!admitted.ok) return { ok: false, error: 'busy' };
      let r = null;
      let check = null;
      for (let i = 0; i < 5 && (r === null || check === null); i++) {
        const bytes = pairRandomBytes_();
        const id = pairing_.makeRequestId(bytes.slice(0, 28));
        if (id !== null && cache.get(PAIR_ENTRY_PREFIX + id) === null) r = id;
        check = pairing_.makeCheck(pairRandomBytes_());
      }
      if (r === null || check === null) return { ok: false, error: 'server_error' };
      const entry = pairing_.newEntry({ h: args.h, check: check, grade: args.grade, class: args.class, now: now });
      writePairEntry_(cache, r, entry, now);
      updatePairIndex_(cache, now, (list) => pairing_.indexAdd(list, r, entry.expiresAt, now));
      cache.put(PAIR_STARTS_KEY, JSON.stringify(admitted.stamps), pairing_.START_WINDOW_SEC);
      return { ok: true, r: r, check: check, approveUrl: pairing_.approveUrl(url, r), expiresInSec: pairing_.WAIT_SEC };
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('pairStart 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 칠판: 3초마다 결과를 묻는다. S가 맞을 때만 상태를 주고, 승인됐을 때만 토큰을 준다.
// 응답 { ok, state: waiting|rejected } / { ok, state: approved, token, grade, class } / not_found | bad_secret | not_ready | busy | server_error
function pairClaim(r, s) {
  try {
    if (!pairing_.isRequestId(r)) return { ok: false, error: 'not_found' };
    const cache = CacheService.getScriptCache();
    const now = Date.parse(nowIso_());
    const entry = readPairEntry_(cache, r, now);
    if (entry === null) return { ok: false, error: 'not_found' };
    const secretOk = pairing_.secretMatches(s, entry.h, sha256BytesHex_, sha256Hex_);
    if (!secretOk) {
      // 틀린 횟수를 세는 것만 잠금 안에서 한다(정상 칠판의 3초 폴링은 잠그지 않는다)
      const lock = LockService.getScriptLock();
      try {
        lock.waitLock(LOCK_WAIT_MS);
      } catch (e) {
        return { ok: false, error: 'busy' };
      }
      try {
        const fresh = readPairEntry_(cache, r, now);
        const result = pairing_.claim(fresh, false);
        if (result.next === 'delete') {
          cache.remove(PAIR_ENTRY_PREFIX + r);
          updatePairIndex_(cache, now, (list) => pairing_.indexRemove(list, r));
        }
        else if (result.next !== 'keep') writePairEntry_(cache, r, result.next, now);
        return result.response;
      } finally {
        lock.releaseLock();
      }
    }
    const result = pairing_.claim(entry, true);
    if (!result.needsToken) return result.response;
    const token = boardTokenPlain_();
    if (token === null) return { ok: false, error: 'not_ready' };
    return { ok: true, state: result.response.state, token: token, grade: result.response.grade, class: result.response.class };
  } catch (e) {
    console.error('pairClaim 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 교사용 웹·승인 화면: 교사 열쇠가 맞을 때만 대기 중인 요청 정보를 준다.
// r을 주면 그 요청 하나: { ok, schoolName, grade, class, check, expiresInSec } / bad_key | not_found | server_error
// r이 없으면(undefined·null·'') 기다리는 요청 목록: { ok, requests: [{ r, grade, class, check, expiresInSec, ageSec }] } (최근 것이 앞, 2026-12-24)
// 목록은 잠그지 않고 캐시만 읽는다(교사용 웹이 몇 초마다 부른다). 열쇠가 없는 사람(학생)은 목록도 요청번호도 볼 수 없다.
function pairInfo(key, r) {
  try {
    const auth = checkPairKey_(key);
    if (!auth.ok) return auth;
    if (r === undefined || r === null || r === '') return { ok: true, requests: pendingPairs_(Date.parse(nowIso_())) };
    if (!pairing_.isRequestId(r)) return { ok: false, error: 'not_found' };
    const now = Date.parse(nowIso_());
    return pairing_.info(readPairEntry_(CacheService.getScriptCache(), r, now), now, config_.CONFIG.SCHOOL_NAME);
  } catch (e) {
    console.error('pairInfo 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 교사용 웹·승인 화면: 교사 열쇠가 맞을 때만 승인(approve) 또는 거절(reject). 대기 중인 요청에 한 번만.
// name: 이 폰의 교사 화면에 기억된 교사 이름(선택, 20자, 기록용). 결정하면 목록에서도 빠진다(모든 교사 화면에서 카드가 사라진다)
// 응답 { ok, decision, grade, class } / bad_key | bad_decision | not_found | busy | server_error
function pairDecide(key, r, decision, name) {
  try {
    const auth = checkPairKey_(key);
    if (!auth.ok) return auth;
    if (decision !== 'approve' && decision !== 'reject') return { ok: false, error: 'bad_decision' };
    if (!pairing_.isRequestId(r)) return { ok: false, error: 'not_found' };
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_WAIT_MS);
    } catch (e) {
      return { ok: false, error: 'busy' };
    }
    try {
      const cache = CacheService.getScriptCache();
      const now = Date.parse(nowIso_());
      const result = pairing_.decide(readPairEntry_(cache, r, now), decision, now);
      if (!result.ok) return { ok: false, error: result.error };
      writePairEntry_(cache, r, result.entry, now);
      updatePairIndex_(cache, now, (list) => pairing_.indexRemove(list, r));
      appendPairLog_(pairing_.logLine(result.entry, decision, now, name));
      return result.response;
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    console.error('pairDecide 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 연결 기록 한 줄 더하기(잠금 안에서 부른다). 실패해도 결정은 그대로 둔다
function appendPairLog_(line) {
  try {
    const props = PropertiesService.getScriptProperties();
    const next = pairing_.appendLog(pairing_.parseLog(props.getProperty(PAIR_LOG_PROP)), line);
    props.setProperty(PAIR_LOG_PROP, next.text);
  } catch (e) {
    console.error('연결 기록을 남기지 못했습니다');
  }
}

// 시트 메뉴 `칠판 연결 기록 보기`(편집자만): QR 연결 준비 상태와 최근 기록
function menuPairLog() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const ready = pairReadiness_();
    const notes = {
      teacher_key: "· 교사용 링크가 아직 없습니다. 메뉴 '교사용 링크 복사'를 먼저 하세요.",
      board_token: "· 칠판 토큰이 QR 연결용으로 준비되지 않았습니다. 메뉴 '학교 등록'을 하면 알아서 준비합니다. (연결 코드로 연결한 칠판은 QR로 다시 연결해야 합니다)",
      url: "· 웹앱 주소를 모릅니다. 메뉴 '교사용 링크 복사'에서 웹앱 주소를 한 번 알려 주세요.",
    };
    const head = ready.ok ? 'QR 연결 준비: 됨' : 'QR 연결 준비: 아직 안 됨\n' + ready.missing.map((m) => notes[m]).join('\n');
    const log = pairing_.formatLog(pairing_.parseLog(PropertiesService.getScriptProperties().getProperty(PAIR_LOG_PROP)));
    ui.alert('칠판 연결 기록 (최근 ' + pairing_.LOG_MAX + '건)', head + '\n\n' + log, ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('칠판 연결 기록을 보여 주지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
