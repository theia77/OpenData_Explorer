import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Model } from '../../src/model/types';
import { sqlString } from '../../src/engine/engine';
import { parseDax } from '../../src/dax/parse';
import type { ColFilter } from '../../src/dax/context';
import { compileQuery, type VisualQuery } from '../../src/dax/compile';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { createNodeEngine } from '../helpers/nodeEngine';

const col = (table: string, name: string, dataType: 'string' | 'int64') => ({
  table, name, dataType, summarizeBy: 'none', isHidden: false,
});
const model: Model = {
  culture: 'en-US',
  sourceQueryCulture: 'en-US',
  valueFilterBehavior: 'independent',
  tables: [
    {
      name: 'f',
      columns: [
        col('f', 'airport', 'string'), col('f', 'airline', 'string'),
        col('f', 'cancelled', 'int64'), col('f', 'delayed', 'int64'),
      ],
      measures: [
        { table: 'f', name: 'Ops', expression: 'CALCULATE(COUNTROWS(f), f[cancelled]=0)' },
        { table: 'f', name: 'Del', expression: 'CALCULATE(COUNTROWS(f), f[delayed]=1)' },
        { table: 'f', name: 'Rate', expression: 'DIVIDE([Del],[Ops],0)' },
      ],
      partitions: [],
    },
    { name: 'c', columns: [col('c', 'cause', 'string')], measures: [], partitions: [] },
    { name: 'k', columns: [col('k', 'name', 'string'), col('k', 'v', 'int64')], measures: [], partitions: [] },
    { name: 'srt', columns: [col('srt', 'word', 'string')], measures: [], partitions: [] },
  ],
  relationships: [],
  unsupported: [],
  docs: [],
};

const airport = { table: 'f', column: 'airport' };
const m = (key: string, dax: string) => ({ key, expr: parseDax(dax) });
const inList = (table: string, column: string, values: (string | number)[]): ColFilter => ({
  col: { table, column },
  sql: (c) => `${c} IN (${values.map((v) => (typeof v === 'string' ? sqlString(v) : String(v))).join(', ')})`,
});
const q = (p: Partial<VisualQuery>): VisualQuery => ({
  groupBy: [], measures: [], filters: [], measureFilters: [], orderBy: [], ...p,
});

