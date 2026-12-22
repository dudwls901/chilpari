// 스모크·시나리오 스크립트 시험용 가짜 adb·에뮬레이터 (이슈 #57). 진짜 기기·에뮬레이터는 쓰지 않는다.
// 가짜 adb는 부른 인자를 한 줄씩 기록해서, "모든 호출에 -s 에뮬레이터 일련번호가 붙었나"를 시험이 확인하게 한다.
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FAKE_ADB = `#!/usr/bin/env bash
# 가짜 adb. 상태는 $FAKE_DIR 아래 파일로 둔다.
echo "$*" >> "$FAKE_DIR/adb.log"
S=""
if [ "\${1:-}" = "-s" ]; then S="$2"; shift 2; fi
cmd="\${1:-}"; [ $# -gt 0 ] && shift
case "$cmd" in
  start-server) exit 0 ;;
  devices)
    echo "List of devices attached"
    [ -f "$FAKE_DIR/port" ] && printf 'emulator-%s\\tdevice\\n' "$(cat "$FAKE_DIR/port")"
    [ -n "\${FAKE_RUNNING_SERIAL:-}" ] && printf '%s\\tdevice\\n' "$FAKE_RUNNING_SERIAL"
    [ -n "\${FAKE_PHONE:-}" ] && printf '%s\\tdevice\\n' "$FAKE_PHONE"
    exit 0 ;;
  wait-for-device)
    [ "\${FAKE_NEVER_BOOT:-0}" = 1 ] && exec sleep 600
    # 기기가 목록에 있어야 끝난다(켜지지 못한 에뮬레이터면 끝없이 막힌다. 실제 adb와 같다)
    if [ "$S" = "\${FAKE_RUNNING_SERIAL:-none}" ] || [ "$S" = "\${FAKE_PHONE:-none}" ] || { [ -f "$FAKE_DIR/port" ] && [ "$S" = "emulator-$(cat "$FAKE_DIR/port")" ]; }; then exit 0; fi
    exec sleep 600 ;;
  install) echo Success; exit 0 ;;
  uninstall) echo Success; exit 0 ;;
  logcat)
    case "$*" in *-c*) exit 0 ;; esac
    case "$*" in *"-b crash"*) [ "\${FAKE_CRASH:-0}" = 1 ] && printf 'FATAL EXCEPTION: main\\nProcess: kr.chilpari.board, PID: 1\\njava.lang.Boom\\n'; exit 0 ;; esac
    [ "\${FAKE_CRASH:-0}" = 1 ] && printf 'E AndroidRuntime: FATAL EXCEPTION: main\\n'
    echo "I ChilpariService: ok"; exit 0 ;;
  emu)
    case "$1" in
      avd) [ "$S" = "\${FAKE_RUNNING_SERIAL:-}" ] && echo "\${FAKE_RUNNING_AVD:-}"; [ -f "$FAKE_DIR/port" ] && [ "$S" = "emulator-$(cat "$FAKE_DIR/port")" ] && echo "\${FAKE_STARTED_AVD:-}"; echo OK; exit 0 ;;
      kill) echo "emu-kill $S" >> "$FAKE_DIR/emu-kill.log"; [ -f "$FAKE_DIR/emu.pid" ] && kill "$(cat "$FAKE_DIR/emu.pid")" 2>/dev/null; rm -f "$FAKE_DIR/port"; exit 0 ;;
    esac ;;
  exec-out)
    case "$1" in
      cat) printf '<hierarchy><node text="칠판을 학교에 연결합니다" package="kr.chilpari.board"/></hierarchy>' ; exit 0 ;;
      screencap) printf 'PNG'; exit 0 ;;
    esac ;;
  shell)
    sub="\${1:-}"; [ $# -gt 0 ] && shift
    case "$sub" in
      getprop)
        case "$1" in
          sys.boot_completed) echo 1 ;;
          ro.build.version.sdk) echo "\${FAKE_SDK:-30}" ;;
        esac; exit 0 ;;
      pm)
        case "$1" in path) echo "package:/system/framework/framework-res.apk" ;; esac; exit 0 ;;
      dumpsys)
        if [ "\${FAKE_FRONT:-app}" = app ]; then echo "  mCurrentFocus=Window{1 u0 kr.chilpari.board/kr.chilpari.board.ui.SettingsActivity}"; else echo "  mCurrentFocus=Window{1 u0 com.other.app/com.other.app.Main}"; fi; exit 0 ;;
      uiautomator) echo "UI hierarchy dumped"; exit 0 ;;
      pidof) echo 4242; exit 0 ;;
    esac
    exit 0 ;;
esac
exit 0
`;

const FAKE_EMULATOR = `#!/usr/bin/env bash
if [ "\${1:-}" = "-list-avds" ]; then printf 'Pixel_4_API_30\\nPixel_6_Pro_API_33\\n'; exit 0; fi
echo "$*" >> "$FAKE_DIR/emulator.log"
[ "\${FAKE_EMU_DIES:-0}" = 1 ] && { echo "AVD가 이미 사용 중이다" >&2; exit 1; }
port=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-port" ]; then port="$2"; fi
  if [ "$1" = "-avd" ]; then echo "$2" > "$FAKE_DIR/avd"; fi
  shift
done
echo "$port" > "$FAKE_DIR/port"
echo $$ > "$FAKE_DIR/emu.pid"
exec sleep 600
`;

// 가짜 도구 상자를 임시 폴더에 만들고 { dir, adb, emulator, apk, env(extra), log() ... }를 돌려준다.
export function makeKit() {
  const dir = mkdtempSync(join(tmpdir(), 'chilpari-fakeadb-'));
  const adb = join(dir, 'adb');
  const emulator = join(dir, 'emulator');
  const apk = join(dir, 'app-debug.apk');
  writeFileSync(adb, FAKE_ADB);
  writeFileSync(emulator, FAKE_EMULATOR);
  writeFileSync(apk, 'not-a-real-apk');
  chmodSync(adb, 0o755);
  chmodSync(emulator, 0o755);
  mkdirSync(join(dir, 'out'));
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
  return {
    dir,
    adb,
    emulator,
    apk,
    out: join(dir, 'out'),
    env(extra = {}) {
      return { PATH: process.env.PATH, HOME: dir, FAKE_DIR: dir, CHILPARI_ADB: adb, CHILPARI_EMULATOR: emulator, CHILPARI_SMOKE_SETTLE: '0', ...extra };
    },
    adbLog: () => read('adb.log').split('\n').filter(Boolean),
    emulatorLog: () => read('emulator.log'),
    emuKillLog: () => read('emu-kill.log'),
    pid: () => (read('emu.pid').trim() ? Number(read('emu.pid').trim()) : null),
  };
}

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return false; }
}
