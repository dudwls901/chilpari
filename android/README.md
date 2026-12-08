# android — U3 네이티브 보드 앱 (PoC-2)

PoC-1이 통과한 뒤에 시작한다. 부팅 자동 실행, 상시 서비스(foreground service, dataSync 유형 아님), wake/wifi lock, 오버레이, Android `TextToSpeech`.
음성 엔진은 표준 TextToSpeech 인터페이스만 쓴다(엔진 교체 가능).
