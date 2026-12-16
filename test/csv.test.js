import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, serializeCsv, validateRows, decodeUtf8, CsvError } from '../src/csv.js';

const utf8 = (s) => new TextEncoder().encode(s);

describe('decodeUtf8', () => {
  test('正しい UTF-8（日本語）をデコードできる', () => {
    assert.equal(decodeUtf8(utf8('名前,年齢\n山田,30\n')), '名前,年齢\n山田,30\n');
  });

  test('先頭の BOM を取り除く', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('a,b\n')]);
    assert.equal(decodeUtf8(bytes), 'a,b\n');
  });

  test('不正な UTF-8 は置換せずエラーにする', () => {
    // Shift_JIS の「あ」(0x82 0xA0) は UTF-8 として不正
    const bytes = new Uint8Array([0x61, 0x2c, 0x82, 0xa0, 0x0a]);
    assert.throws(() => decodeUtf8(bytes), CsvError);
  });

  test('途中で切れたマルチバイト文字はエラーにする', () => {
    const bytes = new Uint8Array([...utf8('a,'), 0xe3, 0x81]);
    assert.throws(() => decodeUtf8(bytes), CsvError);
  });
});

describe('parseCsv: 基本', () => {
  test('LF 区切りを解析できる', () => {
    const r = parseCsv('a,b,c\n1,2,3\n');
    assert.deepEqual(r.rows, [['a', 'b', 'c'], ['1', '2', '3']]);
    assert.equal(r.lineEnding, '\n');
    assert.equal(r.trailingNewline, true);
  });

  test('CRLF 区切りを解析できる', () => {
    const r = parseCsv('a,b\r\n1,2\r\n');
    assert.deepEqual(r.rows, [['a', 'b'], ['1', '2']]);
    assert.equal(r.lineEnding, '\r\n');
  });

  test('末尾に改行がなくても解析できる', () => {
    const r = parseCsv('a,b\n1,2');
    assert.deepEqual(r.rows, [['a', 'b'], ['1', '2']]);
    assert.equal(r.trailingNewline, false);
  });

  test('parseCsv は先頭の U+FEFF を除去せずデータとして扱う（BOM の除去は decodeUtf8 の役割）', () => {
    assert.deepEqual(parseCsv('\uFEFFa,b\n1,2\n').rows, [['\uFEFFa', 'b'], ['1', '2']]);
  });

  test('空のフィールドを保持する', () => {
    assert.deepEqual(parseCsv('a,b,c\n,,\n').rows, [['a', 'b', 'c'], ['', '', '']]);
  });

  test('前後の空白や数値・先頭ゼロをそのまま保持する', () => {
    const r = parseCsv('a,b,c\n  x ,007,1.50\n');
    assert.deepEqual(r.rows[1], ['  x ', '007', '1.50']);
  });

  test('ヘッダーのみのファイルを解析できる', () => {
    assert.deepEqual(parseCsv('a,b\n').rows, [['a', 'b']]);
  });

  test('空のファイルはエラー', () => {
    assert.throws(() => parseCsv(''), CsvError);
    // BOM だけのファイル
    assert.throws(() => parseCsv(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf]))), CsvError);
  });
});

describe('parseCsv: クォート', () => {
  test('クォート内のカンマ', () => {
    assert.deepEqual(parseCsv('a,b\n"x,y",z\n').rows[1], ['x,y', 'z']);
  });

  test('クォート内の改行（LF / CRLF）をそのまま保持する', () => {
    assert.deepEqual(parseCsv('a,b\n"1\n2",z\n').rows[1], ['1\n2', 'z']);
    assert.deepEqual(parseCsv('a,b\r\n"1\r\n2",z\r\n').rows[1], ['1\r\n2', 'z']);
  });

  test('エスケープされたダブルクォート', () => {
    assert.deepEqual(parseCsv('a\n"say ""hi"""\n').rows[1], ['say "hi"']);
    assert.deepEqual(parseCsv('a\n""""\n').rows[1], ['"']);
  });

  test('クォートされた空文字列', () => {
    assert.deepEqual(parseCsv('a,b\n"",""\n').rows[1], ['', '']);
  });

  test('最終行の最終フィールドがクォートされている', () => {
    assert.deepEqual(parseCsv('a,b\n1,"2"').rows[1], ['1', '2']);
  });
});

describe('parseCsv: 不正なクォート', () => {
  test('閉じられていないクォートはエラー', () => {
    assert.throws(() => parseCsv('a,b\n"1,2\n'), /閉じられていません/);
  });

  test('閉じクォートの後に文字があるとエラー', () => {
    assert.throws(() => parseCsv('a,b\n"1"x,2\n'), /不正な文字/);
  });

  test('クォートされていない値の途中のクォートはエラー', () => {
    assert.throws(() => parseCsv('a,b\n1"2,3\n'), /途中にダブルクォート/);
  });

  test('エラーメッセージに行番号が含まれる', () => {
    assert.throws(() => parseCsv('a,b\n1,2\n3,4"\n'), /3 行目/);
  });

  test('単独の CR 改行はエラー', () => {
    assert.throws(() => parseCsv('a,b\r1,2\r'), CsvError);
  });
});

describe('validateRows', () => {
  test('列数が揃っていれば通る', () => {
    assert.doesNotThrow(() => validateRows([['a', 'b'], ['1', '2']]));
  });

  test('列数が少ない行はエラー', () => {
    assert.throws(() => validateRows([['a', 'b'], ['1']]), /2 件目.*（1）.*（2）/);
  });

  test('列数が多い行はエラー', () => {
    assert.throws(() => validateRows([['a', 'b'], ['1', '2'], ['1', '2', '3']]), /3 件目/);
  });

  test('途中の空行は列数不一致としてエラー', () => {
    const { rows } = parseCsv('a,b\n\n1,2\n');
    assert.throws(() => validateRows(rows), CsvError);
  });
});

