import { describe, expect, test } from 'vitest';
import { autoTitle, newBuiltReport } from '../../src/builder/report';
import { applyTemplate, blankCsv, matchColumns, repeatedRows, TEMPLATES, type TemplateId } from '../../src/builder/templates';
import type { Column, DataType, Model } from '../../src/model/types';
import { createNodeEngine } from '../helpers/nodeEngine';

const col = (name: string, dataType: DataType): Column => ({ table: 't', name, dataType, summarizeBy: 'none', isHidden: false });
const model = (...columns: Column[]): Model => ({
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [{ name: 't', columns, measures: [], partitions: [] }], relationships: [], unsupported: [], docs: [],
});
const template = (id: TemplateId) => TEMPLATES.find((t) => t.id === id)!;
const build = (id: TemplateId, m: Model) => {
  const t = template(id);
  return applyTemplate(newBuiltReport(), 'page1', m, 't', t, matchColumns(t, m.tables[0].columns)).pages[0];
};

describe('matchColumns', () => {
  test('findsColumnsByTheirNamesAndType', () => {
    const got = matchColumns(template('sales'), [col('Order_Date', 'dateTime'), col('Product Name', 'string'),
      col('Region', 'string'), col('Total Sales', 'double'), col('Qty', 'int64'), col('order_id', 'int64')]);
    expect(got).toEqual({ date: 'Order_Date', product: 'Product Name', region: 'Region', revenue: 'Total Sales', quantity: 'Qty' });
  });

  test('leavesANumberUnsetRatherThanGuessingOne', () => {
    const got = matchColumns(template('sales'), [col('item', 'string'), col('zip', 'int64'), col('height', 'double')]);
    expect(got.revenue).toBeUndefined();
    expect(got.quantity).toBeUndefined();
  });

  test('aTextColumnIsNeverTakenForANumber', () => {
    expect(matchColumns(template('sales'), [col('revenue', 'string')]).revenue).toBeUndefined();
  });
});

describe('applyTemplate', () => {
  const hr = model(col('employee_id', 'int64'), col('department', 'string'), col('salary', 'double'), col('hire_date', 'dateTime'));

  test('countsPeopleOnceAndAveragesSalaries', () => {
    const page = build('hr', hr);
    const titles = page.visuals.map(autoTitle);
    expect(page.displayName).toBe('HR overview');
    expect(titles).toContain('Count (Distinct) of employee id');
    expect(titles).toContain('Average of salary by department');
    expect(titles.join()).not.toMatch(/Sum of salary/);
    const table = page.visuals.find((v) => v.type === 'tableEx')!;
    expect(table.roles.Values.map((p) => p.queryRef)).toEqual(['t.employee_id', 't.department', 'avg(t.salary)']);
  });

  test('leavesOutWhatItsColumnsCannotShowAndNothingOverlaps', () => {
    const v = build('sales', model(col('product', 'string'), col('revenue', 'double'))).visuals;
    expect(v.map((x) => x.type)).toEqual(['card', 'card', 'clusteredBarChart', 'tableEx']);
    for (const a of v) {
      expect(a.x + a.width).toBeLessThanOrEqual(1280);
      expect(a.y + a.height).toBeLessThanOrEqual(720);
      for (const b of v) if (a !== b) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
    }
  });

  test('refusesAMissingRequiredColumn', () => {
    expect(() => applyTemplate(newBuiltReport(), 'page1', hr, 't', template('sales'), {})).toThrow(/Revenue/);
  });
});

test('warnsWhenTotalsWouldCountARowTwice', async () => {
  const engine = await createNodeEngine();
  await engine.exec("CREATE TABLE t AS SELECT * FROM (VALUES ('Tea', 'A', 5), ('Tea', 'B', 2), ('Tea', 'A', 4)) v(product, warehouse, stock)");
  const inventory = template('inventory');
  expect(await repeatedRows(engine, 't', inventory, { product: 'product', warehouse: 'warehouse', stock: 'stock' })).toBe(true);
  await engine.exec("DELETE FROM t WHERE stock = 4");
  expect(await repeatedRows(engine, 't', inventory, { product: 'product', warehouse: 'warehouse', stock: 'stock' })).toBe(false);
  expect(await repeatedRows(engine, 't', template('sales'), { product: 'product' })).toBe(false);
  await engine.close();
});

test('aBlankFileHasTheColumnsTheTemplateAsksFor', () => {
  expect(blankCsv(template('inventory'))).toBe('Product,Stock on hand,Category,Warehouse,Reorder level,Unit cost\n');
});
