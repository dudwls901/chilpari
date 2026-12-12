import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpeech, pickKoreanVoice } from './tts-text.js';

const OFF = { TTS_INCLUDE_MESSAGE: false };
const ON = { TTS_INCLUDE_MESSAGE: true };
const S = (o) => ({ type: 'STUDENT', number: 3, name: '봄지아', message: '', place: '', ...o });
const C = (o) => ({ type: 'CLASS', number: null, name: '', message: '', place: '', ...o });

const SPEECH = [
  ['학생, 장소 있음(받침 없음)', S({ place: '과학실' }), OFF, '봄지아 학생, 과학실로 오세요.'],
  ['학생, 장소 있음(받침 있음)', S({ place: '상담실' }), OFF, '봄지아 학생, 상담실로 오세요.'],
  ['학생, 장소 끝이 받침 ㄱ', S({ place: '체육관' }), OFF, '봄지아 학생, 체육관으로 오세요.'],
  ['학생, 장소 없음', S(), OFF, '봄지아 학생.'],
  ['반 전체, 장소 있음', C({ place: '체육관' }), OFF, '1학년 2반, 체육관으로 오세요.'],
  ['반 전체, 장소 없음', C(), OFF, '1학년 2반.'],
  ['장소가 공백뿐이면 없음', S({ place: '   ' }), OFF, '봄지아 학생.'],
  ['장소 앞뒤 공백 정리', S({ place: '  교무실 ' }), OFF, '봄지아 학생, 교무실로 오세요.'],
  ['이름 안의 연속 공백은 하나로', S({ name: '봄  지아' }), OFF, '봄 지아 학생.'],
  ['이름 앞뒤 공백 정리', S({ name: ' 봄지아 ' }), OFF, '봄지아 학생.'],
  ['이름이 비면 번호로', S({ name: '' }), OFF, '3번 학생.'],
  ['이름·번호 모두 없으면', S({ name: '', number: null }), OFF, '학생.'],
  ['메시지는 옵션이 꺼져 있으면 읽지 않는다', S({ place: '과학실', message: '준비물' }), OFF, '봄지아 학생, 과학실로 오세요.'],
  ['옵션이 켜져 있으면 끝에 붙인다', S({ place: '과학실', message: '준비물 챙겨 오세요' }), ON, '봄지아 학생, 과학실로 오세요. 준비물 챙겨 오세요'],
  ['옵션이 켜져도 메시지가 공백뿐이면 붙이지 않는다', S({ message: '  ' }), ON, '봄지아 학생.'],
  ['반 전체 + 메시지', C({ message: '조용히' }), ON, '1학년 2반. 조용히'],
  ['장소 끝이 숫자면 (으)로', S({ place: '3반' }), OFF, '봄지아 학생, 3반으로 오세요.'],
  ['장소 끝이 영문이면 (으)로', S({ place: 'Lab' }), OFF, '봄지아 학생, Lab(으)로 오세요.'],
  ['장소 끝이 ㄹ 받침이면 로', S({ place: '도서실' }), OFF, '봄지아 학생, 도서실로 오세요.'],
  ['장소 끝이 ㄹ 받침 (앞길)', S({ place: '앞길' }), OFF, '봄지아 학생, 앞길로 오세요.'],
];
for (const [name, call, config, expected] of SPEECH) {
  test(`문장: ${name}`, () => assert.equal(buildSpeech(call, 1, 2, config), expected));
}

test('config가 없으면 메시지를 읽지 않는다', () => {
  assert.equal(buildSpeech(S({ message: '준비물' }), 1, 2, undefined), '봄지아 학생.');
});

const v = (lang, localService, name = lang) => ({ lang, localService, name });
const VOICES = [
  ['한국어 기기 음성이 있으면 고른다', [v('en-US', true), v('ko-KR', true, 'a')], 'a'],
  ['네트워크 한국어 음성은 고르지 않는다(이름이 외부로 나간다)', [v('ko-KR', false), v('en-US', true)], null],
  ['네트워크 음성과 기기 음성이 섞여 있으면 기기 음성', [v('ko-KR', false, 'net'), v('ko-KR', true, 'dev')], 'dev'],
  ['ko-KR이 ko보다 먼저', [v('ko', true, 'plain'), v('ko-KR', true, 'kr')], 'kr'],
  ['ko_KR 표기도 한국어', [v('ko_KR', true, 'under')], 'under'],
  ['한국어가 아니면 null', [v('ja-JP', true), v('en-US', true)], null],
  ['kok 같은 다른 언어 코드는 한국어가 아니다', [v('kok-IN', true)], null],
  ['빈 목록', [], null],
];
for (const [name, voices, expected] of VOICES) {
  test(`음성 고르기: ${name}`, () => assert.equal(pickKoreanVoice(voices)?.name ?? null, expected));
}
test('음성 목록이 배열이 아니면 null', () => {
  assert.equal(pickKoreanVoice(undefined), null);
  assert.equal(pickKoreanVoice(null), null);
});