describe('serializeCsv', () => {
  test('特殊文字を含む値だけをクォートする', () => {
    const out = serializeCsv([['a', 'b,c', 'd"e', 'f\ng', ' h ']], { lineEnding: '\n' });
    assert.equal(out, 'a,"b,c","d""e","f\ng", h \n');
  });

  test('改行コードと末尾改行の指定に従う', () => {
    assert.equal(serializeCsv([['a'], ['1']], { lineEnding: '\r\n' }), 'a\r\n1\r\n');
    assert.equal(serializeCsv([['a'], ['1']], { lineEnding: '\n', trailingNewline: false }), 'a\n1');
  });

  test('数式に見える値も変換しない（CSV インジェクション対策の自動変換はしない）', () => {
    assert.equal(serializeCsv([['=1+1', '+A1', '-2', '@x']]), '=1+1,+A1,-2,@x\r\n');
  });
});

describe('往復（parse → serialize）', () => {
  const cases = [
    'a,b,c\n1,2,3\n',
    'a,b\r\n1,2\r\n',
    'a,b\n1,2',
    'name,memo\n"Yamada, Taro","line1\nline2"\n"say ""hi""",\n',
    '名前,メモ\r\n山田,"改行\r\nあり"\r\n😀,=SUM(A1:A2)\r\n',
  ];
  for (const input of cases) {
    test(JSON.stringify(input), () => {
      const { rows, lineEnding, trailingNewline } = parseCsv(input);
      validateRows(rows);
      assert.equal(serializeCsv(rows, { lineEnding, trailingNewline }), input);
    });
  }

  test('不要なクォートは外れるがセル値は変わらない', () => {
    const { rows } = parseCsv('"a","b"\n"1","2"\n');
    const again = parseCsv(serializeCsv(rows)).rows;
    assert.deepEqual(again, rows);
  });
});

// バイト列 → デコード → 解析 → 出力 → 再デコード → 再解析 を行い、セル値・列数・レコード数が保たれることを確認する
function assertRoundTrip(input) {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  const first = parseCsv(decodeUtf8(bytes));
  validateRows(first.rows);
  const output = serializeCsv(first.rows, first);
  const second = parseCsv(decodeUtf8(utf8(output)));
  validateRows(second.rows);
  assert.equal(second.rows.length, first.rows.length, 'レコード数');
  assert.equal(second.rows[0].length, first.rows[0].length, '列数');
  assert.deepEqual(second.rows, first.rows, 'セル値');
  return { rows: first.rows, output };
}

describe('1 列で値が空文字列のレコード（M1 の回帰テスト）', () => {
  test('a\\n"" ：末尾改行のない最終レコードが消えない', () => {
    const { rows, output } = assertRoundTrip('a\n""');
    assert.deepEqual(rows, [['a'], ['']]);
    assert.equal(output, 'a\n""');
  });

  test('a\\n""\\n ：末尾改行あり', () => {
    const { rows, output } = assertRoundTrip('a\n""\n');
    assert.deepEqual(rows, [['a'], ['']]);
    assert.equal(output, 'a\n""\n');
  });

  test('"" ：ヘッダーだけで、その列名が空文字列', () => {
    const { rows, output } = assertRoundTrip('""');
    assert.deepEqual(rows, [['']]);
    assert.equal(output, '""');
  });

  test('空文字列のレコードが複数続く', () => {
    const { rows, output } = assertRoundTrip('a\r\n""\r\n""\r\n""');
    assert.deepEqual(rows, [['a'], [''], [''], ['']]);
    assert.equal(output, 'a\r\n""\r\n""\r\n""');
  });

  test('空文字列のレコードが途中と末尾にある', () => {
    const { rows } = assertRoundTrip('a\n""\nb\n""\n""');
    assert.deepEqual(rows, [['a'], [''], ['b'], [''], ['']]);
  });

  test('クォートなしの空行も空文字列のレコードとして保持される', () => {
    const { rows, output } = assertRoundTrip('a\n\n\nb\n');
    assert.deepEqual(rows, [['a'], [''], [''], ['b']]);
    assert.equal(output, 'a\n""\n""\nb\n');
  });

  test('複数列で全セルが空の行は従来どおり出力する', () => {
    const { output } = assertRoundTrip('a,b\n,\n"",""\n');
    assert.equal(output, 'a,b\n,\n,\n');
  });
});

describe('BOM の扱い（L1 の回帰テスト）', () => {
  const BOM = [0xef, 0xbb, 0xbf];

  test('BOM が 1 つなら従来どおり除去される', () => {
    const { rows, output } = assertRoundTrip(new Uint8Array([...BOM, ...utf8('a,b\n1,2\n')]));
    assert.deepEqual(rows[0], ['a', 'b']);
    assert.equal(output, 'a,b\n1,2\n');
  });

  test('BOM が 2 つ続く場合、2 つ目は 1 列目の列名の一部として保持される', () => {
    const { rows, output } = assertRoundTrip(new Uint8Array([...BOM, ...BOM, ...utf8('a,b\n1,2\n')]));
    assert.deepEqual(rows[0], ['\uFEFFa', 'b']);
    // 出力の先頭が BOM と誤認されないようクォートされる
    assert.equal(output, '"\uFEFFa",b\n1,2\n');
  });

  test('先頭が U+FEFF の値は位置に関係なくクォートされる', () => {
    assert.equal(serializeCsv([['x', '\uFEFFy']], { lineEnding: '\n' }), 'x,"\uFEFFy"\n');
  });
});
