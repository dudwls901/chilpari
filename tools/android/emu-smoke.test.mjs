// tools/android/emu-smoke.sh·lib.sh 시험 (이슈 #57): 인자, 안내 문구, 기기 방패, 켜고 끄는 규칙.
// 진짜 adb·에뮬레이터는 쓰지 않고 fake-adb-kit.mjs의 가짜로 돈다(실제 부팅은 이 Mac과 CI의 실행 결과).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { makeKit, alive } from './fake-adb-kit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SMOKE = join(HERE, 'emu-smoke.sh');
const LIB = join(HERE, 'lib.sh');

function run(kit, args, extraEnv = {}) {
  const r = spawnSync('bash', [SMOKE, '--out', kit.out, '--apk', kit.apk, ...args], { env: kit.env(extraEnv), encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? ''), stdout: r.stdout ?? '' };
}

// ---- 인자·안내 문구 ----

test('--help는 사용법과 안전 규칙을 보여 준다', () => {
  const r = spawnSync('bash', [SMOKE, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  for (const word of ['--device', '--boot-timeout', '--confirm-phone', 'Pixel_4_API_30', 'Pixel_6_Pro_API_33', '아무것도 내려받거나 설치하지 않는다']) {
    assert.ok(r.stdout.includes(word), `도움말에 ${word}`);
  }
});

test('--dry-run은 기본 대상 두 개를 알리고 adb를 부르지 않는다', () => {
  const kit = makeKit();
  const r = run(kit, ['--dry-run']);
  assert.equal(r.code, 0);
  assert.match(r.out, /Pixel_4_API_30 \(API 30 확인\)/);
  assert.match(r.out, /Pixel_6_Pro_API_33 \(API 33 확인\)/);
  assert.deepEqual(kit.adbLog(), []);
  assert.equal(kit.emulatorLog(), '');
});

test('--dry-run에서 폰은 허락 표시가 없으면 거부된다고 알린다', () => {
  const kit = makeKit();
  const r = run(kit, ['--dry-run', '--device', 'phone']);
  assert.equal(r.code, 0);
  assert.match(r.out, /--confirm-phone/);
});

for (const [name, args, pattern] of [
  ['알 수 없는 옵션', ['--nope'], /알 수 없는 옵션/],
  ['값 없는 --device', ['--device'], /--device에 값이 필요/],
  ['숫자가 아닌 --boot-timeout', ['--boot-timeout', 'abc'], /초\(숫자\)/],
  ['너무 짧은 --boot-timeout', ['--boot-timeout', '1'], /5초 이상/],
  ['이상한 AVD 이름', ['--device', 'a;rm -rf'], /모양이 잘못/],
  ['숫자가 아닌 API', ['--device', 'Pixel_4_API_30:x'], /API 값은 숫자/],
]) {
  test(`사용법 오류(2): ${name}`, () => {
    const kit = makeKit();
    const r = run(kit, args);
    assert.equal(r.code, 2);
    assert.match(r.out, pattern);
    assert.deepEqual(kit.adbLog(), []);
  });
}

test('에뮬레이터 실행 파일이 없으면 설치할 것을 알리고 실패하며 아무것도 설치하지 않는다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { CHILPARI_EMULATOR: join(kit.dir, 'no-such-emulator') });
  assert.equal(r.code, 2);
  assert.match(r.out, /SDK Manager/);
  assert.match(r.out, /Android Emulator/);
  assert.match(r.out, /아무것도 내려받거나 설치하지 않습니다/);
});

test('adb가 없으면 Platform-Tools 설치를 안내한다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { CHILPARI_ADB: join(kit.dir, 'no-such-adb') });
  assert.equal(r.code, 2);
  assert.match(r.out, /Platform-Tools/);
  assert.match(r.out, /아무것도 내려받거나 설치하지 않습니다/);
});

