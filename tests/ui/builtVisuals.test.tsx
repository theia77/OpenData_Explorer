// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as echarts from 'echarts/core';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Evaluator, QueryResult } from '../../src/dax/evaluator';
import type { VisualQuery } from '../../src/dax/compile';
import type { Engine, Row } from '../../src/engine/engine';
import type { Model } from '../../src/model/types';
import type { FieldRef, Report } from '../../src/report/types';
import { EvaluatorContext } from '../../src/ui/visuals/useVisualData';
import { visualRegistry } from '../../src/ui/visuals/registry';
import { emptyInteractionState } from '../../src/ui/interaction';
import { kpiModel } from '../../src/ui/visuals/Kpi';
import { onColour, shares } from '../../src/ui/visuals/Stacked';
import { addField, addVisual, findVisual, newBuiltReport, type BuilderVisualType } from '../../src/builder/report';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const T = 'shop';
const col = (name: string, dataType: 'string' | 'double') => ({
  table: T, name, dataType, summarizeBy: dataType === 'double' ? 'sum' : 'none', isHidden: false,
});
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [{ name: T, columns: [col('region', 'string'), col('product', 'string'), col('amount', 'double'), col('qty', 'double')], measures: [], partitions: [] }],
  relationships: [], unsupported: [], docs: [],
};
const column = (name: string): FieldRef => ({ kind: 'column', table: T, name });
const noEngine: Engine = {
  exec: async () => { throw new Error('no engine'); },
  query: async () => { throw new Error('no engine'); },
  registerFile: async () => { throw new Error('no engine'); },
  close: async () => {},
};

/** A built report with one visual of the type and the fields per well. */
function built(type: BuilderVisualType, wells: Record<string, string[]>): { report: Report; name: string } {
  const a = addVisual(newBuiltReport(), 'page1', type);
  let report = a.report;
  for (const [role, names] of Object.entries(wells)) for (const n of names) report = addField(report, a.visual, role, column(n), model);
  return { report, name: a.visual };
}
const shownKeys = (q: VisualQuery) => q.measures.filter((m) => !m.hidden).map((m) => m.key);
/** Answers the category query (one grouping) and the main query (all groupings) from fixed rows. */
const stub = (main: (keys: string[]) => Row[], categories?: (keys: string[]) => Row[]): Evaluator => ({
  evaluate: async (q): Promise<QueryResult> => {
    const keys = shownKeys(q);
    return { rows: q.groupBy.length === 1 && categories ? categories(keys) : main(keys) };
  },
});

function show(type: BuilderVisualType, wells: Record<string, string[]>, evaluator: Evaluator) {
  const { report, name } = built(type, wells);
  const { page, visual } = findVisual(report, name)!;
  const project: LoadedProject = {
    project: { name: 'x', pbipPath: '', reportDir: '', modelDir: '' }, model, report, engine: noEngine, issues: [], layoutOnly: false,
  };
  const Visual = visualRegistry[visual.type];
  expect(Visual).toBeDefined();
  return render(
    <EvaluatorContext.Provider value={evaluator}>
      <Visual project={project} page={page} visual={visual} state={emptyInteractionState()} dispatch={() => {}} grouping="international" />
    </EvaluatorContext.Provider>,
  );
}
type Option = Record<string, any>;
/** The option last given to an ECharts instance. */
const lastOption = (): Option => {
  const inst = vi.mocked(echarts.init).mock.results.at(-1)!.value;
  return inst.setOption.mock.calls.at(-1)[0];
};
const waitForChart = async () => {
  await vi.waitFor(() => expect(vi.mocked(echarts.init).mock.results.at(-1)?.value.setOption).toHaveBeenCalled());
  return lastOption();
};

beforeEach(() => vi.mocked(echarts.init).mockClear());
afterEach(cleanup);

