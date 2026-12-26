import JSZip from 'jszip';
import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { sqlIdent } from '../../src/engine/engine';
import { addDerivedTable, applyStep, createDataset, importCsv, importRows, removeStep, type Dataset } from '../../src/data/dataset';
import { addMeasure } from '../../src/data/measures';
import { addRelationship } from '../../src/data/relationships';
import { openOdx, saveOdx, savedSignature, type SavedView } from '../../src/data/odx';
import { addField, addFilter, addVisual } from '../../src/builder/report';
import { datasetModel } from '../../src/data/dataset';
import { createWasmEngine } from '../helpers/wasmEngine';

// The DuckDB-WASM build the browser runs, with its sandbox: what passes here is what the app can do.
const engines: Engine[] = [];
const createEngine = async () => {
  const e = await createWasmEngine();
  engines.push(e);
  return e;
};
afterEach(async () => {
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});

const enc = (s: string) => new TextEncoder().encode(s);
const NO_VIEW: SavedView = { slicers: [], filters: [] };
const dataset = async () => createDataset(await createEngine());
const reopen = async (ds: Dataset, view = NO_VIEW) => openOdx(await saveOdx(ds, view), createEngine);

/** Every value of a table as text, so nothing is lost on the way to the assertion. */
async function values(ds: Dataset, table: string) {
  const t = ds.tables.find((x) => x.name === table)!;
  const cols = t.columns.map((c) => `CAST(${sqlIdent(c.name)} AS VARCHAR) AS ${sqlIdent(c.name)}`).join(', ');
  return ds.engine.query(`SELECT ${cols} FROM ${sqlIdent(table)}`);
}

test('awkwardValuesAndNamesComeBackExactly', async () => {
  const ds = await dataset();
  await importRows(
    ds, 'Tricky "table", ü', 'Book.xlsx, sheet 1',
    [
      { name: 'a,"b" ü', type: 'string' }, { name: 'whole', type: 'int64' }, { name: 'real', type: 'double' },
      { name: 'money', type: 'decimal' }, { name: 'when', type: 'dateTime' }, { name: 'flag', type: 'boolean' },
      { name: '__odx_end', type: 'string' },
    ],
    [
      [null, null, null, null, null, null, null],
      ['', 9007199254740991, 0.30000000000000004, 12345678901.1234, '2024-01-02T03:04:05', true, 'x'],
      ['\\N', -1, 1e300, -0.5, '0001-01-01', false, ''],
      ['line one\r\nline "two", three\n', 0, -1.5, 0, '2024-12-31', true, ' padded '],
    ],
    [],
  );
  const { ds: back } = await reopen(ds);
  const name = 'Tricky "table", ü';
  expect(back.tables.map((t) => [t.name, t.source, t.columns])).toEqual(ds.tables.map((t) => [t.name, t.source, t.columns]));
  expect(await values(back, name)).toEqual(await values(ds, name));
});

test('emptyAndOneColumnTablesKeepEveryRow', async () => {
  const ds = await dataset();
  await importRows(ds, 'None', 'a.xlsx', [{ name: 'n', type: 'int64' }], [], []);
  await importRows(ds, 'One', 'b.xlsx', [{ name: 's', type: 'string' }], [[null], [''], [null], ['z'], ['']], []);
  const { ds: back } = await reopen(ds);
  expect(await values(back, 'None')).toEqual([]);
  expect(await values(back, 'One')).toEqual([{ s: null }, { s: '' }, { s: null }, { s: 'z' }, { s: '' }]);
});

test('aLongTableKeepsItsRowOrder', async () => {
  const ds = await dataset();
  const csv = 'i,s\n' + Array.from({ length: 150_000 }, (_, i) => `${150_000 - i},row ${i}`).join('\n') + '\n';
  const t = await importCsv(ds, 'long.csv', enc(csv));
  const { ds: back } = await reopen(ds);
  expect(await values(back, t.name)).toEqual(await values(ds, t.name));
}, 120_000);