describe('DAX core', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  let ev: SqlEvaluator;
  beforeAll(async () => {
    engine = await createNodeEngine();
    await engine.exec(`CREATE TABLE f (airport VARCHAR, airline VARCHAR, cancelled BIGINT, delayed BIGINT)`);
    await engine.exec(`INSERT INTO f VALUES
      ('A','X',0,1), ('A','X',0,0), ('A','Y',1,0), ('B','X',0,1), ('B','Y',0,1), ('C','Y',0,0)`);
    await engine.exec(`CREATE TABLE c (cause VARCHAR)`);
    await engine.exec(`INSERT INTO c VALUES ('p'), ('q')`);
    await engine.exec(`CREATE TABLE k (name VARCHAR, v BIGINT)`);
    await engine.exec(`INSERT INTO k VALUES ('Delta',1), ('DELTA',2), ('delta',NULL), ('Echo',4), (NULL,5)`);
    await engine.exec(`CREATE TABLE srt (word VARCHAR)`);
    await engine.exec(`INSERT INTO srt VALUES ('Zeta'), ('apple'), ('Mango'), ('banana')`);
    ev = new SqlEvaluator(engine, model);
  });
  afterAll(async () => {
    await engine.close();
  });

  const run = async (vq: VisualQuery) => {
    const r = await ev.evaluate(vq);
    if ('unsupported' in r) throw new Error(`unsupported: ${r.reason}`);
    return r;
  };

  test('measuresByAirport', async () => {
    const r = await run(q({
      groupBy: [airport], measures: [m('Ops', '[Ops]'), m('Del', '[Del]'), m('Rate', '[Rate]')],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([
      { g0: 'A', Ops: 2, Del: 1, Rate: 0.5 },
      { g0: 'B', Ops: 2, Del: 2, Rate: 1 },
      { g0: 'C', Ops: 1, Del: null, Rate: null },
    ]);
  });

  test('rowsWithAllBlankDropped', async () => {
    const r = await run(q({ groupBy: [airport], measures: [m('Del', '[Del]')], orderBy: [{ key: 'g0', dir: 'asc' }] }));
    expect(r.rows).toEqual([{ g0: 'A', Del: 1 }, { g0: 'B', Del: 2 }]);
  });

  test('slicerRemovesEmptyGroups', async () => {
    const r = await run(q({
      groupBy: [airport], measures: [m('Ops', '[Ops]')], filters: [inList('f', 'airline', ['X'])],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([{ g0: 'A', Ops: 2 }, { g0: 'B', Ops: 1 }]);
  });

  test('allRemovesGrouping', async () => {
    const r = await run(q({
      groupBy: [airport], measures: [m('All', 'CALCULATE([Ops], ALL(f[airport]))')],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([{ g0: 'A', All: 5 }, { g0: 'B', All: 5 }, { g0: 'C', All: 5 }]);
  });

  test('calculateOverridesSlicer', async () => {
    const r = await run(q({ measures: [m('Del', '[Del]')], filters: [inList('f', 'delayed', [0])] }));
    expect(r.rows).toEqual([{ Del: 3 }]);
  });

  test('totals', async () => {
    const r = await run(q({ groupBy: [airport], measures: [m('Rate', '[Rate]')], totals: true }));
    expect(r.totals).toEqual({ Rate: 0.6 });
  });

  test('blankArithmetic', async () => {
    const r = await run(q({
      measures: [
        m('add', 'BLANK()+1'), m('mul', 'BLANK()*5'), m('eq', 'BLANK()=0'),
        m('div', 'DIVIDE(1,0)'), m('divAlt', 'DIVIDE(1,0,0)'),
      ],
    }));
    expect(r.rows).toEqual([{ add: 1, mul: null, eq: true, div: null, divAlt: 0 }]);
  });

  test('caseInsensitiveNames', async () => {
    const r = await run(q({
      groupBy: [{ table: 'F', column: 'AIRPORT' }],
      measures: [m('ops', "CALCULATE(COUNTROWS('F'), 'F'[CANCELLED]=0)"), m('rate', '[rate]')],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([
      { g0: 'A', ops: 2, rate: 0.5 },
      { g0: 'B', ops: 2, rate: 1 },
      { g0: 'C', ops: 1, rate: null },
    ]);
  });

  test('unrelatedTableNotFiltered', async () => {
    const r = await run(q({
      groupBy: [{ table: 'c', column: 'cause' }], measures: [m('Ops', '[Ops]')],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([{ g0: 'p', Ops: 5 }, { g0: 'q', Ops: 5 }]);
  });

  test('unknownFunctionUnsupported', async () => {
    const vq = q({ measures: [m('x', 'PATHCONTAINS("a|b", "a")')] });
    const c = compileQuery(model, vq);
    expect(c).toMatchObject({ unsupported: true });
    expect((c as { reason: string }).reason).toContain('PATHCONTAINS');
    expect(await ev.evaluate(vq)).toMatchObject({ unsupported: true });
  });

  test('measureErrorsUnsupported', () => {
    const bad: Model = {
      ...model,
      tables: [{
        ...model.tables[0],
        measures: [
          { table: 'f', name: 'Loop', expression: '[Loop2] + 1' },
          { table: 'f', name: 'Loop2', expression: '[Loop]' },
          { table: 'f', name: 'Broken', expression: 'SUM(f[delayed]' },
        ],
      }, model.tables[1]],
      relationships: [{
        name: 'r', fromTable: 'f', fromColumn: 'airport', toTable: 'c', toColumn: 'cause',
        crossFilter: 'single', isActive: true,
      }],
    };
    const reason = (dax: string, p: Partial<VisualQuery> = {}) =>
      (compileQuery(bad, q({ measures: [m('x', dax)], ...p })) as { reason?: string }).reason;
    expect(reason('[Loop]')).toContain('circular measure');
    expect(reason('[Broken]')).toMatch(/^DAX syntax: /);
  });

  const reasonOf = (vq: VisualQuery, mdl: Model = model) =>
    (compileQuery(mdl, vq) as { reason?: string }).reason;

  test('measureKeysCaseInsensitive', () => {
    expect(reasonOf(q({ measures: [m('Ops', '[Ops]'), m('ops', '[Ops]')] }))).toContain('duplicate measure key');
    expect(reasonOf(q({ groupBy: [airport], measures: [m('G0', '[Ops]')] }))).toContain('clashes');
  });

  test('relatedGroupingTables', async () => {
    // No airport matches a cause, so every f row belongs to c's (Blank) member.
    const related: Model = {
      ...model,
      relationships: [{
        name: 'r', fromTable: 'f', fromColumn: 'airport', toTable: 'c', toColumn: 'cause',
        crossFilter: 'single', isActive: true,
      }],
    };
    const relEv = new SqlEvaluator(engine, related);
    const withMeasure = await relEv.evaluate(q({
      groupBy: [airport, { table: 'c', column: 'cause' }], measures: [m('n', 'COUNTROWS(f)')], orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(withMeasure).toEqual({ rows: [{ g0: 'A', g1: null, n: 3 }, { g0: 'B', g1: null, n: 2 }, { g0: 'C', g1: null, n: 1 }] });
    const columnsOnly = await relEv.evaluate(q({
      groupBy: [airport, { table: 'c', column: 'cause' }], orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(columnsOnly).toEqual({ rows: [{ g0: 'A', g1: null }, { g0: 'B', g1: null }, { g0: 'C', g1: null }] });
  });

  test('unrelatedGroupingTablesWithoutMeasuresUnsupported', async () => {
    expect(reasonOf(q({ groupBy: [airport, { table: 'c', column: 'cause' }] }))).toBe('columns from unrelated tables');
    const r = await run(q({
      groupBy: [airport, { table: 'c', column: 'cause' }], measures: [m('Ops', '[Ops]')],
      orderBy: [{ key: 'Ops', dir: 'desc' }],
    }));
    // Tie-breaker: group keys ascending after the requested order.
    expect(r.rows.map((x) => `${x.g0}${x.g1}${x.Ops}`)).toEqual(['Ap2', 'Aq2', 'Bp2', 'Bq2', 'Cp1', 'Cq1']);
  });

  test('textGroupsCaseInsensitive', async () => {
    const r = await run(q({
      groupBy: [{ table: 'k', column: 'name' }],
      measures: [m('n', 'COUNTROWS(k)'), m('d', 'DISTINCTCOUNT(k[name])')],
      orderBy: [{ key: 'n', dir: 'desc' }],
      totals: true,
    }));
    expect(r.rows).toEqual([
      { g0: 'DELTA', n: 3, d: 1 },
      { g0: 'Echo', n: 1, d: 1 },
      { g0: null, n: 1, d: 1 },
    ]);
    // delta, echo and BLANK
    expect(r.totals).toEqual({ n: 5, d: 3 });
  });

  test('totalsWithLimitUnsupported', () => {
    expect(reasonOf(q({ groupBy: [airport], measures: [m('Ops', '[Ops]')], limit: 2, totals: true })))
      .toBe('totals with a row limit');
  });

  test('sortNullsPlacement', async () => {
    const v = { table: 'k', column: 'v' };
    const asc = await run(q({ groupBy: [v], measures: [m('n', 'COUNTROWS(k)')], orderBy: [{ key: 'g0', dir: 'asc', nulls: 'first' }] }));
    expect(asc.rows.map((r) => r.g0)).toEqual([null, 1, 2, 4, 5]);
    const desc = await run(q({ groupBy: [v], measures: [m('n', 'COUNTROWS(k)')], orderBy: [{ key: 'g0', dir: 'desc', nulls: 'last' }] }));
    expect(desc.rows.map((r) => r.g0)).toEqual([5, 4, 2, 1, null]);
  });

  test('hiddenMeasuresDoNotKeepBlankRows', async () => {
    const r = await run(q({
      groupBy: [airport], measures: [m('Del', '[Del]'), { ...m('Ops', '[Ops]'), hidden: true }],
      measureFilters: [{ key: 'Ops', cond: (x) => `${x} >= 1` }],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }));
    expect(r.rows).toEqual([{ g0: 'A', Del: 1, Ops: 2 }, { g0: 'B', Del: 2, Ops: 2 }]);
  });

  test('aggregates', async () => {
    const r = await run(q({
      measures: [
        m('sum', 'SUM(f[delayed])'), m('avg', 'AVERAGE(f[delayed])'), m('min', 'MIN(f[cancelled])'),
        m('max', 'MAX(f[cancelled])'), m('cnt', 'COUNT(k[v])'), m('dc', 'DISTINCTCOUNT(f[airport])'),
      ],
    }));
    expect(r.rows).toEqual([{ sum: 3, avg: 0.5, min: 0, max: 1, cnt: 4, dc: 3 }]);
  });

  test('filterModifiers', async () => {
    const slicerX = [inList('f', 'airline', ['X'])];
    const byAirport = { groupBy: [airport], filters: slicerX, orderBy: [{ key: 'g0', dir: 'asc' as const }] };
    expect((await run(q({ ...byAirport, measures: [m('a', 'CALCULATE(COUNTROWS(f), ALL(f))')] }))).rows)
      .toEqual([{ g0: 'A', a: 6 }, { g0: 'B', a: 6 }]);
    expect((await run(q({ filters: slicerX, measures: [m('a', 'CALCULATE(COUNTROWS(f), REMOVEFILTERS(f[airline]))')] }))).rows)
      .toEqual([{ a: 6 }]);
    expect((await run(q({ ...byAirport, measures: [m('a', 'CALCULATE(COUNTROWS(f), ALLEXCEPT(f, f[airport]))')] }))).rows)
      .toEqual([{ g0: 'A', a: 3 }, { g0: 'B', a: 2 }]);
    const keep = m('a', 'CALCULATE(COUNTROWS(f), KEEPFILTERS(f[delayed]=1))');
    expect((await run(q({ filters: [inList('f', 'delayed', [0, 1])], measures: [keep] }))).rows).toEqual([{ a: 3 }]);
    expect((await run(q({ filters: [inList('f', 'delayed', [0])], measures: [keep] }))).rows).toEqual([]);
  });

  test('filterRemovalUnderAutomaticValueFilterBehaviorIsUnsupported', async () => {
    const all = q({ filters: [inList('f', 'airline', ['X'])], groupBy: [airport], orderBy: [{ key: 'g0', dir: 'asc' }], measures: [m('a', 'CALCULATE(COUNTROWS(f), ALL(f[airport]))')] });
    const automatic = { ...model, valueFilterBehavior: 'automatic' };
    const r = await new SqlEvaluator(engine, automatic).evaluate(all);
    expect(r).toMatchObject({ unsupported: true, reason: expect.stringContaining('valueFilterBehavior') });
    for (const dax of ['CALCULATE(COUNTROWS(f), REMOVEFILTERS(f[airline]))', 'CALCULATE(COUNTROWS(f), ALLEXCEPT(f, f[airport]))',
      'CALCULATE(COUNTROWS(f), f[airline]="Y")']) {
      expect(compileQuery(automatic, { ...all, measures: [m('a', dax)] })).toMatchObject({ unsupported: true });
    }
    // A filter on a column outside the context, and KEEPFILTERS, change no coalesced filter.
    for (const dax of ['CALCULATE(COUNTROWS(f), KEEPFILTERS(f[delayed]=1))', 'CALCULATE(COUNTROWS(f), f[delayed]=1)']) {
      expect('sql' in compileQuery(automatic, { ...all, measures: [m('a', dax)] })).toBe(true);
    }
    // A context-transition filter (airport = the current row's) is not part of a coalesced filter.
    const perRow = { ...all, measures: [m('a', 'SUMX(VALUES(f[airport]), CALCULATE(COUNTROWS(f), ALL(f[airline])))')] };
    expect(await new SqlEvaluator(engine, automatic).evaluate(perRow))
      .toMatchObject({ rows: [{ g0: 'A', a: 3 }, { g0: 'B', a: 2 }] });
    // ALL over the whole table leaves no other column filter of it; a table without filters is unaffected.
    expect('sql' in compileQuery(automatic, { ...all, measures: [m('a', 'CALCULATE(COUNTROWS(f), ALL(f))')] })).toBe(true);
    expect('sql' in compileQuery(automatic, q({ measures: [m('a', 'CALCULATE(COUNTROWS(f), ALL(f[airport]))')] }))).toBe(true);
    // The same measure computes under Independent.
    expect((await run(all)).rows).toEqual([{ g0: 'A', a: 3 }, { g0: 'B', a: 3 }]);
  });

  test('rankxOverAllUnderAutomaticIsUnsupported', async () => {
    const withCnt = (behavior: string): Model => ({
      ...model,
      valueFilterBehavior: behavior,
      tables: model.tables.map((t) => (t.name === 'f'
        ? { ...t, measures: [...t.measures, { table: 'f', name: 'Cnt', expression: 'COUNTROWS(f)' }] } : t)),
    });
    const rank = q({
      filters: [inList('f', 'airline', ['X', 'Y']), inList('f', 'airport', ['A', 'B'])],
      measures: [m('r', 'RANKX(ALL(f[airport]), [Cnt])')],
    });
    // Iterating ALL(f[airport]) sets airport values outside the slicer while the airline filter stays: under
    // Automatic the coalesced (airline, airport) filter would not keep that airline filter as it is.
    const r = await new SqlEvaluator(engine, withCnt('automatic')).evaluate(rank);
    expect(r).toMatchObject({ unsupported: true, reason: expect.stringContaining('valueFilterBehavior') });
    expect('sql' in compileQuery(withCnt('independent'), rank)).toBe(true);
  });

  test('removingATransitionedColumnUnderAutomaticIsUnsupported', async () => {
    // Airline X has no row at airport C: under Automatic the transition to C leaves airline restricted to Y.
    const vq = q({
      filters: [inList('f', 'airline', ['X', 'Y']), inList('f', 'airport', ['C'])],
      measures: [m('a', 'SUMX(VALUES(f[airport]), CALCULATE(COUNTROWS(f), ALL(f[airport])))')],
    });
    const r = await new SqlEvaluator(engine, { ...model, valueFilterBehavior: 'automatic' }).evaluate(vq);
    expect(r).toMatchObject({ unsupported: true, reason: expect.stringContaining('valueFilterBehavior') });
    const override = { ...vq, measures: [m('a', 'SUMX(VALUES(f[airport]), CALCULATE(COUNTROWS(f), f[airport]="A"))')] };
    expect(compileQuery({ ...model, valueFilterBehavior: 'automatic' }, override)).toMatchObject({ unsupported: true });
    expect((await run(vq)).rows).toEqual([{ a: 6 }]);
  });

  test('calculateFilterOnColumnNotInContextCompilesUnderAutomatic', async () => {
    const automatic = { ...model, valueFilterBehavior: 'automatic' };
    const vq = q({
      filters: [inList('f', 'airport', ['A', 'B'])], measures: [m('a', 'CALCULATE(COUNTROWS(f), f[delayed]=1)')],
    });
    const r = await new SqlEvaluator(engine, automatic).evaluate(vq);
    expect(r).toMatchObject({ rows: [{ a: 3 }] });
  });

  test('keepfiltersCompilesUnderAutomatic', async () => {
    const automatic = { ...model, valueFilterBehavior: 'automatic' };
    const vq = q({
      filters: [inList('f', 'airline', ['X', 'Y']), inList('f', 'airport', ['A', 'B'])],
      measures: [m('a', 'CALCULATE(COUNTROWS(f), KEEPFILTERS(f[airline]="X"))')],
    });
    const r = await new SqlEvaluator(engine, automatic).evaluate(vq);
    expect(r).toMatchObject({ rows: [{ a: 3 }] });
  });

  test('textSortsCaseInsensitively', async () => {
    const word = { table: 'srt', column: 'word' };
    const asc = await run(q({ groupBy: [word], orderBy: [{ key: 'g0', dir: 'asc' }] }));
    expect(asc.rows.map((r) => r.g0)).toEqual(['apple', 'banana', 'Mango', 'Zeta']);
    const desc = await run(q({ groupBy: [word], orderBy: [{ key: 'g0', dir: 'desc' }] }));
    expect(desc.rows.map((r) => r.g0)).toEqual(['Zeta', 'Mango', 'banana', 'apple']);
    // A text measure sorts the same way, and text grouping keys break ties the same way.
    const byMeasure = await run(q({
      groupBy: [word], measures: [m('w', 'SELECTEDVALUE(srt[word])'), m('one', '1')], orderBy: [{ key: 'one', dir: 'asc' }],
    }));
    expect(byMeasure.rows.map((r) => r.g0)).toEqual(['apple', 'banana', 'Mango', 'Zeta']);
    const byText = await run(q({ groupBy: [word], measures: [m('w', 'SELECTEDVALUE(srt[word])')], orderBy: [{ key: 'w', dir: 'asc' }] }));
    expect(byText.rows.map((r) => r.w)).toEqual(['apple', 'banana', 'Mango', 'Zeta']);
  });

  test('operators', async () => {
    const r = await run(q({
      measures: [
        m('inf', '1/0'), m('cat', '"a" & BLANK() & "b"'), m('strictBlank0', 'BLANK()==0'),
        m('strictBlankBlank', 'BLANK()==BLANK()'), m('ci', '"Delta"="DELTA"'),
      ],
    }));
    expect(r.rows).toEqual([{ inf: Infinity, cat: 'ab', strictBlank0: false, strictBlankBlank: true, ci: true }]);
  });

  test('unsupportedCalculateFilters', () => {
    expect(reasonOf(q({ measures: [m('x', 'CALCULATE(COUNTROWS(f), f[delayed]=f[cancelled])')] })))
      .toContain('CALCULATE filter');
    expect(reasonOf(q({ measures: [m('x', 'CALCULATE(COUNTROWS(f), f[delayed]=[Ops])')] })))
      .toContain('CALCULATE filter');
  });
});
