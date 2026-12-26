import type { Literal } from '../report/types';

/** A group is compared only when it, and what it is compared with, have at least this many rows. */
export const MIN_ROWS = 10;

export interface Influence {
  field: string;
  value: Literal;
  rows: number;
  /** For a text target: how many times as likely. For a number: how much higher (or lower) the average. */
  effect: number;
  /** The share, or the average, inside the group and in all the other rows. */
  inside: number;
  outside: number;
}

/**
 * What goes together with a target having one value. Each group's share of rows with that value is compared with the
 * share among all the other rows; a difference chance alone would often make (a two-proportion z below 1.96) is left out.
 */
export function shareInfluences(field: string, rows: { group: Literal; hit: boolean; n: number }[]): Influence[] {
  const groups = new Map<string, { value: Literal; n: number; hits: number }>();
  let n = 0;
  let hits = 0;
  for (const r of rows) {
    const key = JSON.stringify(typeof r.group === 'string' ? r.group.toLowerCase() : r.group);
    const g = groups.get(key) ?? { value: r.group, n: 0, hits: 0 };
    groups.set(key, g);
    g.n += r.n;
    n += r.n;
    if (r.hit) { g.hits += r.n; hits += r.n; }
  }
  const out: Influence[] = [];
  for (const g of groups.values()) {
    const rest = n - g.n;
    if (g.n < MIN_ROWS || rest < MIN_ROWS) continue;
    const inside = g.hits / g.n;
    const outside = (hits - g.hits) / rest;
    const all = hits / n;
    const spread = Math.sqrt(all * (1 - all) * (1 / g.n + 1 / rest));
    if (inside <= outside || spread === 0 || (inside - outside) / spread < 1.96) continue;
    out.push({ field, value: g.value, rows: g.n, effect: outside === 0 ? Infinity : inside / outside, inside, outside });
  }
  return out;
}

/** How far each group's average stands from the average of all the other rows. */
export function averageInfluences(field: string, rows: { group: Literal; mean: number; n: number }[]): Influence[] {
  const n = rows.reduce((t, r) => t + r.n, 0);
  const sum = rows.reduce((t, r) => t + r.n * r.mean, 0);
  return rows.flatMap((r) => {
    const rest = n - r.n;
    if (r.n < MIN_ROWS || rest < MIN_ROWS) return [];
    const outside = (sum - r.n * r.mean) / rest;
    return [{ field, value: r.group, rows: r.n, effect: r.mean - outside, inside: r.mean, outside }];
  });
}
