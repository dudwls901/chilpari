// 문의·소식 페이지(/contact/)에 보일 개발자 연락처 (공개 값, 2026-12-30 결정, docs/decisions.md).
// 저장소에서 이 값을 쓰는 곳은 아래 두 줄뿐이다(절대 규칙 4의 공개 값 예외. tools/check-repo-hygiene.mjs가 확인한다).
// 빌드(tools/build-public-pages.mjs)가 이 줄을 읽어 정적 페이지에 끼운다. 이 파일은 공개 페이지에 올라가지 않는다.
// - INSTAGRAM_ID: 개발자 인스타그램 계정 ID(@ 없이, 영문·숫자·점·밑줄 30자까지). DM으로 질문·개선 제안, 팔로우로 새 소식.
// - FORM_URL: 문의·개선 제안 구글 폼 주소(https://forms.gle/… 또는 https://docs.google.com/forms/d/…/viewform). 없어도 된다.
// 비어 있으면('') 그 항목은 페이지에서 빠지고, 둘 다 비어 있으면 페이지는 "준비 중"만 보인다.
export const INSTAGRAM_ID = 'ongveloper';
export const FORM_URL = '';
