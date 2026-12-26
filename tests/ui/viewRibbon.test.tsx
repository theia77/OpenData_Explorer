// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Engine } from '../../src/engine/engine';
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { ReportView } from '../../src/ui/ReportView';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const engine: Engine = {
  exec: () => new Promise(() => {}), query: () => new Promise(() => {}), registerFile: async () => {}, close: async () => {},
};
const dataset = () => datasetProject(createDataset(engine), 'shop');
function Host({ start }: { start: LoadedProject }) {
  const [project, setProject] = useState(start);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} onHome={() => {}} />;
}

const ribbonTabs = () => within(screen.getByRole('tablist', { name: 'Ribbon' })).getAllByRole('tab').map((t) => t.textContent);
const openTab = (name: string) => fireEvent.click(within(screen.getByRole('tablist', { name: 'Ribbon' })).getByRole('tab', { name }));
const panel = () => within(document.querySelector<HTMLElement>('.odx-ribbon__panel')!);
const fileItems = () => {
  fireEvent.click(screen.getByRole('button', { name: 'File' }));
  return screen.getAllByRole('menuitem').map((i) => i.textContent);
};
const addTextBox = () => {
  openTab('Insert');
  fireEvent.click(panel().getByRole('button', { name: 'Text box' }));
};
const onCanvas = () => document.querySelectorAll('.odx-shell__stage [data-visual]').length;

test('importedDataHasTheViewTabAndAFileMenu', () => {
  render(<Host start={dataset()} />);
  expect(ribbonTabs()).toEqual(['Home', 'Insert', 'Modeling', 'Design', 'View', 'Optimize', 'Help']);
  expect(fileItems()).toEqual(['Show the guide', 'Start page', 'Save', 'Simple mode', 'Export this page as PNG', 'Export report as PDF', 'Export report as a web page (HTML)']);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  openTab('View');
  for (const g of ['Scale to fit', 'Page options', 'Show panes']) expect(panel().getByRole('group', { name: g })).toBeTruthy();
  fireEvent.click(panel().getByRole('checkbox', { name: 'Gridlines' }));
  expect(document.querySelector('.odx-gridlines')).not.toBeNull();
  expect(panel().getByRole('checkbox', { name: 'Snap to grid' })).toBeTruthy();
  expect(panel().getByRole('checkbox', { name: 'Lock objects' })).toBeTruthy();
  expect(screen.getByRole('slider', { name: 'Zoom' })).toBeTruthy();
});

test('viewChoicesDoNotMakeTheReportUnsaved', () => {
  const project = dataset();
  project.saved = { slicers: [], filters: [] };
  render(<Host start={project} />);
  expect(screen.getByText('Saved')).toBeTruthy();
  openTab('View');
  fireEvent.click(panel().getByRole('checkbox', { name: 'Gridlines' }));
  fireEvent.click(panel().getByRole('checkbox', { name: 'Lock objects' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse ribbon' }));
  expect(screen.getByText('Saved')).toBeTruthy();
});

test('selectionPaneHidesAndShowsAVisual', () => {
  render(<Host start={dataset()} />);
  addTextBox();
  expect(onCanvas()).toBe(1);
  openTab('View');
  fireEvent.click(panel().getByRole('button', { name: 'Selection' }));
  const pane = () => within(screen.getByRole('complementary', { name: 'Selection' }));
  fireEvent.click(pane().getByRole('button', { name: /^Hide Text box/ }));
  expect(onCanvas()).toBe(0);
  // It was selected: hiding lets go of it, so no handles or Format options stay behind.
  expect(pane().queryByRole('button', { current: true })).toBeNull();
  fireEvent.click(pane().getByRole('button', { name: /^Show Text box/ }));
  expect(onCanvas()).toBe(1);
  openTab('Home');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(onCanvas()).toBe(0);
});
