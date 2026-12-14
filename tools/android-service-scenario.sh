#!/usr/bin/env bash
# 포그라운드 서비스(#63) 기기 시나리오 스크립트. adb로 기기 한 대(폰 먼저, 이어서 에뮬레이터 Android 11·13)를 확인한다.
#
# 자동 시험(JVM)이 확인하지 못하는 것만 본다: 시스템이 서비스를 진짜 포그라운드로 올렸는지, 서비스 유형, 락, 알림 채널,
# 프로세스가 죽은 뒤 되살아나는지, 알림 권한 거부에서도 서비스가 도는지.
#
# 사용:
#   ANDROID_SERIAL=<adb devices에 나온 값> tools/android-service-scenario.sh <출력 폴더>
# 환경 변수:
#   SKIP_ASK=1        설치를 묻지 않고 진행한다(사람이 없는 자동 실행용)
#   HAS_CONNECTION=1  기기에 이미 연결 코드가 저장돼 있음(가짜 보드 서버용 코드, 연결 설정 이슈 #65의 입구로 넣은 뒤). 없으면
#                     "연결 설정 없음" 시나리오(서비스가 알아서 멈춤)만 본다.
# 전제: android/ 에서 `./gradlew assembleDebug`를 마친 상태. 서비스를 adb로 시작하려면 debug 빌드(debug 매니페스트만 exported)여야 한다.
# 우리 디버그 앱만 설치·실행하고, 끝에 권한을 되돌리고 앱을 지운다. 일련번호·모델명은 어디에도 쓰지 않는다.
# 이 스크립트는 코드 저장소에 있을 뿐 CI에서 돌지 않는다(사람이 기기를 골라 직접 돌린다). 토큰·호출 내용은 출력하지 않는다.
set -u
OUT="${1:?출력 폴더}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APK="$HERE/../android/app/build/outputs/apk/debug/app-debug.apk"
PKG=kr.chilpari.board
SVC="$PKG/.BoardService"
mkdir -p "$OUT"
REPORT="$OUT/service-scenario.txt"
: > "$REPORT"
FAILS=0

: "${ANDROID_SERIAL:?ANDROID_SERIAL을 정하세요(adb devices의 값). 일련번호는 저장소에 쓰지 않습니다}"

A() { adb shell "$@"; }
say() { echo "$*" | tee -a "$REPORT"; }
check() { # check <이름> <통과면 0>
  if [ "$2" -eq 0 ]; then say "PASS  $1"; else say "FAIL  $1"; FAILS=$((FAILS + 1)); fi
}
api() { A getprop ro.build.version.sdk | tr -d '\r'; }
svc_dump() { A dumpsys activity services "$PKG" 2>/dev/null; }
svc_running() { svc_dump | grep -q "ServiceRecord.*BoardService"; }
svc_foreground() { svc_dump | grep -q "isForeground=true"; }
fg_type() { svc_dump | grep -o "foregroundServiceType=0x[0-9a-fA-F]*" | head -1; }
wake_lock_held() { A dumpsys power 2>/dev/null | grep -q "PARTIAL_WAKE_LOCK.*chilpari:poller"; }
wifi_lock_held() { A dumpsys wifi 2>/dev/null | grep -qi "chilpari:poller"; }
start_service() { A am start-foreground-service -n "$SVC" >/dev/null 2>&1; }
wait_for() { # wait_for <초> <함수...>
  local n="$1"; shift
  for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 1; done
  return 1
}
gone() { ! svc_running; }

cleanup() {
  A am stopservice -n "$SVC" >/dev/null 2>&1
  A pm revoke "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
  adb uninstall "$PKG" >/dev/null 2>&1
  say "정리 끝: 서비스 중지, 권한 되돌림, 앱 삭제"
}
trap cleanup EXIT

SDK="$(api)"
say "기기 API 수준: $SDK"
[ -f "$APK" ] || { say "APK 없음: android/에서 ./gradlew assembleDebug 먼저"; exit 2; }
adb install -r "$APK" >/dev/null || { say "설치 실패"; exit 2; }

