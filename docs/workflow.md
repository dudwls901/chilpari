# 작업 방식

사람(사용자)과 Claude가 같은 저장소에서 일하는 규칙입니다. 규칙을 바꾸면 이 문서와 `CLAUDE.md`를 같이 고칩니다.

## 브랜치

```
main      안정 버전. 태그(v0.1.0 …)를 붙인다. 병합은 사용자만 한다
develop   통합. 모든 PR의 기본 목적지
feature/<이슈번호>-<이름>   기능 하나. 예: feature/12-send-call
fix/<이슈번호>-<이름>       버그 수정
spike/<이름>               버릴 실험. 질문 하나에 답을 얻으면 결과만 docs/에 기록하고 브랜치는 병합하지 않고 지운다
```

- `develop`에서 갈라져 `develop`으로 PR을 연다. 릴리스는 `develop` → `main` PR.
- 병합 방식: feature·fix → develop, develop → main 모두 **merge commit**. 브랜치에서 작업 단위별로 나눠 쌓은 커밋이 이력에 그대로 남아 각각 무엇을 했는지 추적할 수 있다. squash와 rebase는 쓰지 않는다. 그래서 브랜치 안에서도 커밋을 "한 커밋에 한 가지"로 나눠 쓴다.
- 브랜치 보호 규칙은 비공개 저장소에서 플랜에 따라 쓸 수 없을 수 있다. 쓸 수 없으면 "main에는 직접 push하지 않는다"는 규칙(`CLAUDE.md`)으로 지킨다.

## 이슈와 라벨

- 이슈는 구성 단위(U1~U4) 안의 화면·기능 하나 또는 버그, 실험이다. 템플릿은 `.github/ISSUE_TEMPLATE/`.
- 라벨: `feature` `fix` `spike` `docs` `chore` / `U1` `U2` `U3` `U4` / `needs-device-test` `privacy`
- 마일스톤: `PoC-1 (웹만)`, `PoC-2 (안드로이드 셸·측정)`
- 한 번에 만들기: `bash tools/setup-github.sh` (gh 로그인 필요)

## 커밋

Conventional Commits. 설명은 한국어, 한 커밋에 한 가지.

```
feat(server): sendCall에 만료 시각 추가
fix(web): 보드 대기 화면에서 시계가 멈추는 문제
docs: 결정 기록에 자동 닫힘 기본값 추가
test(core): 명단 파서 합계 행 처리
chore: CI에 gitleaks 추가
```

## PR 흐름

1. 이슈를 고른다(또는 만든다).
2. `develop`에서 브랜치를 만든다.
3. 코드와 테스트를 함께 쓴다. `npm test`, `npm run hygiene`가 통과해야 한다.
4. PR을 연다. 템플릿의 "직접 확인할 것"을 채운다(사람이 해야 하는 확인이 없으면 "자동 검사로 충분"이라고 적는다).
5. CI(테스트, 위생 검사, gitleaks)가 통과한다.
6. 사용자가 리뷰하고 병합한다.

## 역할

| 일 | 누가 |
|---|---|
| 설계 문서, 코드, 단위 테스트, PR 작성 | Claude |
| 테스트·비밀 스캔 자동 실행 | GitHub Actions |
| 리뷰, 병합 | 사용자 |
| 구글 로그인·승인, 실제 보드에서 소리·부팅·HDMI·학교망 확인 | 사용자 |
| `clasp push/deploy`, Android 빌드·adb | 사용자의 Mac에서 Claude Code가 실행(로그인은 사용자) |

Claude가 해 보지 못한 것은 해 봤다고 쓰지 않습니다. 보드나 구글 계정이 필요한 확인은 `needs-device-test` 라벨과 확인 절차로 사용자에게 넘깁니다.

## 변경 내용(diff) 보는 법

VS Code는 필요 없습니다. 쉬운 순서로:

1. **GitHub PR의 "Files changed"**: 어디서든 보이고 줄마다 코멘트를 달 수 있다. 리뷰 기록이 PR에 남으므로 기본 경로로 쓴다.
2. **Claude 데스크톱 앱의 Code 탭**: 변경 개수(예: +12 -1)를 눌러 파일별 diff를 보고 줄에 코멘트를 달면 Claude가 읽고 고친다.
3. **Android Studio**: 브랜치를 받아 와서 Git 창에서 `Compare with Branch`. Claude Code 플러그인을 쓰면 변경을 IDE diff 뷰어에 띄울 수 있다.

## 컨텍스트 이어받기

Claude의 대화 기록은 세션마다 따로입니다. 그래서 **기억은 저장소에 둡니다.**

- `CLAUDE.md`: 규칙과 현재 상태. 세션이 시작될 때 자동으로 읽힌다
- `docs/decisions.md`: 결정과 미정 항목
- `private/`: 공개하지 않는 기획 자료(gitignore, 사용자 로컬에만 있음)
- 이슈·PR: 진행 중인 작업과 리뷰 기록

새 세션에서는 "CLAUDE.md와 docs/decisions.md를 읽고 현재 상태를 요약해 줘"로 시작하면 됩니다. 큰 결정이 나거나 단계가 바뀔 때 두 문서를 갱신합니다.

## 화면을 바꿨는데 학교 서버에서 안 보일 때

칠판·교사용 웹 화면은 공개 페이지(`main`에서 만든 서명된 묶음)의 버전이 학교 서버의 `SERVER_VERSION`보다 오래되지 않으면 공개 페이지 것을 쓴다(`docs/design-auto-update.md`). 그래서 develop에서 화면을 바꾸고 버전을 그대로 두면, 테스트 서버에 올려도 옛 공개 화면이 뜬다(2026-12-27 자리 편집·예약이 안 보였던 일). 화면이나 서버 동작을 바꾸는 묶음을 시험하기 전에 `core/version.js`의 `SERVER_VERSION`, `release/latest.json`, `release/server-changes.md`의 절을 함께 올린다.
