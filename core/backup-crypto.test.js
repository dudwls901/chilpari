// core/backup-crypto.js 시험 (백업 파일, docs/design-handover.md 6장, 10장 3단계). Node 22의 crypto.webcrypto로 브라우저 WebCrypto를 대신한다.
// 비밀번호·학교·명단은 모두 가짜 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto, randomBytes as nodeRandom } from 'node:crypto';
import {
  encryptBackup, decryptBackup, readBackupHeader, checkPassword, toBase64, fromBase64, backupFileName,
  BACKUP_FORMAT, BACKUP_VERSION, KDF_ITER, KDF_ITER_MIN, BACKUP_ERROR_TEXT, PASSWORD_ERROR_TEXT,
} from './backup-crypto.js';

const subtle = webcrypto.subtle;
const randomBytes = (n) => new Uint8Array(nodeRandom(n));
const PW = 'sample-pass-2026';
const TEXT = JSON.stringify({ format: 'chilpari-handover', students: [['1', '2', '1', '가명하나', '']] });
const AT = '2026-12-30T03:00:00.000Z';
const enc = (o = {}) => encryptBackup({ subtle, randomBytes, text: TEXT, password: PW, school: '샘플중학교', at: AT, iter: KDF_ITER_MIN, ...o });

test('왕복: 같은 비밀번호로 풀면 처음 글자가 나온다 (기본 반복 수 600,000번)', async () => {
  const file = await encryptBackup({ subtle, randomBytes, text: TEXT, password: PW, school: '샘플중학교', at: AT });
  const o = JSON.parse(file);
  assert.equal(o.format, BACKUP_FORMAT);
  assert.equal(o.v, BACKUP_VERSION);
  assert.equal(o.kdf.iter, KDF_ITER);
  assert.equal(o.school, '샘플중학교');
  assert.equal(o.at, AT);
  // 평문은 학교 이름과 날짜뿐: 학생 이름·비밀번호가 파일 글자에 없다
  assert.equal(file.includes('가명하나'), false);
  assert.equal(file.includes(PW), false);
  assert.deepEqual(Object.keys(o).sort(), ['at', 'data', 'format', 'iv', 'kdf', 'salt', 'school', 'v']);
  const r = await decryptBackup({ subtle, fileText: file, password: PW });
  assert.equal(r.ok, true);
  assert.equal(r.text, TEXT);
  assert.deepEqual(r.header, { school: '샘플중학교', at: AT, iter: KDF_ITER });
});

test('같은 내용도 만들 때마다 소금·iv·암호문이 다르다', async () => {
  const a = JSON.parse(await enc());
  const b = JSON.parse(await enc());
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.data, b.data);
});

test('틀린 비밀번호는 bad_password', async () => {
  const file = await enc();
  for (const pw of ['sample-pass-2027', '', 'SAMPLE-PASS-2026', undefined]) {
    const r = await decryptBackup({ subtle, fileText: file, password: pw });
    assert.deepEqual(r, { ok: false, error: 'bad_password' }, String(pw));
  }
  assert.match(BACKUP_ERROR_TEXT.bad_password, /비밀번호가 틀렸거나 파일이 바뀌었습니다/);
});

test('고친 파일은 풀리지 않는다 (표): 암호문·iv·소금·평문 머리(학교·날짜·반복 수)', async () => {
  const file = await enc();
  const o = JSON.parse(file);
  const flip = (b64) => { const b = fromBase64(b64); b[b.length - 1] ^= 1; return toBase64(b); };
  const table = [
    ['암호문 한 비트', { data: flip(o.data) }, 'bad_password'],
    ['iv 한 비트', { iv: flip(o.iv) }, 'bad_password'],
    ['소금 한 비트', { salt: flip(o.salt) }, 'bad_password'],
    ['학교 이름 바꿈', { school: '다른중학교' }, 'bad_password'],
    ['날짜 바꿈', { at: '2027-01-01T00:00:00.000Z' }, 'bad_password'],
    ['반복 수 바꿈', { kdf: { ...o.kdf, iter: KDF_ITER_MIN + 1 } }, 'bad_password'],
    ['암호문 잘림', { data: o.data.slice(0, 8) }, 'damaged'],
    ['iv 길이 틀림', { iv: toBase64(new Uint8Array(8)) }, 'damaged'],
    ['base64 아님', { data: '***' }, 'damaged'],
  ];
  for (const [name, patch, error] of table) {
    const r = await decryptBackup({ subtle, fileText: JSON.stringify({ ...o, ...patch }), password: PW });
    assert.deepEqual(r, { ok: false, error }, name);
  }
});

