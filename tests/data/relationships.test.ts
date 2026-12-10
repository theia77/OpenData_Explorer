import { afterEach, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { applyStep, createDataset, datasetModel, importCsv, importRows, removeStep, type Dataset } from '../../src/data/dataset';
import { addRelationship, relateColumns, relationshipText, removeRelationship } from '../../src/data/relationships';
import { addMeasure } from '../../src/data/measures';
import { datasetProject } from '../../src/data/workspace';
import { addField, addVisual, findVisual } from '../../src/builder/report';
import { buildVisualQuery } from '../../src/query/visualQuery';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { FieldRef } from '../../src/report/types';
import type { Row } from '../../src/engine/engine';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});
const enc = (s: string) => new TextEncoder().encode(s);

/**
 * sales.cust → customers.id. 'c1' matches C1 (text keys ignore case, as in Power BI), C9 matches nothing, order 5
 * has a blank key, C3's region is blank and C4 has no sales.
 */
async function shop(): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', enc(
    'order,cust,product,amount\n1,C1,Tea,10\n2,c1,Coffee,5\n3,C2,Tea,7\n4,C9,Tea,3\n5,,Coffee,2\n6,C3,Tea,4\n7,C2,Coffee,1.5\n',
  ));
  await importCsv(ds, 'customers.csv', enc('id,region,name\nC1,North,Ann\nC2,South,Bob\nC3,,Cy\nC4,West,Dee\n'));
  return ds;
}
const col = (table: string, name: string): FieldRef => ({ kind: 'column', table, name });
const ok = async <T extends { ok: boolean }>(p: Promise<T>): Promise<Extract<T, { ok: true }>> => {
  const r = await p;
  if (!r.ok) throw new Error((r as unknown as { reason: string }).reason);
  return r as Extract<T, { ok: true }>;
};

/** Runs a built visual (fields in role order) and returns its rows. */
async function runVisual(ds: Dataset, type: Parameters<typeof addVisual>[2], fields: [string, FieldRef][]): Promise<Row[]> {
  const a = addVisual(ds.report, 'page1', type);
  let r = a.report;
  for (const [role, f] of fields) r = addField(r, a.visual, role, f, datasetModel(ds));
  ds.report = r;
  const p = datasetProject(ds, 'shop');
  const { page, visual } = findVisual(p.report, a.visual)!;
  const spec = buildVisualQuery(p.report, page, visual, p.model, { slicers: new Map(), filterOverrides: new Map() });
  if (spec === null || 'unsupported' in spec) throw new Error(JSON.stringify(spec));
  const out = await new SqlEvaluator(ds.engine, p.model).evaluate(spec.query);
  if ('unsupported' in out) throw new Error(out.reason);
  const keys = Object.values(visual.roles).flat().map((x) => x.queryRef);
  // Rows as [group values..., measure values...] in role order, sorted, so they compare with a SQL GROUP BY.
  return out.rows.map((row) => {
    const groups = Object.keys(row).filter((k) => /^g\d+$/.test(k)).sort().map((k) => row[k]);
    return [...groups, ...keys.filter((k) => k in row).map((k) => row[k])] as unknown as Row;
  });
}
const sortRows = (rows: unknown[]) => [...rows].map((r) => JSON.stringify(Object.values(r as object))).sort();

