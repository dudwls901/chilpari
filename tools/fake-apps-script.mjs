// 시험용 가짜 Apps Script 환경. server/*.js를 구글 없이 Node에서 돌려 보기 위한 것이다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
// 시트에 쓴 값은 cells에 쌓이고, 호출 기록은 log에 남는다.
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const SERVER_DIR = new URL('../server/', import.meta.url);

// vm 안에서 만든 배열은 이 파일의 배열과 종류가 달라서, 값만 비교할 때 쓴다
export const plain = (v) => JSON.parse(JSON.stringify(v));

export function fakeSheet(name, { header = null, rows = 1000, hasContent = false, data = null } = {}) {
  const cells = [];
  if (header) cells[0] = [...header];
  if (data) data.forEach((r, i) => { cells[i + 1] = [...r]; });
  if (hasContent && !header && !data) cells[0] = ['내용'];
  const log = { formats: [], values: [], bold: [], frozen: null, cleared: [], inserted: [] };
  const filled = (v) => v !== '' && v !== null && v !== undefined;
  let maxRows = rows;
  const lastRow = () => { for (let i = cells.length - 1; i >= 0; i--) if (cells[i] && cells[i].some(filled)) return i + 1; return 0; };
  const lastCol = () => cells.reduce((m, r) => { if (!r) return m; let k = r.length; while (k > 0 && !filled(r[k - 1])) k--; return Math.max(m, k); }, 0);
  return {
    log,
    cells,
    getName: () => name,
    getMaxRows: () => maxRows,
    getLastRow: lastRow,
    getLastColumn: lastCol,
    insertRowsAfter: (pos, n) => { log.inserted.push({ pos, n }); maxRows += n; },
    setFrozenRows: (n) => { log.frozen = n; },
    getRange: (r, c, nr, nc) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cells[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues(v) {
        log.values.push({ r, c, v: plain(v) });
        v.forEach((row, i) => row.forEach((val, j) => { (cells[r - 1 + i] ??= [])[c - 1 + j] = val; }));
        return this;
      },
      clearContent() {
        log.cleared.push({ r, c, nr, nc });
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (cells[r - 1 + i]) cells[r - 1 + i][c - 1 + j] = '';
        return this;
      },
      setNumberFormat(f) { log.formats.push({ r, c, nr, nc, f }); return this; },
      setFontWeight(w) { log.bold.push(w); return this; },
    }),
  };
}

// answers: { prompts: [{ button: 'OK'|'CANCEL', text }], alerts: ['YES'|'NO'] } 를 앞에서부터 하나씩 쓴다
export function setup({ email = 'admin@example.com', editors = ['admin@example.com'], owner = null, sheets = [], answers = {} } = {}) {
  const alerts = [];
  const prompts = [];
  const menus = [];
  const list = [...sheets];
  const promptAnswers = [...(answers.prompts ?? [])];
  const alertAnswers = [...(answers.alerts ?? [])];
  const ss = {
    getSheetByName: (n) => list.find((s) => s.getName() === n) ?? null,
    getSheets: () => [...list],
    insertSheet: (n) => { const s = fakeSheet(n); list.push(s); return s; },
    deleteSheet: (s) => { list.splice(list.indexOf(s), 1); },
    getEditors: () => editors.map((e) => ({ getEmail: () => e })),
    getOwner: () => (owner ? { getEmail: () => owner } : null),
  };
  const ui = {
    Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO' },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' },
    createMenu(title) {
      const m = { title, items: [] };
      menus.push(m);
      return { addItem(l, f) { m.items.push([l, f]); return this; }, addToUi() {} };
    },
    alert(title, msg, buttons) {
      alerts.push({ title, msg, buttons });
      return buttons === 'YES_NO' ? (alertAnswers.shift() ?? 'YES') : 'OK';
    },
    prompt(title, msg) {
      prompts.push({ title, msg });
      const a = promptAnswers.shift() ?? { button: 'OK', text: '' };
      return { getSelectedButton: () => a.button, getResponseText: () => a.text };
    },
  };
  const sandbox = {
    SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ss },
    Session: { getActiveUser: () => ({ getEmail: () => email }) },
  };
  vm.createContext(sandbox);
  // Apps Script처럼 server/ 안의 .js를 모두 불러온다 (core_generated.js가 먼저 오도록 정렬)
  const files = readdirSync(SERVER_DIR).filter((f) => f.endsWith('.js')).sort((a, b) => (a === 'core_generated.js' ? -1 : b === 'core_generated.js' ? 1 : a.localeCompare(b)));
  for (const f of files) vm.runInContext(readFileSync(new URL(f, SERVER_DIR), 'utf8'), sandbox, { filename: f });
  return { sandbox, ss, list, alerts, prompts, menus, run: (code) => vm.runInContext(code, sandbox) };
}
