import { ELEMENT_TYPES } from '../../src/builder/roles';
import { describe, expect, test } from 'vitest';
import { objectProp } from '../../src/report/load';
import type { FieldRef, Report, Visual } from '../../src/report/types';
import type { Model } from '../../src/model/types';
import { VISUAL_ROLES } from '../../src/query/visualQuery';
import {
  addField, addFilter, addPage, addVisual, aggregationsFor, BuilderError, BUILT_THEME, changeType, colorOf, dataLabelsOn,
  deletePage, duplicateVisual, findVisual, moveOrder, moveResize, setHidden, newBuiltReport, removeField, removeFieldRefs, removeFilter, removeVisual,
  renameColumns, renameMeasureRefs, renamePage, ROLE_SPEC, setAggregation, setColor, setDataLabels, setRoleFields,
  setSort, setTextboxText, setTitle, suggestRole, textboxText, titleState, VISUAL_TYPES, visualTypeForField,
} from '../../src/builder/report';

const T = 'shop';
const col = (name: string, dataType: 'string' | 'int64' | 'double' | 'dateTime' | 'boolean') => ({
  table: T, name, dataType, summarizeBy: dataType === 'int64' || dataType === 'double' ? 'sum' : 'none', isHidden: false,
});
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic',
  tables: [{
    name: T,
    columns: [col('region', 'string'), col('product', 'string'), col('amount', 'double'), col('qty', 'int64'),
      col('day', 'dateTime'), col('paid', 'boolean')],
    measures: [{ table: T, name: 'Revenue', expression: 'SUM(shop[amount])' }],
    partitions: [],
  }],
  relationships: [], unsupported: [], docs: [],
};
const column = (name: string): FieldRef => ({ kind: 'column', table: T, name });
const measure = (name: string): FieldRef => ({ kind: 'measure', table: T, name });
const sum = (name: string): FieldRef => ({ kind: 'aggregation', table: T, name, fn: 'sum' });

const emptyPageReport = () => newBuiltReport();
const only = (r: Report, name: string): Visual => findVisual(r, name)!.visual;
const fieldsOf = (r: Report, name: string, role: string) => (only(r, name).roles[role] ?? []).map((p) => p.field);
/** A report with one visual of the given type on Page 1. */
function withVisual(type: Parameters<typeof addVisual>[2]) {
  const { report, visual } = addVisual(newBuiltReport(), 'page1', type);
  return { r: report, v: visual };
}

describe('newBuiltReport', () => {
  test('onePageWithTheBuiltTheme', () => {
    const r = newBuiltReport();
    expect(r.pages).toHaveLength(1);
    expect(r.pages[0]).toMatchObject({ name: 'page1', displayName: 'Page 1', width: 1280, height: 720, visuals: [], filters: [] });
    expect(r.filters).toEqual([]);
    expect(r.theme).toBe(BUILT_THEME);
    expect(BUILT_THEME.dataColors).toEqual(['#117865', '#374649', '#E8A800', '#D64550', '#7FBFB0', '#E66C37', '#8C6D46', '#8A8886']);
    expect(BUILT_THEME.foreground).toBe('#252423');
    expect(BUILT_THEME.background).toBe('#FFFFFF');
  });
});

