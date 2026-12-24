// core/qr.js 시험: 앱이 쓰는 io.nayuki:qrcodegen 1.8.0(Java)으로 만든 결과와 같은지 표로 비교한다.
// 기댓값 [버전, 오류 정정, 마스크, 칸 해시]: Java 라이브러리의 QrCode.encodeText(글자, 수준)로 만든 칸을 '1'/'0' 줄로 쓰고
// 줄마다 '\n'을 붙인 글자의 SHA-256 앞 16자. (만든 방법은 아래 'Java로 기댓값 다시 만들기' 주석)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeText, toRows, fitScale, utf8Bytes, paintQr, QUIET_ZONE } from './qr.js';

const APPROVE = 'https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=AbCdEfGh12345678';
const TEACHER = 'https://script.google.com/macros/s/EXAMPLE/exec?page=teacher&k=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE';

// Java로 기댓값 다시 만들기: qrcodegen-1.8.0.jar를 classpath에 두고 글자·수준마다
//   QrCode q = QrCode.encodeText(t, Ecc.X); q.version, q.errorCorrectionLevel, q.mask, sha256(줄들) 를 찍는다.
// null은 버전 40에도 들어가지 않는 글자(Java는 DataTooLongException).
const VECTORS = [
  ["", 'L', [1, 'H', 6, 'c234a0d8d5e2fdf9']],
  ["", 'M', [1, 'H', 6, 'c234a0d8d5e2fdf9']],
  ["", 'Q', [1, 'H', 6, 'c234a0d8d5e2fdf9']],
  ["", 'H', [1, 'H', 6, 'c234a0d8d5e2fdf9']],
  ["0", 'L', [1, 'H', 3, '4b1f62013b6add6c']],
  ["0", 'M', [1, 'H', 3, '4b1f62013b6add6c']],
  ["0", 'Q', [1, 'H', 3, '4b1f62013b6add6c']],
  ["0", 'H', [1, 'H', 3, '4b1f62013b6add6c']],
  ["01234567", 'L', [1, 'H', 6, 'ddce369836e12616']],
  ["01234567", 'M', [1, 'H', 6, 'ddce369836e12616']],
  ["01234567", 'Q', [1, 'H', 6, 'ddce369836e12616']],
  ["01234567", 'H', [1, 'H', 6, 'ddce369836e12616']],
  ["314159265358979323846264338327950288419716939937510", 'L', [2, 'M', 3, '7b4edcdfb2b29452']],
  ["314159265358979323846264338327950288419716939937510", 'M', [2, 'M', 3, '7b4edcdfb2b29452']],
  ["314159265358979323846264338327950288419716939937510", 'Q', [3, 'H', 6, '1790ccffefc6181d']],
  ["314159265358979323846264338327950288419716939937510", 'H', [3, 'H', 6, '1790ccffefc6181d']],
  ["HELLO WORLD", 'L', [1, 'Q', 0, '6530a3ae2fa5f14b']],
  ["HELLO WORLD", 'M', [1, 'Q', 0, '6530a3ae2fa5f14b']],
  ["HELLO WORLD", 'Q', [1, 'Q', 0, '6530a3ae2fa5f14b']],
  ["HELLO WORLD", 'H', [2, 'H', 5, '306f60a8264aa36f']],
  ["AC-42", 'L', [1, 'H', 1, '5b229e702855655e']],
  ["AC-42", 'M', [1, 'H', 1, '5b229e702855655e']],
  ["AC-42", 'Q', [1, 'H', 1, '5b229e702855655e']],
  ["AC-42", 'H', [1, 'H', 1, '5b229e702855655e']],
  [APPROVE, 'L', [5, 'M', 2, 'b8ef18aeb859ff56']],
  [APPROVE, 'M', [5, 'M', 2, 'b8ef18aeb859ff56']],
  [APPROVE, 'Q', [7, 'Q', 3, '2c878046fe998b5d']],
  [APPROVE, 'H', [8, 'H', 2, '0d5c0e42df1356f6']],
  ["Hello, world!", 'L', [1, 'M', 2, 'd9379490ebb98196']],
  ["Hello, world!", 'M', [1, 'M', 2, 'd9379490ebb98196']],
  ["Hello, world!", 'Q', [2, 'H', 2, '758fda2f3c03ac36']],
  ["Hello, world!", 'H', [2, 'H', 2, '758fda2f3c03ac36']],
  ["칠팔이 QR 시험 문장", 'L', [2, 'M', 6, '0b9fc555eea44841']],
  ["칠팔이 QR 시험 문장", 'M', [2, 'M', 6, '0b9fc555eea44841']],
  ["칠팔이 QR 시험 문장", 'Q', [3, 'Q', 4, '749282ea45c8a1d1']],
  ["칠팔이 QR 시험 문장", 'H', [4, 'H', 6, '1f9e1dbc8114c677']],
  ["가나다라마바사아자차카타파하 😀", 'L', [3, 'L', 5, '50a33bfac23b9a19']],
  ["가나다라마바사아자차카타파하 😀", 'M', [4, 'M', 2, '820636572fd12519']],
  ["가나다라마바사아자차카타파하 😀", 'Q', [5, 'Q', 4, '393556a1743b2076']],
  ["가나다라마바사아자차카타파하 😀", 'H', [6, 'H', 7, '85eea20896ff36da']],
  [TEACHER, 'L', [5, 'L', 4, 'af1c94620962f293']],
  [TEACHER, 'M', [6, 'M', 2, 'e4adbbf0dc215b54']],
  [TEACHER, 'Q', [8, 'Q', 7, '8ca08fd74098f911']],
  [TEACHER, 'H', [10, 'H', 3, '1c6dbe56492a7724']],
  ['a'.repeat(300), 'L', [11, 'L', 1, '50591a27cc257aa8']],
  ['a'.repeat(300), 'M', [13, 'M', 1, '4f8c867963d918be']],
  ['a'.repeat(300), 'Q', [16, 'Q', 2, 'e2d501ab3e402bdf']],
  ['a'.repeat(300), 'H', [18, 'H', 1, '97be42904f3cb56d']],
  ['B'.repeat(1200), 'L', [20, 'L', 0, 'b1c96efaeb713323']],
  ['B'.repeat(1200), 'M', [23, 'M', 0, '1bf429d0024f0f9a']],
  ['B'.repeat(1200), 'Q', [28, 'Q', 0, 'b11a11b48a90ae29']],
  ['B'.repeat(1200), 'H', [32, 'H', 0, '10a902116ab2168b']],
  ['7'.repeat(3000), 'L', [25, 'L', 2, '9042eef4ed1b2004']],
  ['7'.repeat(3000), 'M', [29, 'M', 2, '90f4668fb9767288']],
  ['7'.repeat(3000), 'Q', [35, 'Q', 2, 'f2e7ad4ea1cf24eb']],
  ['7'.repeat(3000), 'H', [40, 'H', 2, '6bf7dbfec3b7ca99']],
  ['가'.repeat(900), 'L', [39, 'L', 0, '173bdead1546b58a']],
  ['가'.repeat(900), 'M', null],
  ['가'.repeat(900), 'Q', null],
  ['가'.repeat(900), 'H', null],
];

