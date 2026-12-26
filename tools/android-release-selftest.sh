#!/usr/bin/env bash
# 비밀 없이 서명 경로를 시험한다(#70): 일회용 keystore를 만들어 android-release.sh 와 같은 길로 서명·검증한다.
# 만든 keystore와 비밀번호는 이 시험 안에서만 쓰고 끝나면 지운다. 진짜 키와 무관하다.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

alias_name="selftest"
store_pw="$(openssl rand -hex 12)"
key_pw="$store_pw"

keytool -genkeypair -keystore "$work/selftest.p12" -storetype PKCS12 \
  -alias "$alias_name" -keyalg RSA -keysize 2048 -validity 2 \
  -dname "CN=chilpari selftest" \
  -storepass "$store_pw" -keypass "$key_pw" >/dev/null 2>&1

expected="$(keytool -list -v -keystore "$work/selftest.p12" -storepass "$store_pw" 2>/dev/null \
  | sed -n 's/^[[:space:]]*SHA256: //p' | head -n 1 | tr -d ':' | tr 'A-F' 'a-f')"
if [ -z "$expected" ]; then echo "일회용 키 지문을 읽지 못했다" >&2; exit 1; fi

# 비밀이 없을 때는 서명 경로가 실패해야 한다(조용히 서명 없는 APK를 내지 않는다).
if env -u CHILPARI_KEYSTORE_BASE64 CHILPARI_KEYSTORE_PASSWORD=x CHILPARI_KEY_ALIAS=x CHILPARI_KEY_PASSWORD=x \
    OUT_DIR="$work/none" "$root/tools/android-release.sh" >/dev/null 2>&1; then
  echo "비밀이 없는데 서명 스크립트가 성공했다" >&2
  exit 1
fi

CHILPARI_KEYSTORE_BASE64="$(base64 < "$work/selftest.p12" | tr -d '\n')" \
CHILPARI_KEYSTORE_PASSWORD="$store_pw" \
CHILPARI_KEY_ALIAS="$alias_name" \
CHILPARI_KEY_PASSWORD="$key_pw" \
EXPECTED_CERT_SHA256="$expected" \
OUT_DIR="$work/out" \
  "$root/tools/android-release.sh"

# 체크섬 파일이 APK와 맞는지 확인한다.
(cd "$work/out" && shasum -a 256 -c ./*.sha256)

# 버전 정보 파일의 sha256이 APK와 맞는지 확인한다.
meta_sha="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).sha256)' "$work/out/chilpari-board.json")"
apk_sha="$(shasum -a 256 "$work"/out/chilpari-board-v*.apk | cut -d' ' -f1)"
if [ "$meta_sha" != "$apk_sha" ]; then
  echo "chilpari-board.json 의 sha256이 APK와 다르다" >&2
  exit 1
fi

# 임시 keystore가 산출물 폴더나 저장소에 남지 않았는지 확인한다.
if find "$work/out" "$root/android" -name '*.p12' -o -name '*.jks' -o -name '*.keystore' | grep -q .; then
  echo "keystore 파일이 남아 있다" >&2
  exit 1
fi
echo "일회용 키 서명 시험 통과"