describe('legend charts', () => {
  const wells = { Category: ['region'], Series: ['product'], Y: ['amount'] };
  const legendRows = (keys: string[]) => [
    { g0: 'North', g1: null, [keys[0]]: 1 }, { g0: 'South', g1: null, [keys[0]]: 2 },
    { g0: null, g1: 'A', [keys[0]]: 3 }, { g0: 'North', g1: 'A', [keys[0]]: 4 },
    { g0: 'south', g1: 'B', [keys[0]]: 5 },
  ];
  const totals = (keys: string[]) => [{ g0: 'South', [keys[0]]: 7 }, { g0: 'North', [keys[0]]: 5 }, { g0: null, [keys[0]]: 3 }];

  test('columnSeriesAreNamedAndAligned', async () => {
    show('clusteredColumnChart', wells, stub(legendRows, totals));
    const o = await waitForChart();
    expect(o.xAxis.data).toEqual(['South', 'North', '(Blank)']);
    expect(o.series.map((s: Option) => s.name)).toEqual(['(Blank)', 'A', 'B']);
    expect(o.series.map((s: Option) => s.data)).toEqual([[2, 1, '-'], ['-', 4, 3], [5, '-', '-']]);
    expect(o.legend.data).toEqual(['(Blank)', 'A', 'B']);
    expect(new Set(o.series.map((s: Option) => s.itemStyle.color)).size).toBe(3);
  });

  test('lineAndAreaWithALegend', async () => {
    show('lineChart', wells, stub(legendRows, totals));
    const line = await waitForChart();
    expect(line.series.map((s: Option) => s.name)).toEqual(['(Blank)', 'A', 'B']);
    expect(line.legend).toBeDefined();
    expect(line.series[0].areaStyle).toBeUndefined();
    cleanup();
    vi.mocked(echarts.init).mockClear();
    show('areaChart', wells, stub(legendRows, totals));
    const area = await waitForChart();
    expect(area.series.every((s: Option) => s.areaStyle)).toBe(true);
    expect(area.series.map((s: Option) => s.data)).toEqual([[2, 1, '-'], ['-', 4, 3], [5, '-', '-']]);
  });

  test('moreThan20LegendValuesShowAPlaceholder', async () => {
    const many = (keys: string[]) => Array.from({ length: 21 }, (_, i) => ({ g0: 'x', g1: `p${i}`, [keys[0]]: i }));
    show('clusteredBarChart', wells, stub(many, (keys) => [{ g0: 'x', [keys[0]]: 1 }]));
    expect((await screen.findByText(/Not supported yet/)).textContent).toBe('Not supported yet: more than 20 legend values (21)');
  });
});

describe('pie and donut', () => {
  const wells = { Category: ['region'], Y: ['amount'] };
  test('slicesWithValueLabelsAndNoPercent', async () => {
    show('pieChart', wells, stub((k) => [{ g0: 'North', [k[0]]: 1234.5 }, { g0: null, [k[0]]: 2 }]));
    const o = await waitForChart();
    const s = o.series[0];
    expect(s.type).toBe('pie');
    expect(s.data.map((d: Option) => [d.name, d.value])).toEqual([['North', 1234.5], ['(Blank)', 2]]);
    expect(s.label.formatter({ dataIndex: 0 })).toBe('1.2K');
    expect(o.tooltip.formatter({ dataIndex: 0 })).toBe('North: 1.2K');
    expect(o.legend.data).toEqual(['North', '(Blank)']);
    expect(s.radius[0]).toBe(0);
  });

  test('donutHasAHole', async () => {
    show('donutChart', wells, stub((k) => [{ g0: 'North', [k[0]]: 1 }]));
    expect((await waitForChart()).series[0].radius[0]).not.toBe(0);
  });

  test('negativeValuesShowAPlaceholder', async () => {
    show('pieChart', wells, stub((k) => [{ g0: 'North', [k[0]]: 5 }, { g0: 'South', [k[0]]: -1 }]));
    expect((await screen.findByText(/Not supported yet/)).textContent).toBe('Not supported yet: negative values in a pie chart (1)');
  });
});

describe('scatter', () => {
  test('pointsAndANoteForBlankValues', async () => {
    show('scatterChart', { X: ['amount'], Y: ['qty'], Category: ['region'] },
      stub((k) => [{ g0: 'North', [k[0]]: 10, [k[1]]: 2 }, { g0: 'South', [k[0]]: null, [k[1]]: 3 }, { g0: null, [k[0]]: 4, [k[1]]: 1 }]));
    const o = await waitForChart();
    expect(o.series[0].data.map((d: Option) => d.value)).toEqual([[10, 2], [4, 1]]);
    expect(o.tooltip.formatter({ dataIndex: 1 })).toBe('(Blank)<br/>Sum of amount: 4<br/>Sum of qty: 1');
    expect(screen.getByRole('note').textContent).toBe('1 point has a blank X or Y value and is not shown');
  });
});

