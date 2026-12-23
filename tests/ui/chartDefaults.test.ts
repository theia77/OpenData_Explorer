import { afterEach, expect, test, vi } from 'vitest';
import { withChartDefaults, withoutChartMotion } from '../../src/ui/visuals/chartDefaults';

test('labelsAreMeasuredInTheFontTheyAreDrawnIn', () => {
  expect(withChartDefaults({}).textStyle).toEqual({ fontFamily: '"Segoe UI", system-ui, sans-serif' });
  expect(withChartDefaults({ textStyle: { color: 'red' } }).textStyle).toMatchObject({ color: 'red', fontFamily: expect.any(String) });
});

test('valueAxisNumbersNeverRunIntoEachOther', () => {
  const out = withChartDefaults({ xAxis: { type: 'value', axisLabel: { color: 'red' } }, yAxis: [{ type: 'category' }, { type: 'category', show: false }] });
  expect(out.xAxis).toEqual({ type: 'value', splitNumber: 4, axisLabel: { color: 'red', hideOverlap: true } });
  expect(out.yAxis).toEqual([{ type: 'category' }, { type: 'category', show: false }]);
});

afterEach(() => { vi.unstubAllGlobals(); });

const motion = (reduce: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce') }));

test('chartsMoveUnlessMotionIsReduced', () => {
  motion(false);
  expect(withChartDefaults({})).toMatchObject({ animation: true, animationDuration: 450, animationDurationUpdate: 300 });
  motion(true);
  expect(withChartDefaults({}).animation).toBe(false);
});

test('chartsHoldStillWhileAnExportTakesPictures', async () => {
  motion(false);
  let during: unknown;
  await withoutChartMotion(async () => { during = withChartDefaults({}).animation; });
  expect(during).toBe(false);
  expect(withChartDefaults({}).animation).toBe(true);
  await expect(withoutChartMotion(async () => { throw new Error('failed'); })).rejects.toThrow('failed');
  expect(withChartDefaults({}).animation).toBe(true);
});
