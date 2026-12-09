import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Column, Model, Relationship, Table } from '../../src/model/types';
import { sqlString } from '../../src/engine/engine';
import { parseDax } from '../../src/dax/parse';
import type { ColFilter } from '../../src/dax/context';
import { compileQuery, type VisualQuery } from '../../src/dax/compile';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { materializeCalculated } from '../../src/dax/calculated';
import { relationshipWhere } from '../../src/model/load';
import { createNodeEngine } from '../helpers/nodeEngine';

const col = (table: string, name: string, dataType: Column['dataType']): Column => ({
  table, name, dataType, summarizeBy: 'none', isHidden: false,
});
const table = (name: string, cols: [string, Column['dataType']][]): Table => ({
  name, columns: cols.map(([c, t]) => col(name, c, t)), measures: [], partitions: [],
});
const rel = (name: string, from: string, to: string, crossFilter: 'single' | 'both' = 'single', isActive = true): Relationship => {
  const [fromTable, fromColumn] = from.split('.');
  const [toTable, toColumn] = to.split('.');
  return { name, fromTable, fromColumn, toTable, toColumn, crossFilter, isActive };
};
const mk = (tables: Table[], relationships: Relationship[], unsupported: Model['unsupported'] = []): Model => ({
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'independent', tables, relationships, unsupported, docs: [],
});

const sales = table('sales', [['id', 'int64'], ['prod', 'string'], ['amt', 'int64']]);
const prod = table('prod', [['prod', 'string'], ['cat', 'string']]);
const salesProd = rel('sp', 'sales.prod', 'prod.prod');
const model = mk([sales, prod], [salesProd]);
const both = mk([sales, prod], [{ ...salesProd, crossFilter: 'both' }]);

// Unmatched keys: 'p9' and NULL have no prod row; 'P1' matches p1 case-insensitively.
const usales = table('usales', [['id', 'int64'], ['prod', 'string'], ['amt', 'int64']]);
const unmatched = mk([usales, prod], [rel('up', 'usales.prod', 'prod.prod')]);

// Two hops: cats → prod → sales.
const cats = table('cats', [['cat', 'string'], ['grp', 'string']]);
const chain = mk([sales, prod, cats], [salesProd, rel('pc', 'prod.cat', 'cats.cat')]);

const m = (key: string, dax: string) => ({ key, expr: parseDax(dax) });
const inList = (t: string, c: string, values: (string | number)[]): ColFilter => ({
  col: { table: t, column: c },
  sql: (x) => `${x} IN (${values.map((v) => (typeof v === 'string' ? sqlString(v) : String(v))).join(', ')})`,
});
const isNull = (t: string, c: string): ColFilter => ({ col: { table: t, column: c }, sql: (x) => `${x} IS NULL` });
const q = (p: Partial<VisualQuery>): VisualQuery => ({
  groupBy: [], measures: [], filters: [], measureFilters: [], orderBy: [], ...p,
});
const reasonOf = (vq: VisualQuery, mdl: Model) => (compileQuery(mdl, vq) as { reason?: string }).reason;
const cat = { table: 'prod', column: 'cat' };
const asc = (...keys: string[]) => keys.map((key) => ({ key, dir: 'asc' as const }));

