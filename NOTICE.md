# 외부 코드 고지

이 저장소의 학교 서버·화면 코드(`core/`, `server/`)에 들어가는 외부 코드와 라이선스다. 안드로이드 앱(APK)에 들어가는 라이브러리는 `android/NOTICE.md`에 따로 적는다.

| 코드 | 라이선스 | 들어간 곳 | 쓰는 곳 |
|---|---|---|---|
| QR Code generator library (Project Nayuki)의 알고리즘을 옮긴 것 | MIT | `core/qr.js` (묶음: `server/core_generated.js`, `server/core_client.html`) | 웹 보드의 칠판 QR 연결 화면, 교사용 링크 창의 QR (`docs/spec-board-pairing.md` 10-3·11장) |

`core/qr.js`는 원본 코드를 그대로 복사하지 않고 이 저장소의 문법(순수 함수, 전역 상수 하나)에 맞춰 다시 쓴 것이며, 앱이 쓰는 `io.nayuki:qrcodegen` 1.8.0과 같은 칸을 내는지 `core/qr.test.js`가 확인한다.

## QR Code generator library

```
QR Code generator library
https://www.nayuki.io/page/qr-code-generator-library

Copyright (c) Project Nayuki. (MIT License)

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:
- The above copyright notice and this permission notice shall be included in
  all copies or substantial portions of the Software.
- The Software is provided "as is", without warranty of any kind, express or
  implied, including but not limited to the warranties of merchantability,
  fitness for a particular purpose and noninfringement. In no event shall the
  authors or copyright holders be liable for any claim, damages or other
  liability, whether in an action of contract, tort or otherwise, arising from,
  out of or in connection with the Software or the use or other dealings in the
  Software.
```
