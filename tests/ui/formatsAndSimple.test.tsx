// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Engine } from '../../src/engine/engine';
import { createDataset } from '../../src/data/dataset';
import { deviceFormats, startWithDeviceFormats } from '../../src/data/formats';
import { datasetProject } from '../../src/data/workspace';
import { VISUAL_TYPES } from '../../src/builder/report';
import { ColumnFormatDialog } from '../../src/ui/builder/FormatsDialog';
import { ReportView } from '../../src/ui/ReportView';
import { SIMPLE_VISUALS } from '../../src/ui/view/simple';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const engine: Engine = {
  exec: () => new Promise(() => {}), query: () => new Promise(() => {}), registerFile: async () => {}, close: async () => {},
};
let now: LoadedProject;
function Host({ start }: { start: LoadedProject }) {
  const [project, setProject] = useState(start);
  now = project;
  return <ReportView project={project} grouping="international" onProjectChange={setProject} onHome={() => {}} />;
}
const show = () => render(<Host start={datasetProject(createDataset(engine), 'shop')} />);
const tabs = () => within(screen.getByRole('tablist', { name: 'Ribbon' })).getAllByRole('tab').map((t) => t.textContent);
const openTab = (name: string) => fireEvent.click(within(screen.getByRole('tablist', { name: 'Ribbon' })).getByRole('tab', { name }));
const panel = () => within(document.querySelector<HTMLElement>('.odx-ribbon__panel')!);
const typeCount = () => within(screen.getByRole('group', { name: 'Visual types' })).getAllByRole('button').length;
const viewNames = () => within(screen.getByRole('navigation', { name: 'Views' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));

test('defaultFormatsAreSetForTheReportAndForNewOnes', () => {
  show();
  openTab('Modeling');
  fireEvent.click(panel().getByRole('button', { name: 'Default formats' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Default formats' }));
  fireEvent.click(dialog.getByRole('radio', { name: /^Indian/ }));
  fireEvent.change(dialog.getByLabelText('Currency'), { target: { value: '₹' } });
  fireEvent.change(dialog.getByLabelText('Dates'), { target: { value: 'dd/mm/yyyy' } });
  expect(dialog.getByText('₹12,34,567.50')).toBeTruthy();
  expect(dialog.getByText('09/04/2025')).toBeTruthy();
  fireEvent.click(dialog.getByRole('checkbox'));
  const model = now.model;
  fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));
  const chosen = { digits: 'indian', currency: '₹', date: 'dd/mm/yyyy' };
  expect(now.report.formats).toEqual(chosen);
  expect(now.model).not.toBe(model);
  expect(now.model.groupTotals).toBe(true);
  expect(deviceFormats()).toEqual(chosen);
  expect(startWithDeviceFormats(createDataset(engine)).report.formats).toEqual(chosen);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(now.report.formats).toBeUndefined();
  expect(now.model.groupTotals).toBeUndefined();
});

test('aColumnIsShownAsCurrency', () => {
  const ds = createDataset(engine);
  let report = ds.report;
  const model = { ...datasetProject(ds, 'shop').model, tables: [{ name: 'sales', columns: [{ name: 'amount', dataType: 'double' }], measures: [] }] } as never;
  render(<ColumnFormatDialog target={{ table: 'sales', column: 'amount' }} report={report} model={model} grouping="lakh" edit={(op) => { report = op(report); }} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('radio', { name: /^Currency, no decimals/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(report.formats?.columns).toEqual([{ table: 'sales', column: 'amount', as: 'currencyWhole' }]);
  expect(report.formats?.currency).toBe('$'); // this device's symbol, settled with the first currency column
});

test('simpleModeLeavesTheCommonToolsAndIsLeftAgain', () => {
  show();
  expect(typeCount()).toBe(VISUAL_TYPES.length);
  const before = now.report;
  openTab('View');
  fireEvent.click(panel().getByRole('checkbox', { name: 'Lock objects' }));
  fireEvent.click(panel().getByRole('button', { name: 'Simple mode' }));
  expect(tabs()).toEqual(['Home', 'Insert', 'Design', 'View', 'Help']);
  expect(viewNames()).toEqual(['Report', 'Data']);
  expect(typeCount()).toBe(SIMPLE_VISUALS.length);
  fireEvent.click(screen.getByRole('button', { name: 'Show all visuals' }));
  expect(typeCount()).toBe(VISUAL_TYPES.length);
  expect(now.report).toBe(before); // nothing in the report changes
  expect(JSON.parse(localStorage.getItem('odx-view')!)).toMatchObject({ simple: true, lock: false }); // no hidden lock
  for (const [tab, names] of [
    ['Home', ['Paste', 'Get data', 'New visual', 'Quick measure', 'Export', 'Show all tools']],
    ['Insert', ['New page', 'Image', 'Slicer']], ['Design', ['Page size']], ['Help', ['Show the guide']],
  ] as const) {
    openTab(tab);
    for (const name of names) expect(panel().getByRole('button', { name })).toBeTruthy();
  }
  openTab('Home');
  fireEvent.click(panel().getByRole('button', { name: 'Show all tools' }));
  expect(tabs()).toEqual(['Home', 'Insert', 'Modeling', 'Design', 'View', 'Optimize', 'Help']);
  expect(viewNames()).toEqual(['Report', 'Data', 'Model', 'SQL']);
});

test('switchingToSimpleModeInAHiddenViewGoesToTheReport', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'SQL' }));
  fireEvent.click(screen.getByRole('button', { name: 'File' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Simple mode' }));
  expect(screen.getByRole('button', { name: 'Report' }).getAttribute('aria-current')).toBe('page');
});