describe('relationships feed the model', () => {
  test('aMeasureGroupedByAColumnOfTheRelatedTableEqualsASqlJoinWithUnmatchedAndBlankKeys', async () => {
    const ds = await shop();
    const created = await ok(addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'id' }));
    expect(created.relationship).toMatchObject({
      fromTable: 'sales', fromColumn: 'cust', toTable: 'customers', toColumn: 'id', crossFilter: 'single', isActive: true,
    });
    expect(datasetModel(ds).relationships).toEqual([created.relationship]);
    expect(relationshipText(created.relationship)).toBe('sales[cust] to customers[id]');

    // Hand-written joins: text keys ignore case; unmatched and blank keys land in the blank row of customers.
    const join = 'FROM sales s LEFT JOIN customers c ON lower(s.cust) = lower(c.id)';
    const byRegion = await ds.engine.query(`SELECT c.region, SUM(s.amount) AS v ${join} GROUP BY c.region`);
    expect(sortRows(byRegion)).toEqual(sortRows([['North', 15], ['South', 8.5], [null, 9]]));
    expect(sortRows(await runVisual(ds, 'clusteredColumnChart', [['Category', col('customers', 'region')], ['Y', col('sales', 'amount')]])))
      .toEqual(sortRows(byRegion));

    const byName = await ds.engine.query(`SELECT c.name, SUM(s.amount) AS v ${join} GROUP BY c.name`);
    expect(sortRows(byName)).toEqual(sortRows([['Ann', 15], ['Bob', 8.5], ['Cy', 4], [null, 5]]));
    expect(sortRows(await runVisual(ds, 'clusteredBarChart', [['Category', col('customers', 'name')], ['Y', col('sales', 'amount')]])))
      .toEqual(sortRows(byName));

    // Two grouping columns from both tables, and a measure.
    expect(await addMeasure(ds, { table: 'sales', name: 'Orders', expression: 'COUNTROWS(sales)' })).toEqual({ ok: true, value: 7 });
    const both = await ds.engine.query(`SELECT c.region, s.product, COUNT(*) AS n ${join} GROUP BY c.region, s.product`);
    const table = await runVisual(ds, 'tableEx', [
      ['Values', col('customers', 'region')], ['Values', col('sales', 'product')], ['Values', { kind: 'measure', table: 'sales', name: 'Orders' }],
    ]);
    expect(sortRows(table)).toEqual(sortRows(both));
    expect(both).toHaveLength(6);

    // A filter on the related table reaches the measure.
    expect(await addMeasure(ds, { table: 'sales', name: 'North sales', expression: 'CALCULATE(SUM(sales[amount]), customers[region] = "North")' }))
      .toEqual({ ok: true, value: 15 });
    expect(await addMeasure(ds, { table: 'sales', name: 'Related', expression: 'SUMX(sales, IF(RELATED(customers[name]) = "Bob", sales[amount], 0))' }))
      .toEqual({ ok: true, value: 8.5 });
  });

  test('wholeNumberKeysWithBlanksMatchASqlJoinToo', async () => {
    const e = await createNodeEngine();
    engines.push(e);
    const ds = createDataset(e);
    await importRows(ds, 'orders', 'orders.xlsx', [{ name: 'cust', type: 'int64' }, { name: 'amount', type: 'decimal' }],
      [[1, 5.25], [2, 7], [1, 1.5], [3, 2], [null, 4], [2, 0.25]], []);
    await importRows(ds, 'people', 'people.xlsx', [{ name: 'id', type: 'int64' }, { name: 'team', type: 'string' }],
      [[1, 'Red'], [2, 'Blue'], [9, 'Red']], []);
    await ok(addRelationship(ds, { table: 'orders', column: 'cust' }, { table: 'people', column: 'id' }));
    const sql = await e.query('SELECT p.team, SUM(o.amount) AS v FROM orders o LEFT JOIN people p ON o.cust = p.id GROUP BY p.team');
    expect(sortRows(sql)).toEqual(sortRows([['Red', 6.75], ['Blue', 7.25], [null, 6]]));
    expect(sortRows(await runVisual(ds, 'clusteredColumnChart', [['Category', col('people', 'team')], ['Y', col('orders', 'amount')]])))
      .toEqual(sortRows(sql));
  });
});

