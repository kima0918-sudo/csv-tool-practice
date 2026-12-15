// 画面の操作。CSV の値は必ず textContent で表示し、innerHTML は使わない（XSS 対策）。
import { decodeUtf8, parseCsv, serializeCsv, validateRows, CsvError } from './csv.js';
import { initialOrder, moveColumn, reorderColumns } from './reorder.js';

const PREVIEW_ROWS = 5;

const $ = (id) => document.getElementById(id);
const fileInput = $('file');
const errorBox = $('error');
const editor = $('editor');
const columnList = $('columns');
const preview = $('preview');

/** @type {{ rows: string[][], lineEnding: string, trailingNewline: boolean, fileName: string, order: number[] } | null} */
let state = null;

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const text = decodeUtf8(await file.arrayBuffer());
    const parsed = parseCsv(text);
    validateRows(parsed.rows);
    state = { ...parsed, fileName: file.name, order: initialOrder(parsed.rows[0].length) };
    showError(null);
    render();
  } catch (err) {
    state = null;
    editor.hidden = true;
    showError(err instanceof CsvError ? err.message : `読み込みに失敗しました：${err.message}`);
  }
});

columnList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-delta]');
  if (!button || !state) return;
  const index = Number(button.dataset.index);
  const delta = Number(button.dataset.delta);
  state.order = moveColumn(state.order, index, delta);
  render();
  // 移動した列のボタンにフォーカスを追従させる（キーボード操作のため）
  const target = index + delta;
  const selector = `button[data-index="${target}"][data-delta="${delta}"]`;
  const next = columnList.querySelector(selector) ?? columnList.querySelector(`button[data-index="${target}"]:not(:disabled)`);
  next?.focus();
});

$('reset').addEventListener('click', () => {
  if (!state) return;
  state.order = initialOrder(state.order.length);
  render();
});

$('download').addEventListener('click', () => {
  if (!state) return;
  const csv = serializeCsv(reorderColumns(state.rows, state.order), {
    lineEnding: state.lineEnding,
    trailingNewline: state.trailingNewline,
  });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = outputFileName(state.fileName);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});

function outputFileName(name) {
  const base = name.replace(/\.csv$/i, '');
  return `${base}_reordered.csv`;
}

function showError(message) {
  errorBox.hidden = message === null;
  errorBox.textContent = message ?? '';
}

function render() {
  const { rows, order } = state;
  const header = rows[0];
  editor.hidden = false;
  $('summary').textContent = `（${header.length} 列 / データ ${rows.length - 1} 件）`;

  columnList.replaceChildren(
    ...order.map((colIndex, pos) => {
      const li = document.createElement('li');
      const posEl = document.createElement('span');
      posEl.className = 'pos';
      posEl.textContent = `${pos + 1}.`;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = header[colIndex] === '' ? '（空の列名）' : header[colIndex];
      li.append(posEl, name, moveButton('↑', pos, -1, pos === 0, header[colIndex]), moveButton('↓', pos, 1, pos === order.length - 1, header[colIndex]));
      return li;
    }),
  );

  const shown = reorderColumns(rows.slice(0, PREVIEW_ROWS + 1), order);
  $('preview-count').textContent = String(Math.min(PREVIEW_ROWS, rows.length - 1));
  preview.replaceChildren(
    ...shown.map((row, r) => {
      const tr = document.createElement('tr');
      tr.append(
        ...row.map((value) => {
          const cell = document.createElement(r === 0 ? 'th' : 'td');
          cell.textContent = value;
          return cell;
        }),
      );
      return tr;
    }),
  );
}

function moveButton(label, index, delta, disabled, columnName) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.index = String(index);
  button.dataset.delta = String(delta);
  button.disabled = disabled;
  button.setAttribute('aria-label', `「${columnName}」を${delta < 0 ? '前' : '後ろ'}に移動`);
  return button;
}
