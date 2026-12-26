// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Evaluator } from '../../src/dax/evaluator';
import type { Engine } from '../../src/engine/engine';
import type { FieldRef, Page, Visual } from '../../src/report/types';
import { EvaluatorContext } from '../../src/ui/visuals/useVisualData';
import { emptyInteractionState } from '../../src/ui/interaction';
import { FilterPane } from '../../src/ui/FilterPane';
import { VisualMenu } from '../../src/ui/VisualMenu';
import { Placeholder } from '../../src/ui/visuals/Placeholder';

const files = await fixtureFiles('tests/fixtures/parcel');
const [pbip] = await findPbipProjects(files);
const model = await loadModel(files, pbip.modelDir);
const report = await loadReport(files, pbip.reportDir);
const noEngine: Engine = {
  exec: async () => { throw new Error('none'); }, query: async () => { throw new Error('none'); },
  registerFile: async () => { throw new Error('none'); }, close: async () => {},
};
const project: LoadedProject = { project: pbip, model, report, engine: noEngine, issues: [], layoutOnly: false };
const carrier: FieldRef = { kind: 'column', table: 'parcels', name: 'CARRIER_NAME' };

afterEach(cleanup);

function renderPane(page: Page, evaluator: Evaluator) {
  const dispatch = vi.fn();
  render(
    <EvaluatorContext.Provider value={evaluator}>
      <FilterPane project={project} page={page} state={emptyInteractionState(report)} dispatch={dispatch} grouping="indian" />
    </EvaluatorContext.Provider>,
  );
  return dispatch;
}

test('filterSearchNarrowsLongLists', async () => {
  const page: Page = { ...report.pages[0], filters: [{ name: 'basic', field: carrier, condition: null }] };
  const rows = Array.from({ length: 12 }, (_, i) => ({ g0: `Carrier ${i}` })).concat([{ g0: 'Zeta Air' }]);
  renderPane(page, { evaluate: async () => ({ rows }) });
  await screen.findByLabelText('Carrier 3');
  fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'zETA' } });
  expect(screen.getAllByRole('checkbox').map((c) => c.parentElement!.textContent)).toEqual(['Zeta Air']);
});

test('shortListsHaveNoSearchBox', async () => {
  const page: Page = { ...report.pages[0], filters: [{ name: 'basic', field: carrier, condition: null }] };
  renderPane(page, { evaluate: async () => ({ rows: [{ g0: 'A' }, { g0: 'B' }] }) });
  await screen.findByLabelText('A');
  expect(screen.queryByLabelText('Search values')).toBeNull();
});

test('clearFilterButtonHasLabel', () => {
  const page: Page = { ...report.pages[0], filters: [{ name: 'f', field: carrier, condition: { op: 'cmp', cmp: '>', value: 'A' } }] };
  const dispatch = renderPane(page, { evaluate: async () => ({ rows: [] }) });
  const btn = screen.getByRole('button', { name: 'Clear filter' });
  expect(btn.getAttribute('title')).toBe('Clear filter');
  fireEvent.click(btn);
  expect(dispatch).toHaveBeenCalledWith({ type: 'filter', name: 'f', condition: null });
});

test('visualMenuOpensFromMoreOptions', () => {
  const frame = createRef<HTMLDivElement>();
  render(
    <>
      <div ref={frame} />
      <VisualMenu frame={frame} page={{ name: 'p', displayName: 'P' } as Page} visual={{ name: 'v' } as Visual} onOpenChange={() => {}} />
    </>,
  );
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  const menu = screen.getByRole('menu');
  expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Export PNG', 'Export SVG', 'Export data (Excel)', 'Export data (CSV)']);
});

test('visualMenuTriggerNamesTheVisual', () => {
  const frame = createRef<HTMLDivElement>();
  const titled = { name: 'v', vcObjects: { title: [{ properties: { text: { expr: { Literal: { Value: "'Delay by carrier'" } } } } }] } } as unknown as Visual;
  const { rerender } = render(
    <>
      <div ref={frame} />
      <VisualMenu frame={frame} page={{ name: 'p', displayName: 'P' } as Page} visual={titled} onOpenChange={() => {}} />
    </>,
  );
  expect(screen.getByRole('button', { name: 'More options for Delay by carrier' })).toBeTruthy();
  rerender(
    <>
      <div ref={frame} />
      <VisualMenu frame={frame} page={{ name: 'p', displayName: 'P' } as Page} visual={{ name: 'v', vcObjects: {} } as Visual} onOpenChange={() => {}} />
    </>,
  );
  expect(screen.getByRole('button', { name: 'More options' })).toBeTruthy();
});

test('filterCardBodyIdsNeverContainSpaces', () => {
  const page: Page = {
    ...report.pages[0],
    filters: [
      { name: 'my filter', field: carrier, condition: null },
      { name: 'other filter', field: carrier, condition: null },
    ],
  };
  renderPane(page, { evaluate: async () => ({ rows: [] }) });
  const ids = Array.from(document.querySelectorAll('.odx-filter__toggle')).map((b) => b.getAttribute('aria-controls')!);
  expect(ids.length).toBeGreaterThanOrEqual(2);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) {
    expect(id).not.toMatch(/\s/);
    expect(document.getElementById(id)).not.toBeNull();
  }
});

test('filterPaneAddsNoSecondFiltersLandmarkOrHeading', () => {
  renderPane(report.pages[0], { evaluate: async () => ({ rows: [] }) });
  expect(screen.queryByRole('region', { name: 'Filters' })).toBeNull();
  expect(screen.queryByRole('heading', { level: 2, name: 'Filters' })).toBeNull();
  expect(document.querySelector('.filter-pane')).not.toBeNull();
});

test('placeholderShowsTitleAndReason', () => {
  render(<Placeholder reason="a made-up reason" />);
  const note = screen.getByRole('note');
  expect(within(note).getByText("Can't show this visual")).toBeTruthy();
  expect(within(note).getByText('Not supported yet: a made-up reason')).toBeTruthy();
});
