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
