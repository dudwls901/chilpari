// 서버 업데이트 페이지의 구글 OAuth 클라이언트 ID (공개 값, docs/update-oauth-setup.md).
// 저장소에서 이 값을 쓰는 곳은 아래 한 줄뿐이다(절대 규칙 4의 공개 값 예외, 2026-12-27 결정. tools/check-repo-hygiene.mjs가 확인한다).
// 클라이언트 보안 비밀(client secret)은 쓰지 않는다. 어디에도 넣지 않는다.
// 비어 있으면('') 업데이트 페이지는 "준비 중"만 보이고 아무것도 하지 않는다.
export const OAUTH_CLIENT_ID = '753870131524-mroq0ev0uv6cmv2aofsjc1cses0pst6u.apps.googleusercontent.com'; // gitleaks:allow (공개 값: 업데이트 페이지 OAuth 클라이언트 ID)
