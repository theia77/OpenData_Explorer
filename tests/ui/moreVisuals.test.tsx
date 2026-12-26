// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as echarts from 'echarts/core';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addField, addVisual, type BuilderVisualType } from '../../src/builder/report';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { averageInfluences, shareInfluences } from '../../src/query/influencers';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
import { ReportView } from '../../src/ui/ReportView';
import { choose, splitBy } from '../../src/ui/visuals/DecompositionTree';
import { gaugeScale } from '../../src/ui/visuals/GaugeChart';
import { narrate } from '../../src/ui/visuals/Narrative';
import { ribbonParts } from '../../src/ui/visuals/Ribbon';
import { squarify } from '../../src/ui/visuals/squarify';
import { waterfallSteps } from '../../src/ui/visuals/Waterfall';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => {
  vi.mocked(echarts.init).mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); while (engines.length) await engines.pop()!.close(); });

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}
const ROWS = 'region,product,sold\nNorth,Tea,50\nNorth,Milk,10\nSouth,Tea,20\nSouth,Milk,15\nEast,Green tea,5\n';
type Spec = [BuilderVisualType, Record<string, string[]>];
/** The visuals on a page over a small table of sales; gives their names. */
async function page(visuals: Spec[], csv = ROWS): Promise<string[]> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(csv));
  const model = datasetModel(ds);
  const names = visuals.map(([type, wells]) => {
    const a = addVisual(ds.report, 'page1', type);
    ds.report = a.report;
    for (const [role, fields] of Object.entries(wells)) for (const name of fields) ds.report = addField(ds.report, a.visual, role, { kind: 'column', table: 'sales', name }, model);
    return a.visual;
  });
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  return names;
}
const on = (v: string) => document.querySelector<HTMLElement>(`.odx-shell__stage [data-visual="${v}"]`)!;
const option = async () => {
  await waitFor(() => expect(vi.mocked(echarts.init).mock.results.at(-1)?.value.setOption).toHaveBeenCalled());
  return vi.mocked(echarts.init).mock.results.at(-1)!.value.setOption.mock.calls.at(-1)[0];
};

