// 대기 화면 맨 위 "오늘 하루" 진행 막대 (2026-12-31 사용자 결정, docs/design-board-pages.md 4장).
// 사용자 원문: "최상단에는 그냥 오늘 시작 시간부터 집에가는시간까지 막대바로 진행률을 표시".
// 시작 = 1교시 시작, 끝 = 오늘 마지막 교시 끝(하교). 칸은 수업·쉬는 시간·점심으로 나누고, 길이는 분에 비례한다.
// 종 시간(boardInfo.bells, 시트 메뉴 `교시 시간 설정`)이 없거나 오늘 수업이 없으면(주말·방학) null: 막대를 숨긴다.
import { parseBells } from './board-view.js';

const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

// 남은 분 → '5시간 10분' | '40분' | '1시간'
export function durationText(min) {
  const m = Math.max(0, Math.ceil(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}분`;
  return r === 0 ? `${h}시간` : `${h}시간 ${r}분`;
}

// 오늘의 칸들: [{ kind: 'class'|'break'|'lunch', start, end }] (분). count: 오늘 수업이 있는 교시 수
export function daySegments(bells, count) {
  const b = parseBells(bells);
  if (!b || !Number.isInteger(count) || count < 1) return null;
  const ps = b.periods.slice(0, Math.min(count, b.periods.length));
  const out = [];
  for (let i = 0; i < ps.length; i++) {
    out.push({ kind: 'class', start: ps[i].start, end: ps[i].end });
    if (i === ps.length - 1) break;
    const gs = ps[i].end;
    const ge = ps[i + 1].start;
    if (ge <= gs) continue;
    const l = b.lunch;
    if (l && l.start < ge && l.end > gs) {
      // 점심이 이 쉬는 틈과 겹친다: 앞 쉬는 시간 · 점심 · 뒤 쉬는 시간으로 나눈다(겹치는 만큼만 점심)
      const ls = Math.max(gs, l.start);
      const le = Math.min(ge, l.end);
      if (ls > gs) out.push({ kind: 'break', start: gs, end: ls });
      out.push({ kind: 'lunch', start: ls, end: le });
      if (ge > le) out.push({ kind: 'break', start: le, end: ge });
    } else {
      out.push({ kind: 'break', start: gs, end: ge });
    }
  }
  return out;
}

// 막대 하나의 모양. input: { bells, count (todayPlan의 교시 수), nowMin (하루 중 분, 소수 가능) }
// 돌려줌: null(숨김) 또는 { pct (0~100 정수), startText, endText, phase: 'before'|'day'|'after', label, rem,
//   segments: [{ kind, weight (분), fill (0~1) }] }
export function dayBar({ bells, count, nowMin }) {
  const segs = daySegments(bells, count);
  if (!segs || segs.length === 0 || typeof nowMin !== 'number' || !Number.isFinite(nowMin)) return null;
  const start = segs[0].start;
  const end = segs[segs.length - 1].end;
  const total = end - start;
  if (!(total > 0)) return null;
  const t = Math.min(Math.max(nowMin, start), end);
  const pct = Math.floor(((t - start) / total) * 100);
  const segments = segs.map((s) => ({ kind: s.kind, weight: s.end - s.start, fill: Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start))) }));
  let phase = 'day';
  let rem = `하교까지 ${durationText(end - nowMin)}`;
  if (nowMin < start) { phase = 'before'; rem = `시작까지 ${durationText(start - nowMin)}`; }
  else if (nowMin >= end) { phase = 'after'; rem = '오늘 수업 끝 · 하교'; }
  return { pct, startText: hm(start), endText: hm(end), phase, label: `오늘 하루 ${pct}%`, rem, segments };
}
