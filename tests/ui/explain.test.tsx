// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addField, addVisual } from '../../src/builder/report';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { addMeasure } from '../../src/data/measures';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}
/** A card of the measure Price on a page filtered to North and South. */
async function shop() {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('region,amount,qty\nNorth,10,1\nSouth,2,4\nNorth,2,2\nEast,900,3\n'));
  await addMeasure(ds, { table: 'shop', name: 'Total', expression: 'SUM(shop[amount])', formatString: '#,0.00' });
  await addMeasure(ds, { table: 'shop', name: 'Price', expression: 'DIVIDE([Total], SUM(shop[qty]))' });
  const page = ds.report!.pages[0].name;
  const added = addVisual(ds.report!, page, 'card');
  const report = addField(added.report, added.visual, 'Values', { kind: 'measure', table: 'shop', name: 'Price' }, datasetModel(ds));
  ds.report = { ...report, pages: report.pages.map((p) => ({ ...p, filters: [{ name: 'f1', field: { kind: 'column' as const, table: 'shop', name: 'region' }, condition: { op: 'in' as const, values: ['North', 'South'] } }] })) };
  render(<Harness initial={datasetProject(ds, 'shop')} />);
}
const dialog = () => screen.getByRole('dialog', { name: 'How Price is worked out' });
/** Each part's words and value, as shown. */
const parts = () => [...dialog().querySelectorAll('.odx-explain__row')].map((r) => [r.querySelector('.odx-explain__what > span')!.textContent, r.querySelector('.odx-explain__value')!.textContent]);

test('aVisualsMeasureIsExplainedWithTheNumbersOfItsPage', async () => {
  await shop();
  const more = await screen.findAllByRole('button', { name: /More options/ });
  for (const b of more) {
    fireEvent.click(b);
    if (screen.queryByRole('menuitem', { name: 'Explain Price' })) break;
    fireEvent.click(b);
  }
  fireEvent.click(screen.getByRole('menuitem', { name: 'Explain Price' }));
  expect(dialog().textContent).toContain('Total divided by the sum of qty, or blank when that is zero or blank.');
  await waitFor(() => expect(parts()).toEqual([
    ['Price', '2'],
    ['Total: the sum of amount', '14.00'], ['How many values were added', '3'],
    ['The sum of qty', '7'], ['How many values were added', '3'],
  ]));

  // Without the page's filter East counts too.
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: /With the filters and slicers of/ }));
  await waitFor(() => expect(parts().map((p) => p[1])).toEqual(['91.4', '914.00', '4', '10', '4']));

  // One item of a column.
  fireEvent.change(within(dialog()).getByLabelText('Show the numbers for'), { target: { value: JSON.stringify(['shop', 'region']) } });
  await waitFor(() => expect(parts().map((p) => p[1])).toEqual(['300', '900.00', '1', '3', '1']));
  fireEvent.change(within(dialog()).getByLabelText('region'), { target: { value: '2' } });
  await waitFor(() => expect(parts().map((p) => p[1])).toEqual(['0.5', '2.00', '1', '4', '1']));
});

test('theDataPaneExplainsAMeasureAndLeadsToEditingIt', async () => {
  await shop();
  fireEvent.click((await screen.findAllByRole('button', { name: /More options for Price/ })).find((b) => b.classList.contains('odx-field__more'))!);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Explain measure' }));
  await waitFor(() => expect(parts()[0][1]).toBe('2'));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Edit measure' }));
  expect(screen.queryByRole('dialog', { name: 'How Price is worked out' })).toBeNull();
  expect((within(screen.getByRole('dialog', { name: 'Edit measure' })).getByLabelText('Name') as HTMLInputElement).value).toBe('Price');
});
