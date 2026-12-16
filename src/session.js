// 読み込み中のファイルと編集状態の管理。DOM に依存しないため Node.js で単体テストできる。
//
// ファイル選択ごとに連番を発行し、最新の選択の結果だけを状態に反映する。
// 古い選択の読み込みが後から成功・失敗しても、現在の状態は変更しない。
import { CsvError, decodeUtf8, parseCsv, serializeCsv, validateRows } from './csv.js';
import { initialOrder, moveColumn, reorderColumns } from './reorder.js';

/** 読み込めるファイルサイズの上限（20 MiB = 20 × 1024 × 1024 bytes） */
export const MAX_FILE_SIZE = 20 * 1024 * 1024;

/** サイズ超過時に表示するエラーメッセージ */
export const FILE_TOO_LARGE_MESSAGE = 'ファイルサイズが上限を超えています（上限：20 MiB）。';

/**
 * File API の size だけを見て、上限を超えているかを判定する（内容は読み込まない）。
 * size が数値でない疑似ファイルは判定対象外（false）とする。
 * @param {{ size?: number }} file
 */
export function isFileTooLarge(file) {
  return typeof file?.size === 'number' && file.size > MAX_FILE_SIZE;
}

/**
 * File（または arrayBuffer() を持つオブジェクト）を読み込み、検証済みの解析結果を返す。
 * @param {{ arrayBuffer(): Promise<ArrayBuffer> }} file
 */
export async function readCsvFile(file) {
  const parsed = parseCsv(decodeUtf8(await file.arrayBuffer()));
  validateRows(parsed.rows);
  return parsed;
}

/** ダウンロード時のファイル名（元のファイル名_reordered.csv） */
export function outputFileName(name) {
  return `${name.replace(/\.csv$/i, '')}_reordered.csv`;
}

/** 画面に表示するエラーメッセージ */
export function errorMessage(err) {
  return err instanceof CsvError ? err.message : `読み込みに失敗しました：${err?.message ?? err}`;
}

/**
 * @typedef {{ status: 'empty' }
 *   | { status: 'loading', fileName: string }
 *   | { status: 'error', fileName: string, error: string }
 *   | { status: 'ready', fileName: string, data: { rows: string[][], lineEnding: string, trailingNewline: boolean }, order: number[] }} SessionState
 */

/**
 * @param {{ read?: typeof readCsvFile, onChange?: (state: SessionState) => void }} [options]
 */
export function createSession({ read = readCsvFile, onChange = () => {} } = {}) {
  let latest = 0;
  /** @type {SessionState} */
  let state = { status: 'empty' };

  const set = (next) => {
    state = next;
    onChange(state);
  };

  return {
    /** @returns {SessionState} */
    get state() {
      return state;
    },

    /**
     * ファイルを読み込む。開始と同時に以前の編集状態を破棄し、ダウンロードできない状態にする。
     * サイズが上限を超えるファイルは、内容を読み込まずにエラー状態にする。
     * @param {{ name: string, size?: number, arrayBuffer(): Promise<ArrayBuffer> }} file
     */
    async load(file) {
      const id = ++latest; // サイズ超過でも連番を進め、読み込み中の古い選択の結果を無効にする
      if (isFileTooLarge(file)) {
        set({ status: 'error', fileName: file.name, error: FILE_TOO_LARGE_MESSAGE });
        return;
      }
      set({ status: 'loading', fileName: file.name });
      let data;
      try {
        data = await read(file);
      } catch (err) {
        if (id === latest) set({ status: 'error', fileName: file.name, error: errorMessage(err) });
        return;
      }
      if (id !== latest) return; // より新しいファイルが選択されている
      set({ status: 'ready', fileName: file.name, data, order: initialOrder(data.rows[0].length) });
    },

    move(index, delta) {
      if (state.status !== 'ready') return;
      set({ ...state, order: moveColumn(state.order, index, delta) });
    },

    resetOrder() {
      if (state.status !== 'ready') return;
      set({ ...state, order: initialOrder(state.order.length) });
    },

    /** 読み込み済み（ready）のときだけダウンロード内容を返す。それ以外は null。 */
    buildDownload() {
      if (state.status !== 'ready') return null;
      const { rows, lineEnding, trailingNewline } = state.data;
      return {
        fileName: outputFileName(state.fileName),
        csv: serializeCsv(reorderColumns(rows, state.order), { lineEnding, trailingNewline }),
      };
    },
  };
}
