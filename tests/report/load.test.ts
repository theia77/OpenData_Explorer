import { describe, expect, test } from 'vitest';
import { AGG_FNS, loadReport, objectProp, parseLiteral } from '../../src/report/load';
import { memoryProjectFiles } from '../../src/project/files';
import { fixtureFiles } from '../helpers/fixtureFiles';

const DIR = 'tests/fixtures/parcel/Parcel_Delay_Report.Report';
const load = async () => loadReport(await fixtureFiles(DIR), '');

describe('loadReport', () => {
  test('referenceReportShape', async () => {
    const r = await load();
    expect(r.pages.map((p) => p.name)).toEqual(['overview', 'carriers_depots', 'delay_propagation']);
    const visuals = r.pages.flatMap((p) => p.visuals);
    expect(visuals).toHaveLength(31);
    const counts: Record<string, number> = {};
    for (const v of visuals) counts[v.type] = (counts[v.type] ?? 0) + 1;
    expect(counts).toEqual({
      slicer: 9, card: 9, clusteredBarChart: 4, textbox: 4, lineChart: 3, clusteredColumnChart: 1, tableEx: 1,
    });
    expect([r.pages[0].width, r.pages[0].height]).toEqual([1280, 720]);
    expect(visuals.find((v) => v.type === 'textbox')!.roles).toEqual({});
  });

  test('parsesMeasureFilters', async () => {
    const r = await load();
    const v = r.pages.find((p) => p.name === 'carriers_depots')!.visuals.find((x) => x.name === 'cd_depots_rate')!;
    expect(v.filters.map((f) => [f.field.name, f.condition])).toEqual([
      ['Total Parcels', { op: 'cmp', cmp: '>=', value: 500 }],
      ['Depot Rank', { op: 'cmp', cmp: '<=', value: 8 }],
    ]);
    expect(v.roles.Category[0].field).toEqual({ kind: 'column', table: 'parcels', name: 'ORIGIN_DEPOT' });
    expect(v.sort).toEqual([{ field: { kind: 'measure', table: 'parcels', name: 'Delay Rate' }, dir: 'desc' }]);
    expect(v.x).toBe(646);
    expect(objectProp(v.vcObjects, 'border', 'radius')).toBe(6);
    expect(objectProp(v.vcObjects, 'title', 'fontColor')).toBe('#1F2328');
    expect(objectProp(v.vcObjects, 'nope', 'x')).toBeUndefined();
  });

  test('parsesLiterals', () => {
    expect(parseLiteral('500L')).toBe(500);
    expect(parseLiteral('24D')).toBe(24);
    expect(parseLiteral('1.5M')).toBe(1.5);
    expect(parseLiteral("'x'")).toBe('x');
    expect(parseLiteral("'it''s'")).toBe("it's");
    expect(parseLiteral('true')).toBe(true);
    expect(parseLiteral('null')).toBeNull();
    expect(parseLiteral("datetime'2015-12-01T00:00:00'")).toBe('2015-12-01T00:00:00');
  });

  test('mergesTheme', async () => {
    const t = (await load()).theme;
    expect(t.dataColors[0]).toBe('#0F766E');
    expect(t.textClasses.callout.color).toBe('#134E4A');
    expect(t.textClasses.callout.fontFace).toBe('Segoe UI Semibold');
  });

  test('unknownFilterKeptAsUnsupported', async () => {
    const col = (p: string) => ({ Column: { Expression: { SourceRef: { Entity: 'T' } }, Property: p } });
    const visual = {
      name: 'v1', position: { x: 1, y: 2, z: 3, width: 4, height: 5 },
      visual: { visualType: 'card', query: { queryState: { Values: { projections: [
        { field: { Aggregation: { Expression: col('a'), Function: 99 } }, queryRef: 'x' },
      ] } } } },
      filterConfig: { filters: [
        { name: 'f1', field: col('a'), filter: { From: [{ Name: 'f', Entity: 'T', Type: 0 }], Where: [{ Condition: { Between: {} } }] } },
        { name: 'f2', field: col('a') },
        { name: 'f3', field: col('a'), filter: { From: [{ Name: 'f', Entity: 'T' }], Where: [{ Condition: { Not: { Expression: { In: {
          Expressions: [{ Column: { Expression: { SourceRef: { Source: 'f' } }, Property: 'a' } }],
          Values: [[{ Literal: { Value: "'A'" } }], [{ Literal: { Value: "'B'" } }]] } } } } }] } },
      ] },
    };
    const files = memoryProjectFiles({
      'R/definition/report.json': '{}',
      'R/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p'] }),
      'R/definition/pages/p/page.json': JSON.stringify({ name: 'p', displayName: 'P', width: 100, height: 50 }),
      'R/definition/pages/p/visuals/v1/visual.json': JSON.stringify(visual),
    });
    const r = await loadReport(files, 'R');
    const v = r.pages[0].visuals[0];
    expect(v.filters[0]).toMatchObject({ name: 'f1', condition: null, unsupported: 'Between' });
    expect(v.filters[1]).toEqual({ name: 'f2', field: { kind: 'column', table: 'T', name: 'a' }, condition: null });
    expect(v.filters[2].condition).toEqual({ op: 'not', of: { op: 'in', values: ['A', 'B'] } });
    expect(v.roles.Values[0].unsupported).toBe('Aggregation.Function=99');
    expect(r.theme.dataColors).toEqual([]);
    expect(r.pages[0].visualInteractions).toBeUndefined();
  });

  test('parsesVisualInteractions', async () => {
    const files = memoryProjectFiles({
      'R/definition/report.json': '{}',
      'R/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p'] }),
      'R/definition/pages/p/page.json': JSON.stringify({
        name: 'p', visualInteractions: [{ source: 's1', target: 'c1', type: 'NoFilter' }],
      }),
    });
    const r = await loadReport(files, 'R');
    expect(r.pages[0].visualInteractions).toEqual([{ source: 's1', target: 'c1', type: 'NoFilter' }]);
  });

  test('parsesSlicerSyncGroup', async () => {
    const r = await load();
    const slicer = (page: string, name: string) => r.pages.find((p) => p.name === page)!.visuals.find((v) => v.name === name)!;
    expect(slicer('overview', 'overview_slicer_carrier').syncGroup).toBe('Carrier');
    expect(slicer('delay_propagation', 'delay_propagation_slicer_day').syncGroup).toBe('Day');
    expect(slicer('overview', 'overview_kpi_rate').syncGroup).toBeUndefined();

    // Without filterChanges the group syncs no selection, so the slicer stays independent.
    const visual = (name: string, sync: object) => JSON.stringify({ name, position: {}, visual: { visualType: 'slicer', syncGroup: sync } });
    const files = memoryProjectFiles({
      'R/definition/report.json': '{}',
      'R/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p'] }),
      'R/definition/pages/p/page.json': JSON.stringify({ name: 'p' }),
      'R/definition/pages/p/visuals/a/visual.json': visual('a', { groupName: 'G', fieldChanges: true, filterChanges: false }),
      'R/definition/pages/p/visuals/b/visual.json': visual('b', { groupName: 'G', fieldChanges: true }),
    });
    const own = await loadReport(files, 'R');
    expect(own.pages[0].visuals.map((v) => v.syncGroup)).toEqual([undefined, undefined]);
  });
});

