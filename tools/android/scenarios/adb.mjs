// 시나리오가 쓰는 adb 껍데기 (이슈 #69). tools/android/lib.sh의 `adbx`와 같은 규칙을 Node에서 지킨다.
//  - 모든 호출에 `-s <일련번호>`가 붙는다. 일련번호가 없거나 규칙에 맞지 않으면 실행하지 않고 던진다.
//  - 에뮬레이터 대상: `emulator-숫자`만. 폰 대상: `emulator-*`가 아닌 값이면서 사용자의 허락(confirmed)이 있을 때만.
//  - 폰의 일련번호는 출력·오류 글자에 남기지 않는다(`<기기>`로 바꾼다).
import { spawnSync } from 'node:child_process';

export const EMULATOR_SERIAL = /^emulator-\d{4,5}$/;

export function serialAllowed(kind, serial, confirmed = false) {
  if (typeof serial !== 'string' || serial === '') return false;
  if (kind === 'emulator') return EMULATOR_SERIAL.test(serial);
  if (kind === 'phone') return !serial.startsWith('emulator-') && /^[A-Za-z0-9._:-]+$/.test(serial) && confirmed === true;
  return false;
}

export function redact(text, serial, kind) {
  if (kind !== 'phone' || !serial) return String(text);
  return String(text).split(serial).join('<기기>');
}

// runner는 시험이 가짜로 바꿔 끼울 수 있다: (bin, args, opts) => { status, stdout(Buffer), stderr(Buffer) }
export function createAdb({ kind, serial, bin = process.env.CHILPARI_ADB || 'adb', confirmed = process.env.CHILPARI_PHONE_CONFIRMED === '1', runner = spawnSync }) {
  if (!serialAllowed(kind, serial, confirmed)) throw new Error('adb_refused: 허용되지 않은 기기(에뮬레이터는 emulator-숫자만, 폰은 사용자의 허락이 있을 때만)');
  function run(args, { timeoutMs = 30000, input } = {}) {
    const r = runner(bin, ['-s', serial, ...args], { timeout: timeoutMs, input, maxBuffer: 64 * 1024 * 1024 });
    return {
      code: r.status ?? (r.error ? 124 : 1),
      stdout: r.stdout ? Buffer.from(r.stdout).toString('utf8') : '',
      stderr: redact(r.stderr ? Buffer.from(r.stderr).toString('utf8') : '', serial, kind),
      raw: r.stdout ? Buffer.from(r.stdout) : Buffer.alloc(0),
    };
  }
  const sh = (...args) => run(['shell', ...args]);
  return { kind, run, sh, shout: (...args) => sh(...args).stdout.trim(), serialLabel: kind === 'phone' ? '<기기>' : serial };
}
