import { expect, test } from 'vitest';
import { newBuiltReport } from '../../src/builder/report';
import { applyPlan, describeModel } from '../../src/ai/plan';
import type { Model } from '../../src/model/types';

const col = (name: string, dataType: 'string' | 'int64' | 'dateTime', isHidden = false) => ({ table: 'sales', name, dataType, summarizeBy: 'none', isHidden });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [{ name: 'sales', columns: [col('region', 'string'), col('amount', 'int64'), col('sold_on', 'dateTime'), col('secret', 'string', true)], measures: [{ table: 'sales', name: 'Margin', expression: '1' }], partitions: [] }],
  relationships: [], unsupported: [], docs: [],
};
const fresh = () => newBuiltReport();
const refs = (roles: Record<string, { queryRef: string }[]>) => Object.fromEntries(Object.entries(roles).map(([k, v]) => [k, v.map((p) => p.queryRef)]));

test('onlyNamesAndTypesAreDescribed', () => {
  expect(describeModel(model)).toEqual([{
    name: 'sales',
    columns: [{ name: 'region', type: 'string' }, { name: 'amount', type: 'int64' }, { name: 'sold_on', type: 'dateTime' }],
    measures: ['Margin'],
  }]);
});

test('aPlanBecomesAChartOnTheEmptyPage', () => {
  const report = fresh();
  const out = applyPlan(report, report.pages[0].name, model, {
    visuals: [{ type: 'column', table: 'Sales', category: 'Region', values: [{ column: 'Amount', agg: 'avg' }] }],
  });
  expect(out.visuals).toHaveLength(1);
  expect(out.skipped).toEqual([]);
  expect(out.page).toBe(report.pages[0].name);
  const v = out.report.pages[0].visuals[0];
  expect(v.type).toBe('clusteredColumnChart');
  expect(refs(v.roles)).toEqual({ Category: ['sales.region'], Y: ['avg(sales.amount)'] });
});

test('unknownFieldsAreLeftOutAndSaidSo', () => {
  const report = fresh();
  const out = applyPlan(report, report.pages[0].name, model, {
    visuals: [
      { type: 'bar', table: 'sales', category: 'region', values: [{ column: 'profit' }] },
      { type: 'card', table: 'sales', values: [{ column: 'amount', agg: 'sum' }] },
      { type: 'radar', table: 'sales', values: [{ column: 'amount' }] },
      { type: 'line', table: 'sales', category: 'secret_column', values: [{ column: 'amount' }] },
    ],
  });
  expect(out.visuals).toHaveLength(1);
  expect(out.report.pages[0].visuals.map((v) => v.type)).toEqual(['card']);
  expect(out.skipped).toHaveLength(3);
  expect(out.skipped.join(' ')).toContain('profit');
});

test('aPageThatHasVisualsIsKeptAndSeveralNewOnesGoOnANewPage', () => {
  const first = fresh();
  const one = applyPlan(first, first.pages[0].name, model, { visuals: [{ type: 'card', table: 'sales', values: [{ column: 'amount' }] }] });
  const two = applyPlan(one.report, one.page, model, {
    visuals: [
      { type: 'card', table: 'sales', values: [{ measure: 'margin' }] },
      { type: 'pie', table: 'sales', category: 'region', values: [{ column: 'amount' }] },
      { type: 'table', table: 'sales', values: [{ column: 'region' }, { column: 'amount', agg: 'sum' }] },
    ],
  });
  expect(two.report.pages).toHaveLength(2);
  expect(two.page).toBe(two.report.pages[1].name);
  expect(two.report.pages[0]).toEqual(one.report.pages[0]);
  const visuals = two.report.pages[1].visuals;
  expect(visuals.map((v) => v.type)).toEqual(['card', 'pieChart', 'tableEx']);
  expect(refs(visuals[2].roles)).toEqual({ Values: ['sales.region', 'sum(sales.amount)'] });
  // On the page and not on top of each other.
  for (const a of visuals) {
    expect(a.x + a.width).toBeLessThanOrEqual(1280);
    expect(a.y + a.height).toBeLessThanOrEqual(720);
    for (const b of visuals) if (a !== b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
});

test('anAnswerThatIsNotAPlanAddsNothing', () => {
  const report = fresh();
  for (const junk of [null, 'hello', {}, { visuals: 'all' }, { visuals: [null, 7] }]) {
    const out = applyPlan(report, report.pages[0].name, model, junk);
    expect(out.visuals).toEqual([]);
    expect(out.report).toBe(report);
  }
});

test('aNullStandsForWhatAVisualDoesWithout', () => {
  const report = fresh();
  const out = applyPlan(report, report.pages[0].name, model, {
    visuals: [
      { type: 'card', table: 'sales', category: null, legend: null, values: [{ column: 'amount', agg: 'sum', measure: null }] },
      { type: 'column', table: 'sales', category: 'region', legend: null, values: [{ column: null, agg: null, measure: 'Margin' }] },
      { type: 'table', table: 'sales', category: null, legend: null, values: [{ column: 'region', agg: null, measure: null }] },
    ],
    notDone: '',
  });
  expect(out.skipped).toEqual([]);
  expect(out.visuals).toHaveLength(3);
  expect(out.notDone).toBeUndefined();
});