const hash16 = (qr) => createHash('sha256').update(toRows(qr).join('\n') + '\n').digest('hex').slice(0, 16);

for (const [text, ecl, want] of VECTORS) {
  test(`QR: ${JSON.stringify(text.length > 24 ? text.slice(0, 24) + '…' : text)} (${text.length}자) 수준 ${ecl} → Java 라이브러리와 같다`, () => {
    const qr = encodeText(text, ecl);
    if (want === null) {
      assert.equal(qr, null);
      return;
    }
    const [version, outEcl, mask, h] = want;
    assert.equal(qr.version, version, '버전');
    assert.equal(qr.ecl, outEcl, '오류 정정(같은 버전 안에서 올린 값)');
    assert.equal(qr.mask, mask, '마스크');
    assert.equal(qr.size, version * 4 + 17);
    assert.equal(qr.modules.length, qr.size);
    assert.ok(qr.modules.every((row) => row.length === qr.size));
    assert.equal(hash16(qr), h, '칸');
  });
}

test('QR: "HELLO WORLD" 수준 Q의 칸 전체가 Java 라이브러리와 같다', () => {
  const want = [
    '111111101100001111111',
    '100000101001001000001',
    '101110101001101011101',
    '101110101000001011101',
    '101110101010001011101',
    '100000100010001000001',
    '111111101010101111111',
    '000000001000000000000',
    '011010110000101011111',
    '010000001111000010001',
    '001101110110001011000',
    '011011010011010101110',
    '100010101011101110101',
    '000000001101001000101',
    '111111101010000101100',
    '100000100101101101000',
    '101110101010001111111',
    '101110100101010100010',
    '101110101001011101001',
    '100000101011110001011',
    '111111100001011100001',
  ];
  assert.deepEqual(toRows(encodeText('HELLO WORLD', 'Q')), want);
});

