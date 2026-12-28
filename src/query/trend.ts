/** Trend lines and forecasts: where each category sits along the axis, the line through the points, and what comes next. */
import type { Literal } from '../report/types';

const DAY = 86_400_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

const two = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

function dateOf(v: Literal): Date | undefined {
  const m = typeof v === 'string' ? ISO.exec(v) : null;
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))) : undefined;
}

/** A date written the way `like` is. */
function writeDate(d: Date, like: string): string {
  const day = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  return like.length > 10 ? `${day}${like[10]}${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}` : day;
}

export interface Axis {
  /** Where each category sits; undefined for a BLANK one. Whole months count as one each, however long they are. */
  at: (number | undefined)[];
  unit: 'month' | 'day' | 'number';
  /** The category at a position. */
  value: (position: number) => Literal;
}

/** Places categories along a line, or undefined when they are names, which have no distance between them. */
export function axisOf(categories: Literal[]): Axis | undefined {
  const known = categories.filter((c) => c !== null);
  if (known.length === 0) return undefined;
  if (known.every((c) => typeof c === 'number')) return { at: categories.map((c) => (c === null ? undefined : c as number)), unit: 'number', value: (p) => Number(p.toPrecision(12)) };
  const dates = categories.map(dateOf);
  if (categories.some((c, i) => c !== null && !dates[i])) return undefined;
  const like = known[0] as string;
  const all = dates.filter((d): d is Date => d !== undefined);
  const midnight = all.every((d) => d.getTime() % DAY === 0);
  const first = all.every((d) => d.getUTCDate() === all[0].getUTCDate());
  const last = all.every((d) => d.getUTCDate() === lastDay(d.getUTCFullYear(), d.getUTCMonth()));
  if (midnight && all.length > 1 && (last || (first && all[0].getUTCDate() <= 28))) {
    const day = all[0].getUTCDate();
    return {
      at: dates.map((d) => d && d.getUTCFullYear() * 12 + d.getUTCMonth()),
      unit: 'month',
      value: (p) => {
        const [y, m] = [Math.floor(p / 12), ((p % 12) + 12) % 12];
        return writeDate(new Date(Date.UTC(y, m, last ? lastDay(y, m) : day)), like);
      },
    };
  }
  return { at: dates.map((d) => d && d.getTime() / DAY), unit: 'day', value: (p) => writeDate(new Date(Math.round((p * DAY) / 1000) * 1000), like) };
}

/** The straight line with the least squared distance to the points, or undefined when they don't settle one. */
export function straightLine(points: { x: number; y: number }[]): ((x: number) => number) | undefined {
  if (new Set(points.map((p) => p.x)).size < 3) return undefined;
  const mx = points.reduce((t, p) => t + p.x, 0) / points.length;
  const my = points.reduce((t, p) => t + p.y, 0) / points.length;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); }
  return (x) => my + (sxy / sxx) * (x - mx);
}

export type Refused = { reason: string };

/** The trend line's value at each category, or why there is none. */
export function trendOf(categories: Literal[], values: Literal[]): (number | null)[] | Refused {
  const axis = axisOf(categories);
  if (!axis) return { reason: 'A trend line needs dates or numbers along the bottom, not names' };
  const at = axis.at.filter((x): x is number => x !== undefined);
  const up = at.every((x, i) => i === 0 || x > at[i - 1]);
  if (!up && !at.every((x, i) => i === 0 || x < at[i - 1])) return { reason: 'To see the trend line, sort the chart by what is along the bottom' };
  const line = straightLine(axis.at.flatMap((x, i) => (x !== undefined && typeof values[i] === 'number' ? [{ x, y: values[i] as number }] : [])));
  if (!line) return { reason: 'A trend line needs at least 3 points' };
  return axis.at.map((x) => (x === undefined ? null : line(x)));
}

// ---------------------------------------------------------------------------------------------------------------
// Forecast: exponential smoothing with additive errors, the family Power BI and Excel also use.

/** The fewest points a forecast is made from. */
export const MIN_POINTS = 8;
/** The fewest points that show a pattern of `period` points: twice round, and enough over to tell it from chance. */
const enoughFor = (period: number) => Math.max(2 * period, period + 7);
const Z: Record<number, number> = { 80: 1.2815515655, 90: 1.6448536270, 95: 1.9599639845 };

/** How many spreads wide a range is when the spread itself comes from `free` spare points (Student's t, Cornish-Fisher). */
function widths(z: number, free: number): number {
  if (free === 1) return Math.tan((Math.PI / 2) * (z === Z[95] ? 0.95 : z === Z[90] ? 0.9 : 0.8));
  const [z3, z5, z7] = [z ** 3, z ** 5, z ** 7];
  return z + (z3 + z) / (4 * free) + (5 * z5 + 16 * z3 + 3 * z) / (96 * free ** 2) + (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * free ** 3);
}

