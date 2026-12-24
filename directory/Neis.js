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
