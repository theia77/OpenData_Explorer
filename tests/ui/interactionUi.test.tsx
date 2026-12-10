// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as echarts from 'echarts/core';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Evaluator, QueryResult } from '../../src/dax/evaluator';
import type { VisualQuery } from '../../src/dax/compile';
import type { Engine } from '../../src/engine/engine';
import type { FieldRef, Page, Visual } from '../../src/report/types';
import type { InteractionState } from '../../src/query/visualQuery';
import { EvaluatorContext } from '../../src/ui/visuals/useVisualData';
import { visualRegistry } from '../../src/ui/visuals/registry';
import { FilterPane } from '../../src/ui/FilterPane';
import { emptyInteractionState, reduceInteraction, type InteractionAction } from '../../src/ui/interaction';

type Handler = (p: unknown) => void;
const charts: { setOption: ReturnType<typeof vi.fn>; handlers: Record<string, Handler> }[] = [];
vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const files = await fixtureFiles('tests/fixtures/flight');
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
const overview = report.pages.find((p) => p.name === 'overview')!;
const visualOf = (p: Page, name: string) => p.visuals.find((v) => v.name === name)!;
const cause: FieldRef = { kind: 'column', table: 'Delay Causes', name: 'Cause' };
const shownKey = (q: VisualQuery) => q.measures.filter((m) => !m.hidden)[0].key;

beforeEach(() => {
  charts.length = 0;
  vi.mocked(echarts.init).mockImplementation((() => {
    const c = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), handlers: {} as Record<string, Handler>, on: vi.fn() };
    c.on.mockImplementation((ev: string, h: Handler) => { c.handlers[ev] = h; });
    charts.push(c);
    return c;
  }) as never);
});
afterEach(cleanup);

function renderVisual(page: Page, visual: Visual, state: InteractionState, evaluator: Evaluator, dispatch = vi.fn()) {
  const Visual = visualRegistry[visual.type];
  render(
    <EvaluatorContext.Provider value={evaluator}>
      <Visual project={project} page={page} visual={visual} state={state} dispatch={dispatch} grouping="indian" />
    </EvaluatorContext.Provider>,
  );
  return dispatch;
}

const lastOption = async () => {
  await waitFor(() => expect(charts[0]?.setOption).toHaveBeenCalled());
  return charts[0].setOption.mock.calls.at(-1)![0] as { series: Record<string, any>[]; yAxis: unknown };
};

