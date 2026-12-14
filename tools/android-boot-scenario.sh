#!/usr/bin/env bash
# 부팅 자동 시작(#64) 기기 시나리오 스크립트. 에뮬레이터(Android 11 `Pixel_4_API_30`, Android 13 `Pixel_6_Pro_API_33`)에서 돌린다.
#
# 자동 시험(JVM)이 확인하지 못하는 것만 본다: 시스템이 정말 BOOT_COMPLETED·MY_PACKAGE_REPLACED를 이 앱에 보내는지,
# 재시작 뒤 사람 손 없이 서비스가 포그라운드로 살아 있는지, 첫 폴링까지 걸린 시간, 연결 코드가 없을 때 서비스도 알림도 없는지.
# 개인 폰은 잠금 화면 때문에 쓰지 않는다(spec-poc2 5-2). 실제 보드 펌웨어의 부팅 시작은 사람이 보드에서 확인한다.
#
# 사용:
#   ANDROID_SERIAL=<adb devices에 나온 에뮬레이터 값> tools/android-boot-scenario.sh <출력 폴더>
# 환경 변수:
#   HAS_CONNECTION=1  기기 앱에 연결 코드가 이미 저장돼 있음(가짜 보드 서버용 코드, 연결 설정 이슈 #65 화면으로 넣은 뒤).
#                     폴링이 실제로 나가는 시간까지 본다. 없으면 "코드 없음" 시나리오(서비스·알림 없음)만 본다.
#   POLL_LOG_TAG      첫 폴링을 알리는 logcat 줄을 찾을 패턴(기본 "ChilpariPoll"). 앱의 폴링 로그 이름이 바뀌면 맞춘다.
#   BOOT_WAIT_SEC     재시작 뒤 부팅 완료를 기다리는 최대 초(기본 180)
# 전제: android/ 에서 `./gradlew assembleDebug`를 마친 상태(디버그 빌드).
# 우리 디버그 앱만 설치·지운다. 일련번호·모델명·연결 코드는 어디에도 쓰지 않는다.
# 이 스크립트는 코드 저장소에 있을 뿐 CI에서 돌지 않는다(사람이 기기를 골라 직접 돌린다). `needs-device-test`.
set -u
OUT="${1:?출력 폴더}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APK="$HERE/../android/app/build/outputs/apk/debug/app-debug.apk"
PKG=kr.chilpari.board
POLL_LOG_TAG="${POLL_LOG_TAG:-ChilpariPoll}"
BOOT_WAIT_SEC="${BOOT_WAIT_SEC:-180}"
mkdir -p "$OUT"
REPORT="$OUT/boot-scenario.txt"
: > "$REPORT"
FAILS=0

: "${ANDROID_SERIAL:?ANDROID_SERIAL을 정하세요(adb devices의 값). 일련번호는 저장소에 쓰지 않습니다}"
case "$ANDROID_SERIAL" in
  emulator-*) ;;
  *) echo "에뮬레이터만 쓴다(개인 폰은 잠금 화면 때문에 제외). ANDROID_SERIAL=emulator-NNNN" >&2; exit 2 ;;
esac

A() { adb shell "$@"; }
say() { echo "$*" | tee -a "$REPORT"; }
check() { # check <이름> <통과면 0>
  if [ "$2" -eq 0 ]; then say "PASS  $1"; else say "FAIL  $1"; FAILS=$((FAILS + 1)); fi
}
now_ms() { python3 -c 'import time;print(int(time.time()*1000))'; }
svc_running() { A dumpsys activity services "$PKG" 2>/dev/null | grep -q "ServiceRecord.*BoardService"; }
svc_foreground() { A dumpsys activity services "$PKG" 2>/dev/null | grep -q "isForeground=true"; }
notif_posted() { A dumpsys notification --noredact 2>/dev/null | grep -q "pkg=$PKG"; }
wait_boot() { # 부팅이 끝나고 사용자 잠금이 풀릴 때까지
  adb wait-for-device
  local t=0
  until [ "$(A getprop sys.boot_completed | tr -d '\r')" = "1" ]; do
    sleep 2; t=$((t + 2)); [ "$t" -ge "$BOOT_WAIT_SEC" ] && return 1
  done
  until A cmd user is-user-unlocked 2>/dev/null | grep -qi true || [ "$t" -ge "$BOOT_WAIT_SEC" ]; do sleep 2; t=$((t + 2)); done
  return 0
}
# 부팅 뒤 서비스가 뜰 때까지 최대 N초 기다리고 걸린 초를 돌려준다(못 뜨면 빈 값).
wait_service() {
  local t=0
  while [ "$t" -lt "$1" ]; do svc_running && { echo "$t"; return 0; }; sleep 1; t=$((t + 1)); done
  return 1
}