test('stepsMeasuresRelationshipsAndTheReportComeBack', async () => {
  const ds = await dataset();
  await importCsv(ds, 'sales.csv', enc('shop,amount,junk\nA,10.5,1\nB,2,2\n'));
  await importCsv(ds, 'shops.csv', enc('shop,city\nA,Pune\nB,Agra\n'));
  expect(await applyStep(ds, 'sales', { kind: 'rename', column: 'amount', to: 'Value' })).toEqual({ ok: true });
  expect(await applyStep(ds, 'sales', { kind: 'remove', column: 'junk' })).toEqual({ ok: true });
  expect((await addMeasure(ds, { table: 'sales', name: 'Total', expression: 'SUM(sales[Value])' })).ok).toBe(true);
  expect((await addRelationship(ds, { table: 'sales', column: 'shop' }, { table: 'shops', column: 'shop' })).ok).toBe(true);
  const added = addVisual(ds.report, 'page1', 'card');
  const model = datasetModel(ds);
  const withField = addField(added.report, added.visual, 'Values', { kind: 'measure', table: 'sales', name: 'Total' }, model);
  ds.report = addFilter(withField, { page: 'page1' }, { kind: 'column', table: 'shops', name: 'city' }, model).report;
  const view: SavedView = { slicers: [['v1', ['A']]], filters: [['f1', { op: 'in', values: ['Pune'] }]] };

  const opened = await reopen(ds, view);
  const back = opened.ds;
  expect(opened.view).toEqual(view);
  expect(back.report).toEqual(JSON.parse(JSON.stringify(ds.report)));
  expect(back.measures).toEqual(ds.measures);
  expect(back.relationships).toEqual(ds.relationships);
  expect(back.tables.map((t) => t.steps)).toEqual(ds.tables.map((t) => t.steps));
  expect(savedSignature(back, opened.view)).toBe(savedSignature(ds, view));
  // The steps stay undoable: the removed column returns with its values.
  expect(await removeStep(back, 'sales', 1)).toEqual({ ok: true });
  expect(await values(back, 'sales')).toEqual([{ shop: 'A', Value: '10.5', junk: '1' }, { shop: 'B', Value: '2.0', junk: '2' }]);
});

test('aMeasureOnARemovedColumnStillCannotMoveToAnotherColumn', async () => {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('a,b\n1,100\n'));
  expect((await addMeasure(ds, { table: 't', name: 'M', expression: 'SUM(t[a])' })).ok).toBe(true);
  expect((await applyStep(ds, 't', { kind: 'remove', column: 'a' })).ok).toBe(true);
  const { ds: back } = await reopen(ds);
  const result = await applyStep(back, 't', { kind: 'rename', column: 'b', to: 'a' });
  expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/would make it use a different column/) });
});

test('theSignatureChangesWithAnyEdit', async () => {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('a\n1\n'));
  const before = savedSignature(ds, NO_VIEW);
  expect(savedSignature(ds, { slicers: [['v1', []]], filters: [] })).toBe(before);
  expect(savedSignature(ds, { slicers: [['v1', [1]]], filters: [] })).not.toBe(before);
  ds.report = addVisual(ds.report, 'page1', 'card').report;
  expect(savedSignature(ds, NO_VIEW)).not.toBe(before);
});

test('slicerChoicesOfNonFiniteNumbersAreNotTurnedIntoBlank', async () => {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('a\n1\n'));
  const view: SavedView = { slicers: [['v1', [Infinity, -Infinity, NaN, null]]], filters: [] };
  expect((await reopen(ds, view)).view).toEqual(view);
});

/** A saved one-table report with its manifest (or files) edited. */
async function tampered(edit: (manifest: any, zip: JSZip) => void) {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('a,b\n1,x\n2,y\n'));
  const zip = await JSZip.loadAsync(await saveOdx(ds, NO_VIEW));
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
  edit(manifest, zip);
  if (zip.file('manifest.json')) zip.file('manifest.json', JSON.stringify(manifest));
  return zip.generateAsync({ type: 'uint8array' });
}
const NOT_A_REPORT = /isn't a saved OpenData Explorer report/;

