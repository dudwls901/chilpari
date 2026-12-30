// 데이터 이전 창(server/HandoverPage.html)을 가짜 DOM에서 돌리는 도우미. tools/handover.test.mjs와 tools/handover-move.test.mjs가 쓴다.
// 창의 google.script.run.handoverRun 요청은 진짜 서버 함수(가짜 Apps Script 위)로 처리한다. 브라우저 WebCrypto 대신 Node의 webcrypto.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { plain } from './fake-apps-script.mjs';

const CORE_CLIENT = readFileSync(new URL('../server/core_client.html', import.meta.url), 'utf8').replace(/^<script>\n/, '').replace(/<\/script>\n$/, '');
function fakeEl(tag, init = {}) {
  let text = '';
  const e = {
    tag, hidden: false, disabled: false, value: '', className: '', type: '', children: [], listeners: {}, dataset: {}, files: null, ...init,
    get textContent() { return text; },
    set textContent(v) { text = String(v); if (text === '') e.children = []; },
    get firstChild() { return e.children[0] ?? null; },
    removeChild(c) { e.children.splice(e.children.indexOf(c), 1); return c; },
    appendChild(c) { e.children.push(c); return c; },
    addEventListener(type, fn) { (e.listeners[type] ??= []).push(fn); },
    fire(type) { (e.listeners[type] ?? []).forEach((fn) => fn({})); },
    focus() {}, select() {}, click() { if (e.onDownload) e.onDownload(e); },
  };
  return e;
}

export function openDialog(t, html) {
  const els = {};
  for (const m of html.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const attrs = `${m[2]} ${m[4]}`;
    const value = /value="([^"]*)"/.exec(attrs);
    els[m[3]] = fakeEl(m[1], { hidden: /(^|\s)hidden(\s|$)/.test(attrs), value: value ? value[1] : '' });
  }
  const calls = [];
  const downloads = [];
  const blobs = new Map();
  let n = 0;
  const sandbox = {
    document: {
      getElementById: (id) => els[id],
      createElement: (tag) => { const a = fakeEl(tag); a.onDownload = (x) => downloads.push({ name: x.download, text: blobs.get(x.href) }); return a; },
      body: { appendChild() {}, removeChild() {} },
      execCommand: () => true,
    },
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: (b) => { const u = 'blob:' + ++n; blobs.set(u, b.text); return u; }, revokeObjectURL() {} },
    FileReader: class { readAsText(f) { this.result = f.text; Promise.resolve().then(() => this.onload()); } },
    setTimeout: () => {},
    crypto: webcrypto,
    TextEncoder, TextDecoder, Uint8Array,
    google: { script: { host: { close: () => {} }, run: { withSuccessHandler: (ok) => ({ withFailureHandler: (fail) => new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args: plain(args), ok, fail }) }) }) } } },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CORE_CLIENT, sandbox);
  vm.runInContext([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).at(-1), sandbox);
  // 쌓인 요청과 비동기(암호화·파일 읽기)를 처리한다. until()이 참이 될 때까지(없으면 잠깐) 기다린다. 느린 CI에서도 되게 최대 60초
  const settle = async (until = null) => {
    const end = Date.now() + (until ? 60000 : 300);
    while (Date.now() < end) {
      while (calls.length > 0) { const c = calls.shift(); assert.equal(c.name, 'handoverRun'); c.ok(plain(t.sandbox.handoverRun(...c.args))); }
      if (until && until() && calls.length === 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    while (calls.length > 0) { const c = calls.shift(); c.ok(plain(t.sandbox.handoverRun(...c.args))); }
  };
  return { els, calls, downloads, settle };
}
