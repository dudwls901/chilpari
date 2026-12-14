// csv·글자 파일 읽기 시험. CP949 바이트는 tools/make-samples.mjs의 encodeCp949로 만든다. 이름은 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBytes, parseDelimited } from './csv-read.js';
import { encodeCp949 } from '../tools/make-samples.mjs';

const TEXT = '번호,이름\n1,별하늘\n2,봄이슬';
const u8 = (b) => new Uint8Array(b);
const utf16le = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);
const utf16be = (s) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(s, 'utf16le').swap16()]);

// [이름, 바이트, 기대 인코딩]
const ENCODINGS = [
  ['UTF-8', Buffer.from(TEXT, 'utf8'), 'utf-8'],
  ['UTF-8 BOM (BOM은 글에 남지 않는다)', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(TEXT, 'utf8')]), 'utf-8'],
  ['UTF-16 LE BOM', utf16le(TEXT), 'utf-16le'],
  ['UTF-16 BE BOM', utf16be(TEXT), 'utf-16be'],
  ['CP949', encodeCp949(TEXT), 'cp949'],
  ['ASCII만 있으면 UTF-8', Buffer.from('1,a\n2,b'), 'utf-8'],
];
for (const [name, bytes, encoding] of ENCODINGS) {
  test(`인코딩: ${name}`, () => {
    const r = decodeBytes(u8(bytes));
    assert.equal(r.encoding, encoding);
    if (!name.startsWith('ASCII')) assert.equal(r.text, TEXT);
    assert.equal(r.lossy, false);
  });
}

test('CP949 바이트를 UTF-8로 읽으면 깨진다 (그래서 판별이 필요하다)', () => {
  const bytes = u8(encodeCp949(TEXT));
  assert.ok(new TextDecoder('utf-8').decode(bytes).includes('�'));
  assert.equal(decodeBytes(bytes).text, TEXT);
});

test('CP949로도 읽을 수 없는 바이트가 있으면 lossy로 알린다', () => {
  const r = decodeBytes(u8([0x31, 0x2c, 0xff, 0xff, 0x0a]));
  assert.equal(r.encoding, 'cp949');
  assert.equal(r.lossy, true);
});

// [이름, 글, 기대 칸 표]
const TABLES = [
  ['탭', '1\t별하늘\n2\t봄이슬', [['1', '별하늘'], ['2', '봄이슬']]],
  ['쉼표', '1,별하늘\n2,봄이슬', [['1', '별하늘'], ['2', '봄이슬']]],
  ['탭이 있으면 쉼표는 이름 안의 글자', '1\t별,하늘', [['1', '별,하늘']]],
  ['큰따옴표 칸 안의 쉼표·줄바꿈·큰따옴표', '1,"별,하늘"\n2,"봄\n이슬"\n3,"a ""b"""', [['1', '별,하늘'], ['2', '봄\n이슬'], ['3', 'a "b"']]],
  ['윈도 줄바꿈과 마지막 줄바꿈', '1,a\r\n2,b\r\n', [['1', 'a'], ['2', 'b']]],
  ['옛 맥 줄바꿈(\\r)', '1,a\r2,b', [['1', 'a'], ['2', 'b']]],
  ['빈 칸은 빈 글', '8,,여', [['8', '', '여']]],
  ['구분자가 없으면 줄마다 한 칸', '1 별하늘\n2 봄이슬', [['1 별하늘'], ['2 봄이슬']]],
  ['뒤의 빈 줄은 잘라 낸다', '1,a\n\n,\n', [['1', 'a']]],
  ['맨 앞 BOM 문자', '﻿1,a', [['1', 'a']]],
  ['칸 앞뒤 공백은 그대로', '1, 별 하늘 ', [['1', ' 별 하늘 ']]],
  ['빈 글', '', []],
];
for (const [name, text, expected] of TABLES) test(`칸 나누기: ${name}`, () => assert.deepEqual(parseDelimited(text), expected));

test('너무 많은 줄은 상한에서 자른다', () => {
  const rows = parseDelimited('1,a\n'.repeat(20000));
  assert.ok(rows.length <= 5001);
});
