// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { loadReport } from '../../src/report/load';
import { memoryProjectFiles } from '../../src/project/files';
import { projectPictures } from '../../src/app/pictures';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Evaluator, QueryResult } from '../../src/dax/evaluator';
import type { Engine } from '../../src/engine/engine';
import type { Column, DataType, Model } from '../../src/model/types';
import { Canvas, type CanvasEditing } from '../../src/ui/Canvas';
import { emptyInteractionState } from '../../src/ui/interaction';
import { EvaluatorContext } from '../../src/ui/visuals/useVisualData';

const drawn = vi.hoisted(() => ({ options: [] as any[] }));
vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: (o: unknown) => drawn.options.push(o), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
beforeEach(() => { drawn.options.length = 0; vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Json = Record<string, unknown>;
const col = (name: string, dataType: DataType = 'string', extra: Partial<Column> = {}): Column => ({ table: 't', name, dataType, summarizeBy: 'none', isHidden: false, ...extra });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
  tables: [{
    name: 't', partitions: [], columns: [col('c'), col('s'), col('n', 'int64'), col('photo', 'string', { dataCategory: 'ImageUrl' })],
    measures: ['A', 'B', 'C'].map((name) => ({ table: 't', name, expression: '1' })),
  }],
};
const lit = (v: string) => ({ expr: { Literal: { Value: v } } });
const solid = (c: string) => ({ solid: { color: lit(`'${c}'`) } });
const M = (name: string) => ({ field: { Measure: { Expression: { SourceRef: { Entity: 't' } }, Property: name } }, queryRef: `t.${name}`, displayName: name });
const C = (name: string) => ({ field: { Column: { Expression: { SourceRef: { Entity: 't' } }, Property: name } }, queryRef: `t.${name}`, displayName: name });
const roles = (r: Record<string, Json[]>) => ({ queryState: Object.fromEntries(Object.entries(r).map(([k, projections]) => [k, { projections }])) });
const props = (properties: Json, selector?: Json) => [{ properties, ...(selector ? { selector } : {}) }];
const picture = (name: string) => ({ image: { url: { expr: { ResourcePackageItem: { PackageName: 'RegisteredResources', PackageType: 1, ItemName: name } } } } });

async function show(visual: Json, rows: QueryResult['rows'] = [], o: { page?: Json; editing?: boolean; top?: Json } = {}) {
  const files = memoryProjectFiles({
    'R/definition/report.json': '{}', 'R/definition/pages/p/page.json': JSON.stringify({ name: 'p', ...o.page }),
    'R/definition/pages/p/visuals/v/visual.json': JSON.stringify({ name: 'v', position: { x: 0, y: 0, z: 0, width: 300, height: 33 }, visual, ...o.top }),
    'R/StaticResources/RegisteredResources/bg.png': 'x',
  });
  const report = await loadReport(files, 'R');
  const engine: Engine = { exec: async () => {}, query: async () => [], registerFile: async () => {}, close: async () => {} };
  const project: LoadedProject = {
    project: { name: 'P', pbipPath: 'P.pbip', reportDir: 'R', modelDir: 'M' }, model, report, engine, issues: [], layoutOnly: false,
    pictures: projectPictures(files, 'R'),
  };
  const evaluator: Evaluator = { evaluate: async () => ({ rows }) };
  const dispatch = vi.fn();
  const editing = o.editing ? { onRect: () => {}, onRemove: () => {}, onDuplicate: () => {}, onDropField: () => {}, describe: () => 'v' } satisfies CanvasEditing : undefined;
  const view = render(
    <EvaluatorContext.Provider value={evaluator}>
      <Canvas project={project} page={report.pages[0]} state={emptyInteractionState()} dispatch={dispatch} grouping="international" editing={editing} selected={o.editing ? 'v' : undefined} />
    </EvaluatorContext.Provider>,
  );
  return { ...view, dispatch };
}
const lastOption = async () => { await waitFor(() => expect(drawn.options.length).toBeGreaterThan(0)); return drawn.options.at(-1); };

describe('cards', () => {
  const rule = (kind: number, colour: string) => ({
    Condition: { Comparison: { ComparisonKind: kind, Left: M('A').field, Right: { Literal: { Value: '0D' } } } }, Value: { Literal: { Value: `'${colour}'` } },
  });
  const card = (value: Json, label: Json) => ({ visualType: 'cardVisual', query: roles({ Data: [M('A')] }), objects: { value: props(value, { id: 'default' }), label: props(label, { id: 'default' }) } });

  test('the name stands over the value in the sizes and colours of the file', async () => {
    await show(card({ fontSize: lit('28D'), fontColor: solid('#AA0000') }, { position: lit("'aboveValue'"), fontSize: lit('9D') }), [{ 't.A': 5 }]);
    const value = await screen.findByText('5');
    expect(value.style.fontSize).toBe('28pt');
    expect(value.style.color).toBe('rgb(170, 0, 0)');
    const label = screen.getByText('A');
    expect(label.style.fontSize).toBe('9pt');
    expect(label.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  test('a name that is turned off is not there, and a rule colours the value', async () => {
    const fontColor = { solid: { color: { expr: { Conditional: { Cases: [rule(1, '#00AA00'), rule(3, '#BB0000')] } } } } };
    await show(card({ fontColor }, { show: lit('false') }), [{ 't.A': -5 }]);
    expect((await screen.findByText('-5')).style.color).toBe('rgb(187, 0, 0)');
    expect(screen.queryByText('A')).toBeNull();
  });
});

test('a unit chosen for one value of a card is that one\u2019s', async () => {
  await show({
    visualType: 'cardVisual', query: roles({ Data: [M('A'), M('B')] }),
    objects: { value: [...props({ fontSize: lit('20D') }), ...props({ labelDisplayUnits: lit('1D'), fontSize: lit('24D') }, { metadata: 't.A' })] },
  }, [{ 't.A': 12103, 't.B': 12103 }]);
  expect((await screen.findByText('12103')).style.fontSize).toBe('24pt');
  expect(screen.getByText('12.1K').style.fontSize).toBe('20pt');
});

describe('tile slicers', () => {
  const tiles = {
    visualType: 'advancedSlicerVisual', query: roles({ Values: [C('c')] }),
    objects: {
      layout: props({ rowCount: lit('1L'), columnCount: lit('2L') }), shapeCustomRectangle: props({ rectangleRoundedCurve: lit('14L') }, { id: 'default' }),
      fillCustom: [...props({ transparency: lit('70D') }, { id: 'default' }), ...props({ fillColor: solid('#EC8A01') }, { id: 'selection:selected' })],
    },
  };
  const rows = ['one', 'two', 'three'].map((g0) => ({ g0 }));
  test('as many tiles as the file says share the width, without a header', async () => {
    await show(tiles, rows);
    const tile = await screen.findByRole('button', { name: 'one' });
    expect(tile.style.borderRadius).toBe('14px');
    expect(tile.parentElement!.style.gridAutoColumns).toContain('/ 2');
    expect(tile.parentElement!.style.gridAutoColumns).toContain('5ch'); // never narrower than its longest word
    expect(screen.queryByText('c')).toBeNull();
  });
  test('the ones that do not fit are reached with an arrow', async () => {
    await show(tiles, rows);
    await screen.findByRole('button', { name: 'one' });
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });
});

describe('pictures, shapes and buttons', () => {
  test('a picture stored in the report is shown', async () => {
    const { container } = await show({ visualType: 'image', objects: { image: props({ sourceFile: picture('bg.png'), fit: lit("'Stretch'"), cornerRadius: lit('16L') }) } });
    await waitFor(() => expect(container.querySelector('img')?.src).toMatch(/^data:image\/png/));
    expect(container.querySelector('img')!.style.objectFit).toBe('fill');
  });
  test('a page shows the picture behind it', async () => {
    const { container } = await show({ visualType: 'textbox' }, [], { page: { objects: { background: props({ image: picture('bg.png') }) } } });
    await waitFor(() => expect(container.querySelector('.canvas > img')).toBeTruthy());
  });
  test('a button has its fill, its corners and its words', async () => {
    const { container } = await show({ visualType: 'actionButton', objects: {
      icon: props({ shapeType: lit("'blank'") }, { id: 'default' }), shape: props({ roundEdge: lit('15L') }, { id: 'default' }),
      fill: props({ fillColor: solid('#EC8A01'), transparency: lit('18D') }, { id: 'default' }), text: props({ show: lit('true'), text: lit("'Overview'") }),
    } });
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(container.querySelector<HTMLElement>('.odx-pbi-element')!.style.background).toBe('rgba(236, 138, 1, 0.82)');
  });
  test('a shape this app cannot draw says so', async () => {
    await show({ visualType: 'shape', objects: { shape: props({ tileShape: lit("'speechbubbleRectangle'") }) } });
    expect(screen.getByText(/shape speechbubbleRectangle/)).toBeTruthy();
  });
});

describe('charts', () => {
  const axes = { categoryAxis: props({ showAxisTitle: lit('true') }), valueAxis: props({ showAxisTitle: lit('true') }) };
  test('the axes are named when the file asks for it', async () => {
    await show({ visualType: 'clusteredColumnChart', query: roles({ Category: [C('c')], Y: [M('A')] }), objects: axes }, [{ g0: 'x', 't.A': 5 }]);
    const o = await lastOption();
    expect([o.xAxis.name, o.yAxis.name]).toEqual(['c', 'A']);
    expect(o.yAxis.nameLocation).toBe('middle');
  });
  test('and not when it does not', async () => {
    await show({ visualType: 'clusteredColumnChart', query: roles({ Category: [C('c')], Y: [M('A')] }) }, [{ g0: 'x', 't.A': 5 }]);
    expect((await lastOption()).xAxis.name).toBeUndefined();
  });
  test('every category is named when all the names fit, and only then', async () => {
    const chart = (width: number) => show({ visualType: 'columnChart', query: roles({ Category: [C('c')], Y: [M('A')] }) }, ['Engineering', 'Sales'].map((g0) => ({ g0, 't.A': 5 })), { top: { position: { x: 0, y: 0, width, height: 200 } } });
    await chart(400);
    expect((await lastOption()).xAxis.axisLabel.interval).toBe(0);
    cleanup(); drawn.options.length = 0;
    await chart(120);
    expect((await lastOption()).xAxis.axisLabel.interval).toBeUndefined();
  });
  test('the chart library is given what hides labels that overlap', async () => {
    const { use } = await import('echarts/core');
    const { LabelLayout } = await import('echarts/features');
    expect(vi.mocked(use).mock.calls.flat(2)).toContain(LabelLayout);
  });
  test('each line has its own style, and its name at its end', async () => {
    await show({
      visualType: 'lineChart', query: roles({ Category: [C('c')], Y: [M('A'), M('B')] }),
      objects: {
        lineStyles: [...props({ strokeWidth: lit('2D') }), ...props({ lineStyle: lit("'dashed'"), showMarker: lit('true') }, { metadata: 't.B' })],
        seriesLabels: props({ show: lit('true') }),
      },
    }, [{ g0: 'x', 't.A': 5, 't.B': 6 }, { g0: 'y', 't.A': 5, 't.B': 6 }]);
    const [a, b] = (await lastOption()).series;
    expect([a.lineStyle.width, a.lineStyle.type, a.showSymbol]).toEqual([2, 'solid', false]);
    expect([b.lineStyle.width, b.lineStyle.type, b.showSymbol]).toEqual([2, 'dashed', true]);
    expect(b.endLabel.show).toBe(true);
  });
  test('a stack carries its total when the file asks for it', async () => {
    await show({
      visualType: 'columnChart', query: roles({ Category: [C('c')], Y: [M('A'), M('B')] }), objects: { totals: props({ show: lit('true') }) },
    }, [{ g0: 'x', 't.A': 5, 't.B': 6 }]);
    const total = (await lastOption()).series.at(-1);
    expect(total.data).toEqual([11]);
    expect(total.label.opacity).toBe(1); // it would take the opacity of the point it hangs on
    expect(total.label.formatter({ dataIndex: 0 })).toBe('11');
  });
  test('a label that is higher than its part of the stack is left out', async () => {
    await show({ visualType: 'columnChart', query: roles({ Category: [C('c')], Y: [M('A'), M('B')] }), objects: { labels: props({ show: lit('true') }) } }, [{ g0: 'x', 't.A': 5, 't.B': 6 }]);
    const { labelLayout } = (await lastOption()).series[0];
    const at = (height: number) => labelLayout({ rect: { width: 40, height }, labelRect: { width: 20, height: 12 } });
    expect(at(30)).not.toHaveProperty('x');
    expect(at(8).x).toBeLessThan(0);
  });
  test('the points of a scatter chart are coloured by the legend and sized by the size', async () => {
    await show({
      visualType: 'scatterChart', query: roles({ Category: [C('c')], Series: [C('s')], X: [M('A')], Y: [M('B')], Size: [M('C')] }),
      objects: { dataPoint: props({ fill: solid('#4A2C0C') }, { data: [{ scopeId: { Comparison: { ComparisonKind: 0, Left: C('s').field, Right: { Literal: { Value: "'S1'" } } } } }] }) },
    }, [{ g0: 'x', g1: 'S1', 't.A': 1, 't.B': 2, 't.C': 100 }, { g0: 'y', g1: 'S2', 't.A': 3, 't.B': 4, 't.C': 25 }]);
    const o = await lastOption();
    expect(o.legend.data).toEqual(['S1', 'S2']);
    const [p, q] = o.series[0].data;
    expect(p.itemStyle.color).toBe('#4A2C0C');
    expect(q.itemStyle.color).not.toBe('#4A2C0C');
    expect(p.symbolSize / q.symbolSize).toBeCloseTo(2);
  });
});

describe('tables', () => {
  const byText = { Conditional: { Cases: [{
    Condition: { Comparison: { ComparisonKind: 0, Left: { Aggregation: { Expression: C('s').field, Function: 3 } }, Right: { Literal: { Value: "'bad'" } } } }, Value: { Literal: { Value: "'#F9DFBA'" } },
  }] } };
  test('a rule about a text colours the cells of its rows', async () => {
    await show({
      visualType: 'tableEx', query: roles({ Values: [C('c'), C('s')] }),
      objects: { values: props({ backColor: { solid: { color: { expr: byText } } } }, { data: [{ dataViewWildcard: { matchingOption: 1 } }], metadata: 't.c' }) },
    }, [{ g0: 'x', g1: 'good' }, { g0: 'y', g1: 'bad' }]);
    expect((await screen.findByText('y')).style.backgroundColor).toBe('rgb(249, 223, 186)');
    expect(screen.getByText('x').style.backgroundColor).toBe('');
  });
  test('numbers stand on the right', async () => {
    await show({ visualType: 'tableEx', query: roles({ Values: [C('c'), C('n')] }) }, [{ g0: 'x', g1: 7 }]);
    expect((await screen.findByText('7')).style.textAlign).toBe('right');
    expect(screen.getByText('x').style.textAlign).toBe('left');
  });
  test('a picture kept at a web address is not fetched: its place says so', async () => {
    const { container } = await show({ visualType: 'tableEx', query: roles({ Values: [C('photo'), C('c')] }) }, [{ g0: 'https://pictures.example/1', g1: 'x' }]);
    await screen.findByText('x');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByText('https://pictures.example/1')).toBeNull();
    expect(screen.getByTitle(/Pictures from web addresses are not loaded/)).toBeTruthy();
  });
});

test('the handles of a selected visual are whole, and its content stays inside', async () => {
  const { container } = await show({ visualType: 'textbox' }, [], { editing: true });
  const frame = container.querySelector<HTMLElement>('[data-visual="v"]')!;
  expect(frame.querySelectorAll('[data-handle]')).toHaveLength(8);
  expect(frame.style.overflow).toBe('visible');
  expect(frame.querySelector<HTMLElement>('.odx-visual-body')!.style.overflow).toBe('hidden');
  fireEvent.click(frame);
});

describe('a report in the colours of a company', () => {
  test('a card writes a value below ten thousand whole, a larger one shortened', async () => {
    const card = { visualType: 'card', query: roles({ Values: [M('A')] }) };
    await show(card, [{ 't.A': 2016 }]);
    await screen.findByText('2016');
    cleanup();
    await show(card, [{ 't.A': 38277 }]);
    await screen.findByText('38.3K');
  });
  test('the box of a dropdown has its own colour', async () => {
    const look = { data: props({ mode: lit("'Dropdown'") }), items: props({ fontColor: solid('#111111'), background: solid('#FFEEDD') }) };
    await show({ visualType: 'slicer', query: roles({ Values: [C('c')] }), objects: look }, [{ g0: 'x' }]);
    expect((await screen.findByRole('button', { name: 'c: All' })).style.background).toBe('rgb(255, 238, 221)');
  });
  test('a series named by a whole number has its colour, and the legend stands where the file says', async () => {
    const year = { data: [{ scopeId: { Comparison: { ComparisonKind: 0, Left: C('n').field, Right: { Literal: { Value: '2025L' } } } } }] };
    await show({
      visualType: 'lineChart', query: roles({ Category: [C('c')], Y: [M('A')], Series: [C('n')] }),
      objects: { dataPoint: props({ fill: solid('#A7B4C6') }, year), legend: props({ position: lit("'TopRight'"), labelColor: solid('#64748B') }) },
    }, [{ g0: 'x', g1: 2025, 't.A': 1 }]);
    const o = await lastOption();
    expect(o.series.map((x: any) => x.color)[0]).toBe('#A7B4C6');
    expect(o.legend).toMatchObject({ top: 0, right: 0, textStyle: { color: '#64748B' } });
    expect(o.grid.top).toBeGreaterThan(28);
  });
  test('the rows of a table take turns in two colours, and the total has its own', async () => {
    const values = props({ fontColorPrimary: solid('#111111'), backColorPrimary: solid('#FFFFFF'), fontColorSecondary: solid('#222222'), backColorSecondary: solid('#EEEEEE') });
    const total = props({ fontColor: solid('#000099'), backColor: solid('#DDFFDD') });
    for (const visual of [
      { visualType: 'tableEx', query: roles({ Values: [C('c'), M('A')] }), objects: { values, total } },
      { visualType: 'pivotTable', query: roles({ Rows: [C('c')], Values: [M('A')] }), objects: { values, rowTotal: total } },
    ]) {
      await show(visual, [{ g0: 'x', 't.A': 1 }, { g0: 'y', 't.A': 2 }]);
      const row = async (t: string) => (await screen.findByText(t)).closest('tr')!.style;
      expect([(await row('x')).background, (await row('y')).background]).toEqual(['rgb(255, 255, 255)', 'rgb(238, 238, 238)']);
      expect((await row('y')).color).toBe('rgb(34, 34, 34)');
      cleanup();
    }
  });
});
