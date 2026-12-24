// 한 대의 기기(에뮬레이터 또는 허락받은 폰)에서 시나리오를 차례로 돌려 결과를 폴더에 남긴다 (이슈 #69).
// 보통 `tools/android/scenarios/run.sh`가 에뮬레이터를 켜고 이 스크립트를 부른다.
//
// node device-run.mjs --serial <일련번호> --kind emulator|phone --label <결과표 이름> --rank <순서> --out <폴더> --apk <APK> [--only 1,2,5-7]
// 실패한 시나리오는 logcat(에뮬레이터는 전체, 폰은 우리 태그만), 보고 기록, 화면 캡처(폰은 우리 앱이 앞일 때만)를 남긴다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';
import { createAdb, redact } from './adb.mjs';
import { createContext } from './context.mjs';
import { SCENARIOS } from './definitions.mjs';
import { parseOnly } from './plan.mjs';

function parse(args) {
  const o = { only: undefined };
  for (let i = 0; i < args.length; i++) {
    const k = args[i];
    if (['--serial', '--kind', '--label', '--rank', '--out', '--apk', '--only'].includes(k)) o[k.slice(2)] = args[++i];
    else throw new Error(`알 수 없는 인자: ${k}`);
  }
  for (const k of ['serial', 'kind', 'label', 'out', 'apk']) if (!o[k]) throw new Error(`--${k}가 필요하다`);
  return o;
}

// 시나리오 하나가 쌓는 결과 상자
function makeRecorder(ctx) {
  const rec = { checks: [], notes: [], skipReason: null };
  return {
    rec,
    check(name, ok, detail) { rec.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) }); ctx.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); },
    note(text) { rec.notes.push(text); ctx.log(`  참고: ${text}`); },
    skip(reason) { rec.skipReason = reason; ctx.log(`  건너뜀: ${reason}`); },
    async judge(label = '판정') {
      const v = await ctx.judged();
      if (v.ok) this.check(`${label}: 서버 보고 기록과 화면 관찰이 규칙에 맞는다`, true);
      for (const x of v.violations) this.check(`${label}: ${x.rule}${x.key ? ` (${x.key})` : ''}`, false, x.detail);
    },
  };
}

async function main() {
  const o = parse(argv.slice(2));
  const only = parseOnly(o.only);
  if (only.error) throw new Error(only.error);
  const adb = createAdb({ kind: o.kind, serial: o.serial });
  mkdirSync(o.out, { recursive: true });
  const log = (line) => stdout.write(redact(line, o.serial, o.kind) + '\n');
  const ctx = await createContext({ adb, apk: o.apk, log });
  const result = { label: o.label, kind: o.kind, api: ctx.api, rank: Number(o.rank ?? 9), scenarios: [] };
  let exitCode = 0;
  const writeResult = () => writeFileSync(join(o.out, 'result.json'), JSON.stringify(result, null, 2));
  const onSignal = async () => { try { await ctx.cleanup(); } catch (e) { /* 정리 실패는 무시 */ } exit(130); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    for (const sc of SCENARIOS.filter((s) => only.ids.includes(s.id))) {
      ctx.log(`== ${o.label}: 시나리오 ${sc.id}. ${sc.name}`);
      const t = makeRecorder(ctx);
      const t0 = Date.now();
      let error = null;
      try { await sc.run(ctx, t); } catch (e) { error = e.message; t.check('시나리오가 오류 없이 끝났다', false, error); }
      const failed = t.rec.checks.some((c) => !c.ok);
      const status = t.rec.skipReason ? 'SKIP' : failed ? 'FAIL' : 'PASS';
      const entry = { id: sc.id, name: sc.name, status, seconds: Math.round((Date.now() - t0) / 1000), checks: t.rec.checks, notes: t.rec.notes, skipReason: t.rec.skipReason, error };
      result.scenarios.push(entry);
      ctx.log(`-- ${sc.id}: ${status} (${entry.seconds}초)`);
      if (status === 'FAIL') {
        exitCode = 1;
        const dir = join(o.out, `scenario-${String(sc.id).padStart(2, '0')}`);
        mkdirSync(dir, { recursive: true });
        try { writeFileSync(join(dir, 'logcat.txt'), redact(o.kind === 'phone' ? ctx.logcat() : ctx.adb.run(['logcat', '-d', '-v', 'threadtime']).stdout, o.serial, o.kind)); } catch (e) { /* 증거 수집 실패는 결과를 바꾸지 않는다 */ }
        try { writeFileSync(join(dir, 'reports.json'), JSON.stringify(await ctx.reports(), null, 2)); } catch (e) { /* 같음 */ }
        try { await ctx.screenshot(join(dir, 'screen.png'), (f, buf) => writeFileSync(f, buf)); } catch (e) { /* 같음 */ }
      }
      writeResult();
    }
  } catch (e) {
    result.error = e.message;
    exitCode = 3;
  } finally {
    writeResult();
    try { await ctx.cleanup(); } catch (e) { stderr.write('정리 중 오류\n'); }
  }
  exit(exitCode);
}

main().catch((e) => { stderr.write(`오류: ${e.message}\n`); exit(2); });
