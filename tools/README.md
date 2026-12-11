# tools

- `check-repo-hygiene.mjs`: 추적 중인 파일에 명단·비밀 파일이 섞였는지 검사 (`npm run hygiene`, CI에서도 실행)
- `setup-github.sh`: GitHub 라벨과 마일스톤을 한 번에 만든다 (`gh` 로그인 필요)
- `setup-menu.test.mjs`: `server/Setup.js`(시트 초기화 메뉴)를 가짜 `SpreadsheetApp`으로 시험한다
- `sync-core.mjs`: `core/`의 순수 로직을 Apps Script용 한 파일(`server/core_generated.js`)로 만든다 (`npm run sync:core`). `--check`는 복사본이 최신인지만 검사한다 (`npm run check:core`, `npm test`에도 포함)
