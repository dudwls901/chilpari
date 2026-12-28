// U1 서버: 예약 호출 (2026-12-27 결정, docs/design-scheduled-call.md). 공개 함수는 늘리지 않는다:
//   - 예약하기: sendCall(열쇠, { ...호출, at: { period: N } | { time: 'HH:MM' } })
//   - 취소: sendCall(열쇠, { action: 'cancel', id, sender }) (예약한 선생님 이름과 같을 때만)
//   - 예약 목록·상태: getCallStatuses(열쇠, ids) 응답의 scheduled, 그리고 calls 안의 SCHEDULED / CANCELED
// 저장: Script Properties에 한 건에 키 하나(SCHED_<호출ID>, JSON). 시트 탭·열은 늘리지 않는다. 운영자 쪽으로 나가지 않는다.
// 풀어 주기(시각이 된 예약을 호출 시트에 보통 호출로 쓰기): 새 트리거 없이, 보드 폴링·교사 상태 조회·정리 작업(1시간마다) 중 먼저 온 것이 한다.
//   보드 폴링이 Script Properties를 매번 읽지 않도록 가장 이른 예약 시각을 캐시 SCHED_NEXT에 둔다('none'이면 예약 없음).
//   순번은 풀어 줄 때 정하므로(appendRecord_) 보드 커서보다 크다. 상태 판단·만료는 core/schedule.js(schedule_)가 한다.
// 규칙
// - 쓰기(예약·취소·풀어 주기)는 sendCall·boardReport와 같은 스크립트 잠금 안에서 한다.
// - 풀어 주기는 보드 폴링을 막지 않는다: 시각이 된 예약이 있을 때만 잠금을 짧게 기다리고, 실패하면 다음 폴링에 맡긴다. 어떤 실패도 던지지 않는다.
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

const SCHED_NEXT_CACHE = 'SCHED_NEXT';
const SCHED_NEXT_TTL_SEC = 21600;
const SCHED_RELEASE_WAIT_MS = 3000;

// 모든 예약(기다리는 것 + 취소 표시). 깨진 값은 건너뛴다.
function readSchedule_() {
  const props = PropertiesService.getScriptProperties();
  const out = [];
  for (const key of props.getKeys()) {
    if (schedule_.idFromKey(key) === null) continue;
    const e = schedule_.parseEntry(key, props.getProperty(key));
    if (e !== null) out.push(e);
  }
  return out;
}

function putScheduleNext_(entries) {
  try {
    const next = schedule_.nextAt(entries);
    CacheService.getScriptCache().put(SCHED_NEXT_CACHE, next === null ? schedule_.NEXT_NONE : next, SCHED_NEXT_TTL_SEC);
  } catch (e) {
    // 캐시가 없으면 다음 폴링이 Script Properties를 읽어 다시 채운다
  }
}

function cachedScheduleNext_() {
  try {
    return CacheService.getScriptCache().get(SCHED_NEXT_CACHE);
  } catch (e) {
    return null;
  }
}

// 잠금 안에서 불러야 한다. 시각이 된 예약을 호출 시트에 쓰고 키를 지운다. 오래된 취소 표시도 지운다. 돌려주는 값: 풀어 준 수
function releaseDueLocked_(sheet, entries) {
  const now = nowIso_();
  const plan = schedule_.planDue(entries, now, config_.CONFIG);
  const props = PropertiesService.getScriptProperties();
  let lastSeq = 0;
  plan.release.forEach((entry) => {
    const record = appendRecord_(sheet, (seq) => schedule_.releaseRecord(entry, { seq: seq, now: nowIso_(), config: config_.CONFIG }));
    props.deleteProperty(schedule_.entryKey(entry.id)); // 시트에 쓴 뒤에 지운다(실패하면 다음에 다시 시도한다. 같은 ID가 두 번 쓰이지 않게 아래에서 거른다)
    lastSeq = record.seq;
  });
  plan.drop.forEach((key) => props.deleteProperty(key));
  if (lastSeq > 0) {
    try {
      CacheService.getScriptCache().put('LAST_SEQ', String(lastSeq), 21600);
    } catch (e) {
      // 캐시는 보드가 시트를 덜 읽기 위한 값이다
    }
  }
  const releasedIds = new Set(plan.release.map((e) => e.id));
  const dropped = new Set(plan.drop);
  putScheduleNext_(entries.filter((e) => !releasedIds.has(e.id) && !dropped.has(schedule_.entryKey(e.id))));
  return plan.release.length;
}

// 보드 폴링·교사 상태 조회가 부른다. 캐시를 보고 시각이 된 예약이 있을 때만 잠그고 풀어 준다. 어떤 실패도 던지지 않는다.
function releaseScheduleIfDue_() {
  try {
    const now = nowIso_();
    const cached = cachedScheduleNext_();
    if (!schedule_.mayBeDue(cached, now)) return 0;
    if (cached === null) {
      // 캐시가 비었다: 잠그지 않고 읽어 다시 채운다. 시각이 된 것이 없으면 여기서 끝
      const entries = readSchedule_();
      putScheduleNext_(entries);
      if (schedule_.planDue(entries, now, config_.CONFIG).release.length === 0) return 0;
    }
    return releaseScheduleLocked_(SCHED_RELEASE_WAIT_MS);
  } catch (e) {
    console.error('예약 풀어 주기 실패');
    return 0;
  }
}

