// 공개 학교 목록 서비스(운영자)의 순수 로직 (docs/spec-board-pairing.md 8장).
// 시트·캐시·네트워크·시계에 의존하지 않는다. Apps Script 쪽(directory/*.js)은 읽고 쓰기만 한다.
//
// 목록이 두는 것: NEIS 학교 코드, 학교명, 교육청, 학교급, 서버 주소, 상태, 등록·확인 시각, 등록 비밀 해시.
// 학생 정보·보드 토큰·교사 열쇠·연결 코드는 받지도 두지도 않는다.
import { isWebAppUrl, isNonce, isSecret, isSchoolCode, normalizeSearchQuery, SEARCH_LIMIT } from '../../core/directory-link.js';
import { constantTimeEqual } from '../../core/token.js';
import { parseSchoolResponse, buildSchoolSearchUrl } from '../../core/neis.js';
import { relayRateKeys } from '../../core/neis-relay.js';

export const SHEET_NAME = '학교';
export const COLUMNS = Object.freeze(['NEIS 학교 코드', '학교명', '교육청', '학교급', '서버 주소', '상태', '등록 시각', '마지막 확인 시각', '등록 비밀 해시']);
export const STATE_LABELS = Object.freeze({ public: '공개', pending: '보류', removed: '해제' });
const LABEL_TO_STATE = Object.freeze({ 공개: 'public', 보류: 'pending', 해제: 'removed' });

export const MAX_PENDING_PER_CODE = 3; // 한 학교 코드에 쌓일 수 있는 보류 항목 수
// 빈도 제한(하루, 한국 날짜 기준). 등록·해제는 같은 코드 하루 5번, 전체 하루 200번. NEIS 후보 찾기는 전체 하루 500번(운영자 NEIS 키 보호).
export const RATE_LIMITS = Object.freeze({ writePerCode: 5, writeAll: 200, neisAll: 500 });
export const CACHE_CHUNK_BYTES = 90000; // 캐시 값 하나 100KB 제한보다 작게

