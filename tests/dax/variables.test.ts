import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { compileQuery, type VisualQuery } from '../../src/dax/compile';
import type { ColFilter } from '../../src/dax/context';
import { parseDax } from '../../src/dax/parse';
import { materializeCalculated } from '../../src/dax/calculated';
import type { Column, DataType, Model } from '../../src/model/types';
import { createNodeEngine } from '../helpers/nodeEngine';

const col = (table: string, name: string, dataType: DataType, extra: Partial<Column> = {}): Column => ({ table, name, dataType, summarizeBy: 'none', isHidden: false, ...extra });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', groupTotals: false,
  tables: [
    { name: 'd', dateColumn: 'Date', columns: [col('d', 'Date', 'dateTime'), col('d', 'ym', 'string')], measures: [], partitions: [] },
    { name: 's', columns: [col('s', 'Date', 'dateTime'), col('s', 'shop', 'string'), col('s', 'v', 'int64')], partitions: [], measures: [
      { table: 's', name: 'V', expression: 'SUM(s[v])' },
      { table: 's', name: 'Picked', expression: 'VAR Sel = SELECTEDVALUE(pick[ym]) RETURN CALCULATE([V], REMOVEFILTERS(d), d[ym] = Sel)' },
    ] },
    { name: 'pick', columns: [col('pick', 'ym', 'string', { sortByColumn: 'k' }), col('pick', 'k', 'int64')], measures: [], partitions: [] },
    { name: 'cal', columns: [
      col('cal', 'Date', 'dateTime', { sourceColumn: '[Date]' }), col('cal', 'Month', 'string', { expression: 'FORMAT([Date], "MMMM")' }),
      col('cal', 'MonthNo', 'int64', { expression: 'MONTH([Date])' }), col('cal', 'QuarterNo', 'int64', { expression: 'INT(([MonthNo] + 2) / 3)' }),
      col('cal', 'Quarter', 'string', { expression: '"Qtr " & [QuarterNo]' }),
    ], measures: [], partitions: [{ kind: 'calculated', expression: "Calendar(Date(Year(MIN('s'[Date])), 1, 1), Date(Year(MAX('s'[Date])), 12, 31))" }] },
  ],
  relationships: [{ name: 'r', fromTable: 's', fromColumn: 'Date', toTable: 'd', toColumn: 'Date', crossFilter: 'single', isActive: true }],
  unsupported: [], docs: [],
};
const q = (p: Partial<VisualQuery>): VisualQuery => ({ groupBy: [], measures: [], filters: [], measureFilters: [], orderBy: [], ...p });
const is = (table: string, column: string, v: string): ColFilter => ({ col: { table, column }, sql: (c) => `${c} = '${v}'` });

