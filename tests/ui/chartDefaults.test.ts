import { expect, test } from 'vitest';
import { withChartDefaults } from '../../src/ui/visuals/chartDefaults';

test('labelsAreMeasuredInTheFontTheyAreDrawnIn', () => {
  expect(withChartDefaults({}).textStyle).toEqual({ fontFamily: '"Segoe UI", system-ui, sans-serif' });
  expect(withChartDefaults({ textStyle: { color: 'red' } }).textStyle).toMatchObject({ color: 'red', fontFamily: expect.any(String) });
});

test('valueAxisNumbersNeverRunIntoEachOther', () => {
  const out = withChartDefaults({ xAxis: { type: 'value', axisLabel: { color: 'red' } }, yAxis: [{ type: 'category' }, { type: 'category', show: false }] });
  expect(out.xAxis).toEqual({ type: 'value', splitNumber: 4, axisLabel: { color: 'red', hideOverlap: true } });
  expect(out.yAxis).toEqual([{ type: 'category' }, { type: 'category', show: false }]);
});
