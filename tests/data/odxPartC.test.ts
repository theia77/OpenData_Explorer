import JSZip from 'jszip';
import { expect, test } from 'vitest';
import { addBookmark } from '../../src/builder/bookmarks';
import { addVisual } from '../../src/builder/report';
import { arrangeMobile } from '../../src/builder/mobile';
import { applyStep, createDataset, importCsv } from '../../src/data/dataset';
import { addFormulaTable, markDateTable } from '../../src/data/newTable';
import { openOdx, saveOdx } from '../../src/data/odx';
import { emptyInteractionState } from '../../src/ui/interaction';
import { createWasmEngine } from '../helpers/wasmEngine';

test('aReportWithANewerVisualNeedsAnAppThatKnowsIt', async () => {
  const engine = await createWasmEngine();
  const ds = createDataset(engine);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name\nTea\n'));
  ds.report = addVisual(ds.report, 'page1', 'textSlicer').report;
  const bytes = await saveOdx(ds, { slicers: [], filters: [['slicer:v1', { op: 'contains', value: 'te' }]] });
  expect(JSON.parse(await (await JSZip.loadAsync(bytes)).file('manifest.json')!.async('string')).version).toBe(8);
  const back = await openOdx(bytes, createWasmEngine);
  expect(back.view.filters).toEqual([['slicer:v1', { op: 'contains', value: 'te' }]]);
  await back.ds.engine.close();
  await engine.close();
});

test('formulasBookmarksMarksAndPhoneLayoutsComeBack', async () => {
  const engine = await createWasmEngine();
  const ds = createDataset(engine);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\nMilk,3\n'));
  await applyStep(ds, 'shop', { kind: 'formula', table: 'shop', to: 'twice', formula: '[price] * 2' });
  await addFormulaTable(ds, 'Days', 'CALENDAR(DATE(2025, 1, 1), DATE(2025, 1, 31))');
  expect(await markDateTable(ds, { table: 'Days', column: 'Date' })).toEqual({ ok: true });
  ds.report = arrangeMobile(addVisual(ds.report, 'page1', 'card').report, 'page1');
  ds.report = addBookmark(ds.report, 'page1', emptyInteractionState(ds.report)).report;
  const bytes = await saveOdx(ds, { slicers: [], filters: [] });
  expect(JSON.parse(await (await JSZip.loadAsync(bytes)).file('manifest.json')!.async('string')).version).toBe(7);
  const { ds: back } = await openOdx(bytes, createWasmEngine);
  expect(back.report).toEqual(ds.report);
  expect(back.dateMarks).toEqual([{ table: 'Days', column: 'Date' }]);
  expect((await back.engine.query('SELECT "twice" AS v FROM "shop"')).map((r) => Number(r.v))).toEqual([4, 6]);
  await back.engine.close();
  await engine.close();
});
