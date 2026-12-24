// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** Runs `then` after every React redraw, before that redraw's effects. React looks for this hook as it is loaded. */
const drawn = vi.hoisted(() => {
  const d: { then?: () => void } = {};
  (globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot: () => d.then?.(),
  };
  return d;
});
import { promises as fs } from 'node:fs';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { findPbipProjects } from '../../src/project/pbip';
import { loadProject, type LoadedProject } from '../../src/app/loadProject';
import * as dataset from '../../src/data/dataset';
import { createDataset, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { RenameDialog } from '../../src/ui/data/ColumnMenu';
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
const enc = (s: string) => new TextEncoder().encode(s);

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as { matchMedia?: unknown }).matchMedia;
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}

async function shop() {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', enc('id,name,price\n1,Tea,2.5\n2,Café,3\n'));
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  await screen.findByRole('region', { name: 'shop data' });
  return ds;
}

const headerNames = () => Array.from(document.querySelectorAll('.odx-grid__headcell .odx-grid__name')).map((n) => n.textContent);
const optionsButton = (col: string) => screen.getByRole('button', { name: `Column options for ${col}` });
function pick(col: string, item: string) {
  fireEvent.click(optionsButton(col));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}
const dialog = () => screen.getByRole('dialog');

test('renameColumn', async () => {
  await shop();
  pick('name', 'Rename');
  const d = within(dialog());
  expect(screen.getByRole('dialog', { name: 'Rename column' })).toBeTruthy();
  const input = d.getByLabelText('New name') as HTMLInputElement;
  expect(input.value).toBe('name');
  fireEvent.change(input, { target: { value: 'Product' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(headerNames()).toEqual(['id', 'Product', 'price']));
  expect(screen.queryByRole('dialog')).toBeNull();
  const pane = within(screen.getByRole('complementary', { name: 'Applied steps' }));
  expect(pane.getByText('Source: shop.csv')).toBeTruthy();
  expect(pane.getByText('Renamed name to Product')).toBeTruthy();
});

test('renameDuplicateShowsReason', async () => {
  await shop();
  pick('name', 'Rename');
  fireEvent.change(within(dialog()).getByLabelText('New name'), { target: { value: 'ID' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Rename' }));
  await within(dialog()).findByText('A column named ID already exists');
  expect(screen.getByRole('dialog', { name: 'Rename column' })).toBeTruthy();
  expect(headerNames()).toEqual(['id', 'name', 'price']);
});

test('changeTypeRefused', async () => {
  await shop();
  pick('name', 'Change type');
  expect(screen.getByRole('dialog', { name: 'Change type of name' })).toBeTruthy();
  const radios = within(dialog()).getAllByRole('radio');
  expect(radios.map((r) => (r.closest('label') as HTMLElement).textContent)).toEqual(
    ['Whole number', 'Decimal number', 'Fixed decimal number', 'Text', 'True/False', 'Date/time'],
  );
  expect((within(dialog()).getByRole('radio', { name: 'Text' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Whole number' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Change' }));
  await within(dialog()).findByText("2 value(s) in column name can't be converted to Whole number. The type was not changed.");
  const head = document.querySelectorAll('.odx-grid__headcell')[1];
  expect(head.querySelector('.odx-grid__type')?.textContent).toBe('Text');
});

test('changeTypeApplies', async () => {
  await shop();
  pick('id', 'Change type');
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Text' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Change' }));
  await waitFor(() => expect(document.querySelectorAll('.odx-grid__headcell')[0].querySelector('.odx-grid__type')?.textContent).toBe('Text'));
  expect(screen.getByText('Changed type of id to Text')).toBeTruthy();
});

test('removeAndUndo', async () => {
  await shop();
  pick('price', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Delete step Removed price' }));
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name', 'price']));
  expect(screen.queryByText('Removed price')).toBeNull();
  // the grid reloads the rebuilt table
  await waitFor(() => expect(screen.getByText('shop: 2 rows, 3 columns')).toBeTruthy());
});

test('deleteStepFocus', async () => {
  await shop();
  pick('price', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  pick('name', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id']));
  fireEvent.click(screen.getByRole('button', { name: 'Delete step Removed name' }));
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  fireEvent.click(screen.getByRole('button', { name: 'Delete step Removed price' }));
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name', 'price']));
  // focus moves in the effect after the redraw, which a slow machine has not run yet
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Applied steps' })));
});

test('deletingTheNextStepTheInstantTheLastOneIsDoneKeepsFocus', async () => {
  await shop();
  pick('price', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  pick('name', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id']));
  // The click comes between a redraw and that redraw's effects, as it can on a slow machine: the first redraw shows the
  // column again, the second that the work is done.
  let redraws = 0;
  drawn.then = () => {
    if (headerNames().length === 2 && ++redraws === 2) screen.getByRole('button', { name: 'Delete step Removed price' }).click();
  };
  screen.getByRole('button', { name: 'Delete step Removed name' }).click();
  try {
    await waitFor(() => expect(headerNames()).toEqual(['id', 'name', 'price']));
  } finally {
    drawn.then = undefined;
  }
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Applied steps' })));
});

test('failedDeleteShowsReason', async () => {
  await shop();
  pick('name', 'Rename');
  fireEvent.change(within(dialog()).getByLabelText('New name'), { target: { value: 'Product' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Rename' }));
  await waitFor(() => expect(headerNames()).toContain('Product'));
  pick('Product', 'Change type');
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Whole number' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Change' }));
  await within(dialog()).findByText(/can't be converted/);
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  // remove id, then try to delete nothing breaking: deleting the rename keeps the rest valid
  pick('price', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'Product']));
  pick('Product', 'Change type');
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Text' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Change' }));
  await waitFor(() => expect(screen.getByText('Changed type of Product to Text')).toBeTruthy());
  // deleting the rename breaks the later type change, which refers to Product
  fireEvent.click(screen.getByRole('button', { name: 'Delete step Renamed name to Product' }));
  const pane = within(screen.getByRole('complementary', { name: 'Applied steps' }));
  await pane.findByText(/Column Product no longer exists/);
  expect(headerNames()).toEqual(['id', 'Product']);
});

test('focusReturns', async () => {
  await shop();
  pick('name', 'Rename');
  fireEvent.change(within(dialog()).getByLabelText('New name'), { target: { value: 'Product' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Rename' }));
  await waitFor(() => expect(headerNames()).toContain('Product'));
  expect(document.activeElement).toBe(optionsButton('Product'));
  pick('id', 'Change type');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(optionsButton('id'));
});

test('addDataAddsTable', async () => {
  await shop();
  const file = new File(['a,b\n1,x\n'], 'other.csv');
  Object.defineProperty(file, 'arrayBuffer', { value: async () => enc('a,b\n1,x\n').buffer });
  expect(screen.getByRole('button', { name: 'Add data' })).toBeTruthy();
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  const other = await screen.findByRole('button', { name: 'other' }, { timeout: 5000 }); // an import; slow when the whole suite runs
  expect(document.querySelectorAll('.odx-tables__item')).toHaveLength(2);
  expect(other.getAttribute('aria-current')).toBe('true');
  await screen.findByRole('region', { name: 'other data' });
  expect(screen.getByText('Source: other.csv')).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'other' })));
});

test('addDataFromTheReportViewOpensTheNewTable', async () => {
  await shop();
  fireEvent.click(screen.getByRole('button', { name: 'Report' }));
  expect(screen.queryByRole('navigation', { name: 'Tables' })).toBeNull();
  const file = new File(['a,b\n1,x\n'], 'other.csv');
  Object.defineProperty(file, 'arrayBuffer', { value: async () => enc('a,b\n1,x\n').buffer });
  fireEvent.change(document.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [file] } });
  const other = await screen.findByRole('button', { name: 'other' }, { timeout: 5000 }); // an import; slow when the whole suite runs
  expect(other.getAttribute('aria-current')).toBe('true');
  await screen.findByRole('region', { name: 'other data' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'other' })));
});

