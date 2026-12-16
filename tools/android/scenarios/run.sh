#!/usr/bin/env bash
# 기기·에뮬레이터 시나리오 스위트를 한 명령으로 돌린다 (이슈 #69, docs/spec-poc2.md 5장).
#   순서: (허락받은) 폰 -> 이미 켜진 에뮬레이터 -> Pixel_4_API_30(Android 11) -> Pixel_6_Pro_API_33(Android 13)
#   각 대상: 에뮬레이터를 헤드리스로 켜고(이미 켜진 것은 쓰되 끄지 않음) 시나리오 11개를 돌린 뒤, 우리가 켠 것만 PID로 끈다.
#   결과: build/scenario-report/report.md(시나리오 x 대상 표)와 대상별 폴더(result.json, 실패한 시나리오의 logcat·보고 기록·캡처)
#
# 사용:
#   tools/android/scenarios/run.sh [--device 대상]... [--only 1,3,5-7] [--out 폴더] [--apk 경로] [옵션]
#   대상: AVD 이름(또는 AVD이름:API), `running`(이미 켜진 에뮬레이터 하나, CI), `phone`
# 옵션:
#   --confirm-phone   폰 대상을 쓴다는 사용자의 허락(없으면 폰에는 아무 명령도 보내지 않는다). 폰은 ANDROID_SERIAL=<값>으로 고른다
#   --boot-timeout 초 에뮬레이터 부팅 대기 한도(기본 300)
#   --dry-run         계획(대상 순서, 시나리오 번호)만 출력하고 기기에는 아무것도 하지 않는다
#   -h, --help        도움말
# 전제: `cd android && ./gradlew assembleDebug`로 디버그 APK를 만든 상태(가짜 TTS 엔진·원격 점검이 debug에만 있다). Node 22.
# 아무것도 내려받거나 설치하지 않는다. 가짜 보드 서버는 이 Mac의 루프백에서만 돌고(포트는 실행 때 정해진다) 연결 코드·토큰은 저장소에 없다.
# 시나리오 전체는 대상 하나에 약 10~15분 걸린다(자동 닫힘 20초, 재부팅 등). 종료 코드: 0 전부 통과(건너뜀 제외), 1 실패 있음, 2 사용법·환경 오류, 3 대상을 끝까지 돌리지 못함.
# CI에서는 에뮬레이터 부분만 선택 실행한다(`--device running`, 수동·야간). 폰 시나리오는 사람이 이 Mac에서 돌린다.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# shellcheck source=../lib.sh
. "$HERE/../lib.sh"

APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
OUT="$ROOT/build/scenario-report"
BOOT_TIMEOUT=300
ONLY=""
DRY_RUN=0
CONFIRM_PHONE=0
DEVICES=()
PHONE_SERIAL="${ANDROID_SERIAL:-}"
unset ANDROID_SERIAL # 기기는 adbx·device-run의 -s로만 고른다

usage() { sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }
fail_usage() { echo "오류: $*" >&2; echo "도움말: tools/android/scenarios/run.sh --help" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --device) [ $# -ge 2 ] || fail_usage "--device에 값이 필요하다"; DEVICES+=("$2"); shift 2 ;;
    --device=*) DEVICES+=("${1#--device=}"); shift ;;
    --only) [ $# -ge 2 ] || fail_usage "--only에 값이 필요하다"; ONLY="$2"; shift 2 ;;
    --out) [ $# -ge 2 ] || fail_usage "--out에 값이 필요하다"; OUT="$2"; shift 2 ;;
    --apk) [ $# -ge 2 ] || fail_usage "--apk에 값이 필요하다"; APK="$2"; shift 2 ;;
    --boot-timeout) [ $# -ge 2 ] || fail_usage "--boot-timeout에 값이 필요하다"; BOOT_TIMEOUT="$2"; shift 2 ;;
    --confirm-phone) CONFIRM_PHONE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail_usage "알 수 없는 옵션: $1" ;;
  esac
done
case "$BOOT_TIMEOUT" in ''|*[!0-9]*) fail_usage "--boot-timeout은 초(숫자)여야 한다" ;; esac
[ "$BOOT_TIMEOUT" -ge 5 ] || fail_usage "--boot-timeout은 5초 이상이어야 한다"
command -v node >/dev/null 2>&1 || { echo "node(22 이상)가 필요하다" >&2; exit 2; }

# ---- 계획(순서·허락·번호 검사)은 Node의 plan.mjs가 한다 ----
PLAN_ARGS=()
for d in ${DEVICES[@]+"${DEVICES[@]}"}; do PLAN_ARGS+=(--device "$d"); done
[ -n "$ONLY" ] && PLAN_ARGS+=(--only "$ONLY")
[ "$CONFIRM_PHONE" = 1 ] && PLAN_ARGS+=(--confirm-phone)
ATTACHED=""
if [ "$DRY_RUN" != 1 ] && command -v "$CHIL_ADB_BIN" >/dev/null 2>&1; then ATTACHED="$(chil_list_all_serials | paste -sd, -)"; fi
if [ "$DRY_RUN" = 1 ]; then ATTACHED="${PHONE_SERIAL}"; fi # 계획 확인만 하는 실행은 기기 목록을 읽지 않는다
PLAN="$(ANDROID_SERIAL="$PHONE_SERIAL" node "$HERE/plan.mjs" ${PLAN_ARGS[@]+"${PLAN_ARGS[@]}"} --attached "$ATTACHED")" || exit 2
TARGETS="$(echo "$PLAN" | grep -v '^#')"
ONLY_IDS="$(echo "$PLAN" | sed -n 's/^# only=//p')"