describe('what the drawings are worked out from', () => {
  test('ribbonsPutTheLargestOnTop', () => {
    const p = ribbonParts([{ values: [5, 1] }, { values: [2, 3] }, { values: [null, 3] }])!;
    expect(p[0]).toEqual([{ from: 2, to: 7, rank: 1 }, { from: 0, to: 1, rank: 3 }]);
    expect(p[1]).toEqual([{ from: 0, to: 2, rank: 2 }, { from: 4, to: 7, rank: 1 }]);
    expect(p[2][0]).toBeUndefined();
    expect(ribbonParts([{ values: [-1] }])).toBeUndefined();
  });
  test('waterfallStepsStartWhereTheLastEnded', () => {
    expect(waterfallSteps([10, -15, null])).toEqual([
      { from: 0, to: 10, kind: 0 }, { from: 10, to: -5, kind: 1 }, { from: -5, to: -5, kind: 0 }, { from: 0, to: -5, kind: 2 },
    ]);
  });
  test('treemapTilesFillTheBoxInProportion', () => {
    const values = [40, 25, 15, 10, 6, 4];
    const tiles = squarify(values, { x: 10, y: 20, width: 300, height: 100 });
    tiles.forEach((t, i) => {
      expect(t.width * t.height).toBeCloseTo(values[i] * 300, 6);
      expect(t.x).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(t.x + t.width).toBeLessThanOrEqual(310 + 1e-6);
      expect(t.y + t.height).toBeLessThanOrEqual(120 + 1e-6);
      for (const u of tiles.slice(0, i)) {
        const apart = u.x + u.width <= t.x + 1e-6 || t.x + t.width <= u.x + 1e-6 || u.y + u.height <= t.y + 1e-6 || t.y + t.height <= u.y + 1e-6;
        expect(apart).toBe(true);
      }
    });
    expect(squarify([], { x: 0, y: 0, width: 1, height: 1 })).toEqual([]);
  });
  test('gaugeScales', () => {
    expect(gaugeScale(50, undefined, undefined)).toEqual({ min: 0, max: 100 });
    expect(gaugeScale(-5, undefined, undefined)).toEqual({ min: -10, max: 0 });
    expect(gaugeScale(0, undefined, undefined)).toEqual({ min: 0, max: 1 });
    expect(gaugeScale(5, 10, 10)).toBeUndefined();
  });
  test('sharesThatStandOut', () => {
    const found = shareInfluences('region', [
      { group: 'North', hit: true, n: 80 }, { group: 'north', hit: false, n: 20 },
      { group: 'South', hit: true, n: 20 }, { group: 'South', hit: false, n: 80 },
      { group: 'Tiny', hit: true, n: 5 },
    ]);
    expect(found.length).toBe(1);
    expect(found[0]).toMatchObject({ value: 'North', rows: 100, inside: 0.8 });
    expect(found[0].effect).toBeCloseTo(0.8 / (25 / 105), 9);
    // 6 of 10 against 5 of 10 is a difference chance often makes.
    expect(shareInfluences('x', [{ group: 'a', hit: true, n: 6 }, { group: 'a', hit: false, n: 4 }, { group: 'b', hit: true, n: 5 }, { group: 'b', hit: false, n: 5 }])).toEqual([]);
    expect(shareInfluences('x', [{ group: 'a', hit: true, n: 20 }, { group: 'b', hit: false, n: 20 }])[0].effect).toBe(Infinity);
  });
  test('averagesAgainstTheOtherRows', () => {
    const found = averageInfluences('x', [{ group: 'a', mean: 10, n: 10 }, { group: 'b', mean: 4, n: 20 }, { group: 'c', mean: 1, n: 10 }]);
    expect(found.map((f) => [f.value, f.outside, f.effect])).toEqual([['a', 3, 7], ['b', 5.5, -1.5], ['c', 6, -5]]);
  });
  test('sentencesClaimOnlyWhatIsThere', () => {
    const p = (name: string, value: number) => ({ name, value, text: String(value) });
    const total = { text: '10', value: 10 };
    expect(narrate({ what: 'Sales', by: 'Region', total, adds: true, count: '3', points: [p('N', 6), p('S', 3), p('E', 1)] })).toEqual([
      'Sales is 10 in total, across 3 values of Region.', 'N is highest at 6 (60.0% of the total), followed by S at 3 (30.0% of the total).', 'E is lowest at 1 (10.0% of the total).',
    ]);
    // An average has no parts, and a tie has no winner.
    expect(narrate({ what: 'Average', by: 'Region', total, adds: false, count: '3', points: [p('N', 6), p('S', 6), p('E', 1)] }).join(' ')).toBe('Average is 10 overall, across 3 values of Region. 2 share the highest value, 6. E is lowest at 1.');
    expect(narrate({ what: 'X', by: 'Day', adds: true, count: '2', points: [p('Feb', 4), p('Jan', 2)], inOrder: [p('Jan', 2), p('Feb', 4)] }).at(-1)).toBe('From Jan to Feb it rose from 2 to 4 (100.0%).');
  });
  test('aTreeKeepsWhatIsLeftOfAChange', () => {
    const f = (name: string) => ({ kind: 'column' as const, table: 't', name });
    const two = splitBy(choose(splitBy([], 0, f('a')), 0, 'x'), 1, f('b'));
    expect(two).toEqual([{ field: f('a'), picked: { value: 'x' } }, { field: f('b') }]);
    const three = splitBy(choose(two, 1, 'y'), 2, f('c'));
    expect(choose(three, 0, 'z')).toEqual([{ field: f('a'), picked: { value: 'z' } }, { field: f('b') }]);
  });
});