describe('stacked and combo charts', () => {
  const two = { Category: ['region'], Y: ['amount', 'qty'] };
  const rows = (k: string[]) => [{ g0: 'North', [k[0]]: 30, [k[1]]: 10 }, { g0: 'South', [k[0]]: 0, [k[1]]: null }];

  test('stackedSeriesShareOneStackAndALegend', async () => {
    show('columnChart', two, stub(rows));
    const o = await waitForChart();
    expect(new Set(o.series.map((s: Option) => s.stack))).toEqual(new Set(['all']));
    expect(o.series.map((s: Option) => s.data)).toEqual([[30, 0], [10, '-']]);
    expect(o.legend.data).toHaveLength(2);
    expect(o.xAxis.type).toBe('category');
  });

  test('aFullStackDrawsSharesAndShowsTheRealValueWhenPointedAt', async () => {
    show('hundredPercentStackedBarChart', two, stub(rows));
    const o = await waitForChart();
    expect(o.series.map((s: Option) => s.data)).toEqual([[0.75, '-'], [0.25, '-']]);
    expect(o.xAxis.axisLabel.formatter(0.5)).toBe('50%');
    expect(o.series[0].tooltip.formatter({ dataIndex: 0 })).toMatch(/North<br\/>.*<b>30<\/b> \(75\.0%\)/);
  });

  test('aFullStackWithANegativeValueSaysWhy', async () => {
    show('hundredPercentStackedColumnChart', two, stub((k) => [{ g0: 'North', [k[0]]: 5, [k[1]]: -1 }]));
    expect(await screen.findByText(/a 100% chart with negative values/)).toBeTruthy();
    expect(shares([{ values: [1] }, { values: [3] }])).toEqual([[0.25], [0.75]]);
  });

  test('theLineOfAComboChartHasItsOwnScale', async () => {
    show('lineClusteredColumnComboChart', { Category: ['region'], Y: ['amount'], Y2: ['qty'] }, stub(rows));
    const o = await waitForChart();
    expect(o.series.map((s: Option) => [s.type, s.yAxisIndex])).toEqual([['bar', undefined], ['line', 1]]);
    expect(o.yAxis).toHaveLength(2);
    expect(o.series[0].stack).toBeUndefined();
    expect(o.series[0].itemStyle.color).not.toBe(o.series[1].color);
  });

  test('labelsStayReadableOnTheirBars', () => {
    expect(onColour('#117865')).toBe('#FFFFFF');
    expect(onColour('#E8A800')).toBe('#252423');
  });
});

describe('matrix', () => {
  const data = stub(() => []);
  data.evaluate = async (q) => {
    const [k] = shownKeys(q);
    const depth = q.groupBy.length;
    if (depth === 0) return { rows: [{ [k]: 100 }] };
    if (depth === 1) return { rows: [{ g0: 'North', [k]: 60 }, { g0: 'South', [k]: 40 }] };
    return { rows: [{ g0: 'North', g1: 'Tea', [k]: 45 }, { g0: 'North', g1: 'Coffee', [k]: 15 }, { g0: 'South', g1: 'Tea', [k]: 40 }] };
  };
  const table = () => screen.getAllByRole('row').map((r) => r.textContent);

  test('rowsOpenAndCloseUnderTheirSubtotal', async () => {
    show('pivotTable', { Rows: ['region', 'product'], Values: ['amount'] }, data);
    const open = await screen.findByRole('button', { name: 'Expand North' });
    expect(table().slice(1)).toEqual(['North60', 'South40', 'Total100']);
    fireEvent.click(open);
    expect(table().slice(1)).toEqual(['North60', 'Tea45', 'Coffee15', 'South40', 'Total100']);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse North' }));
    expect(table().slice(1)).toEqual(['North60', 'South40', 'Total100']);
  });
});

describe('kpi', () => {
  test('theLastPointIsComparedWithItsTarget', async () => {
    show('kpi', { Indicator: ['amount'], Goal: ['qty'], TrendLine: ['region'] }, stub((k) => [{ g0: 'a', [k[0]]: 50, [k[1]]: 80 }, { g0: 'b', [k[0]]: 90, [k[1]]: 80 }]));
    expect((await screen.findByText(/^Goal:/)).textContent).toBe('Goal: 80 (+12.5%)');
    expect(screen.getByRole('group').getAttribute('aria-label')).toMatch(/90, target met$/);
    expect((await waitForChart()).series[0].data).toEqual([50, 90]);
  });

  test('lowCanBeGoodAndABlankOrZeroTargetGivesNoPercent', () => {
    expect(kpiModel([5], [10], true).met).toBe(true);
    expect(kpiModel([5], [10], false).met).toBe(false);
    expect(kpiModel([5], [0], false)).toMatchObject({ met: true });
    expect(kpiModel([5], [0], false).distance).toBeUndefined();
    expect(kpiModel([5], [null], false).met).toBeUndefined();
    expect(kpiModel([], undefined, false).value).toBeNull();
  });
});