describe('pages', () => {
  test('addRenameDelete', () => {
    const r0 = newBuiltReport();
    const a = addPage(r0);
    expect(a.report.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Page 2']);
    expect(r0.pages).toHaveLength(1); // immutable
    const b = addPage(a.report);
    expect(b.page).not.toBe(a.page);
    const renamed = renamePage(b.report, a.page, '  Sales  ');
    expect(renamed.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Sales', 'Page 3']);
    expect(() => renamePage(renamed, a.page, '   ')).toThrow(BuilderError);
    expect(() => renamePage(renamed, b.page, 'sales')).toThrow(/already/);
    expect(renamePage(renamed, a.page, 'SALES').pages[1].displayName).toBe('SALES'); // its own name in another case
    const deleted = deletePage(renamed, a.page);
    expect(deleted.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Page 3']);
    expect(() => deletePage(newBuiltReport(), 'page1')).toThrow(/last page/);
    expect(() => deletePage(renamed, 'nope')).toThrow(BuilderError);
  });

  test('newPageNamesSkipTakenOnes', () => {
    let r = addPage(newBuiltReport()).report;
    r = renamePage(r, r.pages[0].name, 'Page 3');
    expect(addPage(r).report.pages.map((p) => p.displayName)).toEqual(['Page 3', 'Page 2', 'Page 4']);
  });
});

describe('visual placement', () => {
  test('addVisualPlacesInFreeSpaceWithUniqueNames', () => {
    let r = newBuiltReport();
    const names: string[] = [];
    for (let i = 0; i < 4; i++) {
      const x = addVisual(r, 'page1', 'clusteredColumnChart');
      r = x.report;
      names.push(x.visual);
    }
    expect(new Set(names).size).toBe(4);
    const vs = r.pages[0].visuals;
    for (const v of vs) {
      expect(v.x).toBeGreaterThanOrEqual(0);
      expect(v.y).toBeGreaterThanOrEqual(0);
      expect(v.x + v.width).toBeLessThanOrEqual(1280);
      expect(v.y + v.height).toBeLessThanOrEqual(720);
    }
    // No two of the first visuals overlap: there was room for them.
    const overlap = (a: Visual, b: Visual) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) expect(overlap(vs[i], vs[j])).toBe(false);
    // z order: newest on top.
    expect(vs.map((v) => v.z)).toEqual([...vs.map((v) => v.z)].sort((a, b) => a - b));
  });

  test('aFullPageStillPlacesTheVisualOnThePage', () => {
    let r = newBuiltReport();
    for (let i = 0; i < 12; i++) r = addVisual(r, 'page1', 'tableEx').report;
    for (const v of r.pages[0].visuals) {
      expect(v.x + v.width).toBeLessThanOrEqual(1280);
      expect(v.y + v.height).toBeLessThanOrEqual(720);
    }
  });

  test('namesAreUniqueAcrossPages', () => {
    let r = addPage(newBuiltReport()).report;
    const a = addVisual(r, 'page1', 'card');
    const b = addVisual(a.report, r.pages[1].name, 'card');
    expect(a.visual).not.toBe(b.visual);
    r = b.report;
    expect(findVisual(r, b.visual)!.page.name).toBe(r.pages[1].name);
  });

  test('moveResizeClampsToThePage', () => {
    const { r, v } = withVisual('card');
    expect(only(moveResize(r, v, { x: 1270, y: -5 }), v)).toMatchObject({ x: 1280 - only(r, v).width, y: 0 });
    const big = only(moveResize(r, v, { x: 10, y: 10, width: 5000, height: 3 }), v);
    expect(big).toMatchObject({ x: 0, width: 1280, y: 10 });
    expect(big.height).toBeGreaterThanOrEqual(20);
    const frac = only(moveResize(r, v, { x: 10.6, y: 20.2 }), v);
    expect([frac.x, frac.y]).toEqual([11, 20]);
  });

  test('duplicateAndRemove', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    const r1 = addField(r, v, 'Category', column('region'), model);
    const d = duplicateVisual(r1, v);
    const copy = only(d.report, d.visual);
    expect(d.visual).not.toBe(v);
    expect(copy.roles).toEqual(only(r1, v).roles);
    expect(copy.x).toBe(only(r1, v).x + 20);
    expect(copy.z).toBeGreaterThan(only(r1, v).z);
    const removed = removeVisual(d.report, v);
    expect(removed.pages[0].visuals.map((x) => x.name)).toEqual([d.visual]);
    expect(() => removeVisual(removed, v)).toThrow(BuilderError);
  });
});

describe('role spec', () => {
  test('wellsPerType', () => {
    const wells = (t: keyof typeof ROLE_SPEC) => ROLE_SPEC[t].map((s) => `${s.label} (${s.role})`);
    for (const t of ['clusteredBarChart', 'clusteredColumnChart', 'lineChart', 'areaChart'] as const) {
      expect(wells(t)).toEqual(['X axis (Category)', 'Y axis (Y)', 'Legend (Series)', 'Small multiples (Rows)']);
    }
    expect(wells('pieChart')).toEqual(['Legend (Category)', 'Values (Y)']);
    expect(wells('donutChart')).toEqual(['Legend (Category)', 'Values (Y)']);
    expect(wells('scatterChart')).toEqual(['X axis (X)', 'Y axis (Y)', 'Details (Category)']);
    expect(wells('card')).toEqual(['Value (Values)']);
    expect(wells('tableEx')).toEqual(['Columns (Values)']);
    expect(wells('slicer')).toEqual(['Field (Values)']);
    expect(wells('textbox')).toEqual([]);
    expect([...VISUAL_TYPES, ...ELEMENT_TYPES].map((t) => t.type).sort()).toEqual(Object.keys(ROLE_SPEC).sort());
  });

  test('everyWellIsARoleTheQueryAccepts', () => {
    for (const [type, specs] of Object.entries(ROLE_SPEC)) {
      if (type === 'textbox') continue;
      for (const s of specs) {
        const use = VISUAL_ROLES[type]?.[s.role];
        expect(use, `${type}.${s.role}`).toBeDefined();
        if (s.accepts === 'column') expect(use).toBe('group');
        if (s.accepts === 'value') expect(use).toBe('measure');
        if (s.accepts === 'any') expect(use).toBe('auto');
      }
    }
  });
});

describe('fields', () => {
  test('addFieldNormalisesForTheWell', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    let x = addField(r, v, 'Category', column('region'), model);
    x = addField(x, v, 'Y', column('amount'), model); // a number column becomes Sum
    x = addField(x, v, 'Y', column('product'), model); // a text column becomes Count
    x = addField(x, v, 'Y', measure('revenue'), model); // resolved to the model's casing
    expect(fieldsOf(x, v, 'Category')).toEqual([column('region')]);
    expect(fieldsOf(x, v, 'Y')).toEqual([
      sum('amount'), { kind: 'aggregation', table: T, name: 'product', fn: 'count' }, measure('Revenue'),
    ]);
    const ys = only(x, v).roles.Y;
    expect(ys.map((p) => p.displayName)).toEqual(['Sum of amount', 'Count of product', undefined]);
    expect(new Set(ys.map((p) => p.queryRef)).size).toBe(3);
    expect(() => addField(x, v, 'Category', measure('Revenue'), model)).toThrow(/measure/i);
    expect(() => addField(x, v, 'Y', column('nope'), model)).toThrow(/nope/);
    expect(() => addField(x, v, 'Tooltips', column('region'), model)).toThrow(BuilderError);
    expect(() => addField(x, v, 'Y', column('amount'), model)).toThrow(/already/);
  });

  test('aSingleFieldWellIsReplaced', () => {
    const { r, v } = withVisual('card');
    let x = addField(r, v, 'Values', column('amount'), model);
    x = addField(x, v, 'Values', measure('Revenue'), model);
    expect(fieldsOf(x, v, 'Values')).toEqual([measure('Revenue')]);
  });

  test('tableColumnsKeepTextAndSumNumbers', () => {
    const { r, v } = withVisual('tableEx');
    let x = addField(r, v, 'Values', column('region'), model);
    x = addField(x, v, 'Values', column('qty'), model);
    x = addField(x, v, 'Values', measure('Revenue'), model);
    expect(fieldsOf(x, v, 'Values')).toEqual([column('region'), sum('qty'), measure('Revenue')]);
    // "Don't summarize" turns it back into a column.
    x = setAggregation(x, v, 'Values', 1, 'none', model);
    expect(fieldsOf(x, v, 'Values')[1]).toEqual(column('qty'));
    expect(only(x, v).roles.Values[1].displayName).toBeUndefined();
  });

  test('slicerTakesAColumn', () => {
    const { r, v } = withVisual('slicer');
    expect(fieldsOf(addField(r, v, 'Values', column('qty'), model), v, 'Values')).toEqual([column('qty')]);
    expect(() => addField(r, v, 'Values', measure('Revenue'), model)).toThrow(/measure/i);
  });

  test('aLegendTakesExactlyOneYValue', () => {
    const { r, v } = withVisual('lineChart');
    let x = addField(r, v, 'Category', column('day'), model);
    x = addField(x, v, 'Y', column('amount'), model);
    x = addField(x, v, 'Series', column('product'), model);
    expect(() => addField(x, v, 'Y', column('qty'), model)).toThrow(/one Y/);
    const two = addField(addField(r, v, 'Y', column('amount'), model), v, 'Y', column('qty'), model);
    expect(() => addField(two, v, 'Series', column('product'), model)).toThrow(/one Y/);
  });

  test('removeFieldAndSetRoleFields', () => {
    const { r, v } = withVisual('tableEx');
    let x = addField(r, v, 'Values', column('region'), model);
    x = addField(x, v, 'Values', column('product'), model);
    x = addField(x, v, 'Values', column('amount'), model);
    x = setRoleFields(x, v, 'Values', [sum('amount'), column('region')], model);
    expect(fieldsOf(x, v, 'Values')).toEqual([sum('amount'), column('region')]);
    x = removeField(x, v, 'Values', 0);
    expect(fieldsOf(x, v, 'Values')).toEqual([column('region')]);
    x = removeField(x, v, 'Values', 0);
    expect(only(x, v).roles.Values).toBeUndefined();
    expect(() => removeField(x, v, 'Values', 0)).toThrow(BuilderError);
    expect(() => setRoleFields(r, v, 'Values', [column('region'), column('region')], model)).toThrow(/already/);
  });

  test('aggregations', () => {
    expect(aggregationsFor('double')).toEqual(['sum', 'avg', 'median', 'min', 'max', 'count', 'distinctcount']);
    expect(aggregationsFor('string')).toEqual(['count', 'distinctcount']);
    expect(aggregationsFor('dateTime')).toEqual(['min', 'max', 'count', 'distinctcount']);
    const { r, v } = withVisual('card');
    let x = addField(r, v, 'Values', column('amount'), model);
    x = setAggregation(x, v, 'Values', 0, 'avg', model);
    expect(fieldsOf(x, v, 'Values')).toEqual([{ kind: 'aggregation', table: T, name: 'amount', fn: 'avg' }]);
    expect(only(x, v).roles.Values[0].displayName).toBe('Average of amount');
    expect(() => setAggregation(x, v, 'Values', 0, 'none', model)).toThrow(BuilderError);
    const t = addField(r, v, 'Values', column('region'), model);
    expect(() => setAggregation(t, v, 'Values', 0, 'sum', model)).toThrow(/Sum/);
    const m = addField(r, v, 'Values', measure('Revenue'), model);
    expect(() => setAggregation(m, v, 'Values', 0, 'sum', model)).toThrow(/measure/i);
  });

  test('suggestions', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    const vis = () => only(r, v);
    expect(suggestRole(vis(), column('amount'), model)).toBe('Y');
    expect(suggestRole(vis(), measure('Revenue'), model)).toBe('Y');
    expect(suggestRole(vis(), column('region'), model)).toBe('Category');
    const withCat = only(addField(r, v, 'Category', column('region'), model), v);
    expect(suggestRole(withCat, column('product'), model)).toBe('Series');
    const slicer = withVisual('slicer');
    expect(suggestRole(only(slicer.r, slicer.v), measure('Revenue'), model)).toBeUndefined();
    expect(visualTypeForField(model, column('amount'))).toBe('clusteredColumnChart');
    expect(visualTypeForField(model, measure('Revenue'))).toBe('clusteredColumnChart');
    expect(visualTypeForField(model, column('region'))).toBe('tableEx');
  });
});

