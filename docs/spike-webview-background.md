# 스파이크 #84: 서비스가 쥔 WebView는 앱이 뒤에 있어도 살아 있는가

상태: **측정 전.** 시험 앱과 측정 스크립트는 준비됐고 빌드와 로그 분석기 시험은 통과했다. 기기 실측(폰, 에뮬레이터)은 아직 하지 않았다(폰을 사용자가 쓰는 중이라 중단). 아래 표의 칸은 모두 "미측정"이다. 해 보지 않은 것을 된다고 쓰지 않는다.

## 무엇을 재나

`docs/spec-poc2.md` 3-2의 위험(앱이 뒤에 있을 때 WebView 타이머가 멈추는가)을 이슈 #84의 기준대로 잰다. 시험 앱은 서비스가 `TYPE_APPLICATION_OVERLAY` 창에 WebView를 붙이고, 내장 시험 페이지가 1초 박동을 맨 바깥 문서, 같은 출처 `srcdoc` iframe, 샌드박스 `srcdoc` iframe(`HtmlService` 화면처럼 출처가 다른 경우의 대용)에서 돌린다. 박동은 `addJavascriptInterface` 객체 `Native`로 네이티브에 보고되고 기기 시계(`elapsedRealtime`)와 함께 `logcat`(태그 `SpikeHB`)에 남는다. 다리 객체가 안 보이는 프레임은 부모에게 `postMessage`로 알려 `*-viaparent`로 센다.

## 구성

- 시험 앱(디버그 빌드 한정, 제품 코드 아님): `android/app/src/debug/` (`SpikeService`, `SpikeActivity`, `assets/spike/heartbeat.html`, 매니페스트 조각). 주소·비밀·학교 정보 없음, 네트워크를 쓰지 않는다.
- 서비스 명령(`am start-foreground-service ... --es cmd <명령>`): `start`(mode `1x1|alpha0|full|detached`), `grow`, `shrink`, `mark`, `eval`, `vsc`, `dump`, `stop`. 10초마다 `postVisualStateCallback` 지연도 남긴다.
- 측정: `tools/spike-webview/measure.sh <출력 폴더> [조건 초]`. 폰은 `SKIP_OTHER_APP=1`로 설정 앱 조건을 건너뛸 수 있다. 끝에 권한을 되돌리고 앱을 지운다(`trap`). 일련번호는 `ANDROID_SERIAL` 환경 변수로만 고르고 어디에도 쓰지 않는다.
- 분석: `tools/spike-webview/parse-log.mjs`(조건별 중앙값·최대·끊긴 구간 표), 시험 `parse-log.test.mjs`. 끊긴 구간은 간격 3초 초과.

## 결과 표 (미측정)

각 조건 5분(300초). 값은 간격 중앙값 / 최대 / 끊긴 구간 수.

| 조건 | Android 15 폰 | A11 에뮬레이터 | A13 에뮬레이터 |
|---|---|---|---|
| c1 시험 앱이 앞에 있음 | 미측정 | 미측정 | 미측정 |
| c2 홈으로 나감(1x1) | 미측정 | 미측정 | 미측정 |
| c3 다른 앱(설정)이 앞에 있음 | 미측정(폰은 건너뛰도록 설계) | 미측정 | 미측정 |
| c4 화면 끔 후 켬 | 미측정 | 미측정 | 미측정 |
| c5 Doze 강제 | 미측정 | 미측정 | 미측정 |
| c6 창 변형: alpha 0 / 전체 화면 | 미측정 | 미측정 | 미측정 |
| c7 대조군(창에 붙이지 않음) | 미측정 | 미측정 | 미측정 |
| iframe에서 `Native` 보임·호출 됨 | 미측정 | 미측정 | 미측정 |
| `evaluateJavascript` 도달 범위 | 미측정 | 미측정 | 미측정 |
| `postVisualStateCallback`(1x1→전체 지연) | 미측정 | 미측정 | 미측정 |
| 프로세스 kill 뒤 `START_STICKY` 되살아남 | 미측정 | 미측정 | 미측정 |
| 오버레이 권한 회수 시 창 안 붙음 | 미측정 | 미측정 | 미측정 |

## 판정

**보류(측정 전).** 측정 뒤 이 절을 채운다. 결과가 나쁠 때의 순서는 `spec-poc2.md` 8장 1번: (1) 오버레이 창 1×1 상시 부착(3-2 A)이 되는지 보고, (2) 그래도 안 되면 사용자와 순수 네이티브 일부(호출 화면만 네이티브) 또는 (c)를 다시 비교한다. 구조를 접는 결정은 사용자가 한다.

## 설계상 알아 둘 점(측정으로 확인할 것)

- `am kill`은 포그라운드 서비스를 가진 프로세스를 죽이지 않는다. 그래서 스크립트는 우리 앱의 `run-as ... kill -9`로 프로세스를 죽인다.
- `START_STICKY` 재시작은 `intent == null`로 들어오므로 서비스가 기본 방식(1x1)으로 다시 붙인다.
- `evaluateJavascript`는 맨 바깥 문서에서 실행된다. 출처가 다른 iframe 안 함수에는 닿지 않을 것으로 예상하며, 그래서 다리를 화면이 "당기는" 방식을 기본으로 삼을 근거를 찾는다.
- Android 15 폰에서 화면을 끄고 켜는 조건은 잠금 화면을 남길 수 있다. 사용자가 폰을 쓰지 않는 때 한다.
