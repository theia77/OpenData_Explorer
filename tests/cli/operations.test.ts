import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createCliEngine } from '../../cli/engine';
import { openFolder, type Folder } from '../../cli/folder';
import { build, describe as describeFile } from '../../cli/operations';
import { safeMessage } from '../../cli/safe';
import { openOdx } from '../../src/data/odx';
import { makeXlsx } from '../helpers/makeXlsx';

const SALES = 'product,region,revenue,quantity,order date\n'
  + ['Monitor stand,North,100,1,2026-01-01', 'Office chair,South,200,2,2026-01-02', 'Desk lamp,East,50,1,2026-01-03', 'Monitor stand,West,100,1,2026-01-04',
    'Office chair,North,200,2,2026-01-05', 'Desk lamp,South,50,1,2026-01-06', 'Monitor stand,East,100,1,2026-01-07', 'Office chair,West,200,2,2026-01-08'].join('\n') + '\n';

let root: string;
let folder: Folder;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'odx-ops-'));
  folder = openFolder(root);
  await writeFile(join(root, 'sales.csv'), SALES);
  await writeFile(join(root, 'odd.csv'), 'col_a,col_b\nx,1\ny,2\n');
  await writeFile(join(root, 'staff.csv'), 'employee id,department,salary\n1,Ops,100\n1,Ops,100\n2,IT,200\n');
  const row = '<row r="1"><c r="A1" t="inlineStr"><is><t>total</t></is></c></row><row r="2"><c r="A2"><v>3</v></c></row>';
  await writeFile(join(root, 'two.xlsx'), await makeXlsx({ sheets: [{ name: 'Jan', rows: row }, { name: 'Feb', rows: row }] }));
});
afterAll(() => rm(root, { recursive: true, force: true }));

test('describeListsColumnsAndNoValues', async () => {
  const d = await describeFile(folder, { file: 'sales.csv' });
  expect(d.rows).toBe(8);
  expect(d.table).toBe('sales');
  expect(d.templates.find((t) => t.id === 'sales')!.matched).toMatchObject({ product: 'product', revenue: 'revenue' });
  expect(JSON.stringify(d)).not.toContain('Monitor stand');
});

test('buildWritesAReportTheAppOpens', async () => {
  const r = await build(folder, { file: 'sales.csv', template: 'sales', out: 'sales.odx' });
  expect(r.leftOut).toEqual([]);
  const { ds } = await openOdx(await readFile(r.saved), createCliEngine);
  expect(ds.report.pages[0].displayName).toBe('Sales overview');
  expect(ds.tables[0].name).toBe('sales');
  await ds.engine.close();
  await expect(build(folder, { file: 'sales.csv', template: 'sales', out: 'sales.odx' })).rejects.toThrow('already exists');
});

test('unmatchedRequiredColumnIsRefused', async () => {
  await expect(build(folder, { file: 'odd.csv', template: 'sales', out: 'o.odx' })).rejects.toThrow(/Revenue[\s\S]*col_a, col_b/);
  await expect(readFile(join(root, 'o.odx'))).rejects.toThrow();
});

test('chosenColumnsAreChecked', async () => {
  const ask = (columns: Record<string, string>) => build(folder, { file: 'odd.csv', template: 'sales', columns, out: 'c.odx' });
  await expect(ask({ product: 'col_a', revenue: 'col_a' })).rejects.toThrow('Revenue');
  await expect(ask({ product: 'col_a', revenue: 'nope' })).rejects.toThrow('nope');
  await expect(ask({ wrong: 'col_a' })).rejects.toThrow('wrong');
  const made = await ask({ product: 'col_a', revenue: 'col_b' });
  expect(made.leftOut).toContain('Region');
});

test('severalSheetsNeedAChoice', async () => {
  await expect(describeFile(folder, { file: 'two.xlsx' })).rejects.toThrow(/Jan, Feb/);
  expect((await describeFile(folder, { file: 'two.xlsx', sheet: 'Feb' })).rows).toBe(1);
  await expect(describeFile(folder, { file: 'sales.odx' })).rejects.toThrow('.csv or .xlsx');
});

test('customVisualsAndWrongColumn', async () => {
  const card = (values: { column: string; fn?: 'sum' }[]) => build(folder, { file: 'sales.csv', visuals: [{ type: 'card', values }], out: 'card.odx', overwrite: true });
  expect((await card([{ column: 'revenue', fn: 'sum' }])).saved).toMatch(/card\.odx$/);
  await expect(card([{ column: 'nope' }])).rejects.toThrow('nope');
  await expect(card([{ column: 'product', fn: 'sum' }])).rejects.toThrow('sum');
  await expect(card([{ column: 'revenue' }, { column: 'quantity' }])).rejects.toThrow('at most 1');
  await expect(build(folder, { file: 'sales.csv', out: 'x.odx' })).rejects.toThrow('template or');
});

test('aFileWithoutAHeaderRowIsRefused', async () => {
  await writeFile(join(root, 'bare.csv'), 'Asha Rao,91000,Eng,2019-03-01\nBen,72000,Ops,2020-01-01\n');
  const refused = await describeFile(folder, { file: 'bare.csv' }).then(() => '', (e: Error) => e.message);
  expect(refused).toContain('header row');
  expect(refused).not.toMatch(/Asha|91000/);
});

test('databaseErrorsDoNotQuoteTheFile', () => {
  const quoted = new Error('This report could not be opened. Conversion Error: Could not convert string \'Asha\' to DOUBLE\nLINE 1: SELECT');
  expect(safeMessage(quoted)).toBe('This report could not be opened. The database reported a conversion error.');
  expect(safeMessage(new Error('CSV Error on Line: 1\nOriginal Line: Bob Hidden'))).toBe('The database reported a csv error.');
  expect(safeMessage(new Error('There is no column nope.'))).toBe('There is no column nope.');
});

test('repeatedRowsWarn', async () => {
  const r = await build(folder, { file: 'staff.csv', template: 'hr', out: 'hr.odx' });
  expect(r.warnings[0]).toMatch(/more than one row/);
});
