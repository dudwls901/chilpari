// 데이터 이전 ① 담당자 바꾸기의 상황 판단 (docs/design-handover.md 3장, 10장 1단계).
// 같은 시트의 주인이 바뀌면 데이터는 그대로이고, "누구 계정으로 실행되는가" 둘만 새 주인으로 옮기면 된다: 웹앱 배포와 정리 작업 트리거.
// 이 파일은 그 판단(주인 바뀜 / 옮김 상태 / 보통)과 실행 계정 확인값(RUN_AS_PROBE)의 모양, 화면 문구를 담은 순수 함수다.
//
// 규칙 (절대 규칙 2)
// - 계정은 이메일이 아니라 해시로만 비교한다: SHA-256('chilpari-runas|<스크립트 ID>|<소문자 이메일>')의 16진수.
//   해시는 이 학교의 Script Properties(RUN_AS_HASH, RUN_AS_PROBE)에만 두고, 응답·창·로그·개발자 쪽 어디에도 내보내지 않는다.
//   스크립트 ID를 섞어 다른 학교 서버의 해시와 맞대어 볼 수 없게 한다.
// - 웹앱의 ?page=listcheck&o=1은 시트 메뉴가 먼저 적어 둔 확인값(기한 안, 아직 답이 없음)이 있을 때만 해시를 적는다.
//   그래서 바깥에서 아무 값으로 불러도 Script Properties가 바뀌지 않는다. 응답 본문은 지금과 같다(해시를 싣지 않는다).

export const RUN_AS_PROBE_SEC = 300; // 확인값 기한 5분 (설계 3-4)
export const RUN_AS_SEEN_SEC = 3600; // 웹앱이 자기 실행 계정 해시를 다시 적는 간격(캐시). 바뀐 때만 Script Properties에 쓴다
const NONCE_RE = /^[0-9a-f]{32}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

export const isRunAsHash = (s) => typeof s === 'string' && HASH_RE.test(s);

// 해시에 넣을 글. 이메일이 비면(단순 트리거 등에서 구글이 이메일을 주지 않을 때) null
export function runAsDigestInput(scriptId, email) {
  const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (e === '' || e.indexOf('@') < 1 || typeof scriptId !== 'string' || scriptId === '') return null;
  return 'chilpari-runas|' + scriptId + '|' + e;
}

// ---- 확인값 RUN_AS_PROBE ----
// 모양: '<확인값 32자>|<기한 ms>' (메뉴가 적음, 답 기다림) → '<확인값>|<기한 ms>|<해시>' (웹앱이 답함)

export function probePending(nonce, nowMs) {
  if (!NONCE_RE.test(String(nonce)) || !Number.isFinite(nowMs)) return null;
  return nonce + '|' + (nowMs + RUN_AS_PROBE_SEC * 1000);
}

// 결과 { nonce, exp, hash(답이 없으면 null) } 또는 null(모양 틀림·기한 지남)
export function parseProbe(raw, nowMs) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const parts = raw.split('|');
  if (parts.length < 2 || parts.length > 3 || !NONCE_RE.test(parts[0]) || !/^\d{1,16}$/.test(parts[1])) return null;
  const exp = Number(parts[1]);
  if (!(nowMs <= exp)) return null;
  if (parts.length === 3 && !HASH_RE.test(parts[2])) return null;
  return { nonce: parts[0], exp, hash: parts.length === 3 ? parts[2] : null };
}

// 웹앱(배포한 사람으로 실행)이 ?page=listcheck&n=…&o=1을 받았을 때 새로 적을 값. 적지 않을 때는 null
// (기다리는 확인값이 없음, 다른 확인값, 기한 지남, 이미 답함, 해시 모양 틀림)
export function probeAnswer(raw, paramNonce, hash, nowMs) {
  const p = parseProbe(raw, nowMs);
  if (p === null || p.hash !== null || typeof paramNonce !== 'string' || paramNonce !== p.nonce || !HASH_RE.test(String(hash))) return null;
  return p.nonce + '|' + p.exp + '|' + hash;
}

