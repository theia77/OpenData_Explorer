import { describe, expect, test } from 'vitest';
import { loadReport, objectProp, parseLiteral } from '../../src/report/load';
import { memoryProjectFiles } from '../../src/project/files';
import { fixtureFiles } from '../helpers/fixtureFiles';

const DIR = 'tests/fixtures/flight/Flight_Delay_Diagnostic.Report';
const load = async () => loadReport(await fixtureFiles(DIR), '');

describe('loadReport', () => {
  test('referenceReportShape', async () => {
    const r = await load();
    expect(r.pages.map((p) => p.name)).toEqual(['overview', 'airlines_airports', 'delay_propagation']);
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
    const v = r.pages.find((p) => p.name === 'airlines_airports')!.visuals.find((x) => x.name === 'aa_airports_rate')!;
    expect(v.filters.map((f) => [f.field.name, f.condition])).toEqual([
      ['Total Flights', { op: 'cmp', cmp: '>=', value: 500 }],
      ['Airport Rank', { op: 'cmp', cmp: '<=', value: 8 }],
    ]);
    expect(v.roles.Category[0].field).toEqual({ kind: 'column', table: 'flights_dec2015_clean', name: 'ORIGIN_AIRPORT' });
    expect(v.sort).toEqual([{ field: { kind: 'measure', table: 'flights_dec2015_clean', name: 'Delay Rate' }, dir: 'desc' }]);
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
    expect(t.dataColors[0]).toBe('#2A78D6');
    expect(t.textClasses.callout.color).toBe('#0D366B');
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
  });
});
