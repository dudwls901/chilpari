// 시나리오 스위트의 실행 계획 (이슈 #69): 어떤 기기를 어떤 순서로 쓰고 어떤 시나리오를 돌릴지 정한다.
// 순수 함수(환경·기기 목록은 인자로 받는다)라 Node 시험이 확인한다. 기기에는 아무것도 하지 않는다.
// 순서: 연결된 폰 -> 이미 켜진 에뮬레이터(`running`) -> API가 낮은 AVD부터(기본 Pixel_4_API_30, Pixel_6_Pro_API_33).
// 폰은 ANDROID_SERIAL로 명시하고 사용자의 허락(confirmPhone)이 있을 때만 계획에 들어간다(일련번호를 고르거나 출력하지 않는다).
import { fileURLToPath } from 'node:url';
import { argv, exit, stdout, stderr, env as processEnv } from 'node:process';

export const DEFAULT_AVDS = Object.freeze(['Pixel_4_API_30:30', 'Pixel_6_Pro_API_33:33']);
export const SCENARIO_IDS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

const ANDROID_OF_API = { 30: 11, 31: 12, 32: 12, 33: 13, 34: 14, 35: 15, 36: 16 };
export const androidOf = (api) => ANDROID_OF_API[api] ?? null;

// 결과표에 쓰는 이름: 'Android 15 폰', 'A11 에뮬레이터'(일련번호·모델명 없음)
export function labelFor(kind, api) {
  const v = androidOf(api);
  const name = v === null ? `API ${api}` : String(v);
  return kind === 'phone' ? `Android ${name} 폰` : `A${name} 에뮬레이터`;
}

// '1,3,5-7' -> [1,3,5,6,7]. 빈 값이면 전부.
export function parseOnly(text, ids = SCENARIO_IDS) {
  if (text === undefined || text === null || text === '') return { ids: [...ids] };
  const out = new Set();
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return { error: `시나리오 번호 모양이 잘못됐다: '${part}' (예: 1,3,5-7)` };
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a > b) return { error: `범위가 거꾸로다: '${part}'` };
    for (let i = a; i <= b; i++) {
      if (!ids.includes(i)) return { error: `없는 시나리오 번호: ${i} (1~${ids[ids.length - 1]})` };
      out.add(i);
    }
  }
  return { ids: [...out].sort((x, y) => x - y) };
}

function parseSpec(spec) {
  if (spec === 'phone') return { kind: 'phone', spec, rank: 0, api: null };
  if (spec === 'running') return { kind: 'emulator', spec, rank: 1, api: null, running: true };
  const m = spec.match(/^([A-Za-z0-9_.-]+?)(?::(\d+))?$/);
  if (!m) return null;
  const api = m[2] ? Number(m[2]) : (m[1].match(/_API_(\d+)$/)?.[1] ? Number(m[1].match(/_API_(\d+)$/)[1]) : null);
  return { kind: 'emulator', spec, name: m[1], api, rank: 2 + (api ?? 99) / 100 };
}

// input: { devices: ['phone', 'Pixel_4_API_30:30', ...](비면 기본), env: { ANDROID_SERIAL }, confirmPhone, attached: ['시리얼', ...] }
export function planTargets({ devices = [], env = {}, confirmPhone = false, attached = [] }) {
  const specs = devices.length > 0 ? devices : [...DEFAULT_AVDS];
  const errors = [];
  const seen = new Set();
  const targets = [];
  for (const spec of specs) {
    if (seen.has(spec)) continue;
    seen.add(spec);
    const t = parseSpec(spec);
    if (t === null) { errors.push(`대상 모양이 잘못됐다: ${spec}`); continue; }
    if (t.kind === 'phone') {
      if (!confirmPhone) { errors.push('폰은 사용자의 개인 기기다. 허락을 받은 뒤 --confirm-phone을 붙이세요(지금은 폰에 아무 명령도 보내지 않는다)'); continue; }
      const serial = env.ANDROID_SERIAL;
      if (!serial) { errors.push('폰 대상은 ANDROID_SERIAL=<adb devices 값>이 필요하다(자동으로 고르지 않는다)'); continue; }
      if (serial.startsWith('emulator-')) { errors.push('폰 대상인데 ANDROID_SERIAL이 에뮬레이터다'); continue; }
      if (!attached.includes(serial)) { errors.push('ANDROID_SERIAL 기기가 연결돼 있지 않다'); continue; }
    }
    targets.push(t);
  }
  targets.sort((a, b) => a.rank - b.rank);
  return { targets, errors };
}

// ---- 명령줄: 계획을 한 줄씩 출력한다(`run.sh`가 읽는다) ----
// node plan.mjs [--device 대상]... [--confirm-phone] [--only 1,3] [--attached 시리얼,...]
function main() {
  const args = argv.slice(2);
  const devices = [];
  let confirmPhone = false;
  let only;
  let attached = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--device') devices.push(args[++i]);
    else if (args[i] === '--confirm-phone') confirmPhone = true;
    else if (args[i] === '--only') only = args[++i];
    else if (args[i] === '--attached') attached = (args[++i] ?? '').split(',').filter(Boolean);
    else { stderr.write(`알 수 없는 인자: ${args[i]}\n`); exit(2); }
  }
  const sel = parseOnly(only);
  if (sel.error) { stderr.write(sel.error + '\n'); exit(2); }
  const plan = planTargets({ devices, env: processEnv, confirmPhone, attached });
  if (plan.errors.length > 0) { stderr.write(plan.errors.join('\n') + '\n'); exit(2); }
  for (const t of plan.targets) stdout.write(`${t.spec}\n`);
  stdout.write(`# only=${sel.ids.join(',')}\n`);
}

if (fileURLToPath(import.meta.url) === argv[1]) main();