const HASH_RE = /^[0-9a-f]{64}$/;
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// 한국 시간 ISO 문자열: '2026-12-22T09:05:03+09:00'
export function kstIso(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+09:00`;
}

// 한국 날짜 YYYYMMDD (빈도 제한의 하루)
export const kstYmd = (ms) => kstIso(ms).slice(0, 10).replace(/-/g, '');

// 한국 시간 YYYYMMDDHH (시간표 중계 빈도 제한의 한 시간)
export const kstYmdh = (ms) => kstIso(ms).slice(0, 13).replace(/[-T]/g, '');

// 빈도 제한 열쇠 중 오늘 것이 아닌 것(지울 것)
export const staleRateKeys = (keys, ymd) => keys.filter((k) => /^RATE_[WN]_\d{8}/.test(k) && k.slice(7, 15) !== ymd);

// ---------- 시트 한 줄 ↔ 항목 ----------

// 시트 값(맨 앞 작은따옴표는 시트가 빼고 준다) → 항목. 코드·상태 모양이 틀린 줄은 null(검색·규칙에서 빠진다)
export function rowToEntry(row) {
  if (!Array.isArray(row)) return null;
  const code = String(row[0] ?? '').trim();
  const state = LABEL_TO_STATE[String(row[5] ?? '').trim()];
  if (!isSchoolCode(code) || !state) return null;
  return {
    code,
    name: text(row[1], 40),
    region: text(row[2], 40),
    kind: text(row[3], 20),
    url: String(row[4] ?? '').trim(),
    state,
    registeredAt: String(row[6] ?? ''),
    checkedAt: String(row[7] ?? ''),
    secretHash: String(row[8] ?? '').trim(),
  };
}

// 항목 → 시트에 쓸 값. 글자로 남도록 맨 앞에 작은따옴표(수식·숫자로 바뀌지 않게, 코드의 앞자리 0 보존)
export function entryToRow(e) {
  const q = (v) => "'" + String(v ?? '');
  return [q(e.code), q(e.name), q(e.region), q(e.kind), q(e.url), STATE_LABELS[e.state], q(e.registeredAt), q(e.checkedAt), q(e.secretHash)];
}

// ---------- 요청 검사 ----------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// register { code, url, nonce, secret? } → { ok, req } 또는 { ok: false, error }
export function validateRegister(body) {
  if (!isPlainObject(body) || !isSchoolCode(body.code) || !isNonce(body.nonce)) return { ok: false, error: 'bad_request' };
  if (body.secret !== undefined && body.secret !== null && !isSecret(body.secret)) return { ok: false, error: 'bad_request' };
  if (!isWebAppUrl(body.url)) return { ok: false, error: 'bad_url' };
  return { ok: true, req: { code: body.code, url: body.url, nonce: body.nonce, secret: isSecret(body.secret) ? body.secret : null } };
}

// unregister { code, secret }
export function validateUnregister(body) {
  if (!isPlainObject(body) || !isSchoolCode(body.code) || !isSecret(body.secret)) return { ok: false, error: 'bad_request' };
  return { ok: true, req: { code: body.code, secret: body.secret } };
}

// neisSearch { q } (학교 이름 2~20자)
export function validateNeisSearch(body) {
  const q = isPlainObject(body) ? normalizeSearchQuery(body.q) : null;
  return q === null ? { ok: false, error: 'bad_request' } : { ok: true, q };
}

const hashMatches = (given, stored) => typeof given === 'string' && HASH_RE.test(given) && typeof stored === 'string' && HASH_RE.test(stored) && constantTimeEqual(given, stored);

// ---------- 등록 규칙 (8-3) ----------
// entries: 시트 순서대로 항목(null 줄 포함 가능, 그 줄은 건드리지 않는다)
// req: { code, url, secretHash }  secretHash는 학교가 보낸 등록 비밀의 해시(없으면 null)
// ctx: { school: { name, region, kind }(NEIS 공식 정보), now(ISO), newSecretHash }
// 결과: { ok: true, state: 'public'|'updated'|'pending', index(바꿀 줄의 위치, null이면 새 줄), entry, issueSecret }
//       issueSecret이면 학교에 새 등록 비밀을 돌려주고 entry.secretHash는 newSecretHash다.
//       또는 { ok: false, error: 'url_taken'|'busy' }
export function planRegister(entries, req, ctx) {
  const list = entries.map((e, i) => ({ e, i })).filter((x) => x.e);
  if (list.some(({ e }) => e.state === 'public' && e.url === req.url && e.code !== req.code)) return { ok: false, error: 'url_taken' };
  const info = { name: text(ctx.school.name, 40), region: text(ctx.school.region, 40), kind: text(ctx.school.kind, 20) };
  const fresh = (base) => ({ code: req.code, ...info, url: req.url, registeredAt: ctx.now, checkedAt: ctx.now, ...base });
  const pub = list.find(({ e }) => e.code === req.code && e.state === 'public');

  if (pub) {
    if (hashMatches(req.secretHash, pub.e.secretHash)) {
      // 등록 비밀이 맞음: 같은 학교가 주소를 바꿨다(새 배포). 주소가 같으면 확인 시각만 고친다.
      const state = pub.e.url === req.url ? 'public' : 'updated';
      return { ok: true, state, index: pub.i, entry: { ...pub.e, ...info, url: req.url, checkedAt: ctx.now }, issueSecret: false };
    }
    if (pub.e.url === req.url) {
      // 비밀은 없지만 같은 주소가 확인값에 답했다 = 그 배포의 주인. 비밀을 잃은 학교라 새로 준다.
      return { ok: true, state: 'public', index: pub.i, entry: { ...pub.e, ...info, checkedAt: ctx.now, secretHash: ctx.newSecretHash }, issueSecret: true };
    }
    // 같은 코드에 다른 주소가 이미 공개돼 있다: 보류(운영자 확인)
    const same = list.find(({ e }) => e.code === req.code && e.state === 'pending' && e.url === req.url);
    if (same) return { ok: true, state: 'pending', index: same.i, entry: { ...same.e, ...info, checkedAt: ctx.now, secretHash: ctx.newSecretHash }, issueSecret: true };
    if (list.filter(({ e }) => e.code === req.code && e.state === 'pending').length >= MAX_PENDING_PER_CODE) return { ok: false, error: 'busy' };
    return { ok: true, state: 'pending', index: null, entry: fresh({ state: 'pending', secretHash: ctx.newSecretHash }), issueSecret: true };
  }

  // 공개 항목이 없다: 공개로 올린다. 같은 코드의 해제 줄이나 같은 주소의 보류 줄이 있으면 그 줄을 다시 쓴다(시트가 늘지 않게).
  const reuse = list.find(({ e }) => e.code === req.code && (e.state === 'removed' || (e.state === 'pending' && e.url === req.url)));
  const entry = fresh({ state: 'public', secretHash: ctx.newSecretHash });
  return { ok: true, state: 'public', index: reuse ? reuse.i : null, entry, issueSecret: true };
}

// ---------- 해제 ----------
// 같은 코드의 공개·보류 항목 중 등록 비밀이 맞는 것을 해제로. { ok, index, entry } 또는 { ok: false, error: 'not_found'|'bad_secret' }
export function planUnregister(entries, code, secretHash, now) {
  const live = entries.map((e, i) => ({ e, i })).filter((x) => x.e && x.e.code === code && (x.e.state === 'public' || x.e.state === 'pending'));
  if (live.length === 0) return { ok: false, error: 'not_found' };
  const hit = live.find(({ e }) => hashMatches(secretHash, e.secretHash));
  if (!hit) return { ok: false, error: 'bad_secret' };
  return { ok: true, index: hit.i, entry: { ...hit.e, state: 'removed', checkedAt: now } };
}

// ---------- 보류 승인 (운영자 메뉴) ----------
// index 줄(보류)을 공개로, 같은 코드의 다른 공개 줄은 해제로. 결과: { ok, changes: [{ index, entry }] } 또는 { ok: false, error }
export function planApprove(entries, index, now) {
  const target = entries[index];
  if (!target) return { ok: false, error: 'not_found' };
  if (target.state !== 'pending') return { ok: false, error: 'not_pending' };
  if (entries.some((e) => e && e.state === 'public' && e.url === target.url && e.code !== target.code)) return { ok: false, error: 'url_taken' };
  const changes = [{ index, entry: { ...target, state: 'public', checkedAt: now } }];
  entries.forEach((e, i) => {
    if (e && i !== index && e.code === target.code && e.state === 'public') changes.push({ index: i, entry: { ...e, state: 'removed', checkedAt: now } });
  });
  return { ok: true, changes };
}

// 보류 줄 목록(운영자 메뉴 안내용): [{ row(시트 행 번호), code, name, region, url, other(같은 코드의 공개 주소) }]
export function pendingList(entries) {
  return entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e && e.state === 'pending')
    .map(({ e, i }) => ({ row: i + 2, code: e.code, name: e.name, region: e.region, url: e.url, other: (entries.find((x) => x && x.code === e.code && x.state === 'public') || {}).url || '' }));
}

// ---------- 빈도 제한 ----------
// action: 'write'(등록·해제) | 'neis'. 결과: [{ key, limit }] (캐시 계수 열쇠, 하루 단위)
export function rateKeys(action, code, ymd) {
  if (action === 'write') return [{ key: `RATE_W_${ymd}_${code}`, limit: RATE_LIMITS.writePerCode }, { key: `RATE_W_${ymd}`, limit: RATE_LIMITS.writeAll }];
  if (action === 'neis') return [{ key: `RATE_N_${ymd}`, limit: RATE_LIMITS.neisAll }];
  throw new Error('알 수 없는 제한 종류');
}

// 지금 셈(counts: key → 숫자 또는 null)으로 한 번 더 해도 되는지
export const rateAllowed = (keys, counts) => keys.every(({ key, limit }) => (Number(counts[key]) || 0) < limit);

// ---------- 검색 ----------
// 검색용 줄: 공개 항목만 [코드, 이름, 교육청, 학교급, 주소], 이름 순
export function buildIndex(entries) {
  return entries
    .filter((e) => e && e.state === 'public' && isWebAppUrl(e.url) && e.name !== '')
    .map((e) => [e.code, e.name, e.region, e.kind, e.url])
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
}

const squash = (s) => String(s).replace(/\s+/g, '').toLowerCase();

// q: 정리 전 검색어. 결과: { ok: true, schools: [{ code, name, region, kind, url }], more } 또는 { ok: false, error: 'bad_request' }
// 이름에 검색어가 들어 있으면(띄어쓰기 무시) 맞음. 이름이 검색어로 시작하는 학교 먼저, 그다음 짧은 이름, 이름·교육청 순. 최대 20개.
export function searchIndex(index, q, limit = SEARCH_LIMIT) {
  const norm = normalizeSearchQuery(q);
  if (norm === null) return { ok: false, error: 'bad_request' };
  const needle = squash(norm);
  const hits = [];
  for (const t of index) {
    const name = squash(t[1]);
    const at = name.indexOf(needle);
    if (at >= 0) hits.push({ t, starts: at === 0 ? 0 : 1, len: name.length });
  }
  hits.sort((a, b) => a.starts - b.starts || a.len - b.len || (a.t[1] < b.t[1] ? -1 : a.t[1] > b.t[1] ? 1 : 0) || (a.t[2] < b.t[2] ? -1 : a.t[2] > b.t[2] ? 1 : 0));
  return {
    ok: true,
    schools: hits.slice(0, limit).map(({ t }) => ({ code: t[0], name: t[1], region: t[2], kind: t[3], url: t[4] })),
    more: hits.length > limit,
  };
}

// ---------- 캐시 조각 ----------
export function utf8Bytes(s) {
  let n = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 검색 줄 배열을 JSON 조각 여러 개로 나눈다(각 조각 maxBytes 이하). 줄 하나가 maxBytes를 넘으면 그 줄은 버린다.
export function splitIndex(index, maxBytes = CACHE_CHUNK_BYTES) {
  const chunks = [];
  let cur = [];
  let size = 2; // '[]'
  for (const t of index) {
    const n = utf8Bytes(JSON.stringify(t)) + 1;
    if (n + 2 > maxBytes) continue;
    if (size + n > maxBytes && cur.length > 0) {
      chunks.push(JSON.stringify(cur));
      cur = [];
      size = 2;
    }
    cur.push(t);
    size += n;
  }
  if (cur.length > 0 || chunks.length === 0) chunks.push(JSON.stringify(cur));
  return chunks;
}

// 조각 글자 배열 → 검색 줄 배열. 하나라도 없거나 깨졌으면 null(시트에서 다시 만든다)
export function joinIndex(parts) {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const out = [];
  for (const p of parts) {
    if (typeof p !== 'string') return null;
    let arr;
    try {
      arr = JSON.parse(p);
    } catch (e) {
      return null;
    }
    if (!Array.isArray(arr)) return null;
    for (const t of arr) if (Array.isArray(t) && t.length === 5) out.push(t);
  }
  return out;
}

// ---------- NEIS (운영자 키로 학교 공식 정보) ----------
const NEIS_SCHOOL_INFO = 'https://open.neis.go.kr/hub/schoolInfo';

// 학교 코드 하나로 학교기본정보를 찾는 요청 (교육청 코드 없이). 키가 들어가므로 만든 곳 밖으로 내보내지 않는다.
export function buildSchoolByCodeUrl(key, code) {
  if (!isSchoolCode(code)) return null;
  return `${NEIS_SCHOOL_INFO}?KEY=${encodeURIComponent(key)}&Type=json&pIndex=1&pSize=5&SD_SCHUL_CODE=${code}`;
}

// 학교 이름으로 후보를 찾는 요청 (core/neis.js와 같은 주소, 최대 10곳)
export const buildNeisSearchUrl = (key, q) => buildSchoolSearchUrl(key, q);

// core/neis.js parseSchoolResponse의 학교 → 목록이 쓰는 모양
export const toCandidate = (s) => ({ code: s.school, name: s.name, region: s.officeName, kind: s.kind, address: s.address });

// NEIS 학교기본정보 응답 → { status: 'ok'|'empty'|'too_many'|'bad_key'|'error', schools: [{ code, name, region, kind, address }] }
export function parseNeisSchools(json) {
  const r = parseSchoolResponse(json);
  return { status: r.status, schools: r.schools.map(toCandidate) };
}

// ---------- 주간 시간표 중계 (2026-12-31 결정, core/neis-relay.js) ----------
// 공개 항목인 학교만 중계한다. index: buildIndex 결과. 결과: { code, kind } 또는 null(목록에 공개 등록돼 있지 않음)
export function publicSchool(index, code) {
  const t = Array.isArray(index) ? index.find((x) => Array.isArray(x) && x[0] === code) : null;
  return t ? { code: t[0], kind: String(t[3] ?? '') } : null;
}

// 시간표 중계 빈도 제한 열쇠(한 시간 단위, 캐시 계수). ms: 지금 시각
export const timetableRateKeys = (code, ms) => relayRateKeys(code, kstYmdh(ms));

// 학교기본정보 응답에서 그 학교의 교육청 코드. 못 찾으면 null
export function officeFromSchoolInfo(json, code) {
  const r = parseSchoolResponse(json);
  const s = r.status === 'ok' ? r.schools.find((x) => x.school === code) : null;
  return s ? s.office : null;
}