describe('cross-highlight drawing', () => {
  const highlighted = reduceInteraction(emptyInteractionState(report),
    { type: 'highlight', source: 'overview_causes', field: cause, value: 'Late Aircraft', additive: false });

  test('chartOverlaysHighlightOnDimmedBase', async () => {
    const queries: VisualQuery[] = [];
    const evaluator: Evaluator = {
      evaluate: async (q) => {
        queries.push(q);
        const k = shownKey(q);
        // The highlighted query has the extra Cause filter, and returns a subset of the categories.
        return queries.length === 1
          ? { rows: [{ g0: 'Spirit Air Lines', [k]: 0.3 }, { g0: 'Delta Air Lines Inc.', [k]: 0.16 }] }
          : { rows: [{ g0: 'Delta Air Lines Inc.', [k]: 0.1 }] } as QueryResult;
      },
    };
    renderVisual(overview, visualOf(overview, 'overview_airlines'), highlighted, evaluator);
    const opt = await lastOption();
    expect(queries).toHaveLength(2);
    expect(queries[1].filters.length).toBe(queries[0].filters.length + 1);
    expect(opt.series).toHaveLength(2);
    expect(opt.series[0].itemStyle.opacity).toBe(0.4);
    expect(opt.series[0].data).toEqual([0.3, 0.16]);
    expect(opt.series[1].itemStyle.opacity).toBeUndefined(); // full colour
    expect(opt.series[1].data).toEqual(['-', 0.1]); // aligned to the base categories
    expect(opt.series[1].yAxisIndex).toBe(1);
    expect(opt.yAxis).toHaveLength(2);
  });

  test('highlightMatchesCategoriesIgnoringCase', async () => {
    // Text groups ignore case and take MIN(v) as their label, so the base and highlighted queries can label one group
    // differently (DELTA vs Delta).
    let n = 0;
    const evaluator: Evaluator = {
      evaluate: async (q) => {
        const k = shownKey(q);
        return ++n === 1
          ? { rows: [{ g0: 'DELTA Air Lines Inc.', [k]: 0.16 }, { g0: 'Spirit Air Lines', [k]: 0.3 }] }
          : { rows: [{ g0: 'Delta Air Lines Inc.', [k]: 0.1 }, { g0: 'spirit air lines', [k]: 0.2 }] };
      },
    };
    renderVisual(overview, visualOf(overview, 'overview_airlines'), highlighted, evaluator);
    const opt = await lastOption();
    expect(opt.series[1].data).toEqual([0.1, 0.2]);
  });

  test('sourceSelectionMatchesIgnoringCase', async () => {
    const lower = reduceInteraction(emptyInteractionState(report),
      { type: 'highlight', source: 'overview_causes', field: cause, value: 'late aircraft', additive: false });
    const evaluator: Evaluator = {
      evaluate: async (q) => ({ rows: [{ g0: 'Late Aircraft', [shownKey(q)]: 2.5e6 }, { g0: 'Airline', [shownKey(q)]: 1.9e6 }] }),
    };
    renderVisual(overview, visualOf(overview, 'overview_causes'), lower, evaluator);
    const opt = await lastOption();
    expect(opt.series[0].data[0]).toMatchObject({ value: 2.5e6, itemStyle: { borderWidth: 2 } });
  });

  test('lineTakesHighlightAsFilter', async () => {
    const queries: VisualQuery[] = [];
    const evaluator: Evaluator = {
      evaluate: async (q) => {
        queries.push(q);
        return { rows: [{ g0: 1, [shownKey(q)]: 4 }, { g0: 2, [shownKey(q)]: 5 }] };
      },
    };
    renderVisual(overview, visualOf(overview, 'overview_daily_trend'), emptyInteractionState(report), evaluator);
    await lastOption();
    const baseFilters = queries[0].filters.length;
    cleanup();
    charts.length = 0;
    queries.length = 0;
    renderVisual(overview, visualOf(overview, 'overview_daily_trend'), highlighted, evaluator);
    const opt = await lastOption();
    // Power BI filters a line chart by another visual's selection: one query with the extra filter, no dimmed base.
    expect(queries).toHaveLength(1);
    expect(queries[0].filters.length).toBe(baseFilters + 1);
    expect(opt.series).toHaveLength(1);
    expect(opt.series[0].lineStyle.opacity).toBe(1);
    expect(opt.series[0].data).toEqual([[1, 4], [2, 5]]);
  });

  test('sourceLineKeepsAllPointsWithSelectedEmphasised', async () => {
    const own = reduceInteraction(emptyInteractionState(report),
      { type: 'highlight', source: 'overview_daily_trend', field: { kind: 'column', table: 'flights_dec2015_clean', name: 'DAY' }, value: 1, additive: false });
    const queries: VisualQuery[] = [];
    const evaluator: Evaluator = {
      evaluate: async (q) => {
        queries.push(q);
        return { rows: [{ g0: 1, [shownKey(q)]: 4 }, { g0: 2, [shownKey(q)]: 5 }] };
      },
    };
    renderVisual(overview, visualOf(overview, 'overview_daily_trend'), own, evaluator);
    const opt = await lastOption();
    expect(queries).toHaveLength(1);
    expect(opt.series).toHaveLength(1);
    expect(opt.series[0].data[0]).toMatchObject({ symbolSize: 8 });
    expect(opt.series[0].data[1]).toEqual([2, 5]);
  });

  test('sourceChartStaysFullColourWithSelectedEmphasised', async () => {
    const queries: VisualQuery[] = [];
    const evaluator: Evaluator = {
      evaluate: async (q) => {
        queries.push(q);
        return { rows: [{ g0: 'Late Aircraft', [shownKey(q)]: 2.5e6 }, { g0: 'Airline', [shownKey(q)]: 1.9e6 }] };
      },
    };
    renderVisual(overview, visualOf(overview, 'overview_causes'), highlighted, evaluator);
    const opt = await lastOption();
    expect(queries).toHaveLength(1); // the base only: the source is not filtered by its own selection
    expect(opt.series).toHaveLength(1);
    expect(opt.series[0].itemStyle.opacity).toBe(1);
    expect(opt.series[0].data[0]).toMatchObject({ value: 2.5e6, itemStyle: { borderWidth: 2 } });
    expect(opt.series[0].data[1]).toBe(1.9e6);
  });

  test('clickDispatchesHighlight', async () => {
    const evaluator: Evaluator = {
      evaluate: async (q) => ({ rows: [{ g0: 'Late Aircraft', [shownKey(q)]: 2.5e6 }, { g0: 'Airline', [shownKey(q)]: 1.9e6 }] }),
    };
    const dispatch = renderVisual(overview, visualOf(overview, 'overview_causes'), emptyInteractionState(report), evaluator);
    await lastOption();
    charts[0].handlers.click({ dataIndex: 0, event: { event: { ctrlKey: false } } });
    charts[0].handlers.click({ dataIndex: 1, event: { event: { ctrlKey: true } } });
    expect(dispatch.mock.calls.map((c) => c[0])).toEqual([
      { type: 'highlight', source: 'overview_causes', field: cause, value: 'Late Aircraft', additive: false },
      { type: 'highlight', source: 'overview_causes', field: cause, value: 'Airline', additive: true },
    ] satisfies InteractionAction[]);
  });
});

