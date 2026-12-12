/**
 * How a number column is summarised when the user has not said. Adding up is only right for quantities: a total of
 * medians, rates or prices is a meaningless number, and a total of ids is worse. Judged from the column's name.
 */
export type DefaultAggregation = 'sum' | 'avg' | 'none';

const STATISTIC = new Set(['median', 'avg', 'average', 'mean', 'ratio', 'rate', 'pct', 'percent', 'percentage', 'yoy', 'mom']);
const PER_UNIT = new Set(['price', 'ppsf', 'per', 'score', 'rating', 'age', 'latitude', 'longitude', 'temperature']);
const LABEL = new Set(['id', 'zip', 'zipcode', 'postcode', 'code', 'year']);

/** "Row ID", "order_id" and "OrderID" all end in the word "id". */
const words = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function defaultAggregation(name: string): DefaultAggregation {
  const w = words(name);
  if (w.some((x) => STATISTIC.has(x)) || (w[0] === 'months' && w[1] === 'of')) return 'avg';
  if (w.includes('total')) return 'sum';
  if (w.some((x) => PER_UNIT.has(x))) return 'avg';
  return LABEL.has(w[w.length - 1] ?? '') ? 'none' : 'sum';
}
