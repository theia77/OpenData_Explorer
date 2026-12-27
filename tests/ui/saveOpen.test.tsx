// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Engine } from '../../src/engine/engine';
import { addVisual } from '../../src/builder/report';
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const odx = vi.hoisted(() => ({
  saveOdx: vi.fn(async () => new Uint8Array([1, 2, 3])),
  openOdx: vi.fn(),
}));
vi.mock('../../src/data/odx', async (orig) => ({ ...(await orig<typeof import('../../src/data/odx')>()), ...odx }));
const target = vi.hoisted(() => ({ write: vi.fn(async () => {}), pick: vi.fn() }));
vi.mock('../../src/app/saveFile', () => ({ pickSaveTarget: target.pick }));

import { ReportView } from '../../src/ui/ReportView';
import { OpenScreen } from '../../src/ui/OpenScreen';

const engine: Engine = {
  exec: () => new Promise(() => {}),
  query: () => new Promise(() => {}),
  registerFile: async () => {},
  close: async () => {},
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const asksOnUnload = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const badge = () => document.querySelector('.odx-appheader__badge')!.textContent;
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });

test('savingClearsTheNotSavedStateUntilTheNextChange', async () => {
  target.pick.mockResolvedValue({ write: target.write });
  const ds = createDataset(engine);
  const onHome = vi.fn();
  const view = render(<ReportView project={datasetProject(ds, 'sales')} grouping="indian" onHome={onHome} />);
  expect(badge()).toBe('Not saved');
  await save();
  expect(target.pick).toHaveBeenCalledWith('sales.odx');
  expect(target.write).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
  expect(badge()).toBe('Saved');
  expect(asksOnUnload()).toBe(false);

  ds.report = addVisual(ds.report, 'page1', 'textbox').report;
  view.rerender(<ReportView project={datasetProject(ds, 'sales')} grouping="indian" onHome={onHome} />);
  expect(badge()).toBe('Not saved');
  expect(asksOnUnload()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Home' }));
  const dialog = await screen.findByRole('dialog', { name: 'Leave this project?' });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' })); });
  expect(onHome).not.toHaveBeenCalled();
});

test('leavingASavedReportDoesNotAsk', async () => {
  const onHome = vi.fn();
  const project = { ...datasetProject(createDataset(engine), 'sales'), saved: { slicers: [], filters: [] } };
  render(<ReportView project={project} grouping="indian" onHome={onHome} />);
  expect(badge()).toBe('Saved');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Home' })); });
  expect(onHome).toHaveBeenCalledTimes(1);
});

test('ctrlSSaves', async () => {
  target.pick.mockResolvedValue({ write: target.write });
  render(<ReportView project={datasetProject(createDataset(engine), 'sales')} grouping="indian" />);
  const e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => { document.body.dispatchEvent(e); });
  expect(e.defaultPrevented).toBe(true);
  await waitFor(() => expect(target.write).toHaveBeenCalledTimes(1));
});

test('aCancelledOrFailedSaveStaysNotSaved', async () => {
  render(<ReportView project={datasetProject(createDataset(engine), 'sales')} grouping="indian" />);
  target.pick.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
  await save();
  expect(screen.queryByText('Could not save')).toBeNull();
  expect(badge()).toBe('Not saved');
  target.pick.mockResolvedValueOnce({ write: target.write });
  odx.saveOdx.mockRejectedValueOnce(new Error('Table t could not be written exactly. Nothing was saved.'));
  await save();
  expect(screen.getByText(/could not be written exactly/)).toBeTruthy();
  expect(badge()).toBe('Not saved');
  expect(target.write).not.toHaveBeenCalled();
});

/** jsdom's File has no arrayBuffer(); browsers do. */
const fileNamed = (name: string) => Object.assign(new File(['x'], name), { arrayBuffer: async () => new ArrayBuffer(1) });

const choose = async (files: File[]) => {
  const input = document.querySelector('input[type="file"][accept^=".odx"]') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files } }); });
};

test('theStartPageOpensASavedReport', async () => {
  const ds = createDataset(engine);
  const saved = { slicers: [], filters: [] };
  odx.openOdx.mockResolvedValue({ ds, view: saved });
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />);
  expect(screen.getByRole('button', { name: /Open a saved report/ })).toBeTruthy();
  await choose([fileNamed('My sales.odx.zip')]); // as iPhones have saved it
  await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
  expect(onLoaded.mock.calls[0][0]).toMatchObject({ project: { name: 'My sales' }, dataset: ds, saved });
});

test('aDroppedReportOpensAndABadOneSaysWhy', async () => {
  odx.openOdx.mockRejectedValue(new Error("This file isn't a saved OpenData Explorer report, or it is damaged."));
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />);
  const drop = async (files: File[]) => {
    await act(async () => {
      fireEvent.drop(document.querySelector('.odx-landing')!, { dataTransfer: { types: ['Files'], files } });
    });
  };
  await drop([fileNamed('a.odx')]);
  expect(await screen.findByText(/isn't a saved OpenData Explorer report/)).toBeTruthy();
  expect(odx.openOdx).toHaveBeenCalledTimes(1);
  await drop([fileNamed('a.odx'), fileNamed('b.csv')]);
  expect(await screen.findByText(/Open a saved report on its own/)).toBeTruthy();
  expect(odx.openOdx).toHaveBeenCalledTimes(1);
  expect(onLoaded).not.toHaveBeenCalled();
});
