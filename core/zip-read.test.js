// zip 읽기 시험. 시험용 zip은 tools/make-samples.mjs의 makeZip으로 만든다. 압축 풀기는 node:zlib을 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { readZipDirectory, makeExtractor, ZIP_LIMITS } from './zip-read.js';
import { makeZip } from '../tools/make-samples.mjs';

const inflate = async (b) => new Uint8Array(inflateRawSync(b));
const u8 = (buf) => new Uint8Array(buf);
const text = (bytes) => new TextDecoder().decode(bytes);
const FILES = [
  { name: 'a.txt', data: Buffer.from('안녕 ' + 'abc'.repeat(100)) },
  { name: 'dir/b.txt', data: Buffer.from('stored 그대로'), stored: true },
  { name: 'empty.txt', data: Buffer.alloc(0), stored: true },
];

test('중앙 디렉터리: 이름·방식·크기를 읽는다', () => {
  const entries = readZipDirectory(u8(makeZip(FILES)));
  assert.deepEqual(entries.map((e) => [e.name, e.method, e.size]), [['a.txt', 8, FILES[0].data.length], ['dir/b.txt', 0, FILES[1].data.length], ['empty.txt', 0, 0]]);
});

test('꺼내기: deflate와 저장 방식 모두 원래 내용이 나온다', async () => {
  const bytes = u8(makeZip(FILES));
  const extract = makeExtractor(bytes, inflate);
  for (const [i, e] of readZipDirectory(bytes).entries()) assert.equal(text(await extract(e)), FILES[i].data.toString('utf8'));
});

test('꺼내기: 저장 방식은 inflate 없이도 된다', async () => {
  const bytes = u8(makeZip([FILES[1]]));
  const [e] = readZipDirectory(bytes);
  assert.equal(text(await makeExtractor(bytes)(e)), 'stored 그대로');
});

test('끝 기록 뒤에 주석이 붙어 있어도 찾는다', () => {
  const zip = makeZip(FILES);
  const withComment = Buffer.concat([zip.subarray(0, zip.length - 2), Buffer.from([5, 0]), Buffer.from('hello')]);
  assert.equal(readZipDirectory(u8(withComment)).length, 3);
});

test('Uint8Array의 일부(byteOffset이 0이 아님)여도 읽는다', async () => {
  const zip = makeZip(FILES);
  const padded = Buffer.concat([Buffer.from([1, 2, 3, 4, 5]), zip]);
  const view = new Uint8Array(padded.buffer, padded.byteOffset + 5, zip.length);
  const entries = readZipDirectory(view);
  assert.equal(text(await makeExtractor(view, inflate)(entries[0])), FILES[0].data.toString('utf8'));
});

// [이름, 만든 바이트, 기대 오류 code]
const patched = (fn) => { const z = Buffer.from(makeZip(FILES)); fn(z); return u8(z); };
const eocdAt = (z) => z.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
const BAD = [
  ['너무 짧다', u8(Buffer.from('PK')), 'zip_broken'],
  ['끝 기록이 없다', u8(Buffer.alloc(100)), 'zip_broken'],
  ['zip64 표시(항목 수 0xffff)', patched((z) => z.writeUInt16LE(0xffff, eocdAt(z) + 10)), 'zip64'],
  ['항목이 너무 많다', patched((z) => z.writeUInt16LE(ZIP_LIMITS.MAX_ENTRIES + 1, eocdAt(z) + 10)), 'zip_too_big'],
  ['중앙 디렉터리 위치가 끝을 넘는다', patched((z) => z.writeUInt32LE(z.length, eocdAt(z) + 16)), 'zip_broken'],
  ['중앙 디렉터리 항목 표시가 틀리다', patched((z) => z.writeUInt32LE(0, z.readUInt32LE(eocdAt(z) + 16))), 'zip_broken'],
];
for (const [name, bytes, code] of BAD) {
  test(`깨진 zip: ${name} → ${code}`, () => {
    assert.throws(() => readZipDirectory(bytes), (e) => e.code === code);
  });
}

test('바이트가 아닌 입력은 거부한다', () => {
  assert.throws(() => readZipDirectory('PK'), (e) => e.code === 'zip_broken');
});

test('꺼내기 오류: 암호, 알 수 없는 압축 방식, 크기 불일치, 너무 큼, inflate 없음, 머리 깨짐', async () => {
  const bytes = u8(makeZip(FILES));
  const [a] = readZipDirectory(bytes);
  const code = async (entry, fn = inflate, data = bytes) => {
    try { await makeExtractor(data, fn)(entry); } catch (e) { return e.code; }
    return 'no error';
  };
  assert.equal(await code({ ...a, flags: 1 }), 'encrypted');
  assert.equal(await code({ ...a, method: 14 }), 'zip_broken');
  assert.equal(await code({ ...a, size: a.size + 1 }), 'zip_broken');
  assert.equal(await code({ ...a, size: ZIP_LIMITS.MAX_ENTRY_BYTES + 1 }), 'zip_too_big');
  assert.equal(await code(a, null), 'no_inflate');
  assert.equal(await code({ ...a, offset: 3 }), 'zip_broken');
  assert.equal(await code({ ...a, compressedSize: bytes.length }), 'zip_broken');
  assert.equal(await code(a, async () => new Uint8Array(3)), 'zip_broken', 'inflate가 엉뚱한 크기를 돌려주면 거부');
});

test('꺼내기: 푼 크기의 합이 상한을 넘으면 거부한다 (zip 폭탄)', async () => {
  const bytes = u8(makeZip([{ name: 'a', data: Buffer.from('x'), stored: true }]));
  const [e] = readZipDirectory(bytes);
  const extract = makeExtractor(bytes, inflate);
  const big = { ...e, size: ZIP_LIMITS.MAX_ENTRY_BYTES, method: 0, compressedSize: 1 };
  let hit = null;
  for (let i = 0; i < 6 && hit === null; i++) {
    try { await extract(big); } catch (err) { hit = err.code; }
  }
  assert.equal(hit, 'zip_too_big');
});
