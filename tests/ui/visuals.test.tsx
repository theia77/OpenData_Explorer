// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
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

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const files = await fixtureFiles('tests/fixtures/flight');
const [pbip] = await findPbipProjects(files);
const model = await loadModel(files, pbip.modelDir);
const report = await loadReport(files, pbip.reportDir);
const noEngine: Engine = {
  exec: async () => { throw new Error('no engine in UI tests'); },
  query: async () => { throw new Error('no engine in UI tests'); },
  registerFile: async () => { throw new Error('no engine in UI tests'); },
};
const project: LoadedProject = { project: pbip, model, report, engine: noEngine, issues: [], layoutOnly: false };

const pageOf = (name: string) => report.pages.find((p) => p.name === name)!;
const visualOf = (p: Page, name: string) => p.visuals.find((v) => v.name === name)!;
const stub = (fn: (q: VisualQuery) => QueryResult | Unsupported): Evaluator => ({ evaluate: async (q) => fn(q) });
const shownKeys = (q: VisualQuery) => q.measures.filter((m) => !m.hidden).map((m) => m.key);

function renderVisual(page: Page, visual: Visual, evaluator: Evaluator) {
  const props: VisualProps = {
    project, page, visual, state: emptyInteractionState(), dispatch: () => {}, grouping: 'indian',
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
    renderVisual(overview, visualOf(overview, 'overview_kpi_operated'), stub((q) => ({ rows: [{ [shownKeys(q)[0]]: 469717 }] })));
    expect(await screen.findByText('4,69,717')).toBeTruthy();
    expect(screen.getByText('Operated flights')).toBeTruthy();
  });

  test('cardBlankIsEmpty', async () => {
    const { container } = renderVisual(
      overview, visualOf(overview, 'overview_kpi_operated'), stub((q) => ({ rows: [{ [shownKeys(q)[0]]: null }] })),
    );
    await screen.findByText('Operated flights');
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
    const page = pageOf('airlines_airports');
    renderVisual(page, visualOf(page, 'aa_airline_table'), stub((q) => {
      const [flights, rate, avg, cancel] = shownKeys(q);
      return {
        rows: [
          { g0: 'Hawaiian Airlines Inc.', [flights]: 6255, [rate]: 0.0694, [avg]: 42.9, [cancel]: 0.0008 },
          { g0: 'Delta Air Lines Inc.', [flights]: 70288, [rate]: 0.1603, [avg]: 69.1, [cancel]: 0.0026 },
        ],
        totals: { [flights]: 469717, [rate]: 0.206, [avg]: 62.6, [cancel]: 0.0168 },
      };
    }));
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    const cells = (r: HTMLElement) => [...r.querySelectorAll('th, td')].map((c) => c.textContent);
    expect(cells(rows[0])).toEqual(['Airline', 'Flights', 'Delay rate', 'Avg delay when delayed (min)', 'Cancellation rate']);
    expect(cells(rows[1])).toEqual(['Hawaiian Airlines Inc.', '6,255', '6.94%', '42.9', '0.08%']);
    expect(cells(rows[2])).toEqual(['Delta Air Lines Inc.', '70,288', '16.03%', '69.1', '0.26%']);
    expect(rows).toHaveLength(4);
    expect(cells(rows[3])).toEqual(['Total', '4,69,717', '20.60%', '62.6', '1.68%']);
    expect(rows[3].style.fontWeight).toBe('bold');
  });

  test('textboxRendersRuns', () => {
    renderVisual(overview, visualOf(overview, 'overview_header'), stub(() => { throw new Error('a textbox runs no query'); }));
    const run = screen.getByText('FLIGHT DELAY DIAGNOSTIC');
    expect(run.style.fontWeight).toBe('bold');
    expect(run.style.fontSize).toBe('9pt');
    expect(run.style.color).toBe('rgb(158, 197, 244)');
    const plain = screen.getByText(/U\.S\. domestic flights/);
    expect(plain.style.fontWeight).toBe('');
    expect(plain.style.color).toBe('rgb(205, 226, 251)');
    expect(screen.getByText('Overview').style.fontSize).toBe('16pt');
  });

  test('unknownTypeUsesPlaceholder', async () => {
    const pie: Visual = { ...visualOf(overview, 'overview_kpi_operated'), name: 'pie', type: 'pieChart' };
    const page: Page = { ...overview, visuals: [pie] };
    render(
      <EvaluatorContext.Provider value={stub(() => { throw new Error('an unknown visual runs no query'); })}>
        <Canvas project={project} page={page} state={emptyInteractionState()} dispatch={() => {}} grouping="indian" />
      </EvaluatorContext.Provider>,
    );
    expect(screen.getByText('Not supported yet: visual type pieChart')).toBeTruthy();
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

  test('textboxRendersNormally', () => {
    renderIn(visualOf(overview, 'overview_header'));
    expect(document.querySelector('.visual-placeholder')).toBeNull();
  });
});
