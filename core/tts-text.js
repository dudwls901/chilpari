// 호출을 소리 내어 읽을 문장과 음성 고르기 (docs/spec-poc1.md 6장). 화면·브라우저는 건드리지 않는다.
//
// 규칙
// - 이름이 든 문장은 기기 안에서만 읽는다(절대 규칙 2). 그래서 음성은 기기에 설치된 한국어 음성(localService)만 고른다.
//   네트워크 음성은 문장을 외부로 보내므로 한국어여도 고르지 않는다. 고를 음성이 없으면 null을 돌려주고 화면이 소리 없이 간다.
// - 글자 앞뒤 공백은 정리하고, 안의 연속 공백은 하나로 줄인다. 정리 뒤 비어 있으면 "없음"으로 본다.
// - 교사가 입력한 메시지는 문장 끝에 그대로 읽는다(2026-12-30 사용자 결정). 길이는 서버가 MESSAGE_MAX_LEN(40자)으로 막는다.

const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');

// 장소 뒤의 조사: 받침이 있으면 "으로", 없거나 ㄹ 받침이면 "로"
function toPlace(place) {
  const last = place.charCodeAt(place.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) {
    const jong = (last - 0xac00) % 28;
    return jong === 0 || jong === 8 ? `${place}로` : `${place}으로`;
  }
  return `${place}(으)로`; // 한글이 아닌 끝글자(숫자·영문)는 어느 쪽이 맞는지 알 수 없다
}

// call: { type, number, name, message, place }, grade·klass: 이 보드의 학년·반
export function buildSpeech(call, grade, klass) {
  const place = clean(call.place);
  const message = clean(call.message);
  let who;
  if (call.type === 'CLASS') {
    who = `${grade}학년 ${klass}반`;
  } else {
    const name = clean(call.name);
    who = name ? `${name} 학생` : Number.isInteger(call.number) ? `${call.number}번 학생` : '학생';
  }
  let text = place ? `${who}, ${toPlace(place)} 오세요.` : `${who}.`;
  if (message) text += ` ${message}`;
  return text;
}

// 설치된 음성 목록(speechSynthesis.getVoices()의 값)에서 한국어이고 기기 안에서 만드는 음성 하나. 없으면 null.
export function pickKoreanVoice(voices) {
  if (!Array.isArray(voices)) return null;
  const local = voices.filter((v) => v && v.localService === true && typeof v.lang === 'string' && /^ko([-_]|$)/i.test(v.lang));
  return local.find((v) => /^ko[-_]kr$/i.test(v.lang)) || local[0] || null;
}

// ---- 한국어 음성이 없는 칠판 알림 (2026-12-31 현장) ----
// 칠판에 기기 안 한국어 음성이 없으면 이름을 읽지 못하고 알림음만 난다. 호출이 오기 전에는 아무도 몰라서
// 대기 화면 바닥 줄에 작게 늘 보이고, 진단 화면에 고치는 순서를 보인다. 이름을 바깥 음성 서비스로 보내는 길은 만들지 않는다(절대 규칙 2).
export const VOICE_MISSING_NOTE = '이 칠판에는 한국어 음성이 없어 이름을 읽지 못합니다 · 진단에서 확인';

// 고치는 순서 (안드로이드 칠판: 앱과 칠판 브라우저가 같은 기기 음성을 쓴다)
export const VOICE_FIX_STEPS = Object.freeze([
  '한국어 음성 넣는 법 (호출 이름을 소리로 읽으려면)',
  '1. 칠판의 설정 → 시스템(또는 일반) → 언어 및 입력 → 텍스트 음성 변환(TTS) 출력을 엽니다.',
  '2. 기본 엔진을 Google 음성 엔진(Speech Services by Google)으로 고릅니다. 목록에 없으면 그 앱을 먼저 설치해야 합니다(칠판 업체·학교 담당에 문의).',
  '3. 엔진 옆 톱니(설정) → 음성 데이터 설치 → 한국어를 받습니다.',
  '4. 언어를 한국어로 두고 이 화면의 [음성 테스트]로 확인합니다.',
]);
// 웹으로 쓰는 칠판은 윈도우 PC일 수도 있다
export const VOICE_FIX_PC = '윈도우 PC면: 설정 → 시간 및 언어 → 음성 → 음성 추가 → 한국어를 받은 뒤 브라우저를 다시 켭니다.';
export const VOICE_PRIVACY = '이름은 이 칠판 안에서만 읽고 바깥 음성 서비스로 보내지 않습니다.';

// 바닥 줄 알림을 보일지. s: { appMode, appVoiceState('ok'|'novoice'|null: 앱이 알려 준 기기 음성 상태), soundOn(웹: 소리를 켰나), webVoice(웹: 고른 한국어 음성이 있나) }
// - 앱: 앱이 'novoice'라고 알려 줬을 때만(모르면 보이지 않는다)
// - 웹: 소리를 켠 뒤(음성 목록을 읽은 뒤) 한국어 음성이 없을 때만
export function voiceMissing(s) {
  if (!s || typeof s !== 'object') return false;
  if (s.appMode === true) return s.appVoiceState === 'novoice';
  return s.soundOn === true && !s.webVoice;
}

// 진단 화면의 고치는 순서 글(줄바꿈으로 이음). 앱은 안드로이드 순서, 웹은 PC 순서도 더한다
export function voiceFixText(appMode) {
  const lines = VOICE_FIX_STEPS.slice();
  if (appMode !== true) lines.push(VOICE_FIX_PC);
  lines.push(VOICE_PRIVACY);
  return lines.join('\n');
}