describe('filter pane', () => {
  const aa = report.pages.find((p) => p.name === 'airlines_airports')!;
  const airline: FieldRef = { kind: 'column', table: 'flights_dec2015_clean', name: 'AIRLINE_NAME' };

  function renderPane(page: Page, visual: Visual | undefined, state: InteractionState, evaluator: Evaluator = { evaluate: async () => ({ rows: [] }) }) {
    const dispatch = vi.fn();
    render(
      <EvaluatorContext.Provider value={evaluator}>
        <FilterPane project={project} page={page} visual={visual} state={state} dispatch={dispatch} grouping="indian" />
      </EvaluatorContext.Provider>,
    );
    return dispatch;
  }

  test('listsVisualFiltersAndEditsAdvanced', () => {
    const visual = visualOf(aa, 'aa_airports_rate');
    const dispatch = renderPane(aa, visual, emptyInteractionState(report));
    const cards = screen.getAllByRole('listitem').filter((li) => li.classList.contains('filter-card'));
    expect(cards.map((c) => within(c).getByText((_, el) => el?.getAttribute('data-role') === 'condition').textContent))
      .toEqual(['is greater than or equal to 500', 'is less than or equal to 8']);
    expect(screen.getAllByText('None')).toHaveLength(2); // no page or report filters
    fireEvent.change(within(cards[0]).getByLabelText('Value'), { target: { value: '1000' } });
    fireEvent.click(within(cards[0]).getByText('Apply'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'filter', name: visual.filters[0].name, condition: { op: 'cmp', cmp: '>=', value: 1000 } });
  });

  test('showsOverriddenCondition', () => {
    const visual = visualOf(aa, 'aa_airports_rate');
    const s = reduceInteraction(emptyInteractionState(report), { type: 'filter', name: visual.filters[1].name, condition: null });
    renderPane(aa, visual, s);
    expect(screen.getByText('is (All)')).toBeTruthy();
  });

  test('basicListTogglesAndUnsupportedIsReadOnly', async () => {
    const page: Page = {
      ...overview,
      filters: [
        { name: 'basic', field: airline, condition: { op: 'in', values: ['Delta Air Lines Inc.'] } },
        { name: 'odd', field: airline, condition: null, unsupported: 'Between' },
        { name: 'both', field: airline, condition: { op: 'and', left: { op: 'cmp', cmp: '>', value: 'A' }, right: { op: 'cmp', cmp: '<', value: 'M' } } },
      ],
    };
    const evaluator: Evaluator = { evaluate: async () => ({ rows: [{ g0: null }, { g0: 'Delta Air Lines Inc.' }, { g0: 'JetBlue Airways' }] }) };
    const dispatch = renderPane(page, undefined, emptyInteractionState(report), evaluator);
    const jet = await screen.findByLabelText('JetBlue Airways');
    expect((screen.getByLabelText('Delta Air Lines Inc.') as HTMLInputElement).checked).toBe(true);
    expect((jet as HTMLInputElement).checked).toBe(false);
    expect(screen.getByLabelText('(Blank)')).toBeTruthy();
    fireEvent.click(jet);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'filter', name: 'basic', condition: { op: 'in', values: ['Delta Air Lines Inc.', 'JetBlue Airways'] } });
    fireEvent.click(screen.getByLabelText('Delta Air Lines Inc.'));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'filter', name: 'basic', condition: null });
    // Conditions the pane cannot edit are shown with their description, never dropped.
    expect(screen.getByText('Not supported yet: Between')).toBeTruthy();
    expect(screen.getByText('(is greater than "A") and (is less than "M")')).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3); // only the basic filter is editable
  });
});
