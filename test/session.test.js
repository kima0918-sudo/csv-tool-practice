import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession,
  outputFileName,
  errorMessage,
  readCsvFile,
  isFileTooLarge,
  MAX_FILE_SIZE,
  FILE_TOO_LARGE_MESSAGE,
} from '../src/session.js';
import { CsvError } from '../src/csv.js';

const encoder = new TextEncoder();
const INVALID_UTF8 = new Uint8Array([0x78, 0x2c, 0x79, 0x0a, 0x82, 0xa0, 0x2c, 0x31, 0x0a]); // Shift_JIS の「あ」を含む

/**
 * 読み込みの完了タイミングをテストから制御できる疑似ファイル。
 * finish() で内容を返し、fail() で読み込みエラーにする。
 */
function deferredFile(name, content) {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const bytes = typeof content === 'string' ? encoder.encode(content) : content;
  return {
    name,
    arrayBuffer: () => promise,
    finish: () => resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
    fail: (err = new Error('読み取り失敗')) => reject(err),
  };
}

const A_CSV = 'name,city\nAlice,Tokyo\n';
const B_CSV = 'id,product,price\r\n1,Pen,100\r\n2,Note,200\r\n';

function newSession() {
  const changes = [];
  const session = createSession({ onChange: (s) => changes.push(s.status) });
  return { session, changes };
}

describe('session: 基本動作', () => {
  test('初期状態はダウンロードできない', () => {
    const { session } = newSession();
    assert.equal(session.state.status, 'empty');
    assert.equal(session.buildDownload(), null);
  });

  test('読み込み中 → 読み込み完了の順に状態が変わる', async () => {
    const { session, changes } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const loading = session.load(a);
    assert.equal(session.state.status, 'loading');
    assert.equal(session.state.fileName, 'A.csv');
    assert.equal(session.buildDownload(), null);
    a.finish();
    await loading;
    assert.equal(session.state.status, 'ready');
    assert.deepEqual(changes, ['loading', 'ready']);
  });

  test('並べ替えてダウンロードできる（ファイル名・改行コードを保持）', async () => {
    const { session } = newSession();
    const b = deferredFile('B.csv', B_CSV);
    const loading = session.load(b);
    b.finish();
    await loading;
    session.move(2, -1); // price を 2 番目へ
    session.move(1, -1); // price を先頭へ
    assert.deepEqual(session.buildDownload(), {
      fileName: 'B_reordered.csv',
      csv: 'price,id,product\r\n100,1,Pen\r\n200,2,Note\r\n',
    });
    session.resetOrder();
    assert.equal(session.buildDownload().csv, B_CSV);
  });

  test('不正なファイルはエラー状態になり、ダウンロードできない', async () => {
    const { session } = newSession();
    const bad = deferredFile('bad.csv', INVALID_UTF8);
    const loading = session.load(bad);
    bad.finish();
    await loading;
    assert.equal(session.state.status, 'error');
    assert.match(session.state.error, /UTF-8/);
    assert.equal(session.buildDownload(), null);
  });

  test('読み込み失敗後に同じファイルを再度読み込める', async () => {
    const { session } = newSession();
    const first = deferredFile('A.csv', A_CSV);
    const p1 = session.load(first);
    first.fail();
    await p1;
    assert.equal(session.state.status, 'error');
    const again = deferredFile('A.csv', A_CSV);
    const p2 = session.load(again);
    again.finish();
    await p2;
    assert.equal(session.state.status, 'ready');
  });

  test('エラー状態や読み込み中は move / resetOrder を無視する', () => {
    const { session, changes } = newSession();
    session.load(deferredFile('A.csv', A_CSV));
    session.move(0, 1);
    session.resetOrder();
    assert.deepEqual(changes, ['loading']);
  });
});