describe('changeType', () => {
  test('keepsCompatibleFields', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    let x = addField(r, v, 'Category', column('region'), model);
    x = addField(x, v, 'Y', column('amount'), model);
    x = addField(x, v, 'Y', measure('Revenue'), model);
    const line = changeType(x, v, 'lineChart');
    expect(only(line, v).type).toBe('lineChart');
    expect(only(line, v).roles).toEqual(only(x, v).roles);
    const pie = changeType(x, v, 'pieChart');
    expect(fieldsOf(pie, v, 'Category')).toEqual([column('region')]);
    expect(fieldsOf(pie, v, 'Y')).toEqual([sum('amount')]);
    const scatter = changeType(x, v, 'scatterChart');
    expect(fieldsOf(scatter, v, 'X')).toEqual([sum('amount')]);
    expect(fieldsOf(scatter, v, 'Y')).toEqual([measure('Revenue')]);
    expect(fieldsOf(scatter, v, 'Category')).toEqual([column('region')]);
    const table = changeType(x, v, 'tableEx');
    expect(fieldsOf(table, v, 'Values')).toEqual([column('region'), sum('amount'), measure('Revenue')]);
    const card = changeType(x, v, 'card');
    expect(fieldsOf(card, v, 'Values')).toEqual([sum('amount')]);
    const slicer = changeType(x, v, 'slicer');
    expect(only(slicer, v).roles).toEqual({ Values: only(x, v).roles.Category });
    // Back from a table: its text columns are categories, the rest values.
    const back = changeType(table, v, 'clusteredBarChart');
    expect(fieldsOf(back, v, 'Category')).toEqual([column('region')]);
    expect(fieldsOf(back, v, 'Y')).toEqual([sum('amount'), measure('Revenue')]);
    expect(() => changeType(x, v, 'azureMap' as never)).toThrow(BuilderError);
  });

  test('aSecondCategoryBecomesTheLegendOnlyWithOneValue', () => {
    const { r, v } = withVisual('tableEx');
    let x = addField(r, v, 'Values', column('region'), model);
    x = addField(x, v, 'Values', column('product'), model);
    x = addField(x, v, 'Values', column('amount'), model);
    const one = changeType(x, v, 'clusteredColumnChart');
    expect(fieldsOf(one, v, 'Series')).toEqual([column('product')]);
    const two = changeType(addField(x, v, 'Values', measure('Revenue'), model), v, 'clusteredColumnChart');
    expect(only(two, v).roles.Series).toBeUndefined();
    expect(fieldsOf(two, v, 'Y')).toHaveLength(2);
  });

  test('dropsASortOnARemovedField', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    let x = addField(r, v, 'Category', column('region'), model);
    x = addField(x, v, 'Y', measure('Revenue'), model);
    x = addField(x, v, 'Y', column('amount'), model);
    x = setSort(x, v, { field: sum('amount'), dir: 'asc' });
    expect(only(changeType(x, v, 'pieChart'), v).sort).toEqual([]);
    expect(only(changeType(x, v, 'lineChart'), v).sort).toEqual([{ field: sum('amount'), dir: 'asc' }]);
  });
});

