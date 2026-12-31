// 칠팔이 공개 학교 목록 서비스 (운영자 구글 계정의 시트 + 웹앱, docs/spec-board-pairing.md 8장).
//
//   GET  ?q=<학교 이름 2~20자>   칠판 앱의 학교 고르기. 공개 항목만, 최대 20개. 캐시만 읽는다(빈도 제한 없음).
//   GET  (q 없음)               { ok: true, service: 'chilpari-directory' } (배포 확인용)
//   POST {action:'neisSearch', q}                       학교 시트 메뉴: NEIS 학교기본정보 후보(최대 10곳)
//   POST {action:'register', code, url, nonce, secret?} 학교 시트 메뉴: 등록(주소 확인 콜백 → 공개/주소 바꿈/보류)
//   POST {action:'unregister', code, secret}            학교 시트 메뉴: 해제
//   POST {action:'timetable', code, grade, klass, week} 학교 서버 boardInfo: 개발자 공용 NEIS 키로 학급 주간 시간표 중계(2026-12-31 결정, Neis.js)
//
// 규칙
// - 목록이 두는 것은 학교 이름·NEIS 학교 코드·교육청·학교급·서버 주소·상태·시각·등록 비밀 해시뿐이다.
//   학생 정보·보드 토큰·교사 열쇠·연결 코드는 받지도 두지도 않는다(절대 규칙 2의 예외 범위).
//   시간표 중계는 학교 코드·학년·반·주만 받고, 가져온 시간표(공개 정보)는 캐시에만 잠깐 둔다(시트에 쓰지 않는다).
// - 예외 문구와 요청 주소(NEIS 키 포함)는 응답·로그에 남기지 않는다. 오류는 정해진 코드 하나로만 답한다.
// - 화면(HtmlService)을 내려 주지 않으므로 google.script.run으로 부를 수 있는 함수가 없다. 그래도 도우미 이름은 밑줄로 끝낸다.
// - 로직은 directory/core/directory.js(→ core_generated.js, `npm run sync:core`)에 있고 여기서는 시트·캐시·네트워크만 다룬다.

const POST_MAX_BYTES = 2048;

function doGet(e) {
  const p = e && e.parameter ? e.parameter : {};
  if (typeof p.q !== 'string') return json_({ ok: true, service: 'chilpari-directory' });
  try {
    return json_(directory_.searchIndex(readIndex_(), p.q));
  } catch (err) {
    console.error('검색 실패');
    return json_({ ok: false, error: 'server_error' });
  }
}

function doPost(e) {
  return json_(handlePost_(e));
}

function handlePost_(e) {
  try {
    const body = parsePostBody_(e);
    if (body === null) return { ok: false, error: 'bad_request' };
    if (body.action === 'neisSearch') return handleNeisSearch_(body);
    if (body.action === 'register') return handleRegister_(body);
    if (body.action === 'unregister') return handleUnregister_(body);
    if (body.action === 'timetable') return handleTimetable_(body);
    return { ok: false, error: 'bad_request' };
  } catch (err) {
    console.error('doPost 실패');
    return { ok: false, error: 'server_error' };
  }
}

function parsePostBody_(e) {
  const data = e && e.postData;
  if (!data || typeof data.contents !== 'string' || data.contents.length > POST_MAX_BYTES) return null;
  let parsed;
  try {
    parsed = JSON.parse(data.contents);
  } catch (err) {
    return null;
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

function json_(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function nowMs_() {
  return Date.now();
}

function sha256Hex_(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map((b) => ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2)).join('');
}

// ---- NEIS 후보 ----
function handleNeisSearch_(body) {
  const v = directory_.validateNeisSearch(body);
  if (!v.ok) return v;
  if (!rateHit_(directory_.rateKeys('neis', null, directory_.kstYmd(nowMs_())))) return { ok: false, error: 'busy' };
  return neisSearch_(v.q);
}

// ---- 등록 (8-3) ----
function handleRegister_(body) {
  const v = directory_.validateRegister(body);
  if (!v.ok) return v;
  const req = v.req;
  if (!rateHit_(directory_.rateKeys('write', req.code, directory_.kstYmd(nowMs_())))) return { ok: false, error: 'busy' };

  // 1) 그 주소의 서버가 지금 이 등록을 요청했는지: 학교 서버가 확인값을 그대로 돌려줘야 한다.
  if (!listcheck_(req.url, req.nonce)) return { ok: false, error: 'check_failed' };

  // 2) 학교 이름·교육청·학교급은 학교가 보낸 값이 아니라 NEIS 공식 정보로
  const found = neisLookup_(req.code);
  if (!found.ok) return found;

  // 3) 규칙대로 시트에 쓴다 (잠금 안에서 읽고 쓰기)
  const secret = directoryLink_.makeSecret(Utilities.getUuid(), Utilities.getUuid());
  const plan = withLock_(() => {
    const entries = readEntries_();
    const p = directory_.planRegister(entries, { code: req.code, url: req.url, secretHash: req.secret ? sha256Hex_(req.secret) : null }, { school: found.school, now: directory_.kstIso(nowMs_()), newSecretHash: sha256Hex_(secret) });
    if (!p.ok) return p;
    writeEntry_(p.index, p.entry, entries.length);
    if (p.state !== 'pending') rebuildIndex_();
    return p;
  });
  if (!plan.ok) return plan;
  const school = { code: plan.entry.code, name: plan.entry.name, region: plan.entry.region, kind: plan.entry.kind };
  return plan.issueSecret ? { ok: true, state: plan.state, school, secret } : { ok: true, state: plan.state, school };
}

function listcheck_(serverUrl, nonce) {
  const url = directoryLink_.listcheckUrl(serverUrl, nonce);
  if (url === null) return false;
  try {
    const res = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true, followRedirects: true });
    return res.getResponseCode() === 200 && directoryLink_.isListcheckOk(res.getContentText(), nonce);
  } catch (err) {
    console.error('확인 요청 실패'); // 주소는 남기지 않는다
    return false;
  }
}

// ---- 해제 ----
function handleUnregister_(body) {
  const v = directory_.validateUnregister(body);
  if (!v.ok) return v;
  if (!rateHit_(directory_.rateKeys('write', v.req.code, directory_.kstYmd(nowMs_())))) return { ok: false, error: 'busy' };
  return withLock_(() => {
    const entries = readEntries_();
    const p = directory_.planUnregister(entries, v.req.code, sha256Hex_(v.req.secret), directory_.kstIso(nowMs_()));
    if (!p.ok) return p;
    writeEntry_(p.index, p.entry, entries.length);
    rebuildIndex_();
    return { ok: true, state: 'removed' };
  });
}

// ---- 잠금과 빈도 제한 ----
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// 하루 횟수 계수(Script Properties, 한국 날짜 열쇠). 넘었으면 false. 지난 날의 열쇠는 이때 지운다.
// 캐시가 아닌 속성을 쓰는 이유: 캐시는 최대 6시간이라 "하루" 제한이 되지 않는다. 쓰기는 등록·해제·NEIS 후보 찾기 때만이라 적다.
function rateHit_(keys) {
  return withLock_(() => {
    const props = PropertiesService.getScriptProperties();
    const counts = {};
    keys.forEach(({ key }) => { counts[key] = props.getProperty(key); });
    if (!directory_.rateAllowed(keys, counts)) return false;
    keys.forEach(({ key }) => props.setProperty(key, String((Number(counts[key]) || 0) + 1)));
    const ymd = keys[0].key.slice(7, 15);
    directory_.staleRateKeys(props.getKeys(), ymd).forEach((k) => props.deleteProperty(k));
    return true;
  });
}
