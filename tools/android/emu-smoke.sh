#!/usr/bin/env bash
# 기기·에뮬레이터 스모크 (이슈 #57, docs/spec-poc2.md 3-9·5장): 디버그 APK를 설치하고 앱이 뜨는지만 본다.
#   1) 에뮬레이터를 헤드리스로 켜고(`-no-window -no-audio -no-snapshot`) 부팅 완료를 기다린다
#   2) APK 설치, 앱 실행, `uiautomator dump`로 첫 화면 글자 확인, logcat에 `FATAL EXCEPTION`·ANR이 없음을 확인
#   3) 우리가 켠 에뮬레이터만 PID로 끈다(이미 켜져 있던 것은 건드리지 않는다)
# 이후 시나리오(서비스·부팅·호출, #69)가 이 위(`tools/android/lib.sh`)에 쌓인다.
# 아무것도 내려받거나 설치하지 않는다(SDK·시스템 이미지·AVD). 없으면 무엇을 설치해야 하는지만 알리고 실패한다.
#
# 사용:
#   tools/android/emu-smoke.sh [--device 대상]... [옵션]
#   대상: AVD 이름 또는 AVD이름:API(예 Pixel_4_API_30:30), `running`(이미 켜진 에뮬레이터, CI), `phone`(연결된 폰)
#   기본 대상: Pixel_4_API_30:30 와 Pixel_6_Pro_API_33:33 를 차례로(한 번에 하나만 켠다)
#
# 옵션:
#   --apk 경로          디버그 APK (기본 android/app/build/outputs/apk/debug/app-debug.apk)
#   --out 폴더          결과 폴더 (기본 build/emu-smoke)
#   --boot-timeout 초   부팅 대기 한도 (기본 300). 넘으면 실패하고 에뮬레이터 로그 경로를 알린다
#   --expect-text 글자  첫 화면에 있어야 하는 글자 (기본 "칠판을 학교에 연결합니다": 연결이 없을 때 처음 뜨는 QR 연결 화면)
#   --uninstall         끝에 앱을 지운다(기본은 앱 데이터만 지움)
#   --confirm-phone     폰 대상을 쓴다는 사용자의 허락. 이 옵션이 없으면 폰에는 아무 명령도 보내지 않는다
#   --dry-run           계획만 출력하고 기기에는 아무것도 하지 않는다
#   -h, --help          도움말
#
# 폰 대상(`--device phone`)은 사용자의 개인 기기다. 여러 대가 연결돼 있으면 ANDROID_SERIAL로 고른다.
# 일련번호·모델명은 출력·파일에 남기지 않는다. 캡처·uiautomator dump는 우리 앱이 앞에 있을 때만 하고,
# 폰의 전체 logcat은 저장하지 않으며(우리 앱 줄만), 시험이 바꾼 알림 권한은 끝에 되돌린다.
# 종료 코드: 0 통과, 1 확인 실패, 2 사용법·환경 오류, 3 부팅 실패(시간 초과 포함)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

DEFAULT_DEVICES="Pixel_4_API_30:30 Pixel_6_Pro_API_33:33"
APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
OUT="$ROOT/build/emu-smoke"
BOOT_TIMEOUT=300
EXPECT_TEXT="칠판을 학교에 연결합니다"
UNINSTALL=0
DRY_RUN=0
CONFIRM_PHONE=0
SETTLE="${CHILPARI_SMOKE_SETTLE:-6}" # 앱 실행 뒤 화면이 자리 잡길 기다리는 초(시험에서 줄인다)
DEVICES=""
PHONE_SERIAL="${ANDROID_SERIAL:-}"
unset ANDROID_SERIAL # adb가 환경 변수로 다른 기기를 고르지 못하게 한다. 이후 기기는 adbx의 -s로만 고른다

usage() { sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }
fail_usage() { echo "오류: $*" >&2; echo "도움말: tools/android/emu-smoke.sh --help" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --device) [ $# -ge 2 ] || fail_usage "--device에 값이 필요하다"; DEVICES="$DEVICES $2"; shift 2 ;;
    --device=*) DEVICES="$DEVICES ${1#--device=}"; shift ;;
    --apk) [ $# -ge 2 ] || fail_usage "--apk에 값이 필요하다"; APK="$2"; shift 2 ;;
    --out) [ $# -ge 2 ] || fail_usage "--out에 값이 필요하다"; OUT="$2"; shift 2 ;;
    --boot-timeout) [ $# -ge 2 ] || fail_usage "--boot-timeout에 값이 필요하다"; BOOT_TIMEOUT="$2"; shift 2 ;;
    --expect-text) [ $# -ge 2 ] || fail_usage "--expect-text에 값이 필요하다"; EXPECT_TEXT="$2"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    --confirm-phone) CONFIRM_PHONE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail_usage "알 수 없는 옵션: $1" ;;
  esac
done
case "$BOOT_TIMEOUT" in ''|*[!0-9]*) fail_usage "--boot-timeout은 초(숫자)여야 한다: $BOOT_TIMEOUT" ;; esac
[ "$BOOT_TIMEOUT" -ge 5 ] || fail_usage "--boot-timeout은 5초 이상이어야 한다"
[ -n "$DEVICES" ] || DEVICES="$DEFAULT_DEVICES"