describe('session: ファイル選択の競合（H-01 の回帰テスト）', () => {
  test('A選択 → B選択 → B成功 → A成功：B が維持される', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const b = deferredFile('B.csv', B_CSV);
    const pa = session.load(a);
    const pb = session.load(b);
    b.finish();
    await pb;
    a.finish();
    await pa;
    assert.equal(session.state.status, 'ready');
    assert.equal(session.state.fileName, 'B.csv');
    assert.deepEqual(session.state.data.rows[0], ['id', 'product', 'price']);
    assert.deepEqual(session.buildDownload(), { fileName: 'B_reordered.csv', csv: B_CSV });
  });

  test('A選択 → B選択 → B成功 → A失敗：B が維持される', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', INVALID_UTF8);
    const b = deferredFile('B.csv', B_CSV);
    const pa = session.load(a);
    const pb = session.load(b);
    b.finish();
    await pb;
    a.finish(); // 内容が不正なので解析で失敗する
    await pa;
    assert.equal(session.state.status, 'ready');
    assert.equal(session.state.fileName, 'B.csv');
    assert.equal(session.buildDownload().fileName, 'B_reordered.csv');
  });

  test('A選択 → B選択 → B成功 → A読み取りエラー：B が維持される', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const b = deferredFile('B.csv', B_CSV);
    const pa = session.load(a);
    const pb = session.load(b);
    b.finish();
    await pb;
    a.fail();
    await pa;
    assert.equal(session.state.status, 'ready');
    assert.equal(session.state.fileName, 'B.csv');
  });

  test('A選択 → B選択 → B失敗 → A成功：B のエラー状態が維持される', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const b = deferredFile('B.csv', INVALID_UTF8);
    const pa = session.load(a);
    const pb = session.load(b);
    b.finish();
    await pb;
    a.finish();
    await pa;
    assert.equal(session.state.status, 'error');
    assert.equal(session.state.fileName, 'B.csv');
    assert.match(session.state.error, /UTF-8/);
    assert.equal(session.buildDownload(), null);
  });

  test('A選択 → B選択 → A成功 → B成功（順番どおり）：B が反映される', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const b = deferredFile('B.csv', B_CSV);
    const pa = session.load(a);
    const pb = session.load(b);
    a.finish();
    await pa;
    assert.equal(session.state.status, 'loading', 'B の読み込み中は A を反映しない');
    assert.equal(session.state.fileName, 'B.csv');
    b.finish();
    await pb;
    assert.equal(session.state.fileName, 'B.csv');
    assert.equal(session.state.status, 'ready');
  });

  test('A読み込み済み → B読み込み中：A をダウンロードできず、並べ替えも無効', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const pa = session.load(a);
    a.finish();
    await pa;
    session.move(0, 1);
    assert.ok(session.buildDownload());

    const b = deferredFile('B.csv', B_CSV);
    const pb = session.load(b);
    assert.equal(session.state.status, 'loading');
    assert.equal(session.state.fileName, 'B.csv');
    assert.equal(session.buildDownload(), null);
    assert.equal('order' in session.state, false, '以前の並び順を破棄する');

    // B 完了後は B の内容・ファイル名でダウンロードでき、A の並び順は引き継がない
    b.finish();
    await pb;
    assert.deepEqual(session.buildDownload(), { fileName: 'B_reordered.csv', csv: B_CSV });
  });

  test('3 つ連続で選択し、完了順が逆でも最後の選択だけが反映される', async () => {
    const { session, changes } = newSession();
    const files = ['1.csv', '2.csv', '3.csv'].map((n) => deferredFile(n, `h\n${n}\n`));
    const loads = files.map((f) => session.load(f));
    for (const f of [...files].reverse()) f.finish();
    await Promise.all(loads);
    assert.equal(session.state.fileName, '3.csv');
    assert.deepEqual(session.state.data.rows, [['h'], ['3.csv']]);
    assert.deepEqual(changes, ['loading', 'loading', 'loading', 'ready']);
  });
});

describe('session: 補助関数', () => {
  test('outputFileName', () => {
    assert.equal(outputFileName('data.csv'), 'data_reordered.csv');
    assert.equal(outputFileName('DATA.CSV'), 'DATA_reordered.csv');
    assert.equal(outputFileName('data'), 'data_reordered.csv');
  });

  test('errorMessage は CsvError のメッセージをそのまま使う', () => {
    assert.equal(errorMessage(new CsvError('列数が違います')), '列数が違います');
    assert.equal(errorMessage(new Error('boom')), '読み込みに失敗しました：boom');
  });

  test('readCsvFile は列数不一致をエラーにする', async () => {
    await assert.rejects(readCsvFile({ arrayBuffer: async () => encoder.encode('a,b\n1\n').buffer }), CsvError);
  });
});

/** size を指定でき、arrayBuffer() の呼び出し回数を数える疑似ファイル */
function sizedFile(name, content, size) {
  const file = deferredFile(name, content);
  const arrayBuffer = file.arrayBuffer;
  file.size = size;
  file.reads = 0;
  file.arrayBuffer = () => {
    file.reads += 1;
    return arrayBuffer();
  };
  return file;
}

