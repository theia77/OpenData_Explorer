import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createWasmEngine } from '../helpers/wasmEngine';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { Model } from '../../src/model/types';

// Every day of 2023 to 2025 sells 1, and 2024-02-29 sells 1000 more: so sums count days and show the leap day.
const col = (table: string, name: string, dataType: 'dateTime' | 'int64' | 'string') => ({ table, name, dataType, summarizeBy: 'none', isHidden: false });
const MEASURES: Record<string, string> = {
  Sales: 'SUM(f[n])',
  YTD: 'TOTALYTD([Sales], cal[d])',
  QTD: 'TOTALQTD([Sales], cal[d])',
  MTD: 'CALCULATE([Sales], DATESMTD(cal[d]))',
  LY: 'CALCULATE([Sales], SAMEPERIODLASTYEAR(cal[d]))',
  PM: 'CALCULATE([Sales], DATEADD(cal[d], -1, MONTH))',
  PD: 'CALCULATE([Sales], DATEADD(cal[d], -1, DAY))',
  LYTD: 'CALCULATE([Sales], DATESYTD(SAMEPERIODLASTYEAR(cal[d])))',
  Growth: 'DIVIDE([Sales] - [LY], [LY])',
  OnFact: 'TOTALYTD([Sales], f[day])',
};
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [
    { name: 'f', columns: [col('f', 'day', 'dateTime'), col('f', 'shop', 'string'), col('f', 'n', 'int64')], partitions: [],
      measures: Object.entries(MEASURES).map(([name, expression]) => ({ table: 'f', name, expression })) },
    { name: 'cal', columns: [col('cal', 'd', 'dateTime'), col('cal', 'y', 'int64'), col('cal', 'm', 'dateTime')], measures: [], partitions: [] },
  ],
  relationships: [{ name: 'r', fromTable: 'f', fromColumn: 'day', toTable: 'cal', toColumn: 'd', crossFilter: 'single', isActive: true }],
  unsupported: [], docs: [],
};
let engine: Engine;
beforeAll(async () => {
  engine = await createWasmEngine();
  const days = (to: string) => `FROM generate_series(TIMESTAMP '2023-01-01', TIMESTAMP '${to}', INTERVAL 1 DAY) AS g(x)`;
  await engine.exec(`CREATE TABLE cal AS SELECT x AS d, CAST(year(x) AS BIGINT) AS y, CAST(date_trunc('month', x) AS TIMESTAMP) AS m ${days('2025-12-31')}`);
  await engine.exec(`CREATE TABLE f AS SELECT x AS day, CASE WHEN day(x) = 1 THEN 'first' ELSE 'rest' END AS shop, CAST(1 AS BIGINT) AS n ${days('2025-06-15')}`);
  await engine.exec("INSERT INTO f VALUES ('2024-02-29', 'rest', 1000), (NULL, 'rest', 5)");
}, 60_000);
afterAll(async () => { await engine.close(); });

const D = (table: string, column: string) => ({ table, column });
async function ask(names: string[], groupBy = [D('cal', 'm')], where: Record<string, string> = {}) {
  const r = await new SqlEvaluator(engine, model).evaluate({
    groupBy, measures: names.map((n) => ({ key: n, expr: { k: 'bracket' as const, name: n } })),
    filters: Object.entries(where).map(([k, sql]) => ({ col: D(k.split('.')[0], k.split('.')[1]), sql: (c: string) => sql.replace('$', c) })),
    measureFilters: [], orderBy: [],
  });
  if ('unsupported' in r) throw new Error(r.reason);
  return r.rows;
}
const at = (rows: Awaited<ReturnType<typeof ask>>, start: string) => rows.find((r) => String(r.g0).startsWith(start))!;

describe('to date', () => {
  test('runningTotalsRestartWithTheirPeriod', async () => {
    const rows = await ask(['Sales', 'YTD', 'QTD', 'MTD']);
    expect(at(rows, '2025-01')).toMatchObject({ Sales: 31, YTD: 31, QTD: 31, MTD: 31 });
    expect(at(rows, '2025-05')).toMatchObject({ Sales: 31, YTD: 151, QTD: 61, MTD: 31 });
    // After the last sale the total stays, as in Power BI.
    expect(at(rows, '2025-12')).toMatchObject({ Sales: null, YTD: 166, QTD: null });
    expect(at(rows, '2024-12').YTD).toBe(1366);
  });
  test('otherFiltersStayInForce', async () => {
    const rows = await ask(['YTD'], [D('cal', 'm')], { 'f.shop': "$ = 'first'" });
    expect(at(rows, '2025-05').YTD).toBe(5);
    expect((await ask(['YTD'], [], { 'cal.y': '$ = 2023' }))[0].YTD).toBe(365);
  });
});

describe('moved periods', () => {
  test('lastYearHasTheWholeMonthAlsoInLeapYears', async () => {
    const rows = await ask(['Sales', 'LY', 'LYTD', 'Growth']);
    expect(at(rows, '2025-02')).toMatchObject({ Sales: 28, LY: 1029, LYTD: 1060 });
    expect(at(rows, '2024-02')).toMatchObject({ Sales: 1029, LY: 28 });
    expect(at(rows, '2023-02')).toMatchObject({ LY: null, Growth: null });
    expect(at(rows, '2025-01').Growth).toBe(0);
  });
  test('byYearByDayAndByMonth', async () => {
    const years = await ask(['LY'], [D('cal', 'y')]);
    expect(years.map((r) => [Number(r.g0), r.LY]).filter(([y]) => y).sort()).toEqual([[2024, 365], [2025, 1366]]);
    const days = await ask(['LY', 'PD', 'PM'], [D('cal', 'd')]);
    expect(at(days, '2025-02-28')).toMatchObject({ LY: 1, PD: 1, PM: 1 }); // one day, not the leap day with it
    expect(at(days, '2024-03-01')).toMatchObject({ LY: 1, PD: 1001 });
    const months = await ask(['PM']);
    expect(at(months, '2024-03').PM).toBe(1029);
    expect(at(months, '2024-02').PM).toBe(31);
  });
  test('aGroupOutsideTheDateTableStays', async () => {
    const rows = await ask(['LY'], [D('f', 'shop')], { 'cal.y': '$ = 2025' });
    expect(rows.map((r) => [r.g0, r.LY]).sort()).toEqual([['first', 12], ['rest', 1354]]);
  });
});

test('aDateColumnThatIsNoDateTableIsRefused', async () => {
  await expect(ask(['OnFact'])).rejects.toThrow('not the date of a related date table');
});
