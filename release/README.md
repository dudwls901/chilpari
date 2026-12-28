# release — 공개 릴리스 번호

`latest.json`은 학교 서버가 "새 버전 있음"을 알기 위해 읽는 공개 파일이다(`docs/design-auto-update.md` 7장 0단계).

- 학교 서버(`server/Version.js`)는 기본 브랜치 `main`의 이 파일을 12시간에 한 번 주소만 있는 GET으로 읽는다. 학교에 대한 값은 아무것도 보내지 않는다.
- 모양: `{ "version": "주.부.수" }`. 다른 칸은 읽지 않는다.
- 릴리스할 때 `core/version.js`의 `SERVER_VERSION`과 이 파일의 `version`을 같은 PR에서 함께 올린다(다르면 `npm test`가 실패한다). develop → main 병합으로 학교들에 알림이 간다.
- 학생 정보·학교 정보·비밀은 이 폴더에 두지 않는다.
- `server-changes.md`: 학교 관리자가 업데이트 페이지(시트 메뉴 `서버 업데이트`가 여는 공개 페이지 `/update/`)에서 보는 "바뀐 것"의 원문(`docs/design-server-update.md`). 서버 버전을 올릴 때 `## 주.부.수` 절을 함께 쓴다(없으면 `npm test`가 실패한다).
