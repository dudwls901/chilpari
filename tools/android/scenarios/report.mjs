// 시나리오 결과표 (이슈 #69): 대상별 result.json들을 모아 `report.md`(시나리오 x 대상 표)를 만든다.
// 순수 함수(renderReport)는 Node 시험이 확인한다. 표에는 'Android 15 폰', 'A11 에뮬레이터'처럼 이름만 쓴다(일련번호·모델명 없음).
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argv, exit, stderr, stdout } from 'node:process';

const cell = (r) => (r ? r.status : '-');

// results: [{ label, api, targets..., scenarios: [{ id, name, status: PASS|FAIL|SKIP, seconds, checks:[{name, ok, detail}], notes:[], skipReason }] }]
export function renderReport(results) {
  const ids = [...new Set(results.flatMap((r) => r.scenarios.map((s) => s.id)))].sort((a, b) => a - b);
  const names = new Map(results.flatMap((r) => r.scenarios.map((s) => [s.id, s.name])));
  const lines = [];
  lines.push('# 기기·에뮬레이터 시나리오 결과', '');
  lines.push(`| 시나리오 | ${results.map((r) => r.label).join(' | ')} |`);
  lines.push(`|---|${results.map(() => '---').join('|')}|`);
  for (const id of ids) {
    lines.push(`| ${id}. ${names.get(id)} | ${results.map((r) => cell(r.scenarios.find((s) => s.id === id))).join(' | ')} |`);
  }
  lines.push('');
  for (const r of results) {
    lines.push(`## ${r.label}${r.api ? ` (API ${r.api})` : ''}`, '');
    if (r.error) lines.push(`대상을 끝까지 돌리지 못했다: ${r.error}`, '');
    for (const s of r.scenarios) {
      lines.push(`### ${s.id}. ${s.name}: ${s.status}${s.seconds !== undefined ? ` (${s.seconds}초)` : ''}`, '');
      if (s.skipReason) lines.push(`- 건너뜀: ${s.skipReason}`);
      for (const c of s.checks ?? []) lines.push(`- ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
      for (const n of s.notes ?? []) lines.push(`- 참고: ${n}`);
      if (s.error) lines.push(`- 오류로 중단: ${s.error}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

export function summarize(results) {
  let pass = 0, fail = 0, skip = 0;
  for (const r of results) for (const s of r.scenarios) { if (s.status === 'PASS') pass++; else if (s.status === 'FAIL') fail++; else skip++; }
  return { pass, fail, skip, targetErrors: results.filter((r) => r.error).length };
}

export function collect(outDir) {
  const results = [];
  for (const d of readdirSync(outDir).sort()) {
    const f = join(outDir, d, 'result.json');
    if (existsSync(f)) results.push(JSON.parse(readFileSync(f, 'utf8')));
  }
  // 폰 -> A11 -> A13 순서(plan.mjs의 순서와 같다)
  results.sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9));
  return results;
}

if (fileURLToPath(import.meta.url) === argv[1]) {
  const outDir = argv[2];
  if (!outDir || !existsSync(outDir)) { stderr.write('사용: node report.mjs <결과 폴더>\n'); exit(2); }
  const results = collect(outDir);
  writeFileSync(join(outDir, 'report.md'), renderReport(results) + '\n');
  const s = summarize(results);
  stdout.write(renderReport(results).split('\n').slice(0, 3 + 12 + results.length).join('\n') + '\n');
  stdout.write(`\n통과 ${s.pass}, 실패 ${s.fail}, 건너뜀 ${s.skip}${s.targetErrors ? `, 중단된 대상 ${s.targetErrors}` : ''}\n`);
  exit(s.fail > 0 || s.targetErrors > 0 ? 1 : 0);
}
