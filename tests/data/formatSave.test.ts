import { expect, test } from 'vitest';
import { formatOf, seriesColorOf, setFormat, setSeriesColor, setTheme, THEME_PRESETS } from '../../src/builder/format';
import { addVisual } from '../../src/builder/report';
import { createDataset, importCsv } from '../../src/data/dataset';
import { openOdx, saveOdx } from '../../src/data/odx';
import { createWasmEngine } from '../helpers/wasmEngine';

test('formattingSurvivesSaveAndReopen', async () => {
  const ds = createDataset(await createWasmEngine());
  await importCsv(ds, 's.csv', new TextEncoder().encode('region,amount\nNorth,1\nSouth,2\n'));
  const made = addVisual(ds.report, ds.report.pages[0].name, 'clusteredColumnChart');
  const key = { table: 's', column: 'region', value: 'North' };
  let report = setTheme(made.report, THEME_PRESETS[4]);
  report = setSeriesColor(report, made.visual, key, '#abcdef');
  ds.report = setFormat(report, made.visual, 'legend', 'position', 'Right');
  const bytes = await saveOdx(ds, { slicers: [], filters: [] });
  await ds.engine.close();

  const opened = await openOdx(bytes, () => createWasmEngine());
  const [visual] = opened.ds.report.pages[0].visuals;
  expect([seriesColorOf(visual.objects, key), formatOf(visual, 'legend', 'position'), opened.ds.report.theme])
    .toEqual(['#abcdef', 'Right', ds.report.theme]);
  await opened.ds.engine.close();
});