describe('relationships', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  beforeAll(async () => {
    engine = await createNodeEngine();
    await engine.exec(`CREATE TABLE sales (id BIGINT, prod VARCHAR, amt BIGINT)`);
    await engine.exec(`INSERT INTO sales VALUES (1,'p1',10), (2,'p1',5), (3,'p2',7)`);
    await engine.exec(`CREATE TABLE prod (prod VARCHAR, cat VARCHAR)`);
    await engine.exec(`INSERT INTO prod VALUES ('p1','X'), ('p2','Y'), ('p3','Y')`);
    await engine.exec(`CREATE TABLE usales (id BIGINT, prod VARCHAR, amt BIGINT)`);
    await engine.exec(`INSERT INTO usales VALUES (1,'p1',10), (2,'p9',4), (3,NULL,2), (4,'P1',1)`);
    await engine.exec(`CREATE TABLE cats (cat VARCHAR, grp VARCHAR)`);
    await engine.exec(`INSERT INTO cats VALUES ('X','g1'), ('Y','g2')`);
    await engine.exec(`CREATE TABLE dupprod (prod VARCHAR, cat VARCHAR)`);
    await engine.exec(`INSERT INTO dupprod VALUES ('p1','X'), ('P1','Z'), ('p2','Y')`);
    await engine.exec(`CREATE TABLE csales AS SELECT * FROM sales`);
    await engine.exec(`CREATE TABLE returns (id VARCHAR, prod VARCHAR)`);
    await engine.exec(`INSERT INTO returns VALUES ('r1','p1'), ('r2','p2'), ('r3','p2')`);
    await engine.exec(`CREATE TABLE dupcats (cat VARCHAR, grp VARCHAR)`);
    await engine.exec(`INSERT INTO dupcats VALUES ('X','g1'), ('x','g9'), ('Y','g2')`);
  });
  afterAll(async () => {
    await engine.close();
  });

  const run = async (vq: VisualQuery, mdl: Model = model) => {
    const r = await new SqlEvaluator(engine, mdl).evaluate(vq);
    if ('unsupported' in r) throw new Error(`unsupported: ${r.reason}`);
    return r;
  };

  test('slicerOnDimFiltersFact', async () => {
    const r = await run(q({ filters: [inList('prod', 'cat', ['Y'])], measures: [m('s', 'SUM(sales[amt])')] }));
    expect(r.rows).toEqual([{ s: 7 }]);
  });

  test('groupByDim', async () => {
    const r = await run(q({ groupBy: [cat], measures: [m('s', 'SUM(sales[amt])')], orderBy: asc('g0') }));
    expect(r.rows).toEqual([{ g0: 'X', s: 15 }, { g0: 'Y', s: 7 }]);
  });

  test('factFilterDoesNotReachDimSingle', async () => {
    const r = await run(q({ filters: [{ col: { table: 'sales', column: 'amt' }, sql: (x) => `${x} > 6` }], measures: [m('n', 'COUNTROWS(prod)')] }));
    expect(r.rows).toEqual([{ n: 3 }]);
  });

  test('bothDirections', async () => {
    const r = await run(
      q({ filters: [{ col: { table: 'sales', column: 'amt' }, sql: (x) => `${x} > 6` }], measures: [m('n', 'COUNTROWS(prod)')] }),
      both,
    );
    expect(r.rows).toEqual([{ n: 2 }]);
  });

  test('relatedInSumx', async () => {
    const r = await run(q({ measures: [m('s', 'SUMX(sales, IF(RELATED(prod[cat])="X", sales[amt]))')] }));
    expect(r.rows).toEqual([{ s: 15 }]);
  });

  test('relatedInFilterAndChain', async () => {
    const r = await run(q({ measures: [m('n', 'COUNTX(FILTER(sales, RELATED(cats[grp])="g2"), sales[id])')] }), chain);
    expect(r.rows).toEqual([{ n: 1 }]);
  });

  test('relatedWithoutPathUnsupported', () => {
    expect(reasonOf(q({ measures: [m('s', 'SUMX(prod, RELATED(sales[amt]))')] }), model)).toContain('RELATED');
    const inactive = mk([sales, prod], [{ ...salesProd, isActive: false }]);
    expect(reasonOf(q({ measures: [m('s', 'SUMX(sales, IF(RELATED(prod[cat])="X", 1))')] }), inactive)).toContain('RELATED');
  });

  test('twoHopPropagation', async () => {
    const r = await run(q({
      groupBy: [{ table: 'cats', column: 'grp' }], measures: [m('s', 'SUM(sales[amt])')], orderBy: asc('g0'),
    }), chain);
    expect(r.rows).toEqual([{ g0: 'g1', s: 15 }, { g0: 'g2', s: 7 }]);
    const f = await run(q({ filters: [inList('cats', 'grp', ['g2'])], measures: [m('s', 'SUM(sales[amt])')] }), chain);
    expect(f.rows).toEqual([{ s: 7 }]);
  });

  test('dimAndFactColumnsWithMeasure', async () => {
    const r = await run(q({
      groupBy: [cat, { table: 'sales', column: 'id' }], measures: [m('s', 'SUM(sales[amt])')], orderBy: asc('g0', 'g1'),
    }));
    expect(r.rows).toEqual([{ g0: 'X', g1: 1, s: 10 }, { g0: 'X', g1: 2, s: 5 }, { g0: 'Y', g1: 3, s: 7 }]);
  });

  test('dimAndFactColumnsWithoutMeasureExistingCombinations', async () => {
    const r = await run(q({ groupBy: [{ table: 'sales', column: 'id' }, cat], orderBy: asc('g0') }));
    expect(r.rows).toEqual([{ g0: 1, g1: 'X' }, { g0: 2, g1: 'X' }, { g0: 3, g1: 'Y' }]);
    const f = await run(q({ groupBy: [{ table: 'sales', column: 'id' }, cat], filters: [inList('prod', 'cat', ['Y'])] }));
    expect(f.rows).toEqual([{ g0: 3, g1: 'Y' }]);
  });

  test('calculateWithRelatedTables', async () => {
    const slicerY = [inList('prod', 'cat', ['Y'])];
    const r = await run(q({
      filters: slicerY,
      measures: [
        m('allFact', 'CALCULATE(SUM(sales[amt]), ALL(sales))'),
        m('allDim', 'CALCULATE(SUM(sales[amt]), ALL(prod))'),
        m('catX', 'CALCULATE(SUM(sales[amt]), prod[cat]="X")'),
        m('exceptCat', 'CALCULATE(SUM(sales[amt]), ALLEXCEPT(sales, prod[cat]))'),
      ],
    }));
    // ALL(sales) clears the expanded table, which includes prod's columns.
    expect(r.rows).toEqual([{ allFact: 22, allDim: 22, catX: 15, exceptCat: 7 }]);
  });

  test('selectedValueEmptiedThroughRelationship', async () => {
    const r = await run(q({
      groupBy: [cat, { table: 'sales', column: 'id' }],
      measures: [m('sv', 'SELECTEDVALUE(prod[cat], "none")'), m('s', 'SUM(sales[amt])')],
      orderBy: asc('g0', 'g1'),
    }), both);
    expect(r.rows.find((x) => x.g0 === 'Y' && x.g1 === 1)).toEqual({ g0: 'Y', g1: 1, sv: 'none', s: null });
    expect(r.rows.find((x) => x.g0 === 'X' && x.g1 === 1)).toEqual({ g0: 'X', g1: 1, sv: 'X', s: 10 });
  });

  test('unmatchedFactRowsFormBlankGroup', async () => {
    const r = await run(q({
      groupBy: [cat], measures: [m('s', 'SUM(usales[amt])')], orderBy: asc('g0'), totals: true,
    }), unmatched);
    // 'P1' matches p1 (text keys compare case-insensitively); 'p9' and NULL go to the (Blank) member.
    expect(r.rows).toEqual([{ g0: 'X', s: 11 }, { g0: null, s: 6 }]);
    expect(r.totals).toEqual({ s: 17 });
    const sx = await run(q({ filters: [inList('prod', 'cat', ['X'])], measures: [m('s', 'SUM(usales[amt])')] }), unmatched);
    expect(sx.rows).toEqual([{ s: 11 }]);
    const sb = await run(q({ filters: [isNull('prod', 'cat')], measures: [m('s', 'SUM(usales[amt])')] }), unmatched);
    expect(sb.rows).toEqual([{ s: 6 }]);
    const e = await run(q({ groupBy: [{ table: 'usales', column: 'id' }, cat], orderBy: asc('g0') }), unmatched);
    expect(e.rows).toEqual([{ g0: 1, g1: 'X' }, { g0: 2, g1: null }, { g0: 3, g1: null }, { g0: 4, g1: 'X' }]);
    const rel2 = await run(q({ measures: [m('n', 'COUNTX(FILTER(usales, ISBLANK(RELATED(prod[cat]))), usales[id])')] }), unmatched);
    expect(rel2.rows).toEqual([{ n: 2 }]);
  });

  test('noBlankGroupWhenAllKeysMatch', async () => {
    const r = await run(q({ groupBy: [cat], measures: [m('one', '1')], orderBy: asc('g0') }));
    expect(r.rows).toEqual([{ g0: 'X', one: 1 }, { g0: 'Y', one: 1 }]);
  });

  test('unsupportedRelationshipFeatures', () => {
    const a = table('a', [['k', 'int64']]);
    const b = table('b', [['k', 'int64'], ['ak', 'int64']]);
    const c = table('c', [['bk', 'int64'], ['ak', 'int64']]);
    const diamond = mk([a, b, c], [rel('cb', 'c.bk', 'b.k'), rel('ba', 'b.ak', 'a.k'), rel('ca', 'c.ak', 'a.k')]);
    expect(reasonOf(q({ filters: [inList('a', 'k', [1])], measures: [m('n', 'COUNTROWS(c)')] }), diamond))
      .toContain('ambiguous relationship path');
    expect(reasonOf(q({ measures: [m('n', 'CALCULATE(SUM(sales[amt]), USERELATIONSHIP(sales[prod], prod[prod]))')] }), model))
      .toContain('USERELATIONSHIP');
    expect(reasonOf(q({ measures: [m('n', 'CALCULATE(SUM(sales[amt]), CROSSFILTER(sales[prod], prod[prod], BOTH))')] }), model))
      .toContain('CROSSFILTER');
    const m2m = mk([sales, prod], [salesProd], [{ where: relationshipWhere('sp'), reason: 'many-to-many relationship' }]);
    expect(reasonOf(q({ filters: [inList('prod', 'cat', ['Y'])], measures: [m('s', 'SUM(sales[amt])')] }), m2m))
      .toContain('many-to-many');
    expect(reasonOf(q({ measures: [m('s', 'SUMX(sales, IF(RELATED(prod[cat])="X", 1))')] }), m2m)).toContain('many-to-many');
    // Context transition over a fact row filters its expanded table; not modelled.
    expect(reasonOf(q({ measures: [m('n', 'SUMX(sales, CALCULATE(COUNTROWS(prod)))')] }), model)).toContain('context transition');
  });

  test('duplicateOneSideKeysError', async () => {
    // 'p1' and 'P1' are the same key under case-insensitive matching: Power BI refuses such data on refresh.
    const dup = mk([sales, table('dupprod', [['prod', 'string'], ['cat', 'string']])], [rel('sd', 'sales.prod', 'dupprod.prod')]);
    const ev = new SqlEvaluator(engine, dup);
    await expect(ev.evaluate(q({ filters: [inList('dupprod', 'cat', ['X'])], measures: [m('s', 'SUM(sales[amt])')] })))
      .rejects.toThrow(/duplicate keys in dupprod\[prod\]/);
    // RELATED's scalar subquery finds two rows for p1: an engine error, not an arbitrary pick.
    await expect(ev.evaluate(q({ measures: [m('s', 'SUMX(sales, IF(RELATED(dupprod[cat])="X", 1))')] }))).rejects.toThrow();
  });

  test('relatedInCalculatedColumn', async () => {
    const csales = table('csales', [['id', 'int64'], ['prod', 'string'], ['amt', 'int64']]);
    csales.columns.push({ ...col('csales', 'pcat', 'string'), expression: 'RELATED(prod[cat])' });
    const mdl = mk([csales, prod], [rel('cp', 'csales.prod', 'prod.prod')]);
    expect(await materializeCalculated(engine, mdl)).toEqual([]);
    expect(await engine.query(`SELECT id, pcat FROM csales ORDER BY id`))
      .toEqual([{ id: 1, pcat: 'X' }, { id: 2, pcat: 'X' }, { id: 3, pcat: 'Y' }]);
  });

  test('valuesAndAllIncludeBlankRow', async () => {
    // DAX VALUES/ALL of a one-side column include the (Blank) member when many-side keys are unmatched.
    const r = await run(q({
      measures: [
        m('s', 'SUMX(VALUES(prod[cat]), CALCULATE(SUM(usales[amt])))'),
        m('nv', 'SUMX(VALUES(prod[cat]), 1)'),
        m('na', 'SUMX(ALL(prod[cat]), 1)'),
        m('nt', 'SUMX(ALL(prod), 1)'),
      ],
    }), unmatched);
    expect(r.rows).toEqual([{ s: 17, nv: 3, na: 3, nt: 4 }]);
    // A filter on the column excludes the (Blank) row; with no unmatched keys there is none.
    const x = await run(q({ filters: [inList('prod', 'cat', ['X'])], measures: [m('nv', 'SUMX(VALUES(prod[cat]), 1)')] }), unmatched);
    expect(x.rows).toEqual([{ nv: 1 }]);
    const none = await run(q({ measures: [m('nv', 'SUMX(VALUES(prod[cat]), 1)'), m('na', 'SUMX(ALL(prod), 1)')] }));
    expect(none.rows).toEqual([{ nv: 2, na: 3 }]);
  });

  test('transitionThroughExpandedTableToOtherFactUnsupported', async () => {
    const returns = table('returns', [['id', 'string'], ['prod', 'string']]);
    returns.measures.push({ table: 'returns', name: 'Returns', expression: 'COUNTROWS(returns)' });
    const star = mk([sales, prod, returns], [salesProd, rel('rp', 'returns.prod', 'prod.prod')]);
    // In DAX the sales row filters its expanded table (prod), which then filters returns: not modelled, refused.
    expect(reasonOf(q({ measures: [m('x', 'SUMX(sales, [Returns])')] }), star)).toContain('context transition');
    // The same measure without a fact-row transition propagates normally.
    const r = await run(q({ groupBy: [cat], measures: [m('n', '[Returns]')], orderBy: asc('g0') }), star);
    expect(r.rows).toEqual([{ g0: 'X', n: 1 }, { g0: 'Y', n: 2 }]);
  });

  test('allDimKeepsFactFilter', async () => {
    const r = await run(q({
      filters: [inList('sales', 'amt', [10, 5]), inList('prod', 'cat', ['Y'])],
      measures: [m('s', 'CALCULATE(SUM(sales[amt]), ALL(prod))')],
    }));
    expect(r.rows).toEqual([{ s: 15 }]);
  });

  test('dimGroupingWithSnowflakeFilter', async () => {
    const r = await run(q({
      groupBy: [{ table: 'prod', column: 'prod' }], filters: [inList('cats', 'grp', ['g2'])],
      measures: [m('s', 'SUM(sales[amt])')], orderBy: asc('g0'),
    }), chain);
    expect(r.rows).toEqual([{ g0: 'p2', s: 7 }]);
  });

  test('duplicateKeysOnSecondHopError', async () => {
    const dupChain = mk([sales, prod, table('dupcats', [['cat', 'string'], ['grp', 'string']])],
      [salesProd, rel('pd', 'prod.cat', 'dupcats.cat')]);
    await expect(new SqlEvaluator(engine, dupChain).evaluate(q({
      filters: [inList('dupcats', 'grp', ['g2'])], measures: [m('s', 'SUM(sales[amt])')],
    }))).rejects.toThrow(/duplicate keys in dupcats\[cat\]/);
  });
});