test('QR: 승인 주소(약 80자)는 수준 M에서 버전 5~8 안이다 (칠판에서 찍기 쉬운 크기, 설계 10-3)', () => {
  const qr = encodeText(APPROVE, 'M');
  assert.ok(qr.version >= 5 && qr.version <= 8, `버전 ${qr.version}`);
  assert.ok(['M', 'Q', 'H'].includes(qr.ecl));
  const long = encodeText(APPROVE.replace('EXAMPLE', 'X'.repeat(72)), 'M'); // 실제 웹앱 주소 길이(약 144자)
  assert.equal(long.version, 8, '설계 10-3의 시험과 같다(M: 버전 8)');
});

test('QR: 마스크를 고정할 수 있고, 같은 글자는 늘 같은 칸이다', () => {
  for (let m = 0; m < 8; m++) assert.equal(encodeText('AC-42', 'L', { mask: m }).mask, m);
  assert.deepEqual(encodeText(TEACHER, 'M'), encodeText(TEACHER, 'M'));
  assert.equal(encodeText(TEACHER, 'M', { mask: 9 }), null);
});

test('QR: 잘못된 인자는 null', () => {
  assert.equal(encodeText(null, 'M'), null);
  assert.equal(encodeText(42, 'M'), null);
  assert.equal(encodeText('a', 'X'), null);
  assert.equal(encodeText('a', 'toString'), null);
  assert.ok(encodeText('a') !== null, '수준을 빼면 M');
});

test('QR: UTF-8 바이트 (한글·이모지·짝 없는 대리 문자)', () => {
  assert.deepEqual(utf8Bytes('A가'), [0x41, 0xea, 0xb0, 0x80]);
  assert.deepEqual(utf8Bytes('😀'), [0xf0, 0x9f, 0x98, 0x80]);
  assert.deepEqual(utf8Bytes('\ud800'), [0xef, 0xbf, 0xbd]);
});

test('QR: 그릴 크기 = 여백 4칸 포함, 정수 배율', () => {
  assert.equal(QUIET_ZONE, 4);
  assert.deepEqual(fitScale(49, 600), { cells: 57, scale: 10, px: 570 });
  assert.deepEqual(fitScale(49, 30), { cells: 57, scale: 1, px: 57 });
  assert.deepEqual(fitScale(21, 'x'), { cells: 29, scale: 1, px: 29 });
  assert.deepEqual(fitScale(21, 290, 0), { cells: 21, scale: 13, px: 273 });
});

test('QR: 캔버스에 그리기 — 흰 바탕 한 번, 검은 칸마다 한 번, 여백만큼 밀어서', () => {
  const qr = encodeText('HELLO WORLD', 'Q');
  const ops = [];
  const ctx = { fillStyle: '', fillRect(x, y, w, h) { ops.push([this.fillStyle, x, y, w, h]); } };
  const px = paintQr(ctx, qr, 3);
  assert.equal(px, (21 + 8) * 3);
  assert.deepEqual(ops[0], ['#ffffff', 0, 0, px, px]);
  const dark = qr.modules.flat().filter(Boolean).length;
  assert.equal(ops.length, 1 + dark);
  assert.deepEqual(ops[1], ['#000000', 12, 12, 3, 3], '왼쪽 위 찾기 무늬의 첫 칸');
});
