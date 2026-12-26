import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { Model } from '../../src/model/types';
import type { Condition, FieldRef, Page, Report, Visual } from '../../src/report/types';
import { addMonths, bounds, isRange, rangeCondition, rangeOf, relativeDays, slicerCondition, slicerKey, slicerStyle, type Relative } from '../../src/query/slicer';
import { buildVisualQuery, type InteractionState } from '../../src/query/visualQuery';
import { emptyInteractionState, reduceInteraction } from '../../src/ui/interaction';
import { staleInteractions } from '../../src/ui/builder/useReportEditor';
import { addField, addFilter, addVisual, findVisual, newBuiltReport, setFilterCondition } from '../../src/builder/report';

const T = 's';
const col = (name: string, dataType: 'string' | 'int64' | 'dateTime') => ({ table: T, name, dataType, summarizeBy: 'none', isHidden: false });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'independent',
  tables: [{ name: T, columns: [col('day', 'dateTime'), col('shop', 'string'), col('n', 'int64')], measures: [], partitions: [] }],
  relationships: [], unsupported: [], docs: [],
};
const column = (name: string): FieldRef => ({ kind: 'column', table: T, name });
const total: FieldRef = { kind: 'aggregation', table: T, name: 'n', fn: 'sum' };
const mode = (m: string) => ({ data: [{ properties: { mode: { expr: { Literal: { Value: `'${m}'` } } } } }] });
const visual = (name: string, type: string, field: FieldRef, extra: Partial<Visual> = {}): Visual => ({
  name, type, x: 0, y: 0, z: 0, width: 100, height: 100, roles: { Values: [{ field, queryRef: field.name }] },
  sort: [], filters: [], objects: {}, vcObjects: {}, raw: {}, ...extra,
});
const rel = (dir: Relative['dir'], n: number, unit: Relative['unit']): Relative => ({ op: 'relative', dir, n, unit });

let engine: Awaited<ReturnType<typeof createNodeEngine>>;
beforeAll(async () => {
  engine = await createNodeEngine();
  await engine.exec('CREATE TABLE s (day TIMESTAMP, shop VARCHAR, n BIGINT)');
  // One row a power of two, so that a sum names its rows.
  await engine.exec(`INSERT INTO s VALUES ('2025-01-01','a',1), ('2025-01-31 00:00','a',2), ('2025-01-31 23:59:59','b',4), ('2025-02-01','b',8), (NULL,'c',16)`);
});
afterAll(async () => { await engine.close(); });

/** The card's sum with this slicer beside it. */
async function sumWith(field: string, style: string, condition: Condition | null, today?: string) {
  const card = visual('card', 'card', total);
  const slicer = visual('sl', 'slicer', column(field), { objects: mode(style) });
  const page: Page = { name: 'p', displayName: 'p', width: 1, height: 1, visuals: [card, slicer], filters: [] };
  const report: Report = { pages: [page], filters: [], theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} } };
  const state: InteractionState = { slicers: new Map(), filterOverrides: new Map([[slicerKey('sl'), condition]]), today };
  const spec = buildVisualQuery(report, page, card, model, state);
  if (!spec || 'unsupported' in spec) throw new Error(JSON.stringify(spec));
  const r = await new SqlEvaluator(engine, model).evaluate(spec.query);
  if ('unsupported' in r) throw new Error(r.reason);
  return Number(r.rows[0][spec.roles.Values[0].key]);
}

describe('ranges', () => {
  test('bothEndsCountTheLastDayWholeAndBlanksAreLeftOut', async () => {
    expect(await sumWith('day', 'Between', null)).toBe(31);
    expect(await sumWith('day', 'Between', rangeCondition({ from: '2025-01-31', to: '2025-01-31' }))).toBe(6);
    expect(await sumWith('day', 'Between', rangeCondition({ to: '2025-01-31' }))).toBe(7);
    expect(await sumWith('day', 'Between', rangeCondition({ from: '2025-01-31' }))).toBe(14);
    expect(await sumWith('n', 'Between', rangeCondition({ from: 2, to: 8 }))).toBe(14);
  });
  test('aRangeIsReadBackFromItsCondition', () => {
    for (const r of [{}, { from: '2025-01-05' }, { to: '2025-02-28' }, { from: '2025-01-05', to: '2025-02-28' }, { from: 1.5, to: 9 }]) {
      expect(rangeOf(rangeCondition(r))).toEqual(r);
    }
    expect(isRange({ op: 'and', left: { op: 'cmp', cmp: '>=', value: 1 }, right: { op: 'cmp', cmp: '<=', value: 2 } })).toBe(true);
    expect(isRange({ op: 'or', left: { op: 'cmp', cmp: '>=', value: 1 }, right: { op: 'cmp', cmp: '<=', value: 2 } })).toBe(false);
    expect(bounds([null, '2025-01-01 00:00:00', '2025-02-01 10:00:00'])).toEqual({ min: '2025-01-01', max: '2025-02-01' });
    expect(bounds([null])).toBeUndefined();
  });
  test('aStyleTheColumnCannotTakeIsAListAndIgnoresAKeptRange', () => {
    const v = visual('sl', 'slicer', column('shop'), { objects: mode('Between') });
    expect(slicerStyle(v, 'string')).toBe('list');
    expect(slicerStyle(visual('x', 'slicer', column('n'), { objects: mode('Relative') }), 'int64')).toBe('list');
    const s = { slicers: new Map(), filterOverrides: new Map([[slicerKey('sl'), rangeCondition({ from: 1 })]]) };
    expect(slicerCondition(v, 'string', s)).toBeNull();
    const relative = visual('sl', 'slicer', column('day'), { objects: mode('Relative') });
    expect(slicerCondition(relative, 'dateTime', s)).toBeNull();
  });
});

