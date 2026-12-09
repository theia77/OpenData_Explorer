import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Column, Model, Table } from '../../src/model/types';
import { sqlString } from '../../src/engine/engine';
import { parseDax } from '../../src/dax/parse';
import type { ColFilter } from '../../src/dax/context';
import { compileQuery, type VisualQuery } from '../../src/dax/compile';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { materializeCalculated } from '../../src/dax/calculated';
import { emptyTableSql } from '../../src/m/toSql';
import { loadModel } from '../../src/model/load';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';

const col = (table: string, name: string, dataType: Column['dataType'], extra: Partial<Column> = {}): Column => ({
  table, name, dataType, summarizeBy: 'none', isHidden: false, ...extra,
});
const fTable = (): Table => ({
  name: 'f',
  columns: [
    col('f', 'airport', 'string'), col('f', 'airline', 'string'),
    col('f', 'cancelled', 'int64'), col('f', 'delayed', 'int64'),
  ],
  measures: [
    { table: 'f', name: 'Ops', expression: 'CALCULATE(COUNTROWS(f), f[cancelled]=0)' },
    { table: 'f', name: 'Del', expression: 'CALCULATE(COUNTROWS(f), f[delayed]=1)' },
    { table: 'f', name: 'Rate', expression: 'DIVIDE([Del],[Ops],0)' },
    { table: 'f', name: 'Rank', expression: 'RANKX(ALL(f[airport]), [Rate], , DESC, DENSE)' },
    { table: 'f', name: 'RankF', expression: 'RANKX(FILTER(ALL(f[airport]), [Ops] >= 2), [Rate], , DESC, DENSE)' },
  ],
  partitions: [],
});
const baseModel = (extra: Table[] = []): Model => ({
  culture: 'en-US',
  sourceQueryCulture: 'en-US',
  valueFilterBehavior: 'independent',
  tables: [
    fTable(), { name: 'c', columns: [col('c', 'cause', 'string')], measures: [], partitions: [] },
    { name: 'k', columns: [col('k', 'name', 'string'), col('k', 'v', 'int64')], measures: [], partitions: [] },
    ...extra,
  ],
  relationships: [],
  unsupported: [],
  docs: [],
});
const model = baseModel();

const airport = { table: 'f', column: 'airport' };
const cause = { table: 'c', column: 'cause' };
const m = (key: string, dax: string) => ({ key, expr: parseDax(dax) });
const inList = (table: string, column: string, values: (string | number)[]): ColFilter => ({
  col: { table, column },
  sql: (c) => `${c} IN (${values.map((v) => (typeof v === 'string' ? sqlString(v) : String(v))).join(', ')})`,
});
const q = (p: Partial<VisualQuery>): VisualQuery => ({
  groupBy: [], measures: [], filters: [], measureFilters: [], orderBy: [], ...p,
});
const byAirport = { groupBy: [airport], orderBy: [{ key: 'g0', dir: 'asc' as const }] };
const reasonOf = (vq: VisualQuery, mdl: Model = model) => (compileQuery(mdl, vq) as { reason?: string }).reason;

