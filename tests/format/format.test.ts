import { describe, expect, test } from 'vitest';
import {
  defaultGrouping,
  displayUnitFromPbi,
  formatValue,
  formatWithUnits,
} from '../../src/format/format';

describe('formatValue (owner screenshots)', () => {
  test('grouping', () => {
    expect(formatValue(371904, '#,0', 'indian')).toBe('3,71,904');
    expect(formatValue(104236, '#,0', 'indian')).toBe('1,04,236');
    expect(formatValue(371904, '#,0', 'international')).toBe('371,904');
    expect(formatValue(12480, '#,0', 'indian')).toBe('12,480');
    expect(formatValue(123456789, '#,0', 'indian')).toBe('12,34,56,789');
  });
  test('percent and decimals', () => {
    expect(formatValue(0.16947, '0.00%;-0.00%;0.00%', 'indian')).toBe('16.95%');
    expect(formatValue(0.642, '0.0%;-0.0%;0.0%', 'indian')).toBe('64.2%');
    expect(formatValue(47.21, '0.0', 'indian')).toBe('47.2');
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
    expect(formatValue(371904, undefined, 'indian')).toBe('371904');
    expect(formatValue(0.1 + 0.2, undefined, 'indian')).toBe('0.3');
    expect(formatValue(47.18, undefined, 'indian')).toBe('47.18');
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
    expect(formatWithUnits(371904, '#,0', 'none', undefined, 'indian', 0)).toBe('3,71,904');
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

describe('formatWithUnits with literal text', () => {
  test('scaledFormatsWithSuffixOrPercentAreUnsupported', () => {
    expect(() => formatWithUnits(2500, '0.0%', 'K', undefined, 'indian', 0)).toThrow(/Unsupported/);
    expect(() => formatWithUnits(2500, '#,0 "parcels"', 'K', undefined, 'indian', 0)).toThrow(/Unsupported/);
    expect(formatWithUnits(null, '0.0%', 'K', undefined, 'indian', 0)).toBe(''); // BLANK shows as nothing
  });
  test('unscaledOrPlainFormatsStillFormat', () => {
    expect(formatWithUnits(0.2, '0.0%', 'auto', undefined, 'indian', 0.2)).toBe('20.0%');
    expect(formatWithUnits(0.2, '0.0%', 'none', undefined, 'indian', 0)).toBe('20.0%');
    expect(formatWithUnits(1.5e6, '#,0.00;-#,0.00', 'M', undefined, 'indian', 0)).toBe('1.5M');
    expect(formatWithUnits(1.5e6, undefined, 'M', undefined, 'indian', 0)).toBe('1.5M');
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

describe('trailing-comma scaling and General', () => {
  test('commas scale by 1000 and are not grouping', () => {
    expect(formatValue(1234, '0,', 'international')).toBe('1');
    expect(formatValue(1000000, '#,##0.00,,', 'international')).toBe('1.00');
    expect(formatValue(1234567, '#,##0.00,,', 'international')).toBe('1.23');
    expect(formatValue(1234, '#,0.0,', 'international')).toBe('1.2');
    expect(formatValue(1234567, '#,0,', 'indian')).toBe('1,235');
    expect(formatValue(1500, '0.0,"K"', 'international')).toBe('1.5K');
  });
  test('General section', () => {
    expect(formatValue(47.18, 'General', 'indian')).toBe('47.18');
    expect(formatValue(371904, 'general', 'indian')).toBe('371904');
    expect(formatValue(-5, 'General', 'indian')).toBe('-5');
    expect(formatValue(-5, '0;General', 'indian')).toBe('5');
  });
  test('other unescaped letters stay literal', () => {
    expect(formatValue(12, '0 K', 'international')).toBe('12 K');
  });
});

describe('unsupported format features throw', () => {
  const bad = (f: string) => () => formatValue(1, f, 'international');
  test('scientific', () => {
    expect(bad('0.00E+00')).toThrow('Unsupported number format');
    expect(bad('0e-0')).toThrow('Unsupported number format');
  });
  test('per mille', () => {
    expect(bad('0\u2030')).toThrow('Unsupported number format');
  });
  test('brackets', () => {
    expect(bad('[Red]0')).toThrow('Unsupported number format');
    expect(bad('[>100]0')).toThrow('Unsupported number format');
  });
  test('date/time tokens', () => {
    expect(bad('dd/mm/yyyy')).toThrow('Unsupported number format');
    expect(bad('h:mm')).toThrow('Unsupported number format');
    expect(bad('0 AM/PM')).toThrow('Unsupported number format');
  });
  test('more than one numeric segment', () => {
    expect(bad('0-0')).toThrow('Unsupported number format');
  });
  test('escaped or quoted tokens are fine', () => {
    expect(formatValue(1, '0 "d/m"', 'international')).toBe('1 d/m');
    expect(formatValue(1, '0\\E+', 'international')).toBe('1E+');
    expect(formatValue(1, '"[x]"0', 'international')).toBe('[x]1');
  });
});

describe('more edge cases', () => {
  test('negative with Indian grouping and decimals', () => {
    expect(formatValue(-1234567.891, '#,0.00', 'indian')).toBe('-12,34,567.89');
    expect(formatValue(-1234567, '#,0;(#,0)', 'indian')).toBe('(12,34,567)');
  });
  test('auto unit with odd scaleMax', () => {
    expect(formatWithUnits(5512, '#,0', 'auto', undefined, 'indian', 0)).toBe('5,512');
    expect(formatWithUnits(5512, '#,0', 'auto', undefined, 'indian', undefined as unknown as number)).toBe('5,512');
    expect(formatWithUnits(-5512, '0', 'auto', undefined, 'indian', -5512)).toBe('-5.5K');
  });
  test('negative zero formats as 0 (.NET Core 3.0+ custom formats drop it)', () => {
    expect(formatValue(-0, '0', 'international')).toBe('0');
  });
  test('percent scaling is exact', () => {
    expect(formatValue(1.005, '0%', 'international')).toBe('101%');
  });
});

test('datesTakePowerBiDateFormats', async () => {
  const { formatDateText } = await import('../../src/format/format');
  expect(formatValue('2025-01-01T00:00:00', 'mmm yyyy', 'international')).toBe('Jan 2025');
  expect(formatValue('2025-01-01T00:00:00', 'yyyy', 'international')).toBe('2025');
  expect(formatValue('2026-05-31', 'Long Date', 'international')).toBe('Sunday, May 31, 2026');
  expect(formatValue('2026-05-31', 'Short Date', 'international')).toBe('5/31/2026');
  expect(formatDateText('2024-03-09', 'dd/mm/yy')).toBe('09/03/24');
  expect(formatDateText('2024-03-09 13:45:00', 'dddd d mmmm yyyy')).toBe('Saturday 9 March 2024');
  expect(formatDateText('2024-03-09', '"Week of" d mmm')).toBe('Week of 9 Mar');
  // Times and named formats are left alone, as is text that isn't a date.
  expect(formatDateText('2024-03-09T13:45:00', 'hh:mm')).toBeUndefined();
  expect(formatValue('2024-03-09T00:00:00', 'General Date', 'international')).toBe('2024-03-09T00:00:00');
  expect(formatValue('Tea', 'mmm yyyy', 'international')).toBe('Tea');
});

describe('formatWithUnits with a currency, as Power BI writes it', () => {
  const money = '\\$#,0;(\\$#,0);\\$#,0';
  const f = (v: number, fmt: string, unit: 'K' | 'M' | 'auto', d?: number) => formatWithUnits(v, fmt, unit, d, 'international', v);
  test('the words of the format stay around the shortened number', () => {
    expect(f(2687958, money, 'M', 1)).toBe('$2.7M');
    expect(f(959163, money, 'K', 0)).toBe('$959K');
    expect(f(-1234567, money, 'auto')).toBe('($1.2M)');
    expect(f(1234567, 'R$ #,##0.00; (R$ #,##0.00); R$ 0.00', 'auto')).toBe('R$ 1.2M');
    expect(f(-1234567, '\\$#,0', 'auto')).toBe('-$1.2M');
  });
  test('a percent is still refused', () => {
    expect(() => f(1234567, '0.0%', 'auto')).toThrow('Unsupported number format');
  });
});
