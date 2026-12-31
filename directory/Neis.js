// 운영자 NEIS 인증키로 학교 공식 정보를 가져온다.
// - 키는 이 스크립트의 Script Properties `NEIS_API_KEY`에만 둔다(메뉴 `NEIS 인증키 넣기`). 저장소·응답·로그에 없다.
// - 요청 주소에 키가 들어 있으므로 실패해도 예외 문구를 남기지 않는다(고정 문구만).
// - neisSearch로 찾은 후보는 학교 코드별로 1시간 캐시에 둔다. 곧 이어지는 등록은 NEIS를 다시 부르지 않고 이 값을 쓴다.

const NEIS_KEY_PROP = 'NEIS_API_KEY';
const NEIS_SCHOOL_CACHE_PREFIX = 'NS_';
const NEIS_SCHOOL_CACHE_SEC = 3600;

function neisKey_() {
  const key = PropertiesService.getScriptProperties().getProperty(NEIS_KEY_PROP);
  return neis_.isNeisKey(key) ? key : null;
}

function neisFetchJson_(url) {
  try {
    const res = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return null;
    return JSON.parse(res.getContentText());
  } catch (e) {
    console.error('NEIS 요청 실패'); // 주소(키 포함)와 예외 문구는 남기지 않는다
    return null;
  }
}

// 결과: { ok: true, status: 'ok'|'empty'|'too_many', schools: [{ code, name, region, kind, address }] } 또는 { ok: false, error: 'neis_error' }
function neisSearch_(q) {
  const key = neisKey_();
  if (key === null) return { ok: false, error: 'neis_error' };
  const found = directory_.parseNeisSchools(neisFetchJson_(directory_.buildNeisSearchUrl(key, q)));
  if (found.status === 'empty' || found.status === 'too_many') return { ok: true, status: found.status, schools: [] };
  if (found.status !== 'ok') return { ok: false, error: 'neis_error' };
  const cache = CacheService.getScriptCache();
  const put = {};
  found.schools.forEach((s) => { put[NEIS_SCHOOL_CACHE_PREFIX + s.code] = JSON.stringify(s); });
  try {
    cache.putAll(put, NEIS_SCHOOL_CACHE_SEC);
  } catch (e) {
    console.error('NEIS 후보 캐시 실패');
  }
  return { ok: true, status: 'ok', schools: found.schools };
}

// 학교 코드 하나의 공식 정보. { ok: true, school } 또는 { ok: false, error: 'not_found'|'neis_error' }
function neisLookup_(code) {
  const cache = CacheService.getScriptCache();
  try {
    const hit = JSON.parse(cache.get(NEIS_SCHOOL_CACHE_PREFIX + code) || 'null');
    if (hit && hit.code === code && typeof hit.name === 'string' && hit.name !== '') return { ok: true, school: hit };
  } catch (e) {
    // 캐시가 깨졌으면 NEIS에서 다시
  }
  const key = neisKey_();
  if (key === null) return { ok: false, error: 'neis_error' };
  const found = directory_.parseNeisSchools(neisFetchJson_(directory_.buildSchoolByCodeUrl(key, code)));
  if (found.status === 'empty') return { ok: false, error: 'not_found' };
  if (found.status !== 'ok') return { ok: false, error: 'neis_error' };
  const school = found.schools.find((s) => s.code === code);
  return school ? { ok: true, school } : { ok: false, error: 'not_found' };
}

// ---- 주간 시간표 중계 (2026-12-31 사용자 결정, core/neis-relay.js) ----
// 학교가 NEIS 인증키를 넣지 않아도 주간 시간표가 나오도록, 학교 서버(boardInfo)가 학교 코드·학년·반·주만 보내면 운영자 키로 대신 가져온다.
// - 목록에 공개 등록된 학교만(아니면 not_registered). 교육청 코드는 NEIS 학교기본정보에서, 학교급은 목록 항목에서 정한다(학교가 보낸 값을 믿지 않는다).
// - 결과는 학급·주마다 6시간 캐시(빈 시간표는 10분). NEIS가 실패하면 그 학급·주만 5분 쉰다(그동안 error, 학교 서버가 마지막 성공값을 쓴다).
// - 캐시에 없어 NEIS를 부를 때만 빈도 제한을 센다(학교 하나 한 시간 150번, 전체 한 시간 1500번, 캐시 계수라 대략). 넘으면 busy.
// - 응답·로그에 키·요청 주소·예외 문구를 쓰지 않는다. 시트에는 아무것도 쓰지 않는다.
const TT_CACHE_PREFIX = 'TT_';
const TT_FAIL_PREFIX = 'TTF_';
const TT_OFFICE_PREFIX = 'NO_'; // 학교 코드 → 교육청 코드
const TT_CACHE_SEC = 21600;
const TT_EMPTY_SEC = 600;
const TT_FAIL_SEC = 300;
const TT_RATE_SEC = 3600;

