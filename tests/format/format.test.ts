import { describe, expect, test } from 'vitest';
import {
  defaultGrouping,
  displayUnitFromPbi,
  formatValue,
  formatWithUnits,
} from '../../src/format/format';

describe('formatValue (owner screenshots)', () => {
  test('grouping', () => {
    expect(formatValue(469717, '#,0', 'indian')).toBe('4,69,717');
    expect(formatValue(105569, '#,0', 'indian')).toBe('1,05,569');
    expect(formatValue(469717, '#,0', 'international')).toBe('469,717');
    expect(formatValue(35151, '#,0', 'indian')).toBe('35,151');
    expect(formatValue(123456789, '#,0', 'indian')).toBe('12,34,56,789');
  });
  test('percent and decimals', () => {
    expect(formatValue(0.20597, '0.00%;-0.00%;0.00%', 'indian')).toBe('20.60%');
    expect(formatValue(0.7045, '0.0%;-0.0%;0.0%', 'indian')).toBe('70.5%');
    expect(formatValue(62.61, '0.0', 'indian')).toBe('62.6');
    expect(formatValue(-0.05, '0.0%;(0.0%);-', 'indian')).toBe('(5.0%)');
    expect(formatValue(0, '0.0%;(0.0%);-', 'indian')).toBe('-');
  });
  test('blank', () => {
    expect(formatValue(null, '#,0', 'indian')).toBe('');
  });
});

describe('rounding is half away from zero', () => {
  test('cases', () => {
    expect(formatValue(0.125, '0.00', 'international')).toBe('0.13');
    expect(formatValue(2.5, '0', 'international')).toBe('3');
    expect(formatValue(1.005, '0.00', 'international')).toBe('1.01');
    expect(formatValue(-2.5, '0', 'international')).toBe('-3');
    expect(formatValue(-1.005, '0.00', 'international')).toBe('-1.01');
    expect(formatValue(999.5, '0', 'international')).toBe('1000');
    expect(formatValue(1e-7, '0.00', 'international')).toBe('0.00');
  });
});

describe('format string features', () => {
  test('optional digits, literals, negatives', () => {
    expect(formatValue(1.5, '0.##', 'international')).toBe('1.5');
    expect(formatValue(1, '0.##', 'international')).toBe('1');
    expect(formatValue(5, '00', 'international')).toBe('05');
    expect(formatValue(1234.5, '"Rs "#,0.0', 'international')).toBe('Rs 1,234.5');
    expect(formatValue(7, '0\\x', 'international')).toBe('7x');
    expect(formatValue(-1234, '#,0', 'international')).toBe('-1,234');
    expect(formatValue(-1234, '#,0;(#,0)', 'international')).toBe('(1,234)');
    expect(formatValue(0, '#,0;(#,0)', 'international')).toBe('0');
  });
  test('negative rounding to zero', () => {
    // Two sections: zero produced by rounding uses the first section (.NET docs).
    expect(formatValue(-0.001, '0.0;(0.0)', 'international')).toBe('0.0');
    // Three sections: zero produced by rounding uses the third section.
    expect(formatValue(-0.001, '0.0;(0.0);zero', 'international')).toBe('zero');
    // One section: .NET Core 3.0+ keeps the sign.
    expect(formatValue(-0.001, '0.0', 'international')).toBe('-0.0');
  });
});

describe('general format', () => {
  test('no formatString', () => {
    expect(formatValue(469717, undefined, 'indian')).toBe('469717');
    expect(formatValue(0.1 + 0.2, undefined, 'indian')).toBe('0.3');
    expect(formatValue(62.61, undefined, 'indian')).toBe('62.61');
    expect(formatValue(true, undefined, 'indian')).toBe('True');
    expect(formatValue(false, undefined, 'indian')).toBe('False');
    expect(formatValue('abc', '0', 'indian')).toBe('abc');
    expect(formatValue(Infinity, '0', 'indian')).toBe('Infinity');
    expect(formatValue(-Infinity, '0', 'indian')).toBe('-Infinity');
    expect(formatValue(NaN, '0', 'indian')).toBe('NaN');
  });
});

describe('formatWithUnits', () => {
  test('auto units', () => {
    expect(formatWithUnits(2.5e6, '0', 'auto', undefined, 'indian', 2.5e6)).toBe('2.5M');
    expect(formatWithUnits(4.2e3, '0', 'auto', undefined, 'indian', 2.5e6)).toBe('0.0M');
    expect(formatWithUnits(5512, '#,0', 'auto', undefined, 'indian', 5512)).toBe('5.5K');
    expect(formatWithUnits(3e9, '0', 'auto', undefined, 'international', 3e9)).toBe('3.0bn');
    expect(formatWithUnits(2e12, '0', 'auto', undefined, 'international', 2e12)).toBe('2.0T');
    expect(formatWithUnits(-5512, '0', 'auto', undefined, 'international', 5512)).toBe('-5.5K');
  });
  test('none and small scale use the format string', () => {
    expect(formatWithUnits(469717, '#,0', 'none', undefined, 'indian', 0)).toBe('4,69,717');
    expect(formatWithUnits(42, '0.0', 'auto', undefined, 'indian', 42)).toBe('42.0');
    expect(formatWithUnits(null, '0', 'auto', undefined, 'indian', 5)).toBe('');
  });
  test('explicit units and decimals', () => {
    expect(formatWithUnits(250000, '0', 'lakh', 1, 'indian', 0)).toBe('2.5L');
    expect(formatWithUnits(25000000, '0', 'crore', 2, 'indian', 0)).toBe('2.50Cr');
    expect(formatWithUnits(1234567800, '0', 'K', 1, 'indian', 0)).toBe('12,34,567.8K');
    expect(formatWithUnits(12345600, '0', 'K', 0, 'international', 0)).toBe('12,346K');
    expect(formatWithUnits(2500, '0', 'K', undefined, 'indian', 0)).toBe('2.5K');
  });
});

describe('displayUnitFromPbi / defaultGrouping', () => {
  test('codes', () => {
    expect(displayUnitFromPbi(undefined)).toBe('auto');
    expect(displayUnitFromPbi(0)).toBe('auto');
    expect(displayUnitFromPbi(1)).toBe('none');
    expect(displayUnitFromPbi(1000)).toBe('K');
    expect(displayUnitFromPbi(1000000)).toBe('M');
    expect(displayUnitFromPbi(1e9)).toBe('bn');
    expect(displayUnitFromPbi(1e12)).toBe('T');
    expect(() => displayUnitFromPbi(7)).toThrow();
  });
  test('grouping default', () => {
    expect(defaultGrouping('en-IN')).toBe('indian');
    expect(defaultGrouping('en-US')).toBe('international');
  });
});
