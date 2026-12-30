// 문의·소식 페이지(/contact/)에 보일 개발자 연락처 (공개 값, 2026-12-30 결정, docs/decisions.md).
// 저장소에서 이 값을 쓰는 곳은 아래 한 줄뿐이다(절대 규칙 4의 공개 값 예외. tools/check-repo-hygiene.mjs가 확인한다).
// 빌드(tools/build-public-pages.mjs)가 이 줄을 읽어 정적 페이지에 끼운다. 이 파일은 공개 페이지에 올라가지 않는다.
// - INSTAGRAM_ID: 개발자 인스타그램 계정 ID(@ 없이, 영문·숫자·점·밑줄 30자까지). DM으로 질문·개선 제안, 팔로우로 새 소식.
// 문의 폼은 두지 않는다(2026-12-30 사용자 결정). 비어 있으면('') 페이지는 "준비 중"과 공개 기록(GitHub 이슈)·FAQ 안내만 보인다.
export const INSTAGRAM_ID = 'ongveloper';
