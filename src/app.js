// 画面の操作。CSV の値は必ず textContent で表示し、innerHTML は使わない（XSS 対策）。
// 状態（読み込み中・エラー・編集中）の管理は session.js が行い、ここでは表示だけを担当する。
import { reorderColumns } from './reorder.js';
import { createSession } from './session.js';

const PREVIEW_ROWS = 5;

const $ = (id) => document.getElementById(id);
const fileInput = $('file');
const statusBox = $('status');
const errorBox = $('error');
const editor = $('editor');
const columnList = $('columns');
const preview = $('preview');
const downloadButton = $('download');
const resetButton = $('reset');

const session = createSession({ onChange: render });

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  // 同じファイルを再選択しても change が発生するよう、選択を毎回クリアする
  fileInput.value = '';
  if (file) session.load(file);
});

columnList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-delta]');
  if (!button || button.disabled) return;
  const index = Number(button.dataset.index);
  const delta = Number(button.dataset.delta);
  session.move(index, delta);
  focusMovedColumn(index + delta, delta);
});

resetButton.addEventListener('click', () => session.resetOrder());

downloadButton.addEventListener('click', () => {
  const download = session.buildDownload();
  if (!download) return; // 読み込み中・エラー時はダウンロードしない
  const url = URL.createObjectURL(new Blob([download.csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = download.fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});

/**
 * 移動した列のボタンにフォーカスを追従させる（キーボード操作のため）。
 * 同じ向きのボタンが無効（先頭・末尾に達した）なら逆向きのボタンにし、無効なボタンには移さない。
 */
function focusMovedColumn(position, delta) {
  const candidates = [delta, -delta].map((d) =>
    columnList.querySelector(`button[data-index="${position}"][data-delta="${d}"]`),
  );
  candidates.find((button) => button && !button.disabled)?.focus();
}

function render(state) {
  const ready = state.status === 'ready';
  editor.hidden = !ready;
  downloadButton.disabled = !ready;
  resetButton.disabled = !ready;
  fileInput.setAttribute('aria-busy', String(state.status === 'loading'));

  errorBox.hidden = state.status !== 'error';
  errorBox.textContent = state.status === 'error' ? state.error : '';

  statusBox.textContent =
    state.status === 'loading' ? `「${state.fileName}」を読み込み中です…`
    : state.status === 'ready' ? `「${state.fileName}」を読み込みました。`
    : state.status === 'error' ? `「${state.fileName}」を読み込めませんでした。`
    : '';

  if (ready) renderEditor(state);
}

function renderEditor({ data: { rows }, order }) {
  const header = rows[0];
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
