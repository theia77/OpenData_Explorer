/**
 * Conditional formatting: colours that follow the values. Stored in the shapes Power BI uses: a FillRule (a colour
 * scale) or a Conditional (rules) as the colour of a table's cells or a chart's columns, and dataBars.
 */
import { AGG_FNS, objectProp, parseField, parseLiteralStrict } from '../report/load';
import type { Condition, FieldRef, Literal, Report, Visual } from '../report/types';
import { literalValue, lit, solid } from './pbir';
import { BuilderError, mapVisual, sameFieldRef } from './report';
import { STACKED_CHARTS } from './roles';

/** One end of a scale; without a value it is the lowest, middle or highest value shown. */
export interface Stop { color: string; value?: number }
export type Paint =
  /** `blanks`: a blank is coloured as zero, as Power BI does unless told otherwise; the app itself leaves it alone. */
  | { kind: 'scale'; min: Stop; mid?: Stop; max: Stop; blanks?: 'zero' }
  /** The first rule that a value fits colours it. */
  | { kind: 'rules'; rules: Rule[] };
export interface Rule { when: Condition; color: string }
/** What is coloured, and by which field's values. */
export interface Painted { paint: Paint; by: FieldRef }
export interface Bars { positive: string; negative: string }

/** The cells of a table or matrix (their background or text), or the bars of a chart. */
export type Target = 'backColor' | 'fontColor' | 'fill';

export const TABLES: ReadonlySet<string> = new Set(['tableEx', 'pivotTable']);
const BARS: ReadonlySet<string> = new Set([...STACKED_CHARTS, 'clusteredBarChart', 'clusteredColumnChart', 'lineClusteredColumnComboChart', 'lineStackedColumnComboChart']);
/** Whether a chart's bars can be coloured by value: one value, not split by a legend. */
export const paintsBars = (v: Visual) => BARS.has(v.type) && !v.roles.Series?.length && v.roles.Y?.length === 1;

type Json = any; // PBIR JSON
const HEX = /^#[0-9a-f]{6}$/i;

// ---------------------------------------------------------------------------------------------------------------
// Reading

const hexOf = (e: Json): string | undefined => {
  const c = typeof e?.Literal?.Value === 'string' ? parseLiteralStrict(e.Literal.Value)?.value : undefined;
  return typeof c === 'string' && HEX.test(c) ? c : undefined;
};
const numberOf = (e: Json): number | undefined => {
  const n = typeof e?.Literal?.Value === 'string' ? parseLiteralStrict(e.Literal.Value)?.value : undefined;
  return typeof n === 'number' ? n : undefined;
};

const CMP = ['=', '>', '>=', '<', '<='] as const;
type Cmp = (typeof CMP)[number];

/** The field an expression reads: spelt out, or by the name it has in the visual. */
function fieldOf(e: Json, v: Visual): FieldRef | undefined {
  const name = e?.SelectRef?.ExpressionName;
  if (typeof name === 'string') return Object.values(v.roles).flat().find((p) => p.queryRef === name)?.field;
  const f = parseField(e);
  return f && !f.unsupported ? f.ref : undefined;
}

/** A rule's condition, and the field it tests; undefined for one this app does not know (such as a percentage of the range). */
function conditionOf(e: Json, v: Visual): { when: Condition; by: FieldRef } | undefined {
  if (e?.Comparison) {
    const cmp = CMP[e.Comparison.ComparisonKind];
    const by = fieldOf(e.Comparison.Left, v);
    const text = e.Comparison.Right?.Literal?.Value;
    const value = typeof text === 'string' ? parseLiteralStrict(text)?.value : undefined;
    return cmp && by && (typeof value === 'number' || (typeof value === 'string' && cmp === '=')) ? { when: { op: 'cmp', cmp, value }, by } : undefined;
  }
  const both = e?.And ?? e?.Or;
  if (!both) return undefined;
  const left = conditionOf(both.Left, v);
  const right = conditionOf(both.Right, v);
  if (!left || !right || !sameFieldRef(left.by, right.by)) return undefined;
  return { when: { op: e.And ? 'and' : 'or', left: left.when, right: right.when }, by: left.by };
}

/** How a colour follows a field's values, from the expression that says so. */
export function decode(e: Json, v: Visual): Painted | undefined {
  if (e?.FillRule) {
    const by = fieldOf(e.FillRule.Input, v);
    const g = e.FillRule.FillRule?.linearGradient3 ?? e.FillRule.FillRule?.linearGradient2;
    if (!by || !g) return undefined;
    const stop = (s: Json): Stop | undefined => {
      const color = hexOf(s?.color);
      if (!color || (s.value !== undefined && numberOf(s.value) === undefined)) return undefined;
      return { color, ...(s.value !== undefined ? { value: numberOf(s.value) } : {}) };
    };
    const [min, mid, max] = [stop(g.min), stop(g.mid), stop(g.max)];
    if (!min || !max || (g.mid && !mid)) return undefined;
    const strategy = g.nullColoringStrategy?.strategy?.Literal?.Value;
    return { by, paint: { kind: 'scale', min, ...(mid ? { mid } : {}), max, ...(strategy === "'asZero'" ? { blanks: 'zero' } : {}) } };
  }
  const cases = e?.Conditional?.Cases;
  if (!Array.isArray(cases) || cases.length === 0 || e.Conditional.DefaultValue) return undefined;
  const rules: Rule[] = [];
  let by: FieldRef | undefined;
  for (const c of cases) {
    const cond = conditionOf(c?.Condition, v);
    const color = hexOf(c?.Value);
    // One rule that can't be read would let a later one colour its values: then none is used.
    if (!cond || !color || (by && !sameFieldRef(by, cond.by))) return undefined;
    by = cond.by;
    rules.push({ when: cond.when, color });
  }
  return { by: by!, paint: { kind: 'rules', rules } };
}

