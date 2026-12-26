// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import { PBIX_LAYOUT_ONLY_MESSAGE, type LoadedProject } from '../../src/app/loadProject';
import type { Evaluator, QueryResult } from '../../src/dax/evaluator';
import type { VisualQuery } from '../../src/dax/compile';
import type { Unsupported } from '../../src/dax/context';
import type { Engine } from '../../src/engine/engine';
import type { Page, Visual } from '../../src/report/types';
import { EvaluatorContext } from '../../src/ui/visuals/useVisualData';
import { visualRegistry, type VisualProps } from '../../src/ui/visuals/registry';
import { Canvas } from '../../src/ui/Canvas';
import { emptyInteractionState } from '../../src/ui/interaction';
import { FilterPane } from '../../src/ui/FilterPane';
import { labelFormat } from '../../src/ui/visuals/useVisualData';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const files = await fixtureFiles('tests/fixtures/parcel');
const [pbip] = await findPbipProjects(files);
const model = await loadModel(files, pbip.modelDir);
const report = await loadReport(files, pbip.reportDir);
const noEngine: Engine = {
  exec: async () => { throw new Error('no engine in UI tests'); },
  query: async () => { throw new Error('no engine in UI tests'); },
  registerFile: async () => { throw new Error('no engine in UI tests'); },
  close: async () => {},
};
const project: LoadedProject = { project: pbip, model, report, engine: noEngine, issues: [], layoutOnly: false };

const pageOf = (name: string) => report.pages.find((p) => p.name === name)!;
const visualOf = (p: Page, name: string) => p.visuals.find((v) => v.name === name)!;
const stub = (fn: (q: VisualQuery) => QueryResult | Unsupported): Evaluator => ({ evaluate: async (q) => fn(q) });
const shownKeys = (q: VisualQuery) => q.measures.filter((m) => !m.hidden).map((m) => m.key);

function renderVisual(page: Page, visual: Visual, evaluator: Evaluator, state = emptyInteractionState()) {
  const props: VisualProps = {
    project, page, visual, state, dispatch: () => {}, grouping: 'indian',
  };
  const Visual = visualRegistry[visual.type];
  return render(
    <EvaluatorContext.Provider value={evaluator}>
      <Visual {...props} />
    </EvaluatorContext.Provider>,
  );
}

afterEach(cleanup);

