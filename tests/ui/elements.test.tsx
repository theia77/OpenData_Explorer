// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { addElement } from '../../src/builder/elements';
import { addPage } from '../../src/builder/report';
import { Canvas } from '../../src/ui/Canvas';
import { emptyInteractionState } from '../../src/ui/interaction';
import { ElementActionContext } from '../../src/ui/visuals/Element';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
const DOT = 'data:image/png;base64,iVBORw0KGgo=';
vi.mock('../../src/ui/builder/readPicture', async (orig) => ({
  ...(await orig<typeof import('../../src/ui/builder/readPicture')>()),
  readPicture: async (f: File) => { if (!f.name.endsWith('.png')) throw new Error(`${f.name} is not a picture.`); return { url: DOT, width: 960, height: 480 }; },
}));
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
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}
async function dataset(): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\nMilk,3\n'));
  return ds;
}
const openInsert = () => fireEvent.click(screen.getByRole('tab', { name: 'Insert' }));
const press = (name: string) => fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Insert' })).getByRole('button', { name }));
const item = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }));
const elements = () => Array.from(document.querySelectorAll<HTMLElement>('.odx-shell__stage .odx-element'));
const pageShown = () => screen.getByText(/^Page \d of \d$/).textContent;

test('aButtonGoesToAPageAndBack', async () => {
  const ds = await dataset();
  ds.report = addPage(ds.report).report;
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  openInsert();
  press('Buttons');
  item('Page 2');
  expect(ds.report.pages[0].visuals.map((v) => v.type)).toEqual(['actionButton']);
  fireEvent.click(elements()[0]); // editing: a click only selects
  expect(pageShown()).toBe('Page 1 of 2');
  fireEvent.click(elements()[0], { ctrlKey: true });
  expect(pageShown()).toBe('Page 2 of 2');
  press('Buttons');
  item('Back');
  fireEvent.click(elements()[0], { ctrlKey: true });
  expect(pageShown()).toBe('Page 1 of 2');
  // One undo takes the button away whole.
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(ds.report.pages[1].visuals).toHaveLength(0);
});

test('aWebButtonOpensOnlyWhatWasWritten', async () => {
  const opened = vi.fn();
  vi.stubGlobal('open', opened);
  render(<Harness initial={datasetProject(await dataset(), 'shop')} />);
  openInsert();
  press('Buttons');
  item('Web address');
  fireEvent.click(elements()[0], { ctrlKey: true });
  expect(opened).not.toHaveBeenCalled();
  expect(screen.getByText('No web address is written for this yet.')).toBeTruthy();
  fireEvent.click(elements()[0]);
  fireEvent.click(screen.getByRole('tab', { name: 'Format' }));
  const box = screen.getByLabelText('Web address');
  fireEvent.change(box, { target: { value: 'example.com' } });
  fireEvent.blur(box);
  fireEvent.click(elements()[0], { ctrlKey: true });
  expect(opened).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
});

test('shapesAndPicturesAreAddedAndFormatted', async () => {
  const ds = await dataset();
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  openInsert();
  press('Shapes');
  item('Arrow');
  fireEvent.click(screen.getByRole('tab', { name: 'Format' }));
  fireEvent.change(screen.getByLabelText('Direction'), { target: { value: '90' } });
  expect(elements()[0].querySelector('path')!.getAttribute('transform')).toContain('rotate(90)');
  const input = document.querySelector('input[aria-label="Picture file"]')!;
  fireEvent.change(input, { target: { files: [new File(['x'], 'logo.png')] } });
  await waitFor(() => expect(elements()).toHaveLength(2));
  expect(ds.report.pages[0].visuals[1]).toMatchObject({ type: 'image', width: 480, height: 240 });
  expect(elements()[1].querySelector('img')!.getAttribute('src')).toBe(DOT);
  fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt')] } });
  await screen.findByText('notes.txt is not a picture.');
  // A chart type picked with a picture selected is a new visual.
  fireEvent.click(within(screen.getByRole('complementary', { name: 'Visualizations' })).getByRole('button', { name: 'Card' }));
  expect(ds.report.pages[0].visuals.map((v) => v.type)).toEqual(['shape', 'image', 'card']);
});

test('inAReportThatIsOnlyReadAClickActs', async () => {
  const ds = await dataset();
  ds.report = addElement(ds.report, 'page1', { type: 'actionButton', settings: [['general.text', 'Start over']], action: { type: 'clearSlicers' } }).report;
  const project = datasetProject(ds, 'shop');
  const run = vi.fn();
  render(
    <ElementActionContext.Provider value={{ run, editing: false }}>
      <Canvas project={project} page={project.report.pages[0]} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />
    </ElementActionContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
  expect(run).toHaveBeenCalledWith({ type: 'clearSlicers' });
});