test('pbipHasNoShaping', async () => {
  const base = await fixtureFiles('tests/fixtures/parcel');
  const [pbip] = await findPbipProjects(base);
  const engine = await createNodeEngine();
  engines.push(engine);
  const bytes = new Uint8Array(await fs.readFile('tests/fixtures/parcel_sample.csv'));
  const project = await loadProject(base, pbip, engine, async () => bytes, () => {});
  render(<ReportView project={project} grouping="indian" />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  const region = await screen.findByRole('region', { name: `${project.model.tables[0].name} data` });
  await waitFor(() => expect(region.querySelectorAll('.odx-grid__row .odx-grid__cell:nth-child(2)')[0]?.textContent).toBeTruthy());
  expect(screen.queryByRole('button', { name: /Column options/ })).toBeNull();
  expect(screen.queryByText('Applied steps')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add data' })).toBeNull();
});

test('secondActionWhileOneRunsIsIgnored', async () => {
  await shop();
  pick('price', 'Remove');
  pick('name', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  await new Promise((r) => setTimeout(r, 300));
  expect(headerNames()).toEqual(['id', 'name']);
  expect(document.querySelectorAll('.odx-steps__item')).toHaveLength(1);
});

test('dialogShowsAThrownError', async () => {
  const onSubmit = vi.fn().mockRejectedValue(new Error('The engine stopped'));
  render(<RenameDialog column="a" onSubmit={onSubmit} onClose={() => {}} />);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }));
  await within(dialog()).findByText('The engine stopped');
  expect((within(dialog()).getByRole('button', { name: 'Rename' }) as HTMLButtonElement).disabled).toBe(false);
});

test('thrownStepShowsItsMessageAndKeepsFocus', async () => {
  await shop();
  pick('price', 'Remove');
  await waitFor(() => expect(headerNames()).toEqual(['id', 'name']));
  vi.spyOn(dataset, 'removeStep').mockRejectedValue(new Error('The engine stopped'));
  const del = screen.getByRole('button', { name: 'Delete step Removed price' });
  del.focus();
  fireEvent.click(del);
  const pane = within(screen.getByRole('complementary', { name: 'Applied steps' }));
  await pane.findByText('The engine stopped');
  expect(headerNames()).toEqual(['id', 'name']);
  expect(document.activeElement).toBe(del);
});

test('textLoadedColumnsAreExplained', async () => {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'ids.csv', enc('id\n12345678901234567890\n2\n'));
  render(<Harness initial={datasetProject(ds, 'ids')} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  expect(await screen.findByText('id loaded as Text: some values have more digits than a number column can hold.')).toBeTruthy();
});
