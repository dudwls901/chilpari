#!/usr/bin/env bash
# 기기·에뮬레이터 시험 스크립트가 함께 쓰는 도우미 (이슈 #57, 이후 #69 시나리오 스위트가 이 위에 쌓인다).
# source해서 쓴다. bash 3.2(macOS 기본)에서 돈다: 연관 배열·mapfile·`${var,,}`를 쓰지 않는다.
#
# 안전 규칙(어기면 안 된다):
#  1. adb는 `adbx`로만 부른다. 모든 호출에 `-s <일련번호>`가 붙고, 일련번호는 아래 규칙을 통과해야 한다.
#     - 에뮬레이터 대상: `emulator-숫자`만 허용한다. 그 밖(개인 폰 포함)이면 실행하지 않고 거부한다.
#     - 폰 대상: `emulator-*`가 아닌 값이고, 사용자가 명시적으로 허락했을 때(CHILPARI_PHONE_CONFIRMED=1)만 허용한다.
#  2. 이 스크립트가 켠 에뮬레이터만 끈다(PID로). 이미 켜져 있던 것은 건드리지 않는다.
#  3. 아무것도 내려받거나 설치하지 않는다(SDK, 시스템 이미지, AVD).
#  4. 일련번호·모델명은 폰일 때 출력과 파일에 남기지 않는다(`chil_label`로만 적는다).

CHIL_PKG=kr.chilpari.board
CHIL_ADB_BIN="${CHILPARI_ADB:-adb}"
CHIL_SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
CHIL_EMULATOR_BIN="${CHILPARI_EMULATOR:-$CHIL_SDK_ROOT/emulator/emulator}"
CHIL_SERIAL=""       # 지금 쓰는 기기. adbx만 이 값을 쓴다
CHIL_KIND=""         # emulator | phone
CHIL_EMU_PID=""      # 이 스크립트가 켠 에뮬레이터의 PID(없으면 비어 있다)
CHIL_EMU_STARTED=0   # 1이면 우리가 켠 것이라 끝에 끈다

chil_die() { echo "$*" >&2; }

# ---- adb 방패 ----
# chil_serial_allowed <종류> <일련번호>: 0이면 허용
chil_serial_allowed() {
  case "$1:$2" in
    emulator:emulator-[0-9]*) case "$2" in *[!0-9a-z-]*) return 1 ;; esac; return 0 ;;
    emulator:*) return 1 ;;
    phone:emulator-*) return 1 ;;
    phone:?*) [ "${CHILPARI_PHONE_CONFIRMED:-0}" = 1 ] && return 0; return 1 ;;
  esac
  return 1
}

adbx() {
  if [ -z "$CHIL_SERIAL" ] || ! chil_serial_allowed "$CHIL_KIND" "$CHIL_SERIAL"; then
    chil_die "거부: 허용되지 않은 기기라 adb를 실행하지 않는다(에뮬레이터는 emulator-숫자만, 폰은 --confirm-phone이 있을 때만)"
    return 97
  fi
  "$CHIL_ADB_BIN" -s "$CHIL_SERIAL" "$@"
}
adbsh() { adbx shell "$@"; }

# 기기를 고르지 않는 서버 수준 명령: 연결된 기기 목록 읽기. 일련번호만 읽고 어떤 기기에도 명령을 보내지 않는다.
chil_list_serials() { # [emulator|other] -> 상태가 device인 일련번호들
  "$CHIL_ADB_BIN" devices 2>/dev/null | awk 'NR>1 && $2=="device" {print $1}' | {
    case "${1:-all}" in
      emulator) grep '^emulator-' || true ;;
      other) grep -v '^emulator-' || true ;;
      *) cat ;;
    esac
  }
}
chil_list_all_serials() { "$CHIL_ADB_BIN" devices 2>/dev/null | awk 'NR>1 && NF>=2 {print $1}'; }

# ---- 표시 ----
chil_api_to_android() {
  case "$1" in
    30) echo 11 ;; 31|32) echo 12 ;; 33) echo 13 ;; 34) echo 14 ;; 35) echo 15 ;; 36) echo 16 ;; *) echo "API$1" ;;
  esac
}
# chil_label <종류> <API>: 결과표에 쓰는 이름만(일련번호·모델명 없음). 예: "Android 15 폰", "A11 에뮬레이터"
chil_label() {
  local v; v="$(chil_api_to_android "$2")"
  case "$1" in
    phone) echo "Android $v 폰" ;;
    *) echo "A$v 에뮬레이터" ;;
  esac
}
chil_dir_name() { # 폴더 이름용 영문
  local v; v="$(chil_api_to_android "$2")"
  case "$1" in phone) echo "phone-a$v" ;; *) echo "emu-a$v" ;; esac
}

# ---- 시간 제한 ----
# chil_with_timeout <초> <명령...>: 시간이 지나면 명령을 죽이고 124를 돌려준다(macOS에는 timeout이 없다)
chil_with_timeout() {
  local secs="$1"; shift
  "$@" &
  local pid=$!
  ( sleep "$secs"; kill "$pid" 2>/dev/null ) >/dev/null 2>&1 &
  local watcher=$!
  local rc=0
  wait "$pid" 2>/dev/null || rc=$?
  kill "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  case "$rc" in 143|137) return 124 ;; esac
  return "$rc"
}