# 대상 값 검사: phone | running | AVD이름[:API]
for d in $DEVICES; do
  case "$d" in
    phone|running) ;;
    *:*) case "${d%%:*}" in ''|*[!A-Za-z0-9_.-]*) fail_usage "AVD 이름 모양이 잘못됐다: $d" ;; esac
         case "${d##*:}" in ''|*[!0-9]*) fail_usage "API 값은 숫자여야 한다: $d" ;; esac ;;
    *[!A-Za-z0-9_.-]*) fail_usage "대상 모양이 잘못됐다: $d (phone, running, AVD 이름 중 하나)" ;;
  esac
done

dev_name() { case "$1" in *:*) echo "${1%%:*}" ;; *) echo "$1" ;; esac; }
dev_api() { case "$1" in *:*) echo "${1##*:}" ;; *) echo "" ;; esac; }

print_plan() {
  echo "스모크 계획 (기기에는 아무것도 하지 않음)"
  echo "  APK: ${APK#"$ROOT"/}$([ -f "$APK" ] || echo ' (아직 없음: cd android && ./gradlew assembleDebug)')"
  echo "  결과 폴더: ${OUT#"$ROOT"/}"
  echo "  부팅 대기 한도: ${BOOT_TIMEOUT}초, 첫 화면 글자: $EXPECT_TEXT"
  local d
  for d in $DEVICES; do
    case "$d" in
      phone) echo "  대상: 폰 (ANDROID_SERIAL로 고름, 일련번호는 남기지 않음)$([ "$CONFIRM_PHONE" = 1 ] || echo ' - 사용자의 허락(--confirm-phone)이 없어 실제 실행에서는 거부된다')" ;;
      running) echo "  대상: 이미 켜져 있는 에뮬레이터(끄지 않음)" ;;
      *) echo "  대상: 에뮬레이터 $(dev_name "$d")$([ -n "$(dev_api "$d")" ] && echo " (API $(dev_api "$d") 확인)") - 이미 켜져 있으면 그것을 쓰고 끄지 않음" ;;
    esac
  done
  [ "$UNINSTALL" = 1 ] && echo "  끝에 앱을 지운다" || echo "  끝에 앱 데이터만 지운다(--uninstall이면 앱도 지움)"
}

if [ "$DRY_RUN" = 1 ]; then print_plan; exit 0; fi

# ---- 사전 점검: 없으면 무엇을 설치해야 하는지 알리고 실패한다(스스로 설치하지 않는다) ----
NEED_EMULATOR=0
for d in $DEVICES; do case "$d" in phone|running) ;; *) NEED_EMULATOR=1 ;; esac; done
if ! command -v "$CHIL_ADB_BIN" >/dev/null 2>&1; then
  echo "adb를 찾지 못했다. Android Studio의 SDK Manager에서 'Android SDK Platform-Tools'를 설치하고 PATH에 넣으세요." >&2
  echo "이 스크립트는 아무것도 내려받거나 설치하지 않습니다." >&2
  exit 2
fi
if [ "$NEED_EMULATOR" = 1 ]; then
  if [ ! -x "$CHIL_EMULATOR_BIN" ]; then
    echo "에뮬레이터 실행 파일이 없다: $CHIL_EMULATOR_BIN" >&2
    echo "Android Studio의 SDK Manager에서 'Android Emulator'를 설치하세요(SDK 위치는 ANDROID_HOME으로 알려 줄 수 있다)." >&2
    echo "이 스크립트는 아무것도 내려받거나 설치하지 않습니다." >&2
    exit 2
  fi
  AVD_LIST="$("$CHIL_EMULATOR_BIN" -list-avds 2>/dev/null | tr -d '\r')"
  for d in $DEVICES; do
    case "$d" in phone|running) continue ;; esac
    if ! echo "$AVD_LIST" | grep -qx "$(dev_name "$d")"; then
      echo "AVD '$(dev_name "$d")'가 없다." >&2
      echo "이 스크립트는 AVD를 만들지 않는다(이 Mac에는 cmdline-tools가 없어 avdmanager도 못 쓴다). Android Studio의 Device Manager에서 만드세요." >&2
      echo "지금 있는 AVD: $(echo "$AVD_LIST" | tr '\n' ' ')" >&2
      exit 2
    fi
  done
