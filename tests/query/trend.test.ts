import { describe, expect, test } from 'vitest';
import { axisOf, forecastOf, straightLine, trendOf, type Forecast, type ForecastOptions } from '../../src/query/trend';
import type { Literal } from '../../src/report/types';

const months = (n: number, from = 0) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2023, from + i, 1)).toISOString().slice(0, 10));
const O: ForecastOptions = { length: 6, ignoreLast: 0, seasonality: 0, confidence: 95 };
const ok = (c: Literal[], v: Literal[], o: Partial<ForecastOptions> = {}): Forecast => {
  const f = forecastOf(c, v, { ...O, ...o });
  if ('reason' in f) throw new Error(f.reason);
  return f;
};
const why = (c: Literal[], v: Literal[], o: Partial<ForecastOptions> = {}) => (forecastOf(c, v, { ...O, ...o }) as { reason: string }).reason;
/** The same scatter every run. */
const wobble = (i: number) => ((i * 7919) % 13) - 6;

describe('places along the axis', () => {
  test('monthsCountAsOneEachHoweverLong', () => {
    const a = axisOf(['2024-01-01', '2024-02-01', null, '2024-04-01'])!;
    expect(a.unit).toBe('month');
    expect(a.at.map((x) => x && x - a.at[0]!)).toEqual([0, 1, undefined, 3]);
    expect(a.value(a.at[3]! + 9)).toBe('2025-01-01');
  });
  test('monthEndsStayMonthEnds', () => {
    const a = axisOf(['2023-12-31T00:00:00', '2024-01-31T00:00:00'])!;
    expect(a.value(a.at[1]! + 1)).toBe('2024-02-29T00:00:00');
  });
  test('otherDatesCountDaysAndNamesHaveNoPlace', () => {
    const a = axisOf(['2024-02-27', '2024-02-28'])!;
    expect(a.value(a.at[1]! + 2)).toBe('2024-03-01');
    expect(axisOf(['North', 'South'])).toBeUndefined();
    expect(axisOf(['2024-01-01', 'soon'])).toBeUndefined();
    expect(axisOf([2020, null, 2021])!.at).toEqual([2020, undefined, 2021]);
  });
});

describe('trend line', () => {
  test('isTheLeastSquaresLine', () => {
    // By hand: x 1..4, y 2,4,5,8 -> slope 1.9, at 0 it is 0.
    const line = straightLine([[1, 2], [2, 4], [3, 5], [4, 8]].map(([x, y]) => ({ x, y })))!;
    expect(line(0)).toBeCloseTo(0, 10);
    expect(line(4)).toBeCloseTo(7.6, 10);
  });
  test('skipsBlanksAndSaysWhyThereIsNone', () => {
    expect(trendOf([null, 1, 2, 3, 4], [99, 2, null, 6, 8])).toEqual([null, 2, 4, 6, 8].map((v) => (v === null ? null : expect.closeTo(v, 9))));
    expect(trendOf([3, 2, 1], [3, 2, 1])).toEqual([3, 2, 1].map((v) => expect.closeTo(v, 9)));
    expect(trendOf(['a', 'b', 'c'], [1, 2, 3])).toEqual({ reason: expect.stringContaining('not names') });
    expect(trendOf([1, 3, 2], [1, 2, 3])).toEqual({ reason: expect.stringContaining('sort the chart') });
    expect(trendOf([1, 2], [1, 2])).toEqual({ reason: expect.stringContaining('at least 3') });
  });
});

describe('forecast', () => {
  test('continuesAStraightLineExactly', () => {
    const f = ok(months(12), Array.from({ length: 12 }, (_, i) => 100 + 5 * i));
    expect(f.categories).toEqual(months(6, 12));
    f.points.forEach((p, i) => {
      expect(p.value).toBeCloseTo(100 + 5 * (12 + i), 4);
      expect(p.high - p.low).toBeLessThan(0.01);
    });
  });
  test('findsAYearlyPatternAndContinuesIt', () => {
    const at = (i: number) => 200 + 2 * i + 40 * Math.sin((Math.PI * i) / 6);
    const f = ok(months(36), Array.from({ length: 36 }, (_, i) => at(i) + wobble(i) / 2));
    expect(f.period).toBe(12);
    f.points.forEach((p, i) => {
      expect(Math.abs(p.value - at(36 + i))).toBeLessThan(8);
      expect(p.low).toBeLessThan(at(36 + i));
      expect(p.high).toBeGreaterThan(at(36 + i));
    });
  });
  test('noPatternIsClaimedWhereThereIsNone', () => {
    expect(ok(months(36), Array.from({ length: 36 }, (_, i) => 100 + wobble(i))).period).toBe(0);
  });
  test('theRangeWidensWithTimeAndWithTheConfidenceAskedFor', () => {
    const y = Array.from({ length: 24 }, (_, i) => 100 + 3 * i + wobble(i));
    const wide = ok(months(24), y).points.map((p) => p.high - p.low);
    const narrow = ok(months(24), y, { confidence: 80 }).points.map((p) => p.high - p.low);
    wide.forEach((w, i) => { expect(w).toBeGreaterThan(narrow[i]); if (i) expect(w).toBeGreaterThan(wide[i - 1]); });
  });
  test('fewerPointsMakeAWiderRange', () => {
    const y = Array.from({ length: 48 }, (_, i) => 100 + 3 * i + wobble(i));
    const first = (n: number) => { const p = ok(months(n), y.slice(0, n), { seasonality: 1 }).points[0]; return p.high - p.low; };
    expect(first(8)).toBeGreaterThan(first(48));
  });
  test('anUnfinishedLastMonthCanBeLeftOut', () => {
    const y = Array.from({ length: 13 }, (_, i) => (i === 12 ? 5 : 100 + 5 * i));
    const f = ok(months(13), y, { ignoreLast: 1, length: 3 });
    expect(f).toMatchObject({ from: 11, used: 12, categories: months(3, 13) });
    expect(f.points).toHaveLength(4);
    expect(f.points[0].value).toBeCloseTo(160, 3);
  });
  test('aRowWithoutADateIsNotAPoint', () => {
    expect(ok([null, ...months(10)], [999, ...Array.from({ length: 10 }, (_, i) => i)]).points[0].value).toBeCloseTo(10, 3);
  });
  test('yearsAsNumbersGoOn', () => {
    expect(ok(Array.from({ length: 10 }, (_, i) => 2015 + i), Array.from({ length: 10 }, (_, i) => i), { length: 2 }).categories).toEqual([2025, 2026]);
  });
  test('saysWhyThereIsNone', () => {
    const y = Array.from({ length: 12 }, (_, i) => i);
    expect(why(months(7), y.slice(0, 7))).toContain('at least 8 points, and this has 7');
    expect(why(months(12), y, { ignoreLast: 5 })).toContain('without the last 5');
    expect(why(months(12), y, { length: 13 })).toContain('at most 12');
    expect(why([...months(11), '2024-02-01'], y)).toContain('2 are missing');
    expect(why(months(12), y.map((v) => (v === 4 ? null : v)))).toContain('1 has none');
    expect(why([...months(12)].reverse(), y)).toContain('oldest first');
    expect(why(y.map((v) => `Shop ${v}`), y)).toContain('not names');
    expect(why(months(12), y, { seasonality: 12 })).toContain('at least 24 points');
    const days = ['01', '02', '03', '04', '05', '08', '09', '10', '11', '12'].map((d) => `2024-01-${d}`);
    expect(why(days, y.slice(0, 10))).toContain('by month');
  });
});