adb get-state >/dev/null 2>&1 || { echo "기기를 찾지 못했다" >&2; exit 2; }
SDK="$(A getprop ro.build.version.sdk | tr -d '\r')"
say "== 부팅 시작 시나리오 (SDK $SDK) =="

[ -f "$APK" ] || { echo "APK가 없다: android/ 에서 ./gradlew assembleDebug" >&2; exit 2; }
adb install -r "$APK" >/dev/null || { echo "설치 실패" >&2; exit 2; }

# --- 1. 연결 코드가 없을 때: 재부팅해도 서비스·알림이 없다 ---
A pm clear "$PKG" >/dev/null
say "-- 1. 연결 코드 없음 --"
adb reboot
wait_boot; check "부팅 완료" $?
sleep 20 # 수신기가 돌 시간
svc_running; check "연결 코드 없음: 서비스가 없다" $((! $? ))
notif_posted; check "연결 코드 없음: 알림이 없다" $((! $? ))

# --- 2. 연결 코드가 있을 때: 재부팅 뒤 사람 손 없이 서비스가 산다 ---
if [ "${HAS_CONNECTION:-0}" = "1" ]; then
  say "-- 2. 연결 코드 있음 (사람이 먼저 앱에서 코드를 저장해 둔 상태) --"
  read -r -p "에뮬레이터의 앱에서 가짜 보드 서버용 연결 코드를 저장한 뒤 Enter: " _
  adb logcat -c
  adb reboot
  T0="$(now_ms)"
  wait_boot; check "부팅 완료" $?
  SECS="$(wait_service 120)"; check "재부팅 뒤 서비스가 떠 있다(${SECS:-없음}초 뒤)" $?
  svc_foreground; check "서비스가 포그라운드다" $?
  # 첫 폴링: 앱 로그에서 폴링 줄이 처음 나온 시각
  for _ in $(seq 1 60); do
    adb logcat -d -v epoch 2>/dev/null | grep -q "$POLL_LOG_TAG" && break
    sleep 1
  done
  T1="$(now_ms)"
  adb logcat -d -s "ChilpariBoot:I" | sed 's/^/   /' | tee -a "$REPORT" >/dev/null
  if adb logcat -d 2>/dev/null | grep -q "$POLL_LOG_TAG"; then
    check "첫 폴링이 일어났다" 0
    say "INFO  부팅 명령부터 첫 폴링 확인까지 약 $(( (T1 - T0) / 1000 ))초(재부팅 시간 포함, 기록용)"
  else
    check "첫 폴링이 일어났다" 1
  fi

  # --- 3. 앱 업데이트(MY_PACKAGE_REPLACED) 뒤 재시작 ---
  say "-- 3. 앱 업데이트 뒤 --"
  adb install -r "$APK" >/dev/null
  SECS="$(wait_service 30)"; check "업데이트 뒤 서비스가 다시 떠 있다(${SECS:-없음}초 뒤)" $?
else
  say "SKIP  연결 코드 있는 시나리오(HAS_CONNECTION=1로 켠다)"
fi

# --- 끝: 우리 앱 데이터를 지운다 ---
A pm clear "$PKG" >/dev/null
say "== 끝: 실패 $FAILS 건. 결과 파일: $REPORT =="
[ "$FAILS" -eq 0 ]