describe('unsupported propagation', () => {
  const col = (p: string, src: Record<string, string> = { Entity: 'T' }) => ({ Column: { Expression: { SourceRef: src }, Property: p } });
  const lit = (v: string) => ({ Literal: { Value: v } });
  const run = async (visualExtra: object) => {
    const visual = { name: 'v', position: {}, visual: { visualType: 'card', query: (visualExtra as any).query ?? {} }, filterConfig: (visualExtra as any).filterConfig };
    const files = memoryProjectFiles({
      'R/definition/report.json': '{}',
      'R/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p'] }),
      'R/definition/pages/p/page.json': JSON.stringify({ name: 'p' }),
      'R/definition/pages/p/visuals/v/visual.json': JSON.stringify(visual),
    });
    return (await loadReport(files, 'R')).pages[0].visuals[0];
  };
  const filt = (where: unknown[], from: unknown[] = [{ Name: 'f', Entity: 'T' }]) => ({
    filterConfig: { filters: [{ name: 'x', field: col('a'), filter: { From: from, Where: where } }] },
  });
  const f = col('a', { Source: 'f' });
  const topn = (dir: number, top: unknown, sub: object = {}) => filt(
    [{ Condition: { In: { Expressions: [f], Table: { SourceRef: { Source: 's' } } } } }],
    [{ Name: 'f', Entity: 'T' }, { Name: 's', Expression: { Subquery: { Query: { Top: top, OrderBy: [{ Direction: dir, Expression: { Measure: { Expression: { SourceRef: { Entity: 'T' } }, Property: 'M' } } }], ...sub } } }, Type: 2 }],
  );

  test('topN directions, malformed and filtered', async () => {
    const cond = async (x: object) => (await run(x)).filters[0];
    expect((await cond(topn(2, 5))).condition).toEqual({ op: 'topn', n: 5, by: { kind: 'measure', table: 'T', name: 'M' }, dir: 'top' });
    expect((await cond(topn(1, 5))).condition).toMatchObject({ dir: 'bottom' });
    expect(await cond(topn(2, 'x'))).toMatchObject({ condition: null, unsupported: 'TopN' });
    expect(await cond(topn(2, 5, { Where: [{ Condition: {} }] }))).toMatchObject({ condition: null, unsupported: 'TopN with filter' });
  });

  test('unknown aggregation sort field flags the visual', async () => {
    const agg = { Aggregation: { Expression: col('a'), Function: 42 } };
    const v = await run({ query: { sortDefinition: { sort: [{ field: agg, direction: 'Ascending' }] } } });
    expect(v.unsupported).toMatch(/^sort field /);
    expect(v.sort).toEqual([]);
  });

  test('mismatched Comparison.Left and In.Expressions are unsupported', async () => {
    const cmp = (left: object) => filt([{ Condition: { Comparison: { ComparisonKind: 0, Left: left, Right: lit('1L') } } }]);
    expect((await run(cmp(col('other', { Source: 'f' })))).filters[0]).toMatchObject({ condition: null, unsupported: 'Comparison field mismatch' });
    expect((await run(cmp(col('A', { Source: 'f' })))).filters[0].condition).toMatchObject({ op: 'cmp' });
    const inn = filt([{ Condition: { In: { Expressions: [col('zzz', { Source: 'f' })], Values: [[lit("'a'")]] } } }]);
    expect((await run(inn)).filters[0]).toMatchObject({ condition: null, unsupported: 'In field mismatch' });
  });

  test('and/or mapping and unrecognised literal', async () => {
    const c = (k: number, v: string) => ({ Comparison: { ComparisonKind: k, Left: f, Right: lit(v) } });
    const v = await run(filt([{ Condition: { Or: { Left: { And: { Left: c(2, '1L'), Right: c(4, '9L') } }, Right: c(0, '100L') } } }]));
    expect(v.filters[0].condition).toEqual({
      op: 'or',
      left: { op: 'and', left: { op: 'cmp', cmp: '>=', value: 1 }, right: { op: 'cmp', cmp: '<=', value: 9 } },
      right: { op: 'cmp', cmp: '=', value: 100 },
    });
    const bad = await run(filt([{ Condition: c(0, "date'2015-12-01'") }]));
    expect(bad.filters[0].condition).toBeNull();
    expect(bad.filters[0].unsupported).toContain('literal');
  });

  test('filter on unsupported field keeps the flag', async () => {
    const v = await run({ filterConfig: { filters: [{ name: 'x', field: { Aggregation: { Expression: col('a'), Function: 42 } } }] } });
    expect(v.filters[0].unsupported).toBe('Aggregation.Function=42');
    expect(v.filters[0].condition).toBeNull();
  });
});