// 잠그고 다시 읽은 뒤 풀어 준다 (정리 작업은 캐시를 보지 않고 바로 부른다). 잠금을 못 얻으면 0
function releaseScheduleLocked_(waitMs) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
  if (sheet === null) return 0;
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(waitMs);
  } catch (e) {
    return 0;
  }
  try {
    const entries = readSchedule_(); // 잠금 안에서 다시 읽는다(다른 폴링이 먼저 풀었을 수 있다)
    const due = schedule_.planDue(entries, nowIso_(), config_.CONFIG);
    if (due.release.length === 0 && due.drop.length === 0) {
      putScheduleNext_(entries);
      return 0;
    }
    // 이미 시트에 같은 ID가 있으면(지난번에 쓰고 키를 못 지웠다) 다시 쓰지 않고 키만 지운다
    const fresh = entries.filter((e) => {
      if (!due.release.some((d) => d.id === e.id) || findCallRow_(sheet, e.id) === -1) return true;
      PropertiesService.getScriptProperties().deleteProperty(schedule_.entryKey(e.id));
      return false;
    });
    return releaseDueLocked_(sheet, fresh);
  } finally {
    lock.releaseLock();
  }
}

// 정리 작업(1시간마다)이 부른다: 보드도 교사 화면도 없을 때 남은 예약을 풀어 준다(이미 늦었으면 만료로 쓴다).
function releaseScheduleForCleanup_() {
  try {
    return releaseScheduleLocked_(LOCK_WAIT_MS);
  } catch (e) {
    console.error('예약 정리 실패');
    return 0;
  }
}

// sendCall이 부른다(열쇠·요청 검사를 마친 뒤). value: validateCallRequest의 값, at: 요청의 at
// 응답: { ok: true, call: { id, status: 'SCHEDULED', at, label, createdAt(=at), expiresAt }, scheduled } 또는 { ok: false, error }
function scheduleCall_(value, at) {
  const now = nowIso_();
  const bells = schedule_.bellsFromStored(PropertiesService.getScriptProperties().getProperty(BELL_KEY));
  const resolved = schedule_.resolveAt(at, now, bells);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    const entries = readSchedule_();
    if (schedule_.pendingCount(entries) >= schedule_.MAX_PENDING) return { ok: false, error: 'too_many_scheduled' };
    const entry = schedule_.buildEntry({ value: value, id: callRecord_.makeCallId(Utilities.getUuid()), resolved: resolved, now: now });
    PropertiesService.getScriptProperties().setProperty(schedule_.entryKey(entry.id), schedule_.serializeEntry(entry));
    const all = entries.concat([entry]);
    putScheduleNext_(all);
    const expiresAt = new Date(Date.parse(entry.at) + config_.CONFIG.CALL_TTL_SEC * 1000).toISOString();
    return { ok: true, call: { id: entry.id, status: schedule_.SCHEDULE_STATUS.SCHEDULED, at: entry.at, label: entry.label, createdAt: entry.at, expiresAt: expiresAt }, scheduled: schedule_.teacherList(all), ...apiVersionField_() };
  } finally {
    lock.releaseLock();
  }
}

// sendCall(열쇠, { action: 'cancel', id, sender }). 2026-12-27 사용자 결정: 교사용 웹에서 지금 고른 선생님(sender)이
// 예약한 선생님과 같을 때만 취소한다(schedule_.isOwnSchedule). 가입이 없으므로 인증이 아니라 실수 막기다.
// 응답: { ok: true, canceled: id, scheduled } 또는 { ok: false, error: bad_id | bad_sender | not_found | already_sent | not_owner | busy }
function cancelScheduledCall_(id, sender) {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return { ok: false, error: 'bad_id' };
  if (schedule_.normalizeSender(sender) === '') return { ok: false, error: 'bad_sender' };
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(schema_.SHEET_NAMES.CALLS);
  if (sheet === null) return { ok: false, error: 'not_ready' };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try {
    let entries = readSchedule_();
    // 시각이 된 것은 먼저 풀어 준다: 그 예약이었다면 이미 보낸 것이다
    if (schedule_.planDue(entries, nowIso_(), config_.CONFIG).release.length > 0) {
      releaseDueLocked_(sheet, entries);
      entries = readSchedule_();
    }
    const entry = entries.filter((e) => e.id === id)[0];
    if (!entry) return { ok: false, error: findCallRow_(sheet, id) === -1 ? 'not_found' : 'already_sent' };
    if (entry.canceled) return { ok: false, error: 'not_found' };
    if (!schedule_.isOwnSchedule(entry, sender)) return { ok: false, error: 'not_owner' };
    const canceled = schedule_.cancelEntry(entry);
    PropertiesService.getScriptProperties().setProperty(schedule_.entryKey(id), schedule_.serializeEntry(canceled));
    const all = entries.map((e) => (e.id === id ? canceled : e));
    putScheduleNext_(all);
    return { ok: true, canceled: id, scheduled: schedule_.teacherList(all), ...apiVersionField_() };
  } finally {
    lock.releaseLock();
  }
}

// getCallStatuses가 부른다: 호출 시트에 없던 ID의 예약 상태와 예약 목록. 예약이 하나도 없다고 캐시가 말하고 모든 ID를 시트에서 찾았으면 읽지 않는다.
// 돌려주는 값: { calls: [{ id, status, at }], scheduled: [...] }. 읽지 못하면 빈 값
function scheduleView_(missingIds) {
  try {
    if (missingIds.length === 0 && cachedScheduleNext_() === schedule_.NEXT_NONE) return { calls: [], scheduled: [] };
    const entries = readSchedule_();
    return { calls: schedule_.scheduledStatuses(entries, missingIds), scheduled: schedule_.teacherList(entries) };
  } catch (e) {
    return { calls: [], scheduled: [] };
  }
}