describe('format', () => {
  test('objectsUseThePbirLiteralShape', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    let x = setDataLabels(r, v, true);
    x = setColor(x, v, '#123ABC');
    const vis = only(x, v);
    expect(objectProp(vis.objects, 'labels', 'show')).toBe(true);
    expect(objectProp(vis.objects, 'dataPoint', 'fill')).toBe('#123ABC');
    expect(vis.objects.dataPoint).toEqual([{ properties: { fill: { solid: { color: { expr: { Literal: { Value: "'#123ABC'" } } } } } } }]);
    expect(dataLabelsOn(vis)).toBe(true);
    expect(colorOf(vis)).toBe('#123ABC');
    expect(colorOf(only(setColor(x, v, null), v))).toBeUndefined();
    expect(() => setColor(x, v, 'red')).toThrow(BuilderError);
    const pie = withVisual('pieChart');
    expect(() => setColor(pie.r, pie.v, '#123ABC')).toThrow(BuilderError);
  });

  test('builtVisualsAreWhiteCards', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    const vc = only(r, v).vcObjects;
    expect(objectProp(vc, 'background', 'color')).toBe('#FFFFFF');
    expect(objectProp(vc, 'border', 'show')).toBe(true);
    expect(objectProp(vc, 'border', 'color')).toBe('#E1DFDD');
    expect(objectProp(vc, 'border', 'radius')).toBe(8);
    expect(objectProp(vc, 'title', 'bold')).toBe(true);
    expect(objectProp(vc, 'title', 'show')).toBe(true);
  });

  test('titlesFollowTheFieldsUntilSet', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    const title = (x: Report) => objectProp(only(x, v).vcObjects, 'title', 'text');
    let x = addField(r, v, 'Y', column('amount'), model);
    expect(title(x)).toBe('Sum of amount');
    x = addField(x, v, 'Category', column('region'), model);
    expect(title(x)).toBe('Sum of amount by region');
    x = addField(x, v, 'Series', column('product'), model);
    expect(title(x)).toBe('Sum of amount by region and product');
    x = removeField(x, v, 'Series', 0);
    x = addField(x, v, 'Y', measure('Revenue'), model);
    x = addField(x, v, 'Y', column('qty'), model);
    expect(title(x)).toBe('Sum of amount, Revenue and Sum of qty by region');
    expect(titleState(only(x, v))).toEqual({ show: true, text: 'Sum of amount, Revenue and Sum of qty by region', auto: true });
    x = setTitle(x, v, { text: "Bob's sales" });
    expect(title(x)).toBe("Bob's sales");
    expect(only(x, v).vcObjects.title).toMatchObject([{ properties: { text: { expr: { Literal: { Value: "'Bob''s sales'" } } } } }]);
    x = removeField(x, v, 'Y', 2);
    expect(title(x)).toBe("Bob's sales");
    expect(titleState(only(x, v)).auto).toBe(false);
    x = setTitle(x, v, { text: null });
    expect(title(x)).toBe('Sum of amount and Revenue by region');
    x = setTitle(x, v, { show: false });
    expect(objectProp(only(x, v).vcObjects, 'title', 'show')).toBe(false);
    const card = withVisual('card');
    expect(objectProp(only(card.r, card.v).vcObjects, 'title', 'show')).toBe(false);
  });

  test('sort', () => {
    const { r, v } = withVisual('clusteredColumnChart');
    let x = addField(r, v, 'Category', column('region'), model);
    x = addField(x, v, 'Y', column('amount'), model);
    x = setSort(x, v, { field: column('region'), dir: 'desc' });
    expect(only(x, v).sort).toEqual([{ field: column('region'), dir: 'desc' }]);
    expect(only(setSort(x, v, null), v).sort).toEqual([]);
    expect(() => setSort(x, v, { field: column('product'), dir: 'asc' })).toThrow(/not in the visual/);
    const s = addField(x, v, 'Series', column('product'), model);
    expect(() => setSort(s, v, { field: column('product'), dir: 'asc' })).toThrow(/Legend/);
    // Removing the sorted field drops the sort.
    expect(only(removeField(x, v, 'Category', 0), v).sort).toEqual([]);
    const card = withVisual('card');
    expect(() => setSort(card.r, card.v, { field: column('region'), dir: 'asc' })).toThrow(BuilderError);
  });

  test('textbox', () => {
    const { r, v } = withVisual('textbox');
    const x = setTextboxText(r, v, 'Parcel report\nDecember 2015');
    const vis = only(x, v);
    expect((vis.objects as any).general[0].properties.paragraphs).toEqual([
      { textRuns: [{ value: 'Parcel report' }] }, { textRuns: [{ value: 'December 2015' }] },
    ]);
    expect(textboxText(vis)).toBe('Parcel report\nDecember 2015');
    const chart = withVisual('card');
    expect(() => setTextboxText(chart.r, chart.v, 'x')).toThrow(BuilderError);
  });
});

