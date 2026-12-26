import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, importCsv } from '../../src/data/dataset';
import { enterData, parsePasted } from '../../src/data/enterData';
import { addQuickMeasure, quickColumns, quickFormula, quickName, quickValues, type QuickKind, type QuickSpec } from '../../src/data/quickMeasures';
import { createWasmEngine } from '../helpers/wasmEngine';

const engines: Engine[] = [];
afterEach(async () => { for (const e of engines.splice(0)) await e.close().catch(() => {}); });
async function dataset() {
  const e = await createWasmEngine();
  engines.push(e);
  return createDataset(e);
}

test('quickMeasuresGiveTheRightNumbers', async () => {
  const ds = await dataset();
  await importCsv(ds, "it's.csv", new TextEncoder().encode('shop,sales,cost\nA,10,4\nA,20,6\nB,30,20\n'));
  const table = ds.tables[0].name;
  const [sales, cost] = quickValues(ds);
  const column = quickColumns(ds, 'average')[0];
  const make = async (kind: QuickKind, extra: Partial<QuickSpec> = {}) => {
    const s = { kind, value: sales, other: cost, column, ...extra };
    const r = await addQuickMeasure(ds, { ...s, name: quickName(s) });
    return r.ok ? Number(r.value) : r.reason;
  };
  expect(await make('average')).toBe(30); // A 30, B 30
  expect(await make('share')).toBe(1);
  expect(await make('filtered', { item: 'B' })).toBe(30);
  expect(await make('difference')).toBe(30);
  expect(await make('percentDifference')).toBe(1);
  expect(await make('ratio')).toBe(2);
  expect(ds.measures.map((m) => m.name)).toContain('Sum of sales for B');
  expect(ds.measures[0].table).toBe(table);
  expect(await make('ratio')).toMatch(/already a measure/);
  const n = quickColumns(ds, 'filtered').find((c) => c.name === 'sales')!;
  expect(quickFormula({ kind: 'filtered', value: sales, column: n, item: 'x' })).toEqual({ reason: 'sales holds numbers: x is not one' });
});

test('typedAndPastedTablesGetTypes', async () => {
  const ds = await dataset();
  const block = parsePasted('Shop\tSales\tOpened\r\n"A ""big"" one"\t10\t2025-01-05\r\n"two\nlines"\t\t2025-02-01\r\n');
  expect(block).toEqual([['Shop', 'Sales', 'Opened'], ['A "big" one', '10', '2025-01-05'], ['two\nlines', '', '2025-02-01']]);
  const r = await enterData(ds, 'Shops', [...block[0], 'Column4'], [...block.slice(1).map((x) => [...x, '']), ['', '', '', '']]);
  expect(r.ok && r.table.columns.map((c) => [c.name, c.type])).toEqual([['Shop', 'string'], ['Sales', 'int64'], ['Opened', 'dateTime']]);
  expect(ds.tables[0].source).toBe('Typed in');
  expect((await ds.engine.query('SELECT "Shop" AS s, "Sales" AS n FROM "Shops"')).map((x) => [x.s, x.n === null ? null : Number(x.n)])).toEqual([['A "big" one', 10], ['two\nlines', null]]);
  const no = async (name: string, h: string[], c: string[][]) => { const x = await enterData(ds, name, h, c); return x.ok ? 'made' : x.reason; };
  expect(await no('shops', ['a'], [['1']])).toMatch(/already a table/);
  expect(await no('x', ['a', 'A'], [['1', '2']])).toMatch(/Two columns/);
  expect(await no('x', ['', 'b'], [['1', '2']])).toMatch(/Column 1 needs a name/);
  expect(await no('x', ['a'], [['']])).toMatch(/at least one row/);
});
