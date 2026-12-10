import { afterEach, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { applyStep, createDataset, datasetModel, importCsv, removeStep } from '../../src/data/dataset';
import { addMeasure, removeMeasure, updateMeasure } from '../../src/data/measures';
import { datasetProject } from '../../src/data/workspace';
import { addField, addVisual, findVisual, newBuiltReport, setSort } from '../../src/builder/report';
import { buildVisualQuery } from '../../src/query/visualQuery';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { FieldRef } from '../../src/report/types';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});
const enc = (s: string) => new TextEncoder().encode(s);
async function shop() {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', enc('region,amount,qty\nNorth,10,1\nSouth,2.5,4\nNorth,1,2\n'));
  return ds;
}
const column = (name: string): FieldRef => ({ kind: 'column', table: 'shop', name });
const measure = (name: string): FieldRef => ({ kind: 'measure', table: 'shop', name });

describe('the built report', () => {
  test('aNewDatasetHasAnEmptyBuiltReportThatSurvivesAddDataAndShaping', async () => {
    const ds = await shop();
    expect(ds.report).toEqual(newBuiltReport());
    expect(ds.measures).toEqual([]);
    const a = addVisual(ds.report, 'page1', 'card');
    ds.report = addField(a.report, a.visual, 'Values', column('amount'), datasetModel(ds));
    const kept = ds.report;
    await importCsv(ds, 'more.csv', enc('x\n1\n'));
    expect(await applyStep(ds, 'shop', { kind: 'changeType', column: 'qty', to: 'double' })).toEqual({ ok: true });
    expect(ds.report).toBe(kept);
    expect(datasetProject(ds, 'shop').report).toBe(kept);
  });

  test('renamesFollowIntoTheReportAndBackWhenTheStepIsRemoved', async () => {
    const ds = await shop();
    const a = addVisual(ds.report, 'page1', 'clusteredColumnChart');
    let r = addField(a.report, a.visual, 'Category', column('region'), datasetModel(ds));
    r = addField(r, a.visual, 'Y', column('amount'), datasetModel(ds));
    ds.report = setSort(r, a.visual, { field: column('region'), dir: 'asc' });
    expect(await applyStep(ds, 'shop', { kind: 'rename', column: 'amount', to: 'Sales' })).toEqual({ ok: true });
    expect(await applyStep(ds, 'shop', { kind: 'rename', column: 'region', to: 'Area' })).toEqual({ ok: true });
    const v = () => findVisual(ds.report, a.visual)!.visual;
    expect(v().roles.Category[0].field).toEqual(column('Area'));
    expect(v().roles.Y[0]).toMatchObject({ field: { kind: 'aggregation', name: 'Sales', fn: 'sum' }, displayName: 'Sum of Sales' });
    expect(v().sort).toEqual([{ field: column('Area'), dir: 'asc' }]);
    // The visual still runs on the renamed columns.
    const p = datasetProject(ds, 'shop');
    const page = findVisual(p.report, a.visual)!.page;
    const spec = buildVisualQuery(p.report, page, v(), p.model, { slicers: new Map(), filterOverrides: new Map() });
    if (spec === null || 'unsupported' in spec) throw new Error(JSON.stringify(spec));
    expect(await new SqlEvaluator(ds.engine, p.model).evaluate(spec.query)).toEqual({
      rows: [{ g0: 'North', [v().roles.Y[0].queryRef]: 11 }, { g0: 'South', [v().roles.Y[0].queryRef]: 2.5 }],
    });
    // Removing the first rename gives the column its old name back, in the report too.
    expect(await removeStep(ds, 'shop', 0)).toEqual({ ok: true });
    expect(v().roles.Y[0]).toMatchObject({ field: { name: 'amount' }, displayName: 'Sum of amount' });
    expect(v().roles.Category[0].field).toEqual(column('Area'));
  });
});

