import { expect, test } from 'vitest';
import type { FieldRef, Projection, Visual } from '../../src/report/types';
import { drillFields, drillInto, drillNext, drillOf, drillUp, drillView, type Drill } from '../../src/query/drill';
import { addField, addVisual, changeType, findVisual, newBuiltReport, suggestRole, titledAs, titleState } from '../../src/builder/report';
import type { Model } from '../../src/model/types';

const column = (name: string): FieldRef => ({ kind: 'column', table: 't', name });
const proj = (name: string, active?: boolean): Projection => ({ field: column(name), queryRef: name, ...(active ? { active } : {}) });
const chart = (fields: Projection[], extra: Partial<Visual> = {}): Visual => ({
  name: 'v', type: 'columnChart', x: 0, y: 0, z: 0, width: 1, height: 1, roles: { Category: fields },
  sort: [{ field: column('year'), dir: 'asc' }], filters: [], objects: {}, vcObjects: {}, raw: {}, ...extra,
});
const at = (d: Drill) => new Map([['v', d]]);
const shown = (v: Visual) => [v.roles.Category.map((p) => p.field.name).join(), ...v.filters.map((f) => `${f.field.name}=${JSON.stringify(f.condition)}`)];

test('eachLevelShowsOneFieldUnderThePicksAboveIt', () => {
  const v = chart([proj('year'), proj('quarter'), proj('month')]);
  expect(shown(drillView(v))).toEqual(['year']);
  const q = drillInto(drillOf(v), 2025);
  expect(shown(drillView(v, at(q)))).toEqual(['quarter', 'year={"op":"in","values":[2025]}']);
  expect(drillView(v, at(q)).sort[0].field.name).toBe('quarter');
  // All months of the quarters shown: the year stays, no quarter is picked.
  const m = drillNext(q);
  expect(shown(drillView(v, at(m)))).toEqual(['month', 'year={"op":"in","values":[2025]}']);
  expect(shown(drillView(v, at(drillUp(m))))).toEqual(['quarter', 'year={"op":"in","values":[2025]}']);
  expect(shown(drillView(v, at(drillUp(drillUp(m)))))).toEqual(['year']);
  // A value picked after a level that was skipped belongs to its own field, blanks included.
  expect(shown(drillView(v, at(drillInto(drillNext(drillOf(v)), null))))).toEqual(['month', 'quarter={"op":"in","values":[null]}']);
});

test('aReportStartsWhereItWasLeftAndOneOpenLevelOnly', () => {
  expect(shown(drillView(chart([proj('year'), proj('month', true)])))).toEqual(['month']);
  expect(drillView(chart([proj('year', true), proj('month', true)])).unsupported).toContain('several levels');
  const single = chart([proj('year')]);
  expect(drillView(single)).toBe(single);
  expect(drillFields(chart([proj('a'), proj('b')], { type: 'scatterChart' }))).toEqual([]);
});

test('datesOnAnAxisRunInTimeOrder', () => {
  const model: Model = {
    culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
    tables: [{ name: 't', measures: [], partitions: [], columns: (['year', 'shop'] as const).map((name) => ({ table: 't', name, dataType: name === 'year' ? 'dateTime' as const : 'string' as const, summarizeBy: 'none', isHidden: false })) }],
  };
  const sortOf = (type: 'columnChart' | 'pieChart', ...fields: string[]) => {
    const a = addVisual(newBuiltReport(), 'page1', type);
    return findVisual(fields.reduce((r, f) => addField(r, a.visual, 'Category', column(f), model), a.report), a.visual)!.visual.sort;
  };
  expect(sortOf('columnChart', 'year', 'shop')).toEqual([{ field: column('year'), dir: 'asc' }]);
  expect(sortOf('columnChart', 'shop')).toEqual([]);
  expect(sortOf('pieChart', 'year')).toEqual([]);
});

test('tickedFieldsFillTheLegendBeforeTheyDrillAndTheTitleFollows', () => {
  const model: Model = {
    culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
    tables: [{ name: 't', measures: [], partitions: [], columns: ['year', 'quarter', 'shop'].map((name) => ({ table: 't', name, dataType: 'string' as const, summarizeBy: 'none', isHidden: false })) }],
  };
  const a = addVisual(newBuiltReport(), 'page1', 'columnChart');
  let r = addField(a.report, a.visual, 'Category', column('year'), model);
  const now = () => findVisual(r, a.visual)!.visual;
  expect(suggestRole(now(), column('quarter'), model)).toBe('Series');
  r = addField(r, a.visual, 'Category', column('quarter'), model);
  expect(titleState(now())).toMatchObject({ auto: true, text: 'year' });
  // Another chart keeps the levels; a table's columns become an axis and a legend.
  expect(findVisual(changeType(r, a.visual, 'pieChart'), a.visual)!.visual.roles.Category).toHaveLength(2);
  expect(findVisual(changeType(changeType(r, a.visual, 'tableEx'), a.visual, 'columnChart'), a.visual)!.visual.roles.Category).toHaveLength(1);
  const down = drillView(now(), new Map([[a.visual, drillNext(drillOf(now()))]]));
  expect(titleState(titledAs(now(), down)).text).toBe('quarter');
});