const isWildcard = (s: Json) => Array.isArray(s?.data) && s.data.some((d: Json) => d?.dataViewWildcard);
const place = (target: Target) => (target === 'fill' ? 'dataPoint' : 'values');
/** Whether an entry of the visual's settings colours this target by value (`ref`: the column of a table). */
const isEntry = (e: Json, target: Target, ref?: string) => isWildcard(e?.selector) && e.properties?.[target] !== undefined
  && (target === 'fill' || e.selector.metadata === ref);

/** How a table's column (`ref`: its query name) or a chart's bars are coloured by value; undefined when they are not. */
export function paintOf(v: Visual, target: Target, ref?: string): Painted | undefined {
  const list = v.objects[place(target)] as Json[] | undefined;
  const entry = Array.isArray(list) ? list.find((e) => isEntry(e, target, ref)) : undefined;
  return entry && decode(entry.properties[target]?.solid?.color?.expr, v);
}

export function barsOf(v: Visual, ref: string): Bars | undefined {
  const list = v.objects.columnFormatting as Json[] | undefined;
  const bars = Array.isArray(list) ? list.find((e) => e?.selector?.metadata === ref && e.properties?.dataBars)?.properties.dataBars : undefined;
  if (!bars) return undefined;
  const colour = (prop: string) => { const c = objectProp({ x: [{ properties: bars }] }, 'x', prop); return typeof c === 'string' && HEX.test(c) ? c : undefined; };
  const positive = colour('positiveColor');
  const negative = colour('negativeColor');
  return positive && negative ? { positive, negative } : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Writing

const literal = (v: Literal) => ({ Literal: { Value: literalValue(v) } });

function fieldExpr(f: FieldRef): Json {
  const body = { Expression: { SourceRef: { Entity: f.table } }, Property: f.name };
  if (f.kind === 'measure') return { Measure: body };
  if (f.kind === 'column') return { Column: body };
  const { fn } = f as Extract<FieldRef, { kind: 'aggregation' }>;
  return { Aggregation: { Expression: { Column: body }, Function: Number(Object.entries(AGG_FNS).find(([, x]) => x === fn)![0]) } };
}

function conditionExpr(c: Condition, left: Json): Json {
  if (c.op === 'cmp') return { Comparison: { ComparisonKind: CMP.indexOf(c.cmp as Cmp), Left: left, Right: literal(c.value) } };
  if (c.op === 'and' || c.op === 'or') return { [c.op === 'and' ? 'And' : 'Or']: { Left: conditionExpr(c.left, left), Right: conditionExpr(c.right, left) } };
  throw new BuilderError('A rule compares with numbers only');
}

function encode({ paint, by }: Painted): Json {
  const colours = paint.kind === 'rules' ? paint.rules.map((r) => r.color) : [paint.min, paint.mid ?? paint.min, paint.max].map((s) => s.color);
  const wrong = colours.find((c) => !HEX.test(c));
  if (wrong !== undefined) throw new BuilderError(`${wrong} is not a colour like #2A78D6`);
  const input = fieldExpr(by);
  if (paint.kind === 'rules') {
    if (paint.rules.length === 0) throw new BuilderError('Add at least one rule');
    return { Conditional: { Cases: paint.rules.map((r) => ({ Condition: conditionExpr(r.when, input), Value: literal(r.color) })) } };
  }
  const stop = (s: Stop) => ({ color: literal(s.color), ...(s.value !== undefined ? { value: literal(s.value) } : {}) });
  const gradient = {
    min: stop(paint.min), ...(paint.mid ? { mid: stop(paint.mid) } : {}), max: stop(paint.max),
    nullColoringStrategy: { strategy: literal(paint.blanks === 'zero' ? 'asZero' : 'noColor') },
  };
  return { FillRule: { Input: input, FillRule: { [paint.mid ? 'linearGradient3' : 'linearGradient2']: gradient } } };
}

/** The entries with the visual's general settings first: that is the entry the rest of the program reads. */
const generalFirst = (list: Json[]) => [list.find((e) => !e.selector) ?? { properties: {} }, ...list.filter((e) => e.selector)];

/** Colours a table's column, or a chart's bars, by value; null: no longer. */
export function setPaint(r: Report, visual: string, target: Target, painted: Painted | null, ref?: string): Report {
  return mapVisual(r, visual, (v) => {
    if (target === 'fill' ? !BARS.has(v.type) : !TABLES.has(v.type)) throw new BuilderError("This visual can't be coloured by its values");
    const obj = place(target);
    const list = (v.objects[obj] as Json[] | undefined) ?? [];
    const others = generalFirst(list).flatMap((e) => {
      if (!isEntry(e, target, ref)) return [e];
      const { [target]: _gone, ...rest } = e.properties;
      return Object.keys(rest).length > 0 ? [{ ...e, properties: rest }] : [];
    });
    const own = painted === null ? [] : [{
      properties: { [target]: { solid: { color: { expr: encode(painted) } } } },
      selector: { data: [{ dataViewWildcard: { matchingOption: 1 } }], ...(ref !== undefined ? { metadata: ref } : {}) },
    }];
    return { ...v, objects: { ...v.objects, [obj]: [...others, ...own] } };
  });
}

export function setBars(r: Report, visual: string, ref: string, bars: Bars | null): Report {
  return mapVisual(r, visual, (v) => {
    if (!TABLES.has(v.type)) throw new BuilderError('Only tables and matrices have data bars');
    const list = (v.objects.columnFormatting as Json[] | undefined) ?? [];
    const own = list.find((e) => e.selector?.metadata === ref);
    const { dataBars: _gone, ...rest } = own?.properties ?? {};
    if (bars) {
      for (const c of [bars.positive, bars.negative]) if (!HEX.test(c)) throw new BuilderError(`${c} is not a colour like #2A78D6`);
      rest.dataBars = { positiveColor: solid(bars.positive), negativeColor: solid(bars.negative), axisColor: solid('#8A8886'), reverseDirection: lit(false), hideText: lit(false) };
    }
    const next = list.filter((e) => e !== own);
    if (Object.keys(rest).length > 0) next.push({ selector: { metadata: ref }, ...own, properties: rest });
    const { columnFormatting: _old, ...objects } = v.objects;
    return { ...v, objects: next.length > 0 ? { ...objects, columnFormatting: next } : objects };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Colouring

export interface Range { min: number; max: number }

/** The lowest and highest of the numbers; undefined when there are none. */
export function rangeOfValues(values: Iterable<Literal | undefined>): Range | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) if (typeof v === 'number' && Number.isFinite(v)) { min = Math.min(min, v); max = Math.max(max, v); }
  return min <= max ? { min, max } : undefined;
}

/** The colour `t` of the way from `a` to `b`. */
export function mix(a: string, b: string, t: number): string {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}

function fits(c: Condition, v: number | string): boolean {
  if (c.op === 'and') return fits(c.left, v) && fits(c.right, v);
  if (c.op === 'or') return fits(c.left, v) || fits(c.right, v);
  if (c.op !== 'cmp') return false;
  // Texts are only compared for being the same, whatever their capitals.
  if (typeof c.value === 'string') return typeof v === 'string' && c.cmp === '=' && v.toLowerCase() === c.value.toLowerCase();
  if (typeof c.value !== 'number' || typeof v !== 'number') return false;
  switch (c.cmp) {
    case '=': return v === c.value;
    case '>': return v > c.value;
    case '>=': return v >= c.value;
    case '<': return v < c.value;
    case '<=': return v <= c.value;
  }
}

/** The colour of a value among those of `range`; undefined where it keeps its usual one. */
export function colourFor(paint: Paint, value: Literal | undefined, range: Range | undefined): string | undefined {
  if (paint.kind === 'rules') return typeof value === 'number' || typeof value === 'string' ? paint.rules.find((r) => fits(r.when, value))?.color : undefined;
  const v = value === null && paint.blanks === 'zero' ? 0 : value;
  if (typeof v !== 'number' || !range) return undefined;
  const lo = paint.min.value ?? range.min;
  const hi = paint.max.value ?? range.max;
  // A single value is neither low nor high.
  const between = (a: number, b: number) => (a === b ? 0.5 : Math.min(1, Math.max(0, (v - a) / (b - a))));
  if (!paint.mid) return mix(paint.min.color, paint.max.color, between(lo, hi));
  const mid = paint.mid.value ?? (lo + hi) / 2;
  if (v === mid) return mix(paint.mid.color, paint.mid.color, 0);
  return v < mid ? mix(paint.min.color, paint.mid.color, between(lo, mid)) : mix(paint.mid.color, paint.max.color, between(mid, hi));
}

/** Where a value's bar lies in its cell, as parts of its width: bars start at zero, which is in every range. */
export function barSpan(value: Literal | undefined, range: Range | undefined): { from: number; to: number } | undefined {
  if (typeof value !== 'number' || !range || value === 0) return undefined;
  const lo = Math.min(0, range.min);
  const width = Math.max(0, range.max) - lo;
  const at = (n: number) => (n - lo) / width;
  return { from: at(Math.min(0, value)), to: at(Math.max(0, value)) };
}