describe('field references across the report', () => {
  function sample() {
    const { r, v } = withVisual('tableEx');
    let x = addField(r, v, 'Values', column('region'), model);
    x = addField(x, v, 'Values', column('amount'), model);
    x = addField(x, v, 'Values', measure('Revenue'), model);
    x = setSort(x, v, { field: sum('amount'), dir: 'desc' });
    return { x, v };
  }

  test('renameColumns', () => {
    const { x, v } = sample();
    const y = renameColumns(x, T, new Map([['amount', 'price'], ['region', 'amount']]));
    expect(fieldsOf(y, v, 'Values')).toEqual([column('amount'), sum('price'), measure('Revenue')]);
    expect(only(y, v).roles.Values[1].displayName).toBe('Sum of price');
    expect(only(y, v).sort).toEqual([{ field: sum('price'), dir: 'desc' }]);
    expect(renameColumns(x, 'other', new Map([['amount', 'x']]))).toEqual(x);
  });

  test('renameAndRemoveMeasure', () => {
    const { x, v } = sample();
    const y = renameMeasureRefs(x, { table: T, name: 'revenue' }, { table: T, name: 'Income' });
    expect(fieldsOf(y, v, 'Values')[2]).toEqual(measure('Income'));
    const z = removeFieldRefs(y, (f) => f.kind === 'measure' && f.name === 'Income');
    expect(fieldsOf(z, v, 'Values')).toEqual([column('region'), sum('amount')]);
    const w = removeFieldRefs(x, (f) => f.kind === 'aggregation' && f.name === 'amount');
    expect(only(w, v).sort).toEqual([]);
  });
});