test('otherFilesAreRefused', async () => {
  const refuse = async (bytes: Uint8Array, message: RegExp) => expect(openOdx(bytes, createEngine)).rejects.toThrow(message);
  await refuse(enc('a,b\n1,2\n'), NOT_A_REPORT);
  const other = new JSZip();
  other.file('readme.txt', 'hello');
  await refuse(await other.generateAsync({ type: 'uint8array' }), NOT_A_REPORT);
  const good = await tampered(() => {});
  await refuse(good.slice(0, good.length - 40), NOT_A_REPORT);
  await refuse(await tampered((m) => { m.version = 10; }), /made by a newer version/);
  await refuse(await tampered((m) => { m.tables[0].raw[0].type = 'int64); DROP TABLE x; --'; }), NOT_A_REPORT);
  await refuse(await tampered((m) => { delete m.report; }), NOT_A_REPORT);
});

test('aFileWhoseDataDoesNotMatchIsRefusedAndTheEngineClosed', async () => {
  let closed = 0;
  const counting = async () => {
    const e = await createEngine();
    return { ...e, close: async () => { closed++; await e.close(); } };
  };
  const short = await tampered((_m, zip) => { zip.file('data/0.csv', '1,x,1\n'); });
  await expect(openOdx(short, counting)).rejects.toThrow(/has 1 rows, not the 2 that were saved/);
  const bad = await tampered((_m, zip) => { zip.file('data/0.csv', 'oops,x,1\n2,y,1\n'); });
  await expect(openOdx(bad, counting)).rejects.toThrow(/couldn't be opened/);
  expect(closed).toBe(2);
});

test('aSaveThatWouldNotReadBackTheSameIsRefused', async () => {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('a\n1\n'));
  const real = ds.engine;
  ds.engine = {
    ...real,
    exportFile: async (name, copy) => {
      const bytes = await real.exportFile!(name, copy);
      return enc(new TextDecoder().decode(bytes).replace('1,1', '7,1'));
    },
  };
  await expect(saveOdx(ds, NO_VIEW)).rejects.toThrow(/Nothing was saved/);
});

test('tablesMadeByAQueryAndLoneLineBreaksSaveAndReopen', async () => {
  const ds = await dataset();
  await importCsv(ds, 't.csv', enc('g,v,d\na,1.5,2024-03-01\na,2,2024-03-02\nb,,\n'));
  const made = await addDerivedTable(ds, 'totals', 'SQL query',
    'SELECT g, SUM(v) AS s, AVG(v) AS a, COUNT(*) AS n, MAX(d) AS last, SUM(CAST(v AS DECIMAL(10,2))) AS money, '
    + "CAST('12:30:00' AS TIME) AS at FROM t GROUP BY g ORDER BY g");
  expect(made.ok).toBe(true);
  await importRows(ds, 'breaks', 'b.xlsx', [{ name: 'two\nlines', type: 'string' }, { name: 'x\ry', type: 'string' }],
    [['a\rb', '\r'], ['\n', 'tab\there'], ['"', ',']], []);
  const { ds: back } = await reopen(ds);
  for (const name of ['t', 'totals', 'breaks']) expect(await values(back, name)).toEqual(await values(ds, name));
});

// An app from before ranges would leave the range out and show every row: it has to refuse the file.
test('aSlicersRangeComesBackAndMarksTheFileAsNewer', async () => {
  const ds = await dataset();
  await importCsv(ds, 'a.csv', enc('n\n1\n2\n'));
  const versionOf = (view: SavedView) => (JSON.parse(savedSignature(ds, view)) as { version: number }).version;
  const view: SavedView = { slicers: [], filters: [['slicer:v1', { op: 'cmp', cmp: '>=', value: 2 }]] };
  expect((await reopen(ds, view)).view).toEqual(view);
  expect(versionOf(view)).toBe(3);
  expect(versionOf({ slicers: [], filters: [['slicer:v1', null], ['f1', { op: 'in', values: [1] }]] })).toBe(1);
});