describe('visuals', () => {
  const overview = pageOf('overview');

  test('cardShowsFormattedValue', async () => {
    renderVisual(overview, visualOf(overview, 'overview_kpi_operated'), stub((q) => ({ rows: [{ [shownKeys(q)[0]]: 371904 }] })));
    expect(await screen.findByText('3,71,904')).toBeTruthy();
    expect(screen.getByText('Operated parcels')).toBeTruthy();
  });

  test('cardBlankIsEmpty', async () => {
    const { container } = renderVisual(
      overview, visualOf(overview, 'overview_kpi_operated'), stub((q) => ({ rows: [{ [shownKeys(q)[0]]: null }] })),
    );
    await screen.findByText('Operated parcels');
    const value = container.querySelector('[data-role="callout"]')!;
    expect(value.textContent).toBe('');
    expect(container.textContent).not.toMatch(/NaN|\b0\b/);
  });

  test('placeholderOnUnsupported', async () => {
    renderVisual(
      overview, visualOf(overview, 'overview_kpi_operated'), stub(() => ({ unsupported: true, reason: 'function PATH' })),
    );
    expect((await screen.findByText(/Not supported yet/)).textContent).toContain('Not supported yet: function PATH');
  });

  test('tableShowsTotalsRow', async () => {
    const page = pageOf('carriers_depots');
    renderVisual(page, visualOf(page, 'cd_carrier_table'), stub((q) => {
      const [parcels, rate, avg, cancel] = shownKeys(q);
      return {
        rows: [
          { g0: 'Harbor Parcel', [parcels]: 5120, [rate]: 0.0581, [avg]: 38.4, [cancel]: 0.0012 },
          { g0: 'Beacon Couriers', [parcels]: 64310, [rate]: 0.1427, [avg]: 57.6, [cancel]: 0.0031 },
        ],
        totals: { [parcels]: 371904, [rate]: 0.1695, [avg]: 47.2, [cancel]: 0.0188 },
      };
    }));
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    const cells = (r: HTMLElement) => [...r.querySelectorAll('th, td')].map((c) => c.textContent);
    expect(cells(rows[0])).toEqual(['Carrier', 'Parcels', 'Delay rate', 'Avg delay when delayed (min)', 'Cancellation rate']);
    expect(cells(rows[1])).toEqual(['Harbor Parcel', '5,120', '5.81%', '38.4', '0.12%']);
    expect(cells(rows[2])).toEqual(['Beacon Couriers', '64,310', '14.27%', '57.6', '0.31%']);
    expect(rows).toHaveLength(4);
    expect(cells(rows[3])).toEqual(['Total', '3,71,904', '16.95%', '47.2', '1.88%']);
    expect(rows[3].style.fontWeight).toBe('bold');
  });

  test('tableRendersAtMost1000RowsWithANote', async () => {
    const page = pageOf('carriers_depots');
    renderVisual(page, visualOf(page, 'cd_carrier_table'), stub((q) => {
      const keys = shownKeys(q);
      const row = (i: number) => Object.fromEntries([['g0', `A${i}`], ...keys.map((k) => [k, i])]);
      return { rows: Array.from({ length: 1500 }, (_, i) => row(i)), totals: Object.fromEntries(keys.map((k) => [k, 99999])) };
    }));
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(1 + 1000 + 1); // header, capped body, totals over all rows
    expect(rows.at(-1)!.textContent).toContain('Total');
    expect(screen.getByText('Showing first 1,000 of 1,500 rows')).toBeTruthy();
  });

  test('slicerRendersAtMost1000ItemsWithANote', async () => {
    renderVisual(overview, visualOf(overview, 'overview_slicer_carrier'),
      stub(() => ({ rows: Array.from({ length: 1200 }, (_, i) => ({ g0: `Carrier ${i}` })) })));
    fireEvent.click(await screen.findByRole('button'));
    expect(screen.getAllByRole('option')).toHaveLength(1 + 1000); // All, then the capped items
    expect(screen.getByText('Showing first 1,000 of 1,200 items')).toBeTruthy();
  });

  test('slicerSelectionMatchesTextIgnoringCase', async () => {
    const visual = visualOf(overview, 'overview_slicer_carrier');
    const state = emptyInteractionState();
    state.slicers.set(visual.name, ['beacon couriers']);
    renderVisual(overview, visual, stub(() => ({ rows: [{ g0: 'Beacon Couriers' }, { g0: 'Falcon Haulage' }] })), state);
    fireEvent.click(await screen.findByRole('button'));
    const on = screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true');
    expect(on.map((o) => o.textContent)).toEqual(['Beacon Couriers']);
  });

  test('cardWithDisplayUnitsOnAPercentFormatShowsPlaceholder', async () => {
    const rate = visualOf(overview, 'overview_kpi_rate');
    const objects = structuredClone(rate.objects) as { labels: { properties: Record<string, unknown> }[] };
    objects.labels[0].properties.labelDisplayUnits = { expr: { Literal: { Value: '1000000D' } } };
    renderVisual(overview, { ...rate, objects }, stub((q) => ({ rows: [{ [shownKeys(q)[0]]: 0.2 }] })));
    expect((await screen.findByText(/Not supported yet/)).textContent).toMatch(/display units/);
  });

  test('chartWithDisplayUnitsOnAPercentFormatShowsPlaceholder', async () => {
    const aa = pageOf('carriers_depots');
    const chart = visualOf(aa, 'cd_depots_rate');
    const objects = { ...structuredClone(chart.objects) as Record<string, unknown>, labels: [{ properties: { labelDisplayUnits: { expr: { Literal: { Value: '1000D' } } } } }] };
    renderVisual(aa, { ...chart, objects }, stub((q) => ({ rows: [{ g0: 'KOR', [shownKeys(q)[0]]: 0.2 }] })));
    expect((await screen.findByText(/Not supported yet/)).textContent).toMatch(/display units/);
  });

  test('textboxRendersRuns', () => {
    renderVisual(overview, visualOf(overview, 'overview_header'), stub(() => { throw new Error('a textbox runs no query'); }));
    const run = screen.getByText('PARCEL DELAY REPORT');
    expect(run.style.fontWeight).toBe('bold');
    expect(run.style.fontSize).toBe('9pt');
    expect(run.style.color).toBe('rgb(158, 197, 244)');
    const plain = screen.getByText(/Made-up parcel deliveries/);
    expect(plain.style.fontWeight).toBe('');
    expect(plain.style.color).toBe('rgb(205, 226, 251)');
    expect(screen.getByText('Overview').style.fontSize).toBe('16pt');
  });

  test('unknownTypeUsesPlaceholder', async () => {
    const pie: Visual = { ...visualOf(overview, 'overview_kpi_operated'), name: 'pie', type: 'azureMap' };
    const page: Page = { ...overview, visuals: [pie] };
    render(
      <EvaluatorContext.Provider value={stub(() => { throw new Error('an unknown visual runs no query'); })}>
        <Canvas project={project} page={page} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />
      </EvaluatorContext.Provider>,
    );
    expect(screen.getByText('Not supported yet: visual type azureMap')).toBeTruthy();
  });
});

