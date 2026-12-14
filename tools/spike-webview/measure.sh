#!/usr/bin/env bash
# 스파이크 #84 측정 재실행 스크립트(adb). 기기 한 대에서 조건별 박동을 재고 logcat 파일을 남긴다.
#
# 사용:
#   ANDROID_SERIAL=<adb devices 값> tools/spike-webview/measure.sh <출력 폴더> [조건 초(기본 300)]
# 환경 변수:
#   SKIP_OTHER_APP=1  설정 앱을 앞에 띄우는 조건(c3)을 건너뛴다(개인 폰에서는 건너뜀)
#   SKIP_SCREEN=1     화면 끔·Doze 조건(c4, c5)을 건너뛴다
# 전제: android/ 에서 `./gradlew assembleDebug`를 마친 상태. 우리 디버그 앱만 설치·실행하고,
# 끝에 권한을 되돌리고 앱을 지운다. 일련번호는 어디에도 쓰지 않는다.
set -u
OUT="${1:?출력 폴더}"
D="${2:-300}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APK="$HERE/../../android/app/build/outputs/apk/debug/app-debug.apk"
PKG=kr.chilpari.board
SVC="$PKG/.spike.SpikeService"
mkdir -p "$OUT"
LOG="$OUT/logcat.txt"

A() { adb shell "$@"; }
svc() { # svc <cmd> [mode] [name]
  A am start-foreground-service -n "$SVC" --es cmd "$1" ${2:+--es mode "$2"} ${3:+--es name "$3"} >/dev/null
}
mark() { svc mark "" "$1"; }
wake_state() { A dumpsys power | grep -o 'mWakefulness=[A-Za-z]*' | head -1; }
window() { # window <이름> <초>  (표지 사이를 잼)
  sleep 5; mark "begin:$1"; sleep "$2"; mark "end:$1"
}
cleanup() {
  A dumpsys deviceidle unforce >/dev/null 2>&1
  svc stop >/dev/null 2>&1
  A appops set "$PKG" SYSTEM_ALERT_WINDOW default >/dev/null 2>&1
  A pm revoke "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
  [ -n "${LOGPID:-}" ] && kill "$LOGPID" 2>/dev/null
  adb uninstall "$PKG" >/dev/null 2>&1
  echo "정리 끝: 권한 되돌림, 앱 삭제"
}
trap cleanup EXIT

adb install -r "$APK" >/dev/null || exit 1
A appops set "$PKG" SYSTEM_ALERT_WINDOW allow
A pm grant "$PKG" android.permission.POST_NOTIFICATIONS
adb logcat -c
adb logcat -v threadtime -s SpikeHB:I SpikeMark:I SpikeVS:I SpikeLog:I > "$LOG" &
LOGPID=$!
sleep 1

echo "== c1 앞에 있음"
A am start -n "$PKG/.spike.SpikeActivity" >/dev/null
svc start 1x1
window c1_front "$D"

echo "== c2 홈"
A input keyevent KEYCODE_HOME
window c2_home_1x1 "$D"

echo "== 변형: alpha0, full (홈 상태)"
svc start alpha0; window c6_home_alpha0 "$D"
svc start full;   window c6_home_full "$D"
svc start 1x1

echo "== c7 대조군: 창에 붙이지 않음"
svc start detached; window c7_detached "$D"
svc start 1x1; sleep 5

echo "== 다리·evaluateJavascript 도달 범위"
svc eval; sleep 2

echo "== 그려짐 콜백: 1x1에서 전체로 키우기 5회"
for i in 1 2 3 4 5; do svc shrink; sleep 3; svc grow; sleep 3; done
svc shrink; sleep 3

if [ "${SKIP_OTHER_APP:-0}" != 1 ]; then
  echo "== c3 다른 앱(설정)이 앞에 있음"
  A am start -a android.settings.SETTINGS >/dev/null
  window c3_other_app "$D"
  A input keyevent KEYCODE_HOME
fi

echo "== 서비스 프로세스 kill"
PID=$(A pidof "$PKG" | tr -d '\r')
mark "begin:c8_kill"
A run-as "$PKG" kill -9 "$PID"
for i in $(seq 1 60); do
  NEW=$(A pidof "$PKG" | tr -d '\r')
  [ -n "$NEW" ] && [ "$NEW" != "$PID" ] && { echo "되살아남: ${i}초 뒤"; break; }
  sleep 1
done
sleep 30; mark "end:c8_kill"

echo "== 오버레이 권한 회수 시 창이 안 붙는지"
A appops set "$PKG" SYSTEM_ALERT_WINDOW deny
svc stop; sleep 2; svc start 1x1; sleep 5
A appops set "$PKG" SYSTEM_ALERT_WINDOW allow
svc stop; sleep 2; svc start 1x1; sleep 5

if [ "${SKIP_SCREEN:-0}" != 1 ]; then
  echo "== c4 화면 끔 후 켬"
  [ "$(wake_state)" = "mWakefulness=Awake" ] && A input keyevent KEYCODE_SLEEP
  sleep 5; mark "begin:c4_screen_off"; sleep "$D"
  A input keyevent KEYCODE_WAKEUP; sleep 30; mark "end:c4_screen_off"

  echo "== c5 Doze 강제"
  A input keyevent KEYCODE_SLEEP; sleep 5
  A dumpsys deviceidle force-idle | head -2
  mark "begin:c5_doze"; sleep "$D"; mark "end:c5_doze"
  A dumpsys deviceidle unforce
  A input keyevent KEYCODE_WAKEUP
fi

sleep 3
node "$HERE/parse-log.mjs" "$LOG" > "$OUT/result.md"
echo "결과: $OUT/result.md"
