import { defaultAggregation } from '../data/aggregation';
import type { Column, Model } from '../model/types';
import type { Report } from '../report/types';
import { addField, addVisual, type BuilderVisualType, type Rect } from './report';

export type ColumnStats = Record<string, { distinct: number; topShare: number }>;

const NUMERIC = ['int64', 'double', 'decimal'];
const GAP = 16;
const WIDTH = 1248;

/**
 * A starting page for an empty one, built from the table's own columns: up to four headline numbers, a comparison by
 * a category, a trend when the rows spread over dates, and a table. A page with visuals is returned unchanged.
 */
export function suggestPage(report: Report, page: string, model: Model, table: string, stats: ColumnStats): Report {
  const target = report.pages.find((p) => p.name === page);
  const columns = model.tables.find((t) => t.name === table)?.columns.filter((c) => !c.isHidden) ?? [];
  if (!target || target.visuals.length > 0 || columns.length === 0) return report;

  const metrics = columns.filter((c) => NUMERIC.includes(c.dataType) && defaultAggregation(c.name) !== 'none');
  const category = columns.find((c) => c.dataType === 'string' && (stats[c.name]?.distinct ?? 0) >= 2 && stats[c.name].distinct <= 60);
  // A trend means nothing when nearly every row carries the same date (a snapshot).
  const date = columns.find((c) => c.dataType === 'dateTime' && (stats[c.name]?.distinct ?? 0) >= 3 && stats[c.name].topShare <= 0.5);

  let out = report;
  const add = (type: BuilderVisualType, rect: Rect, fields: [string, Column][]) => {
    const made = addVisual(out, page, type, rect);
    out = fields.reduce((r, [role, c]) => addField(r, made.visual, role, { kind: 'column', table, name: c.name }, model), made.report);
  };

  let top = GAP;
  const cards = metrics.slice(0, 4);
  if (cards.length > 0) {
    const width = Math.floor((WIDTH - GAP * (cards.length - 1)) / cards.length);
    cards.forEach((m, i) => add('card', { x: GAP + i * (width + GAP), y: top, width, height: 112 }, [['Values', m]]));
    top += 112 + GAP;
  }

  const charts: [BuilderVisualType, Column, Column][] = [];
  const first = metrics[0];
  const second = metrics.find((m) => m !== first && defaultAggregation(m.name) === 'sum') ?? metrics[1];
  if (category && first) charts.push(['clusteredColumnChart', category, first]);
  if (date && first) charts.push(['lineChart', date, second ?? first]);
  else if (category && second) charts.push(['clusteredColumnChart', category, second]);
  if (charts.length > 0) {
    const width = Math.floor((WIDTH - GAP * (charts.length - 1)) / charts.length);
    charts.forEach(([type, by, value], i) => add(type, { x: GAP + i * (width + GAP), y: top, width, height: 272 }, [['Category', by], ['Y', value]]));
    top += 272 + GAP;
  }

  const label = category ?? columns.find((c) => c.dataType === 'string');
  const listed = metrics.length > 0 ? [...(label ? [label] : []), ...metrics.slice(0, 4)] : columns.slice(0, 5);
  add('tableEx', { x: GAP, y: top, width: WIDTH, height: 720 - GAP - top }, listed.map((c) => ['Values', c]));
  return out;
}
