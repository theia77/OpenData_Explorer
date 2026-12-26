import JSZip from 'jszip';
import { expect, test } from 'vitest';
import { addElement } from '../../src/builder/elements';
import { createDataset, importCsv } from '../../src/data/dataset';
import { openOdx, saveOdx } from '../../src/data/odx';
import { createWasmEngine } from '../helpers/wasmEngine';

const versionOf = async (bytes: Uint8Array) => JSON.parse(await (await JSZip.loadAsync(bytes)).file('manifest.json')!.async('string')).version;

test('elementsAreSavedAndOlderAppsAreTold', async () => {
  const engine = await createWasmEngine();
  const ds = createDataset(engine);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\n'));
  const view = { slicers: [], filters: [] };
  expect(await versionOf(await saveOdx(ds, view))).toBe(1);
  ds.report = addElement(ds.report, 'page1', { type: 'image', picture: 'data:image/png;base64,iVBORw0KGgo=' }).report;
  ds.report = addElement(ds.report, 'page1', { type: 'actionButton', settings: [['general.text', 'Back']], action: { type: 'back' } }).report;
  const bytes = await saveOdx(ds, view);
  expect(await versionOf(bytes)).toBe(6);
  const back = await openOdx(bytes, createWasmEngine);
  expect(back.ds.report.pages[0].visuals).toEqual(ds.report.pages[0].visuals);
  await back.ds.engine.close();
  await engine.close();
});