function handleTimetable_(body) {
  const v = neisRelay_.validateRelayRequest(body, directory_.kstYmd(nowMs_()));
  if (!v.ok) return v;
  const req = v.req;
  const school = directory_.publicSchool(readIndex_(), req.code);
  if (school === null) return { ok: false, error: 'not_registered' };
  const kind = neis_.timetableEndpoint(school.kind) === null ? null : school.kind;
  if (kind === null) return neisRelay_.relayReply({ status: 'unsupported' }, req.week);

  const cache = CacheService.getScriptCache();
  const id = neisRelay_.relayCacheId(req);
  const hit = ttSafe_(() => cache.get(TT_CACHE_PREFIX + id));
  if (hit) {
    try {
      return JSON.parse(hit);
    } catch (e) {
      // 깨졌으면 다시 가져온다
    }
  }
  if (ttSafe_(() => cache.get(TT_FAIL_PREFIX + id)) !== null) return neisRelay_.relayReply({ status: 'error' }, req.week);
  if (!ttRateHit_(cache, directory_.timetableRateKeys(req.code, nowMs_()))) return { ok: false, error: 'busy' };

  const key = neisKey_();
  if (key === null) return { ok: false, error: 'neis_error' };
  const office = ttOffice_(cache, key, req.code);
  if (office === null) {
    ttSafe_(() => cache.put(TT_FAIL_PREFIX + id, '1', TT_FAIL_SEC));
    return neisRelay_.relayReply({ status: 'error' }, req.week);
  }
  const week = neis_.collectWeekTimetable(ttFetchParsed_, { key, office, school: req.code }, kind, req.week, req.grade, req.klass);
  const reply = neisRelay_.relayReply(week, req.week);
  if (reply.status === 'error') {
    ttSafe_(() => cache.put(TT_FAIL_PREFIX + id, '1', TT_FAIL_SEC));
    return reply;
  }
  ttSafe_(() => cache.put(TT_CACHE_PREFIX + id, JSON.stringify(reply), reply.status === 'ok' ? TT_CACHE_SEC : TT_EMPTY_SEC));
  return reply;
}

// 학교 코드의 교육청 코드(6시간 캐시). 못 찾으면 null
function ttOffice_(cache, key, code) {
  const hit = ttSafe_(() => cache.get(TT_OFFICE_PREFIX + code));
  if (neis_.isOfficeCode(hit)) return hit;
  const office = directory_.officeFromSchoolInfo(neisFetchJson_(directory_.buildSchoolByCodeUrl(key, code)), code);
  if (office !== null) ttSafe_(() => cache.put(TT_OFFICE_PREFIX + code, office, TT_CACHE_SEC));
  return office;
}

// core/neis.js collectWeekTimetable이 부르는 요청 함수. 실패는 parse(null)
function ttFetchParsed_(url, parse) {
  return parse(neisFetchJson_(url));
}

// 한 시간 계수(캐시). 넘었으면 false. 잠그지 않으므로 동시에 오면 조금 더 셀 수 있다(대략의 보호).
function ttRateHit_(cache, keys) {
  try {
    const got = cache.getAll(keys.map((k) => k.key));
    if (!directory_.rateAllowed(keys, got)) return false;
    const put = {};
    keys.forEach(({ key }) => { put[key] = String((Number(got[key]) || 0) + 1); });
    cache.putAll(put, TT_RATE_SEC);
    return true;
  } catch (e) {
    return true; // 캐시가 고장이면 막지 않는다(NEIS 쪽 한도와 실패 쉼이 남는다)
  }
}

function ttSafe_(fn) {
  try {
    const v = fn();
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
}