describe('filters', () => {
  test('addAndRemoveFiltersAtEachLevel', () => {
    const { r, v } = withVisual('card');
    const a = addFilter(r, { page: 'page1' }, column('region'), model);
    expect(a.report.pages[0].filters).toEqual([{ name: 'f1', field: column('region'), condition: null }]);
    expect(r.pages[0].filters).toEqual([]); // immutable
    // An aggregation from a well filters on its column; names stay unique across the report.
    const b = addFilter(a.report, { visual: v }, sum('amount'), model);
    expect(b.name).toBe('f2');
    expect(only(b.report, v).filters).toEqual([{ name: 'f2', field: column('amount'), condition: null }]);
    const c = addFilter(b.report, 'report', { kind: 'column', table: 'SHOP', name: 'PRODUCT' }, model);
    expect(c.report.filters).toEqual([{ name: 'f3', field: column('product'), condition: null }]);
    expect(removeFilter(c.report, 'f2').pages[0].visuals[0].filters).toEqual([]);
    expect(removeFilter(c.report, 'f3').filters).toEqual([]);
    expect(removeFilter(c.report, 'f1').pages[0].filters).toEqual([]);
  });

  test('refusals', () => {
    const { r } = withVisual('card');
    expect(() => addFilter(r, { page: 'page1' }, measure('Revenue'), model)).toThrow(BuilderError);
    expect(() => addFilter(r, { page: 'page1' }, column('nope'), model)).toThrow('There is no column nope');
    const a = addFilter(r, { page: 'page1' }, column('region'), model);
    expect(() => addFilter(a.report, { page: 'page1' }, column('region'), model)).toThrow('already filters on region');
    expect(() => removeFilter(r, 'f9')).toThrow(BuilderError);
  });
});

