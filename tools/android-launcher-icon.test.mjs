// 앱 아이콘(설치 창·런처)이 공개 페이지 아이콘과 같은 그림인지 본다(2026-12-30, 앱에 아이콘이 없어 기본 안드로이드 그림이 보였다).
// 앞 그림은 108dp 캔버스에서 보이는 영역 72dp를 한 변(1)으로 삼아 tools/make-app-icons.mjs의 SHAPE를 옮긴 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORANGE, SHAPE } from './make-app-icons.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android', 'app', 'src', 'main', 'res');
const read = (p) => readFileSync(join(RES, p), 'utf8');
const UNIT = 72;
const near = (a, b) => Math.abs(a - b) < 0.01;

test('앱 아이콘: 매니페스트가 적응형 아이콘을 쓰고 바탕·앞·단색 층이 있다', () => {
  const manifest = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/);
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    const x = read(`mipmap-anydpi-v26/${name}.xml`);
    assert.match(x, /<background android:drawable="@color\/ic_launcher_background"/);
    assert.match(x, /<foreground android:drawable="@drawable\/ic_launcher_foreground"/);
    assert.match(x, /<monochrome android:drawable="@drawable\/ic_launcher_foreground"/);
  }
});

test('앱 아이콘: 바탕색과 앞 그림의 비율이 공개 페이지 아이콘(make-app-icons.mjs)과 같다', () => {
  const hex = '#' + ORANGE.map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('');
  assert.match(read('values/ic_launcher_colors.xml'), new RegExp(`name="ic_launcher_background">${hex}<`));
  const fg = read('drawable/ic_launcher_foreground.xml');
  const paths = [...fg.matchAll(/<path([\s\S]*?)\/>/g)].map((m) => {
    const attr = (n) => (m[1].match(new RegExp(`android:${n}="([^"]*)"`)) ?? [])[1];
    const r = Number((attr('pathData').match(/a([\d.]+),/) ?? [])[1]);
    return { r, width: Number(attr('strokeWidth') ?? 0), alpha: Number(attr('strokeAlpha') ?? 1), fill: !!attr('fillColor') };
  });
  assert.equal(paths.length, 3);
  const [dot, ring1, ring2] = paths;
  assert.ok(dot.fill && near(dot.r, SHAPE.dot * UNIT), `점 반지름 ${dot.r}`);
  assert.ok(near(ring1.r, SHAPE.ring1 * UNIT) && near(ring1.width, SHAPE.ring1Half * 2 * UNIT) && near(ring1.alpha, SHAPE.ring1Alpha), JSON.stringify(ring1));
  assert.ok(near(ring2.r, SHAPE.ring2 * UNIT) && near(ring2.width, SHAPE.ring2Half * 2 * UNIT) && near(ring2.alpha, SHAPE.ring2Alpha), JSON.stringify(ring2));
  // 바깥 고리 끝까지가 안전 영역(지름 66dp) 안이다
  assert.ok((ring2.r + ring2.width / 2) * 2 <= 66, '안전 영역을 넘는다');
});
