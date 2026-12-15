// 列の並べ替え処理。DOM に依存しない純粋関数のみ。

/**
 * 列番号の並び順に従って各行の列を並べ替えた新しい配列を返す。
 * @param {string[][]} rows
 * @param {number[]} order 元の列番号を新しい順に並べた配列（0..n-1 の順列）
 * @returns {string[][]}
 */
export function reorderColumns(rows, order) {
  const width = rows.length > 0 ? rows[0].length : order.length;
  assertPermutation(order, width);
  return rows.map((row) => order.map((index) => row[index]));
}

/**
 * 並び順の index 番目を1つ前（delta=-1）または後ろ（delta=+1）に移動した新しい配列を返す。
 * 範囲外への移動は何もせず、元と同じ内容を返す。
 * @param {number[]} order
 * @param {number} index
 * @param {-1|1} delta
 * @returns {number[]}
 */
export function moveColumn(order, index, delta) {
  const target = index + delta;
  const next = [...order];
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * 初期の並び順 [0, 1, ..., n-1] を返す。
 * @param {number} n
 */
export function initialOrder(n) {
  return Array.from({ length: n }, (_, i) => i);
}

function assertPermutation(order, width) {
  const seen = new Set(order);
  if (
    order.length !== width ||
    seen.size !== width ||
    !order.every((i) => Number.isInteger(i) && i >= 0 && i < width)
  ) {
    throw new RangeError('並び順が列数と一致しません。');
  }
}
