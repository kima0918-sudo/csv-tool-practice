import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { reorderColumns, moveColumn, initialOrder } from '../src/reorder.js';
import { parseCsv, serializeCsv } from '../src/csv.js';

describe('initialOrder', () => {
  test('0..n-1 を返す', () => {
    assert.deepEqual(initialOrder(3), [0, 1, 2]);
    assert.deepEqual(initialOrder(0), []);
  });
});

describe('moveColumn', () => {
  test('前に移動', () => {
    assert.deepEqual(moveColumn([0, 1, 2], 2, -1), [0, 2, 1]);
  });

  test('後ろに移動', () => {
    assert.deepEqual(moveColumn([0, 1, 2], 0, 1), [1, 0, 2]);
  });

  test('先頭を前に・末尾を後ろに移動しても変わらない', () => {
    assert.deepEqual(moveColumn([0, 1, 2], 0, -1), [0, 1, 2]);
    assert.deepEqual(moveColumn([0, 1, 2], 2, 1), [0, 1, 2]);
  });

  test('元の配列を変更しない', () => {
    const order = [0, 1, 2];
    moveColumn(order, 0, 1);
    assert.deepEqual(order, [0, 1, 2]);
  });
});

describe('reorderColumns', () => {
  const rows = [
    ['id', 'name', 'memo'],
    ['1', 'Yamada, Taro', 'a\nb'],
    ['2', 'say "hi"', ''],
  ];

  test('指定した順に列を並べ替える', () => {
    assert.deepEqual(reorderColumns(rows, [2, 0, 1]), [
      ['memo', 'id', 'name'],
      ['a\nb', '1', 'Yamada, Taro'],
      ['', '2', 'say "hi"'],
    ]);
  });

  test('初期順なら内容は変わらない', () => {
    assert.deepEqual(reorderColumns(rows, initialOrder(3)), rows);
  });

  test('元の配列を変更しない', () => {
    const copy = structuredClone(rows);
    reorderColumns(rows, [1, 2, 0]);
    assert.deepEqual(rows, copy);
  });

  test('列の重複したヘッダーでも位置で正しく並べ替える', () => {
    assert.deepEqual(reorderColumns([['x', 'x'], ['1', '2']], [1, 0]), [['x', 'x'], ['2', '1']]);
  });

  test('1 列の CSV で空文字列のレコードを含んでも欠損しない', () => {
    const { rows: parsed, lineEnding, trailingNewline } = parseCsv('a\n""\n""');
    const out = serializeCsv(reorderColumns(parsed, [0]), { lineEnding, trailingNewline });
    assert.deepEqual(parseCsv(out).rows, [['a'], [''], ['']]);
  });

  test('不正な並び順はエラー', () => {
    assert.throws(() => reorderColumns(rows, [0, 1]), RangeError);
    assert.throws(() => reorderColumns(rows, [0, 0, 1]), RangeError);
    assert.throws(() => reorderColumns(rows, [0, 1, 3]), RangeError);
  });

  test('並べ替えても各セルの値（集合）は保たれる', () => {
    const { rows: parsed } = parseCsv('a,b,c\n"x,y","1\r\n2",""""\n');
    const out = parseCsv(serializeCsv(reorderColumns(parsed, [1, 2, 0]))).rows;
    assert.deepEqual(out, [
      ['b', 'c', 'a'],
      ['1\r\n2', '"', 'x,y'],
    ]);
  });
});