fi
if [ ! -f "$APK" ]; then
  echo "APK가 없다: $APK" >&2
  echo "먼저 빌드하세요: cd android && ./gradlew assembleDebug (JDK 17, ANDROID_HOME 필요)" >&2
  exit 2
fi
for d in $DEVICES; do
  [ "$d" = phone ] || continue
  if [ "$CONFIRM_PHONE" != 1 ]; then
    echo "폰은 사용자의 개인 기기다. 허락을 받은 뒤 --confirm-phone을 붙여 다시 실행하세요. 지금은 폰에 아무 명령도 보내지 않았다." >&2
    exit 2
  fi
  [ -n "$PHONE_SERIAL" ] || fail_usage "폰 대상은 ANDROID_SERIAL=<adb devices 값>이 필요하다(일련번호는 저장소·출력에 남기지 않는다)"
  case "$PHONE_SERIAL" in emulator-*) fail_usage "폰 대상인데 ANDROID_SERIAL이 에뮬레이터다" ;; esac
  chil_list_serials other | grep -qx "$PHONE_SERIAL" || fail_usage "ANDROID_SERIAL 기기가 adb devices에 없거나 연결 상태가 아니다"
  export CHILPARI_PHONE_CONFIRMED=1
done

mkdir -p "$OUT" || fail_usage "결과 폴더를 만들 수 없다: $OUT"
SUMMARY="$OUT/summary.md"
{ echo "| 대상 | API | 결과 | 비고 |"; echo "|---|---|---|---|"; } >"$SUMMARY"
ANY_FAIL=0
ANY_BOOT_FAIL=0

# ---- 한 기기 ----
REPORT=""
FAILS=0
say() { echo "$*" | tee -a "$REPORT"; }
check() { # check <이름> <통과면 0>
  if [ "$2" -eq 0 ]; then say "PASS  $1"; else say "FAIL  $1"; FAILS=$((FAILS + 1)); fi
}
sdk_of() { adbsh getprop ro.build.version.sdk 2>/dev/null | tr -d '\r'; }

cleanup_device() { # 앱·권한·임시 파일을 되돌린다(폰에서 특히 중요)
  [ -n "$CHIL_SERIAL" ] || return 0
  adbsh am force-stop "$CHIL_PKG" >/dev/null 2>&1
  adbsh pm revoke "$CHIL_PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
  adbsh rm -f /data/local/tmp/chilpari-ui.xml >/dev/null 2>&1
  if [ "$UNINSTALL" = 1 ]; then adbx uninstall "$CHIL_PKG" >/dev/null 2>&1; else adbsh pm clear "$CHIL_PKG" >/dev/null 2>&1; fi
}
on_exit() { cleanup_device; chil_emu_stop; }
trap on_exit EXIT
trap 'exit 130' INT TERM

smoke_checks() { # smoke_checks <대상 폴더> <종류> <API 또는 빈 값>
  local dir="$1" kind="$2" want_api="$3" api label
  api="$(sdk_of)"
  label="$(chil_label "$kind" "$api")"
  say "== $label (API $api) =="
  if [ -n "$want_api" ]; then [ "$api" = "$want_api" ]; check "API가 기대와 같다(기대 $want_api, 실제 $api)" $?; fi

  adbx install -r "$APK" >"$dir/install.txt" 2>&1
  check "APK 설치" $?
  [ "$api" -ge 33 ] 2>/dev/null && adbsh pm grant "$CHIL_PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1

  adbx logcat -c >/dev/null 2>&1
  adbsh am start -W -n "$CHIL_PKG/.MainActivity" >"$dir/start.txt" 2>&1
  local rc=$?
  grep -qiE 'error|exception' "$dir/start.txt" && rc=1
  check "앱 실행(am start)" "$rc"
  sleep "$SETTLE"

  # 화면 확인은 우리 앱이 앞에 있을 때만(폰의 개인 화면이 찍히지 않게)
  chil_ui_dump "$dir/ui.xml"
  rc=$?
  if [ "$rc" -eq 2 ]; then
    check "우리 앱이 앞에 있다(없으면 캡처·dump를 하지 않았다)" 1
  else
    check "uiautomator dump" "$rc"
    if [ "$rc" -eq 0 ]; then
      grep -q "text=\"[^\"]*$EXPECT_TEXT" "$dir/ui.xml"
      check "첫 화면에 '$EXPECT_TEXT' 글자가 있다" $?
      grep -q "package=\"$CHIL_PKG\"" "$dir/ui.xml"
      check "화면의 패키지가 우리 앱이다" $?
      adbx exec-out screencap -p >"$dir/first-screen.png" 2>/dev/null
    fi
  fi

  # 충돌 확인. 폰은 전체 logcat을 저장하지 않는다(우리 앱 줄과 충돌 기록의 우리 앱 부분만).
  if [ "$kind" = phone ]; then
    local pid
    pid="$(adbsh pidof "$CHIL_PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}')"
    if [ -n "$pid" ]; then adbx logcat -d -v threadtime --pid="$pid" >"$dir/logcat-app.txt" 2>/dev/null; else : >"$dir/logcat-app.txt"; fi
    adbx logcat -d -b crash -v threadtime 2>/dev/null | grep -A12 'FATAL EXCEPTION' | grep -B1 -A12 "Process: $CHIL_PKG" >"$dir/crash-app.txt" 2>/dev/null
    [ -s "$dir/crash-app.txt" ]; check "logcat에 우리 앱의 FATAL EXCEPTION이 없다" $((! $? ))
    [ -n "$pid" ]; check "앱 프로세스가 살아 있다" $?
  else
    adbx logcat -d -v threadtime >"$dir/logcat.txt" 2>/dev/null
    grep -q 'FATAL EXCEPTION' "$dir/logcat.txt"; check "logcat에 FATAL EXCEPTION이 없다" $((! $? ))
    grep -q "ANR in $CHIL_PKG" "$dir/logcat.txt"; check "logcat에 ANR이 없다" $((! $? ))
    adbsh pidof "$CHIL_PKG" >/dev/null 2>&1; check "앱 프로세스가 살아 있다" $?
  fi
  SMOKE_API="$api"; SMOKE_LABEL="$label"
}

