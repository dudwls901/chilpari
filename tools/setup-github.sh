#!/usr/bin/env bash
# GitHub 저장소에 라벨과 마일스톤을 한 번에 만든다. (gh 로그인 필요: gh auth status)
# 사용: 저장소 폴더에서 bash tools/setup-github.sh
set -euo pipefail

command -v gh >/dev/null || { echo "gh(GitHub CLI)가 없습니다. brew install gh 후 gh auth login"; exit 1; }
gh auth status >/dev/null || { echo "gh 로그인이 필요합니다: gh auth login"; exit 1; }

label() { gh label create "$1" --color "$2" --description "$3" --force; }

# 종류
label feature 0e8a16 "새 기능"
label fix d73a4a "버그 수정"
label spike fbca04 "버릴 수 있는 실험"
label docs 0075ca "문서"
label chore cfd3d7 "설정·정리"
# 구성 단위 (기획서 11-2)
label U1 1d76db "U1 학교 서버 (Apps Script + 시트)"
label U2 1d76db "U2 교사용 웹"
label U3 1d76db "U3 웹 보드"
label U4 5319e7 "U4 측정 도구 (PoC-2)"
# 확인 방법
label needs-device-test e99695 "실제 보드/구글 계정에서 사람이 확인해야 함"
label privacy b60205 "개인정보·보안 관련"

# 마일스톤
for m in "PoC-1 (웹만)" "PoC-2 (안드로이드 셸·측정)"; do
  gh api "repos/{owner}/{repo}/milestones" -f title="$m" >/dev/null 2>&1 || echo "마일스톤 '$m' 이미 있거나 만들지 못했습니다"
done

echo "완료. 기본 브랜치를 develop으로 바꾸려면: gh repo edit --default-branch develop"
