#!/bin/sh
# 기술 시험 C 실행: 라이브러리를 임시 폴더에 받아 QR을 만들고, 사진처럼 줄이고 기울여 다시 읽어 본다.
# 사용: sh spike/board-pairing/qr/run.sh [출력폴더]   (Java 17, 인터넷 필요)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${TMPDIR:-/tmp}/chilpari-qr-spike
OUT=${1:-$WORK/out}
mkdir -p "$WORK/lib" "$WORK/classes" "$OUT"
M=https://repo1.maven.org/maven2
for j in io/nayuki/qrcodegen/1.8.0/qrcodegen-1.8.0.jar com/google/zxing/core/3.5.3/core-3.5.3.jar com/google/zxing/javase/3.5.3/javase-3.5.3.jar; do
  f="$WORK/lib/$(basename "$j")"
  [ -f "$f" ] || curl -sSf -o "$f" "$M/$j"
done
CP="$WORK/lib/qrcodegen-1.8.0.jar:$WORK/lib/core-3.5.3.jar:$WORK/lib/javase-3.5.3.jar"
javac -cp "$CP" -d "$WORK/classes" "$HERE/QrSpike.java"
java -Djava.awt.headless=true -cp "$CP:$WORK/classes" QrSpike "$OUT"
echo "그림: $OUT/qr-board.png, $OUT/qr-photo-sim.png"