// ---- 상황 판단 ----
// facts = {
//   moved: 옮김 상태(MOVED_TO가 있음, 설계 4-3. 4단계 전에는 늘 false),
//   ownerKnown: 시트 주인을 알았나(공유 드라이브 파일은 주인이 없다 → false),
//   isOwner: 지금 이 사람이 시트 주인인가,
//   myHash: 지금 이 사람의 해시(모르면 null),
//   runAsHash: 웹앱이 실행되는 계정의 해시(방금 확인했거나 마지막으로 안 값, 모르면 null),
// }
// 결과
//   'moved'          옮김 상태(②의 옛 서버)
//   'owner_changed'  이 사람이 주인(또는 주인이 없는 공유 드라이브의 편집자)인데 웹앱은 다른 계정으로 돈다 → 마무리하기
//   'normal'         웹앱이 이 사람 계정으로 돈다, 또는 이 사람은 주인이 아닌 편집자(옛 담당자 등)
//   'unknown'        웹앱 실행 계정이나 이 사람의 계정을 모른다(웹앱 주소를 확인하지 못함 등)
export function judgeSituation(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  if (f.moved === true) return 'moved';
  if (!isRunAsHash(f.myHash) || !isRunAsHash(f.runAsHash)) return 'unknown';
  if (f.myHash === f.runAsHash) return 'normal';
  const incharge = f.ownerKnown === true ? f.isOwner === true : f.ownerKnown === false;
  return incharge ? 'owner_changed' : 'normal';
}

// 시트를 열 때(단순 트리거 onOpen) 오른쪽 아래 알림을 띄울까. 시트 주인에게만 띄운다(편집자마다 뜨지 않게, 설계 3-4).
// 공유 드라이브(주인 없음)는 `데이터 이전` 창에서만 보인다. 외부 요청 없이 마지막으로 안 실행 계정 해시(RUN_AS_HASH)만 본다
export function needsOwnerNotice(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  return f.ownerKnown === true && f.isOwner === true && judgeSituation(f) === 'owner_changed';
}

export const OWNER_NOTICE = Object.freeze({
  title: '담당자가 바뀌었습니다',
  message: '칠팔이를 선생님 계정으로 이어서 쓰려면 칠팔이 > 데이터 이전 > [마무리하기]를 눌러 주세요. 이전 담당 선생님이 시트에서 빠지기 전에 해야 합니다.',
});

// ---- 마무리하기 화면 (설계 3-5, 7장 새 주인 쪽) ----
// facts = { trigger: 이 사람의 정리 작업 트리거가 있나, runAs: 'mine'|'other'|'unknown', webapp: 웹앱 주소를 확인했나 }
// 결과 { done, lines: [{ ok, text }], message }
export function ownerFinishView(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  const lines = [
    f.trigger === true
      ? { ok: true, text: '정리 작업을 선생님 계정으로 준비했습니다.' }
      : { ok: false, text: '정리 작업을 아직 준비하지 못했습니다. 창을 닫고 칠팔이 > 데이터 이전을 다시 열어 주세요.' },
    f.runAs === 'mine'
      ? { ok: true, text: '웹앱이 선생님 계정으로 돌아갑니다. 주소는 그대로입니다.' }
      : f.webapp === false || f.runAs === 'unknown'
        ? { ok: false, text: '웹앱 주소를 확인하지 못했습니다. 아래 순서로 옮긴 뒤 [확인]을 눌러 주세요.' }
        : { ok: false, text: '웹앱은 아직 이전 담당 선생님 계정으로 돌아갑니다. [옮기기 페이지 열기]로 옮겨 주세요.' },
  ];
  const done = f.trigger === true && f.runAs === 'mine';
  return {
    done,
    lines,
    message: done ? '모두 선생님 계정으로 옮겨졌습니다. 이제 이전 담당 선생님은 시트에서 빠져도 됩니다.' : '',
  };
}

// 업데이트 페이지가 막힐 때 손으로 하는 순서(설계 3-2 (c)). 새 버전을 새 주인이 만들어야 한다
export const OWNER_MANUAL_STEPS = Object.freeze([
  '시트 메뉴 확장 프로그램 > Apps Script를 엽니다.',
  '오른쪽 위 배포 > 배포 관리를 누릅니다.',
  '웹 앱 배포를 고르고 연필(수정) 단추를 누릅니다.',
  '버전에서 "새 버전"을 고르고 [배포]를 누릅니다. 주소는 바뀌지 않습니다.',
  '처음이면 구글 권한 승인 창이 뜹니다. 선생님 계정으로 허용해 주세요.',
]);
