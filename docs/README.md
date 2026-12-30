# 문서 목차

| 문서 | 내용 |
|---|---|
| [decisions.md](decisions.md) | 결정 / 제안 / 미정 요약. 기획서와 다르면 이쪽이 최신 |
| [teacher-guide.md](teacher-guide.md) | **선생님용 짧은 사용법**: 교사용 링크 열기, 반 → 학생 → 호출, 상태 뜻(`표시 시도`는 학생이 봤다는 뜻 아님), 공지, 수업 링크, 칠판 연결 요청 승인·거절, 링크가 새면 관리자에게. 공개 페이지 `guide/teacher/`로도 나간다 |
| [install-guide.md](install-guide.md) | **학교 관리자·선생님용 설치·사용 안내**(그림 포함): 사본 만들기 → 웹앱 배포(구글 경고 화면 넘기기) → `처음 설정` → 칠판 설치·연결·권한, 매일 쓰기, 명단 관리, 새 학년도, 업데이트, 문제 해결. 공개 페이지 `guide/`로도 나간다(소개 페이지 원본은 `public-site/`, 2026-12-26 결정) |
| [successor-guide.md](successor-guide.md) | **담당 선생님 안내(인수인계)**: 개발자가 아닌 선생님이 혼자 운영하도록. 무엇이 어디에 있나, 처음 설치(학교 계정에서 `모든 사용자`가 막히면 멈추고 연락), 평소 할 일, 업데이트, 담당자가 바뀔 때(`데이터 이전` ①·③), 문제가 생기면, 한 장 요약. 공개 페이지 `guide/successor/`로도 나간다. 백틱으로 쓴 화면 이름은 `tools/successor-guide.test.mjs`가 코드에 있는지 본다 |
| [admin-flow.md](admin-flow.md) | 학교 관리자 설치 흐름(사무실 한 번 + 교실마다). 모든 변경의 기준 |
| [board-check.md](board-check.md) | 칠판 확인 목록: 실제 칠판(A13·A11)과 폰에서 할 확인을 하는 순서대로 모은 표(준비 → 설치·권한 → QR 연결 → 소리 → 호출 → 대기 화면 → 재부팅 → 5개 조건 → A11 → 자동 업데이트) |
| [workflow.md](workflow.md) | 브랜치, 커밋, PR, 리뷰, 역할, 컨텍스트 이어받기 |
| [dev-environment.md](dev-environment.md) | Mac 설정: Claude Code, Android Studio, gh, clasp |
| [spec-poc1.md](spec-poc1.md) | PoC-1 기술 명세: 시트 스키마, 상태 전이표, 서버 함수, 테스트 목록 |
| [poc2-results.md](poc2-results.md) | PoC-2 칠판 실측 결과 표(5개 조건). 앱이 만드는 표 틀과 같아야 한다(JVM 시험이 비교) |
| [poc2-field-notes.md](poc2-field-notes.md) | 칠판 현장 확인 기록: 날짜별로 본 것과 고친 것(2026-12-24 첫 현장 확인) |
| [spec-poc2.md](spec-poc2.md) | PoC-2 기술 명세 [제안]: 안드로이드 보드 앱 구조, U4 측정 도구, 시험 전략, 이슈 분해 |
| [spec-board-pairing.md](spec-board-pairing.md) | 칠판 QR 연결 설계 [결정 2026-12-21]: 학교 고르기 → 학년·반 → QR → 교사 폰 승인(교사용 링크 열쇠), 연결 기록, 공개 학교 목록, 기술 시험 결과 |
| [design-auto-update.md](design-auto-update.md) | 업데이트를 학교에 전하는 방법 [제안, 설계 검토]: 바뀌는 것의 종류, 선택지(업데이트 메뉴·개발자 공개 페이지·라이브러리 등) 비교, 신뢰·보안, 추천 단계, 사용자 결정 |
| [design-server-update.md](design-server-update.md) | 서버 코드 업데이트 [결정 2026-12-27]: 시트 안 방식이 막힌 기록, 공개 업데이트 페이지(`/update/`)의 순서, 위협 모델, 확인 목록 |
| [update-oauth-setup.md](update-oauth-setup.md) | 업데이트 페이지용 구글 Cloud 프로젝트·OAuth 웹 클라이언트 만들기(개발자, 처음 한 번)와 로컬 시험 |
| [design-class-link.md](design-class-link.md) | 수업 링크 [결정 2026-12-24]: 교사용 웹에 링크를 넣어 두면 그 학급 칠판에 `공유 링크 보기` 단추, 눌러서 큰 QR + 다듬은 주소를 켜고 끔. 그 교시 뒤 쉬는 시간 끝에 사라짐. 간편주소 선택지, 공지 함수 재사용 |
| [design-scheduled-call.md](design-scheduled-call.md) | 예약 호출 [결정 2026-12-27]: 오늘 안 교시 시작·시각으로 예약, 서버가 그 시각에 보냄(브라우저를 닫아도), 예약 목록·취소. Script Properties 저장, 풀 때 순번, 공개 함수 13개 그대로 |
| [design-handover.md](design-handover.md) | 데이터 이전 [제안 2026-12-29, 설계 초안]: 학교 서버를 다른 구글 계정으로. 담당자 바꾸기(소유권 이전·같은 배포 다시 배포) → 다른 계정으로 옮기기/쓰던 칠팔이 가져오기(이전 코드, 옛 서버가 새 주소 알림) → 백업 파일(암호화, 공개 학교 목록으로 칠판이 다시 찾기). 위협 모델, 단계, 확인할 것 |
| [spike-sheet-text-write.md](spike-sheet-text-write.md) | 실험 결과: 스크립트로 쓴 글이 시트에 어떻게 저장되나 (수식·날짜·숫자 변환) |
| [spike-webview-background.md](spike-webview-background.md) | 스파이크 #84: 서비스가 쥔 WebView가 앱이 뒤에 있어도 사는가 (측정 전, 절차와 표) |
| [play-protect.md](play-protect.md) | 칠판 앱 설치 때 Play 프로텍트 경고 [조사 2026-12-30]: 왜 뜨나, 권한 줄이기 제안, 이의 제기, 개발자 인증(2027년 1월 세계 시작, 2027-03-01 목표, 25달러), 관리자 안내 |
| [research-offline-tts.md](research-offline-tts.md) | 조사 #75 [제안]: 오프라인 한국어 음성 엔진 후보의 크기·구조·라이선스 비교, 보드 점검 순서 |

앞으로 추가할 문서: 아키텍처, 그 밖의 실험 결과(spike).