describe('creating and deleting', () => {
  test('refusesWithTheReason', async () => {
    const ds = await shop();
    const reason = async (many: [string, string], one: [string, string]) => {
      const r = await addRelationship(ds, { table: many[0], column: many[1] }, { table: one[0], column: one[1] });
      return r.ok ? 'created' : r.reason;
    };
    expect(await reason(['customers', 'id'], ['sales', 'cust'])).toBe(
      'sales[cust] can\'t be the "one" side: its values are not unique (C1 appears 2 times; text is compared ignoring case). Choose the column whose values are each listed once.',
    );
    expect(await reason(['sales', 'product'], ['customers', 'region'])).toBe(
      'customers[region] can\'t be the "one" side: it has blank values. Every row there needs a value.',
    );
    expect(await reason(['sales', 'amount'], ['customers', 'id'])).toBe(
      'The columns have different types: sales[amount] is Decimal number and customers[id] is Text. Change a type in the Data view first.',
    );
    expect(await reason(['sales', 'cust'], ['sales', 'order'])).toBe('A relationship joins two different tables.');
    expect(await reason(['sales', 'nope'], ['customers', 'id'])).toBe('sales has no column nope.');
    expect(await reason(['nope', 'x'], ['customers', 'id'])).toBe('No table named nope.');
    expect(ds.relationships).toEqual([]);

    expect(await reason(['SALES', 'Cust'], ['customers', 'ID'])).toBe('created');
    expect(ds.relationships[0]).toMatchObject({ fromTable: 'sales', fromColumn: 'cust', toTable: 'customers', toColumn: 'id' });
    expect(await reason(['sales', 'cust'], ['customers', 'id'])).toBe('sales[cust] and customers[id] are already related.');
    expect(await reason(['sales', 'product'], ['customers', 'name'])).toBe(
      'sales and customers are already connected by sales[cust] to customers[id]. A second path between them would make filters ambiguous.',
    );
  });

  test('textKeysThatDifferOnlyInCaseAreNotUnique', async () => {
    const ds = await shop();
    await importCsv(ds, 'codes.csv', enc('code,label\nab,x\nAB,y\n'));
    const r = await addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'codes', column: 'code' });
    expect(r).toEqual({
      ok: false,
      reason: 'codes[code] can\'t be the "one" side: its values are not unique (AB appears 2 times; text is compared ignoring case). Choose the column whose values are each listed once.',
    });
  });

  test('draggingAColumnOntoAnotherFindsTheOneSide', async () => {
    const ds = await shop();
    // Dragged customers[id] onto sales[cust]: sales[cust] repeats, so customers[id] is the one side.
    const r = await ok(relateColumns(ds, { table: 'customers', column: 'id' }, { table: 'sales', column: 'cust' }));
    expect(r.relationship).toMatchObject({ fromTable: 'sales', fromColumn: 'cust', toTable: 'customers', toColumn: 'id' });
    expect(removeRelationship(ds, r.relationship.name)).toBe(true);
    expect(ds.relationships).toEqual([]);
    expect(removeRelationship(ds, r.relationship.name)).toBe(false);
    // Dropped onto a unique column: that one is the one side.
    const back = await ok(relateColumns(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'id' }));
    expect(back.relationship).toMatchObject({ fromTable: 'sales', toTable: 'customers' });
    // Neither side unique: the reason names the column dropped onto.
    removeRelationship(ds, back.relationship.name);
    const neither = await relateColumns(ds, { table: 'customers', column: 'region' }, { table: 'sales', column: 'product' });
    expect(neither).toMatchObject({ ok: false, reason: expect.stringMatching(/^sales\[product\] can't be the "one" side/) });
  });
});

describe('shaping a related column', () => {
  test('renamingOrRemovingARelatedColumnRemovesTheRelationshipAndSaysSo', async () => {
    const ds = await shop();
    await ok(addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'id' }));
    // Other columns: nothing to say.
    expect(await applyStep(ds, 'customers', { kind: 'rename', column: 'name', to: 'who' })).toEqual({ ok: true });
    expect(ds.relationships).toHaveLength(1);
    expect(await applyStep(ds, 'customers', { kind: 'rename', column: 'id', to: 'key' })).toEqual({
      ok: true,
      notice: 'The relationship sales[cust] to customers[id] was removed because customers[id] was renamed to key.',
    });
    expect(ds.relationships).toEqual([]);
    expect(datasetModel(ds).relationships).toEqual([]);

    await ok(addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'key' }));
    // Removing the rename step gives the column its old name back, which also ends the relationship.
    expect(await removeStep(ds, 'customers', 1)).toEqual({
      ok: true,
      notice: 'The relationship sales[cust] to customers[key] was removed because customers[key] was renamed to id.',
    });
    await ok(addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'id' }));
    expect(await applyStep(ds, 'sales', { kind: 'remove', column: 'cust' })).toEqual({
      ok: true,
      notice: 'The relationship sales[cust] to customers[id] was removed because sales[cust] was removed.',
    });
    expect(ds.relationships).toEqual([]);
    // Even a rename that only changes case.
    expect(await removeStep(ds, 'sales', 0)).toEqual({ ok: true });
    await ok(addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 'customers', column: 'id' }));
    expect(await applyStep(ds, 'sales', { kind: 'rename', column: 'cust', to: 'Cust' })).toEqual({
      ok: true,
      notice: 'The relationship sales[cust] to customers[id] was removed because sales[cust] was renamed to Cust.',
    });
  });

  test('aTypeChangeThatMakesTheKeyTypesDifferRemovesTheRelationship', async () => {
    const e = await createNodeEngine();
    engines.push(e);
    const ds = createDataset(e);
    await importRows(ds, 'orders', 'o.xlsx', [{ name: 'cust', type: 'int64' }], [[1], [2]], []);
    await importRows(ds, 'people', 'p.xlsx', [{ name: 'id', type: 'int64' }], [[1], [2]], []);
    await ok(addRelationship(ds, { table: 'orders', column: 'cust' }, { table: 'people', column: 'id' }));
    expect(await applyStep(ds, 'people', { kind: 'changeType', column: 'id', to: 'string' })).toEqual({
      ok: true,
      notice: 'The relationship orders[cust] to people[id] was removed because people[id] is now Text and orders[cust] is Whole number.',
    });
    expect(ds.relationships).toEqual([]);
  });
});