# ---- 에뮬레이터 ----
chil_port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# 이미 켜져 있는 에뮬레이터 중 이름이 같은 것의 일련번호를 찾는다(없으면 실패).
chil_find_running_avd() { # <AVD 이름>
  local s name
  for s in $(chil_list_serials emulator); do
    name="$(CHIL_KIND=emulator CHIL_SERIAL="$s" adbx emu avd name 2>/dev/null | head -1 | tr -d '\r')"
    if [ "$name" = "$1" ]; then echo "$s"; return 0; fi
  done
  return 1
}

# 목록에 없고 열려 있지 않은 짝수 포트
chil_free_port() {
  local p listed
  listed="$(chil_list_all_serials)"
  for p in $(seq 5554 2 5584); do
    echo "$listed" | grep -q "^emulator-$p\$" && continue
    chil_port_busy "$p" && continue
    chil_port_busy $((p + 1)) && continue
    echo "$p"; return 0
  done
  return 1
}

# chil_emu_start <AVD> <로그 파일>: 헤드리스로 켠다. 성공하면 CHIL_SERIAL·CHIL_EMU_PID를 채운다.
chil_emu_start() {
  local avd="$1" log="$2" port
  port="$(chil_free_port)" || { chil_die "빈 에뮬레이터 포트가 없다(5554~5584)"; return 1; }
  CHIL_KIND=emulator
  "$CHIL_EMULATOR_BIN" -avd "$avd" -port "$port" -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader_indirect >"$log" 2>&1 &
  CHIL_EMU_PID=$!
  CHIL_EMU_STARTED=1
  CHIL_SERIAL="emulator-$port"
  return 0
}

# chil_wait_boot <초>: wait-for-device와 sys.boot_completed. 에뮬레이터가 먼저 죽으면 3, 시간 초과면 124
chil_wait_boot() {
  local limit="$1" t=0
  # wait-for-device는 끝없이 막힐 수 있어서 짧게 끊어 부르며, 그 사이에 에뮬레이터가 죽었는지 본다(켜지 못한 AVD가 시간 초과까지 붙잡지 않게)
  while true; do
    if [ "$CHIL_EMU_STARTED" = 1 ] && [ -n "$CHIL_EMU_PID" ] && ! kill -0 "$CHIL_EMU_PID" 2>/dev/null; then return 3; fi
    chil_with_timeout 4 adbx wait-for-device >/dev/null 2>&1 && break
    t=$((t + 4))
    [ "$t" -ge "$limit" ] && return 124
  done
  while [ "$t" -lt "$limit" ]; do
    if [ "$CHIL_EMU_STARTED" = 1 ] && [ -n "$CHIL_EMU_PID" ] && ! kill -0 "$CHIL_EMU_PID" 2>/dev/null; then return 3; fi
    [ "$(adbsh getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
    sleep 3; t=$((t + 3))
  done
  [ "$t" -ge "$limit" ] && return 124
  # 패키지 관리자가 준비될 때까지(부팅 직후에는 pm이 아직 없을 수 있다)
  while [ "$t" -lt "$limit" ]; do
    adbsh pm path android 2>/dev/null | grep -q '^package:' && break
    sleep 2; t=$((t + 2))
  done
  [ "$t" -ge "$limit" ] && return 124
  adbsh wm dismiss-keyguard >/dev/null 2>&1
  adbsh input keyevent KEYCODE_WAKEUP >/dev/null 2>&1
  return 0
}

# 우리가 켠 에뮬레이터만, PID로 끈다. 이미 켜져 있던 것(CHIL_EMU_STARTED=0)은 건드리지 않는다.
chil_emu_stop() {
  [ "$CHIL_EMU_STARTED" = 1 ] || return 0
  [ -n "$CHIL_EMU_PID" ] || return 0
  local i
  if kill -0 "$CHIL_EMU_PID" 2>/dev/null; then
    CHIL_KIND=emulator adbx emu kill >/dev/null 2>&1 # 에뮬레이터에 끄라고 알린다(같은 일련번호만)
    for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$CHIL_EMU_PID" 2>/dev/null || break; sleep 1; done
    kill -0 "$CHIL_EMU_PID" 2>/dev/null && kill "$CHIL_EMU_PID" 2>/dev/null
    for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$CHIL_EMU_PID" 2>/dev/null || break; sleep 1; done
    kill -0 "$CHIL_EMU_PID" 2>/dev/null && kill -9 "$CHIL_EMU_PID" 2>/dev/null
  fi
  wait "$CHIL_EMU_PID" 2>/dev/null
  CHIL_EMU_STARTED=0
  CHIL_EMU_PID=""
}

# ---- 화면 확인 ----
# 지금 앞에 있는 창이 우리 앱인가(폰에서는 캡처·dump 전에 반드시 확인)
chil_front_is_app() {
  adbsh dumpsys window 2>/dev/null | grep -E 'mCurrentFocus|mFocusedApp' | grep -q "$CHIL_PKG"
}

# chil_ui_dump <결과 파일>: 앞에 있는 창이 우리 앱일 때만 uiautomator dump를 한다(아니면 2). 기기의 임시 파일은 바로 지운다.
chil_ui_dump() {
  local out="$1" tmp=/data/local/tmp/chilpari-ui.xml i
  chil_front_is_app || return 2
  for i in 1 2 3 4 5; do
    if adbsh uiautomator dump "$tmp" >/dev/null 2>&1; then
      adbx exec-out cat "$tmp" >"$out" 2>/dev/null
      adbsh rm -f "$tmp" >/dev/null 2>&1
      [ -s "$out" ] && return 0
    fi
    sleep 2
  done
  adbsh rm -f "$tmp" >/dev/null 2>&1
  return 1
}