run_device() { # run_device <대상 값>
  local spec="$1" kind name want_api dir note="" boot_rc=0
  FAILS=0; SMOKE_API="?"; SMOKE_LABEL="$spec"
  name="$(dev_name "$spec")"; want_api="$(dev_api "$spec")"
  dir="$OUT/$name"; mkdir -p "$dir"; REPORT="$dir/smoke.txt"; : >"$REPORT"
  CHIL_SERIAL=""; CHIL_EMU_PID=""; CHIL_EMU_STARTED=0

  case "$spec" in
    phone)
      kind=phone; CHIL_KIND=phone; CHIL_SERIAL="$PHONE_SERIAL"
      say "폰 대상: 사용자의 허락(--confirm-phone)으로 실행한다. 일련번호는 기록하지 않는다." ;;
    running)
      kind=emulator; CHIL_KIND=emulator
      local only; only="$(chil_list_serials emulator)"
      if [ "$(echo "$only" | grep -c .)" -eq 1 ]; then CHIL_SERIAL="$only"
      elif [ -n "$PHONE_SERIAL" ] && echo "$only" | grep -qx "$PHONE_SERIAL"; then CHIL_SERIAL="$PHONE_SERIAL"
      else say "FAIL  켜져 있는 에뮬레이터가 정확히 하나가 아니다(여러 개면 ANDROID_SERIAL=emulator-NNNN)"; FAILS=1; fi ;;
    *)
      kind=emulator; CHIL_KIND=emulator
      local running; running="$(chil_find_running_avd "$name")"
      if [ -n "$running" ]; then
        CHIL_SERIAL="$running"
        say "이미 켜져 있는 $name 에뮬레이터를 쓴다(끄지 않는다)."
      else
        say "에뮬레이터를 켠다: $name (헤드리스). 로그: ${dir#"$ROOT"/}/emulator.log"
        chil_emu_start "$name" "$dir/emulator.log" || FAILS=1
      fi ;;
  esac

  if [ "$FAILS" -eq 0 ]; then
    chil_wait_boot "$BOOT_TIMEOUT"; boot_rc=$?
    if [ "$boot_rc" -ne 0 ]; then
      FAILS=1; ANY_BOOT_FAIL=1
      if [ "$boot_rc" -eq 3 ]; then note="에뮬레이터가 부팅 중 종료됨"; else note="부팅 시간 초과(${BOOT_TIMEOUT}초)"; fi
      say "FAIL  부팅: $note. 에뮬레이터 로그: ${dir#"$ROOT"/}/emulator.log"
    else
      smoke_checks "$dir" "$kind" "$want_api"
      note="${FAILS}건 실패"
    fi
  else
    note="대상을 정하지 못함"
  fi

  cleanup_device
  chil_emu_stop
  local result=PASS
  [ "$FAILS" -eq 0 ] && note="" || { result=FAIL; ANY_FAIL=1; }
  echo "| $SMOKE_LABEL | $SMOKE_API | $result | $note |" >>"$SUMMARY"
  say "-- $SMOKE_LABEL: $result $note"
  CHIL_SERIAL=""
}

for d in $DEVICES; do run_device "$d"; done
echo
cat "$SUMMARY"
echo "결과 폴더: ${OUT#"$ROOT"/}"
if [ "$ANY_BOOT_FAIL" = 1 ]; then exit 3; fi
[ "$ANY_FAIL" -eq 0 ]