describe('DAX functions', () => {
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
    ev = new SqlEvaluator(engine, model);
  });
  afterAll(async () => {
    await engine.close();
  });

  const run = async (vq: VisualQuery, e: SqlEvaluator = ev) => {
    const r = await e.evaluate(vq);
    if ('unsupported' in r) throw new Error(`unsupported: ${r.reason}`);
    return r;
  };
  const one = async (dax: string, p: Partial<VisualQuery> = {}) =>
    (await run(q({ measures: [m('v', dax)], ...p }))).rows[0]?.v;

  test('rankDense', async () => {
    const r = await run(q({ ...byAirport, measures: [m('Rank', '[Rank]')] }));
    expect(r.rows).toEqual([{ g0: 'A', Rank: 2 }, { g0: 'B', Rank: 1 }, { g0: 'C', Rank: 3 }]);
  });

  test('rankFilteredCandidates', async () => {
    const r = await run(q({ ...byAirport, measures: [m('RankF', '[RankF]')] }));
    expect(r.rows).toEqual([{ g0: 'A', RankF: 2 }, { g0: 'B', RankF: 1 }, { g0: 'C', RankF: 3 }]);
  });

  test('rankRespectsSlicer', async () => {
    const r = await run(q({
      ...byAirport, filters: [inList('f', 'airline', ['Y'])], measures: [m('Rate', '[Rate]'), m('Rank', '[Rank]')],
    }));
    expect(r.rows).toEqual([
      { g0: 'A', Rate: 0, Rank: 2 },
      { g0: 'B', Rate: 1, Rank: 1 },
      { g0: 'C', Rate: null, Rank: 2 },
    ]);
  });

  test('rankSkipAscAndValue', async () => {
    // Del per airport: A 1, B 2, C blank (0).
    const r = await run(q({
      ...byAirport,
      measures: [
        m('skipDesc', 'RANKX(ALL(f[airport]), [Ops])'),
        m('denseAsc', 'RANKX(ALL(f[airport]), [Del], , ASC, DENSE)'),
        m('value', 'RANKX(ALL(f[airport]), [Del], 1.5)'),
      ],
    }));
    // Ops: A 2, B 2, C 1 → SKIP DESC 1, 1, 3.
    expect(r.rows).toEqual([
      { g0: 'A', skipDesc: 1, denseAsc: 2, value: 2 },
      { g0: 'B', skipDesc: 1, denseAsc: 3, value: 2 },
      { g0: 'C', skipDesc: 3, denseAsc: 1, value: 2 },
    ]);
  });

  test('selectedValueSwitch', async () => {
    const sw = m('v', 'SWITCH(SELECTEDVALUE(c[cause]),"p",[Ops],"q",[Del])');
    const base = { groupBy: [cause], measures: [sw], orderBy: [{ key: 'g0', dir: 'asc' as const }] };
    expect((await run(q(base))).rows).toEqual([{ g0: 'p', v: 5 }, { g0: 'q', v: 3 }]);
    expect((await run(q({ ...base, filters: [inList('f', 'airport', ['A'])] }))).rows)
      .toEqual([{ g0: 'p', v: 2 }, { g0: 'q', v: 1 }]);
  });

  test('selectedValueUnderContext', async () => {
    const sv = 'SELECTEDVALUE(f[airport], "many")';
    expect(await one(sv)).toBe('many');
    // A slicer selecting exactly one value makes it the selected value.
    expect(await one(sv, { filters: [inList('f', 'airport', ['B'])] })).toBe('B');
    // Only C has airline Y and cancelled 0 with delayed 0: the filter on another column narrows it too.
    expect(await one(sv, { filters: [inList('f', 'airline', ['Y']), inList('f', 'delayed', [0]), inList('f', 'cancelled', [0])] }))
      .toBe('C');
    // No single value and no alternate: BLANK, so the one-row result is dropped.
    expect((await run(q({ measures: [m('v', 'SELECTEDVALUE(f[airport])')] }))).rows).toEqual([]);
    // A grouped column is its own selected value; SWITCH falls through to the else value.
    const r = await run(q({ ...byAirport, measures: [m('v', 'SWITCH(SELECTEDVALUE(f[airport]), "a", 10, 20)')] }));
    expect(r.rows.map((x) => x.v)).toEqual([10, 20, 20]);
  });

  test('switchTrue', async () => {
    const r = await run(q({ ...byAirport, measures: [m('v', 'SWITCH(TRUE(), [Ops] > 1, "big", [Ops] = 1, "one", "none")')] }));
    expect(r.rows.map((x) => x.v)).toEqual(['big', 'big', 'one']);
  });

  test('sumxOverValues', async () => {
    expect(await one('SUMX(VALUES(f[airport]), [Ops])')).toBe(5);
  });

  test('iterators', async () => {
    expect(await one('AVERAGEX(VALUES(f[airport]), [Ops])')).toBeCloseTo(5 / 3);
    expect(await one('MINX(ALL(f[airport]), [Ops])')).toBe(1);
    expect(await one('MAXX(VALUES(f[airport]), [Del])')).toBe(2);
    expect(await one('COUNTX(VALUES(f[airport]), [Del])')).toBe(2);
    // Row context over the whole table: column values of the current row.
    expect(await one('SUMX(f, f[cancelled] + f[delayed])')).toBe(4);
    expect(await one('SUMX(FILTER(f, f[airline] = "x"), f[delayed])')).toBe(2);
    // Context transition over table rows filters on every column of the row (duplicates included).
    expect(await one('SUMX(f, [Ops])')).toBe(5);
    // VALUES follows the slicer; ALL ignores it.
    const slicer = { filters: [inList('f', 'airline', ['X'])] };
    expect(await one('COUNTX(VALUES(f[airport]), 1)', slicer)).toBe(2);
    expect(await one('COUNTX(ALL(f[airport]), 1)', slicer)).toBe(3);
    expect(await one('SUMX(FILTER(VALUES(f[airport]), [Ops] >= 2), [Del])', slicer)).toBe(1);
    // An aggregate inside an iterator without CALCULATE has no context transition.
    expect(await one('SUMX(VALUES(f[airport]), COUNTROWS(f))')).toBe(18);
    expect(await one('SUMX(VALUES(f[airport]), CALCULATE(COUNTROWS(f)))')).toBe(6);
    // CALCULATE's own filters apply after the transition: measures inside must not transition again.
    expect(await one('SUMX(VALUES(f[airport]), CALCULATE([Ops], ALL(f[airport])))')).toBe(15);
  });

  test('scalarFunctions', async () => {
    const r = await run(q({
      measures: [
        m('if1', 'IF(1 > 0, "y", "n")'), m('if2', 'IF(1 < 0, 5)'), m('and', 'AND(TRUE(), 1 = 1)'),
        m('or', 'OR(FALSE(), BLANK())'), m('not', 'NOT(1 = 2)'), m('isb', 'ISBLANK([Del] - [Del] + BLANK() * 1)'),
        m('isb2', 'ISBLANK(0)'), m('coal', 'COALESCE(BLANK(), 3, 4)'), m('abs', 'ABS(-2.5)'),
        m('round', 'ROUND(2.346, 2)'), m('roundHalf', 'ROUND(-2.5, 0)'), m('int', 'INT(-8.9)'),
        m('val', 'VALUE("12.5")'), m('date', 'DATE(2015, 12, 1)'), m('dateOver', 'DATE(2015, 13, 31)'),
      ],
    }));
    expect(r.rows).toEqual([{
      if1: 'y', if2: null, and: true, or: false, not: true, isb: false, isb2: false, coal: 3, abs: 2.5,
      round: 2.35, roundHalf: -3, int: -9, val: 12.5, date: '2015-12-01T00:00:00', dateOver: '2016-01-31T00:00:00',
    }]);
  });

  test('formatDates', async () => {
    const r = await run(q({
      measures: [
        m('a', 'FORMAT(DATE(2015, 12, 7), "dddd")'), m('b', 'FORMAT(DATE(2015, 3, 5), "mmm")'),
        m('c', 'FORMAT(DATE(2015, 3, 5), "mmmm d, yyyy")'), m('d', 'FORMAT(DATE(2015, 3, 5), "dd/mm/yyyy")'),
        m('e', 'FORMAT(DATE(2015, 3, 5), "m-d")'),
      ],
    }));
    expect(r.rows).toEqual([{ a: 'Monday', b: 'Mar', c: 'March 5, 2015', d: '05/03/2015', e: '3-5' }]);
    expect(reasonOf(q({ measures: [m('x', 'FORMAT(DATE(2015, 3, 5), "hh:nn")')] }))).toContain('FORMAT');
    expect(reasonOf(q({ measures: [m('x', 'FORMAT(1.5, "0.0")')] }))).toContain('FORMAT');
  });

  test('unsupportedFunctionsStayUnsupported', () => {
    expect(reasonOf(q({ measures: [m('x', 'RANKX(ALL(f[airport]), [Rate], , 1)')] }))).toContain('RANKX');
    expect(reasonOf(q({ measures: [m('x', 'SUMX(VALUES(f), 1)')] }))).toContain('VALUES');
    expect(reasonOf(q({ measures: [m('x', 'IF(1, "a", 2)')] }))).toBeDefined();
    expect(reasonOf(q({ measures: [m('x', 'SUMX(ALL(f[airport]), f[airport])')] }))).toBeDefined();
  });

  test('blankArgumentsGuarded', async () => {
    // How DAX treats BLANK here is unverified (R13): static BLANK is Unsupported, a runtime BLANK is an engine error.
    expect(reasonOf(q({ measures: [m('x', 'ROUND(BLANK(), 0)')] }))).toBe('ROUND of BLANK');
    expect(reasonOf(q({ measures: [m('x', 'DATE(2015, BLANK(), 1)')] }))).toBe('DATE of BLANK');
    for (const dax of ['ABS([Del])', 'INT([Del])', 'ROUND([Del], 0)', 'ROUND(1, [Del])', 'VALUE([Del])', 'DATE(2015, 1, [Del])']) {
      // Del is BLANK for airport C.
      await expect(ev.evaluate(q({ ...byAirport, measures: [m('x', dax)] })), dax).rejects.toThrow(/of BLANK/);
    }
    expect(reasonOf(q({ measures: [m('x', 'DATE(-1, 1, 1)')] }))).toContain('negative year');
    await expect(ev.evaluate(q({ measures: [m('x', 'DATE(0 - 5, 1, 1)')] }))).rejects.toThrow(/negative year/);
    expect(await one('DATE(15, 1, 1)')).toBe('1915-01-01T00:00:00');
  });

  test('formatNeedsEnUsCulture', async () => {
    const fr: Model = { ...model, culture: 'fr-FR' };
    expect(reasonOf(q({ measures: [m('x', 'FORMAT(DATE(2015, 3, 5), "ddd")')] }), fr)).toBe('FORMAT in culture fr-FR');
    expect(reasonOf(q({ measures: [m('x', 'FORMAT(DATE(2015, 3, 5), "ddd")')] }), { ...model, culture: 'EN' }))
      .toBeUndefined();
  });

  test('wholeTableWithUnavailableColumnRefused', () => {
    const broken: Model = { ...model, unsupported: [{ where: 'column f[airline]', reason: 'data type x' }] };
    expect(reasonOf(q({ measures: [m('x', 'SUMX(f, [Ops])')] }), broken)).toContain('airline is not available');
  });

  test('selectedValueGroupedButFilteredOnTable', async () => {
    // Grouped by airport, but no f row has delayed = 5: every group's selection is empty, so alt.
    const r = await run(q({ ...byAirport, measures: [m('v', 'CALCULATE(SELECTEDVALUE(f[airport], "none"), f[delayed] = 5)')] }));
    expect(r.rows.map((x) => x.v)).toEqual(['none', 'none', 'none']);
  });

  test('mixedCaseText', async () => {
    const deltaOnly: ColFilter = { col: { table: 'k', column: 'name' }, sql: (c) => `lower(${c}) = 'delta'` };
    // 'Delta', 'DELTA' and 'delta' are one value.
    expect(await one('SELECTEDVALUE(k[name], "many")', { filters: [deltaOnly] })).toBe('DELTA');
    expect(await one('SELECTEDVALUE(k[name], "many")')).toBe('many');
    // RANKX over a text category: three candidates (delta 3, Echo 4, BLANK 5), not five.
    const r = await run(q({
      groupBy: [{ table: 'k', column: 'name' }], orderBy: [{ key: 'g0', dir: 'asc' }],
      measures: [m('rk', 'RANKX(ALL(k[name]), CALCULATE(SUM(k[v])))'), m('n', 'COUNTX(ALL(k[name]), 1)')],
    }));
    expect(r.rows).toEqual([
      { g0: 'DELTA', rk: 3, n: 3 },
      { g0: 'Echo', rk: 2, n: 3 },
      { g0: null, rk: 1, n: 3 },
    ]);
  });

  test('measureInCalculatedColumn', async () => {
    await engine.exec(`CREATE TABLE ff AS SELECT * FROM f`);
    const ff: Table = {
      name: 'ff',
      columns: [
        col('ff', 'airport', 'string'), col('ff', 'airline', 'string'),
        col('ff', 'cancelled', 'int64'), col('ff', 'delayed', 'int64'),
        col('ff', 'Airport Rows', 'int64', { expression: '[AirportRows]' }),
        col('ff', 'Same Rows', 'int64', { expression: '[FFRows]' }),
      ],
      measures: [
        { table: 'ff', name: 'AirportRows', expression: 'CALCULATE(COUNTROWS(ff), ALLEXCEPT(ff, ff[airport]))' },
        { table: 'ff', name: 'FFRows', expression: 'COUNTROWS(ff)' },
      ],
      partitions: [],
    };
    const mdl = baseModel([ff]);
    expect(await materializeCalculated(engine, mdl)).toEqual([]);
    // Context transition per row: the airport's rows, and the rows identical to the current one.
    expect(await engine.query(`SELECT airport, "Airport Rows" AS a, "Same Rows" AS s FROM ff ORDER BY airport, airline, delayed`))
      .toEqual([
        { airport: 'A', a: 3, s: 1 }, { airport: 'A', a: 3, s: 1 }, { airport: 'A', a: 3, s: 1 },
        { airport: 'B', a: 2, s: 1 }, { airport: 'B', a: 2, s: 1 }, { airport: 'C', a: 1, s: 1 },
      ]);
  });

  test('rerunReplacesItems', async () => {
    const t: Table = {
      name: 'rr',
      columns: [col('rr', 'x', 'int64', { sourceColumn: 'x' })],
      measures: [],
      partitions: [{ kind: 'calculated', expression: 'DATATABLE("x", INTEGER, {{1}})' }],
    };
    const mdl = baseModel([t]);
    mdl.unsupported.push({ where: 'column f[other]', reason: 'from load' });
    t.partitions[0] = { kind: 'calculated', expression: 'GENERATESERIES(1, 2)' };
    await materializeCalculated(engine, mdl);
    await materializeCalculated(engine, mdl);
    expect(mdl.unsupported.map((u) => u.where)).toEqual(['column f[other]', 'table rr']);
    t.partitions[0] = { kind: 'calculated', expression: 'DATATABLE("x", INTEGER, {{1}})' };
    expect(await materializeCalculated(engine, mdl)).toEqual([]);
    expect(mdl.unsupported.map((u) => u.where)).toEqual(['column f[other]']);
  });

  test('calculatedColumnDayName', async () => {
    const d: Table = {
      name: 'd',
      columns: [
        col('d', 'DAY', 'int64'),
        col('d', 'Day Name', 'string', { expression: 'FORMAT(DATE(2015,12,d[DAY]),"ddd")' }),
        col('d', 'Bad', 'string', { expression: 'PATHCONTAINS("a", "b")' }),
        col('d', 'Uses Bad', 'string', { expression: 'd[Bad] & "x"' }),
      ],
      measures: [],
      partitions: [],
    };
    const mdl = baseModel([d]);
    await engine.exec(`CREATE TABLE d ("DAY" BIGINT)`);
    await engine.exec(`INSERT INTO d VALUES (1), (7)`);
    const items = await materializeCalculated(engine, mdl);
    expect(items.map((i) => i.where)).toEqual(['column d[Bad]', 'column d[Uses Bad]']);
    expect(items[0].reason).toContain('PATHCONTAINS');
    expect(await engine.query(`SELECT "Day Name", "Bad" FROM d ORDER BY "DAY"`))
      .toEqual([{ 'Day Name': 'Tue', Bad: null }, { 'Day Name': 'Mon', Bad: null }]);
    // The query compiler uses materialized columns, and refuses the ones filled with NULL.
    const r = await run(q({
      groupBy: [{ table: 'd', column: 'Day Name' }], measures: [m('n', 'COUNTROWS(d)')],
      orderBy: [{ key: 'g0', dir: 'asc' }],
    }), new SqlEvaluator(engine, mdl));
    expect(r.rows).toEqual([{ g0: 'Mon', n: 1 }, { g0: 'Tue', n: 1 }]);
    expect(reasonOf(q({ groupBy: [{ table: 'd', column: 'Bad' }], measures: [m('n', 'COUNTROWS(d)')] }), mdl))
      .toContain('d[Bad]');
    // A failed calculated column is only skipped when iterating the table.
    expect((await run(q({ measures: [m('n', 'SUMX(d, CALCULATE(COUNTROWS(d)))')] }), new SqlEvaluator(engine, mdl))).rows)
      .toEqual([{ n: 2 }]);
  });

  test('datatable', async () => {
    const t: Table = {
      name: 'dt',
      columns: [col('dt', 'Cause', 'string', { sourceColumn: 'Cause' })],
      measures: [],
      partitions: [{ kind: 'calculated', expression: 'DATATABLE("Cause", STRING, {{"Air System"},{"Security"}})' }],
    };
    const lst: Table = {
      name: 'lst',
      columns: [col('lst', 'Value', 'string', { sourceColumn: '[Value]' })],
      measures: [],
      partitions: [{ kind: 'calculated', expression: '{1, 2.5, 3}' }],
    };
    const mdl = baseModel([t, lst]);
    expect(await materializeCalculated(engine, mdl)).toEqual([]);
    expect(await engine.query(`SELECT * FROM dt`)).toEqual([{ Cause: 'Air System' }, { Cause: 'Security' }]);
    expect(await engine.query(`SELECT * FROM lst ORDER BY 1`)).toEqual([{ Value: 1 }, { Value: 2.5 }, { Value: 3 }]);
    // The declared DATATABLE / list types replace the TMDL default.
    expect(mdl.tables[4].columns[0].dataType).toBe('double');
    const bad: Table = { ...t, name: 'bad', partitions: [{ kind: 'calculated', expression: 'GENERATESERIES(1, 3)' }] };
    const badModel = baseModel([bad]);
    const items = await materializeCalculated(engine, badModel);
    expect(items).toHaveLength(1);
    expect(items[0].where).toBe('table bad');
    expect(items[0].reason).toContain('GENERATESERIES');
    // Queries refuse the table rather than read whatever an earlier load left under its name.
    expect(reasonOf(q({ measures: [m('n', 'COUNTROWS(bad)')] }), badModel)).toContain('table bad is not available');
  });
});

