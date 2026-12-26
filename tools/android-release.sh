#!/usr/bin/env bash
# 서명된 release APK를 만들고 점검한다(#70). 릴리스 워크플로우와 일회용 키 시험(android-release-selftest.sh)이 같은 이 스크립트를 쓴다.
#
# 필수 환경변수(값은 GitHub Secrets에서 오며, 이 스크립트는 값을 출력하지 않는다. set -x 도 쓰지 않는다):
#   CHILPARI_KEYSTORE_BASE64   keystore 파일을 base64 한 글자
#   CHILPARI_KEYSTORE_PASSWORD keystore 비밀번호
#   CHILPARI_KEY_ALIAS         키 별칭
#   CHILPARI_KEY_PASSWORD      키 비밀번호
# 선택:
#   OUT_DIR                    결과 폴더(기본 release-out)
#   GRADLE_ARGS                gradlew 에 더 줄 인자(예: --offline)
#   EXPECTED_CERT_SHA256       기대하는 서명 인증서 지문(비밀이 아님. 없으면 지문만 보고한다)
#   MIN_VERSION_CODE           이전 릴리스의 versionCode(이보다 커야 한다)
#   EXPECTED_VERSION_NAME      기대하는 versionName(태그에서 v를 뺀 값)
#   ANDROID_HOME               Android SDK 위치
set -euo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${OUT_DIR:-release-out}"

for name in CHILPARI_KEYSTORE_BASE64 CHILPARI_KEYSTORE_PASSWORD CHILPARI_KEY_ALIAS CHILPARI_KEY_PASSWORD; do
  if [ -z "${!name:-}" ]; then
    echo "필요한 환경변수가 비어 있다: ${name}" >&2
    exit 1
  fi
done

work="$(mktemp -d)"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

# keystore 는 임시 폴더의 파일로만 풀고, 끝나면(실패해도) 지운다.
printf '%s' "$CHILPARI_KEYSTORE_BASE64" | base64 -d > "$work/release.p12"

export ORG_GRADLE_PROJECT_chilpariKeystoreFile="$work/release.p12"
export ORG_GRADLE_PROJECT_chilpariKeystorePassword="$CHILPARI_KEYSTORE_PASSWORD"
export ORG_GRADLE_PROJECT_chilpariKeyAlias="$CHILPARI_KEY_ALIAS"
export ORG_GRADLE_PROJECT_chilpariKeyPassword="$CHILPARI_KEY_PASSWORD"

# 오프라인 검증 때만 lint 검사를 건너뛰는 인자를 GRADLE_ARGS 로 받는다. CI 에서는 그대로 돈다.
# shellcheck disable=SC2086
(cd "$root/android" && ./gradlew ${GRADLE_ARGS:-} assembleRelease)

apk_src="$root/android/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$apk_src" ]; then
  echo "서명된 APK가 없다(서명 없이 빌드됐을 수 있다): app-release.apk" >&2
  exit 1
fi

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
# 가장 새 build-tools 중 apksigner 와 aapt2 가 모두 있는 폴더를 고른다(미리보기 버전에 없을 수도 있다).
tools_dir=""
for d in $(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V -r); do
  if [ -x "${d}apksigner" ] && [ -x "${d}aapt2" ]; then tools_dir="$d"; break; fi
done
if [ -z "$tools_dir" ]; then
  echo "apksigner 와 aapt2 가 있는 build-tools 를 찾지 못했다(ANDROID_HOME=${sdk:-없음})" >&2
  exit 1
fi

version_name="$(sed -n 's/^versionName = "\(.*\)"$/\1/p' "$root/android/gradle/libs.versions.toml")"
mkdir -p "$out"
apk="$out/chilpari-board-v${version_name}.apk"
cp "$apk_src" "$apk"

# 서명 검증과 지문(인증서 지문은 공개 값이라 요약에 써도 된다).
LC_ALL=C "${tools_dir}apksigner" verify --print-certs "$apk" > "$work/certs.txt"
# apksigner 출력 글자는 버전마다 달라서 Node 파서로 읽고, 못 읽으면 keytool 로 인증서를 읽는다.
fingerprint="$(node "$root/tools/cert-fingerprint.mjs" < "$work/certs.txt" || true)"
if [ -z "$fingerprint" ]; then
  LC_ALL=C keytool -printcert -jarfile "$apk" > "$work/keytool.txt" 2>&1 || true
  fingerprint="$(node "$root/tools/cert-fingerprint.mjs" < "$work/keytool.txt" || true)"
fi
if [ -z "$fingerprint" ]; then
  # 인증서 정보뿐이라 비밀이 없다. 무슨 일이 있었는지 로그에서 볼 수 있게 그대로 보여 준다.
  echo "서명 지문을 읽지 못했다. apksigner 출력:" >&2
  cat "$work/certs.txt" >&2
  echo "keytool 출력:" >&2
  cat "$work/keytool.txt" >&2 2>/dev/null || true
  exit 1
fi
if [ -n "${EXPECTED_CERT_SHA256:-}" ]; then
  expected="$(printf '%s' "$EXPECTED_CERT_SHA256" | tr -d ': ' | tr 'A-F' 'a-f')"
  if [ "$fingerprint" != "$expected" ]; then
    echo "서명 지문이 기대와 다르다. 기대=${expected} 실제=${fingerprint}" >&2
    exit 1
  fi
fi

# 매니페스트·설정 점검(allowBackup, 평문 HTTP, debug 입구, versionCode, versionName).
node "$root/tools/check-release-apk.mjs" "$apk" --aapt2 "${tools_dir}aapt2" \
  --min-version-code "${MIN_VERSION_CODE:-0}" \
  ${EXPECTED_VERSION_NAME:+--expected-version-name "$EXPECTED_VERSION_NAME"}

# 체크섬 파일(파일 이름만 적어 어느 폴더에서나 검증된다).
(cd "$out" && shasum -a 256 "$(basename "$apk")" > "$(basename "$apk").sha256")

# 공개 릴리스용 버전 정보 파일(chilpari-board.json). 앱의 [새 버전 설치]가 읽는다.
# versionCode·versionName은 서명된 APK 매니페스트에서, sha256은 APK에서 직접 읽는다.
node "$root/tools/release-meta.mjs" "$apk" --aapt2 "${tools_dir}aapt2" \
  --expected-version-name "$version_name" --out "$out/chilpari-board.json"

echo "APK: $apk"
echo "서명 지문(SHA-256): $fingerprint"
echo "APK 체크섬: $(cut -d' ' -f1 "$apk.sha256")"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### 릴리스 APK"
    echo "- 파일: \`$(basename "$apk")\`"
    echo "- 서명 지문(SHA-256): \`$fingerprint\`"
    echo "- APK 체크섬(SHA-256): \`$(cut -d' ' -f1 "$apk.sha256")\`"
  } >> "$GITHUB_STEP_SUMMARY"
fi
