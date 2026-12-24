// zip 읽기 (이슈 #17, xlsx 파일은 zip이다). 환경에 의존하지 않는다: 바이트(Uint8Array)를 받고, 압축 풀기는 인자로 받는다.
//
// 브라우저에서는 DecompressionStream('deflate-raw')로, Node 시험에서는 node:zlib로 풀도록 inflate를 바깥에서 넣는다.
// 지원하는 것: 저장(0)·deflate(8), 중앙 디렉터리 읽기. 지원하지 않는 것: zip64, 암호 걸린 파일, 여러 조각 zip.
// 오류는 Error에 code를 붙여 던진다: zip_broken, zip64, encrypted, zip_too_big, no_inflate.

export const ZIP_LIMITS = Object.freeze({
  MAX_ENTRIES: 2000, // 한 zip 안의 파일 수
  MAX_ENTRY_BYTES: 30 * 1024 * 1024, // 한 파일을 푼 크기 (zip 폭탄 방지)
  MAX_TOTAL_BYTES: 100 * 1024 * 1024, // 우리가 푸는 파일 크기의 합
});

const fail = (code, message) => Object.assign(new Error(message), { code });

// 중앙 디렉터리를 읽는다. 돌려주는 값: [{ name, method, flags, compressedSize, size, offset }]
export function readZipDirectory(bytes) {
  if (!(bytes instanceof Uint8Array)) throw fail('zip_broken', 'zip 바이트가 아닙니다');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  if (len < 22) throw fail('zip_broken', 'zip이 너무 짧습니다');
  // 끝 기록(EOCD)을 뒤에서부터 찾는다 (뒤에 주석이 최대 65535바이트 붙을 수 있다)
  let eocd = -1;
  for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw fail('zip_broken', 'zip의 끝 기록을 찾지 못했습니다');
  const count = view.getUint16(eocd + 10, true);
  const dirSize = view.getUint32(eocd + 12, true);
  const dirOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) throw fail('zip64', 'zip64는 읽지 않습니다');
  if (count > ZIP_LIMITS.MAX_ENTRIES) throw fail('zip_too_big', 'zip 안의 파일이 너무 많습니다');
  if (dirOffset + dirSize > len) throw fail('zip_broken', '중앙 디렉터리 위치가 잘못됐습니다');

  const entries = [];
  const utf8 = new TextDecoder('utf-8');
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > len || view.getUint32(p, true) !== 0x02014b50) throw fail('zip_broken', '중앙 디렉터리 항목이 잘못됐습니다');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw fail('zip64', 'zip64는 읽지 않습니다');
    if (p + 46 + nameLen > len) throw fail('zip_broken', '파일 이름이 잘못됐습니다');
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, flags, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// 한 파일의 내용을 꺼내는 함수를 만든다. inflate(Uint8Array) → Promise<Uint8Array>는 deflate(raw) 풀기.
// 만든 함수 하나가 푸는 크기의 합도 제한한다.
export function makeExtractor(bytes, inflate) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  return async function extract(entry) {
    if ((entry.flags & 1) !== 0) throw fail('encrypted', '암호가 걸린 파일입니다');
    if (entry.size > ZIP_LIMITS.MAX_ENTRY_BYTES) throw fail('zip_too_big', `${entry.name}이(가) 너무 큽니다`);
    total += entry.size;
    if (total > ZIP_LIMITS.MAX_TOTAL_BYTES) throw fail('zip_too_big', '압축을 푼 크기가 너무 큽니다');
    const p = entry.offset;
    if (p + 30 > bytes.byteLength || view.getUint32(p, true) !== 0x04034b50) throw fail('zip_broken', '파일 머리가 잘못됐습니다');
    const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
    const end = start + entry.compressedSize;
    if (end > bytes.byteLength) throw fail('zip_broken', '파일 내용이 잘렸습니다');
    const raw = bytes.subarray(start, end);
    if (entry.method === 0) return raw;
    if (entry.method !== 8) throw fail('zip_broken', `지원하지 않는 압축 방식(${entry.method})입니다`);
    if (typeof inflate !== 'function') throw fail('no_inflate', '압축 풀기 기능이 없습니다');
    const out = await inflate(raw);
    if (!(out instanceof Uint8Array) || out.byteLength !== entry.size) throw fail('zip_broken', '압축을 푼 크기가 맞지 않습니다');
    return out;
  };
}