describe('relative dates', () => {
  test('periodsHaveTheRightFirstAndLastDay', () => {
    const today = '2025-03-31'; // a Monday
    const days = (r: Relative) => Object.values(relativeDays(r, today)).join(' ');
    expect(days(rel('last', 1, 'day'))).toBe('2025-03-31 2025-03-31');
    expect(days(rel('last', 7, 'day'))).toBe('2025-03-25 2025-03-31');
    expect(days(rel('next', 2, 'week'))).toBe('2025-03-31 2025-04-13');
    expect(days(rel('last', 1, 'month'))).toBe('2025-03-01 2025-03-31');
    expect(days(rel('this', 1, 'week'))).toBe('2025-03-30 2025-04-05');
    expect(days(rel('this', 1, 'month'))).toBe('2025-03-01 2025-03-31');
    expect(days(rel('this', 1, 'year'))).toBe('2025-01-01 2025-12-31');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-01-15', -1)).toBe('2024-12-15');
  });
  test('thePageFollowsToday', async () => {
    expect(await sumWith('day', 'Relative', rel('this', 1, 'month'), '2025-01-15')).toBe(7);
    expect(await sumWith('day', 'Relative', rel('this', 1, 'month'), '2025-02-15')).toBe(8);
    expect(await sumWith('day', 'Relative', rel('last', 2, 'day'), '2025-02-01')).toBe(14);
  });
});

test('aRangeIsSharedInItsSyncGroupAndGoesWithItsSlicer', () => {
  const page = (n: string): Page => ({
    name: n, displayName: n, width: 1, height: 1, filters: [],
    visuals: [visual(`sl${n}`, 'slicer', column('day'), { objects: mode('Between'), syncGroup: 'g' })],
  });
  const report: Report = { pages: [page('1'), page('2')], filters: [], theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} } };
  const c = rangeCondition({ from: '2025-01-05' });
  const s = reduceInteraction(emptyInteractionState(report), { type: 'filter', name: slicerKey('sl1'), condition: c });
  expect(s.filterOverrides.get(slicerKey('sl2'))).toEqual(c);
  expect(staleInteractions(report, report, s, model)).toEqual([]);
  const without: Report = { ...report, pages: [report.pages[0], { ...report.pages[1], visuals: [] }] };
  expect(staleInteractions(report, without, s, model)).toEqual([{ type: 'forgetFilter', name: slicerKey('sl2') }]);
});

test('aNewDateSlicerIsARangeAndATextSlicerAList', () => {
  const make = (f: string) => {
    const a = addVisual(newBuiltReport(), 'page1', 'slicer');
    return findVisual(addField(a.report, a.visual, 'Values', column(f), model), a.visual)!.visual;
  };
  expect(slicerStyle(make('day'), 'dateTime')).toBe('range');
  expect(slicerStyle(make('shop'), 'string')).toBe('list');
});

test('aFilterCanKeepTheTopFewOncePerVisual', async () => {
  const a = addVisual(newBuiltReport(), 'page1', 'clusteredBarChart');
  let r = addField(a.report, a.visual, 'Category', column('shop'), model);
  r = addField(r, a.visual, 'Y', column('n'), model);
  r = addFilter(r, { visual: a.visual }, column('shop'), model).report;
  r = addFilter(r, { visual: a.visual }, column('day'), model).report;
  r = addFilter(r, { page: 'page1' }, column('shop'), model).report;
  const [shop, day] = findVisual(r, a.visual)!.visual.filters;
  const top: Condition = { op: 'topn', n: 2, dir: 'top', by: total };
  const done = setFilterCondition(r, shop.name, top);
  const { page, visual: v } = findVisual(done, a.visual)!;
  const spec = buildVisualQuery(done, page, v, model, emptyInteractionState());
  if (!spec || 'unsupported' in spec) throw new Error(JSON.stringify(spec));
  const out = await new SqlEvaluator(engine, model).evaluate(spec.query);
  if ('unsupported' in out) throw new Error(out.reason);
  expect(out.rows.map((x) => x.g0).sort()).toEqual(['b', 'c']);
  expect(() => setFilterCondition(done, day.name, top)).toThrow('already');
  expect(() => setFilterCondition(r, shop.name, { ...top, n: 0 })).toThrow('whole number');
  expect(() => setFilterCondition(r, r.pages[0].filters[0].name, top)).toThrow('on a visual');
  expect(findVisual(setFilterCondition(done, shop.name, null), a.visual)!.visual.filters[0].condition).toBeNull();
});
