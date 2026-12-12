import { describe, expect, test } from 'vitest';
import { autoTitle, friendlyName, newBuiltReport, projectionFor } from '../../src/builder/report';
import { suggestPage, type ColumnStats } from '../../src/builder/suggest';
import { columnStats } from '../../src/data/stats';
import type { Model } from '../../src/model/types';
import { createNodeEngine } from '../helpers/nodeEngine';

describe('friendlyName', () => {
  test.each([
    ['median_sale_price_usd', 'Median sale price (USD)'],
    ['median_ppsf_usd', 'Median price per sq ft (USD)'],
    ['pct_sold_above_list', '% sold above list'],
    ['homes_sold', 'Homes sold'],
    ['state', 'state'],
    ['Order ID', 'Order ID'],
    ['GDP', 'GDP'],
  ])('%s reads as %s', (raw, shown) => expect(friendlyName(raw)).toBe(shown));

  test('aFieldInAVisualUsesIt', () => {
    expect(projectionFor({ kind: 'aggregation', table: 't', name: 'median_sale_price_usd', fn: 'avg' }).displayName)
      .toBe('Average of median sale price (USD)');
    expect(projectionFor({ kind: 'column', table: 't', name: 'parent_metro' }).displayName).toBe('Parent metro');
    expect(projectionFor({ kind: 'column', table: 't', name: 'state' }).displayName).toBeUndefined();
  });
});

const col = (name: string, dataType: 'string' | 'int64' | 'double' | 'dateTime') => ({ table: 't', name, dataType, summarizeBy: 'none', isHidden: false });
const model = (cols: ReturnType<typeof col>[]): Model => ({
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [{ name: 't', columns: cols, measures: [], partitions: [] }], relationships: [], unsupported: [], docs: [],
});
const county = model([col('county', 'string'), col('state', 'string'), col('period_end', 'dateTime'),
  col('median_sale_price_usd', 'double'), col('median_ppsf_usd', 'double'), col('homes_sold', 'int64'), col('inventory', 'int64')]);
const stats: ColumnStats = { county: { distinct: 3000, topShare: 0 }, state: { distinct: 51, topShare: 0.08 }, period_end: { distinct: 26, topShare: 0.93 } };

const suggest = (m: Model, s: ColumnStats) => suggestPage(newBuiltReport(), 'page1', m, 't', s).pages[0].visuals;

describe('suggestPage', () => {
  test('cardsChartsAndATableThatFitThePageWithoutOverlapping', () => {
    const v = suggest(county, stats);
    expect(v.map((x) => x.type)).toEqual(['card', 'card', 'card', 'card', 'clusteredColumnChart', 'clusteredColumnChart', 'tableEx']);
    for (const a of v) {
      expect(a.x + a.width).toBeLessThanOrEqual(1280);
      expect(a.y + a.height).toBeLessThanOrEqual(720);
      for (const b of v) if (a !== b) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
    }
  });
  test('groupsByTheTextColumnWithFewValuesAndNeverAddsUpPrices', () => {
    const v = suggest(county, stats);
    expect(autoTitle(v[4])).toBe('Average of median sale price (USD) by state');
    expect(autoTitle(v[5])).toBe('Sum of homes sold by state');
  });
  test('noLineChartWhenOneDateHoldsMostRows', () => {
    expect(suggest(county, stats).some((v) => v.type === 'lineChart')).toBe(false);
  });
  test('aLineChartWhenTheRowsSpreadOverDates', () => {
    const v = suggest(county, { ...stats, period_end: { distinct: 26, topShare: 0.05 } });
    expect(v.map((x) => x.type)).toContain('lineChart');
  });
  test('nothingButATableForTextOnlyData', () => {
    expect(suggest(model([col('county', 'string')]), stats).map((x) => x.type)).toEqual(['tableEx']);
  });
});

describe('columnStats', () => {
  test('countsDifferentValuesAndTheShareOfTheCommonestOne', async () => {
    const engine = await createNodeEngine();
    await engine.exec(`CREATE TABLE "my t" AS SELECT * FROM (VALUES ('a'), ('a'), ('a'), ('b')) v("x y")`);
    expect(await columnStats(engine, 'my t', ['x y'])).toEqual({ 'x y': { distinct: 2, topShare: 0.75 } });
    await engine.close();
  });
});