test('형식·버전 (표): 칠팔이 파일 아님, 더 새 버전, 옛·모르는 형식, 약한·지나친 반복 수', async () => {
  const o = JSON.parse(await enc());
  const table = [
    ['JSON 아님', 'hello', 'not_backup'],
    ['다른 형식', JSON.stringify({ ...o, format: 'other' }), 'not_backup'],
    ['더 새 버전', JSON.stringify({ ...o, v: BACKUP_VERSION + 1 }), 'newer'],
    ['버전 0(없는 옛 형식)', JSON.stringify({ ...o, v: 0 }), 'unsupported'],
    ['버전 없음', JSON.stringify({ ...o, v: undefined }), 'unsupported'],
    ['kdf 없음', JSON.stringify({ ...o, kdf: undefined }), 'unsupported'],
    ['다른 kdf', JSON.stringify({ ...o, kdf: { ...o.kdf, name: 'scrypt' } }), 'unsupported'],
    ['반복 수가 너무 적음', JSON.stringify({ ...o, kdf: { ...o.kdf, iter: 1000 } }), 'unsupported'],
    ['반복 수가 너무 많음(창을 멈추게)', JSON.stringify({ ...o, kdf: { ...o.kdf, iter: 1e9 } }), 'unsupported'],
    ['너무 큰 파일', ' '.repeat(3000001), 'too_big'],
  ];
  for (const [name, text, error] of table) {
    assert.equal(readBackupHeader(text).error, error, name);
    assert.deepEqual(await decryptBackup({ subtle, fileText: text, password: PW }), { ok: false, error }, name);
  }
});

test('예전 반복 수(최소 이상)로 만든 파일도 연다: 반복 수는 파일 머리를 따른다', async () => {
  const file = await enc({ iter: KDF_ITER_MIN });
  assert.equal(readBackupHeader(file).header.iter, KDF_ITER_MIN);
  const r = await decryptBackup({ subtle, fileText: file, password: PW });
  assert.equal(r.ok, true);
  assert.equal(r.text, TEXT);
});

test('비밀번호 규칙 (표)', async () => {
  const table = [
    ['7자', 'abcdefg', undefined, { ok: false, error: 'short' }],
    ['8자', 'abcdefgh', undefined, { ok: true, weak: false }],
    ['숫자만 8자(경고만)', '20101231', undefined, { ok: true, weak: true }],
    ['한글 8자', '가나다라마바사아', undefined, { ok: true, weak: false }],
    ['두 번 다름', 'abcdefgh', 'abcdefgH', { ok: false, error: 'mismatch' }],
    ['두 번 같음', 'abcdefgh', 'abcdefgh', { ok: true, weak: false }],
    ['너무 김', 'a'.repeat(201), undefined, { ok: false, error: 'long' }],
    ['글자 아님', null, undefined, { ok: false, error: 'short' }],
  ];
  for (const [name, p, again, want] of table) assert.deepEqual(checkPassword(p, again), want, name);
  await assert.rejects(() => enc({ password: 'short' }), new RegExp(PASSWORD_ERROR_TEXT.short));
});

test('base64: 길이별 왕복과 틀린 모양', () => {
  for (let n = 0; n < 40; n++) {
    const b = randomBytes(n);
    assert.deepEqual(fromBase64(toBase64(b)), b);
    assert.equal(toBase64(b), Buffer.from(b).toString('base64'));
  }
  for (const bad of ['abc', 'ab=c', '!!!!', null]) assert.equal(fromBase64(bad), null, String(bad));
});

test('파일 이름: 학교·한국 날짜, 못 쓰는 글자는 뺀다', () => {
  assert.equal(backupFileName('샘플중학교', '2026-12-30T16:00:00.000Z'), '칠팔이 백업 샘플중학교 2026-12-31.chilpari');
  assert.equal(backupFileName('샘플/중:학교?', AT), '칠팔이 백업 샘플중학교 2026-12-30.chilpari');
  assert.equal(backupFileName('', AT), '칠팔이 백업 2026-12-30.chilpari');
});