describe('default aggregation of a number column', () => {
  const m: Model = {
    ...model,
    tables: [{ ...model.tables[0], columns: [...model.tables[0].columns, col('unit_price', 'double'), col('order_id', 'int64')] }],
  };
  const added = (type: Parameters<typeof addVisual>[2], role: string, name: string) => {
    const { r, v } = withVisual(type);
    return fieldsOf(addField(r, v, role, column(name), m), v, role)[0];
  };
  test('aPriceIsAveragedAndAQuantityIsSummed', () => {
    expect(added('card', 'Values', 'unit_price')).toEqual({ kind: 'aggregation', table: T, name: 'unit_price', fn: 'avg' });
    expect(added('card', 'Values', 'qty')).toEqual({ kind: 'aggregation', table: T, name: 'qty', fn: 'sum' });
    expect(added('tableEx', 'Values', 'unit_price')).toEqual({ kind: 'aggregation', table: T, name: 'unit_price', fn: 'avg' });
  });
  test('anIdIsCountedInAValueWellAndListedInATable', () => {
    expect(added('card', 'Values', 'order_id')).toEqual({ kind: 'aggregation', table: T, name: 'order_id', fn: 'distinctcount' });
    expect(added('tableEx', 'Values', 'order_id')).toEqual(column('order_id'));
  });
});

describe('selection pane operations', () => {
  const three = () => {
    let r = emptyPageReport();
    for (let i = 0; i < 3; i++) r = addVisual(r, r.pages[0].name, 'textbox').report;
    return r;
  };
  const order = (r: Report) => [...r.pages[0].visuals].sort((a, b) => a.z - b.z).map((v) => v.name);

  test('hidingWritesTheReportsOwnFlag', () => {
    const r = three();
    const name = r.pages[0].visuals[0].name;
    const hidden = setHidden(r, name, true);
    expect((findVisual(hidden, name)!.visual.raw as { isHidden?: boolean }).isHidden).toBe(true);
    expect((findVisual(setHidden(hidden, name, false), name)!.visual.raw as { isHidden?: boolean }).isHidden).toBeUndefined();
    expect(setHidden(r, name, false)).toBe(r);
  });

  test('moveOrderSwapsWithTheNeighbourAndStopsAtTheEnds', () => {
    const r = three();
    const [a, b, c] = order(r);
    expect(order(moveOrder(r, a, 'forward'))).toEqual([b, a, c]);
    expect(order(moveOrder(r, c, 'backward'))).toEqual([a, c, b]);
    expect(moveOrder(r, c, 'forward')).toBe(r);
    expect(moveOrder(r, a, 'backward')).toBe(r);
  });
});