/** Whether the places in a round differ far more than the rounds differ among themselves (an F test on the points without their trend). */
function repeats(y: number[], period: number): boolean {
  const line = straightLine(y.map((v, i) => ({ x: i, y: v })))!;
  const rest = y.map((v, i) => v - line(i));
  const groups = Array.from({ length: period }, (_, k) => rest.filter((_v, i) => i % period === k));
  let between = 0;
  let within = 0;
  for (const g of groups) {
    const mean = g.reduce((a, b) => a + b, 0) / g.length;
    between += g.length * mean ** 2;
    for (const v of g) within += (v - mean) ** 2;
  }
  return between / (period - 1) > 4.5 * (within / (y.length - period - 1));
}

interface Model { alpha: number; beta: number; gamma: number; level: number; slope: number; season: number[]; sse: number }

/** Where the smoothing starts: a line through the points with the season taken out, and the season itself. */
function start(y: number[], trend: boolean, period: number): { level: number; slope: number; season: number[] } {
  let season: number[] = [];
  if (period > 1) {
    const sums = Array.from({ length: period }, () => ({ t: 0, n: 0 }));
    const half = Math.floor(period / 2);
    for (let i = half; i + half < y.length; i++) {
      // A centred average over one whole round; an even round counts its two ends half each.
      let t = 0;
      for (let j = -half; j <= half; j++) t += y[i + j] * (period % 2 === 0 && Math.abs(j) === half ? 0.5 : 1);
      const s = sums[i % period];
      s.t += y[i] - t / period;
      s.n++;
    }
    const means = sums.map((s) => (s.n ? s.t / s.n : 0));
    const mean = means.reduce((a, b) => a + b, 0) / period;
    season = means.map((s) => s - mean);
  }
  const plain = y.map((v, i) => v - (season[i % period] ?? 0));
  const head = plain.slice(0, Math.max(10, 2 * period));
  if (!trend) return { level: head.reduce((a, b) => a + b, 0) / head.length, slope: 0, season };
  const line = straightLine(head.map((v, i) => ({ x: i + 1, y: v })))!;
  return { level: line(0), slope: line(1) - line(0), season };
}

/** Runs the smoothing over the points; gives where it ends and the squared misses of its one-step-ahead guesses. */
function smooth(y: number[], from: ReturnType<typeof start>, alpha: number, beta: number, gamma: number): Model {
  let { level, slope } = from;
  const season = [...from.season];
  const period = season.length;
  let sse = 0;
  for (let i = 0; i < y.length; i++) {
    const s = period ? season[i % period] : 0;
    const miss = y[i] - (level + slope + s);
    sse += miss * miss;
    level += slope + alpha * miss;
    slope += beta * miss;
    if (period) season[i % period] = s + gamma * miss;
  }
  return { alpha, beta, gamma, level, slope, season, sse };
}

/** The smoothing weights with the smallest misses, by a grid that closes in on the best. */
function fit(y: number[], trend: boolean, period: number): Model {
  const from = start(y, trend, period);
  const STEPS = 8;
  let best: Model | undefined;
  let at = [0.5, 0.5, 0.5];
  let reach = 0.49;
  for (let round = 0; round < 4; round++) {
    const range = (k: number, used: boolean) => (used
      ? Array.from({ length: STEPS + 1 }, (_, i) => Math.min(0.99, Math.max(0.01, at[k] - reach + (2 * reach * i) / STEPS))) : [0]);
    let near = at;
    for (const a of range(0, true)) for (const b of range(1, trend)) for (const g of range(2, period > 1)) {
      const m = smooth(y, from, a, a * b, (1 - a) * g);
      if (!best || m.sse < best.sse) { best = m; near = [a, b, g]; }
    }
    at = near;
    reach /= STEPS / 2;
  }
  return best!;
}

export interface Ahead { value: number; low: number; high: number }

/** The next `length` values of an evenly spaced series, each with the range `confidence` in 100 should land in. */
export function smoothAhead(y: number[], length: number, confidence: number, period: number, forced: boolean): { points: Ahead[]; period: number } {
  const n = y.length;
  const sure = period > 1 && (forced || repeats(y, period));
  const kinds = [{ trend: false, period: 0 }, { trend: true, period: 0 }, { trend: false, period }, { trend: true, period }]
    .filter((_, i) => (i < 2 ? !sure : period > 1));
  const scale = y.reduce((t, v) => t + v * v, 0) || 1;
  const tried = kinds.map((k) => {
    const m = fit(y, k.trend, k.period);
    // The numbers taken from the data: weights, starting values, and the size of the misses. More of them must earn their place.
    const taken = 2 + (k.trend ? 2 : 0) + (k.period ? k.period : 0);
    const p = taken + 1;
    const score = n * Math.log(Math.max(m.sse, scale * 1e-20) / n) + 2 * p + (2 * p * (p + 1)) / (n - p - 1);
    return { ...k, m, score, free: n - taken, spread: Math.sqrt(m.sse / (n - taken)) };
  });
  const { m, period: season, spread, free } = tried.reduce((a, b) => (b.score < a.score ? b : a));
  const z = widths(Z[confidence] ?? Z[95], free);
  // As in a straight line through the points: the fewer there are, and the further ahead, the less sure.
  const unsure = (h: number) => (season ? season : 1) / n + (m.slope === 0 ? 0 : (h + (n - 1) / 2) ** 2 / ((n * (n * n - 1)) / 12));
  let grown = 1;
  const points = Array.from({ length }, (_, i) => {
    const h = i + 1;
    if (i > 0) grown += (m.alpha + m.beta * i + (season && i % season === 0 ? m.gamma : 0)) ** 2;
    const value = m.level + h * m.slope + (season ? m.season[(n + i) % season] : 0);
    // The level the forecast leaves from is itself worked out from the points, so it is off by a little too.
    const off = z * spread * Math.sqrt(grown + unsure(h));
    return { value, low: value - off, high: value + off };
  });
  return { points, period: season };
}

