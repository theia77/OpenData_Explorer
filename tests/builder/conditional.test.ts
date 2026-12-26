import { expect, test } from 'vitest';
import { barsOf, barSpan, colourFor, paintOf, paintsBars, rangeOfValues, setBars, setPaint, type Paint } from '../../src/builder/conditional';
import { colorOf, findVisual, newBuiltReport, setColor } from '../../src/builder/report';
import type { FieldRef, Report, Visual } from '../../src/report/types';

const sum = (name: string): FieldRef => ({ kind: 'aggregation', table: 't', name, fn: 'sum' });
const proj = (name: string) => ({ field: sum(name), queryRef: `sum(t.${name})` });
const REF = 'sum(t.a)';
const visual = (type: string, roles: Visual['roles'], objects: Record<string, unknown> = {}): Visual => ({
  name: 'v', type, x: 0, y: 0, z: 0, width: 1, height: 1, roles, sort: [], filters: [], objects, vcObjects: {}, raw: {},
});
const report = (v: Visual): Report => { const r = newBuiltReport(); return { ...r, pages: [{ ...r.pages[0], visuals: [v] }] }; };
const of = (r: Report) => findVisual(r, 'v')!.visual;
const table = report(visual('tableEx', { Values: [proj('a'), proj('b')] }));
const rules: Paint = { kind: 'rules', rules: [
  { when: { op: 'cmp', cmp: '<', value: 0 }, color: '#ff0000' },
  { when: { op: 'and', left: { op: 'cmp', cmp: '>=', value: 0 }, right: { op: 'cmp', cmp: '<', value: 10 } }, color: '#00ff00' },
  { when: { op: 'cmp', cmp: '>=', value: 5 }, color: '#0000ff' },
] };

test('whatIsWrittenIsReadBack', () => {
  const scale: Paint = { kind: 'scale', min: { color: '#ffffff', value: -5 }, mid: { color: '#ffff00' }, max: { color: '#ff0000' } };
  let r = setPaint(table, 'v', 'backColor', { paint: scale, by: sum('b') }, REF);
  r = setPaint(r, 'v', 'fontColor', { paint: rules, by: sum('a') }, REF);
  r = setBars(r, 'v', REF, { positive: '#117865', negative: '#D64550' });
  expect(paintOf(of(r), 'backColor', REF)).toEqual({ paint: scale, by: sum('b') });
  expect(paintOf(of(r), 'fontColor', REF)).toEqual({ paint: rules, by: sum('a') });
  expect(paintOf(of(r), 'backColor', 'sum(t.b)')).toBeUndefined();
  expect(barsOf(of(r), REF)).toEqual({ positive: '#117865', negative: '#D64550' });
  r = setBars(setPaint(r, 'v', 'backColor', null, REF), 'v', REF, null);
  expect([paintOf(of(r), 'backColor', REF), barsOf(of(r), REF)]).toEqual([undefined, undefined]);
  expect(paintOf(of(r), 'fontColor', REF)).toBeDefined();
  expect(() => setPaint(table, 'v', 'backColor', { paint: { ...scale, max: { color: 'red' } }, by: sum('a') }, REF)).toThrow(/not a colour/);
});

test('aChartKeepsItsOwnColourUnderTheRules', () => {
  const chart = report(visual('columnChart', { Category: [], Y: [proj('a')] }));
  const r = setColor(setPaint(chart, 'v', 'fill', { paint: rules, by: sum('a') }), 'v', '#123456');
  expect(colorOf(of(r))).toBe('#123456');
  expect(paintOf(of(r), 'fill')?.paint).toEqual(rules);
  expect(paintsBars(of(r))).toBe(true);
  expect(paintsBars(visual('columnChart', { Y: [proj('a')], Series: [proj('b')] }))).toBe(false);
  expect(() => setPaint(report(visual('lineChart', {})), 'v', 'fill', { paint: rules, by: sum('a') })).toThrow();
});

test('powerBisOwnShapesAreReadAndUnknownOnesLeftAlone', () => {
  const lit = (Value: string) => ({ Literal: { Value } });
  const cell = (expr: object) => visual('tableEx', { Values: [proj('a')] }, { values: [{
    properties: { backColor: { solid: { color: { expr } } } }, selector: { data: [{ dataViewWildcard: { matchingOption: 1 } }], metadata: REF },
  }] });
  const gradient = { FillRule: { Input: { SelectRef: { ExpressionName: REF } }, FillRule: { linearGradient2: {
    min: { color: lit("'#FFFFFF'") }, max: { color: lit("'#000000'"), value: lit('100D') }, nullColoringStrategy: { strategy: lit("'asZero'") } } } } };
  const p = paintOf(cell(gradient), 'backColor', REF)!;
  expect(p.by).toEqual(sum('a'));
  expect(colourFor(p.paint, null, { min: 0, max: 50 })).toBe('#ffffff');
  expect(colourFor(p.paint, 100, { min: 0, max: 50 })).toBe('#000000');
  const compare = (Right: object) => ({ Condition: { Comparison: { ComparisonKind: 1, Left: { SelectRef: { ExpressionName: REF } }, Right } }, Value: lit("'#FF0000'") });
  expect(paintOf(cell({ Conditional: { Cases: [compare(lit('5L'))] } }), 'backColor', REF)?.paint.kind).toBe('rules');
  expect(paintOf(cell({ Conditional: { Cases: [compare(lit('5L')), compare({ RangePercent: {} })] } }), 'backColor', REF)).toBeUndefined();
  expect(paintOf(cell({ Measure: {} }), 'backColor', REF)).toBeUndefined();
});

test('coloursFollowTheValues', () => {
  const at = (v: number | null | string) => colourFor(rules, v, undefined);
  // The first rule that fits: 5 is in the second and the third.
  expect([at(-1), at(0), at(5), at(10), at(null), at('x')]).toEqual(['#ff0000', '#00ff00', '#00ff00', '#0000ff', undefined, undefined]);
  const range = rangeOfValues([4, null, 0, 'x', 8]);
  expect(range).toEqual({ min: 0, max: 8 });
  const two: Paint = { kind: 'scale', min: { color: '#000000' }, max: { color: '#ffffff' } };
  expect([0, 4, 8].map((v) => colourFor(two, v, range))).toEqual(['#000000', '#808080', '#ffffff']);
  expect(colourFor(two, null, range)).toBeUndefined();
  const zero: Paint = { ...two, mid: { color: '#ff0000', value: 0 } };
  expect([-10, 0, 40].map((v) => colourFor(zero, v, { min: -10, max: 40 }))).toEqual(['#000000', '#ff0000', '#ffffff']);
  expect(colourFor(two, 3, { min: 3, max: 3 })).toBe('#808080');
});

test('dataBarsStartAtZero', () => {
  expect(barSpan(50, { min: 20, max: 100 })).toEqual({ from: 0, to: 0.5 });
  expect(barSpan(-10, { min: -10, max: 30 })).toEqual({ from: 0, to: 0.25 });
  expect(barSpan(30, { min: -10, max: 30 })).toEqual({ from: 0.25, to: 1 });
  expect(barSpan(-5, { min: -10, max: -5 })).toEqual({ from: 0.5, to: 1 });
  expect([barSpan(0, { min: 0, max: 0 }), barSpan(null, { min: 0, max: 1 })]).toEqual([undefined, undefined]);
});
