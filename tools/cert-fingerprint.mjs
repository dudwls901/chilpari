// 서명 인증서 지문(SHA-256) 읽기(#70). apksigner 또는 keytool 출력 글자에서 지문만 뽑는다.
// 사용: <도구 출력> | node tools/cert-fingerprint.mjs   -> 소문자 16진수 64자를 출력, 못 읽으면 종료 코드 1
// 인증서 지문은 공개 값이다. 이 파일은 비밀을 다루지 않는다.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const HEX64 = /^[0-9a-f]{64}$/;

function normalize(raw) {
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  return HEX64.test(hex) ? hex : null;
}

// apksigner verify --print-certs 출력. 버전에 따라 "Signer #1 certificate SHA-256 digest:" 또는
// "Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest:" 로 나오고,
// 서명 방식 접두가 붙은 "V2 Signer: certificate SHA-256 digest:" 형태도 있다(CI 실행기에서 확인).
export function parseApksignerCerts(text) {
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:V\d+\s+)?Signer\b[^\r\n]*?\bcertificate\s+SHA-?256\s+digest\s*:\s*(.+?)\s*$/i);
    if (m) {
      const hex = normalize(m[1]);
      if (hex) return hex;
    }
  }
  return null;
}

// keytool -printcert -jarfile 또는 -list -v 출력. 지역(언어)과 상관없이 "SHA256:" 줄이 나온다.
export function parseKeytoolCert(text) {
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*SHA-?256\s*:\s*(.+?)\s*$/i);
    if (m) {
      const hex = normalize(m[1]);
      if (hex) return hex;
    }
  }
  return null;
}

export function parseFingerprint(text) {
  return parseApksignerCerts(text) ?? parseKeytoolCert(text);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hex = parseFingerprint(readFileSync(0, 'utf8'));
  if (!hex) process.exit(1);
  console.log(hex);
}