describe('session: ファイルサイズの上限（20 MiB）', () => {
  test('上限は 20 × 1024 × 1024 bytes', () => {
    assert.equal(MAX_FILE_SIZE, 20_971_520);
    assert.match(FILE_TOO_LARGE_MESSAGE, /ファイルサイズが上限を超えています/);
    assert.match(FILE_TOO_LARGE_MESSAGE, /20 MiB/);
  });

  test('isFileTooLarge の境界値と size がない場合', () => {
    assert.equal(isFileTooLarge({ size: MAX_FILE_SIZE }), false);
    assert.equal(isFileTooLarge({ size: MAX_FILE_SIZE + 1 }), true);
    assert.equal(isFileTooLarge({ size: 0 }), false);
    assert.equal(isFileTooLarge({}), false);
    assert.equal(isFileTooLarge({ size: '99999999' }), false);
  });

  test('ちょうど 20 MiB はサイズ制限で拒否せず、通常どおり読み込む', async () => {
    const { session } = newSession();
    const f = sizedFile('just.csv', A_CSV, MAX_FILE_SIZE);
    const loading = session.load(f);
    assert.equal(session.state.status, 'loading');
    f.finish();
    await loading;
    assert.equal(f.reads, 1);
    assert.equal(session.state.status, 'ready');
    assert.deepEqual(session.state.data.rows, [['name', 'city'], ['Alice', 'Tokyo']]);
  });

  test('ちょうど 20 MiB でも内容が不正なら既存どおりエラー', async () => {
    const { session } = newSession();
    const f = sizedFile('just.csv', INVALID_UTF8, MAX_FILE_SIZE);
    const loading = session.load(f);
    f.finish();
    await loading;
    assert.equal(session.state.status, 'error');
    assert.match(session.state.error, /UTF-8/);
    assert.notEqual(session.state.error, FILE_TOO_LARGE_MESSAGE);
  });

  test('20 MiB + 1 バイトは内容を読み込まずにエラーにする', async () => {
    const { session, changes } = newSession();
    let readCalls = 0;
    const s2 = createSession({
      read: async () => {
        readCalls += 1;
        throw new Error('呼ばれてはいけない');
      },
    });
    const f = sizedFile('big.csv', A_CSV, MAX_FILE_SIZE + 1);
    await session.load(f);
    await s2.load(f);
    assert.equal(f.reads, 0);
    assert.equal(readCalls, 0);
    assert.deepEqual(changes, ['error']);
    assert.deepEqual(session.state, { status: 'error', fileName: 'big.csv', error: FILE_TOO_LARGE_MESSAGE });
    assert.equal(s2.state.error, FILE_TOO_LARGE_MESSAGE);
    assert.equal(session.buildDownload(), null);
  });

  test('読み込み済み（ready）の後にサイズ超過ファイルを選ぶと、以前の内容はダウンロード・編集できない', async () => {
    const { session } = newSession();
    const a = deferredFile('A.csv', A_CSV);
    const pa = session.load(a);
    a.finish();
    await pa;
    session.move(1, -1);
    assert.equal(session.state.status, 'ready');

    await session.load(sizedFile('big.csv', A_CSV, MAX_FILE_SIZE + 1));
    assert.equal(session.state.status, 'error');
    assert.equal(session.state.fileName, 'big.csv');
    assert.equal(session.buildDownload(), null);
    session.move(0, 1);
    session.resetOrder();
    assert.equal(session.state.status, 'error');
    assert.equal(session.state.data, undefined);
  });

  for (const outcome of ['成功', '失敗']) {
    test(`A読み込み中 → サイズ超過 B 選択 → A ${outcome}：B のエラー状態が維持される`, async () => {
      const { session, changes } = newSession();
      const a = deferredFile('A.csv', A_CSV);
      const b = sizedFile('B.csv', B_CSV, MAX_FILE_SIZE + 1);
      const pa = session.load(a);
      await session.load(b);
      if (outcome === '成功') a.finish();
      else a.fail();
      await pa;
      assert.equal(b.reads, 0);
      assert.deepEqual(session.state, { status: 'error', fileName: 'B.csv', error: FILE_TOO_LARGE_MESSAGE });
      assert.equal(session.buildDownload(), null);
      assert.deepEqual(changes, ['loading', 'error']);
    });
  }

  test('サイズ超過の後に正常な小さい CSV を選ぶと、従来どおり並べ替えてダウンロードできる', async () => {
    const { session } = newSession();
    await session.load(sizedFile('big.csv', B_CSV, MAX_FILE_SIZE + 1));
    const b = sizedFile('B.csv', B_CSV, encoder.encode(B_CSV).byteLength);
    const pb = session.load(b);
    b.finish();
    await pb;
    session.move(2, -1);
    session.move(1, -1);
    assert.deepEqual(session.buildDownload(), {
      fileName: 'B_reordered.csv',
      csv: 'price,id,product\r\n100,1,Pen\r\n200,2,Note\r\n',
    });
  });
});