if [ "$DRY_RUN" = 1 ]; then
  echo "시나리오 계획 (기기에는 아무것도 하지 않음)"
  echo "  시나리오 번호: $ONLY_IDS"
  echo "  APK: ${APK#"$ROOT"/}$([ -f "$APK" ] || echo ' (아직 없음: cd android && ./gradlew assembleDebug)')"
  echo "  결과 폴더: ${OUT#"$ROOT"/}"
  echo "  대상 순서:"
  for t in $TARGETS; do echo "    - $t"; done
  exit 0
fi

# ---- 사전 점검(없으면 알리고 실패, 설치하지 않는다) ----
command -v "$CHIL_ADB_BIN" >/dev/null 2>&1 || { echo "adb를 찾지 못했다. SDK Manager에서 'Android SDK Platform-Tools'를 설치하세요(이 스크립트는 아무것도 설치하지 않는다)." >&2; exit 2; }
NEED_EMU=0
for t in $TARGETS; do case "$t" in phone|running) ;; *) NEED_EMU=1 ;; esac; done
if [ "$NEED_EMU" = 1 ]; then
  [ -x "$CHIL_EMULATOR_BIN" ] || { echo "에뮬레이터 실행 파일이 없다: $CHIL_EMULATOR_BIN. SDK Manager에서 'Android Emulator'를 설치하세요(이 스크립트는 아무것도 설치하지 않는다)." >&2; exit 2; }
  AVD_LIST="$("$CHIL_EMULATOR_BIN" -list-avds 2>/dev/null | tr -d '\r')"
  for t in $TARGETS; do
    case "$t" in phone|running) continue ;; esac
    echo "$AVD_LIST" | grep -qx "${t%%:*}" || { echo "AVD '${t%%:*}'가 없다. 이 스크립트는 AVD를 만들지 않는다(Android Studio의 Device Manager에서 만드세요). 지금 있는 AVD: $(echo "$AVD_LIST" | tr '\n' ' ')" >&2; exit 2; }
  done
fi
[ -f "$APK" ] || { echo "APK가 없다: $APK. 먼저 cd android && ./gradlew assembleDebug" >&2; exit 2; }

mkdir -p "$OUT" || fail_usage "결과 폴더를 만들 수 없다"
OVERALL=0

on_exit() { chil_emu_stop; }
trap on_exit EXIT
trap 'exit 130' INT TERM

run_node() { # run_node <대상 폴더 이름> <종류> <순서> [env...]
  local name="$1" kind="$2" rank="$3" api label rc
  api="$(adbsh getprop ro.build.version.sdk 2>/dev/null | tr -d '\r')"
  label="$(chil_label "$kind" "$api")"
  echo "=== 대상: $label (API $api) ==="
  CHILPARI_PHONE_CONFIRMED="${CHILPARI_PHONE_CONFIRMED:-0}" node "$HERE/device-run.mjs" --serial "$CHIL_SERIAL" --kind "$kind" --label "$label" --rank "$rank" --out "$OUT/$name" --apk "$APK" --only "$ONLY_IDS"
  rc=$?
  [ "$rc" -eq 0 ] || { [ "$OVERALL" -eq 3 ] || OVERALL=$rc; }
}

for t in $TARGETS; do
  CHIL_SERIAL=""; CHIL_EMU_PID=""; CHIL_EMU_STARTED=0
  case "$t" in
    phone)
      CHIL_KIND=phone; CHIL_SERIAL="$PHONE_SERIAL"; export CHILPARI_PHONE_CONFIRMED=1
      echo "폰 대상: 사용자의 허락(--confirm-phone)으로 실행한다. 일련번호는 기록하지 않는다."
      run_node phone phone 0 ;;
    running)
      CHIL_KIND=emulator
      only="$(chil_list_serials emulator)"
      if [ "$(echo "$only" | grep -c .)" -ne 1 ]; then echo "켜져 있는 에뮬레이터가 정확히 하나가 아니다" >&2; OVERALL=3; continue; fi
      CHIL_SERIAL="$only"; run_node running emulator 1 ;;
    *)
      CHIL_KIND=emulator
      name="${t%%:*}"; mkdir -p "$OUT/$name"
      running="$(chil_find_running_avd "$name")"
      if [ -n "$running" ]; then
        CHIL_SERIAL="$running"; echo "이미 켜져 있는 $name 에뮬레이터를 쓴다(끄지 않는다)."
      else
        echo "에뮬레이터를 켠다: $name (헤드리스). 로그: ${OUT#"$ROOT"/}/$name/emulator.log"
        chil_emu_start "$name" "$OUT/$name/emulator.log" || { OVERALL=3; continue; }
      fi
      chil_wait_boot "$BOOT_TIMEOUT"; brc=$?
      if [ "$brc" -ne 0 ]; then
        echo "부팅 실패(시간 초과 또는 종료). 에뮬레이터 로그: ${OUT#"$ROOT"/}/$name/emulator.log" >&2
        OVERALL=3; chil_emu_stop; continue
      fi
      api_now="$(adbsh getprop ro.build.version.sdk | tr -d '\r')"
      run_node "$name" emulator "$api_now"
      chil_emu_stop ;;
  esac
done

node "$HERE/report.mjs" "$OUT"
rrc=$?
echo "결과표: ${OUT#"$ROOT"/}/report.md"
[ "$OVERALL" -ne 0 ] && exit "$OVERALL"
exit "$rrc"