test('AVD가 없으면 만들지 않고 Device Manager를 안내한다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_9_API_99']);
  assert.equal(r.code, 2);
  assert.match(r.out, /AVD 'Pixel_9_API_99'가 없다/);
  assert.match(r.out, /AVD를 만들지 않는다/);
  assert.match(r.out, /Device Manager/);
  assert.match(r.out, /cmdline-tools/);
  assert.equal(kit.emulatorLog(), '', '에뮬레이터를 켜지 않았다');
});

test('APK가 없으면 빌드 명령을 안내한다', () => {
  const kit = makeKit();
  const r = spawnSync('bash', [SMOKE, '--out', kit.out, '--apk', join(kit.dir, 'none.apk'), '--device', 'Pixel_4_API_30'], { env: kit.env(), encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /assembleDebug/);
});

// ---- 기기 방패 ----

const SHIELD = [
  // 종류, 일련번호, 허락 표시, 기대(0=허용)
  ['emulator', 'emulator-5554', '0', 0],
  ['emulator', 'emulator-5556', '1', 0],
  ['emulator', 'R3CW100700E', '0', 1],
  ['emulator', 'R3CW100700E', '1', 1],
  ['emulator', '192.168.0.5:5555', '1', 1],
  ['emulator', 'emulator-', '0', 1],
  ['emulator', 'emulator-55;54', '0', 1],
  ['emulator', '', '0', 1],
  ['phone', 'R3CW100700E', '0', 1],
  ['phone', 'R3CW100700E', '1', 0],
  ['phone', 'emulator-5554', '1', 1],
  ['phone', '', '1', 1],
  ['other', 'emulator-5554', '1', 1],
];
for (const [kind, serial, confirmed, want] of SHIELD) {
  test(`방패 chil_serial_allowed ${kind} '${serial}' 허락=${confirmed} -> ${want === 0 ? '허용' : '거부'}`, () => {
    const r = spawnSync('bash', ['-c', `. "${LIB}"; chil_serial_allowed "$1" "$2"`, 'x', kind, serial], { env: { PATH: process.env.PATH, CHILPARI_PHONE_CONFIRMED: confirmed }, encoding: 'utf8' });
    assert.equal(r.status, want);
  });
}

test('adbx는 허용되지 않은 일련번호면 adb를 실행하지 않는다', () => {
  const kit = makeKit();
  const script = `. "${LIB}"; CHIL_KIND=emulator CHIL_SERIAL=R3CW100700E adbx shell id; echo "rc=$?"; CHIL_KIND=emulator CHIL_SERIAL= adbx shell id; echo "rc=$?"; CHIL_KIND=phone CHIL_SERIAL=R3CW100700E adbx shell id; echo "rc=$?"`;
  const r = spawnSync('bash', ['-c', script], { env: kit.env(), encoding: 'utf8' });
  assert.equal((r.stdout.match(/rc=97/g) ?? []).length, 3);
  assert.deepEqual(kit.adbLog(), []);
});

test('adbx는 허용된 에뮬레이터에 -s 일련번호를 붙여 부른다', () => {
  const kit = makeKit();
  spawnSync('bash', ['-c', `. "${LIB}"; CHIL_KIND=emulator CHIL_SERIAL=emulator-5554 adbx shell id`], { env: kit.env(), encoding: 'utf8' });
  assert.deepEqual(kit.adbLog(), ['-s emulator-5554 shell id']);
});

// ---- 켜고 끄는 규칙 ----

// 서버 수준 명령(devices, start-server)을 빼고 모든 호출에 -s 에뮬레이터 일련번호가 있어야 한다.
function assertAllScoped(kit, serialPattern) {
  for (const line of kit.adbLog()) {
    if (line === 'devices' || line === 'start-server') continue;
    assert.match(line, serialPattern, `기기를 고르지 않은 adb 호출: ${line}`);
  }
}

test('에뮬레이터를 켜서 확인하고 끝에 우리가 켠 것만 PID로 끈다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30:30'], { FAKE_SDK: '30', FAKE_STARTED_AVD: 'Pixel_4_API_30' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /PASS  첫 화면에 '칠판을 학교에 연결합니다' 글자가 있다/);
  assert.match(kit.emulatorLog(), /-avd Pixel_4_API_30 -port 5554 -no-window -no-audio -no-snapshot/);
  assertAllScoped(kit, /^-s emulator-\d+ /);
  const pid = kit.pid();
  assert.ok(pid);
  assert.equal(alive(pid), false, '끝난 뒤 에뮬레이터가 꺼졌다');
  assert.match(readFileSync(join(kit.out, 'summary.md'), 'utf8'), /\| A11 에뮬레이터 \| 30 \| PASS \|/);
});

