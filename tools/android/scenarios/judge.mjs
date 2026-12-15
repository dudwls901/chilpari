// 시나리오 판정 (이슈 #69, docs/spec-poc2.md 3-9·5-3). 가짜 서버가 받은 보고 기록과 화면 관찰로 합격을 정한다.
// 환경에 의존하지 않는 순수 함수라 Node 시험이 표로 확인한다.
//
// 입력
//   calls:        [{ key, tail, title, expect, expiredAtMs?, closedAtMs? }]
//                 key: 시나리오가 부르는 이름, tail: 가짜 서버 호출 ID의 마지막 8자(보고 기록의 `tail`),
//                 title: 화면(DOM)에 나와야 할 가명 글자, expect: 'full'(수신+표시) | 'received'(수신은 필수, 표시는 선택) |
//                 'received_only'(수신만, 표시·화면 노출 금지) | 'none'(보고 없음, 화면 노출 금지),
//                 screenOnAtMs: 이 시각 전의 DISPLAYED는 실패(화면 꺼짐 구간),
//                 expiredAtMs: 이 시각 뒤에는 만료된 호출(보고도 표시도 없어야 한다), closedAtMs: 자동 닫힘·터치로 닫힌 것을 본 시각
//   reports:      가짜 서버 `/admin/reports`의 기록 [{ n, wallMs, id, tail, stage, displayState, outcome }]
//   observations: 화면 관찰 [{ wallMs, key, visible }] (visible: 이 호출의 글자가 화면에 보였나)
// 출력: { ok, violations: [{ rule, key, detail }] }
//
// 규칙(이슈 완료 기준): DISPLAYED가 화면 확인 없이 기록된 경우, 같은 호출·같은 단계의 보고가 성공 뒤에 또 있는 경우,
// 만료 호출이 보고·표시된 경우, 자동 닫힘·터치 뒤 서버에 보고가 생긴 경우는 실패다. 기대한 보고가 없는 것도 실패다.

export const STAGES = Object.freeze(['RECEIVED', 'DISPLAYED']);
export const DISPLAY_WINDOW_BEFORE_MS = 3000; // DISPLAYED 보고 직전까지의 관찰도 인정(관찰 주기 여유)
export const DISPLAY_WINDOW_AFTER_MS = 22000; // 자동 닫힘(20초) 전까지
export const CLOSE_GRACE_MS = 300;

const isOk = (r) => typeof r.outcome === 'string' && r.outcome.startsWith('ok:');

export function judge({ calls = [], reports = [], observations = [] }) {
  const violations = [];
  const add = (rule, key, detail) => violations.push({ rule, key: key ?? null, detail });
  const byTail = new Map(calls.map((c) => [c.tail, c]));

  for (const r of reports) {
    if (!STAGES.includes(r.stage)) add('unknown_stage', null, `알 수 없는 단계 ${r.stage}`);
    if (!byTail.has(r.tail)) add('unknown_call', null, `시나리오가 모르는 호출의 보고(${r.stage})`);
  }

  for (const c of calls) {
    const mine = reports.filter((r) => r.tail === c.tail).sort((a, b) => a.n - b.n);
    const obs = observations.filter((o) => o.key === c.key);

    // 호출 ID마다 단계별로 한 번만: 성공한 보고가 있은 뒤에 같은 단계의 보고가 또 있으면 안 된다(실패한 시도의 재시도는 허용).
    for (const stage of STAGES) {
      const st = mine.filter((r) => r.stage === stage);
      const firstOk = st.findIndex(isOk);
      if (firstOk >= 0 && st.length > firstOk + 1) add('duplicate_report', c.key, `${stage} 성공 뒤에 같은 보고가 ${st.length - firstOk - 1}번 더 있다`);
    }

    // 화면 확인 없는 DISPLAYED: 이 호출의 글자가 보이는 관찰이 DISPLAYED 시각 근처에 있어야 한다.
    for (const d of mine.filter((r) => r.stage === 'DISPLAYED')) {
      const seen = obs.some((o) => o.visible && o.wallMs >= d.wallMs - DISPLAY_WINDOW_BEFORE_MS && o.wallMs <= d.wallMs + DISPLAY_WINDOW_AFTER_MS);
      if (!seen) add('displayed_without_screen', c.key, 'DISPLAYED가 기록됐지만 그 시각 근처에 화면에서 호출 글자가 관찰되지 않았다');
    }

    // 기대한 보고
    const stages = new Set(mine.filter(isOk).map((r) => r.stage));
    if (c.expect === 'full') {
      for (const s of STAGES) if (!stages.has(s)) add('missing_report', c.key, `${s} 보고가 성공으로 기록되지 않았다`);
    } else if (c.expect === 'received') {
      // 수신은 있어야 하고, 표시는 있어도 되지만 화면이 켜진 뒤여야 한다(아래 screenOnAtMs 규칙)
      if (!stages.has('RECEIVED')) add('missing_report', c.key, 'RECEIVED 보고가 성공으로 기록되지 않았다');
    } else if (c.expect === 'received_only') {
      if (!stages.has('RECEIVED')) add('missing_report', c.key, 'RECEIVED 보고가 성공으로 기록되지 않았다');
      if (mine.some((r) => r.stage === 'DISPLAYED')) add('displayed_not_allowed', c.key, '표시할 수 없는 상황인데 DISPLAYED가 기록됐다');
    } else if (c.expect === 'none') {
      if (mine.length > 0) add('report_not_allowed', c.key, `보고가 없어야 하는데 ${mine.length}건 기록됐다`);
    }
    if ((c.expect === 'none' || c.expect === 'received_only') && obs.some((o) => o.visible)) add('shown_not_allowed', c.key, '보여서는 안 되는 호출이 화면에 보였다');

    // 화면이 꺼져 있는 동안에는 DISPLAYED가 없다(screenOnAtMs: 화면이 켜진 시각)
    if (typeof c.screenOnAtMs === 'number') {
      for (const d of mine.filter((r) => r.stage === 'DISPLAYED')) {
        if (d.wallMs < c.screenOnAtMs) add('displayed_while_screen_off', c.key, '화면이 꺼져 있는 동안 DISPLAYED가 기록됐다');
      }
    }

    // 만료 호출
    if (typeof c.expiredAtMs === 'number') {
      if (mine.some((r) => r.wallMs > c.expiredAtMs)) add('expired_reported', c.key, '만료된 뒤에 이 호출의 보고가 생겼다');
      if (obs.some((o) => o.visible && o.wallMs > c.expiredAtMs)) add('expired_shown', c.key, '만료된 뒤에 이 호출이 화면에 보였다');
    }

    // 자동 닫힘·터치 뒤에는 보고가 없다(보고 경로 자체가 없다)
    if (typeof c.closedAtMs === 'number') {
      const late = mine.filter((r) => r.wallMs > c.closedAtMs + CLOSE_GRACE_MS);
      if (late.length > 0) add('report_after_close', c.key, `닫힌 뒤에 ${late.map((r) => r.stage).join(',')} 보고가 생겼다`);
    }
  }
  return { ok: violations.length === 0, violations };
}

// 폴링이 이어졌는지 같은 숫자 판정(서버가 센 boardPoll 수의 증가)
export function pollsContinued(before, after, minDelta) {
  return Number.isFinite(before) && Number.isFinite(after) && after - before >= minDelta;
}