describe('on a page', () => {
  test('stackedAreas', async () => {
    await page([['hundredPercentStackedAreaChart', { Category: ['region'], Series: ['product'], Y: ['sold'] }]]);
    const o = await option();
    expect(o.yAxis.max).toBe(1);
    expect(new Set(o.series.map((s: { stack: string }) => s.stack))).toEqual(new Set(['all']));
    const at = (name: string) => o.series.find((s: { name: string }) => s.name === name);
    const north = o.xAxis.data.indexOf('North');
    expect(at('Tea').data[north]).toBeCloseTo(50 / 60, 9);
    expect(at('Tea').tooltip.valueFormatter(0, north)).toBe('50 (83.3%)');
  });
  test('aWaterfallEndsAtTheTotalAndRefusesAnAverage', async () => {
    const [v] = await page([['waterfallChart', { Category: ['region'], Y: ['sold'] }]]);
    const o = await option();
    expect(o.xAxis.data).toEqual(['East', 'North', 'South', 'Total']);
    expect(o.series[2].data.at(-1)).toEqual([3, 0, 100]);
    fireEvent.click(on(v));
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Sum of sold' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Average' }).catch(() => screen.getByRole('menuitem', { name: 'Average' })));
    await waitFor(() => expect(on(v).textContent).toContain("doesn't add up"));
  });
  test('funnelTreemapGaugeAndCards', async () => {
    const [funnel, tree, gauge, cards, rows] = await page([
      ['funnel', { Category: ['region'], Y: ['sold'] }], ['treemap', { Group: ['region'], Details: ['product'], Values: ['sold'] }],
      ['gauge', { Y: ['sold'] }], ['cardVisual', { Data: ['sold', 'region'] }], ['multiRowCard', { Values: ['region', 'sold'] }],
    ]);
    await waitFor(() => expect(within(on(funnel)).getAllByRole('button', { name: /: / }).map((b) => b.getAttribute('aria-label'))).toEqual(['North: 60', 'South: 35, 58.3% of North', 'East: 5, 8.3% of North']));
    await waitFor(() => expect(on(tree).querySelectorAll('.odx-treemap__tile').length).toBe(5));
    expect([...on(tree).querySelectorAll('.odx-treemap__group')].map((b) => b.textContent)).toEqual(['North', 'South', 'East']);
    await waitFor(() => expect(within(on(gauge)).getByRole('group', { name: 'Sum of sold: 100, from 0 to 200' })).toBeTruthy());
    await waitFor(() => expect([...on(cards).querySelectorAll('li')].map((x) => x.textContent)).toEqual(['100Sum of sold', '5Count of region']));
    await waitFor(() => expect([...on(rows).querySelectorAll('li')].map((x) => x.textContent)).toEqual(['EastRegion5Sum of sold', 'NorthRegion60Sum of sold', 'SouthRegion35Sum of sold'].map((t) => t.replace('Region', on(rows).querySelectorAll('.odx-rowcards__field span')[0].textContent!))));
    // A tile clicked filters the rest of the page.
    fireEvent.click(on(tree).querySelector('.odx-treemap__group')!);
    await waitFor(() => expect(within(on(gauge)).getByRole('group', { name: /^Sum of sold: 60,/ })).toBeTruthy());
  });
  test('buttonListAndTextSlicersFilterThePage', async () => {
    const [buttons, list, text, card] = await page([
      ['advancedSlicerVisual', { Values: ['region'] }], ['listSlicer', { Values: ['region'] }], ['textSlicer', { Values: ['product'] }], ['card', { Values: ['sold'] }],
    ]);
    const shows = (n: string) => waitFor(() => expect(on(card).querySelector('[data-role=callout]')?.textContent).toBe(n));
    await shows('100');
    const north = await waitFor(() => within(on(buttons)).getByRole('button', { name: 'North' }));
    fireEvent.click(north);
    await shows('60');
    fireEvent.click(await waitFor(() => within(on(buttons)).getByRole('button', { name: 'North' })));
    await shows('100');
    const row = (n: string) => waitFor(() => within(on(list)).getByRole('option', { name: n }));
    fireEvent.click(await row('South'));
    fireEvent.click(await row('East'));
    await shows('40');
    fireEvent.click(await row('South'));
    await shows('5');
    fireEvent.click(await row('East'));
    await shows('100');
    const box = await waitFor(() => within(on(text)).getByRole('textbox'));
    fireEvent.change(box, { target: { value: 'TEA' } });
    await new Promise((r) => setTimeout(r, 50));
    await shows('100');
    fireEvent.submit(box);
    await shows('75');
    fireEvent.click(await waitFor(() => within(on(text)).getByRole('button', { name: /^Clear/ })));
    await shows('100');
  });
  test('aTreeOpensStepByStep', async () => {
    const [v] = await page([['decompositionTreeVisual', { Analyze: ['sold'], ExplainBy: ['region', 'product'] }]]);
    const split = async (of: string, by: string) => {
      const s = await waitFor(() => within(on(v)).getByRole('combobox', { name: `Split ${of} by` }));
      const o = within(s).getAllByRole('option').find((x) => x.textContent!.toLowerCase() === by) as HTMLOptionElement;
      fireEvent.change(s, { target: { value: o.value } });
    };
    const column = (n: number) => [...on(v).querySelectorAll('.odx-tree__column')[n]?.querySelectorAll('li') ?? []].map((x) => x.querySelector('button')!.title);
    await split('Sum of sold', 'region');
    await waitFor(() => expect(column(1)).toEqual(['North: 60', 'South: 35', 'East: 5']));
    fireEvent.click(within(on(v)).getByTitle('South: 35'));
    await split('South', 'product');
    await waitFor(() => expect(column(2)).toEqual(['Tea: 20', 'Milk: 15']));
    fireEvent.click(within(on(v)).getByTitle('North: 60'));
    await waitFor(() => expect(column(2)).toEqual(['Tea: 50', 'Milk: 10']));
  });
  test('influencersAndNarrativeReadTheRows', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `${i < 30 ? 'North' : 'South'},${(i < 30 ? i < 24 : i < 36) ? 'Tea' : 'Milk'},${i < 30 ? 9 : 3}`);
    const [text, number, story] = await page([
      ['keyDriversVisual', { Target: ['product'], ExplainBy: ['region'] }], ['keyDriversVisual', { Target: ['sold'], ExplainBy: ['region'] }], ['aiNarratives', { Category: ['region'], Y: ['sold'] }],
    ], `region,product,sold\n${lines.join('\n')}\n`);
    await waitFor(() => expect(on(text).querySelectorAll('tbody tr').length).toBe(1));
    expect(on(text).querySelector('tbody')!.textContent).toContain('4.00x');
    expect(on(text).querySelector('tbody b')!.textContent).toBe('South');
    fireEvent.change(within(on(text)).getByRole('combobox'), { target: { value: '"Tea"' } });
    await waitFor(() => expect(on(text).querySelector('tbody b')!.textContent).toBe('North'));
    expect(on(text).querySelector('small')!.textContent).toBe('80.0% of 30 rows, 20.0% of the others');
    await waitFor(() => expect(on(number).querySelector('small')?.textContent).toBe('Average 9 in 30 rows, 3 in the others'));
    await waitFor(() => expect(on(story).querySelector('.odx-narrative')?.textContent).toContain('Sum of sold is 360 in total, across 2 values of'));
    expect(screen.queryByText(/Not supported yet/)).toBeNull();
  });
  test('yesAndNoCanBeCountedAndExplained', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `${i < 20 ? 'North' : 'South'},${i < 20 ? i < 15 : i < 25}`);
    const [card, why] = await page([['card', { Values: ['late'] }], ['keyDriversVisual', { Target: ['late'], ExplainBy: ['region'] }]], `region,late\n${lines.join('\n')}\n`);
    await waitFor(() => expect(on(card).querySelector('[data-role=callout]')?.textContent).toBe('40'));
    await waitFor(() => expect(on(why).querySelector('tbody')?.textContent).toContain('3.00x'));
  });
  test('everyTypeIsInThePane', async () => {
    const [v] = await page([['card', { Values: ['sold'] }]]);
    expect(on(v)).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Visual types' })).getAllByRole('button').length).toBe(34);
  });
});
