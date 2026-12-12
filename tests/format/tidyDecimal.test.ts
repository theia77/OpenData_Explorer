import { describe, expect, it } from 'vitest';
import { formatWithUnits, tidyDecimal } from '../../src/format/format';

describe('tidyDecimal', () => {
  it('dropsFloatNoiseAndKeepsTwoDecimals', () => {
    expect(tidyDecimal(975867.370999999)).toBe(975867.37);
    expect(tidyDecimal(14915600.824000038)).toBe(14915600.82);
    expect(tidyDecimal(-14140.704)).toBe(-14140.7);
  });
  it('smallValuesKeepFourSignificantDigitsAndNeverBecomeZero', () => {
    expect(tidyDecimal(0.10202525516447111)).toBe(0.102);
    expect(tidyDecimal(0.000012345678)).toBe(0.00001235);
  });
  it('integersAndNonFiniteAreUnchanged', () => {
    expect(tidyDecimal(8399)).toBe(8399);
    expect(tidyDecimal(Infinity)).toBe(Infinity);
    expect(tidyDecimal(NaN)).toBeNaN();
  });
  it('appliesOnlyWhenThereIsNoFormatAndNoUnit', () => {
    expect(formatWithUnits(0.10202525516447111, undefined, 'auto', undefined, 'international', 0.102)).toBe('0.102');
    expect(formatWithUnits(0.10202525516447111, '0.00000', 'auto', undefined, 'international', 0.102)).toBe('0.10203');
    expect(formatWithUnits(1449.996, undefined, 'auto', undefined, 'international', 1449.996)).toBe('1.4K');
  });
});
