#!/usr/bin/env bash
# 앱 업데이트 끝까지 시험(에뮬레이터 전용, 2026-12-30 현장 뒤): 새 판 확인 → `새 버전` 표시 → [새 버전 설치] → 시스템 설치 화면 →
# 칠판 화면이 다시 켜짐 → 확인 문구. 실제 공개 Release와 정식 서명은 쓰지 않는다:
#   - 옛 판: 지금 판 번호의 debug APK, 가짜 최신판 폴더(http://127.0.0.1:<포트>/, adb reverse)를 보게 만든다(-PchilpariReleaseBaseUrl).
#   - 새 판: 판 번호를 하나 올린 debug APK(-PchilpariTestVersionCode·Name). 둘 다 같은 debug 서명이라 덮어 설치된다.
# 이 속성들은 debug 빌드에만 들어가고 release에는 없다(android/app/build.gradle.kts).
#
# 사용: ANDROID_SERIAL=emulator-5554 tools/android/update-e2e.sh [--port 8799] [--skip-build]
#   이미 켜진 에뮬레이터 하나에서 돈다(에뮬레이터를 켜고 끄지 않는다). 폰에는 쓰지 않는다.
# 결과 APK: build/update-e2e/old.apk, new.apk. 끝나면 android/app/build의 debug APK는 보통 판으로 다시 만든다.
# 종료 코드: 0 통과, 1 확인 실패, 2 사용법·환경 오류
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PORT=8799
BUILD=1
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --skip-build) BUILD=0; shift ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "알 수 없는 옵션: $1" >&2; exit 2 ;;
  esac
done
SERIAL="${ANDROID_SERIAL:-}"
case "$SERIAL" in emulator-[0-9]*) ;; *) echo "ANDROID_SERIAL=emulator-<포트>로 켜진 에뮬레이터를 고르세요(폰은 쓰지 않는다)" >&2; exit 2 ;; esac
case "$PORT" in ''|*[!0-9]*) echo "--port는 숫자" >&2; exit 2 ;; esac

TOML="$ROOT/android/gradle/libs.versions.toml"
CUR_CODE="$(sed -n 's/^versionCode = "\([0-9]*\)"$/\1/p' "$TOML")"
CUR_NAME="$(sed -n 's/^versionName = "\([0-9.]*\)"$/\1/p' "$TOML")"
NEW_CODE=$((CUR_CODE + 1))
NEW_NAME="$(echo "$CUR_NAME" | awk -F. '{ printf "%d.%d.%d", $1, $2, $3 + 1 }')"
OUT="$ROOT/build/update-e2e"
mkdir -p "$OUT"
APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"

if [ "$BUILD" = 1 ]; then
  echo "옛 판 만들기: $CUR_CODE ($CUR_NAME), 가짜 최신판 http://127.0.0.1:$PORT/"
  (cd "$ROOT/android" && ./gradlew -q assembleDebug "-PchilpariReleaseBaseUrl=http://127.0.0.1:$PORT/") || exit 2
  cp "$APK" "$OUT/old.apk"
  echo "새 판 만들기: $NEW_CODE ($NEW_NAME)"
  (cd "$ROOT/android" && ./gradlew -q assembleDebug "-PchilpariTestVersionCode=$NEW_CODE" "-PchilpariTestVersionName=$NEW_NAME") || exit 2
  cp "$APK" "$OUT/new.apk"
  (cd "$ROOT/android" && ./gradlew -q assembleDebug) || exit 2 # 보통 판으로 되돌린다(다른 시나리오가 쓰는 APK)
fi
node "$HERE/update-e2e.mjs" --serial "$SERIAL" --old "$OUT/old.apk" --new "$OUT/new.apk" --port "$PORT" --new-code "$NEW_CODE" --new-name "$NEW_NAME"
