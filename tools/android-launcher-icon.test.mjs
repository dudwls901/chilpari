// 앱 아이콘(설치 창·런처)과 공개 페이지 아이콘이 같은 원본(assets/icon/chilpari.svg)에서 나왔는지 본다.
// (2026-12-30: 앱에 아이콘이 없어 기본 안드로이드 그림이 보였다 → 같은 날 임시 그림을 말풍선 칠판 그림으로 바꿨다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANDROID_DRAWABLE_DIR, ICON_DIR, CANVAS, SAFE_RADIUS,
  loadIcon, buildAll, buildAndroidDrawables, flattenPath, renderIcon,
} from './make-app-icons.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android', 'app', 'src', 'main', 'res');
const read = (p) => readFileSync(join(RES, p), 'utf8');

test('앱 아이콘: 매니페스트가 적응형 아이콘을 쓰고 바탕·앞·단색 층이 있다', () => {
  const manifest = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/);
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    const x = read(`mipmap-anydpi-v26/${name}.xml`);
    assert.match(x, /<background android:drawable="@drawable\/ic_launcher_background"/);
    assert.match(x, /<foreground android:drawable="@drawable\/ic_launcher_foreground"/);
    assert.match(x, /<monochrome android:drawable="@drawable\/ic_launcher_monochrome"/);
  }
});

test('앱 아이콘: 런처 이름은 칠팔이다', () => {
  assert.match(read('values/strings.xml'), /<string name="app_name">칠팔이<\/string>/);
});

test('아이콘: 공개 페이지 PNG·ICO와 앱 벡터 세 층이 SVG에서 만든 결과와 같다(node tools/make-app-icons.mjs)', () => {
  for (const [path, buf] of Object.entries(buildAll())) {
    const cur = readFileSync(path);
    assert.ok(cur.equals(buf), `${path}가 SVG 결과와 다르다 (node tools/make-app-icons.mjs)`);
  }
  assert.deepEqual(Object.keys(buildAndroidDrawables()).sort(), ['ic_launcher_background.xml', 'ic_launcher_foreground.xml', 'ic_launcher_monochrome.xml']);
  assert.ok(ANDROID_DRAWABLE_DIR.startsWith(RES) && ICON_DIR.startsWith(ROOT));
});

test('아이콘: 앞 그림이 안전 영역(가운데 지름 66dp 원) 안에 있고, 단색 층은 앞 층과 모양이 같다', () => {
  const icon = loadIcon();
  assert.deepEqual(icon.viewBox, [18, 18, 72, 72], 'viewBox는 108 캔버스의 보이는 영역');
  const c = CANVAS / 2;
  for (const p of icon.foreground) {
    for (const poly of flattenPath(p.d)) {
      for (const [x, y] of poly) assert.ok(Math.hypot(x - c, y - c) <= SAFE_RADIUS + 1e-9, `안전 영역 밖: ${x},${y}`);
    }
  }
  const pathsOf = (xml) => [...xml.matchAll(/android:pathData="([^"]*)"/g)].map((m) => m[1]);
  const fg = read('drawable/ic_launcher_foreground.xml');
  const mono = read('drawable/ic_launcher_monochrome.xml');
  assert.deepEqual(pathsOf(mono), pathsOf(fg));
  assert.deepEqual(pathsOf(fg), icon.foreground.map((p) => p.d));
  assert.match(read('drawable/ic_launcher_background.xml'), new RegExp(`android:fillColor="${icon.background.hex}"`));
});

test('아이콘: 16px에서도 바탕색과 흰 그림이 둘 다 남는다', () => {
  const px = renderIcon(16);
  let white = 0, orange = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 250) continue;
    if (px[i] > 240 && px[i + 1] > 240 && px[i + 2] > 240) white++;
    else if (px[i] > 220 && px[i + 1] < 110 && px[i + 2] < 60) orange++;
  }
  assert.ok(white >= 25, `흰 화소 ${white}`);
  assert.ok(orange >= 60, `주황 화소 ${orange}`);
});