test('폰이 연결돼 있어도 에뮬레이터 시험은 폰에 어떤 명령도 보내지 않는다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { FAKE_PHONE: 'PHONESERIAL01', ANDROID_SERIAL: 'PHONESERIAL01' });
  assert.equal(r.code, 0, r.out);
  assert.equal(kit.adbLog().filter((l) => l.includes('PHONESERIAL01')).length, 0);
  assert.equal(r.out.includes('PHONESERIAL01'), false);
  assertAllScoped(kit, /^-s emulator-\d+ /);
});

test('이미 켜져 있는 AVD는 그대로 쓰고 켜지도 끄지도 않는다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { FAKE_RUNNING_SERIAL: 'emulator-5556', FAKE_RUNNING_AVD: 'Pixel_4_API_30' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /이미 켜져 있는 Pixel_4_API_30/);
  assert.equal(kit.emulatorLog(), '', '새로 켜지 않았다');
  assert.equal(kit.emuKillLog(), '', 'emu kill을 보내지 않았다');
  assert.ok(kit.adbLog().some((l) => l.startsWith('-s emulator-5556 install')));
  assertAllScoped(kit, /^-s emulator-5556 /);
});

test('이미 켜진 다른 에뮬레이터는 건드리지 않는다(이름이 다르면 새로 켠다)', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { FAKE_RUNNING_SERIAL: 'emulator-5554', FAKE_RUNNING_AVD: 'Pixel_6_Pro_API_33' });
  assert.equal(r.code, 0, r.out);
  assert.match(kit.emulatorLog(), /-port 5556/, '5554를 피해 다른 포트로 켠다');
  assert.equal(kit.adbLog().filter((l) => /^-s emulator-5554 /.test(l) && !/emu avd name/.test(l)).length, 0);
  assert.match(kit.emuKillLog(), /emulator-5556/);
});

test('logcat에 FATAL EXCEPTION이 있으면 실패(1)하고 로그를 남긴다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30'], { FAKE_CRASH: '1' });
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL  logcat에 FATAL EXCEPTION이 없다/);
  assert.ok(existsSync(join(kit.out, 'Pixel_4_API_30', 'logcat.txt')));
  assert.equal(alive(kit.pid()), false, '실패해도 우리가 켠 에뮬레이터는 끈다');
});

test('API가 기대와 다르면 실패한다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30:30'], { FAKE_SDK: '33' });
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL  API가 기대와 같다/);
});

test('부팅이 시간 안에 안 끝나면 3으로 실패하고 로그 경로를 알리며 에뮬레이터를 끈다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'Pixel_4_API_30', '--boot-timeout', '5'], { FAKE_NEVER_BOOT: '1' });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /부팅: 부팅 시간 초과\(5초\)\. 에뮬레이터 로그: .*emulator\.log/);
  assert.equal(alive(kit.pid()), false);
});

test('에뮬레이터가 켜지자마자 죽으면 시간 초과를 기다리지 않고 바로 3으로 실패한다', () => {
  const kit = makeKit();
  const t0 = Date.now();
  const r = run(kit, ['--device', 'Pixel_4_API_30', '--boot-timeout', '120'], { FAKE_EMU_DIES: '1' });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /에뮬레이터가 부팅 중 종료됨/);
  assert.ok(Date.now() - t0 < 20000, '120초를 기다리지 않았다');
});

