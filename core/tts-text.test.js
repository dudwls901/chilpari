import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpeech, pickKoreanVoice, voiceMissing, voiceFixText, VOICE_MISSING_NOTE, VOICE_FIX_STEPS, VOICE_FIX_PC } from './tts-text.js';
import { CONFIG } from './config.js';

const S = (o) => ({ type: 'STUDENT', number: 3, name: '봄지아', message: '', place: '', ...o });
const C = (o) => ({ type: 'CLASS', number: null, name: '', message: '', place: '', ...o });

const SPEECH = [
  ['학생, 장소 있음(받침 없음)', S({ place: '과학실' }), '봄지아 학생, 과학실로 오세요.'],
  ['학생, 장소 있음(받침 있음)', S({ place: '상담실' }), '봄지아 학생, 상담실로 오세요.'],
  ['학생, 장소 끝이 받침 ㄱ', S({ place: '체육관' }), '봄지아 학생, 체육관으로 오세요.'],
  ['학생, 장소 없음', S(), '봄지아 학생.'],
  ['반 전체, 장소 있음', C({ place: '체육관' }), '1학년 2반, 체육관으로 오세요.'],
  ['반 전체, 장소 없음', C(), '1학년 2반.'],
  ['장소가 공백뿐이면 없음', S({ place: '   ' }), '봄지아 학생.'],
  ['장소 앞뒤 공백 정리', S({ place: '  교무실 ' }), '봄지아 학생, 교무실로 오세요.'],
  ['이름 안의 연속 공백은 하나로', S({ name: '봄  지아' }), '봄 지아 학생.'],
  ['이름 앞뒤 공백 정리', S({ name: ' 봄지아 ' }), '봄지아 학생.'],
  ['이름이 비면 번호로', S({ name: '' }), '3번 학생.'],
  ['이름·번호 모두 없으면', S({ name: '', number: null }), '학생.'],
  // 메시지는 입력한 그대로 끝에 읽는다(2026-12-30 사용자 결정)
  ['학생 + 장소 + 메시지', S({ place: '과학실', message: '준비물 챙겨 오세요' }), '봄지아 학생, 과학실로 오세요. 준비물 챙겨 오세요'],
  ['학생 + 메시지(장소 없음)', S({ message: '준비물' }), '봄지아 학생. 준비물'],
  ['반 전체 + 장소 + 메시지', C({ place: '과학실', message: '실험복 입고 오세요' }), '1학년 2반, 과학실로 오세요. 실험복 입고 오세요'],
  ['반 전체 + 메시지(장소 없음)', C({ message: '조용히 기다리세요' }), '1학년 2반. 조용히 기다리세요'],
  ['메시지가 공백뿐이면 붙이지 않는다', S({ message: '  ' }), '봄지아 학생.'],
  ['메시지 앞뒤 공백 정리, 안의 줄바꿈·연속 공백은 하나로', C({ message: ' 가방\n  챙겨서 ' }), '1학년 2반. 가방 챙겨서'],
  ['메시지 끝 문장 부호는 그대로', C({ message: '지금 바로!' }), '1학년 2반. 지금 바로!'],
  ['메시지가 없으면 예전과 같다', C({ place: '과학실', message: '' }), '1학년 2반, 과학실로 오세요.'],
  ['장소 끝이 숫자면 (으)로', S({ place: '3반' }), '봄지아 학생, 3반으로 오세요.'],
  ['장소 끝이 영문이면 (으)로', S({ place: 'Lab' }), '봄지아 학생, Lab(으)로 오세요.'],
  ['장소 끝이 ㄹ 받침이면 로', S({ place: '도서실' }), '봄지아 학생, 도서실로 오세요.'],
  ['장소 끝이 ㄹ 받침 (앞길)', S({ place: '앞길' }), '봄지아 학생, 앞길로 오세요.'],
];
for (const [name, call, expected] of SPEECH) {
  test(`문장: ${name}`, () => assert.equal(buildSpeech(call, 1, 2), expected));
}

test('예전처럼 넷째 인자로 설정을 넘겨도 메시지를 읽는다', () => {
  assert.equal(buildSpeech(S({ message: '준비물' }), 1, 2, { TTS_INCLUDE_MESSAGE: false }), '봄지아 학생. 준비물');
});

// 안드로이드 다리(BridgeCore.TEXT_MAX = 300)는 더 긴 문장을 거절한다. 상한을 꽉 채운 호출도 들어가야 한다.
const BRIDGE_TEXT_MAX = 300;
test('메시지·장소 상한을 채운 문장도 안드로이드 다리 상한 안에 든다', () => {
  const longest = buildSpeech(
    S({ name: '가'.repeat(20), place: '각'.repeat(CONFIG.PLACE_MAX_LEN), message: '나'.repeat(CONFIG.MESSAGE_MAX_LEN) }),
    6,
    20,
  );
  assert.ok(longest.length <= BRIDGE_TEXT_MAX, `${longest.length}자`);
  assert.ok(longest.endsWith('나'.repeat(CONFIG.MESSAGE_MAX_LEN)), '메시지가 잘리지 않는다');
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

test('voiceMissing: 한국어 음성이 없는 칠판 바닥 줄 알림 (표)', () => {
  const cases = [
    ['앱: novoice', { appMode: true, appVoiceState: 'novoice' }, true],
    ['앱: ok', { appMode: true, appVoiceState: 'ok' }, false],
    ['앱: 아직 모름', { appMode: true, appVoiceState: null }, false],
    ['앱: 모르는 값', { appMode: true, appVoiceState: 'weird' }, false],
    ['앱: 웹 값은 보지 않음', { appMode: true, appVoiceState: 'ok', soundOn: true, webVoice: false }, false],
    ['웹: 소리 켬 + 음성 없음', { appMode: false, soundOn: true, webVoice: false }, true],
    ['웹: 소리 켬 + 음성 있음', { appMode: false, soundOn: true, webVoice: true }, false],
    ['웹: 소리 켜기 전(음성 목록을 아직 안 읽음)', { appMode: false, soundOn: false, webVoice: false }, false],
    ['웹: 앱 값은 보지 않음', { appMode: false, appVoiceState: 'novoice', soundOn: false }, false],
    ['값 없음', undefined, false],
  ];
  for (const [name, s, want] of cases) assert.equal(voiceMissing(s), want, name);
});

test('한국어 음성 안내: 바닥 줄은 짧게, 진단은 TTS 엔진·한국어 음성 데이터 순서', () => {
  assert.ok(VOICE_MISSING_NOTE.length <= 45);
  assert.match(VOICE_MISSING_NOTE, /진단/);
  const app = voiceFixText(true);
  assert.match(app, /텍스트 음성 변환\(TTS\)/);
  assert.match(app, /Speech Services by Google/);
  assert.match(app, /음성 데이터 설치 → 한국어/);
  assert.match(app, /바깥 음성 서비스로 보내지 않습니다/);
  assert.ok(!app.includes(VOICE_FIX_PC));
  const web = voiceFixText(false);
  assert.ok(web.includes(VOICE_FIX_PC));
  assert.equal(web.split('\n').length, VOICE_FIX_STEPS.length + 2);
});
