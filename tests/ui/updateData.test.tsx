// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import { makeXlsx } from '../helpers/makeXlsx';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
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
const enc = (s: string) => new TextEncoder().encode(s);
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}
async function shop(): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', enc('name,price\nTea,2\nCake,3\n'));
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  await screen.findByRole('region', { name: 'shop data' });
  fireEvent.click(screen.getByRole('button', { name: 'Update data' }));
  return ds;
}
const file = (name: string, bytes: Uint8Array) => {
  const f = new File([bytes as BlobPart], name);
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.slice().buffer });
  return f;
};
const dialog = () => screen.getByRole('dialog', { name: 'Update data' });
const pick = (f: File) => fireEvent.change(within(dialog()).getByLabelText('Newer file'), { target: { files: [f] } });
const updateButton = () => within(dialog()).getByRole('button', { name: 'Update' }) as HTMLButtonElement;

test('aNewerFileIsShownFirstAndThenTakesThePlaceOfTheRows', async () => {
  const ds = await shop();
  expect(updateButton().disabled).toBe(true);
  pick(file('feb.csv', enc('name,price\nMilk,9\n')));
  await within(dialog()).findByText('2 rows now, 1 row after the update.');
  fireEvent.click(within(dialog()).getByRole('radio', { name: /Keep them and add/ }));
  await within(dialog()).findByText('2 rows now, 3 rows after the update.');
  expect(ds.tables[0].source).toBe('shop.csv');
  fireEvent.click(updateButton());
  await screen.findByText('shop updated from feb.csv: 3 rows.');
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByText('Milk'); // the grid shows the new row
  expect(ds.tables[0].source).toBe('shop.csv + feb.csv');
});

test('aColumnThatIsNotInTheFileIsAskedFor', async () => {
  const ds = await shop();
  pick(file('feb.csv', enc('Item,price\nMilk,9\n')));
  const ask = await within(dialog()).findByRole('combobox', { name: 'name' });
  expect(updateButton().disabled).toBe(true);
  fireEvent.change(ask, { target: { value: 'Item' } });
  await waitFor(() => expect(updateButton().disabled).toBe(false));
  fireEvent.click(updateButton());
  await screen.findByText('Milk');
  expect(ds.tables[0].columns.map((c) => c.name)).toEqual(['name', 'price']);
});

test('aFileThatDoesNotFitSaysWhyAndCancelLeavesNothingBehind', async () => {
  const ds = await shop();
  pick(file('feb.csv', enc('name,price\nMilk,cheap\n')));
  expect((await within(dialog()).findByRole('alert')).textContent).toMatch(/price is Whole number.*such as "cheap"/);
  expect(updateButton().disabled).toBe(true);
  pick(file('notes.txt', enc('x')));
  await within(dialog()).findByText('Choose an .xlsx or .csv file.');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await waitFor(async () => {
    const left = await ds.engine.query("SELECT table_name AS n FROM information_schema.tables WHERE starts_with(table_name, '__')");
    expect(left.map((r) => r.n)).toEqual([ds.tables[0].rawTable]);
  });
});

test('theSheetWithTheTablesColumnsIsChosenAndAnotherCanBe', async () => {
  const cell = (r: string, v: string | number) => (typeof v === 'number' ? `<c r="${r}"><v>${v}</v></c>` : `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`);
  const sheet = (a: string, b: string, v: string, n: number) => `<row r="1">${cell('A1', a)}${cell('B1', b)}</row><row r="2">${cell('A2', v)}${cell('B2', n)}</row>`;
  const ds = await shop();
  pick(file('b.xlsx', await makeXlsx({ sheets: [{ name: 'About', rows: sheet('x', 'y', 'z', 1) }, { name: 'Feb', rows: sheet('name', 'price', 'Milk', 9) }] })));
  const choice = await within(dialog()).findByRole('combobox', { name: 'Sheet' }) as HTMLSelectElement;
  expect(choice.value).toBe('Feb');
  await waitFor(() => expect(updateButton().disabled).toBe(false));
  fireEvent.change(choice, { target: { value: 'About' } });
  await within(dialog()).findByText(/None of the columns of shop are in b.xlsx, sheet About/);
  fireEvent.change(choice, { target: { value: 'Feb' } });
  await waitFor(() => expect(updateButton().disabled).toBe(false));
  fireEvent.click(updateButton());
  await screen.findByText('Milk');
  expect(ds.tables[0].source).toBe('b.xlsx, sheet Feb');
});