export interface ForecastOptions {
  /** How many points past the last one. */
  length: number;
  /** Points at the end left out, such as a month that isn't over; the forecast covers them again. */
  ignoreLast: number;
  /** How many points make one round of a repeating pattern; 0 finds out. */
  seasonality: number;
  confidence: number;
}

export interface Forecast {
  /** The category the forecast starts from: the last one it was worked out from. */
  from: number;
  /** The points after `from`. The first `ignoreLast` fall on categories the chart has. */
  points: Ahead[];
  /** The categories to add to the chart. */
  categories: Literal[];
  /** How many points it was worked out from. */
  used: number;
  /** The round of the repeating pattern found (or asked for), 0 for none. */
  period: number;
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const cache = new Map<string, Forecast | Refused>();

/** What comes after the last category, or why that can't be worked out. */
export function forecastOf(categories: Literal[], values: Literal[], o: ForecastOptions): Forecast | Refused {
  const key = JSON.stringify([categories, values, o]);
  const hit = cache.get(key);
  if (hit) return hit;
  const made = work(categories, values, o);
  if (cache.size >= 20) cache.delete(cache.keys().next().value!);
  cache.set(key, made);
  return made;
}

function work(categories: Literal[], values: Literal[], o: ForecastOptions): Forecast | Refused {
  const axis = axisOf(categories);
  if (!axis) return { reason: 'A forecast needs dates or numbers along the bottom, not names' };
  // Rows without a date come first and belong to no point in time.
  const skip = Math.max(0, axis.at.findIndex((x) => x !== undefined));
  const at = axis.at.slice(skip);
  if (at.some((x, i) => x === undefined || (i > 0 && x <= at[i - 1]!))) return { reason: 'To see a forecast, sort the chart by what is along the bottom, oldest first' };
  const x = at as number[];
  const n = x.length - o.ignoreLast;
  if (n < MIN_POINTS) return { reason: `A forecast needs at least ${MIN_POINTS} points, and this has ${Math.max(0, n)}${o.ignoreLast ? ` without the last ${o.ignoreLast}` : ''}` };
  if (o.length > n) return { reason: `A forecast can't look further ahead than it looks back: at most ${n} points here` };
  const step = Math.min(...x.slice(1).map((v, i) => v - x[i]));
  const missing = x.slice(1).reduce((t, v, i) => t + Math.max(0, Math.ceil((v - x[i]) / step - 1 - 1e-6)), 0);
  if (missing > 0) {
    return { reason: `A forecast needs evenly spaced points, and ${many(missing, 'is', 'are')} missing in between${axis.unit === 'day' ? '. Showing the dates by month may help' : ''}` };
  }
  const y = values.slice(skip, skip + n);
  const blank = y.filter((v) => typeof v !== 'number').length;
  if (blank > 0) return { reason: `A forecast needs a value at every point, and ${many(blank, 'has', 'have')} none` };
  const forced = o.seasonality > 1;
  if (forced && n < enoughFor(o.seasonality)) return { reason: `A pattern of ${o.seasonality} points needs at least ${enoughFor(o.seasonality)} points to show, and this has ${n}` };
  const usual = axis.unit === 'month' ? (12 % step === 0 ? 12 / step : 0) : axis.unit === 'day' ? ({ 1: 7, 7: 52 } as Record<number, number>)[step] ?? (Math.abs(step * 24 - 1) < 1e-6 ? 24 : 0) : 0;
  const period = forced ? o.seasonality : o.seasonality === 0 && usual > 1 && n >= enoughFor(usual) ? usual : 0;
  const { points, period: found } = smoothAhead(y as number[], o.ignoreLast + o.length, o.confidence, period, forced);
  return {
    from: skip + n - 1, points, used: n, period: found,
    categories: Array.from({ length: o.length }, (_, i) => axis.value(x[x.length - 1] + step * (i + 1))),
  };
}