test('visualGroupsLoadAsGroupContainers', async () => {
  const files = memoryProjectFiles({
    'R/definition/report.json': '{}',
    'R/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p'] }),
    'R/definition/pages/p/page.json': JSON.stringify({ name: 'p' }),
    'R/definition/pages/p/visuals/g/visual.json': JSON.stringify({ name: 'g', position: {}, visualGroup: { displayName: 'G', groupMode: 'ScaleMode' }, isHidden: true }),
    'R/definition/pages/p/visuals/c/visual.json': JSON.stringify({ name: 'c', position: {}, parentGroupName: 'g', visual: { visualType: 'card' } }),
  });
  const [g, c] = (await loadReport(files, 'R')).pages[0].visuals.sort((a, b) => a.name.localeCompare(b.name)).reverse();
  expect(g.type).toBe('visualGroup');
  expect(c.parentGroupName).toBe('g');
});

describe('saved slicer selections', () => {
  const field = { Column: { Expression: { SourceRef: { Source: 't' } }, Property: 'c' } };
  const values = (vs: string[]) => vs.map((v) => [{ Literal: { Value: `'${v}'` } }]);
  const saved = (condition: object) => ({
    general: [{ properties: { filter: { filter: { Version: 2, From: [{ Name: 't', Entity: 'T', Type: 0 }], Where: [{ Condition: condition }] } } } }],
  });
  const slicer = (name: string, objects: object, syncGroup?: string) => ({
    name, position: {},
    visual: {
      visualType: 'slicer', objects,
      query: { queryState: { Values: { projections: [{ field: { Column: { Expression: { SourceRef: { Entity: 'T' } }, Property: 'c' } }, queryRef: 'T.c' }] } } },
      ...(syncGroup ? { syncGroup: { groupName: syncGroup, filterChanges: true } } : {}),
    },
  });
  const card = (name: string) => ({ name, position: {}, visual: { visualType: 'card' } });
  const textbox = (name: string) => ({ name, position: {}, visual: { visualType: 'textbox' } });
  const reportOf = async (pages: Record<string, object[]>) => {
    const entries: Record<string, string> = {
      'R/definition/report.json': '{}',
      'R/definition/pages/pages.json': JSON.stringify({ pageOrder: Object.keys(pages) }),
    };
    for (const [p, visuals] of Object.entries(pages)) {
      entries[`R/definition/pages/${p}/page.json`] = JSON.stringify({ name: p });
      for (const v of visuals as { name: string }[]) entries[`R/definition/pages/${p}/visuals/${v.name}/visual.json`] = JSON.stringify(v);
    }
    return loadReport(memoryProjectFiles(entries), 'R');
  };
  const byName = (r: Awaited<ReturnType<typeof reportOf>>, name: string) => r.pages.flatMap((p) => p.visuals).find((v) => v.name === name)!;

  test('savedInListBecomesTheSlicerSelection', async () => {
    const r = await reportOf({ p: [slicer('s', saved({ In: { Expressions: [field], Values: values(['X', 'Y']) } })), card('c')] });
    expect(byName(r, 's').savedSelection).toEqual(['X', 'Y']);
    expect(byName(r, 's').unsupported).toBeUndefined();
    expect(byName(r, 'c').unsupported).toBeUndefined();
  });

  test('unmappableSavedSelectionMakesPageAndSyncPagesUnsupported', async () => {
    const notIn = saved({ Not: { Expression: { In: { Expressions: [field], Values: values(['X']) } } } });
    const r = await reportOf({
      p: [slicer('s', notIn, 'G'), card('c1'), textbox('t1')],
      q: [slicer('s2', {}, 'G'), card('c2')],
      other: [card('c3')],
    });
    expect(byName(r, 's').unsupported).toMatch(/saved slicer selection/);
    expect(byName(r, 'c1').unsupported).toBe('saved slicer selection');
    expect(byName(r, 's2').unsupported).toBe('saved slicer selection');
    expect(byName(r, 'c2').unsupported).toBe('saved slicer selection');
    expect(byName(r, 't1').unsupported).toBeUndefined();
    expect(byName(r, 'c3').unsupported).toBeUndefined();
  });
});

test('aggregationCodesAreThoseOfMicrosoftsSchema', () => {
  expect(AGG_FNS).toEqual({ 0: 'sum', 1: 'avg', 2: 'distinctcount', 3: 'min', 4: 'max', 5: 'count', 6: 'median' });
});
