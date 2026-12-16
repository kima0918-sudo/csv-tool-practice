// CSV の解析・出力処理（RFC 4180 準拠）。DOM に依存しない純粋関数のみ。

export class CsvError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CsvError';
  }
}

/**
 * バイト列を UTF-8 として厳密にデコードする。
 * 不正なバイト列は置換文字（U+FFFD）にせずエラーにする。
 * 先頭の BOM は 1 つだけ取り除く（BOM の除去はこの関数だけで行い、parseCsv では行わない）。
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {string}
 */
export function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new CsvError('ファイルが正しい UTF-8 ではありません。UTF-8 で保存し直してください。');
  }
}

/**
 * CSV テキストを解析する。
 * 先頭の U+FEFF もデータとして扱う（BOM は decodeUtf8 で除去済みである前提）。
 * @param {string} text BOM を含まない CSV テキスト
 * @returns {{ rows: string[][], lineEnding: '\r\n' | '\n', trailingNewline: boolean }}
 */
export function parseCsv(text) {
  if (text === '') throw new CsvError('ファイルが空です。');

  const rows = [];
  let row = [];
  let field = '';
  let lineEnding = null;
  let line = 1;
  let i = 0;
  const n = text.length;
  // 現在の行が始まった直後で、まだ1文字も読んでいないか
  let atRowStart = true;

  const endRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
    atRowStart = true;
  };

  while (i < n) {
    const ch = text[i];

    if (ch === '"' && field === '') {
      // クォートされたフィールド
      const startLine = line;
      i++;
      for (;;) {
        if (i >= n) {
          throw new CsvError(`${startLine} 行目: ダブルクォートが閉じられていません。`);
        }
        const c = text[i];
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (c === '\n') line++;
        field += c;
        i++;
      }
      // 閉じクォートの直後は区切り文字・改行・終端のみ許可
      const next = text[i];
      if (i < n && next !== ',' && next !== '\n' && next !== '\r') {
        throw new CsvError(`${line} 行目: 閉じダブルクォートの後に不正な文字があります。`);
      }
      atRowStart = false;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      atRowStart = false;
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      let eol;
      if (ch === '\r') {
        if (text[i + 1] !== '\n') {
          throw new CsvError(`${line} 行目: 単独の CR 改行には対応していません。`);
        }
        eol = '\r\n';
      } else {
        eol = '\n';
      }
      if (lineEnding === null) lineEnding = eol;
      endRow();
      i += eol.length;
      line++;
      continue;
    }

    if (ch === '"') {
      throw new CsvError(`${line} 行目: クォートされていない値の途中にダブルクォートがあります。`);
    }

    field += ch;
    atRowStart = false;
    i++;
  }

  const trailingNewline = atRowStart;
  if (!trailingNewline) endRow();

  return { rows, lineEnding: lineEnding ?? '\r\n', trailingNewline };
}

/**
 * 全行の列数がヘッダーと一致するか検査する。
 * @param {string[][]} rows
 */
export function validateRows(rows) {
  if (rows.length === 0) throw new CsvError('ファイルが空です。');
  const expected = rows[0].length;
  for (let r = 1; r < rows.length; r++) {
    if (rows[r].length !== expected) {
      throw new CsvError(
        `${r + 1} 件目のレコードの列数（${rows[r].length}）がヘッダーの列数（${expected}）と一致しません。`,
      );
    }
  }
}

// 先頭の U+FEFF もクォートする。出力の先頭に来た場合に、再読み込みで BOM と誤認されて消えるのを防ぐ。
function needsQuote(value) {
  return /[",\r\n]|^\uFEFF/.test(value);
}

function quoteField(value) {
  return needsQuote(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function serializeRow(row) {
  // 値が空文字列 1 つだけの行は "" と出力する。そのまま出力すると空行になり、
  // 末尾改行がない最終行では行ごと消え、他のツールでは空行として読み飛ばされるため。
  if (row.length === 1 && row[0] === '') return '""';
  return row.map(quoteField).join(',');
}

/**
 * 行データを CSV テキストに変換する。値は一切変換しない（必要な場合のみクォートする）。
 * @param {string[][]} rows
 * @param {{ lineEnding?: string, trailingNewline?: boolean }} [options]
 * @returns {string}
 */
export function serializeCsv(rows, { lineEnding = '\r\n', trailingNewline = true } = {}) {
  const body = rows.map(serializeRow).join(lineEnding);
  return trailingNewline && rows.length > 0 ? body + lineEnding : body;
}