describe('measures', () => {
  test('addMeasureValidatesByRunningIt', async () => {
    const ds = await shop();
    expect(await addMeasure(ds, { table: 'SHOP', name: ' Revenue ', expression: 'SUM(shop[amount])', formatString: '#,0.00' }))
      .toEqual({ ok: true, value: 13.5 });
    expect(ds.measures).toEqual([{ table: 'shop', name: 'Revenue', expression: 'SUM(shop[amount])', formatString: '#,0.00' }]);
    expect(datasetModel(ds).tables[0].measures).toEqual(ds.measures);
    expect(datasetProject(ds, 'shop').model.tables[0].measures).toEqual(ds.measures);
    // Another measure can use it.
    expect(await addMeasure(ds, { table: 'shop', name: 'Double', expression: '[Revenue] * 2' })).toEqual({ ok: true, value: 27 });
  });

  test('aBadMeasureIsRefusedWithTheReason', async () => {
    const ds = await shop();
    await addMeasure(ds, { table: 'shop', name: 'Revenue', expression: 'SUM(shop[amount])' });
    const refused = async (m: { table: string; name: string; expression: string; formatString?: string }, re: RegExp) => {
      const r = await addMeasure(ds, m);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(re);
    };
    await refused({ table: 'shop', name: 'X', expression: 'SUM(shop[amount]' }, /syntax/i);
    await refused({ table: 'shop', name: 'X', expression: 'SUM(shop[nope])' }, /nope/);
    await refused({ table: 'shop', name: 'X', expression: 'PATH(1, 2)' }, /PATH/);
    await refused({ table: 'shop', name: 'X', expression: '   ' }, /formula/i);
    await refused({ table: 'shop', name: '  ', expression: '1' }, /name/i);
    await refused({ table: 'shop', name: 'revenue', expression: '1' }, /already/);
    await refused({ table: 'shop', name: 'Amount', expression: '1' }, /column/);
    await refused({ table: 'nope', name: 'X', expression: '1' }, /table/i);
    await refused({ table: 'shop', name: 'X', expression: '[X] + 1' }, /circular/i);
    await refused({ table: 'shop', name: 'X', expression: '1', formatString: '0.0E+0' }, /format/i);
    expect(ds.measures.map((m) => m.name)).toEqual(['Revenue']);
  });

  test('updateMeasureRenamesItsUsesAndRefusesBreakingAnother', async () => {
    const ds = await shop();
    await addMeasure(ds, { table: 'shop', name: 'Revenue', expression: 'SUM(shop[amount])' });
    const a = addVisual(ds.report, 'page1', 'card');
    ds.report = addField(a.report, a.visual, 'Values', measure('Revenue'), datasetModel(ds));
    expect(await updateMeasure(ds, 'shop', 'revenue', { table: 'shop', name: 'Income', expression: 'SUM(shop[amount]) + 1' }))
      .toEqual({ ok: true, value: 14.5 });
    expect(ds.measures).toEqual([{ table: 'shop', name: 'Income', expression: 'SUM(shop[amount]) + 1' }]);
    expect(findVisual(ds.report, a.visual)!.visual.roles.Values[0].field).toEqual(measure('Income'));
    // A measure that another uses can't be renamed out from under it.
    await addMeasure(ds, { table: 'shop', name: 'Twice', expression: '[Income] * 2' });
    const r = await updateMeasure(ds, 'shop', 'Income', { table: 'shop', name: 'Gross', expression: 'SUM(shop[amount])' });
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/Twice/) });
    expect(ds.measures.map((m) => m.name)).toEqual(['Income', 'Twice']);
    // A bad update leaves the measure as it was.
    expect((await updateMeasure(ds, 'shop', 'Income', { table: 'shop', name: 'Income', expression: 'SUM(' })).ok).toBe(false);
    expect(ds.measures[0].expression).toBe('SUM(shop[amount]) + 1');
    expect((await updateMeasure(ds, 'shop', 'Nope', { table: 'shop', name: 'Nope', expression: '1' })).ok).toBe(false);
    // Keeping its own name in another case is fine.
    expect((await updateMeasure(ds, 'shop', 'Twice', { table: 'shop', name: 'TWICE', expression: '[Income] * 3' })).ok).toBe(true);
  });

  test('removeMeasureTakesItOutOfTheReport', async () => {
    const ds = await shop();
    await addMeasure(ds, { table: 'shop', name: 'Revenue', expression: 'SUM(shop[amount])' });
    await addMeasure(ds, { table: 'shop', name: 'Twice', expression: '[Revenue] * 2' });
    const a = addVisual(ds.report, 'page1', 'tableEx');
    let r = addField(a.report, a.visual, 'Values', column('region'), datasetModel(ds));
    ds.report = addField(r, a.visual, 'Values', measure('Twice'), datasetModel(ds));
    expect(await removeMeasure(ds, 'shop', 'Revenue')).toEqual({ ok: false, reason: expect.stringMatching(/Twice/) });
    expect(await removeMeasure(ds, 'shop', 'twice')).toEqual({ ok: true });
    expect(ds.measures.map((m) => m.name)).toEqual(['Revenue']);
    expect(findVisual(ds.report, a.visual)!.visual.roles.Values.map((p) => p.field)).toEqual([column('region')]);
    expect(await removeMeasure(ds, 'shop', 'Twice')).toEqual({ ok: false, reason: expect.stringMatching(/no measure/i) });
    r = ds.report;
  });

  test('measuresFollowColumnRenamesAndNeverSwitchToAnotherColumn', async () => {
    const e = await createNodeEngine();
    engines.push(e);
    const ds = createDataset(e);
    await importCsv(ds, 'sales.csv', enc('amount,cost\n10,1\n5,2\n'));
    const sales = (name: string): FieldRef => ({ kind: 'measure', table: 'sales', name });
    const card = addVisual(ds.report, 'page1', 'card');
    const value = async (name: string) => {
      const p = datasetProject(ds, 'sales');
      const r = addField(card.report, card.visual, 'Values', sales(name), p.model);
      const v = findVisual(r, card.visual)!;
      const spec = buildVisualQuery(r, v.page, v.visual, p.model, { slicers: new Map(), filterOverrides: new Map() });
      if (spec === null || 'unsupported' in spec) return spec === null ? null : `unsupported: ${JSON.stringify(spec)}`;
      const out = await new SqlEvaluator(ds.engine, p.model).evaluate(spec.query);
      return 'rows' in out ? Object.values(out.rows[0])[0] : `unsupported: ${JSON.stringify(out)}`;
    };
    expect(await addMeasure(ds, { table: 'sales', name: 'Revenue', expression: "SUM(sales[amount]) + SUM('sales'[ Amount ]) * 0" }))
      .toMatchObject({ ok: false }); // [ Amount ] (with spaces) is no column
    expect(await addMeasure(ds, { table: 'sales', name: 'Revenue', expression: "SUM(sales[amount]) + SUM('SALES'[Amount]) * 0 // amount" }))
      .toEqual({ ok: true, value: 15 });
    expect(await addMeasure(ds, { table: 'sales', name: 'Spend', expression: 'SUM(sales[cost])' })).toEqual({ ok: true, value: 3 });

    // A rename is followed in the formula, every reference to the column and nothing else (the comment stays).
    expect(await applyStep(ds, 'sales', { kind: 'rename', column: 'amount', to: 'gross]' })).toEqual({ ok: true });
    expect(ds.measures[0].expression).toBe("SUM(sales[gross]]]) + SUM('SALES'[gross]]]) * 0 // amount");
    expect(await value('Revenue')).toBe(15);
    // Another column can then take the old name; the measure stays on its own column.
    expect(await applyStep(ds, 'sales', { kind: 'rename', column: 'cost', to: 'amount' })).toEqual({ ok: true });
    expect(ds.measures[1].expression).toBe('SUM(sales[amount])');
    expect(await value('Revenue')).toBe(15);
    expect(await value('Spend')).toBe(3);
    // Removing the steps renames back, in the measures too.
    expect(await removeStep(ds, 'sales', 1)).toEqual({ ok: true });
    expect(await removeStep(ds, 'sales', 0)).toEqual({ ok: true });
    expect(ds.measures.map((m) => m.expression)).toEqual(["SUM(sales[amount]) + SUM('SALES'[amount]) * 0 // amount", 'SUM(sales[cost])']);

    // A removed column leaves its measures showing why; another column can't take its name while they refer to it.
    expect(await applyStep(ds, 'sales', { kind: 'remove', column: 'amount' })).toEqual({ ok: true });
    expect(await value('Revenue')).toMatch(/unsupported: .*amount/);
    const refused = await applyStep(ds, 'sales', { kind: 'rename', column: 'cost', to: 'AMOUNT' });
    expect(refused).toEqual({ ok: false, reason: expect.stringMatching(/Revenue/) });
    expect(ds.tables[0].steps).toHaveLength(1);
    expect(ds.measures[1].expression).toBe('SUM(sales[cost])');
    expect(await value('Spend')).toBe(3);
    expect(await value('Revenue')).toMatch(/unsupported/);
    // Bringing the same column back (deleting the Remove step) is fine.
    expect(await removeStep(ds, 'sales', 0)).toEqual({ ok: true });
    expect(await value('Revenue')).toBe(15);
  });
});