# ---- 1. 알림 권한 분기 ----
if [ "$SDK" -ge 33 ]; then
  A pm revoke "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
  start_service
  if [ "${HAS_CONNECTION:-0}" = 1 ]; then
    wait_for 10 svc_foreground
    check "API $SDK 알림 권한 거부에서도 서비스가 포그라운드로 돈다" $?
    A pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
    sleep 2
    check "알림 권한을 허용해도 서비스는 계속 돈다" "$(svc_foreground; echo $?)"
  else
    say "SKIP  권한 거부 중 서비스 유지: HAS_CONNECTION=1이 아니면 서비스가 설정 없음으로 곧 멈춘다"
  fi
else
  say "INFO  API $SDK: 알림 권한이 런타임에 없다(요청 분기 없음). 아래 시나리오로 서비스만 본다"
fi

# ---- 2. 연결 설정 없음: 포그라운드로 들어갔다가 알아서 멈춘다 ----
A am stopservice -n "$SVC" >/dev/null 2>&1
sleep 1
if [ "${HAS_CONNECTION:-0}" != 1 ]; then
  start_service
  wait_for 15 gone
  check "연결 설정이 없으면 서비스가 스스로 멈춘다(재시작 반복 없음)" $?
  sleep 5
  gone
  check "멈춘 뒤 5초 동안 다시 살아나지 않는다" $?
  wake_lock_held
  check "멈춘 뒤 웨이크락이 남아 있지 않다" "$([ $? -ne 0 ]; echo $?)"
  say "INFO  이하 시나리오는 연결 설정이 있어야 한다(HAS_CONNECTION=1)"
  exit_code=$([ "$FAILS" -eq 0 ]; echo $?)
  say "끝. 실패 $FAILS건"
  exit "$exit_code"
fi

# ---- 3. 연결 설정 있음 ----
start_service
wait_for 10 svc_foreground
check "서비스가 포그라운드로 올라간다" $?
if [ "$SDK" -ge 34 ]; then
  fg_type | grep -q "0x40000000"
  check "서비스 유형이 specialUse(0x40000000)다" $?
fi
fg_type | grep -qE "=0x0*1$"
check "서비스 유형이 dataSync가 아니다" "$([ $? -ne 0 ]; echo $?)"
wake_lock_held
check "부분 웨이크락을 쥔다" $?
wifi_lock_held
check "와이파이락을 쥔다" $?
A dumpsys notification --noredact 2>/dev/null | grep -q "board_poller"
check "알림 채널 board_poller가 있다" $?

# ---- 4. 죽으면 되살아난다 ----
# 포그라운드 서비스 프로세스는 `am kill`로 죽지 않을 수 있다(안전하게 죽일 수 있는 백그라운드 프로세스만 죽인다). 그래서 둘 다 해 본다.
A am kill "$PKG" >/dev/null 2>&1
sleep 2
if svc_running; then
  say "INFO  am kill: 포그라운드 서비스 프로세스는 죽지 않았다(정상)"
fi
A am crash "$PKG" >/dev/null 2>&1
wait_for 20 gone
say "INFO  am crash로 프로세스를 죽였다. 되살아나기를 기다린다(START_STICKY, 시스템이 몇 초 뒤 되살린다)"
wait_for 60 svc_foreground
check "프로세스가 죽은 뒤 서비스가 되살아나 다시 포그라운드가 된다" $?
wake_lock_held
check "되살아난 서비스가 웨이크락을 다시 쥔다" $?
wifi_lock_held
check "되살아난 서비스가 와이파이락을 다시 쥔다" $?

# ---- 5. 중지 경로: 서비스를 끝내면 락이 풀린다 ----
A am stopservice -n "$SVC" >/dev/null 2>&1
wait_for 10 gone
check "stopService로 서비스가 끝난다" $?
wake_lock_held
check "끝난 뒤 웨이크락이 풀렸다" "$([ $? -ne 0 ]; echo $?)"
wifi_lock_held
check "끝난 뒤 와이파이락이 풀렸다" "$([ $? -ne 0 ]; echo $?)"

say "끝. 실패 $FAILS건. 보고서: $REPORT"
[ "$FAILS" -eq 0 ]
