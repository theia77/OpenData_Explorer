// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import { snapshotPages } from '../../src/project/pbipSave';
import type { LoadedProject } from '../../src/app/loadProject';
import type { DirHandle } from '../../src/app/pbipWrite';
import type { Engine } from '../../src/engine/engine';
import { ReportView } from '../../src/ui/ReportView';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), on: vi.fn(), off: vi.fn(), resize: vi.fn(), dispose: vi.fn(), getZr: () => ({ on: vi.fn() }) })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('deletingAVisualInAProjectAndSavingWritesTheFolder', async () => {
  const files = await fixtureFiles('tests/fixtures/parcel');
  const [pbip] = await findPbipProjects(files);
  const report = await loadReport(files, pbip.reportDir);
  const original = await snapshotPages(files, pbip.reportDir);
  // A folder that holds what the fixture holds.
  const disk = new Map(original);
  const removed: string[] = [];
  const dir = (prefix: string): DirHandle => ({
    getDirectoryHandle: async (name) => dir(`${prefix}${name}/`),
    getFileHandle: async (name, o) => {
      const path = `${prefix}${name}`;
      if (!disk.has(path) && !o?.create) throw new DOMException('missing', 'NotFoundError');
      return {
        getFile: async () => ({ arrayBuffer: async () => new TextEncoder().encode(disk.get(path) ?? '').buffer }) as Blob,
        createWritable: async () => ({ write: async (s: string) => { disk.set(path, s); }, close: async () => {} }),
      };
    },
    removeEntry: async (name) => { if (disk.delete(`${prefix}${name}`)) removed.push(`${prefix}${name}`); },
  });
  const engine: Engine = { exec: async () => {}, query: async () => [], registerFile: async () => {}, close: async () => {} };
  const project: LoadedProject = {
    project: pbip, model: await loadModel(files, pbip.modelDir), report, engine, issues: [], layoutOnly: true, layoutOnlyReason: 'no data',
    folder: { report, opened: report, original, disk: new Map(original), reportDir: pbip.reportDir, handle: dir('') },
  };
  let current = project;
  const view = render(<ReportView project={project} grouping="indian" onProjectChange={(p) => { current = p; view.rerender(<ReportView project={p} grouping="indian" onProjectChange={() => {}} />); }} />);

  const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save().disabled).toBe(true);
  const visual = document.querySelector<HTMLElement>('.odx-shell__stage [data-visual]')!;
  const name = visual.dataset.visual!;
  visual.focus();
  fireEvent.keyDown(visual, { key: 'Delete' });
  await waitFor(() => expect(save().disabled).toBe(false));
  expect(current.report.pages[0].visuals.some((v) => v.name === name)).toBe(false);

  fireEvent.click(save());
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('Power BI Desktop');
  fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
  await waitFor(() => { if (!removed.length) throw new Error("banner: " + (document.querySelector(".odx-shell__banner")?.textContent ?? "none")); });
  expect([...disk.keys()].some((k) => k.startsWith('.opendata-backup/'))).toBe(true);
  await waitFor(() => expect(save().disabled).toBe(true));
});
