import type { FilterDef, Literal, Projection, Visual } from '../report/types';

/**
 * Where a chart with several axis fields stands: the field shown, and the value picked on each field above it
 * (undefined where none was: all its values are in).
 */
export interface Drill { level: number; path: (Literal | undefined)[] }

const above = ({ level, path }: Drill) => Array.from({ length: level }, (_, i) => path[i]);
export const drillUp = (d: Drill): Drill => ({ level: Math.max(0, d.level - 1), path: above(d).slice(0, -1) });
/** The next field for everything shown now. */
export const drillNext = (d: Drill): Drill => ({ level: d.level + 1, path: [...above(d), undefined] });
/** The next field for one value of the field shown now. */
export const drillInto = (d: Drill, value: Literal): Drill => ({ level: d.level + 1, path: [...above(d), value] });

/** Charts whose axis can hold several fields, one shown at a time. */
export const DRILL_CHARTS: ReadonlySet<string> = new Set([
  'clusteredBarChart', 'clusteredColumnChart', 'barChart', 'columnChart', 'hundredPercentStackedBarChart',
  'hundredPercentStackedColumnChart', 'lineClusteredColumnComboChart', 'lineStackedColumnComboChart', 'lineChart', 'areaChart',
  'pieChart', 'donutChart', 'stackedAreaChart', 'hundredPercentStackedAreaChart', 'ribbonChart', 'waterfallChart', 'funnel',
]);

/** The axis fields of a chart that can be drilled; empty for any other visual. */
export function drillFields(v: Visual): Projection[] {
  const fields = DRILL_CHARTS.has(v.type) ? v.roles.Category ?? [] : [];
  return fields.length > 1 ? fields : [];
}

/** Where a chart stands before anyone drills: the one field a Power BI report left open, else the first. */
export function drillOf(v: Visual, drills?: ReadonlyMap<string, Drill>): Drill {
  const last = drillFields(v).length - 1;
  const d = drills?.get(v.name);
  if (d) return { level: Math.max(0, Math.min(d.level, last)), path: d.path };
  return { level: Math.max(0, drillFields(v).findIndex((p) => p.active)), path: [] };
}

/**
 * The chart as drilled: one axis field, and a filter for each value picked above it. Everything that draws, queries
 * or describes the chart can then take it for an ordinary one.
 */
export function drillView(v: Visual, drills?: ReadonlyMap<string, Drill>): Visual {
  const fields = drillFields(v);
  if (fields.length === 0) return v;
  if (!drills?.has(v.name) && fields.filter((p) => p.active).length > 1) return { ...v, unsupported: v.unsupported ?? 'an axis with several levels open at once' };
  const { level, path } = drillOf(v, drills);
  const shown = fields[level];
  const picked = path.slice(0, level).flatMap((value, i): FilterDef[] => (value === undefined ? [] : [{
    name: `drill:${v.name}:${i}`, field: fields[i].field, condition: { op: 'in', values: [value] },
  }]));
  const onAxis = (f: Projection['field']) => fields.some((p) => JSON.stringify(p.field) === JSON.stringify(f));
  return {
    ...v,
    roles: { ...v.roles, Category: [shown] },
    // A sort by any of the axis fields is a sort by the one shown.
    sort: v.sort.map((s) => (onAxis(s.field) ? { ...s, field: shown.field } : s)),
    filters: [...v.filters, ...picked],
  };
}