describe('labelFormat', () => {
  const units = (lit: string) => ({ labels: [{ properties: { labelDisplayUnits: { expr: { Literal: { Value: lit } } } } }] });
  test('aDisplayUnitThatIsNotANumberIsUnsupported', () => {
    expect(labelFormat(units("'M'"), 'labels', 'indian')).toEqual({ unsupported: expect.stringContaining('labelDisplayUnits') });
    expect(typeof labelFormat(units('1000D'), 'labels', 'indian')).toBe('function');
    expect(typeof labelFormat({}, 'labels', 'indian')).toBe('function');
  });
});

describe('visual groups', () => {
  const overview = pageOf('overview');
  const card = visualOf(overview, 'overview_kpi_operated');
  const group = (name: string, raw: object, parentGroupName?: string): Visual =>
    ({ ...card, name, type: 'visualGroup', roles: {}, raw: { name, ...raw }, ...(parentGroupName ? { parentGroupName } : {}) });
  const child = (name: string, parentGroupName: string): Visual => ({ ...card, name, parentGroupName });

  test('groupsDrawNothingAndHideTheirChildren', () => {
    const page: Page = {
      ...overview,
      visuals: [
        group('shown', {}), child('inShown', 'shown'),
        group('hidden', { isHidden: true }), child('inHidden', 'hidden'),
        group('nested', {}, 'hidden'), child('inNested', 'nested'),
      ],
    };
    const { container } = render(
      <EvaluatorContext.Provider value={stub((q) => ({ rows: [{ [shownKeys(q)[0]]: 1 }] }))}>
        <Canvas project={project} page={page} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />
      </EvaluatorContext.Provider>,
    );
    const drawn = [...container.querySelectorAll('[data-visual]')].map((e) => e.getAttribute('data-visual'));
    expect(drawn).toEqual(['inShown']);
    expect(container.textContent).not.toContain('Not supported yet');
  });
});

describe('pbix layout-only project', () => {
  const overview = pageOf('overview');
  const pbix: LoadedProject = { ...project, layoutOnly: true, layoutOnlyReason: PBIX_LAYOUT_ONLY_MESSAGE };
  const renderIn = (visual: Visual) => {
    const Visual = visualRegistry[visual.type];
    return render(
      <Visual project={pbix} page={overview} visual={visual} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />,
    );
  };

  test('dataVisualShowsPbixMessageWithoutPrefix', async () => {
    renderIn(visualOf(overview, 'overview_kpi_operated'));
    expect(await screen.findByText(PBIX_LAYOUT_ONLY_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(/Not supported yet/)).toBeNull();
  });

  test('filterPaneShowsTheLayoutOnlyMessageForAColumnTheEmptyModelLacks', async () => {
    const empty: LoadedProject = { ...pbix, model: { ...model, tables: [] } };
    const field = { kind: 'column' as const, table: 'parcels', name: 'CARRIER_NAME' };
    const visual: Visual = { ...visualOf(overview, 'overview_kpi_operated'), filters: [{ name: 'f', field, condition: { op: 'in', values: ['X'] } }] };
    render(<FilterPane project={empty} page={{ ...overview, filters: [] }} visual={visual} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />);
    expect(await screen.findByText(new RegExp(`Values unavailable: ${PBIX_LAYOUT_ONLY_MESSAGE.slice(0, 20)}`))).toBeTruthy();
    expect(screen.queryByText(/unknown column/)).toBeNull();
  });

  test('textboxRendersNormally', () => {
    renderIn(visualOf(overview, 'overview_header'));
    expect(document.querySelector('.visual-placeholder')).toBeNull();
  });
});
