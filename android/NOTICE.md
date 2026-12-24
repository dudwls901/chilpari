# 앱에 들어가는 외부 코드 고지

칠팔이 안드로이드 앱(APK)에 함께 들어가는 외부 라이브러리와 라이선스다. 앱 안에서는 연결 설정 화면 맨 아래 `오픈소스 고지` 단추가 같은 글(`app/src/main/res/values/open_source_notice.xml`)을 보여 준다. 라이브러리를 더하거나 버전을 바꾸면 두 곳을 함께 고친다.

| 라이브러리 | 버전 | 라이선스 | 쓰는 곳 |
|---|---|---|---|
| QR Code generator library (`io.nayuki:qrcodegen`) | 1.8.0 | MIT | 칠판 QR 연결 화면의 QR 만들기(`docs/spec-board-pairing.md` 10-3) |

시험에만 쓰는 JUnit(EPL-1.0), org.json(Public Domain)은 APK에 들어가지 않는다.

## QR Code generator library

```
Copyright (c) Project Nayuki. (MIT License)
https://www.nayuki.io/page/qr-code-generator-library
```

MIT 라이선스 전문은 `app/src/main/res/values/open_source_notice.xml`에 있다.