test('--uninstall이면 앱을 지우고 아니면 데이터만 지운다', () => {
  const a = makeKit();
  run(a, ['--device', 'Pixel_4_API_30']);
  assert.ok(a.adbLog().some((l) => /pm clear kr\.chilpari\.board/.test(l)));
  assert.ok(!a.adbLog().some((l) => /uninstall/.test(l)));
  const b = makeKit();
  run(b, ['--device', 'Pixel_4_API_30', '--uninstall']);
  assert.ok(b.adbLog().some((l) => /uninstall kr\.chilpari\.board/.test(l)));
});

// ---- 폰 (가짜 폰. 진짜 폰에는 아무 명령도 보내지 않는다) ----

test('폰: --confirm-phone이 없으면 폰에 아무 명령도 보내지 않고 거부한다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'phone'], { FAKE_PHONE: 'PHONESERIAL01', ANDROID_SERIAL: 'PHONESERIAL01' });
  assert.equal(r.code, 2);
  assert.match(r.out, /허락/);
  assert.equal(kit.adbLog().filter((l) => l.includes('PHONESERIAL01')).length, 0);
  assert.equal(r.out.includes('PHONESERIAL01'), false);
});

test('폰: ANDROID_SERIAL이 없거나 에뮬레이터이거나 목록에 없으면 거부한다', () => {
  for (const env of [{ FAKE_PHONE: 'PHONESERIAL01' }, { FAKE_PHONE: 'PHONESERIAL01', ANDROID_SERIAL: 'emulator-5554' }, { ANDROID_SERIAL: 'PHONESERIAL01' }]) {
    const kit = makeKit();
    const r = run(kit, ['--device', 'phone', '--confirm-phone'], env);
    assert.equal(r.code, 2, r.out);
    assert.equal(kit.adbLog().filter((l) => l.startsWith('-s ')).length, 0);
  }
});

test('폰(가짜): 일련번호가 출력·파일에 남지 않고 전체 logcat을 저장하지 않으며 끝에 권한·임시 파일을 되돌린다', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'phone', '--confirm-phone'], { FAKE_PHONE: 'PHONESERIAL01', ANDROID_SERIAL: 'PHONESERIAL01', FAKE_SDK: '35' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Android 15 폰/);
  assert.equal(r.out.includes('PHONESERIAL01'), false);
  const dir = join(kit.out, 'phone');
  for (const f of readdirSync(dir)) assert.equal(readFileSync(join(dir, f)).includes('PHONESERIAL01'), false, f);
  assert.ok(!existsSync(join(dir, 'logcat.txt')), '폰은 전체 logcat을 저장하지 않는다');
  assert.ok(readFileSync(join(kit.out, 'summary.md'), 'utf8').includes('Android 15 폰'));
  const log = kit.adbLog();
  assert.ok(log.every((l) => l === 'devices' || l.startsWith('-s PHONESERIAL01 ')));
  assert.ok(log.some((l) => /pm grant kr\.chilpari\.board android\.permission\.POST_NOTIFICATIONS/.test(l)));
  assert.ok(log.some((l) => /pm revoke kr\.chilpari\.board android\.permission\.POST_NOTIFICATIONS/.test(l)));
  assert.ok(log.some((l) => /rm -f \/data\/local\/tmp\/chilpari-ui\.xml/.test(l)));
  assert.equal(kit.emulatorLog(), '', '폰 시험은 에뮬레이터를 켜지 않는다');
});

test('폰(가짜): 우리 앱이 앞에 없으면 uiautomator dump와 캡처를 하지 않는다(개인 화면 보호)', () => {
  const kit = makeKit();
  const r = run(kit, ['--device', 'phone', '--confirm-phone'], { FAKE_PHONE: 'PHONESERIAL01', ANDROID_SERIAL: 'PHONESERIAL01', FAKE_FRONT: 'other' });
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL  우리 앱이 앞에 있다/);
  assert.ok(!kit.adbLog().some((l) => /uiautomator|screencap|exec-out/.test(l)));
  assert.ok(!existsSync(join(kit.out, 'phone', 'first-screen.png')));
});
