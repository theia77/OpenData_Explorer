import { describe, expect, it } from 'vitest';
import { valueText } from '../../src/ui/visuals/BarColumn';

describe('valueText', () => {
  it('midnightDatesShowAsDatesOnChartAxes', () => {
    expect(valueText('2009-01-01T00:00:00', undefined, 'international')).toBe('2009-01-01');
  });
  it('plainTextAndBlankAreUnchanged', () => {
    expect(valueText('Corporate', undefined, 'international')).toBe('Corporate');
    expect(valueText(null, undefined, 'international')).toBe('(Blank)');
  });
});
