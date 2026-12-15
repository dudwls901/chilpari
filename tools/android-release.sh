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
tools_dir="$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -z "$tools_dir" ] || [ ! -x "${tools_dir}apksigner" ]; then
  echo "apksigner 를 찾지 못했다(ANDROID_HOME 확인)" >&2
  exit 1
fi

version_name="$(sed -n 's/^versionName = "\(.*\)"$/\1/p' "$root/android/gradle/libs.versions.toml")"
mkdir -p "$out"
apk="$out/chilpari-board-v${version_name}.apk"
cp "$apk_src" "$apk"

# 서명 검증과 지문(인증서 지문은 공개 값이라 요약에 써도 된다).
"${tools_dir}apksigner" verify --print-certs "$apk" > "$work/certs.txt"
fingerprint="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$work/certs.txt" | tr 'A-F' 'a-f')"
if [ -z "$fingerprint" ]; then
  echo "서명 지문을 읽지 못했다" >&2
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
