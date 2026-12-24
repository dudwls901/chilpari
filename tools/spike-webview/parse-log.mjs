// 스파이크 #84 로그 분석: 시험 앱이 logcat에 남긴 박동(SpikeHB)·구간 표지(SpikeMark)·그려짐 콜백(SpikeVS)을
// 조건별 표로 만든다. 사용: node tools/spike-webview/parse-log.mjs <logcat 파일>
// 시각은 모두 기기의 elapsedRealtime(ms)이라 PC와 시계가 달라도 된다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 박동 간격이 이 값(ms)을 넘으면 "끊긴 구간"으로 센다(박동 주기는 1000ms). */
export const GAP_MS = 3000;

export function parseLog(text) {
  const beats = [];
  const marks = [];
  const vs = [];
  const notes = [];
  for (const line of text.split('\n')) {
    let m = line.match(/SpikeHB\s*:\s*t=(\d+) frame=(\S+) seq=(\d+) js=(\d+) raf=(\d+)/);
    if (m) {
      beats.push({ t: +m[1], frame: m[2], seq: +m[3], raf: +m[5] });
      continue;
    }
    m = line.match(/SpikeMark\s*:\s*t=(\d+) name=(\S+)/);
    if (m) {
      marks.push({ t: +m[1], name: m[2] });
      continue;
    }
    m = line.match(/SpikeVS\s*:\s*tag=(\S+) id=(\d+) latency=(\d+) t=(\d+)/);
    if (m) {
      vs.push({ tag: m[1], id: +m[2], latency: +m[3], t: +m[4] });
      continue;
    }
    m = line.match(/SpikeLog\s*:\s*(.*)$/);
    if (m) notes.push(m[1].trim());
  }
  return { beats, marks, vs, notes };
}

/** `begin:X` ~ `end:X` 표지 쌍을 구간으로 만든다. */
export function windows(marks) {
  const open = new Map();
  const out = [];
  for (const mk of marks) {
    const m = mk.name.match(/^(begin|end):(.+)$/);
    if (!m) continue;
    if (m[1] === 'begin') open.set(m[2], mk.t);
    else if (open.has(m[2])) {
      out.push({ name: m[2], start: open.get(m[2]), end: mk.t });
      open.delete(m[2]);
    }
  }
  return out;
}

function median(xs) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** 구간 안 한 프레임의 박동 통계. 구간 처음~첫 박동, 마지막 박동~구간 끝도 간격으로 본다. */
export function stats(beats, frame, start, end) {
  const ts = beats.filter((b) => b.frame === frame && b.t >= start && b.t <= end).map((b) => b.t).sort((a, b) => a - b);
  const durationS = Math.round((end - start) / 1000);
  if (ts.length === 0) {
    return { frame, durationS, count: 0, expected: durationS, median: null, max: end - start, gaps: 1, gapMs: end - start };
  }
  const intervals = [];
  for (let i = 1; i < ts.length; i++) intervals.push(ts[i] - ts[i - 1]);
  const edges = [ts[0] - start, end - ts[ts.length - 1]];
  const all = [...intervals, ...edges];
  const gapList = all.filter((x) => x > GAP_MS);
  return {
    frame,
    durationS,
    count: ts.length,
    expected: durationS,
    median: median(intervals),
    max: Math.max(...all),
    gaps: gapList.length,
    gapMs: gapList.reduce((a, b) => a + b, 0),
  };
}

export function frames(beats) {
  return [...new Set(beats.map((b) => b.frame))].sort();
}

export function toMarkdown(parsed) {
  const { beats, marks, vs, notes } = parsed;
  const lines = [];
  lines.push('| 조건 | 프레임 | 구간(초) | 박동 수 | 간격 중앙값(ms) | 최대 간격(ms) | 끊긴 구간 수 | 끊긴 합계(ms) |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const fs = frames(beats);
  for (const w of windows(marks)) {
    for (const f of fs) {
      const s = stats(beats, f, w.start, w.end);
      lines.push(`| ${w.name} | ${f} | ${s.durationS} | ${s.count} | ${s.median ?? '-'} | ${s.max} | ${s.gaps} | ${s.gapMs} |`);
    }
  }
  const vsLines = vs.filter((v) => v.tag !== 'tick');
  const ticks = vs.filter((v) => v.tag === 'tick');
  lines.push('');
  lines.push(`그려짐 콜백(grow/shrink/manual): ${vsLines.map((v) => `${v.tag}=${v.latency}ms`).join(', ') || '없음'}`);
  if (ticks.length) {
    lines.push(`10초 주기 콜백: ${ticks.length}회 응답, 지연 중앙값 ${median(ticks.map((v) => v.latency))}ms, 최대 ${Math.max(...ticks.map((v) => v.latency))}ms`);
  }
  const keep = notes.filter((n) => /sees Native|does NOT|eval |FAILED|restarted|onCreate|onDestroy|attached/.test(n));
  if (keep.length) {
    lines.push('');
    lines.push('참고 로그:');
    for (const n of keep) lines.push(`- ${n}`);
  }
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error('사용: node tools/spike-webview/parse-log.mjs <logcat 파일>');
    process.exit(2);
  }
  console.log(toMarkdown(parseLog(readFileSync(file, 'utf8'))));
}