const refFiles = await fixtureFiles('tests/fixtures/flight');
const ref = await loadModel(refFiles, 'Flight_Delay_Diagnostic.SemanticModel');

describe('reference model', () => {
  const groupFor: Record<string, { table: string; column: string }> = {
    flights_dec2015_clean: { table: 'flights_dec2015_clean', column: 'ORIGIN_AIRPORT' },
    'Cascade Summary': { table: 'Cascade Summary', column: 'Previous flight status' },
    'Delay Causes': { table: 'Delay Causes', column: 'Cause' },
  };

  test('allReferenceMeasuresCompile', () => {
    const ms = ref.tables.flatMap((t) => t.measures);
    expect(ms).toHaveLength(15);
    for (const ms1 of ms) {
      const meas = [{ key: 'v', expr: parseDax(ms1.expression) }];
      expect(compileQuery(ref, q({ measures: meas })), ms1.name).not.toHaveProperty('unsupported');
      expect(compileQuery(ref, q({ groupBy: [groupFor[ms1.table]], measures: meas, totals: true })), ms1.name)
        .not.toHaveProperty('unsupported');
    }
  });

  test('materializesReferenceCalculatedItems', async () => {
    const engine = await createNodeEngine();
    try {
      for (const t of ref.tables) if (t.partitions[0]?.kind === 'm') await engine.exec(emptyTableSql(t));
      expect(await materializeCalculated(engine, ref)).toEqual([]);
      expect(await engine.query(`SELECT COUNT(*) AS n FROM "Delay Causes"`)).toEqual([{ n: 5 }]);
      const r = await new SqlEvaluator(engine, ref).evaluate(q({
        groupBy: [groupFor['Delay Causes']], measures: [{ key: 'v', expr: parseDax('[Delay Minutes]') }],
      }));
      // flights is empty here, so every cause's minutes are blank and the rows are dropped.
      expect(r).toEqual({ rows: [] });
    } finally {
      await engine.close();
    }
  });
});