describe('DAX of real projects', () => {
  let e: Awaited<ReturnType<typeof createNodeEngine>>;
  const rows = async (x: Partial<VisualQuery>) => {
    const c = compileQuery(model, q(x));
    if ('unsupported' in c) throw new Error(c.reason);
    return e.query(c.sql);
  };
  /** A date comes back as text, to compare it as one. */
  const value = async (dax: string, filters: ColFilter[] = []) => {
    const c = compileQuery(model, q({ measures: [{ key: 'x', expr: parseDax(dax) }], filters }));
    if ('unsupported' in c) return c.reason;
    const r = await e.query(`SELECT CASE WHEN typeof(x) IN ('DATE', 'TIMESTAMP') THEN strftime(CAST(x AS TIMESTAMP), '%Y-%m-%d') ELSE CAST(x AS VARCHAR) END AS x FROM (${c.sql})`);
    return r[0]?.x ?? null;
  };
  beforeAll(async () => {
    e = await createNodeEngine();
    await e.exec(`CREATE TABLE d AS SELECT CAST(x AS TIMESTAMP) AS "Date", strftime(x, '%Y-%m') AS ym FROM generate_series(TIMESTAMP '2024-01-01', TIMESTAMP '2024-04-30', INTERVAL 1 DAY) AS t(x)`);
    await e.exec(`CREATE TABLE s ("Date" TIMESTAMP, shop VARCHAR, v BIGINT)`);
    await e.exec(`INSERT INTO s VALUES ('2024-01-10','A',1), ('2024-02-05','A',10), ('2024-02-29','B',20), ('2024-03-01','A',100), ('2024-03-31','B',200)`);
    await e.exec(`CREATE TABLE pick AS SELECT * FROM (VALUES ('2024-01', 3), ('2024-02', 1), ('2024-03', 2)) AS t(ym, k)`);
  });
  afterAll(() => e.close());

  test('a variable keeps the value from where it is written', async () => {
    expect(await value('VAR a = SUM(s[v]) VAR b = a * 2 RETURN b + 1')).toBe('663');
    // Worked out before CALCULATE changes the filters, not inside it.
    expect(await value('VAR all = SUM(s[v]) RETURN CALCULATE(DIVIDE(SUM(s[v]), all), s[shop] = "B")')).toBe(String(220 / 331));
  });
  test('names are found whatever their capitals, and the nearest one counts', async () => {
    expect(await value('VAR Total = 5 RETURN TOTAL + (VAR total = 7 RETURN Total)')).toBe('12');
  });
  test('a variable nobody uses may hold anything', async () => {
    expect(await value('VAR x = NOSUCH(1) RETURN 2')).toBe('2');
    expect(await value('VAR x = NOSUCH(1) RETURN x')).toBe('function NOSUCH');
  });
  test('a variable can hold rows', async () => {
    expect(await value('VAR big = FILTER(s, s[v] > 10) RETURN SUMX(big, s[v])')).toBe('320');
  });
  test('a value picked in a table of its own filters another table', async () => {
    expect(await value('[Picked]', [is('pick', 'ym', '2024-02')])).toBe('30');
    expect(await value('[Picked]')).toBe(null); // several months: no single one is picked
  });
  test('the month before the one picked', async () => {
    const prev = `VAR Sel = SELECTEDVALUE(pick[ym]) VAR SelStart = CALCULATE(MIN(d[Date]), ALL(d), d[ym] = Sel) VAR PrevEnd = SelStart - 1
      VAR PrevStart = DATE(YEAR(PrevEnd), MONTH(PrevEnd), 1) RETURN `;
    const march = [is('pick', 'ym', '2024-03')];
    expect(await value(`${prev} PrevEnd`, march)).toBe('2024-02-29');
    expect(await value(`${prev} PrevStart`, march)).toBe('2024-02-01');
    expect(await value(`${prev} CALCULATE([V], REMOVEFILTERS(d), d[Date] >= PrevStart && d[Date] <= PrevEnd)`, march)).toBe('30');
  });
  test('EDATE and EOMONTH', async () => {
    expect(await value('EDATE(DATE(2024, 3, 31), -1)')).toBe('2024-02-29');
    expect(await value('EOMONTH(DATE(2024, 3, 5), -12) + 1')).toBe('2023-04-01');
    expect(await value('EOMONTH(DATE(2024, 1, 31), 1)')).toBe('2024-02-29');
  });
  test('the last months as a filter by a measure', async () => {
    const r = await rows({
      groupBy: [{ table: 'd', column: 'ym' }], orderBy: [{ key: 'g0', dir: 'asc' }],
      measures: [{ key: 'V', expr: parseDax('[V]') }, { key: 'in', hidden: true, expr: parseDax('VAR last = CALCULATE(MAX(d[Date]), ALL(d)) VAR from = EDATE(last, -2) + 1 VAR own = MAX(d[Date]) RETURN IF(own >= from && own <= last, 1)') }],
      measureFilters: [{ key: 'in', cond: (v) => `${v} = 1` }],
    });
    expect(r.map((x) => [x.g0, Number(x.V)])).toEqual([['2024-03', 300]]);
  });
  test('values come in the order of their sort column, either way', async () => {
    const by = (dir: 'asc' | 'desc') => rows({ groupBy: [{ table: 'pick', column: 'ym' }], orderBy: [{ key: 'g0', dir }] });
    expect((await by('asc')).map((r) => r.g0)).toEqual(['2024-02', '2024-03', '2024-01']);
    expect((await by('desc')).map((r) => r.g0)).toEqual(['2024-01', '2024-03', '2024-02']);
  });
  test('CALENDAR and the columns Power BI adds to its own date tables', async () => {
    const before = model.unsupported.length;
    await materializeCalculated(e, model);
    expect(model.unsupported.slice(before)).toEqual([]);
    const r = await e.query(`SELECT COUNT(*) AS n, MIN("Date") = TIMESTAMP '2024-01-01' AS a, MAX("Date") = TIMESTAMP '2024-12-31' AS b FROM cal`);
    expect([Number(r[0].n), r[0].a, r[0].b]).toEqual([366, true, true]);
    expect(await e.query(`SELECT "Month" AS m, "Quarter" AS q FROM cal WHERE "Date" = TIMESTAMP '2024-08-15'`)).toEqual([{ m: 'August', q: 'Qtr 3' }]);
  });
});
