import { afterEach, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { applyStep, createDataset, importCsv, importRows, removeStep } from '../../src/data/dataset';
import { appendTables, mergeTables } from '../../src/data/combine';
import { addQueryTable } from '../../src/data/sql';
import { pageSql } from '../../src/ui/data/DataGrid';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});
const enc = (s: string) => new TextEncoder().encode(s);
async function dataset() {
  const e = await createNodeEngine();
  engines.push(e);
  return createDataset(e);
}
/** A table's rows in stored order (a single-table scan keeps insertion order). */
const stored = (ds: Awaited<ReturnType<typeof dataset>>, table: string) => ds.engine.query(`SELECT * FROM "${table}"`);

describe('fractions of a second in CSV date/times', () => {
  test('aCsvDateTimeColumnWithFractionsOfASecondLoadsAsTextExactlyAsWrittenWithANote', async () => {
    const ds = await dataset();
    const t = await importCsv(ds, 'log.csv', enc(
      'at,n\n2024-01-02 03:04:05.123,1\n2024-01-02 03:04:05.5,2\n2024-01-02 03:04:06,3\n2024-01-02 03:04:05.123456,4\n',
    ));
    expect(t.columns).toEqual([{ name: 'at', type: 'string' }, { name: 'n', type: 'int64' }]);
    expect((await stored(ds, 'log')).map((r) => r.at)).toEqual([
      '2024-01-02 03:04:05.123', '2024-01-02 03:04:05.5', '2024-01-02 03:04:06', '2024-01-02 03:04:05.123456',
    ]);
    expect(t.notes).toEqual(['at loaded as Text: some times have fractions of a second, which a Date/time column would not show.']);
  });

  test('wholeSecondDateTimesStayDateTimeAndZoneAwareFractionsAreTextToo', async () => {
    const ds = await dataset();
    const whole = await importCsv(ds, 'whole.csv', enc('at\n2024-01-02 03:04:05\n2024-01-03 00:00:00\n'));
    expect(whole.columns).toEqual([{ name: 'at', type: 'dateTime' }]);
    expect(whole.notes).toEqual([]);
    const zoned = await importCsv(ds, 'zoned.csv', enc('at\n2024-01-02 03:04:05.25+00\n2024-01-02 03:04:06+00\n'));
    expect(zoned.columns).toEqual([{ name: 'at', type: 'string' }]);
    expect((await stored(ds, 'zoned')).map((r) => r.at)).toEqual(['2024-01-02 03:04:05.25+00', '2024-01-02 03:04:06+00']);
  });
});

describe('a user column named rowid', () => {
  test('importAndShapingKeepTheFileOrder', async () => {
    const ds = await dataset();
    await importCsv(ds, 'items.csv', enc('rowid,name\n3,a\n2,b\n1,c\n'));
    expect((await stored(ds, 'items')).map((r) => r.name)).toEqual(['a', 'b', 'c']);
    expect(await applyStep(ds, 'items', { kind: 'rename', column: 'name', to: 'label' })).toEqual({ ok: true });
    expect((await stored(ds, 'items')).map((r) => r.label)).toEqual(['a', 'b', 'c']);
    expect(await removeStep(ds, 'items', 0)).toEqual({ ok: true });
    expect((await stored(ds, 'items')).map((r) => r.name)).toEqual(['a', 'b', 'c']);
  });

  test('aCsvReadTwiceForTextColumnsPairsRowsByPositionNotByTheUserRowid', async () => {
    const ds = await dataset();
    // The ambiguous dates make the import read the file as text too; RowID repeats and is blank once.
    const t = await importCsv(ds, 'dup.csv', enc('RowID,day,name\n1,01/02/2024,a\n1,03/04/2024,b\n,05/06/2024,c\n2,07/08/2024,d\n'));
    expect(t.columns.map((c) => c.type)).toEqual(['int64', 'string', 'string']);
    expect((await stored(ds, 'dup')).map((r) => [r.RowID, r.day, r.name])).toEqual([
      [1, '01/02/2024', 'a'], [1, '03/04/2024', 'b'], [null, '05/06/2024', 'c'], [2, '07/08/2024', 'd'],
    ]);
  });

  test('mergeKeepsTheFirstTablesOrderAndEachMatchInTheSecondTablesOrder', async () => {
    const ds = await dataset();
    await importRows(ds, 'orders', 'orders.xlsx', [{ name: 'rowid', type: 'int64' }, { name: 'cust', type: 'int64' }],
      [[30, 1], [20, 2], [10, 1]], []);
    await importRows(ds, 'notes', 'notes.xlsx', [{ name: 'ROWID', type: 'int64' }, { name: 'cust', type: 'int64' }, { name: 'note', type: 'string' }],
      [[9, 1, 'x'], [8, 1, 'y'], [7, 2, 'z']], []);
    const r = await mergeTables(ds, { left: 'orders', leftKeys: ['cust'], right: 'notes', rightKeys: ['cust'], kind: 'leftOuter', name: 'm' });
    if (!r.ok) throw new Error(r.reason);
    expect((await stored(ds, 'm')).map((x) => [x.rowid, x.note])).toEqual([[30, 'x'], [30, 'y'], [20, 'z'], [10, 'x'], [10, 'y']]);
    const anti = await mergeTables(ds, { left: 'notes', leftKeys: ['cust'], right: 'orders', rightKeys: ['rowid'], kind: 'leftAnti', name: 'a' });
    if (!anti.ok) throw new Error(anti.reason);
    expect((await stored(ds, 'a')).map((x) => x.note)).toEqual(['x', 'y', 'z']);
    const full = await mergeTables(ds, { left: 'orders', leftKeys: ['rowid'], right: 'notes', rightKeys: ['ROWID'], kind: 'fullOuter', name: 'f' });
    if (!full.ok) throw new Error(full.reason);
    expect((await stored(ds, 'f')).map((x) => [x.cust, x.note])).toEqual([[1, null], [2, null], [1, null], [null, 'x'], [null, 'y'], [null, 'z']]);
  });

  test('appendKeepsEachTablesOrder', async () => {
    const ds = await dataset();
    await importRows(ds, 'a', 'a.xlsx', [{ name: 'rowid', type: 'int64' }, { name: 'v', type: 'string' }], [[2, 'a1'], [1, 'a2']], []);
    await importRows(ds, 'b', 'b.xlsx', [{ name: 'v', type: 'string' }, { name: '__odx_r', type: 'int64' }], [['b1', 5], ['b2', 4]], []);
    const r = await appendTables(ds, { tables: ['a', 'b'], name: 'ab' });
    if (!r.ok) throw new Error(r.reason);
    expect((await stored(ds, 'ab')).map((x) => x.v)).toEqual(['a1', 'a2', 'b1', 'b2']);
    expect(r.table.columns.map((c) => c.name)).toEqual(['rowid', 'v', '__odx_r']);
  });

  test('aSavedQueryKeepsTheResultOrder', async () => {
    const ds = await dataset();
    const r = await addQueryTable(ds, 'q', 'SELECT * FROM (VALUES (3, \'a\'), (1, \'b\'), (2, \'c\')) AS v(rowid, x)');
    if (!r.ok) throw new Error(r.reason);
    expect((await stored(ds, 'q')).map((x) => x.x)).toEqual(['a', 'b', 'c']);
  });

  test('theDataGridPagesInStoredOrder', async () => {
    const ds = await dataset();
    await importCsv(ds, 'items.csv', enc('rowid,name\n3,a\n2,b\n1,c\n'));
    expect((await ds.engine.query(pageSql('items', 1, 2))).map((r) => r.name)).toEqual(['b', 'c']);
  });
});
